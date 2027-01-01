import type {
  AvatarLookupRequest,
  AvatarResolveResult,
  CommandLogEntry,
  CommitDetail,
  CommitQueryOptions,
  CommitResult,
  ConflictFileContext,
  ConflictMarkerCheckResult,
  ConflictResolutionStrategy,
  FetchOptions,
  FileDiff,
  FileHistoryEntry,
  ForgeCheckoutPrOptions,
  ForgeCheckoutPrResult,
  IndexLockInfo,
  LastCommitMessage,
  PatchActionRequest,
  PullOptions,
  PushOptions,
  ReflogEntry,
  RemoteInfo,
  RepoAddResolution,
  RepoChangeEvent,
  RepoContentSearchOptions,
  RepoContentSearchResult,
  RepoFileContent,
  RepoFsEntry,
  RepoReplaceRequest,
  RepoReplaceResult,
  RepoRefs,
  RepoStatus,
  RepoSummary,
  ResetMode,
  SaveConflictResolutionOptions,
  SaveConflictResolutionResult,
  TaskStatusEvent,
  TerminalEvent,
  TerminalProfile,
  TerminalProfileId,
  TerminalSessionInfo,
  UndoCommitRequest,
  WorkflowControlAction
} from './git-types'
import type { CommitGraphWire } from './commit-graph-codec'
import type { FriendlyGitError } from './error-codes'
import type { AppSettings, GlobalGitIdentity } from './settings-types'
import type {
  AiAcpSessionOptions,
  AiAssistantSelection,
  AiAssistantThreads,
  AiModelInfo,
  AiPermissionDecision,
  AiSecretStatus,
  AiTaskEvent,
  AiTaskRequest
} from './ai-types'
import type { AppRuntimeInfo, UpdateStateSnapshot } from './updater-types'
import type { StorageCategoryId, StorageClearResult, StorageSummary } from './storage-types'
import type {
  NetworkProxySaveInput,
  NetworkProxySaveResult,
  NetworkProxySecretStatus,
  NetworkProxyTestRequest,
  NetworkProxyTestResult,
  NetworkSystemProxyStatus
} from './network-types'
import type {
  ForgeAuthTestResult,
  ForgeCiJobLog,
  ForgeCiListQuery,
  ForgeCiRun,
  ForgeCiRunAction,
  ForgeCiRunDetail,
  ForgeCloneRepository,
  ForgeCloneSource,
  ForgeComment,
  ForgeCreateIssueInput,
  ForgeIssue,
  ForgeIssueDetail,
  ForgeListPage,
  ForgeListQuery,
  ForgeProviderId,
  ForgePullRequest,
  ForgePullRequestDetail,
  ForgeRepoTarget,
  ForgeSecretStatus,
  ForgeTestAuthOptions,
  ForgeUpdatedItem,
  ForgeUpdateItemInput
} from './forge-types'

export interface IpcResult<T = void> {
  ok: boolean
  data?: T
  error?: FriendlyGitError
}

export interface BackdropLumaSampleRequest {
  x: number
  y: number
  width: number
  height: number
  cellSize?: number
}

export interface BackdropLumaGrid {
  x: number
  y: number
  width: number
  height: number
  cols: number
  rows: number
  luma: Uint8Array
}

export interface GitDesktopAPI {
  platform: string

  // Window controls
  windowMinimize: () => Promise<void>
  windowToggleMaximize: () => Promise<void>
  windowClose: () => Promise<void>
  windowIsMaximized: () => Promise<boolean>
  onWindowMaximizedChange: (listener: (maximized: boolean) => void) => () => void
  windowIsFullScreen: () => Promise<boolean>
  onWindowFullScreenChange: (listener: (fullScreen: boolean) => void) => () => void
  setWindowUnsavedState: (hasUnsaved: boolean) => Promise<void>
  confirmWindowClose: () => Promise<void>
  cancelWindowClose: () => Promise<void>
  onRequestWindowClose: (listener: () => void) => () => void
  sampleBackdropLuma: (
    request: BackdropLumaSampleRequest
  ) => Promise<BackdropLumaGrid | null>

