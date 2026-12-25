import { execFileSync } from 'node:child_process'
import type {
  ForgeAuthTestResult,
  ForgeChangedFile,
  ForgeComment,
  ForgeCreateIssueInput,
  ForgeIssue,
  ForgeIssueDetail,
  ForgeLabel,
  ForgeListQuery,
  ForgePullRequest,
  ForgePullRequestDetail,
  ForgeRepoTarget,
  ForgeUpdatedItem,
  ForgeUpdateItemInput
} from '@shared/forge-types'
import { forgeFetchJson, parseGitRemoteUrl } from '../http'
import type { ForgeProvider, ForgeRequestContext } from '../types'

interface GhUser {
  login: string
  avatar_url?: string
}

interface GhLabel {
  name: string
  color?: string
}

interface GhPrRaw {
  number: number
  title: string
  state: 'open' | 'closed'
  draft?: boolean
  merged_at?: string | null
  body?: string | null
  user?: GhUser | null
  labels?: GhLabel[]
  comments?: number
  review_comments?: number
  created_at: string
  updated_at: string
  html_url: string
  head?: { ref?: string }
  base?: { ref?: string }
}

interface GhIssueRaw {
  number: number
  title: string
  state: 'open' | 'closed'
  body?: string | null
  user?: GhUser | null
  labels?: GhLabel[]
  comments?: number
  created_at: string
  updated_at: string
  html_url: string
  pull_request?: unknown
}

interface GhCommentRaw {
  id: number
  body?: string | null
  user?: GhUser | null
  created_at: string
  updated_at?: string
  html_url?: string
}

interface GhFileRaw {
  filename: string
  previous_filename?: string
  status: string
  additions: number
  deletions: number
  patch?: string
}

let cachedGhCliToken: { value: string; checkedAt: number } | null = null

