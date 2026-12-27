import { useCallback, useRef, useState } from 'react'
import type { AiModelInfo } from '@shared/ai-types'
import { useI18n } from '@renderer/hooks/useI18n'
import { friendlyAiErrorText } from '@renderer/utils/aiTask'

interface CatalogState {
  key: string
  models: AiModelInfo[] | null
  loading: boolean
  error: string
}

export function useAiModelCatalog(providerId: string | undefined, cacheKey: string) {
  const { locale, t } = useI18n()
  const key = `${providerId ?? ''}:${cacheKey}`
  const [state, setState] = useState<CatalogState | null>(null)
  const sequence = useRef(0)

  const load = useCallback(async (refresh = true) => {
    if (!providerId) return
    const id = ++sequence.current
    setState((previous) => ({
      key,
      models: previous?.key === key ? previous.models : null,
      loading: true,
      error: ''
    }))
    const finish = (models: AiModelInfo[], error = '') => {
      if (sequence.current === id) setState({ key, models, loading: false, error })
    }
    try {
      if (typeof window.gitDesktop.aiListModels !== 'function') {
        finish([], t.ai.modelsRestartRequired)
        return
      }
      const result = await window.gitDesktop.aiListModels(providerId, refresh)
      if (result.ok) finish(result.data ?? [])
      else finish([], friendlyAiErrorText(result.error, locale))
    } catch (err) {
      finish([], err instanceof Error ? err.message : String(err))
    }
  }, [providerId, key, locale, t.ai.modelsRestartRequired])

  const current = state?.key === key ? state : null
  return {
    models: current?.models ?? null,
    loading: current?.loading ?? false,
    error: current?.error ?? '',
    load
  }
}
