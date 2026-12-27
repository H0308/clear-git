export type ForgeProviderId = 'github' | 'gitee' | 'gitlab' | (string & {})

export type ForgeItemStateFilter = 'open' | 'closed' | 'all'

export type ForgeCloneSource = 'github' | 'gitee' | 'gitlab'

export interface ForgeCloneRepository {
  fullName: string
  url: string
  private: boolean
}

export interface ForgeRepoTarget {
  provider: ForgeProviderId
  providerLabel: string
  host: string
  owner: string
  repo: string
  /** Full path on the forge, e.g. `owner/repo` or nested GitLab `group/subgroup/repo` */
  fullPath: string
  remoteName: string
  webUrl: string
  /** Web page listing the repository's CI/CD runs (GitHub Actions, GitLab pipelines, Gitee Go) */
  ciWebUrl: string
  /** Whether CI runs can be listed through the forge API (Gitee only offers the web page) */
  ciApiSupported: boolean
}

export interface ForgeLabel {
  name: string
  color?: string
}

export interface ForgeUser {
  login: string
  name?: string
  avatarUrl?: string
}

export interface ForgeComment {
  id: string
  author: ForgeUser
  body: string
  createdAt: string
  updatedAt?: string
  webUrl?: string
}

export interface ForgeChangedFile {
  filename: string
  previousFilename?: string
  status: string
  additions: number
  deletions: number
  patch?: string
}

export interface ForgePullRequest {
  number: number
  title: string
  state: 'open' | 'closed' | 'merged'
  draft?: boolean
  author: ForgeUser
  labels: ForgeLabel[]
  commentsCount: number
  createdAt: string
  updatedAt: string
  headRef: string
  baseRef: string
  webUrl: string
}

export interface ForgePullRequestDetail extends ForgePullRequest {
  body: string
  comments: ForgeComment[]
  commentsMayBeTruncated?: boolean
  files: ForgeChangedFile[]
  filesMayBeTruncated?: boolean
  /** Refspec source for local checkout, e.g. `pull/12/head` or `merge-requests/12/head` */
  fetchRef: string
}

export interface ForgeIssue {
  number: number
  title: string
  state: 'open' | 'closed'
  author: ForgeUser
  labels: ForgeLabel[]
  commentsCount: number
  createdAt: string
  updatedAt: string
  webUrl: string
}

export interface ForgeIssueDetail extends ForgeIssue {
  body: string
  comments: ForgeComment[]
  commentsMayBeTruncated?: boolean
}

export interface ForgeAuthTestResult {
  ok: boolean
  username?: string
  providerLabel: string
  message?: string
}

export interface ForgeListQuery {
  state: ForgeItemStateFilter
  search?: string
  /** Cursor from the previous page's `nextPage` (1 = first page) */
  page?: number
  perPage?: number
}

/**
 * One page of a PR / Issue list. `nextPage` is an opaque cursor for the following request: a
 * provider may read several upstream pages per call (e.g. GitHub issues, whose endpoint mixes in
 * PRs that get filtered out), so it is not always `page + 1`. `null` when nothing is left.
 */
export interface ForgeListPage<T> {
  items: T[]
  nextPage: number | null
}

export interface ForgeCreateIssueInput {
  title: string
  body?: string
  labels?: string[]
}

export interface ForgeUpdateItemInput {
  state?: 'open' | 'closed'
  title?: string
  body?: string
}

export interface ForgeUpdatedItem {
  state: 'open' | 'closed' | 'merged'
  title: string
  body: string
  updatedAt: string
}

/** CI status normalized across forges; `neutral` covers manual / action-required / stale runs */
export type ForgeCiStatus =
  | 'queued'
  | 'in_progress'
  | 'success'
  | 'failure'
  | 'cancelled'
  | 'skipped'
  | 'neutral'

export type ForgeCiStatusFilter = 'all' | 'in_progress' | 'success' | 'failure'

export interface ForgeCiListQuery {
  status: ForgeCiStatusFilter
  /** Exact branch name; empty lists every branch */
  branch?: string
  page?: number
  perPage?: number
}

/** A GitHub Actions workflow run or a GitLab pipeline */
export interface ForgeCiRun {
  id: string
  /** Per-workflow run number (GitHub) or project pipeline iid (GitLab) */
  number: number
  title: string
  /** Workflow name (GitHub); empty for GitLab */
  workflowName: string
  status: ForgeCiStatus
  /** Trigger, e.g. `push`, `pull_request`, `schedule`, `merge_request_event` */
  event: string
  branch: string
  sha: string
  actor?: ForgeUser
  createdAt: string
  updatedAt: string
  startedAt?: string
  webUrl: string
}

export interface ForgeCiStep {
  number: number
  name: string
  status: ForgeCiStatus
  startedAt?: string
  completedAt?: string
}

export interface ForgeCiJob {
  id: string
  name: string
  /** GitLab stage; empty for GitHub */
  stage: string
  status: ForgeCiStatus
  startedAt?: string
  completedAt?: string
  webUrl?: string
  /** Step breakdown (GitHub only; GitLab jobs have no steps in the API) */
  steps: ForgeCiStep[]
}

export interface ForgeCiRunDetail extends ForgeCiRun {
  jobs: ForgeCiJob[]
  jobsMayBeTruncated?: boolean
}

export interface ForgeCiJobLog {
  text: string
  /** The log was longer than the download cap and only its tail is kept */
  truncated: boolean
}

/**
 * `rerun`: run the whole workflow again (GitLab: a new pipeline on the same ref).
 * `rerun-failed`: re-run only failed / cancelled jobs (GitLab: pipeline retry).
 */
export type ForgeCiRunAction = 'rerun' | 'rerun-failed' | 'cancel'
