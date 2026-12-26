import { classifyGitError, type FriendlyGitError } from '@shared/error-codes'
import {
  aiProviderNeedsKey,
  aiRepoKey,
  type AiFeature,
  type AiModelInfo,
  type AiProviderConfig,
  type AiTaskEvent,
  type AiTaskRequest
} from '@shared/ai-types'
import type { GitService } from '../git/service'
import type { SettingsStore } from '../store/settings'
import { buildCommitMessageChat } from './commit-message'
import { getAiStream, listAiModels, type AiChatRequest } from './providers'
import type { AiSecretStore } from './secrets'

type AiEventListener = (event: AiTaskEvent) => void

const TASK_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/
const TEST_TIMEOUT_MS = 30_000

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
  private readonly listeners = new Set<AiEventListener>()

  constructor(
    private readonly git: GitService,
    private readonly settings: SettingsStore,
    readonly secrets: AiSecretStore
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

  /**
   * Validates the request and builds its prompt, then streams the answer as `AiTaskEvent`s.
   * The renderer picks `taskId` so it can match events that arrive before this call resolves.
   */
  async start(taskId: string, request: AiTaskRequest): Promise<void> {
    if (!TASK_ID_PATTERN.test(taskId) || this.tasks.has(taskId)) {
      throw aiError('REQUEST_FAILED', 'invalid task id')
    }
    const ai = this.settings.get().ai
    if (!ai.enabled) throw aiError('DISABLED')
    const repoKey = aiRepoKey(request.repoPath)
    if (ai.disabledRepos.includes(repoKey)) throw aiError('REPO_DISABLED')

    const { config, apiKey } = this.resolveProvider(this.providerForFeature(request.feature))
    const chat = await buildCommitMessageChat(this.git, request, {
      redact: ai.redactSecrets,
      extraInstructions: ai.commitPrompts[repoKey] ?? ''
    })

    const controller = new AbortController()
    this.tasks.set(taskId, controller)
    void this.run(taskId, config, apiKey, chat, controller)
  }

  private async run(
    taskId: string,
    config: AiProviderConfig,
    apiKey: string | null,
    chat: AiChatRequest,
    controller: AbortController
  ): Promise<void> {
    try {
      let produced = false
      for await (const text of getAiStream(config.kind)(config, apiKey, chat, controller.signal)) {
        if (controller.signal.aborted) break
        produced = true
        this.emit({ taskId, kind: 'delta', text })
      }
      if (!produced && !controller.signal.aborted) throw aiError('EMPTY')
      this.emit({ taskId, kind: 'done' })
    } catch (err) {
      // A cancel is the user's own action, not a failure
      if (controller.signal.aborted) this.emit({ taskId, kind: 'done' })
      else this.emit({ taskId, kind: 'error', error: toFriendlyAiError(err) })
    } finally {
      this.tasks.delete(taskId)
    }
  }

  cancel(taskId: string): void {
    this.tasks.get(taskId)?.abort()
  }

  /** Models offered by the provider's model-list endpoint, using its saved settings and key */
  async listModels(providerId: string): Promise<AiModelInfo[]> {
    const { config, apiKey } = this.resolveProvider(providerId, { requireModel: false })
    try {
      return await listAiModels(config, apiKey, AbortSignal.timeout(TEST_TIMEOUT_MS))
    } catch (err) {
      throw new Error(toFriendlyAiError(err).rawMessage)
    }
  }

  /** Sends a tiny prompt with the stored key; resolves with the model's (trimmed) reply */
  async testProvider(providerId: string): Promise<string> {
    const { config, apiKey } = this.resolveProvider(providerId)
    const signal = AbortSignal.timeout(TEST_TIMEOUT_MS)
    let reply = ''
    try {
      for await (const text of getAiStream(config.kind)(
        config,
        apiKey,
        {
          system: 'You are a connectivity check.',
          messages: [{ role: 'user', content: 'Reply with the single word: OK' }],
          maxTokens: 256
        },
        signal
      )) {
        reply += text
      }
    } catch (err) {
      const friendly = toFriendlyAiError(err)
      throw new Error(friendly.rawMessage)
    }
    return reply.trim().slice(0, 200)
  }
}
