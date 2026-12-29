import OpenAI from 'openai'
import { toResponseInputItems } from 'openai/lib/responses/ResponseInputItems'
import Anthropic from '@anthropic-ai/sdk'
import { FunctionCallingConfigMode, GoogleGenAI, type Content, type Part } from '@google/genai'
import { AI_PROVIDER_DEFAULT_BASE_URL, estimateAiInputTokens, type AiProviderConfig } from '@shared/ai-types'
import {
  anthropicBaseUrl,
  anthropicReasoning,
  geminiPartHasProgress,
  openAiDeltaHasProgress,
  type AiChatMessage,
  type AiRuntimeProvider
} from './providers'
import { responseEvents, responseEventHasProgress, throwOnResponseFailure } from './responses'
import { networkFetch } from '../network/proxy'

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

export type AiStopReason =
  | 'stop'
  | 'tool_calls'
  | 'length'
  | 'content_filter'
  | 'aborted_eof'
  | 'unknown'

export interface AiToolTurnResult {
  calls: AiToolCall[]
  stopReason: AiStopReason
  sawReasoning: boolean
}

export interface AiToolNextOptions {
  disableTools?: boolean
  omitReasoning?: boolean
}

/**
 * One multi-turn tool conversation. Each provider keeps its own native message list, so details a
 * provider needs back verbatim (Gemini thought signatures, Anthropic block ids) survive the loop.
 */
export interface AiToolSession {
  estimateInputTokens(): number
  /** Streams text and optional reasoning deltas; resolves with tool calls and structured stop state */
  next(
    signal: AbortSignal,
    onText: (text: string) => void,
    reportProgress: () => void,
    reportUsage: (inputTokens: number) => void,
    options?: AiToolNextOptions,
    onThought?: (text: string) => void
  ): Promise<AiToolTurnResult>
  addToolResults(results: AiToolResult[]): void
  addUserMessage(text: string): void
}

function mapOpenAiFinishReason(reason: string | null): AiStopReason {
  if (!reason) return 'aborted_eof'
  if (reason === 'stop') return 'stop'
  if (reason === 'tool_calls' || reason === 'function_call') return 'tool_calls'
  if (reason === 'length') return 'length'
  if (reason === 'content_filter') return 'content_filter'
  return 'unknown'
}

function mapAnthropicStopReason(reason: string | null | undefined): AiStopReason {
  if (!reason) return 'aborted_eof'
  if (reason === 'end_turn' || reason === 'stop_sequence') return 'stop'
  if (reason === 'tool_use') return 'tool_calls'
  if (reason === 'max_tokens' || reason === 'model_context_window_exceeded') return 'length'
  if (reason === 'refusal') return 'content_filter'
  return 'unknown'
}

function mapGeminiFinishReason(reason: string | undefined, hasCalls: boolean): AiStopReason {
  if (!reason) return 'aborted_eof'
  if (reason === 'MAX_TOKENS') return 'length'
  if (
    reason === 'SAFETY' ||
    reason === 'RECITATION' ||
    reason === 'BLOCKLIST' ||
    reason === 'PROHIBITED_CONTENT' ||
    reason === 'SPII'
  ) {
    return 'content_filter'
  }
  if (reason === 'STOP') return hasCalls ? 'tool_calls' : 'stop'
  return 'unknown'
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

/** Endpoints known to reject OpenAI `stream_options.include_usage` */
const streamUsageUnsupported = new Set<string>()

function isStreamOptionsError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  const status = (err as { status?: unknown }).status
  if (status !== undefined && status !== 400 && status !== 422) return false
  return /stream_options|include_usage/i.test(err.message)
}

