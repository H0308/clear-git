import { memo, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronDown, ChevronRight } from 'lucide-react'
import {
  ASSISTANT_HISTORY_MESSAGE_CHARS,
  ASSISTANT_HISTORY_MESSAGES,
  DEFAULT_AI_SETTINGS,
  estimateAiInputTokens,
  type AiAssistantContextUsage,
  type AiAssistantSelection,
  type AiModelInfo
} from '@shared/ai-types'
import { AppTooltip } from '@renderer/components/ui/primitives'
import { AiProviderLogo } from '@renderer/components/ai/AiProviderLogo'
import { useAiModelCatalog } from '@renderer/hooks/useAiModelCatalog'
import { useI18n } from '@renderer/hooks/useI18n'
import { requestAcpOptions, useAiAssistantStore } from '@renderer/stores/aiAssistantStore'
import { useAppStore } from '@renderer/stores/appStore'
import { cn } from '@renderer/utils/cn'
import { friendlyAiErrorText } from '@renderer/utils/aiTask'

const menuClass =
  'ui-popover-anim z-[60] w-60 max-w-[var(--radix-dropdown-menu-content-available-width)] max-h-[min(22rem,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto rounded-lg border border-border-default bg-bg-elevated p-1 text-xs shadow-popover'
const itemClass =
  'flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-fg-primary outline-none data-[highlighted]:bg-bg-hover data-[state=open]:bg-bg-hover'

function ContextUsageIndicator({ usage, historyTokens, limit, acp, catalogLimit }: {
  usage?: AiAssistantContextUsage
  historyTokens?: number
  limit?: number
  acp?: boolean
  catalogLimit?: number
}) {
  const { t, locale, fmt } = useI18n()
  const number = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 })
  const tokens = usage?.inputTokens ?? historyTokens
  const tokenLabel = tokens === undefined ? undefined : number.format(tokens)
  const percent = tokens !== undefined && limit !== undefined ? (tokens / limit) * 100 : undefined
  const tooltip = [
    t.ai.contextUsageTitle,
    usage
      ? fmt(acp ? t.ai.acpContextUsageMeasured : usage.estimated ? t.ai.contextUsageEstimate : t.ai.contextUsageMeasured, {
          tokens: number.format(usage.inputTokens)
        })
      : tokenLabel === undefined
        ? acp ? t.ai.acpContextUsagePending : t.ai.contextUsagePending
        : fmt(t.ai.contextUsageHistoryEstimate, { tokens: tokenLabel }),
    limit !== undefined
      ? (percent === undefined
          ? fmt(t.ai.contextUsageLimit, { limit: number.format(limit) })
          : fmt(t.ai.contextUsageCapacity, { percent: percent < 1 ? '<1' : Math.round(percent), limit: number.format(limit) }))
      : catalogLimit === undefined
        ? t.ai.contextUsageLimitUnknown
        : fmt(t.ai.acpCatalogContextLimit, { limit: number.format(catalogLimit) }),
    usage?.historyTruncated ? t.ai.contextUsageHistoryTruncated : undefined,
    usage?.attachmentsTruncated ? t.ai.contextUsageAttachmentsTruncated : undefined,
    usage?.compacted ? t.ai.contextUsageCompacted : undefined
  ].filter(Boolean).join('\n')

  return (
    <AppTooltip side="top" content={tooltip}>
      <span
        tabIndex={0}
        role="img"
        aria-label={tooltip}
        className="inline-flex h-8 w-6 shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
      >
        <span
          aria-hidden="true"
          className={cn(
            'h-3.5 w-3.5 translate-y-[0.5px] rounded-full',
            percent === undefined && (tokens === undefined
              ? 'border border-border-strong' : 'border border-dashed border-fg-muted'),
            percent !== undefined && percent >= 95 ? 'text-status-deleted' :
              percent !== undefined && percent >= 80 ? 'text-status-modified' : 'text-accent'
          )}
          style={percent === undefined ? undefined : {
            background: `conic-gradient(currentColor ${Math.max(4, Math.min(percent, 100))}%, var(--border-default) 0)`,
            maskImage: 'radial-gradient(circle, transparent 4.5px, black 5px)'
          }}
        />
      </span>
    </AppTooltip>
  )
}

