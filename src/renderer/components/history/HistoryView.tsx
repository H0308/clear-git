import { AssistantMenuItem, attachAssistantContext, useAssistantAvailable } from '@renderer/components/ai/AssistantContextAction'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  Bot,
  Check,
  Copy,
  FileClock,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequestArrow,
  GitPullRequestDraft,
  History,
  Loader2,
  MessageSquareText,
  Plus,
  RotateCcw,
  Search,
  Tag,
  Undo2,
  X
} from 'lucide-react'
import type { CommitNode, LanePairs, ResetMode } from '@shared/git-types'
import type { LocaleCode } from '@shared/settings-types'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { DIFF_PANE_MIN_PX, usePanelMinSize } from '@renderer/hooks/usePanelMinSize'
import { formatRelativeTime } from '@renderer/i18n'
import { StatusBadge } from '@renderer/components/ui/primitives'
import { AuthorAvatar } from '@renderer/components/ui/AuthorAvatar'
import { FileTypeIcon } from '@renderer/components/ui/FileTypeIcon'
import { DiffViewer } from '@renderer/components/diff/DiffViewer'
import { cn, getGraphColor, splitFilePath } from '@renderer/utils/cn'

const ROW_HEIGHT = 32
const FOOTER_HEIGHT = 40
const LANE_WIDTH = 16
const GRAPH_PAD_LEFT = 12

function expandLanePairs(pairs: LanePairs): Array<{ lane: number; colorIndex: number }> {
  const list: Array<{ lane: number; colorIndex: number }> = []
  for (let i = 0; i + 1 < pairs.length; i += 2) {
    list.push({ lane: pairs[i], colorIndex: pairs[i + 1] })
  }
  return list
}

/** Graph column width (px) that holds `lanes` lane positions */
const graphWidthForLanes = (lanes: number): number =>
  Math.max(lanes, 1) * LANE_WIDTH + GRAPH_PAD_LEFT + 8
/** Lane positions that fit in a graph column `width` px wide */
const lanesForGraphWidth = (width: number): number =>
  Math.max(1, Math.floor((width - GRAPH_PAD_LEFT - 8) / LANE_WIDTH))
/** Lanes shown before the column starts scrolling, unless the user widens it */
const DEFAULT_GRAPH_LANES = 12
/** Narrowest column */
const MIN_GRAPH_LANES = 2
/** Room kept right of the graph for ref badges, the subject and the author / date / hash columns */
const GRAPH_RESERVED_RIGHT = 480
const GRAPH_WIDTH_STORAGE_KEY = 'cleargit:history-graph-width'
/** CSS variable (set on the commit list) holding the graph's horizontal scroll offset in px */
const GRAPH_SCROLL_VAR = '--graph-scroll'
/** Distance of an edge-pinned commit dot from the column edge */
const PIN_INSET = 6

/** The visible part of a horizontally scrolled graph, in lane indexes (inclusive) */
interface GraphLaneWindow {
  first: number
  last: number
}

const FULL_LANE_WINDOW: GraphLaneWindow = { first: 0, last: Number.POSITIVE_INFINITY }

function CommitDot({ node, cx, cy }: { node: CommitNode; cx: number; cy: number }) {
  const color = getGraphColor(node.colorIndex)
  if (node.isHead) {
    return (
      <>
        <circle cx={cx} cy={cy} r={6} fill={color} fillOpacity={0.22} />
        <circle cx={cx} cy={cy} r={4} fill="var(--bg-app)" stroke={color} strokeWidth={2.2} />
      </>
    )
  }
  if (node.parents.length > 1) {
    return <circle cx={cx} cy={cy} r={4} fill="var(--bg-app)" stroke={color} strokeWidth={2} />
  }
  return <circle cx={cx} cy={cy} r={3.5} fill={color} />
}

/**
 * One row of the commit graph inside a `viewWidth`-px column. A graph wider than the column is
 * drawn at full width and slid left by the list's `--graph-scroll` (so horizontal scrolling never
 * re-renders rows); only lanes in `window` (plus one either side) are drawn. A commit whose lane
 * is scrolled out of view gets its dot pinned to that edge, so every row still shows its commit.
 */
