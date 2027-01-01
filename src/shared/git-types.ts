export type FileStatusKind =
  | 'added'
  | 'modified'
  | 'deleted'
  | 'renamed'
  | 'copied'
  | 'untracked'
  | 'unmerged'
  | 'typechange'

export type TextEncodingKind = 'utf-8' | 'utf-8-bom' | 'non-utf8'

export interface FetchOptions {
  prune?: boolean
}

export interface PullOptions {
  strategy?: import('./settings-types').PullStrategy
  autoStash?: boolean
}

export interface IndexLockInfo {
  exists: boolean
  lockPath: string
  sizeBytes?: number
  mtimeMs?: number
  ageMs?: number
  hasActiveWriteTasks: boolean
}

export interface ConflictMarkerCheckResult {
  markerCount: number
  skipped?: 'missing' | 'binary' | 'too-large'
}

export interface SubmoduleDirtyState {
  commitChanged: boolean
  trackedModified: boolean
  untrackedPresent: boolean
}

export interface FileChange {
  path: string
  oldPath?: string
  status: FileStatusKind
  staged: boolean
  indexCode: string
  worktreeCode: string
  isSubmodule?: boolean
  submoduleDirty?: SubmoduleDirtyState
}

export interface RepoStatus {
  repoPath: string
  branch: string | null
  headOid: string | null
  detached: boolean
  upstream: string | null
  ahead: number
  behind: number
  staged: FileChange[]
  unstaged: FileChange[]
  untracked: FileChange[]
  conflicted: FileChange[]
  isMerging: boolean
  isRebasing: boolean
  isCherryPicking: boolean
  isReverting: boolean
  totalChanges: number
}

export interface BranchInfo {
  name: string
  fullName: string
  isRemote: boolean
  remoteName?: string
  current: boolean
  upstream?: string
  upstreamRef?: string
  upstreamRemote?: string
  upstreamDestination?: string
  ahead: number
  behind: number
  commitHash: string
  fullCommitHash?: string
  subject: string
  committerDate: string
}

export interface ForcePushLease {
  localRef: string
  remote: string
  remoteRef: string
  expectedOid: string
}

export interface PushOptions {
  forceWithLease?: boolean
  setUpstream?: boolean
  remote?: string
  lease?: ForcePushLease
}

export interface TagInfo {
  name: string
  hash: string
  targetHash: string
  message?: string
  date?: string
  isAnnotated: boolean
}

export interface StashEntry {
  index: number
  ref: string
  message: string
  branch: string
  hash: string
  date: string
}

export interface RemoteInfo {
  name: string
  fetchUrl: string
  pushUrl: string
}

export interface WorktreeInfo {
  path: string
  head: string
  branch: string | null
  bare: boolean
  detached: boolean
  isMain: boolean
}

export interface ReflogEntry {
  hash: string
  shortHash: string
  selector: string
  action: string
  subject: string
  date: string
}

export interface FileHistoryEntry {
  hash: string
  shortHash: string
  authorName: string
  authorEmail: string
  authorDate: string
  subject: string
  status: FileStatusKind
  path: string
}

export type ConflictResolutionStrategy = 'ours' | 'theirs'

export type ConflictKind =
  | 'content'
  | 'modify-delete'
  | 'binary'
  | 'too-large'
  | 'unsupported-encoding'
  | 'not-unmerged'

export interface ConflictFileContext {
  path: string
  language: string
  kind: ConflictKind
  hasBase: boolean
  hasOurs: boolean
  hasTheirs: boolean
  baseContent: string | null
  oursContent: string | null
  theirsContent: string | null
  workingContent: string | null
  workingExists: boolean
  workingMtimeMs: number | null
  eol: '\r\n' | '\n'
  oursLabel: string
  theirsLabel: string
  isRebasing: boolean
  sizeBytes?: number
  encoding?: TextEncodingKind
  displayEncoding?: string
}

export interface SaveConflictResolutionOptions {
  content: string
  expectedMtimeMs?: number | null
  force?: boolean
  stage?: boolean
}

export interface SaveConflictResolutionResult {
  mtimeMs: number
  staged: boolean
}

export type WorkflowControlAction =
  | 'merge-abort'
  | 'merge-continue'
  | 'rebase-abort'
  | 'rebase-continue'
  | 'rebase-skip'
  | 'cherry-pick-abort'
  | 'cherry-pick-continue'
  | 'revert-abort'
  | 'revert-continue'

