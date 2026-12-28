import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import { Archive, ArrowLeft, GitBranch, Play, Trash2 } from 'lucide-react'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { DIFF_PANE_MIN_PX, usePanelMinSize } from '@renderer/hooks/usePanelMinSize'
import { Button, StatusBadge } from '@renderer/components/ui/primitives'
import { FileTypeIcon } from '@renderer/components/ui/FileTypeIcon'
import { DiffViewer } from '@renderer/components/diff/DiffViewer'
import { cn, splitFilePath } from '@renderer/utils/cn'

export function StashView() {
  const { t, fmt } = useI18n()
  // Cap leaves the file list its 26% minimum
  const diffPane = usePanelMinSize(DIFF_PANE_MIN_PX, 42, 74)
  const repoPath = useAppStore((s) => s.settings.activeRepoPath)
  const isIslands = useAppStore((s) => s.settings.layoutMode === 'islands')
  const selectedStashRef = useAppStore((s) => s.selectedStashRef)
  const selectedStashDetail = useAppStore((s) => s.selectedStashDetail)
  const selectedStashFile = useAppStore((s) => s.selectedStashFile)
  const stashFileDiff = useAppStore((s) => s.stashFileDiff)
  const stashDiffLoading = useAppStore((s) => s.stashDiffLoading)
  const selectStashFile = useAppStore((s) => s.selectStashFile)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const refreshActiveRepo = useAppStore((s) => s.refreshActiveRepo)
  const openConfirm = useAppStore((s) => s.openConfirm)
  const openStashBranch = useAppStore((s) => s.openStashBranch)

  if (!repoPath || !selectedStashRef) return null

  const runAction = async (action: 'apply' | 'pop' | 'drop') => {
    if (action === 'drop') {
      openConfirm({
        title: t.modals.dropStashTitle,
        description: fmt(t.modals.dropStashDesc, {
          ref: selectedStashRef,
          message: selectedStashDetail?.subject || ''
        }),
        danger: true,
        onConfirm: async () => {
          const res = await window.gitDesktop.stashDrop(repoPath, selectedStashRef)
          if (handleGitResult(res, fmt(t.toast.stashDropped, { ref: selectedStashRef }))) {
            setActiveView('changes')
            await refreshActiveRepo(['refs', 'stashes'])
          }
        }
      })
      return
    }
    const res =
      action === 'apply'
        ? await window.gitDesktop.stashApply(repoPath, selectedStashRef)
        : await window.gitDesktop.stashPop(repoPath, selectedStashRef)
    const msg =
      action === 'apply'
        ? fmt(t.toast.stashApplied, { ref: selectedStashRef })
        : fmt(t.toast.stashPopped, { ref: selectedStashRef })
    if (handleGitResult(res, msg) && action === 'pop') setActiveView('changes')
    await refreshActiveRepo(['status', 'refs', 'stashes'])
  }

  return (
    <div className={cn('stash-view-container flex h-full flex-col bg-bg-app min-w-0', isIslands && 'island-card')}>
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-border-subtle bg-bg-sidebar/60 px-3">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setActiveView('changes')}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-secondary hover:bg-bg-hover hover:text-fg-primary"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
          <Archive className="h-4 w-4 text-accent shrink-0" />
          <span className="font-mono text-xs font-semibold text-accent shrink-0">
            {selectedStashRef}
          </span>
          <span className="truncate text-xs text-fg-primary">
            {selectedStashDetail?.subject || t.history.stashPreview}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <Button size="xs" title={t.context.stashBranch} onClick={() => openStashBranch(selectedStashRef)}>
            <GitBranch className="h-3 w-3 shrink-0 text-status-added" />
            <span className="stash-btn-label">{t.context.stashBranch}</span>
          </Button>
          <Button size="xs" title={t.context.stashApply} onClick={() => void runAction('apply')}>
            <Play className="h-3 w-3 shrink-0" />
            <span className="stash-btn-label">{t.context.stashApply}</span>
          </Button>
          <Button size="xs" variant="primary" title={t.context.stashPop} onClick={() => void runAction('pop')}>
            <Archive className="h-3 w-3 shrink-0" />
            <span className="stash-btn-label">{t.context.stashPop}</span>
          </Button>
          <Button size="xs" variant="danger" title={t.context.stashDrop} onClick={() => void runAction('drop')}>
            <Trash2 className="h-3 w-3 shrink-0" />
            <span className="stash-btn-label">{t.context.stashDrop}</span>
          </Button>
        </div>
      </div>

      <div ref={diffPane.ref} className="flex-1 min-h-0">
        <PanelGroup direction="horizontal" className="h-full">
          <Panel
            defaultSize={34}
            minSize={26}
            maxSize={50}
            className="flex flex-col bg-bg-sidebar/40 min-w-0"
          >
            <div className="flex h-9 shrink-0 items-center justify-between border-b border-border-subtle px-3 text-xs font-semibold text-fg-secondary">
              <span>{t.history.changedFiles}</span>
              <span className="font-mono text-2xs font-normal text-fg-muted">
                {selectedStashDetail?.files.length ?? 0}
              </span>
            </div>
            <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
              {(selectedStashDetail?.files ?? []).map((file) => {
                const active = file.path === selectedStashFile
                const { dir, name } = splitFilePath(file.path)
                return (
                  <button
                    key={file.path}
                    type="button"
                    data-tooltip-kind="content"
                    title={file.oldPath ? `${file.oldPath} → ${file.path}` : undefined}
                    onClick={() => void selectStashFile(file.path)}
                    className={cn(
                      'flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs text-left transition-colors',
                      active
                        ? 'bg-bg-selected text-fg-primary'
                        : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                    )}
                  >
                    <StatusBadge status={file.status} />
                    <FileTypeIcon name={name} className="h-3.5 w-3.5" />
                    <span data-tooltip-truncated={file.path} className="truncate font-medium text-fg-primary">
                      {name}
                    </span>
                    {dir && (
                      <span data-tooltip-truncated={file.path} className="truncate text-2xs text-fg-muted flex-1">
                        {dir}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </Panel>
          <PanelResizeHandle className="w-[1px]" />
          <Panel defaultSize={66} minSize={diffPane.minSize} className="min-w-0">
            <DiffViewer diff={stashFileDiff} loading={stashDiffLoading} interactive={false} />
          </Panel>
        </PanelGroup>
      </div>
    </div>
  )
}