  // App settings & repos
  getAppInfo: () => Promise<AppRuntimeInfo>
  updaterGetState: () => Promise<UpdateStateSnapshot>
  updaterCheck: () => Promise<UpdateStateSnapshot>
  updaterDownload: () => Promise<IpcResult>
  updaterInstall: () => Promise<void>
  storageGetSummary: () => Promise<IpcResult<StorageSummary>>
  storageClear: (categories: StorageCategoryId[]) => Promise<IpcResult<StorageClearResult>>
  storageOpenDataDir: () => Promise<IpcResult>
  getSettings: () => Promise<AppSettings>
  updateSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>
  getGlobalGitIdentity: () => Promise<IpcResult<GlobalGitIdentity>>
  setGlobalGitIdentity: (identity: GlobalGitIdentity) => Promise<IpcResult>
  listRepoSummaries: (paths: string[]) => Promise<RepoSummary[]>
  pickRepoFolder: () => Promise<string | null>
  validateRepo: (repoPath: string) => Promise<IpcResult<RepoSummary>>
  scanRepoPath: (
    targetPath: string,
    maxDepth?: number
  ) => Promise<IpcResult<RepoAddResolution>>
  cloneRepo: (
    url: string,
    parentDir: string,
    folderName?: string
  ) => Promise<IpcResult<RepoSummary>>
  initRepo: (targetDir: string, initialBranch?: string) => Promise<IpcResult<RepoSummary>>
  watchRepo: (repoPath: string | null) => Promise<void>

  // System actions
  openInTerminal: (repoPath: string) => Promise<IpcResult>
  showInExplorer: (targetPath: string) => Promise<IpcResult>
  openFileInSystem: (repoPath: string, relativePath: string) => Promise<IpcResult>
  openExternalUrl: (url: string) => Promise<IpcResult>
  copyToClipboard: (text: string) => Promise<void>
  readFromClipboard: () => Promise<string>
  listSystemFonts: () => Promise<string[]>
  resolveAvatars: (
    requests: AvatarLookupRequest[]
  ) => Promise<Record<string, AvatarResolveResult>>
  getCommandLogs: (repoPath?: string) => Promise<CommandLogEntry[]>
  clearCommandLogs: () => Promise<void>

  // Integrated terminal (real PTY + profiles)
  terminalListProfiles: () => Promise<TerminalProfile[]>
  terminalCreate: (
    repoPath: string,
    options?: { profileId?: TerminalProfileId; cols?: number; rows?: number }
  ) => Promise<IpcResult<TerminalSessionInfo>>
  terminalWrite: (sessionId: string, data: string) => Promise<void>
  terminalResize: (sessionId: string, cols: number, rows: number) => Promise<void>
  terminalKill: (sessionId: string) => Promise<void>

  // Git read operations (always --no-optional-locks)
  getStatus: (repoPath: string) => Promise<IpcResult<RepoStatus>>
  getRefs: (repoPath: string) => Promise<IpcResult<RepoRefs>>
  getFileDiff: (
    repoPath: string,
    filePath: string,
    options: {
      staged: boolean
      untracked?: boolean
      ignoreWhitespace?: boolean
      contextLines?: number
    }
  ) => Promise<IpcResult<FileDiff>>
  getCommitGraph: (
    repoPath: string,
    options: CommitQueryOptions
  ) => Promise<IpcResult<CommitGraphWire>>
  getCommitDetail: (repoPath: string, hash: string) => Promise<IpcResult<CommitDetail>>
  getCommitFileDiff: (
    repoPath: string,
    hash: string,
    filePath: string,
    ignoreWhitespace?: boolean,
    contextLines?: number
  ) => Promise<IpcResult<FileDiff>>
  getStashDetail: (repoPath: string, stashRef: string) => Promise<IpcResult<CommitDetail>>
  getStashFileDiff: (
    repoPath: string,
    stashRef: string,
    filePath: string,
    ignoreWhitespace?: boolean,
    contextLines?: number
  ) => Promise<IpcResult<FileDiff>>
  getLastCommitMessage: (repoPath: string) => Promise<IpcResult<LastCommitMessage>>
  getReflog: (repoPath: string, limit?: number) => Promise<IpcResult<ReflogEntry[]>>
  getFileHistory: (
    repoPath: string,
    filePath: string,
    limit?: number
  ) => Promise<IpcResult<FileHistoryEntry[]>>

