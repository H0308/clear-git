import { attachAssistantContext, useAssistantAvailable } from '@renderer/components/ai/AssistantContextAction'
import React, {
  memo,
  useCallback,
  useDeferredValue,
  useLayoutEffect,
  useRef,
  useState
} from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import * as ContextMenu from '@radix-ui/react-context-menu'
import {
  Archive,
  ArrowUpFromLine,
  Bot,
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
  Trash2,
  Workflow
} from 'lucide-react'
import type {
  BranchInfo,
  RemoteInfo,
  RepoRefs,
  StashEntry,
  TagInfo,
  WorktreeInfo
} from '@shared/git-types'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { AppTooltip } from '@renderer/components/ui/primitives'
import { cn, splitFilePath } from '@renderer/utils/cn'
import { confirmPushAllTags, getTagRemote, requestRebase } from '@renderer/utils/gitActions'
import { BranchProtectionLock } from './BranchProtection'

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

/** Rough row height (text-xs + py-1 + 2px gap) used until rows are measured; the UI font size varies. */
const REF_ROW_ESTIMATE = 26

/**
 * Windowed rows for the long ref lists (branches / tags: vscode has 6.5k remote branches).
 * All sections share the sidebar's one scroll container, so each list tells the virtualizer where
 * it starts inside it (`scrollMargin` = the list's offsetTop; the container is `position: relative`).
 * Rows are measured, so a bigger UI font size still lays out exactly.
 */
function VirtualRefRows<T>({
  items,
  scrollEl,
  getKey,
  renderRow
}: {
  items: readonly T[]
  scrollEl: HTMLElement | null
  getKey: (item: T) => string
  renderRow: (item: T) => React.ReactNode
}) {
  const listRef = useRef<HTMLDivElement>(null)
  const [scrollMargin, setScrollMargin] = useState(0)

  // Sections above may expand / collapse / grow: re-read the offset after every render
  // (sub-pixel noise ignored so it settles in one pass).
  useLayoutEffect(() => {
    const top = listRef.current?.offsetTop ?? 0
    if (Math.abs(top - scrollMargin) >= 1) setScrollMargin(top)
  })

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollEl,
    estimateSize: () => REF_ROW_ESTIMATE,
    overscan: 12,
    scrollMargin,
    getItemKey: (index) => getKey(items[index])
  })

  return (
    <div ref={listRef} className="relative" style={{ height: virtualizer.getTotalSize() }}>
      {virtualizer.getVirtualItems().map((row) => (
        <div
          key={row.key}
          data-index={row.index}
          ref={virtualizer.measureElement}
          className="absolute left-0 right-0 top-0 pb-0.5"
          style={{ transform: `translateY(${row.start - scrollMargin}px)` }}
        >
          {renderRow(items[row.index])}
        </div>
      ))}
    </div>
  )
}

const EMPTY_BRANCHES: BranchInfo[] = []
const EMPTY_TAGS: TagInfo[] = []

type SectionKey = 'local' | 'remote' | 'tags' | 'stashes' | 'remotes' | 'worktrees'
type SectionsState = Record<SectionKey, boolean>

/** What a row's right-click opened the shared context menu for. */
type RefCtxTarget =
  | { kind: 'local'; item: BranchInfo }
  | { kind: 'remote'; item: BranchInfo }
  | { kind: 'tag'; item: TagInfo }
  | { kind: 'stash'; item: StashEntry }
  | { kind: 'remoteDef'; item: RemoteInfo }
  | { kind: 'worktree'; item: WorktreeInfo }

/** Clicks inside the ref tree, dispatched through one stable callback so the tree can stay memoized. */
type RefTreeAction =
  | { type: 'checkout'; target: string; isRemote?: boolean }
  | { type: 'jumpToCommit'; hash: string }
  | { type: 'pushTag'; name: string }
  | { type: 'pushAllTags' }
  | { type: 'inspectStash'; ref: string }
  | { type: 'clearStashes' }
  | { type: 'openWorktree'; path: string }
  | { type: 'createBranch' }
  | { type: 'createTag' }
  | { type: 'openStashModal' }
  | { type: 'openRemotesModal' }
  | { type: 'openAddWorktree' }
  | { type: 'pruneWorktrees' }

