export type ForgeBuiltinProviderId = 'github' | 'gitee' | 'gitlab'

export type ForgeProviderId = ForgeBuiltinProviderId | (string & {})

export type ForgeItemStateFilter = 'open' | 'closed' | 'all'

export type ForgeCloneSource = ForgeBuiltinProviderId

export type ForgeAccountMatchReason = 'repo' | 'sshAlias' | 'scope' | 'username' | 'default'

export interface ForgeAccount {
  id: string
  provider: ForgeBuiltinProviderId
  /** User-facing display label, e.g. "Personal", "Work" */
  label: string
  /** Canonical API / web hostname, e.g. "github.com", "github.company.com", "gitlab.company.com" */
  host: string
  /** Optional SSH config host aliases routed to this account, e.g. ["github-work"] */
  sshHostAliases: string[]
  /** Optional owner / org / GitLab group prefixes for automatic routing */
  scopes: string[]
  /** Cached login/username returned by testAuth (also used for automatic owner matching) */
  username?: string
  /** Default fallback account for this provider + host */
  isDefault?: boolean
}

export interface ForgeConfig {
  accounts: ForgeAccount[]
  /** Normalized repoPath (`forgeRepoKey`) -> `ForgeAccount.id` explicit override */
  repoAccounts: Record<string, string>
}

export const DEFAULT_FORGE_CONFIG: ForgeConfig = {
  accounts: [],
  repoAccounts: {}
}

export interface ForgeSecretStatus {
  encryptionAvailable: boolean
  weakEncryption: boolean
  /** accountId -> true when an encrypted token is stored */
  configured: Record<string, boolean>
  /** Monotonic revision bumped whenever any forge secret changes */
  revision: number
}

export interface ForgeTestAuthOptions {
  accountId?: string
  token?: string
  host?: string
}

export interface ForgeAccountResolution {
  account: ForgeAccount
  matchedBy: ForgeAccountMatchReason
}