  // Git write operations (serialized per repo)
  stageFiles: (repoPath: string, paths: string[]) => Promise<IpcResult>
  unstageFiles: (repoPath: string, paths: string[]) => Promise<IpcResult>
  stageAll: (repoPath: string) => Promise<IpcResult>
  unstageAll: (repoPath: string) => Promise<IpcResult>
  discardFiles: (
    repoPath: string,
    files: Array<{ path: string; untracked?: boolean }>,
    options?: { permanent?: boolean }
  ) => Promise<IpcResult>
  applyPatchAction: (req: PatchActionRequest) => Promise<IpcResult>
  commit: (
    repoPath: string,
    options: { subject: string; body?: string; amend?: boolean; pushAfter?: boolean }
  ) => Promise<IpcResult<CommitResult>>
  undoCommit: (repoPath: string, req: UndoCommitRequest) => Promise<IpcResult>
  isCommitInUpstream: (repoPath: string, hash: string) => Promise<IpcResult<boolean>>
  addToGitignore: (repoPath: string, pattern: string, exactPath?: boolean) => Promise<IpcResult>
  resolveConflict: (
    repoPath: string,
    filePath: string,
    strategy: ConflictResolutionStrategy
  ) => Promise<IpcResult>
  getConflictContext: (
    repoPath: string,
    filePath: string
  ) => Promise<IpcResult<ConflictFileContext>>
  saveConflictResolution: (
    repoPath: string,
    filePath: string,
    options: SaveConflictResolutionOptions
  ) => Promise<IpcResult<SaveConflictResolutionResult>>
  checkConflictMarkers: (
    repoPath: string,
    filePath: string
  ) => Promise<IpcResult<ConflictMarkerCheckResult>>
  inspectIndexLock: (repoPath: string) => Promise<IpcResult<IndexLockInfo>>
  removeStaleIndexLock: (repoPath: string, expectedMtimeMs: number) => Promise<IpcResult>
  workflowControl: (repoPath: string, action: WorkflowControlAction) => Promise<IpcResult>

  // Branch / Tag / History operations
  checkout: (repoPath: string, target: string, isRemoteBranch?: boolean, detach?: boolean) => Promise<IpcResult>
  createBranch: (
    repoPath: string,
    name: string,
    startPoint?: string,
    checkoutAfter?: boolean
  ) => Promise<IpcResult>
  renameBranch: (repoPath: string, oldName: string, newName: string) => Promise<IpcResult>
  deleteBranch: (repoPath: string, name: string, force?: boolean) => Promise<IpcResult>
  deleteRemoteBranch: (
    repoPath: string,
    remoteName: string,
    branchName: string
  ) => Promise<IpcResult>
  merge: (repoPath: string, sourceRef: string) => Promise<IpcResult>
  rebase: (repoPath: string, targetRef: string) => Promise<IpcResult>
  createTag: (
    repoPath: string,
    name: string,
    targetHash: string,
    message?: string
  ) => Promise<IpcResult>
  deleteTag: (repoPath: string, name: string) => Promise<IpcResult>
  pushTag: (repoPath: string, tagName: string, remote?: string) => Promise<IpcResult>
  pushAllTags: (repoPath: string, remote?: string) => Promise<IpcResult>
  deleteRemoteTag: (repoPath: string, tagName: string, remote?: string) => Promise<IpcResult>
  cherryPick: (
    repoPath: string,
    hash: string,
    options?: { mainline?: number }
  ) => Promise<IpcResult>
  revertCommit: (
    repoPath: string,
    hash: string,
    options?: { mainline?: number }
  ) => Promise<IpcResult>
  resetToCommit: (repoPath: string, hash: string, mode: ResetMode) => Promise<IpcResult>

  // Stash operations
  stashPush: (
    repoPath: string,
    options: {
      message?: string
      includeUntracked?: boolean
      keepIndex?: boolean
      paths?: string[]
    }
  ) => Promise<IpcResult>
  stashApply: (repoPath: string, stashRef: string) => Promise<IpcResult>
  stashPop: (repoPath: string, stashRef: string) => Promise<IpcResult>
  stashDrop: (repoPath: string, stashRef: string) => Promise<IpcResult>
  stashBranch: (repoPath: string, branchName: string, stashRef: string) => Promise<IpcResult>
  stashClear: (repoPath: string) => Promise<IpcResult>

  // Remotes & Worktrees
  addRemote: (repoPath: string, name: string, url: string) => Promise<IpcResult>
  setRemoteUrl: (repoPath: string, name: string, url: string) => Promise<IpcResult>
  removeRemote: (repoPath: string, name: string) => Promise<IpcResult>
  addWorktree: (
    repoPath: string,
    targetPath: string,
    branch: string,
    createNewBranch?: boolean,
    startPoint?: string
  ) => Promise<IpcResult>
  removeWorktree: (
    repoPath: string,
    worktreePath: string,
    force?: boolean
  ) => Promise<IpcResult>
  pruneWorktrees: (repoPath: string) => Promise<IpcResult>

