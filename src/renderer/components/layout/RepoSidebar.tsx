import React, { useState } from 'react'
import * as ContextMenu from '@radix-ui/react-context-menu'
import {
  Archive,
  ArrowUpFromLine,
  Check,
  ChevronRight,
  CircleDot,
  Cloud,
  Copy,
  Crosshair,
  Download,
  FileDiff,
  FolderOpen,
  FolderTree,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  GitPullRequestDraft,
  Globe,
  History,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Settings2,
  Tag,
  Terminal,
  Trash2
} from 'lucide-react'
import type { BranchInfo, RemoteInfo, StashEntry, TagInfo, WorktreeInfo } from '@shared/git-types'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { AppTooltip } from '@renderer/components/ui/primitives'
import { cn, splitFilePath } from '@renderer/utils/cn'

function SectionHeader({
  title,
  count,
  open,
  onToggle,
  actions
}: {
  title: string
  count: number
  open: boolean
  onToggle: () => void
  actions?: React.ReactNode
}) {
  return (
    <div className="group flex items-center px-2.5 py-1.5">
      <button
        type="button"
        onClick={onToggle}
        className="flex flex-1 min-w-0 items-center gap-1.5 text-xs font-semibold text-fg-secondary hover:text-fg-primary transition-colors"
      >
        <ChevronRight
          className={cn(
            'h-3.5 w-3.5 shrink-0 text-fg-muted transition-transform duration-150 ease-out',
            open && 'rotate-90'
          )}
        />
        <span className="truncate">{title}</span>
        <span className="font-mono text-2xs font-normal text-fg-muted">{count}</span>
      </button>
      {actions && (
        <div className="flex items-center gap-0.5 shrink-0 opacity-80 group-hover:opacity-100">
          {actions}
        </div>
      )}
    </div>
  )
}

