import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Compass,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileDiff,
  GitBranch,
  Globe,
  HardDrive,
  Info,
  Keyboard,
  Minus,
  Monitor,
  Moon,
  Network,
  Package,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Settings,
  Sparkles,
  Sun
} from 'lucide-react'
import {
  UPDATE_CHECK_TIMEOUT,
  UPDATE_DOWNLOAD_TIMEOUT,
  type AppRuntimeInfo
} from '@shared/updater-types'
import {
  DEFAULT_SETTINGS,
  LIQUID_GLASS_INTENSITY,
  type AccentChoice,
  type ColorThemeId,
  type CommitActionMode,
  type CustomColorSeeds,
  type ForgeTokensConfig,
  type MonoFontPreset,
  type RepoColorStyle,
  type TerminalPreference,
  type ThemeMode,
  type ToolbarItemsConfig,
  type UiFontPreset
} from '@shared/settings-types'
import { useAppStore, type SettingsTab } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { ClearGitMark } from '@renderer/components/ui/BrandLogo'
import { MarkdownBody } from '@renderer/components/ui/MarkdownBody'
import { AiSettingsPanel } from '@renderer/components/modals/AiSettingsPanel'
import { NetworkSettingsPanel } from '@renderer/components/modals/NetworkSettingsPanel'
import { StorageSettingsPanel } from '@renderer/components/modals/StorageSettingsPanel'
import { DialogCloseButton } from '@renderer/components/modals/DialogCloseButton'
import { SettingsSearch, type SettingsSearchTarget } from '@renderer/components/modals/SettingsSearch'
import {
  AppSelect,
  AppSwitch,
  Button,
  FontPicker,
  type FontPresetItem
} from '@renderer/components/ui/primitives'
import {
  ACCENT_PALETTES,
  applyAppearanceToDocument,
  resolveMonoFontFamily,
  resolveSettingsMonoFontFamily,
  resolveTheme,
  resolveUiFontFamily
} from '@renderer/utils/appearance'
import { cn, REPO_AVATAR_PALETTES } from '@renderer/utils/cn'
import {
  COLOR_THEME_IDS,
  getThemePalette,
  normalizeHexColor,
  resolveThemeColors
} from '@shared/themes'

type CustomColorKey = keyof CustomColorSeeds
const CUSTOM_COLOR_KEYS: readonly CustomColorKey[] = [
  'background',
  'sidebar',
  'foreground',
  'accent',
  'border'
]

/**
 * One editable seed color. Typing stays local (isolated from the settings modal);
 * the value is committed on blur / Enter, or when the native color picker closes.
 */
const CustomColorRow = memo(function CustomColorRow({
  colorKey,
  label,
  value,
  fallback,
  resetLabel,
  onCommit
}: {
  colorKey: CustomColorKey
  label: string
  value: string | undefined
  fallback: string
  resetLabel: string
  onCommit: (key: CustomColorKey, value: string | undefined) => void
}) {
  const [draft, setDraft] = useState(value ?? '')
  const pickerRef = useRef<HTMLInputElement>(null)
  const latestRef = useRef({ value, onCommit })
  latestRef.current = { value, onCommit }

  useEffect(() => setDraft(value ?? ''), [value])

  useEffect(() => {
    const el = pickerRef.current
    if (!el) return
    const handleChange = () => {
      const next = normalizeHexColor(el.value)
      if (next && next !== latestRef.current.value) latestRef.current.onCommit(colorKey, next)
    }
    el.addEventListener('change', handleChange)
    return () => el.removeEventListener('change', handleChange)
  }, [colorKey])

  const commitText = () => {
    const raw = draft.trim()
    if (!raw) {
      if (value) onCommit(colorKey, undefined)
      return
    }
    const next = normalizeHexColor(raw.startsWith('#') ? raw : `#${raw}`)
    if (next) {
      setDraft(next)
      if (next !== value) onCommit(colorKey, next)
    } else {
      setDraft(value ?? '')
    }
  }

  const shown = normalizeHexColor(draft) ?? value ?? fallback
  const fallbackHex = normalizeHexColor(fallback)

  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="w-[64px] shrink-0 truncate text-xs text-fg-secondary">{label}</span>
      <label
        className="relative h-7 w-7 shrink-0 cursor-pointer overflow-hidden rounded-md border border-border-default focus-within:border-accent focus-within:ring-1 focus-within:ring-accent"
        style={{ backgroundColor: shown }}
      >
        <input
          ref={pickerRef}
          type="color"
          value={normalizeHexColor(shown) ?? fallbackHex ?? '#000000'}
          onChange={(e) => setDraft(e.target.value)}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      </label>
      <input
        type="text"
        value={draft}
        maxLength={9}
        spellCheck={false}
        placeholder={fallbackHex ?? ''}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commitText}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') commitText()
        }}
        className="h-7 min-w-0 flex-1 rounded-md border border-border-default bg-bg-surface px-2 font-mono text-[11px] text-fg-primary placeholder:text-fg-subtle focus:border-accent focus:outline-none"
      />
      <button
        type="button"
        title={resetLabel}
        aria-label={resetLabel}
        disabled={!value}
        onClick={() => onCommit(colorKey, undefined)}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg-primary disabled:pointer-events-none disabled:opacity-0"
      >
        <RotateCcw className="h-3.5 w-3.5" />
      </button>
    </div>
  )
})

