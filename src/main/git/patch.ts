import type { DiffHunk, DiffLine, DiffLineType, FileStatusKind } from '@shared/git-types'

export type PatchApplyMode = 'stage' | 'unstage' | 'discard'

export interface RawDiffLine {
  id: string
  type: DiffLineType
  rawContent: Buffer
  noNewline?: boolean
  crlf?: boolean
}

export interface RawDiffHunk {
  index: number
  oldStart: number
  newStart: number
  lines: RawDiffLine[]
}

export interface ParsedRawDiffForPatch {
  isCombined: boolean
  status: FileStatusKind
  fileMode?: string
  oldPath?: string
  hunks: RawDiffHunk[]
}

const NL_BYTE = Buffer.from([0x0a])
const CR_BYTE = Buffer.from([0x0d])
const SPACE_BYTE = Buffer.from([0x20])
const PLUS_BYTE = Buffer.from([0x2b])
const MINUS_BYTE = Buffer.from([0x2d])
const NO_NEWLINE_LINE = Buffer.from('\\ No newline at end of file\n', 'ascii')

function splitRawBufferLines(buf: Buffer): Array<{ raw: Buffer; crlf: boolean }> {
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

export function parseRawUnifiedDiffForPatch(rawDiff: Buffer): ParsedRawDiffForPatch {
  const lines = splitRawBufferLines(rawDiff)
  const hunks: RawDiffHunk[] = []
  let currentHunk: RawDiffHunk | null = null
  let isCombined = false
  let status: FileStatusKind = 'modified'
  let fileMode: string | undefined
  let oldPath: string | undefined

  for (const { raw, crlf } of lines) {
    const firstByte = raw.length > 0 ? raw[0] : -1
    if (!currentHunk) {
      const header = raw.toString('utf-8')
      if (header.startsWith('diff --cc ') || header.startsWith('diff --combined ')) {
        isCombined = true
        status = 'unmerged'
        continue
      }
      const modeMatch = /^(?:new|deleted) file mode ([0-7]{6})$/.exec(header)
      if (modeMatch) {
        fileMode = modeMatch[1]
        status = header.startsWith('new ') ? 'added' : 'deleted'
        continue
      }
      if (header.startsWith('rename from ')) {
        status = 'renamed'
        oldPath = header.slice('rename from '.length)
        continue
      }
      if (header.startsWith('@@ ')) {
        const match = header.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/)
        if (match) {
          currentHunk = {
            index: hunks.length,
            oldStart: Number(match[1]),
            newStart: Number(match[3]),
            lines: []
          }
          hunks.push(currentHunk)
        }
      }
      continue
    }

    if (firstByte === 0x40 /* '@' */ && raw.length >= 3 && raw[1] === 0x40 && raw[2] === 0x20) {
      const header = raw.toString('utf-8')
      const match = header.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/)
      if (match) {
        currentHunk = {
          index: hunks.length,
          oldStart: Number(match[1]),
          newStart: Number(match[3]),
          lines: []
        }
        hunks.push(currentHunk)
      }
      continue
    }

    if (firstByte === 0x5c /* '\\' */ && raw.toString('ascii', 0, Math.min(raw.length, 28)).startsWith('\\ No newline at end of file')) {
      const prev = currentHunk.lines[currentHunk.lines.length - 1]
      if (prev) prev.noNewline = true
      continue
    }

    const rawContent = raw.length > 1 ? raw.subarray(1) : Buffer.alloc(0)
    if (firstByte === 0x2b /* '+' */) {
      currentHunk.lines.push({
        id: `h${currentHunk.index}-l${currentHunk.lines.length}`,
        type: 'add',
        rawContent,
        ...(crlf ? { crlf: true } : {})
      })
    } else if (firstByte === 0x2d /* '-' */) {
      currentHunk.lines.push({
        id: `h${currentHunk.index}-l${currentHunk.lines.length}`,
        type: 'del',
        rawContent,
        ...(crlf ? { crlf: true } : {})
      })
    } else if (firstByte === 0x20 /* ' ' */) {
      currentHunk.lines.push({
        id: `h${currentHunk.index}-l${currentHunk.lines.length}`,
        type: 'context',
        rawContent,
        ...(crlf ? { crlf: true } : {})
      })
    }
  }

  return { isCombined, status, fileMode, oldPath, hunks }
}

