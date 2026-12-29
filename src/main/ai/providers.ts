import OpenAI from 'openai'
import Anthropic from '@anthropic-ai/sdk'
import { GoogleGenAI, type Part } from '@google/genai'
import {
  AI_PROVIDER_DEFAULT_BASE_URL,
  type AiModelInfo,
  type AiProviderConfig,
  type AiProviderKind
} from '@shared/ai-types'
import { responseEvents, responseEventHasProgress, throwOnResponseFailure } from './responses'
import { networkFetch } from '../network/proxy'

export interface AiRuntimeProvider extends AiProviderConfig {
  nativeTransport?: AiModelInfo['nativeTransport']
  adaptiveThinking?: boolean
  inputTokenLimit?: number
}

export interface AiChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface AiChatRequest {
  system: string
  messages: AiChatMessage[]
  maxTokens: number
}

/** Streams the model's text output as it arrives */
export type AiStreamFn = (
  config: AiRuntimeProvider,
  apiKey: string | null,
  request: AiChatRequest,
  signal: AbortSignal,
  reportProgress?: () => void
) => AsyncIterable<string>

type OpenAiDelta = OpenAI.ChatCompletionChunk['choices'][number]['delta'] & {
  reasoning?: string
  reasoning_content?: string
}

export function openAiDeltaHasProgress(delta: OpenAiDelta): boolean {
  return Boolean(
    delta.content ||
      delta.refusal ||
      delta.reasoning ||
      delta.reasoning_content ||
      delta.tool_calls?.some((call) => call.id || call.function?.name || call.function?.arguments)
  )
}

export function geminiPartHasProgress(part: Part): boolean {
  return Boolean(part.text || part.functionCall || part.thoughtSignature)
}

async function* streamOpenAi(
  config: AiProviderConfig,
  apiKey: string | null,
  request: AiChatRequest,
  signal: AbortSignal,
  reportProgress?: () => void
): AsyncIterable<string> {
  const client = new OpenAI({
    // The SDK refuses an empty key; Ollama ignores it
    apiKey: apiKey || 'ollama',
    baseURL: config.baseUrl || AI_PROVIDER_DEFAULT_BASE_URL[config.kind] || undefined,
    fetch: networkFetch
  })
  // OpenAI's own reasoning models reject `max_tokens`; most compatible servers only know `max_tokens`
  const tokenLimit =
    config.kind === 'openai'
      ? { max_completion_tokens: request.maxTokens }
      : { max_tokens: request.maxTokens }
  const stream = await client.chat.completions.create(
    {
      model: config.model,
      reasoning_effort: config.reasoningEffort as OpenAI.ChatCompletionCreateParamsStreaming['reasoning_effort'],
      stream: true,
      messages: [
        { role: 'system', content: request.system },
        ...request.messages.map((m) => ({ role: m.role, content: m.content }))
      ],
      ...tokenLimit
    },
    { signal }
  )
  for await (const chunk of stream) {
    const delta = chunk.choices[0]?.delta
    if (delta && openAiDeltaHasProgress(delta)) reportProgress?.()
    const text = delta?.content
    if (text) yield text
  }
}

async function* streamAnthropic(
  config: AiRuntimeProvider,
  apiKey: string | null,
  request: AiChatRequest,
  signal: AbortSignal,
  reportProgress?: () => void
): AsyncIterable<string> {
  const client = new Anthropic({ apiKey, baseURL: anthropicBaseUrl(config), fetch: networkFetch })
  const stream = await client.messages.create(
    {
      model: config.model,
      max_tokens: request.maxTokens,
      ...anthropicReasoning(config),
      system: request.system,
      messages: request.messages.map((m) => ({ role: m.role, content: m.content })),
      stream: true
    },
    { signal }
  )
  for await (const event of stream) {
    if (event.type === 'content_block_start' || event.type === 'content_block_delta') {
      reportProgress?.()
    }
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
      yield event.delta.text
    }
  }
}

export function anthropicBaseUrl(config: AiRuntimeProvider): string | undefined {
  return config.nativeTransport === 'messages'
    ? config.baseUrl.replace(/\/v1\/?$/, '')
    : config.baseUrl || undefined
}

export function anthropicReasoning(config: AiRuntimeProvider): Pick<
  Anthropic.MessageCreateParamsStreaming,
  'output_config' | 'thinking'
> {
  if (!config.reasoningEffort) return {}
  return {
    output_config: { effort: config.reasoningEffort as Anthropic.OutputConfig['effort'] },
    thinking: config.adaptiveThinking ? { type: 'adaptive' } : undefined
  }
}

async function* streamResponses(
  config: AiRuntimeProvider,
  apiKey: string | null,
  request: AiChatRequest,
  signal: AbortSignal,
  reportProgress?: () => void
): AsyncIterable<string> {
  const client = new OpenAI({ apiKey: apiKey ?? undefined, baseURL: config.baseUrl || undefined, fetch: networkFetch })
  const stream = await responseEvents(client, config, request, request.messages, signal)
  for await (const event of stream) {
    throwOnResponseFailure(event)
    if (responseEventHasProgress(event)) reportProgress?.()
    if (event.type === 'response.output_text.delta') yield event.delta
  }
}

