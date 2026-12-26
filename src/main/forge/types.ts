import type {
  ForgeAuthTestResult,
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
import type { ForgeTokensConfig } from '@shared/settings-types'

export interface ForgeRequestContext {
  tokens: ForgeTokensConfig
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
}
