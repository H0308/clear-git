import { create } from 'zustand'
import { aiRepoKey, type AiAssistantMessage, type AiAssistantSelection, type AiPlan, type AiPlanStep } from '@shared/ai-types'
import type { IpcResult } from '@shared/ipc'
import type { LocaleCode } from '@shared/settings-types'
import { useAppStore } from '@renderer/stores/appStore'
import { friendlyAiErrorText, startAiTask, type RunningAiTask } from '@renderer/utils/aiTask'

export interface AssistantChat {
  messages: AiAssistantMessage[]
  /** The saved conversation has been read from disk */
  loaded: boolean
  busy: boolean
  runningPlan: boolean
  error: string
  selection?: AiAssistantSelection
}

export const EMPTY_ASSISTANT_CHAT: AssistantChat = {
  messages: [],
  loaded: false,
  busy: false,
  runningPlan: false,
  error: ''
}

interface AssistantState {
  /** Conversations keyed by `aiRepoKey`; they live here so closing the panel does not end them */
  chats: Record<string, AssistantChat>
  load: (repoPath: string) => Promise<void>
  send: (repoPath: string, content: string, locale: LocaleCode) => void
  setSelection: (repoKey: string, selection: AiAssistantSelection | undefined) => void
  stop: (repoPath: string) => void
  runPlan: (repoPath: string, messageId: string, locale: LocaleCode) => Promise<void>
  dismissPlan: (repoPath: string, messageId: string) => void
  clear: (repoPath: string) => void
}

/** Running assistant replies per repository key (not state: nothing renders from them) */
const tasks = new Map<string, RunningAiTask>()
const loading = new Map<string, Promise<void>>()

/** Runs one confirmed step through the existing IPC calls (the same paths the UI buttons use) */
function runPlanStep(repoPath: string, step: AiPlanStep): Promise<IpcResult<unknown>> {
  const api = window.gitDesktop
  switch (step.kind) {
    case 'checkout':
      return api.checkout(repoPath, step.target, step.isRemoteBranch)
    case 'createBranch':
      return api.createBranch(repoPath, step.name, step.startPoint, Boolean(step.checkout))
    case 'renameBranch':
      return api.renameBranch(repoPath, step.oldName, step.newName)
    case 'deleteBranch':
      return api.deleteBranch(repoPath, step.name, step.force)
    case 'merge':
      return api.merge(repoPath, step.ref)
    case 'rebase':
      return api.rebase(repoPath, step.ref)
    case 'cherryPick':
      return api.cherryPick(repoPath, step.hash)
    case 'revert':
      return api.revertCommit(repoPath, step.hash)
    case 'reset':
      return api.resetToCommit(repoPath, step.hash, step.mode)
    case 'stageAll':
      return api.stageAll(repoPath)
    case 'unstageAll':
      return api.unstageAll(repoPath)
    case 'commit':
      return api.commit(repoPath, { subject: step.subject, body: step.body })
    case 'stashPush':
      return api.stashPush(repoPath, { message: step.message, includeUntracked: step.includeUntracked })
    case 'stashApply':
      return api.stashApply(repoPath, step.ref)
    case 'stashPop':
      return api.stashPop(repoPath, step.ref)
    case 'stashDrop':
      return api.stashDrop(repoPath, step.ref)
    case 'fetch':
      return api.fetch(repoPath, step.remote)
    case 'pull':
      return api.pull(repoPath)
    case 'push':
      return api.push(repoPath, { forceWithLease: step.forceWithLease, setUpstream: step.setUpstream })
    case 'createTag':
      return api.createTag(repoPath, step.name, step.target, step.message)
    case 'workflow':
      return api.workflowControl(repoPath, step.action)
  }
}