export interface RepoRefs {
  localBranches: BranchInfo[]
  remoteBranches: BranchInfo[]
  tags: TagInfo[]
  stashes: StashEntry[]
  remotes: string[]
  remoteDetails: RemoteInfo[]
  worktrees: WorktreeInfo[]
}

export type DiffLineType = 'context' | 'add' | 'del'

export interface DiffLine {
  id: string
  type: DiffLineType
  content: string
  oldLineNumber: number | null
  newLineNumber: number | null
  noNewline?: boolean
  crlf?: boolean
}

export interface DiffHunk {
  index: number
  header: string
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  sectionHeading: string
  lines: DiffLine[]
}

export interface FileDiff {
  path: string
  oldPath?: string
  isBinary: boolean
  isImage: boolean
  isTooLarge: boolean
  fileSizeBytes?: number
  status: FileStatusKind
  additions: number
  deletions: number
  hunks: DiffHunk[]
  oldImageDataUrl?: string
  newImageDataUrl?: string
  language: string
  rawDiffHash?: string
  contextLines?: number
  ignoreWhitespace?: boolean
}

export interface GraphRefBadge {
  name: string
  type: 'head' | 'local' | 'remote' | 'tag'
  current?: boolean
}

export interface GraphEdge {
  fromLane: number
  toLane: number
  colorIndex: number
}

/**
 * Occupied graph lanes as flat `[lane, colorIndex, lane, colorIndex, ...]` pairs in ascending lane
 * order. Rows share these arrays (a linear stretch of history points at one), so treat them as
 * read-only.
 */
export type LanePairs = Uint32Array

export interface CommitNode {
  hash: string
  shortHash: string
  parents: string[]
  authorName: string
  authorEmail: string
  authorDate: string
  timestamp: number
  subject: string
  body: string
  refs: GraphRefBadge[]
  lane: number
  colorIndex: number
  /** Lanes entering the row from above (see `LanePairs`); same array as the previous row's `lanesOut` */
  lanesIn: LanePairs
  /** Lanes leaving the row downwards (see `LanePairs`) */
  lanesOut: LanePairs
  edgesToParents: GraphEdge[]
  isHead: boolean
  maxLanes: number
}

export interface CommitFileChange {
  path: string
  oldPath?: string
  status: FileStatusKind
  additions: number
  deletions: number
  isBinary: boolean
}

export interface CommitDetail {
  hash: string
  shortHash: string
  parents: string[]
  authorName: string
  authorEmail: string
  authorDate: string
  committerName: string
  committerEmail: string
  committerDate: string
  subject: string
  body: string
  files: CommitFileChange[]
}

export interface CommandLogEntry {
  id: string
  repoPath: string
  command: string
  args: string[]
  cwd: string
  startedAt: number
  durationMs: number
  exitCode: number | null
  stdout: string
  stderr: string
  isWrite: boolean
  /** `canceled`: a read of a repository the user switched away from, killed before it finished */
  status: 'running' | 'success' | 'error' | 'canceled'
}

export interface RepoSummary {
  path: string
  name: string
  branch: string | null
  detached: boolean
  changesCount: number
  ahead: number
  behind: number
  exists: boolean
}

export interface RepoAddResolution {
  kind: 'repo' | 'folder'
  rootPath: string
  rootName: string
  repos: RepoSummary[]
  truncated?: boolean
}

export type RefreshScope = 'status' | 'refs' | 'history' | 'stashes'

export interface RepoChangeEvent {
  repoPath: string
  scopes: RefreshScope[]
  timestamp: number
}

export interface TaskStatusEvent {
  repoPath: string
  activeWriteTasks: number
  currentLabel?: string
}

export type ResetMode = 'soft' | 'mixed' | 'hard'

export interface PatchActionSelection {
  hunkIndex: number
  lineIds?: string[]
}

export interface PatchActionRequest {
  repoPath: string
  filePath: string
  staged: boolean
  action: 'stage' | 'unstage' | 'discard'
  hunkIndex?: number
  lineIds?: string[]
  selections?: PatchActionSelection[]
  contextLines?: number
  ignoreWhitespace?: boolean
  expectedDiffHash?: string
}

export interface CommitResult {
  commitSucceeded: boolean
  commitOid?: string
  pushSucceeded?: boolean
  pushError?: import('./error-codes').FriendlyGitError
}