/** Rows carry `data-ref-ctx="<kind>:<id>"`; the sidebar resolves it on right-click. */
const CTX_ATTR = 'data-ref-ctx'

function findCtxTarget(refs: RepoRefs | null, token: string): RefCtxTarget | null {
  if (!refs) return null
  const sep = token.indexOf(':')
  const kind = token.slice(0, sep)
  const id = token.slice(sep + 1)
  switch (kind) {
    case 'local': {
      const item = refs.localBranches.find((b) => b.fullName === id)
      return item ? { kind, item } : null
    }
    case 'remote': {
      const item = refs.remoteBranches.find((b) => b.fullName === id)
      return item ? { kind, item } : null
    }
    case 'tag': {
      const item = refs.tags.find((tg) => tg.name === id)
      return item ? { kind, item } : null
    }
    case 'stash': {
      const item = refs.stashes.find((st) => st.ref === id)
      return item ? { kind, item } : null
    }
    case 'remoteDef': {
      const item = refs.remoteDetails.find((rm) => rm.name === id)
      return item ? { kind, item } : null
    }
    case 'worktree': {
      const item = refs.worktrees.find((wt) => wt.path === id)
      return item ? { kind, item } : null
    }
    default:
      return null
  }
}

const ctxItemCls =
  'flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover'
const ctxDangerCls =
  'flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-status-deleted outline-none hover:bg-status-deletedBg'

/**
 * The (potentially huge: hundreds of tags / branches) Git reference tree. Memoized and fed a
 * *deferred* `refs`, so a repo switch first paints everything else and the tree re-renders in a
 * background, interruptible pass. Rows are plain elements: one shared context menu lives in
 * `RepoSidebar` instead of a Radix ContextMenu (+ tooltip) per row.
 */