function openAiSession(
  config: AiProviderConfig,
  apiKey: string | null,
  request: AiToolChatRequest
): AiToolSession {
  const client = new OpenAI({
    apiKey: apiKey || 'ollama',
    baseURL: config.baseUrl || AI_PROVIDER_DEFAULT_BASE_URL[config.kind] || undefined,
    fetch: networkFetch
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
  const usageKey = `${config.kind}:${config.baseUrl}`
  let includeUsage = config.kind === 'openai' || !streamUsageUnsupported.has(usageKey)

  return {
    estimateInputTokens: () => estimateAiInputTokens({ messages, tools }),
    async next(signal, onText, reportProgress, reportUsage, options, onThought) {
      let text = ''
      let receivedAny = false
      let sawReasoning = false
      let finishReason: string | null = null
      // Tool call fragments arrive keyed by index: id and name first, then argument chunks
      const partial = new Map<number, { id: string; name: string; args: string }>()
      const runStream = async (withUsage: boolean) => {
        const stream = await client.chat.completions.create(
          {
            model: config.model,
            ...(options?.omitReasoning
              ? {}
              : { reasoning_effort: config.reasoningEffort as OpenAI.ChatCompletionCreateParamsStreaming['reasoning_effort'] }),
            stream: true,
            ...(withUsage ? { stream_options: { include_usage: true } } : {}),
            messages,
            tools,
            ...(options?.disableTools ? { tool_choice: 'none' as const } : {}),
            ...tokenLimit
          },
          { signal }
        )
        for await (const chunk of stream) {
          receivedAny = true
          if (typeof chunk.usage?.prompt_tokens === 'number' && chunk.usage.prompt_tokens > 0) {
            reportUsage(chunk.usage.prompt_tokens)
          }
          const choice = chunk.choices[0]
          if (choice?.finish_reason) finishReason = choice.finish_reason
          const delta = choice?.delta as (OpenAI.ChatCompletionChunk['choices'][number]['delta'] & {
            reasoning?: string
            reasoning_content?: string
          }) | undefined
          if (!delta) continue
          if (delta.role || openAiDeltaHasProgress(delta)) reportProgress()
          const thought = delta.reasoning_content || delta.reasoning
          if (typeof thought === 'string' && thought) {
            sawReasoning = true
            onThought?.(thought)
          }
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
      }
      try {
        await runStream(includeUsage)
      } catch (err) {
        if (
          !includeUsage ||
          config.kind === 'openai' ||
          signal.aborted ||
          receivedAny ||
          !isStreamOptionsError(err)
        ) {
          throw err
        }
        streamUsageUnsupported.add(usageKey)
        includeUsage = false
        await runStream(false)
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
      const stopReason =
        finishReason === null && calls.length > 0
          ? 'tool_calls'
          : mapOpenAiFinishReason(finishReason)
      return {
        calls: calls.map((c) => ({ id: c.id, name: c.name, input: parseArgs(c.args) })),
        stopReason,
        sawReasoning
      }
    },
    addToolResults(results) {
      for (const r of results) {
        messages.push({ role: 'tool', tool_call_id: r.id, content: r.output })
      }
    },
    addUserMessage(text) {
      const last = messages[messages.length - 1]
      if (last && last.role === 'user' && typeof last.content === 'string') {
        last.content = `${last.content}\n\n${text}`
      } else {
        messages.push({ role: 'user', content: text })
      }
    }
  }
}

function responsesSession(
  config: AiRuntimeProvider,
  apiKey: string | null,
  request: AiToolChatRequest
): AiToolSession {
  const client = new OpenAI({ apiKey: apiKey ?? undefined, baseURL: config.baseUrl || undefined, fetch: networkFetch })
  const input: OpenAI.Responses.ResponseInput = request.messages.map((message) => ({ ...message }))
  const tools: OpenAI.Responses.FunctionTool[] = request.tools.map((tool) => ({
    type: 'function',
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    strict: false
  }))
  return {
    estimateInputTokens: () => estimateAiInputTokens({ instructions: request.system, input, tools }),
    async next(signal, onText, reportProgress, reportUsage, options, onThought) {
      const stream = await responseEvents(
        client,
        config,
        request,
        input,
        signal,
        tools,
        options?.disableTools ? 'none' : undefined,
        options?.omitReasoning
      )
      let completed: OpenAI.Responses.Response | undefined
      let incompleteReason: string | undefined
      let sawReasoning = false
      for await (const event of stream) {
        if (event.type === 'response.incomplete') {
          incompleteReason = event.response.incomplete_details?.reason
          completed = event.response
          break
        }
        throwOnResponseFailure(event)
        if (responseEventHasProgress(event)) reportProgress()
        if (
          (event.type === 'response.reasoning_text.delta' ||
            event.type === 'response.reasoning_summary_text.delta') &&
          event.delta
        ) {
          sawReasoning = true
          onThought?.(event.delta)
        }
        if (event.type === 'response.output_text.delta' || event.type === 'response.refusal.delta') {
          onText(event.delta)
        }
        if (event.type === 'response.completed') completed = event.response
      }
      signal.throwIfAborted()
      if (!completed) {
        return { calls: [], stopReason: 'aborted_eof', sawReasoning }
      }
      if (completed.usage) reportUsage(completed.usage.input_tokens)

      const output = incompleteReason
        ? completed.output.filter((item) => item.type !== 'function_call')
        : completed.output
      input.push(...toResponseInputItems(output))
      const calls: AiToolCall[] = []
      for (const item of output) {
        if (item.type === 'function_call') {
          calls.push({ id: item.call_id, name: item.name, input: parseArgs(item.arguments) })
        }
      }
      const stopReason: AiStopReason = incompleteReason
        ? (incompleteReason === 'max_output_tokens'
            ? 'length'
            : incompleteReason === 'content_filter'
              ? 'content_filter'
              : 'unknown')
        : (calls.length > 0 ? 'tool_calls' : 'stop')
      return { calls, stopReason, sawReasoning }
    },
    addToolResults(results) {
      for (const result of results) {
        input.push({ type: 'function_call_output', call_id: result.id, output: result.output })
      }
    },
    addUserMessage(text) {
      const last = input[input.length - 1]
      if (last && 'role' in last && last.role === 'user' && typeof last.content === 'string') {
        last.content = `${last.content}\n\n${text}`
      } else {
        input.push({ role: 'user', content: text })
      }
    }
  }
}

function anthropicSession(
  config: AiRuntimeProvider,
  apiKey: string | null,
  request: AiToolChatRequest
): AiToolSession {
  const client = new Anthropic({ apiKey, baseURL: anthropicBaseUrl(config), fetch: networkFetch })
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
    estimateInputTokens: () => estimateAiInputTokens({ system: request.system, messages, tools }),
    async next(signal, onText, reportProgress, reportUsage, options, onThought) {
      let sawReasoning = false
      const stream = client.messages.stream(
        {
          model: config.model,
          max_tokens: request.maxTokens,
          ...(options?.omitReasoning ? {} : anthropicReasoning(config)),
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
        } else if (event.type === 'content_block_delta' && event.delta.type === 'thinking_delta' && event.delta.thinking) {
          sawReasoning = true
          onThought?.(event.delta.thinking)
        }
      }
      const content: Anthropic.ContentBlockParam[] = []
      const calls: AiToolCall[] = []
      const final = await stream.finalMessage()
      const usage = final.usage
      if (typeof usage?.input_tokens === 'number') {
        const cached = (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0)
        reportUsage(usage.input_tokens + cached)
      }
      for (const block of final.content) {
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
      return {
        calls,
        stopReason: mapAnthropicStopReason(final.stop_reason),
        sawReasoning
      }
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
      if (last && last.role === 'user') {
        if (Array.isArray(last.content)) last.content.push({ type: 'text', text })
        else last.content = `${last.content}\n\n${text}`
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
    httpOptions: {
      ...(config.baseUrl ? { baseUrl: config.baseUrl } : {}),
      fetch: networkFetch
    }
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
    estimateInputTokens: () => estimateAiInputTokens({ systemInstruction: request.system, contents, functionDeclarations }),
    async next(signal, onText, reportProgress, reportUsage, options, onThought) {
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
      let inputTokens: number | undefined
      let finishReason: string | undefined
      let sawReasoning = false
      for await (const chunk of stream) {
        inputTokens = chunk.usageMetadata?.promptTokenCount ?? inputTokens
        const candidate = chunk.candidates?.[0]
        if (candidate?.finishReason) finishReason = candidate.finishReason
        const chunkParts = candidate?.content?.parts ?? []
        if (chunkParts.some(geminiPartHasProgress)) reportProgress()
        for (const part of chunkParts) {
          parts.push(part)
          if (part.text) {
            if (part.thought) {
              sawReasoning = true
              onThought?.(part.text)
            } else {
              onText(part.text)
            }
          }
        }
      }
      if (inputTokens !== undefined) reportUsage(inputTokens)
      contents.push({ role: 'model', parts: parts.length > 0 ? parts : [{ text: '' }] })
      const calls: AiToolCall[] = []
      for (const part of parts) {
        const fc = part.functionCall
        if (!fc?.name) continue
        const id = `gemini_${++callSeq}`
        nativeIds.set(id, fc.id)
        calls.push({ id, name: fc.name, input: (fc.args as Record<string, unknown>) ?? {} })
      }
      return {
        calls,
        stopReason: mapGeminiFinishReason(finishReason, calls.length > 0),
        sawReasoning
      }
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
