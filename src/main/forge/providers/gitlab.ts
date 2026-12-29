import {
  normalizeForgeHost,
  type ForgeAccount,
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

interface GlUser {
  username: string
  name?: string
  avatar_url?: string
}

interface GlMrRaw {
  iid: number
  title: string
  state: 'opened' | 'closed' | 'merged' | 'locked'
  draft?: boolean
  work_in_progress?: boolean
  description?: string | null
  author?: GlUser | null
  labels?: string[]
  user_notes_count?: number
  created_at: string
  updated_at: string
  source_branch?: string
  target_branch?: string
  web_url: string
}

interface GlIssueRaw {
  iid: number
  title: string
  state: 'opened' | 'closed'
  description?: string | null
  author?: GlUser | null
  labels?: string[]
  user_notes_count?: number
  created_at: string
  updated_at: string
  web_url: string
}

interface GlNoteRaw {
  id: number
  body?: string | null
  system?: boolean
  author?: GlUser | null
  created_at: string
  updated_at?: string
}

interface GlDiffChange {
  old_path: string
  new_path: string
  new_file?: boolean
  deleted_file?: boolean
  renamed_file?: boolean
  diff?: string
}

interface GlPipelineRaw {
  id: number
  iid: number
  name?: string | null
  sha: string
  ref: string
  status: string
  source?: string
  created_at: string
  updated_at: string
  started_at?: string | null
  web_url: string
  /** Only on the single-pipeline endpoint */
  user?: GlUser | null
}

interface GlJobRaw {
  id: number
  name: string
  stage?: string
  status: string
  started_at?: string | null
  finished_at?: string | null
  web_url?: string
}

function mapGlCiStatus(status: string): ForgeCiStatus {
  switch (status) {
    case 'running':
      return 'in_progress'
    case 'success':
      return 'success'
    case 'failed':
      return 'failure'
    case 'canceled':
    case 'canceling':
      return 'cancelled'
    case 'skipped':
      return 'skipped'
    case 'manual':
      return 'neutral'
    default:
      // created / waiting_for_resource / preparing / pending / scheduled
      return 'queued'
  }
}

function mapPipeline(raw: GlPipelineRaw, commitTitle = ''): ForgeCiRun {
  return {
    id: String(raw.id),
    number: raw.iid,
    title: raw.name || commitTitle || `Pipeline #${raw.iid}`,
    workflowName: '',
    status: mapGlCiStatus(raw.status),
    event: raw.source || '',
    branch: raw.ref,
    sha: raw.sha,
    actor: raw.user
      ? { login: raw.user.username, name: raw.user.name, avatarUrl: raw.user.avatar_url }
      : undefined,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    startedAt: raw.started_at || undefined,
    webUrl: raw.web_url
  }
}

function mapGlJob(raw: GlJobRaw): ForgeCiJob {
  return {
    id: String(raw.id),
    name: raw.name,
    stage: raw.stage || '',
    status: mapGlCiStatus(raw.status),
    startedAt: raw.started_at || undefined,
    completedAt: raw.finished_at || undefined,
    webUrl: raw.web_url,
    steps: []
  }
}

const GL_CI_STATUS_PARAM: Record<ForgeCiListQuery['status'], string> = {
  all: '',
  in_progress: 'running',
  success: 'success',
  failure: 'failed'
}

export function parseCustomGitLabHosts(raw: string): Set<string> {
  const set = new Set<string>()
  for (const part of (raw || '').split(/[\s,;]+/)) {
    const clean = normalizeForgeHost(part)
    if (clean) set.add(clean)
  }
  return set
}

export function getConfiguredGitLabHosts(accounts: ForgeAccount[]): Set<string> {
  const set = new Set<string>()
  for (const account of accounts) {
    if (account.provider === 'gitlab' && account.host) {
      set.add(account.host.toLowerCase())
    }
  }
  return set
}

function buildHeaders(token: string): Record<string, string> {
  return token ? { 'PRIVATE-TOKEN': token } : {}
}

function apiBase(host: string): string {
  return `https://${host}/api/v4`
}

function countDiffStats(diff?: string): { additions: number; deletions: number } {
  if (!diff) return { additions: 0, deletions: 0 }
  let additions = 0
  let deletions = 0
  for (const line of diff.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) additions += 1
    else if (line.startsWith('-') && !line.startsWith('---')) deletions += 1
  }
  return { additions, deletions }
}

