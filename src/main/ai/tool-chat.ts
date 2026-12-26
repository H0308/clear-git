import OpenAI from 'openai'
import Anthropic from '@anthropic-ai/sdk'
import { GoogleGenAI, type Content, type Part } from '@google/genai'
import { AI_PROVIDER_DEFAULT_BASE_URL, type AiProviderConfig } from '@shared/ai-types'
import { geminiPartHasProgress, openAiDeltaHasProgress, type AiChatMessage } from './providers'

export interface AiToolDef {
  name: string
  description: string
  /** JSON Schema of the arguments object */
  parameters: Record<string, unknown>
}

export interface AiToolCall {
  id: string
  name: string
  input: Record<string, unknown>
}

export interface AiToolResult {
  id: string
  name: string
  output: string
  isError?: boolean
}

export interface AiToolChatRequest {
  system: string
  messages: AiChatMessage[]
  tools: AiToolDef[]
  maxTokens: number
}

/**
 * One multi-turn tool conversation. Each provider keeps its own native message list, so details a
 * provider needs back verbatim (Gemini thought signatures, Anthropic block ids) survive the loop.
 */
export interface AiToolSession {
  /** Streams the model's text; resolves with the tools it asked for (empty = final answer) */
  next(
    signal: AbortSignal,
    onText: (text: string) => void,
    reportProgress: () => void
  ): Promise<AiToolCall[]>
  addToolResults(results: AiToolResult[]): void
}

function parseArgs(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {}
  try {
    const value = JSON.parse(raw) as unknown
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

function openAiSession(
  config: AiProviderConfig,
  apiKey: string | null,
  request: AiToolChatRequest
): AiToolSession {
  const client = new OpenAI({
    apiKey: apiKey || 'ollama',
    baseURL: config.baseUrl || AI_PROVIDER_DEFAULT_BASE_URL[config.kind] || undefined
  })
  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: 'system', content: request.system },
    ...request.messages.map((m) => ({ role: m.role, content: m.content }))
  ]
  const tools: OpenAI.Chat.Completions.ChatCompletionTool[] = request.tools.map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.parameters }
  }))
  const tokenLimit =
    config.kind === 'openai'
      ? { max_completion_tokens: request.maxTokens }
      : { max_tokens: request.maxTokens }

  return {
    async next(signal, onText, reportProgress) {
      const stream = await client.chat.completions.create(
        { model: config.model, stream: true, messages, tools, ...tokenLimit },
        { signal }
      )
      let text = ''
      // Tool call fragments arrive keyed by index: id and name first, then argument chunks
      const partial = new Map<number, { id: string; name: string; args: string }>()
      for await (const chunk of stream) {
        const delta = chunk.choices[0]?.delta
        if (!delta) continue
        if (openAiDeltaHasProgress(delta)) reportProgress()
        if (delta.content) {
          text += delta.content
          onText(delta.content)
        }
        for (const tc of delta.tool_calls ?? []) {
          // Some compatible servers send each complete call in one chunk without an index
          const index = typeof tc.index === 'number' ? tc.index : partial.size
          const cur = partial.get(index) ?? { id: '', name: '', args: '' }
          if (tc.id) cur.id = tc.id
          if (tc.function?.name) cur.name += tc.function.name
          if (tc.function?.arguments) cur.args += tc.function.arguments
          partial.set(index, cur)
        }
      }
      const calls = [...partial.entries()]
        .sort(([a], [b]) => a - b)
        .map(([index, c]) => ({ ...c, id: c.id || `call_${index}` }))
        .filter((c) => c.name)
      messages.push({
        role: 'assistant',
        content: text,
        ...(calls.length > 0
          ? {
              tool_calls: calls.map((c) => ({
                id: c.id,
                type: 'function' as const,
                function: { name: c.name, arguments: c.args || '{}' }
              }))
            }
          : {})
      })
      return calls.map((c) => ({ id: c.id, name: c.name, input: parseArgs(c.args) }))
    },
    addToolResults(results) {
      for (const r of results) {
        messages.push({ role: 'tool', tool_call_id: r.id, content: r.output })
      }
    }
  }
}

