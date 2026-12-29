import type {
  ForgeAuthTestResult,
  ForgeChangedFile,
  ForgeCloneRepository,
  ForgeComment,
  ForgeCreateIssueInput,
  ForgeIssue,
  ForgeIssueDetail,
  ForgeLabel,
  ForgeListPage,
  ForgeListQuery,
  ForgePullRequest,
  ForgePullRequestDetail,
  ForgeRepoTarget,
  ForgeUpdatedItem,
  ForgeUpdateItemInput
} from '@shared/forge-types'
import { forgeFetchJson, listProtectedBranchNames, parseGitRemoteUrl } from '../http'
import type { ForgeProvider, ForgeRequestContext } from '../types'

/**
 * Gitee's PR list has no text search, so a PR search scans recently updated PRs page by page and
 * filters them; each call reads at most this many pages of `GITEE_SCAN_PER_PAGE` before handing
 * back whatever it matched plus a cursor, so "load more" continues the scan.
 */
const GITEE_PR_SCAN_MAX_PAGES = 5
const GITEE_SCAN_PER_PAGE = 100

interface GiteeUser {
  login: string
  name?: string
  avatar_url?: string
}

interface GiteeLabel {
  name: string
  color?: string
}

interface GiteePrRaw {
  number: number
  title: string
  state: 'open' | 'closed' | 'merged'
  draft?: boolean
  body?: string | null
  user?: GiteeUser | null
  labels?: GiteeLabel[]
  comments?: number
  created_at: string
  updated_at: string
  html_url: string
  head?: { ref?: string }
  base?: { ref?: string }
}

interface GiteeIssueRaw {
  number: string
  title: string
  state: string
  body?: string | null
  user?: GiteeUser | null
  labels?: GiteeLabel[]
  comments?: number
  created_at: string
  updated_at: string
  html_url: string
}

interface GiteeCommentRaw {
  id: number
  body?: string | null
  user?: GiteeUser | null
  created_at: string
  updated_at?: string
}

interface GiteeFileRaw {
  filename: string
  status: string
  additions: string | number
  deletions: string | number
  patch?: { diff?: string } | string
}

function withTokenQuery(url: string, token: string): string {
  if (!token) return url
  const sep = url.includes('?') ? '&' : '?'
  return `${url}${sep}access_token=${encodeURIComponent(token)}`
}

function mapLabels(labels?: GiteeLabel[]): ForgeLabel[] {
  return (labels ?? []).map((l) => ({
    name: l.name,
    color: l.color ? `#${l.color.replace(/^#/, '')}` : undefined
  }))
}

/**
 * Gitee issue numbers are alphanumeric (e.g. `I8ABCD`), while ForgeIssue uses numeric display
 * when numeric or keeps a deterministic numeric hash fallback + maps original ident on webUrl.
 */
const giteeIssueIdentMap = new Map<string, string>()

function encodeGiteeIssueNumber(fullPath: string, ident: string): number {
  const num = Number(ident)
  if (Number.isSafeInteger(num) && num > 0) {
    giteeIssueIdentMap.set(`${fullPath}#${num}`, ident)
    return num
  }
  let hash = 0
  for (let i = 0; i < ident.length; i += 1) {
    hash = (hash * 31 + ident.charCodeAt(i)) >>> 0
  }
  const safeNum = (hash % 899999) + 100000
  giteeIssueIdentMap.set(`${fullPath}#${safeNum}`, ident)
  return safeNum
}

function decodeGiteeIssueIdent(fullPath: string, number: number): string {
  return giteeIssueIdentMap.get(`${fullPath}#${number}`) ?? String(number)
}

function mapPr(raw: GiteePrRaw): ForgePullRequest {
  return {
    number: raw.number,
    title: raw.title,
    state: raw.state === 'merged' ? 'merged' : raw.state === 'closed' ? 'closed' : 'open',
    draft: Boolean(raw.draft),
    author: {
      login: raw.user?.login || 'unknown',
      name: raw.user?.name,
      avatarUrl: raw.user?.avatar_url
    },
    labels: mapLabels(raw.labels),
    commentsCount: raw.comments ?? 0,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    headRef: raw.head?.ref || '',
    baseRef: raw.base?.ref || '',
    webUrl: raw.html_url
  }
}

