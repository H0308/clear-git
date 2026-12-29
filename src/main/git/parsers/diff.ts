import { extname } from 'node:path'
import type { DiffHunk, DiffLine, FileDiff, FileStatusKind } from '@shared/git-types'
import { decodeDisplayLine, decodeTextBuffer, looksBinaryBuffer } from '../../fs/encoding'

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg', '.ico', '.bmp'])

const EXT_TO_LANG: Record<string, string> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.json': 'json',
  '.css': 'css',
  '.scss': 'scss',
  '.less': 'less',
  '.html': 'xml',
  '.htm': 'xml',
  '.xml': 'xml',
  '.svg': 'xml',
  '.md': 'markdown',
  '.py': 'python',
  '.rs': 'rust',
  '.go': 'go',
  '.java': 'java',
  '.kt': 'kotlin',
  '.c': 'c',
  '.h': 'c',
  '.cpp': 'cpp',
  '.hpp': 'cpp',
  '.cs': 'csharp',
  '.rb': 'ruby',
  '.php': 'php',
  '.sh': 'bash',
  '.bash': 'bash',
  '.zsh': 'bash',
  '.ps1': 'powershell',
  '.yaml': 'yaml',
  '.yml': 'yaml',
  '.toml': 'ini',
  '.sql': 'sql',
  '.vue': 'xml',
  '.swift': 'swift',
  '.dart': 'dart'
}

export function detectLanguage(filePath: string): string {
  const ext = extname(filePath).toLowerCase()
  return EXT_TO_LANG[ext] ?? 'plaintext'
}

export function isImageFile(filePath: string): boolean {
  return IMAGE_EXTENSIONS.has(extname(filePath).toLowerCase())
}

export function getImageMime(filePath: string): string {
  const ext = extname(filePath).toLowerCase()
  switch (ext) {
    case '.png':
      return 'image/png'
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg'
    case '.gif':
      return 'image/gif'
    case '.webp':
      return 'image/webp'
    case '.avif':
      return 'image/avif'
    case '.svg':
      return 'image/svg+xml'
    case '.ico':
      return 'image/x-icon'
    case '.bmp':
      return 'image/bmp'
    default:
      return 'application/octet-stream'
  }
}

export function parseUnifiedDiff(
  rawDiff: string,
  filePath: string,
  fallbackStatus: FileStatusKind = 'modified'
): FileDiff {
  const language = detectLanguage(filePath)
  const image = isImageFile(filePath)
  const hunks: DiffHunk[] = []
  let isBinary = false
  let status: FileStatusKind = fallbackStatus
  let oldPath: string | undefined
  let additions = 0
  let deletions = 0

  if (!rawDiff.trim()) {
    return {
      path: filePath,
      isBinary: false,
      isImage: image,
      isTooLarge: false,
      status,
      additions: 0,
      deletions: 0,
      hunks: [],
      language
    }
  }

  const rawLines = rawDiff.split('\n')
  // Remove trailing empty line created by final newline
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') {
    rawLines.pop()
  }
  const lines = rawLines.map((l) =>
    l.endsWith('\r') ? { text: l.slice(0, -1), crlf: true } : { text: l, crlf: false }
  )

  let currentHunk: DiffHunk | null = null
  let oldLine = 0
  let newLine = 0

  for (let i = 0; i < lines.length; i += 1) {
    const { text: line, crlf } = lines[i]

    if (line.startsWith('Binary files ') || line === 'GIT binary patch') {
      isBinary = true
      continue
    }
    if (line.startsWith('new file mode ')) {
      status = 'added'
      continue
    }
    if (line.startsWith('deleted file mode ')) {
      status = 'deleted'
      continue
    }
    if (line.startsWith('rename from ')) {
      status = 'renamed'
      oldPath = line.slice('rename from '.length)
      continue
    }

    if (line.startsWith('@@ ')) {
      const match = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/)
      if (match) {
        const oldStart = Number(match[1])
        const oldLines = match[2] !== undefined ? Number(match[2]) : 1
        const newStart = Number(match[3])
        const newLines = match[4] !== undefined ? Number(match[4]) : 1
        const sectionHeading = (match[5] ?? '').trim()

        currentHunk = {
          index: hunks.length,
          header: line,
          oldStart,
          oldLines,
          newStart,
          newLines,
          sectionHeading,
          lines: []
        }
        hunks.push(currentHunk)
        oldLine = oldStart
        newLine = newStart
      }
      continue
    }

    if (!currentHunk) continue

    if (line.startsWith('\\ No newline at end of file')) {
      const prev = currentHunk.lines[currentHunk.lines.length - 1]
      if (prev) {
        prev.noNewline = true
      }
      continue
    }

    const prefix = line[0]
    const content = line.slice(1)

    if (prefix === '+') {
      const diffLine: DiffLine = {
        id: `h${currentHunk.index}-l${currentHunk.lines.length}`,
        type: 'add',
        content,
        oldLineNumber: null,
        newLineNumber: newLine,
        ...(crlf ? { crlf: true } : {})
      }
      newLine += 1
      additions += 1
      currentHunk.lines.push(diffLine)
    } else if (prefix === '-') {
      const diffLine: DiffLine = {
        id: `h${currentHunk.index}-l${currentHunk.lines.length}`,
        type: 'del',
        content,
        oldLineNumber: oldLine,
        newLineNumber: null,
        ...(crlf ? { crlf: true } : {})
      }
      oldLine += 1
      deletions += 1
      currentHunk.lines.push(diffLine)
    } else if (prefix === ' ') {
      const diffLine: DiffLine = {
        id: `h${currentHunk.index}-l${currentHunk.lines.length}`,
        type: 'context',
        content,
        oldLineNumber: oldLine,
        newLineNumber: newLine,
        ...(crlf ? { crlf: true } : {})
      }
      oldLine += 1
      newLine += 1
      currentHunk.lines.push(diffLine)
    }
  }

  return {
    path: filePath,
    oldPath,
    isBinary,
    isImage: image,
    isTooLarge: false,
    status,
    additions,
    deletions,
    hunks,
    language
  }
}

