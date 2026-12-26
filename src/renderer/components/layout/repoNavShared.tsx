import { useMemo } from 'react'
import * as ContextMenu from '@radix-ui/react-context-menu'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import {
  Check,
  Download,
  FolderOpen,
  FolderPlus,
  RefreshCw,
  Terminal,
  Trash2
} from 'lucide-react'
import type { RepoSummary } from '@shared/git-types'
import type { RepoFolderGroup } from '@shared/settings-types'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { cn, getRepoGradient, getRepoInitials } from '@renderer/utils/cn'

/* Shared data + menus for the two repository navigators (left RepoRail / top RepoTabs). */

export function isSameRepoPath(a: string | null | undefined, b: string | null | undefined): boolean {
  return Boolean(a && b) && a!.toLowerCase() === b!.toLowerCase()
}

export function getRelativeLabel(rootPath: string, childPath: string): string {
  const normRoot = rootPath.replace(/\\/g, '/').replace(/\/+$/, '')
  const normChild = childPath.replace(/\\/g, '/')
  if (normChild.toLowerCase().startsWith(`${normRoot.toLowerCase()}/`)) {
    return normChild.slice(normRoot.length + 1)
  }
  return normChild
}

function placeholderSummary(path: string): RepoSummary {
  const name = path.replace(/\\/g, '/').split('/').filter(Boolean).pop() || path
  return {
    path,
    name,
    branch: null,
    detached: false,
    changesCount: 0,
    ahead: 0,
    behind: 0,
    exists: true
  }
}

export interface RepoFolderView {
  folder: RepoFolderGroup
  repos: RepoSummary[]
  totalChanges: number
  containsActive: boolean
}

export function useRepoNavData(): {
  standaloneRepos: RepoSummary[]
  folders: RepoFolderView[]
  totalCount: number
} {
  const openRepos = useAppStore((s) => s.settings.openRepos)
  const repoFolders = useAppStore((s) => s.settings.repoFolders)
  const activeRepoPath = useAppStore((s) => s.settings.activeRepoPath)
  const repoSummaries = useAppStore((s) => s.repoSummaries)

  const summaryByPath = useMemo(() => {
    const map = new Map<string, RepoSummary>()
    for (const r of repoSummaries) map.set(r.path.toLowerCase(), r)
    return map
  }, [repoSummaries])

  const standaloneRepos = useMemo(
    () => openRepos.map((p) => summaryByPath.get(p.toLowerCase()) ?? placeholderSummary(p)),
    [openRepos, summaryByPath]
  )

  const folders = useMemo<RepoFolderView[]>(
    () =>
      (repoFolders ?? []).map((folder) => {
        const repos = folder.repos.map(
          (p) => summaryByPath.get(p.toLowerCase()) ?? placeholderSummary(p)
        )
        return {
          folder,
          repos,
          totalChanges: repos.reduce((acc, r) => acc + r.changesCount, 0),
          containsActive: repos.some((r) => isSameRepoPath(r.path, activeRepoPath))
        }
      }),
    [repoFolders, summaryByPath, activeRepoPath]
  )

  const totalCount = standaloneRepos.length + folders.reduce((acc, f) => acc + f.repos.length, 0)
  return { standaloneRepos, folders, totalCount }
}

const contextItemCls =
  'flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover'
const contextDangerCls =
  'flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-status-deleted outline-none hover:bg-status-deletedBg'

/** Right-click menu items for one repository (inside a `ContextMenu.Content`). */
export function RepoContextMenuItems({
  repoPath,
  removable
}: {
  repoPath: string
  removable: boolean
}) {
  const { t } = useI18n()
  const removeRepository = useAppStore((s) => s.removeRepository)
  return (
    <>
      <ContextMenu.Item
        onSelect={() => void window.gitDesktop.showInExplorer(repoPath)}
        className={contextItemCls}
      >
        <FolderOpen className="h-3.5 w-3.5 text-fg-muted" />
        {t.toolbar.showInExplorer}
      </ContextMenu.Item>
      <ContextMenu.Item
        onSelect={() => void window.gitDesktop.openInTerminal(repoPath)}
        className={contextItemCls}
      >
        <Terminal className="h-3.5 w-3.5 text-fg-muted" />
        {t.toolbar.openTerminal}
      </ContextMenu.Item>
      {removable && (
        <>
          <ContextMenu.Separator className="my-1 h-px bg-border-subtle" />
          <ContextMenu.Item
            onSelect={() => void removeRepository(repoPath)}
            className={contextDangerCls}
          >
            <Trash2 className="h-3.5 w-3.5" />
            {t.app.removeRepo}
          </ContextMenu.Item>
        </>
      )}
    </>
  )
}

