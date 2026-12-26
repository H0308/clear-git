export type ForgeProviderId = 'github' | 'gitee' | 'gitlab' | (string & {})

export type ForgeItemStateFilter = 'open' | 'closed' | 'all'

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
  files: ForgeChangedFile[]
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