const UI_FONT_SIZES = [12, 13, 14, 15, 16]
const CODE_FONT_SIZES = [11, 12, 13, 14, 15, 16, 18]
const FALLBACK_REPO_URL = 'https://github.com/H0308/clear-git'

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let idx = 0
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024
    idx += 1
  }
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`
}

function formatIsoTime(iso: string, locale: string, includeTime = false): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return includeTime
    ? date.toLocaleString(locale === 'zh-CN' ? 'zh-CN' : 'en-US', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      })
    : date.toLocaleDateString(locale === 'zh-CN' ? 'zh-CN' : 'en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric'
      })
}

const ForgeCredentialInput = memo(function ForgeCredentialInput({
  field,
  value,
  type,
  placeholder,
  className,
  onCommit
}: {
  field: keyof ForgeTokensConfig
  value: string
  type: 'text' | 'password'
  placeholder: string
  className: string
  onCommit: (field: keyof ForgeTokensConfig, value: string) => void
}) {
  const [draft, setDraft] = useState(value)
  const pending = useRef<string | null>(null)
  const commitDraft = useCallback(() => {
    if (pending.current === null) return
    const next = pending.current
    pending.current = null
    onCommit(field, next)
  }, [field, onCommit])

  useEffect(() => {
    if (pending.current === null) setDraft(value)
  }, [value])
  useEffect(() => commitDraft, [commitDraft])
  return (
    <input
      type={type}
      value={draft}
      maxLength={4096}
      placeholder={placeholder}
      className={className}
      onChange={(event) => {
        pending.current = event.currentTarget.value
        setDraft(event.currentTarget.value)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          commitDraft()
        }
      }}
      onBlur={commitDraft}
    />
  )
})

export function SettingsModal() {
  const { t, fmt, locale } = useI18n()
  const open = useAppStore((s) => s.settingsModalOpen)
  const setOpen = useAppStore((s) => s.setSettingsModalOpen)
  const tab = useAppStore((s) => s.settingsModalTab)
  const setTab = useAppStore((s) => s.setSettingsModalTab)
  const settings = useAppStore((s) => s.settings)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const updateState = useAppStore((s) => s.updateState)
  const reloadActiveDiff = useAppStore((s) => s.reloadActiveDiff)
  const loadCommitGraph = useAppStore((s) => s.loadCommitGraph)
  const detectForgeTarget = useAppStore((s) => s.detectForgeTarget)
  const commitForgeCredential = useCallback(async (field: keyof ForgeTokensConfig, value: string) => {
    const tokens = useAppStore.getState().settings.forgeTokens
    if (tokens[field] === value) return
    await updateSettings({ forgeTokens: { ...tokens, [field]: value } })
    if (field === 'gitlabHosts') await detectForgeTarget()
  }, [updateSettings, detectForgeTarget])
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const pushToast = useAppStore((s) => s.pushToast)
  const setOnboardingModalOpen = useAppStore((s) => s.setOnboardingModalOpen)

  const [tabAnimKey, setTabAnimKey] = useState(0)
  const [searchTarget, setSearchTarget] = useState<SettingsSearchTarget | null>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const [gitName, setGitName] = useState('')
  const [gitEmail, setGitEmail] = useState('')
  const [identitySaving, setIdentitySaving] = useState(false)
  const [systemFonts, setSystemFonts] = useState<string[]>([])
  const [loadingFonts, setLoadingFonts] = useState(false)
  const [glassSlider, setGlassSlider] = useState(settings.glassIntensity ?? 55)
  const [customColorsOpen, setCustomColorsOpen] = useState(false)
  const glassReadout = glassSlider === LIQUID_GLASS_INTENSITY ? t.settings.glassLiquid : `${glassSlider}%`

  useEffect(() => {
    setGlassSlider(settings.glassIntensity ?? 55)
  }, [settings.glassIntensity])
  const [showToken, setShowToken] = useState<Record<string, boolean>>({})
  const [testingForge, setTestingForge] = useState<string | null>(null)
  const [forgeStatusMsg, setForgeStatusMsg] = useState<
    Record<string, { ok: boolean; text: string }>
  >({})
  const [appInfo, setAppInfo] = useState<AppRuntimeInfo | null>(null)
  const [updaterActionBusy, setUpdaterActionBusy] = useState(false)

  useEffect(() => {
    if (!open || !searchTarget || searchTarget.tab !== tab) return
    const content = contentRef.current
    const target =
      content?.querySelector<HTMLElement>(`[data-setting="${searchTarget.key}"]`) ??
      content?.querySelector<HTMLElement>(`[data-setting="${searchTarget.anchor}"]`)
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'start' })
    setSearchTarget(null)
  }, [open, searchTarget, tab])

  useEffect(() => {
    if (!open || tab !== 'about') return
    let cancelled = false
    if (!appInfo && typeof window.gitDesktop.getAppInfo === 'function') {
      void window.gitDesktop.getAppInfo().then((info) => {
        if (!cancelled) setAppInfo(info)
      })
    }
    return () => {
      cancelled = true
    }
  }, [open, tab, appInfo])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    const timer = setTimeout(() => {
      void window.gitDesktop.getGlobalGitIdentity().then((res) => {
        if (!cancelled && res.ok && res.data) {
          setGitName((prev) => (prev === res.data!.userName ? prev : res.data!.userName))
          setGitEmail((prev) => (prev === res.data!.userEmail ? prev : res.data!.userEmail))
        }
      })
      if (systemFonts.length === 0) {
        setLoadingFonts(true)
        void window.gitDesktop
          .listSystemFonts()
          .then((fonts) => {
            if (!cancelled) setSystemFonts(fonts)
          })
          .finally(() => {
            if (!cancelled) setLoadingFonts(false)
          })
      }
    }, 200)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [open, systemFonts.length])

  const uiPresets = useMemo<FontPresetItem[]>(
    () => [
      {
        id: 'system',
        label: t.settings.uiFontSystem,
        fontFamilyPreview: resolveUiFontFamily('system', '')
      },
      {
        id: 'pingfang',
        label: t.settings.uiFontPingfang,
        fontFamilyPreview: resolveUiFontFamily('pingfang', '')
      },
      {
        id: 'yahei',
        label: t.settings.uiFontYahei,
        fontFamilyPreview: resolveUiFontFamily('yahei', '')
      },
      {
        id: 'rounded',
        label: t.settings.uiFontRounded,
        fontFamilyPreview: resolveUiFontFamily('rounded', '')
      }
    ],
    [t]
  )

  const monoPresets = useMemo<FontPresetItem[]>(
    () => [
      {
        id: 'jetbrains',
        label: t.settings.monoFontJetbrains,
        fontFamilyPreview: resolveMonoFontFamily('jetbrains', '')
      },
      {
        id: 'cascadia',
        label: t.settings.monoFontCascadia,
        fontFamilyPreview: resolveMonoFontFamily('cascadia', '')
      },
      {
        id: 'fira',
        label: t.settings.monoFontFira,
        fontFamilyPreview: resolveMonoFontFamily('fira', '')
      },
      {
        id: 'consolas',
        label: t.settings.monoFontConsolas,
        fontFamilyPreview: resolveMonoFontFamily('consolas', '')
      }
    ],
    [t]
  )

  // Preset ids are the font family names themselves; '' (follow UI font) is stored as an empty string.
  const monoFallbackPresets = useMemo<FontPresetItem[]>(() => {
    const uiStack = resolveUiFontFamily(settings.uiFontPreset, settings.uiCustomFont)
    return [
      { id: '', label: t.settings.monoFallbackFollowUi, fontFamilyPreview: uiStack },
      ...['PingFang SC', 'Microsoft YaHei UI', 'Sarasa Mono SC'].map((name) => ({
        id: name,
        label: name,
        fontFamilyPreview: `"${name}", ${uiStack}`
      }))
    ]
  }, [t, settings.uiFontPreset, settings.uiCustomFont])

  const selectedMonoFallbackLabel = settings.monoFallbackFont || t.settings.monoFallbackFollowUi

  const selectedUiFontLabel =
    settings.uiFontPreset === 'custom' && settings.uiCustomFont
      ? settings.uiCustomFont
      : (uiPresets.find((p) => p.id === settings.uiFontPreset)?.label ?? t.settings.uiFontSystem)

  const selectedMonoFontLabel =
    settings.monoFontPreset === 'custom' && settings.monoCustomFont
      ? settings.monoCustomFont
      : (monoPresets.find((p) => p.id === settings.monoFontPreset)?.label ??
        t.settings.monoFontJetbrains)

  const saveIdentity = async () => {
    setIdentitySaving(true)
    try {
      const res = await window.gitDesktop.setGlobalGitIdentity({
        userName: gitName,
        userEmail: gitEmail
      })
      handleGitResult(res, t.toast.gitIdentitySaved)
    } finally {
      setIdentitySaving(false)
    }
  }

  const resetAppearance = async () => {
    await updateSettings({
      theme: DEFAULT_SETTINGS.theme,
      colorTheme: DEFAULT_SETTINGS.colorTheme,
      accentColor: DEFAULT_SETTINGS.accentColor,
      customColors: { light: {}, dark: {} },
      showRepoIcons: DEFAULT_SETTINGS.showRepoIcons,
      repoColorStyle: DEFAULT_SETTINGS.repoColorStyle,
      layoutMode: DEFAULT_SETTINGS.layoutMode,
      repoNavPosition: DEFAULT_SETTINGS.repoNavPosition,
      islandRadius: DEFAULT_SETTINGS.islandRadius,
      glassEnabled: DEFAULT_SETTINGS.glassEnabled,
      glassIntensity: DEFAULT_SETTINGS.glassIntensity,
      zoomFactor: DEFAULT_SETTINGS.zoomFactor,
      toolbarItems: { ...DEFAULT_SETTINGS.toolbarItems },
      uiFontPreset: DEFAULT_SETTINGS.uiFontPreset,
      uiCustomFont: '',
      uiFontSize: DEFAULT_SETTINGS.uiFontSize,
      monoFontPreset: DEFAULT_SETTINGS.monoFontPreset,
      monoCustomFont: '',
      monoFallbackFont: DEFAULT_SETTINGS.monoFallbackFont,
      codeFontSize: DEFAULT_SETTINGS.codeFontSize
    })
    pushToast({ kind: 'info', title: t.toast.appearanceReset })
  }

  const resolvedTheme = resolveTheme(settings.theme)
  const isDarkMode = resolvedTheme === 'dark'
  const themePalette = getThemePalette(settings.colorTheme, isDarkMode)
  const accentOptions: Array<{ id: AccentChoice; label: string; swatch: string; checkColor?: string }> = [
    { id: 'theme', label: t.settings.accentTheme, swatch: themePalette.accent, checkColor: themePalette.accentFg },
    { id: 'indigo', label: t.settings.accentIndigo, swatch: ACCENT_PALETTES.indigo[resolvedTheme].swatch },
    { id: 'blue', label: t.settings.accentBlue, swatch: ACCENT_PALETTES.blue[resolvedTheme].swatch },
    { id: 'emerald', label: t.settings.accentEmerald, swatch: ACCENT_PALETTES.emerald[resolvedTheme].swatch },
    { id: 'teal', label: t.settings.accentTeal, swatch: ACCENT_PALETTES.teal[resolvedTheme].swatch },
    { id: 'amber', label: t.settings.accentAmber, swatch: ACCENT_PALETTES.amber[resolvedTheme].swatch },
    { id: 'rose', label: t.settings.accentRose, swatch: ACCENT_PALETTES.rose[resolvedTheme].swatch },
    { id: 'slate', label: t.settings.accentSlate, swatch: ACCENT_PALETTES.slate[resolvedTheme].swatch }
  ]

  const colorThemeLabels: Record<ColorThemeId, string> = {
    cleargit: t.settings.colorThemeCleargit,
    github: 'GitHub',
    one: 'One',
    catppuccin: 'Catppuccin',
    notion: t.settings.colorThemeNotion
  }

  const customColorLabels: Record<CustomColorKey, string> = {
    background: t.settings.customColorBackground,
    sidebar: t.settings.customColorSidebar,
    foreground: t.settings.customColorForeground,
    accent: t.settings.customColorAccent,
    border: t.settings.customColorBorder
  }
  const customColorMode = isDarkMode ? 'dark' : 'light'
  const customColors = settings.customColors ?? DEFAULT_SETTINGS.customColors
  const currentSeeds = customColors[customColorMode] ?? {}
  const overrideCount = CUSTOM_COLOR_KEYS.filter((k) => currentSeeds[k]).length
  // What each seed resolves to without the user's overrides (shown as placeholder / swatch fallback)
  const seedFallbacks = useMemo(() => {
    const base = resolveThemeColors(
      { colorTheme: settings.colorTheme, accentColor: settings.accentColor, customColors: { light: {}, dark: {} } },
      isDarkMode
    )
    return {
      background: base.palette.app,
      sidebar: base.palette.sidebar,
      foreground: base.palette.fg,
      accent: base.accent,
      border: base.palette.border
    } satisfies Record<CustomColorKey, string>
  }, [settings.colorTheme, settings.accentColor, isDarkMode])

  const commitCustomColor = useCallback(
    (key: CustomColorKey, value: string | undefined) => {
      const nextSeeds: CustomColorSeeds = { ...currentSeeds }
      if (value) nextSeeds[key] = value
      else delete nextSeeds[key]
      void updateSettings({ customColors: { ...customColors, [customColorMode]: nextSeeds } })
    },
    [currentSeeds, customColors, customColorMode, updateSettings]
  )

  const showRepoIcons = settings.showRepoIcons ?? true

  const repoColorOptions: Array<{ id: RepoColorStyle; label: string; swatches: readonly string[] }> = [
    { id: 'elegant', label: t.settings.repoColorElegant, swatches: REPO_AVATAR_PALETTES.elegant.slice(0, 4) },
    { id: 'vibrant', label: t.settings.repoColorVibrant, swatches: REPO_AVATAR_PALETTES.vibrant.slice(0, 4) },
    { id: 'pastel', label: t.settings.repoColorPastel, swatches: REPO_AVATAR_PALETTES.pastel.slice(0, 4) },
    { id: 'ocean', label: t.settings.repoColorOcean, swatches: REPO_AVATAR_PALETTES.ocean.slice(0, 4) },
    { id: 'monochrome', label: t.settings.repoColorMono, swatches: REPO_AVATAR_PALETTES.monochrome.slice(0, 4) }
  ]

  const hasUpdate =
    updateState?.status === 'available' || updateState?.status === 'downloaded'

  const navItems: Array<{ id: SettingsTab; label: string; icon: JSX.Element; dot?: boolean }> = [
    { id: 'appearance', label: t.settings.tabAppearance, icon: <Palette className="h-4 w-4" /> },
    { id: 'diff', label: t.settings.tabDiff, icon: <FileDiff className="h-4 w-4" /> },
    { id: 'git', label: t.settings.tabGit, icon: <GitBranch className="h-4 w-4" /> },
    { id: 'forge', label: t.settings.tabForge, icon: <Globe className="h-4 w-4" /> },
    { id: 'ai', label: t.settings.tabAi, icon: <Sparkles className="h-4 w-4" /> },
    { id: 'general', label: t.settings.tabGeneral, icon: <Keyboard className="h-4 w-4" /> },
    { id: 'network', label: t.settings.tabNetwork, icon: <Network className="h-4 w-4" /> },
    { id: 'storage', label: t.settings.tabStorage, icon: <HardDrive className="h-4 w-4" /> },
    {
      id: 'about',
      label: t.settings.tabAbout,
      icon: <Info className="h-4 w-4" />,
      dot: hasUpdate
    }
  ]

  const handleCheckUpdates = async () => {
    if (typeof window.gitDesktop.updaterCheck !== 'function') {
      pushToast({ kind: 'info', title: t.settings.updateRestartRequired })
      return
    }
    setUpdaterActionBusy(true)
    try {
      await window.gitDesktop.updaterCheck()
    } finally {
      setUpdaterActionBusy(false)
    }
  }

  const handleDownloadUpdate = async () => {
    if (typeof window.gitDesktop.updaterDownload !== 'function') {
      pushToast({ kind: 'info', title: t.settings.updateRestartRequired })
      return
    }
    setUpdaterActionBusy(true)
    try {
      const res = await window.gitDesktop.updaterDownload()
      if (!res.ok && res.error?.rawMessage !== UPDATE_DOWNLOAD_TIMEOUT) {
        handleGitResult(res)
      }
    } finally {
      setUpdaterActionBusy(false)
    }
  }

  const handleInstallUpdate = async () => {
    if (typeof window.gitDesktop.updaterInstall !== 'function') {
      pushToast({ kind: 'info', title: t.settings.updateRestartRequired })
      return
    }
    await window.gitDesktop.updaterInstall()
  }

  const themeOptions: Array<{ mode: ThemeMode; label: string; icon: JSX.Element }> = [
    { mode: 'dark', label: t.settings.themeDark, icon: <Moon className="h-4 w-4" /> },
    { mode: 'light', label: t.settings.themeLight, icon: <Sun className="h-4 w-4" /> },
    { mode: 'system', label: t.settings.themeSystem, icon: <Monitor className="h-4 w-4" /> }
  ]

  const openTab = (nextTab: SettingsTab) => {
    if (tab === nextTab) return
    setTab(nextTab)
    setTabAnimKey((key) => key + 1)
  }

  const openSearchResult = (target: SettingsSearchTarget) => {
    openTab(target.tab)
    setSearchTarget({ tab: target.tab, key: target.key, anchor: target.anchor })
  }

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/48 ui-overlay-anim" />
        <Dialog.Content className="ui-dialog-anim pointer-events-auto flex h-[620px] max-h-[88vh] w-[780px] max-w-[92vw] overflow-hidden rounded-xl border border-border-default bg-bg-elevated shadow-modal focus:outline-none">
          {/* Left Settings Nav */}
          <div className="glass-pane-tint flex w-[204px] shrink-0 flex-col border-r border-border-subtle bg-bg-sidebar p-3">
            <div className="mb-3 flex items-center gap-2 px-2 py-1 text-sm font-semibold text-fg-primary">
              <Settings className="h-4 w-4 text-accent" />
              <Dialog.Title>{t.settings.title}</Dialog.Title>
            </div>
            <SettingsSearch categories={navItems} onSelect={openSearchResult}>
              <div className="space-y-0.5">
                {navItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => openTab(item.id)}
                    className={cn(
                      'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors text-left',
                      tab === item.id
                        ? 'bg-bg-selected text-fg-primary'
                        : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                    )}
                  >
                    <span className={tab === item.id ? 'text-accent' : 'text-fg-muted'}>
                      {item.icon}
                    </span>
                    <span className="truncate flex-1">{item.label}</span>
                    {item.dot && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />}
                  </button>
                ))}
              </div>
            </SettingsSearch>
          </div>

          {/* Right Settings Content */}
          <div className="glass-pane-clear flex flex-1 flex-col min-w-0 bg-bg-app">
            <div className="flex h-11 shrink-0 items-center justify-between border-b border-border-subtle px-5">
              <span className="text-sm font-semibold text-fg-primary">
                {navItems.find((i) => i.id === tab)?.label}
              </span>
              <DialogCloseButton />
            </div>

            <div
              key={tabAnimKey}
              ref={contentRef}
              className={cn(
                'settings-content flex-1 overflow-y-auto p-5 space-y-5',
                tabAnimKey > 0 && 'ui-overlay-anim'
              )}
            >
              {/* TAB 1: APPEARANCE & FONTS */}
              {tab === 'appearance' && (
                <>
                  {/* Theme Mode */}
                  <section data-setting="themeLabel" tabIndex={-1} className="space-y-2">
                    <div>
                      <div className="text-xs font-semibold text-fg-primary">
                        {t.settings.themeLabel}
                      </div>
                      <p className="mt-0.5 text-2xs text-fg-muted">{t.settings.themeDesc}</p>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {themeOptions.map((opt) => {
                        const active = settings.theme === opt.mode
                        return (
                          <button
                            key={opt.mode}
                            type="button"
                            onClick={() => void updateSettings({ theme: opt.mode })}
                            className={cn(
                              'ui-press flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium',
                              active
                                ? 'border-accent bg-accent-soft text-accent'
                                : 'border-border-default bg-bg-surface text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                            )}
                          >
                            {opt.icon}
                            <span>{opt.label}</span>
                          </button>
                        )
                      })}
                    </div>
                  </section>

                  {/* Color Theme Presets */}
                  <section data-setting="colorThemeLabel" tabIndex={-1} className="space-y-2 border-t border-border-subtle pt-4">
                    <div>
                      <div className="text-xs font-semibold text-fg-primary">
                        {t.settings.colorThemeLabel}
                      </div>
                      <p className="mt-0.5 text-2xs text-fg-muted">{t.settings.colorThemeDesc}</p>
                    </div>
                    <div className="grid grid-cols-5 gap-2">
                      {COLOR_THEME_IDS.map((id) => {
                        const active = settings.colorTheme === id
                        const pal = getThemePalette(id, isDarkMode)
                        return (
                          <button
                            key={id}
                            type="button"
                            onClick={() => void updateSettings({ colorTheme: id })}
                            className={cn(
                              'ui-press flex min-w-0 flex-col gap-1.5 rounded-lg border p-1.5 text-[11px] font-medium',
                              active
                                ? 'border-accent bg-accent-soft text-fg-primary'
                                : 'border-border-subtle bg-bg-surface text-fg-secondary hover:border-border-default hover:bg-bg-hover hover:text-fg-primary'
                            )}
                          >
                            <span
                              className="flex h-11 w-full overflow-hidden rounded-md"
                              style={{ backgroundColor: pal.app, boxShadow: `inset 0 0 0 1px ${pal.border}` }}
                            >
                              <span className="w-[30%] shrink-0" style={{ backgroundColor: pal.sidebar }} />
                              <span className="flex min-w-0 flex-1 flex-col justify-center gap-1 px-1.5">
                                <span className="h-1 w-3/4 rounded-full" style={{ backgroundColor: pal.fg }} />
                                <span className="h-1 w-1/2 rounded-full" style={{ backgroundColor: pal.fgMuted }} />
                                <span className="mt-0.5 h-1.5 w-5 rounded-full" style={{ backgroundColor: pal.accent }} />
                              </span>
                            </span>
                            <span className="truncate text-center">{colorThemeLabels[id]}</span>
                          </button>
                        )
                      })}
                    </div>
                  </section>

                  {/* Accent Color Swatches */}
                  <section data-setting="accentLabel" tabIndex={-1} className="space-y-2 border-t border-border-subtle pt-4">
                    <div className="text-xs font-semibold text-fg-primary">
                      {t.settings.accentLabel}
                    </div>
                    <div className="grid grid-cols-8 gap-1.5">
                      {accentOptions.map((opt) => {
                        const active = settings.accentColor === opt.id
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => void updateSettings({ accentColor: opt.id })}
                            className={cn(
                              'ui-press flex flex-col items-center gap-1.5 rounded-lg border px-1.5 py-2 text-[11px] font-medium',
                              active
                                ? 'border-accent bg-accent-soft text-fg-primary'
                                : 'border-border-subtle bg-bg-surface text-fg-secondary hover:border-border-default hover:bg-bg-hover hover:text-fg-primary'
                            )}
                          >
                            <span
                              className="flex h-5 w-5 items-center justify-center rounded-full shadow-sm"
                              style={{ backgroundColor: opt.swatch }}
                            >
                              {active && (
                                <Check
                                  className="h-3 w-3 stroke-[2.5]"
                                  style={{ color: opt.checkColor ?? '#ffffff' }}
                                />
                              )}
                            </span>
                            <span className="truncate max-w-full">{opt.label}</span>
                          </button>
                        )
                      })}
                    </div>
                  </section>

                  {/* Custom Color Overrides (per light / dark) */}
                  <section data-setting="customColorsLabel" tabIndex={-1} className="space-y-2 border-t border-border-subtle pt-4">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setCustomColorsOpen((v) => !v)}
                        className="flex min-w-0 items-center gap-1.5 text-left"
                      >
                        <ChevronDown
                          className={cn(
                            'h-3.5 w-3.5 shrink-0 text-fg-muted transition-transform duration-150',
                            !customColorsOpen && '-rotate-90'
                          )}
                        />
                        <span className="text-xs font-semibold text-fg-primary">
                          {t.settings.customColorsLabel}
                        </span>
                        {overrideCount > 0 && (
                          <span className="rounded-full bg-accent-soft px-1.5 py-0.5 font-mono text-[10px] text-accent">
                            {overrideCount}
                          </span>
                        )}
                      </button>
                      {customColorsOpen && overrideCount > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            void updateSettings({
                              customColors: { ...customColors, [customColorMode]: {} }
                            })
                          }
                          className="inline-flex shrink-0 items-center gap-1 text-2xs text-fg-secondary hover:text-accent"
                        >
                          <RotateCcw className="h-3 w-3" />
                          {t.settings.customColorsResetAll}
                        </button>
                      )}
                    </div>
                    {customColorsOpen && (
                      <div className="space-y-2.5">
                        <p className="text-2xs text-fg-muted">
                          {isDarkMode
                            ? t.settings.customColorsEditingDark
                            : t.settings.customColorsEditingLight}
                          {' · '}
                          {t.settings.customColorsDesc}
                        </p>
                        <div className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
                          {CUSTOM_COLOR_KEYS.map((key) => (
                            <CustomColorRow
                              key={`${customColorMode}-${key}`}
                              colorKey={key}
                              label={customColorLabels[key]}
                              value={currentSeeds[key]}
                              fallback={seedFallbacks[key]}
                              resetLabel={t.settings.customColorReset}
                              onCommit={commitCustomColor}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </section>

                  {/* Project Icon: visibility switch + color palette */}
                  <section data-setting="repoIconLabel" tabIndex={-1} className="space-y-2 border-t border-border-subtle pt-4">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-fg-primary">
                          {t.settings.repoIconLabel}
                        </div>
                        <p className="mt-0.5 text-2xs text-fg-muted">
                          {showRepoIcons ? t.settings.repoColorDesc : t.settings.repoIconOffDesc}
                        </p>
                      </div>
                      <AppSwitch
                        checked={showRepoIcons}
                        onCheckedChange={(checked) => void updateSettings({ showRepoIcons: checked })}
                      />
                    </div>
                    <div
                      className={cn(
                        'grid grid-cols-5 gap-2 transition-opacity',
                        !showRepoIcons && 'pointer-events-none opacity-45'
                      )}
                      aria-disabled={!showRepoIcons}
                    >
                      {repoColorOptions.map((opt) => {
                        const active = (settings.repoColorStyle ?? 'elegant') === opt.id
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={!showRepoIcons}
                            onClick={() => void updateSettings({ repoColorStyle: opt.id })}
                            className={cn(
                              'ui-press flex flex-col items-center gap-2 rounded-lg border px-2 py-2.5 text-[11px] font-medium',
                              active
                                ? 'border-accent bg-accent-soft text-fg-primary'
                                : 'border-border-subtle bg-bg-surface text-fg-secondary hover:border-border-default hover:bg-bg-hover hover:text-fg-primary'
                            )}
                          >
                            <div className="grid grid-cols-2 gap-1">
                              {opt.swatches.map((grad, idx) => (
                                <span
                                  key={idx}
                                  style={{ backgroundImage: grad }}
                                  className="h-3.5 w-3.5 rounded-[4px] ring-1 ring-inset ring-black/10"
                                />
                              ))}
                            </div>
                            <span className="truncate max-w-full">{opt.label}</span>
                          </button>
                        )
                      })}
                    </div>
                  </section>

                  {/* Layout Mode & Island Radius */}
                  <section data-setting="layoutLabel" tabIndex={-1} className="space-y-3 border-t border-border-subtle pt-4">
                    <div className="text-xs font-semibold text-fg-primary">
                      {t.settings.layoutLabel}
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      {(
                        [
                          { id: 'compact', label: t.settings.layoutCompact },
                          { id: 'islands', label: t.settings.layoutIslands }
                        ] as const
                      ).map((opt) => {
                        const active = (settings.layoutMode || 'compact') === opt.id
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => void updateSettings({ layoutMode: opt.id })}
                            className={cn(
                              'ui-press flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left text-xs font-medium',
                              active
                                ? 'border-accent bg-accent-soft text-accent'
                                : 'border-border-default bg-bg-surface text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                            )}
                          >
                            {/* Mini visual schematic of Compact vs Islands */}
                            {opt.id === 'compact' ? (
                              <div className="flex h-7 w-10 shrink-0 overflow-hidden rounded-[3px] border border-current/35 bg-bg-app">
                                <div className="w-2 border-r border-current/25 bg-current/15" />
                                <div className="w-2.5 border-r border-current/25 bg-current/10" />
                                <div className="flex-1" />
                              </div>
                            ) : (
                              <div className="flex h-7 w-10 shrink-0 gap-[2px] rounded-[4px] bg-current/10 p-[2.5px]">
                                <div className="w-2 rounded-[2px] border border-current/35 bg-bg-app" />
                                <div className="w-2.5 rounded-[2px] border border-current/35 bg-bg-app" />
                                <div className="flex-1 rounded-[2px] border border-current/35 bg-bg-app" />
                              </div>
                            )}
                            <span className="truncate">{opt.label}</span>
                          </button>
                        )
                      })}
                    </div>

                    <div data-setting="repoNavLabel" tabIndex={-1} className="space-y-2 pt-1">
                      <div className="text-xs font-medium text-fg-secondary">
                        {t.settings.repoNavLabel}
                      </div>
                      <div className="grid grid-cols-2 gap-2.5">
                        {(
                          [
                            { id: 'sidebar', label: t.settings.repoNavSidebar },
                            { id: 'tabs', label: t.settings.repoNavTabs }
                          ] as const
                        ).map((opt) => {
                          const active = (settings.repoNavPosition ?? 'sidebar') === opt.id
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => void updateSettings({ repoNavPosition: opt.id })}
                              className={cn(
                                'ui-press flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left text-xs font-medium',
                                active
                                  ? 'border-accent bg-accent-soft text-accent'
                                  : 'border-border-default bg-bg-surface text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                              )}
                            >
                              {/* Mini schematic: left rail vs. top tab strip */}
                              {opt.id === 'sidebar' ? (
                                <div className="flex h-7 w-10 shrink-0 overflow-hidden rounded-[3px] border border-current/35 bg-bg-app">
                                  <div className="flex w-3 flex-col gap-[2px] border-r border-current/25 bg-current/10 p-[2px]">
                                    <div className="h-[3px] rounded-[1px] bg-current/45" />
                                    <div className="h-[3px] rounded-[1px] bg-current/25" />
                                    <div className="h-[3px] rounded-[1px] bg-current/25" />
                                  </div>
                                  <div className="flex-1" />
                                </div>
                              ) : (
                                <div className="flex h-7 w-10 shrink-0 flex-col overflow-hidden rounded-[3px] border border-current/35 bg-bg-app">
                                  <div className="flex h-2 items-end gap-[2px] border-b border-current/25 bg-current/10 px-[2px]">
                                    <div className="h-[5px] w-2 rounded-t-[1px] bg-current/45" />
                                    <div className="h-[5px] w-2 rounded-t-[1px] bg-current/25" />
                                    <div className="h-[5px] w-2 rounded-t-[1px] bg-current/25" />
                                  </div>
                                  <div className="flex-1" />
                                </div>
                              )}
                              <span className="truncate">{opt.label}</span>
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    {settings.layoutMode === 'islands' && (
                      <div data-setting="islandRadiusLabel" tabIndex={-1} className="flex items-center justify-between gap-4 pt-1">
                        <span className="text-xs font-medium text-fg-secondary">
                          {t.settings.islandRadiusLabel}
                        </span>
                        <div className="grid grid-cols-4 gap-1 rounded-lg border border-border-default bg-bg-surface p-0.5">
                          {(
                            [
                              { val: 6, label: '6px' },
                              { val: 10, label: '10px' },
                              { val: 14, label: '14px' },
                              { val: 18, label: '18px' }
                            ] as const
                          ).map((r) => {
                            const active = (settings.islandRadius ?? 12) === r.val
                            return (
                              <button
                                key={r.val}
                                type="button"
                                onClick={() => void updateSettings({ islandRadius: r.val })}
                                className={cn(
                                  'h-7 rounded-md px-2.5 font-mono text-[11px] font-medium transition-colors',
                                  active
                                    ? 'bg-accent-solid text-accent-fg shadow-sm'
                                    : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                                )}
                              >
                                {r.label}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )}
                  </section>

                  {/* Glassmorphism Toggle & Live Intensity Control */}
                  <section data-setting="glassLabel" tabIndex={-1} className="space-y-3 border-t border-border-subtle pt-4">
                    <div className="flex items-center justify-between gap-4">
                      <div>
                        <div className="text-xs font-semibold text-fg-primary">
                          {t.settings.glassLabel}
                        </div>
                        <p className="mt-0.5 text-2xs text-fg-muted">{t.settings.glassDesc}</p>
                      </div>
                      <AppSwitch
                        checked={Boolean(settings.glassEnabled)}
                        onCheckedChange={(checked) => void updateSettings({ glassEnabled: checked })}
                      />
                    </div>

                    {settings.glassEnabled && (
                      <div data-setting="glassIntensityLabel" tabIndex={-1} className="rounded-lg border border-border-subtle bg-bg-sidebar/55 p-3 space-y-2.5">
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-xs font-medium text-fg-secondary">
                            {t.settings.glassIntensityLabel}
                          </span>
                          <span className="rounded bg-accent-soft px-2 py-0.5 font-mono text-[11px] font-semibold text-accent">
                            {glassReadout}
                          </span>
                        </div>
                        <input
                          type="range"
                          aria-label={t.settings.glassIntensityLabel}
                          aria-valuetext={glassReadout}
                          min={10}
                          max={LIQUID_GLASS_INTENSITY}
                          step={5}
                          value={glassSlider}
                          onChange={(e) => {
                            const val = Number(e.target.value)
                            setGlassSlider(val)
                            applyAppearanceToDocument({ ...settings, glassIntensity: val })
                          }}
                          onPointerUp={() => void updateSettings({ glassIntensity: glassSlider })}
                          onKeyUp={() => void updateSettings({ glassIntensity: glassSlider })}
                          className="glass-slider w-full cursor-pointer"
                        />
                        <div className="grid grid-cols-5 gap-1.5 pt-0.5">
                          {(
                            [
                              { val: 25, label: t.settings.glassSubtle },
                              { val: 55, label: t.settings.glassBalanced },
                              { val: 80, label: t.settings.glassAiry },
                              { val: 100, label: t.settings.glassDeep },
                              { val: LIQUID_GLASS_INTENSITY, label: t.settings.glassLiquid }
                            ] as const
                          ).map((preset) => {
                            const active = glassSlider === preset.val
                            return (
                              <button
                                key={preset.val}
                                type="button"
                                data-setting={preset.val === LIQUID_GLASS_INTENSITY ? 'glassLiquid' : undefined}
                                aria-pressed={active}
                                onClick={() => {
                                  setGlassSlider(preset.val)
                                  void updateSettings({ glassIntensity: preset.val })
                                }}
                                className={cn(
                                  'min-h-7 rounded-md border px-1 py-0.5 text-[11px] font-medium leading-tight transition-colors',
                                  active
                                    ? 'border-accent bg-accent-soft text-accent'
                                    : 'border-border-subtle bg-bg-surface text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                                )}
                              >
                                {preset.label}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )}
                  </section>

                  {/* Interface Zoom */}
                  <section data-setting="zoomLabel" tabIndex={-1} className="space-y-2.5 border-t border-border-subtle pt-4">
                    <div className="flex items-center justify-between gap-4">
                      <div>
                        <div className="text-xs font-semibold text-fg-primary">
                          {t.settings.zoomLabel}
                        </div>
                        <p className="mt-0.5 text-2xs text-fg-muted">{t.settings.zoomDesc}</p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={(settings.zoomFactor ?? 1) <= 0.8}
                          onClick={() => {
                            const cur = settings.zoomFactor ?? 1
                            const next = Math.max(0.8, Math.round((cur - 0.05) * 100) / 100)
                            void updateSettings({ zoomFactor: next })
                          }}
                          className="ui-press flex h-7 w-7 items-center justify-center rounded-md border border-border-default bg-bg-surface text-fg-secondary hover:bg-bg-hover hover:text-fg-primary disabled:opacity-40 disabled:pointer-events-none"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="min-w-[52px] text-center font-mono text-xs font-semibold text-fg-primary">
                          {Math.round((settings.zoomFactor ?? 1) * 100)}%
                        </span>
                        <button
                          type="button"
                          disabled={(settings.zoomFactor ?? 1) >= 1.3}
                          onClick={() => {
                            const cur = settings.zoomFactor ?? 1
                            const next = Math.min(1.3, Math.round((cur + 0.05) * 100) / 100)
                            void updateSettings({ zoomFactor: next })
                          }}
                          className="ui-press flex h-7 w-7 items-center justify-center rounded-md border border-border-default bg-bg-surface text-fg-secondary hover:bg-bg-hover hover:text-fg-primary disabled:opacity-40 disabled:pointer-events-none"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-5 gap-1.5">
                      {([0.85, 0.9, 1, 1.1, 1.25] as const).map((z) => {
                        const active = Math.abs((settings.zoomFactor ?? 1) - z) < 0.005
                        return (
                          <button
                            key={z}
                            type="button"
                            onClick={() => void updateSettings({ zoomFactor: z })}
                            className={cn(
                              'h-7 rounded-md border font-mono text-[11px] font-medium transition-colors',
                              active
                                ? 'border-accent bg-accent-soft text-accent'
                                : 'border-border-subtle bg-bg-surface text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                            )}
                          >
                            {Math.round(z * 100)}%
                          </button>
                        )
                      })}
                    </div>
                  </section>

                  {/* Customizable Top Navigation Bar */}
                  <section data-setting="toolbarCustomLabel" tabIndex={-1} className="space-y-2.5 border-t border-border-subtle pt-4">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="text-xs font-semibold text-fg-primary">
                          {t.settings.toolbarCustomLabel}
                        </div>
                        <p className="mt-0.5 text-2xs text-fg-muted">
                          {t.settings.toolbarCustomDesc}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void updateSettings({ toolbarItems: { ...DEFAULT_SETTINGS.toolbarItems } })
                        }
                        className="shrink-0 text-2xs text-accent hover:underline"
                      >
                        {t.settings.toolbarResetAll}
                      </button>
                    </div>
                    {(() => {
                      const curToolbar = settings.toolbarItems ?? DEFAULT_SETTINGS.toolbarItems
                      const toggleToolbarKey = (key: keyof ToolbarItemsConfig) => {
                        void updateSettings({
                          toolbarItems: {
                            ...curToolbar,
                            [key]: !curToolbar[key]
                          }
                        })
                      }
                      const groups: Array<{
                        title: string
                        items: Array<{ key: keyof ToolbarItemsConfig; label: string }>
                      }> = [
                        {
                          title: t.settings.toolbarGroupGit,
                          items: [
                            { key: 'newBranch', label: t.toolbar.newBranch },
                            { key: 'merge', label: t.toolbar.merge },
                            { key: 'stash', label: t.toolbar.stash },
                            { key: 'discard', label: t.toolbar.discard },
                            { key: 'fetch', label: t.toolbar.fetch },
                            { key: 'pull', label: t.toolbar.pull },
                            { key: 'push', label: t.toolbar.push },
                            { key: 'moreActions', label: t.toolbar.forcePush }
                          ]
                        },
                        {
                          title: t.settings.toolbarGroupUtils,
                          items: [
                            { key: 'refresh', label: t.settings.toolbarItemRefresh },
                            { key: 'terminal', label: t.statusbar.integratedTerminal },
                            { key: 'explorer', label: t.settings.toolbarItemExplorer },
                            { key: 'theme', label: t.settings.toolbarItemTheme },
                            { key: 'language', label: t.settings.toolbarItemLanguage },
                            { key: 'commandPalette', label: t.toolbar.commandPalette }
                          ]
                        }
                      ]
                      return (
                        <div className="space-y-2.5 rounded-lg border border-border-subtle bg-bg-sidebar/45 p-3">
                          {groups.map((grp) => (
                            <div key={grp.title} className="space-y-1.5">
                              <div className="text-[11px] font-medium text-fg-muted">
                                {grp.title}
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {grp.items.map((item) => {
                                  const on = curToolbar[item.key] !== false
                                  return (
                                    <button
                                      key={item.key}
                                      type="button"
                                      onClick={() => toggleToolbarKey(item.key)}
                                      className={cn(
                                        'ui-press inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-2xs font-medium transition-colors',
                                        on
                                          ? 'border-accent bg-accent-soft text-accent'
                                          : 'border-border-subtle bg-bg-app text-fg-muted hover:border-border-default hover:text-fg-secondary'
                                      )}
                                    >
                                      <Check
                                        className={cn(
                                          'h-3 w-3 shrink-0 transition-opacity',
                                          on ? 'opacity-100' : 'opacity-25'
                                        )}
                                      />
                                      <span>{item.label}</span>
                                    </button>
                                  )
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                      )
                    })()}
                  </section>
                  {/* Interface Language */}
                  <section data-setting="languageLabel" tabIndex={-1} className="flex items-center justify-between gap-4 border-t border-border-subtle pt-4">
                    <span className="text-xs font-semibold text-fg-primary">
                      {t.settings.languageLabel}
                    </span>
                    <div className="flex items-center rounded-lg border border-border-default bg-bg-surface p-0.5">
                      {(['zh-CN', 'en-US'] as const).map((lang) => (
                        <button
                          key={lang}
                          type="button"
                          onClick={() => void updateSettings({ locale: lang })}
                          className={cn(
                            'rounded-md px-3 py-1 text-xs font-medium transition-colors',
                            settings.locale === lang
                              ? 'bg-accent-solid text-accent-fg'
                              : 'text-fg-secondary hover:text-fg-primary'
                          )}
                        >
                          {lang === 'zh-CN' ? '简体中文' : 'English'}
                        </button>
                      ))}
                    </div>
                  </section>

                  {/* UI Font Picker & Segmented Size Pills */}
                  <section className="space-y-3 border-t border-border-subtle pt-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                      <div data-setting="uiFontLabel" tabIndex={-1}>
                        <label className="block text-xs font-semibold text-fg-primary mb-1.5">
                          {t.settings.uiFontLabel}
                        </label>
                        <FontPicker
                          selectedLabel={selectedUiFontLabel}
                          selectedPreviewFont={resolveUiFontFamily(
                            settings.uiFontPreset,
                            settings.uiCustomFont
                          )}
                          isSelected={(kind, key) =>
                            kind === 'preset'
                              ? settings.uiFontPreset === key
                              : settings.uiFontPreset === 'custom' && settings.uiCustomFont === key
                          }
                          presets={uiPresets}
                          systemFonts={systemFonts}
                          loadingFonts={loadingFonts}
                          onSelectPreset={(presetId) =>
                            void updateSettings({
                              uiFontPreset: presetId as UiFontPreset,
                              uiCustomFont: ''
                            })
                          }
                          onSelectSystemFont={(fontName) =>
                            void updateSettings({
                              uiFontPreset: 'custom',
                              uiCustomFont: fontName
                            })
                          }
                        />
                      </div>

                      <div data-setting="uiFontSizeLabel" tabIndex={-1}>
                        <label className="block text-xs font-semibold text-fg-primary mb-1.5">
                          {t.settings.uiFontSizeLabel}
                        </label>
                        <div className="grid grid-cols-5 gap-1 rounded-lg border border-border-default bg-bg-surface p-0.5">
                          {UI_FONT_SIZES.map((sz) => {
                            const active = settings.uiFontSize === sz
                            return (
                              <button
                                key={sz}
                                type="button"
                                onClick={() => void updateSettings({ uiFontSize: sz })}
                                className={cn(
                                  'h-7 rounded-md font-mono text-[11px] font-medium transition-colors',
                                  active
                                    ? 'bg-accent-solid text-accent-fg shadow-sm'
                                    : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                                )}
                              >
                                {sz}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    </div>
                  </section>

                  {/* Code / Diff Monospace Font Picker & Segmented Size Pills */}
                  <section className="space-y-3 border-t border-border-subtle pt-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                      <div data-setting="monoFontLabel" tabIndex={-1}>
                        <label className="block text-xs font-semibold text-fg-primary mb-1.5">
                          {t.settings.monoFontLabel}
                        </label>
                        <FontPicker
                          selectedLabel={selectedMonoFontLabel}
                          selectedPreviewFont={resolveSettingsMonoFontFamily(settings)}
                          isSelected={(kind, key) =>
                            kind === 'preset'
                              ? settings.monoFontPreset === key
                              : settings.monoFontPreset === 'custom' &&
                                settings.monoCustomFont === key
                          }
                          presets={monoPresets}
                          systemFonts={systemFonts}
                          loadingFonts={loadingFonts}
                          monospaceOnlyHint={true}
                          onSelectPreset={(presetId) =>
                            void updateSettings({
                              monoFontPreset: presetId as MonoFontPreset,
                              monoCustomFont: ''
                            })
                          }
                          onSelectSystemFont={(fontName) =>
                            void updateSettings({
                              monoFontPreset: 'custom',
                              monoCustomFont: fontName
                            })
                          }
                        />
                      </div>

                      <div data-setting="codeFontSizeLabel" tabIndex={-1}>
                        <label className="block text-xs font-semibold text-fg-primary mb-1.5">
                          {t.settings.codeFontSizeLabel}
                        </label>
                        <div className="grid grid-cols-7 gap-1 rounded-lg border border-border-default bg-bg-surface p-0.5">
                          {CODE_FONT_SIZES.map((sz) => {
                            const active = settings.codeFontSize === sz
                            return (
                              <button
                                key={sz}
                                type="button"
                                onClick={() => void updateSettings({ codeFontSize: sz })}
                                className={cn(
                                  'h-7 rounded-md font-mono text-[11px] font-medium transition-colors',
                                  active
                                    ? 'bg-accent-solid text-accent-fg shadow-sm'
                                    : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                                )}
                              >
                                {sz}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                      <div data-setting="monoFallbackLabel" tabIndex={-1}>
                        <label className="block text-xs font-semibold text-fg-primary mb-1.5">
                          {t.settings.monoFallbackLabel}
                        </label>
                        <FontPicker
                          selectedLabel={selectedMonoFallbackLabel}
                          selectedPreviewFont={
                            monoFallbackPresets.find((p) => p.id === settings.monoFallbackFont)
                              ?.fontFamilyPreview ??
                            `"${settings.monoFallbackFont}", ${resolveUiFontFamily(
                              settings.uiFontPreset,
                              settings.uiCustomFont
                            )}`
                          }
                          isSelected={(kind, key) =>
                            kind === 'preset'
                              ? settings.monoFallbackFont === key
                              : settings.monoFallbackFont === key &&
                                !monoFallbackPresets.some((p) => p.id === key)
                          }
                          presets={monoFallbackPresets}
                          systemFonts={systemFonts}
                          loadingFonts={loadingFonts}
                          onSelectPreset={(presetId) =>
                            void updateSettings({ monoFallbackFont: presetId })
                          }
                          onSelectSystemFont={(fontName) =>
                            void updateSettings({ monoFallbackFont: fontName })
                          }
                        />
                      </div>
                      <p className="pb-1.5 text-2xs leading-relaxed text-fg-muted">
                        {t.settings.monoFallbackHint}
                      </p>
                    </div>
                  </section>

                  {/* Live Preview Card */}
                  <section className="rounded-lg border border-border-default bg-bg-sidebar p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-2xs font-semibold text-fg-muted">
                        {t.settings.previewTitle}
                      </span>
                      <button
                        type="button"
                        data-setting="resetAppearance"
                        onClick={() => void resetAppearance()}
                        className="inline-flex items-center gap-1 text-2xs text-fg-secondary hover:text-accent"
                      >
                        <RotateCcw className="h-3 w-3" />
                        {t.settings.resetAppearance}
                      </button>
                    </div>
                    <div className="text-xs text-fg-primary">
                      feat(ui): 优化工作区双栏暂存与深浅色跟随系统体验
                    </div>
                    <div className="code-diff-text rounded border border-border-subtle bg-bg-app p-2 leading-relaxed">
                      <div className="diff-line-del px-1.5 text-status-deleted">
                        - const theme = "dark"
                      </div>
                      <div className="diff-line-add px-1.5 text-status-added">
                        + const theme: ThemeMode = "system" // 自动跟随系统外观
                      </div>
                    </div>
                  </section>
                </>
              )}

              {/* TAB 2: DIFF & COMMIT */}
              {tab === 'diff' && (
                <div className="space-y-4">
                  <div data-setting="diffDefaultModeLabel" tabIndex={-1} className="flex items-center justify-between gap-4">
                    <span className="text-xs font-medium text-fg-primary">
                      {t.settings.diffDefaultModeLabel}
                    </span>
                    <div className="flex items-center rounded-lg border border-border-default bg-bg-surface p-0.5">
                      {(['split', 'unified'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => void updateSettings({ diffViewMode: m })}
                          className={cn(
                            'rounded-md px-3 py-1 text-xs font-medium transition-colors',
                            settings.diffViewMode === m
                              ? 'bg-accent-solid text-accent-fg'
                              : 'text-fg-secondary hover:text-fg-primary'
                          )}
                        >
                          {m === 'split' ? t.diff.splitView : t.diff.unifiedView}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div data-setting="diffContextLabel" tabIndex={-1} className="flex items-center justify-between gap-4 border-t border-border-subtle pt-4">
                    <span className="text-xs font-medium text-fg-primary">
                      {t.settings.diffContextLabel}
                    </span>
                    <div className="w-[160px]">
                      <AppSelect
                        value={settings.diffContextLines}
                        options={[3, 5, 10].map((n) => ({
                          value: n,
                          label: fmt(t.settings.contextLinesOption, { n })
                        }))}
                        onChange={async (val) => {
                          await updateSettings({ diffContextLines: val })
                          await reloadActiveDiff()
                        }}
                      />
                    </div>
                  </div>

                  <div data-setting="tabSizeLabel" tabIndex={-1} className="flex items-center justify-between gap-4 border-t border-border-subtle pt-4">
                    <span className="text-xs font-medium text-fg-primary">
                      {t.settings.tabSizeLabel}
                    </span>
                    <div className="w-[160px]">
                      <AppSelect
                        value={settings.tabSize}
                        options={[2, 4, 8].map((n) => ({
                          value: n,
                          label: fmt(t.settings.spacesOption, { n })
                        }))}
                        onChange={(val) => void updateSettings({ tabSize: val })}
                      />
                    </div>
                  </div>

                  <div data-setting="commitLimitLabel" tabIndex={-1} className="flex items-center justify-between gap-4 border-t border-border-subtle pt-4">
                    <span className="text-xs font-medium text-fg-primary">
                      {t.settings.commitLimitLabel}
                    </span>
                    <div className="w-[160px]">
                      <AppSelect
                        value={settings.commitSummaryLimit}
                        options={[
                          { value: 50, label: fmt(t.settings.commitLimitChars, { n: 50 }) },
                          { value: 72, label: fmt(t.settings.commitLimitChars, { n: 72 }) },
                          { value: 0, label: t.settings.commitLimitOff }
                        ]}
                        onChange={(val) => void updateSettings({ commitSummaryLimit: val })}
                      />
                    </div>
                  </div>

                  <div data-setting="defaultCommitActionLabel" tabIndex={-1} className="flex items-center justify-between gap-4 border-t border-border-subtle pt-4">
                    <span className="text-xs font-medium text-fg-primary">
                      {t.settings.defaultCommitActionLabel}
                    </span>
                    <div className="w-[180px]">
                      <AppSelect<CommitActionMode>
                        value={settings.defaultCommitAction ?? 'commit'}
                        options={[
                          { value: 'commit', label: t.settings.commitActionCommitOption },
                          { value: 'commit-push', label: t.settings.commitActionPushOption }
                        ]}
                        onChange={(val) => void updateSettings({ defaultCommitAction: val })}
                      />
                    </div>
                  </div>

                  <div className="space-y-3 border-t border-border-subtle pt-4">
                    <div data-setting="diffWordWrapLabel" tabIndex={-1} className="flex items-center justify-between gap-4">
                      <span className="text-xs text-fg-primary">{t.settings.diffWordWrapLabel}</span>
                      <AppSwitch
                        checked={settings.wordWrap}
                        onCheckedChange={(checked) => void updateSettings({ wordWrap: checked })}
                      />
                    </div>
                    <div data-setting="diffCollapseLabel" tabIndex={-1} className="flex items-center justify-between gap-4">
                      <span className="text-xs text-fg-primary">{t.settings.diffCollapseLabel}</span>
                      <AppSwitch
                        checked={settings.collapseUnchanged}
                        onCheckedChange={(checked) =>
                          void updateSettings({ collapseUnchanged: checked })
                        }
                      />
                    </div>
                    <div data-setting="diffWhitespaceLabel" tabIndex={-1} className="flex items-center justify-between gap-4">
                      <span className="text-xs text-fg-primary">
                        {t.settings.diffWhitespaceLabel}
                      </span>
                      <AppSwitch
                        checked={settings.ignoreWhitespace}
                        onCheckedChange={async (checked) => {
                          await updateSettings({ ignoreWhitespace: checked })
                          await reloadActiveDiff()
                        }}
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 3: GIT & SYNC */}
              {tab === 'git' && (
                <div className="space-y-5">
                  <section data-setting="gitIdentityTitle" tabIndex={-1} className="rounded-lg border border-border-default bg-bg-sidebar/60 p-3.5 space-y-3">
                    <div>
                      <div className="text-xs font-semibold text-fg-primary">
                        {t.settings.gitIdentityTitle}
                      </div>
                      <p className="mt-0.5 text-2xs text-fg-muted">{t.settings.gitIdentityDesc}</p>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div data-setting="gitUserName" tabIndex={-1}>
                        <label className="block text-2xs font-medium text-fg-secondary mb-1">
                          {t.settings.gitUserName}
                        </label>
                        <input
                          type="text"
                          value={gitName}
                          onChange={(e) => setGitName(e.target.value)}
                          className="w-full rounded-lg border border-border-default bg-bg-app px-2.5 py-1.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                        />
                      </div>
                      <div data-setting="gitUserEmail" tabIndex={-1}>
                        <label className="block text-2xs font-medium text-fg-secondary mb-1">
                          {t.settings.gitUserEmail}
                        </label>
                        <input
                          type="email"
                          value={gitEmail}
                          onChange={(e) => setGitEmail(e.target.value)}
                          className="w-full rounded-lg border border-border-default bg-bg-app px-2.5 py-1.5 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
                        />
                      </div>
                    </div>
                    <div className="flex justify-end">
                      <Button
                        variant="primary"
                        size="xs"
                        disabled={identitySaving}
                        onClick={() => void saveIdentity()}
                      >
                        <Check className="h-3 w-3" />
                        {t.settings.saveIdentity}
                      </Button>
                    </div>
                  </section>

                  <div data-setting="autoFetchLabel" tabIndex={-1} className="flex items-center justify-between gap-4 border-t border-border-subtle pt-4">
                    <div>
                      <div className="text-xs font-medium text-fg-primary">
                        {t.settings.autoFetchLabel}
                      </div>
                      <p className="mt-0.5 text-2xs text-fg-muted">{t.settings.autoFetchDesc}</p>
                    </div>
                    <div className="w-[165px] shrink-0">
                      <AppSelect
                        value={settings.autoFetchMinutes}
                        options={[
                          { value: 0, label: t.settings.autoFetchOff },
                          ...[5, 10, 15, 30].map((n) => ({
                            value: n,
                            label: fmt(t.settings.autoFetchMinutes, { n })
                          }))
                        ]}
                        onChange={(val) => void updateSettings({ autoFetchMinutes: val })}
                      />
                    </div>
                  </div>

                  <div data-setting="historyLimitLabel" tabIndex={-1} className="flex items-center justify-between gap-4 border-t border-border-subtle pt-4">
                    <span className="text-xs font-medium text-fg-primary">
                      {t.settings.historyLimitLabel}
                    </span>
                    <div className="w-[165px]">
                      <AppSelect
                        value={settings.historyLimit}
                        options={[
                          ...[200, 400, 800, 1500].map((n) => ({
                            value: n,
                            label: fmt(t.settings.commitsOption, { n })
                          })),
                          { value: 0, label: t.settings.commitsAllOption }
                        ]}
                        onChange={async (val) => {
                          await updateSettings({ historyLimit: val })
                          await loadCommitGraph()
                        }}
                      />
                    </div>
                  </div>

                  <div data-setting="defaultBranchLabel" tabIndex={-1} className="flex items-center justify-between gap-4 border-t border-border-subtle pt-4">
                    <span className="text-xs font-medium text-fg-primary">
                      {t.settings.defaultBranchLabel}
                    </span>
                    <input
                      type="text"
                      value={settings.defaultInitBranch}
                      onChange={(e) => void updateSettings({ defaultInitBranch: e.target.value })}
                      className="w-[165px] rounded-lg border border-border-default bg-bg-surface px-2.5 py-1.5 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
                    />
                  </div>

                  <div data-setting="repoScanDepthLabel" tabIndex={-1} className="flex items-center justify-between gap-4 border-t border-border-subtle pt-4">
                    <div>
                      <div className="text-xs font-medium text-fg-primary">
                        {t.settings.repoScanDepthLabel}
                      </div>
                      <p className="mt-0.5 text-2xs text-fg-muted">
                        {t.settings.repoScanDepthDesc}
                      </p>
                    </div>
                    <div className="w-[175px] shrink-0">
                      <AppSelect<number>
                        value={settings.repoScanDepth ?? 2}
                        options={[
                          { value: 0, label: t.settings.scanDepthOff },
                          { value: 1, label: fmt(t.settings.scanDepthLevel, { n: 1 }) },
                          { value: 2, label: t.settings.scanDepthDefault },
                          { value: 3, label: fmt(t.settings.scanDepthLevel, { n: 3 }) },
                          { value: 4, label: fmt(t.settings.scanDepthLevel, { n: 4 }) }
                        ]}
                        onChange={(val) => void updateSettings({ repoScanDepth: val })}
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 4: CODE FORGES (GitHub / Gitee / GitLab / extensible) */}
              {tab === 'forge' && (
                <div className="space-y-4">
                  <p className="text-2xs text-fg-muted leading-relaxed">{t.settings.forgeIntro}</p>

                  {(
                    [
                      {
                        id: 'github' as const,
                        label: 'GitHub',
                        field: 'githubToken' as const,
                        desc: t.settings.forgeGithubDesc
                      },
                      {
                        id: 'gitee' as const,
                        label: 'Gitee',
                        field: 'giteeToken' as const,
                        desc: t.settings.forgeGiteeDesc
                      },
                      {
                        id: 'gitlab' as const,
                        label: 'GitLab',
                        field: 'gitlabToken' as const,
                        desc: t.settings.forgeGitlabDesc
                      }
                    ] as const
                  ).map((item) => {
                    const tokens = settings.forgeTokens ?? DEFAULT_SETTINGS.forgeTokens
                    const val = tokens[item.field] ?? ''
                    const statusInfo = forgeStatusMsg[item.id]
                    const isVisible = Boolean(showToken[item.id])
                    return (
                      <section
                        key={item.id}
                        data-setting={item.id}
                        tabIndex={-1}
                        className="rounded-lg border border-border-default bg-bg-sidebar/55 p-3.5 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-fg-primary">{item.label}</span>
                          <Button
                            size="xs"
                            disabled={testingForge === item.id}
                            onClick={async () => {
                              setTestingForge(item.id)
                              try {
                                const token = useAppStore.getState().settings.forgeTokens[item.field]
                                const res = await window.gitDesktop.forgeTestAuth(item.id, token)
                                setForgeStatusMsg((prev) => ({
                                  ...prev,
                                  [item.id]: {
                                    ok: res.ok,
                                    text: res.ok
                                      ? fmt(t.settings.forgeTestOk, { user: res.username || '' })
                                      : res.message || 'Auth failed'
                                  }
                                }))
                              } finally {
                                setTestingForge(null)
                              }
                            }}
                          >
                            {testingForge === item.id
                              ? t.settings.forgeTesting
                              : t.settings.forgeTestBtn}
                          </Button>
                        </div>

                        <p className="text-2xs text-fg-muted leading-relaxed">{item.desc}</p>

                        <div className="relative">
                          <ForgeCredentialInput
                            field={item.field}
                            type={isVisible ? 'text' : 'password'}
                            value={val}
                            onCommit={commitForgeCredential}
                            placeholder={t.settings.forgeTokenPlaceholder}
                            className="w-full rounded-lg border border-border-default bg-bg-app px-2.5 py-1.5 pr-8 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setShowToken((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                            }
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-fg-muted hover:text-fg-primary"
                          >
                            {isVisible ? (
                              <EyeOff className="h-3.5 w-3.5" />
                            ) : (
                              <Eye className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>

                        {item.id === 'gitlab' && (
                          <div data-setting="forgeGitlabHostsLabel" tabIndex={-1} className="pt-1">
                            <label className="block text-2xs font-medium text-fg-secondary mb-1">
                              {t.settings.forgeGitlabHostsLabel}
                            </label>
                            <ForgeCredentialInput
                              field="gitlabHosts"
                              type="text"
                              value={tokens.gitlabHosts ?? ''}
                              onCommit={commitForgeCredential}
                              placeholder={t.settings.forgeGitlabHostsPlaceholder}
                              className="w-full rounded-lg border border-border-default bg-bg-app px-2.5 py-1.5 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
                            />
                          </div>
                        )}

                        {statusInfo && (
                          <div
                            className={cn(
                              'text-2xs',
                              statusInfo.ok ? 'text-status-added' : 'text-status-deleted'
                            )}
                          >
                            {statusInfo.text}
                          </div>
                        )}
                      </section>
                    )
                  })}

                  <p className="text-2xs text-fg-subtle">{t.settings.forgeExtensibleTip}</p>
                </div>
              )}

              {tab === 'ai' && <AiSettingsPanel />}
              {open && tab === 'network' && <NetworkSettingsPanel />}
              {open && tab === 'storage' && <StorageSettingsPanel />}

              {/* TAB 5: GENERAL, WINDOW & SHORTCUTS */}
              {tab === 'general' && (
                <div className="space-y-5">
                  <div data-setting="closeToTrayLabel" tabIndex={-1} className="flex items-center justify-between gap-4">
                    <div>
                      <div className="text-xs font-semibold text-fg-primary">
                        {t.settings.closeToTrayLabel}
                      </div>
                      <p className="mt-0.5 text-2xs text-fg-muted">{t.settings.closeToTrayDesc}</p>
                    </div>
                    <AppSwitch
                      checked={Boolean(settings.closeToTray)}
                      onCheckedChange={(checked) => void updateSettings({ closeToTray: checked })}
                    />
                  </div>

                  <div data-setting="markdownLoadRemoteImagesLabel" tabIndex={-1} className="flex items-center justify-between gap-4 border-t border-border-subtle pt-4">
                    <div>
                      <div className="text-xs font-semibold text-fg-primary">
                        {t.settings.markdownLoadRemoteImagesLabel}
                      </div>
                      <p className="mt-0.5 text-2xs text-fg-muted">
                        {t.settings.markdownLoadRemoteImagesDesc}
                      </p>
                    </div>
                    <AppSwitch
                      checked={Boolean(settings.markdownLoadRemoteImages)}
                      onCheckedChange={(checked) =>
                        void updateSettings({ markdownLoadRemoteImages: checked })
                      }
                    />
                  </div>

                  <div data-setting="terminalLabel" tabIndex={-1} className="flex items-center justify-between gap-4 border-t border-border-subtle pt-4">
                    <span className="text-xs font-medium text-fg-primary">
                      {t.settings.terminalLabel}
                    </span>
                    <div className="w-[230px]">
                      <AppSelect<TerminalPreference>
                        value={settings.preferredTerminal}
                        options={[
                          { value: 'auto', label: t.settings.terminalAuto },
                          { value: 'pwsh', label: t.settings.terminalPwsh },
                          { value: 'git-bash', label: t.settings.terminalGitBash },
                          { value: 'powershell', label: t.settings.terminalWinPs },
                          { value: 'cmd', label: t.settings.terminalCmd },
                          { value: 'wsl', label: t.settings.terminalWsl },
                          { value: 'wt', label: t.settings.terminalWt }
                        ]}
                        onChange={(val) => void updateSettings({ preferredTerminal: val })}
                      />
                    </div>
                  </div>

                  <div data-setting="onboardingRowLabel" tabIndex={-1} className="flex items-center justify-between gap-4 border-t border-border-subtle pt-4">
                    <div>
                      <div className="text-xs font-medium text-fg-primary">
                        {t.settings.onboardingRowLabel}
                      </div>
                      <p className="mt-0.5 text-2xs text-fg-muted">
                        {t.settings.onboardingRowDesc}
                      </p>
                    </div>
                    <Button
                      size="xs"
                      onClick={() => {
                        setOpen(false)
                        setOnboardingModalOpen(true)
                      }}
                    >
                      <Compass className="h-3.5 w-3.5" />
                      {t.settings.onboardingReplayBtn}
                    </Button>
                  </div>

                  <section data-setting="shortcutsTitle" tabIndex={-1} className="border-t border-border-subtle pt-4">
                    <div className="mb-2.5 text-xs font-semibold text-fg-primary">
                      {t.settings.shortcutsTitle}
                    </div>
                    <div className="divide-y divide-border-subtle rounded-lg border border-border-subtle bg-bg-sidebar/50">
                      {[
                        { label: t.settings.shortcutPalette, keys: 'Ctrl + K' },
                        { label: t.settings.shortcutSettings, keys: 'Ctrl + ,' },
                        { label: t.settings.shortcutChanges, keys: 'Ctrl + 1' },
                        { label: t.settings.shortcutHistory, keys: 'Ctrl + 2' },
                        { label: t.settings.shortcutReflog, keys: 'Ctrl + 3' },
                        { label: t.settings.shortcutFiles, keys: 'Ctrl + 4' },
                        { label: t.settings.shortcutSidebar, keys: 'Ctrl + B' },
                        { label: t.settings.shortcutTerminal, keys: 'Ctrl + `' },
                        { label: t.settings.shortcutLogs, keys: 'Ctrl + J' },
                        { label: t.settings.shortcutZoom, keys: 'Ctrl + = / - / 0' },
                        { label: t.settings.shortcutCommit, keys: 'Ctrl + Enter' }
                      ].map((row) => (
                        <div
                          key={row.keys}
                          className="flex items-center justify-between px-3 py-2 text-xs"
                        >
                          <span className="text-fg-secondary">{row.label}</span>
                          <kbd className="rounded border border-border-default bg-bg-app px-2 py-0.5 font-mono text-[11px] text-fg-primary">
                            {row.keys}
                          </kbd>
                        </div>
                      ))}
                    </div>
                  </section>
                </div>
              )}

              {/* TAB 6: ABOUT, GITHUB LINKS & SOFTWARE UPDATES */}
              {tab === 'about' && (
                <div className="space-y-4">
                  {/* Brand Hero & GitHub Repository Links */}
                  <section data-setting="aboutLinks" tabIndex={-1} className="rounded-xl border border-border-default bg-bg-sidebar p-4 space-y-3.5">
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent-solid text-accent-fg shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] ring-1 ring-inset ring-black/10">
                          <ClearGitMark className="h-7 w-7" />
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-semibold text-fg-primary">
                              {appInfo?.name || 'ClearGit'}
                            </span>
                            <span className="rounded-md border border-border-default bg-bg-app px-2 py-0.5 font-mono text-[11px] font-medium text-fg-secondary">
                              v{appInfo?.version || updateState?.currentVersion || '0.1.0'}
                            </span>
                            {hasUpdate && (
                              <span className="rounded-md bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent">
                                {t.settings.updateAvailableBadge}
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-2xs text-fg-muted">{t.settings.aboutTagline}</p>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="xs"
                        onClick={() =>
                          void window.gitDesktop.openExternalUrl(
                            appInfo?.repoUrl || FALLBACK_REPO_URL
                          )
                        }
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        {t.settings.aboutOpenGithub}
                      </Button>
                      <Button
                        size="xs"
                        onClick={() =>
                          void window.gitDesktop.openExternalUrl(
                            appInfo?.releasesUrl || `${FALLBACK_REPO_URL}/releases`
                          )
                        }
                      >
                        <Package className="h-3.5 w-3.5" />
                        {t.settings.aboutOpenReleases}
                      </Button>
                      <Button
                        size="xs"
                        onClick={() =>
                          void window.gitDesktop.openExternalUrl(
                            appInfo?.issuesUrl || `${FALLBACK_REPO_URL}/issues`
                          )
                        }
                      >
                        <AlertCircle className="h-3.5 w-3.5" />
                        {t.settings.aboutOpenIssues}
                      </Button>
                      <Button
                        size="xs"
                        onClick={() => {
                          setOpen(false)
                          setOnboardingModalOpen(true)
                        }}
                      >
                        <Compass className="h-3.5 w-3.5" />
                        {t.settings.aboutOpenOnboarding}
                      </Button>
                    </div>

                    {appInfo && (
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border-subtle pt-2.5 text-[11px] text-fg-muted">
                        <span className="font-medium text-fg-secondary">
                          {t.settings.aboutRuntimeLabel}
                        </span>
                        <span className="font-mono">Electron {appInfo.electronVersion}</span>
                        <span className="font-mono">Chromium {appInfo.chromiumVersion}</span>
                        <span className="font-mono">Node {appInfo.nodeVersion}</span>
                        <span className="font-mono">
                          {appInfo.platform} ({appInfo.arch})
                        </span>
                      </div>
                    )}
                  </section>

                  {/* Update Checker & Auto-Update Controls */}
                  <section data-setting="updateSectionTitle" tabIndex={-1} className="rounded-xl border border-border-default bg-bg-surface p-4 space-y-3.5">
                    <div className="flex items-start justify-between gap-3 flex-wrap">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-xs font-semibold text-fg-primary">
                          <Sparkles className="h-3.5 w-3.5 text-accent shrink-0" />
                          <span>{t.settings.updateSectionTitle}</span>
                        </div>
                        <div className="flex items-start gap-1.5 text-2xs leading-relaxed">
                          {(() => {
                            const st = updateState?.status ?? 'idle'
                            const curVer = `v${updateState?.currentVersion || appInfo?.version || '0.1.0'}`
                            const targetVer =
                              updateState?.release?.tagName ||
                              (updateState?.release?.version
                                ? `v${updateState.release.version}`
                                : '')
                            if (st === 'checking') {
                              return (
                                <span className="text-fg-secondary">
                                  {t.settings.updateStatusChecking}
                                </span>
                              )
                            }
                            if (st === 'available') {
                              return (
                                <span className="text-accent font-medium">
                                  {fmt(t.settings.updateStatusAvailable, { version: targetVer })}
                                </span>
                              )
                            }
                            if (st === 'not-available') {
                              return (
                                <span className="inline-flex items-center gap-1.5 text-status-added">
                                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                  <span>
                                    {fmt(t.settings.updateStatusLatest, { version: curVer })}
                                  </span>
                                </span>
                              )
                            }
                            if (st === 'downloading') {
                              return (
                                <span className="text-fg-primary">
                                  {t.settings.updateStatusDownloading}
                                </span>
                              )
                            }
                            if (st === 'downloaded') {
                              return (
                                <span className="inline-flex items-center gap-1.5 text-status-added font-medium">
                                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                  <span>
                                    {fmt(t.settings.updateStatusDownloaded, {
                                      version: targetVer || curVer
                                    })}
                                  </span>
                                </span>
                              )
                            }
                            if (st === 'error') {
                              const rateLimit = updateState?.rateLimit
                              const errorMessage = updateState?.errorMessage
                              if (
                                errorMessage === UPDATE_CHECK_TIMEOUT ||
                                errorMessage === UPDATE_DOWNLOAD_TIMEOUT
                              ) {
                                return (
                                  <span className="text-status-deleted break-words">
                                    {errorMessage === UPDATE_CHECK_TIMEOUT
                                      ? t.settings.updateStatusCheckTimeout
                                      : t.settings.updateStatusDownloadTimeout}
                                  </span>
                                )
                              }
                              return (
                                <span className="text-status-deleted break-words">
                                  {rateLimit
                                    ? rateLimit.resetAt
                                      ? fmt(t.settings.updateRateLimited, {
                                          time: formatIsoTime(rateLimit.resetAt, locale, true)
                                        })
                                      : t.settings.updateRateLimitedNoTime
                                    : fmt(t.settings.updateStatusError, {
                                        message: errorMessage || 'Unknown error'
                                      })}
                                </span>
                              )
                            }
                            return (
                              <span className="text-fg-muted">{t.settings.updateStatusIdle}</span>
                            )
                          })()}
                        </div>
                        {updateState?.lastCheckedAt && (
                          <div className="text-[11px] text-fg-subtle">
                            {fmt(t.settings.updateLastChecked, {
                              time: formatIsoTime(updateState.lastCheckedAt, locale, true)
                            })}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          size="xs"
                          disabled={
                            updaterActionBusy ||
                            updateState?.status === 'checking' ||
                            updateState?.status === 'downloading'
                          }
                          onClick={() => void handleCheckUpdates()}
                        >
                          <RefreshCw
                            className={cn(
                              'h-3.5 w-3.5',
                              updateState?.status === 'checking' && 'animate-spin'
                            )}
                          />
                          {updateState?.status === 'checking'
                            ? t.settings.updateCheckingBtn
                            : t.settings.updateCheckBtn}
                        </Button>

                        {updateState?.status === 'available' && (
                          <Button
                            variant="primary"
                            size="xs"
                            disabled={updaterActionBusy}
                            onClick={() => void handleDownloadUpdate()}
                          >
                            {updateState.canAutoUpdate ? (
                              <Download className="h-3.5 w-3.5" />
                            ) : (
                              <ExternalLink className="h-3.5 w-3.5" />
                            )}
                            {updateState.canAutoUpdate
                              ? t.settings.updateDownloadBtn
                              : t.settings.updateOpenReleaseBtn}
                          </Button>
                        )}

                        {updateState?.status === 'downloaded' && (
                          <Button
                            variant="primary"
                            size="xs"
                            onClick={() => void handleInstallUpdate()}
                          >
                            <RotateCw className="h-3.5 w-3.5" />
                            {t.settings.updateInstallBtn}
                          </Button>
                        )}
                      </div>
                    </div>

                    {updateState?.status === 'downloading' && updateState.progress && (
                      <div className="space-y-1.5 rounded-lg border border-border-subtle bg-bg-app p-3">
                        <div className="flex items-center justify-between text-[11px] font-mono text-fg-secondary">
                          <span>
                            {formatBytes(updateState.progress.transferred)} /{' '}
                            {formatBytes(updateState.progress.total)}
                          </span>
                          <span>
                            {updateState.progress.percent.toFixed(1)}% ·{' '}
                            {formatBytes(updateState.progress.bytesPerSecond)}/s
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-bg-hover">
                          <div
                            className="h-full rounded-full bg-accent transition-[width] duration-200"
                            style={{
                              width: `${Math.min(100, Math.max(0, updateState.progress.percent))}%`
                            }}
                          />
                        </div>
                      </div>
                    )}

                    {updateState && !updateState.canAutoUpdate && (
                      <p className="rounded-lg border border-border-subtle bg-bg-sidebar px-3 py-2 text-[11px] leading-relaxed text-fg-muted">
                        {t.settings.updateManualHint}
                      </p>
                    )}

                    <div data-setting="updateAutoCheckLabel" tabIndex={-1} className="flex items-center justify-between gap-4 border-t border-border-subtle pt-3">
                      <div>
                        <div className="text-xs font-medium text-fg-primary">
                          {t.settings.updateAutoCheckLabel}
                        </div>
                        <p className="mt-0.5 text-2xs text-fg-muted">
                          {t.settings.updateAutoCheckDesc}
                        </p>
                      </div>
                      <AppSwitch
                        checked={settings.autoCheckUpdates !== false}
                        onCheckedChange={(checked) =>
                          void updateSettings({ autoCheckUpdates: checked })
                        }
                      />
                    </div>
                  </section>

                  {/* Release Notes & Assets Card */}
                  {updateState?.release && (
                    <section className="rounded-xl border border-border-default bg-bg-surface p-4 space-y-3">
                      <div className="flex items-center justify-between gap-3 flex-wrap border-b border-border-subtle pb-2.5">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-semibold text-fg-primary">
                              {t.settings.releaseNotesTitle}
                            </span>
                            <span className="rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[11px] font-semibold text-accent">
                              {updateState.release.tagName}
                            </span>
                            {updateState.release.releaseName &&
                              updateState.release.releaseName !== updateState.release.tagName && (
                                <span className="text-xs text-fg-secondary truncate">
                                  {updateState.release.releaseName}
                                </span>
                              )}
                          </div>
                          {updateState.release.releaseDate && (
                            <div className="mt-0.5 text-[11px] text-fg-subtle">
                              {fmt(t.settings.releasePublishedAt, {
                                date: formatIsoTime(updateState.release.releaseDate, locale, false)
                              })}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            void window.gitDesktop.openExternalUrl(updateState.release!.htmlUrl)
                          }
                          className="inline-flex items-center gap-1 text-2xs text-accent hover:underline shrink-0"
                        >
                          <span>{t.settings.releaseViewOnGithub}</span>
                          <ExternalLink className="h-3 w-3" />
                        </button>
                      </div>

                      {updateState.release.releaseNotes.trim() ? (
                        <div className="max-h-[260px] overflow-y-auto pr-1">
                          <MarkdownBody content={updateState.release.releaseNotes} />
                        </div>
                      ) : (
                        <p role="status" className="text-2xs text-fg-muted">
                          {updateState.release.detailsStatus === 'loading'
                            ? t.settings.releaseNotesLoading
                            : updateState.release.detailsStatus === 'unavailable'
                              ? t.settings.releaseNotesUnavailable
                              : t.settings.releaseNotesEmpty}
                        </p>
                      )}

                      {updateState.release.assets.length > 0 && (
                        <div className="space-y-1.5 border-t border-border-subtle pt-3">
                          <div className="text-[11px] font-semibold text-fg-secondary">
                            {t.settings.releaseAssetsTitle}
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                            {updateState.release.assets.map((asset) => (
                              <button
                                key={asset.name}
                                type="button"
                                onClick={() =>
                                  void window.gitDesktop.openExternalUrl(asset.downloadUrl)
                                }
                                className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-bg-app px-2.5 py-1.5 text-left text-[11px] text-fg-primary hover:border-border-default hover:bg-bg-hover transition-colors"
                              >
                                <span className="flex items-center gap-1.5 min-w-0">
                                  <Download className="h-3 w-3 shrink-0 text-accent" />
                                  <span className="truncate font-mono">{asset.name}</span>
                                </span>
                                <span className="shrink-0 font-mono text-[10px] text-fg-muted">
                                  {formatBytes(asset.size)}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </section>
                  )}
                </div>
              )}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
