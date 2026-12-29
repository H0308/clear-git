import { diffArrays } from 'diff'

export type MergeRegionKind =
  | 'unchanged'
  | 'ours-only'
  | 'theirs-only'
  | 'both-same'
  | 'conflict'

export type ConflictChoice =
  | 'unresolved'
  | 'ours'
  | 'theirs'
  | 'both-ours-first'
  | 'both-theirs-first'
  | 'manual'

export interface LineRange {
  /** 1-based inclusive start line; when endLine < startLine it marks an empty insertion point before startLine */
  startLine: number
  /** 1-based inclusive end line */
  endLine: number
}

export interface MergeRegion {
  id: string
  kind: MergeRegionKind
  /** 0-based index among conflict regions, or -1 for non-conflict regions */
  conflictIndex: number
  baseLines: string[]
  oursLines: string[]
  theirsLines: string[]
  baseRange: LineRange
  oursRange: LineRange
  theirsRange: LineRange
}

export interface TrackedConflictRange {
  conflictId: string
  /** Character offset in the CodeMirror document, or -1 if untracked (already resolved/edited externally) */
  from: number
  to: number
  /** True when the conflict resolved to 0 lines (empty deletion point) */
  empty: boolean
  /** True when an empty deletion point sits at the end of a preceding line rather than start of next line */
  atDocEnd: boolean
  choice: ConflictChoice
}

export interface ConflictMarkerBlock {
  startLine: number
  endLine: number
  from: number
  to: number
  oursLines: string[]
  theirsLines: string[]
}

export interface ThreeWayMergeModel {
  baseLines: string[]
  oursLines: string[]
  theirsLines: string[]
  regions: MergeRegion[]
  conflicts: MergeRegion[]
  initialDocText: string
  initialTracked: TrackedConflictRange[]
  canonicalDocText: string
  canonicalTracked: TrackedConflictRange[]
  loadedFromWorkingTree: boolean
  trailingNewline: boolean
}

interface BaseEdit {
  baseStart: number
  baseEnd: number
  lines: string[]
}

export function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n/g, '\n')
}

export function splitLinesPreserveMeta(text: string): { lines: string[]; trailingNewline: boolean } {
  if (text.length === 0) return { lines: [], trailingNewline: false }
  const normalized = normalizeLineEndings(text)
  if (normalized.endsWith('\n')) {
    return {
      lines: normalized.slice(0, -1).split('\n'),
      trailingNewline: true
    }
  }
  return {
    lines: normalized.split('\n'),
    trailingNewline: false
  }
}

export function serializeDocForDisk(docText: string, eol: '\r\n' | '\n'): string {
  const normalized = normalizeLineEndings(docText)
  return eol === '\r\n' ? normalized.replace(/\n/g, '\r\n') : normalized
}

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function diffToBaseEdits(baseLines: string[], sideLines: string[]): BaseEdit[] {
  const parts = diffArrays(baseLines, sideLines)
  const edits: BaseEdit[] = []
  let basePos = 0
  let pending: BaseEdit | null = null

  for (const part of parts) {
    if (part.removed) {
      if (!pending) {
        pending = { baseStart: basePos, baseEnd: basePos + part.value.length, lines: [] }
      } else {
        pending.baseEnd += part.value.length
      }
      basePos += part.value.length
    } else if (part.added) {
      if (!pending) {
        pending = { baseStart: basePos, baseEnd: basePos, lines: [...part.value] }
      } else {
        pending.lines.push(...part.value)
      }
    } else {
      if (pending) {
        edits.push(pending)
        pending = null
      }
      basePos += part.value.length
    }
  }
  if (pending) edits.push(pending)
  return edits
}

function reconstructSlice(
  baseLines: string[],
  winStart: number,
  winEnd: number,
  edits: BaseEdit[]
): string[] {
  const out: string[] = []
  let cursor = winStart
  for (const edit of edits) {
    if (edit.baseStart > cursor) {
      out.push(...baseLines.slice(cursor, edit.baseStart))
    }
    out.push(...edit.lines)
    cursor = edit.baseEnd
  }
  if (cursor < winEnd) {
    out.push(...baseLines.slice(cursor, winEnd))
  }
  return out
}

