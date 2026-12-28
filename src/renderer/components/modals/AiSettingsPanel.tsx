import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronDown, ChevronRight, Eye, EyeOff, Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import {
  AI_PROVIDER_DEFAULT_BASE_URL,
  AI_ACP_PRESETS,
  DEFAULT_AI_SETTINGS,
  aiProviderNeedsKey,
  aiRepoKey,
  AI_FEATURES,
  isAssistantOnlyProvider,
  type AiAcpConfig,
  type AiAcpPreset,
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
import { AiProviderLogo } from '@renderer/components/ai/AiProviderLogo'
import { cn } from '@renderer/utils/cn'

const MODEL_PLACEHOLDER: Record<AiProviderKind, string> = {
  openai: 'gpt-4.1-mini',
  anthropic: 'claude-haiku-5-5',
  gemini: 'gemini-2.5-flash',
  ollama: 'qwen2.5-coder:7b',
  'openai-compatible': 'deepseek-chat',
  acp: ''
}

const inputCls =
  'h-8 w-full rounded-lg border border-border-default bg-bg-app px-2.5 text-xs text-fg-primary placeholder:text-fg-subtle focus:border-accent focus:outline-none'

const textareaCls =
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

const EMPTY_ACP: AiAcpConfig = { preset: 'custom', command: '', args: [] }

const AcpProviderFields = memo(function AcpProviderFields({
  provider, onChange
}: {
  provider: AiProviderConfig
  onChange: (id: string, patch: Partial<AiProviderConfig>) => void
}) {
  const { t, fmt } = useI18n()
  const config = provider.acp ?? EMPTY_ACP
  const argsText = config.args.join('\n')
  const envText = Object.entries(config.env ?? {}).map(([key, value]) => key + '=' + value).join('\n')
  const [args, setArgs] = useState(argsText)
  const [env, setEnv] = useState(envText)
  const [envInvalid, setEnvInvalid] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  useEffect(() => setArgs(argsText), [argsText])
  useEffect(() => { setEnv(envText); setEnvInvalid(false) }, [envText])
  const changeConfig = (patch: Partial<AiAcpConfig>) => onChange(provider.id, { acp: { ...config, ...patch } })
  const presetOptions = (Object.keys(AI_ACP_PRESETS) as AiAcpPreset[]).map((value) => ({
    value, label: AI_ACP_PRESETS[value].name || t.ai.acpCustom
  }))
  const advancedCount = config.args.length + Object.keys(config.env ?? {}).length
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div className="min-w-0 space-y-1">
          <span className="block text-2xs font-medium text-fg-secondary">{t.ai.acpPreset}</span>
          <AppSelect
            ariaLabel={t.ai.acpPreset}
            value={config.preset}
            options={presetOptions}
            onChange={(preset) => {
              const previous = AI_ACP_PRESETS[config.preset]
              const next = AI_ACP_PRESETS[preset]
              const useTemplate = preset !== 'custom'
              onChange(provider.id, {
                name: useTemplate && (provider.name === t.ai.newProviderName || provider.name === previous.name)
                  ? next.name : provider.name,
                acp: {
                  ...config, preset,
                  command: useTemplate && (!config.command || config.command === previous.command) ? next.command : config.command,
                  args: useTemplate && (!config.args.length || argsText === previous.args.join('\n')) ? [...next.args] : config.args
                }
              })
            }}
          />
        </div>
        <label className="min-w-0 space-y-1">
          <span className="block text-2xs font-medium text-fg-secondary">{t.ai.acpCommand}</span>
          <BlurCommitInput mono value={config.command} placeholder="codex-acp" onCommit={(command) => changeConfig({ command })} />
        </label>
      </div>

      <div className="rounded-lg border border-border-subtle bg-bg-app px-3 py-2 text-2xs leading-relaxed text-fg-muted space-y-1">
        <p>{t.ai.acpScope} {t.ai.acpPrivacy}</p>
        {config.preset === 'codex' && <p>{t.ai.acpCodexRuntime}</p>}
      </div>

      <details
        open={advancedOpen || envInvalid}
        onToggle={(event) => setAdvancedOpen((event.currentTarget as HTMLDetailsElement).open)}
        className="rounded-lg border border-border-subtle bg-bg-app"
      >
        <summary className="flex cursor-pointer select-none items-center justify-between gap-2 px-3 py-2 text-2xs font-medium text-fg-secondary hover:text-fg-primary">
          <span className="flex min-w-0 items-center gap-1.5">
            <ChevronRight
              className={cn(
                'h-3.5 w-3.5 shrink-0 text-fg-muted transition-transform duration-150',
                (advancedOpen || envInvalid) && 'rotate-90'
              )}
            />
            <span className="truncate">{t.ai.acpAdvancedOptions}</span>
          </span>
          {advancedCount > 0 && (
            <span className="shrink-0 rounded bg-bg-surface px-1.5 py-0.5 text-2xs font-medium text-fg-muted tabular-nums">
              {fmt(t.ai.acpAdvancedCount, { count: advancedCount })}
            </span>
          )}
        </summary>
        <div className="space-y-2.5 border-t border-border-subtle px-3 py-2.5">
          <label className="block space-y-1">
            <span className="block text-2xs font-medium text-fg-secondary">{t.ai.acpArgs}</span>
            <textarea rows={4} maxLength={8192} value={args} onChange={(event) => setArgs(event.target.value)}
              onBlur={() => {
                const lines = args === '' ? [] : args.replace(/\r/g, '').split('\n')
                if (args !== argsText) changeConfig({ args: lines })
              }}
              className={cn(textareaCls, 'font-mono resize-none leading-relaxed')} spellCheck={false} />
          </label>
          <label className="block space-y-1">
            <span className="block text-2xs font-medium text-fg-secondary">{t.ai.acpEnv}</span>
            <span className="block text-2xs text-fg-muted">{t.ai.acpEnvHint}</span>
            <textarea rows={4} maxLength={8192} value={env} onChange={(event) => setEnv(event.target.value)}
              onBlur={() => {
                const lines = env.split(/\r?\n/).filter(Boolean)
                const parsed = lines.map((line) => /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line))
                const invalid = parsed.some((line) => !line)
                setEnvInvalid(invalid)
                if (!invalid && env !== envText) {
                  changeConfig({ env: Object.fromEntries(parsed.flatMap((line) => line ? [[line[1], line[2]]] : [])) })
                }
              }}
              aria-invalid={envInvalid} className={cn(textareaCls, 'font-mono resize-none leading-relaxed')} spellCheck={false} />
          </label>
          {envInvalid && <p role="alert" className="text-2xs text-status-deleted">{t.ai.acpEnvInvalid}</p>}
        </div>
      </details>
    </div>
  )
})