export function RepoSidebar() {
  const { t, fmt } = useI18n()
  const repoPath = useAppStore((s) => s.settings.activeRepoPath)
  const isIslands = useAppStore((s) => s.settings.layoutMode === 'islands')
  const activeView = useAppStore((s) => s.activeView)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const openReflog = useAppStore((s) => s.openReflog)
  const jumpToCommit = useAppStore((s) => s.jumpToCommit)
  const status = useAppStore((s) => s.status)
  const refs = useAppStore((s) => s.refs)
  const forgeTarget = useAppStore((s) => s.forgeTarget)
  const selectedStashRef = useAppStore((s) => s.selectedStashRef)
  const inspectStash = useAppStore((s) => s.inspectStash)
  const refreshActiveRepo = useAppStore((s) => s.refreshActiveRepo)
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const openConfirm = useAppStore((s) => s.openConfirm)
  const openCreateBranch = useAppStore((s) => s.openCreateBranch)
  const openRenameBranch = useAppStore((s) => s.openRenameBranch)
  const openCreateTag = useAppStore((s) => s.openCreateTag)
  const setStashModalOpen = useAppStore((s) => s.setStashModalOpen)
  const openStashBranch = useAppStore((s) => s.openStashBranch)
  const setRemotesModalOpen = useAppStore((s) => s.setRemotesModalOpen)
  const setAddWorktreeModalOpen = useAppStore((s) => s.setAddWorktreeModalOpen)
  const addRepository = useAppStore((s) => s.addRepository)
  const pushToast = useAppStore((s) => s.pushToast)

  const [sections, setSections] = useState({
    local: true,
    remote: true,
    tags: true,
    stashes: true,
    remotes: false,
    worktrees: false
  })

  const toggleSection = (key: keyof typeof sections) =>
    setSections((prev) => ({ ...prev, [key]: !prev[key] }))

  const doCheckout = async (target: string, isRemote = false) => {
    if (!repoPath) return
    const res = await window.gitDesktop.checkout(repoPath, target, isRemote)
    if (handleGitResult(res, fmt(t.toast.checkoutSuccess, { target }))) {
      await refreshActiveRepo(['status', 'refs', 'history'])
    }
  }

  const doMerge = async (source: string) => {
    if (!repoPath) return
    const res = await window.gitDesktop.merge(repoPath, source)
    if (handleGitResult(res, fmt(t.toast.mergeSuccess, { source }))) {
      await refreshActiveRepo(['status', 'refs', 'history'])
    } else {
      await refreshActiveRepo(['status'])
    }
  }

  const doRebase = async (targetRef: string) => {
    if (!repoPath) return
    const res = await window.gitDesktop.rebase(repoPath, targetRef)
    if (handleGitResult(res, fmt(t.toast.rebaseSuccess, { target: targetRef }))) {
      await refreshActiveRepo(['status', 'refs', 'history'])
    } else {
      await refreshActiveRepo(['status'])
    }
  }

  const doDeleteBranch = (branch: BranchInfo, force = false) => {
    if (!repoPath) return
    openConfirm({
      title: force ? t.modals.forceDeleteBranchTitle : t.modals.deleteBranchTitle,
      description: fmt(
        force ? t.modals.forceDeleteBranchDesc : t.modals.deleteBranchDesc,
        { name: branch.name }
      ),
      danger: force,
      onConfirm: async () => {
        const res = await window.gitDesktop.deleteBranch(repoPath, branch.name, force)
        if (handleGitResult(res, fmt(t.toast.branchDeleted, { name: branch.name }))) {
          await refreshActiveRepo(['refs', 'history'])
        } else if (!force && res.error?.code === 'BRANCH_NOT_MERGED') {
          doDeleteBranch(branch, true)
        }
      }
    })
  }

  const doDeleteRemoteBranch = (branch: BranchInfo) => {
    if (!repoPath) return
    const slashIdx = branch.name.indexOf('/')
    if (slashIdx <= 0) return
    const remoteName = branch.name.slice(0, slashIdx)
    const remoteBranch = branch.name.slice(slashIdx + 1)
    openConfirm({
      title: t.modals.deleteRemoteBranchTitle,
      description: fmt(t.modals.deleteRemoteBranchDesc, {
        remote: remoteName,
        branch: remoteBranch
      }),
      danger: true,
      onConfirm: async () => {
        const res = await window.gitDesktop.deleteRemoteBranch(repoPath, remoteName, remoteBranch)
        if (handleGitResult(res, fmt(t.toast.remoteBranchDeleted, { name: branch.name }))) {
          await refreshActiveRepo(['refs', 'history'])
        }
      }
    })
  }

  const doPushTag = async (tagName: string) => {
    if (!repoPath) return
    const res = await window.gitDesktop.pushTag(repoPath, tagName)
    handleGitResult(res, fmt(t.toast.tagPushed, { name: tagName }))
  }

  const doPushAllTags = async (remote?: string) => {
    if (!repoPath) return
    const res = await window.gitDesktop.pushAllTags(repoPath, remote)
    handleGitResult(res, t.toast.allTagsPushed)
  }

  const doDeleteTag = (tag: TagInfo) => {
    if (!repoPath) return
    openConfirm({
      title: `${t.context.deleteTag} ${tag.name}`,
      description: `${t.context.deleteTag}: ${tag.name}`,
      danger: true,
      onConfirm: async () => {
        const res = await window.gitDesktop.deleteTag(repoPath, tag.name)
        if (handleGitResult(res, fmt(t.toast.tagDeleted, { name: tag.name }))) {
          await refreshActiveRepo(['refs', 'history'])
        }
      }
    })
  }

  const doDeleteRemoteTag = (tag: TagInfo) => {
    if (!repoPath) return
    openConfirm({
      title: t.modals.deleteRemoteTagTitle,
      description: fmt(t.modals.deleteRemoteTagDesc, { name: tag.name }),
      danger: true,
      onConfirm: async () => {
        const res = await window.gitDesktop.deleteRemoteTag(repoPath, tag.name)
        handleGitResult(res, fmt(t.toast.remoteTagDeleted, { name: tag.name }))
      }
    })
  }

  const doStashAction = async (stash: StashEntry, action: 'apply' | 'pop' | 'drop') => {
    if (!repoPath) return
    if (action === 'drop') {
      openConfirm({
        title: t.modals.dropStashTitle,
        description: fmt(t.modals.dropStashDesc, { ref: stash.ref, message: stash.message }),
        danger: true,
        onConfirm: async () => {
          const res = await window.gitDesktop.stashDrop(repoPath, stash.ref)
          if (handleGitResult(res, fmt(t.toast.stashDropped, { ref: stash.ref }))) {
            if (selectedStashRef === stash.ref) setActiveView('changes')
            await refreshActiveRepo(['refs', 'stashes'])
          }
        }
      })
      return
    }
    const res =
      action === 'apply'
        ? await window.gitDesktop.stashApply(repoPath, stash.ref)
        : await window.gitDesktop.stashPop(repoPath, stash.ref)
    const msg =
      action === 'apply'
        ? fmt(t.toast.stashApplied, { ref: stash.ref })
        : fmt(t.toast.stashPopped, { ref: stash.ref })
    if (handleGitResult(res, msg)) {
      if (action === 'pop' && selectedStashRef === stash.ref) setActiveView('changes')
      await refreshActiveRepo(['status', 'refs', 'stashes'])
    }
  }

  const doClearAllStashes = () => {
    if (!repoPath || !refs?.stashes.length) return
    openConfirm({
      title: t.modals.clearStashTitle,
      description: fmt(t.modals.clearStashDesc, { count: refs.stashes.length }),
      danger: true,
      onConfirm: async () => {
        const res = await window.gitDesktop.stashClear(repoPath)
        if (handleGitResult(res, t.toast.stashCleared)) {
          if (activeView === 'stash') setActiveView('changes')
          await refreshActiveRepo(['refs', 'stashes'])
        }
      }
    })
  }

  const doFetchRemote = async (remote: RemoteInfo) => {
    if (!repoPath) return
    const res = await window.gitDesktop.fetch(repoPath, remote.name)
    if (handleGitResult(res, t.toast.fetchSuccess)) {
      await refreshActiveRepo(['status', 'refs', 'history'])
    }
  }

  const doRemoveWorktree = (wt: WorktreeInfo) => {
    if (!repoPath || wt.isMain) return
    openConfirm({
      title: t.modals.removeWorktreeTitle,
      description: fmt(t.modals.removeWorktreeDesc, { path: wt.path }),
      danger: true,
      onConfirm: async () => {
        const res = await window.gitDesktop.removeWorktree(repoPath, wt.path, false)
        if (handleGitResult(res, t.toast.worktreeRemoved)) {
          await refreshActiveRepo(['refs'])
        }
      }
    })
  }

  const copyText = async (text: string) => {
    await window.gitDesktop.copyToClipboard(text)
    pushToast({ kind: 'info', title: t.toast.copied })
  }

  const changesCount = status?.totalChanges ?? 0
  const hasRemote = (refs?.remotes.length ?? 0) > 0

  return (
    <nav
      className={cn(
        'flex h-full flex-col bg-bg-sidebar select-none',
        isIslands && 'island-card'
      )}
    >
      {/* Core workspace view switches */}
      <div className="p-2 space-y-0.5 border-b border-border-subtle">
        <button
          type="button"
          onClick={() => setActiveView('changes')}
          className={cn(
            'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
            activeView === 'changes'
              ? 'bg-bg-selected text-fg-primary'
              : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
          )}
        >
          <FileDiff className="h-3.5 w-3.5 shrink-0 text-accent" />
          <span className="truncate">{t.nav.changes}</span>
          {changesCount > 0 && (
            <span className="ml-auto rounded-full bg-accent-soft px-2 py-0.5 text-2xs font-semibold font-mono text-accent leading-none">
              {changesCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveView('history')}
          className={cn(
            'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
            activeView === 'history' || activeView === 'file-history'
              ? 'bg-bg-selected text-fg-primary'
              : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
          )}
        >
          <History className="h-3.5 w-3.5 shrink-0 text-fg-secondary" />
          <span className="truncate">{t.nav.history}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveView('files')}
          className={cn(
            'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
            activeView === 'files'
              ? 'bg-bg-selected text-fg-primary'
              : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
          )}
        >
          <FolderTree className="h-3.5 w-3.5 shrink-0 text-fg-secondary" />
          <span className="truncate">{t.nav.files}</span>
        </button>

        <button
          type="button"
          onClick={() => void openReflog()}
          className={cn(
            'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
            activeView === 'reflog'
              ? 'bg-bg-selected text-fg-primary'
              : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
          )}
        >
          <RotateCcw className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
          <span className="truncate">{t.nav.reflog}</span>
        </button>

        {forgeTarget && (
          <>
            <button
              type="button"
              onClick={() => setActiveView('prs')}
              className={cn(
                'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
                activeView === 'prs'
                  ? 'bg-bg-selected text-fg-primary'
                  : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
              )}
            >
              <GitPullRequest className="h-3.5 w-3.5 shrink-0 text-accent" />
              <span className="truncate">
                {forgeTarget.provider === 'gitlab' ? t.forge.mrTitle : t.nav.pullRequests}
              </span>
              <span className="ml-auto rounded bg-bg-surface px-1.5 py-0.5 text-[10px] font-normal text-fg-muted leading-none">
                {forgeTarget.provider === 'github'
                  ? 'GH'
                  : forgeTarget.provider === 'gitee'
                    ? 'GE'
                    : 'GL'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveView('issues')}
              className={cn(
                'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
                activeView === 'issues'
                  ? 'bg-bg-selected text-fg-primary'
                  : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
              )}
            >
              <CircleDot className="h-3.5 w-3.5 shrink-0 text-status-added" />
              <span className="truncate">{t.nav.issues}</span>
            </button>
          </>
        )}
      </div>

      {/* Collapsible Git reference tree */}
      <div className="flex-1 overflow-y-auto py-1.5 space-y-1.5">
        {/* Local Branches */}
        <div>
          <SectionHeader
            title={t.nav.localBranches}
            count={refs?.localBranches.length ?? 0}
            open={sections.local}
            onToggle={() => toggleSection('local')}
            actions={
              <AppTooltip content={t.toolbar.newBranch}>
                <button
                  type="button"
                  onClick={() => openCreateBranch()}
                  className="flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </AppTooltip>
            }
          />
          {sections.local && (
            <div className="ml-[16.5px] border-l border-border-default pl-2 pr-1.5 py-0.5 space-y-0.5">
              {(refs?.localBranches ?? []).map((b) => (
                <ContextMenu.Root key={b.fullName}>
                  <ContextMenu.Trigger asChild>
                    <button
                      type="button"
                      onDoubleClick={() => !b.current && void doCheckout(b.name)}
                      className={cn(
                        'group flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors text-left',
                        b.current
                          ? 'bg-bg-active text-fg-primary font-medium'
                          : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                      )}
                    >
                      {b.current ? (
                        <Check className="h-3 w-3 shrink-0 text-accent" />
                      ) : (
                        <GitBranch className="h-3 w-3 shrink-0 text-fg-muted" />
                      )}
                      <span className="truncate flex-1">{b.name}</span>
                      {(b.ahead > 0 || b.behind > 0) && (
                        <span className="shrink-0 font-mono text-[10px] text-fg-muted">
                          {b.ahead > 0 ? `↑${b.ahead}` : ''}
                          {b.ahead > 0 && b.behind > 0 ? ' ' : ''}
                          {b.behind > 0 ? `↓${b.behind}` : ''}
                        </span>
                      )}
                    </button>
                  </ContextMenu.Trigger>
                  <ContextMenu.Portal>
                    <ContextMenu.Content className="ui-context-anim z-50 min-w-[200px] rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs">
                      {!b.current && (
                        <ContextMenu.Item
                          onSelect={() => void doCheckout(b.name)}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                        >
                          <GitBranch className="h-3.5 w-3.5 text-accent" />
                          {t.context.checkoutBranch}
                        </ContextMenu.Item>
                      )}
                      <ContextMenu.Item
                        onSelect={() => void jumpToCommit(b.commitHash)}
                        className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                      >
                        <Crosshair className="h-3.5 w-3.5 text-fg-muted" />
                        {t.context.jumpToCommit}
                      </ContextMenu.Item>
                      <ContextMenu.Item
                        onSelect={() => openCreateBranch(b.name)}
                        className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                      >
                        <Plus className="h-3.5 w-3.5 text-fg-muted" />
                        {t.context.createBranchHere}
                      </ContextMenu.Item>
                      <ContextMenu.Item
                        onSelect={() => openRenameBranch(b.name)}
                        className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                      >
                        <Pencil className="h-3.5 w-3.5 text-fg-muted" />
                        {t.context.renameBranch}
                      </ContextMenu.Item>
                      {!b.current && (
                        <>
                          <ContextMenu.Separator className="my-1 h-px bg-border-subtle" />
                          <ContextMenu.Item
                            onSelect={() => void doMerge(b.name)}
                            className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                          >
                            <GitMerge className="h-3.5 w-3.5 text-fg-muted" />
                            {t.context.mergeIntoCurrent}
                          </ContextMenu.Item>
                          <ContextMenu.Item
                            onSelect={() => void doRebase(b.name)}
                            className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                          >
                            <GitPullRequestDraft className="h-3.5 w-3.5 text-fg-muted" />
                            {t.context.rebaseOnto}
                          </ContextMenu.Item>
                        </>
                      )}
                      <ContextMenu.Item
                        onSelect={() => void copyText(b.name)}
                        className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                      >
                        <Copy className="h-3.5 w-3.5 text-fg-muted" />
                        {t.context.copyBranchName}
                      </ContextMenu.Item>
                      {!b.current && (
                        <>
                          <ContextMenu.Separator className="my-1 h-px bg-border-subtle" />
                          <ContextMenu.Item
                            onSelect={() => doDeleteBranch(b, false)}
                            className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-status-deleted outline-none hover:bg-status-deletedBg"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            {t.context.deleteBranch}
                          </ContextMenu.Item>
                        </>
                      )}
                    </ContextMenu.Content>
                  </ContextMenu.Portal>
                </ContextMenu.Root>
              ))}
            </div>
          )}
        </div>

        {/* Remote Branches */}
        <div>
          <SectionHeader
            title={t.nav.remoteBranches}
            count={refs?.remoteBranches.length ?? 0}
            open={sections.remote}
            onToggle={() => toggleSection('remote')}
          />
          {sections.remote && (
            <div className="ml-[16.5px] border-l border-border-default pl-2 pr-1.5 py-0.5 space-y-0.5">
              {(refs?.remoteBranches ?? []).length === 0 ? (
                <div className="px-2 py-1 text-2xs text-fg-subtle">{t.nav.empty}</div>
              ) : (
                (refs?.remoteBranches ?? []).map((b) => (
                  <ContextMenu.Root key={b.fullName}>
                    <ContextMenu.Trigger asChild>
                      <button
                        type="button"
                        onDoubleClick={() => void doCheckout(b.name, true)}
                        className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs text-fg-secondary hover:bg-bg-hover hover:text-fg-primary text-left"
                      >
                        <Cloud className="h-3 w-3 shrink-0 text-fg-muted" />
                        <span className="truncate">{b.name}</span>
                      </button>
                    </ContextMenu.Trigger>
                    <ContextMenu.Portal>
                      <ContextMenu.Content className="ui-context-anim z-50 min-w-[200px] rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs">
                        <ContextMenu.Item
                          onSelect={() => void doCheckout(b.name, true)}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                        >
                          <GitBranch className="h-3.5 w-3.5 text-accent" />
                          {t.context.checkoutBranch}
                        </ContextMenu.Item>
                        <ContextMenu.Item
                          onSelect={() => void jumpToCommit(b.commitHash)}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                        >
                          <Crosshair className="h-3.5 w-3.5 text-fg-muted" />
                          {t.context.jumpToCommit}
                        </ContextMenu.Item>
                        <ContextMenu.Item
                          onSelect={() => void doMerge(b.name)}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                        >
                          <GitMerge className="h-3.5 w-3.5 text-fg-muted" />
                          {t.context.mergeIntoCurrent}
                        </ContextMenu.Item>
                        <ContextMenu.Item
                          onSelect={() => void doRebase(b.name)}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                        >
                          <GitPullRequestDraft className="h-3.5 w-3.5 text-fg-muted" />
                          {t.context.rebaseOnto}
                        </ContextMenu.Item>
                        <ContextMenu.Item
                          onSelect={() => void copyText(b.name)}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                        >
                          <Copy className="h-3.5 w-3.5 text-fg-muted" />
                          {t.context.copyBranchName}
                        </ContextMenu.Item>
                        <ContextMenu.Separator className="my-1 h-px bg-border-subtle" />
                        <ContextMenu.Item
                          onSelect={() => doDeleteRemoteBranch(b)}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-status-deleted outline-none hover:bg-status-deletedBg"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          {t.context.deleteRemoteBranch}
                        </ContextMenu.Item>
                      </ContextMenu.Content>
                    </ContextMenu.Portal>
                  </ContextMenu.Root>
                ))
              )}
            </div>
          )}
        </div>

        {/* Tags */}
        <div>
          <SectionHeader
            title={t.nav.tags}
            count={refs?.tags.length ?? 0}
            open={sections.tags}
            onToggle={() => toggleSection('tags')}
            actions={
              <>
                {hasRemote && (refs?.tags.length ?? 0) > 0 && (
                  <AppTooltip content={t.context.pushAllTags}>
                    <button
                      type="button"
                      onClick={() => void doPushAllTags()}
                      className="flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
                    >
                      <ArrowUpFromLine className="h-3.5 w-3.5" />
                    </button>
                  </AppTooltip>
                )}
                <AppTooltip content={t.modals.createTagTitle}>
                  <button
                    type="button"
                    onClick={() => openCreateTag('HEAD')}
                    className="flex h-5 w-5 items-center justify-center rounded text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </AppTooltip>
              </>
            }
          />
          {sections.tags && (
            <div className="ml-[16.5px] border-l border-border-default pl-2 pr-1.5 py-0.5 space-y-0.5">
              {(refs?.tags ?? []).length === 0 ? (
                <div className="px-2 py-1 text-2xs text-fg-subtle">{t.nav.empty}</div>
              ) : (
                (refs?.tags ?? []).map((tag) => (
                  <ContextMenu.Root key={tag.name}>
                    <ContextMenu.Trigger asChild>
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => void jumpToCommit(tag.targetHash)}
                        onKeyDown={(e) => e.key === 'Enter' && void jumpToCommit(tag.targetHash)}
                        title={tag.message ? `${tag.name}: ${tag.message}` : tag.name}
                        className="group flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs text-fg-secondary hover:bg-bg-hover hover:text-fg-primary text-left cursor-pointer"
                      >
                        <Tag className="h-3 w-3 shrink-0 text-status-modified" />
                        <span className="truncate flex-1">{tag.name}</span>
                        {hasRemote && (
                          <AppTooltip content={t.context.pushTag}>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                void doPushTag(tag.name)
                              }}
                              className="hidden group-hover:flex h-4 w-4 shrink-0 items-center justify-center rounded text-fg-muted hover:bg-bg-active hover:text-accent"
                            >
                              <ArrowUpFromLine className="h-3 w-3" />
                            </button>
                          </AppTooltip>
                        )}
                        <span className="font-mono text-[10px] text-fg-subtle">{tag.targetHash}</span>
                      </div>
                    </ContextMenu.Trigger>
                    <ContextMenu.Portal>
                      <ContextMenu.Content className="ui-context-anim z-50 min-w-[200px] rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs">
                        <ContextMenu.Item
                          onSelect={() => void jumpToCommit(tag.targetHash)}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                        >
                          <Crosshair className="h-3.5 w-3.5 text-accent" />
                          {t.context.jumpToCommit}
                        </ContextMenu.Item>
                        {hasRemote && (
                          <ContextMenu.Item
                            onSelect={() => void doPushTag(tag.name)}
                            className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                          >
                            <ArrowUpFromLine className="h-3.5 w-3.5 text-fg-muted" />
                            {t.context.pushTag}
                          </ContextMenu.Item>
                        )}
                        <ContextMenu.Item
                          onSelect={() => openCreateBranch(tag.name)}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                        >
                          <Plus className="h-3.5 w-3.5 text-fg-muted" />
                          {t.context.createBranchHere}
                        </ContextMenu.Item>
                        <ContextMenu.Item
                          onSelect={() => void doCheckout(tag.name)}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                        >
                          <GitCommitHorizontal className="h-3.5 w-3.5 text-fg-muted" />
                          {t.context.checkoutCommit}
                        </ContextMenu.Item>
                        <ContextMenu.Separator className="my-1 h-px bg-border-subtle" />
                        <ContextMenu.Item
                          onSelect={() => doDeleteTag(tag)}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-status-deleted outline-none hover:bg-status-deletedBg"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          {t.context.deleteTag}
                        </ContextMenu.Item>
                        {hasRemote && (
                          <ContextMenu.Item
                            onSelect={() => doDeleteRemoteTag(tag)}
                            className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-status-deleted outline-none hover:bg-status-deletedBg"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            {t.context.deleteRemoteTag}
                          </ContextMenu.Item>
                        )}
                      </ContextMenu.Content>
                    </ContextMenu.Portal>
                  </ContextMenu.Root>
                ))
              )}
            </div>
          )}
        </div>

        {/* Stashes */}
        <div>
          <SectionHeader
            title={t.nav.stashes}
            count={refs?.stashes.length ?? 0}
            open={sections.stashes}
            onToggle={() => toggleSection('stashes')}
            actions={
              <>
                {(refs?.stashes.length ?? 0) > 0 && (
                  <AppTooltip content={t.context.stashClearAll}>
                    <button
                      type="button"
                      onClick={doClearAllStashes}
                      className="flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-status-deletedBg hover:text-status-deleted"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </AppTooltip>
                )}
                <AppTooltip content={t.modals.stashTitle}>
                  <button
                    type="button"
                    onClick={() => setStashModalOpen(true)}
                    className="flex h-5 w-5 items-center justify-center rounded text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </AppTooltip>
              </>
            }
          />
          {sections.stashes && (
            <div className="ml-[16.5px] border-l border-border-default pl-2 pr-1.5 py-0.5 space-y-0.5">
              {(refs?.stashes ?? []).length === 0 ? (
                <div className="px-2 py-1 text-2xs text-fg-subtle">{t.nav.empty}</div>
              ) : (
                (refs?.stashes ?? []).map((st) => {
                  const active = activeView === 'stash' && selectedStashRef === st.ref
                  return (
                    <ContextMenu.Root key={st.ref}>
                      <ContextMenu.Trigger asChild>
                        <button
                          type="button"
                          onClick={() => void inspectStash(st.ref)}
                          className={cn(
                            'flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs text-left transition-colors',
                            active
                              ? 'bg-bg-selected text-fg-primary'
                              : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                          )}
                        >
                          <Archive className="h-3 w-3 shrink-0 text-fg-muted" />
                          <span className="truncate flex-1" title={st.message}>
                            {st.message || st.ref}
                          </span>
                        </button>
                      </ContextMenu.Trigger>
                      <ContextMenu.Portal>
                        <ContextMenu.Content className="ui-context-anim z-50 min-w-[200px] rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs">
                          <ContextMenu.Item
                            onSelect={() => void inspectStash(st.ref)}
                            className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                          >
                            <FileDiff className="h-3.5 w-3.5 text-accent" />
                            {t.context.stashView}
                          </ContextMenu.Item>
                          <ContextMenu.Item
                            onSelect={() => void doStashAction(st, 'apply')}
                            className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                          >
                            <Play className="h-3.5 w-3.5 text-fg-muted" />
                            {t.context.stashApply}
                          </ContextMenu.Item>
                          <ContextMenu.Item
                            onSelect={() => void doStashAction(st, 'pop')}
                            className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                          >
                            <Archive className="h-3.5 w-3.5 text-fg-muted" />
                            {t.context.stashPop}
                          </ContextMenu.Item>
                          <ContextMenu.Item
                            onSelect={() => openStashBranch(st.ref)}
                            className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                          >
                            <GitBranch className="h-3.5 w-3.5 text-status-added" />
                            {t.context.stashBranch}
                          </ContextMenu.Item>
                          <ContextMenu.Separator className="my-1 h-px bg-border-subtle" />
                          <ContextMenu.Item
                            onSelect={() => void doStashAction(st, 'drop')}
                            className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-status-deleted outline-none hover:bg-status-deletedBg"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            {t.context.stashDrop}
                          </ContextMenu.Item>
                        </ContextMenu.Content>
                      </ContextMenu.Portal>
                    </ContextMenu.Root>
                  )
                })
              )}
            </div>
          )}
        </div>

        {/* Remotes */}
        <div>
          <SectionHeader
            title={t.nav.remotes}
            count={refs?.remoteDetails.length ?? 0}
            open={sections.remotes}
            onToggle={() => toggleSection('remotes')}
            actions={
              <AppTooltip content={t.context.manageRemotes}>
                <button
                  type="button"
                  onClick={() => setRemotesModalOpen(true)}
                  className="flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                </button>
              </AppTooltip>
            }
          />
          {sections.remotes && (
            <div className="ml-[16.5px] border-l border-border-default pl-2 pr-1.5 py-0.5 space-y-0.5">
              {(refs?.remoteDetails ?? []).length === 0 ? (
                <div className="px-2 py-1 text-2xs text-fg-subtle">{t.nav.empty}</div>
              ) : (
                (refs?.remoteDetails ?? []).map((rm) => (
                  <ContextMenu.Root key={rm.name}>
                    <ContextMenu.Trigger asChild>
                      <button
                        type="button"
                        onClick={() => setRemotesModalOpen(true)}
                        title={rm.fetchUrl}
                        className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs text-fg-secondary hover:bg-bg-hover hover:text-fg-primary text-left"
                      >
                        <Globe className="h-3 w-3 shrink-0 text-status-renamed" />
                        <span className="truncate font-medium">{rm.name}</span>
                        <span className="truncate text-[10px] text-fg-subtle flex-1">
                          {rm.fetchUrl}
                        </span>
                      </button>
                    </ContextMenu.Trigger>
                    <ContextMenu.Portal>
                      <ContextMenu.Content className="ui-context-anim z-50 min-w-[190px] rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs">
                        <ContextMenu.Item
                          onSelect={() => void doFetchRemote(rm)}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                        >
                          <Download className="h-3.5 w-3.5 text-accent" />
                          {t.context.fetchRemote}
                        </ContextMenu.Item>
                        <ContextMenu.Item
                          onSelect={() => void doPushAllTags(rm.name)}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                        >
                          <ArrowUpFromLine className="h-3.5 w-3.5 text-fg-muted" />
                          {t.context.pushAllTags}
                        </ContextMenu.Item>
                        <ContextMenu.Item
                          onSelect={() => setRemotesModalOpen(true)}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                        >
                          <Settings2 className="h-3.5 w-3.5 text-fg-muted" />
                          {t.context.manageRemotes}
                        </ContextMenu.Item>
                      </ContextMenu.Content>
                    </ContextMenu.Portal>
                  </ContextMenu.Root>
                ))
              )}
            </div>
          )}
        </div>

        {/* Worktrees */}
        <div>
          <SectionHeader
            title={t.nav.worktrees}
            count={refs?.worktrees.length ?? 0}
            open={sections.worktrees}
            onToggle={() => toggleSection('worktrees')}
            actions={
              <AppTooltip content={t.modals.addWorktreeTitle}>
                <button
                  type="button"
                  onClick={() => setAddWorktreeModalOpen(true)}
                  className="flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </AppTooltip>
            }
          />
          {sections.worktrees && (
            <div className="ml-[16.5px] border-l border-border-default pl-2 pr-1.5 py-0.5 space-y-0.5">
              {(refs?.worktrees ?? []).length === 0 ? (
                <div className="px-2 py-1 text-2xs text-fg-subtle">{t.nav.empty}</div>
              ) : (
                (refs?.worktrees ?? []).map((wt) => {
                  const folderName = splitFilePath(wt.path).name || wt.path
                  const isCurrent =
                    repoPath && wt.path.toLowerCase() === repoPath.toLowerCase()
                  return (
                    <ContextMenu.Root key={wt.path}>
                      <ContextMenu.Trigger asChild>
                        <button
                          type="button"
                          onClick={() => !isCurrent && void addRepository(wt.path)}
                          title={wt.path}
                          className={cn(
                            'flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs text-left transition-colors',
                            isCurrent
                              ? 'bg-bg-active text-fg-primary font-medium'
                              : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                          )}
                        >
                          <FolderTree className="h-3 w-3 shrink-0 text-fg-muted" />
                          <span className="truncate flex-1">{folderName}</span>
                          {wt.branch && (
                            <span className="shrink-0 font-mono text-[10px] text-fg-subtle">
                              {wt.branch}
                            </span>
                          )}
                        </button>
                      </ContextMenu.Trigger>
                      <ContextMenu.Portal>
                        <ContextMenu.Content className="ui-context-anim z-50 min-w-[190px] rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs">
                          {!isCurrent && (
                            <ContextMenu.Item
                              onSelect={() => void addRepository(wt.path)}
                              className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                            >
                              <FolderTree className="h-3.5 w-3.5 text-accent" />
                              {t.context.openWorktree}
                            </ContextMenu.Item>
                          )}
                          <ContextMenu.Item
                            onSelect={() => void window.gitDesktop.showInExplorer(wt.path)}
                            className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                          >
                            <FolderOpen className="h-3.5 w-3.5 text-fg-muted" />
                            {t.toolbar.showInExplorer}
                          </ContextMenu.Item>
                          <ContextMenu.Item
                            onSelect={() => void window.gitDesktop.openInTerminal(wt.path)}
                            className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                          >
                            <Terminal className="h-3.5 w-3.5 text-fg-muted" />
                            {t.toolbar.openTerminal}
                          </ContextMenu.Item>
                          {!wt.isMain && (
                            <>
                              <ContextMenu.Separator className="my-1 h-px bg-border-subtle" />
                              <ContextMenu.Item
                                onSelect={() => doRemoveWorktree(wt)}
                                className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-status-deleted outline-none hover:bg-status-deletedBg"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                {t.context.removeWorktree}
                              </ContextMenu.Item>
                            </>
                          )}
                        </ContextMenu.Content>
                      </ContextMenu.Portal>
                    </ContextMenu.Root>
                  )
                })
              )}
            </div>
          )}
        </div>
      </div>
    </nav>
  )
}
