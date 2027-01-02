import { useEffect, useState } from 'react'
import type { ResolvedTheme, ThemeMode } from '@shared/settings-types'
import { resolveTheme } from '@renderer/utils/appearance'

/**
 * Resolves a ThemeMode into 'dark' | 'light' and stays synchronized with OS
 * color-scheme changes when mode is 'system'.
 */
export function useResolvedTheme(mode: ThemeMode): ResolvedTheme {
  const [resolved, setResolved] = useState<ResolvedTheme>(() => resolveTheme(mode))

  useEffect(() => {
    setResolved(resolveTheme(mode))
    if (mode !== 'system' || typeof window === 'undefined' || !window.matchMedia) {
      return
    }
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => setResolved(media.matches ? 'dark' : 'light')
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [mode])

  return resolved
}
