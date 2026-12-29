import { memo, useMemo, useRef, useState, type ReactNode } from 'react'
import { Search, X } from 'lucide-react'
import { useI18n } from '@renderer/hooks/useI18n'
import type { TranslationSchema } from '@renderer/i18n/zh-CN'
import type { SettingsTab } from '@renderer/stores/appStore'

type SettingsKey = keyof TranslationSchema['settings']
type SettingEntry = [label: SettingsKey, description?: SettingsKey, anchor?: string]

const settingsEntries = {
  appearance: [
    ['themeLabel', 'themeDesc'],
    ['colorThemeLabel', 'colorThemeDesc'],
    ['accentLabel'],
    ['customColorsLabel', 'customColorsDesc'],
    ['repoIconLabel', 'repoColorDesc'],
    ['layoutLabel'],
    ['repoNavLabel'],
    ['islandRadiusLabel', undefined, 'layoutLabel'],
    ['glassLabel', 'glassDesc'],
    ['glassIntensityLabel', undefined, 'glassLabel'],
    ['glassLiquid', undefined, 'glassLabel'],
    ['zoomLabel', 'zoomDesc'],
    ['toolbarCustomLabel', 'toolbarCustomDesc'],
    ['languageLabel'],
    ['uiFontLabel'],
    ['uiFontSizeLabel'],
    ['monoFontLabel'],
    ['codeFontSizeLabel'],
    ['monoFallbackLabel', 'monoFallbackHint'],
    ['resetAppearance']
  ],
  diff: [
    ['diffDefaultModeLabel'],
    ['diffContextLabel'],
    ['tabSizeLabel'],
    ['commitLimitLabel'],
    ['defaultCommitActionLabel'],
    ['diffWordWrapLabel'],
    ['diffCollapseLabel'],
    ['diffWhitespaceLabel']
  ],
  git: [
    ['gitIdentityTitle', 'gitIdentityDesc'],
    ['gitUserName'],
    ['gitUserEmail'],
    ['autoFetchLabel', 'autoFetchDesc'],
    ['pullStrategyLabel', 'pullStrategyDesc'],
    ['pullAutoStashLabel', 'pullAutoStashDesc'],
    ['fetchPruneLabel', 'fetchPruneDesc'],
    ['historyLimitLabel'],
    ['defaultBranchLabel'],
    ['repoScanDepthLabel', 'repoScanDepthDesc']
  ],
  forge: [
    ['forgeAccountsTitle', 'forgeIntro'],
    ['forgeHostField', undefined, 'forgeAccountsTitle'],
    ['forgeScopesField', 'forgeScopesHint', 'forgeAccountsTitle'],
    ['forgeSshAliasesField', 'forgeSshAliasesHint', 'forgeAccountsTitle']
  ],
  ai: [],
  general: [
    ['closeToTrayLabel', 'closeToTrayDesc'],
    ['markdownLoadRemoteImagesLabel', 'markdownLoadRemoteImagesDesc'],
    ['terminalLabel'],
    ['onboardingRowLabel', 'onboardingRowDesc'],
    ['shortcutsTitle']
  ],
  network: [
    ['networkProxyModeLabel', 'networkProxyModeDesc'],
    ['networkProxyServerTitle', 'networkProxyPasteHint'],
    ['networkProxyAuthLabel', 'networkProxyAuthDesc'],
    ['networkProxyBypassLabel', 'networkProxyBypassDesc'],
    ['networkProxyApplyGitLabel', 'networkProxyApplyGitDesc'],
    ['networkProxyApplyAcpLabel', 'networkProxyApplyAcpDesc'],
    ['networkProxyTestTitle', 'networkProxyTestDesc']
  ],
  storage: [
    ['storageOpenDirBtn', undefined, 'storageOverview'],
    ['storageClearAllCacheBtn', undefined, 'storageOverview'],
    ['storageBrowserCacheTitle', 'storageBrowserCacheDesc', 'browserCache'],
    ['storageAvatarCacheTitle', 'storageAvatarCacheDesc', 'avatarCache'],
    ['storageAiSummaryCacheTitle', 'storageAiSummaryCacheDesc', 'aiSummaryCache'],
    ['storageUpdaterCacheTitle', 'storageUpdaterCacheDesc', 'updaterCache'],
    ['storageAiChatsTitle', 'storageAiChatsDesc', 'aiChats']
  ],
  about: [
    ['aboutOpenGithub', undefined, 'aboutLinks'],
    ['aboutOpenReleases', undefined, 'aboutLinks'],
    ['aboutOpenIssues', undefined, 'aboutLinks'],
    ['updateSectionTitle'],
    ['updateAutoCheckLabel', 'updateAutoCheckDesc']
  ]
} satisfies Record<SettingsTab, SettingEntry[]>

