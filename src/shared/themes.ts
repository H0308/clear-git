import type {
  AccentColor,
  AppSettings,
  ColorThemeId,
  CustomColorSeeds
} from './settings-types'

/* ------------------------------------------------------------------ */
/* Color math (sRGB, premultiplied alpha like CSS color-mix)           */
/* ------------------------------------------------------------------ */

interface Rgba {
  r: number
  g: number
  b: number
  a: number
}

const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const RGB_RE = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i

function parseColor(input: string | undefined): Rgba | null {
  if (!input) return null
  const value = input.trim()
  const hex = HEX_RE.exec(value)
  if (hex) {
    let h = hex[1]
    if (h.length === 3) h = h.split('').map((c) => c + c).join('')
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1
    }
  }
  const rgb = RGB_RE.exec(value)
  if (rgb) {
    return {
      r: Number(rgb[1]),
      g: Number(rgb[2]),
      b: Number(rgb[3]),
      a: rgb[4] === undefined ? 1 : Math.min(1, Math.max(0, Number(rgb[4])))
    }
  }
  return null
}

function toCss(c: Rgba): string {
  const r = Math.round(c.r)
  const g = Math.round(c.g)
  const b = Math.round(c.b)
  if (c.a >= 0.999) {
    return `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`
  }
  return `rgba(${r}, ${g}, ${b}, ${Number(c.a.toFixed(3))})`
}

const BLACK: Rgba = { r: 0, g: 0, b: 0, a: 1 }
const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 }

function rgba(color: string): Rgba {
  return parseColor(color) ?? BLACK
}

/** Mix `b` into `a` by `amount` (0..1), premultiplied alpha. */
function mix(a: string, b: string | Rgba, amount: number): string {
  const ca = rgba(a)
  const cb = typeof b === 'string' ? rgba(b) : b
  const t = Math.min(1, Math.max(0, amount))
  const alpha = ca.a * (1 - t) + cb.a * t
  if (alpha <= 0) return 'rgba(0, 0, 0, 0)'
  const ch = (x: number, y: number) => (x * ca.a * (1 - t) + y * cb.a * t) / alpha
  return toCss({ r: ch(ca.r, cb.r), g: ch(ca.g, cb.g), b: ch(ca.b, cb.b), a: alpha })
}

/** Same color at `alpha` (0..1) multiplied onto its own alpha. */
export function fade(color: string, alpha: number): string {
  const c = rgba(color)
  return toCss({ ...c, a: c.a * alpha })
}

function relativeLuminance(color: string): number {
  const c = rgba(color)
  const lin = (v: number) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b)
}

