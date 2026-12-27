import { useEffect, useRef } from 'react'
import * as ContextMenu from '@radix-ui/react-context-menu'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import {
  AlertTriangle,
  ChevronDown,
  Folder,
  FolderOpen,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  X
} from 'lucide-react'
import type { RepoSummary } from '@shared/git-types'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { cn, getRepoGradient, getRepoInitials } from '@renderer/utils/cn'
import {
  AddRepoDropdownItems,
  FolderContextMenuItems,
  FolderReposDropdownItems,
  RepoContextMenuItems,
  RepoDropdownItem,
  getRelativeLabel,
  isSameRepoPath,
  useRepoNavData,
  type RepoFolderView
} from './repoNavShared'

const menuContentCls =
  'ui-popover-anim z-50 rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs'
const contextContentCls =
  'ui-context-anim z-50 min-w-[184px] rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs'

/** Browser-style repository tab strip shown under the title bar (alternative to the left RepoRail). */
export function RepoTabs({ animateEnter = false }: { animateEnter?: boolean }) {
  const { t, fmt } = useI18n()
  const activeRepoPath = useAppStore((s) => s.settings.activeRepoPath)
  const sidebarCollapsed = useAppStore((s) => Boolean(s.settings.sidebarCollapsed))
  const isIslands = useAppStore((s) => s.settings.layoutMode === 'islands')
  const showRepoIcons = useAppStore((s) => s.settings.showRepoIcons ?? true)
  const repoColorStyle = useAppStore((s) => s.settings.repoColorStyle ?? 'elegant')
  const selectRepository = useAppStore((s) => s.selectRepository)
  const removeRepository = useAppStore((s) => s.removeRepository)
  const toggleSidebarCollapsed = useAppStore((s) => s.toggleSidebarCollapsed)
  const { standaloneRepos, folders, totalCount } = useRepoNavData()
  const scrollRef = useRef<HTMLDivElement>(null)

  const selectRepo = (repoPath: string) => {
    if (!isSameRepoPath(repoPath, activeRepoPath)) void selectRepository(repoPath)
  }

  // Keep the active tab visible after switching / adding / removing repositories
  useEffect(() => {
    const el = scrollRef.current?.querySelector<HTMLElement>('[data-active-tab="true"]')
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeRepoPath, totalCount])

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const el = scrollRef.current
    if (el && Math.abs(e.deltaY) > Math.abs(e.deltaX)) el.scrollLeft += e.deltaY
  }

  // Compact: classic tabs that merge into the content below. Islands: floating pills on the canvas.
  const tabBase = cn(
    'group relative flex h-[26px] shrink-0 items-center gap-1.5 text-xs transition-colors',
    isIslands ? 'rounded-md' : 'rounded-t-md'
  )
  const tabActive = cn(isIslands ? 'tab-pill-active' : 'tab-classic-active', 'font-medium')
  const tabIdle = 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'

  const changesBadge = (count: number) =>
    count > 0 ? (
      <span className="shrink-0 rounded-full bg-accent-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-accent">
        {count > 99 ? '99+' : count}
      </span>
    ) : null

  const renderRepoTab = (repo: RepoSummary) => {
    const isActive = isSameRepoPath(repo.path, activeRepoPath)
    const subtitle = !repo.exists
      ? t.app.repoMissing
      : repo.detached
        ? t.toolbar.detachedHead
        : repo.branch || '-'
    return (
      <ContextMenu.Root key={repo.path}>
        <ContextMenu.Trigger asChild>
          <div
            data-active-tab={isActive ? 'true' : undefined}
            title={`${repo.name} · ${subtitle}`}
            className={cn(tabBase, 'min-w-[84px] max-w-[190px] pl-2.5 pr-1', isActive ? tabActive : tabIdle)}
          >
            <button
              type="button"
              onClick={() => selectRepo(repo.path)}
              className="flex min-w-0 flex-1 items-center gap-1.5 self-stretch text-left outline-none"
            >
              {!repo.exists ? (
                <AlertTriangle className="h-3 w-3 shrink-0 text-status-deleted" />
              ) : (
                showRepoIcons && (
                  <span
                    style={{ backgroundImage: getRepoGradient(repo.path, repoColorStyle) }}
                    className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] text-[8px] font-semibold leading-none text-white/95"
                  >
                    {getRepoInitials(repo.name)}
                  </span>
                )
              )}
              <span className={cn('truncate', !repo.exists && 'text-status-deleted')}>{repo.name}</span>
              {changesBadge(repo.changesCount)}
            </button>
            <button
              type="button"
              aria-label={t.app.removeRepo}
              title={t.app.removeRepo}
              onClick={() => void removeRepository(repo.path)}
              className={cn(
                'flex h-4 w-4 shrink-0 items-center justify-center rounded text-fg-muted transition-opacity hover:bg-bg-active hover:text-fg-primary focus-visible:opacity-100',
                isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
              )}
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Content className={contextContentCls}>
            <RepoContextMenuItems repoPath={repo.path} removable />
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>
    )
  }

  const renderFolderTab = (view: RepoFolderView) => {
    const { folder, repos, totalChanges, containsActive } = view
    const activeChild = containsActive
      ? repos.find((r) => isSameRepoPath(r.path, activeRepoPath))
      : undefined
    return (
      <ContextMenu.Root key={folder.path}>
        <DropdownMenu.Root>
          <ContextMenu.Trigger asChild>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                data-active-tab={containsActive ? 'true' : undefined}
                title={`${folder.path} (${fmt(t.app.folderRepoCount, { count: repos.length })})`}
                className={cn(
                  tabBase,
                  'max-w-[240px] px-2.5 outline-none',
                  containsActive ? tabActive : tabIdle
                )}
              >
                {containsActive ? (
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-accent" />
                ) : (
                  <Folder className="h-3.5 w-3.5 shrink-0" />
                )}
                <span className="truncate">
                  {activeChild ? `${folder.name} / ${activeChild.name}` : folder.name}
                </span>
                {changesBadge(totalChanges)}
                <ChevronDown className="h-3 w-3 shrink-0 text-fg-muted" />
              </button>
            </DropdownMenu.Trigger>
          </ContextMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="start"
              sideOffset={4}
              className={cn(menuContentCls, 'min-w-[230px] max-h-[360px] overflow-y-auto')}
            >
              <FolderReposDropdownItems view={view} onSelectRepo={selectRepo} />
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
        <ContextMenu.Portal>
          <ContextMenu.Content className={contextContentCls}>
            <FolderContextMenuItems folderPath={folder.path} />
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>
    )
  }

  const iconBtnCls =
    'ui-press flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg-primary'
  const sidebarToggleLabel = sidebarCollapsed ? t.app.expandSidebarHint : t.app.collapseSidebarHint

  return (
    <div
      className={cn(
        'flex h-8 shrink-0 gap-1 overflow-hidden px-2 select-none',
        isIslands ? 'items-center' : 'items-end border-b border-border-subtle bg-bg-rail',
        animateEnter && 'ui-nav-tabs-enter'
      )}
    >
      {activeRepoPath && (
        <button
          type="button"
          aria-label={sidebarToggleLabel}
          aria-expanded={!sidebarCollapsed}
          title={sidebarToggleLabel}
          onClick={() => void toggleSidebarCollapsed()}
          className={cn(iconBtnCls, 'self-center')}
        >
          {sidebarCollapsed ? (
            <PanelLeftOpen className="h-3.5 w-3.5" />
          ) : (
            <PanelLeftClose className="h-3.5 w-3.5" />
          )}
        </button>
      )}
      <div
        ref={scrollRef}
        onWheel={handleWheel}
        className={cn(
          'flex min-w-0 flex-1 gap-0.5 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
          isIslands ? 'items-center' : 'items-end'
        )}
      >
        {standaloneRepos.map(renderRepoTab)}
        {standaloneRepos.length > 0 && folders.length > 0 && (
          <span className="mx-1 h-4 w-px shrink-0 self-center bg-border-default" />
        )}
        {folders.map(renderFolderTab)}
      </div>

      <div className={cn('flex shrink-0 gap-0.5', isIslands ? 'items-center' : 'items-center self-center')}>
        {totalCount > 0 && (
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button type="button" aria-label={t.app.allRepos} title={t.app.allRepos} className={iconBtnCls}>
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={4}
                className={cn(menuContentCls, 'min-w-[260px] max-h-[420px] overflow-y-auto')}
              >
                <DropdownMenu.Label className="px-2 py-1 text-2xs font-semibold text-fg-muted">
                  {t.app.allRepos} · {totalCount}
                </DropdownMenu.Label>
                {standaloneRepos.map((repo) => (
                  <RepoDropdownItem key={repo.path} repo={repo} onSelect={selectRepo} />
                ))}
                {folders.map(({ folder, repos }) => (
                  <div key={folder.path}>
                    <DropdownMenu.Separator className="my-1 h-px bg-border-subtle" />
                    <DropdownMenu.Label className="flex items-center gap-1.5 px-2 py-1 text-2xs font-semibold text-fg-muted">
                      <Folder className="h-3 w-3 shrink-0" />
                      <span className="truncate">{folder.name}</span>
                    </DropdownMenu.Label>
                    {repos.map((repo) => {
                      const rel = getRelativeLabel(folder.path, repo.path)
                      return (
                        <RepoDropdownItem
                          key={repo.path}
                          repo={repo}
                          subtitlePrefix={rel.includes('/') ? rel : undefined}
                          onSelect={selectRepo}
                        />
                      )
                    })}
                  </div>
                ))}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        )}
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button type="button" aria-label={t.app.addRepo} title={t.app.addRepo} className={iconBtnCls}>
              <Plus className="h-3.5 w-3.5" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" sideOffset={4} className={cn(menuContentCls, 'min-w-[196px]')}>
              <AddRepoDropdownItems />
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </div>
  )
}