function makeRange(cursor0: number, length: number): LineRange {
  return {
    startLine: cursor0 + 1,
    endLine: cursor0 + length
  }
}

export function formatConflictMarkerLines(
  oursLines: readonly string[],
  theirsLines: readonly string[],
  oursLabel: string,
  theirsLabel: string
): string[] {
  return [
    `<<<<<<< ${oursLabel || 'HEAD'}`,
    ...oursLines,
    '=======',
    ...theirsLines,
    `>>>>>>> ${theirsLabel || 'Incoming'}`
  ]
}

export function resolveLinesForChoice(
  region: MergeRegion,
  choice: Exclude<ConflictChoice, 'manual'>,
  oursLabel: string,
  theirsLabel: string
): string[] {
  switch (choice) {
    case 'ours':
      return [...region.oursLines]
    case 'theirs':
      return [...region.theirsLines]
    case 'both-ours-first':
      return [...region.oursLines, ...region.theirsLines]
    case 'both-theirs-first':
      return [...region.theirsLines, ...region.oursLines]
    case 'unresolved':
      return formatConflictMarkerLines(region.oursLines, region.theirsLines, oursLabel, theirsLabel)
  }
}

/**
 * Scans normalized or CRLF text for Git conflict marker blocks (`<<<<<<<` / optional `|||||||` / `=======` / `>>>>>>>`).
 * Returned character offsets (`from`, `to`) are computed against LF-normalized text (matching CodeMirror's `doc`).
 */
export function findConflictMarkerBlocks(rawText: string): ConflictMarkerBlock[] {
  const text = normalizeLineEndings(rawText)
  if (!text) return []
  const lines = text.split('\n')
  const lineOffsets: number[] = new Array(lines.length)
  let offset = 0
  for (let i = 0; i < lines.length; i += 1) {
    lineOffsets[i] = offset
    offset += lines[i].length + 1
  }

  const blocks: ConflictMarkerBlock[] = []
  let i = 0
  while (i < lines.length) {
    if (!/^<{7}(?:\s|$)/.test(lines[i])) {
      i += 1
      continue
    }
    const startIdx = i
    let baseIdx = -1
    let sepIdx = -1
    let endIdx = -1
    for (let j = i + 1; j < lines.length; j += 1) {
      if (sepIdx === -1 && baseIdx === -1 && /^\|{7}(?:\s|$)/.test(lines[j])) {
        baseIdx = j
      } else if (sepIdx === -1 && /^={7}(?:\s|$)/.test(lines[j])) {
        sepIdx = j
      } else if (sepIdx !== -1 && /^>{7}(?:\s|$)/.test(lines[j])) {
        endIdx = j
        break
      } else if (/^<{7}(?:\s|$)/.test(lines[j])) {
        // Malformed nested start — abort current block and re-check from j
        break
      }
    }

    if (sepIdx !== -1 && endIdx !== -1) {
      const oursEnd = baseIdx !== -1 ? baseIdx : sepIdx
      const from = lineOffsets[startIdx]
      const to = lineOffsets[endIdx] + lines[endIdx].length
      blocks.push({
        startLine: startIdx + 1,
        endLine: endIdx + 1,
        from,
        to,
        oursLines: lines.slice(startIdx + 1, oursEnd),
        theirsLines: lines.slice(sepIdx + 1, endIdx)
      })
      i = endIdx + 1
    } else {
      i += 1
    }
  }

  return blocks
}

export function countRemainingConflictMarkers(text: string): number {
  const blocks = findConflictMarkerBlocks(text)
  if (blocks.length > 0) return blocks.length
  // Also catch dangling/incomplete markers such as an orphaned `<<<<<<<` or `>>>>>>>`
  const normalized = normalizeLineEndings(text)
  const dangling = normalized
    .split('\n')
    .filter((line) => /^(?:<{7}|={7}|\|{7}|>{7})(?:\s|$)/.test(line)).length
  return dangling > 0 ? 1 : 0
}

