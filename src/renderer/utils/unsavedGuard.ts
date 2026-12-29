import { getDictionary, interpolate } from '@renderer/i18n'
import { useAppStore } from '@renderer/stores/appStore'

function sameRepo(a: string | null | undefined, b: string | null | undefined): boolean {
  return Boolean(a && b && a.toLowerCase() === b.toLowerCase())
}

function normRelPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '')
}

export function hasWorkspaceUnsavedChanges(repoPath?: string | null): boolean {
  const state = useAppStore.getState()
  const targetRepo = repoPath ?? state.settings.activeRepoPath
  const dirty = state.workspaceDirtyState
  if (!sameRepo(dirty.repoPath, targetRepo)) return false
  return dirty.dirtyFilePaths.length > 0 || dirty.dirtyConflictFile !== null
}

export function buildUnsavedSummary(repoPath: string): string {
  const state = useAppStore.getState()
  const { files } = getDictionary(state.settings.locale)
  const dirty = state.workspaceDirtyState
  if (!sameRepo(dirty.repoPath, repoPath)) return ''
  const parts: string[] = []
  if (dirty.dirtyFilePaths.length > 0) {
    parts.push(interpolate(files.unsavedGuardFilesSummary, { count: dirty.dirtyFilePaths.length }))
  }
  if (dirty.dirtyConflictFile) {
    parts.push(interpolate(files.unsavedGuardConflictSummary, { path: dirty.dirtyConflictFile }))
  }
  return parts.join('；')
}

export function confirmIfWorkspaceUnsaved(
  repoPath: string | null | undefined,
  onProceed: () => Promise<void> | void,
  options?: { isWindowClose?: boolean; onCancel?: () => void }
): void {
  if (!repoPath || !hasWorkspaceUnsavedChanges(repoPath)) {
    void onProceed()
    return
  }
  const state = useAppStore.getState()
  const { files } = getDictionary(state.settings.locale)
  const summary = buildUnsavedSummary(repoPath)
  state.openConfirm({
    title: options?.isWindowClose ? files.unsavedCloseWindowTitle : files.unsavedSwitchRepoTitle,
    description: interpolate(
      options?.isWindowClose ? files.unsavedCloseWindowDesc : files.unsavedSwitchRepoDesc,
      { summary }
    ),
    confirmLabel: options?.isWindowClose ? files.discardAndCloseWindow : files.discardAndSwitchRepo,
    danger: true,
    onConfirm: async () => {
      useAppStore.getState().clearWorkspaceDirtyState()
      await onProceed()
    },
    onCancel: options?.onCancel
  })
}

export function getUnsavedWarningForGitAction(
  repoPath: string,
  targetPaths: string[] | 'all'
): string | null {
  const state = useAppStore.getState()
  const dirty = state.workspaceDirtyState
  if (!sameRepo(dirty.repoPath, repoPath)) return null

  const { files } = getDictionary(state.settings.locale)
  const hitFiles: string[] = []
  let hitConflict: string | null = null

  if (targetPaths === 'all') {
    hitFiles.push(...dirty.dirtyFilePaths)
    hitConflict = dirty.dirtyConflictFile
  } else {
    const normalizedTargets = new Set(targetPaths.map(normRelPath))
    for (const p of dirty.dirtyFilePaths) {
      if (normalizedTargets.has(normRelPath(p))) hitFiles.push(p)
    }
    if (dirty.dirtyConflictFile && normalizedTargets.has(normRelPath(dirty.dirtyConflictFile))) {
      hitConflict = dirty.dirtyConflictFile
    }
  }

  if (hitFiles.length === 0 && !hitConflict) return null
  const details: string[] = []
  if (hitFiles.length > 0) {
    details.push(interpolate(files.unsavedGitActionFiles, { count: hitFiles.length }))
  }
  if (hitConflict) {
    details.push(interpolate(files.unsavedGitActionConflict, { path: hitConflict }))
  }
  return interpolate(files.unsavedGitActionWarning, { details: details.join('；') })
}
