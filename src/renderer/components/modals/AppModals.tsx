import { useEffect, useMemo, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  AlertTriangle,
  Archive,
  ArrowDownToLine,
  ArrowUpFromLine,
  Compass,
  Download,
  FileDiff,
  FolderOpen,
  FolderPlus,
  FolderTree,
  GitBranch,
  GitMerge,
  Globe,
  History,
  Loader2,
  Moon,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Settings2,
  Sun,
  Tag,
  Terminal,
  Trash2,
  Undo2
} from 'lucide-react'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { AppCheckbox, AppSelect, Button, StatusBadge } from '@renderer/components/ui/primitives'
import { SettingsModal } from '@renderer/components/modals/SettingsModal'
import { DialogCloseButton } from '@renderer/components/modals/DialogCloseButton'
import { ForgeRepositoryPicker } from '@renderer/components/modals/ForgeRepositoryPicker'
import type { ForgeCloneRepository, ForgeCloneSource } from '@shared/forge-types'
import type { FriendlyGitError } from '@shared/error-codes'
import type { FileChange } from '@shared/git-types'
import { OnboardingModal } from '@renderer/components/modals/OnboardingModal'
import { cn } from '@renderer/utils/cn'
import { confirmPushAllTags, getTagRemote, requestUndoHead, undoCommit } from '@renderer/utils/gitActions'
import { getUnsavedWarningForGitAction } from '@renderer/utils/unsavedGuard'

const LARGE_UNTRACKED_STASH_THRESHOLD = 100

const overlayCls = 'fixed inset-0 z-50 bg-black/48 ui-overlay-anim'
const contentCls =
  'ui-dialog-anim pointer-events-auto w-[calc(100%_-_2rem)] max-w-[460px] rounded-xl border border-border-default bg-bg-elevated p-5 shadow-modal focus:outline-none'
const footerCls = 'mt-5 flex items-center justify-end gap-2'
/** 执行中锁定表单：fieldset 的 disabled 会一并禁用内部所有原生控件。 */
const formFieldsetCls = 'min-w-0 transition-opacity disabled:opacity-70'

/**
 * 对话框执行中的说明。
 * inline：放在底部按钮左侧，用于很快完成、执行期间不可关闭的操作；
 * block：放在按钮上方，用于耗时较长、可以关闭窗口转入后台的操作，可附带“查看进度”入口。
 */
function BusyHint({
  text,
  layout = 'inline',
  onViewProgress
}: {
  text: string
  layout?: 'inline' | 'block'
  /** 点击“查看进度”时先执行（通常是关闭对话框），再打开底部命令日志。 */
  onViewProgress?: () => void
}) {
  const { t } = useI18n()
  const setLogDrawerOpen = useAppStore((s) => s.setLogDrawerOpen)
  const setBottomDrawerTab = useAppStore((s) => s.setBottomDrawerTab)

  const viewProgress = () => {
    onViewProgress?.()
    setBottomDrawerTab('logs')
    setLogDrawerOpen(true)
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'flex min-w-0 items-start gap-1.5 text-2xs leading-relaxed',
        layout === 'inline'
          ? 'mr-auto text-fg-muted'
          : 'mt-4 rounded-md border border-border-subtle bg-bg-app px-2.5 py-2 text-fg-secondary'
      )}
    >
      <Loader2 className="mt-[3px] h-3 w-3 shrink-0 animate-spin text-accent" />
      <span className="min-w-0">
        {text}
        {onViewProgress && (
          <button
            type="button"
            onClick={viewProgress}
            className="ml-1 font-medium text-accent hover:underline focus-visible:underline focus-visible:outline-none"
          >
            {t.modals.viewProgress}
          </button>
        )}
      </span>
    </div>
  )
}

export function AppModals() {
  return (
    <>
      <CreateBranchModal />
      <RenameBranchModal />
      <MergeBranchModal />
      <CreateTagModal />
      <CreateStashModal />
      <DiscardModal />
      <StashBranchModal />
      <CloneRepoModal />
      <InitRepoModal />
      <RemotesModal />
      <AddWorktreeModal />
      <SettingsModal />
      <ConfirmModal />
      <OnboardingModal />
      <CommandPaletteModal />
    </>
  )
}

