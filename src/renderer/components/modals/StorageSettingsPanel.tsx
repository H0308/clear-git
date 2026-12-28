import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Download, FolderOpen, Globe, Info, MessagesSquare, RefreshCw, Sparkles, Trash2, User
} from 'lucide-react'
import {
  STORAGE_CACHE_CATEGORIES,
  type StorageBusyReason,
  type StorageCategoryId,
  type StorageSummary
} from '@shared/storage-types'
import { clearClientAvatarCache } from '@renderer/components/ui/AuthorAvatar'
import { AppTooltip, Button } from '@renderer/components/ui/primitives'
import { useI18n } from '@renderer/hooks/useI18n'
import { useAiAssistantStore } from '@renderer/stores/aiAssistantStore'
import { useAppStore } from '@renderer/stores/appStore'
import { formatBytes } from '@renderer/utils/cn'

type ClearAction = StorageCategoryId | 'all'

export function StorageSettingsPanel() {
  const { t: { settings: text }, fmt } = useI18n()
  const api = window.gitDesktop
  const bridgeReady =
    typeof api?.storageGetSummary === 'function' &&
    typeof api.storageClear === 'function' &&
    typeof api.storageOpenDataDir === 'function'
  const pushToast = useAppStore((state) => state.pushToast)
  const openConfirm = useAppStore((state) => state.openConfirm)
  const updaterStatus = useAppStore((state) => state.updateState?.status)
  const assistantBusy = useAiAssistantStore((state) => state.hasBusyChat())
  const [summary, setSummary] = useState<StorageSummary>()
  const [loadError, setLoadError] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [openingDir, setOpeningDir] = useState(false)
  const [clearing, setClearing] = useState<ClearAction>()
  const requestId = useRef(0)
  const activeClear = useRef(false)

  const refresh = useCallback(async () => {
    if (!bridgeReady || activeClear.current) return
    const id = ++requestId.current
    setRefreshing(true)
    setLoadError(false)
    try {
      const response = await api.storageGetSummary()
      if (!response.ok || !response.data) throw new Error(response.error?.rawMessage)
      if (id === requestId.current) setSummary(response.data)
    } catch {
      if (id === requestId.current) setLoadError(true)
    } finally {
      if (id === requestId.current) setRefreshing(false)
    }
  }, [api, bridgeReady])

  useEffect(() => {
    void refresh()
    return () => { requestId.current++ }
  }, [refresh, updaterStatus, assistantBusy])

  const busyText: Record<StorageBusyReason, string> = {
    'updater-downloading': text.storageBusyUpdaterDownloading,
    'updater-downloaded': text.storageBusyUpdaterDownloaded,
    'ai-task-running': text.storageBusyAiTaskRunning
  }
  const rows = {
    browserCache: { icon: Globe, title: text.storageBrowserCacheTitle, description: text.storageBrowserCacheDesc },
    avatarCache: { icon: User, title: text.storageAvatarCacheTitle, description: text.storageAvatarCacheDesc },
    aiSummaryCache: { icon: Sparkles, title: text.storageAiSummaryCacheTitle, description: text.storageAiSummaryCacheDesc },
    updaterCache: { icon: Download, title: text.storageUpdaterCacheTitle, description: text.storageUpdaterCacheDesc },
    aiChats: { icon: MessagesSquare, title: text.storageAiChatsTitle, description: text.storageAiChatsDesc }
  }
  const itemOf = (id: StorageCategoryId) => summary?.items.find((item) => item.id === id)
  const busyReason = (id: StorageCategoryId): StorageBusyReason | undefined => {
    if (id === 'updaterCache') {
      if (updaterStatus === 'downloading') return 'updater-downloading'
      if (updaterStatus === 'downloaded') return 'updater-downloaded'
    }
    if (id === 'aiChats' && assistantBusy) return 'ai-task-running'
    return itemOf(id)?.busyReason
  }
  const clearableCaches = STORAGE_CACHE_CATEGORIES.filter((id) =>
    (itemOf(id)?.bytes ?? 0) > 0 && !busyReason(id)
  )
  const canClear = bridgeReady && !clearing && !refreshing && !loadError
  const initialLoading = bridgeReady && !summary && !loadError

  const openDataDir = async () => {
    setOpeningDir(true)
    try {
      const response = await api.storageOpenDataDir()
      if (!response.ok) throw new Error(response.error?.rawMessage)
    } catch (error) {
      pushToast({
        kind: 'error', title: text.storageToastOpenDirFailed,
        detail: error instanceof Error ? error.message : undefined
      })
    } finally {
      setOpeningDir(false)
    }
  }

  const clear = async (action: ClearAction, ids: StorageCategoryId[]) => {
    if (!bridgeReady || activeClear.current || !ids.length) return
    const chats = useAiAssistantStore.getState()
    if (action === 'aiChats' && chats.hasBusyChat()) {
      pushToast({ kind: 'info', title: busyText['ai-task-running'] })
      return
    }
    activeClear.current = true
    requestId.current++
    setRefreshing(false)
    setLoadError(false)
    setClearing(action)
    try {
      const response = await api.storageClear(ids)
      if (!response.ok || !response.data) throw new Error(response.error?.rawMessage)
      const { clearedIds, freedBytes, results, summary: updated } = response.data
      setSummary(updated)
      if (clearedIds.includes('avatarCache')) clearClientAvatarCache()
      if (clearedIds.includes('aiChats')) chats.resetAllChats()

      const size = formatBytes(freedBytes)
      const failures = results.flatMap((item) => item.error ? [item.error] : [])
      const blocked = new Set(results.flatMap((item) => item.blockedReason ? [item.blockedReason] : []))
      const skippedLocked = results.some((item) => item.skippedLocked)
      if (clearedIds.includes('aiChats')) {
        pushToast({ kind: 'success', title: text.storageToastChatsCleared })
      } else if (skippedLocked) {
        pushToast({
          kind: 'info',
          title: freedBytes > 0
            ? fmt(text.storageToastClearedPartial, { size })
            : text.storageToastNothingFreed
        })
      } else if (freedBytes > 0 || clearedIds.length) {
        pushToast({ kind: freedBytes > 0 ? 'success' : 'info', title: fmt(text.storageToastCleared, { size }) })
      }
      for (const reason of blocked) pushToast({ kind: 'info', title: busyText[reason] })
      if (failures.length) {
        pushToast({ kind: 'error', title: text.storageClearError, detail: failures.join('\n') })
      }
    } catch (error) {
      pushToast({
        kind: 'error', title: text.storageClearError,
        detail: error instanceof Error ? error.message : undefined
      })
    } finally {
      activeClear.current = false
      setClearing(undefined)
    }
  }

  const confirmClearChats = () => {
    const item = itemOf('aiChats')
    if (!item || useAiAssistantStore.getState().hasBusyChat()) return
    openConfirm({
      title: text.storageClearChatsConfirmTitle,
      description: fmt(text.storageClearChatsConfirmDesc, {
        repos: item.repoCount ?? 0,
        threads: item.threadCount ?? 0,
        size: formatBytes(item.bytes)
      }),
      confirmLabel: text.storageClearChatsConfirmBtn,
      danger: true,
      onConfirm: () => clear('aiChats', ['aiChats'])
    })
  }

  const renderRow = (id: StorageCategoryId) => {
    const { icon: Icon, title, description } = rows[id]
    const item = itemOf(id)
    const reason = busyReason(id)
    const isChat = id === 'aiChats'
    const empty = item?.bytes === 0 && !item.threadCount
    const count = item && (isChat
      ? fmt(text.storageChatsCount, { repos: item.repoCount ?? 0, threads: item.threadCount ?? 0 })
      : item.itemCount === undefined ? null : fmt(text.storageItemCount, { count: item.itemCount }))
    return (
      <div key={id} data-setting={id} tabIndex={-1} className="flex items-center justify-between gap-3 px-3 py-3">
        <div className="flex min-w-0 flex-1 items-start gap-2.5 text-xs">
          <span className="flex h-[1lh] shrink-0 items-center text-fg-muted" aria-hidden="true">
            <Icon className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-fg-primary">{title}</div>
            <p className="mt-0.5 text-2xs text-fg-muted">{description}</p>
            {count && <p className="mt-1 font-mono text-2xs tabular-nums text-fg-subtle">{count}</p>}
            {(reason || empty) && (
              <p className="mt-1 text-2xs text-fg-secondary">
                {reason ? busyText[reason] : text.storageNothingToClear}
              </p>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2.5">
          <span className="min-w-[3.25rem] whitespace-nowrap text-right font-mono text-2xs tabular-nums text-fg-primary">
            {item ? formatBytes(item.bytes) : initialLoading
              ? <span aria-hidden="true" className="inline-block h-2 w-10 animate-pulse rounded bg-bg-hover" />
              : '—'}
          </span>
          <Button
            type="button"
            size="xs"
            aria-label={`${isChat ? text.storageClearDataBtn : text.storageClearBtn} · ${title}`}
            disabled={!canClear || Boolean(reason) || !item || empty}
            loading={clearing === id}
            onClick={isChat ? confirmClearChats : () => void clear(id, [id])}
          >
            {isChat && clearing !== id && <Trash2 className="h-3 w-3" aria-hidden="true" />}
            {isChat ? text.storageClearDataBtn : text.storageClearBtn}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="min-w-0 space-y-5 [container-type:inline-size]">
      <section data-setting="storageOverview" tabIndex={-1} className="rounded-xl border border-border-default bg-bg-sidebar p-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-xs font-semibold text-fg-muted">{text.storageCacheTotalLabel}</h3>
            <div className="mt-1 whitespace-nowrap font-mono text-xl font-semibold tabular-nums text-fg-primary">
              {summary ? formatBytes(summary.totalCacheBytes) : initialLoading
                ? <span aria-hidden="true" className="inline-block h-5 w-24 animate-pulse rounded bg-bg-hover" />
                : '—'}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button type="button" size="xs" disabled={!bridgeReady || Boolean(clearing)} loading={refreshing} onClick={() => void refresh()}>
              {!refreshing && <RefreshCw className="h-3 w-3" aria-hidden="true" />}
              {text.storageRefreshBtn}
            </Button>
            <Button type="button" size="xs" disabled={!bridgeReady} loading={openingDir} onClick={() => void openDataDir()}>
              {!openingDir && <FolderOpen className="h-3 w-3" aria-hidden="true" />}
              {text.storageOpenDirBtn}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="primary"
              disabled={!canClear || clearableCaches.length === 0}
              loading={clearing === 'all'}
              onClick={() => void clear('all', clearableCaches)}
            >
              {text.storageClearAllCacheBtn}
            </Button>
          </div>
        </div>
        {summary && (
          <div className="mt-2 space-y-1 text-2xs text-fg-subtle">
            <p className="font-mono tabular-nums">{fmt(text.storageDataTotalHint, { size: formatBytes(summary.totalDataBytes) })}</p>
            <div className="flex min-w-0 items-center gap-2">
              <span className="shrink-0">{text.storageDataDirLabel}</span>
              <AppTooltip content={summary.userDataPath}>
                <span tabIndex={0} className="min-w-0 truncate font-mono text-[11px] text-fg-subtle">
                  {summary.userDataPath}
                </span>
              </AppTooltip>
            </div>
          </div>
        )}
        <div className="mt-3 flex items-start gap-2 border-t border-border-subtle pt-2.5 text-2xs text-fg-muted">
          <span className="flex h-[1lh] shrink-0 items-center" aria-hidden="true">
            <Info className="h-3.5 w-3.5" />
          </span>
          <p>{text.storageSafeNotice}</p>
        </div>
        <div role="status" className="text-2xs text-fg-secondary">
          {!bridgeReady && <p className="mt-2">{text.storageRestartRequired}</p>}
          {loadError && <p className="mt-2">{text.storageLoadError}</p>}
          {initialLoading && <span className="sr-only">{text.storageLoadingHint}</span>}
        </div>
      </section>
      <section>
        <h3 className="text-xs font-semibold text-fg-primary">{text.storageCacheGroupTitle}</h3>
        <p className="mt-0.5 text-2xs text-fg-muted">{text.storageCacheGroupDesc}</p>
        <div className="mt-2 divide-y divide-border-subtle rounded-xl border border-border-default bg-bg-surface">
          {STORAGE_CACHE_CATEGORIES.map(renderRow)}
        </div>
      </section>
      <section>
        <h3 className="text-xs font-semibold text-fg-primary">{text.storageDataGroupTitle}</h3>
        <p className="mt-0.5 text-2xs text-fg-muted">{text.storageDataGroupDesc}</p>
        <div className="mt-2 rounded-xl border border-border-default bg-bg-surface">
          {renderRow('aiChats')}
        </div>
      </section>
    </div>
  )
}
