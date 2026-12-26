export const UPDATE_CHECK_TIMEOUT = 'UPDATE_CHECK_TIMEOUT'
export const UPDATE_DOWNLOAD_TIMEOUT = 'UPDATE_DOWNLOAD_TIMEOUT'

export type UpdateStatusKind =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error'

export interface ReleaseNoteAsset {
  name: string
  size: number
  downloadUrl: string
}

export interface UpdateReleaseInfo {
  version: string
  tagName: string
  releaseName: string
  releaseDate: string
  detailsStatus: 'loading' | 'ready' | 'unavailable'
  releaseNotes: string
  htmlUrl: string
  assets: ReleaseNoteAsset[]
}

export interface UpdateDownloadProgress {
  percent: number
  transferred: number
  total: number
  bytesPerSecond: number
}

export interface UpdateStateSnapshot {
  status: UpdateStatusKind
  currentVersion: string
  canAutoUpdate: boolean
  release: UpdateReleaseInfo | null
  progress: UpdateDownloadProgress | null
  errorMessage: string | null
  /** Set when the last failure was GitHub API rate limiting; `resetAt` is ISO time or null if unknown */
  rateLimit: { resetAt: string | null } | null
  lastCheckedAt: string | null
}

export interface AppRuntimeInfo {
  name: string
  version: string
  electronVersion: string
  chromiumVersion: string
  nodeVersion: string
  platform: string
  arch: string
  isPackaged: boolean
  repoUrl: string
  releasesUrl: string
  issuesUrl: string
}
