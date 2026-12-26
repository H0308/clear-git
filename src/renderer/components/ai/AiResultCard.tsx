import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, RotateCw, Sparkles, Square, X } from 'lucide-react'
import type { AiTaskRequest } from '@shared/ai-types'
import { CopyAiReplyButton } from '@renderer/components/ai/CopyAiReplyButton'
import { useI18n } from '@renderer/hooks/useI18n'
import { MarkdownBody } from '@renderer/components/ui/MarkdownBody'
import { Button } from '@renderer/components/ui/primitives'
import {
  friendlyAiErrorText,
  startAiTask,
  stripThinking,
  type RunningAiTask
} from '@renderer/utils/aiTask'
import { cn } from '@renderer/utils/cn'

export interface AiTaskState {
  text: string
  running: boolean
  error: string
  cached: boolean
  /** A task was started since the last reset */
  started: boolean
}

const IDLE: AiTaskState = { text: '', running: false, error: '', cached: false, started: false }

/**
 * Runs one streaming AI task at a time; starting again cancels the previous one. Text updates are
 * batched per animation frame so fast streams do not re-render on every token.
 */
export function useAiTask() {
  const { locale } = useI18n()
  const [state, setState] = useState<AiTaskState>(IDLE)
  const taskRef = useRef<RunningAiTask | null>(null)
  const pendingText = useRef<string | null>(null)
  const frame = useRef<number | null>(null)

  const flush = useCallback(() => {
    frame.current = null
    const text = pendingText.current
    pendingText.current = null
    if (text !== null) setState((s) => ({ ...s, text }))
  }, [])

  const start = useCallback(
    async (request: AiTaskRequest) => {
      taskRef.current?.cancel()
      const task = startAiTask(request, (text) => {
        if (taskRef.current !== task) return
        pendingText.current = text
        if (frame.current === null) frame.current = requestAnimationFrame(flush)
      })
      taskRef.current = task
      setState({ text: '', running: true, error: '', cached: false, started: true })
      const res = await task.done
      if (taskRef.current !== task) return
      taskRef.current = null
      if (frame.current !== null) cancelAnimationFrame(frame.current)
      flush()
      setState((s) => ({
        ...s,
        running: false,
        error: res.ok ? '' : friendlyAiErrorText(res.error, locale),
        cached: Boolean(res.cached)
      }))
    },
    [flush, locale]
  )

  const cancel = useCallback(() => taskRef.current?.cancel(), [])

  const reset = useCallback(() => {
    const task = taskRef.current
    taskRef.current = null
    task?.cancel()
    setState(IDLE)
  }, [])

  useEffect(
    () => () => {
      taskRef.current?.cancel()
      if (frame.current !== null) cancelAnimationFrame(frame.current)
    },
    []
  )

  return { state, start, cancel, reset }
}

/** Streaming Markdown answer with stop / regenerate / close controls */
export const AiResultCard = React.memo(function AiResultCard({
  title,
  state,
  loadingText,
  onStop,
  onRegenerate,
  onClose,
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
          {copyable && text && <CopyAiReplyButton text={text} />}
          {state.running ? (
            <Button size="xs" variant="ghost" onClick={onStop} title={t.ai.stop}>
              <Square className="h-3 w-3" />
              {t.ai.stop}
            </Button>
          ) : (
            <Button size="xs" variant="ghost" onClick={onRegenerate} title={t.ai.regenerate}>
              <RotateCw className="h-3 w-3" />
              {t.ai.regenerate}
            </Button>
          )}
          {onClose && (
            <Button size="xs" variant="ghost" onClick={onClose} title={t.ai.close}>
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
