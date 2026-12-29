import { execFileSync } from 'node:child_process'
import {
  normalizeForgeHost,
  type ForgeAuthTestResult,
  type ForgeChangedFile,
  type ForgeCiJob,
  type ForgeCiJobLog,
  type ForgeCiListQuery,
  type ForgeCiRun,
  type ForgeCiRunAction,
  type ForgeCiRunDetail,
  type ForgeCiStatus,
  type ForgeCloneRepository,
  type ForgeComment,
  type ForgeCreateIssueInput,
  type ForgeIssue,
  type ForgeIssueDetail,
  type ForgeLabel,
  type ForgeListPage,
  type ForgeListQuery,
  type ForgePullRequest,
  type ForgePullRequestDetail,
  type ForgeRepoTarget,
  type ForgeUpdatedItem,
  type ForgeUpdateItemInput
} from '@shared/forge-types'
import {
  cleanCiLog,
  forgeFetchJson,
  forgeFetchText,
  listProtectedBranchNames,
  parseGitRemoteUrl
} from '../http'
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
  /** Only on PRs returned by the issues / search endpoints */
  draft?: boolean
  body?: string | null
  user?: GhUser | null
  labels?: GhLabel[]
  comments?: number
  created_at: string
  updated_at: string
  html_url: string
  /** Present when the "issue" is actually a PR */
  pull_request?: { merged_at?: string | null } | null
}

interface GhSearchRaw {
  total_count: number
  items: GhIssueRaw[]
}

/** GitHub's search API never returns results past the first 1000 */
const GH_SEARCH_RESULT_CAP = 1000
/** Raw page size when listing issues: `/issues` mixes in PRs, which are dropped afterwards */
const GH_ISSUE_RAW_PER_PAGE = 100
/** Upper bound on raw `/issues` pages read per call while collecting one page of real issues */
const GH_ISSUE_MAX_RAW_PAGES = 3

