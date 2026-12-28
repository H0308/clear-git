import { create } from 'zustand'
import { aiRepoKey, assistantContextLabel, MAX_ASSISTANT_CONTEXTS, MAX_ASSISTANT_SNIPPET, type AiAssistantActivity, type AiAssistantAttachment, type AiAssistantContextUsage, type AiAssistantMessage, type AiAssistantSelection, type AiAssistantThread, type AiPlan, type AiPlanStep } from '@shared/ai-types'
import type { IpcResult } from '@shared/ipc'
import type { ForcePushLease } from '@shared/git-types'
import type { LocaleCode } from '@shared/settings-types'
import { useAppStore } from '@renderer/stores/appStore'
import { getDictionary } from '@renderer/i18n'
import { chooseMainline, confirmForcePush, getForcePushLease } from '@renderer/utils/gitActions'
import { friendlyAiErrorText, startAiTask, type RunningAiTask } from '@renderer/utils/aiTask'

export interface AssistantChat {
  messages: AiAssistantMessage[]
  threads: AiAssistantThread[]
  activeThreadId: string | null
  pending: AiAssistantAttachment[]
  focusPulse: number
  suggestedPrompt?: string
  turnAttachments: Record<string, AiAssistantAttachment[]>
  /** The saved conversation has been read from disk */
  loaded: boolean
  busy: boolean
  activity?: AiAssistantActivity | 'tool'
  contextUsage?: AiAssistantContextUsage
  runningPlan: boolean
  error: string
  selection?: AiAssistantSelection
}

export const EMPTY_ASSISTANT_CHAT: AssistantChat = {
  messages: [],
  threads: [],
  activeThreadId: null,
  pending: [],
  focusPulse: 0,
  turnAttachments: {},
  loaded: false,
  busy: false,
  runningPlan: false,
  error: ''
}