/** Case/separator-insensitive key for per-repository forge account bindings */
export function forgeRepoKey(repoPath: string): string {
  return repoPath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

export function defaultForgeHost(provider: ForgeBuiltinProviderId): string {
  if (provider === 'gitee') return 'gitee.com'
  if (provider === 'gitlab') return 'gitlab.com'
  return 'github.com'
}

export function normalizeForgeHost(raw: string, fallback = ''): string {
  const cleaned = (raw || '')
    .trim()
    .toLowerCase()
    .replace(/^(?:https?|ssh):\/\//, '')
    .replace(/^[^@/\s]+@/, '')
    .replace(/\/.*$/, '')
    .replace(/\.+$/, '')
  if (!cleaned || /[\s/?#@]/.test(cleaned)) return fallback
  return cleaned
}

export function parseForgeList(raw: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of (raw || '').split(/[\s,;]+/)) {
    const clean = part.trim().toLowerCase().replace(/^\/+|\/+$/g, '')
    if (clean && !seen.has(clean)) {
      seen.add(clean)
      out.push(clean)
    }
  }
  return out
}

function sanitizeForgeStringList(input: unknown): string[] {
  if (typeof input === 'string') return parseForgeList(input)
  if (!Array.isArray(input)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of input) {
    if (typeof item !== 'string') continue
    for (const part of parseForgeList(item)) {
      if (!seen.has(part)) {
        seen.add(part)
        out.push(part)
      }
    }
  }
  return out
}

export function sanitizeForgeConfig(raw?: Partial<ForgeConfig> | null): ForgeConfig {
  const accounts: ForgeAccount[] = []
  const seenIds = new Set<string>()
  const defaultGroups = new Set<string>()

  if (Array.isArray(raw?.accounts)) {
    for (const item of raw.accounts) {
      if (!item || typeof item !== 'object') continue
      const provider =
        item.provider === 'github' || item.provider === 'gitee' || item.provider === 'gitlab'
          ? item.provider
          : null
      const id = typeof item.id === 'string' ? item.id.trim() : ''
      if (!provider || !id || seenIds.has(id)) continue
      seenIds.add(id)

      const fallbackHost = defaultForgeHost(provider)
      const host =
        provider === 'gitee'
          ? fallbackHost
          : normalizeForgeHost(typeof item.host === 'string' ? item.host : '', fallbackHost)
      const label =
        typeof item.label === 'string' && item.label.trim()
          ? item.label.trim().slice(0, 80)
          : host
      const sshHostAliases = sanitizeForgeStringList(item.sshHostAliases).filter((alias) => alias !== host)
      const scopes = sanitizeForgeStringList(item.scopes)
      const username =
        typeof item.username === 'string' && item.username.trim()
          ? item.username.trim().slice(0, 120)
          : undefined
      const groupKey = `${provider}\0${host}`
      const wantsDefault = Boolean(item.isDefault) && !defaultGroups.has(groupKey)
      if (wantsDefault) defaultGroups.add(groupKey)

      accounts.push({
        id,
        provider,
        label,
        host,
        sshHostAliases,
        scopes,
        ...(username ? { username } : {}),
        ...(wantsDefault ? { isDefault: true } : {})
      })
    }
  }

  const repoAccounts: Record<string, string> = {}
  if (raw?.repoAccounts && typeof raw.repoAccounts === 'object') {
    for (const [key, accountId] of Object.entries(raw.repoAccounts)) {
      if (typeof key !== 'string' || typeof accountId !== 'string') continue
      const normalizedKey = forgeRepoKey(key)
      if (normalizedKey && seenIds.has(accountId)) {
        repoAccounts[normalizedKey] = accountId
      }
    }
  }

  return { accounts, repoAccounts }
}

export function accountMatchesTargetHost(
  account: ForgeAccount,
  target: Pick<ForgeRepoTarget, 'provider' | 'host' | 'remoteHost'>
): boolean {
  if (account.provider !== target.provider) return false
  const targetHost = target.host.toLowerCase()
  const remoteHost = target.remoteHost?.toLowerCase()
  if (account.host.toLowerCase() === targetHost) return true
  if (remoteHost && account.sshHostAliases.includes(remoteHost)) return true
  return false
}

export function listMatchingForgeAccounts(
  config: ForgeConfig,
  target: Pick<ForgeRepoTarget, 'provider' | 'host' | 'remoteHost'>
): ForgeAccount[] {
  return config.accounts.filter((account) => accountMatchesTargetHost(account, target))
}

function matchScopeLength(account: ForgeAccount, owner: string): number {
  const normalizedOwner = owner.toLowerCase()
  let best = 0
  for (const scope of account.scopes) {
    if (normalizedOwner === scope || normalizedOwner.startsWith(`${scope}/`)) {
      if (scope.length > best) best = scope.length
    }
  }
  return best
}

function pickBestFromCandidates(
  candidates: ForgeAccount[],
  owner: string,
  preferSingleAs?: ForgeAccountMatchReason
): ForgeAccountResolution | null {
  if (candidates.length === 0) return null

  let bestScopeAccount: ForgeAccount | null = null
  let bestScopeLen = 0
  for (const account of candidates) {
    const len = matchScopeLength(account, owner)
    if (len > bestScopeLen) {
      bestScopeLen = len
      bestScopeAccount = account
    }
  }
  if (bestScopeAccount) {
    return { account: bestScopeAccount, matchedBy: 'scope' }
  }

  const normalizedOwner = owner.toLowerCase()
  const topOwner = normalizedOwner.split('/')[0] || normalizedOwner
  const byUsername = candidates.find((account) => {
    const user = account.username?.trim().toLowerCase()
    return Boolean(user && (user === normalizedOwner || user === topOwner))
  })
  if (byUsername) {
    return { account: byUsername, matchedBy: 'username' }
  }

  if (preferSingleAs && candidates.length === 1) {
    return { account: candidates[0], matchedBy: preferSingleAs }
  }

  const defaultAccount = candidates.find((account) => account.isDefault)
  if (defaultAccount) {
    return { account: defaultAccount, matchedBy: 'default' }
  }

  if (preferSingleAs) {
    return { account: candidates[0], matchedBy: preferSingleAs }
  }

  return null
}

/**
 * Deterministic 3-tier account resolver:
 * 1. Explicit per-repository binding (`config.repoAccounts[forgeRepoKey(repoPath)]`)
 * 2. SSH host alias match (`target.remoteHost` in `account.sshHostAliases`)
 * 3. Same provider + host: scope prefix -> cached username -> default account
 */
export function resolveForgeAccount(
  config: ForgeConfig,
  target: Pick<ForgeRepoTarget, 'provider' | 'host' | 'remoteHost' | 'owner' | 'fullPath' | 'accountId'>,
  repoPath?: string
): ForgeAccountResolution | null {
  if (repoPath) {
    const boundId = config.repoAccounts[forgeRepoKey(repoPath)]
    if (boundId) {
      const bound = config.accounts.find((a) => a.id === boundId)
      if (bound && accountMatchesTargetHost(bound, target)) {
        return { account: bound, matchedBy: 'repo' }
      }
    }
  }

  const remoteHost = target.remoteHost?.toLowerCase()
  if (remoteHost) {
    const aliasMatches = config.accounts.filter(
      (account) =>
        account.provider === target.provider &&
        account.host.toLowerCase() === target.host.toLowerCase() &&
        account.sshHostAliases.includes(remoteHost)
    )
    const resolvedByAlias = pickBestFromCandidates(aliasMatches, target.owner, 'sshAlias')
    if (resolvedByAlias) return resolvedByAlias
  }

  const hostMatches = config.accounts.filter(
    (account) =>
      account.provider === target.provider &&
      account.host.toLowerCase() === target.host.toLowerCase()
  )
  return pickBestFromCandidates(hostMatches, target.owner)
}

export function formatForgeAccountDisplayName(account: ForgeAccount): string {
  const user = account.username ? `@${account.username}` : ''
  if (user && account.label.toLowerCase() !== account.username?.toLowerCase()) {
    return `${account.label} (${user})`
  }
  return account.label || user || account.host
}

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
  /** Raw host from Git remote URL when it differs from canonical `host` (e.g. an SSH config alias) */
  remoteHost?: string
  /** Resolved ForgeAccount.id when matched to a configured account */
  accountId?: string
  /** How `accountId` was matched for this repository */
  matchedBy?: ForgeAccountMatchReason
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
  host?: string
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
