import { create } from 'zustand'
import type {
  CommandLogEntry,
  CommitDetail,
  CommitNode,
  FileDiff,
  FileHistoryEntry,
  ReflogEntry,
  RefreshScope,
  RepoFileContent,
  RepoRefs,
  RepoStatus,
  RepoSummary,
  TaskStatusEvent
} from '@shared/git-types'
import {
  DEFAULT_FORGE_CONFIG,
  forgeRepoKey,
  sanitizeForgeConfig,
  type ForgeRepoTarget
} from '@shared/forge-types'
import type { AiAssistantContext } from '@shared/ai-types'
import type { FriendlyGitError } from '@shared/error-codes'
import { DEFAULT_SETTINGS, type AppSettings, type DiffViewMode, type LocaleCode, type ThemeMode } from '@shared/settings-types'
import type { UpdateStateSnapshot } from '@shared/updater-types'
import type { IpcResult } from '@shared/ipc'
import { decodeCommitGraph } from '@shared/commit-graph-codec'
import { applyAppearanceToDocument } from '@renderer/utils/appearance'

export type MainViewMode =
  | 'changes'
  | 'history'
  | 'files'
  | 'stash'
  | 'reflog'
  | 'file-history'
  | 'prs'
  | 'issues'
  | 'ci'

export type SettingsTab = 'appearance' | 'diff' | 'git' | 'forge' | 'ai' | 'general' | 'network' | 'storage' | 'about'

export interface SelectedChangeItem {
  path: string
  staged: boolean
  untracked?: boolean
}

export interface ConfirmDialogState {
  title: string
  description: string
  confirmLabel?: string
  danger?: boolean
  choices?: string[]
  onConfirm: (choice?: number) => Promise<void> | void
  onCancel?: () => void
}

export interface ToastItem {
  id: string
  kind: 'info' | 'success' | 'error'
  title: string
  detail?: string
  showLogAction?: boolean
  action?: {
    label: string
    onClick: () => void
  }
}

export interface WorkspaceDirtyState {
  repoPath: string | null
  dirtyFilePaths: string[]
  dirtyConflictFile: string | null
}

export interface DiskOverwriteEvent {
  repoPath: string
  paths: string[] | 'all'
  seq: number
}

interface AppState {
  // Persisted settings
  settings: AppSettings
  initialized: boolean

  // Multi-repo rail
  repoSummaries: RepoSummary[]

  // Active workspace data
  activeView: MainViewMode
  fileToOpen: RepoFileContent | null
  workspaceDirtyState: WorkspaceDirtyState
  diskOverwriteEvent: DiskOverwriteEvent | null
  assistantFileLine?: number
  assistantFileEndLine?: number
  assistantForgeJump?: { repoPath: string; context: Extract<AiAssistantContext, { kind: 'forgeItem' | 'ciJob' }> }
  assistantCiLogJump?: { repoPath: string; line: number; seq: number }
  assistantTerminalInsert?: { repoPath: string; command: string }
  assistantCurrentContext?: { repoPath: string; view: MainViewMode; context: AiAssistantContext }
  status: RepoStatus | null
  refs: RepoRefs | null
  forgeTarget: ForgeRepoTarget | null
  forgeSecretRevision: number
  loadingRepo: boolean

  // Changes view
  selectedChange: SelectedChangeItem | null
  activeDiff: FileDiff | null
  diffLoading: boolean
  selectedLineIds: string[]
  commitDrafts: Record<string, { subject: string; body: string }>

  // History view
  commitScope: 'all' | 'current'
  commitSearch: string
  commits: CommitNode[]
  commitsLoading: boolean
  commitLoadedLimit: number
  hasMoreCommits: boolean
  loadingMoreCommits: boolean
  selectedCommitHash: string | null
  scrollToCommitPulse: number
  selectedCommitDetail: CommitDetail | null
  selectedCommitFile: string | null
  commitFileDiff: FileDiff | null
  commitDiffLoading: boolean

  // Stash view
  selectedStashRef: string | null
  selectedStashDetail: CommitDetail | null
  selectedStashFile: string | null
  stashFileDiff: FileDiff | null
  stashDiffLoading: boolean

  // Reflog view
  reflogEntries: ReflogEntry[]
  reflogLoading: boolean

  // File History view
  fileHistoryPath: string | null
  fileHistoryEntries: FileHistoryEntry[]
  fileHistoryLoading: boolean
  selectedFileHistoryEntry: FileHistoryEntry | null
  fileHistoryDiff: FileDiff | null
  fileHistoryDiffLoading: boolean

  // Logs, tasks & notifications
  commandLogs: CommandLogEntry[]
  logDrawerOpen: boolean
  bottomDrawerTab: 'logs' | 'terminal'
  taskStatus: TaskStatusEvent | null
  toasts: ToastItem[]
  updateState: UpdateStateSnapshot | null

  // Modals
  confirmDialog: ConfirmDialogState | null
  createBranchModal: { open: boolean; startPoint?: string }
  renameBranchModal: { open: boolean; branchName?: string }
  mergeModalOpen: boolean
  createTagModal: { open: boolean; targetHash?: string }
  stashModalOpen: boolean
  discardModalOpen: boolean
  stashBranchModal: { open: boolean; stashRef?: string }
  cloneModalOpen: boolean
  initModalOpen: boolean
  remotesModalOpen: boolean
  addWorktreeModalOpen: boolean
  settingsModalOpen: boolean
  settingsModalTab: SettingsTab
  commandPaletteOpen: boolean
  onboardingModalOpen: boolean

  // Actions
  initApp: () => Promise<void>
  updateSettings: (partial: Partial<AppSettings>) => Promise<void>
  setTheme: (theme: ThemeMode) => Promise<void>
  setLocale: (locale: LocaleCode) => Promise<void>
  setDiffViewMode: (mode: DiffViewMode) => Promise<void>
  toggleIgnoreWhitespace: () => Promise<void>
  toggleCollapseUnchanged: () => Promise<void>
  toggleWordWrap: () => Promise<void>
  toggleRailCollapsed: () => Promise<void>
  toggleSidebarCollapsed: () => Promise<void>
  setSidebarCollapsed: (collapsed: boolean) => Promise<void>

  addRepository: (path?: string) => Promise<void>
  removeRepository: (repoPath: string, options?: { forceDiscardUnsaved?: boolean }) => Promise<void>
  toggleRepoFolder: (folderPath: string) => Promise<void>
  rescanRepoFolder: (folderPath: string) => Promise<void>
  removeRepoFolder: (folderPath: string, options?: { forceDiscardUnsaved?: boolean }) => Promise<void>
  selectRepository: (
    repoPath: string,
    options?: { openSidebar?: boolean; immediate?: boolean; forceDiscardUnsaved?: boolean }
  ) => Promise<void>
  setDirtyFilePaths: (repoPath: string, filePaths: string[]) => void
  setDirtyConflictFile: (repoPath: string, filePath: string | null) => void
  clearWorkspaceDirtyState: () => void
  notifyDiskOverwrite: (repoPath: string, paths: string[] | 'all') => void
  refreshRepoSummaries: () => Promise<void>
  refreshActiveRepo: (scopes?: RefreshScope[]) => Promise<void>

  setActiveView: (view: MainViewMode) => void
  openWorkingFile: (filePath: string, line?: number, endLine?: number) => Promise<void>
  detectForgeTarget: () => Promise<void>
  setForgeSecretRevision: (revision: number) => void
  setRepoForgeAccount: (repoPath: string, accountId: string | null) => Promise<void>
  selectChange: (item: SelectedChangeItem | null, options?: { silent?: boolean }) => Promise<void>
  reloadActiveDiff: () => Promise<void>
  toggleDiffLineSelection: (lineId: string) => void
  clearDiffLineSelection: () => void
  setCommitDraft: (repoPath: string, draft: { subject: string; body: string }) => void

  setCommitScope: (scope: 'all' | 'current') => Promise<void>
  setCommitSearch: (query: string) => Promise<void>
  loadCommitGraph: (options?: { keepLimit?: boolean }) => Promise<void>
  loadMoreCommits: (step?: number) => Promise<void>
  loadAllCommits: () => Promise<void>
  selectCommit: (hash: string | null) => Promise<void>
  jumpToCommit: (hashOrPrefix: string) => Promise<void>
  selectCommitFile: (filePath: string | null) => Promise<void>

  inspectStash: (stashRef: string) => Promise<void>
  selectStashFile: (filePath: string | null) => Promise<void>