function buildCanonicalResult(
  regions: MergeRegion[],
  oursLabel: string,
  theirsLabel: string,
  trailingNewline: boolean
): { docText: string; tracked: TrackedConflictRange[] } {
  const resultLines: string[] = []
  const trackedLines: Array<{ conflictId: string; startLineIdx: number; endLineIdx: number }> = []

  for (const region of regions) {
    if (region.kind === 'conflict') {
      const startLineIdx = resultLines.length
      const markerLines = formatConflictMarkerLines(
        region.oursLines,
        region.theirsLines,
        oursLabel,
        theirsLabel
      )
      resultLines.push(...markerLines)
      trackedLines.push({
        conflictId: region.id,
        startLineIdx,
        endLineIdx: resultLines.length - 1
      })
    } else if (region.kind === 'theirs-only') {
      resultLines.push(...region.theirsLines)
    } else {
      resultLines.push(...region.oursLines)
    }
  }

  const lineOffsets: number[] = new Array(resultLines.length)
  let offset = 0
  for (let i = 0; i < resultLines.length; i += 1) {
    lineOffsets[i] = offset
    offset += resultLines[i].length + 1
  }

  const tracked: TrackedConflictRange[] = trackedLines.map((item) => ({
    conflictId: item.conflictId,
    from: lineOffsets[item.startLineIdx] ?? 0,
    to: (lineOffsets[item.endLineIdx] ?? 0) + (resultLines[item.endLineIdx]?.length ?? 0),
    empty: false,
    atDocEnd: false,
    choice: 'unresolved'
  }))

  const docText =
    resultLines.length === 0 ? '' : resultLines.join('\n') + (trailingNewline ? '\n' : '')

  return { docText, tracked }
}

function computeTwoWayAddAddRegions(oursLines: string[], theirsLines: string[]): MergeRegion[] {
  const parts = diffArrays(oursLines, theirsLines)
  const regions: MergeRegion[] = []
  let oursCursor = 0
  let theirsCursor = 0
  let conflictIndex = 0
  let regionIdx = 0

  let i = 0
  while (i < parts.length) {
    const part = parts[i]
    if (!part.added && !part.removed) {
      const len = part.value.length
      regions.push({
        id: `region-${regionIdx++}`,
        kind: 'unchanged',
        conflictIndex: -1,
        baseLines: [],
        oursLines: [...part.value],
        theirsLines: [...part.value],
        baseRange: makeRange(0, 0),
        oursRange: makeRange(oursCursor, len),
        theirsRange: makeRange(theirsCursor, len)
      })
      oursCursor += len
      theirsCursor += len
      i += 1
      continue
    }

    const oursChunk: string[] = []
    const theirsChunk: string[] = []
    while (i < parts.length && (parts[i].added || parts[i].removed)) {
      if (parts[i].removed) oursChunk.push(...parts[i].value)
      if (parts[i].added) theirsChunk.push(...parts[i].value)
      i += 1
    }

    regions.push({
      id: `conflict-${conflictIndex}`,
      kind: 'conflict',
      conflictIndex,
      baseLines: [],
      oursLines: oursChunk,
      theirsLines: theirsChunk,
      baseRange: makeRange(0, 0),
      oursRange: makeRange(oursCursor, oursChunk.length),
      theirsRange: makeRange(theirsCursor, theirsChunk.length)
    })
    oursCursor += oursChunk.length
    theirsCursor += theirsChunk.length
    conflictIndex += 1
  }

  return regions
}

