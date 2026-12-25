import type { LocaleCode } from '@shared/settings-types'
import { zhCN, type TranslationSchema } from './zh-CN'
import { enUS } from './en-US'

const DICTS: Record<LocaleCode, TranslationSchema> = {
  'zh-CN': zhCN,
  'en-US': enUS
}

export function getDictionary(locale: LocaleCode): TranslationSchema {
  return DICTS[locale] ?? zhCN
}

export function interpolate(
  template: string,
  params?: Record<string, string | number>
): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (_, key) =>
    params[key] !== undefined ? String(params[key]) : `{${key}}`
  )
}

export function formatRelativeTime(isoDate: string, locale: LocaleCode): string {
  const ts = Date.parse(isoDate)
  if (Number.isNaN(ts)) return isoDate
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  const isZh = locale === 'zh-CN'

  if (diffSec < 60) return isZh ? '刚刚' : 'just now'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return isZh ? `${diffMin} 分钟前` : `${diffMin}m ago`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return isZh ? `${diffHour} 小时前` : `${diffHour}h ago`
  const diffDay = Math.floor(diffHour / 24)
  if (diffDay < 30) return isZh ? `${diffDay} 天前` : `${diffDay}d ago`
  const diffMonth = Math.floor(diffDay / 30)
  if (diffMonth < 12) return isZh ? `${diffMonth} 个月前` : `${diffMonth}mo ago`
  const diffYear = Math.floor(diffDay / 365)
  return isZh ? `${diffYear} 年前` : `${diffYear}y ago`
}
