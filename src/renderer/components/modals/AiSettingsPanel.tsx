import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronDown, Eye, EyeOff, Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import {
  AI_PROVIDER_DEFAULT_BASE_URL,
  DEFAULT_AI_SETTINGS,
  aiProviderNeedsKey,
  aiRepoKey,
  AI_FEATURES,
  type AiFeature,
  type AiModelInfo,
  type AiProviderConfig,
  type AiProviderKind,
  type AiSecretStatus,
  type AiSettings
} from '@shared/ai-types'
import type { FriendlyGitError } from '@shared/error-codes'
import { useAppStore } from '@renderer/stores/appStore'
import { useAiModelCatalog } from '@renderer/hooks/useAiModelCatalog'
import { useI18n } from '@renderer/hooks/useI18n'
import { AppSelect, AppSwitch, Button } from '@renderer/components/ui/primitives'
import { cn } from '@renderer/utils/cn'

const MODEL_PLACEHOLDER: Record<AiProviderKind, string> = {
  openai: 'gpt-4.1-mini',
  anthropic: 'claude-haiku-5-5',
  gemini: 'gemini-2.5-flash',
  ollama: 'qwen2.5-coder:7b',
  'openai-compatible': 'deepseek-chat'
}

const inputCls =
  'w-full rounded-lg border border-border-default bg-bg-app px-2.5 py-1.5 text-xs text-fg-primary placeholder:text-fg-subtle focus:border-accent focus:outline-none'

type StatusLine = { ok: boolean; text: string }

function useFriendlyText(): (err?: FriendlyGitError) => string {
  const { locale } = useI18n()
  return useCallback(
    (err) => {
      if (!err) return ''
      return locale === 'zh-CN' ? `${err.titleZh}：${err.hintZh}` : `${err.titleEn}: ${err.hintEn}`
    },
    [locale]
  )
}

/** Text input that keeps typing local and saves on blur / Enter (no settings write per keystroke) */
const BlurCommitInput = memo(function BlurCommitInput({
  value,
  onCommit,
  placeholder,
  mono
}: {
  value: string
  onCommit: (next: string) => void
  placeholder?: string
  mono?: boolean
}) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = () => {
    const next = draft.trim()
    if (next !== value) onCommit(next)
  }
  return (
    <input
      type="text"
      maxLength={500}
      value={draft}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
      }}
      className={cn(inputCls, mono && 'font-mono')}
    />
  )
})

/**
 * Model name field: a searchable list fetched from the provider's model endpoint when first opened,
 * while still accepting any typed name (some compatible services have no model list).
 * `cacheKey` changes (service, endpoint, key) drop the fetched list.
 */
