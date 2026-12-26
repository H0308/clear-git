import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import { ArrowLeft, Crosshair, FileClock } from 'lucide-react'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { DIFF_PANE_MIN_PX, usePanelMinSize } from '@renderer/hooks/usePanelMinSize'
import { formatRelativeTime } from '@renderer/i18n'
import { Button, StatusBadge } from '@renderer/components/ui/primitives'
import { AuthorAvatar } from '@renderer/components/ui/AuthorAvatar'
import { DiffViewer } from '@renderer/components/diff/DiffViewer'
import { cn } from '@renderer/utils/cn'

export function FileHistoryView() {
  const { t, locale } = useI18n()
  // Cap leaves the entry list its 26% minimum
  const diffPane = usePanelMinSize(DIFF_PANE_MIN_PX, 42, 74)
  const filePath = useAppStore((s) => s.fileHistoryPath)
  const isIslands = useAppStore((s) => s.settings.layoutMode === 'islands')
  const refs = useAppStore((s) => s.refs)
  const primaryRemoteUrl =
    refs?.remoteDetails.find((r) => r.name === 'origin')?.fetchUrl ??
    refs?.remoteDetails[0]?.fetchUrl
  const entries = useAppStore((s) => s.fileHistoryEntries)
  const loading = useAppStore((s) => s.fileHistoryLoading)
  const selectedEntry = useAppStore((s) => s.selectedFileHistoryEntry)
  const diff = useAppStore((s) => s.fileHistoryDiff)
  const diffLoading = useAppStore((s) => s.fileHistoryDiffLoading)
  const selectFileHistoryEntry = useAppStore((s) => s.selectFileHistoryEntry)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const jumpToCommit = useAppStore((s) => s.jumpToCommit)

  if (!filePath) return null

  return (
    <div className={cn('flex h-full flex-col bg-bg-app min-w-0', isIslands && 'island-card')}>
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-border-subtle bg-bg-sidebar/60 px-3">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setActiveView('changes')}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-secondary hover:bg-bg-hover hover:text-fg-primary"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
          <FileClock className="h-4 w-4 text-accent shrink-0" />
          <span className="text-xs font-semibold text-fg-primary shrink-0 whitespace-nowrap">
            {t.history.fileHistoryTitle}
          </span>
          <span className="text-fg-subtle shrink-0">/</span>
          <span className="truncate font-mono text-xs text-fg-secondary selectable">{filePath}</span>
        </div>

        {selectedEntry && (
          <Button size="xs" className="shrink-0" onClick={() => void jumpToCommit(selectedEntry.hash)}>
            <Crosshair className="h-3 w-3 shrink-0" />
            {t.context.jumpToCommit}
          </Button>
        )}
      </div>

      <div ref={diffPane.ref} className="flex-1 min-h-0">
        <PanelGroup direction="horizontal" className="h-full">
          <Panel
            defaultSize={34}
            minSize={26}
            maxSize={50}
            className="flex flex-col bg-bg-sidebar/40 min-w-0"
          >
            <div className="flex-1 overflow-y-auto divide-y divide-border-subtle">
              {loading ? (
                <div className="flex h-full items-center justify-center text-xs text-fg-muted">
                  Loading...
                </div>
              ) : entries.length === 0 ? (
                <div className="flex h-full items-center justify-center px-4 text-center text-xs text-fg-muted">
                  {t.history.fileHistoryEmpty}
                </div>
              ) : (
                entries.map((entry) => {
                  const active = selectedEntry?.hash === entry.hash
                  return (
                    <button
                      key={entry.hash}
                      type="button"
                      onClick={() => void selectFileHistoryEntry(entry)}
                      className={cn(
                        'flex w-full flex-col gap-1 px-3 py-2 text-left transition-colors',
                        active ? 'bg-bg-selected' : 'hover:bg-bg-hover'
                      )}
                    >
                      <div className="flex items-center gap-1.5">
                        <StatusBadge status={entry.status} />
                        <span className="truncate text-xs font-medium text-fg-primary flex-1">
                          {entry.subject}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-2xs text-fg-muted">
                        <span className="flex items-center gap-1.5 min-w-0">
                          <AuthorAvatar
                            name={entry.authorName}
                            email={entry.authorEmail}
                            remoteUrl={primaryRemoteUrl}
                            commitHash={entry.hash}
                            size="xs"
                          />
                          <span className="truncate">{entry.authorName}</span>
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <span>{formatRelativeTime(entry.authorDate, locale)}</span>
                          <span className="font-mono text-[10px]">{entry.shortHash}</span>
                        </div>
                      </div>
                    </button>
                  )
                })
              )}
            </div>
          </Panel>

          <PanelResizeHandle className="w-[1px]" />

          <Panel defaultSize={66} minSize={diffPane.minSize} className="min-w-0">
            <DiffViewer diff={diff} loading={diffLoading} interactive={false} />
          </Panel>
        </PanelGroup>
      </div>
    </div>
  )
}