interface QuickAddTemplate {
  key: string
  group: 'model' | 'acp'
  kind: AiProviderKind
  preset?: AiAcpPreset
  label: string
  build: () => Omit<AiProviderConfig, 'id'>
}

function useQuickAddTemplates(): QuickAddTemplate[] {
  const { t } = useI18n()
  return useMemo(
    () => [
      {
        key: 'openai-compatible',
        group: 'model',
        kind: 'openai-compatible',
        label: t.ai.kindCompatible,
        build: () => ({
          kind: 'openai-compatible',
          name: t.ai.kindCompatible,
          baseUrl: AI_PROVIDER_DEFAULT_BASE_URL['openai-compatible'],
          model: ''
        })
      },
      {
        key: 'openai',
        group: 'model',
        kind: 'openai',
        label: t.ai.kindOpenai,
        build: () => ({
          kind: 'openai',
          name: 'OpenAI',
          baseUrl: AI_PROVIDER_DEFAULT_BASE_URL.openai,
          model: ''
        })
      },
      {
        key: 'anthropic',
        group: 'model',
        kind: 'anthropic',
        label: t.ai.kindAnthropic,
        build: () => ({
          kind: 'anthropic',
          name: 'Anthropic',
          baseUrl: AI_PROVIDER_DEFAULT_BASE_URL.anthropic,
          model: ''
        })
      },
      {
        key: 'gemini',
        group: 'model',
        kind: 'gemini',
        label: t.ai.kindGemini,
        build: () => ({
          kind: 'gemini',
          name: 'Google Gemini',
          baseUrl: AI_PROVIDER_DEFAULT_BASE_URL.gemini,
          model: ''
        })
      },
      {
        key: 'ollama',
        group: 'model',
        kind: 'ollama',
        label: t.ai.kindOllama,
        build: () => ({
          kind: 'ollama',
          name: 'Ollama',
          baseUrl: AI_PROVIDER_DEFAULT_BASE_URL.ollama,
          model: ''
        })
      },
      {
        key: 'acp:codex',
        group: 'acp',
        kind: 'acp',
        preset: 'codex',
        label: AI_ACP_PRESETS.codex.name,
        build: () => ({
          kind: 'acp',
          name: AI_ACP_PRESETS.codex.name,
          baseUrl: '',
          model: '',
          acp: {
            preset: 'codex',
            command: AI_ACP_PRESETS.codex.command,
            args: [...AI_ACP_PRESETS.codex.args]
          }
        })
      },
      {
        key: 'acp:claude-code',
        group: 'acp',
        kind: 'acp',
        preset: 'claude-code',
        label: AI_ACP_PRESETS['claude-code'].name,
        build: () => ({
          kind: 'acp',
          name: AI_ACP_PRESETS['claude-code'].name,
          baseUrl: '',
          model: '',
          acp: {
            preset: 'claude-code',
            command: AI_ACP_PRESETS['claude-code'].command,
            args: [...AI_ACP_PRESETS['claude-code'].args]
          }
        })
      },
      {
        key: 'acp:antigravity',
        group: 'acp',
        kind: 'acp',
        preset: 'antigravity',
        label: AI_ACP_PRESETS.antigravity.name,
        build: () => ({
          kind: 'acp',
          name: AI_ACP_PRESETS.antigravity.name,
          baseUrl: '',
          model: '',
          acp: {
            preset: 'antigravity',
            command: AI_ACP_PRESETS.antigravity.command,
            args: [...AI_ACP_PRESETS.antigravity.args]
          }
        })
      },
      {
        key: 'acp:custom',
        group: 'acp',
        kind: 'acp',
        preset: 'custom',
        label: t.ai.acpCustom,
        build: () => ({
          kind: 'acp',
          name: t.ai.acpCustom,
          baseUrl: '',
          model: '',
          acp: { preset: 'custom', command: '', args: [] }
        })
      }
    ],
    [t]
  )
}

