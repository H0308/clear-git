import { ASSISTANT_MENU_ITEM_CLS, attachAssistantContext, useAssistantAvailable } from '@renderer/components/ai/AssistantContextAction'
import { useEffect, useRef } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import * as ContextMenu from '@radix-ui/react-context-menu'
import {
  Bot,
  Copy,
  Crosshair,
  GitBranch,
  RefreshCw,
  RotateCcw,
  ShieldCheck
} from 'lucide-react'
import type { ReflogEntry, ResetMode } from '@shared/git-types'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { formatRelativeTime } from '@renderer/i18n'
import { Button } from '@renderer/components/ui/primitives'
import { getUnsavedWarningForGitAction } from '@renderer/utils/unsavedGuard'
import { cn } from '@renderer/utils/cn'

function actionBadgeStyle(action: string): string {
  const lower = action.toLowerCase()
  if (lower.startsWith('commit')) return 'bg-status-addedBg text-status-added border-status-added/30'
  if (lower.startsWith('reset')) return 'bg-status-deletedBg text-status-deleted border-status-deleted/30'
  if (lower.startsWith('checkout')) return 'bg-accent-soft text-accent border-accent/30'
  if (lower.startsWith('merge') || lower.startsWith('rebase')) {
    return 'bg-status-modifiedBg text-status-modified border-status-modified/30'
  }
  return 'bg-bg-hover text-fg-secondary border-border-default'
}