const CommitGraphSvg = React.memo(function CommitGraphSvg({
  node,
  viewWidth,
  window: view
}: {
  node: CommitNode
  viewWidth: number
  window: GraphLaneWindow
}) {
  const fullWidth = graphWidthForLanes(node.maxLanes)
  const scrollable = fullWidth > viewWidth
  const xOf = (lane: number) => GRAPH_PAD_LEFT + lane * LANE_WIDTH
  const cy = ROW_HEIGHT / 2
  const cx = xOf(node.lane)

  // Skip lanes outside the window; a curve is kept while either end is (nearly) in view
  const lo = view.first - 1
  const hi = view.last + 1
  const near = (lane: number) => lane >= lo && lane <= hi
  const spans = (a: number, b: number) => Math.max(a, b) >= lo && Math.min(a, b) <= hi
  const pin = node.lane < view.first ? 'left' : node.lane > view.last ? 'right' : null

  // Rows store lanes as shared flat pairs; expand them only for the (few) rows actually rendered
  const lanesIn = expandLanePairs(node.lanesIn)
  const lanesOut = expandLanePairs(node.lanesOut)
  const inSet = new Set(lanesIn.map((l) => l.lane))
  const outSet = new Set(lanesOut.map((l) => l.lane))

  const graph = (
    <svg
      width={fullWidth}
      height={ROW_HEIGHT}
      className="shrink-0"
      aria-hidden="true"
      style={
        scrollable
          ? { transform: `translateX(calc(var(${GRAPH_SCROLL_VAR}, 0px) * -1))` }
          : undefined
      }
    >
      {lanesIn.map((l) => {
        if (!spans(l.lane, outSet.has(l.lane) ? l.lane : node.lane)) return null
        const x = xOf(l.lane)
        const color = getGraphColor(l.colorIndex)
        if (l.lane === node.lane) {
          return (
            <line
              key={`in-${l.lane}`}
              x1={x}
              y1={0}
              x2={x}
              y2={cy}
              stroke={color}
              strokeWidth={1.75}
            />
          )
        }
        if (outSet.has(l.lane)) {
          return (
            <line
              key={`pass-${l.lane}`}
              x1={x}
              y1={0}
              x2={x}
              y2={ROW_HEIGHT}
              stroke={color}
              strokeWidth={1.75}
              strokeOpacity={0.78}
            />
          )
        }
        return (
          <path
            key={`conv-${l.lane}`}
            d={`M ${x} 0 C ${x} ${cy}, ${cx} ${cy * 0.4}, ${cx} ${cy}`}
            fill="none"
            stroke={color}
            strokeWidth={1.75}
          />
        )
      })}

      {node.edgesToParents.map((edge, idx) => {
        if (!spans(edge.fromLane, edge.toLane)) return null
        const x1 = xOf(edge.fromLane)
        const x2 = xOf(edge.toLane)
        const color = getGraphColor(edge.colorIndex)
        if (x1 === x2) {
          return (
            <line
              key={`edge-${idx}`}
              x1={x1}
              y1={cy}
              x2={x2}
              y2={ROW_HEIGHT}
              stroke={color}
              strokeWidth={1.75}
            />
          )
        }
        return (
          <path
            key={`edge-${idx}`}
            d={`M ${x1} ${cy} C ${x1} ${ROW_HEIGHT * 0.85}, ${x2} ${cy}, ${x2} ${ROW_HEIGHT}`}
            fill="none"
            stroke={color}
            strokeWidth={1.75}
          />
        )
      })}

      {lanesOut.map((l) => {
        if (inSet.has(l.lane) || node.edgesToParents.some((e) => e.toLane === l.lane)) return null
        if (!near(l.lane)) return null
        const x = xOf(l.lane)
        return (
          <line
            key={`out-${l.lane}`}
            x1={x}
            y1={cy}
            x2={x}
            y2={ROW_HEIGHT}
            stroke={getGraphColor(l.colorIndex)}
            strokeWidth={1.75}
          />
        )
      })}

      {!pin && <CommitDot node={node} cx={cx} cy={cy} />}
    </svg>
  )

  if (!scrollable) return graph

  return (
    <div className="relative shrink-0 overflow-hidden" style={{ width: viewWidth, height: ROW_HEIGHT }}>
      {graph}
      {pin && (
        <svg
          width={viewWidth}
          height={ROW_HEIGHT}
          className="pointer-events-none absolute inset-0"
          aria-hidden="true"
        >
          <CommitDot
            node={node}
            cx={pin === 'left' ? PIN_INSET : viewWidth - PIN_INSET}
            cy={cy}
          />
        </svg>
      )}
    </div>
  )
})

interface CommitRowProps {
  node: CommitNode
  /** Graph column width (px) */
  graphViewWidth: number
  /** Lanes currently scrolled into view */
  graphWindow: GraphLaneWindow
  isSelected: boolean
  locale: LocaleCode
  primaryRemoteUrl?: string
  authorHashes?: string[]
  onSelect: (hash: string) => void
  onContextMenu: (e: React.MouseEvent, node: CommitNode) => void
}

const CommitRow = React.memo(function CommitRow({
  node,
  graphViewWidth,
  graphWindow,
  isSelected,
  locale,
  primaryRemoteUrl,
  authorHashes,
  onSelect,
  onContextMenu
}: CommitRowProps) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(node.hash)}
      onContextMenu={(e) => onContextMenu(e, node)}
      onKeyDown={(e) => e.key === 'Enter' && onSelect(node.hash)}
      className={cn(
        'flex h-[32px] items-center px-3 text-xs cursor-pointer border-b border-border-subtle/50',
        isSelected
          ? 'bg-bg-selected text-fg-primary'
          : 'text-fg-secondary hover:bg-bg-hover'
      )}
    >
      <div className="flex flex-1 min-w-0 items-center gap-1.5 overflow-hidden">
        <CommitGraphSvg node={node} viewWidth={graphViewWidth} window={graphWindow} />

        {node.refs.length > 0 && (() => {
          const visibleRefs = node.refs.slice(0, 2)
          const extraRefs = node.refs.slice(2)
          return (
            <div className="flex items-center gap-1 min-w-0 max-w-[66%]">
              {visibleRefs.map((ref) => (
                <span
                  key={`${ref.type}-${ref.name}`}
                  title={ref.name}
                  className={cn(
                    'inline-flex min-w-[42px] shrink max-w-[130px] items-center gap-1 whitespace-nowrap rounded px-1.5 py-[1px] text-[10px] font-medium leading-[1.4] border overflow-hidden',
                    ref.current
                      ? 'border-accent-solid bg-accent-solid text-accent-fg'
                      : ref.type === 'local'
                        ? 'border-status-added bg-status-addedBg text-status-added'
                        : ref.type === 'remote'
                          ? 'border-status-renamed bg-status-renamedBg text-status-renamed'
                          : ref.type === 'tag'
                            ? 'border-status-modified bg-status-modifiedBg text-status-modified'
                            : 'border-border-default bg-bg-elevated text-fg-primary'
                  )}
                >
                  {ref.type === 'tag' ? (
                    <Tag className="h-2.5 w-2.5 shrink-0" />
                  ) : (
                    <GitBranch className="h-2.5 w-2.5 shrink-0" />
                  )}
                  <span className="min-w-0 truncate">{ref.name}</span>
                </span>
              ))}
              {extraRefs.length > 0 && (
                <span
                  title={extraRefs.map((r) => r.name).join('\n')}
                  className="inline-flex shrink-0 items-center rounded border border-border-default bg-bg-elevated px-1.5 py-[1px] font-mono text-[10px] font-medium leading-[1.4] text-fg-muted"
                >
                  +{extraRefs.length}
                </span>
              )}
            </div>
          )
        })()}

        <span
          title={node.body ? `${node.subject}\n\n${node.body}` : node.subject}
          className={cn(
            'flex-1 min-w-0 truncate',
            isSelected || node.isHead ? 'font-medium text-fg-primary' : 'text-fg-primary/90'
          )}
        >
          {node.subject}
        </span>
      </div>

      <div
        className="hist-col-author flex shrink-0 items-center gap-1.5 px-2 text-2xs text-fg-muted overflow-hidden"
        title={node.authorEmail ? `${node.authorName} <${node.authorEmail}>` : node.authorName}
      >
        <AuthorAvatar
          name={node.authorName}
          email={node.authorEmail}
          remoteUrl={primaryRemoteUrl}
          commitHash={node.hash}
          commitHashes={authorHashes}
          size="sm"
        />
        <span className="truncate">{node.authorName}</span>
      </div>
      <div
        className="hist-col-date shrink-0 truncate px-2 text-right text-2xs text-fg-muted"
        title={node.authorDate}
      >
        {formatRelativeTime(node.authorDate, locale)}
      </div>
      <div className="hist-col-hash shrink-0 pl-2 text-right font-mono text-2xs text-fg-muted">
        {node.shortHash}
      </div>
    </div>
  )
})

