import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as ContextMenu from '@radix-ui/react-context-menu'
import { aiRepoKey, assistantForgeKey, type AiAssistantContext } from '@shared/ai-types'
import {
  ASSISTANT_MENU_ITEM_CLS,
  attachAndSendAssistantContext,
  attachAssistantContext
} from '@renderer/components/ai/AssistantContextAction'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  AlertCircle,
  Ban,
  Bot,
  CheckCircle2,
  CircleDashed,
  Clock,
  Copy,
  ExternalLink,
  GitBranch,
  GitCommitHorizontal,
  KeyRound,
  Loader2,
  RefreshCw,
  RotateCcw,
  SkipForward,
  Sparkles,
  Workflow,
  XCircle
} from 'lucide-react'
import type {
  ForgeCiJob,
  ForgeCiJobLog,
  ForgeCiRun,
  ForgeCiRunAction,
  ForgeCiRunDetail,
  ForgeCiStatus,
  ForgeCiStatusFilter
} from '@shared/forge-types'
import {
  describeForgeLoadError,
  readForgeViewSnapshot,
  saveForgeViewSnapshot,
  useForgeViewKey,
  type ForgeLoadError
} from './forgeViewCache'
import { ForgeAccountSwitcher } from './ForgeAccountSwitcher'
import { parseCiLogLines } from '@shared/ci-log'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { LIST_PANE_MIN_PX, usePanelMinSize } from '@renderer/hooks/usePanelMinSize'
import { CompactSearchBox } from '@renderer/components/ui/CompactSearchBox'
import { formatRelativeTime } from '@renderer/i18n'
import { Button } from '@renderer/components/ui/primitives'
import { ForgeUserAvatar } from '@renderer/components/forge/ForgeView'
import { cn } from '@renderer/utils/cn'

const CI_LIST_PAGE_SIZE = 30
const CI_LOAD_MORE_THRESHOLD = 240
/** Refresh interval for a selected run that is still queued / running */
const CI_POLL_SECONDS = 15
const CI_LOG_LINE_HEIGHT = 18

function isActiveStatus(status: ForgeCiStatus): boolean {
  return status === 'queued' || status === 'in_progress'
}

