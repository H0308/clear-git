import type { CommitNode, GraphEdge, GraphRefBadge, LanePairs } from './git-types'

/**
 * Column-oriented IPC form of `CommitNode[]`.
 *
 * Structured clone (main -> preload) and the context bridge (preload -> page) both pay per object,
 * so a full history sent as row objects (vscode: 204k rows, each with nested parents / edges / lane
 * lists) costs seconds of serialization on both sides. Here every field is one array, numbers live
 * in typed arrays (copied as raw bytes), and the shared lane lists are pooled into a single buffer.
 * Rows are only rebuilt as objects in the page, after the last copy.
 *
 * Never hand per-row typed-array *views* across a process or context boundary: cloning a view
 * copies its whole underlying buffer.
 */
export interface CommitGraphWire {
  count: number
  hash: string[]
  shortHash: string[]
  /** Space-separated parent hashes */
  parents: string[]
  authorName: string[]
  authorEmail: string[]
  authorDate: string[]
  timestamp: Float64Array
  subject: string[]
  /** `null` when no row has a body (bodies are only loaded for searches) */
  body: string[] | null
  /** `null` for rows without ref badges (the vast majority) */
  refs: Array<GraphRefBadge[] | null>
  isHead: Uint8Array
  lane: Uint32Array
  colorIndex: Uint32Array
  maxLanes: Uint32Array
  /** Row `i`'s edges are `edges[edgeStart[i] .. edgeStart[i + 1])` as (fromLane, toLane, colorIndex) triples */
  edgeStart: Uint32Array
  edges: Uint32Array
  /** Distinct lane list `k` is `lanePool[laneListStart[k] .. laneListStart[k + 1])` */
  laneListStart: Uint32Array
  lanePool: Uint32Array
  /** Per row: index of its lane list in the pool */
  lanesIn: Uint32Array
  lanesOut: Uint32Array
}

export function encodeCommitGraph(nodes: readonly CommitNode[]): CommitGraphWire {
  const count = nodes.length
  const hash = new Array<string>(count)
  const shortHash = new Array<string>(count)
  const parents = new Array<string>(count)
  const authorName = new Array<string>(count)
  const authorEmail = new Array<string>(count)
  const authorDate = new Array<string>(count)
  const timestamp = new Float64Array(count)
  const subject = new Array<string>(count)
  const body = new Array<string>(count)
  const refs = new Array<GraphRefBadge[] | null>(count)
  const isHead = new Uint8Array(count)
  const lane = new Uint32Array(count)
  const colorIndex = new Uint32Array(count)
  const maxLanes = new Uint32Array(count)
  const edgeStart = new Uint32Array(count + 1)
  const lanesIn = new Uint32Array(count)
  const lanesOut = new Uint32Array(count)

  let edgeCount = 0
  for (const node of nodes) edgeCount += node.edgesToParents.length
  const edges = new Uint32Array(edgeCount * 3)

  // Rows share lane lists by identity; give each distinct list one pool slot
  const listIndex = new Map<LanePairs, number>()
  const lists: LanePairs[] = []
  const poolIndexOf = (list: LanePairs): number => {
    let idx = listIndex.get(list)
    if (idx === undefined) {
      idx = lists.length
      lists.push(list)
      listIndex.set(list, idx)
    }
    return idx
  }

  let hasBody = false
  let e = 0
  for (let i = 0; i < count; i += 1) {
    const node = nodes[i]
    hash[i] = node.hash
    shortHash[i] = node.shortHash
    parents[i] = node.parents.join(' ')
    authorName[i] = node.authorName
    authorEmail[i] = node.authorEmail
    authorDate[i] = node.authorDate
    timestamp[i] = node.timestamp
    subject[i] = node.subject
    body[i] = node.body
    if (node.body) hasBody = true
    refs[i] = node.refs.length > 0 ? node.refs : null
    isHead[i] = node.isHead ? 1 : 0
    lane[i] = node.lane
    colorIndex[i] = node.colorIndex
    maxLanes[i] = node.maxLanes
    edgeStart[i] = e / 3
    for (const edge of node.edgesToParents) {
      edges[e] = edge.fromLane
      edges[e + 1] = edge.toLane
      edges[e + 2] = edge.colorIndex
      e += 3
    }
    lanesIn[i] = poolIndexOf(node.lanesIn)
    lanesOut[i] = poolIndexOf(node.lanesOut)
  }
  edgeStart[count] = edgeCount

  const laneListStart = new Uint32Array(lists.length + 1)
  let poolLength = 0
  for (let k = 0; k < lists.length; k += 1) {
    laneListStart[k] = poolLength
    poolLength += lists[k].length
  }
  laneListStart[lists.length] = poolLength
  const lanePool = new Uint32Array(poolLength)
  for (let k = 0; k < lists.length; k += 1) lanePool.set(lists[k], laneListStart[k])

  return {
    count,
    hash,
    shortHash,
    parents,
    authorName,
    authorEmail,
    authorDate,
    timestamp,
    subject,
    body: hasBody ? body : null,
    refs,
    isHead,
    lane,
    colorIndex,
    maxLanes,
    edgeStart,
    edges,
    laneListStart,
    lanePool,
    lanesIn,
    lanesOut
  }
}

/** Rebuilds the rows; lane lists become read-only views into the one received pool (no copies). */
export function decodeCommitGraph(wire: CommitGraphWire): CommitNode[] {
  const listCount = wire.laneListStart.length - 1
  const lists = new Array<LanePairs>(listCount)
  for (let k = 0; k < listCount; k += 1) {
    lists[k] = wire.lanePool.subarray(wire.laneListStart[k], wire.laneListStart[k + 1])
  }

  const nodes = new Array<CommitNode>(wire.count)
  for (let i = 0; i < wire.count; i += 1) {
    const edgesToParents: GraphEdge[] = []
    for (let j = wire.edgeStart[i]; j < wire.edgeStart[i + 1]; j += 1) {
      edgesToParents.push({
        fromLane: wire.edges[j * 3],
        toLane: wire.edges[j * 3 + 1],
        colorIndex: wire.edges[j * 3 + 2]
      })
    }
    const parents = wire.parents[i]
    nodes[i] = {
      hash: wire.hash[i],
      shortHash: wire.shortHash[i],
      parents: parents ? parents.split(' ') : [],
      authorName: wire.authorName[i],
      authorEmail: wire.authorEmail[i],
      authorDate: wire.authorDate[i],
      timestamp: wire.timestamp[i],
      subject: wire.subject[i],
      body: wire.body ? wire.body[i] : '',
      refs: wire.refs[i] ?? [],
      lane: wire.lane[i],
      colorIndex: wire.colorIndex[i],
      lanesIn: lists[wire.lanesIn[i]],
      lanesOut: lists[wire.lanesOut[i]],
      edgesToParents,
      isHead: wire.isHead[i] === 1,
      maxLanes: wire.maxLanes[i]
    }
  }
  return nodes
}
