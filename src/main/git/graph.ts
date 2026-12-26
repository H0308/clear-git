import type { CommitNode, GraphEdge, GraphRefBadge, LanePairs } from '@shared/git-types'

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

type SlotLike = { colorIndex: number } | null

const NO_LANES: LanePairs = new Uint32Array(0)

/** Occupied lanes of the current slot table as `LanePairs` */
function snapshotLanes(slots: readonly SlotLike[]): LanePairs {
  let occupied = 0
  for (const slot of slots) if (slot) occupied += 1
  const list = new Uint32Array(occupied * 2)
  let i = 0
  for (let idx = 0; idx < slots.length; idx += 1) {
    const slot = slots[idx]
    if (!slot) continue
    list[i] = idx
    list[i + 1] = slot.colorIndex
    i += 2
  }
  return list
}

/** Whether the slot table's occupied lanes (and colours) are exactly `list` */
function sameLanes(slots: readonly SlotLike[], list: LanePairs): boolean {
  let i = 0
  for (let idx = 0; idx < slots.length; idx += 1) {
    const slot = slots[idx]
    if (!slot) continue
    if (i >= list.length || list[i] !== idx || list[i + 1] !== slot.colorIndex) return false
    i += 2
  }
  return i === list.length
}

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

  // Lane lists are shared between rows instead of copied per row. A row's `lanesIn` is exactly the
  // previous row's `lanesOut`, and `lanesOut` only changes when a lane opens, closes or changes
  // colour, so long linear stretches all point at one array. On vscode's full history (204k
  // commits, up to 292 parallel lanes) that is 2.6M lane entries instead of 23M, which otherwise
  // exhausted memory. `encodeCommitGraph` then pools each distinct list once for IPC.
  let prevLanesOut: LanePairs = NO_LANES

  for (const commit of commits) {
    const lanesIn = prevLanesOut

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

    const lanesOut = sameLanes(activeSlots, prevLanesOut) ? prevLanesOut : snapshotLanes(activeSlots)
    prevLanesOut = lanesOut

    // Lists are in ascending lane order, so the last entry is the widest (no spread over big arrays)
    let rowMax = Math.max(lane + 1, activeSlots.length)
    if (lanesIn.length > 0) rowMax = Math.max(rowMax, lanesIn[lanesIn.length - 2] + 1)
    for (const e of edgesToParents) rowMax = Math.max(rowMax, e.fromLane + 1, e.toLane + 1)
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

  // The full width of the loaded graph; the history view decides how much of it fits its column
  for (const node of nodes) {
    node.maxLanes = globalMaxLanes
  }

  return nodes
}