function isProviderReady(provider: AiProviderConfig, keyStored: boolean): boolean {
  if (provider.kind === 'acp') {
    return Boolean(provider.acp?.command?.trim())
  }
  const needsKey = aiProviderNeedsKey(provider.kind)
  const hasModel = Boolean(provider.model.trim())
  const hasKey = !needsKey || keyStored
  const hasUrl = provider.kind !== 'openai-compatible' || Boolean(provider.baseUrl.trim())
  return hasModel && hasKey && hasUrl
}

const ProviderOverviewCard = memo(function ProviderOverviewCard({
  provider,
  isSelected,
  isDefault,
  ready,
  onSelect
}: {
  provider: AiProviderConfig
  isSelected: boolean
  isDefault: boolean
  ready: boolean
  onSelect: (id: string) => void
}) {
  const { t } = useI18n()
  const isAcp = provider.kind === 'acp'
  const kindLabel = isAcp
    ? (AI_ACP_PRESETS[provider.acp?.preset ?? 'custom'].name || t.ai.acpCustom)
    : provider.kind === 'openai'
      ? t.ai.kindOpenai
      : provider.kind === 'anthropic'
        ? t.ai.kindAnthropic
        : provider.kind === 'gemini'
          ? 'Gemini'
          : provider.kind === 'ollama'
            ? 'Ollama'
            : t.ai.kindCompatible
  const detailText = isAcp
    ? (provider.acp?.command.trim() || t.ai.acpCommandNotSet)
    : (provider.model.trim() || t.ai.modelNotSet)
  const statusLabel = ready ? t.ai.providerStatusReady : t.ai.providerStatusIncomplete

  return (
    <button
      type="button"
      aria-pressed={isSelected}
      onClick={() => onSelect(provider.id)}
      className={cn(
        'ui-press flex min-w-0 flex-col gap-1 rounded-lg border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent',
        isSelected
          ? 'border-accent bg-accent-soft'
          : 'border-border-default bg-bg-surface hover:border-border-strong hover:bg-bg-hover'
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <AiProviderLogo
          kind={provider.kind}
          preset={provider.acp?.preset}
          className="h-3.5 w-3.5 shrink-0 text-fg-secondary"
        />
        <span className="min-w-0 flex-1 truncate text-xs font-semibold text-fg-primary">
          {provider.name}
        </span>
        <span
          title={statusLabel}
          aria-label={statusLabel}
          className={cn(
            'h-1.5 w-1.5 shrink-0 rounded-full',
            ready ? 'bg-status-added' : 'bg-status-modified'
          )}
        />
        {isDefault && (
          <span className="shrink-0 rounded bg-bg-selected px-1.5 py-0.5 text-2xs font-medium text-accent">
            {t.ai.isDefault}
          </span>
        )}
        {isAcp && (
          <span className="shrink-0 rounded border border-border-default bg-bg-app px-1.5 py-0.5 text-2xs font-medium text-fg-secondary">
            ACP
          </span>
        )}
      </div>
      <div className="flex min-w-0 items-center gap-1.5 text-2xs text-fg-muted">
        <span className="shrink-0">{kindLabel}</span>
        <span aria-hidden="true" className="shrink-0 text-fg-subtle">·</span>
        <span className="min-w-0 flex-1 truncate font-mono">{detailText}</span>
      </div>
    </button>
  )
})

const QuickAddMenu = memo(function QuickAddMenu({
  templates,
  onAdd
}: {
  templates: QuickAddTemplate[]
  onAdd: (template: QuickAddTemplate) => void
}) {
  const { t } = useI18n()
  const modelTemplates = templates.filter((item) => item.group === 'model')
  const acpTemplates = templates.filter((item) => item.group === 'acp')
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button size="xs">
          <Plus className="h-3.5 w-3.5" />
          <span>{t.ai.addProvider}</span>
          <ChevronDown className="h-3 w-3 text-fg-muted" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={5}
          className="ui-popover-anim z-[60] min-w-[200px] overflow-hidden rounded-xl border border-border-default bg-bg-elevated p-1 text-xs shadow-popover"
        >
          <DropdownMenu.Label className="px-2 py-1 text-2xs font-medium text-fg-muted">
            {t.ai.addGroupModels}
          </DropdownMenu.Label>
          {modelTemplates.map((item) => (
            <DropdownMenu.Item
              key={item.key}
              onSelect={() => onAdd(item)}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-fg-primary outline-none data-[highlighted]:bg-bg-hover"
            >
              <AiProviderLogo kind={item.kind} preset={item.preset} className="h-3.5 w-3.5 text-fg-secondary" />
              <span className="min-w-0 truncate">{item.label}</span>
            </DropdownMenu.Item>
          ))}
          <DropdownMenu.Separator className="my-1 h-px bg-border-subtle" />
          <DropdownMenu.Label className="px-2 py-1 text-2xs font-medium text-fg-muted">
            {t.ai.addGroupAcp}
          </DropdownMenu.Label>
          {acpTemplates.map((item) => (
            <DropdownMenu.Item
              key={item.key}
              onSelect={() => onAdd(item)}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-fg-primary outline-none data-[highlighted]:bg-bg-hover"
            >
              <AiProviderLogo kind={item.kind} preset={item.preset} className="h-3.5 w-3.5 text-fg-secondary" />
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              <span className="shrink-0 rounded border border-border-default bg-bg-app px-1 py-0.5 text-2xs text-fg-muted">
                ACP
              </span>
            </DropdownMenu.Item>
          ))}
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
  const isAcp = provider.kind === 'acp'
  const modelId = provider.model.trim()
  const canLoadLevels =
    !isAcp && aiEnabled && Boolean(modelId) && (!needsKey || keyStored) &&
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
    { value: 'openai-compatible', label: t.ai.kindCompatible },
    { value: 'acp', label: t.ai.kindAcp }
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
          ? { ok: true, text: res.data ? fmt(isAcp ? t.ai.acpTestOk : t.ai.testOkReply, { reply: res.data }) : t.ai.testOk }
          : { ok: false, text: friendly(res.error) }
      )
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="rounded-xl border border-border-default bg-bg-surface p-4 space-y-3">
      <div className="flex items-center justify-between gap-2 border-b border-border-subtle pb-2.5 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <AiProviderLogo
            kind={provider.kind}
            preset={provider.acp?.preset}
            className="h-4 w-4 shrink-0 text-fg-primary"
          />
          <span className="truncate text-xs font-semibold text-fg-primary">{provider.name}</span>
          {isDefault && (
            <span className="shrink-0 rounded bg-bg-selected px-1.5 py-0.5 text-2xs font-medium text-accent">
              {t.ai.isDefault}
            </span>
          )}
          {isAcp && (
            <span className="shrink-0 rounded border border-border-default bg-bg-app px-1.5 py-0.5 text-2xs font-medium text-fg-secondary">
              ACP
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {!isDefault && !isAcp && (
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

      <div className="grid grid-cols-2 gap-3">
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
      </div>

      {!isAcp ? (
        <div className="space-y-3">
          <label data-setting="baseUrl" tabIndex={-1} className="block space-y-1 min-w-0">
            <span className="block text-2xs font-medium text-fg-secondary">{t.ai.baseUrl}</span>
            <BlurCommitInput
              mono
              value={provider.baseUrl}
              placeholder={
                provider.kind === 'openai-compatible' ? t.ai.baseUrlRequired : t.ai.baseUrlDefault
              }
              onCommit={(baseUrl) => onChange(provider.id, { baseUrl, reasoningEffort: undefined })}
            />
            {provider.kind === 'openai-compatible' && (
              <span className="block pt-0.5 text-2xs text-fg-muted leading-relaxed">{t.ai.compatibleHint}</span>
            )}
          </label>

          <div className="space-y-1.5">
            <div className={cn('grid gap-3', modelId ? 'grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]' : 'grid-cols-1')}>
              <label data-setting="model" tabIndex={-1} className="space-y-1 min-w-0">
                <span className="block text-2xs font-medium text-fg-secondary">{t.ai.model}</span>
                <ModelCombobox
                  value={provider.model}
                  placeholder={MODEL_PLACEHOLDER[provider.kind]}
                  {...catalog}
                  onCommit={(model) => onChange(provider.id, { model, reasoningEffort: undefined })}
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
                </div>
              )}
            </div>
            {modelId && canLoadLevels && catalog.error ? (
              <Button
                size="xs"
                title={catalog.error}
                onClick={() => void catalog.load()}
              >
                {t.ai.reasoningRetry}
              </Button>
            ) : modelId && canLoadLevels && reasoningLevels.length === 0 ? (
              <p role="status" className="text-2xs text-fg-muted">
                {catalog.loading || !catalog.models ? t.ai.modelsLoading : t.ai.reasoningNotListed}
              </p>
            ) : null}
          </div>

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
        </div>
      ) : (
        <AcpProviderFields provider={provider} onChange={onChange} />
      )}

      {status && (
        <div
          className={cn(
            'rounded-lg border bg-bg-app px-2.5 py-1.5 text-2xs leading-relaxed [overflow-wrap:anywhere]',
            status.ok ? 'border-status-added text-status-added' : 'border-status-deleted text-status-deleted'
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
      className={cn(textareaCls, 'resize-none leading-relaxed')}
    />
  )
})

export function AiSettingsPanel() {
  const { t } = useI18n()
  const ai = useAppStore((s) => s.settings.ai) ?? DEFAULT_AI_SETTINGS
  const activeRepoPath = useAppStore((s) => s.settings.activeRepoPath)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const [secretStatus, setSecretStatus] = useState<AiSecretStatus | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const templates = useQuickAddTemplates()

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
      const providers = current.providers.map((p) => (p.id === id ? { ...p, ...patch } : p))
      if (patch.kind !== 'acp') {
        saveAi({ providers })
        return
      }
      const featureProviders = { ...current.featureProviders }
      for (const feature of AI_FEATURES) {
        if (feature !== 'assistant' && featureProviders[feature] === id) delete featureProviders[feature]
      }
      const convertingDefault = current.defaultProviderId === id
      if (convertingDefault && !featureProviders.assistant) featureProviders.assistant = id
      saveAi({
        providers, featureProviders,
        defaultProviderId: convertingDefault ? (providers.find((p) => !isAssistantOnlyProvider(p.kind))?.id ?? null) : current.defaultProviderId
      })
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
          current.defaultProviderId === id
            ? (providers.find((p) => !isAssistantOnlyProvider(p.kind))?.id ?? null) : current.defaultProviderId
      })
      setSelectedId((prev) => (prev === id ? null : prev))
      void window.gitDesktop.aiSetApiKey(id, '').then(refreshSecrets)
    },
    [saveAi, refreshSecrets]
  )

  const setDefault = useCallback((id: string) => saveAi({ defaultProviderId: id }), [saveAi])

  const addProvider = useCallback(
    (template: QuickAddTemplate) => {
      const current = useAppStore.getState().settings.ai ?? DEFAULT_AI_SETTINGS
      const provider: AiProviderConfig = {
        id: crypto.randomUUID(),
        ...template.build()
      }
      saveAi({
        providers: [...current.providers, provider],
        defaultProviderId: isAssistantOnlyProvider(provider.kind)
          ? current.defaultProviderId
          : (current.defaultProviderId ?? provider.id)
      })
      setSelectedId(provider.id)
    },
    [saveAi]
  )

  const activeProvider = useMemo(
    () =>
      ai.providers.find((p) => p.id === selectedId) ??
      ai.providers.find((p) => p.id === ai.defaultProviderId) ??
      ai.providers[0] ??
      null,
    [ai.providers, ai.defaultProviderId, selectedId]
  )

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

  const providerOptions = (feature: AiFeature) => [
    { value: '', label: t.ai.featureUseDefault },
    ...ai.providers.filter((p) => feature === 'assistant' || !isAssistantOnlyProvider(p.kind))
      .map((p) => ({ value: p.id, label: p.kind === 'acp' ? p.name + ' · ACP' : p.name }))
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

      <section data-setting="providersTitle" tabIndex={-1} className="space-y-3 border-t border-border-subtle pt-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-fg-primary">{t.ai.providersTitle}</span>
          <QuickAddMenu templates={templates} onAdd={addProvider} />
        </div>
        {ai.providers.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border-default bg-bg-surface p-4 space-y-3">
            <p className="text-2xs text-fg-muted leading-relaxed">{t.ai.noProviders}</p>
            <div className="space-y-2">
              <div className="space-y-1.5">
                <span className="block text-2xs font-medium text-fg-secondary">{t.ai.addGroupModels}</span>
                <div className="flex flex-wrap gap-1.5">
                  {templates.filter((item) => item.group === 'model').map((item) => (
                    <Button key={item.key} size="xs" onClick={() => addProvider(item)}>
                      <AiProviderLogo kind={item.kind} preset={item.preset} className="h-3 w-3 text-fg-secondary" />
                      {item.label}
                    </Button>
                  ))}
                </div>
              </div>
              <div className="space-y-1.5">
                <span className="block text-2xs font-medium text-fg-secondary">{t.ai.addGroupAcp}</span>
                <div className="flex flex-wrap gap-1.5">
                  {templates.filter((item) => item.group === 'acp').map((item) => (
                    <Button key={item.key} size="xs" onClick={() => addProvider(item)}>
                      <AiProviderLogo kind={item.kind} preset={item.preset} className="h-3 w-3 text-fg-secondary" />
                      {item.label}
                    </Button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-[repeat(auto-fill,minmax(215px,1fr))] gap-2">
              {ai.providers.map((provider) => (
                <ProviderOverviewCard
                  key={provider.id}
                  provider={provider}
                  isSelected={activeProvider?.id === provider.id}
                  isDefault={ai.defaultProviderId === provider.id}
                  ready={isProviderReady(provider, Boolean(secretStatus?.configured[provider.id]))}
                  onSelect={setSelectedId}
                />
              ))}
            </div>
            {activeProvider && (
              <ProviderCard
                key={activeProvider.id}
                provider={activeProvider}
                aiEnabled={ai.enabled}
                isDefault={ai.defaultProviderId === activeProvider.id}
                keyStored={Boolean(secretStatus?.configured[activeProvider.id])}
                canSaveKey={canSaveKey}
                onChange={changeProvider}
                onRemove={removeProvider}
                onSetDefault={setDefault}
                onKeyChanged={refreshSecrets}
              />
            )}
          </div>
        )}
      </section>

      {(ai.providers.length > 1 || ai.providers.some((p) => p.kind === 'acp')) && (
        <section data-setting="featureTitle" tabIndex={-1} className="space-y-2.5 border-t border-border-subtle pt-4">
          <span className="text-xs font-semibold text-fg-primary">{t.ai.featureTitle}</span>
          {AI_FEATURES.map((feature) => (
            <div key={feature} className="flex items-center justify-between gap-4">
              <span className="min-w-0 truncate text-xs text-fg-primary">{featureLabels[feature]}</span>
              <div className="w-[200px] shrink-0">
                <AppSelect
                  value={
                    providerOptions(feature).some((p) => p.value === ai.featureProviders[feature])
                      ? (ai.featureProviders[feature] ?? '')
                      : ''
                  }
                  options={providerOptions(feature)}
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
