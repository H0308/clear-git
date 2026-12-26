import { forwardRef, useMemo } from 'react'
import * as ContextMenu from '@radix-ui/react-context-menu'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import {
  AlertTriangle,
  Check,
  ChevronRight,
  Download,
  Folder,
  FolderOpen,
  FolderPlus,
  GitBranch,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Terminal,
  Trash2
} from 'lucide-react'
import type { RepoSummary } from '@shared/git-types'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { AppTooltip } from '@renderer/components/ui/primitives'
import { cn, getRepoGradient, getRepoInitials } from '@renderer/utils/cn'

function getRelativeLabel(rootPath: string, childPath: string): string {
  const normRoot = rootPath.replace(/\\/g, '/').replace(/\/+$/, '')
  const normChild = childPath.replace(/\\/g, '/')
  if (normChild.toLowerCase().startsWith(`${normRoot.toLowerCase()}/`)) {
    return normChild.slice(normRoot.length + 1)
  }
  return normChild
}

interface RepoRailProps {
  expandedWidth?: number
  dragging?: boolean
}

export const RepoRail = forwardRef<HTMLElement, RepoRailProps>(function RepoRail(
  { expandedWidth = 228, dragging = false },
  ref
) {
  const { t, fmt } = useI18n()
  const settings = useAppStore((s) => s.settings)
  const collapsed = settings.railCollapsed
  const sidebarCollapsed = settings.sidebarCollapsed
  const isIslands = settings.layoutMode === 'islands'
  const activeRepoPath = settings.activeRepoPath
  const repoColorStyle = settings.repoColorStyle ?? 'elegant'
  const showRepoIcons = settings.showRepoIcons ?? true
  const openRepos = settings.openRepos
  const repoFolders = settings.repoFolders ?? []
  const repoSummaries = useAppStore((s) => s.repoSummaries)
  const selectRepository = useAppStore((s) => s.selectRepository)
  const addRepository = useAppStore((s) => s.addRepository)
  const removeRepository = useAppStore((s) => s.removeRepository)
  const toggleRepoFolder = useAppStore((s) => s.toggleRepoFolder)
  const rescanRepoFolder = useAppStore((s) => s.rescanRepoFolder)
  const removeRepoFolder = useAppStore((s) => s.removeRepoFolder)
  const toggleRailCollapsed = useAppStore((s) => s.toggleRailCollapsed)
  const toggleSidebarCollapsed = useAppStore((s) => s.toggleSidebarCollapsed)
  const setCloneModalOpen = useAppStore((s) => s.setCloneModalOpen)
  const setInitModalOpen = useAppStore((s) => s.setInitModalOpen)

  const summaryByPath = useMemo(() => {
    const map = new Map<string, RepoSummary>()
    for (const r of repoSummaries) {
      map.set(r.path.toLowerCase(), r)
    }
    return map
  }, [repoSummaries])

  const standaloneRepos = useMemo(() => {
    return openRepos.map((p) => {
      const found = summaryByPath.get(p.toLowerCase())
      if (found) return found
      const name = p.replace(/\\/g, '/').split('/').filter(Boolean).pop() || p
      return {
        path: p,
        name,
        branch: null,
        detached: false,
        changesCount: 0,
        ahead: 0,
        behind: 0,
        exists: true
      } satisfies RepoSummary
    })
  }, [openRepos, summaryByPath])

  const handleSelectRepoItem = (repoPath: string) => {
    const isActive =
      Boolean(activeRepoPath) && activeRepoPath!.toLowerCase() === repoPath.toLowerCase()
    if (isActive) {
      void toggleSidebarCollapsed()
    } else {
      void selectRepository(repoPath, { openSidebar: true })
    }
  }

  const renderRepoRow = (
    repo: RepoSummary,
    options?: { nested?: boolean; relativeSubpath?: string; removable?: boolean }
  ) => {
    const isActive =
      Boolean(activeRepoPath) && activeRepoPath!.toLowerCase() === repo.path.toLowerCase()
    const initials = getRepoInitials(repo.name)
    const nested = Boolean(options?.nested)
    // Icons off: expanded rows are text-only; the collapsed rail keeps a monochrome initials tile as click target
    const showTile = showRepoIcons || (collapsed && !nested)
    const colorTile = showRepoIcons && repo.exists
    const tooltipTitle = isActive
      ? sidebarCollapsed
        ? t.app.expandSidebarHint
        : t.app.collapseSidebarHint
      : options?.relativeSubpath && options.relativeSubpath.includes('/')
        ? `${repo.name} (${options.relativeSubpath})`
        : repo.name

    const itemButton = (
      <button
        type="button"
        onClick={() => handleSelectRepoItem(repo.path)}
        title={tooltipTitle}
        className={cn(
          'group relative flex w-full items-center rounded-lg transition-colors text-left overflow-hidden',
          nested ? 'gap-2 px-1.5 py-1' : 'gap-2.5 px-[6px] py-1.5',
          isActive
            ? 'bg-bg-selected text-fg-primary ring-1 ring-accent/30'
            : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
        )}
      >
        {/* Active left indicator pill */}
        {isActive && (
          <span
            className={cn(
              'absolute left-0 top-1/2 w-[2.5px] -translate-y-1/2 rounded-r bg-accent transition-[height,opacity] duration-150',
              sidebarCollapsed ? 'h-2 opacity-60' : nested ? 'h-3.5 opacity-100' : 'h-4 opacity-100'
            )}
          />
        )}

        {showTile && (
          <div
            style={colorTile ? { backgroundImage: getRepoGradient(repo.path, repoColorStyle) } : undefined}
            className={cn(
              'relative flex shrink-0 items-center justify-center rounded-[6px] font-sans font-semibold leading-none tracking-[0.04em] transition-colors',
              nested ? 'h-6 w-6 text-[9.5px]' : 'h-7 w-7 text-[10.5px]',
              colorTile
                ? 'text-white/95 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] ring-1 ring-inset ring-black/10'
                : repo.exists && isActive
                  ? 'border border-accent text-accent'
                  : 'bg-bg-surface border border-border-default text-fg-secondary'
            )}
          >
            {repo.exists ? (
              initials
            ) : (
              <AlertTriangle className="h-3.5 w-3.5 text-status-deleted" />
            )}
            {collapsed && !nested && repo.changesCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-accent-solid px-1 text-[9px] font-bold text-accent-fg">
                {repo.changesCount > 99 ? '99' : repo.changesCount}
              </span>
            )}
          </div>
        )}

        <div
          className={cn(
            'min-w-0 flex-1 overflow-hidden whitespace-nowrap transition-[opacity,transform] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
            !showTile && 'pl-1',
            collapsed && !nested
              ? 'opacity-0 -translate-x-2 pointer-events-none'
              : 'opacity-100 translate-x-0'
          )}
        >
          <div className="flex items-center justify-between gap-1">
            <span className="flex min-w-0 items-center gap-1">
              {!showTile && !repo.exists && (
                <AlertTriangle className="h-3 w-3 shrink-0 text-status-deleted" />
              )}
              <span className="truncate text-xs font-medium">{repo.name}</span>
            </span>
            {repo.changesCount > 0 && (
              <span className="shrink-0 rounded-full bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold text-accent font-mono leading-none">
                {repo.changesCount}
              </span>
            )}
          </div>
          <div
            className={cn(
              'mt-0.5 flex items-center gap-1 text-[11px]',
              !showTile && !repo.exists ? 'text-status-deleted' : 'text-fg-muted'
            )}
          >
            <GitBranch className="h-2.5 w-2.5 shrink-0" />
            <span className="truncate">
              {!repo.exists
                ? t.app.repoMissing
                : repo.detached
                  ? t.toolbar.detachedHead
                  : repo.branch || '-'}
            </span>
            {(repo.ahead > 0 || repo.behind > 0) && (
              <span className="ml-auto shrink-0 font-mono text-[10px] text-fg-secondary">
                {repo.ahead > 0 ? `↑${repo.ahead}` : ''}
                {repo.ahead > 0 && repo.behind > 0 ? ' ' : ''}
                {repo.behind > 0 ? `↓${repo.behind}` : ''}
              </span>
            )}
          </div>
        </div>
      </button>
    )

    return (
      <ContextMenu.Root key={repo.path}>
        <ContextMenu.Trigger asChild>
          {collapsed && !nested ? (
            <div>
              <AppTooltip
                side="right"
                content={
                  <div className="space-y-0.5">
                    <div className="font-semibold">{repo.name}</div>
                    <div className="text-[10px] text-fg-secondary">
                      {repo.branch || t.toolbar.detachedHead}
                      {repo.changesCount > 0 ? ` · ${repo.changesCount}` : ''}
                    </div>
                  </div>
                }
              >
                {itemButton}
              </AppTooltip>
            </div>
          ) : (
            itemButton
          )}
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Content className="ui-context-anim z-50 min-w-[176px] rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs">
            <ContextMenu.Item
              onSelect={() => void window.gitDesktop.showInExplorer(repo.path)}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
            >
              <FolderOpen className="h-3.5 w-3.5 text-fg-muted" />
              {t.toolbar.showInExplorer}
            </ContextMenu.Item>
            <ContextMenu.Item
              onSelect={() => void window.gitDesktop.openInTerminal(repo.path)}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
            >
              <Terminal className="h-3.5 w-3.5 text-fg-muted" />
              {t.toolbar.openTerminal}
            </ContextMenu.Item>
            {options?.removable !== false && (
              <>
                <ContextMenu.Separator className="my-1 h-px bg-border-subtle" />
                <ContextMenu.Item
                  onSelect={() => void removeRepository(repo.path)}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-status-deleted outline-none hover:bg-status-deletedBg"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t.app.removeRepo}
                </ContextMenu.Item>
              </>
            )}
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>
    )
  }

  return (
    <aside
      ref={ref}
      style={{ width: collapsed ? 54 : expandedWidth }}
      className={cn(
        'flex h-full shrink-0 flex-col overflow-hidden',
        !dragging && 'transition-[width] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
        isIslands
          ? 'island-card bg-bg-sidebar'
          : 'border-r border-border-subtle bg-bg-rail'
      )}
    >
      {/* Top toggle row */}
      <div
        className={cn(
          'flex h-9 items-center border-b border-border-subtle whitespace-nowrap overflow-hidden transition-[padding] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
          collapsed ? 'px-[14px]' : 'pl-3.5 pr-2'
        )}
      >
        <div
          className={cn(
            'flex items-center gap-1.5 min-w-0 overflow-hidden transition-[opacity,transform,width] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
            collapsed ? 'w-0 opacity-0 -translate-x-2' : 'flex-1 opacity-100 translate-x-0'
          )}
        >
          <span className="text-2xs font-semibold uppercase tracking-wider leading-snug text-fg-muted truncate">
            {t.app.reposHeading}
          </span>
          {standaloneRepos.length + repoFolders.reduce((acc, f) => acc + f.repos.length, 0) > 0 && (
            <span className="rounded-full bg-bg-surface px-1.5 py-0.5 font-mono text-[10px] leading-none text-fg-subtle">
              {standaloneRepos.length + repoFolders.reduce((acc, f) => acc + f.repos.length, 0)}
            </span>
          )}
        </div>
        <AppTooltip content={collapsed ? t.app.expandRail : t.app.collapseRail} side="right">
          <button
            type="button"
            onClick={() => void toggleRailCollapsed()}
            className="ui-press ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
          >
            {collapsed ? (
              <PanelLeftOpen className="h-3.5 w-3.5" />
            ) : (
              <PanelLeftClose className="h-3.5 w-3.5" />
            )}
          </button>
        </AppTooltip>
      </div>

      {/* Repository list (standalone repos + scanned folder groups) */}
      <div className="flex-1 overflow-y-auto py-2 px-1.5 space-y-1">
        {standaloneRepos.map((repo) => renderRepoRow(repo, { removable: true }))}

        {repoFolders.map((folder) => {
          const childSummaries: RepoSummary[] = folder.repos.map((p) => {
            const found = summaryByPath.get(p.toLowerCase())
            if (found) return found
            const name = p.replace(/\\/g, '/').split('/').filter(Boolean).pop() || p
            return {
              path: p,
              name,
              branch: null,
              detached: false,
              changesCount: 0,
              ahead: 0,
              behind: 0,
              exists: true
            }
          })
          const totalChanges = childSummaries.reduce((acc, r) => acc + r.changesCount, 0)
          const containsActive =
            Boolean(activeRepoPath) &&
            childSummaries.some((r) => r.path.toLowerCase() === activeRepoPath!.toLowerCase())

          // Collapsed narrow rail: compact folder button with floating right popover of child repos
          if (collapsed) {
            return (
              <DropdownMenu.Root key={folder.path}>
                <DropdownMenu.Trigger asChild>
                  <button
                    type="button"
                    title={`${folder.name} (${fmt(t.app.folderRepoCount, { count: childSummaries.length })})`}
                    className={cn(
                      'group relative flex w-full items-center justify-center rounded-lg px-[6px] py-1.5 transition-colors',
                      containsActive
                        ? 'bg-bg-selected text-fg-primary ring-1 ring-accent/30'
                        : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                    )}
                  >
                    {containsActive && (
                      <span className="absolute left-0 top-1/2 h-4 w-[2.5px] -translate-y-1/2 rounded-r bg-accent" />
                    )}
                    <div className="relative flex h-7 w-7 items-center justify-center rounded-[6px] border border-border-default bg-bg-surface text-accent">
                      <Folder className="h-3.5 w-3.5" />
                      {totalChanges > 0 && (
                        <span className="absolute -right-1 -top-1 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-accent-solid px-1 text-[9px] font-bold text-accent-fg">
                          {totalChanges > 99 ? '99' : totalChanges}
                        </span>
                      )}
                    </div>
                  </button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content
                    side="right"
                    align="start"
                    sideOffset={8}
                    className="ui-popover-anim z-50 min-w-[230px] max-h-[360px] overflow-y-auto rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs"
                  >
                    <DropdownMenu.Label className="flex items-center justify-between gap-2 px-2 py-1 text-2xs font-semibold text-fg-muted">
                      <span className="flex items-center gap-1.5 truncate">
                        <FolderOpen className="h-3.5 w-3.5 text-accent shrink-0" />
                        <span className="truncate">{folder.name}</span>
                      </span>
                      <span className="font-mono font-normal text-fg-subtle">
                        {childSummaries.length}
                      </span>
                    </DropdownMenu.Label>
                    {childSummaries.map((repo) => {
                      const isAct =
                        Boolean(activeRepoPath) &&
                        activeRepoPath!.toLowerCase() === repo.path.toLowerCase()
                      const rel = getRelativeLabel(folder.path, repo.path)
                      return (
                        <DropdownMenu.Item
                          key={repo.path}
                          onSelect={() => handleSelectRepoItem(repo.path)}
                          className={cn(
                            'flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none transition-colors',
                            isAct
                              ? 'bg-bg-selected text-fg-primary font-medium'
                              : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                          )}
                        >
                          {showRepoIcons && (
                            <span
                              style={{ backgroundImage: getRepoGradient(repo.path, repoColorStyle) }}
                              className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[9px] font-semibold text-white"
                            >
                              {getRepoInitials(repo.name)}
                            </span>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs">{repo.name}</div>
                            <div className="truncate text-[10px] text-fg-muted">
                              {rel.includes('/') ? `${rel} · ` : ''}
                              {repo.branch || t.toolbar.detachedHead}
                            </div>
                          </div>
                          {repo.changesCount > 0 && (
                            <span className="rounded-full bg-accent-soft px-1.5 py-0.5 text-[10px] font-mono text-accent leading-none">
                              {repo.changesCount}
                            </span>
                          )}
                          {isAct && <Check className="h-3.5 w-3.5 text-accent shrink-0" />}
                        </DropdownMenu.Item>
                      )
                    })}
                    <DropdownMenu.Separator className="my-1 h-px bg-border-subtle" />
                    <DropdownMenu.Item
                      onSelect={() => void rescanRepoFolder(folder.path)}
                      className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-fg-secondary outline-none hover:bg-bg-hover hover:text-fg-primary"
                    >
                      <RefreshCw className="h-3.5 w-3.5 text-fg-muted" />
                      {t.app.rescanFolder}
                    </DropdownMenu.Item>
                    <DropdownMenu.Item
                      onSelect={() => void removeRepoFolder(folder.path)}
                      className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-status-deleted outline-none hover:bg-status-deletedBg"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {t.app.removeFolder}
                    </DropdownMenu.Item>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            )
          }

          // Expanded rail: unified 2-row card matching standalone repo geometry + centered tree guide
          const isOpen = !folder.collapsed
          return (
            <div key={folder.path}>
              <ContextMenu.Root>
                <ContextMenu.Trigger asChild>
                  <button
                    type="button"
                    onClick={() => void toggleRepoFolder(folder.path)}
                    title={`${folder.path} (${fmt(t.app.folderRepoCount, { count: childSummaries.length })})`}
                    className={cn(
                      'group relative flex w-full items-center gap-2.5 rounded-lg px-[6px] py-1.5 text-left transition-colors overflow-hidden',
                      containsActive && folder.collapsed
                        ? 'bg-bg-selected text-fg-primary ring-1 ring-accent/30'
                        : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                    )}
                  >
                    {containsActive && folder.collapsed && (
                      <span className="absolute left-0 top-1/2 h-4 w-[2.5px] -translate-y-1/2 rounded-r bg-accent" />
                    )}

                    {/* Icons on: 28x28 tile aligned with repo avatars. Icons off: bare 14px glyph aligned with text rows */}
                    <div
                      className={cn(
                        'relative flex shrink-0 items-center justify-center transition-colors',
                        showRepoIcons ? 'h-7 w-7 rounded-[6px] border' : 'h-7 w-4 pl-0.5',
                        showRepoIcons
                          ? isOpen || containsActive
                            ? 'border-border-default bg-accent-soft text-accent'
                            : 'border-border-default bg-bg-surface text-fg-secondary group-hover:text-fg-primary'
                          : isOpen || containsActive
                            ? 'text-accent'
                            : 'text-fg-secondary group-hover:text-fg-primary'
                      )}
                    >
                      {isOpen ? (
                        <FolderOpen className="h-3.5 w-3.5" />
                      ) : (
                        <Folder className="h-3.5 w-3.5" />
                      )}
                    </div>

                    {/* 2-line title + subtitle aligned pixel-for-pixel with standalone repo text */}
                    <div className="min-w-0 flex-1 overflow-hidden whitespace-nowrap">
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate text-xs font-medium text-fg-primary">
                          {folder.name}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          {totalChanges > 0 && (
                            <span className="rounded-full bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold font-mono text-accent leading-none">
                              {totalChanges}
                            </span>
                          )}
                          <ChevronRight
                            className={cn(
                              'h-3.5 w-3.5 text-fg-muted transition-transform duration-150 ease-out',
                              isOpen && 'rotate-90'
                            )}
                          />
                        </div>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1 text-[11px] text-fg-muted">
                        <span className="truncate">
                          {fmt(t.app.folderRepoCount, { count: childSummaries.length })}
                        </span>
                      </div>
                    </div>
                  </button>
                </ContextMenu.Trigger>
                <ContextMenu.Portal>
                  <ContextMenu.Content className="ui-context-anim z-50 min-w-[184px] rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs">
                    <ContextMenu.Item
                      onSelect={() => void rescanRepoFolder(folder.path)}
                      className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                    >
                      <RefreshCw className="h-3.5 w-3.5 text-accent" />
                      {t.app.rescanFolder}
                    </ContextMenu.Item>
                    <ContextMenu.Item
                      onSelect={() => void window.gitDesktop.showInExplorer(folder.path)}
                      className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                    >
                      <FolderOpen className="h-3.5 w-3.5 text-fg-muted" />
                      {t.toolbar.showInExplorer}
                    </ContextMenu.Item>
                    <ContextMenu.Separator className="my-1 h-px bg-border-subtle" />
                    <ContextMenu.Item
                      onSelect={() => void removeRepoFolder(folder.path)}
                      className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-status-deleted outline-none hover:bg-status-deletedBg"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {t.app.removeFolder}
                    </ContextMenu.Item>
                  </ContextMenu.Content>
                </ContextMenu.Portal>
              </ContextMenu.Root>

              {isOpen && (
                <div
                  className={cn(
                    'border-l border-border-default py-0.5 space-y-0.5',
                    showRepoIcons ? 'ml-[19.5px] pl-2' : 'ml-[13.5px] pl-1'
                  )}
                >
                  {childSummaries.map((repo) =>
                    renderRepoRow(repo, {
                      nested: true,
                      relativeSubpath: getRelativeLabel(folder.path, repo.path),
                      removable: false
                    })
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>

      {/* Add / Clone / Init repository menu */}
      <div className="border-t border-border-subtle p-2">
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              title={t.app.addRepo}
              className="flex h-8 w-full items-center gap-2 overflow-hidden whitespace-nowrap rounded-md border border-dashed border-border-default px-[10px] text-xs text-fg-secondary transition-colors hover:border-border-strong hover:bg-bg-hover hover:text-fg-primary"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" />
              <span
                className={cn(
                  'truncate transition-[opacity,transform] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
                  collapsed ? 'opacity-0 -translate-x-2' : 'opacity-100 translate-x-0'
                )}
              >
                {t.app.addRepo}
              </span>
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              side="right"
              align="end"
              sideOffset={8}
              className="ui-popover-anim z-50 min-w-[196px] rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs"
            >
              <DropdownMenu.Item
                onSelect={() => void addRepository()}
                className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
              >
                <FolderOpen className="h-3.5 w-3.5 text-accent" />
                {t.app.addRepo}
              </DropdownMenu.Item>
              <DropdownMenu.Item
                onSelect={() => setCloneModalOpen(true)}
                className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
              >
                <Download className="h-3.5 w-3.5 text-status-renamed" />
                {t.app.cloneRepo}
              </DropdownMenu.Item>
              <DropdownMenu.Item
                onSelect={() => setInitModalOpen(true)}
                className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
              >
                <FolderPlus className="h-3.5 w-3.5 text-status-added" />
                {t.app.initRepo}
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </aside>
  )
})
