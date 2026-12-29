import { AssistantMenuItem, useAssistantAvailable } from '@renderer/components/ai/AssistantContextAction'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  AlertTriangle,
  Archive,
  ArrowUpFromLine,
  Ban,
  Check,
  CheckCheck,
  ChevronDown,
  Copy,
  ExternalLink,
  FileClock,
  FileCode2,
  FolderOpen,
  GitCommitHorizontal,
  GitMerge,
  Loader2,
  Minus,
  Play,
  Plus,
  RotateCcw,
  ShieldAlert,
  SkipForward,
  Sparkles,
  Undo2,
  X
} from 'lucide-react'
import type { ConflictResolutionStrategy, FileChange, WorkflowControlAction } from '@shared/git-types'
import type { CommitActionMode } from '@shared/settings-types'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { DIFF_PANE_MIN_PX, usePanelMinSize } from '@renderer/hooks/usePanelMinSize'
import { AppCheckbox, Button, StatusBadge } from '@renderer/components/ui/primitives'
import { FileTypeIcon } from '@renderer/components/ui/FileTypeIcon'
import { FixedContextMenu } from '@renderer/components/ui/FixedContextMenu'
import { DiffViewer } from '@renderer/components/diff/DiffViewer'
import { ThreeWayMergeEditor } from '@renderer/components/diff/ThreeWayMergeEditor'
import { getUnsavedWarningForGitAction } from '@renderer/utils/unsavedGuard'
import { cn, splitFilePath } from '@renderer/utils/cn'
import { MAX_COMMIT_BODY_LEN, MAX_COMMIT_SUMMARY_LEN, requestUndoHead, undoCommit } from '@renderer/utils/gitActions'
import { parseCommitMessage, startAiTask, type RunningAiTask } from '@renderer/utils/aiTask'
import { aiRepoKey } from '@shared/ai-types'

interface VirtualFileListProps {
  items: FileChange[]
  staged: boolean
  isRebasing?: boolean
  repoPath: string
  selectedKey: string | null
  onSelect: (file: FileChange) => void
  onToggleStage: (file: FileChange) => void
  onDiscard: (file: FileChange) => void
  onResolveConflict: (file: FileChange, strategy: ConflictResolutionStrategy) => void
  onStashFile: (file: FileChange) => void
  onAddToGitignore: (pattern: string, exactPath?: boolean) => void
  onOpenFileHistory: (filePath: string) => void
}

