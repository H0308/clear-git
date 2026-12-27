import { app, session, shell } from 'electron'
import { lstat, readdir, realpath, rmdir, unlink } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  STORAGE_CACHE_CATEGORIES,
  type StorageBusyReason,
  type StorageCategoryId,
  type StorageCategorySummary,
  type StorageClearItemResult,
  type StorageClearResult,
  type StorageSummary
} from '@shared/storage-types'
import type { AiService } from '../ai/service'
import type { AvatarService } from '../avatar/service'
import type { UpdaterService } from '../updater/service'

const BROWSER_CACHE_DIRS = [
  'Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'ShaderCache',
  join('Service Worker', 'CacheStorage')
]
const CATEGORIES = [...STORAGE_CACHE_CATEGORIES, 'aiChats'] as const
const MAX_DEPTH = 8
const LOCK_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'])

interface Usage {
  bytes: number
  fileCount: number
}

function errorCode(error: unknown): string {
  return (error as NodeJS.ErrnoException | undefined)?.code ?? ''
}

function isInside(root: string, target: string): boolean {
  const path = relative(root, target)
  return Boolean(path && path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path))
}

async function statIfPresent(path: string) {
  try {
    return await lstat(path)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined
    throw error
  }
}

async function realpathIfPresent(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return path
    throw error
  }
}

// lstat each component below the trusted root, including Service Worker itself.
async function statInside(root: string, target: string) {
  if (!isInside(root, target)) throw new Error('Storage target is outside its cache root')
  let path = root
  for (const name of relative(root, target).split(sep)) {
    path = join(path, name)
    const entry = await statIfPresent(path)
    if (!entry || entry.isSymbolicLink()) return undefined
    if (path === target) return entry
    if (!entry.isDirectory()) return undefined
  }
  return undefined
}

async function measurePath(
  root: string,
  target: string,
  options: { extension?: string; directories?: boolean } = {}
): Promise<Usage> {
  const usage = { bytes: 0, fileCount: 0 }
  async function visit(path: string, depth: number): Promise<void> {
    try {
      const entry = depth === 0 ? await statInside(root, path) : await statIfPresent(path)
      if (!entry || entry.isSymbolicLink()) return
      if (entry.isFile() && (!options.extension || path.endsWith(options.extension))) {
        usage.bytes += entry.size
        usage.fileCount++
      } else if (entry.isDirectory() && options.directories && depth < MAX_DEPTH) {
        const children = await readdir(path, { withFileTypes: true })
        if (children.some((child) => child.name.toLowerCase() === '.git')) return
        for (const child of children) {
          if (!child.isSymbolicLink()) await visit(join(path, child.name), depth + 1)
        }
      }
    } catch (error) {
      const code = errorCode(error)
      if (code !== 'ENOENT' && !(options.directories && LOCK_CODES.has(code))) throw error
    }
  }
  await visit(target, 0)
  return usage
}

async function removeCacheContents(root: string, target: string): Promise<boolean> {
  let skippedLocked = false
  let failure: Error | undefined
  async function visit(path: string, depth: number): Promise<void> {
    try {
      const entry = await statInside(root, path)
      if (!entry) return
      if (entry.isDirectory() && depth < MAX_DEPTH) {
        const children = await readdir(path, { withFileTypes: true })
        if (children.some((child) => child.name.toLowerCase() === '.git')) return
        for (const child of children) {
          if (!child.isSymbolicLink()) await visit(join(path, child.name), depth + 1)
        }
        if (depth > 0 && (await statInside(root, path))?.isDirectory()) await rmdir(path)
      } else if (entry.isFile() && depth > 0) {
        await unlink(path)
      }
    } catch (error) {
      const code = errorCode(error)
      if (code === 'ENOENT') return
      if (LOCK_CODES.has(code)) skippedLocked = true
      else failure ??= error instanceof Error ? error : new Error(String(error))
    }
  }
  await visit(target, 0)
  if (failure) throw failure
  return skippedLocked
}

export class StorageService {
  private readonly userDataPath = resolve(app.getPath('userData'))
  private readonly activeClears = new Set<StorageCategoryId>()

  constructor(
    private readonly avatar: AvatarService,
    private readonly ai: AiService,
    private readonly updater: UpdaterService
  ) {}

  async openDataDir(): Promise<void> {
    const error = await shell.openPath(this.userDataPath)
    if (error) throw new Error(error)
  }

  private async updaterLocation() {
    const configured = await this.updater.getCacheDirPath()
    const base = dirname(configured)
    const root = await realpathIfPresent(base)
    const target = resolve(root, relative(base, configured))
    const userData = await realpathIfPresent(this.userDataPath)
    if (!isInside(root, target) || !relative(userData, target) ||
        isInside(userData, target) || isInside(target, userData)) {
      throw new Error('Updater cache overlaps the application data directory')
    }
    return { root, target }
  }

  private getBusyReason(id: StorageCategoryId): StorageBusyReason | undefined {
    if (id === 'updaterCache') return this.updater.getStorageBusyReason()
    if (id === 'aiChats' && this.ai.hasActiveAssistantTasks()) return 'ai-task-running'
    return undefined
  }