function computeThreeWayRegions(
  baseLines: string[],
  oursLines: string[],
  theirsLines: string[]
): MergeRegion[] {
  const oursEdits = diffToBaseEdits(baseLines, oursLines)
  const theirsEdits = diffToBaseEdits(baseLines, theirsLines)
  const regions: MergeRegion[] = []

  let oi = 0
  let ti = 0
  let baseCursor = 0
  let oursCursor = 0
  let theirsCursor = 0
  let conflictIndex = 0
  let regionIdx = 0

  while (oi < oursEdits.length || ti < theirsEdits.length) {
    const nextO = oursEdits[oi]
    const nextT = theirsEdits[ti]
    const nextStart = Math.min(
      nextO ? nextO.baseStart : Number.POSITIVE_INFINITY,
      nextT ? nextT.baseStart : Number.POSITIVE_INFINITY
    )

    if (nextStart > baseCursor) {
      const len = nextStart - baseCursor
      const slice = baseLines.slice(baseCursor, nextStart)
      regions.push({
        id: `region-${regionIdx++}`,
        kind: 'unchanged',
        conflictIndex: -1,
        baseLines: slice,
        oursLines: slice,
        theirsLines: slice,
        baseRange: makeRange(baseCursor, len),
        oursRange: makeRange(oursCursor, len),
        theirsRange: makeRange(theirsCursor, len)
      })
      baseCursor += len
      oursCursor += len
      theirsCursor += len
    }

    const winStart = nextStart
    let winEnd = nextStart
    const winOurs: BaseEdit[] = []
    const winTheirs: BaseEdit[] = []

    let progress = true
    while (progress) {
      progress = false
      const emptyWin = winOurs.length === 0 && winTheirs.length === 0

      if (oi < oursEdits.length) {
        const e = oursEdits[oi]
        const belongs = emptyWin ? e.baseStart === winStart : e.baseStart <= winEnd
        if (belongs) {
          winOurs.push(e)
          if (e.baseEnd > winEnd) winEnd = e.baseEnd
          oi += 1
          progress = true
        }
      }

      if (ti < theirsEdits.length) {
        const e = theirsEdits[ti]
        const belongs =
          winOurs.length === 0 && winTheirs.length === 0
            ? e.baseStart === winStart
            : e.baseStart <= winEnd
        if (belongs) {
          winTheirs.push(e)
          if (e.baseEnd > winEnd) winEnd = e.baseEnd
          ti += 1
          progress = true
        }
      }
    }

    const baseSlice = baseLines.slice(winStart, winEnd)
    const oursSlice = reconstructSlice(baseLines, winStart, winEnd, winOurs)
    const theirsSlice = reconstructSlice(baseLines, winStart, winEnd, winTheirs)

    let kind: MergeRegionKind
    if (winOurs.length > 0 && winTheirs.length === 0) {
      kind = 'ours-only'
    } else if (winOurs.length === 0 && winTheirs.length > 0) {
      kind = 'theirs-only'
    } else if (arraysEqual(oursSlice, theirsSlice)) {
      kind = 'both-same'
    } else {
      kind = 'conflict'
    }

    const isConflict = kind === 'conflict'
    regions.push({
      id: isConflict ? `conflict-${conflictIndex}` : `region-${regionIdx++}`,
      kind,
      conflictIndex: isConflict ? conflictIndex++ : -1,
      baseLines: baseSlice,
      oursLines: oursSlice,
      theirsLines: theirsSlice,
      baseRange: makeRange(baseCursor, baseSlice.length),
      oursRange: makeRange(oursCursor, oursSlice.length),
      theirsRange: makeRange(theirsCursor, theirsSlice.length)
    })

    baseCursor += baseSlice.length
    oursCursor += oursSlice.length
    theirsCursor += theirsSlice.length
  }

  if (baseCursor < baseLines.length) {
    const len = baseLines.length - baseCursor
    const slice = baseLines.slice(baseCursor)
    regions.push({
      id: `region-${regionIdx++}`,
      kind: 'unchanged',
      conflictIndex: -1,
      baseLines: slice,
      oursLines: slice,
      theirsLines: slice,
      baseRange: makeRange(baseCursor, len),
      oursRange: makeRange(oursCursor, len),
      theirsRange: makeRange(theirsCursor, len)
    })
  }

  return regions
}

function stripMarkerHeaders(text: string): string {
  return normalizeLineEndings(text)
    .split('\n')
    .map((line) => {
      if (/^<{7}(?:\s|$)/.test(line)) return '<<<<<<<'
      if (/^={7}(?:\s|$)/.test(line)) return '======='
      if (/^>{7}(?:\s|$)/.test(line)) return '>>>>>>>'
      return line
    })
    .join('\n')
}