function mapIssue(fullPath: string, raw: GiteeIssueRaw): ForgeIssue {
  const state = raw.state === 'closed' || raw.state === 'rejected' ? 'closed' : 'open'
  return {
    number: encodeGiteeIssueNumber(fullPath, raw.number),
    title: `[${raw.number}] ${raw.title}`.replace(/^\[(\d+)\]\s*/, ''),
    state,
    author: {
      login: raw.user?.login || 'unknown',
      name: raw.user?.name,
      avatarUrl: raw.user?.avatar_url
    },
    labels: mapLabels(raw.labels),
    commentsCount: raw.comments ?? 0,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    webUrl: raw.html_url
  }
}

function mapComment(raw: GiteeCommentRaw): ForgeComment {
  return {
    id: String(raw.id),
    author: {
      login: raw.user?.login || 'unknown',
      name: raw.user?.name,
      avatarUrl: raw.user?.avatar_url
    },
    body: raw.body || '',
    createdAt: raw.created_at,
    updatedAt: raw.updated_at
  }
}

export class GiteeForgeProvider implements ForgeProvider {
  readonly id = 'gitee' as const
  readonly label = 'Gitee'

  private getCloneToken(ctx: ForgeRequestContext): string {
    const token = ctx.token.trim()
    if (!token) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    return token
  }

  async getCloneConnection(ctx: ForgeRequestContext) {
    const token = this.getCloneToken(ctx)
    const origin = 'https://gitee.com'
    const { login } = await forgeFetchJson<GiteeUser>(withTokenQuery(`${origin}/api/v5/user`, token), {
      providerLabel: this.label, hasToken: true, redirect: 'error'
    })
    if (!login) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    return { origin, username: login, token }
  }

  async listCloneRepositories(page: number, ctx: ForgeRequestContext): Promise<ForgeListPage<ForgeCloneRepository>> {
    const origin = 'https://gitee.com'
    const endpoint = `${origin}/api/v5/user/repos?type=all&sort=full_name&per_page=50&page=${page}`
    const repos = await forgeFetchJson<Array<{ full_name: string; private: boolean }>>(
      withTokenQuery(endpoint, this.getCloneToken(ctx)),
      { providerLabel: this.label, hasToken: true, redirect: 'error' }
    )
    return {
      items: repos.map((repo) => ({ fullName: repo.full_name, url: `${origin}/${repo.full_name}.git`, private: repo.private })),
      nextPage: repos.length === 50 ? page + 1 : null
    }
  }

  matchRemote(
    remoteName: string,
    remoteUrl: string,
    ctx: ForgeRequestContext
  ): ForgeRepoTarget | null {
    const parsed = parseGitRemoteUrl(remoteUrl)
    if (!parsed) return null
    const aliasMatch = ctx.accounts.find(
      (account) =>
        account.provider === this.id && account.sshHostAliases.includes(parsed.host)
    )
    if (parsed.host !== 'gitee.com' && !aliasMatch) return null
    const canonicalHost = aliasMatch?.host || 'gitee.com'
    return {
      provider: this.id,
      providerLabel: this.label,
      host: canonicalHost,
      ...(parsed.host !== canonicalHost ? { remoteHost: parsed.host } : {}),
      owner: parsed.owner,
      repo: parsed.repo,
      fullPath: parsed.fullPath,
      remoteName,
      webUrl: `https://${canonicalHost}/${parsed.fullPath}`,
      // Gitee Go has no public pipeline API: the CI view only links to the web page
      ciWebUrl: `https://${canonicalHost}/${parsed.fullPath}/gitee_go/pipelines`,
      ciApiSupported: false
    }
  }

