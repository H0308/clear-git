export const STORAGE_CACHE_CATEGORIES = [
  'browserCache', 'avatarCache', 'aiSummaryCache', 'updaterCache'
] as const

export type StorageCacheCategoryId = (typeof STORAGE_CACHE_CATEGORIES)[number]
export type StorageDataCategoryId = 'aiChats'
export type StorageCategoryId = StorageCacheCategoryId | StorageDataCategoryId
export type StorageBusyReason = 'updater-downloading' | 'updater-downloaded' | 'ai-task-running'

export interface StorageCategorySummary {
  id: StorageCategoryId
  group: 'cache' | 'data'
  bytes: number
  itemCount?: number
  repoCount?: number
  threadCount?: number
  busyReason?: StorageBusyReason
}

export interface StorageSummary {
  userDataPath: string
  totalCacheBytes: number
  totalDataBytes: number
  measuredAt: number
  items: StorageCategorySummary[]
}

export interface StorageClearItemResult {
  id: StorageCategoryId
  ok: boolean
  freedBytes: number
  remainingBytes: number
  skippedLocked?: boolean
  blockedReason?: StorageBusyReason
  error?: string
}

export interface StorageClearResult {
  freedBytes: number
  clearedIds: StorageCategoryId[]
  results: StorageClearItemResult[]
  summary: StorageSummary
}
