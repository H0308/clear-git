import {
  accountMatchesTargetHost,
  resolveForgeAccount,
  type ForgeAccount,
  type ForgeAuthTestResult,
  type ForgeCiJobLog,
  type ForgeCiListQuery,
  type ForgeCiRun,
  type ForgeCiRunAction,
  type ForgeCiRunDetail,
  type ForgeCloneSource,
  type ForgeComment,
  type ForgeConfig,
  type ForgeCreateIssueInput,
  type ForgeIssue,
  type ForgeIssueDetail,
  type ForgeListPage,
  type ForgeListQuery,
  type ForgeProviderId,
  type ForgePullRequest,
  type ForgePullRequestDetail,
  type ForgeRepoTarget,
  type ForgeTestAuthOptions,
  type ForgeUpdatedItem,
  type ForgeUpdateItemInput
} from '@shared/forge-types'
import type { RemoteInfo } from '@shared/git-types'
import { GitHubForgeProvider } from './providers/github'
import { GiteeForgeProvider } from './providers/gitee'
import { GitLabForgeProvider } from './providers/gitlab'
import type { ForgeSecretStore } from './secrets'
import type { ForgeProvider, ForgeRequestContext } from './types'

export class ForgeService {
  private readonly providers: ForgeProvider[] = []

  constructor(
    readonly secrets: ForgeSecretStore,
    initialProviders?: ForgeProvider[]
  ) {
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

  private resolveTargetContext(
    target: ForgeRepoTarget,
    config: ForgeConfig,
    repoPath?: string
  ): ForgeRequestContext {
    let account: ForgeAccount | undefined
    if (repoPath) {
      account = resolveForgeAccount(config, target, repoPath)?.account
    }
    if (!account && target.accountId) {
      const candidate = config.accounts.find((a) => a.id === target.accountId)
      if (candidate && accountMatchesTargetHost(candidate, target)) {
        account = candidate
      }
    }
    if (!account && !repoPath) {
      account = resolveForgeAccount(config, target)?.account
    }
    const token = account ? (this.secrets.get(account.id) ?? '') : ''
    return {
      token,
      account,
      accounts: config.accounts,
      host: target.host
    }
  }

  private resolveCloneContext(
    source: ForgeCloneSource,
    config: ForgeConfig,
    accountId?: string
  ): ForgeRequestContext {
    const provider = this.getProvider(source)
    let account: ForgeAccount | undefined
    if (accountId) {
      account = config.accounts.find((a) => a.id === accountId && a.provider === source)
      if (!account) {
        throw new Error(`FORGE_AUTH_REQUIRED:${provider.label}`)
      }
    } else {
      account =
        config.accounts.find((a) => a.provider === source && a.isDefault) ??
        config.accounts.find((a) => a.provider === source)
    }
    const token = account ? (this.secrets.get(account.id) ?? '') : ''
    return {
      token,
      account,
      accounts: config.accounts,
      host: account?.host
    }
  }

  listCloneRepositories(
    source: ForgeCloneSource,
    page: number,
    config: ForgeConfig,
    accountId?: string
  ) {
    const provider = this.getProvider(source)
    if (!provider.listCloneRepositories || !Number.isSafeInteger(page) || page < 1) {
      throw new Error('Invalid repository list request')
    }
    return provider.listCloneRepositories(page, this.resolveCloneContext(source, config, accountId))
  }

  async prepareClone(
    source: ForgeCloneSource,
    fullName: string,
    expectedUrl: string,
    config: ForgeConfig,
    accountId?: string
  ) {
    if (
      typeof fullName !== 'string' ||
      !/^(?:[\w.-]+\/)+[\w.-]+$/.test(fullName) ||
      fullName.split('/').some((segment) => segment === '.' || segment === '..')
    ) {
      throw new Error('Invalid repository name')
    }
    const provider = this.getProvider(source)
    if (!provider.getCloneConnection) throw new Error('Unsupported repository clone provider')
    const { origin, username, token } = await provider.getCloneConnection(
      this.resolveCloneContext(source, config, accountId)
    )
    const url = `${origin}/${fullName}.git`
    if (url !== expectedUrl) {
      throw new Error(
        `FORGE_API_ERROR:${provider.label}:Repository host changed. Select the repository again.`
      )
    }
    return { url, auth: { username, token } }
  }

  /**
   * Detects the primary supported forge target from a repository's remotes (preferring `origin`)
   * and attaches the deterministically matched account (if any).
   */
  detectFromRemotes(
    remotes: RemoteInfo[],
    config: ForgeConfig,
    repoPath?: string
  ): ForgeRepoTarget | null {
    const ordered = [...remotes].sort((a, b) => {
      if (a.name === 'origin') return -1
      if (b.name === 'origin') return 1
      return a.name.localeCompare(b.name)
    })
    const ctx: ForgeRequestContext = { token: '', accounts: config.accounts }
    for (const remote of ordered) {
      const url = remote.fetchUrl || remote.pushUrl
      if (!url) continue
      for (const provider of this.providers) {
        const matched = provider.matchRemote(remote.name, url, ctx)
        if (matched) {
          const resolved = resolveForgeAccount(config, matched, repoPath)
          return resolved
            ? {
                ...matched,
                accountId: resolved.account.id,
                matchedBy: resolved.matchedBy
              }
            : matched
        }
      }
    }
    return null
  }

  async listProtectedBranchRefs(
    remotes: RemoteInfo[],
    config: ForgeConfig,
    repoPath?: string
  ): Promise<string[]> {
    const results = await Promise.allSettled(
      remotes.map(async (remote) => {
        const target = this.detectFromRemotes([remote], config, repoPath)
        if (!target) return []
        const ctx = this.resolveTargetContext(target, config, repoPath)
        const branches = await this.getProvider(target.provider).listProtectedBranches?.(target, ctx)
        return (branches ?? []).map((name) => `refs/remotes/${remote.name}/${name}`)
      })
    )
    return results.flatMap((result) => (result.status === 'fulfilled' ? result.value : []))
  }

  testAuth(
    providerId: ForgeProviderId,
    config: ForgeConfig,
    options?: ForgeTestAuthOptions
  ): Promise<ForgeAuthTestResult> {
    const account = options?.accountId
      ? config.accounts.find((a) => a.id === options.accountId && a.provider === providerId)
      : undefined
    const storedToken = account ? (this.secrets.get(account.id) ?? '') : ''
    const overrideToken = options?.token?.trim() ? options.token.trim() : undefined
    const host = options?.host?.trim() || account?.host
    const ctx: ForgeRequestContext = {
      token: storedToken,
      account,
      accounts: config.accounts,
      host
    }
    return this.getProvider(providerId).testAuth(ctx, overrideToken, host)
  }

  listPullRequests(
    target: ForgeRepoTarget,
    query: ForgeListQuery,
    config: ForgeConfig,
    repoPath?: string
  ): Promise<ForgeListPage<ForgePullRequest>> {
    return this.getProvider(target.provider).listPullRequests(
      target,
      query,
      this.resolveTargetContext(target, config, repoPath)
    )
  }

  getPullRequestDetail(
    target: ForgeRepoTarget,
    number: number,
    config: ForgeConfig,
    repoPath?: string
  ): Promise<ForgePullRequestDetail> {
    return this.getProvider(target.provider).getPullRequestDetail(
      target,
      number,
      this.resolveTargetContext(target, config, repoPath)
    )
  }

  listIssues(
    target: ForgeRepoTarget,
    query: ForgeListQuery,
    config: ForgeConfig,
    repoPath?: string
  ): Promise<ForgeListPage<ForgeIssue>> {
    return this.getProvider(target.provider).listIssues(
      target,
      query,
      this.resolveTargetContext(target, config, repoPath)
    )
  }

  getIssueDetail(
    target: ForgeRepoTarget,
    number: number,
    config: ForgeConfig,
    repoPath?: string
  ): Promise<ForgeIssueDetail> {
    return this.getProvider(target.provider).getIssueDetail(
      target,
      number,
      this.resolveTargetContext(target, config, repoPath)
    )
  }

  createIssue(
    target: ForgeRepoTarget,
    input: ForgeCreateIssueInput,
    config: ForgeConfig,
    repoPath?: string
  ): Promise<ForgeIssue> {
    return this.getProvider(target.provider).createIssue(
      target,
      input,
      this.resolveTargetContext(target, config, repoPath)
    )
  }

  createComment(
    target: ForgeRepoTarget,
    kind: 'pr' | 'issue',
    number: number,
    body: string,
    config: ForgeConfig,
    repoPath?: string
  ): Promise<ForgeComment> {
    return this.getProvider(target.provider).createComment(
      target,
      kind,
      number,
      body,
      this.resolveTargetContext(target, config, repoPath)
    )
  }

  updateItem(
    target: ForgeRepoTarget,
    kind: 'pr' | 'issue',
    number: number,
    input: ForgeUpdateItemInput,
    config: ForgeConfig,
    repoPath?: string
  ): Promise<ForgeUpdatedItem> {
    return this.getProvider(target.provider).updateItem(
      target,
      kind,
      number,
      input,
      this.resolveTargetContext(target, config, repoPath)
    )
  }

  updateComment(
    target: ForgeRepoTarget,
    kind: 'pr' | 'issue',
    number: number,
    commentId: string,
    body: string,
    config: ForgeConfig,
    repoPath?: string
  ): Promise<ForgeComment> {
    return this.getProvider(target.provider).updateComment(
      target,
      kind,
      number,
      commentId,
      body,
      this.resolveTargetContext(target, config, repoPath)
    )
  }

  deleteComment(
    target: ForgeRepoTarget,
    kind: 'pr' | 'issue',
    number: number,
    commentId: string,
    config: ForgeConfig,
    repoPath?: string
  ): Promise<void> {
    return this.getProvider(target.provider).deleteComment(
      target,
      kind,
      number,
      commentId,
      this.resolveTargetContext(target, config, repoPath)
    )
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
    config: ForgeConfig,
    repoPath?: string
  ): Promise<ForgeListPage<ForgeCiRun>> {
    return this.getCiProvider(target).listCiRuns(
      target,
      query,
      this.resolveTargetContext(target, config, repoPath)
    )
  }

  getCiRunDetail(
    target: ForgeRepoTarget,
    runId: string,
    config: ForgeConfig,
    repoPath?: string
  ): Promise<ForgeCiRunDetail> {
    return this.getCiProvider(target).getCiRunDetail(
      target,
      runId,
      this.resolveTargetContext(target, config, repoPath)
    )
  }

  getCiJobLog(
    target: ForgeRepoTarget,
    jobId: string,
    config: ForgeConfig,
    repoPath?: string
  ): Promise<ForgeCiJobLog> {
    return this.getCiProvider(target).getCiJobLog(
      target,
      jobId,
      this.resolveTargetContext(target, config, repoPath)
    )
  }

  runCiAction(
    target: ForgeRepoTarget,
    runId: string,
    ref: string,
    action: ForgeCiRunAction,
    config: ForgeConfig,
    repoPath?: string
  ): Promise<void> {
    return this.getCiProvider(target).runCiAction(
      target,
      runId,
      ref,
      action,
      this.resolveTargetContext(target, config, repoPath)
    )
  }
}
