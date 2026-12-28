import type OpenAI from 'openai'
import type { AiChatRequest, AiRuntimeProvider } from './providers'

export function responseEvents(
  client: OpenAI,
  config: AiRuntimeProvider,
  request: AiChatRequest,
  input: OpenAI.Responses.ResponseInput,
  signal: AbortSignal,
  tools?: OpenAI.Responses.FunctionTool[],
  toolChoice?: OpenAI.Responses.ToolChoiceOptions,
  omitReasoning = false
) {
  type Reasoning = NonNullable<OpenAI.Responses.ResponseCreateParamsStreaming['reasoning']>
  const effort = omitReasoning ? undefined : (config.reasoningEffort as Reasoning['effort'])
  const params: OpenAI.Responses.ResponseCreateParamsStreaming = {
    model: config.model,
    instructions: request.system,
    input,
    tools,
    tool_choice: toolChoice,
    include: tools?.length ? ['reasoning.encrypted_content'] : undefined,
    reasoning: effort ? { effort } : undefined,
    max_output_tokens: request.maxTokens,
    store: false,
    stream: true
  }
  return client.responses.create(params, { signal })
}

export function responseEventHasProgress(event: OpenAI.Responses.ResponseStreamEvent): boolean {
  switch (event.type) {
    case 'response.created':
    case 'response.queued':
    case 'response.in_progress':
    case 'response.output_item.added':
    case 'response.output_item.done':
      return true
    case 'response.output_text.delta':
    case 'response.refusal.delta':
    case 'response.reasoning_text.delta':
    case 'response.reasoning_summary_text.delta':
    case 'response.function_call_arguments.delta':
      return Boolean(event.delta)
    default:
      return false
  }
}

export function throwOnResponseFailure(event: OpenAI.Responses.ResponseStreamEvent): void {
  if (event.type === 'error') throw Object.assign(new Error(event.message), { code: event.code })
  if (event.type === 'response.failed') {
    const error = event.response.error
    throw Object.assign(new Error(error?.message ?? 'The model response failed'), { code: error?.code })
  }
  if (event.type === 'response.incomplete') {
    const reason = event.response.incomplete_details?.reason
    const message = 'The model response was incomplete'
    throw new Error(reason ? `${message} (${reason})` : message)
  }
}
