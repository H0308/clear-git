import type {
  ForgeAuthTestResult,
  ForgeCiJobLog,
  ForgeCiListQuery,
  ForgeCiRun,
  ForgeCiRunAction,
  ForgeCiRunDetail,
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
  ForgeUpdatedItem,
  ForgeUpdateItemInput
} from '@shared/forge-types'
import type { RemoteInfo } from '@shared/git-types'
import type { ForgeTokensConfig } from '@shared/settings-types'
import { GitHubForgeProvider } from './providers/github'
import { GiteeForgeProvider } from './providers/gitee'
import { GitLabForgeProvider } from './providers/gitlab'
import type { ForgeProvider, ForgeRequestContext } from './types'

export class ForgeService {
  private readonly providers: ForgeProvider[] = []

  constructor(initialProviders?: ForgeProvider[]) {
    const list = initialProviders ?? [
      new GitHubForgeProvider(),
      new GiteeForgeProvider(),
      new GitLabForgeProvider()
    ]
    for (const p of list) {
      this.registerProvider(p)
    }
  }

  /**
   * Register additional forge providers dynamically (e.g. Bitbucket, Gitea, Forgejo, GitCode).
   */
  registerProvider(provider: ForgeProvider): void {
    const idx = this.providers.findIndex((p) => p.id === provider.id)
    if (idx >= 0) this.providers[idx] = provider
    else this.providers.push(provider)
  }

  private getProvider(id: ForgeProviderId): ForgeProvider {
    const found = this.providers.find((p) => p.id === id)
    if (!found) {
      throw new Error(`Unsupported forge provider: ${id}`)
    }
    return found
  }

  listCloneRepositories(source: ForgeCloneSource, page: number, tokens: ForgeTokensConfig) {
    const provider = this.getProvider(source)
    if (!provider.listCloneRepositories || !Number.isSafeInteger(page) || page < 1) {
      throw new Error('Invalid repository list request')
    }
    return provider.listCloneRepositories(page, { tokens })
  }

  async prepareClone(source: ForgeCloneSource, fullName: string, expectedUrl: string, tokens: ForgeTokensConfig) {
    if (typeof fullName !== 'string' || !/^(?:[\w.-]+\/)+[\w.-]+$/.test(fullName) ||
        fullName.split('/').some((segment) => segment === '.' || segment === '..')) {
      throw new Error('Invalid repository name')
    }
    const provider = this.getProvider(source)
    if (!provider.getCloneConnection) throw new Error('Unsupported repository clone provider')
    const { origin, username, token } = await provider.getCloneConnection({ tokens })
    const url = `${origin}/${fullName}.git`
    if (url !== expectedUrl) throw new Error(`FORGE_API_ERROR:${provider.label}:Repository host changed. Select the repository again.`)
    return { url, auth: { username, token } }
  }

  /**
   * Detects the primary supported forge target from a repository's remotes (preferring `origin`).
   */
  detectFromRemotes(remotes: RemoteInfo[], tokens: ForgeTokensConfig): ForgeRepoTarget | null {
    const ordered = [...remotes].sort((a, b) => {
      if (a.name === 'origin') return -1
      if (b.name === 'origin') return 1
      return a.name.localeCompare(b.name)
    })
    const ctx: ForgeRequestContext = { tokens }
    for (const remote of ordered) {
      const url = remote.fetchUrl || remote.pushUrl
      if (!url) continue
      for (const provider of this.providers) {
        const matched = provider.matchRemote(remote.name, url, ctx)
        if (matched) return matched
      }
    }
    return null
  }

  async listProtectedBranchRefs(remotes: RemoteInfo[], tokens: ForgeTokensConfig): Promise<string[]> {
    const results = await Promise.allSettled(
      remotes.map(async (remote) => {
        const target = this.detectFromRemotes([remote], tokens)
        if (!target) return []
        const branches = await this.getProvider(target.provider).listProtectedBranches?.(target, {
          tokens
        })
        return (branches ?? []).map((name) => `refs/remotes/${remote.name}/${name}`)
      })
    )
    return results.flatMap((result) => (result.status === 'fulfilled' ? result.value : []))
  }

  testAuth(
    providerId: ForgeProviderId,
    tokens: ForgeTokensConfig,
    overrideToken?: string,
    overrideHost?: string
  ): Promise<ForgeAuthTestResult> {
    return this.getProvider(providerId).testAuth({ tokens }, overrideToken, overrideHost)
  }

