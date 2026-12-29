import { DEFAULT_AI_SETTINGS, type AiSettings } from './ai-types'
import { DEFAULT_FORGE_CONFIG, type ForgeConfig } from './forge-types'
import { DEFAULT_NETWORK_PROXY, type NetworkProxyConfig } from './network-types'

export type ThemeMode = 'dark' | 'light' | 'system'
export type ResolvedTheme = 'dark' | 'light'
export type AccentColor = 'indigo' | 'blue' | 'emerald' | 'teal' | 'amber' | 'rose' | 'slate'
/** 'theme' = use the active color theme's own accent */
export type AccentChoice = 'theme' | AccentColor
export type ColorThemeId = 'cleargit' | 'github' | 'one' | 'catppuccin' | 'notion'
export type RepoColorStyle = 'elegant' | 'vibrant' | 'pastel' | 'ocean' | 'monochrome'
export type LayoutMode = 'compact' | 'islands'
/** Where the open-repository list lives: left rail or browser-style tab strip under the title bar */
export type RepoNavPosition = 'sidebar' | 'tabs'
export type LocaleCode = 'zh-CN' | 'en-US'
export type DiffViewMode = 'split' | 'unified'
export type CommitActionMode = 'commit' | 'commit-push'
export type PullStrategy = 'default' | 'ff-only' | 'merge' | 'rebase'
export type UiFontPreset = 'system' | 'pingfang' | 'yahei' | 'rounded' | 'custom'
export type MonoFontPreset = 'jetbrains' | 'cascadia' | 'fira' | 'consolas' | 'custom'
export type TerminalPreference =
  | 'auto'
  | 'pwsh'
  | 'git-bash'
  | 'powershell'
  | 'cmd'
  | 'wsl'
  | 'wt'

export interface PanelSizes {
  rail?: number
  sidebar?: number
  changesList?: number
  historyList?: number
  logDrawerHeight?: number
  /** AI assistant side panel width (px) */
  assistant?: number
}

export interface GlobalGitIdentity {
  userName: string
  userEmail: string
}

export interface RepoFolderGroup {
  path: string
  name: string
  collapsed: boolean
  repos: string[]
}

export interface ToolbarItemsConfig {
  newBranch: boolean
  merge: boolean
  stash: boolean
  discard: boolean
  fetch: boolean
  pull: boolean
  push: boolean
  moreActions: boolean
  refresh: boolean
  terminal: boolean
  explorer: boolean
  theme: boolean
  language: boolean
  commandPalette: boolean
}

export interface ForgeTokensConfig {
  githubToken: string
  giteeToken: string
  gitlabToken: string
  /** Optional comma-separated self-hosted GitLab hostnames, e.g. "gitlab.company.com" */
  gitlabHosts: string
}

/** User color overrides on top of the active color theme; unset keys follow the theme. */
export interface CustomColorSeeds {
  background?: string
  sidebar?: string
  foreground?: string
  accent?: string
  border?: string
}

export interface CustomColorsConfig {
  light: CustomColorSeeds
  dark: CustomColorSeeds
}

export interface AppSettings {
  theme: ThemeMode
  colorTheme: ColorThemeId
  accentColor: AccentChoice
  customColors: CustomColorsConfig
  /** Show colored initials tiles in the repo rail; off = text-only rows (collapsed rail keeps monochrome initials) */
  showRepoIcons: boolean
  repoColorStyle: RepoColorStyle
  layoutMode: LayoutMode
  repoNavPosition: RepoNavPosition
  islandRadius: number
  glassEnabled: boolean
  glassIntensity: number
  zoomFactor: number
  closeToTray: boolean
  autoCheckUpdates: boolean
  onboardingCompleted: boolean
  toolbarItems: ToolbarItemsConfig
  locale: LocaleCode
  uiFontPreset: UiFontPreset
  uiCustomFont: string
  uiFontSize: number
  monoFontPreset: MonoFontPreset
  monoCustomFont: string
  monoFallbackFont: string
  codeFontSize: number
  diffViewMode: DiffViewMode
  diffContextLines: number
  tabSize: number
  ignoreWhitespace: boolean
  collapseUnchanged: boolean
  wordWrap: boolean
  markdownLoadRemoteImages: boolean
  commitSummaryLimit: number
  defaultCommitAction: CommitActionMode
  historyLimit: number
  autoFetchMinutes: number
  pullStrategy: PullStrategy
  pullAutoStash: boolean
  fetchPrune: boolean
  defaultInitBranch: string
  repoScanDepth: number
  /** Legacy plaintext forge tokens kept only for one-time migration into safeStorage */
  forgeTokens: ForgeTokensConfig
  /** Multi-account forge metadata & per-repo bindings (tokens live encrypted in main safeStorage) */
  forge: ForgeConfig
  ai: AiSettings
  networkProxy: NetworkProxyConfig
  preferredTerminal: TerminalPreference
  railCollapsed: boolean
  sidebarCollapsed: boolean
  openRepos: string[]
  repoFolders: RepoFolderGroup[]
  activeRepoPath: string | null
  panelSizes: PanelSizes
}

/** Material stop immediately after the 100% frosted-glass range. */
export const LIQUID_GLASS_INTENSITY = 105

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  colorTheme: 'cleargit',
  accentColor: 'theme',
  customColors: { light: {}, dark: {} },
  showRepoIcons: true,
  repoColorStyle: 'elegant',
  layoutMode: 'compact',
  repoNavPosition: 'sidebar',
  islandRadius: 10,
  glassEnabled: false,
  glassIntensity: 55,
  zoomFactor: 1,
  closeToTray: false,
  autoCheckUpdates: true,
  onboardingCompleted: false,
  toolbarItems: {
    newBranch: true,
    merge: true,
    stash: true,
    discard: true,
    fetch: true,
    pull: true,
    push: true,
    moreActions: true,
    refresh: true,
    terminal: true,
    explorer: true,
    theme: true,
    language: true,
    commandPalette: true
  },
  locale: 'zh-CN',
  uiFontPreset: 'system',
  uiCustomFont: '',
  uiFontSize: 13,
  monoFontPreset: 'jetbrains',
  monoCustomFont: '',
  monoFallbackFont: '',
  codeFontSize: 12,
  diffViewMode: 'split',
  diffContextLines: 3,
  tabSize: 4,
  ignoreWhitespace: false,
  collapseUnchanged: false,
  wordWrap: false,
  markdownLoadRemoteImages: false,
  commitSummaryLimit: 50,
  defaultCommitAction: 'commit',
  historyLimit: 400,
  autoFetchMinutes: 0,
  pullStrategy: 'default',
  pullAutoStash: false,
  fetchPrune: true,
  defaultInitBranch: 'main',
  repoScanDepth: 2,
  forgeTokens: {
    githubToken: '',
    giteeToken: '',
    gitlabToken: '',
    gitlabHosts: ''
  },
  forge: DEFAULT_FORGE_CONFIG,
  ai: DEFAULT_AI_SETTINGS,
  networkProxy: DEFAULT_NETWORK_PROXY,
  preferredTerminal: 'auto',
  railCollapsed: false,
  sidebarCollapsed: false,
  openRepos: [],
  repoFolders: [],
  activeRepoPath: null,
  panelSizes: {
    rail: 228,
    sidebar: 224,
    changesList: 320,
    historyList: 54,
    logDrawerHeight: 220,
    assistant: 360
  }
}