function splitBufferLines(buf: Buffer): Array<{ raw: Buffer; crlf: boolean }> {
  const out: Array<{ raw: Buffer; crlf: boolean }> = []
  let start = 0
  for (let i = 0; i < buf.length; i += 1) {
    if (buf[i] === 0x0a) {
      const hasCr = i > start && buf[i - 1] === 0x0d
      out.push({ raw: buf.subarray(start, hasCr ? i - 1 : i), crlf: hasCr })
      start = i + 1
    }
  }
  if (start < buf.length) {
    const hasCr = buf[buf.length - 1] === 0x0d
    out.push({ raw: buf.subarray(start, hasCr ? buf.length - 1 : buf.length), crlf: hasCr })
  }
  return out
}

export function parseUnifiedDiffBuffer(
  rawDiff: Buffer,
  filePath: string,
  fallbackStatus: FileStatusKind = 'modified'
): FileDiff {
  const language = detectLanguage(filePath)
  const image = isImageFile(filePath)
  const hunks: DiffHunk[] = []
  let isBinary = false
  let status: FileStatusKind = fallbackStatus
  let oldPath: string | undefined
  let additions = 0
  let deletions = 0

  if (rawDiff.length === 0 || rawDiff.toString('utf-8').trim() === '') {
    return {
      path: filePath,
      isBinary: false,
      isImage: image,
      isTooLarge: false,
      status,
      additions: 0,
      deletions: 0,
      hunks: [],
      language
    }
  }

  const lines = splitBufferLines(rawDiff)
  let currentHunk: DiffHunk | null = null
  let oldLine = 0
  let newLine = 0

  for (let i = 0; i < lines.length; i += 1) {
    const { raw, crlf } = lines[i]
    const firstByte = raw.length > 0 ? raw[0] : -1

    if (!currentHunk) {
      const headerLine = raw.toString('utf-8')
      if (headerLine.startsWith('Binary files ') || headerLine === 'GIT binary patch') {
        isBinary = true
        continue
      }
      if (headerLine.startsWith('new file mode ')) {
        status = 'added'
        continue
      }
      if (headerLine.startsWith('deleted file mode ')) {
        status = 'deleted'
        continue
      }
      if (headerLine.startsWith('rename from ')) {
        status = 'renamed'
        oldPath = headerLine.slice('rename from '.length)
        continue
      }
      if (headerLine.startsWith('@@ ')) {
        const match = headerLine.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/)
        if (match) {
          const oldStart = Number(match[1])
          const oldLines = match[2] !== undefined ? Number(match[2]) : 1
          const newStart = Number(match[3])
          const newLines = match[4] !== undefined ? Number(match[4]) : 1
          const sectionHeading = (match[5] ?? '').trim()
          currentHunk = {
            index: hunks.length,
            header: headerLine,
            oldStart,
            oldLines,
            newStart,
            newLines,
            sectionHeading,
            lines: []
          }
          hunks.push(currentHunk)
          oldLine = oldStart
          newLine = newStart
        }
      }
      continue
    }

    if (firstByte === 0x40 /* '@' */ && raw.length >= 3 && raw[1] === 0x40 && raw[2] === 0x20) {
      const headerLine = raw.toString('utf-8')
      const match = headerLine.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/)
      if (match) {
        const oldStart = Number(match[1])
        const oldLines = match[2] !== undefined ? Number(match[2]) : 1
        const newStart = Number(match[3])
        const newLines = match[4] !== undefined ? Number(match[4]) : 1
        const sectionHeading = (match[5] ?? '').trim()
        currentHunk = {
          index: hunks.length,
          header: headerLine,
          oldStart,
          oldLines,
          newStart,
          newLines,
          sectionHeading,
          lines: []
        }
        hunks.push(currentHunk)
        oldLine = oldStart
        newLine = newStart
      }
      continue
    }

    if (firstByte === 0x5c /* '\\' */ && raw.toString('ascii', 0, Math.min(raw.length, 28)).startsWith('\\ No newline at end of file')) {
      const prev = currentHunk.lines[currentHunk.lines.length - 1]
      if (prev) prev.noNewline = true
      continue
    }

    const content = raw.length > 1 ? decodeDisplayLine(raw.subarray(1)) : ''
    if (firstByte === 0x2b /* '+' */) {
      currentHunk.lines.push({
        id: `h${currentHunk.index}-l${currentHunk.lines.length}`,
        type: 'add',
        content,
        oldLineNumber: null,
        newLineNumber: newLine,
        ...(crlf ? { crlf: true } : {})
      })
      newLine += 1
      additions += 1
    } else if (firstByte === 0x2d /* '-' */) {
      currentHunk.lines.push({
        id: `h${currentHunk.index}-l${currentHunk.lines.length}`,
        type: 'del',
        content,
        oldLineNumber: oldLine,
        newLineNumber: null,
        ...(crlf ? { crlf: true } : {})
      })
      oldLine += 1
      deletions += 1
    } else if (firstByte === 0x20 /* ' ' */) {
      currentHunk.lines.push({
        id: `h${currentHunk.index}-l${currentHunk.lines.length}`,
        type: 'context',
        content,
        oldLineNumber: oldLine,
        newLineNumber: newLine,
        ...(crlf ? { crlf: true } : {})
      })
      oldLine += 1
      newLine += 1
    }
  }

  return {
    path: filePath,
    oldPath,
    isBinary,
    isImage: image,
    isTooLarge: false,
    status,
    additions,
    deletions,
    hunks,
    language
  }
}

