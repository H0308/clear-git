import type {
  AccentColor,
  AppSettings,
  MonoFontPreset,
  ResolvedTheme,
  ThemeMode,
  UiFontPreset
} from '@shared/settings-types'

export interface AccentTokenSet {
  swatch: string
  accent: string
  hover: string
  soft: string
  selected: string
  hunkBg: string
}

export const ACCENT_PALETTES: Record<
  AccentColor,
  { dark: AccentTokenSet; light: AccentTokenSet }
> = {
  indigo: {
    dark: {
      swatch: '#6c7bf0',
      accent: '#6c7bf0',
      hover: '#7d8bf5',
      soft: 'rgba(108, 123, 240, 0.16)',
      selected: 'rgba(108, 123, 240, 0.18)',
      hunkBg: 'rgba(108, 123, 240, 0.08)'
    },
    light: {
      swatch: '#4f46e5',
      accent: '#4f46e5',
      hover: '#4338ca',
      soft: 'rgba(79, 70, 229, 0.1)',
      selected: 'rgba(79, 70, 229, 0.11)',
      hunkBg: 'rgba(79, 70, 229, 0.06)'
    }
  },
  blue: {
    dark: {
      swatch: '#3b82f6',
      accent: '#3b82f6',
      hover: '#60a5fa',
      soft: 'rgba(59, 130, 246, 0.17)',
      selected: 'rgba(59, 130, 246, 0.19)',
      hunkBg: 'rgba(59, 130, 246, 0.08)'
    },
    light: {
      swatch: '#2563eb',
      accent: '#2563eb',
      hover: '#1d4ed8',
      soft: 'rgba(37, 99, 235, 0.1)',
      selected: 'rgba(37, 99, 235, 0.11)',
      hunkBg: 'rgba(37, 99, 235, 0.06)'
    }
  },
  emerald: {
    dark: {
      swatch: '#10b981',
      accent: '#10b981',
      hover: '#34d399',
      soft: 'rgba(16, 185, 129, 0.16)',
      selected: 'rgba(16, 185, 129, 0.18)',
      hunkBg: 'rgba(16, 185, 129, 0.08)'
    },
    light: {
      swatch: '#059669',
      accent: '#059669',
      hover: '#047857',
      soft: 'rgba(5, 150, 105, 0.1)',
      selected: 'rgba(5, 150, 105, 0.11)',
      hunkBg: 'rgba(5, 150, 105, 0.06)'
    }
  },
  teal: {
    dark: {
      swatch: '#14b8a6',
      accent: '#14b8a6',
      hover: '#2dd4bf',
      soft: 'rgba(20, 184, 166, 0.16)',
      selected: 'rgba(20, 184, 166, 0.18)',
      hunkBg: 'rgba(20, 184, 166, 0.08)'
    },
    light: {
      swatch: '#0d9488',
      accent: '#0d9488',
      hover: '#0f766e',
      soft: 'rgba(13, 148, 136, 0.1)',
      selected: 'rgba(13, 148, 136, 0.11)',
      hunkBg: 'rgba(13, 148, 136, 0.06)'
    }
  },
  amber: {
    dark: {
      swatch: '#e5850b',
      accent: '#e5850b',
      hover: '#f59e0b',
      soft: 'rgba(245, 158, 11, 0.16)',
      selected: 'rgba(245, 158, 11, 0.18)',
      hunkBg: 'rgba(245, 158, 11, 0.08)'
    },
    light: {
      swatch: '#d97706',
      accent: '#d97706',
      hover: '#b45309',
      soft: 'rgba(217, 119, 6, 0.1)',
      selected: 'rgba(217, 119, 6, 0.11)',
      hunkBg: 'rgba(217, 119, 6, 0.06)'
    }
  },
  rose: {
    dark: {
      swatch: '#f43f5e',
      accent: '#f43f5e',
      hover: '#fb7185',
      soft: 'rgba(244, 63, 94, 0.16)',
      selected: 'rgba(244, 63, 94, 0.18)',
      hunkBg: 'rgba(244, 63, 94, 0.08)'
    },
    light: {
      swatch: '#e11d48',
      accent: '#e11d48',
      hover: '#be123c',
      soft: 'rgba(225, 29, 72, 0.1)',
      selected: 'rgba(225, 29, 72, 0.11)',
      hunkBg: 'rgba(225, 29, 72, 0.06)'
    }
  },
  slate: {
    dark: {
      swatch: '#64748b',
      accent: '#64748b',
      hover: '#78889e',
      soft: 'rgba(148, 163, 184, 0.16)',
      selected: 'rgba(148, 163, 184, 0.16)',
      hunkBg: 'rgba(148, 163, 184, 0.08)'
    },
    light: {
      swatch: '#334155',
      accent: '#334155',
      hover: '#1e293b',
      soft: 'rgba(51, 65, 85, 0.09)',
      selected: 'rgba(51, 65, 85, 0.1)',
      hunkBg: 'rgba(51, 65, 85, 0.05)'
    }
  }
}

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

