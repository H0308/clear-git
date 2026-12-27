import type { DiffHunk, DiffLine } from '@shared/git-types'

export type PatchApplyMode = 'stage' | 'unstage' | 'discard'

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