  listProtectedBranches(target: ForgeRepoTarget, ctx: ForgeRequestContext): Promise<string[]> {
    const token = (ctx.token || '').trim()
    const repo = `${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}`
    return listProtectedBranchNames((page, perPage) =>
      forgeFetchJson(
        withTokenQuery(
          `https://gitee.com/api/v5/repos/${repo}/branches?per_page=${perPage}&page=${page}`,
          token
        ),
        { providerLabel: this.label, hasToken: Boolean(token), redirect: 'error' }
      )
    )
  }

  async testAuth(ctx: ForgeRequestContext, overrideToken?: string): Promise<ForgeAuthTestResult> {
    const token = (overrideToken ?? ctx.token ?? '').trim()
    if (!token) {
      return { ok: false, providerLabel: this.label, message: '请先填写 Gitee 私人令牌' }
    }
    try {
      const user = await forgeFetchJson<{ login: string }>(
        withTokenQuery('https://gitee.com/api/v5/user', token),
        { providerLabel: this.label, hasToken: true }
      )
      return { ok: true, username: user.login, host: 'gitee.com', providerLabel: this.label }
    } catch (err) {
      return {
        ok: false,
        providerLabel: this.label,
        message: err instanceof Error ? err.message : String(err)
      }
    }
  }

  async listPullRequests(
    target: ForgeRepoTarget,
    query: ForgeListQuery,
    ctx: ForgeRequestContext
  ): Promise<ForgeListPage<ForgePullRequest>> {
    const token = (ctx.token || '').trim()
    const stateParam = query.state === 'all' ? 'all' : query.state === 'closed' ? 'closed' : 'open'
    const fetchPage = (page: number, perPage: number) =>
      forgeFetchJson<GiteePrRaw[]>(
        withTokenQuery(
          `https://gitee.com/api/v5/repos/${target.fullPath}/pulls?state=${stateParam}&sort=updated&direction=desc&per_page=${perPage}&page=${page}`,
          token
        ),
        { providerLabel: this.label, hasToken: Boolean(token) }
      )

    const perPage = query.perPage ?? 40
    let page = query.page ?? 1
    const q = query.search?.trim().toLowerCase()
    if (!q) {
      const items = await fetchPage(page, perPage)
      return { items: items.map(mapPr), nextPage: items.length === perPage ? page + 1 : null }
    }

    const matched: ForgePullRequest[] = []
    for (let read = 0; read < GITEE_PR_SCAN_MAX_PAGES; read += 1) {
      const items = await fetchPage(page, GITEE_SCAN_PER_PAGE)
      for (const p of items.map(mapPr)) {
        if (
          p.title.toLowerCase().includes(q) ||
          String(p.number).includes(q) ||
          p.author.login.toLowerCase().includes(q)
        ) {
          matched.push(p)
        }
      }
      if (items.length < GITEE_SCAN_PER_PAGE) return { items: matched, nextPage: null }
      page += 1
      if (matched.length >= perPage) break
    }
    return { items: matched, nextPage: page }
  }

  async getPullRequestDetail(
    target: ForgeRepoTarget,
    number: number,
    ctx: ForgeRequestContext
  ): Promise<ForgePullRequestDetail> {
    const token = (ctx.token || '').trim()
    const [prRaw, commentsRaw, filesRaw] = await Promise.all([
      forgeFetchJson<GiteePrRaw>(
        withTokenQuery(`https://gitee.com/api/v5/repos/${target.fullPath}/pulls/${number}`, token),
        { providerLabel: this.label, hasToken: Boolean(token) }
      ),
      forgeFetchJson<GiteeCommentRaw[]>(
        withTokenQuery(
          `https://gitee.com/api/v5/repos/${target.fullPath}/pulls/${number}/comments?per_page=100`,
          token
        ),
        { providerLabel: this.label, hasToken: Boolean(token) }
      ),
      forgeFetchJson<GiteeFileRaw[]>(
        withTokenQuery(
          `https://gitee.com/api/v5/repos/${target.fullPath}/pulls/${number}/files`,
          token
        ),
        { providerLabel: this.label, hasToken: Boolean(token) }
      )
    ])

    const files: ForgeChangedFile[] = filesRaw.map((f) => ({
      filename: f.filename,
      status: f.status,
      additions: Number(f.additions) || 0,
      deletions: Number(f.deletions) || 0,
      patch: typeof f.patch === 'string' ? f.patch : f.patch?.diff
    }))

    return {
      ...mapPr(prRaw),
      body: prRaw.body || '',
      comments: commentsRaw.map(mapComment),
      files,
      fetchRef: `pull/${number}/head`
    }
  }