  private async measure(id: StorageCategoryId): Promise<StorageCategorySummary> {
    const root = this.userDataPath
    const item: StorageCategorySummary = { id, group: id === 'aiChats' ? 'data' : 'cache', bytes: 0 }
    switch (id) {
      case 'browserCache': {
        const usage = await Promise.all(BROWSER_CACHE_DIRS.map((name) =>
          measurePath(root, join(root, name), { directories: true })
        ))
        item.bytes = usage.reduce((sum, path) => sum + path.bytes, 0)
        break
      }
      case 'avatarCache': {
        const { bytes, fileCount } = await measurePath(root, this.avatar.getCacheDirPath(), {
          directories: true, extension: '.json'
        })
        Object.assign(item, { bytes, itemCount: fileCount })
        break
      }
      case 'aiSummaryCache': {
        const { filePath, itemCount } = this.ai.getSummaryCacheStats()
        item.bytes = (await measurePath(root, filePath)).bytes
        item.itemCount = itemCount
        break
      }
      case 'updaterCache': {
        const location = await this.updaterLocation()
        const { bytes, fileCount } = await measurePath(location.root, location.target, {
          directories: true
        })
        Object.assign(item, { bytes, itemCount: fileCount })
        break
      }
      case 'aiChats': {
        const { filePath, repoCount, threadCount } = this.ai.getChatStorageStats()
        const usage = await Promise.all([filePath, filePath + '.tmp'].map((path) => measurePath(root, path)))
        Object.assign(item, { bytes: usage[0].bytes + usage[1].bytes, repoCount, threadCount })
        break
      }
    }
    item.busyReason = this.getBusyReason(id)
    return item
  }

  async getSummary(): Promise<StorageSummary> {
    const items = await Promise.all(CATEGORIES.map((id) => this.measure(id)))
    return {
      userDataPath: this.userDataPath,
      totalCacheBytes: items.reduce((sum, item) => sum + (item.group === 'cache' ? item.bytes : 0), 0),
      totalDataBytes: items.find((item) => item.id === 'aiChats')?.bytes ?? 0,
      measuredAt: Date.now(),
      items
    }
  }

  async clear(categories: unknown): Promise<StorageClearResult> {
    if (!Array.isArray(categories)) throw new Error('Expected a list of storage categories')
    const ids = CATEGORIES.filter((id) => categories.includes(id))
    if (ids.includes('aiChats') && ids.length !== 1) {
      throw new Error('Chat history must be cleared separately')
    }
    const results = await Promise.all(ids.map((id) => this.clearItem(id)))
    return {
      freedBytes: results.reduce((sum, item) => sum + item.freedBytes, 0),
      clearedIds: results.filter((item) => item.ok).map((item) => item.id),
      results,
      summary: await this.getSummary()
    }
  }

  private async clearItem(id: StorageCategoryId): Promise<StorageClearItemResult> {
    const result: StorageClearItemResult = { id, ok: false, freedBytes: 0, remainingBytes: 0 }
    if (this.activeClears.has(id)) {
      return { ...result, error: 'This storage category is already being cleared' }
    }
    this.activeClears.add(id)
    try {
      const before = await this.measure(id)
      result.remainingBytes = before.bytes
      try {
        result.blockedReason = this.getBusyReason(id)
        if (!result.blockedReason) await this.remove(id, result)
        result.ok = !result.blockedReason
      } catch (error) {
        result.error = error instanceof Error ? error.message : String(error)
      }
      const after = await this.measure(id)
      result.remainingBytes = after.bytes
      result.freedBytes = Math.max(0, before.bytes - after.bytes)
    } catch (error) {
      result.error ??= error instanceof Error ? error.message : String(error)
    } finally {
      this.activeClears.delete(id)
    }
    return result
  }

  private async remove(id: StorageCategoryId, result: StorageClearItemResult): Promise<void> {
    const root = this.userDataPath
    switch (id) {
      case 'browserCache': {
        const actions = await Promise.allSettled([
          session.defaultSession.clearCache(),
          session.defaultSession.clearCodeCaches({})
        ])
        const removed = await Promise.allSettled(BROWSER_CACHE_DIRS.map((name) =>
          removeCacheContents(root, join(root, name))
        ))
        for (const action of [...actions, ...removed]) {
          if (action.status === 'fulfilled') {
            if (action.value === true) result.skippedLocked = true
          } else if (LOCK_CODES.has(errorCode(action.reason))) {
            result.skippedLocked = true
          } else {
            throw action.reason
          }
        }
        break
      }
      case 'avatarCache':
        await this.avatar.clearCache(async () => {
          result.skippedLocked = await removeCacheContents(root, this.avatar.getCacheDirPath())
        })
        break
      case 'aiSummaryCache':
        await this.assertFiles(root, this.ai.getSummaryCacheStats().filePath)
        this.ai.clearSummaryCache()
        break
      case 'updaterCache': {
        const location = await this.updaterLocation()
        result.blockedReason = await this.updater.clearStorageCache(async () => {
          result.skippedLocked = await removeCacheContents(location.root, location.target)
        })
        break
      }
      case 'aiChats': {
        const { filePath } = this.ai.getChatStorageStats()
        await this.assertFiles(root, filePath, filePath + '.tmp')
        result.blockedReason = this.getBusyReason(id)
        if (!result.blockedReason) this.ai.clearAllChats()
        break
      }
    }
  }

  private async assertFiles(root: string, ...paths: string[]): Promise<void> {
    for (const path of paths) {
      if (relative(root, dirname(path)) || !isInside(root, path)) {
        throw new Error('Invalid storage file path')
      }
      const entry = await statIfPresent(path)
      if (entry && !entry.isFile()) throw new Error('Storage target is not a regular file')
    }
  }
}
