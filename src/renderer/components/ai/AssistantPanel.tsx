import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Bot,
  Check,
  CircleDashed,
  Eraser,
  Loader2,
  Play,
  Send,
  Square,
  Wrench,
  X,
  XCircle
} from 'lucide-react'
import {
  aiRepoKey,
  isDangerousPlanStep,
  type AiAssistantMessage,
  type AiPlan,
  type AiPlanStep
} from '@shared/ai-types'
import { useAppStore } from '@renderer/stores/appStore'
import { EMPTY_ASSISTANT_CHAT, useAiAssistantStore } from '@renderer/stores/aiAssistantStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { AssistantModelControls } from '@renderer/components/ai/AssistantModelControls'
import { CopyAiReplyButton } from '@renderer/components/ai/CopyAiReplyButton'
import { MarkdownBody } from '@renderer/components/ui/MarkdownBody'
import { AppCheckbox, Button } from '@renderer/components/ui/primitives'
import { stripThinking } from '@renderer/utils/aiTask'
import { cn } from '@renderer/utils/cn'

/** Git-like rendering of a plan step; command syntax reads the same in every UI language */
function describeStep(step: AiPlanStep): string {
  switch (step.kind) {
    case 'checkout':
      return `git checkout ${step.target}`
    case 'createBranch':
      return `git ${step.checkout ? 'checkout -b' : 'branch'} ${step.name}${step.startPoint ? ` ${step.startPoint}` : ''}`
    case 'renameBranch':
      return `git branch -m ${step.oldName} ${step.newName}`
    case 'deleteBranch':
      return `git branch ${step.force ? '-D' : '-d'} ${step.name}`
    case 'merge':
      return `git merge ${step.ref}`
    case 'rebase':
      return `git rebase ${step.ref}`
    case 'cherryPick':
      return `git cherry-pick ${step.hash}`
    case 'revert':
      return `git revert ${step.hash}`
    case 'reset':
      return `git reset --${step.mode} ${step.hash}`
    case 'stageAll':
      return 'git add -A'
    case 'unstageAll':
      return 'git reset'
    case 'commit':
      return `git commit -m "${step.subject}"`
    case 'stashPush':
      return `git stash push${step.includeUntracked ? ' -u' : ''}${step.message ? ` -m "${step.message}"` : ''}`
    case 'stashApply':
      return `git stash apply ${step.ref}`
    case 'stashPop':
      return `git stash pop ${step.ref}`
    case 'stashDrop':
      return `git stash drop ${step.ref}`
    case 'fetch':
      return `git fetch${step.remote ? ` ${step.remote}` : ''}`
    case 'pull':
      return 'git pull'
    case 'push':
      return `git push${step.forceWithLease ? ' --force-with-lease' : ''}${step.setUpstream ? ' -u' : ''}`
    case 'createTag':
      return `git tag ${step.message ? '-a ' : ''}${step.name} ${step.target}`
    case 'workflow': {
      const [op, action] = step.action.split(/-(?=[a-z]+$)/)
      return `git ${op} --${action}`
    }
  }
}

const MAX_INPUT = 4000

/** Isolated so typing never re-renders the message list */
const AssistantComposer = React.memo(function AssistantComposer({
  repoKey,
  busy,
  canSend,
  onSend,
  onStop
}: {
  repoKey: string
  busy: boolean
  canSend: boolean
  onSend: (text: string) => void
  onStop: () => void
}) {
  const { t } = useI18n()
  const [text, setText] = useState('')
  const send = () => {
    const value = text.trim()
    if (!value || busy || !canSend) return
    onSend(value)
    setText('')
  }
  return (
    <div className="shrink-0 border-t border-border-subtle p-2.5">
      <div className="rounded-lg border border-border-default bg-bg-app px-2.5 pb-2 pt-2.5 focus-within:border-accent">
        <textarea
          rows={3}
          maxLength={MAX_INPUT}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              send()
            }
          }}
          placeholder={t.ai.assistantPlaceholder}
          className="block min-h-16 w-full resize-none bg-transparent text-xs leading-relaxed text-fg-primary placeholder:text-fg-subtle focus:outline-none"
        />
        <div className="mt-1 flex min-w-0 items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <AssistantModelControls repoKey={repoKey} busy={busy} />
          </div>
          {busy ? (
            <Button size="xs" variant="ghost" onClick={onStop} title={t.ai.stop}>
              <Square className="h-3.5 w-3.5" />
            </Button>
          ) : (
            <Button size="xs" variant="primary" disabled={!text.trim() || !canSend} onClick={send} title={t.ai.send}>
              <Send className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>
      <p className="mt-1 text-2xs text-fg-subtle">{t.ai.assistantHint}</p>
    </div>
  )
})