async function* streamGemini(
  config: AiProviderConfig,
  apiKey: string | null,
  request: AiChatRequest,
  signal: AbortSignal,
  reportProgress?: () => void
): AsyncIterable<string> {
  const client = new GoogleGenAI({
    apiKey: apiKey ?? undefined,
    httpOptions: {
      ...(config.baseUrl ? { baseUrl: config.baseUrl } : {}),
      fetch: networkFetch
    }
  })
  const stream = await client.models.generateContentStream({
    model: config.model,
    contents: request.messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }]
    })),
    config: {
      systemInstruction: request.system,
      maxOutputTokens: request.maxTokens,
      abortSignal: signal
    }
  })
  for await (const chunk of stream) {
    if (chunk.candidates?.[0]?.content?.parts?.some(geminiPartHasProgress)) reportProgress?.()
    const text = chunk.text
    if (text) yield text
  }
}

/** Upper bound on listed models (some gateways return thousands) */
const MAX_LISTED_MODELS = 2000

async function collect<T>(items: AsyncIterable<T>, map: (item: T) => AiModelInfo | null) {
  const out: AiModelInfo[] = []
  for await (const item of items) {
    const info = map(item)
    if (info) out.push(info)
    if (out.length >= MAX_LISTED_MODELS) break
  }
  return out
}

interface CompatibleModel {
  id: string
  display_name?: string
  reasoning?: boolean
  reasoning_levels?: unknown
  supported_reasoning_levels?: unknown
  native_endpoints?: unknown
  tool_call?: boolean
  context_length?: unknown
  context_window?: unknown
  max_context_size?: unknown
  max_model_len?: unknown
  max_input_tokens?: unknown
  input_token_limit?: unknown
  top_provider?: { context_length?: unknown }
}

function positiveTokenLimit(value: unknown): number | undefined {
  const tokens = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  return typeof tokens === 'number' && Number.isSafeInteger(tokens) && tokens > 0 ? tokens : undefined
}

function compatibleInputLimit(model: CompatibleModel): number | undefined {
  const limits = [
    model.context_length,
    model.context_window,
    model.max_context_size,
    model.max_model_len,
    model.max_input_tokens,
    model.input_token_limit,
    model.top_provider?.context_length
  ].flatMap((value) => positiveTokenLimit(value) ?? [])
  return limits.length ? Math.min(...limits) : undefined
}

function ollamaNativeBaseUrl(baseUrl: string): string {
  const raw = (baseUrl || AI_PROVIDER_DEFAULT_BASE_URL.ollama).trim()
  return raw.replace(/\/+$/, '').replace(/\/v1$/i, '')
}

function parseOllamaShowContextLimit(data: unknown): number | undefined {
  if (!data || typeof data !== 'object') return undefined
  const record = data as { parameters?: unknown; model_info?: unknown }
  let numCtx: number | undefined
  if (typeof record.parameters === 'string') {
    const match = /^\s*num_ctx\s+(\d+)\s*$/m.exec(record.parameters)
    if (match) numCtx = positiveTokenLimit(match[1])
  }
  let nativeMax: number | undefined
  if (record.model_info && typeof record.model_info === 'object') {
    const values = Object.entries(record.model_info as Record<string, unknown>)
      .filter(([key]) => key.endsWith('.context_length'))
      .flatMap(([, value]) => positiveTokenLimit(value) ?? [])
    if (values.length) nativeMax = Math.min(...values)
  }
  if (numCtx !== undefined && nativeMax !== undefined) return Math.min(numCtx, nativeMax)
  return numCtx ?? nativeMax
}

export async function fetchOllamaContextLimit(
  config: AiProviderConfig,
  model: string,
  signal: AbortSignal
): Promise<number | undefined> {
  if (!model.trim()) return undefined
  try {
    const res = await networkFetch(`${ollamaNativeBaseUrl(config.baseUrl)}/api/show`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(2500)])
    })
    if (!res.ok) return undefined
    return parseOllamaShowContextLimit(await res.json())
  } catch {
    return undefined
  }
}

const MAX_OLLAMA_SHOW_MODELS = 24
const OLLAMA_SHOW_CONCURRENCY = 4

async function hydrateOllamaLimits(
  config: AiProviderConfig,
  models: AiModelInfo[],
  signal: AbortSignal
): Promise<AiModelInfo[]> {
  const configured = config.model.trim()
  const targets = models
    .filter((model) => model.inputTokenLimit === undefined)
    .sort((a, b) => Number(b.id === configured) - Number(a.id === configured))
    .slice(0, MAX_OLLAMA_SHOW_MODELS)
  if (!targets.length) return models
  const resolved = new Map<string, number>()
  for (let i = 0; i < targets.length && !signal.aborted; i += OLLAMA_SHOW_CONCURRENCY) {
    const batch = targets.slice(i, i + OLLAMA_SHOW_CONCURRENCY)
    await Promise.all(batch.map(async (model) => {
      const limit = await fetchOllamaContextLimit(config, model.id, signal)
      if (limit !== undefined) resolved.set(model.id, limit)
    }))
  }
  if (!resolved.size) return models
  return models.map((model) =>
    resolved.has(model.id) ? { ...model, inputTokenLimit: resolved.get(model.id) } : model
  )
}

