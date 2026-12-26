import type { LocaleCode } from '@shared/settings-types'
import { redactSecrets } from './redact'

export function outputLanguage(locale: LocaleCode): string {
  return locale === 'zh-CN' ? 'Simplified Chinese' : 'English'
}

/** Keeps the head of `text` within `limit` characters, cutting at a line break */
export function clipHead(text: string, limit: number): string {
  if (text.length <= limit) return text
  const cut = text.lastIndexOf('\n', limit)
  const kept = text.slice(0, cut > limit / 2 ? cut : limit)
  return `${kept}\n... [${text.length - kept.length} more characters truncated]`
}

/** Keeps the tail of `text` within `limit` characters, cutting at a line break */
export function clipTail(text: string, limit: number): string {
  if (text.length <= limit) return text
  const start = text.length - limit
  const nl = text.indexOf('\n', start)
  const kept = text.slice(nl >= 0 && nl - start < limit / 2 ? nl + 1 : start)
  return `[${text.length - kept.length} earlier characters truncated] ...\n${kept}`
}

export function maybeRedact(text: string, redact: boolean): string {
  return redact ? redactSecrets(text) : text
}

/** Strips reasoning blocks and code fences some models wrap around a single answer */
export function stripModelWrapping(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?(<\/think>|$)/g, '')
    .split('\n')
    .filter((line) => !/^\s*```/.test(line))
    .join('\n')
    .trim()
}