function VirtualFileList({
  items,
  staged,
  isRebasing = false,
  repoPath,
  selectedKey,
  onSelect,
  onToggleStage,
  onDiscard,
  onResolveConflict,
  onStashFile,
  onAddToGitignore,
  onOpenFileHistory
}: VirtualFileListProps) {
  const { t, fmt } = useI18n()
  const assistantAvailable = useAssistantAvailable()
  const pushToast = useAppStore((s) => s.pushToast)
  const openWorkingFile = useAppStore((s) => s.openWorkingFile)
  const parentRef = useRef<HTMLDivElement>(null)
  const [ctxMenu, setCtxMenu] = useState<{ file: FileChange; x: number; y: number } | null>(null)

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 30,
    overscan: 8
  })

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

  if (items.length === 0) {
    return (
      <div className="changes-empty-pane flex h-full flex-col items-center justify-center overflow-hidden px-4 py-3 text-center">
        <div
          className={cn(
            'changes-empty-icon mb-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-full',
            staged ? 'bg-bg-active/80 text-fg-muted' : 'bg-status-addedBg text-status-added'
          )}
        >
          {staged ? (
            <GitCommitHorizontal className="h-4 w-4" />
          ) : (
            <CheckCheck className="h-4 w-4" />
          )}
        </div>
        <div className="text-xs font-medium text-fg-secondary">
          {staged ? t.changes.emptyStagedTitle : t.changes.emptyUnstagedTitle}
        </div>
        <p className="changes-empty-desc mt-1 max-w-[210px] text-2xs text-fg-muted leading-relaxed">
          {staged ? t.changes.emptyStagedDesc : t.changes.emptyUnstagedDesc}
        </p>
      </div>
    )
  }

  const menuFile = ctxMenu?.file ?? null
  const menuName = menuFile ? splitFilePath(menuFile.path).name : ''
  const menuDotIdx = menuName.lastIndexOf('.')
  const menuExt = menuDotIdx > 0 ? menuName.slice(menuDotIdx) : ''
  const menuIsUntracked = menuFile?.status === 'untracked'
  const menuIsConflicted = menuFile?.status === 'unmerged'

  return (
    <div
      ref={parentRef}
      onScroll={() => ctxMenu && setCtxMenu(null)}
      className="h-full overflow-y-auto px-1.5 py-1"
    >
      <div style={{ height: `${virtualizer.getTotalSize()}px`, position: 'relative', width: '100%' }}>
        {virtualizer.getVirtualItems().map((vItem) => {
          const file = items[vItem.index]
          if (!file) return null
          const key = `${staged ? 'S' : 'U'}:${file.path}`
          const isSelected = key === selectedKey
          const { dir, name } = splitFilePath(file.path)

          return (
            <div
              key={key}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: `${vItem.size}px`,
                transform: `translateY(${vItem.start}px)`
              }}
            >
              <div
                role="button"
                tabIndex={0}
                data-tooltip-kind="content"
                title={file.oldPath ? `${file.oldPath} → ${file.path}` : undefined}
                onClick={() => onSelect(file)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setCtxMenu({ file, x: e.clientX, y: e.clientY })
                }}
                onKeyDown={(e) => e.key === 'Enter' && onSelect(file)}
                className={cn(
                  'group flex h-[28px] items-center gap-1.5 rounded-md px-2 text-xs cursor-pointer',
                  isSelected
                    ? 'bg-bg-selected text-fg-primary'
                    : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                )}
              >
                <StatusBadge status={file.status} />
                <FileTypeIcon name={name} className="h-3.5 w-3.5" />
                <span data-tooltip-truncated={file.path} className="truncate font-medium text-fg-primary">
                  {name}
                </span>
                {file.isSubmodule && (
                  <span className="shrink-0 rounded bg-bg-active px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none text-fg-muted">
                    {t.changes.submoduleBadge}
                  </span>
                )}
                {dir && (
                  <span data-tooltip-truncated={file.path} className="truncate text-2xs text-fg-muted flex-1">
                    {dir}
                  </span>
                )}

                {/* Hover quick buttons (native title avoids mounting Radix Tooltip per virtualized row) */}
                <div className="ml-auto hidden group-hover:flex items-center gap-0.5 shrink-0">
                  {!staged && (
                    <button
                      type="button"
                      title={t.changes.discardFile}
                      onClick={(e) => {
                        e.stopPropagation()
                        onDiscard(file)
                      }}
                      className="flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:bg-status-deletedBg hover:text-status-deleted"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    title={staged ? t.changes.unstageFile : t.changes.stageFile}
                    onClick={(e) => {
                      e.stopPropagation()
                      onToggleStage(file)
                    }}
                    className="flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:bg-bg-active hover:text-fg-primary"
                  >
                    {staged ? <Minus className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
            </div>
          )
        })}
      </div>

      {/* Single shared floating context menu */}
      {ctxMenu && menuFile && (
        <FixedContextMenu x={ctxMenu.x} y={ctxMenu.y} className="min-w-[215px]">
            {menuIsConflicted && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setCtxMenu(null)
                    onResolveConflict(menuFile, 'ours')
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-status-added hover:bg-status-addedBg"
                >
                  <ShieldAlert className="h-3.5 w-3.5" />
                  {menuFile.indexCode === 'D' || (menuFile.worktreeCode === 'A' && menuFile.indexCode === 'U')
                    ? fmt(t.modals.resolveByDeleting, { side: isRebasing ? t.changes.useOursRebase : t.changes.useOurs })
                    : isRebasing ? t.changes.useOursRebase : t.changes.useOurs}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCtxMenu(null)
                    onResolveConflict(menuFile, 'theirs')
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-status-renamed hover:bg-status-renamedBg"
                >
                  <ShieldAlert className="h-3.5 w-3.5" />
                  {menuFile.worktreeCode === 'D' || (menuFile.indexCode === 'A' && menuFile.worktreeCode === 'U')
                    ? fmt(t.modals.resolveByDeleting, { side: isRebasing ? t.changes.useTheirsRebase : t.changes.useTheirs })
                    : isRebasing ? t.changes.useTheirsRebase : t.changes.useTheirs}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCtxMenu(null)
                    onToggleStage(menuFile)
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
                >
                  <Check className="h-3.5 w-3.5 text-accent" />
                  {t.changes.markResolved}
                </button>
                <div className="my-1 h-px bg-border-subtle" />
              </>
            )}

            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                onToggleStage(menuFile)
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
            >
              {staged ? (
                <Minus className="h-3.5 w-3.5 text-status-modified" />
              ) : (
                <Plus className="h-3.5 w-3.5 text-status-added" />
              )}
              {staged ? t.changes.unstageFile : t.changes.stageFile}
            </button>

            {!staged && !menuIsConflicted && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setCtxMenu(null)
                    onStashFile(menuFile)
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
                >
                  <Archive className="h-3.5 w-3.5 text-fg-muted" />
                  {t.changes.stashFile}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCtxMenu(null)
                    onDiscard(menuFile)
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-status-deleted hover:bg-status-deletedBg"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {t.changes.discardFile}
                </button>
              </>
            )}

            {!menuIsUntracked && (
              <button
                type="button"
                onClick={() => {
                  setCtxMenu(null)
                  onOpenFileHistory(menuFile.path)
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
              >
                <FileClock className="h-3.5 w-3.5 text-fg-muted" />
                {t.changes.fileHistory}
              </button>
            )}

            {assistantAvailable && (
              <>
                <div className="my-1 h-px bg-border-subtle" />
                <AssistantMenuItem
                  context={{ kind: 'change', path: menuFile.path, staged }}
                  prompt={menuIsConflicted ? t.ai.assistantConflict : undefined}
                  onDone={() => setCtxMenu(null)}
                >
                  {menuIsConflicted ? t.ai.assistantConflict : t.ai.attachContext}
                </AssistantMenuItem>
              </>
            )}

            {!staged && (
              <>
                <div className="my-1 h-px bg-border-subtle" />
                <button
                  type="button"
                  onClick={() => {
                    setCtxMenu(null)
                    onAddToGitignore(menuFile.path, true)
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
                >
                  <Ban className="h-3.5 w-3.5 text-fg-muted" />
                  {t.changes.ignoreFile}
                </button>
                {menuExt && (
                  <button
                    type="button"
                    onClick={() => {
                      setCtxMenu(null)
                      onAddToGitignore(`*${menuExt}`)
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
                  >
                    <Ban className="h-3.5 w-3.5 text-fg-muted" />
                    {fmt(t.changes.ignoreExtension, { ext: menuExt })}
                  </button>
                )}
              </>
            )}

            <div className="my-1 h-px bg-border-subtle" />

            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                void openWorkingFile(menuFile.path)
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
            >
              <FileCode2 className="h-3.5 w-3.5 text-fg-muted" />
              {t.changes.openInFiles}
            </button>
            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                void window.gitDesktop.openFileInSystem(repoPath, menuFile.path)
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
            >
              <ExternalLink className="h-3.5 w-3.5 text-fg-muted" />
              {t.changes.openFile}
            </button>
            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                void window.gitDesktop.showInExplorer(
                  `${repoPath}\\${menuFile.path.replace(/\//g, '\\')}`
                )
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
            >
              <FolderOpen className="h-3.5 w-3.5 text-fg-muted" />
              {t.changes.revealFile}
            </button>
            <button
              type="button"
              onClick={async () => {
                setCtxMenu(null)
                await window.gitDesktop.copyToClipboard(menuFile.path)
                pushToast({ kind: 'info', title: t.toast.copied })
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
            >
              <Copy className="h-3.5 w-3.5 text-fg-muted" />
              {t.changes.copyPath}
            </button>
            <button
              type="button"
              onClick={async () => {
                setCtxMenu(null)
                await window.gitDesktop.copyToClipboard(
                  `${repoPath}/${menuFile.path}`.replace(/\\/g, '/')
                )
                pushToast({ kind: 'info', title: t.toast.copied })
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
            >
              <Copy className="h-3.5 w-3.5 text-fg-muted" />
              {t.changes.copyAbsPath}
            </button>
        </FixedContextMenu>
      )}
    </div>
  )
}

const CommitFormPanel = memo(function CommitFormPanel({
  repoPath,
  stagedCount
}: {
  repoPath: string
  stagedCount: number
}) {
  const { t } = useI18n()
  const commitSummaryLimit = useAppStore((s) => s.settings.commitSummaryLimit)
  const defaultCommitAction = useAppStore((s) => s.settings.defaultCommitAction ?? 'commit')
  const status = useAppStore((s) => s.status)
  const refreshActiveRepo = useAppStore((s) => s.refreshActiveRepo)
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const pushToast = useAppStore((s) => s.pushToast)
  const openConfirm = useAppStore((s) => s.openConfirm)
  const commitDraft = useAppStore((s) => s.commitDrafts[repoPath.toLowerCase()])
  const setCommitDraft = useAppStore((s) => s.setCommitDraft)

  const summary = commitDraft?.subject ?? ''
  const body = commitDraft?.body ?? ''
  const setSummary = (next: string) => {
    const safe = next.length > MAX_COMMIT_SUMMARY_LEN ? next.slice(0, MAX_COMMIT_SUMMARY_LEN) : next
    const cur = useAppStore.getState().commitDrafts[repoPath.toLowerCase()]
    setCommitDraft(repoPath, { subject: safe, body: cur?.body ?? '' })
  }
  const setBody = (next: string) => {
    const safe = next.length > MAX_COMMIT_BODY_LEN ? next.slice(0, MAX_COMMIT_BODY_LEN) : next
    const cur = useAppStore.getState().commitDrafts[repoPath.toLowerCase()]
    setCommitDraft(repoPath, { subject: cur?.subject ?? '', body: safe })
  }

  const [amend, setAmend] = useState(false)
  const [commitMode, setCommitMode] = useState<CommitActionMode>(defaultCommitAction)
  const [submitting, setSubmitting] = useState(false)

  const locale = useAppStore((s) => s.settings.locale)
  const aiEnabled = useAppStore((s) => s.settings.ai?.enabled ?? false)
  const aiRepoDisabled = useAppStore(
    (s) => s.settings.ai?.disabledRepos.includes(aiRepoKey(repoPath)) ?? false
  )
  const [generating, setGenerating] = useState(false)
  const aiTaskRef = useRef<RunningAiTask | null>(null)

  // Switching repository or leaving the view stops a generation still writing into the old draft
  useEffect(() => {
    return () => {
      aiTaskRef.current?.cancel()
      aiTaskRef.current = null
    }
  }, [repoPath])

  const runGenerate = async () => {
    const task = startAiTask(
      { feature: 'commitMessage', repoPath, locale, summaryLimit: commitSummaryLimit },
      (fullText) => {
        const parsed = parseCommitMessage(fullText)
        setCommitDraft(repoPath, {
          subject: parsed.subject.slice(0, MAX_COMMIT_SUMMARY_LEN),
          body: parsed.body.slice(0, MAX_COMMIT_BODY_LEN)
        })
      }
    )
    aiTaskRef.current = task
    setGenerating(true)
    try {
      const res = await task.done
      if (!res.ok) handleGitResult(res)
    } finally {
      if (aiTaskRef.current === task) aiTaskRef.current = null
      if (!aiTaskRef.current) setGenerating(false)
    }
  }

  const handleGenerate = () => {
    if (aiTaskRef.current) {
      aiTaskRef.current.cancel()
      return
    }
    if (summary.trim() || body.trim()) {
      openConfirm({
        title: t.ai.overwriteDraftTitle,
        description: t.ai.overwriteDraftDesc,
        confirmLabel: t.ai.overwriteDraftConfirm,
        onConfirm: () => {
          void runGenerate()
        }
      })
      return
    }
    void runGenerate()
  }

  const canGenerate = generating || (stagedCount > 0 && !aiRepoDisabled && !submitting)

  useEffect(() => {
    setCommitMode(defaultCommitAction)
  }, [defaultCommitAction])

  const handleToggleAmend = async (checked: boolean) => {
    setAmend(checked)
    if (checked && !summary.trim()) {
      const res = await window.gitDesktop.getLastCommitMessage(repoPath)
      if (res.ok && res.data) {
        setCommitDraft(repoPath, {
          subject: res.data.subject.slice(0, MAX_COMMIT_SUMMARY_LEN),
          body: res.data.body.slice(0, MAX_COMMIT_BODY_LEN)
        })
      }
    }
  }

  const canCommit =
    summary.trim().length > 0 && (stagedCount > 0 || amend) && !submitting && !generating

  const canUndoLastCommit = Boolean(status?.headOid) && !status?.detached && !submitting

  const handleCommit = async (overrideMode?: CommitActionMode) => {
    const mode = overrideMode ?? commitMode
    if (!canCommit) return
    const pushAfter = mode === 'commit-push'
    setSubmitting(true)
    try {
      const res = await window.gitDesktop.commit(repoPath, {
        subject: summary.trim(),
        body: body.trim() || undefined,
        amend,
        pushAfter
      })
      if (res.ok && res.data?.commitSucceeded) {
        setCommitDraft(repoPath, { subject: '', body: '' })
        setAmend(false)
        if (pushAfter && res.data.pushSucceeded === false) {
          const pushErrTitle = res.data.pushError
            ? locale === 'zh-CN'
              ? res.data.pushError.titleZh
              : res.data.pushError.titleEn
            : ''
          pushToast({
            kind: 'error',
            title: t.toast.commitSucceededPushFailed,
            detail: pushErrTitle || undefined,
            showLogAction: true
          })
        } else {
          pushToast({
            kind: 'success',
            title: pushAfter ? t.toast.commitAndPushSuccess : t.toast.commitSuccess
          })
        }
        await refreshActiveRepo(['status', 'refs', 'history'])
      } else {
        handleGitResult(res)
      }
    } finally {
      setSubmitting(false)
    }
  }

  const handleUndoLastCommit = () => {
    if (!canUndoLastCommit) return
    requestUndoHead(repoPath, async (headOid) => {
      setSubmitting(true)
      try {
        if (await undoCommit(repoPath, headOid, headOid)) setAmend(false)
      } finally {
        setSubmitting(false)
      }
    })
  }

  return (
    <div className="changes-commit-form shrink-0 border-t border-border-default bg-bg-sidebar p-2.5 space-y-2 min-w-0">
      <div className="flex items-center gap-1.5 rounded-md border border-border-default bg-bg-app px-2.5 py-1.5 transition-colors focus-within:border-accent">
        <input
          type="text"
          maxLength={MAX_COMMIT_SUMMARY_LEN}
          value={summary}
          readOnly={generating}
          onChange={(e) => setSummary(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault()
              void handleCommit()
            }
          }}
          placeholder={t.changes.commitSummaryPlaceholder}
          className="min-w-0 flex-1 bg-transparent text-xs text-fg-primary placeholder:text-fg-subtle focus:outline-none"
        />
        <span
          className={cn(
            'shrink-0 select-none font-mono text-[10px] leading-none',
            commitSummaryLimit > 0 && summary.length > commitSummaryLimit
              ? 'text-status-modified'
              : 'text-fg-subtle'
          )}
        >
          {summary.length}
        </span>
        {aiEnabled && (
          <button
            type="button"
            disabled={!canGenerate}
            onClick={handleGenerate}
            title={
              generating
                ? t.ai.generatingStop
                : aiRepoDisabled
                  ? t.ai.generateRepoDisabled
                  : stagedCount === 0
                    ? t.ai.generateNeedsStaged
                    : t.ai.generateCommit
            }
            aria-label={generating ? t.ai.generatingStop : t.ai.generateCommit}
            className="ui-press -mr-1 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-fg-muted transition-colors hover:bg-bg-hover hover:text-accent disabled:pointer-events-none disabled:opacity-40"
          >
            {generating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
          </button>
        )}
      </div>

      <textarea
        rows={4}
        maxLength={MAX_COMMIT_BODY_LEN}
        value={body}
        readOnly={generating}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault()
            void handleCommit()
          }
        }}
        placeholder={t.changes.commitBodyPlaceholder}
        className="w-full h-[96px] resize-none rounded-md border border-border-default bg-bg-app px-2.5 py-1.5 text-xs leading-relaxed text-fg-primary [overflow-wrap:anywhere] placeholder:text-fg-subtle focus:border-accent focus:outline-none"
      />

      <div className="flex h-6 flex-nowrap items-center justify-between gap-2 text-2xs min-w-0">
        <AppCheckbox
          checked={amend}
          onCheckedChange={(checked) => void handleToggleAmend(checked)}
          label={t.changes.amendLastCommit}
          className="changes-amend-checkbox flex-1 min-w-0"
        />

        <button
          type="button"
          disabled={!canUndoLastCommit}
          onClick={handleUndoLastCommit}
          title={
            canUndoLastCommit ? t.changes.undoLastCommitFull : t.changes.undoLastCommitRootHint
          }
          className="ui-press inline-flex h-6 shrink-0 whitespace-nowrap items-center gap-1 rounded-md px-1.5 text-2xs text-fg-muted transition-colors hover:bg-bg-hover hover:text-fg-primary disabled:pointer-events-none disabled:opacity-40"
        >
          <Undo2 className="h-3.5 w-3.5 shrink-0" />
          <span className="changes-undo-label">{t.changes.undoLastCommit}</span>
        </button>
      </div>

      {amend && status?.upstream && status.ahead === 0 && (
        <p className="text-2xs text-status-modified">{t.modals.publishedHistoryHint}</p>
      )}

      {/* VS Code-style Split Commit Button + Action Mode Dropdown */}
      <div className="flex w-full items-stretch min-w-0">
        <button
          type="button"
          disabled={!canCommit}
          onClick={() => void handleCommit()}
          className="changes-commit-btn ui-press inline-flex h-8 flex-1 min-w-0 items-center justify-center gap-1.5 rounded-l-md bg-accent-solid px-2.5 text-xs font-medium text-accent-fg shadow-sm transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:pointer-events-none disabled:opacity-45"
        >
          {amend ? (
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
          ) : commitMode === 'commit-push' ? (
            <ArrowUpFromLine className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <GitCommitHorizontal className="h-3.5 w-3.5 shrink-0" />
          )}
          <span className="truncate">
            {submitting
              ? t.changes.committing
              : amend
                ? commitMode === 'commit-push'
                  ? t.changes.amendAndPushButton
                  : t.changes.amendButton
                : commitMode === 'commit-push'
                  ? `${t.changes.commitAndPushButton}${stagedCount > 0 ? ` (${stagedCount})` : ''}`
                  : `${t.changes.commitButton}${stagedCount > 0 ? ` (${stagedCount})` : ''}`}
          </span>
        </button>

        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              disabled={submitting}
              aria-label="Commit actions"
              className={cn(
                'ui-press inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-r-md border-l border-white/25 bg-accent-solid text-accent-fg shadow-sm transition-[background-color,opacity] hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:pointer-events-none disabled:opacity-45',
                !canCommit && 'opacity-70 hover:opacity-95'
              )}
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              side="top"
              align="end"
              sideOffset={6}
              className="ui-popover-anim z-[60] min-w-[210px] rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs"
            >
              <DropdownMenu.Item
                onSelect={() => {
                  setCommitMode('commit')
                  if (canCommit) void handleCommit('commit')
                }}
                className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
              >
                <span className="flex items-center gap-2">
                  <GitCommitHorizontal className="h-3.5 w-3.5 text-fg-muted" />
                  {t.changes.commitActionCommit}
                </span>
                {commitMode === 'commit' && <Check className="h-3.5 w-3.5 text-accent" />}
              </DropdownMenu.Item>

              <DropdownMenu.Item
                onSelect={() => {
                  setCommitMode('commit-push')
                  if (canCommit) void handleCommit('commit-push')
                }}
                className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
              >
                <span className="flex items-center gap-2">
                  <ArrowUpFromLine className="h-3.5 w-3.5 text-accent" />
                  {t.changes.commitActionCommitPush}
                </span>
                {commitMode === 'commit-push' && <Check className="h-3.5 w-3.5 text-accent" />}
              </DropdownMenu.Item>

              <DropdownMenu.Separator className="my-1 h-px bg-border-subtle" />

              <DropdownMenu.Item
                disabled={!canUndoLastCommit}
                onSelect={handleUndoLastCommit}
                className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover data-[disabled]:pointer-events-none data-[disabled]:opacity-40"
              >
                <Undo2 className="h-3.5 w-3.5 text-status-modified" />
                <span>{t.changes.undoLastCommitFull}</span>
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </div>
  )
})

export function ChangesView() {
  const { t, fmt } = useI18n()
  // Cap leaves the list its 26% minimum
  const diffPane = usePanelMinSize(DIFF_PANE_MIN_PX, 42, 74)
  const repoPath = useAppStore((s) => s.settings.activeRepoPath)
  const isIslands = useAppStore((s) => s.settings.layoutMode === 'islands')
  const status = useAppStore((s) => s.status)
  const selectedChange = useAppStore((s) => s.selectedChange)
  const activeDiff = useAppStore((s) => s.activeDiff)
  const diffLoading = useAppStore((s) => s.diffLoading)
  const selectChange = useAppStore((s) => s.selectChange)
  const refreshActiveRepo = useAppStore((s) => s.refreshActiveRepo)
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const openConfirm = useAppStore((s) => s.openConfirm)
  const clearDiffLineSelection = useAppStore((s) => s.clearDiffLineSelection)
  const openFileHistory = useAppStore((s) => s.openFileHistory)
  const addRepository = useAppStore((s) => s.addRepository)
  const notifyDiskOverwrite = useAppStore((s) => s.notifyDiskOverwrite)

  const unstagedAll = useMemo(() => {
    if (!status) return []
    return [...status.conflicted, ...status.unstaged, ...status.untracked]
  }, [status])

  const selectedConflictedFile = useMemo(() => {
    if (!status || !selectedChange || selectedChange.staged) return null
    return status.conflicted.find((f) => f.path === selectedChange.path) ?? null
  }, [status, selectedChange])

  const [conflictViewMode, setConflictViewMode] = useState<'merge' | 'diff'>('merge')

  useEffect(() => {
    setConflictViewMode('merge')
  }, [repoPath, selectedConflictedFile?.path])

  const stagedList = status?.staged ?? []

  if (!repoPath || !status) {
    return null
  }

  const selectedKey = selectedChange
    ? `${selectedChange.staged ? 'S' : 'U'}:${selectedChange.path}`
    : null

  const handleStageFile = async (file: FileChange) => {
    const doStage = async () => {
      const res = await window.gitDesktop.stageFiles(repoPath, [file.path])
      if (handleGitResult(res)) {
        await refreshActiveRepo(['status'])
      }
    }
    if (file.status === 'unmerged' && typeof window.gitDesktop.checkConflictMarkers === 'function') {
      const checkRes = await window.gitDesktop.checkConflictMarkers(repoPath, file.path)
      const markerCount = checkRes.ok ? (checkRes.data?.markerCount ?? 0) : 0
      if (markerCount > 0) {
        openConfirm({
          title: t.merge.remainingMarkersTitle,
          description: fmt(t.merge.remainingMarkersDesc, { count: markerCount }),
          confirmLabel: t.merge.stageAnyway,
          danger: true,
          onConfirm: doStage
        })
        return
      }
    }
    await doStage()
  }

  const handleUnstageFile = async (file: FileChange) => {
    const paths = file.oldPath
      ? Array.from(new Set([file.oldPath, file.path]))
      : [file.path]
    const res = await window.gitDesktop.unstageFiles(repoPath, paths)
    if (handleGitResult(res)) {
      await refreshActiveRepo(['status'])
    }
  }

  const handleStageAll = async () => {
    const res = await window.gitDesktop.stageAll(repoPath)
    if (handleGitResult(res)) {
      await refreshActiveRepo(['status'])
    }
  }

  const handleUnstageAll = async () => {
    const res = await window.gitDesktop.unstageAll(repoPath)
    if (handleGitResult(res)) {
      await refreshActiveRepo(['status'])
    }
  }

  const handleDiscardFile = (file: FileChange) => {
    if (
      file.isSubmodule &&
      (file.submoduleDirty?.trackedModified || file.submoduleDirty?.untrackedPresent)
    ) {
      const subAbsPath = `${repoPath.replace(/[/\\]+$/, '')}${repoPath.includes('\\') ? '\\' : '/'}${file.path.replace(/[/\\]+/g, repoPath.includes('\\') ? '\\' : '/')}`
      openConfirm({
        title: t.changes.submoduleDirtyDiscardTitle,
        description: fmt(t.changes.submoduleDirtyDiscardDesc, { path: file.path }),
        confirmLabel: t.changes.submoduleOpenStandalone,
        onConfirm: async () => {
          await addRepository(subAbsPath)
        }
      })
      return
    }
    const isUntracked = file.status === 'untracked'
    const baseDesc = fmt(
      isUntracked ? t.modals.discardUntrackedDesc : t.modals.discardFileDesc,
      { path: file.path }
    )
    const unsavedWarn = getUnsavedWarningForGitAction(repoPath, [file.path])
    openConfirm({
      title: t.modals.discardFileTitle,
      description: unsavedWarn ? `${baseDesc}\n\n${unsavedWarn}` : baseDesc,
      danger: true,
      onConfirm: async () => {
        const res = await window.gitDesktop.discardFiles(repoPath, [
          { path: file.path, untracked: isUntracked }
        ])
        if (handleGitResult(res)) {
          notifyDiskOverwrite(repoPath, [file.path])
          await refreshActiveRepo(['status'])
        }
      }
    })
  }

  const handleResolveConflict = (
    file: FileChange,
    strategy: ConflictResolutionStrategy
  ) => {
    const isRebasing = Boolean(status.isRebasing)
    const sideLabel =
      strategy === 'ours'
        ? isRebasing
          ? t.changes.useOursRebase
          : t.changes.useOurs
        : isRebasing
          ? t.changes.useTheirsRebase
          : t.changes.useTheirs
    const willDelete =
      (strategy === 'ours' &&
        (file.indexCode === 'D' || (file.worktreeCode === 'A' && file.indexCode === 'U'))) ||
      (strategy === 'theirs' &&
        (file.worktreeCode === 'D' || (file.indexCode === 'A' && file.worktreeCode === 'U')))
    const baseDesc = willDelete
      ? fmt(t.merge.quickResolveDeleteConfirmDesc, { path: file.path, side: sideLabel })
      : fmt(t.merge.quickResolveOverwriteConfirmDesc, { path: file.path, side: sideLabel })
    const unsavedWarn = getUnsavedWarningForGitAction(repoPath, [file.path])

    openConfirm({
      title: t.merge.quickResolveConfirmTitle,
      description: unsavedWarn ? `${baseDesc}\n\n${unsavedWarn}` : baseDesc,
      confirmLabel: t.modals.execute,
      danger: true,
      onConfirm: async () => {
        const res = await window.gitDesktop.resolveConflict(repoPath, file.path, strategy)
        if (handleGitResult(res, fmt(t.toast.conflictResolved, { path: file.path }))) {
          notifyDiskOverwrite(repoPath, [file.path])
          await refreshActiveRepo(['status'])
        }
      }
    })
  }

  const handleStashSingleFile = async (file: FileChange) => {
    const runStash = async () => {
      const res = await window.gitDesktop.stashPush(repoPath, {
        message: `Stash ${file.path}`,
        includeUntracked: file.status === 'untracked',
        paths: [file.path]
      })
      if (handleGitResult(res, t.toast.stashCreated)) {
        notifyDiskOverwrite(repoPath, [file.path])
        await refreshActiveRepo(['status', 'refs', 'stashes'])
      }
    }
    const hasMixedStaged =
      (file.indexCode !== '.' && file.indexCode !== '?') ||
      status.staged.some((f) => f.path === file.path)
    const unsavedWarn = getUnsavedWarningForGitAction(repoPath, [file.path])
    if (hasMixedStaged || unsavedWarn) {
      const parts: string[] = []
      if (hasMixedStaged) parts.push(fmt(t.changes.stashMixedWarningDesc, { path: file.path }))
      if (unsavedWarn) parts.push(unsavedWarn)
      openConfirm({
        title: t.changes.stashMixedWarningTitle,
        description: parts.join('\n\n'),
        confirmLabel: t.modals.execute,
        danger: true,
        onConfirm: runStash
      })
      return
    }
    await runStash()
  }

  const handleAddToGitignore = async (pattern: string, exactPath?: boolean) => {
    const res = await window.gitDesktop.addToGitignore(repoPath, pattern, exactPath)
    if (handleGitResult(res, fmt(t.toast.gitignoreAdded, { pattern }))) {
      await refreshActiveRepo(['status'])
    }
  }

  const handleWorkflowControl = (action: WorkflowControlAction, label: string, confirm = true) => {
    const run = async () => {
      const res = await window.gitDesktop.workflowControl(repoPath, action)
      if (handleGitResult(res, t.toast.workflowDone)) {
        if (action.endsWith('-abort') || action === 'rebase-skip') {
          notifyDiskOverwrite(repoPath, 'all')
        }
        await refreshActiveRepo(['status', 'refs', 'history'])
      } else {
        await refreshActiveRepo(['status'])
      }
    }
    if (!confirm) {
      void run()
      return
    }
    const baseDesc = action === 'rebase-skip'
      ? t.modals.skipRebaseDesc
      : fmt(t.modals.abortWorkflowDesc, { action: label })
    const unsavedWarn =
      action.endsWith('-abort') || action === 'rebase-skip'
        ? getUnsavedWarningForGitAction(repoPath, 'all')
        : null
    openConfirm({
      title: action === 'rebase-skip' ? t.modals.skipRebaseTitle : t.modals.abortWorkflowTitle,
      description: unsavedWarn ? `${baseDesc}\n\n${unsavedWarn}` : baseDesc,
      danger: true,
      onConfirm: run
    })
  }

  const handleHunkAction = (action: 'stage' | 'unstage' | 'discard', hunkIndex: number) => {
    if (!selectedChange) return
    const run = async () => {
      const res = await window.gitDesktop.applyPatchAction({
        repoPath,
        filePath: selectedChange.path,
        staged: selectedChange.staged,
        action,
        hunkIndex,
        contextLines: activeDiff?.contextLines,
        ignoreWhitespace: activeDiff?.ignoreWhitespace,
        expectedDiffHash: activeDiff?.rawDiffHash
      })
      if (handleGitResult(res)) {
        if (action === 'discard') notifyDiskOverwrite(repoPath, [selectedChange.path])
        clearDiffLineSelection()
      }
      await refreshActiveRepo(['status'])
    }

    if (action === 'discard') {
      const baseDesc = fmt(t.modals.discardHunkDesc, { path: selectedChange.path })
      const unsavedWarn = getUnsavedWarningForGitAction(repoPath, [selectedChange.path])
      openConfirm({
        title: t.modals.discardHunkTitle,
        description: unsavedWarn ? `${baseDesc}\n\n${unsavedWarn}` : baseDesc,
        danger: true,
        onConfirm: run
      })
      return
    }
    void run()
  }

  const handleLinesAction = (
    action: 'stage' | 'unstage' | 'discard',
    hunkGroups: Array<{ hunkIndex: number; lineIds: string[] }>
  ) => {
    if (!selectedChange || hunkGroups.length === 0) return
    const run = async () => {
      const res = await window.gitDesktop.applyPatchAction({
        repoPath,
        filePath: selectedChange.path,
        staged: selectedChange.staged,
        action,
        selections: hunkGroups,
        contextLines: activeDiff?.contextLines,
        ignoreWhitespace: activeDiff?.ignoreWhitespace,
        expectedDiffHash: activeDiff?.rawDiffHash
      })
      if (handleGitResult(res)) {
        if (action === 'discard') notifyDiskOverwrite(repoPath, [selectedChange.path])
        clearDiffLineSelection()
      }
      await refreshActiveRepo(['status'])
    }

    if (action === 'discard') {
      const baseDesc = fmt(t.modals.discardHunkDesc, { path: selectedChange.path })
      const unsavedWarn = getUnsavedWarningForGitAction(repoPath, [selectedChange.path])
      openConfirm({
        title: t.modals.discardHunkTitle,
        description: unsavedWarn ? `${baseDesc}\n\n${unsavedWarn}` : baseDesc,
        danger: true,
        onConfirm: run
      })
      return
    }
    void run()
  }

  return (
    // Measured to turn the diff pane's pixel minimum into a percentage
    <div ref={diffPane.ref} className="h-full">
    <PanelGroup
      direction="horizontal"
      autoSaveId="changes-main-split-v2"
      className={cn('h-full', isIslands && '!overflow-visible')}
      style={isIslands ? { overflow: 'visible' } : undefined}
    >
      {/* Left column: Dual-pane Unstaged / Staged + Commit Form */}
      <Panel
        defaultSize={34}
        minSize={26}
        maxSize={52}
        className={cn(
          'changes-list-pane flex flex-col min-w-[212px]',
          isIslands ? 'island-card bg-bg-sidebar' : 'bg-bg-sidebar/40'
        )}
      >
        {/* Scroll wrapper (the Panel itself clips): when the column is too short for the lists'
            minimum height plus the commit form, the column scrolls instead of squashing the lists */}
        <div className="flex h-full min-h-0 flex-col overflow-y-auto overflow-x-hidden">
        {(status.isMerging || status.isRebasing || status.isCherryPicking || status.isReverting) && (
          <div className="shrink-0 border-b border-status-modified/30 bg-status-modifiedBg px-3 py-2 text-[11px] text-status-modified space-y-2">
            <div className="flex items-start gap-2">
              <span className="flex h-[1lh] shrink-0 items-center">
                <AlertTriangle className="h-3.5 w-3.5" />
              </span>
              <span>
                {status.isMerging
                  ? t.changes.mergingBanner
                  : status.isRebasing
                    ? t.changes.rebasingBanner
                    : status.isCherryPicking
                      ? t.changes.cherryPickingBanner
                      : t.changes.revertingBanner}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {status.isMerging && (
                <Button
                  size="xs"
                  variant="primary"
                  disabled={status.conflicted.length > 0}
                  onClick={() => handleWorkflowControl('merge-continue', t.changes.continueMerge, false)}
                >
                  <Play className="h-3 w-3" />
                  {t.changes.continueMerge}
                </Button>
              )}
              {status.isRebasing && (
                <>
                  <Button
                    size="xs"
                    variant="primary"
                    disabled={status.conflicted.length > 0}
                    onClick={() => handleWorkflowControl('rebase-continue', t.changes.continueRebase, false)}
                  >
                    <Play className="h-3 w-3" />
                    {t.changes.continueRebase}
                  </Button>
                  <Button
                    size="xs"
                    variant="default"
                    onClick={() => handleWorkflowControl('rebase-skip', t.changes.skipRebase)}
                  >
                    <SkipForward className="h-3 w-3" />
                    {t.changes.skipRebase}
                  </Button>
                </>
              )}
              {status.isCherryPicking && (
                <Button
                  size="xs"
                  variant="primary"
                  disabled={status.conflicted.length > 0}
                  onClick={() => handleWorkflowControl('cherry-pick-continue', t.changes.continueCherryPick, false)}
                >
                  <Play className="h-3 w-3" />
                  {t.changes.continueCherryPick}
                </Button>
              )}
              {status.isReverting && (
                <Button
                  size="xs"
                  variant="primary"
                  disabled={status.conflicted.length > 0}
                  onClick={() => handleWorkflowControl('revert-continue', t.changes.continueRevert, false)}
                >
                  <Play className="h-3 w-3" />
                  {t.changes.continueRevert}
                </Button>
              )}
              {status.isMerging && (
                <Button
                  size="xs"
                  variant="danger"
                  onClick={() => handleWorkflowControl('merge-abort', t.changes.abortMerge)}
                >
                  <X className="h-3 w-3" />
                  {t.changes.abortMerge}
                </Button>
              )}
              {status.isRebasing && (
                <Button
                  size="xs"
                  variant="danger"
                  onClick={() => handleWorkflowControl('rebase-abort', t.changes.abortRebase)}
                >
                  <X className="h-3 w-3" />
                  {t.changes.abortRebase}
                </Button>
              )}
              {status.isCherryPicking && (
                <Button
                  size="xs"
                  variant="danger"
                  onClick={() => handleWorkflowControl('cherry-pick-abort', t.changes.abortCherryPick)}
                >
                  <X className="h-3 w-3" />
                  {t.changes.abortCherryPick}
                </Button>
              )}
              {status.isReverting && (
                <Button
                  size="xs"
                  variant="danger"
                  onClick={() => handleWorkflowControl('revert-abort', t.changes.abortRevert)}
                >
                  <X className="h-3 w-3" />
                  {t.changes.abortRevert}
                </Button>
              )}
            </div>
          </div>
        )}

        {/* Dual vertical file lists. Never shorter than 140px: at the split's 22% minimum that still
            leaves each section ≥ 30px, enough for its (shrinkable, ≥ 28px) header */}
        <div className="flex-1 min-h-[140px]">
          {status.totalChanges === 0 ? (
            <div className="flex h-full flex-col items-center justify-center px-6 text-center">
              <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-status-addedBg text-status-added">
                <CheckCheck className="h-5 w-5" />
              </div>
              <div className="text-xs font-semibold text-fg-primary">{t.changes.cleanTitle}</div>
              <p className="mt-1 text-2xs text-fg-muted leading-relaxed">{t.changes.cleanDesc}</p>
            </div>
          ) : (
            <PanelGroup direction="vertical" autoSaveId="changes-staged-split" className="h-full">
              {/* Unstaged section */}
              <Panel defaultSize={55} minSize={22} className="flex flex-col min-h-0">
                <div className="flex h-9 min-h-[28px] shrink items-center justify-between gap-1.5 overflow-hidden border-b border-border-subtle px-2.5 bg-bg-sidebar/70">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="whitespace-nowrap text-xs font-semibold text-fg-primary">
                      {t.changes.unstaged}
                    </span>
                    <span className="shrink-0 rounded-full bg-bg-active px-2 py-0.5 text-2xs font-mono text-fg-secondary leading-none">
                      {unstagedAll.length}
                    </span>
                  </div>
                  {unstagedAll.length > 0 && (
                    <button
                      type="button"
                      title={t.changes.stageAll}
                      disabled={status.unstaged.length === 0 && status.untracked.length === 0}
                      onClick={() => void handleStageAll()}
                      className="ui-press inline-flex h-6 shrink-0 whitespace-nowrap items-center gap-1 rounded-md px-1.5 text-2xs font-medium text-accent hover:bg-accent-soft disabled:opacity-40"
                    >
                      <Plus className="h-3.5 w-3.5 shrink-0" />
                      <span className="changes-bulk-label">{t.changes.stageAll}</span>
                    </button>
                  )}
                </div>
                <div className="flex-1 min-h-0">
                  <VirtualFileList
                    items={unstagedAll}
                    staged={false}
                    isRebasing={status.isRebasing}
                    repoPath={repoPath}
                    selectedKey={selectedKey}
                    onSelect={(file) =>
                      void selectChange({
                        path: file.path,
                        staged: false,
                        untracked: file.status === 'untracked'
                      })
                    }
                    onToggleStage={(file) => void handleStageFile(file)}
                    onDiscard={handleDiscardFile}
                    onResolveConflict={(file, strategy) => void handleResolveConflict(file, strategy)}
                    onStashFile={(file) => void handleStashSingleFile(file)}
                    onAddToGitignore={handleAddToGitignore}
                    onOpenFileHistory={(filePath) => void openFileHistory(filePath)}
                  />
                </div>
              </Panel>

              <PanelResizeHandle className="h-[1px]" />

              {/* Staged section */}
              <Panel defaultSize={45} minSize={22} className="flex flex-col min-h-0">
                <div className="flex h-9 min-h-[28px] shrink items-center justify-between gap-1.5 overflow-hidden border-b border-border-subtle px-2.5 bg-bg-sidebar/70">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="whitespace-nowrap text-xs font-semibold text-status-added">
                      {t.changes.staged}
                    </span>
                    <span className="shrink-0 rounded-full bg-status-addedBg px-2 py-0.5 text-2xs font-mono text-status-added leading-none">
                      {stagedList.length}
                    </span>
                  </div>
                  {stagedList.length > 0 && (
                    <button
                      type="button"
                      title={t.changes.unstageAll}
                      onClick={() => void handleUnstageAll()}
                      className="ui-press inline-flex h-6 shrink-0 whitespace-nowrap items-center gap-1 rounded-md px-1.5 text-2xs font-medium text-fg-secondary hover:bg-bg-hover hover:text-fg-primary"
                    >
                      <Minus className="h-3.5 w-3.5 shrink-0" />
                      <span className="changes-bulk-label">{t.changes.unstageAll}</span>
                    </button>
                  )}
                </div>
                <div className="flex-1 min-h-0">
                  <VirtualFileList
                    items={stagedList}
                    staged={true}
                    isRebasing={status.isRebasing}
                    repoPath={repoPath}
                    selectedKey={selectedKey}
                    onSelect={(file) =>
                      void selectChange({
                        path: file.path,
                        staged: true,
                        untracked: false
                      })
                    }
                    onToggleStage={(file) => void handleUnstageFile(file)}
                    onDiscard={handleDiscardFile}
                    onResolveConflict={(file, strategy) => void handleResolveConflict(file, strategy)}
                    onStashFile={(file) => void handleStashSingleFile(file)}
                    onAddToGitignore={handleAddToGitignore}
                    onOpenFileHistory={(filePath) => void openFileHistory(filePath)}
                  />
                </div>
              </Panel>
            </PanelGroup>
          )}
        </div>

        {/* Isolated Commit Form */}
        <CommitFormPanel repoPath={repoPath} stagedCount={stagedList.length} />
        </div>
      </Panel>

      <PanelResizeHandle
        className={isIslands ? 'w-2 island-handle island-handle-h' : 'w-[1px]'}
      />

      {/* Right column: Three-Way Merge Editor (for conflicted files) or Modern Diff Viewer */}
      <Panel
        defaultSize={66}
        minSize={diffPane.minSize}
        className={cn('min-w-0', isIslands && 'island-card bg-bg-app')}
      >
        {selectedConflictedFile && conflictViewMode === 'merge' ? (
          <ThreeWayMergeEditor
            repoPath={repoPath}
            filePath={selectedConflictedFile.path}
            onSwitchToDiff={() => setConflictViewMode('diff')}
          />
        ) : (
          <DiffViewer
            diff={activeDiff}
            loading={diffLoading}
            interactive={Boolean(selectedChange)}
            staged={Boolean(selectedChange?.staged)}
            untracked={Boolean(selectedChange?.untracked)}
            extraHeaderActions={
              selectedConflictedFile ? (
                <button
                  type="button"
                  title={t.merge.modeThreeWay}
                  onClick={() => setConflictViewMode('merge')}
                  className="ui-press inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md border border-border-default bg-bg-app px-2 text-[11px] font-medium text-fg-secondary transition-colors hover:bg-bg-hover hover:text-fg-primary"
                >
                  <GitMerge className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                  <span className="diff-mode-label">{t.merge.modeThreeWay}</span>
                </button>
              ) : undefined
            }
            onHunkAction={handleHunkAction}
            onLinesAction={handleLinesAction}
          />
        )}
      </Panel>
    </PanelGroup>
    </div>
  )
}
