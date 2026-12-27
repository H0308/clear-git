import { classifyGitError, type FriendlyGitError } from '@shared/error-codes'
import {
  AI_TASK_FEATURES,
  aiFeatureOfTask,
  aiProviderNeedsKey,
  aiRepoKey,
  type AiAssistantMessage,
  type AiAssistantRequest,
  type AiAssistantSelection,
  type AiFeature,
  type AiModelInfo,
  type AiProviderConfig,
  type AiTaskEvent,
  type AiTaskRequest
} from '@shared/ai-types'
import type { ForgeRepoTarget } from '@shared/forge-types'
import type { GitService } from '../git/service'
import type { ForgeService } from '../forge/service'
import type { SettingsStore } from '../store/settings'
import { withProgressTimeout } from '../timeout'
import {
  ASSISTANT_TOOLS,
  PROPOSE_PLAN_TOOL,
  buildAssistantSystem,
  parsePlan,
  readToolLabel,
  runReadTool,
  toChatHistory
} from './assistant'
import type { AiChatStore } from './chat-store'
import { buildCiAnalysisChat } from './ci-analysis'
import { buildCommitMessageChat } from './commit-message'
import { AiSummaryCache, buildItemSummaryChat } from './item-summary'
import { getAiStream, listAiModels, type AiChatRequest, type AiRuntimeProvider } from './providers'
import type { AiSecretStore } from './secrets'
import { buildTerminalCommandChat, buildTerminalExplainChat } from './terminal'
import { createToolSession, type AiToolResult } from './tool-chat'

type AiEventListener = (event: AiTaskEvent) => void

const TASK_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/
const TEST_TIMEOUT_MS = 30_000
const MODEL_LIST_TTL_MS = 5 * 60_000
const AI_GENERATION_IDLE_TIMEOUT_MS = 120_000
const MAX_ASSISTANT_ROUNDS = 8

/** Drops `<think>` blocks before a summary is cached; Markdown (and its code fences) stays */
function stripModelWrappingKeepMarkdown(text: string): string {
  return text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim()
}

function str(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || !value || value.length > max) {
    throw aiError('REQUEST_FAILED', `invalid ${field}`)
  }
  return value
}

function forgeTarget(value: unknown): ForgeRepoTarget {
  const t = value as Partial<ForgeRepoTarget> | null
  if (!t || typeof t !== 'object') throw aiError('REQUEST_FAILED', 'invalid target')
  for (const key of ['provider', 'host', 'owner', 'repo', 'fullPath'] as const) str(t[key], key, 500)
  return t as ForgeRepoTarget
}

function assistantMessages(value: unknown): AiAssistantMessage[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 200) {
    throw aiError('REQUEST_FAILED', 'invalid messages')
  }
  return value.filter(
    (m): m is AiAssistantMessage =>
      Boolean(m) &&
      (m.role === 'user' || m.role === 'assistant') &&
      typeof m.content === 'string'
  )
}

/** The renderer is trusted code, but IPC payloads are still checked before use */
function validateRequest(raw: unknown): AiTaskRequest {
  const r = raw as Partial<AiTaskRequest> | null
  if (!r || typeof r !== 'object' || !AI_TASK_FEATURES.includes(r.feature as AiTaskRequest['feature'])) {
    throw aiError('REQUEST_FAILED', 'invalid request')
  }
  str(r.repoPath, 'repoPath', 4096)
  const req = r as AiTaskRequest
  switch (req.feature) {
    case 'ciAnalysis':
      forgeTarget(req.target)
      str(req.runId, 'runId', 200)
      str(req.jobId, 'jobId', 200)
      break
    case 'itemSummary':
      forgeTarget(req.target)
      if (req.kind !== 'pr' && req.kind !== 'issue') throw aiError('REQUEST_FAILED', 'invalid kind')
      if (!Number.isInteger(req.number) || req.number <= 0) throw aiError('REQUEST_FAILED', 'invalid number')
      str(req.updatedAt, 'updatedAt', 100)
      if (!Number.isInteger(req.commentsCount)) throw aiError('REQUEST_FAILED', 'invalid commentsCount')
      break
    case 'terminalExplain':
      str(req.shell, 'shell', 200)
      str(req.output, 'output', 200_000)
      break
    case 'terminalCommand':
      str(req.shell, 'shell', 200)
      str(req.prompt, 'prompt', 2000)
      break
    case 'assistant':
      req.messages = assistantMessages(req.messages)
      if (req.selection !== undefined) {
        const selection = req.selection
        if (!selection || typeof selection !== 'object') {
          throw aiError('REQUEST_FAILED', 'invalid model selection')
        }
        str(selection.providerId, 'providerId', 128)
        str(selection.model, 'model', 500)
        if (selection.reasoningEffort != null) str(selection.reasoningEffort, 'reasoningEffort', 32)
      }
      break
    default:
      break
  }
  return req
}

