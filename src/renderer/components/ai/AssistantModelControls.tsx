import { memo, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronDown, ChevronRight } from 'lucide-react'
import {
  ASSISTANT_HISTORY_MESSAGE_CHARS,
  ASSISTANT_HISTORY_MESSAGES,
  DEFAULT_AI_SETTINGS,
  estimateAiInputTokens,
  type AiAssistantContextUsage
} from '@shared/ai-types'
import { AppTooltip } from '@renderer/components/ui/primitives'
import { useAiModelCatalog } from '@renderer/hooks/useAiModelCatalog'
import { useI18n } from '@renderer/hooks/useI18n'
import { useAiAssistantStore } from '@renderer/stores/aiAssistantStore'
import { useAppStore } from '@renderer/stores/appStore'
import { cn } from '@renderer/utils/cn'

const menuClass =
  'ui-popover-anim z-[60] w-60 max-w-[var(--radix-dropdown-menu-content-available-width)] max-h-[min(22rem,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto rounded-lg border border-border-default bg-bg-elevated p-1 text-xs shadow-popover'
const itemClass =
  'flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-fg-primary outline-none data-[highlighted]:bg-bg-hover data-[state=open]:bg-bg-hover'

function ContextUsageIndicator({ usage, historyTokens, limit }: {
  usage?: AiAssistantContextUsage
  historyTokens?: number
  limit?: number
}) {
  const { t, locale, fmt } = useI18n()
  const number = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 })
  const tokens = usage?.inputTokens ?? historyTokens
  const tokenLabel = tokens === undefined ? undefined : number.format(tokens)
  const percent = tokens !== undefined && limit !== undefined ? (tokens / limit) * 100 : undefined
  const tooltip = [
    t.ai.contextUsageTitle,
    usage
      ? fmt(usage.estimated ? t.ai.contextUsageEstimate : t.ai.contextUsageMeasured, {
          tokens: number.format(usage.inputTokens)
        })
      : tokenLabel === undefined
        ? t.ai.contextUsagePending
        : fmt(t.ai.contextUsageHistoryEstimate, { tokens: tokenLabel }),
    limit !== undefined
      ? (percent === undefined
          ? fmt(t.ai.contextUsageLimit, { limit: number.format(limit) })
          : fmt(t.ai.contextUsageCapacity, { percent: percent < 1 ? '<1' : Math.round(percent), limit: number.format(limit) }))
      : t.ai.contextUsageLimitUnknown,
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
        className="inline-flex h-7 w-6 shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
      >
        <span
          aria-hidden="true"
          className={cn(
            'h-3.5 w-3.5 rounded-full',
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

function ReasoningEffortControl({ levels, effort, onChange }: {
  levels: readonly string[]
  effort: string
  onChange: (effort: string) => void
}) {
  const { t } = useI18n()
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const travelRef = useRef<HTMLDivElement>(null)
  const thumbRef = useRef<HTMLSpanElement>(null)
  const pointerStartX = useRef(0)
  const grabOffset = useRef(0)
  const options = ['', ...levels]
  const position = dragIndex ?? options.indexOf(effort)
  const previewEffort = dragIndex === null ? effort : options[dragIndex]
  const effortLabel = previewEffort || t.ai.reasoningDefault
  const lastIndex = options.length - 1
  const progress = position / lastIndex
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
              aria-label={level || t.ai.reasoningDefault}
              onPointerMove={(event) => event.preventDefault()}
              onSelect={(event) => event.preventDefault()}
              className="group/effort-tick absolute inset-y-0 flex w-8 -translate-x-1/2 items-center justify-center rounded-full outline-none focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
              style={{ left: `${(index / lastIndex) * 100}%` }}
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
  const { t } = useI18n()
  const ai = useAppStore((s) => s.settings.ai ?? DEFAULT_AI_SETTINGS)
  const selection = useAiAssistantStore((s) => s.chats[repoKey]?.selection)
  const usage = useAiAssistantStore((s) => s.chats[repoKey]?.contextUsage)
  const setSelection = useAiAssistantStore((s) => s.setSelection)
  const defaultId = ai.featureProviders.assistant || ai.defaultProviderId
  const selectedProvider = ai.providers.find((item) => item.id === selection?.providerId)
  const provider = selectedProvider ?? ai.providers.find((item) => item.id === defaultId)
  const providerId = provider?.id
  const modelId = (selectedProvider ? selection?.model : provider?.model)?.trim() ?? ''
  const modelUsage = usage?.providerId === providerId && usage?.model === modelId ? usage : undefined
  const messages = useAiAssistantStore((s) => modelUsage ? undefined : s.chats[repoKey]?.messages)
  const historyTokens = useMemo(() => {
    const recent = messages?.slice(-ASSISTANT_HISTORY_MESSAGES)
      .flatMap(({ role, content }) => {
        const text = content.trim().slice(0, ASSISTANT_HISTORY_MESSAGE_CHARS)
        return text ? [{ role, content: text }] : []
      })
    return recent?.length ? estimateAiInputTokens(recent) : undefined
  }, [messages])
  const { models, loading, error, load } = useAiModelCatalog(
    providerId,
    provider ? `${provider.kind}|${provider.baseUrl}` : ''
  )

  useEffect(() => {
    if (providerId) void load(false)
  }, [providerId, load])

  useEffect(() => {
    if (selection && !selectedProvider) setSelection(repoKey, undefined)
  }, [repoKey, selectedProvider, selection, setSelection])

  if (!ai.providers.length) return null

  const modelOptions = (models ?? [])
    .filter((model) => model.toolCalling !== false)
    .map((model) => ({ value: model.id, label: model.label || model.id }))
  if (modelId && !modelOptions.some((model) => model.value === modelId)) {
    modelOptions.unshift({ value: modelId, label: modelId })
  }
  const modelInfo = models?.find((model) => model.id === modelId)
  const levels = modelInfo?.reasoningLevels ?? []
  const configuredEffort = modelId === provider?.model ? provider?.reasoningEffort : undefined
  const effort =
    selection?.reasoningEffort === null ? '' : (selection?.reasoningEffort ?? configuredEffort ?? '')
  const modelLabel = modelOptions.find((model) => model.value === modelId)?.label ?? t.ai.model
  const providerLabel = provider?.name ?? t.ai.assistantDefaultProvider
  const effortLabel = effort || t.ai.reasoningDefault
  const summary = levels.length > 0 ? `${providerLabel} · ${modelLabel} · ${effortLabel}` : `${providerLabel} · ${modelLabel}`

  return (
    <DropdownMenu.Root>
      {modelId && (
        <ContextUsageIndicator usage={modelUsage} historyTokens={historyTokens} limit={modelInfo?.inputTokenLimit} />
      )}
      <DropdownMenu.Trigger asChild disabled={busy}>
        <button
          type="button"
          aria-label={summary}
          title={summary}
          className="ui-press flex h-8 min-w-0 max-w-full items-center gap-1.5 rounded-full px-2.5 text-xs text-fg-secondary hover:bg-bg-hover hover:text-fg-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:opacity-50"
        >
          <span className="flex min-w-0 items-baseline gap-1.5 leading-5">
            <span className="min-w-0 truncate py-0.5">{modelLabel}</span>
            {effort && levels.length > 0 && (
              <span className="max-w-[35%] shrink-0 truncate py-0.5 text-fg-muted">
                {effortLabel}
              </span>
            )}
          </span>
          <ChevronDown className="h-3 w-3 shrink-0 text-fg-muted" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content side="top" align="end" sideOffset={8} collisionPadding={8} className={menuClass}>
          <DropdownMenu.Sub>
            <DropdownMenu.SubTrigger className={itemClass}>
              <span className="shrink-0">{t.ai.assistantProvider}</span>
              <span className="ml-auto truncate text-fg-muted">{providerLabel}</span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0" />
            </DropdownMenu.SubTrigger>
            <DropdownMenu.Portal>
              <DropdownMenu.SubContent sideOffset={5} collisionPadding={8} className={menuClass}>
                <DropdownMenu.RadioGroup
                  value={selectedProvider?.id ?? ''}
                  onValueChange={(id) => {
                    const next = ai.providers.find((item) => item.id === id)
                    setSelection(repoKey, next ? { providerId: next.id, model: next.model.trim() } : undefined)
                  }}
                >
                  {[{ id: '', name: t.ai.assistantDefaultProvider }, ...ai.providers].map(({ id, name }) => (
                    <DropdownMenu.RadioItem key={id} value={id} className={itemClass}>
                      <span className="flex-1 truncate">{name}</span>
                      <DropdownMenu.ItemIndicator asChild>
                        <Check className="h-3.5 w-3.5 shrink-0 text-accent" />
                      </DropdownMenu.ItemIndicator>
                    </DropdownMenu.RadioItem>
                  ))}
                </DropdownMenu.RadioGroup>
              </DropdownMenu.SubContent>
            </DropdownMenu.Portal>
          </DropdownMenu.Sub>

          {provider && (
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
                    onValueChange={(model) => setSelection(repoKey, { providerId: provider.id, model })}
                  >
                    {modelOptions.map(({ value, label }) => {
                      const separator = value.indexOf('/')
                      const prefix = separator > 0 ? value.slice(0, separator + 1) : ''
                      const itemLabel = prefix && !label.toLowerCase().startsWith(prefix.toLowerCase())
                        ? `${prefix}${label}`
                        : label
                      return (
                        <DropdownMenu.RadioItem key={value} value={value} className={itemClass}>
                          <span className="min-w-0 flex-1 truncate" title={itemLabel}>{itemLabel}</span>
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

          {provider && levels.length > 0 && (
            <ReasoningEffortControl
              key={JSON.stringify([provider.id, modelId, levels])}
              levels={levels}
              effort={effort}
              onChange={(level) => setSelection(repoKey, { providerId: provider.id, model: modelId, reasoningEffort: level || null })}
            />
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
})