/** Right-click menu items for a scanned folder group (inside a `ContextMenu.Content`). */
export function FolderContextMenuItems({ folderPath }: { folderPath: string }) {
  const { t } = useI18n()
  const rescanRepoFolder = useAppStore((s) => s.rescanRepoFolder)
  const removeRepoFolder = useAppStore((s) => s.removeRepoFolder)
  return (
    <>
      <ContextMenu.Item onSelect={() => void rescanRepoFolder(folderPath)} className={contextItemCls}>
        <RefreshCw className="h-3.5 w-3.5 text-accent" />
        {t.app.rescanFolder}
      </ContextMenu.Item>
      <ContextMenu.Item
        onSelect={() => void window.gitDesktop.showInExplorer(folderPath)}
        className={contextItemCls}
      >
        <FolderOpen className="h-3.5 w-3.5 text-fg-muted" />
        {t.toolbar.showInExplorer}
      </ContextMenu.Item>
      <ContextMenu.Separator className="my-1 h-px bg-border-subtle" />
      <ContextMenu.Item onSelect={() => void removeRepoFolder(folderPath)} className={contextDangerCls}>
        <Trash2 className="h-3.5 w-3.5" />
        {t.app.removeFolder}
      </ContextMenu.Item>
    </>
  )
}

/** One selectable repository row inside a dropdown menu. */
export function RepoDropdownItem({
  repo,
  subtitlePrefix,
  onSelect
}: {
  repo: RepoSummary
  subtitlePrefix?: string
  onSelect: (repoPath: string) => void
}) {
  const { t } = useI18n()
  const activeRepoPath = useAppStore((s) => s.settings.activeRepoPath)
  const showRepoIcons = useAppStore((s) => s.settings.showRepoIcons ?? true)
  const repoColorStyle = useAppStore((s) => s.settings.repoColorStyle ?? 'elegant')
  const isAct = isSameRepoPath(activeRepoPath, repo.path)
  return (
    <DropdownMenu.Item
      onSelect={() => onSelect(repo.path)}
      className={cn(
        'flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none transition-colors',
        isAct
          ? 'bg-bg-selected text-fg-primary font-medium'
          : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
      )}
    >
      {showRepoIcons && repo.exists && (
        <span
          style={{ backgroundImage: getRepoGradient(repo.path, repoColorStyle) }}
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[9px] font-semibold text-white"
        >
          {getRepoInitials(repo.name)}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className={cn('truncate text-xs', !repo.exists && 'text-status-deleted')}>
          {repo.name}
        </div>
        <div className="truncate text-[10px] text-fg-muted">
          {subtitlePrefix ? `${subtitlePrefix} · ` : ''}
          {!repo.exists ? t.app.repoMissing : repo.branch || t.toolbar.detachedHead}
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
}

/** Folder header + child repositories + rescan/remove actions (inside a `DropdownMenu.Content`). */
export function FolderReposDropdownItems({
  view,
  onSelectRepo
}: {
  view: RepoFolderView
  onSelectRepo: (repoPath: string) => void
}) {
  const { t } = useI18n()
  const rescanRepoFolder = useAppStore((s) => s.rescanRepoFolder)
  const removeRepoFolder = useAppStore((s) => s.removeRepoFolder)
  const { folder, repos } = view
  return (
    <>
      <DropdownMenu.Label className="flex items-center justify-between gap-2 px-2 py-1 text-2xs font-semibold text-fg-muted">
        <span className="flex items-center gap-1.5 truncate">
          <FolderOpen className="h-3.5 w-3.5 text-accent shrink-0" />
          <span className="truncate">{folder.name}</span>
        </span>
        <span className="font-mono font-normal text-fg-subtle">{repos.length}</span>
      </DropdownMenu.Label>
      {repos.map((repo) => {
        const rel = getRelativeLabel(folder.path, repo.path)
        return (
          <RepoDropdownItem
            key={repo.path}
            repo={repo}
            subtitlePrefix={rel.includes('/') ? rel : undefined}
            onSelect={onSelectRepo}
          />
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
    </>
  )
}

/** Add / Clone / Init repository items (inside a `DropdownMenu.Content`). */
export function AddRepoDropdownItems() {
  const { t } = useI18n()
  const addRepository = useAppStore((s) => s.addRepository)
  const setCloneModalOpen = useAppStore((s) => s.setCloneModalOpen)
  const setInitModalOpen = useAppStore((s) => s.setInitModalOpen)
  const itemCls =
    'flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover'
  return (
    <>
      <DropdownMenu.Item onSelect={() => void addRepository()} className={itemCls}>
        <FolderOpen className="h-3.5 w-3.5 text-accent" />
        {t.app.addRepo}
      </DropdownMenu.Item>
      <DropdownMenu.Item onSelect={() => setCloneModalOpen(true)} className={itemCls}>
        <Download className="h-3.5 w-3.5 text-status-renamed" />
        {t.app.cloneRepo}
      </DropdownMenu.Item>
      <DropdownMenu.Item onSelect={() => setInitModalOpen(true)} className={itemCls}>
        <FolderPlus className="h-3.5 w-3.5 text-status-added" />
        {t.app.initRepo}
      </DropdownMenu.Item>
    </>
  )
}