  // Remote sync operations
  fetch: (repoPath: string, remote?: string, options?: FetchOptions) => Promise<IpcResult>
  pull: (repoPath: string, options?: PullOptions) => Promise<IpcResult>
  push: (
    repoPath: string,
    options?: PushOptions
  ) => Promise<IpcResult>

  // Repository file explorer
  fsReadDir: (repoPath: string, relPath?: string) => Promise<IpcResult<RepoFsEntry[]>>
  fsSearchFiles: (repoPath: string, query: string) => Promise<IpcResult<RepoFsEntry[]>>
  fsSearchContent: (
    repoPath: string,
    options: RepoContentSearchOptions
  ) => Promise<IpcResult<RepoContentSearchResult>>
  fsCancelSearch: (searchId: string) => Promise<void>
  fsReplaceInFiles: (
    repoPath: string,
    request: RepoReplaceRequest
  ) => Promise<IpcResult<RepoReplaceResult>>
  fsReadFile: (repoPath: string, relPath: string) => Promise<IpcResult<RepoFileContent>>
  fsWriteFile: (
    repoPath: string,
    relPath: string,
    content: string,
    options?: { expectedMtimeMs?: number; force?: boolean }
  ) => Promise<IpcResult<{ size: number; lineCount: number; mtimeMs: number }>>
  fsCreateFile: (repoPath: string, relPath: string) => Promise<IpcResult<{ relPath: string }>>
  fsCreateDir: (repoPath: string, relPath: string) => Promise<IpcResult<{ relPath: string }>>
  fsRenameEntry: (
    repoPath: string,
    oldRelPath: string,
    newRelPath: string
  ) => Promise<IpcResult<{ oldRelPath: string; newRelPath: string; kind: 'file' | 'dir' }>>
  fsDeleteEntry: (
    repoPath: string,
    relPath: string
  ) => Promise<IpcResult<{ relPath: string; kind: 'file' | 'dir' }>>

  // Multi-forge (GitHub / Gitee / GitLab / extensible) PR & Issue operations
  forgeGetSecretStatus: () => Promise<ForgeSecretStatus>
  /** Empty `token` removes the stored secret for `accountId` */
  forgeSetAccountToken: (
    accountId: string,
    token: string
  ) => Promise<IpcResult<ForgeSecretStatus>>
  listForgeCloneRepositories: (
    source: ForgeCloneSource,
    page: number,
    accountId?: string
  ) => Promise<IpcResult<ForgeListPage<ForgeCloneRepository>>>
  cloneForgeRepository: (
    source: ForgeCloneSource,
    fullName: string,
    url: string,
    parentDir: string,
    folderName?: string,
    accountId?: string
  ) => Promise<IpcResult<RepoSummary>>
  /** `remoteDetails`: remotes already fetched via getRefs (skips a second full ref listing) */
  forgeDetectRepo: (
    repoPath: string,
    remoteDetails?: RemoteInfo[]
  ) => Promise<IpcResult<ForgeRepoTarget | null>>
  forgeListProtectedBranchRefs: (
    remotes: RemoteInfo[],
    repoPath?: string
  ) => Promise<IpcResult<string[]>>
  forgeTestAuth: (
    provider: ForgeProviderId,
    options?: ForgeTestAuthOptions
  ) => Promise<ForgeAuthTestResult>
  forgeListPullRequests: (
    target: ForgeRepoTarget,
    query: ForgeListQuery
  ) => Promise<IpcResult<ForgeListPage<ForgePullRequest>>>
  forgeGetPullRequestDetail: (
    target: ForgeRepoTarget,
    number: number
  ) => Promise<IpcResult<ForgePullRequestDetail>>
  forgeListIssues: (
    target: ForgeRepoTarget,
    query: ForgeListQuery
  ) => Promise<IpcResult<ForgeListPage<ForgeIssue>>>
  forgeGetIssueDetail: (
    target: ForgeRepoTarget,
    number: number
  ) => Promise<IpcResult<ForgeIssueDetail>>
  forgeCreateIssue: (
    target: ForgeRepoTarget,
    input: ForgeCreateIssueInput
  ) => Promise<IpcResult<ForgeIssue>>
  forgeCreateComment: (
    target: ForgeRepoTarget,
    kind: 'pr' | 'issue',
    number: number,
    body: string
  ) => Promise<IpcResult<ForgeComment>>
  forgeUpdateItem: (
    target: ForgeRepoTarget,
    kind: 'pr' | 'issue',
    number: number,
    input: ForgeUpdateItemInput
  ) => Promise<IpcResult<ForgeUpdatedItem>>
  forgeUpdateComment: (
    target: ForgeRepoTarget,
    kind: 'pr' | 'issue',
    number: number,
    commentId: string,
    body: string
  ) => Promise<IpcResult<ForgeComment>>
  forgeDeleteComment: (
    target: ForgeRepoTarget,
    kind: 'pr' | 'issue',
    number: number,
    commentId: string
  ) => Promise<IpcResult>
  forgeCheckoutPr: (
    repoPath: string,
    target: ForgeRepoTarget,
    number: number,
    fetchRef: string,
    options?: ForgeCheckoutPrOptions
  ) => Promise<IpcResult<ForgeCheckoutPrResult>>
  forgeListCiRuns: (
    target: ForgeRepoTarget,
    query: ForgeCiListQuery
  ) => Promise<IpcResult<ForgeListPage<ForgeCiRun>>>
  forgeGetCiRunDetail: (
    target: ForgeRepoTarget,
    runId: string
  ) => Promise<IpcResult<ForgeCiRunDetail>>
  forgeGetCiJobLog: (target: ForgeRepoTarget, jobId: string) => Promise<IpcResult<ForgeCiJobLog>>
  /** `ref`: the run's branch (GitLab starts a new pipeline on it for `rerun`) */
  forgeRunCiAction: (
    target: ForgeRepoTarget,
    runId: string,
    ref: string,
    action: ForgeCiRunAction
  ) => Promise<IpcResult>

