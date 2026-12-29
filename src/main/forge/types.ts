import type {
  ForgeAccount,
  ForgeAuthTestResult,
  ForgeCiJobLog,
  ForgeCiListQuery,
  ForgeCiRun,
  ForgeCiRunAction,
  ForgeCiRunDetail,
  ForgeCloneRepository,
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
  ForgeUpdatedItem,
  ForgeUpdateItemInput
} from '@shared/forge-types'

export interface ForgeRequestContext {
  /** Decrypted token resolved in main process for this request (empty string if anonymous/unconfigured) */
  token: string
  /** Matched configured account, when resolved to a specific account */
  account?: ForgeAccount
  /** All configured forge accounts (used for host/SSH alias recognition & host allowlists) */
  accounts: ForgeAccount[]
  /** Explicit host override (e.g. during testAuth or clone) */
  host?: string
}

export interface ForgeCloneConnection {
  origin: string
  username: string
  token: string
}

/**
 * Pluggable forge adapter contract.
 * Adding another Git hosting platform (e.g. Bitbucket, Gitea, Forgejo, GitCode)
 * only requires implementing this interface and registering it in ForgeService.
 */
export interface ForgeProvider {
  readonly id: ForgeProviderId
  readonly label: string

  matchRemote(
    remoteName: string,
    remoteUrl: string,
    ctx: ForgeRequestContext
  ): ForgeRepoTarget | null

  listProtectedBranches?(target: ForgeRepoTarget, ctx: ForgeRequestContext): Promise<string[]>

  listCloneRepositories?(page: number, ctx: ForgeRequestContext): Promise<ForgeListPage<ForgeCloneRepository>>
  getCloneConnection?(ctx: ForgeRequestContext): Promise<ForgeCloneConnection>

  testAuth(
    ctx: ForgeRequestContext,
    overrideToken?: string,
    overrideHost?: string
  ): Promise<ForgeAuthTestResult>

  listPullRequests(
    target: ForgeRepoTarget,
    query: ForgeListQuery,
    ctx: ForgeRequestContext
  ): Promise<ForgeListPage<ForgePullRequest>>

  getPullRequestDetail(
    target: ForgeRepoTarget,
    number: number,
    ctx: ForgeRequestContext
  ): Promise<ForgePullRequestDetail>

  listIssues(
    target: ForgeRepoTarget,
    query: ForgeListQuery,
    ctx: ForgeRequestContext
  ): Promise<ForgeListPage<ForgeIssue>>

  getIssueDetail(
    target: ForgeRepoTarget,
    number: number,
    ctx: ForgeRequestContext
  ): Promise<ForgeIssueDetail>

  createIssue(
    target: ForgeRepoTarget,
    input: ForgeCreateIssueInput,
    ctx: ForgeRequestContext
  ): Promise<ForgeIssue>

  createComment(
    target: ForgeRepoTarget,
    kind: 'pr' | 'issue',
    number: number,
    body: string,
    ctx: ForgeRequestContext
  ): Promise<ForgeComment>

  updateItem(
    target: ForgeRepoTarget,
    kind: 'pr' | 'issue',
    number: number,
    input: ForgeUpdateItemInput,
    ctx: ForgeRequestContext
  ): Promise<ForgeUpdatedItem>

  updateComment(
    target: ForgeRepoTarget,
    kind: 'pr' | 'issue',
    number: number,
    commentId: string,
    body: string,
    ctx: ForgeRequestContext
  ): Promise<ForgeComment>

  deleteComment(
    target: ForgeRepoTarget,
    kind: 'pr' | 'issue',
    number: number,
    commentId: string,
    ctx: ForgeRequestContext
  ): Promise<void>

  /**
   * CI/CD (GitHub Actions / GitLab pipelines). Optional: a forge without a usable CI API (Gitee)
   * leaves these out and sets `ciApiSupported: false` on its targets, so only the web page is shown.
   */
  listCiRuns?(
    target: ForgeRepoTarget,
    query: ForgeCiListQuery,
    ctx: ForgeRequestContext
  ): Promise<ForgeListPage<ForgeCiRun>>

  getCiRunDetail?(
    target: ForgeRepoTarget,
    runId: string,
    ctx: ForgeRequestContext
  ): Promise<ForgeCiRunDetail>

  getCiJobLog?(
    target: ForgeRepoTarget,
    jobId: string,
    ctx: ForgeRequestContext
  ): Promise<ForgeCiJobLog>

  /** `ref`: the run's branch, needed by GitLab to start a new pipeline for `rerun` */
  runCiAction?(
    target: ForgeRepoTarget,
    runId: string,
    ref: string,
    action: ForgeCiRunAction,
    ctx: ForgeRequestContext
  ): Promise<void>
}