function formatDuration(start?: string, end?: string): string {
  if (!start) return ''
  const from = Date.parse(start)
  const to = end ? Date.parse(end) : Date.now()
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return ''
  const total = Math.round((to - from) / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h}h ${m}m`
  if (m > 0) return `${m}m ${s}s`
  return `${s}s`
}

/** Failed jobs first draw the eye: pick the first failed one, else the first job */
function pickDefaultJob(jobs: ForgeCiJob[]): string | null {
  return (jobs.find((j) => j.status === 'failure') ?? jobs[0])?.id ?? null
}

const CiStatusIcon = React.memo(function CiStatusIcon({
  status,
  className
}: {
  status: ForgeCiStatus
  className?: string
}) {
  const cls = cn('h-3.5 w-3.5 shrink-0', className)
  switch (status) {
    case 'success':
      return <CheckCircle2 className={cn(cls, 'text-status-added')} />
    case 'failure':
      return <XCircle className={cn(cls, 'text-status-deleted')} />
    case 'in_progress':
      return <Loader2 className={cn(cls, 'animate-spin text-status-modified')} />
    case 'queued':
      return <CircleDashed className={cn(cls, 'text-fg-muted')} />
    case 'cancelled':
      return <Ban className={cn(cls, 'text-fg-muted')} />
    case 'skipped':
      return <SkipForward className={cn(cls, 'text-fg-subtle')} />
    default:
      return <Clock className={cn(cls, 'text-status-modified')} />
  }
})

const CiLogViewer = React.memo(function CiLogViewer({
  log,
  jumpTo
}: {
  log: ForgeCiJobLog
  /** 1-based line to scroll to and highlight; `seq` re-triggers the same line */
  jumpTo: { line: number; seq: number } | null
}) {
  const { t } = useI18n()
  const scrollRef = useRef<HTMLDivElement>(null)
  const lines = useMemo(() => parseCiLogLines(log.text), [log.text])
  const gutterCh = String(lines.length).length + 1
  // Rows are absolutely positioned, so each is only as wide as its own text: a short row would
  // scroll away horizontally, taking its sticky line number with it. Every row gets the widest
  // line's width instead (estimated generously: tabs as 8 columns, wide characters as 2).
  const contentCh = useMemo(() => {
    let max = 0
    for (const line of lines) {
      let width = 0
      for (const ch of line.text) {
        width += ch === '\t' ? 8 : (ch.codePointAt(0) ?? 0) >= 0x1100 ? 2 : 1
      }
      if (width > max) max = width
    }
    return max
  }, [lines])

  const virtualizer = useVirtualizer({
    count: lines.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => CI_LOG_LINE_HEIGHT,
    overscan: 30
  })

  // Failures are usually at the end of a log: open it scrolled to the bottom
  useEffect(() => {
    if (lines.length > 0) virtualizer.scrollToIndex(lines.length - 1, { align: 'end' })
  }, [lines, virtualizer])

  const highlightIndex =
    jumpTo && jumpTo.line >= 1 && jumpTo.line <= lines.length ? jumpTo.line - 1 : -1
  useEffect(() => {
    if (highlightIndex >= 0) virtualizer.scrollToIndex(highlightIndex, { align: 'center' })
  }, [highlightIndex, jumpTo?.seq, virtualizer])

  if (lines.length === 0) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center text-xs text-fg-muted">
        {t.ci.logEmpty}
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {log.truncated && (
        <div className="shrink-0 border-b border-border-subtle bg-status-modifiedBg px-3 py-1 text-2xs text-status-modified">
          {t.ci.logTruncated}
        </div>
      )}
      <div ref={scrollRef} className="selectable flex-1 overflow-auto font-code text-[11.5px]">
        <div
          style={{
            height: virtualizer.getTotalSize(),
            position: 'relative',
            // Gutter (gutterCh + 2) + text + the row's 1rem right padding
            width: `max(100%, calc(${gutterCh + 2 + contentCh}ch + 1rem))`
          }}
        >
          {virtualizer.getVirtualItems().map((row) => {
            const line = lines[row.index]
            return (
              <div
                key={row.index}
                className={cn(
                  'absolute left-0 flex w-full whitespace-pre pr-4',
                  line.tone === 'group' && 'font-semibold text-fg-primary',
                  line.tone === 'error' && 'bg-status-deletedBg text-status-deleted',
                  line.tone === 'warning' && 'bg-status-modifiedBg text-status-modified',
                  line.tone === 'command' && 'text-accent',
                  line.tone === 'normal' && 'text-fg-secondary',
                  row.index === highlightIndex && 'bg-bg-selected'
                )}
                style={{ top: row.start, height: CI_LOG_LINE_HEIGHT, lineHeight: `${CI_LOG_LINE_HEIGHT}px` }}
              >
                <span
                  className="surface-solid-app sticky left-0 shrink-0 select-none pr-3 text-right text-fg-subtle"
                  style={{ width: `${gutterCh + 2}ch` }}
                >
                  {row.index + 1}
                </span>
                <span>{line.text || ' '}</span>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
})

export function CiView() {
  const cacheKey = useForgeViewKey('ci')
  return <CiWorkspace key={cacheKey} cacheKey={cacheKey} />
}

function CiWorkspace({ cacheKey }: { cacheKey: string }) {
  const { t, locale, fmt } = useI18n()
  // Cap = the list's maxSize
  const listPane = usePanelMinSize(LIST_PANE_MIN_PX, 24, 50)
  const isIslands = useAppStore((s) => s.settings.layoutMode === 'islands')
  const forgeTarget = useAppStore((s) => s.forgeTarget)
  const setSettingsModalOpen = useAppStore((s) => s.setSettingsModalOpen)
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const pushToast = useAppStore((s) => s.pushToast)

  const [cached] = useState(() => readForgeViewSnapshot('ci', cacheKey))
  const [statusFilter, setStatusFilter] = useState<ForgeCiStatusFilter>(cached?.statusFilter ?? 'all')
  const [branch, setBranch] = useState(cached?.branch ?? '')
  const queryKey = JSON.stringify([statusFilter, branch])
  const cachedQuery = useRef(cached ? queryKey : null)
  const [loadedQuery, setLoadedQuery] = useState(cachedQuery.current)
  const [runs, setRuns] = useState<ForgeCiRun[]>(cached?.runs ?? [])
  const [loadingList, setLoadingList] = useState(false)
  const [listError, setListError] = useState<ForgeLoadError | null>(null)
  const [nextPage, setNextPage] = useState<number | null>(cached?.nextPage ?? null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadMoreError, setLoadMoreError] = useState<ForgeLoadError | null>(null)

  const [selectedRunId, setSelectedRunId] = useState<string | null>(cached?.selectedRunId ?? null)
  const [detail, setDetail] = useState<ForgeCiRunDetail | null>(cached?.detail ?? null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<ForgeLoadError | null>(null)
  const [selectedJobId, setSelectedJobId] = useState<string | null>(cached?.selectedJobId ?? null)
  const [jobLog, setJobLog] = useState<{ jobId: string; log: ForgeCiJobLog } | null>(cached?.jobLog ?? null)
  const log = jobLog?.jobId === selectedJobId ? jobLog?.log ?? null : null
  const [logLoading, setLogLoading] = useState(false)
  const [logError, setLogError] = useState<ForgeLoadError | null>(null)
  const [pendingAction, setPendingAction] = useState<ForgeCiRunAction | null>(null)
  const cachedDetailId = useRef(cached?.detail?.id)
  const cachedLogJobId = useRef(cached?.jobLog?.jobId)

  const listSeqRef = useRef(0)
  const listScrollRef = useRef<HTMLDivElement>(null)
  const selectedRunIdRef = useRef<string | null>(null)
  selectedRunIdRef.current = selectedRunId
  const logSeqRef = useRef(0)

  const repoPath = useAppStore((s) => s.settings.activeRepoPath)
  const aiEnabled = useAppStore((s) => s.settings.ai?.enabled ?? false)
  const aiRepoDisabled = useAppStore((s) =>
    repoPath ? (s.settings.ai?.disabledRepos.includes(aiRepoKey(repoPath)) ?? false) : true
  )
  const selectedJob = detail?.jobs.find((j) => j.id === selectedJobId) ?? null
  const assistantJump = useAppStore((s) => s.assistantForgeJump)
  const ciAttachment: Extract<AiAssistantContext, { kind: 'ciJob' }> | null = forgeTarget && detail && selectedJob
    ? { kind: 'ciJob', target: assistantForgeKey(forgeTarget), runId: detail.id, jobId: selectedJob.id } : null
  const selectedLogText = useRef('')

  useEffect(() => {
    if (!repoPath) return
    const current = useAppStore.getState().assistantCurrentContext
    if (forgeTarget && detail && selectedJob) useAppStore.setState({
      assistantCurrentContext: { repoPath, view: 'ci', context: {
        kind: 'ciJob', target: assistantForgeKey(forgeTarget), runId: detail.id, jobId: selectedJob.id
      } }
    })
    else if (current?.repoPath === repoPath && current.view === 'ci') {
      useAppStore.setState({ assistantCurrentContext: undefined })
    }
  }, [detail, forgeTarget, repoPath, selectedJob])
  const assistantCiLogJump = useAppStore((s) => s.assistantCiLogJump)
  const [logJump, setLogJump] = useState<{ line: number; seq: number } | null>(null)
  useEffect(() => {
    if (!repoPath || !assistantCiLogJump || assistantCiLogJump.repoPath !== repoPath) return
    setLogJump({ line: assistantCiLogJump.line, seq: assistantCiLogJump.seq })
  }, [assistantCiLogJump, repoPath])

  const apiSupported = Boolean(forgeTarget?.ciApiSupported)

  useLayoutEffect(() => {
    if (!forgeTarget || loadedQuery !== queryKey || loadingList) return
    const currentDetail = detail?.id === selectedRunId ? detail : null
    saveForgeViewSnapshot(cacheKey, forgeTarget.provider, {
      statusFilter,
      branch,
      nextPage,
      runs,
      selectedRunId,
      detail: currentDetail,
      selectedJobId: currentDetail ? selectedJobId : null,
      jobLog: currentDetail && jobLog?.jobId === selectedJobId ? jobLog : null
    })
  }, [cacheKey, forgeTarget, loadedQuery, queryKey, loadingList, statusFilter, branch, nextPage,
    runs, selectedRunId, detail, selectedJobId, jobLog])

  const loadList = useCallback(async () => {
    if (!forgeTarget || !apiSupported) return
    const seq = ++listSeqRef.current
    setLoadedQuery(null)
    setLoadingList(true)
    setListError(null)
    setLoadingMore(false)
    setLoadMoreError(null)
    setNextPage(null)
    try {
      const res = await window.gitDesktop.forgeListCiRuns(forgeTarget, {
        status: statusFilter,
        branch: branch || undefined,
        perPage: CI_LIST_PAGE_SIZE
      })
      if (seq !== listSeqRef.current) return
      if (!res.ok || !res.data) {
        setListError({ error: res.error })
        setRuns([])
        return
      }
      const list = res.data.items
      setRuns(list)
      setNextPage(res.data.nextPage)
      setSelectedRunId((prev) =>
        prev && list.some((r) => r.id === prev) ? prev : (list[0]?.id ?? null)
      )
      setLoadedQuery(queryKey)
    } finally {
      if (seq === listSeqRef.current) setLoadingList(false)
    }
  }, [forgeTarget, apiSupported, statusFilter, branch, queryKey])

  const loadMore = useCallback(async () => {
    if (!forgeTarget || nextPage === null || loadingMore || loadingList) return
    const seq = listSeqRef.current
    setLoadingMore(true)
    setLoadMoreError(null)
    try {
      const res = await window.gitDesktop.forgeListCiRuns(forgeTarget, {
        status: statusFilter,
        branch: branch || undefined,
        perPage: CI_LIST_PAGE_SIZE,
        page: nextPage
      })
      if (seq !== listSeqRef.current) return
      if (!res.ok || !res.data) {
        setLoadMoreError({ error: res.error })
        return
      }
      const page = res.data
      setRuns((prev) => {
        const seen = new Set(prev.map((r) => r.id))
        return [...prev, ...page.items.filter((r) => !seen.has(r.id))]
      })
      setNextPage(page.nextPage)
    } finally {
      if (seq === listSeqRef.current) setLoadingMore(false)
    }
  }, [forgeTarget, statusFilter, branch, nextPage, loadingMore, loadingList])

  const maybeLoadMore = useCallback(() => {
    const el = listScrollRef.current
    if (!el || loadedQuery !== queryKey || nextPage === null || loadingList || loadingMore || loadMoreError) return
    if (el.scrollHeight - el.scrollTop - el.clientHeight < CI_LOAD_MORE_THRESHOLD) {
      void loadMore()
    }
  }, [loadedQuery, queryKey, nextPage, loadingList, loadingMore, loadMoreError, loadMore])

  useEffect(() => {
    maybeLoadMore()
  }, [maybeLoadMore, runs.length])

  useEffect(() => {
    if (cachedQuery.current === queryKey) return
    cachedQuery.current = null
    setSelectedRunId(null)
    void loadList()
  }, [loadList, queryKey])

  useEffect(() => {
    const context = assistantJump?.context
    if (!repoPath || assistantJump?.repoPath !== repoPath || !forgeTarget ||
      context?.kind !== 'ciJob' || context.target !== assistantForgeKey(forgeTarget)) return
    if (selectedRunId !== context.runId) {
      setSelectedRunId(context.runId)
    } else if (detail?.id === context.runId || detailError) {
      if (detail?.jobs.some((job) => job.id === context.jobId)) setSelectedJobId(context.jobId)
      useAppStore.setState({ assistantForgeJump: undefined })
    }
  }, [assistantJump, detail, detailError, forgeTarget, repoPath, selectedRunId])

  /** `silent`: background refresh (polling / after an action) without the loading placeholder */
  const loadDetail = useCallback(
    async (runId: string, silent: boolean) => {
      if (!forgeTarget) return
      if (!silent) {
        setDetailLoading(true)
        setDetailError(null)
      }
      try {
        const res = await window.gitDesktop.forgeGetCiRunDetail(forgeTarget, runId)
        if (selectedRunIdRef.current !== runId) return
        if (!res.ok || !res.data) {
          if (!silent) {
            setDetail(null)
            setDetailError({ error: res.error })
          }
          return
        }
        const data = res.data
        setDetail(data)
        setRuns((prev) => prev.map((r) => (r.id === data.id ? { ...r, ...stripJobs(data) } : r)))
        setSelectedJobId((prev) =>
          prev && data.jobs.some((j) => j.id === prev) ? prev : pickDefaultJob(data.jobs)
        )
      } finally {
        if (!silent && selectedRunIdRef.current === runId) setDetailLoading(false)
      }
    },
    [forgeTarget]
  )

  useEffect(() => {
    if (cachedDetailId.current === selectedRunId) return
    cachedDetailId.current = undefined
    cachedLogJobId.current = undefined
    setDetail(null)
    setDetailError(null)
    setSelectedJobId(null)
    setJobLog(null)
    setLogError(null)
    if (selectedRunId) void loadDetail(selectedRunId, false)
    else setDetailLoading(false)
  }, [selectedRunId, loadDetail])

  const detailActive = detail ? isActiveStatus(detail.status) : false
  useEffect(() => {
    if (!detail || !detailActive) return
    const runId = detail.id
    const timer = setInterval(() => void loadDetail(runId, true), CI_POLL_SECONDS * 1000)
    return () => clearInterval(timer)
  }, [detail?.id, detailActive, loadDetail]) // eslint-disable-line react-hooks/exhaustive-deps

  const loadLog = useCallback(
    async (jobId: string) => {
      if (!forgeTarget) return
      const seq = ++logSeqRef.current
      setLogLoading(true)
      setLogError(null)
      try {
        const res = await window.gitDesktop.forgeGetCiJobLog(forgeTarget, jobId)
        if (seq !== logSeqRef.current) return
        if (!res.ok || !res.data) {
          setJobLog(null)
          setLogError({ error: res.error })
          return
        }
        setJobLog({ jobId, log: res.data })
      } finally {
        if (seq === logSeqRef.current) setLogLoading(false)
      }
    },
    [forgeTarget]
  )

  // No log to fetch yet: a queued job has not started on any forge, and GitHub only serves
  // a job's log once it has finished (404 before then). Polling flips this when it moves on.
  const selectedJobStatus = detail?.jobs.find((j) => j.id === selectedJobId)?.status
  const logPending =
    selectedJobStatus === 'queued' ||
    (selectedJobStatus === 'in_progress' && forgeTarget?.provider === 'github')

  useEffect(() => {
    if (cachedLogJobId.current === selectedJobId && !logPending) return
    cachedLogJobId.current = undefined
    setJobLog(null)
    setLogError(null)
    setLogJump(null)
    if (selectedJobId && !logPending) void loadLog(selectedJobId)
    else {
      logSeqRef.current += 1
      setLogLoading(false)
    }
  }, [selectedJobId, logPending, loadLog])

  const handleAction = async (action: ForgeCiRunAction) => {
    if (!forgeTarget || !detail || pendingAction) return
    setPendingAction(action)
    try {
      const res = await window.gitDesktop.forgeRunCiAction(
        forgeTarget,
        detail.id,
        detail.branch,
        action
      )
      const message =
        action === 'cancel'
          ? t.toast.ciCancelRequested
          : action === 'rerun-failed'
            ? forgeTarget.provider === 'gitlab' ? t.modals.retryCiJobsSuccess : t.toast.ciRerunFailedRequested
            : t.toast.ciRerunRequested
      if (handleGitResult(res, fmt(message, { number: detail.number }))) {
        // GitLab's rerun creates a new pipeline, so the list needs a refresh too
        await Promise.all([loadDetail(detail.id, true), loadList()])
      }
    } finally {
      setPendingAction(null)
    }
  }

  const handleCopyLog = async () => {
    if (!log) return
    await window.gitDesktop.copyToClipboard(log.text)
    pushToast({ kind: 'success', title: t.toast.copied })
  }

  const statusLabel = (status: ForgeCiStatus): string => {
    switch (status) {
      case 'queued':
        return t.ci.statusQueued
      case 'in_progress':
        return t.ci.statusInProgress
      case 'success':
        return t.ci.statusSuccess
      case 'failure':
        return t.ci.statusFailure
      case 'cancelled':
        return t.ci.statusCancelled
      case 'skipped':
        return t.ci.statusSkipped
      default:
        return t.ci.statusNeutral
    }
  }

  if (!forgeTarget) return null

  const openCiAssistant = () => {
    if (!ciAttachment || !selectedJob) return
    if (selectedJob.status === 'failure') {
      attachAndSendAssistantContext(ciAttachment, t.ai.ciAssistantPrompt, locale, { newThread: true })
    } else {
      attachAssistantContext(ciAttachment)
    }
  }
  // A running pipeline's `updatedAt` is not its end: measure up to now instead
  const runDuration = detail
    ? formatDuration(detail.startedAt, detailActive ? undefined : detail.updatedAt)
    : ''

  const header = (
    <div className="flex h-11 shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-border-subtle bg-bg-sidebar/60 px-3">
      <div className="flex items-center gap-2 min-w-0 shrink-0">
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-fg-primary shrink-0">
          <Workflow className="h-4 w-4 text-status-modified shrink-0" />
          {t.ci.title}
        </span>
        <span className="forge-repo-pill rounded-md border border-border-subtle bg-bg-app px-2 py-0.5 font-mono text-2xs text-fg-muted truncate max-w-[180px]">
          {forgeTarget.providerLabel} · {forgeTarget.fullPath}
        </span>
        {repoPath && <ForgeAccountSwitcher repoPath={repoPath} target={forgeTarget} variant="pill" />}
        {apiSupported && (
          <div className="flex items-center rounded-md border border-border-subtle bg-bg-app p-0.5 shrink-0">
            {(['all', 'in_progress', 'success', 'failure'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={cn(
                  'whitespace-nowrap rounded px-2 py-0.5 text-2xs font-medium transition-colors',
                  statusFilter === st
                    ? 'bg-bg-active text-fg-primary'
                    : 'text-fg-muted hover:text-fg-secondary'
                )}
              >
                {st === 'all'
                  ? t.ci.filterAll
                  : st === 'in_progress'
                    ? t.ci.filterRunning
                    : st === 'success'
                      ? t.ci.filterSuccess
                      : t.ci.filterFailure}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="forge-toolbar-actions flex flex-1 items-center justify-end gap-1.5 min-w-0 overflow-hidden">
        {apiSupported && (
          <>
            <CompactSearchBox
              placeholder={t.ci.branchPlaceholder}
              debounceMs={400}
              maxLength={255}
              inlineClassName="max-w-[260px]"
              onDebouncedChange={setBranch}
              initialValue={cached?.branch}
            />
            <Button size="sm" onClick={() => void loadList()} disabled={loadingList} title={t.ci.refresh}>
              <RefreshCw className={cn('h-3.5 w-3.5', loadingList && 'animate-spin')} />
            </Button>
          </>
        )}
        <Button
          size="sm"
          title={t.ci.openOnWeb}
          onClick={() => void window.gitDesktop.openExternalUrl(forgeTarget.ciWebUrl)}
          className="whitespace-nowrap shrink-0"
        >
          <ExternalLink className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{t.ci.openOnWeb}</span>
        </Button>
      </div>
    </div>
  )

  if (!apiSupported) {
    return (
      <div className={cn('forge-view-container flex h-full flex-col bg-bg-app min-w-0', isIslands && 'island-card')}>
        {header}
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <Workflow className="h-8 w-8 text-fg-subtle" />
          <p className="text-sm font-medium text-fg-primary">
            {fmt(t.ci.webOnlyTitle, { provider: forgeTarget.providerLabel })}
          </p>
          <p className="max-w-[420px] text-xs leading-relaxed text-fg-muted">{t.ci.webOnlyDesc}</p>
          <Button
            size="sm"
            variant="primary"
            onClick={() => void window.gitDesktop.openExternalUrl(forgeTarget.ciWebUrl)}
          >
            <ExternalLink className="h-3.5 w-3.5" />
            {t.ci.openPipelinesOnWeb}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className={cn('forge-view-container flex h-full flex-col bg-bg-app min-w-0', isIslands && 'island-card')}>
      {header}

      <div ref={listPane.ref} className="flex-1 min-h-0">
        <PanelGroup direction="horizontal" autoSaveId="forge-ci-split" className="h-full">
          {/* Left: run list */}
          <Panel defaultSize={35} minSize={listPane.minSize} maxSize={50} className="flex flex-col bg-bg-sidebar/35 min-w-0">
            <div
              ref={listScrollRef}
              onScroll={maybeLoadMore}
              className="flex-1 overflow-y-auto divide-y divide-border-subtle"
            >
              {loadingList && runs.length === 0 ? (
                <div className="flex h-full items-center justify-center gap-2 text-xs text-fg-muted">
                  <Loader2 className="h-4 w-4 animate-spin text-accent" />
                  <span>Loading...</span>
                </div>
              ) : listError ? (
                <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                  <AlertCircle className="h-7 w-7 text-status-modified" />
                  <p className="text-xs text-fg-secondary leading-relaxed">{describeForgeLoadError(listError, locale)}</p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {repoPath && (
                      <ForgeAccountSwitcher repoPath={repoPath} target={forgeTarget} variant="button" />
                    )}
                    <Button size="sm" variant="primary" onClick={() => setSettingsModalOpen(true, 'forge')}>
                      <KeyRound className="h-3.5 w-3.5" />
                      {t.forge.goToForgeSettings}
                    </Button>
                  </div>
                </div>
              ) : runs.length === 0 ? (
                <div className="flex h-full items-center justify-center p-6 text-center text-xs text-fg-muted">
                  {t.ci.noRuns}
                </div>
              ) : (
                runs.map((run) => (
                  <button
                    key={run.id}
                    type="button"
                    onClick={() => setSelectedRunId(run.id)}
                    className={cn(
                      'flex w-full flex-col gap-1.5 px-3 py-2.5 text-left transition-colors',
                      run.id === selectedRunId ? 'bg-bg-selected' : 'hover:bg-bg-hover'
                    )}
                  >
                    <div className="flex items-start gap-2">
                      <span
                        className="flex h-[1lh] shrink-0 items-center text-xs leading-snug"
                        title={statusLabel(run.status)}
                      >
                        <CiStatusIcon status={run.status} />
                      </span>
                      <div
                        title={run.title}
                        className="min-w-0 flex-1 text-xs font-medium text-fg-primary leading-snug line-clamp-2"
                      >
                        {run.title}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 pl-5 text-2xs text-fg-muted">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="shrink-0 font-mono text-fg-subtle">#{run.number}</span>
                        {run.workflowName && <span className="truncate">{run.workflowName}</span>}
                        {run.branch && (
                          <span className="inline-flex min-w-0 items-center gap-0.5 font-mono">
                            <GitBranch className="h-3 w-3 shrink-0" />
                            <span className="truncate">{run.branch}</span>
                          </span>
                        )}
                      </span>
                      <span className="shrink-0">{formatRelativeTime(run.createdAt, locale)}</span>
                    </div>
                  </button>
                ))
              )}

              {!listError && runs.length > 0 && (
                <div className="flex min-h-[40px] items-center justify-center gap-2 px-3 py-2 text-2xs text-fg-muted">
                  {loadingMore ? (
                    <span className="inline-flex items-center gap-1.5 text-accent">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      {t.forge.loadingMore}
                    </span>
                  ) : loadMoreError ? (
                    <>
                      <span className="min-w-0 truncate" title={describeForgeLoadError(loadMoreError, locale)}>
                        {describeForgeLoadError(loadMoreError, locale)}
                      </span>
                      <Button size="xs" onClick={() => void loadMore()}>
                        {t.forge.retry}
                      </Button>
                    </>
                  ) : nextPage !== null ? (
                    <Button size="xs" variant="ghost" onClick={() => void loadMore()}>
                      {t.forge.loadMore}
                    </Button>
                  ) : (
                    <span className="text-fg-subtle">{fmt(t.forge.allLoaded, { count: runs.length })}</span>
                  )}
                </div>
              )}
            </div>
          </Panel>

          <PanelResizeHandle className="w-[1px]" />

          {/* Right: run detail, jobs and log */}
          <Panel defaultSize={65} minSize={42} className="flex flex-col min-w-0 bg-bg-app">
            {detailLoading ? (
              <div className="flex h-full items-center justify-center gap-2 text-xs text-fg-muted">
                <Loader2 className="h-4 w-4 animate-spin text-accent" />
                <span>Loading...</span>
              </div>
            ) : detailError ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                <AlertCircle className="h-7 w-7 text-status-modified" />
                <p className="text-xs text-fg-secondary leading-relaxed">{describeForgeLoadError(detailError, locale)}</p>
                {selectedRunId && (
                  <Button size="sm" onClick={() => void loadDetail(selectedRunId, false)}>
                    {t.forge.retry}
                  </Button>
                )}
              </div>
            ) : !detail ? (
              <div className="flex h-full items-center justify-center px-6 text-center text-xs text-fg-muted">
                {t.ci.selectRunHint}
              </div>
            ) : (
              <>
                <div className="shrink-0 border-b border-border-subtle bg-bg-sidebar/40 px-4 py-3 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2.5">
                    <div className="min-w-[180px] flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-border-default bg-bg-surface px-2 py-0.5 text-[11px] font-medium text-fg-secondary">
                          <CiStatusIcon status={detail.status} className="h-3 w-3" />
                          {statusLabel(detail.status)}
                        </span>
                        <span className="whitespace-nowrap font-mono text-xs text-fg-muted">#{detail.number}</span>
                        {detail.workflowName && (
                          <span className="truncate text-xs text-fg-secondary">{detail.workflowName}</span>
                        )}
                      </div>
                      <h2 className="selectable text-sm font-semibold text-fg-primary leading-snug break-words">
                        {detail.title}
                      </h2>
                    </div>

                    {/* Shrinkable so the buttons wrap instead of running past the pane edge */}
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      {isActiveStatus(detail.status) ? (
                        <Button
                          size="sm"
                          disabled={pendingAction !== null}
                          onClick={() => void handleAction('cancel')}
                        >
                          <Ban className="h-3.5 w-3.5 text-status-deleted" />
                          {pendingAction === 'cancel' ? t.ci.submittingAction : t.ci.cancelRun}
                        </Button>
                      ) : (
                        <>
                          {(detail.status === 'failure' || detail.status === 'cancelled') && (
                            <Button
                              size="sm"
                              disabled={pendingAction !== null}
                              onClick={() => void handleAction('rerun-failed')}
                            >
                              <RotateCcw className="h-3.5 w-3.5 text-status-deleted" />
                              {pendingAction === 'rerun-failed'
                                ? t.ci.submittingAction
                                : forgeTarget.provider === 'gitlab' ? t.modals.retryCiJobs : t.ci.rerunFailed}
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={pendingAction !== null}
                            onClick={() => void handleAction('rerun')}
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            {pendingAction === 'rerun'
                              ? t.ci.submittingAction
                              : forgeTarget.provider === 'gitlab' ? t.modals.newCiRun : t.ci.rerun}
                          </Button>
                        </>
                      )}
                      <Button size="sm" onClick={() => void window.gitDesktop.openExternalUrl(detail.webUrl)}>
                        <ExternalLink className="h-3.5 w-3.5" />
                        {t.forge.openInBrowser}
                      </Button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-fg-muted">
                    {detail.actor && (
                      <span className="inline-flex items-center gap-1.5 font-medium text-fg-secondary">
                        <ForgeUserAvatar user={detail.actor} size="sm" />
                        {detail.actor.login}
                      </span>
                    )}
                    {detail.event && (
                      <span className="rounded border border-border-subtle bg-bg-app px-1.5 py-0.5 font-mono">
                        {detail.event}
                      </span>
                    )}
                    {detail.branch && (
                      <span className="inline-flex items-center gap-1 font-mono">
                        <GitBranch className="h-3 w-3 text-accent" />
                        {detail.branch}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 font-mono">
                      <GitCommitHorizontal className="h-3 w-3" />
                      {detail.sha.slice(0, 8)}
                    </span>
                    <span title={detail.createdAt}>{formatRelativeTime(detail.createdAt, locale)}</span>
                    {runDuration && <span>{fmt(t.ci.duration, { value: runDuration })}</span>}
                    {detailActive && (
                      <span className="inline-flex items-center gap-1 text-status-modified">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        {fmt(t.ci.autoRefreshing, { seconds: CI_POLL_SECONDS })}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex-1 min-h-0">
                  <PanelGroup direction="vertical" autoSaveId="forge-ci-jobs-log" className="h-full">
                    <Panel defaultSize={38} minSize={15} className="flex flex-col min-h-0">
                      <div className="shrink-0 px-4 pt-2 pb-1 text-2xs font-semibold uppercase tracking-wide text-fg-muted">
                        {fmt(t.ci.jobsHeader, { count: detail.jobs.length })}
                      </div>
                      <div className="flex-1 overflow-y-auto px-2 pb-2">
                        {detail.jobsMayBeTruncated && (
                          <p className="px-2 py-1 text-xs text-fg-muted">{t.modals.truncatedItems}</p>
                        )}
                        {detail.jobs.length === 0 ? (
                          <div className="px-2 py-3 text-xs text-fg-muted">{t.ci.noJobs}</div>
                        ) : (
                          detail.jobs.map((job) => {
                            const isSel = job.id === selectedJobId
                            return (
                              <div key={job.id}>
                                <button
                                  type="button"
                                  onClick={() => setSelectedJobId(job.id)}
                                  className={cn(
                                    'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors',
                                    isSel ? 'bg-bg-selected text-fg-primary' : 'text-fg-secondary hover:bg-bg-hover'
                                  )}
                                >
                                  <CiStatusIcon status={job.status} />
                                  {job.stage && (
                                    <span className="shrink-0 rounded border border-border-subtle bg-bg-app px-1.5 font-mono text-2xs text-fg-muted">
                                      {job.stage}
                                    </span>
                                  )}
                                  <span className="min-w-0 flex-1 truncate" title={job.name}>
                                    {job.name}
                                  </span>
                                  <span className="shrink-0 text-2xs text-fg-muted">
                                    {formatDuration(job.startedAt, job.completedAt)}
                                  </span>
                                </button>
                                {isSel && job.steps.length > 0 && (
                                  <div className="ml-5 border-l border-border-subtle py-0.5 pl-2">
                                    {job.steps.map((step) => (
                                      <div
                                        key={step.number}
                                        className="flex items-center gap-2 px-2 py-0.5 text-2xs text-fg-muted"
                                      >
                                        <CiStatusIcon status={step.status} className="h-3 w-3" />
                                        <span className="min-w-0 flex-1 truncate" title={step.name}>
                                          {step.name}
                                        </span>
                                        <span className="shrink-0">
                                          {formatDuration(step.startedAt, step.completedAt)}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )
                          })
                        )}
                      </div>
                    </Panel>

                    <PanelResizeHandle className="h-[1px]" />

                    <Panel defaultSize={62} minSize={20} className="flex flex-col min-h-0 border-t border-border-subtle">
                      <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-bg-sidebar/40 px-3">
                        <span className="min-w-0 truncate text-2xs font-medium text-fg-secondary">
                          {selectedJob ? selectedJob.name : t.ci.selectJobHint}
                        </span>
                        {selectedJob && (
                          <span className="flex shrink-0 items-center gap-1">
                            {aiEnabled && !aiRepoDisabled && ciAttachment && (
                              <Button
                                size="xs"
                                variant="ghost"
                                disabled={!log}
                                title={selectedJob.status === 'failure' ? t.ai.ciAnalyze : t.ai.attachContext}
                                onClick={openCiAssistant}
                              >
                                <Sparkles className="h-3 w-3 text-accent" />
                                {t.ai.ciAnalyze}
                              </Button>
                            )}
                            <Button
                              size="xs"
                              variant="ghost"
                              title={t.ci.copyLog}
                              disabled={!log}
                              onClick={() => void handleCopyLog()}
                            >
                              <Copy className="h-3 w-3" />
                            </Button>
                            <Button
                              size="xs"
                              variant="ghost"
                              title={t.ci.logRefresh}
                              disabled={logLoading || logPending}
                              onClick={() => void loadLog(selectedJob.id)}
                            >
                              <RefreshCw className={cn('h-3 w-3', logLoading && 'animate-spin')} />
                            </Button>
                            {selectedJob.webUrl && (
                              <Button
                                size="xs"
                                variant="ghost"
                                title={t.forge.openInBrowser}
                                onClick={() => void window.gitDesktop.openExternalUrl(selectedJob.webUrl!)}
                              >
                                <ExternalLink className="h-3 w-3" />
                              </Button>
                            )}
                          </span>
                        )}
                      </div>
                      <div className="flex-1 min-h-0">
                        {!selectedJob ? null : logPending ? (
                          <div className="h-full overflow-y-auto">
                            <div className="flex min-h-full items-center justify-center gap-2 px-3 py-2">
                              <CiStatusIcon status={selectedJob.status} className="h-4 w-4" />
                              <p className="min-w-0 break-words text-xs leading-relaxed text-fg-secondary">
                                {fmt(
                                  selectedJob.status === 'queued' ? t.ci.logQueued : t.ci.logAfterFinish,
                                  { seconds: CI_POLL_SECONDS }
                                )}
                              </p>
                            </div>
                          </div>
                        ) : logLoading && !log ? (
                          <div className="flex h-full items-center justify-center gap-2 text-xs text-fg-muted">
                            <Loader2 className="h-4 w-4 animate-spin text-accent" />
                            <span>{t.ci.logLoading}</span>
                          </div>
                        ) : logError ? (
                          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                            <AlertCircle className="h-6 w-6 text-status-modified" />
                            <p className="text-xs text-fg-secondary leading-relaxed">{describeForgeLoadError(logError, locale)}</p>
                            <Button size="sm" onClick={() => void loadLog(selectedJob.id)}>
                              {t.forge.retry}
                            </Button>
                          </div>
                        ) : log ? (
                          <ContextMenu.Root>
                            <ContextMenu.Trigger asChild disabled={!aiEnabled || aiRepoDisabled || !ciAttachment}>
                              <div className="h-full min-h-0" onContextMenu={(event) => {
                                const selection = window.getSelection()
                                selectedLogText.current = selection?.anchorNode && selection.focusNode &&
                                  event.currentTarget.contains(selection.anchorNode) && event.currentTarget.contains(selection.focusNode)
                                  ? selection.toString().trim() : ''
                              }}>
                                <CiLogViewer log={log} jumpTo={logJump} />
                              </div>
                            </ContextMenu.Trigger>
                            <ContextMenu.Portal>
                              <ContextMenu.Content className="ui-context-anim z-[70] min-w-[180px] rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs">
                                <ContextMenu.Item
                                  className={ASSISTANT_MENU_ITEM_CLS}
                                  onSelect={() => ciAttachment && attachAssistantContext(ciAttachment, selectedLogText.current || undefined)}
                                >
                                  <Bot className="h-3.5 w-3.5 shrink-0 text-accent" />
                                  <span>{t.ai.attachContext}</span>
                                </ContextMenu.Item>
                              </ContextMenu.Content>
                            </ContextMenu.Portal>
                          </ContextMenu.Root>
                        ) : null}
                      </div>
                    </Panel>
                  </PanelGroup>
                </div>
              </>
            )}
          </Panel>
        </PanelGroup>
      </div>
    </div>
  )
}

function stripJobs(detail: ForgeCiRunDetail): ForgeCiRun {
  const { jobs: _jobs, ...run } = detail
  return run
}