function aiError(code: string, detail = ''): Error {
  return new Error(`AI_ERROR:${code}:${detail}`)
}

/** Maps SDK / network failures (all three SDKs expose an HTTP `status`) to a friendly error */
function toFriendlyAiError(err: unknown): FriendlyGitError {
  const message = err instanceof Error ? err.message : String(err)
  if (message.startsWith('AI_ERROR:')) return classifyGitError(message)
  const status = (err as { status?: unknown } | null)?.status
  const code =
    status === 401 || status === 403
      ? 'AUTH'
      : status === 404
        ? 'NOT_FOUND'
        : status === 429
          ? 'RATE_LIMIT'
          : 'REQUEST_FAILED'
  return classifyGitError(`AI_ERROR:${code}:${message}`)
}

export class AiService {
  private readonly tasks = new Map<string, AbortController>()
  private readonly modelLists = new Map<
    string,
    { endpoint: string; expiresAt: number; models: Promise<AiModelInfo[]> }
  >()
  private readonly listeners = new Set<AiEventListener>()
  private readonly summaries = new AiSummaryCache()

  constructor(
    private readonly git: GitService,
    private readonly forge: ForgeService,
    private readonly settings: SettingsStore,
    readonly secrets: AiSecretStore,
    readonly chats: AiChatStore
  ) {}