  // AI (API keys stay in the main process; the renderer only sees whether one is stored)
  aiGetSecretStatus: () => Promise<AiSecretStatus>
  /** Empty `apiKey` removes the stored key */
  aiSetApiKey: (providerId: string, apiKey: string) => Promise<IpcResult>
  aiTestProvider: (providerId: string) => Promise<IpcResult<string>>
  aiListModels: (providerId: string, refresh?: boolean) => Promise<IpcResult<AiModelInfo[]>>
  aiLoadAcpOptions: (providerId: string, repoPath: string, threadId?: string, selection?: AiAssistantSelection) => Promise<IpcResult<AiAcpSessionOptions>>
  /** Output arrives through `onAiEvent` under the caller-chosen `taskId` */
  aiStart: (taskId: string, request: AiTaskRequest) => Promise<IpcResult>
  aiCancel: (taskId: string) => Promise<void>
  aiRespondPermission: (taskId: string, requestId: string, decision: AiPermissionDecision) => Promise<IpcResult>
  aiLoadChat: (repoPath: string) => Promise<AiAssistantThreads>
  /** Empty `messages` clears the conversation */
  aiSaveChat: (repoPath: string, threads: AiAssistantThreads) => Promise<IpcResult>
  aiDeleteAssistantThread: (repoPath: string, threadId: string) => Promise<IpcResult<'none' | 'local' | 'synced'>>

  // Network proxy (proxy password stays in main process encrypted via safeStorage)
  networkGetProxySecretStatus: () => Promise<NetworkProxySecretStatus>
  networkSaveProxy: (input: NetworkProxySaveInput) => Promise<IpcResult<NetworkProxySaveResult>>
  networkTestProxy: (request: NetworkProxyTestRequest) => Promise<IpcResult<NetworkProxyTestResult>>
  networkResolveSystemProxy: (targetUrl?: string) => Promise<IpcResult<NetworkSystemProxyStatus>>

  // Push events from main process
  onAiEvent: (listener: (event: AiTaskEvent) => void) => () => void
  onCommandLog: (listener: (entry: CommandLogEntry) => void) => () => void
  onRepoChanged: (listener: (event: RepoChangeEvent) => void) => () => void
  onTaskStatus: (listener: (event: TaskStatusEvent) => void) => () => void
  onTerminalEvent: (listener: (event: TerminalEvent) => void) => () => void
  onUpdateState: (listener: (state: UpdateStateSnapshot) => void) => () => void
}
