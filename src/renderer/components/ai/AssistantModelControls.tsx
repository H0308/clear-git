import { memo, useEffect } from 'react'
import { DEFAULT_AI_SETTINGS } from '@shared/ai-types'
import { AppSelect, Button } from '@renderer/components/ui/primitives'
import { useAiModelCatalog } from '@renderer/hooks/useAiModelCatalog'
import { useI18n } from '@renderer/hooks/useI18n'
import { useAiAssistantStore } from '@renderer/stores/aiAssistantStore'
import { useAppStore } from '@renderer/stores/appStore'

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
    if (providerId) void load()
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

  return (
    <div className="mb-2 space-y-1.5">
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-1.5">
        <AppSelect
          value={selectedProvider?.id ?? ''}
          options={[
            {
              value: '',
              label:
                !selectedProvider && provider
                  ? `${provider.name} · ${t.ai.assistantDefaultProvider}`
                  : t.ai.assistantDefaultProvider
            },
            ...ai.providers.map((item) => ({ value: item.id, label: item.name }))
          ]}
          ariaLabel={t.ai.providerKind}
          disabled={busy}
          onChange={(id) => {
            const next = ai.providers.find((item) => item.id === id)
            setSelection(repoKey, next ? { providerId: next.id, model: next.model.trim() } : undefined)
          }}
        />
        <AppSelect
          value={modelId}
          options={modelOptions}
          ariaLabel={t.ai.model}
          placeholder={loading ? t.ai.modelsLoading : t.ai.model}
          disabled={busy || modelOptions.length === 0}
          onChange={(model) => {
            if (provider) setSelection(repoKey, { providerId: provider.id, model })
          }}
        />
      </div>
      {provider && levels.length > 0 && (
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 text-2xs text-fg-muted">{t.ai.reasoningEffort}</span>
          <AppSelect
            value={effort}
            options={[
              { value: '', label: t.ai.reasoningDefault },
              ...levels.map((level) => ({ value: level, label: level }))
            ]}
            ariaLabel={t.ai.reasoningEffort}
            disabled={busy}
            onChange={(level) =>
              setSelection(repoKey, { providerId: provider.id, model: modelId, reasoningEffort: level || null })
            }
          />
        </div>
      )}
      {error && (
        <Button size="xs" variant="ghost" disabled={busy} title={error} onClick={() => void load()}>
          {t.ai.modelsRefresh}
        </Button>
      )}
    </div>
  )
})
