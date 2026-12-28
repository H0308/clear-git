import { useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { ShieldAlert, Terminal } from 'lucide-react'
import { aiRepoKey, type AiPermissionDecision, type AiPermissionRequest } from '@shared/ai-types'
import { DialogCloseButton } from '@renderer/components/modals/DialogCloseButton'
import { Button } from '@renderer/components/ui/primitives'
import { useI18n } from '@renderer/hooks/useI18n'
import { useAiAssistantStore } from '@renderer/stores/aiAssistantStore'
import { useAppStore } from '@renderer/stores/appStore'
import { friendlyAiErrorText } from '@renderer/utils/aiTask'

export function AcpPermissionDialog() {
  const { t, locale } = useI18n()
  const { activeRepoPath: repoPath, openRepos, repoFolders } = useAppStore((state) => state.settings)
  const queue = useAiAssistantStore((state) => repoPath ? state.chats[aiRepoKey(repoPath)]?.pendingPermissions : undefined)
  const request = queue?.[0]
  const last = useRef<AiPermissionRequest>()
  if (request) last.current = request
  const displayed = request ?? last.current
  const rejectRef = useRef<HTMLButtonElement>(null)
  const responding = useRef<string | undefined>()
  const [busy, setBusy] = useState<string>()
  const [error, setError] = useState<{ id: string; text: string }>()
  const allow = displayed?.options.find((item) => item.kind === 'allow_once')
  const reject = displayed?.options.find((item) => item.kind === 'reject_once')
  const otherRepos = [...new Set([...openRepos, ...(repoFolders ?? []).flatMap((folder) => folder.repos)])]
    .filter((path) => !repoPath || aiRepoKey(path) !== aiRepoKey(repoPath))
  const labels: Record<string, string> = {
    write: t.ai.acpRiskWrite, git: t.ai.acpRiskGit, path: t.ai.acpRiskPath,
    privilege: t.ai.acpRiskPrivilege, unknown: t.ai.acpRiskUnknown
  }
  const submit = async (decision: AiPermissionDecision) => {
    if (!request || responding.current === request.requestId) return
    responding.current = request.requestId
    setBusy(request.requestId)
    try {
      const result = await window.gitDesktop.aiRespondPermission(request.taskId, request.requestId, decision)
      if (!result.ok) setError({ id: request.requestId, text: friendlyAiErrorText(result.error, locale) })
    } finally {
      if (responding.current === request.requestId) {
        responding.current = undefined
        setBusy(undefined)
      }
    }
  }
  const deny = () => void submit({ action: 'reject_once', optionId: reject?.optionId })

  return (
    <Dialog.Root open={Boolean(request)} onOpenChange={(open) => { if (!open) deny() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="ui-overlay-anim fixed inset-0 z-[80] bg-black/35" />
        {displayed && (
          <Dialog.Content
            key={displayed.requestId}
            onOpenAutoFocus={(event) => { event.preventDefault(); rejectRef.current?.focus() }}
            className="ui-dialog-anim !z-[81] flex max-h-[min(80vh,calc(100vh-48px))] w-[min(540px,calc(100vw-32px))] flex-col overflow-hidden rounded-xl border border-border-default bg-bg-elevated shadow-popover"
          >
            <header className="flex shrink-0 items-center gap-2.5 border-b border-border-subtle px-4 py-2.5">
              <Terminal className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
              <Dialog.Title className="min-w-0 flex-1 text-sm font-semibold">{t.ai.acpApproval}</Dialog.Title>
              <span className="shrink-0 text-xs tabular-nums text-fg-muted">1/{queue?.length ?? 1}</span>
              <DialogCloseButton disabled={busy === displayed.requestId} />
            </header>
            <div className="min-h-0 space-y-3 overflow-y-auto px-4 py-3 text-xs">
              <Dialog.Description className="leading-relaxed text-fg-muted">{t.ai.acpApprovalHint}</Dialog.Description>
              <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5">
                <dt className="text-fg-muted">{t.ai.acpSource}</dt>
                <dd className="truncate" data-tooltip-truncated={displayed.providerName}>{displayed.providerName}</dd>
                <dt className="text-fg-muted">{t.ai.acpRepo}</dt>
                <dd className="truncate font-mono" data-tooltip-truncated={displayed.repoPath}>{displayed.repoPath}</dd>
              </dl>
              {otherRepos.length > 0 && (
                <select
                  aria-label={t.ai.acpSwitchRepo}
                  className="max-w-full rounded-md border border-border-default bg-bg-app px-2 py-1 text-fg-secondary"
                  value=""
                  onChange={(event) => void useAppStore.getState().selectRepository(event.target.value)}
                >
                  <option value="" disabled>{t.ai.acpSwitchRepo}</option>
                  {otherRepos.map((path) => <option key={path} value={path}>{path.split(/[\\/]/).at(-1) || path}</option>)}
                </select>
              )}
              {displayed.riskLevel === 'high' && (
                <div className="flex gap-2 rounded-lg border border-status-deleted px-3 py-2 text-status-deleted">
                  <span className="flex h-[1lh] shrink-0 items-center"><ShieldAlert className="h-4 w-4" aria-hidden="true" /></span>
                  <div className="min-w-0">
                    <p>{t.ai.acpHighRisk}</p>
                    <p className="mt-1">{displayed.riskReasons.map((reason) => labels[reason]).filter(Boolean).join(' · ')}</p>
                  </div>
                </div>
              )}
              <p className="font-semibold">{t.ai.acpOperation}</p>
              <pre className="selectable m-0 whitespace-pre-wrap rounded-lg border border-border-subtle bg-bg-app p-3 font-code [overflow-wrap:anywhere]">
                {displayed.command || (displayed.rawInput ? displayed.title + '\n\n' + displayed.rawInput : displayed.title)}
              </pre>
              {displayed.command && displayed.rawInput && (
                <details className="text-fg-muted">
                  <summary className="cursor-pointer">{t.ai.acpInput}</summary>
                  <pre className="selectable mt-1 whitespace-pre-wrap font-code [overflow-wrap:anywhere]">{displayed.rawInput}</pre>
                </details>
              )}
              {error?.id === displayed.requestId && <p role="alert" className="text-status-deleted">{error.text}</p>}
            </div>
            <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border-subtle px-4 py-2.5">
              <Button size="sm" variant="ghost" className="mr-auto" onClick={() => useAiAssistantStore.getState().stop(displayed.repoPath)}>
                {t.ai.acpStop}
              </Button>
              <Button ref={rejectRef} size="sm" disabled={busy === displayed.requestId} onClick={deny}>{t.ai.acpReject}</Button>
              <Button size="sm" variant={displayed.riskLevel === 'high' ? 'danger' : 'primary'}
                disabled={!allow || busy === displayed.requestId}
                onClick={() => void submit({ action: 'allow_once', optionId: allow?.optionId })}>{t.ai.acpAllowOnce}</Button>
            </footer>
          </Dialog.Content>
        )}
      </Dialog.Portal>
    </Dialog.Root>
  )
}
