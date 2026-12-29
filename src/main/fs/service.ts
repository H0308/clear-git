import { randomUUID } from 'node:crypto'
import { lstat, mkdir, open, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import type { RepoFileContent, RepoFsEntry } from '@shared/git-types'
import { detectLanguage, getImageMime, isImageFile } from '../git/parsers/diff'
import { decodeTextBuffer, detectTextEncoding, encodeTextForDisk, looksBinaryBuffer } from './encoding'
import { resolveSafeRepoPath } from './path-guard'

const MAX_TEXT_BYTES = 2 * 1024 * 1024 // 2 MB
const MAX_IMAGE_BYTES = 5 * 1024 * 1024 // 5 MB
const MAX_SEARCH_VISITED = 6000

const MUTED_DIR_NAMES = new Set([
  'node_modules',
  'dist',
  'out',
  'build',
  'target',
  '.next',
  '.nuxt',
  '.cache',
  '.turbo',
  'coverage',
  '__pycache__',
  '.venv',
  'venv',
  '.idea',
  '.vscode',
  '.sandbox'
])

const SKIP_SEARCH_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'out',
  'build',
  'target',
  '.next',
  '.nuxt',
  '.cache',
  '.turbo',
  'coverage',
  '__pycache__',
  '.venv',
  'venv'
])

function toPosix(p: string): string {
  return p.split(sep).join('/')
}

function resolveSafePath(repoPath: string, relPath = '', allowRoot = true): string {
  const cleanRel = relPath.replace(/^[/\\]+/, '')
  return resolveSafeRepoPath(repoPath, cleanRel, {
    allowRoot,
    allowGitDir: false,
    followFinalSymlink: true
  })
}