export function buildUntrackedFileDiff(
  filePath: string,
  buffer: Buffer,
  maxBytes = 2 * 1024 * 1024
): FileDiff {
  const language = detectLanguage(filePath)
  const image = isImageFile(filePath)

  if (image) {
    const mime = getImageMime(filePath)
    return {
      path: filePath,
      isBinary: true,
      isImage: true,
      isTooLarge: false,
      fileSizeBytes: buffer.length,
      status: 'untracked',
      additions: 0,
      deletions: 0,
      hunks: [],
      newImageDataUrl: `data:${mime};base64,${buffer.toString('base64')}`,
      language
    }
  }

  if (buffer.length > maxBytes) {
    return {
      path: filePath,
      isBinary: false,
      isImage: false,
      isTooLarge: true,
      fileSizeBytes: buffer.length,
      status: 'untracked',
      additions: 0,
      deletions: 0,
      hunks: [],
      language
    }
  }

  // Binary heuristic: check for NUL byte in first 8KB
  if (looksBinaryBuffer(buffer)) {
    return {
      path: filePath,
      isBinary: true,
      isImage: false,
      isTooLarge: false,
      fileSizeBytes: buffer.length,
      status: 'untracked',
      additions: 0,
      deletions: 0,
      hunks: [],
      language
    }
  }

  const text = decodeTextBuffer(buffer).text.replace(/\r\n/g, '\n')
  const rawLines = text.length === 0 ? [] : text.endsWith('\n') ? text.slice(0, -1).split('\n') : text.split('\n')
  const hasTrailingNewline = text.endsWith('\n')

  const diffLines: DiffLine[] = rawLines.map((content, idx) => ({
    id: `h0-l${idx}`,
    type: 'add',
    content,
    oldLineNumber: null,
    newLineNumber: idx + 1,
    noNewline: !hasTrailingNewline && idx === rawLines.length - 1
  }))

  const hunks: DiffHunk[] =
    diffLines.length > 0
      ? [
          {
            index: 0,
            header: `@@ -0,0 +1,${diffLines.length} @@`,
            oldStart: 0,
            oldLines: 0,
            newStart: 1,
            newLines: diffLines.length,
            sectionHeading: '',
            lines: diffLines
          }
        ]
      : []

  return {
    path: filePath,
    isBinary: false,
    isImage: false,
    isTooLarge: false,
    fileSizeBytes: buffer.length,
    status: 'untracked',
    additions: diffLines.length,
    deletions: 0,
    hunks,
    language
  }
}