export function applyAppearanceToDocument(settings: AppSettings): void {
  const root = document.documentElement
  const resolved = resolveTheme(settings.theme)
  root.setAttribute('data-theme', resolved)
  root.setAttribute('data-layout', settings.layoutMode || 'compact')
  root.lang = settings.locale

  const palette = ACCENT_PALETTES[settings.accentColor] ?? ACCENT_PALETTES.indigo
  const tokens = palette[resolved]
  root.style.setProperty('--accent', tokens.accent)
  root.style.setProperty('--accent-hover', tokens.hover)
  root.style.setProperty('--accent-soft', tokens.soft)
  root.style.setProperty('--bg-selected', tokens.selected)
  root.style.setProperty('--diff-hunk-bg', tokens.hunkBg)
  root.style.setProperty('--island-radius', `${settings.islandRadius ?? 10}px`)

  const uiFontFamily = resolveUiFontFamily(settings.uiFontPreset, settings.uiCustomFont)
  root.style.setProperty('--font-sans', uiFontFamily)
  root.style.setProperty('--font-mono', resolveSettingsMonoFontFamily(settings))
  root.style.setProperty('--ui-font-size', `${settings.uiFontSize}px`)
  root.style.setProperty('--code-font-size', `${settings.codeFontSize}px`)
  root.style.setProperty('--diff-tab-size', String(settings.tabSize))
  // Clean frosted glass surface opacity & blur over an opaque canvas (zero DWM ghosting)
  const glassVarNames = [
    '--bg-canvas',
    '--bg-rail',
    '--bg-sidebar',
    '--bg-app',
    '--bg-surface',
    '--bg-elevated',
    '--glass-blur',
    '--glass-canvas-a',
    '--glass-canvas-b'
  ]
  if (settings.glassEnabled) {
    const intensity = Math.min(100, Math.max(10, Number(settings.glassIntensity ?? 55)))
    const t = intensity / 100
    root.setAttribute('data-glass', 'on')
    root.style.setProperty('--glass-blur', `${Math.round(8 + t * 18)}px`)

    if (resolved === 'dark') {
      root.style.setProperty('--bg-canvas', '#090b10')
      root.style.setProperty('--glass-canvas-a', '#0c0f18')
      root.style.setProperty('--glass-canvas-b', '#141926')
      root.style.setProperty('--bg-rail', `rgba(16, 19, 27, ${(0.86 - t * 0.28).toFixed(3)})`)
      root.style.setProperty('--bg-sidebar', `rgba(20, 23, 33, ${(0.88 - t * 0.28).toFixed(3)})`)
      root.style.setProperty('--bg-app', `rgba(16, 18, 25, ${(0.90 - t * 0.26).toFixed(3)})`)
      root.style.setProperty('--bg-surface', `rgba(25, 29, 41, ${(0.86 - t * 0.26).toFixed(3)})`)
      root.style.setProperty('--bg-elevated', `rgba(24, 28, 40, ${(0.76 - t * 0.30).toFixed(3)})`)
    } else {
      root.style.setProperty('--bg-canvas', '#e4e9f2')
      root.style.setProperty('--glass-canvas-a', '#e2e8f4')
      root.style.setProperty('--glass-canvas-b', '#eef2f9')
      root.style.setProperty('--bg-rail', `rgba(245, 247, 252, ${(0.88 - t * 0.28).toFixed(3)})`)
      root.style.setProperty('--bg-sidebar', `rgba(249, 250, 253, ${(0.88 - t * 0.28).toFixed(3)})`)
      root.style.setProperty('--bg-app', `rgba(255, 255, 255, ${(0.92 - t * 0.24).toFixed(3)})`)
      root.style.setProperty('--bg-surface', `rgba(255, 255, 255, ${(0.86 - t * 0.26).toFixed(3)})`)
      root.style.setProperty('--bg-elevated', `rgba(255, 255, 255, ${(0.76 - t * 0.30).toFixed(3)})`)
    }
  } else {
    root.removeAttribute('data-glass')
    for (const v of glassVarNames) {
      root.style.removeProperty(v)
    }
  }
}