const WINDOWS_INVALID_NAME_RE = /[<>:"/\\|?*\x00-\x1f]/
const WINDOWS_RESERVED_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i

export interface RepoFsServiceOptions {
  trashItem?: (absPath: string) => Promise<void>
}

function validateEntrySegment(segment: string): void {
  if (!segment || segment === '.' || segment === '..') {
    throw new Error(`FS_INVALID_NAME:${segment || '(empty)'}`)
  }
  if (segment.toLowerCase() === '.git') {
    throw new Error(`FS_INVALID_NAME:${segment}`)
  }
  if (WINDOWS_INVALID_NAME_RE.test(segment)) {
    throw new Error(`FS_INVALID_NAME:${segment}`)
  }
  if (/[. ]$/.test(segment)) {
    throw new Error(`FS_INVALID_NAME:${segment}`)
  }
  if (WINDOWS_RESERVED_NAME_RE.test(segment)) {
    throw new Error(`FS_INVALID_NAME:${segment}`)
  }
}

function normalizeAndValidateRelPath(relPath: string): string {
  const cleaned = relPath.trim().replace(/^[/\\]+|[/\\]+$/g, '')
  if (!cleaned) {
    throw new Error('FS_INVALID_NAME:(empty)')
  }
  const parts = cleaned.split(/[/\\]+/)
  for (const part of parts) {
    validateEntrySegment(part)
  }
  return parts.join('/')
}

async function pathExistsNoFollow(absPath: string): Promise<boolean> {
  try {
    await lstat(absPath)
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return false
    throw err
  }
}

export class RepoFsService {
  private readonly trashItem?: (absPath: string) => Promise<void>

  constructor(options?: RepoFsServiceOptions) {
    this.trashItem = options?.trashItem
  }
  async readDirectory(repoPath: string, relPath = ''): Promise<RepoFsEntry[]> {
    const root = resolve(repoPath)
    const dirAbs = resolveSafePath(root, relPath)
    const dirents = await readdir(dirAbs, { withFileTypes: true })

    const entries: RepoFsEntry[] = []
    for (const d of dirents) {
      if (d.name === '.git') continue
      const isDir = d.isDirectory()
      const isFile = d.isFile() || d.isSymbolicLink()
      if (!isDir && !isFile) continue

      const absChild = join(dirAbs, d.name)
      const childRel = toPosix(relative(root, absChild))
      entries.push({
        name: d.name,
        relPath: childRel,
        kind: isDir ? 'dir' : 'file',
        muted: isDir ? MUTED_DIR_NAMES.has(d.name) : d.name.startsWith('.')
      })
    }

    entries.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
    })

    return entries
  }

  async searchFiles(repoPath: string, query: string, limit = 120): Promise<RepoFsEntry[]> {
    const q = query.trim().toLowerCase()
    if (!q) return []

    const root = resolve(repoPath)
    const queue: string[] = [root]
    const matches: Array<{ entry: RepoFsEntry; score: number }> = []
    let visited = 0

    while (queue.length > 0 && visited < MAX_SEARCH_VISITED) {
      const current = queue.shift()!
      let dirents
      try {
        dirents = await readdir(current, { withFileTypes: true })
      } catch {
        continue
      }

      for (const d of dirents) {
        visited += 1
        if (visited > MAX_SEARCH_VISITED) break

        if (d.isDirectory()) {
          if (SKIP_SEARCH_DIRS.has(d.name)) continue
          queue.push(join(current, d.name))
          continue
        }
        if (!d.isFile()) continue

        const absChild = join(current, d.name)
        const childRel = toPosix(relative(root, absChild))
        const nameLower = d.name.toLowerCase()
        const relLower = childRel.toLowerCase()

        if (!relLower.includes(q)) continue

        // Rank exact / prefix filename matches ahead of mid-path matches
        let score = 3
        if (nameLower === q) score = 0
        else if (nameLower.startsWith(q)) score = 1
        else if (nameLower.includes(q)) score = 2

        matches.push({
          score,
          entry: {
            name: d.name,
            relPath: childRel,
            kind: 'file',
            muted: d.name.startsWith('.')
          }
        })
      }
    }

    matches.sort((a, b) => {
      if (a.score !== b.score) return a.score - b.score
      return a.entry.relPath.localeCompare(b.entry.relPath, undefined, {
        numeric: true,
        sensitivity: 'base'
      })
    })

    return matches.slice(0, limit).map((m) => m.entry)
  }

  async readFileContent(repoPath: string, relPath: string): Promise<RepoFileContent> {
    const root = resolve(repoPath)
    const absPath = resolveSafePath(root, relPath, false)
    const cleanRel = toPosix(relative(root, absPath))
    const name = basename(absPath)
    let info
    try {
      info = await stat(absPath)
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        throw new Error(`FS_NOT_FOUND:${cleanRel}`)
      }
      throw err
    }

    if (!info.isFile()) {
      throw new Error('Target path is not a regular file')
    }

    const size = info.size
    const mtimeMs = info.mtimeMs
    const language = detectLanguage(name)
    const image = isImageFile(name)
    const isSvg = name.toLowerCase().endsWith('.svg')

    if (image) {
      if (size > MAX_IMAGE_BYTES) {
        return {
          relPath: cleanRel,
          name,
          size,
          language,
          isBinary: !isSvg,
          isImage: true,
          isLarge: true,
          mtimeMs
        }
      }
      const buf = await readFile(absPath)
      const mime = getImageMime(name)
      const imageDataUrl = `data:${mime};base64,${buf.toString('base64')}`
      if (isSvg && size <= MAX_TEXT_BYTES) {
        const decoded = decodeTextBuffer(buf)
        return {
          relPath: cleanRel,
          name,
          size,
          language: 'xml',
          isBinary: false,
          isImage: true,
          isLarge: false,
          imageDataUrl,
          content: decoded.text,
          lineCount: decoded.text.split(/\r?\n/).length,
          mtimeMs,
          encoding: decoded.encoding,
          displayEncoding: decoded.displayEncoding
        }
      }
      return {
        relPath: cleanRel,
        name,
        size,
        language,
        isBinary: true,
        isImage: true,
        isLarge: false,
        imageDataUrl,
        mtimeMs
      }
    }

    if (size > MAX_TEXT_BYTES) {
      return {
        relPath: cleanRel,
        name,
        size,
        language,
        isBinary: false,
        isImage: false,
        isLarge: true,
        mtimeMs
      }
    }

    const buf = await readFile(absPath)
    if (looksBinaryBuffer(buf)) {
      return {
        relPath: cleanRel,
        name,
        size,
        language,
        isBinary: true,
        isImage: false,
        isLarge: false,
        mtimeMs
      }
    }

    const decoded = decodeTextBuffer(buf)
    return {
      relPath: cleanRel,
      name,
      size,
      language,
      isBinary: false,
      isImage: false,
      isLarge: false,
      content: decoded.text,
      lineCount: decoded.text.length === 0 ? 0 : decoded.text.split(/\r?\n/).length,
      mtimeMs,
      encoding: decoded.encoding,
      displayEncoding: decoded.displayEncoding
    }
  }

  async writeFileContent(
    repoPath: string,
    relPath: string,
    content: string,
    options?: { expectedMtimeMs?: number; force?: boolean }
  ): Promise<{ size: number; lineCount: number; mtimeMs: number }> {
    const root = resolve(repoPath)
    const absPath = resolveSafePath(root, relPath, false)
    const cleanRel = toPosix(relative(root, absPath))
    if (!cleanRel || cleanRel === '.git' || cleanRel.startsWith('.git/')) {
      throw new Error('Access denied: cannot write inside .git directory')
    }

    if (!options?.force && options?.expectedMtimeMs !== undefined) {
      try {
        const existing = await stat(absPath)
        if (Math.abs(existing.mtimeMs - options.expectedMtimeMs) > 2) {
          throw new Error(`FS_EXTERNAL_CONFLICT:${basename(absPath)}`)
        }
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('FS_EXTERNAL_')) {
          throw err
        }
        const code = (err as NodeJS.ErrnoException)?.code
        if (code === 'ENOENT') {
          throw new Error(`FS_EXTERNAL_DELETED:${basename(absPath)}`)
        }
        throw err
      }
    }

    let targetEncoding: 'utf-8' | 'utf-8-bom' = 'utf-8'
    try {
      const existingBuf = await readFile(absPath)
      if (existingBuf.length > 0) {
        if (looksBinaryBuffer(existingBuf)) {
          throw new Error(`FS_UNSUPPORTED_ENCODING:${basename(absPath)}`)
        }
        const detected = detectTextEncoding(existingBuf)
        if (detected === 'non-utf8') {
          throw new Error(`FS_UNSUPPORTED_ENCODING:${basename(absPath)}`)
        }
        if (detected === 'utf-8-bom') {
          targetEncoding = 'utf-8-bom'
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('FS_UNSUPPORTED_ENCODING:')) {
        throw err
      }
      const code = (err as NodeJS.ErrnoException)?.code
      if (code !== 'ENOENT') {
        throw err
      }
    }

    await writeFile(absPath, encodeTextForDisk(content, targetEncoding))
    const info = await stat(absPath)
    return {
      size: info.size,
      lineCount: content.length === 0 ? 0 : content.split(/\r?\n/).length,
      mtimeMs: info.mtimeMs
    }
  }

  async createFile(repoPath: string, relPath: string): Promise<{ relPath: string }> {
    const root = resolve(repoPath)
    const cleanRel = normalizeAndValidateRelPath(relPath)
    const absPath = resolveSafeRepoPath(root, cleanRel, {
      allowRoot: false,
      allowGitDir: false,
      followFinalSymlink: true
    })
    const parentAbs = dirname(absPath)
    const parentRel = toPosix(relative(root, parentAbs))
    if (parentRel) {
      resolveSafeRepoPath(root, parentRel, {
        allowRoot: false,
        allowGitDir: false,
        followFinalSymlink: true
      })
    }
    await mkdir(parentAbs, { recursive: true })
    const checkedAbs = resolveSafeRepoPath(root, cleanRel, {
      allowRoot: false,
      allowGitDir: false,
      followFinalSymlink: true
    })
    try {
      const handle = await open(checkedAbs, 'wx')
      await handle.close()
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') {
        throw new Error(`FS_EXISTS:${cleanRel}`)
      }
      throw err
    }
    return { relPath: cleanRel }
  }

  async createDirectory(repoPath: string, relPath: string): Promise<{ relPath: string }> {
    const root = resolve(repoPath)
    const cleanRel = normalizeAndValidateRelPath(relPath)
    const absPath = resolveSafeRepoPath(root, cleanRel, {
      allowRoot: false,
      allowGitDir: false,
      followFinalSymlink: true
    })
    if (await pathExistsNoFollow(absPath)) {
      throw new Error(`FS_EXISTS:${cleanRel}`)
    }
    await mkdir(absPath, { recursive: true })
    return { relPath: cleanRel }
  }

  async renameEntry(
    repoPath: string,
    oldRelPath: string,
    newRelPath: string
  ): Promise<{ oldRelPath: string; newRelPath: string; kind: 'file' | 'dir' }> {
    const root = resolve(repoPath)
    const oldClean = oldRelPath.replace(/^[/\\]+|[/\\]+$/g, '').split(/[/\\]+/).join('/')
    const newClean = normalizeAndValidateRelPath(newRelPath)

    const oldAbs = resolveSafeRepoPath(root, oldClean, {
      allowRoot: false,
      allowGitDir: false,
      followFinalSymlink: false
    })
    let oldStat
    try {
      oldStat = await lstat(oldAbs)
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        throw new Error(`FS_NOT_FOUND:${oldClean}`)
      }
      throw err
    }
    const kind: 'file' | 'dir' = oldStat.isDirectory() ? 'dir' : 'file'

    const newAbs = resolveSafeRepoPath(root, newClean, {
      allowRoot: false,
      allowGitDir: false,
      followFinalSymlink: false
    })
    if (oldAbs === newAbs) {
      throw new Error(`FS_SAME_PATH:${newClean}`)
    }
    if (kind === 'dir' && newClean.toLowerCase().startsWith(`${oldClean.toLowerCase()}/`)) {
      throw new Error(`FS_INVALID_NAME:${newClean}`)
    }

    const caseOnly =
      process.platform !== 'linux' && oldAbs.toLowerCase() === newAbs.toLowerCase()
    if (!caseOnly && (await pathExistsNoFollow(newAbs))) {
      throw new Error(`FS_EXISTS:${newClean}`)
    }

    await mkdir(dirname(newAbs), { recursive: true })
    if (caseOnly) {
      const tempAbs = join(dirname(oldAbs), `.cleargit-rename-${randomUUID()}`)
      await rename(oldAbs, tempAbs)
      try {
        await rename(tempAbs, newAbs)
      } catch (err) {
        await rename(tempAbs, oldAbs).catch(() => {})
        throw err
      }
    } else {
      await rename(oldAbs, newAbs)
    }

    return { oldRelPath: oldClean, newRelPath: newClean, kind }
  }

  async deleteEntry(
    repoPath: string,
    relPath: string
  ): Promise<{ relPath: string; kind: 'file' | 'dir' }> {
    const root = resolve(repoPath)
    const cleanRel = relPath.replace(/^[/\\]+|[/\\]+$/g, '').split(/[/\\]+/).join('/')
    const absPath = resolveSafeRepoPath(root, cleanRel, {
      allowRoot: false,
      allowGitDir: false,
      followFinalSymlink: false
    })
    let info
    try {
      info = await lstat(absPath)
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        throw new Error(`FS_NOT_FOUND:${cleanRel}`)
      }
      throw err
    }
    const kind: 'file' | 'dir' = info.isDirectory() ? 'dir' : 'file'
    if (!this.trashItem) {
      throw new Error(`FS_TRASH_FAILED:${kind}:系统回收站接口不可用 (${cleanRel})`)
    }
    try {
      await this.trashItem(absPath)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      throw new Error(`FS_TRASH_FAILED:${kind}:${msg}`)
    }
    return { relPath: cleanRel, kind }
  }
}
