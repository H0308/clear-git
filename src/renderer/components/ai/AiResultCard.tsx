import React from 'react'
import { Loader2, RotateCw, Sparkles, Square, X } from 'lucide-react'
import { CopyAiReplyButton } from '@renderer/components/ai/CopyAiReplyButton'
import type { AiTaskState } from '@renderer/hooks/useAiTask'
import { useI18n } from '@renderer/hooks/useI18n'
import { MarkdownBody } from '@renderer/components/ui/MarkdownBody'
import { Button } from '@renderer/components/ui/primitives'
import { stripThinking } from '@renderer/utils/aiTask'
import { cn } from '@renderer/utils/cn'

/** Streaming Markdown answer with stop / regenerate / close controls */
export const AiResultCard = React.memo(function AiResultCard({
  title,
  state,
  loadingText,
  onStop,
  onRegenerate,
  onClose,
  onContinueInAssistant,
  copyable,
  footer,
  className,
  bodyClassName
}: {
  title: string
  state: AiTaskState
  loadingText: string
  onStop: () => void
  onRegenerate: () => void
  onClose?: () => void
  onContinueInAssistant?: (text: string) => void
  copyable?: boolean
  footer?: React.ReactNode
  className?: string
  bodyClassName?: string
}) {
  const { t } = useI18n()
  const text = stripThinking(state.text)
  return (
    <section
      className={cn(
        'flex min-h-0 flex-col rounded-lg border border-border-default bg-bg-sidebar text-xs',
        className
      )}
    >
      <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-3">
        <span className="flex min-w-0 items-center gap-1.5 font-semibold text-fg-primary">
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-accent" />
          <span className="truncate">{title}</span>
          {state.cached && !state.running && (
            <span className="shrink-0 rounded bg-bg-hover px-1.5 py-0.5 text-2xs font-normal text-fg-muted">
              {t.ai.cachedBadge}
            </span>
          )}
        </span>
        <span className="flex shrink-0 items-center gap-0.5">
          {!state.running && text && onContinueInAssistant && (
            <Button
              size="xs"
              variant="ghost"
              className="w-6 px-0"
              title={t.ai.continueInAssistant}
              aria-label={t.ai.continueInAssistant}
              onClick={() => onContinueInAssistant(text)}
            >
              <Sparkles className="h-3.5 w-3.5" />
            </Button>
          )}
          {copyable && text && <CopyAiReplyButton text={text} />}
          {state.running ? (
            <Button size="xs" variant="ghost" onClick={onStop}>
              <Square className="h-3.5 w-3.5 shrink-0" />
              {t.ai.stop}
            </Button>
          ) : (
            <Button size="xs" variant="ghost" onClick={onRegenerate}>
              <RotateCw className="h-3.5 w-3.5 shrink-0" />
              {t.ai.regenerate}
            </Button>
          )}
          {onClose && (
            <Button
              size="xs"
              variant="ghost"
              className="w-6 px-0"
              onClick={onClose}
              title={t.ai.close}
              aria-label={t.ai.close}
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          )}
        </span>
      </div>
      <div className={cn('selectable min-h-0 flex-1 overflow-y-auto px-3 py-2.5', bodyClassName)}>
        {text ? (
          <MarkdownBody content={text} />
        ) : state.running ? (
          <div className="flex items-center gap-2 text-fg-muted">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
            {loadingText}
          </div>
        ) : null}
        {state.error && (
          <p className="mt-2 leading-relaxed text-status-deleted [overflow-wrap:anywhere]">{state.error}</p>
        )}
        {!state.running && !state.error && !text && state.started && (
          <p className="text-fg-muted">{t.ai.stopped}</p>
        )}
      </div>
      {footer}
    </section>
  )
})