  openReflog: () => Promise<void>
  loadReflog: () => Promise<void>
  openFileHistory: (filePath: string) => Promise<void>
  selectFileHistoryEntry: (entry: FileHistoryEntry | null) => Promise<void>

  // Logs & UI controls
  upsertCommandLog: (entry: CommandLogEntry) => void
  clearCommandLogs: () => Promise<void>
  /** AI assistant side panel on the right of the workspace */
  assistantOpen: boolean
  setAssistantOpen: (open: boolean) => void
  setLogDrawerOpen: (open: boolean) => void
  setBottomDrawerTab: (tab: 'logs' | 'terminal') => void
  toggleBottomDrawer: (tab: 'logs' | 'terminal') => void
  setTaskStatus: (status: TaskStatusEvent | null) => void
  setUpdateState: (state: UpdateStateSnapshot) => void
  pushToast: (toast: Omit<ToastItem, 'id'>) => void
  dismissToast: (id: string) => void
  handleGitResult: <T>(result: IpcResult<T>, successMessage?: string) => boolean

  // Modal triggers
  openConfirm: (dialog: ConfirmDialogState) => void
  closeConfirm: () => void
  acceptConfirm: (dialog: ConfirmDialogState, choice?: number) => Promise<void>
  openCreateBranch: (startPoint?: string) => void
  closeCreateBranch: () => void
  openRenameBranch: (branchName: string) => void
  closeRenameBranch: () => void
  setMergeModalOpen: (open: boolean) => void
  openCreateTag: (targetHash?: string) => void
  closeCreateTag: () => void
  setStashModalOpen: (open: boolean) => void
  setDiscardModalOpen: (open: boolean) => void
  openStashBranch: (stashRef: string) => void
  closeStashBranch: () => void
  setCloneModalOpen: (open: boolean) => void
  setInitModalOpen: (open: boolean) => void
  setRemotesModalOpen: (open: boolean) => void
  setAddWorktreeModalOpen: (open: boolean) => void
  setSettingsModalOpen: (open: boolean, tab?: SettingsTab) => void
  setSettingsModalTab: (tab: SettingsTab) => void
  setCommandPaletteOpen: (open: boolean) => void
  setOnboardingModalOpen: (open: boolean) => void
}

function formatErrorForLocale(err: FriendlyGitError, locale: LocaleCode): { title: string; detail: string } {
  return locale === 'zh-CN'
    ? { title: err.titleZh, detail: err.hintZh }
    : { title: err.titleEn, detail: err.hintEn }
}

const APPEARANCE_SETTING_KEYS: ReadonlyArray<keyof AppSettings> = [
  'theme',
  'colorTheme',
  'accentColor',
  'customColors',
  'layoutMode',
  'islandRadius',
  'glassEnabled',
  'glassIntensity',
  'uiFontPreset',
  'uiCustomFont',
  'uiFontSize',
  'monoFontPreset',
  'monoCustomFont',
  'monoFallbackFont',
  'codeFontSize',
  'tabSize'
]

/** Structural equality for JSON-shaped values (settings round-trip through IPC); key order ignored. */
function isDeepEqualJson(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) {
    const arrB = b as unknown[]
    return a.length === arrB.length && a.every((v, i) => isDeepEqualJson(v, arrB[i]))
  }
  const objA = a as Record<string, unknown>
  const objB = b as Record<string, unknown>
  // `undefined` members are dropped by IPC serialization, so treat them as absent
  const keysA = Object.keys(objA).filter((k) => objA[k] !== undefined)
  const keysB = Object.keys(objB).filter((k) => objB[k] !== undefined)
  return keysA.length === keysB.length && keysA.every((k) => isDeepEqualJson(objA[k], objB[k]))
}

function hasAppearanceChange(partial: Partial<AppSettings>): boolean {
  return APPEARANCE_SETTING_KEYS.some((key) => key in partial)
}

function isSameFileDiff(previous: FileDiff | null, next: FileDiff | null): boolean {
  if (!previous || !next) return previous === next
  const { hunks: previousHunks, ...previousMetadata } = previous
  const { hunks: nextHunks, ...nextMetadata } = next
  return isDeepEqualJson(previousMetadata, nextMetadata) &&
    (Boolean(next.rawDiffHash) || isDeepEqualJson(previousHunks, nextHunks))
}

interface RepoSnapshotCacheEntry {
  status: RepoStatus | null
  refs: RepoRefs | null
  forgeTarget: ForgeRepoTarget | null
  commits: CommitNode[]
  commitsLoaded: boolean
  hasMoreCommits: boolean
  commitLoadedLimit: number
  selectedChange: SelectedChangeItem | null
  activeDiff: FileDiff | null
}

const MAX_REPO_CACHE_SIZE = 20
const repoSnapshotCache = new Map<string, RepoSnapshotCacheEntry>()
let repoSwitchSeq = 0
let snapshotRepoPath: string | null = null
let statusRequestSeq = 0
let appliedStatusSeq = 0
let changeDiffSeq = 0
let commitGraphSeq = 0
let openWorkingFileSeq = 0
let repoSwitchTimer: ReturnType<typeof setTimeout> | null = null
let persistSwitchTimer: ReturnType<typeof setTimeout> | null = null
let commitsLoadedForRepo: string | null = null

function normRepoKey(repoPath: string): string {
  return repoPath.toLowerCase()
}

function saveRepoSnapshot(repoPath: string, entry: RepoSnapshotCacheEntry): void {
  const key = normRepoKey(repoPath)
  if (repoSnapshotCache.has(key)) {
    repoSnapshotCache.delete(key)
  }
  repoSnapshotCache.set(key, entry)
  if (repoSnapshotCache.size > MAX_REPO_CACHE_SIZE) {
    const oldestKey = repoSnapshotCache.keys().next().value
    if (oldestKey !== undefined) {
      repoSnapshotCache.delete(oldestKey)
    }
  }
}

function isSameRepo(a: string | null | undefined, b: string | null | undefined): boolean {
  return Boolean(a && b && a.toLowerCase() === b.toLowerCase())
}

function formatLockAge(ageMs: number, locale: LocaleCode): string {
  const totalSec = Math.max(0, Math.round(ageMs / 1000))
  if (totalSec < 60) {
    return locale === 'zh-CN' ? `${totalSec} 秒` : `${totalSec}s`
  }
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  if (mins < 60) {
    return locale === 'zh-CN'
      ? secs > 0
        ? `${mins} 分钟 ${secs} 秒`
        : `${mins} 分钟`
      : secs > 0
        ? `${mins}m ${secs}s`
        : `${mins}m`
  }
  const hours = Math.floor(mins / 60)
  const remMins = mins % 60
  return locale === 'zh-CN' ? `${hours} 小时 ${remMins} 分钟` : `${hours}h ${remMins}m`
}

let lastReportedUnsaved: boolean | null = null
let diskOverwriteSeq = 0

function syncWindowUnsavedState(state: WorkspaceDirtyState): void {
  const hasUnsaved = state.dirtyFilePaths.length > 0 || state.dirtyConflictFile !== null
  if (lastReportedUnsaved === hasUnsaved) return
  lastReportedUnsaved = hasUnsaved
  if (typeof window.gitDesktop.setWindowUnsavedState === 'function') {
    void window.gitDesktop.setWindowUnsavedState(hasUnsaved)
  }
}

const acceptedDialogs = new WeakSet<ConfirmDialogState>()