const ModelCombobox = memo(function ModelCombobox({
  value,
  placeholder,
  models,
  loading,
  error,
  load,
  onCommit
}: {
  value: string
  placeholder: string
  models: AiModelInfo[] | null
  loading: boolean
  error: string
  load: (refresh?: boolean) => Promise<void>
  onCommit: (next: string) => void
}) {
  const { t, fmt } = useI18n()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (open && models === null && !loading) void load(false)
  }, [open, models, loading, load])

  const filtered = useMemo(() => {
    const list = models ?? []
    const q = query.trim().toLowerCase()
    if (!q) return list
    return list.filter(
      (m) => m.id.toLowerCase().includes(q) || (m.label?.toLowerCase().includes(q) ?? false)
    )
  }, [models, query])

  const typed = query.trim()
  // Offer the typed text as-is when no listed model has exactly that id
  const offerCustom = typed !== '' && !(models ?? []).some((m) => m.id === typed)

  const commit = (next: string) => {
    setOpen(false)
    if (next !== value) onCommit(next)
  }

  return (
    <DropdownMenu.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) {
          setQuery('')
        }
      }}
    >
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          className="inline-flex h-8 w-full items-center justify-between gap-2 rounded-lg border border-border-default bg-bg-surface px-2.5 text-xs text-fg-primary transition-colors hover:border-border-strong hover:bg-bg-hover focus:border-accent focus:outline-none"
        >
          <span className={cn('truncate font-mono', !value && 'text-fg-subtle')}>
            {value || placeholder}
          </span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
        </button>
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={5}
          onCloseAutoFocus={(e) => e.preventDefault()}
          style={{ width: 'max(var(--radix-dropdown-menu-trigger-width), 280px)' }}
          className="ui-popover-anim z-[60] overflow-hidden rounded-xl border border-border-default bg-bg-elevated shadow-popover text-xs"
        >
          <div className="flex items-center gap-2 border-b border-border-subtle px-2.5 py-2">
            <Search className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
            <input
              autoFocus
              type="text"
              maxLength={500}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                // Keep the menu's typeahead from stealing keystrokes; Escape still closes the menu
                if (e.key !== 'Escape') e.stopPropagation()
                if (e.key === 'Enter' && typed) {
                  e.preventDefault()
                  commit(typed)
                }
              }}
              placeholder={t.ai.modelsSearchPlaceholder}
              className="w-full bg-transparent font-mono text-xs text-fg-primary placeholder:text-fg-subtle focus:outline-none"
            />
            <button
              type="button"
              title={t.ai.modelsRefresh}
              onClick={() => void load()}
              className="flex shrink-0 items-center justify-center text-fg-muted hover:text-fg-primary"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
            </button>
          </div>

          <div className="max-h-64 overflow-y-auto p-1">
            {offerCustom && (
              <button
                type="button"
                onClick={() => commit(typed)}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-fg-primary hover:bg-bg-hover"
              >
                <Plus className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                <span className="min-w-0 truncate">{fmt(t.ai.modelsUseTyped, { name: typed })}</span>
              </button>
            )}
            {loading && models === null ? (
              <div className="px-2.5 py-1.5 text-2xs text-fg-muted">{t.ai.modelsLoading}</div>
            ) : error ? (
              <div className="px-2.5 py-1.5 text-2xs leading-relaxed text-status-deleted [overflow-wrap:anywhere]">
                {error}
                <span className="mt-0.5 block text-fg-muted">{t.ai.modelsManualHint}</span>
              </div>
            ) : filtered.length === 0 ? (
              !offerCustom && (
                <div className="px-2.5 py-1.5 text-2xs text-fg-muted">
                  {(models?.length ?? 0) === 0 ? t.ai.modelsEmpty : t.ai.modelsNoMatch}
                </div>
              )
            ) : (
              filtered.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => commit(m.id)}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-bg-hover',
                    m.id === value ? 'text-accent' : 'text-fg-primary'
                  )}
                >
                  <span className="min-w-0 truncate font-mono">{m.id}</span>
                  {m.id === value ? (
                    <Check className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    m.label &&
                    m.label !== m.id && (
                      <span className="max-w-[45%] shrink-0 truncate text-2xs text-fg-muted">
                        {m.label}
                      </span>
                    )
                  )}
                </button>
              ))
            )}
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
})