function mapMr(raw: GlMrRaw): ForgePullRequest {
  return {
    number: raw.iid,
    title: raw.title,
    state: raw.state === 'merged' ? 'merged' : raw.state === 'closed' ? 'closed' : 'open',
    draft: Boolean(raw.draft || raw.work_in_progress),
    author: {
      login: raw.author?.username || 'unknown',
      name: raw.author?.name,
      avatarUrl: raw.author?.avatar_url
    },
    labels: (raw.labels ?? []).map((name) => ({ name })),
    commentsCount: raw.user_notes_count ?? 0,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    headRef: raw.source_branch || '',
    baseRef: raw.target_branch || '',
    webUrl: raw.web_url
  }
}

function mapIssue(raw: GlIssueRaw): ForgeIssue {
  return {
    number: raw.iid,
    title: raw.title,
    state: raw.state === 'closed' ? 'closed' : 'open',
    author: {
      login: raw.author?.username || 'unknown',
      name: raw.author?.name,
      avatarUrl: raw.author?.avatar_url
    },
    labels: (raw.labels ?? []).map((name) => ({ name })),
    commentsCount: raw.user_notes_count ?? 0,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    webUrl: raw.web_url
  }
}

function mapNote(raw: GlNoteRaw): ForgeComment {
  return {
    id: String(raw.id),
    author: {
      login: raw.author?.username || 'unknown',
      name: raw.author?.name,
      avatarUrl: raw.author?.avatar_url
    },
    body: raw.body || '',
    createdAt: raw.created_at,
    updatedAt: raw.updated_at
  }
}

export class GitLabForgeProvider implements ForgeProvider {
  readonly id = 'gitlab' as const
  readonly label = 'GitLab'

  async getCloneConnection(ctx: ForgeRequestContext) {
    const token = ctx.token.trim()
    if (!token) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    const host = normalizeForgeHost(ctx.account?.host || ctx.host || '', 'gitlab.com')
    const url = new URL(`https://${host}`)
    if (!url.hostname || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new Error('Invalid GitLab host')
    }
    return { origin: url.origin, username: 'oauth2', token }
  }