/** `#123` / `123`: the user is looking for one specific item */
function parseItemNumber(search: string): number | null {
  const m = search.match(/^#?(\d+)$/)
  return m ? Number(m[1]) : null
}

function matchesStateFilter(state: 'open' | 'closed', filter: ForgeListQuery['state']): boolean {
  return filter === 'all' || state === filter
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

interface GhRunRaw {
  id: number
  name?: string | null
  display_title?: string | null
  run_number: number
  event: string
  status: string | null
  conclusion: string | null
  head_branch?: string | null
  head_sha: string
  actor?: GhUser | null
  triggering_actor?: GhUser | null
  created_at: string
  updated_at: string
  run_started_at?: string | null
  html_url: string
}

interface GhStepRaw {
  number: number
  name: string
  status: string
  conclusion: string | null
  started_at?: string | null
  completed_at?: string | null
}

interface GhJobRaw {
  id: number
  name: string
  status: string
  conclusion: string | null
  started_at?: string | null
  completed_at?: string | null
  html_url?: string | null
  steps?: GhStepRaw[]
}

function mapGhCiStatus(status: string | null, conclusion: string | null): ForgeCiStatus {
  if (status === 'in_progress') return 'in_progress'
  if (status !== 'completed') return 'queued'
  switch (conclusion) {
    case 'success':
      return 'success'
    case 'failure':
    case 'timed_out':
    case 'startup_failure':
      return 'failure'
    case 'cancelled':
      return 'cancelled'
    case 'skipped':
      return 'skipped'
    default:
      return 'neutral'
  }
}

function mapRun(raw: GhRunRaw): ForgeCiRun {
  const actor = raw.triggering_actor || raw.actor
  return {
    id: String(raw.id),
    number: raw.run_number,
    title: raw.display_title || raw.name || `#${raw.run_number}`,
    workflowName: raw.name || '',
    status: mapGhCiStatus(raw.status, raw.conclusion),
    event: raw.event,
    branch: raw.head_branch || '',
    sha: raw.head_sha,
    actor: actor ? { login: actor.login, avatarUrl: actor.avatar_url } : undefined,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    startedAt: raw.run_started_at || undefined,
    webUrl: raw.html_url
  }
}

function mapJob(raw: GhJobRaw): ForgeCiJob {
  return {
    id: String(raw.id),
    name: raw.name,
    stage: '',
    status: mapGhCiStatus(raw.status, raw.conclusion),
    startedAt: raw.started_at || undefined,
    completedAt: raw.completed_at || undefined,
    webUrl: raw.html_url || undefined,
    steps: (raw.steps ?? []).map((s) => ({
      number: s.number,
      name: s.name,
      status: mapGhCiStatus(s.status, s.conclusion),
      startedAt: s.started_at || undefined,
      completedAt: s.completed_at || undefined
    }))
  }
}

const GH_CI_STATUS_PARAM: Record<ForgeCiListQuery['status'], string> = {
  all: '',
  in_progress: 'in_progress',
  success: 'success',
  failure: 'failure'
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

function apiBase(host: string): string {
  const clean = normalizeForgeHost(host, 'github.com')
  return clean === 'github.com' ? 'https://api.github.com' : `https://${clean}/api/v3`
}

function resolveGitHubToken(ctx: ForgeRequestContext, host: string, override?: string): string {
  if (override !== undefined && override.trim()) return override.trim()
  const manual = (ctx.token ?? '').trim()
  if (manual) return manual
  // Only fall back to local `gh` CLI for github.com when no explicit account was selected
  if (!ctx.account && normalizeForgeHost(host, 'github.com') === 'github.com') {
    return tryReadGhCliToken()
  }
  return ''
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

/** A PR as returned by the issues / search endpoints (no branch refs; the detail view loads those) */
function mapIssueShapedPr(raw: GhIssueRaw): ForgePullRequest {
  return {
    number: raw.number,
    title: raw.title,
    state: raw.pull_request?.merged_at ? 'merged' : raw.state,
    draft: Boolean(raw.draft),
    author: {
      login: raw.user?.login || 'unknown',
      avatarUrl: raw.user?.avatar_url
    },
    labels: mapLabels(raw.labels),
    commentsCount: raw.comments ?? 0,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    headRef: '',
    baseRef: '',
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

  async getCloneConnection(ctx: ForgeRequestContext) {
    const host = normalizeForgeHost(ctx.account?.host || ctx.host || '', 'github.com')
    const url = new URL(`https://${host}`)
    if (!url.hostname || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new Error('Invalid GitHub host')
    }
    const token = resolveGitHubToken(ctx, host)
    if (!token) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    return { origin: url.origin, username: 'x-access-token', token }
  }

  async listCloneRepositories(page: number, ctx: ForgeRequestContext): Promise<ForgeListPage<ForgeCloneRepository>> {
    const { origin, token } = await this.getCloneConnection(ctx)
    const host = new URL(origin).hostname.toLowerCase()
    const repos = await forgeFetchJson<Array<{ full_name: string; private: boolean }>>(
      `${apiBase(host)}/user/repos?sort=pushed&per_page=50&page=${page}`,
      { providerLabel: this.label, headers: buildHeaders(token), hasToken: true, redirect: 'error' }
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
    const hostMatch = ctx.accounts.find(
      (account) => account.provider === this.id && account.host === parsed.host
    )
    if (!aliasMatch && !hostMatch && parsed.host !== 'github.com') return null
    const canonicalHost = aliasMatch?.host || hostMatch?.host || 'github.com'
    return {
      provider: this.id,
      providerLabel: canonicalHost === 'github.com' ? this.label : `GitHub (${canonicalHost})`,
      host: canonicalHost,
      ...(parsed.host !== canonicalHost ? { remoteHost: parsed.host } : {}),
      owner: parsed.owner,
      repo: parsed.repo,
      fullPath: parsed.fullPath,
      remoteName,
      webUrl: `https://${canonicalHost}/${parsed.fullPath}`,
      ciWebUrl: `https://${canonicalHost}/${parsed.fullPath}/actions`,
      ciApiSupported: true
    }
  }

  listProtectedBranches(target: ForgeRepoTarget, ctx: ForgeRequestContext): Promise<string[]> {
    const token = resolveGitHubToken(ctx, target.host)
    const repo = `${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}`
    return listProtectedBranchNames((page, perPage) =>
      forgeFetchJson(
        `${apiBase(target.host)}/repos/${repo}/branches?protected=true&per_page=${perPage}&page=${page}`,
        { providerLabel: this.label, headers: buildHeaders(token), hasToken: Boolean(token) }
      )
    )
  }

  async testAuth(
    ctx: ForgeRequestContext,
    overrideToken?: string,
    overrideHost?: string
  ): Promise<ForgeAuthTestResult> {
    const host = normalizeForgeHost(overrideHost || ctx.host || ctx.account?.host || '', 'github.com')
    const token = resolveGitHubToken(ctx, host, overrideToken)
    if (!token) {
      return {
        ok: false,
        providerLabel: this.label,
        message:
          host === 'github.com' && !ctx.account
            ? '未填写 Token 且未检测到本机 gh 登录态'
            : '请先填写 GitHub Personal Access Token'
      }
    }
    try {
      const user = await forgeFetchJson<{ login: string }>(`${apiBase(host)}/user`, {
        providerLabel: this.label,
        headers: buildHeaders(token),
        hasToken: true
      })
      return { ok: true, username: user.login, host, providerLabel: this.label }
    } catch (err) {
      return {
        ok: false,
        providerLabel: this.label,
        message: err instanceof Error ? err.message : String(err)
      }
    }
  }

  /**
   * Repository-wide search through GitHub's search API (`is:issue` / `is:pr`). The text is passed
   * through as-is, so GitHub qualifiers such as `author:octocat` or `label:bug` work. A bare
   * number (`123` / `#123`) also looks that item up directly, since the search only matches text.
   */
  private async searchItems(
    target: ForgeRepoTarget,
    kind: 'issue' | 'pr',
    query: ForgeListQuery,
    search: string,
    token: string
  ): Promise<ForgeListPage<GhIssueRaw>> {
    const perPage = query.perPage ?? 40
    const page = query.page ?? 1
    const base = apiBase(target.host)
    const stateQualifier =
      query.state === 'open' ? 'is:open' : query.state === 'closed' ? 'is:closed' : ''
    const q = [`repo:${target.fullPath}`, `is:${kind}`, stateQualifier, search]
      .filter(Boolean)
      .join(' ')
    const url = `${base}/search/issues?q=${encodeURIComponent(q)}&sort=updated&order=desc&per_page=${perPage}&page=${page}`
    const options = { providerLabel: this.label, headers: buildHeaders(token), hasToken: Boolean(token) }
    const res = await forgeFetchJson<GhSearchRaw>(url, options)
    const items = res.items ?? []

    const wanted = page === 1 ? parseItemNumber(search) : null
    if (wanted !== null && !items.some((i) => i.number === wanted)) {
      try {
        const direct = await forgeFetchJson<GhIssueRaw>(
          `${base}/repos/${target.fullPath}/issues/${wanted}`,
          options
        )
        if (
          Boolean(direct.pull_request) === (kind === 'pr') &&
          matchesStateFilter(direct.state, query.state)
        ) {
          items.unshift(direct)
        }
      } catch {
        // No such item (or no access): the search results stand on their own
      }
    }

    const reachable = Math.min(res.total_count ?? 0, GH_SEARCH_RESULT_CAP)
    return { items, nextPage: page * perPage < reachable ? page + 1 : null }
  }

  async listPullRequests(
    target: ForgeRepoTarget,
    query: ForgeListQuery,
    ctx: ForgeRequestContext
  ): Promise<ForgeListPage<ForgePullRequest>> {
    const token = resolveGitHubToken(ctx, target.host)
    const search = query.search?.trim()
    if (search) {
      const res = await this.searchItems(target, 'pr', query, search, token)
      return { items: res.items.map(mapIssueShapedPr), nextPage: res.nextPage }
    }

    const perPage = query.perPage ?? 40
    const page = query.page ?? 1
    const url = `${apiBase(target.host)}/repos/${target.fullPath}/pulls?state=${query.state}&sort=updated&direction=desc&per_page=${perPage}&page=${page}`
    const items = await forgeFetchJson<GhPrRaw[]>(url, {
      providerLabel: this.label,
      headers: buildHeaders(token),
      hasToken: Boolean(token)
    })
    return { items: items.map(mapPr), nextPage: items.length === perPage ? page + 1 : null }
  }

  async getPullRequestDetail(
    target: ForgeRepoTarget,
    number: number,
    ctx: ForgeRequestContext
  ): Promise<ForgePullRequestDetail> {
    const token = resolveGitHubToken(ctx, target.host)
    const base = apiBase(target.host)
    const headers = buildHeaders(token)
    const [prRaw, commentsRaw, filesRaw] = await Promise.all([
      forgeFetchJson<GhPrRaw>(`${base}/repos/${target.fullPath}/pulls/${number}`, {
        providerLabel: this.label,
        headers,
        hasToken: Boolean(token)
      }),
      forgeFetchJson<GhCommentRaw[]>(
        `${base}/repos/${target.fullPath}/issues/${number}/comments?per_page=100`,
        { providerLabel: this.label, headers, hasToken: Boolean(token) }
      ),
      forgeFetchJson<GhFileRaw[]>(
        `${base}/repos/${target.fullPath}/pulls/${number}/files?per_page=100`,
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
      commentsMayBeTruncated: commentsRaw.length >= 100,
      files,
      filesMayBeTruncated: filesRaw.length >= 100,
      fetchRef: `pull/${number}/head`
    }
  }

  async listIssues(
    target: ForgeRepoTarget,
    query: ForgeListQuery,
    ctx: ForgeRequestContext
  ): Promise<ForgeListPage<ForgeIssue>> {
    const token = resolveGitHubToken(ctx, target.host)
    const search = query.search?.trim()
    if (search) {
      const res = await this.searchItems(target, 'issue', query, search, token)
      return { items: res.items.map(mapIssue), nextPage: res.nextPage }
    }

    // `/issues` also returns PRs (on vscode most of a page), which are dropped here. Keep reading
    // raw pages until one page's worth of real issues is collected, so the list never shows a
    // handful of items; `nextPage` then points at the next unread raw page.
    const perPage = query.perPage ?? 40
    let rawPage = query.page ?? 1
    const base = apiBase(target.host)
    const collected: ForgeIssue[] = []
    for (let read = 0; read < GH_ISSUE_MAX_RAW_PAGES; read += 1) {
      const url = `${base}/repos/${target.fullPath}/issues?state=${query.state}&sort=updated&direction=desc&per_page=${GH_ISSUE_RAW_PER_PAGE}&page=${rawPage}`
      const items = await forgeFetchJson<GhIssueRaw[]>(url, {
        providerLabel: this.label,
        headers: buildHeaders(token),
        hasToken: Boolean(token)
      })
      for (const item of items) {
        if (!item.pull_request) collected.push(mapIssue(item))
      }
      if (items.length < GH_ISSUE_RAW_PER_PAGE) {
        return { items: collected, nextPage: null }
      }
      rawPage += 1
      if (collected.length >= perPage) break
    }
    return { items: collected, nextPage: rawPage }
  }

  async getIssueDetail(
    target: ForgeRepoTarget,
    number: number,
    ctx: ForgeRequestContext
  ): Promise<ForgeIssueDetail> {
    const token = resolveGitHubToken(ctx, target.host)
    const base = apiBase(target.host)
    const headers = buildHeaders(token)
    const [issueRaw, commentsRaw] = await Promise.all([
      forgeFetchJson<GhIssueRaw>(
        `${base}/repos/${target.fullPath}/issues/${number}`,
        { providerLabel: this.label, headers, hasToken: Boolean(token) }
      ),
      forgeFetchJson<GhCommentRaw[]>(
        `${base}/repos/${target.fullPath}/issues/${number}/comments?per_page=100`,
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
    const token = resolveGitHubToken(ctx, target.host)
    if (!token) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    const raw = await forgeFetchJson<GhIssueRaw>(
      `${apiBase(target.host)}/repos/${target.fullPath}/issues`,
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
    const token = resolveGitHubToken(ctx, target.host)
    if (!token) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    const raw = await forgeFetchJson<GhCommentRaw>(
      `${apiBase(target.host)}/repos/${target.fullPath}/issues/${number}/comments`,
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
    const token = resolveGitHubToken(ctx, target.host)
    if (!token) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    const payload: Record<string, unknown> = {}
    if (input.state !== undefined) payload.state = input.state
    if (input.title !== undefined) payload.title = input.title.trim()
    if (input.body !== undefined) payload.body = input.body

    const base = apiBase(target.host)
    const endpoint =
      kind === 'pr'
        ? `${base}/repos/${target.fullPath}/pulls/${number}`
        : `${base}/repos/${target.fullPath}/issues/${number}`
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
    const token = resolveGitHubToken(ctx, target.host)
    if (!token) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    const raw = await forgeFetchJson<GhCommentRaw>(
      `${apiBase(target.host)}/repos/${target.fullPath}/issues/comments/${encodeURIComponent(commentId)}`,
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
    const token = resolveGitHubToken(ctx, target.host)
    if (!token) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    await forgeFetchJson<void>(
      `${apiBase(target.host)}/repos/${target.fullPath}/issues/comments/${encodeURIComponent(commentId)}`,
      {
        providerLabel: this.label,
        method: 'DELETE',
        headers: buildHeaders(token),
        hasToken: true
      }
    )
  }

  async listCiRuns(
    target: ForgeRepoTarget,
    query: ForgeCiListQuery,
    ctx: ForgeRequestContext
  ): Promise<ForgeListPage<ForgeCiRun>> {
    const token = resolveGitHubToken(ctx, target.host)
    const perPage = query.perPage ?? 30
    const page = query.page ?? 1
    const params = new URLSearchParams({ per_page: String(perPage), page: String(page) })
    const status = GH_CI_STATUS_PARAM[query.status]
    if (status) params.set('status', status)
    if (query.branch?.trim()) params.set('branch', query.branch.trim())
    const res = await forgeFetchJson<{ total_count: number; workflow_runs: GhRunRaw[] }>(
      `${apiBase(target.host)}/repos/${target.fullPath}/actions/runs?${params.toString()}`,
      { providerLabel: this.label, headers: buildHeaders(token), hasToken: Boolean(token) }
    )
    const items = (res.workflow_runs ?? []).map(mapRun)
    return { items, nextPage: page * perPage < (res.total_count ?? 0) ? page + 1 : null }
  }

  async getCiRunDetail(
    target: ForgeRepoTarget,
    runId: string,
    ctx: ForgeRequestContext
  ): Promise<ForgeCiRunDetail> {
    const token = resolveGitHubToken(ctx, target.host)
    const options = { providerLabel: this.label, headers: buildHeaders(token), hasToken: Boolean(token) }
    const base = `${apiBase(target.host)}/repos/${target.fullPath}/actions/runs/${encodeURIComponent(runId)}`
    const [runRaw, jobsRaw] = await Promise.all([
      forgeFetchJson<GhRunRaw>(base, options),
      forgeFetchJson<{ jobs: GhJobRaw[] }>(`${base}/jobs?filter=latest&per_page=100`, options)
    ])
    const jobs = (jobsRaw.jobs ?? []).map(mapJob)
    return { ...mapRun(runRaw), jobs, jobsMayBeTruncated: jobs.length >= 100 }
  }

  async getCiJobLog(
    target: ForgeRepoTarget,
    jobId: string,
    ctx: ForgeRequestContext
  ): Promise<ForgeCiJobLog> {
    const token = resolveGitHubToken(ctx, target.host)
    if (!token) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    const raw = await forgeFetchText(
      `${apiBase(target.host)}/repos/${target.fullPath}/actions/jobs/${encodeURIComponent(jobId)}/logs`,
      { providerLabel: this.label, headers: buildHeaders(token), hasToken: true }
    )
    return cleanCiLog(raw)
  }

  async runCiAction(
    target: ForgeRepoTarget,
    runId: string,
    _ref: string,
    action: ForgeCiRunAction,
    ctx: ForgeRequestContext
  ): Promise<void> {
    const token = resolveGitHubToken(ctx, target.host)
    if (!token) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    const suffix =
      action === 'cancel' ? 'cancel' : action === 'rerun-failed' ? 'rerun-failed-jobs' : 'rerun'
    await forgeFetchJson<void>(
      `${apiBase(target.host)}/repos/${target.fullPath}/actions/runs/${encodeURIComponent(runId)}/${suffix}`,
      { providerLabel: this.label, method: 'POST', headers: buildHeaders(token), hasToken: true }
    )
  }
}