const PlanCard = React.memo(function PlanCard({
  plan,
  disabled,
  onRun,
  onDismiss
}: {
  plan: AiPlan
  disabled: boolean
  onRun: () => void
  onDismiss: () => void
}) {
  const { t } = useI18n()
  const [riskAccepted, setRiskAccepted] = useState(false)
  const dangerous = plan.steps.some(isDangerousPlanStep)
  const pending = plan.status === 'pending'

  const stepState = (index: number): 'done' | 'failed' | 'skipped' | 'idle' => {
    if (plan.status === 'done') return 'done'
    if (plan.status === 'failed' && plan.failedStep !== undefined) {
      if (index < plan.failedStep) return 'done'
      if (index === plan.failedStep) return 'failed'
      return 'skipped'
    }
    return 'idle'
  }

  return (
    <div className="mt-2 rounded-lg border border-border-default bg-bg-app">
      <div className="border-b border-border-subtle px-3 py-2">
        <div className="text-2xs font-semibold uppercase tracking-wide text-fg-muted">{t.ai.planTitle}</div>
        {plan.summary && <div className="mt-0.5 text-xs text-fg-primary">{plan.summary}</div>}
      </div>
      <ol className="space-y-1.5 px-3 py-2">
        {plan.steps.map((step, i) => {
          const state = stepState(i)
          const risky = isDangerousPlanStep(step)
          return (
            <li key={i} className="flex items-start gap-2">
              <span className="mt-0.5 shrink-0">
                {state === 'done' ? (
                  <Check className="h-3.5 w-3.5 text-status-added" />
                ) : state === 'failed' ? (
                  <XCircle className="h-3.5 w-3.5 text-status-deleted" />
                ) : plan.status === 'running' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-fg-muted" />
                ) : (
                  <CircleDashed className="h-3.5 w-3.5 text-fg-subtle" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <code
                  className={cn(
                    'block break-all font-code text-xs',
                    risky ? 'text-status-deleted' : 'text-fg-primary',
                    state === 'skipped' && 'opacity-50'
                  )}
                >
                  {describeStep(step)}
                </code>
                {step.reason && <div className="text-2xs leading-relaxed text-fg-muted">{step.reason}</div>}
              </div>
            </li>
          )
        })}
      </ol>
      {plan.status === 'failed' && plan.error && (
        <p className="border-t border-border-subtle px-3 py-2 text-2xs leading-relaxed text-status-deleted [overflow-wrap:anywhere]">
          {plan.error}
        </p>
      )}
      {pending && (
        <div className="space-y-2 border-t border-border-subtle px-3 py-2">
          {dangerous && (
            <div className="space-y-1.5">
              <p className="flex items-start gap-1.5 text-2xs leading-relaxed text-status-deleted">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {t.ai.planDangerWarning}
              </p>
              <AppCheckbox
                checked={riskAccepted}
                onCheckedChange={setRiskAccepted}
                label={t.ai.planDangerAccept}
              />
            </div>
          )}
          <div className="flex items-center justify-end gap-1.5">
            <Button size="xs" variant="ghost" onClick={onDismiss} disabled={disabled}>
              {t.ai.planDismiss}
            </Button>
            <Button
              size="xs"
              variant={dangerous ? 'danger' : 'primary'}
              disabled={disabled || (dangerous && !riskAccepted)}
              onClick={onRun}
            >
              <Play className="h-3 w-3" />
              {t.ai.planRun}
            </Button>
          </div>
        </div>
      )}
      {plan.status === 'dismissed' && (
        <p className="border-t border-border-subtle px-3 py-1.5 text-2xs text-fg-muted">{t.ai.planDismissed}</p>
      )}
      {plan.status === 'done' && (
        <p className="border-t border-border-subtle px-3 py-1.5 text-2xs text-status-added">{t.ai.planDone}</p>
      )}
    </div>
  )
})

const MessageView = React.memo(function MessageView({
  message,
  planDisabled,
  onRunPlan,
  onDismissPlan
}: {
  message: AiAssistantMessage
  planDisabled: boolean
  onRunPlan: (id: string) => void
  onDismissPlan: (id: string) => void
}) {
  const { t } = useI18n()
  if (message.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="selectable max-w-[85%] whitespace-pre-wrap rounded-lg bg-bg-selected px-3 py-2 text-xs leading-relaxed text-fg-primary [overflow-wrap:anywhere]">
          {message.content}
        </div>
      </div>
    )
  }
  const text = stripThinking(message.content)
  const plan = message.plan
  let copyText = text
  if (plan) {
    const steps = plan.steps.map((step, index) => {
      const command = `${index + 1}. ${describeStep(step)}`
      return step.reason ? `${command}\n   ${step.reason}` : command
    })
    copyText = [text, `### ${t.ai.planTitle}`, plan.summary, steps.join('\n')]
      .filter(Boolean)
      .join('\n\n')
  }
  return (
    <div className="min-w-0">
      {message.tools && message.tools.length > 0 && (
        <div className="mb-1.5 flex flex-wrap items-center gap-1 text-2xs text-fg-muted">
          <Wrench className="h-3 w-3" />
          {t.ai.assistantInspected}
          {message.tools.map((label, i) => (
            <span key={`${label}-${i}`} className="rounded bg-bg-hover px-1.5 py-0.5 font-code">
              {label}
            </span>
          ))}
        </div>
      )}
      {text && (
        <div className="selectable text-xs">
          <MarkdownBody content={text} />
        </div>
      )}
      {plan && (
        <PlanCard
          plan={plan}
          disabled={planDisabled}
          onRun={() => onRunPlan(message.id)}
          onDismiss={() => onDismissPlan(message.id)}
        />
      )}
      {copyText && (
        <div className="mt-1 text-fg-muted">
          <CopyAiReplyButton text={copyText} />
        </div>
      )}
    </div>
  )
})