function reasoningLevels(values: unknown[]): string[] {
  const levels = values.filter((value): value is string =>
    typeof value === 'string' && /^[a-z][a-z0-9_-]{0,31}$/i.test(value)
  )
  return [...new Set(levels)]
}

function compatibleModel(model: CompatibleModel): AiModelInfo | null {
  if (typeof model.id !== 'string' || !model.id) return null
  const levels = Array.isArray(model.supported_reasoning_levels)
    ? reasoningLevels(model.supported_reasoning_levels.map((level: unknown) =>
        level && typeof level === 'object' && 'effort' in level ? level.effort : level
      ))
    : []
  const endpoints: unknown[] = Array.isArray(model.native_endpoints) ? model.native_endpoints : []
  const apiNames = endpoints.flatMap((endpoint) =>
    typeof endpoint === 'string' ? [endpoint.replace(/^\/(?:v1\/)?/, '')] : []
  )
  let nativeTransport: AiModelInfo['nativeTransport']
  if (!apiNames.includes('chat/completions')) {
    if (apiNames.includes('responses')) nativeTransport = 'responses'
    else if (apiNames.includes('messages')) nativeTransport = 'messages'
  }
  return {
    id: model.id,
    label: typeof model.display_name === 'string' ? model.display_name : undefined,
    nativeTransport,
    inputTokenLimit: compatibleInputLimit(model),
    toolCalling: typeof model.tool_call === 'boolean' ? model.tool_call : undefined,
    reasoningLevels: model.reasoning === false
      ? []
      : levels.length > 0
        ? levels
        : reasoningLevels(Array.isArray(model.reasoning_levels) ? model.reasoning_levels : [])
  }
}

export async function listAiModels(
  config: AiProviderConfig,
  apiKey: string | null,
  signal: AbortSignal
): Promise<AiModelInfo[]> {
  let models: AiModelInfo[]
  if (config.kind === 'anthropic') {
    const client = new Anthropic({ apiKey, baseURL: config.baseUrl || undefined, fetch: networkFetch })
    models = await collect(client.models.list({ limit: 100 }, { signal }), (m) => {
      const effort = m.capabilities?.effort
      const levels = ['low', 'medium', 'high', 'xhigh', 'max'] as const
      return {
        id: m.id,
        label: m.display_name,
        inputTokenLimit: positiveTokenLimit(m.max_input_tokens),
        adaptiveThinking: m.capabilities?.thinking?.types?.adaptive?.supported,
        reasoningLevels: effort?.supported ? levels.filter((level) => effort[level]?.supported) : []
      }
    })
  } else if (config.kind === 'gemini') {
    const client = new GoogleGenAI({
      apiKey: apiKey ?? undefined,
      httpOptions: {
        ...(config.baseUrl ? { baseUrl: config.baseUrl } : {}),
        fetch: networkFetch
      }
    })
    const pager = await client.models.list({ config: { pageSize: 1000, abortSignal: signal } })
    models = await collect(pager, (m) => {
      // Embedding / image-only models cannot chat
      if (m.supportedActions && !m.supportedActions.includes('generateContent')) return null
      const id = (m.name ?? '').replace(/^models\//, '')
      return id ? { id, label: m.displayName, inputTokenLimit: positiveTokenLimit(m.inputTokenLimit) } : null
    })
  } else {
    const client = new OpenAI({
      apiKey: apiKey || 'ollama',
      baseURL: config.baseUrl || AI_PROVIDER_DEFAULT_BASE_URL[config.kind] || undefined,
      fetch: networkFetch
    })
    models = await collect(client.models.list({ signal }), compatibleModel)
  }
  const seen = new Set<string>()
  const unique = models
    .filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true)))
    .sort((a, b) => a.id.localeCompare(b.id))
  return config.kind === 'ollama' ? hydrateOllamaLimits(config, unique, signal) : unique
}

const PROVIDERS: Record<Exclude<AiProviderKind, 'acp'>, AiStreamFn> = {
  openai: streamOpenAi,
  'openai-compatible': streamOpenAi,
  ollama: streamOpenAi,
  anthropic: streamAnthropic,
  gemini: streamGemini
}

export function getAiStream(config: AiRuntimeProvider): AiStreamFn {
  if (config.kind === 'acp') throw new Error('AI_ERROR:ACP_ASSISTANT_ONLY:')
  if (config.nativeTransport === 'responses') return streamResponses
  if (config.nativeTransport === 'messages') return streamAnthropic
  return PROVIDERS[config.kind]
}