const ProviderCard = memo(function ProviderCard({
  provider,
  aiEnabled,
  isDefault,
  keyStored,
  canSaveKey,
  onChange,
  onRemove,
  onSetDefault,
  onKeyChanged
}: {
  provider: AiProviderConfig
  aiEnabled: boolean
  isDefault: boolean
  keyStored: boolean
  canSaveKey: boolean
  onChange: (id: string, patch: Partial<AiProviderConfig>) => void
  onRemove: (id: string) => void
  onSetDefault: (id: string) => void
  onKeyChanged: () => void
}) {
  const { t, fmt } = useI18n()
  const friendly = useFriendlyText()
  const pushToast = useAppStore((s) => s.pushToast)
  const [keyDraft, setKeyDraft] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [busy, setBusy] = useState<'key' | 'test' | null>(null)
  const [status, setStatus] = useState<StatusLine | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)
  /** Bumped when the key changes so the model list is fetched again with the new key */
  const [keyVersion, setKeyVersion] = useState(0)
  const catalog = useAiModelCatalog(provider.id, `${provider.kind}|${provider.baseUrl}|${keyVersion}`)
  const needsKey = aiProviderNeedsKey(provider.kind)
  const modelId = provider.model.trim()
  const canLoadLevels =
    aiEnabled && Boolean(modelId) && (!needsKey || keyStored) &&
    (provider.kind !== 'openai-compatible' || Boolean(provider.baseUrl.trim()))
  const { load: loadCatalog } = catalog
  useEffect(() => {
    if (canLoadLevels) void loadCatalog(false)
  }, [canLoadLevels, modelId, loadCatalog])

  const reasoningLevels = catalog.models?.find((model) => model.id === modelId)?.reasoningLevels ?? []
  const savedEffort = provider.reasoningEffort ?? ''
  const effortOptions = Array.from(new Set(['', ...reasoningLevels, savedEffort])).map((level) => ({
    value: level,
    label: level || t.ai.reasoningDefault
  }))

  const kindOptions: Array<{ value: AiProviderKind; label: string }> = [
    { value: 'openai', label: t.ai.kindOpenai },
    { value: 'anthropic', label: t.ai.kindAnthropic },
    { value: 'gemini', label: t.ai.kindGemini },
    { value: 'ollama', label: t.ai.kindOllama },
    { value: 'openai-compatible', label: t.ai.kindCompatible }
  ]

  const saveKey = async (value: string) => {
    setBusy('key')
    try {
      const res = await window.gitDesktop.aiSetApiKey(provider.id, value)
      if (res.ok) {
        setKeyDraft('')
        setStatus(null)
        setKeyVersion((v) => v + 1)
        pushToast({ kind: 'success', title: value ? t.ai.keySaved : t.ai.keyCleared })
        onKeyChanged()
      } else {
        setStatus({ ok: false, text: friendly(res.error) })
      }
    } finally {
      setBusy(null)
    }
  }

  const test = async () => {
    setBusy('test')
    setStatus(null)
    try {
      const res = await window.gitDesktop.aiTestProvider(provider.id)
      setStatus(
        res.ok
          ? { ok: true, text: res.data ? fmt(t.ai.testOkReply, { reply: res.data }) : t.ai.testOk }
          : { ok: false, text: friendly(res.error) }
      )
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="rounded-lg border border-border-default bg-bg-sidebar/55 p-3.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="truncate text-xs font-semibold text-fg-primary">{provider.name}</span>
          {isDefault && (
            <span className="shrink-0 rounded bg-bg-selected px-1.5 py-0.5 text-2xs text-accent">
              {t.ai.isDefault}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {!isDefault && (
            <Button size="xs" variant="ghost" onClick={() => onSetDefault(provider.id)}>
              {t.ai.setDefault}
            </Button>
          )}
          <Button size="xs" loading={busy === 'test'} disabled={busy !== null} onClick={test}>
            {busy === 'test' ? t.ai.testing : t.ai.test}
          </Button>
          <Button
            size="xs"
            variant={confirmRemove ? 'danger' : 'ghost'}
            onClick={() => (confirmRemove ? onRemove(provider.id) : setConfirmRemove(true))}
            onBlur={() => setConfirmRemove(false)}
            title={t.ai.removeProvider}
          >
            {confirmRemove ? t.ai.removeProviderConfirm : <Trash2 className="h-3.5 w-3.5" />}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <label className="space-y-1 min-w-0">
          <span className="block text-2xs font-medium text-fg-secondary">{t.ai.providerName}</span>
          <BlurCommitInput
            value={provider.name}
            onCommit={(name) => onChange(provider.id, { name: name || t.ai.newProviderName })}
          />
        </label>
        <div className="space-y-1 min-w-0">
          <span className="block text-2xs font-medium text-fg-secondary">{t.ai.providerKind}</span>
          <AppSelect
            value={provider.kind}
            options={kindOptions}
            onChange={(kind) => {
              // Swap the endpoint only if the user had not customized it
              const keepUrl = provider.baseUrl !== AI_PROVIDER_DEFAULT_BASE_URL[provider.kind]
              onChange(provider.id, {
                kind,
                baseUrl: keepUrl ? provider.baseUrl : AI_PROVIDER_DEFAULT_BASE_URL[kind],
                reasoningEffort: undefined
              })
            }}
          />
        </div>
        <label data-setting="model" tabIndex={-1} className="space-y-1 min-w-0">
          <span className="block text-2xs font-medium text-fg-secondary">{t.ai.model}</span>
          <ModelCombobox
            value={provider.model}
            placeholder={MODEL_PLACEHOLDER[provider.kind]}
            {...catalog}
            onCommit={(model) => onChange(provider.id, { model, reasoningEffort: undefined })}
          />
        </label>
        <label data-setting="baseUrl" tabIndex={-1} className="space-y-1 min-w-0">
          <span className="block text-2xs font-medium text-fg-secondary">{t.ai.baseUrl}</span>
          <BlurCommitInput
            mono
            value={provider.baseUrl}
            placeholder={
              provider.kind === 'openai-compatible' ? t.ai.baseUrlRequired : t.ai.baseUrlDefault
            }
            onCommit={(baseUrl) => onChange(provider.id, { baseUrl, reasoningEffort: undefined })}
          />
        </label>
        {modelId && (
          <div className="min-w-0 space-y-1">
            <span className="block text-2xs font-medium text-fg-secondary">{t.ai.reasoningEffort}</span>
            <AppSelect
              value={savedEffort}
              ariaLabel={t.ai.reasoningEffort}
              disabled={effortOptions.length === 1}
              options={effortOptions}
              onChange={(effort) => onChange(provider.id, { reasoningEffort: effort || undefined })}
            />
            {canLoadLevels && catalog.error ? (
              <Button
                size="xs"
                title={catalog.error}
                onClick={() => void catalog.load()}
              >
                {t.ai.reasoningRetry}
              </Button>
            ) : canLoadLevels && reasoningLevels.length === 0 ? (
              <p role="status" className="text-2xs text-fg-muted">
                {catalog.loading || !catalog.models ? t.ai.modelsLoading : t.ai.reasoningNotListed}
              </p>
            ) : null}
          </div>
        )}
      </div>

      {provider.kind === 'openai-compatible' && (
        <p className="text-2xs text-fg-muted leading-relaxed">{t.ai.compatibleHint}</p>
      )}

      <div data-setting="apiKey" tabIndex={-1} className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-2xs font-medium text-fg-secondary">{t.ai.apiKey}</span>
          <span
            className={cn('text-2xs', keyStored ? 'text-status-added' : 'text-fg-subtle')}
          >
            {keyStored ? t.ai.apiKeyStored : needsKey ? t.ai.apiKeyNotSet : t.ai.apiKeyOptional}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1 min-w-0">
            <input
              type={showKey ? 'text' : 'password'}
              maxLength={500}
              value={keyDraft}
              disabled={!canSaveKey}
              onChange={(e) => setKeyDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && keyDraft.trim()) void saveKey(keyDraft)
              }}
              placeholder={t.ai.apiKeyPlaceholder}
              className={cn(inputCls, 'pr-8 font-mono disabled:opacity-45')}
            />
            <button
              type="button"
              onClick={() => setShowKey((v) => !v)}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-fg-muted hover:text-fg-primary"
            >
              {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
          </div>
          <Button
            size="xs"
            variant="primary"
            disabled={!keyDraft.trim() || busy !== null || !canSaveKey}
            loading={busy === 'key' && Boolean(keyDraft)}
            onClick={() => void saveKey(keyDraft)}
          >
            {t.ai.saveKey}
          </Button>
          {keyStored && (
            <Button size="xs" variant="ghost" disabled={busy !== null} onClick={() => void saveKey('')}>
              {t.ai.clearKey}
            </Button>
          )}
        </div>
      </div>

      {status && (
        <div
          className={cn(
            'text-2xs leading-relaxed [overflow-wrap:anywhere]',
            status.ok ? 'text-status-added' : 'text-status-deleted'
          )}
        >
          {status.text}
        </div>
      )}
    </section>
  )
})

/** Per-repository commit prompt; saved on blur */
const RepoPromptInput = memo(function RepoPromptInput({
  value,
  onCommit
}: {
  value: string
  onCommit: (next: string) => void
}) {
  const { t } = useI18n()
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return (
    <textarea
      rows={3}
      maxLength={2000}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft.trim() !== value) onCommit(draft.trim())
      }}
      placeholder={t.ai.commitPromptPlaceholder}
      className={cn(inputCls, 'resize-none leading-relaxed')}
    />
  )
})