export function buildThreeWayMergeModel(params: {
  baseContent: string | null
  oursContent: string
  theirsContent: string
  workingContent: string | null
  oursLabel: string
  theirsLabel: string
}): ThreeWayMergeModel {
  const oursMeta = splitLinesPreserveMeta(params.oursContent)
  const theirsMeta = splitLinesPreserveMeta(params.theirsContent)
  const baseMeta =
    params.baseContent !== null ? splitLinesPreserveMeta(params.baseContent) : null
  const workingMeta =
    params.workingContent !== null ? splitLinesPreserveMeta(params.workingContent) : null

  const trailingNewline =
    workingMeta?.trailingNewline ?? oursMeta.trailingNewline ?? theirsMeta.trailingNewline

  const regions =
    baseMeta !== null
      ? computeThreeWayRegions(baseMeta.lines, oursMeta.lines, theirsMeta.lines)
      : computeTwoWayAddAddRegions(oursMeta.lines, theirsMeta.lines)

  const conflicts = regions.filter((r) => r.kind === 'conflict')
  const canonical = buildCanonicalResult(
    regions,
    params.oursLabel,
    params.theirsLabel,
    trailingNewline
  )

  if (params.workingContent === null) {
    return {
      baseLines: baseMeta?.lines ?? [],
      oursLines: oursMeta.lines,
      theirsLines: theirsMeta.lines,
      regions,
      conflicts,
      initialDocText: canonical.docText,
      initialTracked: canonical.tracked,
      canonicalDocText: canonical.docText,
      canonicalTracked: canonical.tracked,
      loadedFromWorkingTree: false,
      trailingNewline
    }
  }

  const workingNormalized = normalizeLineEndings(params.workingContent)
  const workingBlocks = findConflictMarkerBlocks(workingNormalized)

  // Match working-tree marker blocks back to 3-way conflict regions so existing partial edits are preserved
  const usedBlockIndices = new Set<number>()
  let matchedCount = 0
  let searchFrom = 0
  const workingTracked: TrackedConflictRange[] = conflicts.map((conflict) => {
    let matchedIdx = -1
    for (let idx = searchFrom; idx < workingBlocks.length; idx += 1) {
      if (usedBlockIndices.has(idx)) continue
      const b = workingBlocks[idx]
      if (arraysEqual(b.oursLines, conflict.oursLines) && arraysEqual(b.theirsLines, conflict.theirsLines)) {
        matchedIdx = idx
        break
      }
    }
    if (matchedIdx !== -1) {
      usedBlockIndices.add(matchedIdx)
      searchFrom = matchedIdx + 1
      matchedCount += 1
      const b = workingBlocks[matchedIdx]
      return {
        conflictId: conflict.id,
        from: b.from,
        to: b.to,
        empty: false,
        atDocEnd: false,
        choice: 'unresolved'
      }
    }
    return {
      conflictId: conflict.id,
      from: -1,
      to: -1,
      empty: false,
      atDocEnd: false,
      choice: 'manual'
    }
  })

  // If working tree matches the canonical 3-way merge text (ignoring Git's branch header text),
  // treat it as a clean initial conflict state without flagging "loaded from modified working tree".
  const isFreshGitConflict =
    matchedCount === conflicts.length &&
    workingBlocks.length === conflicts.length &&
    stripMarkerHeaders(workingNormalized) === stripMarkerHeaders(canonical.docText)

  if (isFreshGitConflict) {
    return {
      baseLines: baseMeta?.lines ?? [],
      oursLines: oursMeta.lines,
      theirsLines: theirsMeta.lines,
      regions,
      conflicts,
      initialDocText: workingNormalized,
      initialTracked: workingTracked,
      canonicalDocText: canonical.docText,
      canonicalTracked: canonical.tracked,
      loadedFromWorkingTree: false,
      trailingNewline
    }
  }

  return {
    baseLines: baseMeta?.lines ?? [],
    oursLines: oursMeta.lines,
    theirsLines: theirsMeta.lines,
    regions,
    conflicts,
    initialDocText: workingNormalized,
    initialTracked: workingTracked,
    canonicalDocText: canonical.docText,
    canonicalTracked: canonical.tracked,
    loadedFromWorkingTree: true,
    trailingNewline
  }
}
