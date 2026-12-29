import { useEffect, useState } from 'react'
import { useAiAssistantStore } from '@renderer/stores/aiAssistantStore'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import {
  Archive,
  ArrowDownToLine,
  ArrowUpFromLine,
  Bot,
  Check,
  ChevronDown,
  Command,
  Copy,
  FolderOpen,
  GitBranch,
  GitMerge,
  Globe,
  Minus,
  Monitor,
  Moon,
  RefreshCw,
  Settings,
  Square,
  Sun,
  Terminal,
  Download,
  Undo2,
  X
} from 'lucide-react'
import { DEFAULT_SETTINGS, type PullStrategy } from '@shared/settings-types'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { confirmForcePush, getForcePushLease } from '@renderer/utils/gitActions'
import { AppTooltip } from '@renderer/components/ui/primitives'
import { ClearGitMark } from '@renderer/components/ui/BrandLogo'
import { cn } from '@renderer/utils/cn'
import { BranchProtectionLock } from './BranchProtection'

const MAC_TRAFFIC_LIGHT_SAFE_INSET = 82
const DEFAULT_TOOLBAR_PADDING_LEFT = 12

export function TopToolbar({ protectedBranches }: { protectedBranches?: ReadonlySet<string> }) {
  const { t, fmt, locale } = useI18n()
  const settings = useAppStore((s) => s.settings)
  const repoPath = settings.activeRepoPath
  const repoSummaries = useAppStore((s) => s.repoSummaries)
  const status = useAppStore((s) => s.status)
  const refs = useAppStore((s) => s.refs)
  const taskStatus = useAppStore((s) => s.taskStatus)
  const updateState = useAppStore((s) => s.updateState)
  const hasUpdate =
    updateState?.status === 'available' || updateState?.status === 'downloaded'

  const setTheme = useAppStore((s) => s.setTheme)
  const setLocale = useAppStore((s) => s.setLocale)
  const refreshActiveRepo = useAppStore((s) => s.refreshActiveRepo)
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const openCreateBranch = useAppStore((s) => s.openCreateBranch)
  const setMergeModalOpen = useAppStore((s) => s.setMergeModalOpen)
  const setStashModalOpen = useAppStore((s) => s.setStashModalOpen)
  const setDiscardModalOpen = useAppStore((s) => s.setDiscardModalOpen)
  const setSettingsModalOpen = useAppStore((s) => s.setSettingsModalOpen)
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen)
  const toggleBottomDrawer = useAppStore((s) => s.toggleBottomDrawer)
  const assistantOpen = useAppStore((s) => s.assistantOpen)
  const pendingAcp = useAiAssistantStore((s) => Object.values(s.chats).some((chat) => chat.pendingPermissions.length > 0))
  const setAssistantOpen = useAppStore((s) => s.setAssistantOpen)

  const currentRepo = repoSummaries.find((r) => r.path === repoPath)
  const busy = (taskStatus?.activeWriteTasks ?? 0) > 0
  const hasRemote = (refs?.remotes.length ?? 0) > 0
  /** 有写操作执行时按钮会被禁用，悬停提示里说明原因与正在执行的任务。 */
  const actionTitle = (label: string) =>
    busy
      ? taskStatus?.currentLabel
        ? fmt(t.toolbar.busyHint, { action: label, task: taskStatus.currentLabel })
        : fmt(t.toolbar.busyHintNoTask, { action: label })
      : label

  const doCheckout = async (name: string) => {
    if (!repoPath) return
    const res = await window.gitDesktop.checkout(repoPath, name, false)
    if (handleGitResult(res, fmt(t.toast.checkoutSuccess, { target: name }))) {
      await refreshActiveRepo(['status', 'refs', 'history'])
    }
  }

  const doFetch = async () => {
    if (!repoPath) return
    const res = await window.gitDesktop.fetch(repoPath)
    if (handleGitResult(res, t.toast.fetchSuccess)) {
      await refreshActiveRepo(['status', 'refs', 'history'])
    }
  }

  const doPull = async (overrideStrategy?: PullStrategy) => {
    if (!repoPath) return
    const res = await window.gitDesktop.pull(
      repoPath,
      overrideStrategy ? { strategy: overrideStrategy } : undefined
    )
    if (handleGitResult(res, t.toast.pullSuccess)) {
      await refreshActiveRepo(['status', 'refs', 'history'])
    } else {
      await refreshActiveRepo(['status'])
    }
  }

  const lease = getForcePushLease(status, refs)
  const doPush = async (forceWithLease = false) => {
    if (!repoPath) return
    const execute = async () => {
      const res = await window.gitDesktop.push(repoPath, { forceWithLease, setUpstream: true, lease })
      if (handleGitResult(res, t.toast.pushSuccess)) {
        await refreshActiveRepo(['status', 'refs', 'history'])
      }
    }
    if (forceWithLease) {
      if (lease) confirmForcePush(lease, execute)
      return
    }
    await execute()
  }

  const actionBtnCls =
    'app-no-drag ui-press inline-flex h-7 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md px-2 text-xs font-medium text-fg-secondary hover:bg-bg-hover hover:text-fg-primary disabled:opacity-40 disabled:cursor-default disabled:hover:bg-transparent disabled:hover:text-fg-secondary'

  const [isMaximized, setIsMaximized] = useState(false)
  const [isFullScreen, setIsFullScreen] = useState(false)
  const isMac = window.gitDesktop.platform === 'darwin'
  const showCustomWindowControls = !isMac

  useEffect(() => {
    if (!showCustomWindowControls) return
    void window.gitDesktop.windowIsMaximized().then(setIsMaximized)
    return window.gitDesktop.onWindowMaximizedChange(setIsMaximized)
  }, [showCustomWindowControls])

  useEffect(() => {
    if (!isMac) return
    if (typeof window.gitDesktop.windowIsFullScreen === 'function') {
      void window.gitDesktop.windowIsFullScreen().then(setIsFullScreen)
    }
    if (typeof window.gitDesktop.onWindowFullScreenChange === 'function') {
      return window.gitDesktop.onWindowFullScreenChange(setIsFullScreen)
    }
    return undefined
  }, [isMac])

  const rawZoom = Number(settings.zoomFactor)
  const zoomFactor = Number.isFinite(rawZoom) ? Math.min(1.3, Math.max(0.8, rawZoom)) : 1
  const macLeftPadding =
    isMac && !isFullScreen
      ? Math.max(
          DEFAULT_TOOLBAR_PADDING_LEFT,
          Math.ceil(MAC_TRAFFIC_LIGHT_SAFE_INSET / zoomFactor)
        )
      : undefined

  const isIslands = settings.layoutMode === 'islands'
  const toolbar = settings.toolbarItems ?? DEFAULT_SETTINGS.toolbarItems
  const hasWorkflowPrimary = toolbar.newBranch || toolbar.merge || toolbar.stash
  const showWorkflowGroup = hasWorkflowPrimary || toolbar.discard
  const discardableCount =
    (status?.unstaged.length ?? 0) + (status?.untracked.length ?? 0)
  const discardTitle = busy
    ? actionTitle(t.toolbar.discard)
    : discardableCount === 0
      ? t.toolbar.discardEmptyHint
      : fmt(t.toolbar.discardWithCount, { count: discardableCount })
  const remoteActionTitle = (label: string) =>
    !busy && !hasRemote ? t.modals.noRemotesHint : actionTitle(label)
  const showForcePush = toolbar.moreActions !== false
  const showPushGroup = toolbar.push || showForcePush
  const showSyncGroup = toolbar.fetch || toolbar.pull || showPushGroup
  const showRepoUtilityGroup = Boolean(
    repoPath && (toolbar.refresh || toolbar.terminal || toolbar.explorer)
  )

  return (
    <header
      style={macLeftPadding !== undefined ? { paddingLeft: `${macLeftPadding}px` } : undefined}
      className={cn(
        'app-drag flex h-[44px] shrink-0 items-center select-none',
        macLeftPadding === undefined && 'pl-3',
        showCustomWindowControls ? 'pr-0' : 'pr-3',
        isIslands ? 'bg-transparent' : 'border-b border-border-subtle bg-bg-app'
      )}
    >
      {/* Left: App icon, repo title & current branch switcher */}
      <div className="app-no-drag flex items-center gap-2 min-w-0 overflow-hidden">
        <span
          title={t.app.name}
          className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[6px] bg-accent-solid text-accent-fg shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] ring-1 ring-inset ring-black/10"
        >
          <ClearGitMark className="h-[14px] w-[14px]" />
        </span>
        {currentRepo ? (
          <>
            <span className="ml-0.5 min-w-0 shrink-[99] text-xs font-semibold text-fg-primary truncate max-w-[160px]">
              {currentRepo.name}
            </span>
            <span className="shrink-0 text-fg-subtle">/</span>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  className="inline-flex h-7 min-w-0 items-center gap-1.5 rounded-md border border-border-subtle bg-bg-surface px-2 text-xs font-medium text-fg-primary hover:border-border-default hover:bg-bg-hover transition-colors max-w-[200px]"
                >
                  <GitBranch className="h-3.5 w-3.5 shrink-0 text-accent" />
                  <span className="truncate">
                    {status?.detached
                      ? `${t.toolbar.detachedHead} (${status.headOid?.slice(0, 7) ?? ''})`
                      : status?.branch || '-'}
                  </span>
                  <ChevronDown className="h-3 w-3 shrink-0 text-fg-muted" />
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  align="start"
                  sideOffset={6}
                  className="ui-popover-anim z-50 flex min-w-[220px] max-h-[320px] flex-col rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs"
                >
                  <DropdownMenu.Label className="shrink-0 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
                    {t.nav.localBranches}
                  </DropdownMenu.Label>
                  <DropdownMenu.Group className="min-h-0 overflow-y-auto overscroll-contain">
                    {(refs?.localBranches ?? []).map((b) => (
                      <DropdownMenu.Item
                        key={b.fullName}
                        textValue={b.name}
                        onSelect={() => !b.current && void doCheckout(b.name)}
                        className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                      >
                        <Check
                          className={cn(
                            'h-3.5 w-3.5 shrink-0',
                            b.current ? 'text-accent opacity-100' : 'opacity-0'
                          )}
                        />
                        <span className="truncate flex-1">{b.name}</span>
                        {b.upstream && b.upstreamRef && protectedBranches?.has(b.upstreamRef) && (
                          <BranchProtectionLock
                            description={fmt(t.nav.tracksProtectedBranch, { branch: b.upstream })}
                          />
                        )}
                        {(b.ahead > 0 || b.behind > 0) && (
                          <span className="font-mono text-[10px] text-fg-muted">
                            {b.ahead > 0 ? `↑${b.ahead}` : ''}
                            {b.behind > 0 ? ` ↓${b.behind}` : ''}
                          </span>
                        )}
                      </DropdownMenu.Item>
                    ))}
                  </DropdownMenu.Group>
                  <DropdownMenu.Separator className="my-1 h-px shrink-0 bg-border-subtle" />
                  <DropdownMenu.Item
                    onSelect={() => openCreateBranch()}
                    className="flex shrink-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-accent outline-none hover:bg-bg-hover"
                  >
                    <GitBranch className="h-3.5 w-3.5" />
                    {t.toolbar.newBranch}...
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </>
        ) : (
          <span className="text-[13px] font-semibold tracking-[-0.025em] text-fg-primary">
            {t.app.name}
          </span>
        )}
      </div>

      {/* Left explicit drag spacer (forces Chromium to recompute hit-test rect on resize/toolbar changes) */}
      <div className="app-drag h-full flex-1 min-w-[12px]" />

      {/* Center: Semantic grouped primary Git actions */}
      {repoPath && (showWorkflowGroup || showSyncGroup) && (
        <div className="app-no-drag flex items-center gap-1 shrink-0">
          {/* Workflow group */}
          {showWorkflowGroup && (
            <div className="flex items-center gap-0.5 rounded-lg bg-bg-sidebar/70 px-1 py-0.5 border border-border-subtle">
              {toolbar.newBranch && (
                <button
                  type="button"
                  disabled={busy}
                  title={actionTitle(t.toolbar.newBranch)}
                  onClick={() => openCreateBranch()}
                  className={actionBtnCls}
                >
                  <GitBranch className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden min-[1360px]:inline">{t.toolbar.newBranch}</span>
                </button>
              )}
              {toolbar.merge && (
                <button
                  type="button"
                  disabled={busy}
                  title={actionTitle(t.toolbar.merge)}
                  onClick={() => setMergeModalOpen(true)}
                  className={actionBtnCls}
                >
                  <GitMerge className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden min-[1360px]:inline">{t.toolbar.merge}</span>
                </button>
              )}
              {toolbar.stash && (
                <button
                  type="button"
                  disabled={busy}
                  title={actionTitle(t.toolbar.stash)}
                  onClick={() => setStashModalOpen(true)}
                  className={actionBtnCls}
                >
                  <Archive className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden min-[1360px]:inline">{t.toolbar.stash}</span>
                </button>
              )}
              {hasWorkflowPrimary && toolbar.discard && (
                <div className="mx-0.5 h-3.5 w-px bg-border-subtle shrink-0" />
              )}
              {toolbar.discard && (
                <button
                  type="button"
                  disabled={busy || discardableCount === 0}
                  aria-label={t.toolbar.discard}
                  title={discardTitle}
                  onClick={() => setDiscardModalOpen(true)}
                  className={cn(actionBtnCls, 'hover:enabled:text-status-deleted')}
                >
                  <Undo2 className="h-3.5 w-3.5 shrink-0" />
                  <span data-tooltip-label className="hidden min-[1360px]:inline">{t.toolbar.discard}</span>
                </button>
              )}
            </div>
          )}

          {showWorkflowGroup && showSyncGroup && (
            <div className="mx-1 h-4 w-px bg-border-subtle shrink-0" />
          )}

          {/* Remote sync group */}
          {showSyncGroup && (
            <div
              className={cn(
                'flex items-center gap-0.5 rounded-lg border border-border-subtle bg-bg-sidebar/70',
                showForcePush ? 'h-[34px] pl-1' : 'px-1 py-0.5'
              )}
            >
              {toolbar.fetch && (
                <button
                  type="button"
                  disabled={busy || !hasRemote}
                  title={actionTitle(t.toolbar.fetch)}
                  onClick={() => void doFetch()}
                  className={actionBtnCls}
                >
                  <Download className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden min-[1360px]:inline">{t.toolbar.fetch}</span>
                </button>
              )}
              {toolbar.pull && (
                <button
                  type="button"
                  disabled={busy || !hasRemote}
                  aria-label={t.toolbar.pull}
                  title={remoteActionTitle(t.toolbar.pull)}
                  onClick={() => void doPull()}
                  className={actionBtnCls}
                >
                  <ArrowDownToLine className="h-3.5 w-3.5 shrink-0" />
                  <span data-tooltip-label className="hidden min-[1360px]:inline">{t.toolbar.pull}</span>
                  {(status?.behind ?? 0) > 0 && (
                    <span className="rounded bg-status-modifiedBg px-1 text-[10px] font-mono font-semibold text-status-modified">
                      ↓{status?.behind}
                    </span>
                  )}
                </button>
              )}
              {showPushGroup && (
                <div className={cn('flex shrink-0 items-center', showForcePush && 'self-stretch')}>
                  {toolbar.push && (
                    <button
                      type="button"
                      disabled={busy || !hasRemote}
                      aria-label={t.toolbar.push}
                      title={remoteActionTitle(t.toolbar.push)}
                      onClick={() => void doPush(false)}
                      className={cn(actionBtnCls, showForcePush && 'rounded-r-none')}
                    >
                      <ArrowUpFromLine className="h-3.5 w-3.5 shrink-0" />
                      <span data-tooltip-label className="hidden min-[1360px]:inline">{t.toolbar.push}</span>
                      {(status?.ahead ?? 0) > 0 && (
                        <span className="rounded bg-accent-soft px-1 text-[10px] font-mono font-semibold text-accent">
                          ↑{status?.ahead}
                        </span>
                      )}
                    </button>
                  )}
                  {toolbar.push && showForcePush && (
                    <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border-subtle" />
                  )}
                  {showForcePush && (
                    <DropdownMenu.Root>
                      <DropdownMenu.Trigger asChild>
                        <button
                          type="button"
                          disabled={busy || !hasRemote}
                          aria-label={t.toolbar.moreActions}
                          title={actionTitle(t.toolbar.moreActions)}
                          className={cn(
                            actionBtnCls,
                            'h-auto self-stretch justify-center rounded-r-[7px] text-fg-muted',
                            toolbar.push && 'w-6 rounded-l-none px-0',
                            'data-[state=open]:bg-bg-hover data-[state=open]:text-fg-primary'
                          )}
                        >
                          {!toolbar.push && <ArrowUpFromLine className="h-3.5 w-3.5 shrink-0" />}
                          <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                        </button>
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Portal>
                        <DropdownMenu.Content
                          align="end"
                          sideOffset={6}
                          className="ui-popover-anim z-50 rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs"
                        >
                          <DropdownMenu.Item
                            disabled={busy || !hasRemote}
                            onSelect={() => void doPull('ff-only')}
                            className="flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-2.5 py-1.5 text-fg-primary outline-none data-[highlighted]:bg-bg-hover data-[disabled]:opacity-40"
                          >
                            <ArrowDownToLine className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                            {t.toolbar.pullFfOnly}
                          </DropdownMenu.Item>
                          <DropdownMenu.Item
                            disabled={busy || !hasRemote}
                            onSelect={() => void doPull('rebase')}
                            className="flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-2.5 py-1.5 text-fg-primary outline-none data-[highlighted]:bg-bg-hover data-[disabled]:opacity-40"
                          >
                            <ArrowDownToLine className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                            {t.toolbar.pullRebase}
                          </DropdownMenu.Item>
                          <DropdownMenu.Item
                            disabled={busy || !hasRemote}
                            onSelect={() => void doPull('merge')}
                            className="flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-2.5 py-1.5 text-fg-primary outline-none data-[highlighted]:bg-bg-hover data-[disabled]:opacity-40"
                          >
                            <ArrowDownToLine className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                            {t.toolbar.pullMerge}
                          </DropdownMenu.Item>
                          <DropdownMenu.Separator className="my-1 h-px bg-border-subtle" />
                          <DropdownMenu.Item
                            disabled={busy || !lease}
                            title={!lease ? t.modals.forcePushUnavailable : undefined}
                            onSelect={() => void doPush(true)}
                            className="flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-2.5 py-1.5 text-status-deleted outline-none data-[highlighted]:bg-status-deletedBg data-[disabled]:opacity-40"
                          >
                            <ArrowUpFromLine className="h-3.5 w-3.5 shrink-0" />
                            {t.toolbar.forcePush}
                          </DropdownMenu.Item>
                        </DropdownMenu.Content>
                      </DropdownMenu.Portal>
                    </DropdownMenu.Root>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Right explicit drag spacer */}
      <div className="app-drag h-full flex-1 min-w-[12px]" />

      {/* Right: Utility tools */}
      <div className="app-no-drag flex items-center gap-1 shrink-0">
        {showRepoUtilityGroup && repoPath && (
          <>
            {toolbar.refresh && (
              <AppTooltip content={t.toolbar.refresh}>
                <button
                  type="button"
                  onClick={() => void refreshActiveRepo(['status', 'refs', 'history'])}
                  className="flex h-7 w-7 items-center justify-center rounded-md text-fg-secondary hover:bg-bg-hover hover:text-fg-primary"
                >
                  <RefreshCw className={cn('h-3.5 w-3.5', busy && 'animate-spin')} />
                </button>
              </AppTooltip>
            )}
            {toolbar.terminal && (
              <AppTooltip content={`${t.statusbar.integratedTerminal} (Ctrl+\`)`}>
                <button
                  type="button"
                  onClick={() => toggleBottomDrawer('terminal')}
                  className="flex h-7 w-7 items-center justify-center rounded-md text-fg-secondary hover:bg-bg-hover hover:text-fg-primary"
                >
                  <Terminal className="h-3.5 w-3.5" />
                </button>
              </AppTooltip>
            )}
            {settings.ai?.enabled && (
              <AppTooltip content={pendingAcp ? t.ai.acpPending : `${t.ai.assistantTitle} (Ctrl+Shift+A)`}>
                <button
                  type="button"
                  aria-label={pendingAcp ? t.ai.acpPending : t.ai.assistantTitle}
                  onClick={() => setAssistantOpen(!assistantOpen)}
                  className={cn(
                    'relative flex h-7 w-7 items-center justify-center rounded-md hover:bg-bg-hover hover:text-fg-primary',
                    assistantOpen ? 'bg-bg-selected text-accent' : 'text-fg-secondary'
                  )}
                >
                  <Bot className="h-3.5 w-3.5" />
                  {pendingAcp && <span className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-status-modified" aria-hidden="true" />}
                </button>
              </AppTooltip>
            )}
            {toolbar.explorer && (
              <AppTooltip content={t.toolbar.showInExplorer}>
                <button
                  type="button"
                  onClick={() => void window.gitDesktop.showInExplorer(repoPath)}
                  className="flex h-7 w-7 items-center justify-center rounded-md text-fg-secondary hover:bg-bg-hover hover:text-fg-primary"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                </button>
              </AppTooltip>
            )}
            <div className="mx-0.5 h-4 w-px bg-border-subtle" />
          </>
        )}

        {toolbar.theme && (
          <AppTooltip
            content={`${t.toolbar.toggleTheme} · ${
              settings.theme === 'dark'
                ? t.toolbar.themeDark
                : settings.theme === 'light'
                  ? t.toolbar.themeLight
                  : t.toolbar.themeSystem
            }`}
          >
            <button
              type="button"
              onClick={() => {
                const nextTheme =
                  settings.theme === 'dark'
                    ? 'light'
                    : settings.theme === 'light'
                      ? 'system'
                      : 'dark'
                void setTheme(nextTheme)
              }}
              className="flex h-7 w-7 items-center justify-center rounded-md text-fg-secondary hover:bg-bg-hover hover:text-fg-primary"
            >
              {settings.theme === 'dark' ? (
                <Moon className="h-3.5 w-3.5" />
              ) : settings.theme === 'light' ? (
                <Sun className="h-3.5 w-3.5" />
              ) : (
                <Monitor className="h-3.5 w-3.5 text-accent" />
              )}
            </button>
          </AppTooltip>
        )}

        {toolbar.language && (
          <AppTooltip content={t.toolbar.toggleLanguage}>
            <button
              type="button"
              onClick={() => void setLocale(locale === 'zh-CN' ? 'en-US' : 'zh-CN')}
              className="inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-fg-secondary hover:bg-bg-hover hover:text-fg-primary"
            >
              <Globe className="h-3.5 w-3.5" />
              <span>{locale === 'zh-CN' ? '中' : 'EN'}</span>
            </button>
          </AppTooltip>
        )}

        <AppTooltip
          content={
            hasUpdate
              ? `${t.toolbar.settings} · ${t.settings.updateAvailableBadge}`
              : `${t.toolbar.settings} (Ctrl+,)`
          }
        >
          <button
            type="button"
            onClick={() => setSettingsModalOpen(true, hasUpdate ? 'about' : undefined)}
            className="relative flex h-7 w-7 items-center justify-center rounded-md text-fg-secondary hover:bg-bg-hover hover:text-fg-primary"
          >
            <Settings className="h-3.5 w-3.5" />
            {hasUpdate && (
              <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-accent ring-2 ring-bg-app" />
            )}
          </button>
        </AppTooltip>

        {toolbar.commandPalette && (
          <AppTooltip content={`${t.toolbar.commandPalette} (Ctrl+K)`}>
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              className="ml-0.5 inline-flex h-7 shrink-0 whitespace-nowrap items-center gap-1.5 rounded-md border border-border-subtle bg-bg-surface px-2 text-2xs text-fg-secondary hover:border-border-default hover:text-fg-primary"
            >
              <Command className="h-3 w-3 shrink-0" />
              <span className="hidden min-[1120px]:inline font-mono text-[10px]">Ctrl+K</span>
            </button>
          </AppTooltip>
        )}

        {showCustomWindowControls && (
          <div className="mx-1 h-4 w-px bg-border-subtle" />
        )}

        {showCustomWindowControls && (
          <div className="flex h-[44px] items-stretch">
            <button
              type="button"
              aria-label="Minimize"
              onClick={() => void window.gitDesktop.windowMinimize()}
              className="flex w-[44px] items-center justify-center text-fg-secondary transition-colors duration-150 hover:bg-black/10 dark:hover:bg-white/10 hover:text-fg-primary active:bg-black/15 dark:active:bg-white/15"
            >
              <Minus className="h-3.5 w-3.5 stroke-[1.75]" />
            </button>
            <button
              type="button"
              aria-label={isMaximized ? 'Restore' : 'Maximize'}
              onClick={() => void window.gitDesktop.windowToggleMaximize()}
              className="flex w-[44px] items-center justify-center text-fg-secondary transition-colors duration-150 hover:bg-black/10 dark:hover:bg-white/10 hover:text-fg-primary active:bg-black/15 dark:active:bg-white/15"
            >
              {isMaximized ? (
                <Copy className="h-3 w-3 stroke-[1.75] scale-x-[-1]" />
              ) : (
                <Square className="h-3 w-3 stroke-[1.75]" />
              )}
            </button>
            <button
              type="button"
              aria-label="Close"
              onClick={() => void window.gitDesktop.windowClose()}
              className="flex w-[46px] items-center justify-center text-fg-secondary transition-colors duration-150 hover:bg-[#e81123] hover:text-white active:bg-[#c50f1f]"
            >
              <X className="h-4 w-4 stroke-[1.75]" />
            </button>
          </div>
        )}
      </div>
    </header>
  )
}
