import type { FriendlyGitError } from '@shared/error-codes'
import type {
  ForgeCiJobLog,
  ForgeCiRun,
  ForgeCiRunDetail,
  ForgeCiStatusFilter,
  ForgeIssue,
  ForgeIssueDetail,
  ForgeItemStateFilter,
  ForgeProviderId,
  ForgePullRequest,
  ForgePullRequestDetail,
  ForgeUser
} from '@shared/forge-types'
import type { ForgeTokensConfig, LocaleCode } from '@shared/settings-types'
import { useAppStore } from '@renderer/stores/appStore'
import type { ForgeRefSuggestion } from './MentionTextarea'

interface ForgeViewSnapshot {
  stateFilter: ForgeItemStateFilter
  search: string
  nextPage: number | null
  prs: ForgePullRequest[]
  issues: ForgeIssue[]
  otherRefs: ForgeRefSuggestion[]
  otherUsers: ForgeUser[]
  otherLoaded: boolean
  selectedNumber: number | null
  prDetail: ForgePullRequestDetail | null
  issueDetail: ForgeIssueDetail | null
  prTab: 'overview' | 'files'
}

interface CiViewSnapshot {
  statusFilter: ForgeCiStatusFilter
  branch: string
  nextPage: number | null
  runs: ForgeCiRun[]
  selectedRunId: string | null
  detail: ForgeCiRunDetail | null
  selectedJobId: string | null
  jobLog: { jobId: string; log: ForgeCiJobLog } | null
}

interface ForgeViewSnapshots {
  pr: ForgeViewSnapshot
  issue: ForgeViewSnapshot
  ci: CiViewSnapshot
}

const maxSnapshots = 12
const snapshots = new Map<string, {
  provider: ForgeProviderId
  data: ForgeViewSnapshots[keyof ForgeViewSnapshots]
}>()

function providerToken(tokens: ForgeTokensConfig, provider: ForgeProviderId) {
  if (provider === 'github') return tokens.githubToken
  if (provider === 'gitee') return tokens.giteeToken
  if (provider === 'gitlab') return tokens.gitlabToken
  return undefined
}

/** Deterministic non-plaintext fingerprint so credentials never leak into React or snapshot keys */
function fingerprintCredential(token: string, gitlabHosts: string): string {
  const input = `${token}\0${gitlabHosts}`
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 0x01000193)
    h2 = Math.imul(h2 ^ ch, 0x85ebca6b)
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`
}

useAppStore.subscribe((state, previous) => {
  const tokens = state.settings.forgeTokens
  const oldTokens = previous.settings.forgeTokens
  if (tokens === oldTokens) return
  for (const provider of ['github', 'gitee', 'gitlab']) {
    if (
      providerToken(tokens, provider) === providerToken(oldTokens, provider) &&
      (provider !== 'gitlab' || tokens.gitlabHosts === oldTokens.gitlabHosts)
    ) continue
    for (const [key, snapshot] of snapshots) {
      if (snapshot.provider === provider) snapshots.delete(key)
    }
  }
})

export function useForgeViewKey(kind: keyof ForgeViewSnapshots): string {
  const repoPath = useAppStore((state) => state.settings.activeRepoPath)
  const target = useAppStore((state) => state.forgeTarget)
  const token = useAppStore((state) => {
    const provider = state.forgeTarget?.provider
    return provider ? (providerToken(state.settings.forgeTokens, provider) ?? '') : ''
  })
  const gitlabHosts = useAppStore((state) =>
    state.forgeTarget?.provider === 'gitlab' ? (state.settings.forgeTokens.gitlabHosts ?? '') : ''
  )
  const credentialKey = fingerprintCredential(token, gitlabHosts)
  return JSON.stringify([kind, repoPath?.toLowerCase() ?? null, target, credentialKey])
}

export function readForgeViewSnapshot<K extends keyof ForgeViewSnapshots>(
  _kind: K,
  key: string
): ForgeViewSnapshots[K] | undefined {
  return snapshots.get(key)?.data as ForgeViewSnapshots[K] | undefined
}

export function saveForgeViewSnapshot(
  key: string,
  provider: ForgeProviderId,
  data: ForgeViewSnapshots[keyof ForgeViewSnapshots]
): void {
  snapshots.delete(key)
  snapshots.set(key, { provider, data })
  if (snapshots.size > maxSnapshots) {
    const oldest = snapshots.keys().next().value
    if (oldest !== undefined) snapshots.delete(oldest)
  }
}

export interface ForgeLoadError {
  error?: FriendlyGitError
}

export function describeForgeLoadError(failure: ForgeLoadError, locale: LocaleCode): string {
  const error = failure.error
  if (locale === 'en-US') return error ? `${error.titleEn} — ${error.hintEn}` : 'Failed to load'
  return error ? `${error.titleZh}：${error.hintZh}` : '加载失败'
}
