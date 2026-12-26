import OpenAI from 'openai'
import Anthropic from '@anthropic-ai/sdk'
import { GoogleGenAI, type Part } from '@google/genai'
import {
  AI_PROVIDER_DEFAULT_BASE_URL,
  type AiModelInfo,
  type AiProviderConfig,
  type AiProviderKind
} from '@shared/ai-types'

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
  config: AiProviderConfig,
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
    baseURL: config.baseUrl || AI_PROVIDER_DEFAULT_BASE_URL[config.kind] || undefined
  })
  // OpenAI's own reasoning models reject `max_tokens`; most compatible servers only know `max_tokens`
  const tokenLimit =
    config.kind === 'openai'
      ? { max_completion_tokens: request.maxTokens }
      : { max_tokens: request.maxTokens }
  const stream = await client.chat.completions.create(
    {
      model: config.model,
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
  config: AiProviderConfig,
  apiKey: string | null,
  request: AiChatRequest,
  signal: AbortSignal,
  reportProgress?: () => void
): AsyncIterable<string> {
  const client = new Anthropic({ apiKey, baseURL: config.baseUrl || undefined })
  const stream = await client.messages.create(
    {
      model: config.model,
      max_tokens: request.maxTokens,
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

async function* streamGemini(
  config: AiProviderConfig,
  apiKey: string | null,
  request: AiChatRequest,
  signal: AbortSignal,
  reportProgress?: () => void
): AsyncIterable<string> {
  const client = new GoogleGenAI({
    apiKey: apiKey ?? undefined,
    httpOptions: config.baseUrl ? { baseUrl: config.baseUrl } : undefined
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

export async function listAiModels(
  config: AiProviderConfig,
  apiKey: string | null,
  signal: AbortSignal
): Promise<AiModelInfo[]> {
  let models: AiModelInfo[]
  if (config.kind === 'anthropic') {
    const client = new Anthropic({ apiKey, baseURL: config.baseUrl || undefined })
    models = await collect(client.models.list({ limit: 100 }, { signal }), (m) => ({
      id: m.id,
      label: m.display_name
    }))
  } else if (config.kind === 'gemini') {
    const client = new GoogleGenAI({
      apiKey: apiKey ?? undefined,
      httpOptions: config.baseUrl ? { baseUrl: config.baseUrl } : undefined
    })
    const pager = await client.models.list({ config: { pageSize: 1000, abortSignal: signal } })
    models = await collect(pager, (m) => {
      // Embedding / image-only models cannot chat
      if (m.supportedActions && !m.supportedActions.includes('generateContent')) return null
      const id = (m.name ?? '').replace(/^models\//, '')
      return id ? { id, label: m.displayName } : null
    })
  } else {
    const client = new OpenAI({
      apiKey: apiKey || 'ollama',
      baseURL: config.baseUrl || AI_PROVIDER_DEFAULT_BASE_URL[config.kind] || undefined
    })
    models = await collect(client.models.list({ signal }), (m) => (m.id ? { id: m.id } : null))
  }
  const seen = new Set<string>()
  return models
    .filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true)))
    .sort((a, b) => a.id.localeCompare(b.id))
}

const PROVIDERS: Record<AiProviderKind, AiStreamFn> = {
  openai: streamOpenAi,
  'openai-compatible': streamOpenAi,
  ollama: streamOpenAi,
  anthropic: streamAnthropic,
  gemini: streamGemini
}

export function getAiStream(kind: AiProviderKind): AiStreamFn {
  return PROVIDERS[kind]
}
