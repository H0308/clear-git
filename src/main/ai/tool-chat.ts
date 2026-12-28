import OpenAI from 'openai'
import { toResponseInputItems } from 'openai/lib/responses/ResponseInputItems'
import Anthropic from '@anthropic-ai/sdk'
import { FunctionCallingConfigMode, GoogleGenAI, type Content, type Part } from '@google/genai'
import { AI_PROVIDER_DEFAULT_BASE_URL, type AiProviderConfig } from '@shared/ai-types'
import {
  anthropicBaseUrl,
  anthropicReasoning,
  geminiPartHasProgress,
  openAiDeltaHasProgress,
  type AiChatMessage,
  type AiRuntimeProvider
} from './providers'
import { responseEvents, responseEventHasProgress, throwOnResponseFailure } from './responses'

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

export interface AiToolNextOptions {
  disableTools?: boolean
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
    reportProgress: () => void,
    options?: AiToolNextOptions
  ): Promise<AiToolCall[]>
  addToolResults(results: AiToolResult[]): void
  addUserMessage(text: string): void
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
    async next(signal, onText, reportProgress, options) {
      const stream = await client.chat.completions.create(
        {
          model: config.model,
          reasoning_effort: config.reasoningEffort as OpenAI.ChatCompletionCreateParamsStreaming['reasoning_effort'],
          stream: true,
          messages,
          tools,
          ...(options?.disableTools ? { tool_choice: 'none' as const } : {}),
          ...tokenLimit
        },
        { signal }
      )
      let text = ''
      // Tool call fragments arrive keyed by index: id and name first, then argument chunks
      const partial = new Map<number, { id: string; name: string; args: string }>()
      for await (const chunk of stream) {
        const delta = chunk.choices[0]?.delta
        if (!delta) continue
        if (delta.role || openAiDeltaHasProgress(delta)) reportProgress()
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
    },
    addUserMessage(text) {
      messages.push({ role: 'user', content: text })
    }
  }
}

function responsesSession(
  config: AiRuntimeProvider,
  apiKey: string | null,
  request: AiToolChatRequest
): AiToolSession {
  const client = new OpenAI({ apiKey: apiKey ?? undefined, baseURL: config.baseUrl || undefined })
  const input: OpenAI.Responses.ResponseInput = request.messages.map((message) => ({ ...message }))
  const tools: OpenAI.Responses.FunctionTool[] = request.tools.map((tool) => ({
    type: 'function',
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    strict: false
  }))
  return {
    async next(signal, onText, reportProgress, options) {
      const stream = await responseEvents(
        client,
        config,
        request,
        input,
        signal,
        tools,
        options?.disableTools ? 'none' : undefined
      )
      let completed: OpenAI.Responses.Response | undefined
      for await (const event of stream) {
        throwOnResponseFailure(event)
        if (responseEventHasProgress(event)) reportProgress()
        if (event.type === 'response.output_text.delta' || event.type === 'response.refusal.delta') {
          onText(event.delta)
        }
        if (event.type === 'response.completed') completed = event.response
      }
      signal.throwIfAborted()
      if (!completed) throw new Error('The model stream ended before completing the response')

      input.push(...toResponseInputItems(completed.output))
      const calls: AiToolCall[] = []
      for (const item of completed.output) {
        if (item.type === 'function_call') {
          calls.push({ id: item.call_id, name: item.name, input: parseArgs(item.arguments) })
        }
      }
      return calls
    },
    addToolResults(results) {
      for (const result of results) {
        input.push({ type: 'function_call_output', call_id: result.id, output: result.output })
      }
    },
    addUserMessage(text) {
      input.push({ role: 'user', content: text })
    }
  }
}

function anthropicSession(
  config: AiRuntimeProvider,
  apiKey: string | null,
  request: AiToolChatRequest
): AiToolSession {
  const client = new Anthropic({ apiKey, baseURL: anthropicBaseUrl(config) })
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
    async next(signal, onText, reportProgress, options) {
      const stream = client.messages.stream(
        {
          model: config.model,
          max_tokens: request.maxTokens,
          ...anthropicReasoning(config),
          system: request.system,
          messages,
          tools,
          ...(options?.disableTools ? { tool_choice: { type: 'none' as const } } : {})
        },
        { signal }
      )
      for await (const event of stream) {
        if (
          event.type === 'message_start' ||
          event.type === 'content_block_start' ||
          event.type === 'content_block_delta'
        ) {
          reportProgress()
        }
        if (event.type === 'content_block_start' && event.content_block.type === 'text') {
          onText(event.content_block.text)
        } else if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
          onText(event.delta.text)
        }
      }
      const content: Anthropic.ContentBlockParam[] = []
      const calls: AiToolCall[] = []
      for (const block of (await stream.finalMessage()).content) {
        if (block.type === 'text' && block.text) {
          content.push({ type: 'text', text: block.text })
        } else if (block.type === 'thinking' || block.type === 'redacted_thinking') {
          content.push(block)
        } else if (block.type === 'tool_use') {
          const input =
            block.input && typeof block.input === 'object' && !Array.isArray(block.input)
              ? (block.input as Record<string, unknown>)
              : {}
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
    },
    addUserMessage(text) {
      const last = messages[messages.length - 1]
      if (last && last.role === 'user' && Array.isArray(last.content)) {
        last.content.push({ type: 'text', text })
      } else {
        messages.push({ role: 'user', content: text })
      }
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
    async next(signal, onText, reportProgress, options) {
      const stream = await client.models.generateContentStream({
        model: config.model,
        contents,
        config: {
          systemInstruction: request.system,
          maxOutputTokens: request.maxTokens,
          abortSignal: signal,
          tools: [{ functionDeclarations }],
          ...(options?.disableTools
            ? { toolConfig: { functionCallingConfig: { mode: FunctionCallingConfigMode.NONE } } }
            : {})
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
    },
    addUserMessage(text) {
      const last = contents[contents.length - 1]
      if (last && last.role === 'user' && Array.isArray(last.parts)) {
        last.parts.push({ text })
      } else {
        contents.push({ role: 'user', parts: [{ text }] })
      }
    }
  }
}

export function createToolSession(
  config: AiRuntimeProvider,
  apiKey: string | null,
  request: AiToolChatRequest
): AiToolSession {
  if (config.nativeTransport === 'responses') return responsesSession(config, apiKey, request)
  if (config.kind === 'anthropic' || config.nativeTransport === 'messages') {
    return anthropicSession(config, apiKey, request)
  }
  if (config.kind === 'gemini') return geminiSession(config, apiKey, request)
  return openAiSession(config, apiKey, request)
}
