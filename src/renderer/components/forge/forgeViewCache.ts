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
import type { LocaleCode } from '@shared/settings-types'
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

useAppStore.subscribe((state, previous) => {
  if (
    state.settings.forge === previous.settings.forge &&
    state.forgeSecretRevision === previous.forgeSecretRevision
  ) {
    return
  }
  snapshots.clear()
})

export function useForgeViewKey(kind: keyof ForgeViewSnapshots): string {
  const repoPath = useAppStore((state) => state.settings.activeRepoPath)
  const target = useAppStore((state) => state.forgeTarget)
  const secretRevision = useAppStore((state) => state.forgeSecretRevision)
  return JSON.stringify([kind, repoPath?.toLowerCase() ?? null, target, secretRevision])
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
