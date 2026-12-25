import type { DiffHunk } from '@shared/git-types'

export type PatchApplyMode = 'stage' | 'unstage' | 'discard'

/**
 * Builds a valid unified patch for either an entire hunk or a subset of changed lines.
 *
 * - `stage` (forward apply onto index with `git apply --cached --unidiff-zero`):
 *   unselected additions are omitted; unselected deletions become context lines.
 * - `unstage` / `discard` (reverse apply with `git apply -R [--cached] --unidiff-zero`):
 *   unselected additions become context lines; unselected deletions are omitted.
 */
export function buildPartialUnifiedPatch(params: {
  filePath: string
  oldPath?: string
  hunk: DiffHunk
  selectedLineIds?: string[]
  mode: PatchApplyMode
}): string {
  const { filePath, oldPath, hunk, selectedLineIds, mode } = params
  const isWholeHunk = !selectedLineIds || selectedLineIds.length === 0
  const selectedSet = new Set(selectedLineIds ?? [])
  const isReverse = mode === 'unstage' || mode === 'discard'

  const outputLines: string[] = []
  let oldCount = 0
  let newCount = 0
  let hasChangedLine = false

  for (const line of hunk.lines) {
    const isSelected = isWholeHunk || selectedSet.has(line.id)

    if (line.type === 'context') {
      outputLines.push(` ${line.content}`)
      if (line.noNewline) outputLines.push('\\ No newline at end of file')
      oldCount += 1
      newCount += 1
      continue
    }

    if (line.type === 'add') {
      if (isSelected) {
        outputLines.push(`+${line.content}`)
        if (line.noNewline) outputLines.push('\\ No newline at end of file')
        newCount += 1
        hasChangedLine = true
      } else if (isReverse) {
        // In reverse mode, unselected added lines exist in the target file and stay unchanged.
        outputLines.push(` ${line.content}`)
        if (line.noNewline) outputLines.push('\\ No newline at end of file')
        oldCount += 1
        newCount += 1
      }
      // In forward mode, unselected added lines do not exist yet and are omitted.
      continue
    }

    if (line.type === 'del') {
      if (isSelected) {
        outputLines.push(`-${line.content}`)
        if (line.noNewline) outputLines.push('\\ No newline at end of file')
        oldCount += 1
        hasChangedLine = true
      } else if (!isReverse) {
        // In forward mode, unselected deleted lines still exist in index and stay unchanged.
        outputLines.push(` ${line.content}`)
        if (line.noNewline) outputLines.push('\\ No newline at end of file')
        oldCount += 1
        newCount += 1
      }
      // In reverse mode, unselected deleted lines are absent from target file and omitted.
    }
  }

  if (!hasChangedLine) {
    throw new Error('No changed lines selected for patch operation')
  }

  const fromPath = (oldPath || filePath).replace(/\\/g, '/')
  const toPath = filePath.replace(/\\/g, '/')

  const oldStart = oldCount === 0 && hunk.oldStart === 0 ? 0 : Math.max(1, hunk.oldStart)
  const newStart = newCount === 0 && hunk.newStart === 0 ? 0 : Math.max(1, hunk.newStart)

  const headerLines = [
    `diff --git a/${fromPath} b/${toPath}`,
    `--- a/${fromPath}`,
    `+++ b/${toPath}`,
    `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`
  ]

  return `${[...headerLines, ...outputLines].join('\n')}\n`
}