export function ReflogView() {
  const { t, locale, fmt } = useI18n()
  const assistantAvailable = useAssistantAvailable()
  const repoPath = useAppStore((s) => s.settings.activeRepoPath)
  const isIslands = useAppStore((s) => s.settings.layoutMode === 'islands')
  const entries = useAppStore((s) => s.reflogEntries)
  const loading = useAppStore((s) => s.reflogLoading)
  const loadReflog = useAppStore((s) => s.loadReflog)
  const openCreateBranch = useAppStore((s) => s.openCreateBranch)
  const jumpToCommit = useAppStore((s) => s.jumpToCommit)
  const openConfirm = useAppStore((s) => s.openConfirm)
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const refreshActiveRepo = useAppStore((s) => s.refreshActiveRepo)
  const pushToast = useAppStore((s) => s.pushToast)
  const notifyDiskOverwrite = useAppStore((s) => s.notifyDiskOverwrite)

  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void loadReflog()
  }, [repoPath, loadReflog])

  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => 40,
    overscan: 16
  })

  if (!repoPath) return null

  const doReset = (entry: ReflogEntry, mode: ResetMode) => {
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
    const baseDesc = fmt(descTemplate, { hash: entry.shortHash, subject: entry.subject || entry.action })
    const unsavedWarn = mode === 'hard' ? getUnsavedWarningForGitAction(repoPath, 'all') : null
    openConfirm({
      title,
      description: unsavedWarn ? `${baseDesc}\n\n${unsavedWarn}` : baseDesc,
      danger: mode === 'hard',
      onConfirm: async () => {
        const res = await window.gitDesktop.resetToCommit(repoPath, entry.hash, mode)
        if (handleGitResult(res, fmt(t.toast.resetSuccess, { hash: entry.shortHash }))) {
          if (mode === 'hard') notifyDiskOverwrite(repoPath, 'all')
          await refreshActiveRepo(['status', 'refs', 'history'])
          await loadReflog()
        }
      }
    })
  }

  return (
    <div className={cn('reflog-view-container flex h-full flex-col bg-bg-app min-w-0', isIslands && 'island-card')}>
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border-subtle bg-bg-sidebar/60 px-4 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-accent shrink-0" />
            <h2 className="truncate text-xs font-semibold text-fg-primary">{t.history.reflogTitle}</h2>
          </div>
          <p className="mt-0.5 truncate text-2xs text-fg-muted">{t.history.reflogDesc}</p>
        </div>
        <Button size="xs" className="shrink-0" onClick={() => void loadReflog()}>
          <RefreshCw className={cn('h-3 w-3 shrink-0', loading && 'animate-spin')} />
          {t.toolbar.refresh}
        </Button>
      </div>

      {/* Virtualized timeline */}
      <div ref={listRef} className="flex-1 overflow-y-auto">
        {entries.length === 0 ? (
          <div className="flex h-full items-center justify-center text-xs text-fg-muted">
            {loading ? 'Loading...' : t.history.reflogEmpty}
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
              const entry = entries[vRow.index]
              if (!entry) return null

              return (
                <div
                  key={`${entry.selector}-${vRow.index}`}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: `${vRow.size}px`,
                    transform: `translateY(${vRow.start}px)`
                  }}
                >
                  <ContextMenu.Root>
                    <ContextMenu.Trigger asChild>
                      <div className="group flex h-[40px] items-center gap-2.5 overflow-hidden border-b border-border-subtle/60 px-3 text-xs hover:bg-bg-hover transition-colors">
                        <span className="reflog-col-selector shrink-0 truncate font-mono text-[11px] font-medium text-accent">
                          {entry.selector}
                        </span>
                        <span
                          className={cn(
                            'reflog-col-action shrink-0 truncate rounded border px-1.5 py-0.5 text-center font-mono text-[10px] font-medium',
                            actionBadgeStyle(entry.action)
                          )}
                          title={entry.action}
                        >
                          {entry.action}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-fg-primary">
                          {entry.subject || '—'}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-fg-muted">
                          {entry.shortHash}
                        </span>
                        <span className="reflog-col-date shrink-0 truncate text-right text-[11px] text-fg-muted">
                          {formatRelativeTime(entry.date, locale)}
                        </span>
                        <div className="hidden group-hover:flex items-center gap-1 shrink-0">
                          <Button
                            size="xs"
                            variant="subtle"
                            title={t.history.recoverBranch}
                            onClick={() => openCreateBranch(entry.hash)}
                          >
                            <GitBranch className="h-3 w-3 shrink-0 text-status-added" />
                            <span className="reflog-recover-label">{t.history.recoverBranch}</span>
                          </Button>
                        </div>
                      </div>
                    </ContextMenu.Trigger>

                    <ContextMenu.Portal>
                      <ContextMenu.Content className="ui-context-anim z-50 min-w-[220px] rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs">
                        <ContextMenu.Item
                          onSelect={() => openCreateBranch(entry.hash)}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                        >
                          <GitBranch className="h-3.5 w-3.5 text-status-added" />
                          {t.history.recoverBranch}
                        </ContextMenu.Item>
                        <ContextMenu.Item
                          onSelect={() => void jumpToCommit(entry.hash)}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                        >
                          <Crosshair className="h-3.5 w-3.5 text-fg-muted" />
                          {t.context.jumpToCommit}
                        </ContextMenu.Item>
                        {assistantAvailable && (
                          <>
                            <ContextMenu.Separator className="my-1 h-px bg-border-subtle" />
                            <ContextMenu.Item
                              className={ASSISTANT_MENU_ITEM_CLS}
                              onSelect={() =>
                                attachAssistantContext(
                                  { kind: 'reflog', hash: entry.hash, selector: entry.selector },
                                  undefined,
                                  t.ai.assistantRecover
                                )
                              }
                            >
                              <Bot className="h-3.5 w-3.5 shrink-0 text-accent" />
                              <span>{t.ai.assistantRecover}</span>
                            </ContextMenu.Item>
                          </>
                        )}
                        <ContextMenu.Separator className="my-1 h-px bg-border-subtle" />
                        <ContextMenu.Item
                          onSelect={() => doReset(entry, 'soft')}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                        >
                          <RotateCcw className="h-3.5 w-3.5 text-fg-muted" />
                          {t.context.resetSoft}
                        </ContextMenu.Item>
                        <ContextMenu.Item
                          onSelect={() => doReset(entry, 'mixed')}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-status-modified outline-none hover:bg-status-modifiedBg"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          {t.context.resetMixed}
                        </ContextMenu.Item>
                        <ContextMenu.Item
                          onSelect={() => doReset(entry, 'hard')}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-status-deleted outline-none hover:bg-status-deletedBg"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          {t.context.resetHard}
                        </ContextMenu.Item>
                        <ContextMenu.Separator className="my-1 h-px bg-border-subtle" />
                        <ContextMenu.Item
                          onSelect={async () => {
                            await window.gitDesktop.copyToClipboard(entry.hash)
                            pushToast({ kind: 'info', title: t.history.hashCopied })
                          }}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                        >
                          <Copy className="h-3.5 w-3.5 text-fg-muted" />
                          {t.context.copyHash} ({entry.shortHash})
                        </ContextMenu.Item>
                      </ContextMenu.Content>
                    </ContextMenu.Portal>
                  </ContextMenu.Root>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