function formatPatchPath(prefix: 'a/' | 'b/', rawPath: string): string {
  const full = `${prefix}${rawPath}`
  // Quote paths containing characters that git apply expects C-quoted (tabs, quotes, backslashes, newlines).
  if (/["\\\t\r\n]/.test(full)) {
    const escaped = full
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/\t/g, '\\t')
      .replace(/\r/g, '\\r')
      .replace(/\n/g, '\\n')
    return `"${escaped}"`
  }
  return full
}

function formatPatchLine(marker: ' ' | '+' | '-', line: DiffLine): string[] {
  const ending = line.crlf ? '\r' : ''
  const out = [`${marker}${line.content}${ending}`]
  if (line.noNewline) out.push('\\ No newline at end of file')
  return out
}

function buildHunkSection(
  hunk: DiffHunk,
  selectedLineIds: string[] | undefined,
  mode: PatchApplyMode,
  runningDelta: number
): { section: string; nextDelta: number } {
  if (selectedLineIds !== undefined && selectedLineIds.length === 0) {
    throw new Error('No changed lines selected for patch operation')
  }
  const isWholeHunk = selectedLineIds === undefined
  const selectedSet = new Set(selectedLineIds ?? [])
  const isReverse = mode === 'unstage' || mode === 'discard'

  const outputLines: string[] = []
  let oldCount = 0
  let newCount = 0
  let hasChangedLine = false

  for (const line of hunk.lines) {
    const isSelected = isWholeHunk || selectedSet.has(line.id)

    if (line.type === 'context') {
      outputLines.push(...formatPatchLine(' ', line))
      oldCount += 1
      newCount += 1
      continue
    }

    if (line.type === 'add') {
      if (isSelected) {
        outputLines.push(...formatPatchLine('+', line))
        newCount += 1
        hasChangedLine = true
      } else if (isReverse) {
        // In reverse mode, unselected added lines exist in the target file and stay unchanged.
        outputLines.push(...formatPatchLine(' ', line))
        oldCount += 1
        newCount += 1
      }
      // In forward mode, unselected added lines do not exist yet and are omitted.
      continue
    }

    if (line.type === 'del') {
      if (isSelected) {
        outputLines.push(...formatPatchLine('-', line))
        oldCount += 1
        hasChangedLine = true
      } else if (!isReverse) {
        // In forward mode, unselected deleted lines still exist in index and stay unchanged.
        outputLines.push(...formatPatchLine(' ', line))
        oldCount += 1
        newCount += 1
      }
      // In reverse mode, unselected deleted lines are absent from target file and omitted.
    }
  }

  if (!hasChangedLine) {
    throw new Error('No changed lines selected for patch operation')
  }

  let oldStart: number
  let newStart: number
  let nextDelta: number

  if (isReverse) {
    // For `git apply -R`, the current file being patched matches the `+` side (`hunk.newStart`).
    newStart = newCount === 0 && hunk.newStart === 0 ? 0 : Math.max(1, hunk.newStart)
    if (oldCount === 0) {
      oldStart = 0
    } else if (newStart === 0) {
      oldStart = 1
    } else {
      oldStart = Math.max(1, newStart + runningDelta)
    }
    nextDelta = runningDelta + (oldCount - newCount)
  } else {
    // For forward `git apply`, the current file being patched matches the `-` side (`hunk.oldStart`).
    oldStart = oldCount === 0 && hunk.oldStart === 0 ? 0 : Math.max(1, hunk.oldStart)
    if (newCount === 0) {
      newStart = 0
    } else if (oldStart === 0) {
      newStart = 1
    } else {
      newStart = Math.max(1, oldStart + runningDelta)
    }
    nextDelta = runningDelta + (newCount - oldCount)
  }

  return {
    section: [`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`, ...outputLines].join('\n'),
    nextDelta
  }
}