export function AssistantPanel() {
  const { t, locale } = useI18n()
  const repoPath = useAppStore((s) => s.settings.activeRepoPath)
  const isIslands = useAppStore((s) => s.settings.layoutMode === 'islands')
  const repoDisabled = useAppStore((s) =>
    repoPath ? (s.settings.ai?.disabledRepos.includes(aiRepoKey(repoPath)) ?? false) : true
  )
  const setAssistantOpen = useAppStore((s) => s.setAssistantOpen)

  // The conversation and its running reply live in the store: closing the panel only hides them
  const repoKey = repoPath ? aiRepoKey(repoPath) : ''
  const chat = useAiAssistantStore((s) => s.chats[repoKey] ?? EMPTY_ASSISTANT_CHAT)
  const { messages, busy, runningPlan, error, loaded, selection } = chat
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (repoPath) void useAiAssistantStore.getState().load(repoPath)
  }, [repoPath])

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages])

  const send = useCallback(
    (content: string) => {
      if (repoPath) useAiAssistantStore.getState().send(repoPath, content, locale)
    },
    [repoPath, locale]
  )

  const stop = useCallback(() => {
    if (repoPath) useAiAssistantStore.getState().stop(repoPath)
  }, [repoPath])

  const handleRunPlan = useCallback(
    (id: string) => {
      if (repoPath) void useAiAssistantStore.getState().runPlan(repoPath, id, locale)
    },
    [repoPath, locale]
  )

  const dismissPlan = useCallback(
    (id: string) => {
      if (repoPath) useAiAssistantStore.getState().dismissPlan(repoPath, id)
    },
    [repoPath]
  )

  const clear = () => {
    if (repoPath) useAiAssistantStore.getState().clear(repoPath)
  }

  return (
    <aside
      className={cn(
        // Width and the Islands gap come from the resizable wrapper in App.tsx
        'flex h-full w-full flex-col bg-bg-app',
        isIslands ? 'island-card' : 'border-l border-border-subtle'
      )}
    >
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-3">
        <span className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-fg-primary">
          <Bot className="h-4 w-4 shrink-0 text-accent" />
          <span className="truncate">{t.ai.assistantTitle}</span>
        </span>
        <span className="flex shrink-0 items-center gap-0.5">
          <Button
            size="xs"
            variant="ghost"
            onClick={clear}
            disabled={busy || runningPlan || messages.length === 0}
            title={t.ai.assistantClear}
          >
            <Eraser className="h-3.5 w-3.5" />
          </Button>
          <Button size="xs" variant="ghost" onClick={() => setAssistantOpen(false)} title={t.ai.close}>
            <X className="h-3.5 w-3.5" />
          </Button>
        </span>
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-3">
        {repoDisabled ? (
          <p className="text-xs leading-relaxed text-fg-muted">{t.ai.generateRepoDisabled}</p>
        ) : messages.length === 0 && loaded ? (
          <div className="space-y-2 text-xs leading-relaxed text-fg-muted">
            <p>{t.ai.assistantEmpty}</p>
            <ul className="list-disc space-y-1 pl-4">
              <li>{t.ai.assistantExample1}</li>
              <li>{t.ai.assistantExample2}</li>
              <li>{t.ai.assistantExample3}</li>
            </ul>
          </div>
        ) : (
          messages.map((m) => (
            <MessageView
              key={m.id}
              message={m}
              planDisabled={busy || runningPlan}
              onRunPlan={handleRunPlan}
              onDismissPlan={dismissPlan}
            />
          ))
        )}
        {busy && (
          <div className="flex items-center gap-2 text-2xs text-fg-muted">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
            {t.ai.assistantThinking}
          </div>
        )}
        {error && <p className="text-xs leading-relaxed text-status-deleted [overflow-wrap:anywhere]">{error}</p>}
      </div>

      {!repoDisabled && (
        <AssistantComposer
          repoKey={repoKey}
          busy={busy}
          canSend={loaded && (!selection || Boolean(selection.model))}
          onSend={send}
          onStop={stop}
        />
      )}
    </aside>
  )
}