  async listIssues(
    target: ForgeRepoTarget,
    query: ForgeListQuery,
    ctx: ForgeRequestContext
  ): Promise<ForgeListPage<ForgeIssue>> {
    const token = (ctx.token || '').trim()
    const perPage = query.perPage ?? 40
    const page = query.page ?? 1
    const stateParam = query.state === 'all' ? 'all' : query.state === 'closed' ? 'closed' : 'open'
    // `q` is Gitee's server-side keyword search over the whole repository
    const search = query.search?.trim()
    const searchParam = search ? `&q=${encodeURIComponent(search)}` : ''
    const url = withTokenQuery(
      `https://gitee.com/api/v5/repos/${target.fullPath}/issues?state=${stateParam}&sort=updated&direction=desc&per_page=${perPage}&page=${page}${searchParam}`,
      token
    )
    const items = await forgeFetchJson<GiteeIssueRaw[]>(url, {
      providerLabel: this.label,
      hasToken: Boolean(token)
    })
    return {
      items: items.map((item) => mapIssue(target.fullPath, item)),
      nextPage: items.length === perPage ? page + 1 : null
    }
  }

  async getIssueDetail(
    target: ForgeRepoTarget,
    number: number,
    ctx: ForgeRequestContext
  ): Promise<ForgeIssueDetail> {
    const token = (ctx.token || '').trim()
    const ident = decodeGiteeIssueIdent(target.fullPath, number)
    const [issueRaw, commentsRaw] = await Promise.all([
      forgeFetchJson<GiteeIssueRaw>(
        withTokenQuery(
          `https://gitee.com/api/v5/repos/${target.fullPath}/issues/${encodeURIComponent(ident)}`,
          token
        ),
        { providerLabel: this.label, hasToken: Boolean(token) }
      ),
      forgeFetchJson<GiteeCommentRaw[]>(
        withTokenQuery(
          `https://gitee.com/api/v5/repos/${target.fullPath}/issues/${encodeURIComponent(ident)}/comments?per_page=100`,
          token
        ),
        { providerLabel: this.label, hasToken: Boolean(token) }
      )
    ])

    return {
      ...mapIssue(target.fullPath, issueRaw),
      body: issueRaw.body || '',
      comments: commentsRaw.map(mapComment)
    }
  }

  async createIssue(
    target: ForgeRepoTarget,
    input: ForgeCreateIssueInput,
    ctx: ForgeRequestContext
  ): Promise<ForgeIssue> {
    const token = (ctx.token || '').trim()
    if (!token) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    const raw = await forgeFetchJson<GiteeIssueRaw>(
      `https://gitee.com/api/v5/repos/${encodeURIComponent(target.owner)}/issues`,
      {
        providerLabel: this.label,
        method: 'POST',
        hasToken: true,
        body: {
          access_token: token,
          repo: target.repo,
          title: input.title.trim(),
          body: input.body?.trim() || undefined,
          labels: input.labels && input.labels.length > 0 ? input.labels.join(',') : undefined
        }
      }
    )
    return mapIssue(target.fullPath, raw)
  }

