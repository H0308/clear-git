import type { CommitNode, GraphEdge, GraphRefBadge } from '@shared/git-types'

interface RawCommit {
  hash: string
  shortHash: string
  parents: string[]
  authorName: string
  authorEmail: string
  authorDate: string
  timestamp: number
  subject: string
  body: string
  decorations: string
}

const COLOR_PALETTE_SIZE = 8

function parseDecorations(decorations: string): { refs: GraphRefBadge[]; isHead: boolean } {
  const trimmed = decorations.trim()
  if (!trimmed) return { refs: [], isHead: false }

  const refs: GraphRefBadge[] = []
  let isHead = false
  const parts = trimmed.split(',').map((s) => s.trim()).filter(Boolean)

  for (const part of parts) {
    if (part.startsWith('HEAD -> ')) {
      isHead = true
      const branchName = part.slice('HEAD -> '.length).trim()
      refs.push({ name: branchName, type: 'local', current: true })
    } else if (part === 'HEAD') {
      isHead = true
      refs.push({ name: 'HEAD', type: 'head', current: true })
    } else if (part.startsWith('tag: ')) {
      refs.push({ name: part.slice('tag: '.length).trim(), type: 'tag' })
    } else if (part.includes('/')) {
      if (part.endsWith('/HEAD')) continue
      refs.push({ name: part, type: 'remote' })
    } else {
      refs.push({ name: part, type: 'local' })
    }
  }

  return { refs, isHead }
}

export function parseRawLogAndBuildGraph(rawLog: string): CommitNode[] {
  if (!rawLog.trim()) return []

  const rawRecords = rawLog.split('\x1e').filter((record) => record.trim().length > 0)
  const commits: RawCommit[] = []

  for (const record of rawRecords) {
    const fields = record.replace(/^\n+/, '').split('\x1f')
    if (fields.length < 8) continue
    const hash = fields[0].trim()
    if (!hash) continue
    const shortHash = fields[1]?.trim() || hash.slice(0, 7)
    const parents = (fields[2] ?? '').trim().split(' ').filter(Boolean)
    const authorName = fields[3] ?? ''
    const authorEmail = fields[4] ?? ''
    const authorDate = fields[5] ?? ''
    const timestamp = Number(fields[6] ?? 0) || Date.parse(authorDate) / 1000 || 0
    const subject = fields[7] ?? ''
    const body = (fields[8] ?? '').trim()
    const decorations = (fields[9] ?? '').trim()

    commits.push({
      hash,
      shortHash,
      parents,
      authorName,
      authorEmail,
      authorDate,
      timestamp,
      subject,
      body,
      decorations
    })
  }

  // Lane allocation algorithm for DAG rendering
  interface LaneSlot {
    expectedHash: string
    colorIndex: number
  }

  const activeSlots: Array<LaneSlot | null> = []
  let nextColor = 0
  const allocColor = (): number => {
    const c = nextColor % COLOR_PALETTE_SIZE
    nextColor += 1
    return c
  }

  const allocFreeLane = (expectedHash: string, colorIndex: number): number => {
    const freeIdx = activeSlots.findIndex((s) => s === null)
    if (freeIdx >= 0) {
      activeSlots[freeIdx] = { expectedHash, colorIndex }
      return freeIdx
    }
    activeSlots.push({ expectedHash, colorIndex })
    return activeSlots.length - 1
  }

  const trimTrailingNulls = (): void => {
    while (activeSlots.length > 0 && activeSlots[activeSlots.length - 1] === null) {
      activeSlots.pop()
    }
  }

  const nodes: CommitNode[] = []
  let globalMaxLanes = 1

  for (const commit of commits) {
    const lanesIn: Array<{ lane: number; colorIndex: number }> = []
    for (let idx = 0; idx < activeSlots.length; idx += 1) {
      const slot = activeSlots[idx]
      if (slot) {
        lanesIn.push({ lane: idx, colorIndex: slot.colorIndex })
      }
    }

    // Find all lanes waiting for this commit
    const matchingLanes: number[] = []
    for (let idx = 0; idx < activeSlots.length; idx += 1) {
      if (activeSlots[idx]?.expectedHash === commit.hash) {
        matchingLanes.push(idx)
      }
    }

    let lane: number
    let colorIndex: number
    if (matchingLanes.length > 0) {
      lane = matchingLanes[0]
      colorIndex = activeSlots[lane]!.colorIndex
      // Collapse duplicate lanes converging onto this commit
      for (let k = 1; k < matchingLanes.length; k += 1) {
        activeSlots[matchingLanes[k]] = null
      }
    } else {
      colorIndex = allocColor()
      lane = allocFreeLane(commit.hash, colorIndex)
    }

    const edgesToParents: GraphEdge[] = []

    if (commit.parents.length === 0) {
      // Root commit terminates its lane
      activeSlots[lane] = null
    } else {
      // First parent continues down the same lane unless another lane already tracks it
      const firstParent = commit.parents[0]
      const existingFirstIdx = activeSlots.findIndex(
        (s, idx) => idx !== lane && s?.expectedHash === firstParent
      )

      if (existingFirstIdx >= 0) {
        // Merge back into an existing lane tracking firstParent
        activeSlots[lane] = null
        edgesToParents.push({
          fromLane: lane,
          toLane: existingFirstIdx,
          colorIndex
        })
      } else {
        activeSlots[lane] = { expectedHash: firstParent, colorIndex }
        edgesToParents.push({
          fromLane: lane,
          toLane: lane,
          colorIndex
        })
      }

      // Secondary parents (merge commits) branch out to their own lanes
      for (let p = 1; p < commit.parents.length; p += 1) {
        const parentHash = commit.parents[p]
        const existingIdx = activeSlots.findIndex((s) => s?.expectedHash === parentHash)
        if (existingIdx >= 0) {
          edgesToParents.push({
            fromLane: lane,
            toLane: existingIdx,
            colorIndex: activeSlots[existingIdx]!.colorIndex
          })
        } else {
          const parentColor = allocColor()
          const targetLane = allocFreeLane(parentHash, parentColor)
          edgesToParents.push({
            fromLane: lane,
            toLane: targetLane,
            colorIndex: parentColor
          })
        }
      }
    }

    trimTrailingNulls()

    const lanesOut: Array<{ lane: number; colorIndex: number }> = []
    for (let idx = 0; idx < activeSlots.length; idx += 1) {
      const slot = activeSlots[idx]
      if (slot) {
        lanesOut.push({ lane: idx, colorIndex: slot.colorIndex })
      }
    }

    const rowMax = Math.max(
      lane + 1,
      activeSlots.length,
      ...lanesIn.map((l) => l.lane + 1),
      ...edgesToParents.map((e) => Math.max(e.fromLane, e.toLane) + 1)
    )
    if (rowMax > globalMaxLanes) {
      globalMaxLanes = rowMax
    }

    const { refs, isHead } = parseDecorations(commit.decorations)

    nodes.push({
      hash: commit.hash,
      shortHash: commit.shortHash,
      parents: commit.parents,
      authorName: commit.authorName,
      authorEmail: commit.authorEmail,
      authorDate: commit.authorDate,
      timestamp: commit.timestamp,
      subject: commit.subject,
      body: commit.body,
      refs,
      lane,
      colorIndex,
      lanesIn,
      lanesOut,
      edgesToParents,
      isHead,
      maxLanes: rowMax
    })
  }

  for (const node of nodes) {
    node.maxLanes = Math.min(globalMaxLanes, 12)
  }

  return nodes
}