type AiKey = keyof TranslationSchema['ai']
const aiEntries: Array<[label: AiKey, description?: AiKey, anchor?: AiKey]> = [
  ['enableLabel', 'enableDesc'],
  ['providersTitle'],
  ['model', undefined, 'providersTitle'],
  ['baseUrl', undefined, 'providersTitle'],
  ['apiKey', undefined, 'providersTitle'],
  ['featureTitle', 'featureAssistantHint', 'providersTitle'],
  ['redactLabel', 'redactDesc'],
  ['repoTitle', 'repoDisableDesc'],
  ['commitPromptLabel', undefined, 'repoTitle']
]

export interface SettingsSearchTarget {
  tab: SettingsTab
  key: string
  anchor: string
}

interface SearchEntry extends SettingsSearchTarget {
  label: string
  description?: string
}

interface SettingsSearchProps {
  categories: Array<{ id: SettingsTab; label: string }>
  onSelect: (target: SettingsSearchTarget) => void
  children: ReactNode
}

function normalize(text: string): string {
  return text.normalize('NFKC').toLowerCase()
}

export const SettingsSearch = memo(function SettingsSearch({
  categories,
  onSelect,
  children
}: SettingsSearchProps) {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const entries = useMemo(() => {
    const result: SearchEntry[] = []
    for (const { id: tab } of categories) {
      const rows: SettingEntry[] = settingsEntries[tab]
      for (const [key, description, anchor = key] of rows) {
        result.push({
          tab,
          anchor,
          key,
          label: t.settings[key],
          description: description && t.settings[description]
        })
      }
    }
    result.push(
      { tab: 'forge', anchor: 'github', key: 'github', label: 'GitHub', description: t.settings.forgeGithubDesc },
      { tab: 'forge', anchor: 'gitee', key: 'gitee', label: 'Gitee', description: t.settings.forgeGiteeDesc },
      { tab: 'forge', anchor: 'gitlab', key: 'gitlab', label: 'GitLab', description: t.settings.forgeGitlabDesc }
    )
    for (const [key, description, anchor = key] of aiEntries) {
      result.push({ tab: 'ai', anchor, key, label: t.ai[key], description: description && t.ai[description] })
    }
    return result.map((entry) => {
      const category = categories.find(({ id }) => id === entry.tab)?.label ?? ''
      return {
        ...entry,
        category,
        labelText: normalize(entry.label),
        searchText: normalize([entry.label, category, entry.description].join(' '))
      }
    })
  }, [categories, t])

  const search = normalize(query).trim()
  const terms = search.split(/\s+/)
  const matches = search
    ? entries
        .filter(({ searchText }) => terms.every((term) => searchText.includes(term)))
        .sort((a, b) => Number(b.labelText.includes(search)) - Number(a.labelText.includes(search)))
    : []

  return (
    <>
      <div role="search" className="relative mb-2 shrink-0">
        <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
        <input
          ref={inputRef}
          value={query}
          maxLength={100}
          aria-label={t.settings.searchPlaceholder}
          placeholder={t.settings.searchPlaceholder}
          className="h-8 w-full min-w-0 rounded-lg border border-border-default bg-bg-surface pl-8 pr-7 text-xs text-fg-primary placeholder:text-fg-muted"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && matches[0]) {
              event.preventDefault()
              onSelect(matches[0])
            }
          }}
        />
        {query && (
          <button
            type="button"
            aria-label={t.settings.searchClear}
            className="absolute right-1 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
            onClick={() => {
              setQuery('')
              inputRef.current?.focus()
            }}
          >
            <X aria-hidden="true" className="h-3 w-3" />
          </button>
        )}
      </div>
      <div className="min-h-0 overflow-y-auto">
        {search ? (
          matches.length > 0 ? (
            <ul className="space-y-0.5">
              {matches.map((match) => (
                <li key={match.key}>
                  <button
                    type="button"
                    className="flex w-full flex-col gap-0.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-bg-hover focus-visible:bg-bg-hover"
                    onClick={() => onSelect(match)}
                  >
                    <span className="max-w-full break-words text-xs font-medium text-fg-primary">{match.label}</span>
                    <span className="max-w-full break-words text-2xs text-fg-muted">{match.category}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p role="status" className="px-2.5 py-2 text-xs text-fg-muted">{t.settings.searchEmpty}</p>
          )
        ) : children}
      </div>
    </>
  )
})
