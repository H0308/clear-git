import type { AiTaskRequest } from '@shared/ai-types'
import type { IpcResult } from '@shared/ipc'

export interface RunningAiTask {
  /** Resolves once the stream ends; a user cancel resolves with `ok: true` */
  done: Promise<IpcResult>
  cancel: () => void
}

/** Starts a streaming AI task; `onText` receives the full text produced so far */
export function startAiTask(request: AiTaskRequest, onText: (fullText: string) => void): RunningAiTask {
  const taskId = crypto.randomUUID()
  let text = ''
  let canceled = false
  let finish: (result: IpcResult) => void = () => {}

  const done = new Promise<IpcResult>((resolve) => {
    // Subscribed before the start call so no early event is missed
    const unsubscribe = window.gitDesktop.onAiEvent((event) => {
      if (event.taskId !== taskId || canceled) return
      if (event.kind === 'delta') {
        text += event.text
        onText(text)
        return
      }
      finish(event.kind === 'done' ? { ok: true } : { ok: false, error: event.error })
    })
    let settled = false
    finish = (result) => {
      if (settled) return
      settled = true
      unsubscribe()
      resolve(result)
    }
    void window.gitDesktop.aiStart(taskId, request).then((res) => {
      if (!res.ok) finish(res)
      // Canceled while the main process was still collecting context: stop the stream it just began
      else if (canceled) void window.gitDesktop.aiCancel(taskId)
    })
  })

  return {
    done,
    cancel: () => {
      canceled = true
      void window.gitDesktop.aiCancel(taskId)
      finish({ ok: true })
    }
  }
}

/** Splits model output into subject / body, dropping reasoning tags and code fences */
export function parseCommitMessage(raw: string): { subject: string; body: string } {
  const cleaned = raw
    .replace(/<think>[\s\S]*?(<\/think>|$)/g, '')
    .split('\n')
    .filter((line) => !/^\s*```/.test(line))
    .join('\n')
    .trim()
  const newline = cleaned.indexOf('\n')
  if (newline < 0) return { subject: cleaned, body: '' }
  return { subject: cleaned.slice(0, newline).trim(), body: cleaned.slice(newline + 1).trim() }
}