function ConfirmModal() {
  const { t } = useI18n()
  const confirmDialog = useAppStore((s) => s.confirmDialog)
  const closeConfirm = useAppStore((s) => s.closeConfirm)
  const acceptConfirm = useAppStore((s) => s.acceptConfirm)
  const [busy, setBusy] = useState(false)
  const [lastDialog, setLastDialog] = useState(confirmDialog)
  const [choice, setChoice] = useState<number>()
  if (confirmDialog && confirmDialog !== lastDialog) {
    setLastDialog(confirmDialog)
    setChoice(undefined)
  }
  const dialog = confirmDialog ?? lastDialog

  if (!dialog) return null

  const handleConfirm = async () => {
    if (busy || !confirmDialog || (confirmDialog.choices && choice === undefined)) return
    setBusy(true)
    try {
      await acceptConfirm(confirmDialog, choice)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog.Root open={Boolean(confirmDialog)} onOpenChange={(open) => !open && !busy && closeConfirm()}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlayCls} style={{ zIndex: 85 }} />
        <Dialog.Content className={contentCls} style={{ zIndex: 85 }}>
          <div className="flex items-start gap-3">
            <div
              className={cn(
                'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
                dialog.danger
                  ? 'bg-status-deletedBg text-status-deleted'
                  : 'bg-status-modifiedBg text-status-modified'
              )}
            >
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <Dialog.Title className="text-sm font-semibold text-fg-primary">
                {dialog.title}
              </Dialog.Title>
              <Dialog.Description className="mt-2 whitespace-pre-line break-words text-xs text-fg-secondary leading-relaxed">
                {dialog.description}
              </Dialog.Description>
            </div>
            <DialogCloseButton disabled={busy || !confirmDialog} />
          </div>

          {dialog.choices && (
            <fieldset aria-label={dialog.title} disabled={busy} className="mt-3 max-h-48 space-y-1 overflow-y-auto">
              {dialog.choices.map((label, index) => (
                <label key={index} className="flex items-start gap-2 rounded-md px-2 py-1.5 text-xs text-fg-primary">
                  <input
                    type="radio"
                    name="confirm-choice"
                    checked={choice === index}
                    onChange={() => setChoice(index)}
                    className="shrink-0 accent-accent"
                  />
                  <span className="min-w-0 break-words">{label}</span>
                </label>
              ))}
            </fieldset>
          )}
          <div className={footerCls}>
            {busy && <BusyHint text={t.modals.busyWait} />}
            <Button variant="default" disabled={busy || !confirmDialog} onClick={closeConfirm}>
              {t.modals.cancel}
            </Button>
            <Button
              variant={dialog.danger ? 'danger' : 'primary'}
              disabled={!confirmDialog || (Boolean(dialog.choices) && choice === undefined)}
              loading={busy}
              onClick={() => void handleConfirm()}
            >
              {dialog.confirmLabel || t.modals.execute}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function CreateBranchModal() {
  const { t, fmt } = useI18n()
  const repoPath = useAppStore((s) => s.settings.activeRepoPath)
  const { open, startPoint } = useAppStore((s) => s.createBranchModal)
  const closeCreateBranch = useAppStore((s) => s.closeCreateBranch)
  const status = useAppStore((s) => s.status)
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const refreshActiveRepo = useAppStore((s) => s.refreshActiveRepo)

  const [name, setName] = useState('')
  const [baseRef, setBaseRef] = useState('')
  const [checkoutAfter, setCheckoutAfter] = useState(true)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) {
      setName('')
      setBaseRef(startPoint || status?.branch || 'HEAD')
      setCheckoutAfter(true)
    }
  }, [open, startPoint, status?.branch])

  const submit = async () => {
    if (busy || !repoPath || !name.trim()) return
    setBusy(true)
    try {
      const res = await window.gitDesktop.createBranch(
        repoPath,
        name.trim(),
        baseRef.trim() || undefined,
        checkoutAfter
      )
      if (handleGitResult(res, fmt(t.toast.branchCreated, { name: name.trim() }))) {
        closeCreateBranch()
        await refreshActiveRepo(['status', 'refs', 'history'])
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(v) => !v && !busy && closeCreateBranch()}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlayCls} />
        <Dialog.Content className={contentCls}>
          <div className="flex items-center justify-between gap-2">
            <Dialog.Title className="flex min-w-0 items-center gap-2 text-sm font-semibold text-fg-primary">
              <GitBranch className="h-4 w-4 shrink-0 text-accent" />
              {t.modals.createBranchTitle}
            </Dialog.Title>
            <DialogCloseButton disabled={busy} />
          </div>

          <fieldset disabled={busy} className={cn('mt-4 space-y-3', formFieldsetCls)}>
            <div>
              <label className="block text-2xs font-medium text-fg-secondary mb-1">
                {t.modals.branchNameLabel}
              </label>
              <input
                autoFocus
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void submit()}
                placeholder={t.modals.branchNamePlaceholder}
                className="w-full rounded-md border border-border-default bg-bg-app px-2.5 py-1.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-2xs font-medium text-fg-secondary mb-1">
                {t.modals.baseRefLabel}
              </label>
              <input
                type="text"
                value={baseRef}
                onChange={(e) => setBaseRef(e.target.value)}
                className="w-full rounded-md border border-border-default bg-bg-app px-2.5 py-1.5 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
              />
            </div>

            <AppCheckbox
              checked={checkoutAfter}
              onCheckedChange={setCheckoutAfter}
              label={t.modals.checkoutAfterCreate}
              className="text-xs"
            />
          </fieldset>

          <div className={footerCls}>
            {busy && <BusyHint text={t.modals.busyWait} />}
            <Button disabled={busy} onClick={closeCreateBranch}>{t.modals.cancel}</Button>
            <Button
              variant="primary"
              disabled={!name.trim()}
              loading={busy}
              onClick={() => void submit()}
            >
              {t.modals.confirm}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function RenameBranchModal() {
  const { t, fmt } = useI18n()
  const repoPath = useAppStore((s) => s.settings.activeRepoPath)
  const { open, branchName } = useAppStore((s) => s.renameBranchModal)
  const close = useAppStore((s) => s.closeRenameBranch)
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const refreshActiveRepo = useAppStore((s) => s.refreshActiveRepo)

  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) setNewName(branchName || '')
  }, [open, branchName])

  const submit = async () => {
    if (busy || !repoPath || !branchName || !newName.trim() || newName.trim() === branchName) return
    setBusy(true)
    try {
      const res = await window.gitDesktop.renameBranch(repoPath, branchName, newName.trim())
      if (handleGitResult(res, fmt(t.toast.branchRenamed, { name: newName.trim() }))) {
        close()
        await refreshActiveRepo(['status', 'refs', 'history'])
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(v) => !v && !busy && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlayCls} />
        <Dialog.Content className={contentCls}>
          <div className="flex items-center justify-between gap-2">
            <Dialog.Title className="flex min-w-0 items-center gap-2 text-sm font-semibold text-fg-primary">
              <Pencil className="h-4 w-4 shrink-0 text-accent" />
              {t.modals.renameBranchTitle}
            </Dialog.Title>
            <DialogCloseButton disabled={busy} />
          </div>
          <Dialog.Description className="mt-1.5 text-2xs text-fg-muted">
            {fmt(t.modals.renameBranchOld, { name: branchName || '' })}
          </Dialog.Description>

          <fieldset disabled={busy} className={cn('mt-4', formFieldsetCls)}>
            <label className="block text-2xs font-medium text-fg-secondary mb-1">
              {t.modals.renameBranchNewLabel}
            </label>
            <input
              autoFocus
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void submit()}
              className="w-full rounded-md border border-border-default bg-bg-app px-2.5 py-1.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
            />
          </fieldset>

          <div className={footerCls}>
            {busy && <BusyHint text={t.modals.busyWait} />}
            <Button disabled={busy} onClick={close}>{t.modals.cancel}</Button>
            <Button
              variant="primary"
              disabled={!newName.trim() || newName.trim() === branchName}
              loading={busy}
              onClick={() => void submit()}
            >
              {t.modals.confirm}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function MergeBranchModal() {
  const { t, fmt } = useI18n()
  const repoPath = useAppStore((s) => s.settings.activeRepoPath)
  const open = useAppStore((s) => s.mergeModalOpen)
  const setOpen = useAppStore((s) => s.setMergeModalOpen)
  const status = useAppStore((s) => s.status)
  const refs = useAppStore((s) => s.refs)
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const refreshActiveRepo = useAppStore((s) => s.refreshActiveRepo)

  const candidates = useMemo(() => {
    const locals = (refs?.localBranches ?? []).filter((branch) => !branch.current)
    return [...locals, ...(refs?.remoteBranches ?? [])].map((branch) => ({
      value: branch.fullName,
      label: branch.name
    }))
  }, [refs])

  const [source, setSource] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) setSource(candidates[0]?.value ?? '')
  }, [open, candidates])

  const submit = async () => {
    if (busy || !repoPath || !source) return
    setBusy(true)
    try {
      const res = await window.gitDesktop.merge(repoPath, source)
      const sourceLabel = candidates.find((branch) => branch.value === source)?.label ?? source
      if (handleGitResult(res, fmt(t.toast.mergeSuccess, { source: sourceLabel }))) {
        setOpen(false)
        await refreshActiveRepo(['status', 'refs', 'history'])
      } else {
        setOpen(false)
        await refreshActiveRepo(['status'])
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(v) => (v || !busy) && setOpen(v)}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlayCls} />
        <Dialog.Content className={contentCls}>
          <div className="flex items-center justify-between gap-2">
            <Dialog.Title className="flex min-w-0 items-center gap-2 text-sm font-semibold text-fg-primary">
              <GitMerge className="h-4 w-4 shrink-0 text-accent" />
              {t.modals.mergeTitle}
            </Dialog.Title>
            <DialogCloseButton disabled={busy} />
          </div>
          <Dialog.Description className="mt-2 text-xs text-fg-secondary">
            {fmt(t.modals.mergeTargetDesc, { current: status?.branch || 'HEAD' })}
          </Dialog.Description>

          <fieldset disabled={busy} className={cn('mt-4', formFieldsetCls)}>
            <AppSelect
              value={source}
              placeholder={t.modals.selectBranchPlaceholder}
              options={candidates}
              onChange={(val) => setSource(val)}
            />
          </fieldset>

          <div className={footerCls}>
            {busy && <BusyHint text={t.modals.busyWait} />}
            <Button disabled={busy} onClick={() => setOpen(false)}>{t.modals.cancel}</Button>
            <Button
              variant="primary"
              disabled={!source}
              loading={busy}
              onClick={() => void submit()}
            >
              {t.modals.confirm}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function CreateTagModal() {
  const { t, fmt } = useI18n()
  const repoPath = useAppStore((s) => s.settings.activeRepoPath)
  const refs = useAppStore((s) => s.refs)
  const { open, targetHash } = useAppStore((s) => s.createTagModal)
  const closeCreateTag = useAppStore((s) => s.closeCreateTag)
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const refreshActiveRepo = useAppStore((s) => s.refreshActiveRepo)

  const remotes = refs?.remotes ?? []
  const hasRemote = remotes.length > 0

  const [name, setName] = useState('')
  const [message, setMessage] = useState('')
  const [pushAfterCreate, setPushAfterCreate] = useState(false)
  const [targetRemote, setTargetRemote] = useState('')
  const [localTagCreated, setLocalTagCreated] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) {
      setLocalTagCreated(false)
      setName('')
      setMessage('')
      setPushAfterCreate(false)
      setTargetRemote('')
    }
  }, [open, repoPath, targetHash])

  const submit = async () => {
    if (busy || !repoPath || !name.trim()) return
    const tagName = name.trim()
    setBusy(true)
    try {
      if (!localTagCreated) {
        const res = await window.gitDesktop.createTag(
          repoPath,
          tagName,
          targetHash || 'HEAD',
          message.trim() || undefined
        )
        if (!handleGitResult(res, pushAfterCreate ? undefined : fmt(t.toast.tagCreated, { name: tagName }))) return
        setLocalTagCreated(true)
      }

      const remote = targetRemote || getTagRemote(refs)
      if (pushAfterCreate && remote) {
        const pushRes = await window.gitDesktop.pushTag(repoPath, tagName, remote)
        if (handleGitResult(pushRes, fmt(t.toast.tagCreatedAndPushed, { name: tagName }))) closeCreateTag()
      } else {
        closeCreateTag()
      }
      await refreshActiveRepo(['refs', 'history'])
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(v) => !v && !busy && closeCreateTag()}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlayCls} />
        <Dialog.Content className={contentCls}>
          <div className="flex items-center justify-between gap-2">
            <Dialog.Title className="flex min-w-0 items-center gap-2 text-sm font-semibold text-fg-primary">
              <Tag className="h-4 w-4 text-status-modified" />
              {t.modals.createTagTitle}
            </Dialog.Title>
            <DialogCloseButton disabled={busy} />
          </div>

          <fieldset disabled={busy} className={cn('mt-4 space-y-3', formFieldsetCls)}>
            <div>
              <label className="block text-2xs font-medium text-fg-secondary mb-1">
                {t.modals.tagNameLabel}
              </label>
              <input
                autoFocus
                type="text"
                value={name}
                disabled={localTagCreated}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void submit()}
                placeholder={t.modals.tagNamePlaceholder}
                className="w-full rounded-md border border-border-default bg-bg-app px-2.5 py-1.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-2xs font-medium text-fg-secondary mb-1">
                {t.modals.tagMessageLabel}
              </label>
              <textarea
                rows={3}
                value={message}
                disabled={localTagCreated}
                onChange={(e) => setMessage(e.target.value)}
                className="w-full resize-none rounded-md border border-border-default bg-bg-app px-2.5 py-1.5 text-xs leading-relaxed text-fg-primary focus:border-accent focus:outline-none"
              />
            </div>

            <div className="space-y-2 pt-0.5">
              <AppCheckbox
                disabled={!hasRemote || localTagCreated}
                checked={hasRemote && pushAfterCreate}
                onCheckedChange={setPushAfterCreate}
                label={t.modals.tagPushAfterCreate}
                className="text-xs"
              />

              {!hasRemote && (
                <div className="text-[11px] text-fg-subtle pl-5">{t.modals.tagNoRemoteHint}</div>
              )}

              {hasRemote && pushAfterCreate && remotes.length > 1 && (
                <div className="flex items-center gap-2 pl-5">
                  <span className="text-2xs text-fg-muted shrink-0">
                    {t.modals.tagPushRemoteLabel}
                  </span>
                  <div className="flex-1">
                    <AppSelect
                      mono
                      value={targetRemote || getTagRemote(refs) || ''}
                      options={remotes.map((r) => ({ value: r, label: r }))}
                      onChange={(val) => setTargetRemote(val)}
                    />
                  </div>
                </div>
              )}
            </div>
          </fieldset>

          {localTagCreated && (
            <p className="mt-2 text-xs text-status-modified">
              {fmt(t.modals.tagCreatedPushPending, { name: name.trim() })}
            </p>
          )}
          <div className={footerCls}>
            {busy && <BusyHint text={t.modals.busyWait} />}
            <Button disabled={busy} onClick={closeCreateTag}>{t.modals.cancel}</Button>
            <Button
              variant="primary"
              disabled={!name.trim() || (localTagCreated && !hasRemote)}
              loading={busy}
              onClick={() => void submit()}
            >
              {localTagCreated ? t.modals.retryTagPush : t.modals.confirm}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function isDirtySubmoduleEntry(file: FileChange): boolean {
  return Boolean(
    file.isSubmodule &&
      (file.submoduleDirty?.trackedModified || file.submoduleDirty?.untrackedPresent)
  )
}