/**
 * Builds a valid unified patch for either an entire hunk or a subset of changed lines.
 */
export function buildPartialUnifiedPatch(params: {
  filePath: string
  oldPath?: string
  hunk: DiffHunk
  selectedLineIds?: string[]
  mode: PatchApplyMode
}): string {
  return buildMultiHunkUnifiedPatch({
    filePath: params.filePath,
    oldPath: params.oldPath,
    selections: [{ hunk: params.hunk, selectedLineIds: params.selectedLineIds }],
    mode: params.mode
  })
}

/**
 * Builds a single atomic unified patch spanning one or more hunks in ascending hunk order,
 * tracking cumulative line-count deltas so subsequent hunks stay aligned when earlier hunks
 * are partially selected.
 */
export function buildMultiHunkUnifiedPatch(params: {
  filePath: string
  oldPath?: string
  fileChange?: { kind: 'added' | 'deleted'; fileMode: string; allChangesSelected: boolean }
  selections: Array<{ hunk: DiffHunk; selectedLineIds?: string[] }>
  mode: PatchApplyMode
}): string {
  const { filePath, oldPath, selections, mode } = params
  if (selections.length === 0) {
    throw new Error('No changed lines selected for patch operation')
  }

  const sorted = [...selections].sort((a, b) => a.hunk.index - b.hunk.index)
  const fromPath = formatPatchPath('a/', oldPath || filePath)
  const toPath = formatPatchPath('b/', filePath)

  const headerLines = [`diff --git ${fromPath} ${toPath}`]
  const change = params.fileChange
  const create = change?.kind === 'added' && (mode === 'stage' || change.allChangesSelected)
  const remove = change?.kind === 'deleted' && (mode !== 'stage' || change.allChangesSelected)
  if (create) headerLines.push(`new file mode ${change.fileMode}`)
  if (remove) headerLines.push(`deleted file mode ${change.fileMode}`)
  headerLines.push(`--- ${create ? '/dev/null' : fromPath}`, `+++ ${remove ? '/dev/null' : toPath}`)

  let runningDelta = 0
  const sections: string[] = []
  for (const sel of sorted) {
    const built = buildHunkSection(sel.hunk, sel.selectedLineIds, mode, runningDelta)
    sections.push(built.section)
    runningDelta = built.nextDelta
  }
  return `${[...headerLines, ...sections].join('\n')}\n`
}

function pushRawPatchLine(chunks: Buffer[], marker: Buffer, line: RawDiffLine): void {
  chunks.push(marker)
  if (line.rawContent.length > 0) chunks.push(line.rawContent)
  if (line.crlf) chunks.push(CR_BYTE)
  chunks.push(NL_BYTE)
  if (line.noNewline) chunks.push(NO_NEWLINE_LINE)
}