interface AssistantState {
  /** Conversations keyed by `aiRepoKey`; they live here so closing the panel does not end them */
  chats: Record<string, AssistantChat>
  hasBusyChat: () => boolean
  resetAllChats: () => void
  load: (repoPath: string) => Promise<void>
  send: (repoPath: string, content: string, locale: LocaleCode, messageId?: string) => void
  attach: (repoPath: string, attachment: AiAssistantAttachment, prompt?: string) => void
  attachAndSend: (
    repoPath: string,
    attachment: AiAssistantAttachment,
    prompt: string,
    locale: LocaleCode,
    options?: { newThread?: boolean }
  ) => Promise<void>
  removeAttachment: (repoPath: string, attachment: AiAssistantAttachment) => void
  switchThread: (repoPath: string, id: string | null) => void
  renameThread: (repoPath: string, title: string) => void
  deleteThread: (repoPath: string, id: string) => void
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
function runPlanStep(
  repoPath: string,
  step: AiPlanStep,
  options: { mainline?: number; lease?: ForcePushLease }
): Promise<IpcResult<unknown>> {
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
      return api.cherryPick(repoPath, step.hash, { mainline: options.mainline })
    case 'revert':
      return api.revertCommit(repoPath, step.hash, { mainline: options.mainline })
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
      return api.push(repoPath, { forceWithLease: step.forceWithLease, setUpstream: step.setUpstream, lease: options.lease })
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
    const key = aiRepoKey(repoPath)
    const chat = chatOf(key)
    const messages = chat.messages.filter(
      (m) => m.role === 'user' || m.content.trim() || m.plan || m.tools?.length
    )
    const threads = chat.activeThreadId ? chat.threads.map((thread) =>
      thread.id === chat.activeThreadId ? { ...thread, messages: messages.slice(-100), contextUsage: chat.contextUsage } : thread
    ) : chat.threads
    patchChat(key, () => ({ threads }))
    void window.gitDesktop.aiSaveChat(repoPath, { activeThreadId: chat.activeThreadId, threads })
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
    hasBusyChat: () => Object.values(get().chats).some((chat) => chat.busy || chat.runningPlan),
    resetAllChats: () => {
      loading.clear()
      set({ chats: {} })
    },

    setSelection: (repoKey, selection) => patchChat(repoKey, () => ({ selection })),

    load: (repoPath) => {
      const key = aiRepoKey(repoPath)
      if (chatOf(key).loaded) return Promise.resolve()
      const inflight = loading.get(key)
      if (inflight) return inflight
      const promise: Promise<void> = window.gitDesktop
        .aiLoadChat(repoPath)
        .then((loaded) => {
          if (loading.get(key) !== promise) return
          // A plan left "running" by a closed window never finished
          const threads = loaded.threads.map((thread) => ({
            ...thread,
            messages: thread.messages.map((m) =>
              m.plan?.status === 'running' ? { ...m, plan: { ...m.plan, status: 'pending' as const } } : m
            )
          }))
          const active = threads.find((thread) => thread.id === loaded.activeThreadId) ?? threads[0]
          patchChat(key, () => ({
            threads,
            activeThreadId: active?.id ?? null,
            messages: active?.messages ?? [],
            contextUsage: active?.contextUsage,
            loaded: true
          }))
        })
        .catch((error: unknown) => {
          if (loading.get(key) === promise) {
            patchChat(key, () => ({ error: error instanceof Error ? error.message : String(error) }))
          }
        })
        .finally(() => {
          if (loading.get(key) === promise) loading.delete(key)
        })
      loading.set(key, promise)
      return promise
    },

    attach: (repoPath, attachment, prompt) => {
      const key = aiRepoKey(repoPath)
      const app = useAppStore.getState()
      if (!app.settings.ai.enabled || app.settings.ai.disabledRepos.includes(key) ||
          !app.settings.activeRepoPath || aiRepoKey(app.settings.activeRepoPath) !== key) return
      const snapshot = attachment.snippet
      const clean = {
        context: attachment.context,
        snippet: attachment.context.kind === 'terminal'
          ? snapshot?.slice(-MAX_ASSISTANT_SNIPPET) : snapshot?.slice(0, MAX_ASSISTANT_SNIPPET),
        snippetTruncated: attachment.snippetTruncated || (snapshot?.length ?? 0) > MAX_ASSISTANT_SNIPPET
      }
      const identity = JSON.stringify(clean.context)
      patchChat(key, (chat) => {
        const index = chat.pending.findIndex((item) => JSON.stringify(item.context) === identity && item.snippet === clean.snippet)
        const pending = index !== -1 || chat.pending.length >= MAX_ASSISTANT_CONTEXTS
          ? chat.pending : [...chat.pending, clean]
        return { pending, focusPulse: chat.focusPulse + 1, suggestedPrompt: prompt }
      })
      app.setAssistantOpen(true)
      void get().load(repoPath)
    },

    attachAndSend: async (repoPath, attachment, prompt, locale, options) => {
      const key = aiRepoKey(repoPath)
      const app = useAppStore.getState()
      if (!app.settings.ai.enabled || app.settings.ai.disabledRepos.includes(key) ||
          !app.settings.activeRepoPath || aiRepoKey(app.settings.activeRepoPath) !== key) return
      app.setAssistantOpen(true)
      await get().load(repoPath)
      const chat = chatOf(key)
      if (tasks.has(key) || chat.runningPlan) {
        get().attach(repoPath, attachment, prompt)
        return
      }
      if (options?.newThread && chat.messages.length > 0) {
        get().switchThread(repoPath, null)
      }
      get().attach(repoPath, attachment)
      get().send(repoPath, prompt, locale)
    },

    removeAttachment: (repoPath, attachment) => patchChat(aiRepoKey(repoPath), (chat) => ({
      pending: chat.pending.filter((item) => item !== attachment)
    })),

    switchThread: (repoPath, id) => {
      const key = aiRepoKey(repoPath)
      const chat = chatOf(key)
      if (!chat.loaded || chat.busy || chat.runningPlan) return
      const existing = id === null
        ? chat.threads.find((thread) => !thread.title && thread.messages.length === 0)
        : chat.threads.find((thread) => thread.id === id)
      if (id !== null && !existing) return
      if (id === null && existing?.id === chat.activeThreadId) return
      const now = Date.now()
      const thread = existing ?? { id: crypto.randomUUID(), title: '', messages: [], createdAt: now, updatedAt: now }
      const threads = [thread, ...chat.threads.filter((item) => item.id !== thread.id)].slice(0, 20)
      patchChat(key, () => ({
        threads,
        activeThreadId: thread.id,
        messages: thread.messages,
        pending: [],
        suggestedPrompt: undefined,
        contextUsage: existing?.contextUsage,
        error: ''
      }))
      persist(repoPath)
    },

    renameThread: (repoPath, title) => {
      const key = aiRepoKey(repoPath)
      const chat = chatOf(key)
      if (!chat.activeThreadId) return
      patchChat(key, () => ({ threads: chat.threads.map((thread) =>
        thread.id === chat.activeThreadId ? { ...thread, title: title.trim().slice(0, 100) } : thread
      ) }))
      persist(repoPath)
    },

    send: (repoPath, content, locale, messageId) => {
      const key = aiRepoKey(repoPath)
      let chat = chatOf(key)
      const { settings } = useAppStore.getState()
      if (!settings.ai.enabled || settings.ai.disabledRepos.includes(key)) return
      if (!chat.loaded || tasks.has(key) || chat.runningPlan) return
      const previous = messageId ? chat.messages.findIndex((message) => message.id === messageId && message.role === 'user') : -1
      if (messageId && previous < 0) return
      const attachments = previous >= 0
        ? chat.turnAttachments[chat.messages[previous].id] ??
          (chat.messages[previous].contexts ?? []).map((context) => ({ context }))
        : chat.pending
      if (!content.trim() && !attachments.length) return
      if (!chat.activeThreadId) {
        get().switchThread(repoPath, null)
        chat = chatOf(key)
      }
      const userMsg: AiAssistantMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        content: content.trim() || (locale === 'zh-CN' ? '请分析附加的上下文。' : 'Analyze the attached context.'),
        contexts: attachments.map(({ context }) => context),
        createdAt: Date.now()
      }
      const history = [...(previous >= 0 ? chat.messages.slice(0, previous) : chat.messages), userMsg].slice(-100)
      const replyId = crypto.randomUUID()
      const reply: AiAssistantMessage = { id: replyId, role: 'assistant', content: '', createdAt: Date.now() }
      patchChat(key, () => ({
        messages: [...history, reply], busy: true, error: '', pending: previous >= 0 ? chat.pending : [],
        suggestedPrompt: undefined,
        activity: 'waiting',
        contextUsage: undefined,
        turnAttachments: Object.fromEntries([
          ...Object.entries(chat.turnAttachments).filter(([id]) => id !== messageId),
          [userMsg.id, attachments]
        ].slice(-20)),
        threads: chat.threads.map((thread) => thread.id === chat.activeThreadId ? {
          ...thread, updatedAt: Date.now(), title: thread.title || content.trim().slice(0, 40) ||
            (attachments[0] ? assistantContextLabel(attachments[0].context) : '')
        } : thread)
      }))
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
        { feature: 'assistant', repoPath, locale, messages: history, selection: chat.selection, attachments },
        {
          onText: (text) => {
            pending = text
            if (frame === null) frame = requestAnimationFrame(flush)
          },
          onActivity: (activity) => patchChat(key, () => ({ activity })),
          onContextUsage: (contextUsage) => patchChat(key, () => ({ contextUsage })),
          onTool: (label) => {
            patchChat(key, () => ({ activity: 'tool' }))
            patchMessage(key, replyId, (m) => ({ ...m, tools: [...(m.tools ?? []), label] }))
          },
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
          activity: undefined,
          error: res.ok ? '' : friendlyAiErrorText(res.error, locale),
          // Drop an empty reply (error or immediate stop) so history stays clean
          messages: c.messages
            .map((m) => (m.id === replyId && res.durationMs !== undefined ? { ...m, durationMs: res.durationMs } : m))
            .filter((m) => m.id !== replyId || m.content.trim() || m.plan || m.tools?.length)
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
          let step = plan.steps[i]
          const options: { mainline?: number; lease?: ForcePushLease } = {}
          if (step.kind === 'cherryPick' || step.kind === 'revert') {
            const selection = await chooseMainline(repoPath, step.hash, step.kind)
            if (!selection) {
              result = { ...plan, status: 'dismissed' }
              break
            }
            step = { ...step, hash: selection.hash }
            options.mainline = selection.mainline
          }
          if (step.kind === 'push' && step.forceWithLease) {
            const [status, refs] = await Promise.all([
              window.gitDesktop.getStatus(repoPath),
              window.gitDesktop.getRefs(repoPath)
            ])
            const lease = getForcePushLease(status.data ?? null, refs.data ?? null)
            if (!lease) {
              result = { ...plan, status: 'failed', failedStep: i, error: getDictionary(locale).modals.forcePushUnavailable }
              break
            }
            if (useAppStore.getState().settings.activeRepoPath !== repoPath ||
                !await new Promise<boolean>((resolve) => {
                  confirmForcePush(lease, () => resolve(true), () => resolve(false))
                })) {
              result = { ...plan, status: 'dismissed' }
              break
            }
            options.lease = lease
          }
          const res = await runPlanStep(repoPath, step, options)
          if (!res.ok) {
            result = {
              ...plan,
              status: 'failed',
              failedStep: i,
              error: res.error?.rawMessage || friendlyAiErrorText(res.error, locale)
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

    deleteThread: (repoPath, id) => {
      const key = aiRepoKey(repoPath)
      const chat = chatOf(key)
      if (chat.busy || chat.runningPlan) return
      const threads = chat.threads.filter((thread) => thread.id !== id)
      if (threads.length === chat.threads.length) return
      if (id === chat.activeThreadId) {
        patchChat(key, () => ({
          threads,
          activeThreadId: threads[0]?.id ?? null,
          messages: threads[0]?.messages ?? [],
          contextUsage: threads[0]?.contextUsage,
          pending: [],
          suggestedPrompt: undefined,
          error: ''
        }))
      } else {
        patchChat(key, () => ({ threads }))
      }
      persist(repoPath)
    },

    clear: (repoPath) => {
      const key = aiRepoKey(repoPath)
      const activeId = chatOf(key).activeThreadId
      if (activeId) get().deleteThread(repoPath, activeId)
    }
  }
})
