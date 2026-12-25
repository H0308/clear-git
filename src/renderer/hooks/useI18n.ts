import { useMemo } from 'react'
import { useAppStore } from '@renderer/stores/appStore'
import { getDictionary, interpolate } from '@renderer/i18n'

export function useI18n() {
  const locale = useAppStore((s) => s.settings.locale)
  const t = useMemo(() => getDictionary(locale), [locale])
  return { t, locale, fmt: interpolate }
}
