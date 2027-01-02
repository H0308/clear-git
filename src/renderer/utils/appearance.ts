import {
  LIQUID_GLASS_INTENSITY,
  type AppSettings,
  type MonoFontPreset,
  type ResolvedTheme,
  type ThemeMode,
  type UiFontPreset
} from '@shared/settings-types'
import { resolveThemeColors } from '@shared/themes'

export { ACCENT_PALETTES, type AccentTokenSet } from '@shared/themes'

const UI_FONT_STACKS: Record<Exclude<UiFontPreset, 'custom'>, string> = {
  system:
    'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", sans-serif',
  pingfang:
    '"PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Microsoft YaHei UI", sans-serif',
  yahei: '"Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", sans-serif',
  rounded:
    '"HarmonyOS Sans SC", "MiSans", "SF Pro Rounded", "PingFang SC", "Microsoft YaHei UI", sans-serif'
}

const MONO_FONT_BASES: Record<Exclude<MonoFontPreset, 'custom'>, string> = {
  jetbrains: '"JetBrains Mono", "Cascadia Code", "Fira Code", Consolas',
  cascadia: '"Cascadia Code", "Cascadia Mono", Consolas',
  fira: '"Fira Code", "JetBrains Mono", Consolas',
  consolas: 'Consolas, "Courier New"'
}

const DEFAULT_CJK_FALLBACK = '"PingFang SC", "Microsoft YaHei UI"'

export function resolveTheme(mode: ThemeMode): ResolvedTheme {
  if (mode === 'system') {
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
    }
    return 'dark'
  }
  return mode
}

export function resolveUiFontFamily(preset: UiFontPreset, custom: string): string {
  if (preset === 'custom' && custom.trim()) {
    return `"${custom.trim()}", ${UI_FONT_STACKS.system}`
  }
  return UI_FONT_STACKS[preset === 'custom' ? 'system' : preset]
}

export function resolveMonoFontFamily(
  preset: MonoFontPreset,
  custom: string,
  fallbackFont = '',
  uiFontStack?: string
): string {
  const uiFallback = uiFontStack
    ? uiFontStack.replace(/,\s*sans-serif\s*$/i, '').trim()
    : DEFAULT_CJK_FALLBACK
  const cjkFallback = fallbackFont.trim()
    ? `"${fallbackFont.trim()}", ${uiFallback}`
    : uiFallback
  const base =
    preset === 'custom' && custom.trim()
      ? `"${custom.trim()}", ${MONO_FONT_BASES.jetbrains}`
      : MONO_FONT_BASES[preset === 'custom' ? 'jetbrains' : preset]
  return `${base}, ${cjkFallback}, monospace`
}

/** Full mono stack for the current settings: mono font -> CJK fallback font -> UI font stack. */
export function resolveSettingsMonoFontFamily(
  settings: Pick<
    AppSettings,
    'monoFontPreset' | 'monoCustomFont' | 'monoFallbackFont' | 'uiFontPreset' | 'uiCustomFont'
  >
): string {
  return resolveMonoFontFamily(
    settings.monoFontPreset,
    settings.monoCustomFont,
    settings.monoFallbackFont ?? '',
    resolveUiFontFamily(settings.uiFontPreset, settings.uiCustomFont)
  )
}

let lastAppliedTheme: ResolvedTheme | null = null
let activeThemeTransition: Promise<void> | null = null

/** Resolves once any in-flight theme view transition has finished painting. */
export function waitForActiveThemeTransition(): Promise<void> {
  return activeThemeTransition ?? Promise.resolve()
}

export function applyAppearanceToDocument(settings: AppSettings): void {
  const root = document.documentElement
  const resolved = resolveTheme(settings.theme)
  const themeChanged = lastAppliedTheme !== null && lastAppliedTheme !== resolved
  lastAppliedTheme = resolved

  const apply = () => {
    root.setAttribute('data-theme', resolved)
    root.setAttribute('data-layout', settings.layoutMode || 'compact')
    root.lang = settings.locale

    const colors = resolveThemeColors(settings, resolved === 'dark')
    if (settings.glassEnabled && settings.glassIntensity === LIQUID_GLASS_INTENSITY) {
      root.setAttribute('data-glass', 'liquid')
      root.style.removeProperty('--glass-surface-tint')
    } else if (settings.glassEnabled) {
      root.setAttribute('data-glass', 'on')
      const intensity = Math.min(100, Math.max(10, settings.glassIntensity ?? 55))
      const progress = (intensity - 10) / 90
      root.style.setProperty('--glass-surface-tint', `${88 - progress * 40}%`)
    } else {
      root.removeAttribute('data-glass')
      root.style.removeProperty('--glass-surface-tint')
    }
    for (const [name, value] of Object.entries(colors.vars)) {
      root.style.setProperty(name, value)
    }
    root.style.setProperty('--island-radius', `${settings.islandRadius ?? 10}px`)

    const uiFontFamily = resolveUiFontFamily(settings.uiFontPreset, settings.uiCustomFont)
    root.style.setProperty('--font-sans', uiFontFamily)
    // UI identifiers (hashes, branch names, counts, URL inputs): fixed mono fonts, CJK via the UI font
    root.style.setProperty('--font-mono', resolveMonoFontFamily('jetbrains', '', '', uiFontFamily))
    // Code surfaces (diff, editor, code blocks, logs, terminal) follow the user's code font settings
    root.style.setProperty('--font-code', resolveSettingsMonoFontFamily(settings))
    root.style.setProperty('--ui-font-size', `${settings.uiFontSize}px`)
    root.style.setProperty('--code-font-size', `${settings.codeFontSize}px`)
    root.style.setProperty('--diff-tab-size', String(settings.tabSize))
  }

  const reducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches

  if (themeChanged && !reducedMotion && typeof document.startViewTransition === 'function') {
    const transition = document.startViewTransition(apply)
    const done = transition.finished
      .catch(() => {})
      .finally(() => {
        if (activeThemeTransition === done) activeThemeTransition = null
      })
    activeThemeTransition = done
    return
  }

  apply()
}