/** WCAG contrast ratio; a translucent `fg` is composited over `bg` first. */
function contrastRatio(fg: string, bg: string): number {
  const f = rgba(fg)
  const solidFg = f.a < 1 ? mix(bg, { ...f, a: 1 }, f.a) : fg
  const a = relativeLuminance(solidFg)
  const b = relativeLuminance(bg)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

/**
 * Moves `color` toward white (dark UI) or black (light UI) in small steps until it reaches
 * `target` contrast against every background in `bgs`. Already-legible colors are returned as-is.
 */
function ensureContrast(color: string, bgs: string[], target: number, isDark: boolean): string {
  const toward = isDark ? WHITE : BLACK
  const passes = (c: string) => bgs.every((bg) => contrastRatio(c, bg) >= target)
  if (passes(color)) return color
  for (let t = 0.04; t <= 1; t += 0.04) {
    const next = mix(color, toward, t)
    if (passes(next)) return next
  }
  return toCss(toward)
}

/** Darkens `color` until white text on it reaches 4.5:1 (solid button / badge fill). */
function solidForWhiteText(color: string): string {
  return ensureContrast(color, ['#ffffff'], 4.5, false)
}

/** Normalizes a user-entered color to `#rrggbb`, or null when invalid. */
export function normalizeHexColor(input: string | undefined): string | null {
  const c = parseColor(input)
  if (!c || !HEX_RE.test((input ?? '').trim())) return null
  return toCss({ ...c, a: 1 })
}

/* ------------------------------------------------------------------ */
/* Accent presets                                                      */
/* ------------------------------------------------------------------ */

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

/* ------------------------------------------------------------------ */
/* Color themes                                                        */
/* ------------------------------------------------------------------ */

export interface ThemePalette {
  /** Islands outer canvas */
  canvas: string
  /** Leftmost repo rail */
  rail: string
  sidebar: string
  /** Main content / window background */
  app: string
  /** Cards, inputs */
  surface: string
  /** Popovers, menus */
  elevated: string
  /** Diff line-number gutter */
  gutter: string
  fg: string
  fgSecondary: string
  fgMuted: string
  fgSubtle: string
  /** Default border; subtle/strong are derived from it */
  border: string
  accent: string
  accentHover: string
  /** Text drawn on top of an accent background */
  accentFg: string
  added: string
  modified: string
  deleted: string
  renamed: string
  untracked: string
  conflict: string
  hl: {
    keyword: string
    string: string
    number: string
    comment: string
    func: string
    type: string
    attr: string
    meta: string
  }
  /** 16 ANSI colors: black, red, green, yellow, blue, magenta, cyan, white, then bright variants */
  ansi: readonly string[]
}

const GITHUB_DARK_ANSI = [
  '#484f58', '#ff7b72', '#3fb950', '#d29922', '#58a6ff', '#bc8cff', '#39c5cf', '#b1bac4',
  '#6e7681', '#ffa198', '#56d364', '#e3b341', '#79c0ff', '#d2a8ff', '#56d4dd', '#f0f6fc'
]
const GITHUB_LIGHT_ANSI = [
  '#24292f', '#cf222e', '#1a7f37', '#9a6700', '#0969da', '#8250df', '#1b7c83', '#6e7781',
  '#57606a', '#a40e26', '#116329', '#633c01', '#218bff', '#a475f9', '#3192aa', '#8c959f'
]
const GITHUB_DARK_HL = {
  keyword: '#ff7b72',
  string: '#a5d6ff',
  number: '#79c0ff',
  comment: '#8b949e',
  func: '#d2a8ff',
  type: '#ffa657',
  attr: '#79c0ff',
  meta: '#7ee787'
}
const GITHUB_LIGHT_HL = {
  keyword: '#cf222e',
  string: '#0a3069',
  number: '#0550ae',
  comment: '#6e7781',
  func: '#8250df',
  type: '#953800',
  attr: '#0550ae',
  meta: '#116329'
}

export const THEME_PALETTES: Record<ColorThemeId, { dark: ThemePalette; light: ThemePalette }> = {
  cleargit: {
    dark: {
      canvas: '#07080b',
      rail: '#090a0d',
      sidebar: '#111318',
      app: '#0c0d10',
      surface: '#151820',
      elevated: '#1b1f29',
      gutter: '#101218',
      fg: '#eceef2',
      fgSecondary: '#a1a7b5',
      fgMuted: '#6e7585',
      fgSubtle: '#4c5261',
      border: 'rgba(255, 255, 255, 0.1)',
      accent: '#6c7bf0',
      accentHover: '#7d8bf5',
      accentFg: '#ffffff',
      added: '#3fb950',
      modified: '#e3b341',
      deleted: '#f85149',
      renamed: '#79c0ff',
      untracked: '#56d364',
      conflict: '#ff7b72',
      hl: { ...GITHUB_DARK_HL, comment: '#6e7681' },
      ansi: GITHUB_DARK_ANSI
    },
    light: {
      canvas: '#eaedf3',
      rail: '#f3f4f6',
      sidebar: '#f8f9fb',
      app: '#ffffff',
      surface: '#ffffff',
      elevated: '#ffffff',
      gutter: '#f8f9fb',
      fg: '#111827',
      fgSecondary: '#4b5563',
      fgMuted: '#6b7280',
      fgSubtle: '#9ca3af',
      border: 'rgba(15, 23, 42, 0.12)',
      accent: '#4f46e5',
      accentHover: '#4338ca',
      accentFg: '#ffffff',
      added: '#1a7f37',
      modified: '#9a6700',
      deleted: '#cf222e',
      renamed: '#0969da',
      untracked: '#1a7f37',
      conflict: '#cf222e',
      hl: GITHUB_LIGHT_HL,
      ansi: GITHUB_LIGHT_ANSI
    }
  },
  github: {
    dark: {
      canvas: '#010409',
      rail: '#010409',
      sidebar: '#151b23',
      app: '#0d1117',
      surface: '#151b23',
      elevated: '#1c2128',
      gutter: '#11161d',
      fg: '#e6edf3',
      fgSecondary: '#9198a1',
      fgMuted: '#6e7681',
      fgSubtle: '#484f58',
      border: '#30363d',
      accent: '#2f81f7',
      accentHover: '#4493f8',
      accentFg: '#ffffff',
      added: '#3fb950',
      modified: '#d29922',
      deleted: '#f85149',
      renamed: '#58a6ff',
      untracked: '#3fb950',
      conflict: '#db6d28',
      hl: GITHUB_DARK_HL,
      ansi: GITHUB_DARK_ANSI
    },
    light: {
      canvas: '#eaeef2',
      rail: '#f6f8fa',
      sidebar: '#f6f8fa',
      app: '#ffffff',
      surface: '#ffffff',
      elevated: '#ffffff',
      gutter: '#f6f8fa',
      fg: '#1f2328',
      fgSecondary: '#59636e',
      fgMuted: '#6e7781',
      fgSubtle: '#818b98',
      border: '#d1d9e0',
      accent: '#0969da',
      accentHover: '#0550ae',
      accentFg: '#ffffff',
      added: '#1a7f37',
      modified: '#9a6700',
      deleted: '#d1242f',
      renamed: '#0969da',
      untracked: '#1a7f37',
      conflict: '#bc4c00',
      hl: GITHUB_LIGHT_HL,
      ansi: GITHUB_LIGHT_ANSI
    }
  },
  one: {
    dark: {
      canvas: '#1b1d23',
      rail: '#1e2227',
      sidebar: '#21252b',
      app: '#282c34',
      surface: '#2c313c',
      elevated: '#353b45',
      gutter: '#282c34',
      fg: '#d7dae0',
      fgSecondary: '#abb2bf',
      fgMuted: '#7f848e',
      fgSubtle: '#5c6370',
      border: '#181a1f',
      accent: '#61afef',
      accentHover: '#74b9f0',
      accentFg: '#282c34',
      added: '#98c379',
      modified: '#e5c07b',
      deleted: '#e06c75',
      renamed: '#61afef',
      untracked: '#98c379',
      conflict: '#d19a66',
      hl: {
        keyword: '#c678dd',
        string: '#98c379',
        number: '#d19a66',
        comment: '#7f848e',
        func: '#61afef',
        type: '#e5c07b',
        attr: '#d19a66',
        meta: '#e06c75'
      },
      ansi: [
        '#3f4451', '#e05561', '#8cc265', '#d18f52', '#4aa5f0', '#c162de', '#42b3c2', '#d7dae0',
        '#4f5666', '#ff616e', '#a5e075', '#f0a45d', '#4dc4ff', '#de73ff', '#4cd1e0', '#e6e6e6'
      ]
    },
    light: {
      canvas: '#e5e5e6',
      rail: '#eaeaeb',
      sidebar: '#f0f0f1',
      app: '#fafafa',
      surface: '#ffffff',
      elevated: '#ffffff',
      gutter: '#f3f3f4',
      fg: '#383a42',
      fgSecondary: '#696c77',
      fgMuted: '#868892',
      fgSubtle: '#a0a1a7',
      border: '#dbdbdc',
      accent: '#4078f2',
      accentHover: '#2f66e0',
      accentFg: '#ffffff',
      added: '#50a14f',
      modified: '#c18401',
      deleted: '#e45649',
      renamed: '#4078f2',
      untracked: '#50a14f',
      conflict: '#986801',
      hl: {
        keyword: '#a626a4',
        string: '#50a14f',
        number: '#986801',
        comment: '#a0a1a7',
        func: '#4078f2',
        type: '#c18401',
        attr: '#986801',
        meta: '#e45649'
      },
      ansi: [
        '#383a42', '#e45649', '#50a14f', '#c18401', '#4078f2', '#a626a4', '#0184bc', '#a0a1a7',
        '#4f525e', '#e06c75', '#98c379', '#e5c07b', '#61afef', '#c678dd', '#56b6c2', '#ffffff'
      ]
    }
  },
  catppuccin: {
    // Mocha
    dark: {
      canvas: '#11111b',
      rail: '#11111b',
      sidebar: '#181825',
      app: '#1e1e2e',
      surface: '#252536',
      elevated: '#313244',
      gutter: '#181825',
      fg: '#cdd6f4',
      fgSecondary: '#a6adc8',
      fgMuted: '#7f849c',
      fgSubtle: '#6c7086',
      border: '#313244',
      accent: '#cba6f7',
      accentHover: '#d6b8fa',
      accentFg: '#1e1e2e',
      added: '#a6e3a1',
      modified: '#f9e2af',
      deleted: '#f38ba8',
      renamed: '#89b4fa',
      untracked: '#94e2d5',
      conflict: '#fab387',
      hl: {
        keyword: '#cba6f7',
        string: '#a6e3a1',
        number: '#fab387',
        comment: '#9399b2',
        func: '#89b4fa',
        type: '#f9e2af',
        attr: '#89dceb',
        meta: '#f38ba8'
      },
      ansi: [
        '#45475a', '#f38ba8', '#a6e3a1', '#f9e2af', '#89b4fa', '#f5c2e7', '#94e2d5', '#bac2de',
        '#585b70', '#f38ba8', '#a6e3a1', '#f9e2af', '#89b4fa', '#f5c2e7', '#94e2d5', '#a6adc8'
      ]
    },
    // Latte
    light: {
      canvas: '#dce0e8',
      rail: '#dce0e8',
      sidebar: '#e6e9ef',
      app: '#eff1f5',
      surface: '#eff1f5',
      elevated: '#eff1f5',
      gutter: '#e6e9ef',
      fg: '#4c4f69',
      fgSecondary: '#5c5f77',
      fgMuted: '#7c7f93',
      fgSubtle: '#9ca0b0',
      border: '#ccd0da',
      accent: '#8839ef',
      accentHover: '#7528e0',
      accentFg: '#ffffff',
      added: '#40a02b',
      modified: '#df8e1d',
      deleted: '#d20f39',
      renamed: '#1e66f5',
      untracked: '#179299',
      conflict: '#fe640b',
      hl: {
        keyword: '#8839ef',
        string: '#40a02b',
        number: '#fe640b',
        comment: '#7c7f93',
        func: '#1e66f5',
        type: '#df8e1d',
        attr: '#04a5e5',
        meta: '#d20f39'
      },
      ansi: [
        '#5c5f77', '#d20f39', '#40a02b', '#df8e1d', '#1e66f5', '#ea76cb', '#179299', '#acb0be',
        '#6c6f85', '#d20f39', '#40a02b', '#df8e1d', '#1e66f5', '#ea76cb', '#179299', '#bcc0cc'
      ]
    }
  },
  notion: {
    dark: {
      canvas: '#141414',
      rail: '#171717',
      sidebar: '#202020',
      app: '#191919',
      surface: '#252525',
      elevated: '#252525',
      gutter: '#1d1d1d',
      fg: '#d4d4d4',
      fgSecondary: '#9b9b9b',
      fgMuted: '#7f7f7f',
      fgSubtle: '#5a5a5a',
      border: 'rgba(255, 255, 255, 0.1)',
      accent: '#2383e2',
      accentHover: '#3a91e6',
      accentFg: '#ffffff',
      added: '#529e72',
      modified: '#ca9849',
      deleted: '#df5452',
      renamed: '#379ad3',
      untracked: '#529e72',
      conflict: '#c77d48',
      hl: {
        keyword: '#9d68d3',
        string: '#529e72',
        number: '#c77d48',
        comment: '#7f7f7f',
        func: '#379ad3',
        type: '#ca9849',
        attr: '#d15796',
        meta: '#ba856f'
      },
      ansi: [
        '#373737', '#df5452', '#529e72', '#ca9849', '#379ad3', '#9d68d3', '#4dab9a', '#d4d4d4',
        '#5a5a5a', '#ff7369', '#6fc290', '#e5b366', '#5fb3e8', '#b78ce6', '#6ccbb5', '#ffffff'
      ]
    },
    light: {
      canvas: '#efefed',
      rail: '#f1f1ef',
      sidebar: '#f7f7f5',
      app: '#ffffff',
      surface: '#ffffff',
      elevated: '#ffffff',
      gutter: '#fbfbfa',
      fg: '#37352f',
      fgSecondary: '#73726e',
      fgMuted: '#9b9a97',
      fgSubtle: '#b4b4b0',
      border: 'rgba(55, 53, 47, 0.13)',
      accent: '#2383e2',
      accentHover: '#0b6bcb',
      accentFg: '#ffffff',
      added: '#448361',
      modified: '#cb912f',
      deleted: '#d44c47',
      renamed: '#337ea9',
      untracked: '#448361',
      conflict: '#d9730d',
      hl: {
        keyword: '#9065b0',
        string: '#448361',
        number: '#d9730d',
        comment: '#9b9a97',
        func: '#337ea9',
        type: '#cb912f',
        attr: '#c14c8a',
        meta: '#9f6b53'
      },
      ansi: [
        '#37352f', '#d44c47', '#448361', '#cb912f', '#337ea9', '#9065b0', '#448a8a', '#787774',
        '#9b9a97', '#e16259', '#4dab9a', '#dfab01', '#529cca', '#9a6dd7', '#4dab9a', '#b4b4b0'
      ]
    }
  }
}

export const COLOR_THEME_IDS: readonly ColorThemeId[] = [
  'cleargit',
  'github',
  'one',
  'catppuccin',
  'notion'
]

/* ------------------------------------------------------------------ */
/* Resolution: theme + accent choice + user overrides -> concrete colors */
/* ------------------------------------------------------------------ */

export interface ResolvedThemeColors {
  isDark: boolean
  palette: ThemePalette
  accent: string
  accentFg: string
  /** CSS custom property name -> value */
  vars: Record<string, string>
}

type ThemeSettingsInput = Pick<AppSettings, 'colorTheme' | 'accentColor' | 'customColors'>

function readSeeds(settings: ThemeSettingsInput, isDark: boolean): CustomColorSeeds {
  const raw = settings.customColors?.[isDark ? 'dark' : 'light'] ?? {}
  const out: CustomColorSeeds = {}
  for (const key of ['background', 'sidebar', 'foreground', 'accent', 'border'] as const) {
    const v = normalizeHexColor(raw[key])
    if (v) out[key] = v
  }
  return out
}

export function getThemePalette(themeId: ColorThemeId | undefined, isDark: boolean): ThemePalette {
  const theme = THEME_PALETTES[themeId ?? 'cleargit'] ?? THEME_PALETTES.cleargit
  return theme[isDark ? 'dark' : 'light']
}

export function resolveThemeColors(
  settings: ThemeSettingsInput,
  isDark: boolean
): ResolvedThemeColors {
  const p: ThemePalette = { ...getThemePalette(settings.colorTheme, isDark) }
  const seeds = readSeeds(settings, isDark)

  if (seeds.background) {
    const bg = seeds.background
    p.app = bg
    p.surface = isDark ? mix(bg, WHITE, 0.05) : bg
    p.elevated = isDark ? mix(bg, WHITE, 0.09) : bg
    p.gutter = isDark ? mix(bg, WHITE, 0.02) : mix(bg, BLACK, 0.025)
    p.canvas = isDark ? mix(bg, BLACK, 0.4) : mix(bg, BLACK, 0.08)
  }
  if (seeds.sidebar) {
    p.sidebar = seeds.sidebar
    p.rail = isDark ? mix(seeds.sidebar, BLACK, 0.25) : mix(seeds.sidebar, BLACK, 0.03)
  }
  if (seeds.foreground) p.fg = seeds.foreground
  if (seeds.background || seeds.foreground) {
    p.fgSecondary = mix(p.fg, p.app, 0.3)
    p.fgMuted = mix(p.fg, p.app, 0.5)
    p.fgSubtle = mix(p.fg, p.app, 0.68)
  }
  if (seeds.border) p.border = seeds.border

  // ---- Legibility floor: every text-like color must stay readable on the theme's backgrounds ----
  const textBgs = [p.app, p.sidebar, p.surface]
  const legible = (color: string, target: number) => ensureContrast(color, textBgs, target, isDark)
  p.fgSecondary = legible(p.fgSecondary, 4.5)
  p.fgMuted = legible(p.fgMuted, 4)
  p.fgSubtle = legible(p.fgSubtle, 2.5)
  p.added = legible(p.added, 4.5)
  p.modified = legible(p.modified, 4.5)
  p.deleted = legible(p.deleted, 4.5)
  p.renamed = legible(p.renamed, 4.5)
  p.untracked = legible(p.untracked, 4.5)
  p.conflict = legible(p.conflict, 4.5)
  p.hl = {
    keyword: legible(p.hl.keyword, 4.5),
    string: legible(p.hl.string, 4.5),
    number: legible(p.hl.number, 4.5),
    comment: legible(p.hl.comment, 3.5),
    func: legible(p.hl.func, 4.5),
    type: legible(p.hl.type, 4.5),
    attr: legible(p.hl.attr, 4.5),
    meta: legible(p.hl.meta, 4.5)
  }

  // ---- Accent: `accent` is used as text / border / indicator; `accentSolid` fills buttons ----
  let accentSource: 'theme' | 'preset' | 'custom' = 'theme'
  let baseAccent = p.accent
  if (seeds.accent) {
    accentSource = 'custom'
    baseAccent = seeds.accent
  } else if (settings.accentColor && settings.accentColor !== 'theme') {
    accentSource = 'preset'
    baseAccent = (ACCENT_PALETTES[settings.accentColor] ?? ACCENT_PALETTES.indigo)[
      isDark ? 'dark' : 'light'
    ].accent
  }
  const accent = legible(baseAccent, 4.5)

  // Dark-on-accent text: the theme's own design (One Dark, Catppuccin Mocha) or a very light custom accent
  const darkestText = relativeLuminance(p.app) < relativeLuminance(p.fg) ? p.app : p.fg
  const darkFgCandidate =
    accentSource === 'theme' && p.accentFg.toLowerCase() !== '#ffffff'
      ? p.accentFg
      : accentSource === 'custom' && relativeLuminance(accent) > 0.4
        ? darkestText
        : null

  let accentSolid: string
  let accentFg: string
  let accentHover: string
  if (darkFgCandidate && contrastRatio(darkFgCandidate, accent) >= 4.5) {
    accentSolid = accent
    accentFg = darkFgCandidate
    accentHover = mix(accent, WHITE, 0.12)
  } else {
    accentSolid = solidForWhiteText(accent)
    accentFg = '#ffffff'
    accentHover = mix(accentSolid, BLACK, 0.12)
  }

  const accentSoft = fade(accent, isDark ? 0.16 : 0.1)
  const selected = fade(accent, isDark ? 0.18 : 0.11)
  const hunkBg = fade(accent, isDark ? 0.08 : 0.06)

  const statusBg = isDark ? 0.14 : 0.11
  const statusWord = isDark ? 0.34 : 0.24

  const vars: Record<string, string> = {
    '--bg-canvas': p.canvas,
    '--bg-rail': p.rail,
    '--bg-sidebar': p.sidebar,
    '--bg-app': p.app,
    '--bg-surface': p.surface,
    '--bg-elevated': p.elevated,
    '--bg-hover': fade(p.fg, isDark ? 0.05 : 0.045),
    '--bg-active': fade(p.fg, isDark ? 0.085 : 0.08),
    '--bg-selected': selected,

    '--fg-primary': p.fg,
    '--fg-secondary': p.fgSecondary,
    '--fg-muted': p.fgMuted,
    '--fg-subtle': p.fgSubtle,
    '--fg-inverse': p.app,

    '--border-subtle': fade(p.border, 0.65),
    '--border-default': p.border,
    '--border-strong': mix(p.border, p.fg, 0.08),

    '--accent': accent,
    '--accent-hover': accentHover,
    '--accent-soft': accentSoft,
    '--accent-fg': accentFg,
    '--accent-solid': accentSolid,

    '--status-added': p.added,
    '--status-added-bg': fade(p.added, statusBg),
    '--status-added-word': fade(p.added, statusWord),
    '--status-modified': p.modified,
    '--status-modified-bg': fade(p.modified, statusBg),
    '--status-deleted': p.deleted,
    '--status-deleted-bg': fade(p.deleted, statusBg),
    '--status-deleted-word': fade(p.deleted, statusWord),
    '--status-deleted-solid': solidForWhiteText(p.deleted),
    '--status-renamed': p.renamed,
    '--status-renamed-bg': fade(p.renamed, statusBg),
    '--status-untracked': p.untracked,
    '--status-untracked-bg': fade(p.untracked, isDark ? 0.14 : 0.1),
    '--status-conflict': p.conflict,
    '--status-conflict-bg': fade(p.conflict, isDark ? 0.18 : 0.16),

    '--diff-hunk-bg': hunkBg,
    '--diff-gutter-bg': p.gutter,
    '--diff-empty-bg': fade(p.fg, isDark ? 0.018 : 0.025),

    '--hl-keyword': p.hl.keyword,
    '--hl-string': p.hl.string,
    '--hl-number': p.hl.number,
    '--hl-comment': p.hl.comment,
    '--hl-func': p.hl.func,
    '--hl-type': p.hl.type,
    '--hl-attr': p.hl.attr,
    '--hl-meta': p.hl.meta
  }

  return { isDark, palette: p, accent, accentFg, vars }
}

/** Frosted-glass surfaces: translucent theme surfaces over a soft canvas gradient. */
export function resolveGlassColors(
  colors: ResolvedThemeColors,
  intensityPercent: number
): Record<string, string> {
  const { palette: p, isDark } = colors
  const t = Math.min(100, Math.max(10, intensityPercent)) / 100
  return {
    '--glass-blur': `${Math.round(8 + t * 18)}px`,
    '--glass-canvas-a': isDark ? mix(p.canvas, p.sidebar, 0.5) : mix(p.canvas, BLACK, 0.03),
    '--glass-canvas-b': isDark ? mix(p.sidebar, p.surface, 0.5) : mix(p.canvas, p.app, 0.4),
    '--bg-rail': fade(p.rail, 0.86 - t * 0.28),
    '--bg-sidebar': fade(p.sidebar, 0.88 - t * 0.28),
    '--bg-app': fade(p.app, isDark ? 0.9 - t * 0.26 : 0.92 - t * 0.24),
    '--bg-surface': fade(p.surface, 0.86 - t * 0.26),
    '--bg-elevated': fade(p.elevated, 0.76 - t * 0.3)
  }
}

/** Opaque window background used by the main process (BrowserWindow backgroundColor). */
export function resolveWindowBaseColor(
  settings: ThemeSettingsInput & Pick<AppSettings, 'glassEnabled' | 'layoutMode' | 'glassIntensity'>,
  isDark: boolean
): string {
  const colors = resolveThemeColors(settings, isDark)
  if (settings.glassEnabled) {
    return resolveGlassColors(colors, settings.glassIntensity ?? 55)['--glass-canvas-a']
  }
  return settings.layoutMode === 'islands' ? colors.palette.canvas : colors.palette.app
}