export function AiSettingsPanel() {
  const { t } = useI18n()
  const ai = useAppStore((s) => s.settings.ai) ?? DEFAULT_AI_SETTINGS
  const activeRepoPath = useAppStore((s) => s.settings.activeRepoPath)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const [secretStatus, setSecretStatus] = useState<AiSecretStatus | null>(null)

  const refreshSecrets = useCallback(() => {
    void window.gitDesktop.aiGetSecretStatus().then(setSecretStatus)
  }, [])
  useEffect(refreshSecrets, [refreshSecrets])

  const saveAi = useCallback(
    (patch: Partial<AiSettings>) => {
      const current = useAppStore.getState().settings.ai ?? DEFAULT_AI_SETTINGS
      void updateSettings({ ai: { ...current, ...patch } })
    },
    [updateSettings]
  )

  const changeProvider = useCallback(
    (id: string, patch: Partial<AiProviderConfig>) => {
      const current = useAppStore.getState().settings.ai ?? DEFAULT_AI_SETTINGS
      saveAi({ providers: current.providers.map((p) => (p.id === id ? { ...p, ...patch } : p)) })
    },
    [saveAi]
  )

  const removeProvider = useCallback(
    (id: string) => {
      const current = useAppStore.getState().settings.ai ?? DEFAULT_AI_SETTINGS
      const providers = current.providers.filter((p) => p.id !== id)
      const featureProviders = { ...current.featureProviders }
      for (const key of Object.keys(featureProviders) as Array<keyof typeof featureProviders>) {
        if (featureProviders[key] === id) delete featureProviders[key]
      }
      saveAi({
        providers,
        featureProviders,
        defaultProviderId:
          current.defaultProviderId === id ? (providers[0]?.id ?? null) : current.defaultProviderId
      })
      void window.gitDesktop.aiSetApiKey(id, '').then(refreshSecrets)
    },
    [saveAi, refreshSecrets]
  )

  const setDefault = useCallback((id: string) => saveAi({ defaultProviderId: id }), [saveAi])

  const addProvider = () => {
    const provider: AiProviderConfig = {
      id: crypto.randomUUID(),
      kind: 'openai-compatible',
      name: t.ai.newProviderName,
      baseUrl: AI_PROVIDER_DEFAULT_BASE_URL['openai-compatible'],
      model: ''
    }
    saveAi({
      providers: [...ai.providers, provider],
      defaultProviderId: ai.defaultProviderId ?? provider.id
    })
  }

  const repoKey = activeRepoPath ? aiRepoKey(activeRepoPath) : null
  const repoDisabled = repoKey ? ai.disabledRepos.includes(repoKey) : false
  const canSaveKey = secretStatus?.encryptionAvailable ?? false

  const featureLabels: Record<AiFeature, string> = {
    commitMessage: t.ai.featureCommitMessage,
    ciAnalysis: t.ai.featureCiAnalysis,
    itemSummary: t.ai.featureItemSummary,
    terminal: t.ai.featureTerminal,
    assistant: t.ai.featureAssistant
  }

  const providerOptions = [
    { value: '', label: t.ai.featureUseDefault },
    ...ai.providers.map((p) => ({ value: p.id, label: p.name }))
  ]

  return (
    <div className="space-y-5">
      <p className="text-2xs text-fg-muted leading-relaxed">{t.ai.settingsIntro}</p>

      <div data-setting="enableLabel" tabIndex={-1} className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-fg-primary">{t.ai.enableLabel}</div>
          <div className="text-2xs text-fg-muted">{t.ai.enableDesc}</div>
        </div>
        <AppSwitch checked={ai.enabled} onCheckedChange={(enabled) => saveAi({ enabled })} />
      </div>

      {secretStatus && !secretStatus.encryptionAvailable && (
        <p className="rounded-lg border border-status-deleted px-3 py-2 text-2xs text-status-deleted">
          {t.ai.encryptionUnavailable}
        </p>
      )}
      {secretStatus?.weakEncryption && (
        <p className="rounded-lg border border-status-modified px-3 py-2 text-2xs text-status-modified">
          {t.ai.weakEncryption}
        </p>
      )}

      <section data-setting="providersTitle" tabIndex={-1} className="space-y-2.5 border-t border-border-subtle pt-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-fg-primary">{t.ai.providersTitle}</span>
          <Button size="xs" onClick={addProvider}>
            <Plus className="h-3.5 w-3.5" />
            {t.ai.addProvider}
          </Button>
        </div>
        {ai.providers.length === 0 ? (
          <p className="text-2xs text-fg-subtle">{t.ai.noProviders}</p>
        ) : (
          ai.providers.map((provider) => (
            <ProviderCard
              key={provider.id}
              provider={provider}
              aiEnabled={ai.enabled}
              isDefault={ai.defaultProviderId === provider.id}
              keyStored={Boolean(secretStatus?.configured[provider.id])}
              canSaveKey={canSaveKey}
              onChange={changeProvider}
              onRemove={removeProvider}
              onSetDefault={setDefault}
              onKeyChanged={refreshSecrets}
            />
          ))
        )}
      </section>

      {ai.providers.length > 1 && (
        <section data-setting="featureTitle" tabIndex={-1} className="space-y-2.5 border-t border-border-subtle pt-4">
          <span className="text-xs font-semibold text-fg-primary">{t.ai.featureTitle}</span>
          {AI_FEATURES.map((feature) => (
            <div key={feature} className="flex items-center justify-between gap-4">
              <span className="min-w-0 truncate text-xs text-fg-primary">{featureLabels[feature]}</span>
              <div className="w-[200px] shrink-0">
                <AppSelect
                  value={
                    ai.providers.some((p) => p.id === ai.featureProviders[feature])
                      ? (ai.featureProviders[feature] ?? '')
                      : ''
                  }
                  options={providerOptions}
                  onChange={(id) => {
                    const featureProviders = { ...ai.featureProviders }
                    if (id) featureProviders[feature] = id
                    else delete featureProviders[feature]
                    saveAi({ featureProviders })
                  }}
                />
              </div>
            </div>
          ))}
          <p className="text-2xs leading-relaxed text-fg-muted">{t.ai.featureAssistantHint}</p>
        </section>
      )}

      <section className="space-y-2.5 border-t border-border-subtle pt-4">
        <span className="text-xs font-semibold text-fg-primary">{t.ai.privacyTitle}</span>
        <div data-setting="redactLabel" tabIndex={-1} className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-xs font-medium text-fg-primary">{t.ai.redactLabel}</div>
            <div className="text-2xs text-fg-muted leading-relaxed">{t.ai.redactDesc}</div>
          </div>
          <AppSwitch
            checked={ai.redactSecrets}
            onCheckedChange={(redactSecrets) => saveAi({ redactSecrets })}
          />
        </div>
      </section>

      <section data-setting="repoTitle" tabIndex={-1} className="space-y-2.5 border-t border-border-subtle pt-4">
        <span className="text-xs font-semibold text-fg-primary">{t.ai.repoTitle}</span>
        {!activeRepoPath || !repoKey ? (
          <p className="text-2xs text-fg-subtle">{t.ai.repoNone}</p>
        ) : (
          <>
            <div className="truncate font-mono text-2xs text-fg-muted" title={activeRepoPath}>
              {activeRepoPath}
            </div>
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-xs font-medium text-fg-primary">{t.ai.repoDisableLabel}</div>
                <div className="text-2xs text-fg-muted">{t.ai.repoDisableDesc}</div>
              </div>
              <AppSwitch
                checked={repoDisabled}
                onCheckedChange={(off) =>
                  saveAi({
                    disabledRepos: off
                      ? [...ai.disabledRepos.filter((k) => k !== repoKey), repoKey]
                      : ai.disabledRepos.filter((k) => k !== repoKey)
                  })
                }
              />
            </div>
            <label data-setting="commitPromptLabel" tabIndex={-1} className="block space-y-1">
              <span className="block text-xs font-medium text-fg-primary">
                {t.ai.commitPromptLabel}
              </span>
              <RepoPromptInput
                value={ai.commitPrompts[repoKey] ?? ''}
                onCommit={(prompt) => {
                  const current = useAppStore.getState().settings.ai ?? DEFAULT_AI_SETTINGS
                  const commitPrompts = { ...current.commitPrompts }
                  if (prompt) commitPrompts[repoKey] = prompt
                  else delete commitPrompts[repoKey]
                  saveAi({ commitPrompts })
                }}
              />
            </label>
          </>
        )}
      </section>
    </div>
  )
}