export const useAiAssistantStore = create<AssistantState>((set, get) => {
  const chatOf = (key: string): AssistantChat => get().chats[key] ?? EMPTY_ASSISTANT_CHAT

  const patchChat = (key: string, patch: (chat: AssistantChat) => Partial<AssistantChat>) =>
    set((s) => {
      const cur = s.chats[key] ?? EMPTY_ASSISTANT_CHAT
      return { chats: { ...s.chats, [key]: { ...cur, ...patch(cur) } } }
    })

  const patchMessage = (
    key: string,
    id: string,
    patch: (m: AiAssistantMessage) => AiAssistantMessage
  ) => patchChat(key, (c) => ({ messages: c.messages.map((m) => (m.id === id ? patch(m) : m)) }))

  /** Saves without in-flight parts: an empty pending reply, or a plan shown as still running */
  const persist = (repoPath: string) => {
    const messages = chatOf(aiRepoKey(repoPath)).messages.filter(
      (m) => m.role === 'user' || m.content.trim() || m.plan || m.tools?.length
    )
    void window.gitDesktop.aiSaveChat(repoPath, messages)
  }

  const refreshIfActive = async (repoPath: string) => {
    const app = useAppStore.getState()
    if (app.settings.activeRepoPath && aiRepoKey(app.settings.activeRepoPath) === aiRepoKey(repoPath)) {
      await app.refreshActiveRepo(['status', 'refs', 'history'])
    }
  }

  const setPlan = (repoPath: string, id: string, plan: AiPlan) => {
    patchMessage(aiRepoKey(repoPath), id, (m) => ({ ...m, plan }))
    if (plan.status !== 'running') persist(repoPath)
  }

  return {
    chats: {},

    setSelection: (repoKey, selection) => patchChat(repoKey, () => ({ selection })),

    load: (repoPath) => {
      const key = aiRepoKey(repoPath)
      if (chatOf(key).loaded) return Promise.resolve()
      const inflight = loading.get(key)
      if (inflight) return inflight
      const promise = window.gitDesktop
        .aiLoadChat(repoPath)
        .then((loaded) => {
          // A plan left "running" by a closed window never finished
          const messages = loaded.map((m) =>
            m.plan?.status === 'running' ? { ...m, plan: { ...m.plan, status: 'pending' as const } } : m
          )
          patchChat(key, () => ({ messages, loaded: true }))
        })
        .catch(() => patchChat(key, () => ({ loaded: true })))
        .finally(() => loading.delete(key))
      loading.set(key, promise)
      return promise
    },

    send: (repoPath, content, locale) => {
      const key = aiRepoKey(repoPath)
      const chat = chatOf(key)
      if (!chat.loaded || tasks.has(key)) return
      const userMsg: AiAssistantMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        content,
        createdAt: Date.now()
      }
      const history = [...chat.messages, userMsg]
      const replyId = crypto.randomUUID()
      const reply: AiAssistantMessage = { id: replyId, role: 'assistant', content: '', createdAt: Date.now() }
      patchChat(key, () => ({ messages: [...history, reply], busy: true, error: '' }))
      // Saved right away so the question survives closing the panel or the window
      persist(repoPath)

      // Batch streamed text per animation frame
      let pending: string | null = null
      let frame: number | null = null
      const flush = () => {
        frame = null
        if (pending === null) return
        const text = pending
        pending = null
        patchMessage(key, replyId, (m) => ({ ...m, content: text }))
      }

      const task = startAiTask(
        { feature: 'assistant', repoPath, locale, messages: history, selection: chat.selection },
        {
          onText: (text) => {
            pending = text
            if (frame === null) frame = requestAnimationFrame(flush)
          },
          onTool: (label) =>
            patchMessage(key, replyId, (m) => ({ ...m, tools: [...(m.tools ?? []), label] })),
          onPlan: (plan) => patchMessage(key, replyId, (m) => ({ ...m, plan }))
        }
      )
      tasks.set(key, task)
      void task.done.then((res) => {
        if (tasks.get(key) !== task) return
        tasks.delete(key)
        if (frame !== null) cancelAnimationFrame(frame)
        flush()
        patchChat(key, (c) => ({
          busy: false,
          error: res.ok ? '' : friendlyAiErrorText(res.error, locale),
          // Drop an empty reply (error or immediate stop) so history stays clean
          messages: c.messages.filter(
            (m) => m.id !== replyId || m.content.trim() || m.plan || m.tools?.length
          )
        }))
        persist(repoPath)
      })
    },

    stop: (repoPath) => {
      tasks.get(aiRepoKey(repoPath))?.cancel()
    },

    runPlan: async (repoPath, messageId, locale) => {
      const key = aiRepoKey(repoPath)
      const chat = chatOf(key)
      const plan = chat.messages.find((m) => m.id === messageId)?.plan
      if (!plan || plan.status !== 'pending' || chat.runningPlan || chat.busy) return
      patchChat(key, () => ({ runningPlan: true }))
      setPlan(repoPath, messageId, { ...plan, status: 'running' })
      let result: AiPlan = { ...plan, status: 'done' }
      try {
        for (let i = 0; i < plan.steps.length; i++) {
          const res = await runPlanStep(repoPath, plan.steps[i])
          if (!res.ok) {
            result = {
              ...plan,
              status: 'failed',
              failedStep: i,
              error: friendlyAiErrorText(res.error, locale) || res.error?.rawMessage
            }
            break
          }
        }
      } catch (err) {
        result = {
          ...plan,
          status: 'failed',
          failedStep: 0,
          error: err instanceof Error ? err.message : String(err)
        }
      } finally {
        setPlan(repoPath, messageId, result)
        patchChat(key, () => ({ runningPlan: false }))
        await refreshIfActive(repoPath)
      }
    },

    dismissPlan: (repoPath, messageId) => {
      const plan = chatOf(aiRepoKey(repoPath)).messages.find((m) => m.id === messageId)?.plan
      if (plan && plan.status === 'pending') setPlan(repoPath, messageId, { ...plan, status: 'dismissed' })
    },

    clear: (repoPath) => {
      const key = aiRepoKey(repoPath)
      const chat = chatOf(key)
      if (chat.busy || chat.runningPlan) return
      patchChat(key, () => ({ messages: [], error: '' }))
      void window.gitDesktop.aiSaveChat(repoPath, [])
    }
  }
})