  listPullRequests(
    target: ForgeRepoTarget,
    query: ForgeListQuery,
    tokens: ForgeTokensConfig
  ): Promise<ForgeListPage<ForgePullRequest>> {
    return this.getProvider(target.provider).listPullRequests(target, query, { tokens })
  }

  getPullRequestDetail(
    target: ForgeRepoTarget,
    number: number,
    tokens: ForgeTokensConfig
  ): Promise<ForgePullRequestDetail> {
    return this.getProvider(target.provider).getPullRequestDetail(target, number, { tokens })
  }

  listIssues(
    target: ForgeRepoTarget,
    query: ForgeListQuery,
    tokens: ForgeTokensConfig
  ): Promise<ForgeListPage<ForgeIssue>> {
    return this.getProvider(target.provider).listIssues(target, query, { tokens })
  }

  getIssueDetail(
    target: ForgeRepoTarget,
    number: number,
    tokens: ForgeTokensConfig
  ): Promise<ForgeIssueDetail> {
    return this.getProvider(target.provider).getIssueDetail(target, number, { tokens })
  }

  createIssue(
    target: ForgeRepoTarget,
    input: ForgeCreateIssueInput,
    tokens: ForgeTokensConfig
  ): Promise<ForgeIssue> {
    return this.getProvider(target.provider).createIssue(target, input, { tokens })
  }

  createComment(
    target: ForgeRepoTarget,
    kind: 'pr' | 'issue',
    number: number,
    body: string,
    tokens: ForgeTokensConfig
  ): Promise<ForgeComment> {
    return this.getProvider(target.provider).createComment(target, kind, number, body, { tokens })
  }

  updateItem(
    target: ForgeRepoTarget,
    kind: 'pr' | 'issue',
    number: number,
    input: ForgeUpdateItemInput,
    tokens: ForgeTokensConfig
  ): Promise<ForgeUpdatedItem> {
    return this.getProvider(target.provider).updateItem(target, kind, number, input, { tokens })
  }

  updateComment(
    target: ForgeRepoTarget,
    kind: 'pr' | 'issue',
    number: number,
    commentId: string,
    body: string,
    tokens: ForgeTokensConfig
  ): Promise<ForgeComment> {
    return this.getProvider(target.provider).updateComment(target, kind, number, commentId, body, {
      tokens
    })
  }

  deleteComment(
    target: ForgeRepoTarget,
    kind: 'pr' | 'issue',
    number: number,
    commentId: string,
    tokens: ForgeTokensConfig
  ): Promise<void> {
    return this.getProvider(target.provider).deleteComment(target, kind, number, commentId, {
      tokens
    })
  }

  private getCiProvider(target: ForgeRepoTarget): Required<
    Pick<ForgeProvider, 'listCiRuns' | 'getCiRunDetail' | 'getCiJobLog' | 'runCiAction'>
  > {
    const p = this.getProvider(target.provider)
    if (!p.listCiRuns || !p.getCiRunDetail || !p.getCiJobLog || !p.runCiAction) {
      throw new Error(`FORGE_API_ERROR:${p.label}:CI/CD API not supported`)
    }
    return {
      listCiRuns: p.listCiRuns.bind(p),
      getCiRunDetail: p.getCiRunDetail.bind(p),
      getCiJobLog: p.getCiJobLog.bind(p),
      runCiAction: p.runCiAction.bind(p)
    }
  }

  listCiRuns(
    target: ForgeRepoTarget,
    query: ForgeCiListQuery,
    tokens: ForgeTokensConfig
  ): Promise<ForgeListPage<ForgeCiRun>> {
    return this.getCiProvider(target).listCiRuns(target, query, { tokens })
  }

  getCiRunDetail(
    target: ForgeRepoTarget,
    runId: string,
    tokens: ForgeTokensConfig
  ): Promise<ForgeCiRunDetail> {
    return this.getCiProvider(target).getCiRunDetail(target, runId, { tokens })
  }

  getCiJobLog(
    target: ForgeRepoTarget,
    jobId: string,
    tokens: ForgeTokensConfig
  ): Promise<ForgeCiJobLog> {
    return this.getCiProvider(target).getCiJobLog(target, jobId, { tokens })
  }

  runCiAction(
    target: ForgeRepoTarget,
    runId: string,
    ref: string,
    action: ForgeCiRunAction,
    tokens: ForgeTokensConfig
  ): Promise<void> {
    return this.getCiProvider(target).runCiAction(target, runId, ref, action, { tokens })
  }
}