/**
 * Top pane: isolated from commitFileDiff / selectedCommitDetail state so clicking files
 * or loading diffs never re-renders the virtualized Commit Graph list.
 */
const CommitGraphPane = React.memo(function CommitGraphPane({
  repoPath,
  primaryRemoteUrl,
  authorCommitHashes
}: {
  repoPath: string
  primaryRemoteUrl?: string
  authorCommitHashes: Map<string, string[]>
}) {
  const { t, locale, fmt } = useI18n()
  const assistantAvailable = useAssistantAvailable()
  const commits = useAppStore((s) => s.commits)
  const status = useAppStore((s) => s.status)
  const commitsLoading = useAppStore((s) => s.commitsLoading)
  const hasMoreCommits = useAppStore((s) => s.hasMoreCommits)
  const loadingMoreCommits = useAppStore((s) => s.loadingMoreCommits)
  const selectedCommitHash = useAppStore((s) => s.selectedCommitHash)
  const scrollToCommitPulse = useAppStore((s) => s.scrollToCommitPulse)

  const selectCommit = useAppStore((s) => s.selectCommit)
  const loadMoreCommits = useAppStore((s) => s.loadMoreCommits)
  const loadAllCommits = useAppStore((s) => s.loadAllCommits)
  const refreshActiveRepo = useAppStore((s) => s.refreshActiveRepo)
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const openConfirm = useAppStore((s) => s.openConfirm)
  const openCreateBranch = useAppStore((s) => s.openCreateBranch)
  const openCreateTag = useAppStore((s) => s.openCreateTag)
  const pushToast = useAppStore((s) => s.pushToast)
  const setCommitDraft = useAppStore((s) => s.setCommitDraft)

  const listRef = useRef<HTMLDivElement>(null)
  const paneRef = useRef<HTMLDivElement>(null)
  const [ctxMenu, setCtxMenu] = useState<{ node: CommitNode; x: number; y: number } | null>(null)

  // ---- Graph column width -------------------------------------------------------------------
  // The user's chosen width (px) persists across sessions; without one the column shows up to
  // DEFAULT_GRAPH_LANES lanes. It never exceeds what the loaded graph needs, nor what the pane can
  // spare next to the message and the author / date / hash columns.
  const [storedGraphWidth, setStoredGraphWidth] = useState<number | null>(() => {
    const raw = Number(window.localStorage.getItem(GRAPH_WIDTH_STORAGE_KEY))
    return Number.isFinite(raw) && raw > 0 ? raw : null
  })
  const [graphDragWidth, setGraphDragWidth] = useState<number | null>(null)
  const [paneWidth, setPaneWidth] = useState(0)

  useEffect(() => {
    const el = paneRef.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => {
      setPaneWidth(Math.round(entry.contentRect.width))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const graphLanes = Math.max(commits[0]?.maxLanes ?? 1, 1)
  const minGraphWidth = graphWidthForLanes(Math.min(MIN_GRAPH_LANES, graphLanes))
  const maxGraphWidth = Math.max(
    minGraphWidth,
    Math.min(
      graphWidthForLanes(graphLanes),
      paneWidth > 0 ? paneWidth - GRAPH_RESERVED_RIGHT : Number.POSITIVE_INFINITY
    )
  )
  const clampGraphWidth = (width: number) => Math.min(Math.max(width, minGraphWidth), maxGraphWidth)
  const graphWidth = clampGraphWidth(
    graphDragWidth ?? storedGraphWidth ?? graphWidthForLanes(DEFAULT_GRAPH_LANES)
  )
  const graphSlots = lanesForGraphWidth(graphWidth)
  const graphViewWidth = graphWidthForLanes(Math.min(graphSlots, graphLanes))
  const fullGraphWidth = graphWidthForLanes(graphLanes)
  const graphScrollable = fullGraphWidth > graphViewWidth

  // ---- Graph horizontal scroll ----------------------------------------------------------------
  // The scrollbar under the list owns the position. Rows slide via a CSS variable on the list (no
  // re-render per pixel) and only re-render when the window of visible lanes changes.
  const graphScrollRef = useRef<HTMLDivElement>(null)
  const [graphScrollLeft, setGraphScrollLeft] = useState(0)
  const effectiveGraphScroll = graphScrollable
    ? Math.min(graphScrollLeft, fullGraphWidth - graphViewWidth)
    : 0

  useEffect(() => {
    if (!graphScrollable && graphScrollLeft !== 0) setGraphScrollLeft(0)
  }, [graphScrollable, graphScrollLeft])

  // A freshly mounted scrollbar starts at 0: bring it back to the remembered position
  useEffect(() => {
    const bar = graphScrollRef.current
    if (bar && Math.abs(bar.scrollLeft - effectiveGraphScroll) >= 1) {
      bar.scrollLeft = effectiveGraphScroll
    }
  }, [graphScrollable]) // eslint-disable-line react-hooks/exhaustive-deps

  // A lane counts as visible when its dot is fully inside the column
  const windowFirst = graphScrollable
    ? Math.max(0, Math.ceil((effectiveGraphScroll + PIN_INSET - GRAPH_PAD_LEFT) / LANE_WIDTH))
    : 0
  const windowLast = graphScrollable
    ? Math.floor(
        (effectiveGraphScroll + graphViewWidth - PIN_INSET - GRAPH_PAD_LEFT) / LANE_WIDTH
      )
    : Number.POSITIVE_INFINITY
  const graphWindow = useMemo<GraphLaneWindow>(
    () =>
      windowLast === Number.POSITIVE_INFINITY
        ? FULL_LANE_WINDOW
        : { first: windowFirst, last: windowLast },
    [windowFirst, windowLast]
  )

  // Shift + wheel, or a trackpad's sideways swipe, anywhere over the list scrolls the graph
  const handleGraphWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const bar = graphScrollRef.current
    if (!bar) return
    const dx = e.shiftKey
      ? e.deltaX || e.deltaY
      : Math.abs(e.deltaX) > Math.abs(e.deltaY)
        ? e.deltaX
        : 0
    if (dx !== 0) bar.scrollLeft += dx
  }

  const startGraphResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    const startX = e.clientX
    const startWidth = graphWidth
    let latest = startWidth
    setGraphDragWidth(startWidth)

    const onMove = (ev: PointerEvent) => {
      latest = clampGraphWidth(startWidth + ev.clientX - startX)
      setGraphDragWidth(latest)
    }
    const onEnd = () => {
      handle.removeEventListener('pointermove', onMove)
      handle.removeEventListener('pointerup', onEnd)
      handle.removeEventListener('pointercancel', onEnd)
      setGraphDragWidth(null)
      setStoredGraphWidth(latest)
      window.localStorage.setItem(GRAPH_WIDTH_STORAGE_KEY, String(Math.round(latest)))
    }
    handle.addEventListener('pointermove', onMove)
    handle.addEventListener('pointerup', onEnd)
    handle.addEventListener('pointercancel', onEnd)
  }

  const resetGraphWidth = () => {
    setStoredGraphWidth(null)
    window.localStorage.removeItem(GRAPH_WIDTH_STORAGE_KEY)
  }

  const showFooterRow = commits.length > 0
  const totalRowCount = commits.length + (showFooterRow ? 1 : 0)

  const virtualizer = useVirtualizer({
    count: totalRowCount,
    getScrollElement: () => listRef.current,
    estimateSize: (index) => (index === commits.length ? FOOTER_HEIGHT : ROW_HEIGHT),
    overscan: 8
  })

  useEffect(() => {
    if (!selectedCommitHash || scrollToCommitPulse === 0) return
    const idx = commits.findIndex((c) => c.hash === selectedCommitHash)
    if (idx >= 0) {
      virtualizer.scrollToIndex(idx, { align: 'center' })
    }
  }, [scrollToCommitPulse, selectedCommitHash, commits, virtualizer])

  // Close floating context menu on outside click, Escape, or scroll
  useEffect(() => {
    if (!ctxMenu) return
    const close = () => setCtxMenu(null)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCtxMenu(null)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', onKey)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('blur', close)
    }
  }, [ctxMenu])

  const handleSelectCommit = useCallback(
    (hash: string) => {
      void selectCommit(hash)
    },
    [selectCommit]
  )

  const handleOpenContextMenu = useCallback((e: React.MouseEvent, node: CommitNode) => {
    e.preventDefault()
    const menuW = 250
    const menuH = 460
    const x = Math.min(e.clientX, Math.max(8, window.innerWidth - menuW - 8))
    const y = Math.min(e.clientY, Math.max(8, window.innerHeight - menuH - 8))
    setCtxMenu({ node, x, y })
  }, [])

  // Seamless infinite pagination when scrolling near the bottom
  const handleScroll = useCallback(() => {
    if (ctxMenu) setCtxMenu(null)
    if (!hasMoreCommits || loadingMoreCommits) return
    const el = listRef.current
    if (!el) return
    const remaining = el.scrollHeight - el.scrollTop - el.clientHeight
    if (remaining < 220) {
      void loadMoreCommits(500)
    }
  }, [ctxMenu, hasMoreCommits, loadingMoreCommits, loadMoreCommits])

  const copyHash = async (hash: string) => {
    await window.gitDesktop.copyToClipboard(hash)
    pushToast({ kind: 'info', title: t.history.hashCopied })
  }

  const copyCommitMessage = async (node: CommitNode) => {
    let subject = node.subject
    let body = node.body
    const currentDetail = useAppStore.getState().selectedCommitDetail
    if (currentDetail && currentDetail.hash === node.hash) {
      subject = currentDetail.subject
      body = currentDetail.body
    } else if (!body) {
      const res = await window.gitDesktop.getCommitDetail(repoPath, node.hash)
      if (res.ok && res.data) {
        subject = res.data.subject
        body = res.data.body
      }
    }
    const fullMessage = body ? `${subject}\n\n${body}` : subject
    await window.gitDesktop.copyToClipboard(fullMessage)
    pushToast({ kind: 'info', title: t.history.messageCopied })
  }

  const doCheckout = async (target: string) => {
    const res = await window.gitDesktop.checkout(repoPath, target, false)
    if (handleGitResult(res, fmt(t.toast.checkoutSuccess, { target }))) {
      await refreshActiveRepo(['status', 'refs', 'history'])
    }
  }

  const doMerge = async (target: string) => {
    const res = await window.gitDesktop.merge(repoPath, target)
    if (handleGitResult(res, fmt(t.toast.mergeSuccess, { source: target }))) {
      await refreshActiveRepo(['status', 'refs', 'history'])
    } else {
      await refreshActiveRepo(['status'])
    }
  }

  const doRebase = async (target: string) => {
    const res = await window.gitDesktop.rebase(repoPath, target)
    if (handleGitResult(res, fmt(t.toast.rebaseSuccess, { target }))) {
      await refreshActiveRepo(['status', 'refs', 'history'])
    } else {
      await refreshActiveRepo(['status'])
    }
  }

  const doCherryPick = async (node: CommitNode) => {
    const res = await window.gitDesktop.cherryPick(repoPath, node.hash)
    if (handleGitResult(res, fmt(t.toast.cherryPickSuccess, { hash: node.shortHash }))) {
      await refreshActiveRepo(['status', 'refs', 'history'])
    } else {
      await refreshActiveRepo(['status'])
    }
  }

  const doUndoCommit = (node: CommitNode) => {
    const run = async () => {
      const expectedHeadOid = status?.headOid
      if (!expectedHeadOid) return
      let subject = node.subject
      let body = node.body
      if (node.isHead) {
        const msgRes = await window.gitDesktop.getLastCommitMessage(repoPath)
        if (msgRes.ok && msgRes.data) {
          subject = msgRes.data.subject || subject
          body = msgRes.data.body || body
        }
      } else {
        const detailRes = await window.gitDesktop.getCommitDetail(repoPath, node.hash)
        if (detailRes.ok && detailRes.data) {
          subject = detailRes.data.subject || subject
          body = detailRes.data.body || body
        }
      }

      const res = await window.gitDesktop.undoCommit(repoPath, {
        targetCommitHash: node.hash,
        expectedHeadOid
      })
      if (handleGitResult(res, t.toast.undoLastCommitSuccess)) {
        const curDraft = useAppStore.getState().commitDrafts[repoPath.toLowerCase()]
        setCommitDraft(repoPath, {
          subject: curDraft?.subject.trim() ? curDraft.subject : subject,
          body: curDraft?.body.trim() ? curDraft.body : body
        })
        await refreshActiveRepo(['status', 'refs', 'history'])
      }
    }

    if (node.isHead) {
      if (status?.upstream && status.ahead === 0) {
        openConfirm({
          title: t.modals.undoPushedCommitTitle,
          description: t.modals.undoPushedCommitDesc,
          danger: false,
          onConfirm: run
        })
        return
      }
      void run()
      return
    }

    openConfirm({
      title: t.modals.undoCommitRangeTitle,
      description: fmt(t.modals.undoCommitRangeDesc, {
        hash: node.shortHash,
        subject: node.subject
      }),
      danger: false,
      onConfirm: run
    })
  }

  const doRevert = async (node: CommitNode) => {
    const res = await window.gitDesktop.revertCommit(repoPath, node.hash)
    if (handleGitResult(res, t.toast.revertSuccess)) {
      await refreshActiveRepo(['status', 'refs', 'history'])
    } else {
      await refreshActiveRepo(['status'])
    }
  }

  const doReset = (node: CommitNode, mode: ResetMode) => {
    const title =
      mode === 'soft'
        ? t.modals.resetSoftTitle
        : mode === 'mixed'
          ? t.modals.resetMixedTitle
          : t.modals.resetHardTitle
    const descTemplate =
      mode === 'soft'
        ? t.modals.resetSoftDesc
        : mode === 'mixed'
          ? t.modals.resetMixedDesc
          : t.modals.resetHardDesc

    openConfirm({
      title,
      description: fmt(descTemplate, { hash: node.shortHash, subject: node.subject }),
      danger: mode === 'hard',
      onConfirm: async () => {
        const res = await window.gitDesktop.resetToCommit(repoPath, node.hash, mode)
        if (handleGitResult(res, fmt(t.toast.resetSuccess, { hash: node.shortHash }))) {
          await refreshActiveRepo(['status', 'refs', 'history'])
        }
      }
    })
  }

  const menuNode = ctxMenu?.node ?? null
  const localRefOnMenuNode = menuNode?.refs.find((r) => r.type === 'local' && !r.current)

  return (
    <div ref={paneRef} className="history-graph-pane flex h-full flex-col min-h-0">
      {/* Table Column Header */}
      <div className="relative flex h-8 shrink-0 items-center border-b border-border-subtle bg-bg-sidebar/40 px-3 text-2xs font-medium text-fg-muted select-none">
        <div className="flex-1 min-w-0 truncate">{t.history.colGraph}</div>
        {/* Graph column resize handle: sits on the graph's right edge (row padding = 12px) */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t.history.graphResizeHint}
          title={t.history.graphResizeHint}
          onPointerDown={startGraphResize}
          onDoubleClick={resetGraphWidth}
          style={{ left: 12 + graphViewWidth - 4 }}
          className="group absolute inset-y-0 z-10 flex w-2 cursor-col-resize justify-center"
        >
          <span
            className={cn(
              'h-full w-px transition-colors',
              graphDragWidth !== null ? 'bg-accent' : 'bg-transparent group-hover:bg-border-strong'
            )}
          />
        </div>
        <div className="hist-col-author shrink-0 px-2">{t.history.colAuthor}</div>
        <div className="hist-col-date shrink-0 px-2 text-right">{t.history.colDate}</div>
        <div className="hist-col-hash shrink-0 pl-2 text-right">{t.history.colHash}</div>
      </div>

      {/* Virtualized Commit Rows */}
      <div
        ref={listRef}
        onScroll={handleScroll}
        onWheel={handleGraphWheel}
        // Vertical only: sideways scrolling belongs to the graph column's own scrollbar
        className="flex-1 overflow-y-auto overflow-x-hidden"
        style={{ [GRAPH_SCROLL_VAR]: `${effectiveGraphScroll}px` } as React.CSSProperties}
      >
        {commitsLoading && commits.length === 0 ? (
          <div className="flex h-full items-center justify-center text-xs text-fg-muted">
            Loading...
          </div>
        ) : commits.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-fg-muted">
            <History className="h-6 w-6 text-fg-subtle" />
            <span>{t.history.noCommits}</span>
          </div>
        ) : (
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative'
            }}
          >
            {virtualizer.getVirtualItems().map((vRow) => {
              if (vRow.index === commits.length) {
                return (
                  <div
                    key="__history_footer__"
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      height: `${vRow.size}px`,
                      transform: `translateY(${vRow.start}px)`
                    }}
                    className="flex items-center justify-center gap-3 px-3 text-2xs text-fg-muted"
                  >
                    {loadingMoreCommits ? (
                      <span className="inline-flex items-center gap-1.5 text-accent">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        {t.history.loadingMore}
                      </span>
                    ) : hasMoreCommits ? (
                      <>
                        <span>{fmt(t.history.loadedCount, { count: commits.length })}</span>
                        <button
                          type="button"
                          onClick={() => void loadMoreCommits(500)}
                          className="rounded-md border border-border-default bg-bg-surface px-2.5 py-0.5 font-medium text-fg-primary hover:border-border-strong hover:bg-bg-hover"
                        >
                          {t.history.loadMore}
                        </button>
                        <button
                          type="button"
                          onClick={() => void loadAllCommits()}
                          className="rounded-md px-2 py-0.5 text-fg-secondary hover:bg-bg-hover hover:text-fg-primary"
                        >
                          {t.history.loadAll}
                        </button>
                      </>
                    ) : (
                      <span className="text-fg-subtle">
                        {fmt(t.history.allLoaded, { count: commits.length })}
                      </span>
                    )}
                  </div>
                )
              }

              const node = commits[vRow.index]
              if (!node) return null

              return (
                <div
                  key={node.hash}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: `${vRow.size}px`,
                    transform: `translateY(${vRow.start}px)`
                  }}
                >
                  <CommitRow
                    node={node}
                    graphViewWidth={graphViewWidth}
                    graphWindow={graphWindow}
                    isSelected={node.hash === selectedCommitHash}
                    locale={locale}
                    primaryRemoteUrl={primaryRemoteUrl}
                    authorHashes={authorCommitHashes.get(node.authorEmail.trim().toLowerCase())}
                    onSelect={handleSelectCommit}
                    onContextMenu={handleOpenContextMenu}
                  />
                </div>
              )
            })}
          </div>
        )}

        {/* The graph column's own horizontal scrollbar, pinned to the bottom of the list viewport
            right under the graph (negative margin: it overlays the rows instead of adding height) */}
        {graphScrollable && (
          <div className="pointer-events-none sticky bottom-0 z-10 -mt-2.5 h-2.5 px-3">
            <div
              ref={graphScrollRef}
              onScroll={(e) => setGraphScrollLeft(e.currentTarget.scrollLeft)}
              title={t.history.graphScrollHint}
              className="graph-hscroll pointer-events-auto h-2.5 overflow-x-auto overflow-y-hidden"
              style={{ width: graphViewWidth }}
            >
              <div style={{ width: fullGraphWidth, height: 1 }} />
            </div>
          </div>
        )}
      </div>

      {/* Single shared floating context menu (zero per-row Radix overhead) */}
      {ctxMenu &&
        menuNode &&
        createPortal(
          <div
            style={{ left: ctxMenu.x, top: ctxMenu.y }}
            onPointerDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
            className="ui-context-anim fixed z-[70] min-w-[230px] rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs"
          >
            {localRefOnMenuNode && (
              <button
                type="button"
                onClick={() => {
                  setCtxMenu(null)
                  void doCheckout(localRefOnMenuNode.name)
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
              >
                <GitBranch className="h-3.5 w-3.5 text-accent" />
                {t.context.checkoutBranch} ({localRefOnMenuNode.name})
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                void doCheckout(menuNode.hash)
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
            >
              <GitCommitHorizontal className="h-3.5 w-3.5 text-fg-muted" />
              {t.context.checkoutCommit}
            </button>
            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                openCreateBranch(menuNode.hash)
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
            >
              <Plus className="h-3.5 w-3.5 text-fg-muted" />
              {t.context.createBranchHere}
            </button>
            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                openCreateTag(menuNode.hash)
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
            >
              <Tag className="h-3.5 w-3.5 text-status-modified" />
              {t.context.createTagHere}
            </button>

            <div className="my-1 h-px bg-border-subtle" />

            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                void doCherryPick(menuNode)
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
            >
              <GitPullRequestArrow className="h-3.5 w-3.5 text-fg-muted" />
              {t.context.cherryPick}
            </button>
            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                void doMerge(localRefOnMenuNode ? localRefOnMenuNode.name : menuNode.hash)
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
            >
              <GitMerge className="h-3.5 w-3.5 text-fg-muted" />
              {t.context.mergeIntoCurrent}
            </button>
            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                void doRebase(localRefOnMenuNode ? localRefOnMenuNode.name : menuNode.hash)
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
            >
              <GitPullRequestDraft className="h-3.5 w-3.5 text-fg-muted" />
              {t.context.rebaseOnto}
            </button>
            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                doUndoCommit(menuNode)
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
            >
              <Undo2 className="h-3.5 w-3.5 text-accent" />
              {menuNode.isHead ? t.context.undoThisCommit : t.context.undoFromCommit}
            </button>
            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                void doRevert(menuNode)
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
            >
              <Undo2 className="h-3.5 w-3.5 text-fg-muted" />
              {t.context.revertCommit}
            </button>

            <div className="my-1 h-px bg-border-subtle" />

            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                doReset(menuNode, 'soft')
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
            >
              <RotateCcw className="h-3.5 w-3.5 text-fg-muted" />
              {t.context.resetSoft}
            </button>
            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                doReset(menuNode, 'mixed')
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-status-modified hover:bg-status-modifiedBg"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {t.context.resetMixed}
            </button>
            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                doReset(menuNode, 'hard')
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-status-deleted hover:bg-status-deletedBg"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {t.context.resetHard}
            </button>

            <div className="my-1 h-px bg-border-subtle" />

            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                void copyHash(menuNode.hash)
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
            >
              <Copy className="h-3.5 w-3.5 text-fg-muted" />
              {t.context.copyHash} ({menuNode.shortHash})
            </button>
            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                void copyCommitMessage(menuNode)
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
            >
              <MessageSquareText className="h-3.5 w-3.5 text-fg-muted" />
              {t.context.copyCommitMessage}
            </button>
            {assistantAvailable && (
              <>
                <div className="my-1 h-px bg-border-subtle" />
                <AssistantMenuItem
                  context={{ kind: 'commit', hash: menuNode.hash }}
                  onDone={() => setCtxMenu(null)}
                />
              </>
            )}
          </div>,
          document.body
        )}
    </div>
  )
})

/**
 * Bottom pane: isolated commit metadata, changed files, and DiffViewer.
 */
const CommitDetailPane = React.memo(function CommitDetailPane({
  primaryRemoteUrl,
  authorCommitHashes
}: {
  primaryRemoteUrl?: string
  authorCommitHashes: Map<string, string[]>
}) {
  const { t } = useI18n()
  // Cap leaves the detail column its 26% minimum
  const diffPane = usePanelMinSize(DIFF_PANE_MIN_PX, 42, 74)
  const selectedCommitDetail = useAppStore((s) => s.selectedCommitDetail)
  const selectedCommitFile = useAppStore((s) => s.selectedCommitFile)
  const commitFileDiff = useAppStore((s) => s.commitFileDiff)
  const commitDiffLoading = useAppStore((s) => s.commitDiffLoading)
  const selectCommit = useAppStore((s) => s.selectCommit)
  const selectCommitFile = useAppStore((s) => s.selectCommitFile)
  const openFileHistory = useAppStore((s) => s.openFileHistory)
  const pushToast = useAppStore((s) => s.pushToast)

  const [copiedHash, setCopiedHash] = useState(false)
  const assistantAvailable = useAssistantAvailable()
  const [fileMenu, setFileMenu] = useState<{ path: string; x: number; y: number } | null>(null)
  useEffect(() => {
    if (!fileMenu) return
    const close = () => setFileMenu(null)
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [fileMenu])
  useEffect(() => setFileMenu(null), [selectedCommitDetail?.hash])

  const copyHash = async (hash: string) => {
    await window.gitDesktop.copyToClipboard(hash)
    setCopiedHash(true)
    pushToast({ kind: 'info', title: t.history.hashCopied })
    setTimeout(() => setCopiedHash(false), 1600)
  }

  if (!selectedCommitDetail) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-fg-muted">
        {t.history.selectCommitHint}
      </div>
    )
  }

  return (
    // Measured to turn the diff pane's pixel minimum into a percentage
    <div ref={diffPane.ref} className="h-full">
    <PanelGroup direction="horizontal" autoSaveId="history-detail-split-v2" className="h-full">
      {/* Metadata & Changed Files */}
      <Panel
        defaultSize={34}
        minSize={26}
        maxSize={50}
        className="flex flex-col bg-bg-sidebar/40 min-h-0 min-w-0"
      >
        <div className="shrink-0 max-h-[48%] overflow-y-auto border-b border-border-subtle p-3 space-y-2 selectable">
          <div className="flex flex-wrap items-start justify-between gap-1.5">
            <h3
              title={selectedCommitDetail.subject}
              className="min-w-[140px] flex-1 break-words text-xs font-semibold text-fg-primary leading-snug"
            >
              {selectedCommitDetail.subject}
            </h3>
            {/* 高度取标题首行行高（1lh），哈希与 AI 按钮在其中居中，对准标题首行中线 */}
            <div className="flex h-[1lh] shrink-0 items-center gap-1 text-xs leading-snug">
              {assistantAvailable && (
                <button
                  type="button"
                  onClick={() => attachAssistantContext({ kind: 'commit', hash: selectedCommitDetail.hash })}
                  title={t.ai.attachContext}
                  className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded border border-border-default bg-bg-app px-1.5 py-0.5 text-[10px] font-medium text-fg-primary hover:bg-bg-hover"
                >
                  <Bot className="h-3 w-3 shrink-0 text-accent" />
                  <span>{t.ai.askAi}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void copyHash(selectedCommitDetail.hash)}
                className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded border border-border-default bg-bg-app px-1.5 py-0.5 font-mono text-[10px] text-fg-secondary hover:text-fg-primary"
                title={`${t.history.copyFullHash}: ${selectedCommitDetail.hash}`}
              >
                {copiedHash ? (
                  <Check className="h-3 w-3 text-status-added" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                {selectedCommitDetail.shortHash}
              </button>
            </div>
          </div>

          {selectedCommitDetail.body && (
            <p className="whitespace-pre-wrap break-words text-2xs text-fg-secondary leading-relaxed">
              {selectedCommitDetail.body}
            </p>
          )}

          <div className="grid grid-cols-[60px_1fr] items-center gap-x-2 gap-y-1 text-2xs text-fg-muted">
            <span className="whitespace-nowrap">{t.history.author}</span>
            <div
              className="flex items-center gap-1.5 min-w-0"
              title={`${selectedCommitDetail.authorName} <${selectedCommitDetail.authorEmail}>`}
            >
              <AuthorAvatar
                name={selectedCommitDetail.authorName}
                email={selectedCommitDetail.authorEmail}
                remoteUrl={primaryRemoteUrl}
                commitHash={selectedCommitDetail.hash}
                commitHashes={authorCommitHashes.get(
                  selectedCommitDetail.authorEmail.trim().toLowerCase()
                )}
                size="md"
              />
              <span className="truncate text-fg-secondary">
                {selectedCommitDetail.authorName} &lt;{selectedCommitDetail.authorEmail}&gt;
              </span>
            </div>
            <span className="whitespace-nowrap">{t.history.date}</span>
            <span
              className="truncate text-fg-secondary font-mono text-2xs"
              title={new Date(selectedCommitDetail.authorDate).toLocaleString()}
            >
              {new Date(selectedCommitDetail.authorDate).toLocaleString()}
            </span>
            {selectedCommitDetail.parents.length > 0 && (
              <>
                <span className="whitespace-nowrap">{t.history.parents}</span>
                <div className="flex flex-wrap gap-1">
                  {selectedCommitDetail.parents.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => void selectCommit(p)}
                      className="rounded bg-bg-hover px-1.5 py-0.5 font-mono text-2xs text-accent hover:underline"
                    >
                      {p.slice(0, 7)}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Changed files list */}
        <div className="flex h-8 shrink-0 items-center justify-between border-b border-border-subtle px-3 text-xs font-semibold text-fg-secondary">
          <span>{t.history.changedFiles}</span>
          <span className="font-mono text-2xs font-normal text-fg-muted">
            {selectedCommitDetail.files.length}
          </span>
        </div>
        <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
          {selectedCommitDetail.files.map((file) => {
            const active = file.path === selectedCommitFile
            const { dir, name } = splitFilePath(file.path)
            return (
              <div
                key={file.path}
                role="button"
                tabIndex={0}
                title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
                onClick={() => void selectCommitFile(file.path)}
                onContextMenu={(event) => {
                  if (!assistantAvailable) return
                  event.preventDefault()
                  setFileMenu({ path: file.path, x: Math.min(event.clientX, window.innerWidth - 200), y: Math.min(event.clientY, window.innerHeight - 45) })
                }}
                onKeyDown={(e) => e.key === 'Enter' && void selectCommitFile(file.path)}
                className={cn(
                  'group flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs text-left cursor-pointer',
                  active
                    ? 'bg-bg-selected text-fg-primary'
                    : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                )}
              >
                <StatusBadge status={file.status} />
                <FileTypeIcon name={name} className="h-3.5 w-3.5" />
                <span className="truncate font-medium text-fg-primary">{name}</span>
                {dir && <span className="truncate text-[11px] text-fg-muted flex-1">{dir}</span>}
                <button
                  type="button"
                  title={t.changes.fileHistory}
                  onClick={(e) => {
                    e.stopPropagation()
                    void openFileHistory(file.path)
                  }}
                  className="hidden group-hover:flex h-5 w-5 shrink-0 items-center justify-center rounded text-fg-muted hover:bg-bg-active hover:text-fg-primary"
                >
                  <FileClock className="h-3 w-3" />
                </button>
                {!file.isBinary && (file.additions > 0 || file.deletions > 0) && (
                  <span className="ml-auto shrink-0 font-mono text-[10px]">
                    {file.additions > 0 && (
                      <span className="text-status-added">+{file.additions}</span>
                    )}
                    {file.deletions > 0 && (
                      <span className="ml-1 text-status-deleted">-{file.deletions}</span>
                    )}
                  </span>
                )}
              </div>
            )
          })}
          {fileMenu && createPortal(
            <div className="ui-context-anim fixed z-[70] min-w-[190px] rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs"
              style={{ left: fileMenu.x, top: fileMenu.y }} onPointerDown={(event) => event.stopPropagation()}>
              <AssistantMenuItem
                context={{ kind: 'commit', hash: selectedCommitDetail.hash, path: fileMenu.path }}
                onDone={() => setFileMenu(null)}
              />
            </div>, document.body)}
        </div>
      </Panel>

      <PanelResizeHandle className="w-[1px]" />

      {/* Reused Diff Viewer */}
      <Panel defaultSize={66} minSize={diffPane.minSize} className="min-w-0">
        <DiffViewer diff={commitFileDiff} loading={commitDiffLoading} interactive={false} />
      </Panel>
    </PanelGroup>
    </div>
  )
})

export function HistoryView() {
  const { t, fmt } = useI18n()
  const repoPath = useAppStore((s) => s.settings.activeRepoPath)
  const isIslands = useAppStore((s) => s.settings.layoutMode === 'islands')
  const refs = useAppStore((s) => s.refs)
  const commitScope = useAppStore((s) => s.commitScope)
  const commitSearch = useAppStore((s) => s.commitSearch)
  const commits = useAppStore((s) => s.commits)
  const hasMoreCommits = useAppStore((s) => s.hasMoreCommits)
  const loadingMoreCommits = useAppStore((s) => s.loadingMoreCommits)

  const setCommitScope = useAppStore((s) => s.setCommitScope)
  const setCommitSearch = useAppStore((s) => s.setCommitSearch)
  const loadAllCommits = useAppStore((s) => s.loadAllCommits)

  const [searchInput, setSearchInput] = useState(commitSearch)

  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchInput !== commitSearch) {
        void setCommitSearch(searchInput)
      }
    }, 220)
    return () => clearTimeout(timer)
  }, [searchInput, commitSearch, setCommitSearch])

  // Collect up to 6 commit SHAs per author email so unpushed HEAD commits never block older pushed SHAs
  const authorCommitHashes = useMemo(() => {
    const map = new Map<string, string[]>()
    for (const c of commits) {
      const em = c.authorEmail.trim().toLowerCase()
      if (!em) continue
      const list = map.get(em)
      if (!list) {
        map.set(em, [c.hash])
      } else if (list.length < 6) {
        list.push(c.hash)
      }
    }
    return map
  }, [commits])

  const primaryRemoteUrl = useMemo(
    () =>
      refs?.remoteDetails.find((r) => r.name === 'origin')?.fetchUrl ??
      refs?.remoteDetails[0]?.fetchUrl,
    [refs]
  )

  if (!repoPath) return null

  return (
    <div className={cn('history-view-container flex h-full flex-col bg-bg-app min-w-0', isIslands && 'island-card')}>
      {/* History filter bar */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-border-subtle bg-bg-sidebar/60 px-3">
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center rounded-md border border-border-subtle bg-bg-app p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => void setCommitScope('all')}
              className={cn(
                'whitespace-nowrap rounded px-2 py-1 text-2xs font-medium transition-colors',
                commitScope === 'all'
                  ? 'bg-bg-active text-fg-primary'
                  : 'text-fg-muted hover:text-fg-secondary'
              )}
            >
              {t.history.scopeAll}
            </button>
            <button
              type="button"
              onClick={() => void setCommitScope('current')}
              className={cn(
                'whitespace-nowrap rounded px-2 py-1 text-2xs font-medium transition-colors',
                commitScope === 'current'
                  ? 'bg-bg-active text-fg-primary'
                  : 'text-fg-muted hover:text-fg-secondary'
              )}
            >
              {t.history.scopeCurrent}
            </button>
          </div>

          <div className="flex items-center gap-1.5 text-2xs text-fg-muted shrink-0">
            <span className="history-loaded-count whitespace-nowrap tabular-nums">
              {fmt(t.history.loadedCount, { count: commits.length })}
            </span>
            {hasMoreCommits && (
              <button
                type="button"
                disabled={loadingMoreCommits}
                onClick={() => void loadAllCommits()}
                className="whitespace-nowrap rounded px-2 py-0.5 text-2xs text-accent hover:bg-accent-soft disabled:opacity-50"
              >
                {loadingMoreCommits ? t.history.loadingMore : t.history.loadAll}
              </button>
            )}
          </div>
        </div>

        <div className="relative flex-1 min-w-[110px] max-w-[380px]">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={t.history.searchPlaceholder}
            className="h-7 w-full rounded-md border border-border-default bg-bg-app pl-8 pr-7 text-xs text-fg-primary placeholder:text-fg-subtle focus:border-accent focus:outline-none"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => {
                setSearchInput('')
                void setCommitSearch('')
              }}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-fg-muted hover:text-fg-primary"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Main vertical split: Commit Graph (top) + Selected Commit Detail & Diff (bottom) */}
      <div className="flex-1 min-h-0">
        <PanelGroup direction="vertical" autoSaveId="history-vertical-split" className="h-full">
          <Panel defaultSize={52} minSize={24} className="min-h-0">
            <CommitGraphPane
              repoPath={repoPath}
              primaryRemoteUrl={primaryRemoteUrl}
              authorCommitHashes={authorCommitHashes}
            />
          </Panel>

          <PanelResizeHandle className="h-[1px]" />

          <Panel defaultSize={48} minSize={24} className="min-h-0">
            <CommitDetailPane
              primaryRemoteUrl={primaryRemoteUrl}
              authorCommitHashes={authorCommitHashes}
            />
          </Panel>
        </PanelGroup>
      </div>
    </div>
  )
}