export interface UndoCommitRequest {
  targetCommitHash: string
  expectedHeadOid: string
}

export interface ForgeCheckoutPrOptions {
  strategy?: 'safe' | 'force'
  localBranch?: string
  expectedLocalOid?: string
}

export type ForgeCheckoutPrResult =
  | { status: 'checked-out'; branch: string; prOid: string }
  | {
      status: 'conflict'
      branch: string
      localOid: string
      prOid: string
      suggestedBranch: string
    }

export interface CommitQueryOptions {
  scope: 'all' | 'current'
  search?: string
  author?: string
  limit?: number
  skip?: number
}

export interface LastCommitMessage {
  subject: string
  body: string
}

export type TerminalProfileId =
  | 'pwsh'
  | 'powershell'
  | 'cmd'
  | 'git-bash'
  | 'wsl'
  | 'zsh'
  | 'bash'
  | 'sh'

export interface TerminalProfile {
  id: TerminalProfileId
  label: string
  executable: string
  args: string[]
}

export interface TerminalEvent {
  sessionId: string
  kind: 'data' | 'exit'
  data: string
  exitCode?: number
}

export interface TerminalSessionInfo {
  sessionId: string
  repoPath: string
  profileId: TerminalProfileId
  label: string
  cwd: string
}

export interface AvatarLookupRequest {
  email: string
  name?: string
  remoteUrl?: string
  commitHash?: string
  commitHashes?: string[]
}

export type AvatarSource = 'github' | 'gravatar' | 'cravatar' | 'none'

export interface AvatarResolveResult {
  dataUrl: string | null
  source: AvatarSource
}

export interface RepoFsEntry {
  name: string
  relPath: string
  kind: 'dir' | 'file'
  size?: number
  muted?: boolean
}

export interface RepoFileContent {
  relPath: string
  name: string
  size: number
  language: string
  isBinary: boolean
  isImage: boolean
  isLarge: boolean
  imageDataUrl?: string
  content?: string
  lineCount?: number
  mtimeMs: number
  encoding?: TextEncodingKind
  displayEncoding?: string
}

export interface RepoContentSearchOptions {
  query: string
  caseSensitive?: boolean
  wholeWord?: boolean
  useRegex?: boolean
  includeIgnored?: boolean
  includePattern?: string
  excludePattern?: string
  maxFiles?: number
  maxMatchesPerFile?: number
  maxTotalMatches?: number
  searchId?: string
}

export interface RepoSearchMatch {
  line: number
  /** 1-based UTF-16 column offset within the original line */
  column: number
  /** Match length in UTF-16 code units */
  length: number
  preview: string
  previewMatchStart: number
  previewMatchLength: number
}

export interface RepoSearchFileResult {
  relPath: string
  name: string
  dir: string
  matches: RepoSearchMatch[]
  totalMatches: number
  truncated: boolean
  readOnly?: boolean
}

export type RepoSearchTruncatedReason =
  | 'max-total-matches'
  | 'max-files'
  | 'max-per-file'
  | 'timeout'
  | 'walk-limit'

export interface RepoContentSearchResult {
  files: RepoSearchFileResult[]
  totalFiles: number
  totalMatches: number
  truncated: boolean
  truncatedReasons?: RepoSearchTruncatedReason[]
  limits?: {
    maxFiles: number
    maxMatchesPerFile: number
    maxTotalMatches: number
  }
  durationMs: number
  canceled?: boolean
  invalidRegex?: string
}

export interface RepoReplaceTarget {
  relPath: string
  expectedMtimeMs?: number
  onlyMatch?: { line: number; column: number; length: number }
}

export interface RepoReplaceRequest {
  query: string
  replacement: string
  caseSensitive?: boolean
  wholeWord?: boolean
  useRegex?: boolean
  targets: RepoReplaceTarget[]
}

export interface RepoReplaceFileOutcome {
  relPath: string
  replacedCount: number
  skippedReason?: 'not-found' | 'binary' | 'non-utf8' | 'too-large' | 'conflict' | 'no-match' | 'error'
  message?: string
  mtimeMs?: number
  size?: number
  lineCount?: number
}

export interface RepoReplaceResult {
  files: RepoReplaceFileOutcome[]
  totalFilesChanged: number
  totalReplacements: number
  skippedFiles: number
}