  async listCloneRepositories(page: number, ctx: ForgeRequestContext): Promise<ForgeListPage<ForgeCloneRepository>> {
    const { origin, token } = await this.getCloneConnection(ctx)
    const repos = await forgeFetchJson<Array<{ path_with_namespace: string; visibility: string }>>(
      `${origin}/api/v4/projects?membership=true&order_by=last_activity_at&sort=desc&per_page=50&page=${page}`,
      { providerLabel: this.label, headers: buildHeaders(token), hasToken: true, redirect: 'error' }
    )
    return {
      items: repos.map((repo) => ({
        fullName: repo.path_with_namespace,
        url: `${origin}/${repo.path_with_namespace}.git`,
        private: repo.visibility === 'private'
      })),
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
    const configuredHosts = getConfiguredGitLabHosts(ctx.accounts)
    const canonicalHost = aliasMatch?.host || parsed.host
    const isGitLab =
      Boolean(aliasMatch) ||
      canonicalHost === 'gitlab.com' ||
      canonicalHost.includes('gitlab') ||
      configuredHosts.has(canonicalHost)
    if (!isGitLab) return null

    return {
      provider: this.id,
      providerLabel: canonicalHost === 'gitlab.com' ? this.label : `GitLab (${canonicalHost})`,
      host: canonicalHost,
      ...(parsed.host !== canonicalHost ? { remoteHost: parsed.host } : {}),
      owner: parsed.owner,
      repo: parsed.repo,
      fullPath: parsed.fullPath,
      remoteName,
      webUrl: `https://${canonicalHost}/${parsed.fullPath}`,
      ciWebUrl: `https://${canonicalHost}/${parsed.fullPath}/-/pipelines`,
      ciApiSupported: true
    }
  }

  async listProtectedBranches(target: ForgeRepoTarget, ctx: ForgeRequestContext): Promise<string[]> {
    // Unlike user-initiated forge actions, this lookup runs on opening a repository.
    if (
      target.host !== 'gitlab.com' &&
      !getConfiguredGitLabHosts(ctx.accounts).has(target.host.toLowerCase())
    ) {
      return []
    }
    const token = (ctx.token || '').trim()
    const project = encodeURIComponent(target.fullPath)
    return listProtectedBranchNames((page, perPage) =>
      forgeFetchJson(
        `${apiBase(target.host)}/projects/${project}/repository/branches?per_page=${perPage}&page=${page}`,
        {
          providerLabel: this.label,
          headers: buildHeaders(token),
          hasToken: Boolean(token),
          redirect: 'error'
        }
      )
    )
  }

  async testAuth(
    ctx: ForgeRequestContext,
    overrideToken?: string,
    overrideHost?: string
  ): Promise<ForgeAuthTestResult> {
    const token = (overrideToken ?? ctx.token ?? '').trim()
    if (!token) {
      return { ok: false, providerLabel: this.label, message: '请先填写 GitLab Personal Access Token' }
    }
    const host = normalizeForgeHost(overrideHost || ctx.host || ctx.account?.host || '', 'gitlab.com')
    try {
      const user = await forgeFetchJson<{ username: string }>(`${apiBase(host)}/user`, {
        providerLabel: this.label,
        headers: buildHeaders(token),
        hasToken: true
      })
      return { ok: true, username: user.username, host, providerLabel: this.label }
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
    const projectId = encodeURIComponent(target.fullPath)
    const stateParam =
      query.state === 'all' ? 'all' : query.state === 'closed' ? 'closed' : 'opened'
    const searchParam = query.search?.trim()
      ? `&search=${encodeURIComponent(query.search.trim())}`
      : ''
    const perPage = query.perPage ?? 30
    const page = query.page ?? 1
    const url = `${apiBase(target.host)}/projects/${projectId}/merge_requests?state=${stateParam}&order_by=updated_at&sort=desc&per_page=${perPage}&page=${page}${searchParam}`
    const items = await forgeFetchJson<GlMrRaw[]>(url, {
      providerLabel: this.label,
      headers: buildHeaders(token),
      hasToken: Boolean(token)
    })
    return { items: items.map(mapMr), nextPage: items.length === perPage ? page + 1 : null }
  }

  async getPullRequestDetail(
    target: ForgeRepoTarget,
    number: number,
    ctx: ForgeRequestContext
  ): Promise<ForgePullRequestDetail> {
    const token = (ctx.token || '').trim()
    const headers = buildHeaders(token)
    const projectId = encodeURIComponent(target.fullPath)
    const base = `${apiBase(target.host)}/projects/${projectId}/merge_requests/${number}`

    const [mrRaw, notesRaw, changesRaw] = await Promise.all([
      forgeFetchJson<GlMrRaw>(base, {
        providerLabel: this.label,
        headers,
        hasToken: Boolean(token)
      }),
      forgeFetchJson<GlNoteRaw[]>(`${base}/notes?sort=asc&per_page=100`, {
        providerLabel: this.label,
        headers,
        hasToken: Boolean(token)
      }),
      forgeFetchJson<{ changes?: GlDiffChange[] }>(`${base}/changes`, {
        providerLabel: this.label,
        headers,
        hasToken: Boolean(token)
      })
    ])

    const files: ForgeChangedFile[] = (changesRaw.changes ?? []).map((c) => {
      const stats = countDiffStats(c.diff)
      return {
        filename: c.new_path,
        previousFilename: c.renamed_file ? c.old_path : undefined,
        status: c.new_file
          ? 'added'
          : c.deleted_file
            ? 'removed'
            : c.renamed_file
              ? 'renamed'
              : 'modified',
        additions: stats.additions,
        deletions: stats.deletions,
        patch: c.diff
      }
    })

    return {
      ...mapMr(mrRaw),
      body: mrRaw.description || '',
      comments: notesRaw.filter((n) => !n.system).map(mapNote),
      commentsMayBeTruncated: notesRaw.length >= 100,
      files,
      fetchRef: `merge-requests/${number}/head`
    }
  }

  async listIssues(
    target: ForgeRepoTarget,
    query: ForgeListQuery,
    ctx: ForgeRequestContext
  ): Promise<ForgeListPage<ForgeIssue>> {
    const token = (ctx.token || '').trim()
    const projectId = encodeURIComponent(target.fullPath)
    const stateParam =
      query.state === 'all' ? 'all' : query.state === 'closed' ? 'closed' : 'opened'
    const searchParam = query.search?.trim()
      ? `&search=${encodeURIComponent(query.search.trim())}`
      : ''
    const perPage = query.perPage ?? 30
    const page = query.page ?? 1
    const url = `${apiBase(target.host)}/projects/${projectId}/issues?state=${stateParam}&order_by=updated_at&sort=desc&per_page=${perPage}&page=${page}${searchParam}`
    const items = await forgeFetchJson<GlIssueRaw[]>(url, {
      providerLabel: this.label,
      headers: buildHeaders(token),
      hasToken: Boolean(token)
    })
    return { items: items.map(mapIssue), nextPage: items.length === perPage ? page + 1 : null }
  }

  async getIssueDetail(
    target: ForgeRepoTarget,
    number: number,
    ctx: ForgeRequestContext
  ): Promise<ForgeIssueDetail> {
    const token = (ctx.token || '').trim()
    const headers = buildHeaders(token)
    const projectId = encodeURIComponent(target.fullPath)
    const base = `${apiBase(target.host)}/projects/${projectId}/issues/${number}`

    const [issueRaw, notesRaw] = await Promise.all([
      forgeFetchJson<GlIssueRaw>(base, {
        providerLabel: this.label,
        headers,
        hasToken: Boolean(token)
      }),
      forgeFetchJson<GlNoteRaw[]>(`${base}/notes?sort=asc&per_page=100`, {
        providerLabel: this.label,
        headers,
        hasToken: Boolean(token)
      })
    ])

    return {
      ...mapIssue(issueRaw),
      body: issueRaw.description || '',
      comments: notesRaw.filter((n) => !n.system).map(mapNote),
      commentsMayBeTruncated: notesRaw.length >= 100
    }
  }

  async createIssue(
    target: ForgeRepoTarget,
    input: ForgeCreateIssueInput,
    ctx: ForgeRequestContext
  ): Promise<ForgeIssue> {
    const token = (ctx.token || '').trim()
    if (!token) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    const projectId = encodeURIComponent(target.fullPath)
    const raw = await forgeFetchJson<GlIssueRaw>(
      `${apiBase(target.host)}/projects/${projectId}/issues`,
      {
        providerLabel: this.label,
        method: 'POST',
        headers: buildHeaders(token),
        hasToken: true,
        body: {
          title: input.title.trim(),
          description: input.body?.trim() || undefined,
          labels: input.labels && input.labels.length > 0 ? input.labels.join(',') : undefined
        }
      }
    )
    return mapIssue(raw)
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
    const projectId = encodeURIComponent(target.fullPath)
    const resource = kind === 'pr' ? 'merge_requests' : 'issues'
    const raw = await forgeFetchJson<GlNoteRaw>(
      `${apiBase(target.host)}/projects/${projectId}/${resource}/${number}/notes`,
      {
        providerLabel: this.label,
        method: 'POST',
        headers: buildHeaders(token),
        hasToken: true,
        body: { body }
      }
    )
    return mapNote(raw)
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
    const projectId = encodeURIComponent(target.fullPath)
    const resource = kind === 'pr' ? 'merge_requests' : 'issues'
    const payload: Record<string, unknown> = {}
    if (input.state !== undefined) {
      payload.state_event = input.state === 'closed' ? 'close' : 'reopen'
    }
    if (input.title !== undefined) payload.title = input.title.trim()
    if (input.body !== undefined) payload.description = input.body

    const raw = await forgeFetchJson<GlMrRaw | GlIssueRaw>(
      `${apiBase(target.host)}/projects/${projectId}/${resource}/${number}`,
      {
        providerLabel: this.label,
        method: 'PUT',
        headers: buildHeaders(token),
        hasToken: true,
        body: payload
      }
    )
    return {
      state: raw.state === 'merged' ? 'merged' : raw.state === 'closed' ? 'closed' : 'open',
      title: raw.title,
      body: raw.description || '',
      updatedAt: raw.updated_at
    }
  }

  async updateComment(
    target: ForgeRepoTarget,
    kind: 'pr' | 'issue',
    number: number,
    commentId: string,
    body: string,
    ctx: ForgeRequestContext
  ): Promise<ForgeComment> {
    const token = (ctx.token || '').trim()
    if (!token) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    const projectId = encodeURIComponent(target.fullPath)
    const resource = kind === 'pr' ? 'merge_requests' : 'issues'
    const raw = await forgeFetchJson<GlNoteRaw>(
      `${apiBase(target.host)}/projects/${projectId}/${resource}/${number}/notes/${encodeURIComponent(commentId)}`,
      {
        providerLabel: this.label,
        method: 'PUT',
        headers: buildHeaders(token),
        hasToken: true,
        body: { body }
      }
    )
    return mapNote(raw)
  }

  async deleteComment(
    target: ForgeRepoTarget,
    kind: 'pr' | 'issue',
    number: number,
    commentId: string,
    ctx: ForgeRequestContext
  ): Promise<void> {
    const token = (ctx.token || '').trim()
    if (!token) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    const projectId = encodeURIComponent(target.fullPath)
    const resource = kind === 'pr' ? 'merge_requests' : 'issues'
    await forgeFetchJson<void>(
      `${apiBase(target.host)}/projects/${projectId}/${resource}/${number}/notes/${encodeURIComponent(commentId)}`,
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
    const token = (ctx.token || '').trim()
    const projectId = encodeURIComponent(target.fullPath)
    const perPage = query.perPage ?? 30
    const page = query.page ?? 1
    const params = new URLSearchParams({
      order_by: 'id',
      sort: 'desc',
      per_page: String(perPage),
      page: String(page)
    })
    const status = GL_CI_STATUS_PARAM[query.status]
    if (status) params.set('status', status)
    if (query.branch?.trim()) params.set('ref', query.branch.trim())
    const items = await forgeFetchJson<GlPipelineRaw[]>(
      `${apiBase(target.host)}/projects/${projectId}/pipelines?${params.toString()}`,
      { providerLabel: this.label, headers: buildHeaders(token), hasToken: Boolean(token) }
    )
    return {
      items: items.map((raw) => mapPipeline(raw)),
      nextPage: items.length === perPage ? page + 1 : null
    }
  }

  async getCiRunDetail(
    target: ForgeRepoTarget,
    runId: string,
    ctx: ForgeRequestContext
  ): Promise<ForgeCiRunDetail> {
    const token = (ctx.token || '').trim()
    const options = { providerLabel: this.label, headers: buildHeaders(token), hasToken: Boolean(token) }
    const projectBase = `${apiBase(target.host)}/projects/${encodeURIComponent(target.fullPath)}`
    const base = `${projectBase}/pipelines/${encodeURIComponent(runId)}`
    const [pipelineRaw, jobsRaw] = await Promise.all([
      forgeFetchJson<GlPipelineRaw>(base, options),
      forgeFetchJson<GlJobRaw[]>(`${base}/jobs?per_page=100`, options)
    ])
    // Pipelines carry no commit message; it makes a far better title than "Pipeline #iid"
    let commitTitle = ''
    if (!pipelineRaw.name) {
      try {
        const commit = await forgeFetchJson<{ title?: string }>(
          `${projectBase}/repository/commits/${encodeURIComponent(pipelineRaw.sha)}`,
          options
        )
        commitTitle = commit.title || ''
      } catch {
        // Commit not readable (e.g. a deleted fork ref): keep the fallback title
      }
    }
    // The API lists jobs newest first; show them in pipeline order (stage, then creation)
    const jobs = [...jobsRaw].sort((a, b) => a.id - b.id).map(mapGlJob)
    return { ...mapPipeline(pipelineRaw, commitTitle), jobs, jobsMayBeTruncated: jobs.length >= 100 }
  }

  async getCiJobLog(
    target: ForgeRepoTarget,
    jobId: string,
    ctx: ForgeRequestContext
  ): Promise<ForgeCiJobLog> {
    const token = (ctx.token || '').trim()
    const raw = await forgeFetchText(
      `${apiBase(target.host)}/projects/${encodeURIComponent(target.fullPath)}/jobs/${encodeURIComponent(jobId)}/trace`,
      { providerLabel: this.label, headers: buildHeaders(token), hasToken: Boolean(token) }
    )
    return cleanCiLog(raw)
  }

  async runCiAction(
    target: ForgeRepoTarget,
    runId: string,
    ref: string,
    action: ForgeCiRunAction,
    ctx: ForgeRequestContext
  ): Promise<void> {
    const token = (ctx.token || '').trim()
    if (!token) throw new Error(`FORGE_AUTH_REQUIRED:${this.label}`)
    const projectBase = `${apiBase(target.host)}/projects/${encodeURIComponent(target.fullPath)}`
    const options = {
      providerLabel: this.label,
      method: 'POST' as const,
      headers: buildHeaders(token),
      hasToken: true
    }
    if (action === 'rerun') {
      // GitLab cannot re-run a whole pipeline in place: start a new one on the same ref
      await forgeFetchJson<void>(`${projectBase}/pipeline`, { ...options, body: { ref } })
      return
    }
    const suffix = action === 'cancel' ? 'cancel' : 'retry'
    await forgeFetchJson<void>(
      `${projectBase}/pipelines/${encodeURIComponent(runId)}/${suffix}`,
      options
    )
  }
}