function buildRawHunkSection(
  hunk: RawDiffHunk,
  selectedLineIds: string[] | undefined,
  mode: PatchApplyMode,
  runningDelta: number
): { chunks: Buffer[]; nextDelta: number } {
  if (selectedLineIds !== undefined && selectedLineIds.length === 0) {
    throw new Error('No changed lines selected for patch operation')
  }
  const isWholeHunk = selectedLineIds === undefined
  const selectedSet = new Set(selectedLineIds ?? [])
  const isReverse = mode === 'unstage' || mode === 'discard'

  const lineChunks: Buffer[] = []
  let oldCount = 0
  let newCount = 0
  let hasChangedLine = false

  for (const line of hunk.lines) {
    const isSelected = isWholeHunk || selectedSet.has(line.id)

    if (line.type === 'context') {
      pushRawPatchLine(lineChunks, SPACE_BYTE, line)
      oldCount += 1
      newCount += 1
      continue
    }

    if (line.type === 'add') {
      if (isSelected) {
        pushRawPatchLine(lineChunks, PLUS_BYTE, line)
        newCount += 1
        hasChangedLine = true
      } else if (isReverse) {
        pushRawPatchLine(lineChunks, SPACE_BYTE, line)
        oldCount += 1
        newCount += 1
      }
      continue
    }

    if (line.type === 'del') {
      if (isSelected) {
        pushRawPatchLine(lineChunks, MINUS_BYTE, line)
        oldCount += 1
        hasChangedLine = true
      } else if (!isReverse) {
        pushRawPatchLine(lineChunks, SPACE_BYTE, line)
        oldCount += 1
        newCount += 1
      }
    }
  }

  if (!hasChangedLine) {
    throw new Error('No changed lines selected for patch operation')
  }

  let oldStart: number
  let newStart: number
  let nextDelta: number

  if (isReverse) {
    newStart = newCount === 0 && hunk.newStart === 0 ? 0 : Math.max(1, hunk.newStart)
    if (oldCount === 0) {
      oldStart = 0
    } else if (newStart === 0) {
      oldStart = 1
    } else {
      oldStart = Math.max(1, newStart + runningDelta)
    }
    nextDelta = runningDelta + (oldCount - newCount)
  } else {
    oldStart = oldCount === 0 && hunk.oldStart === 0 ? 0 : Math.max(1, hunk.oldStart)
    if (newCount === 0) {
      newStart = 0
    } else if (oldStart === 0) {
      newStart = 1
    } else {
      newStart = Math.max(1, oldStart + runningDelta)
    }
    nextDelta = runningDelta + (newCount - oldCount)
  }

  const hunkHeader = Buffer.from(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@\n`, 'utf-8')
  return { chunks: [hunkHeader, ...lineChunks], nextDelta }
}

/**
 * Byte-preserving unified patch builder that slices raw diff content buffers directly,
 * preventing any character-set transcoding on non-UTF-8 repositories.
 */
export function buildMultiHunkUnifiedPatchBuffer(params: {
  filePath: string
  oldPath?: string
  fileChange?: { kind: 'added' | 'deleted'; fileMode: string; allChangesSelected: boolean }
  selections: Array<{ hunk: RawDiffHunk; selectedLineIds?: string[] }>
  mode: PatchApplyMode
}): Buffer {
  const { filePath, oldPath, selections, mode } = params
  if (selections.length === 0) {
    throw new Error('No changed lines selected for patch operation')
  }

  const sorted = [...selections].sort((a, b) => a.hunk.index - b.hunk.index)
  const fromPath = formatPatchPath('a/', oldPath || filePath)
  const toPath = formatPatchPath('b/', filePath)

  const headerLines = [`diff --git ${fromPath} ${toPath}`]
  const change = params.fileChange
  const create = change?.kind === 'added' && (mode === 'stage' || change.allChangesSelected)
  const remove = change?.kind === 'deleted' && (mode !== 'stage' || change.allChangesSelected)
  if (create) headerLines.push(`new file mode ${change.fileMode}`)
  if (remove) headerLines.push(`deleted file mode ${change.fileMode}`)
  headerLines.push(`--- ${create ? '/dev/null' : fromPath}`, `+++ ${remove ? '/dev/null' : toPath}`)

  const chunks: Buffer[] = [Buffer.from(`${headerLines.join('\n')}\n`, 'utf-8')]
  let runningDelta = 0
  for (const sel of sorted) {
    const built = buildRawHunkSection(sel.hunk, sel.selectedLineIds, mode, runningDelta)
    chunks.push(...built.chunks)
    runningDelta = built.nextDelta
  }
  return Buffer.concat(chunks)
}
