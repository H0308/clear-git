import { useEffect, useState } from 'react'
import { Lock } from 'lucide-react'
import type { RemoteInfo } from '@shared/git-types'
import { useAppStore } from '@renderer/stores/appStore'

export function useProtectedBranches(repoPath: string | null): ReadonlySet<string> | undefined {
  const forgeConfig = useAppStore((s) => s.settings.forge)
  const forgeSecretRevision = useAppStore((s) => s.forgeSecretRevision)
  const remoteDetailsKey = useAppStore((s) => JSON.stringify(s.refs?.remoteDetails ?? []))
  const [protection, setProtection] = useState<{
    repoPath: string
    remoteDetailsKey: string
    branches: ReadonlySet<string>
  } | null>(null)

  useEffect(() => {
    const remotes = JSON.parse(remoteDetailsKey) as RemoteInfo[]
    if (!repoPath || remotes.length === 0) return
    let active = true
    void window.gitDesktop.forgeListProtectedBranchRefs(remotes, repoPath).then(
      (result) => {
        if (active) {
          setProtection({ repoPath, remoteDetailsKey, branches: new Set(result.data ?? []) })
        }
      },
      () => {
        if (active) setProtection(null)
      }
    )
    return () => {
      active = false
    }
  }, [repoPath, remoteDetailsKey, forgeConfig, forgeSecretRevision])

  return protection &&
    protection.repoPath === repoPath &&
    protection.remoteDetailsKey === remoteDetailsKey
    ? protection.branches
    : undefined
}

export function BranchProtectionLock({ description }: { description: string }) {
  return (
    <span className="inline-flex shrink-0 text-fg-muted" title={description}>
      <Lock className="h-3 w-3" aria-hidden="true" />
      <span className="sr-only">{description}</span>
    </span>
  )
}