  subscribe(listener: AiEventListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit(event: AiTaskEvent): void {
    for (const listener of this.listeners) listener(event)
  }

  private resolveProvider(
    providerId: string | null | undefined,
    options: { requireModel?: boolean } = {}
  ): {
    config: AiProviderConfig
    apiKey: string | null
  } {
    const { providers } = this.settings.get().ai
    const config = providers.find((p) => p.id === providerId)
    if (!config) throw aiError('NO_PROVIDER')
    if (options.requireModel !== false && !config.model.trim()) {
      throw aiError('NO_MODEL', config.name)
    }
    if (config.kind === 'openai-compatible' && !config.baseUrl.trim()) {
      throw aiError('NO_BASE_URL', config.name)
    }
    const apiKey = this.secrets.get(config.id)
    if (!apiKey && aiProviderNeedsKey(config.kind)) throw aiError('NO_API_KEY', config.name)
    return { config, apiKey }
  }

  private providerForFeature(feature: AiFeature): string | null {
    const ai = this.settings.get().ai
    return ai.featureProviders[feature] || ai.defaultProviderId
  }

  setApiKey(providerId: string, apiKey: string): void {
    this.secrets.set(providerId, apiKey)
    this.modelLists.delete(providerId)
  }

  private getModelList(
    config: AiProviderConfig,
    apiKey: string | null,
    refresh = false
  ): Promise<AiModelInfo[]> {
    const endpoint = `${config.kind}:${config.baseUrl}`
    const cached = this.modelLists.get(config.id)
    if (
      cached?.endpoint === endpoint &&
      (cached.expiresAt === Infinity || (!refresh && cached.expiresAt > Date.now()))
    ) {
      return cached.models
    }
    const models = withProgressTimeout(TEST_TIMEOUT_MS, aiError('TIMEOUT'), (signal) =>
      listAiModels(config, apiKey, signal)
    )
    const entry = { endpoint, models, expiresAt: Infinity }
    this.modelLists.set(config.id, entry)
    void models.then(
      () => {
        entry.expiresAt = Date.now() + MODEL_LIST_TTL_MS
      },
      () => {
        if (this.modelLists.get(config.id) === entry) this.modelLists.delete(config.id)
      }
    )
    return models
  }

  private async resolveRequestModel(
    config: AiProviderConfig,
    apiKey: string | null,
    selection?: AiAssistantSelection,
    needsTools = false
  ): Promise<AiRuntimeProvider> {
    const model = (selection?.model ?? config.model).trim()
    if (!model) throw aiError('NO_MODEL', config.name)
    const changedModel = model !== config.model.trim()
    const reasoningEffort =
      selection?.reasoningEffort === null
        ? undefined
        : (selection?.reasoningEffort ?? (changedModel ? undefined : config.reasoningEffort))

    let info: AiModelInfo | undefined
    if (config.kind === 'openai-compatible' || changedModel || reasoningEffort) {
      try {
        info = (await this.getModelList(config, apiKey)).find((candidate) => candidate.id === model)
      } catch (err) {
        // A saved, manually entered model can still run with service defaults when listing is unsupported.
        if (changedModel || reasoningEffort) throw err
      }
    }
    if ((changedModel && !info) || (needsTools && info?.toolCalling === false)) {
      throw aiError('MODEL_UNAVAILABLE', model)
    }
    if (reasoningEffort && !info?.reasoningLevels?.includes(reasoningEffort)) {
      throw aiError('REASONING_UNAVAILABLE', reasoningEffort)
    }
    return {
      ...config,
      model,
      reasoningEffort,
      nativeTransport: info?.nativeTransport,
      adaptiveThinking: info?.adaptiveThinking
    }
  }

  /**
   * Validates the request and builds its prompt, then streams the answer as `AiTaskEvent`s.
   * The renderer picks `taskId` so it can match events that arrive before this call resolves.
   */
  async start(taskId: string, rawRequest: unknown): Promise<void> {
    if (!TASK_ID_PATTERN.test(taskId) || this.tasks.has(taskId)) {
      throw aiError('REQUEST_FAILED', 'invalid task id')
    }
    const request = validateRequest(rawRequest)
    const ai = this.settings.get().ai
    if (!ai.enabled) throw aiError('DISABLED')
    const repoKey = aiRepoKey(request.repoPath)
    if (ai.disabledRepos.includes(repoKey)) throw aiError('REPO_DISABLED')

    const selection = request.feature === 'assistant' ? request.selection : undefined
    const { config, apiKey } = this.resolveProvider(
      selection?.providerId ?? this.providerForFeature(aiFeatureOfTask(request.feature)),
      { requireModel: !selection }
    )
    const redact = ai.redactSecrets

    // Claimed before any await so a duplicate id is refused; context building can take seconds
    const controller = new AbortController()
    this.tasks.set(taskId, controller)
    try {
      if (request.feature === 'itemSummary' && !request.refresh) {
        const cached = this.summaries.get(request)
        if (cached) {
          this.tasks.delete(taskId)
          this.emit({ taskId, kind: 'delta', text: cached })
          this.emit({ taskId, kind: 'done', cached: true })
          return
        }
      }

      const model = await this.resolveRequestModel(
        config, apiKey, selection, request.feature === 'assistant'
      )
      controller.signal.throwIfAborted()
      if (request.feature === 'assistant') {
        void this.runAssistant(taskId, model, apiKey, request, redact, controller)
        return
      }

      const tokens = this.settings.get().forgeTokens
      let chat: AiChatRequest
      let onComplete: ((text: string) => void) | undefined
      switch (request.feature) {
        case 'commitMessage':
          chat = await buildCommitMessageChat(this.git, request, {
            redact,
            extraInstructions: ai.commitPrompts[repoKey] ?? ''
          })
          break
        case 'ciAnalysis':
          chat = await buildCiAnalysisChat(this.git, this.forge, tokens, request, { redact })
          break
        case 'itemSummary':
          chat = await buildItemSummaryChat(this.forge, tokens, request, { redact })
          onComplete = (text) => this.summaries.set(request, text)
          break
        case 'terminalExplain':
          chat = buildTerminalExplainChat(request, { redact })
          break
        case 'terminalCommand':
          chat = buildTerminalCommandChat(request)
          break
      }
      void this.run(taskId, model, apiKey, chat, controller, onComplete)
    } catch (err) {
      this.tasks.delete(taskId)
      throw err
    }
  }

  private async run(
    taskId: string,
    config: AiRuntimeProvider,
    apiKey: string | null,
    chat: AiChatRequest,
    controller: AbortController,
    onComplete?: (text: string) => void
  ): Promise<void> {
    try {
      const full = await withProgressTimeout(
        AI_GENERATION_IDLE_TIMEOUT_MS,
        aiError('TIMEOUT'),
        async (timeoutSignal, reportProgress) => {
          const signal = AbortSignal.any([controller.signal, timeoutSignal])
          let output = ''
          const stream = getAiStream(config)(config, apiKey, chat, signal, reportProgress)
          for await (const text of stream) {
            if (signal.aborted) break
            output += text
            this.emit({ taskId, kind: 'delta', text })
          }
          return output
        }
      )
      if (!full && !controller.signal.aborted) throw aiError('EMPTY')
      if (!controller.signal.aborted) onComplete?.(stripModelWrappingKeepMarkdown(full))
      this.emit({ taskId, kind: 'done' })
    } catch (err) {
      // A cancel is the user's own action, not a failure
      if (controller.signal.aborted) this.emit({ taskId, kind: 'done' })
      else this.emit({ taskId, kind: 'error', error: toFriendlyAiError(err) })
    } finally {
      this.tasks.delete(taskId)
    }
  }

  /**
   * Tool loop: read-only git tools run automatically; `propose_plan` only hands a validated plan to
   * the renderer, which runs nothing until the user confirms each step.
   */
  private async runAssistant(
    taskId: string,
    config: AiRuntimeProvider,
    apiKey: string | null,
    request: AiAssistantRequest,
    redact: boolean,
    controller: AbortController
  ): Promise<void> {
    const signal = controller.signal
    try {
      const history = toChatHistory(request.messages)
      if (history.length === 0 || history[history.length - 1].role !== 'user') {
        throw aiError('REQUEST_FAILED', 'empty conversation')
      }
      const session = createToolSession(config, apiKey, {
        system: buildAssistantSystem(request.repoPath, request.locale),
        messages: history,
        tools: ASSISTANT_TOOLS,
        maxTokens: 4096
      })
      let produced = false
      for (let round = 0; round < MAX_ASSISTANT_ROUNDS && !signal.aborted; round++) {
        const calls = await withProgressTimeout(
          AI_GENERATION_IDLE_TIMEOUT_MS,
          aiError('TIMEOUT'),
          (timeoutSignal, reportProgress) => {
            const requestSignal = AbortSignal.any([signal, timeoutSignal])
            return session.next(
              requestSignal,
              (text) => {
                if (requestSignal.aborted) return
                produced = true
                this.emit({ taskId, kind: 'delta', text })
              },
              reportProgress
            )
          }
        )
        if (calls.length === 0 || signal.aborted) break

        const results: AiToolResult[] = []
        let planShown = false
        for (const call of calls) {
          if (call.name === PROPOSE_PLAN_TOOL) {
            if (planShown) {
              results.push({ id: call.id, name: call.name, output: 'Only one plan per answer.', isError: true })
              continue
            }
            try {
              const plan = parsePlan(call.input)
              planShown = true
              produced = true
              this.emit({ taskId, kind: 'plan', plan })
              results.push({
                id: call.id,
                name: call.name,
                output: 'The plan is shown to the user, who will review and confirm it. Do not call more tools.'
              })
            } catch (err) {
              results.push({
                id: call.id,
                name: call.name,
                output: `Invalid plan: ${err instanceof Error ? err.message : String(err)}. Fix it and call ${PROPOSE_PLAN_TOOL} again.`,
                isError: true
              })
            }
            continue
          }
          const label = readToolLabel(call.name)
          if (!label) {
            results.push({ id: call.id, name: call.name, output: `Unknown tool ${call.name}`, isError: true })
            continue
          }
          this.emit({ taskId, kind: 'tool', label })
          try {
            const output = await runReadTool(this.git, request.repoPath, call.name, call.input, redact)
            results.push({ id: call.id, name: call.name, output: output || '(no output)' })
          } catch (err) {
            results.push({
              id: call.id,
              name: call.name,
              output: err instanceof Error ? err.message : String(err),
              isError: true
            })
          }
        }
        // A plan ends the answer: the next turn starts from the user's decision
        if (planShown) break
        session.addToolResults(results)
      }
      if (!produced && !signal.aborted) throw aiError('EMPTY')
      this.emit({ taskId, kind: 'done' })
    } catch (err) {
      if (signal.aborted) this.emit({ taskId, kind: 'done' })
      else this.emit({ taskId, kind: 'error', error: toFriendlyAiError(err) })
    } finally {
      this.tasks.delete(taskId)
    }
  }

  cancel(taskId: string): void {
    this.tasks.get(taskId)?.abort()
  }

  /** Models offered by the provider's model-list endpoint, using its saved settings and key */
  async listModels(providerId: string, refresh = true): Promise<AiModelInfo[]> {
    const { config, apiKey } = this.resolveProvider(providerId, { requireModel: false })
    try {
      return await this.getModelList(config, apiKey, refresh)
    } catch (err) {
      throw new Error(toFriendlyAiError(err).rawMessage)
    }
  }

  /** Sends a tiny prompt with the stored key; resolves with the model's (trimmed) reply */
  async testProvider(providerId: string): Promise<string> {
    const { config, apiKey } = this.resolveProvider(providerId)
    try {
      const model = await this.resolveRequestModel(config, apiKey)
      const reply = await withProgressTimeout(TEST_TIMEOUT_MS, aiError('TIMEOUT'), async (signal) => {
        let output = ''
        for await (const text of getAiStream(model)(
          model,
          apiKey,
          {
            system: 'You are a connectivity check.',
            messages: [{ role: 'user', content: 'Reply with the single word: OK' }],
            maxTokens: model.reasoningEffort || model.nativeTransport === 'responses' ? 2048 : 256
          },
          signal
        )) {
          if (signal.aborted) break
          output += text
        }
        return output
      })
      return reply.trim().slice(0, 200)
    } catch (err) {
      const friendly = toFriendlyAiError(err)
      throw new Error(friendly.rawMessage)
    }
  }
}
