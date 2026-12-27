import React from 'react'
import { Sparkles } from 'lucide-react'
import { aiRepoKey, assistantForgeKey } from '@shared/ai-types'
import { attachAssistantContext } from './AssistantContextAction'
import type { ForgeRepoTarget } from '@shared/forge-types'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { AiResultCard } from '@renderer/components/ai/AiResultCard'
import { useAiTask } from '@renderer/hooks/useAiTask'

export const AiItemSummary = React.memo(function AiItemSummary({
  target,
  kind,
  number,
  updatedAt,
  commentsCount
}: {
  target: ForgeRepoTarget
  kind: 'pr' | 'issue'
  number: number
  updatedAt: string
  commentsCount: number
}) {
  const { t, locale } = useI18n()
  const repoPath = useAppStore((s) => s.settings.activeRepoPath)
  const aiEnabled = useAppStore((s) => s.settings.ai?.enabled ?? false)
  const repoDisabled = useAppStore((s) =>
    repoPath ? (s.settings.ai?.disabledRepos.includes(aiRepoKey(repoPath)) ?? false) : true
  )
  const summaryKey = repoPath
    ? JSON.stringify([kind, repoPath, target.provider, target.host, target.fullPath, number])
    : null
  const { state, start, cancel, reset } = useAiTask(summaryKey)

  if (!aiEnabled || repoDisabled || !repoPath) return null

  const run = (refresh: boolean) =>
    void start({
      feature: 'itemSummary',
      repoPath,
      locale,
      target,
      kind,
      number,
      updatedAt,
      commentsCount,
      refresh
    })

  if (!state.started) {
    return (
      <button
        type="button"
        onClick={() => run(false)}
        className="inline-flex items-center gap-1.5 rounded-md border border-dashed border-border-default px-2.5 py-1.5 text-xs text-fg-secondary transition-colors hover:border-accent hover:text-accent"
      >
        <Sparkles className="h-3.5 w-3.5 text-accent" />
        {kind === 'pr' ? t.ai.summarizePr : t.ai.summarizeIssue}
      </button>
    )
  }

  return (
    <AiResultCard
      title={t.ai.summaryTitle}
      state={state}
      loadingText={t.ai.summarizing}
      onStop={cancel}
      onRegenerate={() => run(true)}
      onClose={reset}
      onContinueInAssistant={(text) => attachAssistantContext({ kind: 'forgeItem', target: assistantForgeKey(target), itemKind: kind, number }, text, t.ai.assistantFollowUp)}
      bodyClassName="max-h-[320px]"
    />
  )
})