function tryReadGhCliToken(): string {
  const now = Date.now()
  if (cachedGhCliToken && now - cachedGhCliToken.checkedAt < 60_000) {
    return cachedGhCliToken.value
  }
  try {
    const out = execFileSync('gh', ['auth', 'token'], {
      encoding: 'utf-8',
      windowsHide: true,
      timeout: 1500,
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
    cachedGhCliToken = { value: out, checkedAt: now }
    return out
  } catch {
    cachedGhCliToken = { value: '', checkedAt: now }
    return ''
  }
}

function resolveGitHubToken(ctx: ForgeRequestContext, override?: string): string {
  const manual = (override ?? ctx.tokens.githubToken ?? '').trim()
  if (manual) return manual
  return tryReadGhCliToken()
}

function buildHeaders(token: string): Record<string, string> {
  const h: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28'
  }
  if (token) h.Authorization = `Bearer ${token}`
  return h
}

function mapLabels(labels?: GhLabel[]): ForgeLabel[] {
  return (labels ?? []).map((l) => ({
    name: l.name,
    color: l.color ? `#${l.color.replace(/^#/, '')}` : undefined
  }))
}

function mapPr(raw: GhPrRaw): ForgePullRequest {
  return {
    number: raw.number,
    title: raw.title,
    state: raw.merged_at ? 'merged' : raw.state,
    draft: Boolean(raw.draft),
    author: {
      login: raw.user?.login || 'unknown',
      avatarUrl: raw.user?.avatar_url
    },
    labels: mapLabels(raw.labels),
    commentsCount: (raw.comments ?? 0) + (raw.review_comments ?? 0),
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    headRef: raw.head?.ref || '',
    baseRef: raw.base?.ref || '',
    webUrl: raw.html_url
  }
}

function mapIssue(raw: GhIssueRaw): ForgeIssue {
  return {
    number: raw.number,
    title: raw.title,
    state: raw.state,
    author: {
      login: raw.user?.login || 'unknown',
      avatarUrl: raw.user?.avatar_url
    },
    labels: mapLabels(raw.labels),
    commentsCount: raw.comments ?? 0,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    webUrl: raw.html_url
  }
}

function mapComment(raw: GhCommentRaw): ForgeComment {
  return {
    id: String(raw.id),
    author: {
      login: raw.user?.login || 'unknown',
      avatarUrl: raw.user?.avatar_url
    },
    body: raw.body || '',
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    webUrl: raw.html_url
  }
}

export class GitHubForgeProvider implements ForgeProvider {
  readonly id = 'github' as const
  readonly label = 'GitHub'

  matchRemote(remoteName: string, remoteUrl: string): ForgeRepoTarget | null {
    const parsed = parseGitRemoteUrl(remoteUrl)
    if (!parsed || parsed.host !== 'github.com') return null
    return {
      provider: this.id,
      providerLabel: this.label,
      host: parsed.host,
      owner: parsed.owner,
      repo: parsed.repo,
      fullPath: parsed.fullPath,
      remoteName,
      webUrl: `https://github.com/${parsed.fullPath}`
    }
  }

  async testAuth(ctx: ForgeRequestContext, overrideToken?: string): Promise<ForgeAuthTestResult> {
    const token = resolveGitHubToken(ctx, overrideToken)
    if (!token) {
      return { ok: false, providerLabel: this.label, message: '未填写 Token 且未检测到本机 gh 登录态' }
    }
    try {
      const user = await forgeFetchJson<{ login: string }>('https://api.github.com/user', {
        providerLabel: this.label,
        headers: buildHeaders(token),
        hasToken: true
      })
      return { ok: true, username: user.login, providerLabel: this.label }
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
  ): Promise<ForgePullRequest[]> {
    const token = resolveGitHubToken(ctx)
    const perPage = query.perPage ?? 30
    const page = query.page ?? 1
    const url = `https://api.github.com/repos/${target.fullPath}/pulls?state=${query.state}&sort=updated&direction=desc&per_page=${perPage}&page=${page}`
    const items = await forgeFetchJson<GhPrRaw[]>(url, {
      providerLabel: this.label,
      headers: buildHeaders(token),
      hasToken: Boolean(token)
    })
    let list = items.map(mapPr)
    const q = query.search?.trim().toLowerCase()
    if (q) {
      list = list.filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          String(p.number).includes(q) ||
          p.author.login.toLowerCase().includes(q) ||
          p.labels.some((l) => l.name.toLowerCase().includes(q))
      )
    }
    return list
  }

  async getPullRequestDetail(
    target: ForgeRepoTarget,
    number: number,
    ctx: ForgeRequestContext
  ): Promise<ForgePullRequestDetail> {
    const token = resolveGitHubToken(ctx)
    const headers = buildHeaders(token)
    const [prRaw, commentsRaw, filesRaw] = await Promise.all([
      forgeFetchJson<GhPrRaw>(`https://api.github.com/repos/${target.fullPath}/pulls/${number}`, {
        providerLabel: this.label,
        headers,
        hasToken: Boolean(token)
      }),
      forgeFetchJson<GhCommentRaw[]>(
        `https://api.github.com/repos/${target.fullPath}/issues/${number}/comments?per_page=100`,
        { providerLabel: this.label, headers, hasToken: Boolean(token) }
      ),
      forgeFetchJson<GhFileRaw[]>(
        `https://api.github.com/repos/${target.fullPath}/pulls/${number}/files?per_page=100`,
        { providerLabel: this.label, headers, hasToken: Boolean(token) }
      )
    ])

    const files: ForgeChangedFile[] = filesRaw.map((f) => ({
      filename: f.filename,
      previousFilename: f.previous_filename,
      status: f.status,
      additions: f.additions,
      deletions: f.deletions,
      patch: f.patch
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
  ): Promise<ForgeIssue[]> {
    const token = resolveGitHubToken(ctx)
    const perPage = query.perPage ?? 40
    const page = query.page ?? 1
    const url = `https://api.github.com/repos/${target.fullPath}/issues?state=${query.state}&sort=updated&direction=desc&per_page=${perPage}&page=${page}`
    const items = await forgeFetchJson<GhIssueRaw[]>(url, {
      providerLabel: this.label,
      headers: buildHeaders(token),
      hasToken: Boolean(token)
    })
    // GitHub's /issues endpoint also returns PRs; filter them out cleanly
    let list = items.filter((item) => !item.pull_request).map(mapIssue)
    const q = query.search?.trim().toLowerCase()
    if (q) {
      list = list.filter(
        (i) =>
          i.title.toLowerCase().includes(q) ||
          String(i.number).includes(q) ||
          i.author.login.toLowerCase().includes(q) ||
          i.labels.some((l) => l.name.toLowerCase().includes(q))
      )
    }
    return list
  }

  async getIssueDetail(
    target: ForgeRepoTarget,
    number: number,
    ctx: ForgeRequestContext
  ): Promise<ForgeIssueDetail> {
    const token = resolveGitHubToken(ctx)
    const headers = buildHeaders(token)
    const [issueRaw, commentsRaw] = await Promise.all([
      forgeFetchJson<GhIssueRaw>(
        `https://api.github.com/repos/${target.fullPath}/issues/${number}`,
        { providerLabel: this.label, headers, hasToken: Boolean(token) }
      ),
      forgeFetchJson<GhCommentRaw[]>(
        `https://api.github.com/repos/${target.fullPath}/issues/${number}/comments?per_page=100`,
        { providerLabel: this.label, headers, hasToken: Boolean(token) }
      )
    ])

    return {
      ...mapIssue(issueRaw),
      body: issueRaw.body || '',
      comments: commentsRaw.map(mapComment)
    }
  }

  async createIssue(
    target: ForgeRepoTarget,
    input: ForgeCreateIssueInput,
    ctx: ForgeRequestContext
  ): Promise<ForgeIssue> {
    const token = resolveGitHubToken(ctx)
    if (!token) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    const raw = await forgeFetchJson<GhIssueRaw>(
      `https://api.github.com/repos/${target.fullPath}/issues`,
      {
        providerLabel: this.label,
        method: 'POST',
        headers: buildHeaders(token),
        hasToken: true,
        body: {
          title: input.title.trim(),
          body: input.body?.trim() || undefined,
          labels: input.labels && input.labels.length > 0 ? input.labels : undefined
        }
      }
    )
    return mapIssue(raw)
  }

  async createComment(
    target: ForgeRepoTarget,
    _kind: 'pr' | 'issue',
    number: number,
    body: string,
    ctx: ForgeRequestContext
  ): Promise<ForgeComment> {
    const token = resolveGitHubToken(ctx)
    if (!token) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    const raw = await forgeFetchJson<GhCommentRaw>(
      `https://api.github.com/repos/${target.fullPath}/issues/${number}/comments`,
      {
        providerLabel: this.label,
        method: 'POST',
        headers: buildHeaders(token),
        hasToken: true,
        body: { body }
      }
    )
    return mapComment(raw)
  }

  async updateItem(
    target: ForgeRepoTarget,
    kind: 'pr' | 'issue',
    number: number,
    input: ForgeUpdateItemInput,
    ctx: ForgeRequestContext
  ): Promise<ForgeUpdatedItem> {
    const token = resolveGitHubToken(ctx)
    if (!token) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    const payload: Record<string, unknown> = {}
    if (input.state !== undefined) payload.state = input.state
    if (input.title !== undefined) payload.title = input.title.trim()
    if (input.body !== undefined) payload.body = input.body

    const endpoint =
      kind === 'pr'
        ? `https://api.github.com/repos/${target.fullPath}/pulls/${number}`
        : `https://api.github.com/repos/${target.fullPath}/issues/${number}`
    const raw = await forgeFetchJson<GhPrRaw | GhIssueRaw>(endpoint, {
      providerLabel: this.label,
      method: 'PATCH',
      headers: buildHeaders(token),
      hasToken: true,
      body: payload
    })
    const mergedAt = 'merged_at' in raw ? raw.merged_at : null
    return {
      state: mergedAt ? 'merged' : raw.state,
      title: raw.title,
      body: raw.body || '',
      updatedAt: raw.updated_at
    }
  }

  async updateComment(
    target: ForgeRepoTarget,
    _kind: 'pr' | 'issue',
    _number: number,
    commentId: string,
    body: string,
    ctx: ForgeRequestContext
  ): Promise<ForgeComment> {
    const token = resolveGitHubToken(ctx)
    if (!token) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    const raw = await forgeFetchJson<GhCommentRaw>(
      `https://api.github.com/repos/${target.fullPath}/issues/comments/${encodeURIComponent(commentId)}`,
      {
        providerLabel: this.label,
        method: 'PATCH',
        headers: buildHeaders(token),
        hasToken: true,
        body: { body }
      }
    )
    return mapComment(raw)
  }

  async deleteComment(
    target: ForgeRepoTarget,
    _kind: 'pr' | 'issue',
    _number: number,
    commentId: string,
    ctx: ForgeRequestContext
  ): Promise<void> {
    const token = resolveGitHubToken(ctx)
    if (!token) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    await forgeFetchJson<void>(
      `https://api.github.com/repos/${target.fullPath}/issues/comments/${encodeURIComponent(commentId)}`,
      {
        providerLabel: this.label,
        method: 'DELETE',
        headers: buildHeaders(token),
        hasToken: true
      }
    )
  }
}
