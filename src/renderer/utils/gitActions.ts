import type { ForcePushLease, RepoRefs, RepoStatus } from '@shared/git-types'
import { getDictionary, interpolate } from '@renderer/i18n'
import { useAppStore } from '@renderer/stores/appStore'

export const MAX_COMMIT_SUMMARY_LEN = 500
export const MAX_COMMIT_BODY_LEN = 20000

export function getForcePushLease(status: RepoStatus | null, refs: RepoRefs | null): ForcePushLease | undefined {
  if (!status?.branch || !status.upstream || !refs) return
  const branch = refs.localBranches.find((item) => item.fullName === `refs/heads/${status.branch}`)
  if (!branch?.upstreamRemote || !branch.upstreamDestination?.startsWith('refs/heads/') ||
      !refs.remotes.includes(branch.upstreamRemote) || branch.upstream !== status.upstream) return
  const upstream = refs.remoteBranches.find((item) => item.fullName === branch.upstreamRef)
  if (!upstream?.fullCommitHash) return
  return {
    localRef: branch.fullName,
    remote: branch.upstreamRemote,
    remoteRef: branch.upstreamDestination,
    expectedOid: upstream.fullCommitHash
  }
}

export function confirmForcePush(lease: ForcePushLease, run: () => Promise<void> | void, onCancel?: () => void): void {
  const app = useAppStore.getState()
  const { modals } = getDictionary(app.settings.locale)
  app.openConfirm({
    title: modals.forcePushTitle,
    description: interpolate(modals.forcePushDesc, {
      local: lease.localRef.slice('refs/heads/'.length),
      remote: lease.remote,
      branch: lease.remoteRef.slice('refs/heads/'.length),
      oid: lease.expectedOid
    }),
    danger: true,
    onConfirm: run,
    onCancel
  })
}

export async function chooseMainline(
  repoPath: string,
  hash: string,
  action: 'cherryPick' | 'revert',
  parents?: string[]
): Promise<{ hash: string; mainline?: number } | null> {
  const app = useAppStore.getState()
  if (!parents) {
    const result = await window.gitDesktop.getCommitDetail(repoPath, hash)
    if (!result.ok || !result.data) {
      app.handleGitResult(result)
      return null
    }
    hash = result.data.hash
    parents = result.data.parents
  }
  if (parents.length < 2) return { hash }

  const { modals, context } = getDictionary(app.settings.locale)
  const choices = await Promise.all(parents.map(async (parent, index) => {
    const known = app.commits.find((commit) => commit.hash === parent)
    const detail = known ? undefined : await window.gitDesktop.getCommitDetail(repoPath, parent)
    const subject = known?.subject || detail?.data?.subject
    return `${index + 1}. ${parent.slice(0, 7)}${subject ? ` · ${subject}` : ''}`
  }))
  if (useAppStore.getState().settings.activeRepoPath !== repoPath) return null

  return new Promise((resolve) => {
    app.openConfirm({
      title: modals.mainlineTitle,
      description: interpolate(modals.mainlineDesc, {
        action: action === 'cherryPick' ? context.cherryPick : context.revertCommit,
        hash
      }),
      choices,
      onConfirm: (choice) => resolve(choice === undefined ? null : { hash, mainline: choice + 1 }),
      onCancel: () => resolve(null)
    })
  })
}

export async function undoCommit(repoPath: string, targetHash: string, expectedHeadOid: string, showChanges = false): Promise<boolean> {
  const app = useAppStore.getState()
  const { toast } = getDictionary(app.settings.locale)
  const message = targetHash === expectedHeadOid
    ? await window.gitDesktop.getLastCommitMessage(repoPath)
    : await window.gitDesktop.getCommitDetail(repoPath, targetHash)
  const result = await window.gitDesktop.undoCommit(repoPath, { targetCommitHash: targetHash, expectedHeadOid })
  if (!app.handleGitResult(result, toast.undoLastCommitSuccess)) return false
  const draft = useAppStore.getState().commitDrafts[repoPath.toLowerCase()]
  const fallback = app.commits.find((commit) => commit.hash === targetHash)
  app.setCommitDraft(repoPath, {
    subject: draft?.subject.trim() ? draft.subject : (message.data?.subject || fallback?.subject || '').slice(0, MAX_COMMIT_SUMMARY_LEN),
    body: draft?.body.trim() ? draft.body : (message.data?.body || fallback?.body || '').slice(0, MAX_COMMIT_BODY_LEN)
  })
  if (showChanges) app.setActiveView('changes')
  await app.refreshActiveRepo(['status', 'refs', 'history'])
  return true
}

export function requestUndoHead(repoPath: string, run: (headOid: string) => Promise<unknown>): void {
  const app = useAppStore.getState()
  if (app.settings.activeRepoPath !== repoPath) return
  const status = app.status
  if (!status?.headOid || status.detached) return
  const headOid = status.headOid
  if (status.upstream && status.ahead === 0) {
    const { modals } = getDictionary(app.settings.locale)
    app.openConfirm({
      title: modals.undoPushedCommitTitle,
      description: modals.undoPushedCommitDesc,
      onConfirm: async () => { await run(headOid) }
    })
  } else {
    void run(headOid)
  }
}

export function requestRebase(target: string, run: () => Promise<void>): void {
  const app = useAppStore.getState()
  if (app.status?.upstream && app.status.ahead === 0) {
    const { context, modals } = getDictionary(app.settings.locale)
    app.openConfirm({
      title: context.rebaseOnto,
      description: target + '\n' + modals.publishedHistoryHint,
      onConfirm: run
    })
  } else {
    void run()
  }
}

export function getTagRemote(refs: RepoRefs | null): string | undefined {
  return refs?.remotes.includes('origin') ? 'origin' : refs?.remotes[0]
}

export function confirmPushAllTags(repoPath: string, remote: string | undefined): void {
  if (!remote) return
  const app = useAppStore.getState()
  const { modals, toolbar, toast } = getDictionary(app.settings.locale)
  app.openConfirm({
    title: toolbar.pushAllTags,
    description: interpolate(modals.pushAllTagsDesc, { remote }),
    danger: true,
    onConfirm: async () => {
      const result = await window.gitDesktop.pushAllTags(repoPath, remote)
      app.handleGitResult(result, toast.allTagsPushed)
    }
  })
}