function ReasoningEffortControl({ levels, effort, labels, includeDefault = true, onChange }: {
  levels: readonly string[]
  effort: string
  labels?: AiModelInfo[]
  includeDefault?: boolean
  onChange: (effort: string) => void
}) {
  const { t } = useI18n()
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const travelRef = useRef<HTMLDivElement>(null)
  const thumbRef = useRef<HTMLSpanElement>(null)
  const pointerStartX = useRef(0)
  const grabOffset = useRef(0)
  const options = includeDefault ? ['', ...levels] : levels
  const position = dragIndex ?? options.indexOf(effort)
  const previewEffort = dragIndex === null ? effort : options[dragIndex]
  const labelFor = (level: string) => labels?.find((item) => item.id === level)?.label || level || t.ai.reasoningDefault
  const effortLabel = labelFor(previewEffort)
  const lastIndex = options.length - 1
  const progress = position / Math.max(1, lastIndex)
  const thumbPosition = `${progress * 100}%`
  const fillWidth = `calc(1rem + (100% - 2rem) * ${progress})`

  const indexFromPointer = (event: PointerEvent<HTMLDivElement>) => {
    const { left, width } = (travelRef.current ?? event.currentTarget).getBoundingClientRect()
    const offset = event.clientX - left - grabOffset.current
    const index = (offset / Math.max(1, width)) * lastIndex
    return Math.max(0, Math.min(lastIndex, Math.round(index)))
  }

  return (
    <>
      <DropdownMenu.Separator className="my-1 h-px bg-border-subtle" />
      <DropdownMenu.Label className="flex min-w-0 items-center justify-between gap-2 px-2 py-1.5">
        <span className="shrink-0 text-2xs text-fg-muted">{t.ai.reasoningEffort}</span>
        <span className="truncate font-medium text-accent">{effortLabel}</span>
      </DropdownMenu.Label>
      <DropdownMenu.RadioGroup
        aria-label={t.ai.reasoningEffort}
        className="relative mx-2 mb-2 mt-1 h-8 min-w-0 cursor-pointer touch-none select-none"
        value={effort}
        onValueChange={onChange}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return
          event.preventDefault()
          const thumb = thumbRef.current
          const bounds = event.target === thumb ? thumb?.getBoundingClientRect() : undefined
          pointerStartX.current = event.clientX
          grabOffset.current = bounds ? event.clientX - bounds.left - bounds.width / 2 : 0
          event.currentTarget.setPointerCapture(event.pointerId)
          if (bounds) setDragIndex(indexFromPointer(event))
        }}
        onPointerMove={(event) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
          if (dragIndex === null && Math.abs(event.clientX - pointerStartX.current) < 4) return
          setDragIndex(indexFromPointer(event))
        }}
        onPointerUp={(event) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
          onChange(options[indexFromPointer(event)])
          setDragIndex(null)
        }}
        onLostPointerCapture={(event) => {
          if (event.target === event.currentTarget) setDragIndex(null)
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
          const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]'))
          const focused = items.findIndex((item) => item === event.target)
          if (focused < 0) return
          event.preventDefault()
          event.stopPropagation()
          items[focused + (event.key === 'ArrowRight' ? 1 : -1)]?.focus()
        }}
      >
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 inset-y-0.5 overflow-hidden rounded-full bg-bg-active ring-1 ring-inset ring-border-subtle">
          {position >= 0 && (
            <div
              className={cn(
                'h-full bg-accent-solid transition-[width] duration-150 ease-out motion-reduce:transition-none',
                previewEffort?.toLowerCase() === 'ultra' && 'assistant-effort-starlight'
              )}
              style={{ width: fillWidth }}
            />
          )}
        </div>
        <div ref={travelRef} className="absolute inset-y-0 inset-x-4">
          {options.map((level, index) => (
            <DropdownMenu.RadioItem
              key={level}
              value={level}
              aria-label={labelFor(level)}
              onPointerMove={(event) => event.preventDefault()}
              onSelect={(event) => event.preventDefault()}
              className="group/effort-tick absolute inset-y-0 flex w-8 -translate-x-1/2 items-center justify-center rounded-full outline-none focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
              style={{ left: `${(index / Math.max(1, lastIndex)) * 100}%` }}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'h-1 w-1 rounded-full transition-transform duration-150 ease-out group-hover/effort-tick:scale-150 motion-reduce:transition-none',
                  index < position ? 'bg-white/60' : 'bg-fg-muted'
                )}
              />
            </DropdownMenu.RadioItem>
          ))}
          {position >= 0 && (
            <span
              ref={thumbRef}
              aria-hidden="true"
              className={cn(
                'absolute top-0 h-8 w-8 -translate-x-1/2 rounded-full border border-border-subtle bg-white shadow-[0_1px_4px_#00000029] transition-[left,transform,box-shadow] duration-150 ease-out motion-reduce:transition-none',
                dragIndex === null
                  ? 'cursor-grab hover:-translate-y-0.5 hover:scale-110 hover:shadow-[0_3px_8px_#00000036]'
                  : '-translate-y-0.5 scale-110 cursor-grabbing shadow-[0_3px_8px_#00000036]'
              )}
              style={{ left: thumbPosition }}
            />
          )}
        </div>
      </DropdownMenu.RadioGroup>
    </>
  )
}

