import React, { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Copy, Loader2, Sparkles, Terminal, X } from 'lucide-react'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { Button } from '@renderer/components/ui/primitives'
import { AiResultCard } from '@renderer/components/ai/AiResultCard'
import { attachAssistantContext } from './AssistantContextAction'
import { useAiTask } from '@renderer/hooks/useAiTask'
import { isRiskyCommand, parseShellCommand } from '@renderer/utils/aiTask'
import { cn } from '@renderer/utils/cn'

/** Explanation of selected / recent terminal output; starts on mount (remount with a new `key`) */
export const TerminalExplainPanel = React.memo(function TerminalExplainPanel({
  repoPath,
  shell,
  output,
  fromSelection,
  onClose
}: {
  repoPath: string
  shell: string
  output: string
  fromSelection: boolean
  onClose: () => void
}) {
  const { t, locale } = useI18n()
  const { state, start, cancel } = useAiTask()

  const run = () =>
    void start({ feature: 'terminalExplain', repoPath, locale, shell, output })

  useEffect(() => {
    run()
    // Started once per mount; the parent remounts for new output
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <AiResultCard
      title={fromSelection ? t.ai.terminalExplainSelection : t.ai.terminalExplainRecent}
      state={state}
      loadingText={t.ai.terminalExplaining}
      onStop={cancel}
      onRegenerate={run}
      onClose={onClose}
      onContinueInAssistant={(text) => attachAssistantContext({ kind: 'terminal', shell }, `${output.slice(-3000)}\n\n${text.slice(0, 2800)}`, t.ai.assistantFollowUp)}
      // Floating over the terminal: same surface and frosted blur as other popovers
      className="ui-popover-anim bg-bg-elevated shadow-popover"
      bodyClassName="max-h-[min(360px,55vh)]"
    />
  )
})

/** Natural language -> one command. Inserting is always a click and never sends Enter. */
export const TerminalCommandPanel = React.memo(function TerminalCommandPanel({
  repoPath,
  shell,
  onInsert,
  onClose
}: {
  repoPath: string
  shell: string
  onInsert: (command: string) => void
  onClose: () => void
}) {
  const { t, locale } = useI18n()
  const pushToast = useAppStore((s) => s.pushToast)
  const { state, start, cancel } = useAiTask()
  const [prompt, setPrompt] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => inputRef.current?.focus(), [])

  const command = parseShellCommand(state.text)
  const multiLine = command.includes('\n')
  const risky = command !== '' && isRiskyCommand(command)
  const isComment = /^\s*(#|REM\s|::)/i.test(command)
  const canInsert = command !== '' && !multiLine && !isComment && !state.running

  const generate = () => {
    const text = prompt.trim()
    if (!text) return
    void start({ feature: 'terminalCommand', repoPath, locale, shell, prompt: text })
  }

  return (
    <section className="ui-popover-anim min-h-0 overflow-y-auto rounded-lg border border-border-default bg-bg-elevated text-xs shadow-popover">
      <div className="flex items-center gap-2 px-2.5 py-2">
        <Sparkles className="h-3.5 w-3.5 shrink-0 text-accent" />
        <input
          ref={inputRef}
          type="text"
          maxLength={500}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              // Ctrl+Enter inserts a safe single-line result; risky ones need the button
              if (canInsert && !risky && e.ctrlKey) onInsert(command)
              else generate()
            } else if (e.key === 'Escape') {
              e.preventDefault()
              onClose()
            }
          }}
          placeholder={t.ai.terminalCommandPlaceholder}
          className="min-w-0 flex-1 bg-transparent text-xs text-fg-primary placeholder:text-fg-subtle focus:outline-none"
        />
        {state.running ? (
          <Button size="xs" variant="ghost" onClick={cancel}>
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
            {t.ai.stop}
          </Button>
        ) : (
          <Button size="xs" variant="primary" disabled={!prompt.trim()} onClick={generate}>
            {t.ai.terminalGenerate}
          </Button>
        )}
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
      </div>

      {(command || state.error) && (
        <div className="space-y-2 border-t border-border-subtle px-2.5 py-2">
          {command && (
            <pre className="selectable max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border-subtle bg-bg-app px-2.5 py-1.5 font-code text-xs text-fg-primary">
              {command}
            </pre>
          )}
          {state.error && (
            <p className="leading-relaxed text-status-deleted [overflow-wrap:anywhere]">{state.error}</p>
          )}
          {command && !state.running && (multiLine || risky) && (
            <p className="flex items-start gap-1.5 leading-relaxed text-status-modified">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {multiLine ? t.ai.terminalMultiLine : t.ai.terminalRisky}
            </p>
          )}
          {command && !state.running && (
            <div className="flex flex-wrap items-center justify-end gap-1">
              <Button
                size="xs"
                variant="ghost"
                onClick={() => attachAssistantContext({ kind: 'terminal', shell }, `${prompt}\n\n${command}`, t.ai.assistantFollowUp)}
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
                {t.ai.continueInAssistant}
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  void window.gitDesktop.copyToClipboard(command)
                  pushToast({ kind: 'info', title: t.toast.copied })
                }}
              >
                <Copy className="h-3.5 w-3.5 shrink-0" />
                {t.ai.copy}
              </Button>
              <Button
                size="xs"
                variant={risky ? 'danger' : 'primary'}
                disabled={!canInsert}
                onClick={() => onInsert(command)}
                title={t.ai.terminalInsertHint}
              >
                <Terminal className="h-3.5 w-3.5 shrink-0" />
                {risky ? t.ai.terminalInsertAnyway : t.ai.terminalInsert}
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  )
})

/** Text of the last `maxLines` rows up to the cursor, with soft-wrapped rows joined */
export function readRecentTerminalText(
  term: {
    buffer: {
      active: {
        baseY: number
        cursorY: number
        getLine: (y: number) => { isWrapped: boolean; translateToString: (trim?: boolean) => string } | undefined
      }
    }
  },
  maxLines = 80
): string {
  const buf = term.buffer.active
  const end = buf.baseY + buf.cursorY
  const lines: string[] = []
  for (let y = Math.max(0, end - maxLines + 1); y <= end; y++) {
    const line = buf.getLine(y)
    if (!line) continue
    const text = line.translateToString(true)
    if (line.isWrapped && lines.length > 0) lines[lines.length - 1] += text
    else lines.push(text)
  }
  return lines.join('\n').trim()
}

export const terminalAiOverlayCls = cn(
  // Capped to the terminal area so a long answer scrolls inside instead of growing past the panel
  'absolute bottom-2 right-2 z-30 flex max-h-[calc(100%-1rem)] w-[min(560px,calc(100%-1rem))] flex-col'
)
