import { estimateAiInputTokens } from '@shared/ai-types'
import type { AiChatMessage } from './providers'

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff
}

function safeSliceHead(text: string, length: number): string {
  if (length <= 0) return ''
  if (length >= text.length) return text
  const end = isHighSurrogate(text.charCodeAt(length - 1)) ? length - 1 : length
  return end > 0 ? text.slice(0, end) : ''
}

function safeSliceTail(text: string, length: number): string {
  if (length <= 0) return ''
  if (length >= text.length) return text
  const start = text.length - length
  const adjusted = isLowSurrogate(text.charCodeAt(start)) ? start + 1 : start
  return adjusted < text.length ? text.slice(adjusted) : ''
}

function excerpt(text: string, tokens: number): string {
  if (tokens <= 0 || !text) return ''
  const size = estimateAiInputTokens([text])
  if (size <= tokens) return text
  const marker = '\n[… shortened …]\n'
  const markerTokens = estimateAiInputTokens([marker])
  if (tokens <= markerTokens) return ''
  let length = Math.floor(text.length * Math.max(1, tokens - markerTokens) / size)
  if (!length) return ''
  for (let attempt = 0; attempt < 5 && length > 0; attempt++) {
    const head = Math.ceil(length / 2)
    const tail = length - head
    const headText = safeSliceHead(text, head)
    const tailText = safeSliceTail(text, tail)
    const result = tailText ? `${headText}${marker}${tailText}` : `${headText}${marker}`
    const actual = estimateAiInputTokens([result])
    if (actual <= tokens) return result
    const nextLength = Math.floor(length * (tokens / actual) * 0.92)
    length = nextLength < length ? nextLength : length - 1
  }
  return ''
}

function compactToolEvidence(entries: string[], tokens: number): string {
  if (tokens <= 0 || entries.length === 0) return ''
  const full = entries.join('\n\n')
  if (estimateAiInputTokens([full]) <= tokens) return full
  const kept: string[] = []
  let remaining = tokens
  const noticeReserve = estimateAiInputTokens([`[… ${entries.length} earlier tool results omitted …]\n\n`])
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i]
    const sepTokens = kept.length ? 1 : 0
    const reserve = i > 0 ? noticeReserve : 0
    const usable = remaining - sepTokens - reserve
    if (usable <= 0) break
    const size = estimateAiInputTokens([entry])
    // Preserve newer results preferentially while keeping older entries summarized when space allows.
    const cap = kept.length === 0 ? usable : Math.min(usable, Math.max(120, Math.floor(usable / (i + 1))))
    const piece = size <= usable && (kept.length === 0 || size <= cap) ? entry : excerpt(entry, kept.length === 0 ? usable : Math.min(cap, usable))
    if (!piece) {
      if (kept.length === 0) continue
      break
    }
    kept.unshift(piece)
    remaining -= estimateAiInputTokens([piece]) + sepTokens
  }
  const omitted = entries.length - kept.length
  if (omitted > 0) {
    const notice = `[… ${omitted} earlier tool result${omitted === 1 ? '' : 's'} omitted …]`
    if (kept.length === 0) return excerpt(full, tokens)
    const withNotice = `${notice}\n\n${kept.join('\n\n')}`
    if (estimateAiInputTokens([withNotice]) <= tokens) return withNotice
  }
  return kept.join('\n\n')
}

interface CompactSection {
  order: number
  title: string
  text: string
  kind?: 'tools'
  estimated: number
}

/** Keeps the current question intact and carries older material over as excerpts. */
export function compactAssistantHistory(
  history: AiChatMessage[],
  attachments: string,
  toolEvidence: string[],
  draft: string,
  availableTokens: number
): AiChatMessage[] {
  const latest = history[history.length - 1]
  const older = history.slice(0, -1).map(({ role, content }) => `${role}: ${content}`).join('\n\n')
  const toolText = toolEvidence.join('\n\n')
  const rawSections: Array<{ order: number; title: string; text: string; kind?: 'tools' }> = [
    { order: 0, title: 'Earlier conversation excerpts', text: older },
    { order: 1, title: 'Repository evidence excerpts', text: attachments },
    { order: 2, title: 'Read-only tool results already collected', text: toolText, kind: 'tools' },
    { order: 3, title: 'Reply already shown to the user. Continue it without repetition', text: draft }
  ]
  const sections: CompactSection[] = rawSections
    .filter(({ text }) => text)
    .map((section) => ({ ...section, estimated: estimateAiInputTokens([section.text]) }))
  const framingReserve = estimateAiInputTokens(['\n\nCurrent request:\n'])
  let remaining = Math.max(0, availableTokens - framingReserve)
  const rendered = new Map<number, string>()
  const sorted = [...sections].sort((a, b) => a.estimated - b.estimated)
  for (let index = 0; index < sorted.length; index++) {
    const section = sorted[index]
    const sectionsLeft = sorted.length - index
    const header = `${section.title}:\n`
    const headerTokens = estimateAiInputTokens([header])
    const share = Math.floor(remaining / sectionsLeft)
    const bodyBudget = share - headerTokens
    if (bodyBudget <= 0) continue
    const body = section.kind === 'tools'
      ? compactToolEvidence(toolEvidence, bodyBudget)
      : excerpt(section.text, bodyBudget)
    if (!body) continue
    const content = `${header}${body}`
    const cost = estimateAiInputTokens([content])
    if (cost > remaining) continue
    remaining -= cost
    rendered.set(section.order, content)
  }
  const ordered = sections
    .map((section) => rendered.get(section.order))
    .filter((value): value is string => Boolean(value))
  return [{
    role: 'user',
    content: ordered.length ? `${ordered.join('\n\n')}\n\nCurrent request:\n${latest.content}` : latest.content
  }]
}

export function isContextLimitError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  const { code, status } = err as Error & { code?: string; status?: number }
  if (
    code === 'context_length_exceeded' ||
    code === 'context_window_exceeded' ||
    code === 'model_max_prompt_tokens_exceeded' ||
    code === 'prompt_too_long'
  ) return true
  if (status !== undefined && status !== 400 && status !== 413 && status !== 422) return false
  return /maximum context length|context (?:window|length|limit).{0,40}(?:exceed|too (?:long|large))|exceed(?:s|ed|ing)?.{0,40}context (?:window|length|limit)|(?:prompt|input|request|message).{0,30}(?:too long|exceed(?:s|ed)?|longer than)|input token count.{0,30}exceed|range of input length|longer than the maximum model length|too many tokens/i.test(err.message)
}

export function parseContextLimitTokens(err: unknown): number | undefined {
  if (!(err instanceof Error)) return undefined
  const match = /(?:maximum context length|context (?:window|length|limit))\s+(?:is|of)\s+(\d{3,8})\b/i.exec(err.message)
  if (!match) return undefined
  const value = Number(match[1])
  return Number.isSafeInteger(value) && value >= 1024 && value <= 10_000_000 ? value : undefined
}