function anthropicSession(
  config: AiProviderConfig,
  apiKey: string | null,
  request: AiToolChatRequest
): AiToolSession {
  const client = new Anthropic({ apiKey, baseURL: config.baseUrl || undefined })
  const messages: Anthropic.MessageParam[] = request.messages.map((m) => ({
    role: m.role,
    content: m.content
  }))
  const tools: Anthropic.Tool[] = request.tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters as Anthropic.Tool.InputSchema
  }))

  return {
    async next(signal, onText, reportProgress) {
      const stream = await client.messages.create(
        {
          model: config.model,
          max_tokens: request.maxTokens,
          system: request.system,
          messages,
          tools,
          stream: true
        },
        { signal }
      )
      const blocks: Array<
        { type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; json: string }
      > = []
      for await (const event of stream) {
        if (event.type === 'content_block_start' || event.type === 'content_block_delta') {
          reportProgress()
        }
        if (event.type === 'content_block_start') {
          const block = event.content_block
          if (block.type === 'text') blocks[event.index] = { type: 'text', text: block.text }
          else if (block.type === 'tool_use') {
            blocks[event.index] = { type: 'tool_use', id: block.id, name: block.name, json: '' }
          }
        } else if (event.type === 'content_block_delta') {
          const block = blocks[event.index]
          if (event.delta.type === 'text_delta' && block?.type === 'text') {
            block.text += event.delta.text
            onText(event.delta.text)
          } else if (event.delta.type === 'input_json_delta' && block?.type === 'tool_use') {
            block.json += event.delta.partial_json
          }
        }
      }
      const content: Anthropic.ContentBlockParam[] = []
      const calls: AiToolCall[] = []
      for (const block of blocks) {
        if (!block) continue
        if (block.type === 'text') {
          // The API rejects empty text blocks in history
          if (block.text) content.push({ type: 'text', text: block.text })
        } else {
          const input = parseArgs(block.json)
          content.push({ type: 'tool_use', id: block.id, name: block.name, input })
          calls.push({ id: block.id, name: block.name, input })
        }
      }
      messages.push({ role: 'assistant', content: content.length > 0 ? content : '(no output)' })
      return calls
    },
    addToolResults(results) {
      messages.push({
        role: 'user',
        content: results.map((r) => ({
          type: 'tool_result' as const,
          tool_use_id: r.id,
          content: r.output,
          is_error: r.isError || undefined
        }))
      })
    }
  }
}

function geminiSession(
  config: AiProviderConfig,
  apiKey: string | null,
  request: AiToolChatRequest
): AiToolSession {
  const client = new GoogleGenAI({
    apiKey: apiKey ?? undefined,
    httpOptions: config.baseUrl ? { baseUrl: config.baseUrl } : undefined
  })
  const contents: Content[] = request.messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }]
  }))
  const functionDeclarations = request.tools.map((t) => ({
    name: t.name,
    description: t.description,
    parametersJsonSchema: t.parameters
  }))
  /** Our call id -> the id Gemini gave the call (newer models set one; it must be echoed back) */
  const nativeIds = new Map<string, string | undefined>()
  let callSeq = 0

  return {
    async next(signal, onText, reportProgress) {
      const stream = await client.models.generateContentStream({
        model: config.model,
        contents,
        config: {
          systemInstruction: request.system,
          maxOutputTokens: request.maxTokens,
          abortSignal: signal,
          tools: [{ functionDeclarations }]
        }
      })
      // Parts are kept as returned (thought signatures included): Gemini requires them back
      const parts: Part[] = []
      for await (const chunk of stream) {
        const chunkParts = chunk.candidates?.[0]?.content?.parts ?? []
        if (chunkParts.some(geminiPartHasProgress)) reportProgress()
        for (const part of chunkParts) {
          parts.push(part)
          if (part.text && !part.thought) onText(part.text)
        }
      }
      contents.push({ role: 'model', parts: parts.length > 0 ? parts : [{ text: '' }] })
      const calls: AiToolCall[] = []
      for (const part of parts) {
        const fc = part.functionCall
        if (!fc?.name) continue
        const id = `gemini_${++callSeq}`
        nativeIds.set(id, fc.id)
        calls.push({ id, name: fc.name, input: (fc.args as Record<string, unknown>) ?? {} })
      }
      return calls
    },
    addToolResults(results) {
      contents.push({
        role: 'user',
        parts: results.map((r) => ({
          functionResponse: {
            id: nativeIds.get(r.id),
            name: r.name,
            response: r.isError ? { error: r.output } : { output: r.output }
          }
        }))
      })
    }
  }
}

export function createToolSession(
  config: AiProviderConfig,
  apiKey: string | null,
  request: AiToolChatRequest
): AiToolSession {
  if (config.kind === 'anthropic') return anthropicSession(config, apiKey, request)
  if (config.kind === 'gemini') return geminiSession(config, apiKey, request)
  return openAiSession(config, apiKey, request)
}