const RefTree = memo(function RefTree({
  refs,
  repoPath,
  protectedBranches,
  sections,
  activeStashRef,
  onToggleSection,
  act,
  scrollEl
}: {
  refs: RepoRefs | null
  repoPath: string | null
  protectedBranches?: ReadonlySet<string>
  sections: SectionsState
  /** The sidebar's scroll container (state, not a ref, so lists re-render once it mounts) */
  scrollEl: HTMLElement | null
  activeStashRef: string | null
  onToggleSection: (key: SectionKey) => void
  act: (action: RefTreeAction) => void
}) {
  const { t, fmt } = useI18n()
  const hasRemote = (refs?.remotes.length ?? 0) > 0
  const ctx = (kind: RefCtxTarget['kind'], id: string) => ({ [CTX_ATTR]: `${kind}:${id}` })

  return (
    <>
      {/* Local Branches */}
      <div>
        <SectionHeader
          title={t.nav.localBranches}
          count={refs?.localBranches.length ?? 0}
          open={sections.local}
          onToggle={() => onToggleSection('local')}
          actions={
            <AppTooltip content={t.toolbar.newBranch}>
              <button
                type="button"
                onClick={() => act({ type: 'createBranch' })}
                className="flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </AppTooltip>
          }
        />
        {sections.local && (
          <div className="ml-[16.5px] border-l border-border-default pl-2 pr-1.5 py-0.5">
            <VirtualRefRows
              items={refs?.localBranches ?? EMPTY_BRANCHES}
              scrollEl={scrollEl}
              getKey={(b) => b.fullName}
              renderRow={(b) => (
              <button
                type="button"
                {...ctx('local', b.fullName)}
                onDoubleClick={() => !b.current && act({ type: 'checkout', target: b.name })}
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
                {b.upstream && b.upstreamRef && protectedBranches?.has(b.upstreamRef) && (
                  <BranchProtectionLock
                    description={fmt(t.nav.tracksProtectedBranch, { branch: b.upstream })}
                  />
                )}
                {(b.ahead > 0 || b.behind > 0) && (
                  <span className="shrink-0 font-mono text-[10px] text-fg-muted">
                    {b.ahead > 0 ? `↑${b.ahead}` : ''}
                    {b.ahead > 0 && b.behind > 0 ? ' ' : ''}
                    {b.behind > 0 ? `↓${b.behind}` : ''}
                  </span>
                )}
              </button>
              )}
            />
          </div>
        )}
      </div>

      {/* Remote Branches */}
      <div>
        <SectionHeader
          title={t.nav.remoteBranches}
          count={refs?.remoteBranches.length ?? 0}
          open={sections.remote}
          onToggle={() => onToggleSection('remote')}
        />
        {sections.remote && (
          <div className="ml-[16.5px] border-l border-border-default pl-2 pr-1.5 py-0.5">
            {(refs?.remoteBranches ?? []).length === 0 ? (
              <div className="px-2 py-1 text-2xs text-fg-subtle">{t.nav.empty}</div>
            ) : (
              <VirtualRefRows
                items={refs?.remoteBranches ?? EMPTY_BRANCHES}
                scrollEl={scrollEl}
                getKey={(b) => b.fullName}
                renderRow={(b) => (
                  <button
                    type="button"
                    {...ctx('remote', b.fullName)}
                    onDoubleClick={() => act({ type: 'checkout', target: b.name, isRemote: true })}
                    className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs text-fg-secondary hover:bg-bg-hover hover:text-fg-primary text-left"
                  >
                    <Cloud className="h-3 w-3 shrink-0 text-fg-muted" />
                    <span className="flex-1 truncate">{b.name}</span>
                    {protectedBranches?.has(b.fullName) && (
                      <BranchProtectionLock description={t.nav.protectedRemoteBranch} />
                    )}
                  </button>
                )}
              />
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
          onToggle={() => onToggleSection('tags')}
          actions={
            <>
              {hasRemote && (refs?.tags.length ?? 0) > 0 && (
                <AppTooltip content={t.context.pushAllTags}>
                  <button
                    type="button"
                    onClick={() => act({ type: 'pushAllTags' })}
                    className="flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
                  >
                    <ArrowUpFromLine className="h-3.5 w-3.5" />
                  </button>
                </AppTooltip>
              )}
              <AppTooltip content={t.modals.createTagTitle}>
                <button
                  type="button"
                  onClick={() => act({ type: 'createTag' })}
                  className="flex h-5 w-5 items-center justify-center rounded text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </AppTooltip>
            </>
          }
        />
        {sections.tags && (
          <div className="ml-[16.5px] border-l border-border-default pl-2 pr-1.5 py-0.5">
            {(refs?.tags ?? []).length === 0 ? (
              <div className="px-2 py-1 text-2xs text-fg-subtle">{t.nav.empty}</div>
            ) : (
              <VirtualRefRows
                items={refs?.tags ?? EMPTY_TAGS}
                scrollEl={scrollEl}
                getKey={(tag) => tag.name}
                renderRow={(tag) => (
                <div
                  role="button"
                  tabIndex={0}
                  {...ctx('tag', tag.name)}
                  onClick={() => act({ type: 'jumpToCommit', hash: tag.targetHash })}
                  onKeyDown={(e) =>
                    e.key === 'Enter' && act({ type: 'jumpToCommit', hash: tag.targetHash })
                  }
                  title={tag.message ? `${tag.name}: ${tag.message}` : tag.name}
                  className="group flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs text-fg-secondary hover:bg-bg-hover hover:text-fg-primary text-left cursor-pointer"
                >
                  <Tag className="h-3 w-3 shrink-0 text-status-modified" />
                  <span className="truncate flex-1">{tag.name}</span>
                  {hasRemote && (
                    // Native title instead of a Radix tooltip per row: hundreds of tags stay cheap to mount
                    <button
                      type="button"
                      title={t.context.pushTag}
                      aria-label={t.context.pushTag}
                      onClick={(e) => {
                        e.stopPropagation()
                        act({ type: 'pushTag', name: tag.name })
                      }}
                      className="hidden group-hover:flex h-4 w-4 shrink-0 items-center justify-center rounded text-fg-muted hover:bg-bg-active hover:text-accent"
                    >
                      <ArrowUpFromLine className="h-3 w-3" />
                    </button>
                  )}
                  <span className="font-mono text-[10px] text-fg-subtle">{tag.targetHash.slice(0, 7)}</span>
                </div>
                )}
              />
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
          onToggle={() => onToggleSection('stashes')}
          actions={
            <>
              {(refs?.stashes.length ?? 0) > 0 && (
                <AppTooltip content={t.context.stashClearAll}>
                  <button
                    type="button"
                    onClick={() => act({ type: 'clearStashes' })}
                    className="flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-status-deletedBg hover:text-status-deleted"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </AppTooltip>
              )}
              <AppTooltip content={t.modals.stashTitle}>
                <button
                  type="button"
                  onClick={() => act({ type: 'openStashModal' })}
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
              (refs?.stashes ?? []).map((st) => (
                <button
                  key={st.ref}
                  type="button"
                  {...ctx('stash', st.ref)}
                  onClick={() => act({ type: 'inspectStash', ref: st.ref })}
                  className={cn(
                    'flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs text-left transition-colors',
                    activeStashRef === st.ref
                      ? 'bg-bg-selected text-fg-primary'
                      : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                  )}
                >
                  <Archive className="h-3 w-3 shrink-0 text-fg-muted" />
                  <span className="truncate flex-1" title={st.message}>
                    {st.message || st.ref}
                  </span>
                </button>
              ))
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
          onToggle={() => onToggleSection('remotes')}
          actions={
            <AppTooltip content={t.context.manageRemotes}>
              <button
                type="button"
                onClick={() => act({ type: 'openRemotesModal' })}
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
                <button
                  key={rm.name}
                  type="button"
                  {...ctx('remoteDef', rm.name)}
                  onClick={() => act({ type: 'openRemotesModal' })}
                  title={rm.fetchUrl}
                  className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs text-fg-secondary hover:bg-bg-hover hover:text-fg-primary text-left"
                >
                  <Globe className="h-3 w-3 shrink-0 text-status-renamed" />
                  <span className="truncate font-medium">{rm.name}</span>
                  <span className="truncate text-[10px] text-fg-subtle flex-1">{rm.fetchUrl}</span>
                </button>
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
          onToggle={() => onToggleSection('worktrees')}
          actions={
            <>
              <AppTooltip content={t.context.pruneWorktrees}>
                <button
                  type="button"
                  aria-label={t.context.pruneWorktrees}
                  onClick={() => act({ type: 'pruneWorktrees' })}
                  className="flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              </AppTooltip>
              <AppTooltip content={t.modals.addWorktreeTitle}>
                <button
                  type="button"
                  onClick={() => act({ type: 'openAddWorktree' })}
                  className="flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </AppTooltip>
            </>
          }
        />
        {sections.worktrees && (
          <div className="ml-[16.5px] border-l border-border-default pl-2 pr-1.5 py-0.5 space-y-0.5">
            {(refs?.worktrees ?? []).length === 0 ? (
              <div className="px-2 py-1 text-2xs text-fg-subtle">{t.nav.empty}</div>
            ) : (
              (refs?.worktrees ?? []).map((wt) => {
                const folderName = splitFilePath(wt.path).name || wt.path
                const isCurrent = repoPath && wt.path.toLowerCase() === repoPath.toLowerCase()
                return (
                  <button
                    key={wt.path}
                    type="button"
                    {...ctx('worktree', wt.path)}
                    onClick={() => !isCurrent && act({ type: 'openWorktree', path: wt.path })}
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
                      <span className="shrink-0 font-mono text-[10px] text-fg-subtle">{wt.branch}</span>
                    )}
                  </button>
                )
              })
            )}
          </div>
        )}
      </div>
    </>
  )
})

export function RepoSidebar({ protectedBranches }: { protectedBranches?: ReadonlySet<string> }) {
  const assistantAvailable = useAssistantAvailable()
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

  // The ref tree renders from deferred values: switching repos paints the view switcher, toolbar and
  // content first, then the (possibly hundreds of) branch / tag rows in an interruptible background pass.
  const treeRefs = useDeferredValue(refs)
  const treeRepoPath = useDeferredValue(repoPath)
  const [treeScrollEl, setTreeScrollEl] = useState<HTMLDivElement | null>(null)

  const [sections, setSections] = useState<SectionsState>({
    local: true,
    remote: true,
    tags: true,
    stashes: true,
    remotes: false,
    worktrees: false
  })

  const toggleSection = useCallback(
    (key: SectionKey) => setSections((prev) => ({ ...prev, [key]: !prev[key] })),
    []
  )

  const [ctxTarget, setCtxTarget] = useState<RefCtxTarget | null>(null)

  const doCheckout = async (target: string, isRemote = false, detach = false) => {
    if (!repoPath) return
    const res = await window.gitDesktop.checkout(repoPath, target, isRemote, detach)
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

  const doRebase = (targetRef: string) => {
    if (!repoPath) return
    requestRebase(targetRef, async () => {
      const res = await window.gitDesktop.rebase(repoPath, targetRef)
      if (handleGitResult(res, fmt(t.toast.rebaseSuccess, { target: targetRef }))) {
        await refreshActiveRepo(['status', 'refs', 'history'])
      } else {
        await refreshActiveRepo(['status'])
      }
    })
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

  const doPushAllTags = (remote = getTagRemote(refs)) => {
    if (repoPath) confirmPushAllTags(repoPath, remote)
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
    const remote = getTagRemote(refs)
    if (!repoPath || !remote) return
    openConfirm({
      title: t.modals.deleteRemoteTagTitle,
      description: fmt(t.modals.deleteRemoteTagDesc, { name: tag.name, remote }),
      danger: true,
      onConfirm: async () => {
        const res = await window.gitDesktop.deleteRemoteTag(repoPath, tag.name, remote)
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
    if (handleGitResult(res, msg) && action === 'pop' && selectedStashRef === stash.ref) {
      setActiveView('changes')
    }
    await refreshActiveRepo(['status', 'refs', 'stashes'])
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

  // Stable dispatcher for the memoized tree; always runs the latest handlers
  const actionsRef = useRef<(action: RefTreeAction) => void>(() => {})
  actionsRef.current = (action) => {
    switch (action.type) {
      case 'pruneWorktrees':
        if (repoPath) {
          openConfirm({
            title: t.context.pruneWorktrees,
            description: t.modals.pruneWorktreesDesc,
            onConfirm: async () => {
              const res = await window.gitDesktop.pruneWorktrees(repoPath)
              if (handleGitResult(res)) await refreshActiveRepo(['refs'])
            }
          })
        }
        break
      case 'checkout':
        void doCheckout(action.target, action.isRemote)
        break
      case 'jumpToCommit':
        void jumpToCommit(action.hash)
        break
      case 'pushTag':
        void doPushTag(action.name)
        break
      case 'pushAllTags':
        void doPushAllTags()
        break
      case 'inspectStash':
        void inspectStash(action.ref)
        break
      case 'clearStashes':
        doClearAllStashes()
        break
      case 'openWorktree':
        void addRepository(action.path)
        break
      case 'createBranch':
        openCreateBranch()
        break
      case 'createTag':
        openCreateTag('HEAD')
        break
      case 'openStashModal':
        setStashModalOpen(true)
        break
      case 'openRemotesModal':
        setRemotesModalOpen(true)
        break
      case 'openAddWorktree':
        setAddWorktreeModalOpen(true)
        break
    }
  }
  const act = useCallback((action: RefTreeAction) => actionsRef.current(action), [])

  // One context menu for the whole tree: resolve the right-clicked row, or suppress the menu
  // (and the native one) on empty space / section headers.
  const handleTreeContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>(`[${CTX_ATTR}]`)
    const target = row ? findCtxTarget(treeRefs, row.getAttribute(CTX_ATTR) ?? '') : null
    if (!target) {
      e.preventDefault()
      return
    }
    setCtxTarget(target)
  }

  const hasRemote = (refs?.remotes.length ?? 0) > 0

  const renderContextMenu = (target: RefCtxTarget) => {
    switch (target.kind) {
      case 'local': {
        const b = target.item
        return (
          <>
            {!b.current && (
              <ContextMenu.Item onSelect={() => void doCheckout(b.name)} className={ctxItemCls}>
                <GitBranch className="h-3.5 w-3.5 text-accent" />
                {t.context.checkoutBranch}
              </ContextMenu.Item>
            )}
            <ContextMenu.Item onSelect={() => void jumpToCommit(b.commitHash)} className={ctxItemCls}>
              <Crosshair className="h-3.5 w-3.5 text-fg-muted" />
              {t.context.jumpToCommit}
            </ContextMenu.Item>
            <ContextMenu.Item onSelect={() => openCreateBranch(b.name)} className={ctxItemCls}>
              <Plus className="h-3.5 w-3.5 text-fg-muted" />
              {t.context.createBranchHere}
            </ContextMenu.Item>
            <ContextMenu.Item onSelect={() => openRenameBranch(b.name)} className={ctxItemCls}>
              <Pencil className="h-3.5 w-3.5 text-fg-muted" />
              {t.context.renameBranch}
            </ContextMenu.Item>
            {!b.current && (
              <>
                <ContextMenu.Separator className="my-1 h-px bg-border-subtle" />
                <ContextMenu.Item onSelect={() => void doMerge(b.fullName)} className={ctxItemCls}>
                  <GitMerge className="h-3.5 w-3.5 text-fg-muted" />
                  {t.context.mergeIntoCurrent}
                </ContextMenu.Item>
                <ContextMenu.Item onSelect={() => void doRebase(b.fullName)} className={ctxItemCls}>
                  <GitPullRequestDraft className="h-3.5 w-3.5 text-fg-muted" />
                  {t.context.rebaseOnto}
                </ContextMenu.Item>
              </>
            )}
            <ContextMenu.Item onSelect={() => void copyText(b.name)} className={ctxItemCls}>
              <Copy className="h-3.5 w-3.5 text-fg-muted" />
              {t.context.copyBranchName}
            </ContextMenu.Item>
            {assistantAvailable && (
              <>
                <ContextMenu.Separator className="my-1 h-px bg-border-subtle" />
                <ContextMenu.Item
                  className={ctxItemCls}
                  onSelect={() => attachAssistantContext({ kind: 'ref', name: b.fullName })}
                >
                  <Bot className="h-3.5 w-3.5 shrink-0 text-accent" />
                  <span>{t.ai.attachContext}</span>
                </ContextMenu.Item>
              </>
            )}
            {!b.current && (
              <>
                <ContextMenu.Separator className="my-1 h-px bg-border-subtle" />
                <ContextMenu.Item onSelect={() => doDeleteBranch(b, false)} className={ctxDangerCls}>
                  <Trash2 className="h-3.5 w-3.5" />
                  {t.context.deleteBranch}
                </ContextMenu.Item>
              </>
            )}
          </>
        )
      }
      case 'remote': {
        const b = target.item
        return (
          <>
            <ContextMenu.Item onSelect={() => void doCheckout(b.name, true)} className={ctxItemCls}>
              <GitBranch className="h-3.5 w-3.5 text-accent" />
              {t.context.checkoutBranch}
            </ContextMenu.Item>
            <ContextMenu.Item onSelect={() => void jumpToCommit(b.commitHash)} className={ctxItemCls}>
              <Crosshair className="h-3.5 w-3.5 text-fg-muted" />
              {t.context.jumpToCommit}
            </ContextMenu.Item>
            <ContextMenu.Item onSelect={() => void doMerge(b.fullName)} className={ctxItemCls}>
              <GitMerge className="h-3.5 w-3.5 text-fg-muted" />
              {t.context.mergeIntoCurrent}
            </ContextMenu.Item>
            <ContextMenu.Item onSelect={() => void doRebase(b.fullName)} className={ctxItemCls}>
              <GitPullRequestDraft className="h-3.5 w-3.5 text-fg-muted" />
              {t.context.rebaseOnto}
            </ContextMenu.Item>
            <ContextMenu.Item onSelect={() => void copyText(b.name)} className={ctxItemCls}>
              <Copy className="h-3.5 w-3.5 text-fg-muted" />
              {t.context.copyBranchName}
            </ContextMenu.Item>
            {assistantAvailable && (
              <>
                <ContextMenu.Separator className="my-1 h-px bg-border-subtle" />
                <ContextMenu.Item
                  className={ctxItemCls}
                  onSelect={() => attachAssistantContext({ kind: 'ref', name: b.fullName })}
                >
                  <Bot className="h-3.5 w-3.5 shrink-0 text-accent" />
                  <span>{t.ai.attachContext}</span>
                </ContextMenu.Item>
              </>
            )}
            <ContextMenu.Separator className="my-1 h-px bg-border-subtle" />
            <ContextMenu.Item onSelect={() => doDeleteRemoteBranch(b)} className={ctxDangerCls}>
              <Trash2 className="h-3.5 w-3.5" />
              {t.context.deleteRemoteBranch}
            </ContextMenu.Item>
          </>
        )
      }
      case 'tag': {
        const tag = target.item
        return (
          <>
            <ContextMenu.Item onSelect={() => void jumpToCommit(tag.targetHash)} className={ctxItemCls}>
              <Crosshair className="h-3.5 w-3.5 text-accent" />
              {t.context.jumpToCommit}
            </ContextMenu.Item>
            {hasRemote && (
              <ContextMenu.Item onSelect={() => void doPushTag(tag.name)} className={ctxItemCls}>
                <ArrowUpFromLine className="h-3.5 w-3.5 text-fg-muted" />
                {t.context.pushTag}
              </ContextMenu.Item>
            )}
            <ContextMenu.Item onSelect={() => openCreateBranch(tag.targetHash)} className={ctxItemCls}>
              <Plus className="h-3.5 w-3.5 text-fg-muted" />
              {t.context.createBranchHere}
            </ContextMenu.Item>
            <ContextMenu.Item onSelect={() => void doCheckout(tag.targetHash, false, true)} className={ctxItemCls}>
              <GitCommitHorizontal className="h-3.5 w-3.5 text-fg-muted" />
              {t.context.checkoutCommit}
            </ContextMenu.Item>
            {assistantAvailable && (
              <>
                <ContextMenu.Separator className="my-1 h-px bg-border-subtle" />
                <ContextMenu.Item
                  className={ctxItemCls}
                  onSelect={() => attachAssistantContext({ kind: 'ref', name: `refs/tags/${tag.name}` })}
                >
                  <Bot className="h-3.5 w-3.5 shrink-0 text-accent" />
                  <span>{t.ai.attachContext}</span>
                </ContextMenu.Item>
              </>
            )}
            <ContextMenu.Separator className="my-1 h-px bg-border-subtle" />
            <ContextMenu.Item onSelect={() => doDeleteTag(tag)} className={ctxDangerCls}>
              <Trash2 className="h-3.5 w-3.5" />
              {t.context.deleteTag}
            </ContextMenu.Item>
            {hasRemote && (
              <ContextMenu.Item onSelect={() => doDeleteRemoteTag(tag)} className={ctxDangerCls}>
                <Trash2 className="h-3.5 w-3.5" />
                {t.context.deleteRemoteTag}
              </ContextMenu.Item>
            )}
          </>
        )
      }
      case 'stash': {
        const st = target.item
        return (
          <>
            <ContextMenu.Item onSelect={() => void inspectStash(st.ref)} className={ctxItemCls}>
              <FileDiff className="h-3.5 w-3.5 text-accent" />
              {t.context.stashView}
            </ContextMenu.Item>
            <ContextMenu.Item onSelect={() => void doStashAction(st, 'apply')} className={ctxItemCls}>
              <Play className="h-3.5 w-3.5 text-fg-muted" />
              {t.context.stashApply}
            </ContextMenu.Item>
            <ContextMenu.Item onSelect={() => void doStashAction(st, 'pop')} className={ctxItemCls}>
              <Archive className="h-3.5 w-3.5 text-fg-muted" />
              {t.context.stashPop}
            </ContextMenu.Item>
            <ContextMenu.Item onSelect={() => openStashBranch(st.ref)} className={ctxItemCls}>
              <GitBranch className="h-3.5 w-3.5 text-status-added" />
              {t.context.stashBranch}
            </ContextMenu.Item>
            {assistantAvailable && (
              <>
                <ContextMenu.Separator className="my-1 h-px bg-border-subtle" />
                <ContextMenu.Item
                  className={ctxItemCls}
                  onSelect={() => attachAssistantContext({ kind: 'stash', ref: st.ref })}
                >
                  <Bot className="h-3.5 w-3.5 shrink-0 text-accent" />
                  <span>{t.ai.attachContext}</span>
                </ContextMenu.Item>
              </>
            )}
            <ContextMenu.Separator className="my-1 h-px bg-border-subtle" />
            <ContextMenu.Item onSelect={() => void doStashAction(st, 'drop')} className={ctxDangerCls}>
              <Trash2 className="h-3.5 w-3.5" />
              {t.context.stashDrop}
            </ContextMenu.Item>
          </>
        )
      }
      case 'remoteDef': {
        const rm = target.item
        return (
          <>
            <ContextMenu.Item onSelect={() => void doFetchRemote(rm)} className={ctxItemCls}>
              <Download className="h-3.5 w-3.5 text-accent" />
              {t.context.fetchRemote}
            </ContextMenu.Item>
            <ContextMenu.Item onSelect={() => void doPushAllTags(rm.name)} className={ctxItemCls}>
              <ArrowUpFromLine className="h-3.5 w-3.5 text-fg-muted" />
              {t.context.pushAllTags}
            </ContextMenu.Item>
            <ContextMenu.Item onSelect={() => setRemotesModalOpen(true)} className={ctxItemCls}>
              <Settings2 className="h-3.5 w-3.5 text-fg-muted" />
              {t.context.manageRemotes}
            </ContextMenu.Item>
          </>
        )
      }
      case 'worktree': {
        const wt = target.item
        const isCurrent = repoPath && wt.path.toLowerCase() === repoPath.toLowerCase()
        return (
          <>
            {!isCurrent && (
              <ContextMenu.Item onSelect={() => void addRepository(wt.path)} className={ctxItemCls}>
                <FolderTree className="h-3.5 w-3.5 text-accent" />
                {t.context.openWorktree}
              </ContextMenu.Item>
            )}
            <ContextMenu.Item
              onSelect={() => void window.gitDesktop.showInExplorer(wt.path)}
              className={ctxItemCls}
            >
              <FolderOpen className="h-3.5 w-3.5 text-fg-muted" />
              {t.toolbar.showInExplorer}
            </ContextMenu.Item>
            <ContextMenu.Item
              onSelect={() => void window.gitDesktop.openInTerminal(wt.path)}
              className={ctxItemCls}
            >
              <Terminal className="h-3.5 w-3.5 text-fg-muted" />
              {t.toolbar.openTerminal}
            </ContextMenu.Item>
            {!wt.isMain && (
              <>
                <ContextMenu.Separator className="my-1 h-px bg-border-subtle" />
                <ContextMenu.Item onSelect={() => doRemoveWorktree(wt)} className={ctxDangerCls}>
                  <Trash2 className="h-3.5 w-3.5" />
                  {t.context.removeWorktree}
                </ContextMenu.Item>
              </>
            )}
          </>
        )
      }
    }
  }

  const changesCount = status?.totalChanges ?? 0
  const activeStashRef = activeView === 'stash' ? selectedStashRef : null
  const ctxMinWidth =
    ctxTarget?.kind === 'remoteDef' || ctxTarget?.kind === 'worktree' ? 'min-w-[190px]' : 'min-w-[200px]'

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

            <button
              type="button"
              onClick={() => setActiveView('ci')}
              className={cn(
                'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
                activeView === 'ci'
                  ? 'bg-bg-selected text-fg-primary'
                  : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
              )}
            >
              <Workflow className="h-3.5 w-3.5 shrink-0 text-status-modified" />
              <span className="truncate">{t.nav.ci}</span>
            </button>
          </>
        )}
      </div>

      {/* Collapsible Git reference tree (one shared context menu for every row) */}
      <ContextMenu.Root>
        <ContextMenu.Trigger asChild onContextMenu={handleTreeContextMenu}>
          <div ref={setTreeScrollEl} className="relative flex-1 overflow-y-auto py-1.5 space-y-1.5">
            <RefTree
              refs={treeRefs}
              repoPath={treeRepoPath}
              protectedBranches={treeRepoPath === repoPath ? protectedBranches : undefined}
              sections={sections}
              activeStashRef={activeStashRef}
              onToggleSection={toggleSection}
              act={act}
              scrollEl={treeScrollEl}
            />
          </div>
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Content
            className={cn(
              'ui-context-anim z-50 rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs',
              ctxMinWidth
            )}
          >
            {ctxTarget && renderContextMenu(ctxTarget)}
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>
    </nav>
  )
}