  async createComment(
    target: ForgeRepoTarget,
    kind: 'pr' | 'issue',
    number: number,
    body: string,
    ctx: ForgeRequestContext
  ): Promise<ForgeComment> {
    const token = (ctx.token || '').trim()
    if (!token) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    const endpoint =
      kind === 'pr'
        ? `https://gitee.com/api/v5/repos/${target.fullPath}/pulls/${number}/comments`
        : `https://gitee.com/api/v5/repos/${target.fullPath}/issues/${encodeURIComponent(decodeGiteeIssueIdent(target.fullPath, number))}/comments`
    const raw = await forgeFetchJson<GiteeCommentRaw>(endpoint, {
      providerLabel: this.label,
      method: 'POST',
      hasToken: true,
      body: {
        access_token: token,
        body
      }
    })
    return mapComment(raw)
  }

  async updateItem(
    target: ForgeRepoTarget,
    kind: 'pr' | 'issue',
    number: number,
    input: ForgeUpdateItemInput,
    ctx: ForgeRequestContext
  ): Promise<ForgeUpdatedItem> {
    const token = (ctx.token || '').trim()
    if (!token) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    if (kind === 'pr') {
      const payload: Record<string, unknown> = { access_token: token }
      if (input.state !== undefined) payload.state = input.state
      if (input.title !== undefined) payload.title = input.title.trim()
      if (input.body !== undefined) payload.body = input.body
      const raw = await forgeFetchJson<GiteePrRaw>(
        `https://gitee.com/api/v5/repos/${target.fullPath}/pulls/${number}`,
        {
          providerLabel: this.label,
          method: 'PATCH',
          hasToken: true,
          body: payload
        }
      )
      return {
        state: raw.state === 'merged' ? 'merged' : raw.state === 'closed' ? 'closed' : 'open',
        title: raw.title,
        body: raw.body || '',
        updatedAt: raw.updated_at
      }
    }

    const ident = decodeGiteeIssueIdent(target.fullPath, number)
    const payload: Record<string, unknown> = { access_token: token, repo: target.repo }
    if (input.state !== undefined) payload.state = input.state
    if (input.title !== undefined) payload.title = input.title.trim()
    if (input.body !== undefined) payload.body = input.body
    const raw = await forgeFetchJson<GiteeIssueRaw>(
      `https://gitee.com/api/v5/repos/${encodeURIComponent(target.owner)}/issues/${encodeURIComponent(ident)}`,
      {
        providerLabel: this.label,
        method: 'PATCH',
        hasToken: true,
        body: payload
      }
    )
    return {
      state: raw.state === 'closed' || raw.state === 'rejected' ? 'closed' : 'open',
      title: raw.title,
      body: raw.body || '',
      updatedAt: raw.updated_at
    }
  }

  async updateComment(
    target: ForgeRepoTarget,
    kind: 'pr' | 'issue',
    _number: number,
    commentId: string,
    body: string,
    ctx: ForgeRequestContext
  ): Promise<ForgeComment> {
    const token = (ctx.token || '').trim()
    if (!token) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    const endpoint =
      kind === 'pr'
        ? `https://gitee.com/api/v5/repos/${target.fullPath}/pulls/comments/${encodeURIComponent(commentId)}`
        : `https://gitee.com/api/v5/repos/${target.fullPath}/issues/comments/${encodeURIComponent(commentId)}`
    const raw = await forgeFetchJson<GiteeCommentRaw>(endpoint, {
      providerLabel: this.label,
      method: 'PATCH',
      hasToken: true,
      body: { access_token: token, body }
    })
    return mapComment(raw)
  }

  async deleteComment(
    target: ForgeRepoTarget,
    kind: 'pr' | 'issue',
    _number: number,
    commentId: string,
    ctx: ForgeRequestContext
  ): Promise<void> {
    const token = (ctx.token || '').trim()
    if (!token) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    const base =
      kind === 'pr'
        ? `https://gitee.com/api/v5/repos/${target.fullPath}/pulls/comments/${encodeURIComponent(commentId)}`
        : `https://gitee.com/api/v5/repos/${target.fullPath}/issues/comments/${encodeURIComponent(commentId)}`
    await forgeFetchJson<void>(withTokenQuery(base, token), {
      providerLabel: this.label,
      method: 'DELETE',
      hasToken: true
    })
  }
}
