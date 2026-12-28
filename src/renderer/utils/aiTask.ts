import type { AiAssistantActivity, AiAssistantContextUsage, AiPlan, AiTaskEvent, AiTaskRequest } from '@shared/ai-types'
import type { FriendlyGitError } from '@shared/error-codes'

export interface AiTaskResult {
  ok: boolean
  error?: FriendlyGitError
  /** The text came from the local summary cache */
  cached?: boolean
  durationMs?: number
}

export interface RunningAiTask {
  /** Resolves once the stream ends; a user cancel resolves with `ok: true` */
  done: Promise<AiTaskResult>
  cancel: () => void
}

export interface AiTaskHandlers {
  /** Receives the full text produced so far */
  onText: (fullText: string) => void
  onThought?: (delta: string) => void
  onActivity?: (activity: AiAssistantActivity) => void
  onContextUsage?: (usage: AiAssistantContextUsage) => void
  onTool?: (label: string) => void
  onPlan?: (plan: AiPlan) => void
  onAcpEvent?: (event: Extract<AiTaskEvent, { kind: 'thought' | 'permissionRequest' | 'permissionResolved' | 'sessionBound' | 'sessionModels' | 'repoRefresh' }>) => void
}

/** Starts a streaming AI task */
export function startAiTask(
  request: AiTaskRequest,
  handlers: AiTaskHandlers | ((fullText: string) => void)
): RunningAiTask {
  const callbacks: AiTaskHandlers = typeof handlers === 'function' ? { onText: handlers } : handlers
  const { onText, onThought, onActivity, onContextUsage, onTool, onPlan } = callbacks
  const taskId = crypto.randomUUID()
  let text = ''
  let canceled = false
  let finish: (result: AiTaskResult) => void = () => {}

  const done = new Promise<AiTaskResult>((resolve) => {
    // Subscribed before the start call so no early event is missed
    const unsubscribe = window.gitDesktop.onAiEvent((event) => {
      if (event.taskId !== taskId || (canceled && !callbacks.onAcpEvent)) return
      if (event.kind === 'delta') {
        text += event.text
        onText(text)
        return
      }
      if (event.kind === 'activity') {
        onActivity?.(event.activity)
        return
      }
      if (event.kind === 'contextUsage') {
        onContextUsage?.(event.usage)
        return
      }
      if (event.kind === 'tool') {
        onTool?.(event.label)
        return
      }
      if (event.kind === 'plan') {
        onPlan?.(event.plan)
        return
      }
      if (event.kind === 'thought') {
        if (onThought) onThought(event.text)
        else callbacks.onAcpEvent?.(event)
        return
      }
      if (event.kind !== 'done' && event.kind !== 'error') {
        callbacks.onAcpEvent?.(event)
        return
      }
      finish(
        event.kind === 'done'
          ? { ok: true, cached: event.cached, durationMs: event.durationMs }
          : { ok: false, error: event.error }
      )
    })
    let settled = false
    finish = (result) => {
      if (settled) return
      settled = true
      unsubscribe()
      resolve(result)
    }
    void window.gitDesktop.aiStart(taskId, request).then((res) => {
      if (!res.ok) finish({ ok: false, error: res.error })
      // Canceled while the main process was still collecting context: stop the stream it just began
      else if (canceled) void window.gitDesktop.aiCancel(taskId)
    })
  })

  return {
    done,
    cancel: () => {
      canceled = true
      void window.gitDesktop.aiCancel(taskId).catch(() => finish({ ok: true }))
      if (!callbacks.onAcpEvent) finish({ ok: true })
    }
  }
}

/** Drops reasoning blocks some models emit before the answer */
export function stripThinking(raw: string): string {
  return raw.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trimStart()
}

/** Splits model output into subject / body, dropping reasoning tags and code fences */
export function parseCommitMessage(raw: string): { subject: string; body: string } {
  const cleaned = stripThinking(raw)
    .split('\n')
    .filter((line) => !/^\s*```/.test(line))
    .join('\n')
    .trim()
  const newline = cleaned.indexOf('\n')
  if (newline < 0) return { subject: cleaned, body: '' }
  return { subject: cleaned.slice(0, newline).trim(), body: cleaned.slice(newline + 1).trim() }
}

/** A generated shell command: wrapping removed, surrounding blank lines dropped */
export function parseShellCommand(raw: string): string {
  return stripThinking(raw)
    .split('\n')
    .filter((line) => !/^\s*```/.test(line))
    .join('\n')
    .trim()
}

/** Commands worth a second look before they reach the prompt */
const RISKY_COMMAND =
  /\b(rm\s+-[a-z]*[rf]|rmdir\s+\/s|del\s+\/[sq]|Remove-Item\b[^\n]*-Recurse|format\b|mkfs|dd\s+if=|shutdown|reboot|chmod\s+-R|chown\s+-R|git\s+(reset\s+--hard|clean\s+-[a-z]*f|push\b[^\n]*(--force|-f\b)|branch\s+-D|checkout\s+--\s|stash\s+(drop|clear)|filter-branch|gc\s+--prune))|--force\b|>\s*\/dev\/sd|:\(\)\s*\{/i

export function isRiskyCommand(command: string): boolean {
  return RISKY_COMMAND.test(command)
}

/** Message shown in a toast for a failed AI task */
export function friendlyAiErrorText(error: FriendlyGitError | undefined, locale: string): string {
  if (!error) return ''
  return locale === 'zh-CN' ? `${error.titleZh}：${error.hintZh}` : `${error.titleEn}: ${error.hintEn}`
}
