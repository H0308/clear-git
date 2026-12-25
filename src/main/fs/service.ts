import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, join, relative, resolve, sep } from 'node:path'
import type { RepoFileContent, RepoFsEntry } from '@shared/git-types'
import { detectLanguage, getImageMime, isImageFile } from '../git/parsers/diff'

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

function resolveSafePath(repoPath: string, relPath = ''): string {
  const root = resolve(repoPath)
  const cleanRel = relPath.replace(/^[/\\]+/, '')
  const target = cleanRel ? resolve(root, cleanRel) : root

  const normRoot = process.platform === 'win32' ? root.toLowerCase() : root
  const normTarget = process.platform === 'win32' ? target.toLowerCase() : target
  if (normTarget !== normRoot && !normTarget.startsWith(normRoot + sep)) {
    throw new Error('Access denied: path escapes repository root')
  }
  return target
}

function looksBinary(buf: Buffer): boolean {
  const checkLen = Math.min(buf.length, 8192)
  for (let i = 0; i < checkLen; i += 1) {
    if (buf[i] === 0) return true
  }
  return false
}

export class RepoFsService {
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
    const absPath = resolveSafePath(root, relPath)
    const cleanRel = toPosix(relative(root, absPath))
    const name = basename(absPath)
    const info = await stat(absPath)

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
        const content = buf.toString('utf-8')
        return {
          relPath: cleanRel,
          name,
          size,
          language: 'xml',
          isBinary: false,
          isImage: true,
          isLarge: false,
          imageDataUrl,
          content,
          lineCount: content.split(/\r?\n/).length,
          mtimeMs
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
    if (looksBinary(buf)) {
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

    const content = buf.toString('utf-8')
    return {
      relPath: cleanRel,
      name,
      size,
      language,
      isBinary: false,
      isImage: false,
      isLarge: false,
      content,
      lineCount: content.length === 0 ? 0 : content.split(/\r?\n/).length,
      mtimeMs
    }
  }

  async writeFileContent(
    repoPath: string,
    relPath: string,
    content: string,
    options?: { expectedMtimeMs?: number; force?: boolean }
  ): Promise<{ size: number; lineCount: number; mtimeMs: number }> {
    const root = resolve(repoPath)
    const absPath = resolveSafePath(root, relPath)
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

    await writeFile(absPath, content, 'utf-8')
    const info = await stat(absPath)
    return {
      size: info.size,
      lineCount: content.length === 0 ? 0 : content.split(/\r?\n/).length,
      mtimeMs: info.mtimeMs
    }
  }
}
