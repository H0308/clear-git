import type { ReactNode } from 'react'
import { Bot } from 'lucide-react'
import { aiRepoKey, assistantForgeKey, type AiAssistantContext } from '@shared/ai-types'
import type { LocaleCode } from '@shared/settings-types'
import { useI18n } from '@renderer/hooks/useI18n'
import { useAiAssistantStore } from '@renderer/stores/aiAssistantStore'
import { useAppStore } from '@renderer/stores/appStore'

export const ASSISTANT_MENU_ITEM_CLS =
  'flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary outline-none hover:bg-bg-hover data-[highlighted]:bg-bg-hover'

export function useAssistantAvailable() {
  return useAppStore(({ settings }) => Boolean(settings.activeRepoPath && settings.ai.enabled &&
    !settings.ai.disabledRepos.includes(aiRepoKey(settings.activeRepoPath))))
}

export function attachAssistantContext(context: AiAssistantContext, snippet?: string, prompt?: string) {
  const repoPath = useAppStore.getState().settings.activeRepoPath
  if (repoPath) useAiAssistantStore.getState().attach(repoPath, { context, snippet }, prompt)
}

export function attachAndSendAssistantContext(
  context: AiAssistantContext,
  prompt: string,
  locale: LocaleCode,
  options?: { snippet?: string; newThread?: boolean }
) {
  const repoPath = useAppStore.getState().settings.activeRepoPath
  if (repoPath) {
    void useAiAssistantStore.getState().attachAndSend(
      repoPath,
      { context, snippet: options?.snippet },
      prompt,
      locale,
      { newThread: options?.newThread }
    )
  }
}

export function AssistantMenuItem({
  context, snippet, prompt, children, onDone, className
}: {
  context: AiAssistantContext
  snippet?: string | (() => string | undefined)
  prompt?: string
  children?: ReactNode
  onDone?: () => void
  className?: string
}) {
  const available = useAssistantAvailable()
  const { t } = useI18n()
  if (!available) return null
  return (
    <button
      type="button"
      className={className ?? ASSISTANT_MENU_ITEM_CLS}
      onClick={(event) => {
        event.stopPropagation()
        attachAssistantContext(context, typeof snippet === 'function' ? snippet() : snippet, prompt)
        onDone?.()
      }}
    >
      <Bot className="h-3.5 w-3.5 shrink-0 text-accent" />
      <span>{children ?? t.ai.attachContext}</span>
    </button>
  )
}

export function AssistantContextAction({
  context, snippet, prompt, className, title, children, onDone
}: {
  context: AiAssistantContext
  snippet?: string | (() => string | undefined)
  prompt?: string
  className?: string
  title?: string
  children?: ReactNode
  onDone?: () => void
}) {
  const available = useAssistantAvailable()
  const { t } = useI18n()
  if (!available) return null
  return (
    <button
      type="button"
      title={title}
      className={
        className ??
        'inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-border-default bg-bg-elevated px-2 text-xs font-medium text-fg-primary transition-colors hover:bg-bg-hover'
      }
      onClick={(event) => {
        event.stopPropagation()
        attachAssistantContext(context, typeof snippet === 'function' ? snippet() : snippet, prompt)
        onDone?.()
      }}
    >
      {children ?? (
        <>
          <Bot className="h-3.5 w-3.5 shrink-0 text-accent" />
          <span>{t.ai.attachContext}</span>
        </>
      )}
    </button>
  )
}

export function jumpToAssistantContext(context: AiAssistantContext) {
  const app = useAppStore.getState()
  const repoPath = app.settings.activeRepoPath
  if (!repoPath) return
  switch (context.kind) {
    case 'commit':
      void app.jumpToCommit(context.hash).then(() => {
        const current = useAppStore.getState()
        if (context.path && current.settings.activeRepoPath === repoPath &&
            current.selectedCommitDetail?.hash === context.hash) void current.selectCommitFile(context.path)
      })
      break
    case 'reflog': void app.jumpToCommit(context.hash); break
    case 'ref': void app.jumpToCommit(context.name); break
    case 'file': void app.openWorkingFile(context.path, context.startLine, context.endLine); break
    case 'change':
    case 'diffSelection':
      app.setActiveView('changes')
      void app.selectChange({ path: context.path, staged: context.staged,
        untracked: app.status?.untracked.some((file) => file.path === context.path) })
      break
    case 'stash': void app.inspectStash(context.ref); break
    case 'forgeItem':
    case 'ciJob':
      if (app.forgeTarget && assistantForgeKey(app.forgeTarget) === context.target) {
        useAppStore.setState({ assistantForgeJump: { repoPath, context } })
        app.setActiveView(context.kind === 'ciJob' ? 'ci' : context.itemKind === 'pr' ? 'prs' : 'issues')
      }
      break
    case 'terminal': useAppStore.setState({ logDrawerOpen: true, bottomDrawerTab: 'terminal' }); break
  }
}