export const useAppStore = create<AppState>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  initialized: false,
  repoSummaries: [],
  activeView: 'changes',
  fileToOpen: null,
  workspaceDirtyState: { repoPath: null, dirtyFilePaths: [], dirtyConflictFile: null },
  diskOverwriteEvent: null,
  status: null,
  refs: null,
  forgeTarget: null,
  forgeSecretRevision: 0,
  loadingRepo: false,

  selectedChange: null,
  activeDiff: null,
  diffLoading: false,
  selectedLineIds: [],
  commitDrafts: {},

  commitScope: 'all',
  commitSearch: '',
  commits: [],
  commitsLoading: false,
  commitLoadedLimit: 400,
  hasMoreCommits: false,
  loadingMoreCommits: false,
  selectedCommitHash: null,
  scrollToCommitPulse: 0,
  selectedCommitDetail: null,
  selectedCommitFile: null,
  commitFileDiff: null,
  commitDiffLoading: false,

  selectedStashRef: null,
  selectedStashDetail: null,
  selectedStashFile: null,
  stashFileDiff: null,
  stashDiffLoading: false,

  reflogEntries: [],
  reflogLoading: false,

  fileHistoryPath: null,
  fileHistoryEntries: [],
  fileHistoryLoading: false,
  selectedFileHistoryEntry: null,
  fileHistoryDiff: null,
  fileHistoryDiffLoading: false,

  commandLogs: [],
  logDrawerOpen: false,
  bottomDrawerTab: 'logs',
  taskStatus: null,
  toasts: [],
  updateState: null,

  confirmDialog: null,
  createBranchModal: { open: false },
  renameBranchModal: { open: false },
  mergeModalOpen: false,
  createTagModal: { open: false },
  stashModalOpen: false,
  discardModalOpen: false,
  stashBranchModal: { open: false },
  cloneModalOpen: false,
  initModalOpen: false,
  remotesModalOpen: false,
  addWorktreeModalOpen: false,
  settingsModalOpen: false,
  settingsModalTab: 'appearance',
  commandPaletteOpen: false,
  onboardingModalOpen: false,

  initApp: async () => {
    const settings = await window.gitDesktop.getSettings()
    applyAppearanceToDocument(settings)
    const logs = await window.gitDesktop.getCommandLogs()
    set({
      settings,
      commandLogs: logs,
      initialized: true,
      onboardingModalOpen: !settings.onboardingCompleted
    })
    await get().refreshRepoSummaries()
    if (settings.activeRepoPath) {
      await get().selectRepository(settings.activeRepoPath, { immediate: true })
    }
  },

  updateSettings: async (partial) => {
    const shouldApplyAppearance = hasAppearanceChange(partial)
    set((state) => ({ settings: { ...state.settings, ...partial } }))
    if (shouldApplyAppearance) {
      applyAppearanceToDocument(get().settings)
    }
    const seqAtCall = repoSwitchSeq
    const next = await window.gitDesktop.updateSettings(partial)
    if (shouldApplyAppearance) {
      applyAppearanceToDocument(next)
    }
    const current = get().settings
    const confirmed =
      seqAtCall !== repoSwitchSeq && !('activeRepoPath' in partial)
        ? { ...next, activeRepoPath: current.activeRepoPath }
        : next
    // The optimistic update above usually already matches what the main process persisted. Skip the
    // no-op replace: a fresh `settings` object re-renders every `s.settings` subscriber (App, rails,
    // toolbar, modals) right in the first frames of whatever transition the change just started.
    if (!isDeepEqualJson(confirmed, current)) {
      set({ settings: confirmed })
    }
  },

  setTheme: async (theme) => {
    await get().updateSettings({ theme })
  },

  setLocale: async (locale) => {
    await get().updateSettings({ locale })
  },

  setDiffViewMode: async (diffViewMode) => {
    await get().updateSettings({ diffViewMode })
  },

  toggleIgnoreWhitespace: async () => {
    const next = !get().settings.ignoreWhitespace
    await get().updateSettings({ ignoreWhitespace: next })
    await get().reloadActiveDiff()
    const { selectedCommitFile, selectedStashFile } = get()
    if (selectedCommitFile) await get().selectCommitFile(selectedCommitFile)
    if (selectedStashFile) await get().selectStashFile(selectedStashFile)
  },

  toggleCollapseUnchanged: async () => {
    await get().updateSettings({ collapseUnchanged: !get().settings.collapseUnchanged })
  },

  toggleWordWrap: async () => {
    await get().updateSettings({ wordWrap: !get().settings.wordWrap })
  },

  toggleRailCollapsed: async () => {
    await get().updateSettings({ railCollapsed: !get().settings.railCollapsed })
  },

  toggleSidebarCollapsed: async () => {
    await get().updateSettings({ sidebarCollapsed: !get().settings.sidebarCollapsed })
  },

  setSidebarCollapsed: async (sidebarCollapsed) => {
    if (get().settings.sidebarCollapsed !== sidebarCollapsed) {
      await get().updateSettings({ sidebarCollapsed })
    }
  },

  addRepository: async (manualPath) => {
    const picked = manualPath ?? (await window.gitDesktop.pickRepoFolder())
    if (!picked) return
    const depth = get().settings.repoScanDepth ?? 2
    const res = await window.gitDesktop.scanRepoPath(picked, depth)
    if (!get().handleGitResult(res) || !res.data) return

    const resolution = res.data
    if (resolution.kind === 'repo') {
      const rootPath = resolution.rootPath
      const currentOpen = get().settings.openRepos
      const nextRepos = currentOpen.some((p) => p.toLowerCase() === rootPath.toLowerCase())
        ? currentOpen
        : [...currentOpen, rootPath]
      await get().updateSettings({ openRepos: nextRepos })
      await get().refreshRepoSummaries()
      await get().selectRepository(rootPath, { immediate: true })
      return
    }

    // Folder group containing discovered Git repositories
    const repoPaths = resolution.repos.map((r) => r.path)
    const existingFolders = get().settings.repoFolders ?? []
    const existingIdx = existingFolders.findIndex(
      (f) => f.path.toLowerCase() === resolution.rootPath.toLowerCase()
    )
    const nextGroup = {
      path: resolution.rootPath,
      name: resolution.rootName,
      collapsed: false,
      repos: repoPaths
    }
    const nextFolders =
      existingIdx >= 0
        ? existingFolders.map((f, idx) => (idx === existingIdx ? nextGroup : f))
        : [...existingFolders, nextGroup]

    const firstRepo = repoPaths[0] ?? get().settings.activeRepoPath
    await get().updateSettings({
      repoFolders: nextFolders
    })
    await get().refreshRepoSummaries()
    const isEn = get().settings.locale === 'en-US'
    get().pushToast({
      kind: 'success',
      title: isEn
        ? `Added folder ${resolution.rootName} (${repoPaths.length} repositories found)`
        : `已添加目录 ${resolution.rootName}，发现 ${repoPaths.length} 个 Git 仓库`
    })
    if (firstRepo) {
      await get().selectRepository(firstRepo, { immediate: true })
    }
  },

  removeRepository: async (repoPath, options) => {
    const { openRepos, repoFolders = [], activeRepoPath } = get().settings
    const dirty = get().workspaceDirtyState
    const hasUnsavedInRemoved =
      isSameRepo(activeRepoPath, repoPath) &&
      isSameRepo(dirty.repoPath, repoPath) &&
      (dirty.dirtyFilePaths.length > 0 || dirty.dirtyConflictFile !== null)
    if (!options?.forceDiscardUnsaved && hasUnsavedInRemoved) {
      const isEn = get().settings.locale === 'en-US'
      const parts: string[] = []
      if (dirty.dirtyFilePaths.length > 0) {
        parts.push(
          isEn
            ? `${dirty.dirtyFilePaths.length} unsaved file tab(s)`
            : `${dirty.dirtyFilePaths.length} 个未保存的文件标签`
        )
      }
      if (dirty.dirtyConflictFile) {
        parts.push(
          isEn
            ? `unsaved merge draft (${dirty.dirtyConflictFile})`
            : `冲突合并草稿（${dirty.dirtyConflictFile}）`
        )
      }
      get().openConfirm({
        title: isEn ? 'Unsaved changes in repository' : '存在未保存的编辑器修改',
        description: isEn
          ? `Removing this repository will discard ${parts.join('; ')}. Continue?`
          : `移除当前仓库将放弃 ${parts.join('；')}，是否继续？`,
        confirmLabel: isEn ? 'Discard & Remove' : '放弃并移除',
        danger: true,
        onConfirm: async () => {
          get().clearWorkspaceDirtyState()
          await get().removeRepository(repoPath, { forceDiscardUnsaved: true })
        }
      })
      return
    }
    const nextRepos = openRepos.filter((p) => p.toLowerCase() !== repoPath.toLowerCase())
    const allRemaining = [
      ...nextRepos,
      ...repoFolders.flatMap((f) => f.repos)
    ]
    const stillExists =
      activeRepoPath &&
      allRemaining.some((p) => p.toLowerCase() === activeRepoPath.toLowerCase())
    // Removing the active repo moves to its neighbor (the one that slides into its slot), like closing a browser tab
    const removedIndex = Math.max(
      0,
      openRepos.findIndex((p) => p.toLowerCase() === repoPath.toLowerCase())
    )
    const nextActive = stillExists
      ? activeRepoPath
      : (allRemaining[Math.min(removedIndex, allRemaining.length - 1)] ?? null)
    await get().updateSettings({ openRepos: nextRepos, activeRepoPath: nextActive })
    await get().refreshRepoSummaries()
    if (nextActive && nextActive !== activeRepoPath) {
      await get().selectRepository(nextActive, { immediate: true, forceDiscardUnsaved: true })
    } else if (!nextActive) {
      get().clearWorkspaceDirtyState()
      repoSwitchSeq += 1
      snapshotRepoPath = null
      if (repoSwitchTimer) {
        clearTimeout(repoSwitchTimer)
        repoSwitchTimer = null
      }
      commitsLoadedForRepo = null
      await window.gitDesktop.watchRepo(null)
      set({
        status: null,
        refs: null,
        commits: [],
        selectedChange: null,
        activeDiff: null,
        selectedCommitHash: null,
        selectedCommitDetail: null,
        commitFileDiff: null
      })
    }
    repoSnapshotCache.delete(normRepoKey(repoPath))
  },

  toggleRepoFolder: async (folderPath) => {
    const folders = get().settings.repoFolders ?? []
    const nextFolders = folders.map((f) =>
      f.path.toLowerCase() === folderPath.toLowerCase() ? { ...f, collapsed: !f.collapsed } : f
    )
    await get().updateSettings({ repoFolders: nextFolders })
  },

  rescanRepoFolder: async (folderPath) => {
    const folders = get().settings.repoFolders ?? []
    const target = folders.find((f) => f.path.toLowerCase() === folderPath.toLowerCase())
    if (!target) return
    const depth = Math.max(1, get().settings.repoScanDepth ?? 2)
    const res = await window.gitDesktop.scanRepoPath(folderPath, depth)
    const isEn = get().settings.locale === 'en-US'
    if (!res.ok || !res.data || res.data.repos.length === 0) {
      get().pushToast({
        kind: 'info',
        title: isEn
          ? `No Git repositories found inside ${target.name}`
          : `目录 ${target.name} 下未发现 Git 仓库`
      })
      return
    }
    const repoPaths = res.data.repos.map((r) => r.path)
    const nextFolders = folders.map((f) =>
      f.path.toLowerCase() === folderPath.toLowerCase()
        ? { ...f, repos: repoPaths, collapsed: false }
        : f
    )
    await get().updateSettings({ repoFolders: nextFolders })
    await get().refreshRepoSummaries()
    get().pushToast({
      kind: 'success',
      title: isEn
        ? `Rescanned ${target.name} (${repoPaths.length} repositories)`
        : `已刷新目录 ${target.name}，当前共 ${repoPaths.length} 个 Git 仓库`
    })
  },

  removeRepoFolder: async (folderPath, options) => {
    const { openRepos, repoFolders = [], activeRepoPath } = get().settings
    const removedFolder = repoFolders.find(
      (f) => f.path.toLowerCase() === folderPath.toLowerCase()
    )
    const nextFolders = repoFolders.filter(
      (f) => f.path.toLowerCase() !== folderPath.toLowerCase()
    )
    const allRemaining = [...openRepos, ...nextFolders.flatMap((f) => f.repos)]
    const activeStillPresent =
      activeRepoPath &&
      allRemaining.some((p) => p.toLowerCase() === activeRepoPath.toLowerCase())
    const dirty = get().workspaceDirtyState
    const hasUnsavedInRemoved =
      !activeStillPresent &&
      Boolean(activeRepoPath) &&
      isSameRepo(dirty.repoPath, activeRepoPath) &&
      (dirty.dirtyFilePaths.length > 0 || dirty.dirtyConflictFile !== null)
    if (!options?.forceDiscardUnsaved && hasUnsavedInRemoved) {
      const isEn = get().settings.locale === 'en-US'
      const parts: string[] = []
      if (dirty.dirtyFilePaths.length > 0) {
        parts.push(
          isEn
            ? `${dirty.dirtyFilePaths.length} unsaved file tab(s)`
            : `${dirty.dirtyFilePaths.length} 个未保存的文件标签`
        )
      }
      if (dirty.dirtyConflictFile) {
        parts.push(
          isEn
            ? `unsaved merge draft (${dirty.dirtyConflictFile})`
            : `冲突合并草稿（${dirty.dirtyConflictFile}）`
        )
      }
      get().openConfirm({
        title: isEn ? 'Unsaved changes in repository' : '存在未保存的编辑器修改',
        description: isEn
          ? `Removing this folder will close the active repository and discard ${parts.join('; ')}. Continue?`
          : `移除此文件夹将关闭当前仓库并放弃 ${parts.join('；')}，是否继续？`,
        confirmLabel: isEn ? 'Discard & Remove' : '放弃并移除',
        danger: true,
        onConfirm: async () => {
          get().clearWorkspaceDirtyState()
          await get().removeRepoFolder(folderPath, { forceDiscardUnsaved: true })
        }
      })
      return
    }
    const nextActive = activeStillPresent ? activeRepoPath : (allRemaining[0] ?? null)
    await get().updateSettings({ repoFolders: nextFolders, activeRepoPath: nextActive })
    await get().refreshRepoSummaries()
    if (nextActive && nextActive !== activeRepoPath) {
      await get().selectRepository(nextActive, { immediate: true, forceDiscardUnsaved: true })
    } else if (!nextActive) {
      get().clearWorkspaceDirtyState()
      repoSwitchSeq += 1
      snapshotRepoPath = null
      if (repoSwitchTimer) {
        clearTimeout(repoSwitchTimer)
        repoSwitchTimer = null
      }
      commitsLoadedForRepo = null
      await window.gitDesktop.watchRepo(null)
      set({
        status: null,
        refs: null,
        commits: [],
        selectedChange: null,
        activeDiff: null,
        selectedCommitHash: null,
        selectedCommitDetail: null,
        commitFileDiff: null
      })
    }
    for (const childRepo of removedFolder?.repos ?? []) {
      repoSnapshotCache.delete(normRepoKey(childRepo))
    }
  },

  selectRepository: async (repoPath, options) => {
    const prevState = get()
    const prevRepoPath = snapshotRepoPath
    if (
      !options?.forceDiscardUnsaved &&
      prevState.settings.activeRepoPath &&
      !isSameRepo(prevState.settings.activeRepoPath, repoPath)
    ) {
      const dirty = prevState.workspaceDirtyState
      if (
        isSameRepo(dirty.repoPath, prevState.settings.activeRepoPath) &&
        (dirty.dirtyFilePaths.length > 0 || dirty.dirtyConflictFile !== null)
      ) {
        const isEn = prevState.settings.locale === 'en-US'
        const parts: string[] = []
        if (dirty.dirtyFilePaths.length > 0) {
          parts.push(
            isEn
              ? `${dirty.dirtyFilePaths.length} unsaved file tab(s)`
              : `${dirty.dirtyFilePaths.length} 个未保存的文件标签`
          )
        }
        if (dirty.dirtyConflictFile) {
          parts.push(
            isEn
              ? `unsaved merge draft (${dirty.dirtyConflictFile})`
              : `冲突合并草稿（${dirty.dirtyConflictFile}）`
          )
        }
        get().openConfirm({
          title: isEn ? 'Discard unsaved edits and switch repository?' : '放弃未保存的修改并切换仓库？',
          description: isEn
            ? `The current repository has ${parts.join('; ')}. Switching repositories will discard them.`
            : `当前仓库存在 ${parts.join('；')}。切换仓库将卸载编辑器并放弃这些草稿。`,
          confirmLabel: isEn ? 'Discard & Switch' : '放弃并切换',
          danger: true,
          onConfirm: async () => {
            get().clearWorkspaceDirtyState()
            await get().selectRepository(repoPath, { ...options, forceDiscardUnsaved: true })
          }
        })
        return
      }
    }
    if (prevRepoPath && !isSameRepo(prevRepoPath, repoPath)) {
      get().clearWorkspaceDirtyState()
      saveRepoSnapshot(prevRepoPath, {
        status: prevState.status,
        refs: prevState.refs,
        forgeTarget: prevState.forgeTarget,
        commits: prevState.commits,
        commitsLoaded: commitsLoadedForRepo === normRepoKey(prevRepoPath),
        hasMoreCommits: prevState.hasMoreCommits,
        commitLoadedLimit: prevState.commitLoadedLimit,
        selectedChange: prevState.selectedChange,
        activeDiff: prevState.diffLoading ? null : prevState.activeDiff
      })
    }

    const seq = ++repoSwitchSeq
    snapshotRepoPath = repoPath
    if (repoSwitchTimer) {
      clearTimeout(repoSwitchTimer)
      repoSwitchTimer = null
    }
    if (persistSwitchTimer) {
      clearTimeout(persistSwitchTimer)
      persistSwitchTimer = null
    }

    const cached = repoSnapshotCache.get(normRepoKey(repoPath))
    const configured = prevState.settings.historyLimit
    const defaultLimit = configured === 0 ? 0 : configured || 400
    const nextSidebarCollapsed = options?.openSidebar
      ? false
      : prevState.settings.sidebarCollapsed

    commitsLoadedForRepo = cached?.commitsLoaded ? normRepoKey(repoPath) : null

    // Instant optimistic UI switch (zero await before highlighting or restoring cached snapshot)
    set((state) => ({
      settings: {
        ...state.settings,
        activeRepoPath: repoPath,
        sidebarCollapsed: nextSidebarCollapsed
      },
      loadingRepo: !cached,
      fileToOpen: null,
      assistantCurrentContext: undefined,
      assistantForgeJump: undefined,
      assistantCiLogJump: undefined,
      assistantTerminalInsert: undefined,
      status: cached ? cached.status : null,
      refs: cached ? cached.refs : null,
      forgeTarget: cached ? cached.forgeTarget : null,
      commits: cached ? cached.commits : [],
      commitsLoading: false,
      commitLoadedLimit: cached ? cached.commitLoadedLimit : defaultLimit,
      hasMoreCommits: cached ? cached.hasMoreCommits : false,
      selectedChange: cached?.selectedChange ?? null,
      activeDiff: cached?.activeDiff ?? null,
      diffLoading: false,
      selectedLineIds: [],
      selectedCommitHash: null,
      selectedCommitDetail: null,
      selectedCommitFile: null,
      commitFileDiff: null,
      commitDiffLoading: false,
      selectedStashRef: null,
      selectedStashDetail: null,
      selectedStashFile: null,
      stashFileDiff: null,
      reflogEntries: [],
      reflogLoading: false
    }))

    // Debounce persisting activeRepoPath (and sidebar state) to disk so rapid clicks only write once
    const persistPartial: Partial<AppSettings> = {
      activeRepoPath: repoPath,
      ...(options?.openSidebar && prevState.settings.sidebarCollapsed
        ? { sidebarCollapsed: false }
        : {})
    }
    const persistDelay = options?.immediate ? 0 : 240
    persistSwitchTimer = setTimeout(() => {
      persistSwitchTimer = null
      if (seq !== repoSwitchSeq) return
      void window.gitDesktop.updateSettings(persistPartial)
    }, persistDelay)

    // Debounce heavy Git commands & chokidar watcher switch while user is rapidly clicking
    const settleDelay = options?.immediate ? 0 : 120
    await new Promise<void>((resolve) => {
      repoSwitchTimer = setTimeout(() => {
        repoSwitchTimer = null
        if (seq !== repoSwitchSeq) {
          resolve()
          return
        }
        void (async () => {
          // Switch file watcher without blocking initial status/refs fetch
          void window.gitDesktop.watchRepo(repoPath)

          const curView = get().activeView
          const scopes: RefreshScope[] =
            curView === 'history' ? ['status', 'refs', 'history'] : ['status', 'refs']

          await get().refreshActiveRepo(scopes)
          if (seq === repoSwitchSeq) {
            set({ loadingRepo: false })
          }
          resolve()
        })()
      }, settleDelay)
    })
  },

  refreshRepoSummaries: async () => {
    const { openRepos, repoFolders = [] } = get().settings
    const seen = new Set<string>()
    const paths: string[] = []
    for (const p of [...openRepos, ...repoFolders.flatMap((f) => f.repos)]) {
      const key = p.toLowerCase()
      if (!seen.has(key)) {
        seen.add(key)
        paths.push(p)
      }
    }
    if (paths.length === 0) {
      set({ repoSummaries: [] })
      return
    }
    const summaries = await window.gitDesktop.listRepoSummaries(paths)
    set({ repoSummaries: summaries })
  },

  refreshActiveRepo: async (scopes = ['status', 'refs', 'history']) => {
    const repoPath = get().settings.activeRepoPath
    if (!repoPath) return
    const seq = repoSwitchSeq
    const scopeSet = new Set(scopes)

    const tasks: Array<Promise<void>> = []

    if (scopeSet.has('status')) {
      tasks.push(
        (async () => {
          const statusSeq = ++statusRequestSeq
          const res = await window.gitDesktop.getStatus(repoPath)
          if (seq !== repoSwitchSeq || !isSameRepo(get().settings.activeRepoPath, repoPath)) return
          if (res.ok && res.data && statusSeq > appliedStatusSeq) {
            appliedStatusSeq = statusSeq
            const status = res.data
            // Switching back to a cached repo usually fetches exactly what is already shown: skip the
            // no-op replace so the changes list / toolbar / status bar don't re-render for nothing.
            if (!isDeepEqualJson(status, get().status)) {
              set({ status })
            }

            // Keep rail summary fresh for active repo (only when something actually changed)
            const summary = get().repoSummaries.find((item) => isSameRepo(item.path, repoPath))
            if (
              summary &&
              (summary.branch !== status.branch ||
                summary.detached !== status.detached ||
                summary.changesCount !== status.totalChanges ||
                summary.ahead !== status.ahead ||
                summary.behind !== status.behind ||
                !summary.exists)
            ) {
              set((state) => ({
                repoSummaries: state.repoSummaries.map((item) =>
                  isSameRepo(item.path, repoPath)
                    ? {
                        ...item,
                        branch: status.branch,
                        detached: status.detached,
                        changesCount: status.totalChanges,
                        ahead: status.ahead,
                        behind: status.behind,
                        exists: true
                      }
                    : item
                )
              }))
            }

            // Maintain or auto-pick first changed file when viewing Changes
            const prev = get().selectedChange
            const allUnstaged = [...status.conflicted, ...status.unstaged, ...status.untracked]
            const existsPrev = prev
              ? prev.staged
                ? status.staged.some((f) => f.path === prev.path)
                : allUnstaged.some((f) => f.path === prev.path)
              : false

            if (get().activeView !== 'changes' && !existsPrev) {
              if (prev) await get().selectChange(null)
              return
            }

            if (existsPrev && prev) {
              const updatedUntracked = status.untracked.some((f) => f.path === prev.path)
              await get().selectChange(
                { ...prev, untracked: !prev.staged && updatedUntracked },
                { silent: true }
              )
            } else if (allUnstaged.length > 0) {
              const first = allUnstaged[0]
              await get().selectChange({
                path: first.path,
                staged: false,
                untracked: first.status === 'untracked'
              })
            } else if (status.staged.length > 0) {
              await get().selectChange({
                path: status.staged[0].path,
                staged: true,
                untracked: false
              })
            } else {
              if (prev) await get().selectChange(null)
            }
          }
        })()
      )
    }

    if (scopeSet.has('refs') || scopeSet.has('stashes')) {
      tasks.push(
        (async () => {
          const res = await window.gitDesktop.getRefs(repoPath)
          if (seq !== repoSwitchSeq || !isSameRepo(get().settings.activeRepoPath, repoPath)) return
          const refs = res.ok && res.data ? res.data : null
          // Forge detection reuses the remotes just fetched (no second full ref listing in main)
          const forgeRes = await window.gitDesktop.forgeDetectRepo(repoPath, refs?.remoteDetails)
          if (seq !== repoSwitchSeq || !isSameRepo(get().settings.activeRepoPath, repoPath)) return
          const forgeTarget = forgeRes.ok ? (forgeRes.data ?? null) : null

          // One store update for refs + forge (the nav sidebar subscribes to both), and none at all
          // when a cached repo's refs are unchanged: re-rendering hundreds of tags is the expensive part.
          const patch: Partial<AppState> = {}
          if (refs && !isDeepEqualJson(refs, get().refs)) patch.refs = refs
          if (!isDeepEqualJson(forgeTarget, get().forgeTarget)) patch.forgeTarget = forgeTarget
          const curView = get().activeView
          if (!forgeTarget && (curView === 'prs' || curView === 'issues' || curView === 'ci')) {
            patch.activeView = 'changes'
          }
          if (Object.keys(patch).length > 0) set(patch)
        })()
      )
    }

    if (scopeSet.has('history')) {
      tasks.push(get().loadCommitGraph({ keepLimit: true }))
    }

    await Promise.all(tasks)
  },

  setActiveView: (activeView) => {
    openWorkingFileSeq += 1
    set({ activeView, fileToOpen: null })
    const state = get()
    const repoPath = state.settings.activeRepoPath
    if (!repoPath) return

    if (activeView === 'history' && commitsLoadedForRepo !== normRepoKey(repoPath)) {
      void get().loadCommitGraph({ keepLimit: true })
    } else if (activeView === 'changes' && !state.selectedChange && state.status) {
      const status = state.status
      const allUnstaged = [...status.conflicted, ...status.unstaged, ...status.untracked]
      if (allUnstaged.length > 0) {
        const first = allUnstaged[0]
        void get().selectChange({
          path: first.path,
          staged: false,
          untracked: first.status === 'untracked'
        })
      } else if (status.staged.length > 0) {
        void get().selectChange({
          path: status.staged[0].path,
          staged: true,
          untracked: false
        })
      }
    }
  },

  openWorkingFile: async (filePath, line, endLine) => {
    const repoPath = get().settings.activeRepoPath
    if (!repoPath) return
    const repoSeq = repoSwitchSeq
    const requestSeq = ++openWorkingFileSeq
    let result = await window.gitDesktop.fsReadFile(repoPath, filePath)
    if (
      requestSeq !== openWorkingFileSeq ||
      repoSeq !== repoSwitchSeq ||
      get().settings.activeRepoPath !== repoPath
    ) return
    if ((!result.ok || !result.data) && !filePath.includes('/') && !filePath.includes('\\')) {
      const search = await window.gitDesktop.fsSearchFiles(repoPath, filePath)
      if (
        requestSeq !== openWorkingFileSeq ||
        repoSeq !== repoSwitchSeq ||
        get().settings.activeRepoPath !== repoPath
      ) return
      const targetLower = filePath.toLowerCase()
      const exactMatches = search.ok && search.data
        ? search.data.filter(
            (entry) => entry.kind === 'file' && entry.name.toLowerCase() === targetLower
          )
        : []
      if (exactMatches.length === 1) {
        result = await window.gitDesktop.fsReadFile(repoPath, exactMatches[0].relPath)
        if (
          requestSeq !== openWorkingFileSeq ||
          repoSeq !== repoSwitchSeq ||
          get().settings.activeRepoPath !== repoPath
        ) return
      }
    }
    if (!get().handleGitResult(result) || !result.data) return
    set({
      activeView: 'files',
      fileToOpen: result.data,
      assistantFileLine: line,
      assistantFileEndLine: endLine
    })
  },

  detectForgeTarget: async () => {
    const repoPath = get().settings.activeRepoPath
    if (!repoPath) {
      set({ forgeTarget: null })
      return
    }
    const seq = repoSwitchSeq
    const res = await window.gitDesktop.forgeDetectRepo(repoPath)
    if (seq !== repoSwitchSeq || get().settings.activeRepoPath !== repoPath) return
    const target = res.ok ? (res.data ?? null) : null
    const curView = get().activeView
    const patch: Partial<AppState> = {}
    if (!isDeepEqualJson(target, get().forgeTarget)) patch.forgeTarget = target
    if (!target && (curView === 'prs' || curView === 'issues' || curView === 'ci')) {
      patch.activeView = 'changes'
    }
    if (Object.keys(patch).length > 0) set(patch)
  },

  setForgeSecretRevision: (revision) => set({ forgeSecretRevision: revision }),

  setRepoForgeAccount: async (repoPath, accountId) => {
    const currentForge = get().settings.forge ?? DEFAULT_FORGE_CONFIG
    const key = forgeRepoKey(repoPath)
    const nextRepoAccounts = { ...currentForge.repoAccounts }
    if (accountId) {
      nextRepoAccounts[key] = accountId
    } else {
      delete nextRepoAccounts[key]
    }
    const sanitized = sanitizeForgeConfig({
      accounts: currentForge.accounts,
      repoAccounts: nextRepoAccounts
    })
    await get().updateSettings({ forge: sanitized })
    if (isSameRepo(get().settings.activeRepoPath, repoPath)) {
      await get().detectForgeTarget()
    }
  },

  selectChange: async (item, options) => {
    const repoPath = get().settings.activeRepoPath
    const repoSeq = repoSwitchSeq
    const diffSeq = ++changeDiffSeq
    if (!repoPath || !item) {
      set({ selectedChange: null, activeDiff: null, diffLoading: false, selectedLineIds: [] })
      return
    }
    const current = get().selectedChange
    const silent = options?.silent && current?.path === item.path && current.staged === item.staged
    if (!silent) {
      set({ selectedChange: item, diffLoading: true, selectedLineIds: [] })
    } else if (current?.untracked !== item.untracked) {
      set({ selectedChange: item })
    }
    const isCurrent = () =>
      repoSeq === repoSwitchSeq && diffSeq === changeDiffSeq &&
      isSameRepo(get().settings.activeRepoPath, repoPath)
    try {
      const res = await window.gitDesktop.getFileDiff(repoPath, item.path, {
        staged: item.staged,
        untracked: item.untracked,
        ignoreWhitespace: get().settings.ignoreWhitespace,
        contextLines: get().settings.diffContextLines
      })
      if (!isCurrent()) return
      if (!res.ok && silent && !get().diffLoading) return
      const next = res.ok ? (res.data ?? null) : null
      if (!isSameFileDiff(get().activeDiff, next)) {
        set({ activeDiff: next, selectedLineIds: [], diffLoading: false })
      }
    } finally {
      if (isCurrent() && get().diffLoading) set({ diffLoading: false })
    }
  },

  reloadActiveDiff: async () => {
    const current = get().selectedChange
    if (current) {
      await get().selectChange(current)
    }
  },

  toggleDiffLineSelection: (lineId) => {
    set((state) => {
      const exists = state.selectedLineIds.includes(lineId)
      return {
        selectedLineIds: exists
          ? state.selectedLineIds.filter((id) => id !== lineId)
          : [...state.selectedLineIds, lineId]
      }
    })
  },

  clearDiffLineSelection: () => set({ selectedLineIds: [] }),

  setCommitDraft: (repoPath, draft) =>
    set((state) => ({
      commitDrafts: {
        ...state.commitDrafts,
        [repoPath.toLowerCase()]: draft
      }
    })),

  setCommitScope: async (commitScope) => {
    set({ commitScope })
    await get().loadCommitGraph()
  },

  setCommitSearch: async (commitSearch) => {
    set({ commitSearch })
    await get().loadCommitGraph()
  },

  loadCommitGraph: async (options) => {
    const repoPath = get().settings.activeRepoPath
    if (!repoPath) return
    const seq = repoSwitchSeq
    const graphSeq = ++commitGraphSeq
    const configuredLimit = get().settings.historyLimit
    const baseLimit = configuredLimit === 0 ? 0 : configuredLimit || 400
    const targetLimit = options?.keepLimit ? get().commitLoadedLimit : baseLimit
    const search = get().commitSearch.trim()
    const probeLimit = targetLimit > 0 && !search ? targetLimit + 1 : targetLimit

    set({ commitsLoading: true, commitLoadedLimit: targetLimit })
    const res = await window.gitDesktop.getCommitGraph(repoPath, {
      scope: get().commitScope,
      search,
      limit: probeLimit
    })
    if (seq !== repoSwitchSeq || graphSeq !== commitGraphSeq ||
        !isSameRepo(get().settings.activeRepoPath, repoPath)) return
    if (res.ok && res.data) {
      const raw = decodeCommitGraph(res.data)
      const hasMore = targetLimit > 0 && !search && raw.length > targetLimit
      const commits = hasMore ? raw.slice(0, targetLimit) : raw
      commitsLoadedForRepo = normRepoKey(repoPath)
      set({ commits, commitsLoading: false, hasMoreCommits: hasMore })
      const currentSelected = get().selectedCommitHash
      if (currentSelected && commits.some((c) => c.hash === currentSelected)) {
        if (get().selectedCommitDetail?.hash !== currentSelected) {
          await get().selectCommit(currentSelected)
        }
      } else if (commits.length > 0) {
        await get().selectCommit(commits[0].hash)
      } else {
        set({
          selectedCommitHash: null,
          selectedCommitDetail: null,
          selectedCommitFile: null,
          commitFileDiff: null,
          commitDiffLoading: false
        })
      }
    } else {
      set({ commitsLoading: false })
    }
  },

  loadMoreCommits: async (step = 500) => {
    const repoPath = get().settings.activeRepoPath
    if (!repoPath || get().loadingMoreCommits || !get().hasMoreCommits) return
    const curLimit = get().commitLoadedLimit || 400
    const nextLimit = curLimit + step
    const search = get().commitSearch.trim()
    set({ loadingMoreCommits: true })
    try {
      const res = await window.gitDesktop.getCommitGraph(repoPath, {
        scope: get().commitScope,
        search,
        limit: nextLimit + 1
      })
      if (get().settings.activeRepoPath !== repoPath) return
      if (res.ok && res.data) {
        const raw = decodeCommitGraph(res.data)
        const hasMore = raw.length > nextLimit
        const commits = hasMore ? raw.slice(0, nextLimit) : raw
        set({
          commits,
          commitLoadedLimit: nextLimit,
          hasMoreCommits: hasMore,
          loadingMoreCommits: false
        })
      } else {
        set({ loadingMoreCommits: false })
      }
    } catch {
      set({ loadingMoreCommits: false })
    }
  },

  loadAllCommits: async () => {
    const repoPath = get().settings.activeRepoPath
    if (!repoPath || get().loadingMoreCommits) return
    const search = get().commitSearch.trim()
    set({ loadingMoreCommits: true })
    try {
      const res = await window.gitDesktop.getCommitGraph(repoPath, {
        scope: get().commitScope,
        search,
        limit: 0
      })
      if (get().settings.activeRepoPath !== repoPath) return
      if (res.ok && res.data) {
        set({
          commits: decodeCommitGraph(res.data),
          commitLoadedLimit: 0,
          hasMoreCommits: false,
          loadingMoreCommits: false
        })
      } else {
        set({ loadingMoreCommits: false })
      }
    } catch {
      set({ loadingMoreCommits: false })
    }
  },

  selectCommit: async (hash) => {
    const repoPath = get().settings.activeRepoPath
    const seq = repoSwitchSeq
    if (!repoPath || !hash) {
      set({
        selectedCommitHash: null,
        selectedCommitDetail: null,
        selectedCommitFile: null,
        commitFileDiff: null,
        commitDiffLoading: false
      })
      return
    }
    const previousDetail = get().selectedCommitDetail
    set({ selectedCommitHash: hash })
    const res = await window.gitDesktop.getCommitDetail(repoPath, hash)
    const { selectedCommitHash, selectedCommitDetail } = get()
    if (
      seq !== repoSwitchSeq ||
      !isSameRepo(get().settings.activeRepoPath, repoPath) ||
      selectedCommitHash !== hash ||
      (selectedCommitDetail !== previousDetail && selectedCommitDetail?.hash === hash)
    ) {
      return
    }
    if (res.ok && res.data) {
      const detail = res.data
      set({ selectedCommitDetail: detail })
      const firstFile = detail.files[0]?.path ?? null
      await get().selectCommitFile(firstFile)
    }
  },

  jumpToCommit: async (hashOrPrefix) => {
    const repoPath = get().settings.activeRepoPath
    set({ activeView: 'history' })
    if (repoPath && commitsLoadedForRepo !== normRepoKey(repoPath)) {
      await get().loadCommitGraph({ keepLimit: true })
    }
    let commits = get().commits
    let match = commits.find(
      (c) => c.hash === hashOrPrefix || c.hash.startsWith(hashOrPrefix)
    )
    if (!match && (get().commitScope !== 'all' || get().commitSearch)) {
      set({ commitScope: 'all', commitSearch: '' })
      await get().loadCommitGraph()
      commits = get().commits
      match = commits.find(
        (c) => c.hash === hashOrPrefix || c.hash.startsWith(hashOrPrefix)
      )
    }
    if (match) {
      await get().selectCommit(match.hash)
      set((s) => ({ scrollToCommitPulse: s.scrollToCommitPulse + 1 }))
    }
  },

  selectCommitFile: async (filePath) => {
    const repoPath = get().settings.activeRepoPath
    const seq = repoSwitchSeq
    const hash = get().selectedCommitHash
    if (!repoPath || !hash || !filePath) {
      set({ selectedCommitFile: null, commitFileDiff: null, commitDiffLoading: false })
      return
    }
    set({ selectedCommitFile: filePath, commitDiffLoading: true })
    const res = await window.gitDesktop.getCommitFileDiff(
      repoPath,
      hash,
      filePath,
      get().settings.ignoreWhitespace,
      get().settings.diffContextLines
    )
    if (
      seq !== repoSwitchSeq ||
      !isSameRepo(get().settings.activeRepoPath, repoPath) ||
      get().selectedCommitFile !== filePath ||
      get().selectedCommitHash !== hash
    ) {
      return
    }
    set({
      commitFileDiff: res.ok ? (res.data ?? null) : null,
      commitDiffLoading: false
    })
  },

  inspectStash: async (stashRef) => {
    const repoPath = get().settings.activeRepoPath
    if (!repoPath) return
    set({
      activeView: 'stash',
      selectedStashRef: stashRef,
      selectedStashDetail: null,
      selectedStashFile: null,
      stashFileDiff: null
    })
    const res = await window.gitDesktop.getStashDetail(repoPath, stashRef)
    if (!isSameRepo(get().settings.activeRepoPath, repoPath) || get().selectedStashRef !== stashRef) {
      return
    }
    if (res.ok && res.data) {
      set({ selectedStashDetail: res.data })
      const first = res.data.files[0]?.path ?? null
      await get().selectStashFile(first)
    }
  },

  selectStashFile: async (filePath) => {
    const repoPath = get().settings.activeRepoPath
    const stashRef = get().selectedStashRef
    if (!repoPath || !stashRef || !filePath) {
      set({ selectedStashFile: null, stashFileDiff: null, stashDiffLoading: false })
      return
    }
    set({ selectedStashFile: filePath, stashDiffLoading: true })
    const res = await window.gitDesktop.getStashFileDiff(
      repoPath,
      stashRef,
      filePath,
      get().settings.ignoreWhitespace,
      get().settings.diffContextLines
    )
    if (
      !isSameRepo(get().settings.activeRepoPath, repoPath) ||
      get().selectedStashFile !== filePath ||
      get().selectedStashRef !== stashRef
    ) {
      return
    }
    set({
      stashFileDiff: res.ok ? (res.data ?? null) : null,
      stashDiffLoading: false
    })
  },

  openReflog: async () => {
    set({ activeView: 'reflog' })
    await get().loadReflog()
  },

  loadReflog: async () => {
    const repoPath = get().settings.activeRepoPath
    if (!repoPath) return
    const seq = repoSwitchSeq
    set({ reflogLoading: true })
    const res = await window.gitDesktop.getReflog(repoPath, 180)
    if (seq !== repoSwitchSeq || !isSameRepo(get().settings.activeRepoPath, repoPath)) return
    set({
      reflogEntries: res.ok && res.data ? res.data : [],
      reflogLoading: false
    })
  },

  openFileHistory: async (filePath) => {
    const repoPath = get().settings.activeRepoPath
    if (!repoPath) return
    set({
      activeView: 'file-history',
      fileHistoryPath: filePath,
      fileHistoryEntries: [],
      fileHistoryLoading: true,
      selectedFileHistoryEntry: null,
      fileHistoryDiff: null
    })
    const res = await window.gitDesktop.getFileHistory(repoPath, filePath, 200)
    const entries = res.ok && res.data ? res.data : []
    set({ fileHistoryEntries: entries, fileHistoryLoading: false })
    if (entries.length > 0) {
      await get().selectFileHistoryEntry(entries[0])
    }
  },

  selectFileHistoryEntry: async (entry) => {
    const repoPath = get().settings.activeRepoPath
    if (!repoPath || !entry) {
      set({ selectedFileHistoryEntry: null, fileHistoryDiff: null, fileHistoryDiffLoading: false })
      return
    }
    set({ selectedFileHistoryEntry: entry, fileHistoryDiffLoading: true })
    const res = await window.gitDesktop.getCommitFileDiff(
      repoPath,
      entry.hash,
      entry.path,
      get().settings.ignoreWhitespace
    )
    if (get().selectedFileHistoryEntry?.hash !== entry.hash) return
    set({
      fileHistoryDiff: res.ok ? (res.data ?? null) : null,
      fileHistoryDiffLoading: false
    })
  },

  upsertCommandLog: (entry) => {
    set((state) => {
      const idx = state.commandLogs.findIndex((item) => item.id === entry.id)
      const next = [...state.commandLogs]
      if (idx >= 0) {
        next[idx] = entry
      } else {
        next.push(entry)
        if (next.length > 300) next.splice(0, next.length - 300)
      }
      return { commandLogs: next }
    })
  },

  clearCommandLogs: async () => {
    await window.gitDesktop.clearCommandLogs()
    set({ commandLogs: [] })
  },

  setLogDrawerOpen: (logDrawerOpen) => set({ logDrawerOpen }),
  assistantOpen: false,
  setAssistantOpen: (assistantOpen) => set({ assistantOpen }),

  setBottomDrawerTab: (bottomDrawerTab) => set({ bottomDrawerTab }),

  toggleBottomDrawer: (tab) => {
    const { logDrawerOpen, bottomDrawerTab } = get()
    if (logDrawerOpen && bottomDrawerTab === tab) {
      set({ logDrawerOpen: false })
    } else {
      set({ logDrawerOpen: true, bottomDrawerTab: tab })
    }
  },

  setTaskStatus: (taskStatus) => set({ taskStatus }),
  setUpdateState: (updateState) => set({ updateState }),

  pushToast: (toast) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    set((state) => ({ toasts: [...state.toasts.slice(-3), { ...toast, id }] }))
    const duration = toast.kind === 'error' ? 7500 : 3200
    setTimeout(() => {
      get().dismissToast(id)
    }, duration)
  },

  dismissToast: (id) => {
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }))
  },

  setDirtyFilePaths: (repoPath, filePaths) => {
    const prev = get().workspaceDirtyState
    const next: WorkspaceDirtyState = {
      repoPath,
      dirtyFilePaths: filePaths,
      dirtyConflictFile: isSameRepo(prev.repoPath, repoPath) ? prev.dirtyConflictFile : null
    }
    if (
      isSameRepo(prev.repoPath, next.repoPath) &&
      prev.dirtyConflictFile === next.dirtyConflictFile &&
      prev.dirtyFilePaths.length === next.dirtyFilePaths.length &&
      prev.dirtyFilePaths.every((p, i) => p === next.dirtyFilePaths[i])
    ) {
      return
    }
    set({ workspaceDirtyState: next })
    syncWindowUnsavedState(next)
  },

  setDirtyConflictFile: (repoPath, filePath) => {
    const prev = get().workspaceDirtyState
    const next: WorkspaceDirtyState = {
      repoPath,
      dirtyFilePaths: isSameRepo(prev.repoPath, repoPath) ? prev.dirtyFilePaths : [],
      dirtyConflictFile: filePath
    }
    if (isSameRepo(prev.repoPath, next.repoPath) && prev.dirtyConflictFile === next.dirtyConflictFile) {
      return
    }
    set({ workspaceDirtyState: next })
    syncWindowUnsavedState(next)
  },

  clearWorkspaceDirtyState: () => {
    const next: WorkspaceDirtyState = { repoPath: null, dirtyFilePaths: [], dirtyConflictFile: null }
    set({ workspaceDirtyState: next })
    syncWindowUnsavedState(next)
  },

  notifyDiskOverwrite: (repoPath, paths) => {
    diskOverwriteSeq += 1
    set({ diskOverwriteEvent: { repoPath, paths, seq: diskOverwriteSeq } })
  },

  handleGitResult: (result, successMessage) => {
    if (result.ok) {
      if (successMessage) {
        get().pushToast({ kind: 'success', title: successMessage })
      }
      return true
    }
    if (result.error) {
      const locale = get().settings.locale
      const isEn = locale === 'en-US'
      const { title, detail } = formatErrorForLocale(result.error, locale)
      const isFsError =
        result.error.code === 'FS_NOT_FOUND' ||
        result.error.code === 'FS_CONFLICT' ||
        result.error.code === 'FS_TRASH_FAILED' ||
        result.error.code === 'FS_UNSUPPORTED_ENCODING' ||
        result.error.rawMessage.startsWith('TRASH_FAILED:')

      const showDefaultErrorToast = () => {
        get().pushToast({
          kind: 'error',
          title,
          detail,
          showLogAction: !isFsError
        })
      }

      if (
        result.error.code === 'LOCK_FAILED' &&
        (get().taskStatus?.activeWriteTasks ?? 0) === 0 &&
        get().settings.activeRepoPath &&
        typeof window.gitDesktop.inspectIndexLock === 'function'
      ) {
        const activeRepo = get().settings.activeRepoPath!
        void window.gitDesktop
          .inspectIndexLock(activeRepo)
          .then((lockRes) => {
            if (!lockRes.ok || !lockRes.data) {
              showDefaultErrorToast()
              return
            }
            const info = lockRes.data
            if (!info.exists || info.hasActiveWriteTasks || info.mtimeMs === undefined) {
              showDefaultErrorToast()
              return
            }
            const ageLabel = formatLockAge(info.ageMs ?? 0, locale)
            const recentWarn = (info.ageMs ?? 0) < 15_000
            get().pushToast({
              kind: 'error',
              title,
              detail: `${detail}\n${info.lockPath} (${isEn ? `age: ${ageLabel}` : `已存在 ${ageLabel}`})`,
              showLogAction: true,
              action: {
                label: isEn ? 'Inspect & remove stale lock' : '检查并移除残留锁文件',
                onClick: () => {
                  get().openConfirm({
                    title: isEn ? 'Remove stale index.lock?' : '确认移除残留的 index.lock？',
                    description: isEn
                      ? `Lock file: ${info.lockPath}\nAge: ${ageLabel}${recentWarn ? '\n\nWarning: This lock file was created less than 15 seconds ago. Another Git command may still be running!' : ''}\n\nMake sure no external terminal, IDE, or Git process is currently writing to this repository before removing it.`
                      : `锁文件路径：${info.lockPath}\n已存在时长：${ageLabel}${recentWarn ? '\n\n高危提示：该锁文件创建不到 15 秒，极可能有外部 Git 进程正在运行。' : ''}\n\n请务必确认外部终端、IDE 等工具中均无正在执行的 Git 命令后再移除。`,
                    confirmLabel: isEn ? 'Remove Lock File' : '确认移除锁文件',
                    danger: true,
                    onConfirm: async () => {
                      const rmRes = await window.gitDesktop.removeStaleIndexLock(activeRepo, info.mtimeMs!)
                      if (
                        get().handleGitResult(
                          rmRes,
                          isEn ? 'Removed stale index.lock' : '已移除残留的 index.lock'
                        )
                      ) {
                        await get().refreshActiveRepo(['status'])
                      }
                    }
                  })
                }
              }
            })
          })
          .catch(() => {
            showDefaultErrorToast()
          })
        return false
      }

      showDefaultErrorToast()
    }
    return false
  },

  openConfirm: (confirmDialog) => {
    const previous = get().confirmDialog
    if (previous === confirmDialog) return
    set({ confirmDialog })
    if (previous && !acceptedDialogs.has(previous)) previous.onCancel?.()
  },
  closeConfirm: () => {
    const previous = get().confirmDialog
    if (!previous || acceptedDialogs.has(previous)) return
    set({ confirmDialog: null })
    previous.onCancel?.()
  },
  acceptConfirm: async (dialog, choice) => {
    if (get().confirmDialog !== dialog || acceptedDialogs.has(dialog)) return
    acceptedDialogs.add(dialog)
    try {
      await dialog.onConfirm(choice)
    } finally {
      if (get().confirmDialog === dialog) set({ confirmDialog: null })
      acceptedDialogs.delete(dialog)
    }
  },
  openCreateBranch: (startPoint) => set({ createBranchModal: { open: true, startPoint } }),
  closeCreateBranch: () => set({ createBranchModal: { open: false } }),
  openRenameBranch: (branchName) => set({ renameBranchModal: { open: true, branchName } }),
  closeRenameBranch: () => set({ renameBranchModal: { open: false } }),
  setMergeModalOpen: (mergeModalOpen) => set({ mergeModalOpen }),
  openCreateTag: (targetHash) => set({ createTagModal: { open: true, targetHash } }),
  closeCreateTag: () => set({ createTagModal: { open: false } }),
  setStashModalOpen: (stashModalOpen) => set({ stashModalOpen }),
  setDiscardModalOpen: (discardModalOpen) => set({ discardModalOpen }),
  openStashBranch: (stashRef) => set({ stashBranchModal: { open: true, stashRef } }),
  closeStashBranch: () => set({ stashBranchModal: { open: false } }),
  setCloneModalOpen: (cloneModalOpen) => set({ cloneModalOpen }),
  setInitModalOpen: (initModalOpen) => set({ initModalOpen }),
  setRemotesModalOpen: (remotesModalOpen) => set({ remotesModalOpen }),
  setAddWorktreeModalOpen: (addWorktreeModalOpen) => set({ addWorktreeModalOpen }),
  setSettingsModalOpen: (settingsModalOpen, tab) =>
    set((state) => ({
      settingsModalOpen,
      settingsModalTab: tab ?? state.settingsModalTab
    })),
  setSettingsModalTab: (settingsModalTab) => set({ settingsModalTab }),
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  setOnboardingModalOpen: (onboardingModalOpen) => set({ onboardingModalOpen })
}))
