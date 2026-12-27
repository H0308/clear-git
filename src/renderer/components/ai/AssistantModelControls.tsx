import { memo, useEffect } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronDown, ChevronRight, SlidersHorizontal } from 'lucide-react'
import { DEFAULT_AI_SETTINGS } from '@shared/ai-types'
import { useAiModelCatalog } from '@renderer/hooks/useAiModelCatalog'
import { useI18n } from '@renderer/hooks/useI18n'
import { useAiAssistantStore } from '@renderer/stores/aiAssistantStore'
import { useAppStore } from '@renderer/stores/appStore'

const menuClass =
  'ui-popover-anim z-[60] w-60 max-w-[var(--radix-dropdown-menu-content-available-width)] max-h-[min(22rem,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto rounded-lg border border-border-default bg-bg-elevated p-1 text-xs shadow-popover'
const itemClass =
  'flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-fg-primary outline-none data-[highlighted]:bg-bg-hover data-[state=open]:bg-bg-hover'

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
  const setSelection = useAiAssistantStore((s) => s.setSelection)
  const defaultId = ai.featureProviders.assistant || ai.defaultProviderId
  const selectedProvider = ai.providers.find((item) => item.id === selection?.providerId)
  const provider = selectedProvider ?? ai.providers.find((item) => item.id === defaultId)
  const providerId = provider?.id
  const modelId = (selectedProvider ? selection?.model : provider?.model) ?? ''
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
  const levels = models?.find((model) => model.id === modelId)?.reasoningLevels ?? []
  const configuredEffort = modelId === provider?.model ? provider?.reasoningEffort : undefined
  const effort =
    selection?.reasoningEffort === null ? '' : (selection?.reasoningEffort ?? configuredEffort ?? '')
  const modelLabel = modelOptions.find((model) => model.value === modelId)?.label ?? t.ai.model
  const providerLabel = provider?.name ?? t.ai.assistantDefaultProvider
  const effortLabel = effort || t.ai.reasoningDefault
  const summary = levels.length > 0 ? `${providerLabel} · ${modelLabel} · ${effortLabel}` : `${providerLabel} · ${modelLabel}`

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild disabled={busy}>
        <button
          type="button"
          aria-label={summary}
          title={summary}
          className="inline-flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-md px-1.5 text-xs text-fg-secondary hover:bg-bg-hover hover:text-fg-primary disabled:opacity-50"
        >
          <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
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
        <DropdownMenu.Content side="top" align="start" sideOffset={8} collisionPadding={8} className={menuClass}>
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
                    {modelOptions.map(({ value, label }) => (
                      <DropdownMenu.RadioItem key={value} value={value} className={itemClass}>
                        <span className="flex-1 truncate">{label}</span>
                        <DropdownMenu.ItemIndicator asChild>
                          <Check className="h-3.5 w-3.5 shrink-0 text-accent" />
                        </DropdownMenu.ItemIndicator>
                      </DropdownMenu.RadioItem>
                    ))}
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
            <>
              <DropdownMenu.Separator className="my-1 h-px bg-border-subtle" />
              <DropdownMenu.Label className="px-2 py-1 text-2xs text-fg-muted">{t.ai.reasoningEffort}</DropdownMenu.Label>
              <DropdownMenu.RadioGroup
                value={effort}
                onValueChange={(level) =>
                  setSelection(repoKey, { providerId: provider.id, model: modelId, reasoningEffort: level || null })
                }
              >
                {['', ...levels].map((level) => (
                  <DropdownMenu.RadioItem key={level} value={level} className={itemClass}>
                    <span className="flex-1 truncate">{level || t.ai.reasoningDefault}</span>
                    <DropdownMenu.ItemIndicator asChild>
                      <Check className="h-3.5 w-3.5 shrink-0 text-accent" />
                    </DropdownMenu.ItemIndicator>
                  </DropdownMenu.RadioItem>
                ))}
              </DropdownMenu.RadioGroup>
            </>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
})