function DiscardModal() {
  const { t, fmt } = useI18n()
  const repoPath = useAppStore((s) => s.settings.activeRepoPath)
  const status = useAppStore((s) => s.status)
  const open = useAppStore((s) => s.discardModalOpen)
  const setOpen = useAppStore((s) => s.setDiscardModalOpen)
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const pushToast = useAppStore((s) => s.pushToast)
  const refreshActiveRepo = useAppStore((s) => s.refreshActiveRepo)
  const notifyDiskOverwrite = useAppStore((s) => s.notifyDiskOverwrite)

  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set())
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    const latest = useAppStore.getState().status
    const initial = new Set<string>()
    for (const file of latest?.unstaged ?? []) {
      if (!isDirtySubmoduleEntry(file)) {
        initial.add(`t:${file.path}`)
      }
    }
    setSelectedKeys(initial)
  }, [open])

  if (!repoPath) return null

  const trackedFiles = status?.unstaged ?? []
  const selectableTracked = trackedFiles.filter((file) => !isDirtySubmoduleEntry(file))
  const dirtySubmoduleCount = trackedFiles.length - selectableTracked.length
  const untrackedFiles = status?.untracked ?? []
  const allFiles = [...trackedFiles, ...untrackedFiles]
  const selectableAllCount = selectableTracked.length + untrackedFiles.length
  const stagedCount = status?.staged.length ?? 0
  const conflictedCount = status?.conflicted.length ?? 0

  const fileKey = (path: string, isUntracked: boolean) => `${isUntracked ? 'u' : 't'}:${path}`

  const selectedTracked = selectableTracked.filter((file) =>
    selectedKeys.has(fileKey(file.path, false))
  )
  const selectedUntracked = untrackedFiles.filter((file) =>
    selectedKeys.has(fileKey(file.path, true))
  )
  const totalSelected = selectedTracked.length + selectedUntracked.length
  const allTrackedSelected =
    selectableTracked.length > 0 && selectedTracked.length === selectableTracked.length
  const allUntrackedSelected =
    untrackedFiles.length > 0 && selectedUntracked.length === untrackedFiles.length

  const toggleFile = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const toggleCategory = (isUntracked: boolean) => {
    const targetFiles = isUntracked ? untrackedFiles : selectableTracked
    if (targetFiles.length === 0) return
    const allSelected = isUntracked ? allUntrackedSelected : allTrackedSelected
    setSelectedKeys((prev) => {
      const next = new Set(prev)
      for (const file of targetFiles) {
        const key = fileKey(file.path, isUntracked)
        if (allSelected) next.delete(key)
        else next.add(key)
      }
      return next
    })
  }

  const selectAllFiles = () => {
    const next = new Set<string>()
    for (const file of selectableTracked) next.add(fileKey(file.path, false))
    for (const file of untrackedFiles) next.add(fileKey(file.path, true))
    setSelectedKeys(next)
  }

  const clearSelection = () => {
    setSelectedKeys(new Set())
  }

  const keptHints: string[] = []
  if (stagedCount > 0) keptHints.push(fmt(t.modals.discardKeptStaged, { count: stagedCount }))
  if (conflictedCount > 0) {
    keptHints.push(fmt(t.modals.discardKeptConflicted, { count: conflictedCount }))
  }
  if (dirtySubmoduleCount > 0) {
    keptHints.push(fmt(t.modals.discardKeptDirtySubmodule, { count: dirtySubmoduleCount }))
  }
  const unsavedDiscardWarn =
    totalSelected > 0
      ? getUnsavedWarningForGitAction(
          repoPath,
          [...selectedTracked, ...selectedUntracked].map((f) => f.path)
        )
      : null

  const submit = async () => {
    if (busy || !status || totalSelected === 0) return
    const snapshotHeadOid = status.headOid
    const snapshotBranch = status.branch
    const targetTracked = [...selectedTracked]
    const targetUntracked = [...selectedUntracked]

    setBusy(true)
    try {
      const checkRes = await window.gitDesktop.getStatus(repoPath)
      if (!handleGitResult(checkRes) || !checkRes.data) return
      const current = checkRes.data
      const latestTrackedMap = new Map(current.unstaged.map((file) => [file.path, file]))
      const latestUntrackedSet = new Set(current.untracked.map((file) => file.path))

      const workspaceChanged =
        useAppStore.getState().settings.activeRepoPath !== repoPath ||
        current.headOid !== snapshotHeadOid ||
        current.branch !== snapshotBranch ||
        targetTracked.some((file) => {
          const latest = latestTrackedMap.get(file.path)
          return (
            !latest ||
            latest.indexCode !== file.indexCode ||
            latest.worktreeCode !== file.worktreeCode ||
            isDirtySubmoduleEntry(latest) !== isDirtySubmoduleEntry(file)
          )
        }) ||
        targetUntracked.some((file) => !latestUntrackedSet.has(file.path))

      if (workspaceChanged) {
        pushToast({ kind: 'info', title: t.modals.discardAllStatusChanged })
        await refreshActiveRepo(['status'])
        const refreshed = useAppStore.getState().status
        if (!refreshed || (refreshed.unstaged.length === 0 && refreshed.untracked.length === 0)) {
          setOpen(false)
        }
        return
      }

      const payload = [
        ...targetTracked.map((file) => ({ path: file.path })),
        ...targetUntracked.map((file) => ({ path: file.path, untracked: true }))
      ]
      const res = await window.gitDesktop.discardFiles(repoPath, payload)
      const ok = handleGitResult(res, fmt(t.toast.discardSuccess, { count: payload.length }))
      if (ok) notifyDiskOverwrite(repoPath, payload.map((p) => p.path))
      await refreshActiveRepo(['status'])
      if (ok) setOpen(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(v) => !busy && setOpen(v)}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlayCls} />
        <Dialog.Content className={cn(contentCls, 'max-w-[480px]')}>
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-status-deletedBg text-status-deleted">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <Dialog.Title className="text-sm font-semibold text-fg-primary">
                {t.modals.discardModalTitle}
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-xs text-fg-secondary leading-relaxed">
                {t.modals.discardModalDesc}
              </Dialog.Description>
            </div>
            <DialogCloseButton disabled={busy} />
          </div>

          <fieldset disabled={busy} className="mt-4 space-y-3 border-0 p-0 min-w-0 disabled:opacity-60">
            <div className="space-y-2 rounded-lg border border-border-subtle bg-bg-app p-3">
              {trackedFiles.length > 0 && (
                <AppCheckbox
                  checked={allTrackedSelected}
                  disabled={selectableTracked.length === 0}
                  onCheckedChange={() => toggleCategory(false)}
                  label={
                    <span className="flex flex-col gap-0.5">
                      <span className="text-xs font-medium text-fg-primary">
                        {fmt(t.modals.discardTrackedLabel, {
                          selected: selectedTracked.length,
                          count: selectableTracked.length
                        })}
                      </span>
                      <span className="text-2xs text-fg-muted">
                        {t.modals.discardModalTrackedDesc}
                      </span>
                    </span>
                  }
                />
              )}
              {untrackedFiles.length > 0 && (
                <AppCheckbox
                  checked={allUntrackedSelected}
                  onCheckedChange={() => toggleCategory(true)}
                  className={trackedFiles.length > 0 ? 'pt-2 border-t border-border-subtle w-full' : undefined}
                  label={
                    <span className="flex flex-col gap-0.5">
                      <span className="text-xs font-medium text-fg-primary">
                        {fmt(t.modals.discardUntrackedLabel, {
                          selected: selectedUntracked.length,
                          count: untrackedFiles.length
                        })}
                      </span>
                      <span className="text-2xs text-fg-muted">
                        {t.modals.discardModalUntrackedDesc}
                      </span>
                    </span>
                  }
                />
              )}
            </div>

            {keptHints.length > 0 && (
              <p className="text-2xs text-fg-muted px-0.5">
                {keptHints.join('；')}
              </p>
            )}
            {unsavedDiscardWarn && (
              <p className="rounded-md border border-border-subtle bg-status-modifiedBg px-2.5 py-1.5 text-2xs leading-relaxed text-status-modified">
                {unsavedDiscardWarn}
              </p>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-2xs font-medium text-fg-secondary px-0.5">
                <span>
                  {fmt(t.modals.discardPreviewTitle, {
                    selected: totalSelected,
                    total: allFiles.length
                  })}
                </span>
                {allFiles.length > 0 && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={selectableAllCount === 0 || totalSelected === selectableAllCount}
                      onClick={selectAllFiles}
                      className="rounded px-1.5 py-0.5 text-accent transition-colors hover:bg-accent-soft disabled:opacity-40 disabled:hover:bg-transparent"
                    >
                      {t.modals.discardSelectAll}
                    </button>
                    <button
                      type="button"
                      disabled={totalSelected === 0}
                      onClick={clearSelection}
                      className="rounded px-1.5 py-0.5 text-fg-muted transition-colors hover:bg-bg-hover hover:text-fg-primary disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-fg-muted"
                    >
                      {t.modals.discardClearSelection}
                    </button>
                  </div>
                )}
              </div>
              <div className="max-h-[220px] overflow-y-auto rounded-lg border border-border-subtle bg-bg-sidebar p-1 space-y-0.5">
                {allFiles.length === 0 ? (
                  <div className="px-2.5 py-5 text-center text-2xs text-fg-muted">
                    {t.modals.discardSelectHint}
                  </div>
                ) : (
                  allFiles.map((file) => {
                    const isUntracked = file.status === 'untracked'
                    const blockedSubmodule = !isUntracked && isDirtySubmoduleEntry(file)
                    const key = fileKey(file.path, isUntracked)
                    const checked = !blockedSubmodule && selectedKeys.has(key)
                    return (
                      <AppCheckbox
                        key={key}
                        checked={checked}
                        disabled={blockedSubmodule}
                        onCheckedChange={() => {
                          if (!blockedSubmodule) toggleFile(key)
                        }}
                        className={cn(
                          'flex w-full items-center rounded-md px-2 py-1 text-2xs [&>span:last-child]:flex-1 [&>span:last-child]:min-w-0',
                          !blockedSubmodule && 'hover:bg-bg-hover',
                          !checked && !blockedSubmodule && 'opacity-70'
                        )}
                        label={
                          <span
                            title={
                              blockedSubmodule
                                ? `${file.path} — ${t.modals.discardDirtySubmoduleHint}`
                                : file.path
                            }
                            className="flex min-w-0 items-center gap-2"
                          >
                            <StatusBadge status={file.status} />
                            <span className="font-mono text-fg-primary truncate flex-1 min-w-0">
                              {file.path}
                            </span>
                            {file.isSubmodule && (
                              <span
                                className={cn(
                                  'shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] leading-none',
                                  blockedSubmodule
                                    ? 'bg-status-modifiedBg text-status-modified'
                                    : 'bg-bg-active text-fg-muted'
                                )}
                              >
                                {t.changes.submoduleBadge}
                              </span>
                            )}
                            {isUntracked && (
                              <Trash2 className="h-3 w-3 shrink-0 text-fg-subtle" />
                            )}
                          </span>
                        }
                      />
                    )
                  })
                )}
              </div>
            </div>
          </fieldset>

          <div className={footerCls}>
            {busy && <BusyHint text={t.modals.busyWait} />}
            <Button variant="default" disabled={busy} onClick={() => setOpen(false)}>
              {t.modals.cancel}
            </Button>
            <Button
              variant="danger"
              loading={busy}
              disabled={totalSelected === 0}
              onClick={() => void submit()}
            >
              {fmt(t.modals.discardConfirmBtn, { count: totalSelected })}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function CreateStashModal() {
  const { t, fmt } = useI18n()
  const repoPath = useAppStore((s) => s.settings.activeRepoPath)
  const status = useAppStore((s) => s.status)
  const open = useAppStore((s) => s.stashModalOpen)
  const setOpen = useAppStore((s) => s.setStashModalOpen)
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const refreshActiveRepo = useAppStore((s) => s.refreshActiveRepo)
  const notifyDiskOverwrite = useAppStore((s) => s.notifyDiskOverwrite)

  const untrackedCount = status?.untracked.length ?? 0
  const isLargeUntracked = untrackedCount > LARGE_UNTRACKED_STASH_THRESHOLD
  const unsavedStashWarn = repoPath ? getUnsavedWarningForGitAction(repoPath, 'all') : null

  const [message, setMessage] = useState('')
  const [includeUntracked, setIncludeUntracked] = useState(true)
  const [keepIndex, setKeepIndex] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) {
      const latestUntracked = useAppStore.getState().status?.untracked.length ?? 0
      setMessage('')
      setIncludeUntracked(latestUntracked > 0 && latestUntracked <= LARGE_UNTRACKED_STASH_THRESHOLD)
      setKeepIndex(false)
    }
  }, [open])

  const submit = async () => {
    if (busy || !repoPath) return
    setBusy(true)
    try {
      const res = await window.gitDesktop.stashPush(repoPath, {
        message: message.trim() || undefined,
        includeUntracked: untrackedCount > 0 ? includeUntracked : false,
        keepIndex
      })
      if (handleGitResult(res, t.toast.stashCreated)) {
        notifyDiskOverwrite(repoPath, 'all')
        setOpen(false)
        await refreshActiveRepo(['status', 'refs', 'stashes'])
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(v) => (v || !busy) && setOpen(v)}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlayCls} />
        <Dialog.Content className={contentCls}>
          <div className="flex items-center justify-between gap-2">
            <Dialog.Title className="flex min-w-0 items-center gap-2 text-sm font-semibold text-fg-primary">
              <Archive className="h-4 w-4 shrink-0 text-accent" />
              {t.modals.stashTitle}
            </Dialog.Title>
            <DialogCloseButton disabled={busy} />
          </div>

          <fieldset disabled={busy} className={cn('mt-4 space-y-3', formFieldsetCls)}>
            <div>
              <label className="block text-2xs font-medium text-fg-secondary mb-1">
                {t.modals.stashMessageLabel}
              </label>
              <input
                autoFocus
                type="text"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void submit()}
                placeholder={t.modals.stashMessagePlaceholder}
                className="w-full rounded-md border border-border-default bg-bg-app px-2.5 py-1.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
              />
            </div>

            <div className="flex flex-col gap-2">
              <AppCheckbox
                disabled={untrackedCount === 0}
                checked={untrackedCount > 0 && includeUntracked}
                onCheckedChange={setIncludeUntracked}
                label={`${t.modals.stashIncludeUntracked} (${untrackedCount})`}
                className="text-xs"
              />
              {isLargeUntracked && (
                <p className="rounded-md border border-border-subtle bg-status-modifiedBg px-2.5 py-1.5 text-2xs leading-relaxed text-status-modified">
                  {fmt(t.modals.stashLargeUntrackedWarning, { count: untrackedCount })}
                </p>
              )}
              <AppCheckbox
                checked={keepIndex}
                onCheckedChange={setKeepIndex}
                label={t.modals.stashKeepIndex}
                className="text-xs"
              />
              {unsavedStashWarn && (
                <p className="rounded-md border border-border-subtle bg-status-modifiedBg px-2.5 py-1.5 text-2xs leading-relaxed text-status-modified">
                  {unsavedStashWarn}
                </p>
              )}
            </div>
          </fieldset>

          <div className={footerCls}>
            {busy && <BusyHint text={t.modals.busyWait} />}
            <Button disabled={busy} onClick={() => setOpen(false)}>{t.modals.cancel}</Button>
            <Button variant="primary" loading={busy} onClick={() => void submit()}>
              {t.modals.confirm}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function StashBranchModal() {
  const { t, fmt } = useI18n()
  const repoPath = useAppStore((s) => s.settings.activeRepoPath)
  const { open, stashRef } = useAppStore((s) => s.stashBranchModal)
  const close = useAppStore((s) => s.closeStashBranch)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const refreshActiveRepo = useAppStore((s) => s.refreshActiveRepo)

  const [branchName, setBranchName] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) setBranchName('')
  }, [open])

  const submit = async () => {
    if (busy || !repoPath || !stashRef || !branchName.trim()) return
    setBusy(true)
    try {
      const res = await window.gitDesktop.stashBranch(repoPath, branchName.trim(), stashRef)
      if (handleGitResult(res, fmt(t.toast.stashBranchCreated, { name: branchName.trim() }))) {
        close()
        setActiveView('changes')
        await refreshActiveRepo(['status', 'refs', 'history', 'stashes'])
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(v) => !v && !busy && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlayCls} />
        <Dialog.Content className={contentCls}>
          <div className="flex items-center justify-between gap-2">
            <Dialog.Title className="flex min-w-0 items-center gap-2 text-sm font-semibold text-fg-primary">
              <GitBranch className="h-4 w-4 text-status-added" />
              {t.modals.stashBranchTitle}
            </Dialog.Title>
            <DialogCloseButton disabled={busy} />
          </div>
          <Dialog.Description className="mt-1.5 text-xs text-fg-secondary">
            {fmt(t.modals.stashBranchDesc, { ref: stashRef || '' })}
          </Dialog.Description>

          <fieldset disabled={busy} className={cn('mt-4', formFieldsetCls)}>
            <label className="block text-2xs font-medium text-fg-secondary mb-1">
              {t.modals.branchNameLabel}
            </label>
            <input
              autoFocus
              type="text"
              value={branchName}
              onChange={(e) => setBranchName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void submit()}
              placeholder={t.modals.branchNamePlaceholder}
              className="w-full rounded-md border border-border-default bg-bg-app px-2.5 py-1.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
            />
          </fieldset>

          <div className={footerCls}>
            {busy && <BusyHint text={t.modals.busyWait} />}
            <Button disabled={busy} onClick={close}>{t.modals.cancel}</Button>
            <Button
              variant="primary"
              disabled={!branchName.trim()}
              loading={busy}
              onClick={() => void submit()}
            >
              {t.modals.confirm}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function CloneRepoModal() {
  const { t, fmt, locale } = useI18n()
  const open = useAppStore((s) => s.cloneModalOpen)
  const setOpen = useAppStore((s) => s.setCloneModalOpen)
  const setSettingsOpen = useAppStore((s) => s.setSettingsModalOpen)
  const addRepository = useAppStore((s) => s.addRepository)
  const setRepoForgeAccount = useAppStore((s) => s.setRepoForgeAccount)
  const handleGitResult = useAppStore((s) => s.handleGitResult)

  const [url, setUrl] = useState('')
  const [showForgeRepos, setShowForgeRepos] = useState(false)
  const [selectedRepo, setSelectedRepo] = useState<{
    source: ForgeCloneSource
    repo: ForgeCloneRepository
    accountId?: string
  } | null>(null)
  const [parentDir, setParentDir] = useState('')
  const [folderName, setFolderName] = useState('')
  const [busy, setBusy] = useState(false)
  const [cloneError, setCloneError] = useState<FriendlyGitError | null>(null)

  // 克隆在后台进行时重新打开窗口，保留正在克隆的地址与执行中状态，而不是清空成新表单。
  useEffect(() => {
    if (open && !busy) {
      setUrl('')
      setSelectedRepo(null)
      setShowForgeRepos(false)
      setParentDir('')
      setFolderName('')
      setCloneError(null)
    }
  }, [open])

  const browseParent = async () => {
    const dir = await window.gitDesktop.pickRepoFolder()
    if (dir) {
      setParentDir(dir)
      setCloneError(null)
    }
  }

  const submit = async () => {
    if (busy || !url.trim() || !parentDir.trim()) return
    setBusy(true)
    setCloneError(null)
    try {
      const destination = parentDir.trim()
      const name = folderName.trim() || undefined
      const res = selectedRepo
        ? await window.gitDesktop.cloneForgeRepository(
            selectedRepo.source,
            selectedRepo.repo.fullName,
            selectedRepo.repo.url,
            destination,
            name,
            selectedRepo.accountId
          )
        : await window.gitDesktop.cloneRepo(url.trim(), destination, name)
      if (!res.ok && res.error) setCloneError(res.error)
      if (handleGitResult(res, fmt(t.toast.repoCloned, { name: res.data?.name || '' })) && res.data) {
        if (selectedRepo?.accountId) {
          await setRepoForgeAccount(res.data.path, selectedRepo.accountId)
        }
        setOpen(false)
        await addRepository(res.data.path)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlayCls} />
        <Dialog.Content className={cn(
          contentCls,
          'flex max-h-[calc(100dvh_-_2rem)] min-w-0 flex-col overflow-hidden',
          showForgeRepos && 'max-w-[900px]'
        )}>
          <div className="flex shrink-0 items-center justify-between gap-2">
            <Dialog.Title className="flex min-w-0 items-center gap-2 text-sm font-semibold text-fg-primary">
              <Download className="h-4 w-4 shrink-0 text-accent" />
              {t.modals.cloneTitle}
            </Dialog.Title>
            <DialogCloseButton runInBackground={busy} />
          </div>

          <div className={cn(
            'mt-4 min-h-0 overflow-y-auto',
            showForgeRepos && 'grid gap-4 min-[760px]:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]'
          )}>
            <div className="min-w-0">
              <fieldset disabled={busy} className={cn('space-y-3', formFieldsetCls)}>
                <div>
                  <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
                    <label htmlFor="clone-repo-url" className="text-2xs font-medium text-fg-secondary">
                      {t.modals.cloneUrlLabel}
                    </label>
                    <Button
                      size="xs"
                      aria-expanded={showForgeRepos}
                      aria-controls={showForgeRepos ? 'clone-forge-repositories' : undefined}
                      onClick={() => setShowForgeRepos((open) => !open)}
                    >
                      {t.modals.cloneFromForge}
                    </Button>
                  </div>
                  <input
                    id="clone-repo-url"
                    autoFocus
                    type="text"
                    value={url}
                    onChange={(e) => {
                      setUrl(e.target.value)
                      setSelectedRepo(null)
                      setCloneError(null)
                    }}
                    placeholder={t.modals.cloneUrlPlaceholder}
                    className="w-full rounded-md border border-border-default bg-bg-app px-2.5 py-1.5 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-2xs font-medium text-fg-secondary mb-1">
                    {t.modals.cloneParentLabel}
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={parentDir}
                      onChange={(e) => {
                        setParentDir(e.target.value)
                        setCloneError(null)
                      }}
                      className="min-w-0 flex-1 rounded-md border border-border-default bg-bg-app px-2.5 py-1.5 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
                    />
                    <Button className="shrink-0" onClick={() => void browseParent()}>
                      <FolderOpen className="h-3.5 w-3.5" />
                      {t.modals.chooseFolder}
                    </Button>
                  </div>
                </div>

                <div>
                  <label className="block text-2xs font-medium text-fg-secondary mb-1">
                    {t.modals.cloneFolderLabel}
                  </label>
                  <input
                    type="text"
                    value={folderName}
                    onChange={(e) => {
                      setFolderName(e.target.value)
                      setCloneError(null)
                    }}
                    onKeyDown={(e) => e.key === 'Enter' && void submit()}
                    className="w-full rounded-md border border-border-default bg-bg-app px-2.5 py-1.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                  />
                </div>
              </fieldset>

              {cloneError && (
                <div role="alert" className="mt-3 space-y-1 break-words text-xs text-status-deleted">
                  <p className="font-medium">{locale === 'en-US' ? cloneError.titleEn : cloneError.titleZh}</p>
                  <p>{locale === 'en-US' ? cloneError.hintEn : cloneError.hintZh}</p>
                </div>
              )}

              {busy && (
                <BusyHint
                  layout="block"
                  text={fmt(t.modals.busyBackground, { task: t.modals.busyTaskClone })}
                  onViewProgress={() => setOpen(false)}
                />
              )}
            </div>
            {showForgeRepos && (
              <section
                id="clone-forge-repositories"
                aria-label={t.modals.cloneFromForge}
                className="h-[clamp(240px,52vh,480px)] min-w-0 min-[760px]:h-[clamp(300px,64vh,520px)]"
              >
                <ForgeRepositoryPicker
                  selectedUrl={selectedRepo?.repo.url}
                  disabled={busy}
                  onSelect={(source, repo, accountId) => {
                    setSelectedRepo({ source, repo, accountId })
                    setUrl(repo.url)
                    setCloneError(null)
                  }}
                  onOpenSettings={() => {
                    setOpen(false)
                    setSettingsOpen(true, 'forge')
                  }}
                />
              </section>
            )}
          </div>

          <div className={cn(footerCls, 'shrink-0')}>
            <Button onClick={() => setOpen(false)}>
              {busy ? t.modals.runInBackground : t.modals.cancel}
            </Button>
            <Button
              variant="primary"
              disabled={!url.trim() || !parentDir.trim()}
              loading={busy}
              onClick={() => void submit()}
            >
              {t.modals.confirm}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function InitRepoModal() {
  const { t, fmt } = useI18n()
  const open = useAppStore((s) => s.initModalOpen)
  const setOpen = useAppStore((s) => s.setInitModalOpen)
  const defaultInitBranch = useAppStore((s) => s.settings.defaultInitBranch)
  const addRepository = useAppStore((s) => s.addRepository)
  const handleGitResult = useAppStore((s) => s.handleGitResult)

  const [targetDir, setTargetDir] = useState('')
  const [branch, setBranch] = useState('main')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) {
      setTargetDir('')
      setBranch(defaultInitBranch || 'main')
    }
  }, [open, defaultInitBranch])

  const browseDir = async () => {
    const dir = await window.gitDesktop.pickRepoFolder()
    if (dir) setTargetDir(dir)
  }

  const submit = async () => {
    if (busy || !targetDir.trim()) return
    setBusy(true)
    try {
      const res = await window.gitDesktop.initRepo(targetDir.trim(), branch.trim() || 'main')
      if (handleGitResult(res, fmt(t.toast.repoInited, { name: res.data?.name || '' })) && res.data) {
        setOpen(false)
        await addRepository(res.data.path)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(v) => (v || !busy) && setOpen(v)}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlayCls} />
        <Dialog.Content className={contentCls}>
          <div className="flex items-center justify-between gap-2">
            <Dialog.Title className="flex min-w-0 items-center gap-2 text-sm font-semibold text-fg-primary">
              <FolderPlus className="h-4 w-4 text-status-added" />
              {t.modals.initTitle}
            </Dialog.Title>
            <DialogCloseButton disabled={busy} />
          </div>

          <fieldset disabled={busy} className={cn('mt-4 space-y-3', formFieldsetCls)}>
            <div>
              <label className="block text-2xs font-medium text-fg-secondary mb-1">
                {t.modals.initDirLabel}
              </label>
              <div className="flex gap-1.5">
                <input
                  autoFocus
                  type="text"
                  value={targetDir}
                  onChange={(e) => setTargetDir(e.target.value)}
                  className="flex-1 rounded-md border border-border-default bg-bg-app px-2.5 py-1.5 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
                />
                <Button onClick={() => void browseDir()}>
                  <FolderOpen className="h-3.5 w-3.5" />
                  {t.modals.chooseFolder}
                </Button>
              </div>
            </div>

            <div>
              <label className="block text-2xs font-medium text-fg-secondary mb-1">
                {t.modals.initBranchLabel}
              </label>
              <input
                type="text"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void submit()}
                className="w-full rounded-md border border-border-default bg-bg-app px-2.5 py-1.5 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
              />
            </div>
          </fieldset>

          <div className={footerCls}>
            {busy && <BusyHint text={t.modals.busyWait} />}
            <Button disabled={busy} onClick={() => setOpen(false)}>
              {t.modals.cancel}
            </Button>
            <Button
              variant="primary"
              disabled={!targetDir.trim()}
              loading={busy}
              onClick={() => void submit()}
            >
              {t.modals.confirm}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function RemotesModal() {
  const { t, fmt } = useI18n()
  const repoPath = useAppStore((s) => s.settings.activeRepoPath)
  const open = useAppStore((s) => s.remotesModalOpen)
  const openConfirm = useAppStore((s) => s.openConfirm)
  const setOpen = useAppStore((s) => s.setRemotesModalOpen)
  const refs = useAppStore((s) => s.refs)
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const refreshActiveRepo = useAppStore((s) => s.refreshActiveRepo)

  const [newName, setNewName] = useState('')
  const [newUrl, setNewUrl] = useState('')
  const [editingUrls, setEditingUrls] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open && refs) {
      const map: Record<string, string> = {}
      for (const r of refs.remoteDetails) map[r.name] = r.fetchUrl
      setEditingUrls(map)
      setNewName('')
      setNewUrl('')
    }
  }, [open, refs])

  const handleAdd = async () => {
    if (busy || !repoPath || !newName.trim() || !newUrl.trim()) return
    setBusy(true)
    try {
      const res = await window.gitDesktop.addRemote(repoPath, newName.trim(), newUrl.trim())
      if (handleGitResult(res, t.toast.remoteUpdated)) {
        setNewName('')
        setNewUrl('')
        await refreshActiveRepo(['refs'])
      }
    } finally {
      setBusy(false)
    }
  }

  const handleSave = async (name: string) => {
    if (busy || !repoPath || !editingUrls[name]?.trim()) return
    setBusy(true)
    try {
      const res = await window.gitDesktop.setRemoteUrl(repoPath, name, editingUrls[name].trim())
      if (handleGitResult(res, t.toast.remoteUpdated)) {
        await refreshActiveRepo(['refs'])
      }
    } finally {
      setBusy(false)
    }
  }

  const handleRemove = (name: string, url: string) => {
    if (busy || !repoPath) return
    openConfirm({
      title: t.modals.removeRemoteTitle,
      description: fmt(t.modals.removeRemoteDesc, { name, url }),
      danger: true,
      onConfirm: async () => {
        setBusy(true)
        try {
          const res = await window.gitDesktop.removeRemote(repoPath, name)
          if (handleGitResult(res, t.toast.remoteUpdated)) await refreshActiveRepo(['refs'])
        } finally {
          setBusy(false)
        }
      }
    })
  }

  const remotes = refs?.remoteDetails ?? []

  return (
    <Dialog.Root open={open} onOpenChange={(v) => (v || !busy) && setOpen(v)}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlayCls} />
        <Dialog.Content className="ui-dialog-anim pointer-events-auto w-[calc(100%_-_2rem)] max-w-[540px] rounded-xl border border-border-default bg-bg-elevated p-5 shadow-modal focus:outline-none">
          <div className="flex items-center justify-between gap-2">
            <Dialog.Title className="flex min-w-0 items-center gap-2 text-sm font-semibold text-fg-primary">
              <Settings2 className="h-4 w-4 shrink-0 text-accent" />
              {t.modals.remotesTitle}
            </Dialog.Title>
            <DialogCloseButton disabled={busy} />
          </div>

          <div className="mt-4 space-y-2.5 max-h-[240px] overflow-y-auto">
            {remotes.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border-default py-5 text-center text-xs text-fg-muted">
                {t.modals.noRemotesHint}
              </div>
            ) : (
              remotes.map((rm) => (
                <div
                  key={rm.name}
                  className="flex items-center gap-2 rounded-lg border border-border-subtle bg-bg-app p-2"
                >
                  <span className="w-[74px] shrink-0 font-mono text-xs font-semibold text-accent truncate">
                    {rm.name}
                  </span>
                  <input
                    type="text"
                    value={editingUrls[rm.name] ?? rm.fetchUrl}
                    onChange={(e) =>
                      setEditingUrls((prev) => ({ ...prev, [rm.name]: e.target.value }))
                    }
                    className="flex-1 rounded border border-border-default bg-bg-surface px-2 py-1 font-mono text-2xs text-fg-primary focus:border-accent focus:outline-none"
                  />
                  <Button
                    size="xs"
                    disabled={busy || (editingUrls[rm.name] ?? rm.fetchUrl) === rm.fetchUrl}
                    onClick={() => void handleSave(rm.name)}
                  >
                    {t.modals.saveUrl}
                  </Button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleRemove(rm.name, rm.fetchUrl)}
                    className="flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:bg-status-deletedBg hover:text-status-deleted"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="mt-4 border-t border-border-subtle pt-4">
            <div className="grid grid-cols-[110px_1fr_auto] gap-2">
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={t.modals.remoteNameLabel}
                className="rounded-md border border-border-default bg-bg-app px-2.5 py-1.5 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
              />
              <input
                type="text"
                value={newUrl}
                onChange={(e) => setNewUrl(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void handleAdd()}
                placeholder={t.modals.remoteUrlLabel}
                className="rounded-md border border-border-default bg-bg-app px-2.5 py-1.5 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
              />
              <Button
                variant="primary"
                disabled={busy || !newName.trim() || !newUrl.trim()}
                onClick={() => void handleAdd()}
              >
                <Plus className="h-3.5 w-3.5" />
                {t.modals.addRemoteButton}
              </Button>
            </div>
          </div>

          <div className={footerCls}>
            {busy && <BusyHint text={t.modals.busyWait} />}
            <Button disabled={busy} onClick={() => setOpen(false)}>{t.modals.cancel}</Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function AddWorktreeModal() {
  const { t, fmt } = useI18n()
  const repoPath = useAppStore((s) => s.settings.activeRepoPath)
  const open = useAppStore((s) => s.addWorktreeModalOpen)
  const setOpen = useAppStore((s) => s.setAddWorktreeModalOpen)
  const refs = useAppStore((s) => s.refs)
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const refreshActiveRepo = useAppStore((s) => s.refreshActiveRepo)
  const addRepository = useAppStore((s) => s.addRepository)

  const [targetPath, setTargetPath] = useState('')
  const [branch, setBranch] = useState('')
  const [createNewBranch, setCreateNewBranch] = useState(true)
  const [busy, setBusy] = useState(false)

  // 与克隆相同：后台创建期间重新打开窗口时保留当前任务的状态。
  useEffect(() => {
    if (open && !busy) {
      setTargetPath('')
      setBranch('')
      setCreateNewBranch(true)
    }
  }, [open])

  const browsePath = async () => {
    const dir = await window.gitDesktop.pickRepoFolder()
    if (dir) setTargetPath(dir)
  }

  const submit = async () => {
    if (busy || !repoPath || !targetPath.trim() || !branch.trim()) return
    setBusy(true)
    try {
      const res = await window.gitDesktop.addWorktree(
        repoPath,
        targetPath.trim(),
        branch.trim(),
        createNewBranch
      )
      if (handleGitResult(res, t.toast.worktreeAdded)) {
        setOpen(false)
        await refreshActiveRepo(['refs'])
        await addRepository(targetPath.trim())
      }
    } finally {
      setBusy(false)
    }
  }

  const existingBranches = (refs?.localBranches ?? []).map((b) => b.name)

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlayCls} />
        <Dialog.Content className={contentCls}>
          <div className="flex shrink-0 items-center justify-between gap-2">
            <Dialog.Title className="flex min-w-0 items-center gap-2 text-sm font-semibold text-fg-primary">
              <FolderTree className="h-4 w-4 shrink-0 text-accent" />
              {t.modals.addWorktreeTitle}
            </Dialog.Title>
            <DialogCloseButton runInBackground={busy} />
          </div>

          <fieldset disabled={busy} className={cn('mt-4 space-y-3', formFieldsetCls)}>
            <div>
              <label className="block text-2xs font-medium text-fg-secondary mb-1">
                {t.modals.worktreePathLabel}
              </label>
              <div className="flex gap-1.5">
                <input
                  autoFocus
                  type="text"
                  value={targetPath}
                  onChange={(e) => setTargetPath(e.target.value)}
                  placeholder="E:\path\to\new-worktree"
                  className="flex-1 rounded-md border border-border-default bg-bg-app px-2.5 py-1.5 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
                />
                <Button onClick={() => void browsePath()}>
                  <FolderOpen className="h-3.5 w-3.5" />
                  {t.modals.chooseFolder}
                </Button>
              </div>
            </div>

            <AppCheckbox
              checked={createNewBranch}
              onCheckedChange={setCreateNewBranch}
              label={t.modals.worktreeCreateBranch}
              className="text-xs"
            />

            <div>
              <label className="block text-2xs font-medium text-fg-secondary mb-1">
                {t.modals.worktreeBranchLabel}
              </label>
              {createNewBranch ? (
                <input
                  type="text"
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  placeholder={t.modals.branchNamePlaceholder}
                  className="w-full rounded-md border border-border-default bg-bg-app px-2.5 py-1.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                />
              ) : (
                <AppSelect
                  value={branch}
                  placeholder="—"
                  options={existingBranches.map((b) => ({ value: b, label: b }))}
                  onChange={(val) => setBranch(val)}
                />
              )}
            </div>
          </fieldset>

          {busy && (
            <BusyHint
              layout="block"
              text={fmt(t.modals.busyBackground, { task: t.modals.busyTaskWorktree })}
              onViewProgress={() => setOpen(false)}
            />
          )}

          <div className={footerCls}>
            <Button onClick={() => setOpen(false)}>
              {busy ? t.modals.runInBackground : t.modals.cancel}
            </Button>
            <Button
              variant="primary"
              disabled={!targetPath.trim() || !branch.trim()}
              loading={busy}
              onClick={() => void submit()}
            >
              {t.modals.confirm}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function CommandPaletteModal() {
  const { t, locale, fmt } = useI18n()
  const open = useAppStore((s) => s.commandPaletteOpen)
  const setOpen = useAppStore((s) => s.setCommandPaletteOpen)
  const settings = useAppStore((s) => s.settings)
  const refs = useAppStore((s) => s.refs)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const openReflog = useAppStore((s) => s.openReflog)
  const setTheme = useAppStore((s) => s.setTheme)
  const setLocale = useAppStore((s) => s.setLocale)
  const toggleBottomDrawer = useAppStore((s) => s.toggleBottomDrawer)
  const openCreateBranch = useAppStore((s) => s.openCreateBranch)
  const openCreateTag = useAppStore((s) => s.openCreateTag)
  const setMergeModalOpen = useAppStore((s) => s.setMergeModalOpen)
  const setStashModalOpen = useAppStore((s) => s.setStashModalOpen)
  const setCloneModalOpen = useAppStore((s) => s.setCloneModalOpen)
  const setInitModalOpen = useAppStore((s) => s.setInitModalOpen)
  const setRemotesModalOpen = useAppStore((s) => s.setRemotesModalOpen)
  const setAddWorktreeModalOpen = useAppStore((s) => s.setAddWorktreeModalOpen)
  const setSettingsModalOpen = useAppStore((s) => s.setSettingsModalOpen)
  const setOnboardingModalOpen = useAppStore((s) => s.setOnboardingModalOpen)
  const addRepository = useAppStore((s) => s.addRepository)
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const refreshActiveRepo = useAppStore((s) => s.refreshActiveRepo)

  const [query, setQuery] = useState('')
  const [activeIdx, setActiveIdx] = useState(0)

  useEffect(() => {
    if (open) {
      setQuery('')
      setActiveIdx(0)
    }
  }, [open])

  const repoPath = settings.activeRepoPath

  const items = useMemo(() => {
    const list: Array<{
      id: string
      label: string
      category: string
      icon: JSX.Element
      run: () => void
    }> = [
      {
        id: 'view-changes',
        label: t.nav.changes,
        category: 'View',
        icon: <FileDiff className="h-3.5 w-3.5 text-accent" />,
        run: () => setActiveView('changes')
      },
      {
        id: 'view-history',
        label: t.nav.history,
        category: 'View',
        icon: <History className="h-3.5 w-3.5 text-fg-secondary" />,
        run: () => setActiveView('history')
      },
      {
        id: 'view-reflog',
        label: t.nav.reflog,
        category: 'View',
        icon: <RotateCcw className="h-3.5 w-3.5 text-status-modified" />,
        run: () => void openReflog()
      },
      {
        id: 'view-files',
        label: t.nav.files,
        category: 'View',
        icon: <FolderOpen className="h-3.5 w-3.5 text-accent" />,
        run: () => setActiveView('files')
      },
      {
        id: 'add-repo',
        label: t.app.addRepo,
        category: 'Repo',
        icon: <FolderOpen className="h-3.5 w-3.5 text-fg-secondary" />,
        run: () => void addRepository()
      },
      {
        id: 'clone-repo',
        label: t.app.cloneRepo,
        category: 'Repo',
        icon: <Download className="h-3.5 w-3.5 text-status-renamed" />,
        run: () => setCloneModalOpen(true)
      },
      {
        id: 'init-repo',
        label: t.app.initRepo,
        category: 'Repo',
        icon: <FolderPlus className="h-3.5 w-3.5 text-status-added" />,
        run: () => setInitModalOpen(true)
      },
      {
        id: 'open-settings',
        label: t.settings.title,
        category: 'Settings',
        icon: <Settings className="h-3.5 w-3.5 text-accent" />,
        run: () => setSettingsModalOpen(true)
      },
      {
        id: 'open-onboarding',
        label: t.onboarding.commandLabel,
        category: 'App',
        icon: <Compass className="h-3.5 w-3.5 text-accent" />,
        run: () => setOnboardingModalOpen(true)
      },
      {
        id: 'toggle-theme',
        label: t.toolbar.toggleTheme,
        category: 'Settings',
        icon: settings.theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />,
        run: () =>
          void setTheme(
            settings.theme === 'dark' ? 'light' : settings.theme === 'light' ? 'system' : 'dark'
          )
      },
      {
        id: 'toggle-lang',
        label: t.toolbar.toggleLanguage,
        category: 'Settings',
        icon: <Globe className="h-3.5 w-3.5" />,
        run: () => void setLocale(locale === 'zh-CN' ? 'en-US' : 'zh-CN')
      },
      {
        id: 'toggle-terminal',
        label: t.statusbar.integratedTerminal,
        category: 'View',
        icon: <Terminal className="h-3.5 w-3.5 text-accent" />,
        run: () => toggleBottomDrawer('terminal')
      },
      {
        id: 'toggle-logs',
        label: t.statusbar.commandLog,
        category: 'View',
        icon: <Terminal className="h-3.5 w-3.5" />,
        run: () => toggleBottomDrawer('logs')
      }
    ]

    if (repoPath) {
      list.push(
        {
          id: 'git-undo-last-commit',
          label: t.changes.undoLastCommitFull,
          category: 'Git',
          icon: <Undo2 className="h-3.5 w-3.5 text-status-modified" />,
          run: () => requestUndoHead(repoPath, (headOid) => undoCommit(repoPath, headOid, headOid, true))
        },
        {
          id: 'git-new-branch',
          label: t.modals.createBranchTitle,
          category: 'Git',
          icon: <GitBranch className="h-3.5 w-3.5 text-accent" />,
          run: () => openCreateBranch()
        },
        {
          id: 'git-new-tag',
          label: t.modals.createTagTitle,
          category: 'Git',
          icon: <Tag className="h-3.5 w-3.5 text-status-modified" />,
          run: () => openCreateTag('HEAD')
        },
        {
          id: 'git-push-tags',
          label: t.toolbar.pushAllTags,
          category: 'Git',
          icon: <ArrowUpFromLine className="h-3.5 w-3.5 text-status-modified" />,
          run: () => confirmPushAllTags(repoPath, getTagRemote(useAppStore.getState().refs))
        },
        {
          id: 'git-merge',
          label: t.modals.mergeTitle,
          category: 'Git',
          icon: <GitMerge className="h-3.5 w-3.5" />,
          run: () => setMergeModalOpen(true)
        },
        {
          id: 'git-stash',
          label: t.modals.stashTitle,
          category: 'Git',
          icon: <Archive className="h-3.5 w-3.5" />,
          run: () => setStashModalOpen(true)
        },
        {
          id: 'git-remotes',
          label: t.modals.remotesTitle,
          category: 'Git',
          icon: <Settings2 className="h-3.5 w-3.5" />,
          run: () => setRemotesModalOpen(true)
        },
        {
          id: 'git-worktree',
          label: t.modals.addWorktreeTitle,
          category: 'Git',
          icon: <FolderTree className="h-3.5 w-3.5" />,
          run: () => setAddWorktreeModalOpen(true)
        },
        {
          id: 'git-fetch',
          label: `${t.toolbar.fetch} (Fetch)`,
          category: 'Git',
          icon: <Download className="h-3.5 w-3.5" />,
          run: async () => {
            const res = await window.gitDesktop.fetch(repoPath)
            if (handleGitResult(res, t.toast.fetchSuccess)) {
              await refreshActiveRepo(['status', 'refs', 'history'])
            }
          }
        },
        {
          id: 'git-pull',
          label: `${t.toolbar.pull} (Pull)`,
          category: 'Git',
          icon: <ArrowDownToLine className="h-3.5 w-3.5" />,
          run: async () => {
            const res = await window.gitDesktop.pull(repoPath)
            if (handleGitResult(res, t.toast.pullSuccess)) {
              await refreshActiveRepo(['status', 'refs', 'history'])
            }
          }
        },
        {
          id: 'git-pull-ff-only',
          label: t.toolbar.pullFfOnly,
          category: 'Git',
          icon: <ArrowDownToLine className="h-3.5 w-3.5" />,
          run: async () => {
            const res = await window.gitDesktop.pull(repoPath, { strategy: 'ff-only' })
            if (handleGitResult(res, t.toast.pullSuccess)) {
              await refreshActiveRepo(['status', 'refs', 'history'])
            }
          }
        },
        {
          id: 'git-pull-rebase',
          label: t.toolbar.pullRebase,
          category: 'Git',
          icon: <ArrowDownToLine className="h-3.5 w-3.5" />,
          run: async () => {
            const res = await window.gitDesktop.pull(repoPath, { strategy: 'rebase' })
            if (handleGitResult(res, t.toast.pullSuccess)) {
              await refreshActiveRepo(['status', 'refs', 'history'])
            } else {
              await refreshActiveRepo(['status'])
            }
          }
        },
        {
          id: 'git-pull-merge',
          label: t.toolbar.pullMerge,
          category: 'Git',
          icon: <ArrowDownToLine className="h-3.5 w-3.5" />,
          run: async () => {
            const res = await window.gitDesktop.pull(repoPath, { strategy: 'merge' })
            if (handleGitResult(res, t.toast.pullSuccess)) {
              await refreshActiveRepo(['status', 'refs', 'history'])
            } else {
              await refreshActiveRepo(['status'])
            }
          }
        },
        {
          id: 'git-push',
          label: `${t.toolbar.push} (Push)`,
          category: 'Git',
          icon: <ArrowUpFromLine className="h-3.5 w-3.5" />,
          run: async () => {
            const res = await window.gitDesktop.push(repoPath, { setUpstream: true })
            if (handleGitResult(res, t.toast.pushSuccess)) {
              await refreshActiveRepo(['status', 'refs', 'history'])
            }
          }
        }
      )

      for (const b of refs?.localBranches ?? []) {
        if (b.current) continue
        list.push({
          id: `checkout-${b.name}`,
          label: `${t.context.checkoutBranch}: ${b.name}`,
          category: 'Branch',
          icon: <GitBranch className="h-3.5 w-3.5 text-status-added" />,
          run: async () => {
            const res = await window.gitDesktop.checkout(repoPath, b.name, false)
            if (handleGitResult(res, fmt(t.toast.checkoutSuccess, { target: b.name }))) {
              await refreshActiveRepo(['status', 'refs', 'history'])
            }
          }
        })
      }
    }

    const q = query.trim().toLowerCase()
    if (!q) return list
    return list.filter(
      (item) => item.label.toLowerCase().includes(q) || item.category.toLowerCase().includes(q)
    )
  }, [
    t,
    locale,
    fmt,
    settings.theme,
    repoPath,
    refs,
    query,
    setActiveView,
    openReflog,
    addRepository,
    setCloneModalOpen,
    setInitModalOpen,
    setTheme,
    setLocale,
    toggleBottomDrawer,
    openCreateBranch,
    openCreateTag,
    setMergeModalOpen,
    setStashModalOpen,
    setRemotesModalOpen,
    setAddWorktreeModalOpen,
    setSettingsModalOpen,
    setOnboardingModalOpen,
    handleGitResult,
    refreshActiveRepo
  ])

  const executeItem = (idx: number) => {
    const item = items[idx]
    if (!item) return
    setOpen(false)
    item.run()
  }

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlayCls} />
        <Dialog.Content className="ui-dialog-anim ui-dialog-top pointer-events-auto w-[calc(100%_-_2rem)] max-w-[540px] rounded-xl border border-border-default bg-bg-elevated shadow-modal overflow-hidden focus:outline-none">
          <div className="flex items-center gap-2.5 border-b border-border-subtle px-3.5 py-2.5">
            <Search className="h-4 w-4 text-fg-muted shrink-0" />
            <input
              autoFocus
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setActiveIdx(0)
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  setActiveIdx((i) => Math.min(i + 1, Math.max(items.length - 1, 0)))
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault()
                  setActiveIdx((i) => Math.max(i - 1, 0))
                } else if (e.key === 'Enter') {
                  e.preventDefault()
                  executeItem(activeIdx)
                }
              }}
              placeholder={t.modals.commandPalettePlaceholder}
              className="min-w-0 flex-1 bg-transparent text-sm text-fg-primary placeholder:text-fg-subtle focus:outline-none"
            />
            <span className="shrink-0 rounded border border-border-subtle px-1.5 py-0.5 font-mono text-[10px] text-fg-muted">
              ESC
            </span>
            <DialogCloseButton />
          </div>

          <div className="max-h-[340px] overflow-y-auto p-1.5">
            {items.length === 0 ? (
              <div className="py-8 text-center text-xs text-fg-muted">
                {t.modals.commandPaletteEmpty}
              </div>
            ) : (
              items.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => executeItem(idx)}
                  className={cn(
                    'flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs text-left transition-colors',
                    idx === activeIdx
                      ? 'bg-bg-selected text-fg-primary'
                      : 'text-fg-secondary hover:bg-bg-hover'
                  )}
                >
                  {item.icon}
                  <span className="flex-1 truncate">{item.label}</span>
                  <span className="text-[10px] text-fg-subtle">{item.category}</span>
                </button>
              ))
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