export const AssistantModelControls = memo(function AssistantModelControls({
  repoKey,
  busy
}: {
  repoKey: string
  busy: boolean
}) {
  const { t, locale } = useI18n()
  const ai = useAppStore((s) => s.settings.ai ?? DEFAULT_AI_SETTINGS)
  const selection = useAiAssistantStore((s) => s.chats[repoKey]?.selection)
  const usage = useAiAssistantStore((s) => s.chats[repoKey]?.contextUsage)
  const setSelection = useAiAssistantStore((s) => s.setSelection)
  const defaultId = ai.featureProviders.assistant || ai.defaultProviderId
  const selectedProvider = ai.providers.find((item) => item.id === selection?.providerId)
  const provider = selectedProvider ?? ai.providers.find((item) => item.id === defaultId)
  const providerId = provider?.id
  const acp = provider?.kind === 'acp'
  const repoPath = useAppStore((s) => s.settings.activeRepoPath)
  const threadId = useAiAssistantStore((s) => s.chats[repoKey]?.activeThreadId)
  const acpChoices = useAiAssistantStore((s) => acp && providerId ? s.chats[repoKey]?.acpChoices[providerId] : undefined)
  const modelId = acp ? (selection?.model || acpChoices?.model || '') : ((selectedProvider ? selection?.model : provider?.model)?.trim() ?? '')
  const modelUsage = usage && usage.providerId === providerId && usage.model === modelId && (!acp || usage.contextWindow !== undefined)
    ? usage : undefined
  const messages = useAiAssistantStore((s) => acp || modelUsage ? undefined : s.chats[repoKey]?.messages)
  const historyTokens = useMemo(() => {
    const recent = messages?.slice(-ASSISTANT_HISTORY_MESSAGES)
      .flatMap(({ role, content }) => {
        const text = content.trim().slice(0, ASSISTANT_HISTORY_MESSAGE_CHARS)
        return text ? [{ role, content: text }] : []
      })
    return recent?.length ? estimateAiInputTokens(recent) : undefined
  }, [messages])
  const { models, loading, error, load } = useAiModelCatalog(
    acp ? undefined : providerId,
    provider ? `${provider.kind}|${provider.baseUrl}` : ''
  )
  const [catalogRequest, setCatalogRequest] = useState<{ providerId: string; pending: boolean; error?: string }>()
  const catalog = catalogRequest?.providerId === providerId ? catalogRequest : undefined
  const loadAcpOptions = async (next?: AiAssistantSelection) => {
    if (!repoPath || !providerId || catalog?.pending) return
    const store = useAiAssistantStore.getState()
    if (next) store.setSelection(repoKey, next)
    setCatalogRequest({ providerId, pending: true })
    const stillSelected = () => {
      const current = useAiAssistantStore.getState().chats[repoKey]
      const settings = useAppStore.getState().settings
      return settings.activeRepoPath === repoPath &&
        (current?.activeThreadId ?? null) === (threadId ?? null) &&
        (current?.selection?.providerId ?? (settings.ai.featureProviders.assistant || settings.ai.defaultProviderId)) === providerId
    }
    try {
      const result = await requestAcpOptions(providerId, repoPath, threadId ?? undefined, next)
      if (!result.ok) throw new Error(friendlyAiErrorText(result.error, locale))
      if (result.data && stillSelected() && !useAiAssistantStore.getState().chats[repoKey]?.busy) {
        store.setAcpChoices(repoKey, result.data)
      }
      setCatalogRequest((current) => current?.providerId === providerId ? undefined : current)
    } catch (error) {
      if (next && stillSelected()) store.setSelection(repoKey, selection)
      setCatalogRequest((current) => current?.providerId === providerId
        ? { providerId, pending: false, error: error instanceof Error ? error.message : String(error) } : current)
    }
  }

  useEffect(() => {
    if (providerId && !acp) void load(false)
  }, [providerId, load, acp])

  useEffect(() => {
    if (selection && !selectedProvider) setSelection(repoKey, undefined)
  }, [repoKey, selectedProvider, selection, setSelection])

  if (!ai.providers.length) return null

  const modelOptions = ((acp ? acpChoices?.models : models) ?? [])
    .filter((model) => model.toolCalling !== false)
    .map((model) => ({ value: model.id, label: model.label || model.id, limit: model.inputTokenLimit, catalogLimit: model.catalogContextWindow }))
  if (!acp && modelId && !modelOptions.some((model) => model.value === modelId)) {
    modelOptions.unshift({ value: modelId, label: modelId, limit: undefined, catalogLimit: undefined })
  }
  const modelInfo = models?.find((model) => model.id === modelId)
  const acpEfforts = (acpChoices?.model ?? '') === modelId ? acpChoices?.efforts : undefined
  const levels = acp ? (acpEfforts ?? []).map(({ id }) => id) : modelInfo?.reasoningLevels ?? []
  const configuredEffort = modelId === provider?.model ? provider?.reasoningEffort : undefined
  const effort = acp
    ? (selection?.reasoningEffort || (acpEfforts ? acpChoices?.effort : undefined) || '')
    : selection?.reasoningEffort === null ? '' : (selection?.reasoningEffort ?? configuredEffort ?? '')
  const modelLabel = modelOptions.find((model) => model.value === modelId)?.label ?? (modelId || t.ai.model)
  const acpLimit = modelUsage?.contextWindow ?? modelOptions.find((model) => model.value === modelId)?.limit
  const acpCatalogLimit = modelOptions.find((model) => model.value === modelId)?.catalogLimit
  const formatTokens = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 })
  const providerLabel = provider?.name ?? t.ai.assistantDefaultProvider
  const effortLabel = acpEfforts?.find(({ id }) => id === effort)?.label || effort || t.ai.reasoningDefault
  const summary = [providerLabel, acp ? 'ACP' : '', acp && !modelId ? '' : modelLabel, levels.length ? effortLabel : '']
    .filter(Boolean).join(' · ')

  return (
    <DropdownMenu.Root onOpenChange={(open) => {
      if (open && acp && !acpChoices && !catalog) void loadAcpOptions()
    }}>
      {(acp || modelId) && (
        <ContextUsageIndicator usage={modelUsage} historyTokens={historyTokens} limit={acp ? acpLimit : modelInfo?.inputTokenLimit}
          acp={acp} catalogLimit={acp ? acpCatalogLimit : undefined} />
      )}
      <DropdownMenu.Trigger asChild disabled={busy}>
        <button
          type="button"
          aria-label={summary}
          title={summary}
          className="assistant-model-trigger ui-press flex h-8 min-w-0 max-w-full items-center gap-1.5 rounded-full px-2.5 text-xs text-fg-secondary hover:bg-bg-hover hover:text-fg-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:opacity-50"
        >
          <span className="flex min-w-0 items-center gap-1.5 leading-5">
            {provider && (
              <AiProviderLogo
                kind={provider.kind}
                preset={provider.acp?.preset}
                className="h-3.5 w-3.5 shrink-0 translate-y-[0.5px] text-fg-secondary"
              />
            )}
            <span className="min-w-0 -translate-y-[0.5px] truncate py-0.5">{acp && !modelId ? providerLabel : modelLabel}</span>
            {acp && <span className="assistant-model-acp shrink-0 rounded bg-bg-selected px-1 text-2xs leading-4 text-accent">ACP</span>}
            {effort && levels.length > 0 && (
              <span className="assistant-model-effort max-w-[32%] min-w-0 -translate-y-[0.5px] truncate py-0.5 text-fg-muted">
                {effortLabel}
              </span>
            )}
          </span>
          <ChevronDown className="h-3 w-3 shrink-0 translate-y-[0.5px] text-fg-muted" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content side="top" align="end" sideOffset={8} collisionPadding={8} className={menuClass}>
          <DropdownMenu.Sub>
            <DropdownMenu.SubTrigger className={itemClass}>
              <span className="shrink-0">{t.ai.assistantProvider}</span>
              <span className="ml-auto flex min-w-0 items-center gap-1.5 text-fg-muted">
                {provider && (
                  <AiProviderLogo
                    kind={provider.kind}
                    preset={provider.acp?.preset}
                    className="h-3.5 w-3.5 shrink-0"
                  />
                )}
                <span className="truncate">{providerLabel}</span>
              </span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0" />
            </DropdownMenu.SubTrigger>
            <DropdownMenu.Portal>
              <DropdownMenu.SubContent sideOffset={5} collisionPadding={8} className={menuClass}>
                <DropdownMenu.RadioGroup
                  value={selectedProvider?.id ?? ''}
                  onValueChange={(id) => {
                    const next = ai.providers.find((item) => item.id === id)
                    setSelection(repoKey, next ? { providerId: next.id, model: next.kind === 'acp' ? '' : next.model.trim() } : undefined)
                  }}
                >
                  <DropdownMenu.RadioItem value="" className={itemClass}>
                    <span className="flex-1 truncate">{t.ai.assistantDefaultProvider}</span>
                    <DropdownMenu.ItemIndicator asChild>
                      <Check className="h-3.5 w-3.5 shrink-0 text-accent" />
                    </DropdownMenu.ItemIndicator>
                  </DropdownMenu.RadioItem>
                  {ai.providers.filter((item) => item.kind !== 'acp').map((item) => (
                    <DropdownMenu.RadioItem key={item.id} value={item.id} className={itemClass}>
                      <AiProviderLogo
                        kind={item.kind}
                        preset={item.acp?.preset}
                        className="h-3.5 w-3.5 shrink-0 text-fg-secondary"
                      />
                      <span className="min-w-0 flex-1 truncate">{item.name}</span>
                      <DropdownMenu.ItemIndicator asChild>
                        <Check className="h-3.5 w-3.5 shrink-0 text-accent" />
                      </DropdownMenu.ItemIndicator>
                    </DropdownMenu.RadioItem>
                  ))}
                  {ai.providers.some((item) => item.kind === 'acp') && (
                    <DropdownMenu.Group>
                      <DropdownMenu.Separator className="my-1 h-px bg-border-subtle" />
                      {ai.providers.filter((item) => item.kind === 'acp').map((item) => (
                        <DropdownMenu.RadioItem key={item.id} value={item.id} className={itemClass}>
                          <AiProviderLogo
                            kind={item.kind}
                            preset={item.acp?.preset}
                            className="h-3.5 w-3.5 shrink-0 text-fg-secondary"
                          />
                          <span className="min-w-0 flex-1 truncate">{item.name}</span>
                          <span className="shrink-0 rounded bg-bg-selected px-1 text-2xs text-accent">ACP</span>
                          <DropdownMenu.ItemIndicator asChild>
                            <Check className="h-3.5 w-3.5 shrink-0 text-accent" />
                          </DropdownMenu.ItemIndicator>
                        </DropdownMenu.RadioItem>
                      ))}
                    </DropdownMenu.Group>
                  )}
                </DropdownMenu.RadioGroup>
              </DropdownMenu.SubContent>
            </DropdownMenu.Portal>
          </DropdownMenu.Sub>

          {acp && (modelOptions.length === 0 || catalog?.pending || catalog?.error) && (
            <>
              {acpChoices && modelOptions.length === 0 && !catalog?.pending && !catalog?.error && (
                <DropdownMenu.Label className="px-2 py-1.5 text-fg-muted">{t.ai.acpManagedModel}</DropdownMenu.Label>
              )}
              {repoPath && (
                <DropdownMenu.Item
                  className={itemClass}
                  disabled={catalog?.pending}
                  onSelect={(event) => { event.preventDefault(); void loadAcpOptions() }}
                >
                  {catalog?.pending ? t.ai.modelsLoading : t.ai.acpLoadModels}
                </DropdownMenu.Item>
              )}
              {catalog?.error && <DropdownMenu.Label className="px-2 py-1.5 text-status-deleted [overflow-wrap:anywhere]">{catalog.error}</DropdownMenu.Label>}
            </>
          )}
          {provider && (!acp || modelOptions.length > 0) && (
            <DropdownMenu.Sub>
              <DropdownMenu.SubTrigger className={itemClass}>
                <span className="shrink-0">{t.ai.model}</span>
                <span className="ml-auto truncate text-fg-muted">{modelLabel}</span>
                <ChevronRight className="h-3.5 w-3.5 shrink-0" />
              </DropdownMenu.SubTrigger>
              <DropdownMenu.Portal>
                <DropdownMenu.SubContent sideOffset={5} collisionPadding={8} className={menuClass}>
                  <DropdownMenu.RadioGroup
                    value={modelId}
                    onValueChange={(model) => {
                      if (acp) void loadAcpOptions({ providerId: provider.id, model })
                      else setSelection(repoKey, { providerId: provider.id, model })
                    }}
                  >
                    {modelOptions.map(({ value, label, limit, catalogLimit }) => {
                      const separator = value.indexOf('/')
                      const prefix = separator > 0 ? value.slice(0, separator + 1) : ''
                      const itemLabel = prefix && !label.toLowerCase().startsWith(prefix.toLowerCase())
                        ? `${prefix}${label}`
                        : label
                      const measuredLimit = value === modelId ? acpLimit : limit
                      const windowTokens = measuredLimit ?? catalogLimit
                      return (
                        <DropdownMenu.RadioItem key={value} value={value} disabled={acp && catalog?.pending} className={itemClass}>
                          <span className="min-w-0 flex-1 truncate" title={itemLabel}>{itemLabel}</span>
                          {acp && windowTokens !== undefined && (
                            <span className="shrink-0 text-fg-muted tabular-nums"
                              title={measuredLimit === undefined ? t.ai.acpCatalogContext : t.ai.acpMeasuredContext}>
                              {formatTokens.format(windowTokens)}
                            </span>
                          )}
                          <DropdownMenu.ItemIndicator asChild>
                            <Check className="h-3.5 w-3.5 shrink-0 text-accent" />
                          </DropdownMenu.ItemIndicator>
                        </DropdownMenu.RadioItem>
                      )
                    })}
                  </DropdownMenu.RadioGroup>
                  {loading && <DropdownMenu.Label className="px-2 py-1.5 text-fg-muted">{t.ai.modelsLoading}</DropdownMenu.Label>}
                  {error && (
                    <DropdownMenu.Item
                      className={itemClass}
                      title={error}
                      onSelect={(event) => {
                        event.preventDefault()
                        void load()
                      }}
                    >
                      {t.ai.modelsRefresh}
                    </DropdownMenu.Item>
                  )}
                  {!loading && !error && modelOptions.length === 0 && (
                    <DropdownMenu.Label className="px-2 py-1.5 text-fg-muted">{t.ai.modelsEmpty}</DropdownMenu.Label>
                  )}
                </DropdownMenu.SubContent>
              </DropdownMenu.Portal>
            </DropdownMenu.Sub>
          )}

          {provider && levels.length > 0 && !catalog?.pending && (
            <ReasoningEffortControl
              key={JSON.stringify([provider.id, modelId, levels])}
              levels={levels}
              effort={effort}
              labels={acpEfforts}
              includeDefault={!acp}
              onChange={(level) => setSelection(repoKey, { providerId: provider.id, model: modelId, reasoningEffort: level || null })}
            />
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
})
