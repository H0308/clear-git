import { app, net, shell } from 'electron'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { autoUpdater, type UpdateCheckResult } from 'electron-updater'
import type { StorageBusyReason } from '@shared/storage-types'
import {
  UPDATE_CHECK_TIMEOUT,
  UPDATE_DOWNLOAD_TIMEOUT,
  type AppRuntimeInfo,
  type ReleaseNoteAsset,
  type UpdateDownloadProgress,
  type UpdateReleaseInfo,
  type UpdateStateSnapshot
} from '@shared/updater-types'
import { withProgressTimeout } from '../timeout'

export const GITHUB_OWNER = 'H0308'
export const GITHUB_REPO = 'clear-git'
export const GITHUB_REPO_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}`
export const GITHUB_RELEASES_URL = `${GITHUB_REPO_URL}/releases`
export const GITHUB_ISSUES_URL = `${GITHUB_REPO_URL}/issues`

const UPDATE_CHECK_TIMEOUT_MS = 15_000
const UPDATE_DOWNLOAD_IDLE_TIMEOUT_MS = 120_000

type UpdateListener = (state: UpdateStateSnapshot) => void

interface GitHubReleaseApiPayload {
  tag_name?: string
  name?: string
  body?: string
  published_at?: string
  html_url?: string
  assets?: Array<{
    name?: string
    size?: number
    browser_download_url?: string
  }>
}

/** GitHub refused the request because the (unauthenticated, per-IP) API quota is exhausted. */
class GithubRateLimitError extends Error {
  constructor(
    readonly status: number,
    readonly resetAt: string | null
  ) {
    super(`GitHub API rate limit exceeded (HTTP ${status})`)
    this.name = 'GithubRateLimitError'
  }
}

/** Detects primary (403/429 + remaining=0) and secondary (Retry-After) GitHub rate limits. */
function readGithubRateLimit(res: Response): GithubRateLimitError | null {
  if (res.status !== 403 && res.status !== 429) return null
  const remaining = res.headers.get('x-ratelimit-remaining')
  const reset = Number(res.headers.get('x-ratelimit-reset'))
  const retryAfter = Number(res.headers.get('retry-after'))
  const hasRetryAfter = Number.isFinite(retryAfter) && retryAfter > 0
  if (res.status === 403 && remaining !== '0' && !hasRetryAfter) return null

  let resetMs: number | null = null
  if (hasRetryAfter) resetMs = Date.now() + retryAfter * 1000
  else if (Number.isFinite(reset) && reset > 0) resetMs = reset * 1000
  return new GithubRateLimitError(res.status, resetMs ? new Date(resetMs).toISOString() : null)
}

function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/i, '')
}

function compareSemver(a: string, b: string): number {
  const parse = (v: string) => {
    const [core, pre = ''] = normalizeVersion(v).split('-', 2)
    const parts = core.split('.').map((n) => Number.parseInt(n, 10) || 0)
    return {
      major: parts[0] ?? 0,
      minor: parts[1] ?? 0,
      patch: parts[2] ?? 0,
      pre
    }
  }
  const va = parse(a)
  const vb = parse(b)
  if (va.major !== vb.major) return va.major > vb.major ? 1 : -1
  if (va.minor !== vb.minor) return va.minor > vb.minor ? 1 : -1
  if (va.patch !== vb.patch) return va.patch > vb.patch ? 1 : -1
  if (va.pre === vb.pre) return 0
  if (!va.pre) return 1
  if (!vb.pre) return -1
  return va.pre.localeCompare(vb.pre)
}

function detectCanAutoUpdate(): boolean {
  if (!app.isPackaged) return false
  if (process.platform === 'win32') {
    // Portable Windows builds cannot run NSIS auto-installer in place
    return !process.env.PORTABLE_EXECUTABLE_DIR
  }
  if (process.platform === 'darwin') return true
  if (process.platform === 'linux') return Boolean(process.env.APPIMAGE)
  return false
}

export class UpdaterService {
  private readonly listeners = new Set<UpdateListener>()
  private readonly onBeforeInstall?: () => boolean | void
  private state: UpdateStateSnapshot
  private checkingPromise: Promise<UpdateStateSnapshot> | null = null
  private showCheckError = false
  private downloadPromise: Promise<void> | null = null
  private downloadToken: UpdateCheckResult['cancellationToken']
  private nativeUpdaterSettled = Promise.resolve()
  private cacheClear: Promise<void> | null = null

  constructor(options?: { onBeforeInstall?: () => boolean | void }) {
    this.onBeforeInstall = options?.onBeforeInstall
    const canAutoUpdate = detectCanAutoUpdate()
    this.state = {
      status: 'idle',
      currentVersion: app.getVersion(),
      canAutoUpdate,
      release: null,
      progress: null,
      errorMessage: null,
      rateLimit: null,
      lastCheckedAt: null
    }

    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.allowPrerelease = false

    autoUpdater.on('error', (err) => {
      // Checks and transfers report their own failures. Native installation can fail later.
      if (this.state.status !== 'downloaded') return
      this.patchState({
        status: 'error',
        progress: null,
        errorMessage: err instanceof Error ? err.message : String(err),
        rateLimit: null
      })
    })
  }

  subscribe(listener: UpdateListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getState(): UpdateStateSnapshot {
    return this.state
  }

  async getCacheDirPath(): Promise<string> {
    const home = homedir()
    const base = process.platform === 'win32'
      ? process.env.LOCALAPPDATA || join(home, 'AppData', 'Local')
      : process.platform === 'darwin'
        ? join(home, 'Library', 'Caches')
        : process.env.XDG_CACHE_HOME || join(home, '.cache')
    if (!isAbsolute(base)) throw new Error('Invalid updater cache base directory')

    let name = app.isPackaged ? 'cleargit-updater' : 'cleargit-dev-updater'
    if (app.isPackaged) {
      const config = await readFile(join(process.resourcesPath, 'app-update.yml'), 'utf8')
        .catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return ''
          throw error
        })
      // electron-builder emits this field as a top-level scalar.
      const scalar = /^updaterCacheDirName:[ \t]*([^\r\n]*)/m.exec(config)?.[1]
        ?.replace(/\s+#.*$/, '').trim()
      const value = scalar?.replace(/^(["'])(.*)\1$/, '$2')
      if (value && /^[\w.-]+$/.test(value) && !value.includes('..') &&
          !value.startsWith('.') && !value.endsWith('.')) name = value
    }
    return join(base, name)
  }

  getStorageBusyReason(): Extract<StorageBusyReason, `updater-${string}`> | undefined {
    if (this.state.status === 'downloading') return 'updater-downloading'
    if (this.state.status === 'downloaded') return 'updater-downloaded'
    return undefined
  }

  async clearStorageCache(removeFiles: () => Promise<void>): Promise<StorageBusyReason | undefined> {
    const blocked = this.getStorageBusyReason()
    if (blocked) return blocked
    const pending = this.nativeUpdaterSettled.then(removeFiles)
    this.cacheClear = pending
    try {
      await pending
    } finally {
      this.cacheClear = null
    }
    return undefined
  }

  getAppInfo(): AppRuntimeInfo {
    return {
      name: app.getName() || 'ClearGit',
      version: app.getVersion(),
      electronVersion: process.versions.electron || '',
      chromiumVersion: process.versions.chrome || '',
      nodeVersion: process.versions.node || '',
      platform: process.platform,
      arch: process.arch,
      isPackaged: app.isPackaged,
      repoUrl: GITHUB_REPO_URL,
      releasesUrl: GITHUB_RELEASES_URL,
      issuesUrl: GITHUB_ISSUES_URL
    }
  }

  private patchState(partial: Partial<UpdateStateSnapshot>): void {
    this.state = { ...this.state, ...partial }
    for (const listener of this.listeners) {
      listener(this.state)
    }
  }

  private runNativeUpdater<T>(
    timeoutMs: number,
    error: Error,
    run: (
      signal: AbortSignal,
      reportProgress: () => void,
      setSettled: (pending: Promise<unknown>) => void
    ) => Promise<T>
  ): Promise<T> {
    return withProgressTimeout(timeoutMs, error, async (signal, reportProgress) => {
      await this.nativeUpdaterSettled
      signal.throwIfAborted()
      // Give the actual native operation its full timeout budget after waiting for cleanup.
      reportProgress()

      let closing: Promise<void> | undefined
      let settledPromise: Promise<unknown> | undefined
      const closeConnections = () => {
        // electron-updater uses its own Electron session for checks and downloads.
        closing = Promise.resolve()
          .then(() => autoUpdater.netSession.closeAllConnections())
          .catch(() => undefined)
      }
      signal.addEventListener('abort', closeConnections, { once: true })
      try {
        const operation = run(signal, reportProgress, (pending) => {
          settledPromise = pending
        })
        const tracked = settledPromise ?? operation
        this.nativeUpdaterSettled = Promise.resolve(tracked).then(
          () => closing,
          () => closing
        )
        return await operation
      } finally {
        signal.removeEventListener('abort', closeConnections)
      }
    })
  }

  private async fetchGithubRelease(
    signal: AbortSignal,
    tag?: string
  ): Promise<UpdateReleaseInfo | null> {
    const path = tag ? `tags/${encodeURIComponent(tag)}` : 'latest'
    const res = await net.fetch(
      `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/${path}`,
      {
        signal,
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `ClearGit/${app.getVersion()}`,
          'Cache-Control': 'no-cache, no-store, max-age=0',
          Pragma: 'no-cache'
        }
      }
    )

    if (res.status === 404) {
      return null
    }
    const rateLimit = readGithubRateLimit(res)
    if (rateLimit) throw rateLimit
    if (!res.ok) {
      throw new Error(`GitHub Releases API returned HTTP ${res.status}`)
    }

    const data = (await res.json()) as GitHubReleaseApiPayload
    const tagName = (data.tag_name || '').trim()
    const version = normalizeVersion(tagName)
    if (!version) return null

    const assets: ReleaseNoteAsset[] = (data.assets ?? [])
      .filter((a) => Boolean(a.name && a.browser_download_url))
      .map((a) => ({
        name: a.name!,
        size: Number(a.size ?? 0),
        downloadUrl: a.browser_download_url!
      }))

    return {
      version,
      tagName: tagName || `v${version}`,
      releaseName: (data.name || tagName || `ClearGit v${version}`).trim(),
      releaseDate: data.published_at || '',
      detailsStatus: 'ready',
      releaseNotes: (data.body || '').trim(),
      htmlUrl: data.html_url || `${GITHUB_RELEASES_URL}/tag/${tagName}`,
      assets
    }
  }

  async checkForUpdates(options?: { silent?: boolean }): Promise<UpdateStateSnapshot> {
    if (this.downloadPromise || this.state.status === 'downloaded') return this.state
    if (!options?.silent) this.showCheckError = true
    if (this.checkingPromise) return this.checkingPromise
    const timeoutError = new Error(UPDATE_CHECK_TIMEOUT)
    const fetchRelease = (tag?: string) =>
      withProgressTimeout(UPDATE_CHECK_TIMEOUT_MS, timeoutError, (signal) =>
        this.fetchGithubRelease(signal, tag)
      )

    this.checkingPromise = (async () => {
      this.downloadToken = undefined
      this.patchState({
        status: 'checking',
        errorMessage: null,
        rateLimit: null,
        progress: null
      })

      try {
        if (this.state.canAutoUpdate) {
          const result = await this.runNativeUpdater(
            UPDATE_CHECK_TIMEOUT_MS,
            timeoutError,
            () => autoUpdater.checkForUpdates()
          )
          if (!result?.isUpdateAvailable) {
            this.patchState({
              status: 'not-available',
              release: null,
              lastCheckedAt: new Date().toISOString()
            })
            return this.state
          }

          const { updateInfo: info, cancellationToken } = result
          this.downloadToken = cancellationToken
          const version = normalizeVersion(info.version)
          const release: UpdateReleaseInfo = {
            version,
            tagName: `v${version}`,
            releaseName: info.releaseName || `ClearGit v${version}`,
            releaseDate: info.releaseDate || '',
            detailsStatus: 'loading',
            releaseNotes: '',
            htmlUrl: `${GITHUB_RELEASES_URL}/tag/v${version}`,
            assets: []
          }
          this.patchState({ status: 'available', release, lastCheckedAt: new Date().toISOString() })
          void fetchRelease(release.tagName)
            .catch(() => null)
            .then((details) => {
              if (this.state.release !== release) return
              this.patchState({
                release:
                  details?.version === version
                    ? details
                    : { ...release, detailsStatus: 'unavailable' }
              })
            })
          return this.state
        }

        // Dev mode / portable fallback: query GitHub Releases directly so release info & version check still work
        const ghRelease = await fetchRelease()
        const now = new Date().toISOString()
        if (!ghRelease) {
          this.patchState({
            status: 'not-available',
            release: null,
            errorMessage: null,
            lastCheckedAt: now
          })
          return this.state
        }

        const hasNewer = compareSemver(ghRelease.version, this.state.currentVersion) > 0
        this.patchState({
          status: hasNewer ? 'available' : 'not-available',
          release: ghRelease,
          errorMessage: null,
          lastCheckedAt: now
        })
        return this.state
      } catch (err) {
        if (!this.showCheckError) {
          this.patchState({
            status: 'idle',
            errorMessage: null
          })
        } else {
          this.patchState({
            status: 'error',
            errorMessage: err instanceof Error ? err.message : String(err),
            rateLimit: err instanceof GithubRateLimitError ? { resetAt: err.resetAt } : null,
            lastCheckedAt: new Date().toISOString()
          })
        }
        return this.state
      } finally {
        this.showCheckError = false
        this.checkingPromise = null
      }
    })()

    return this.checkingPromise
  }

  async downloadUpdate(): Promise<void> {
    if (!this.state.canAutoUpdate) {
      const targetUrl = this.state.release?.htmlUrl || GITHUB_RELEASES_URL
      await shell.openExternal(targetUrl)
      return
    }
    while (this.cacheClear) await this.cacheClear.catch(() => undefined)
    if (this.downloadPromise) return this.downloadPromise

    const token = this.downloadToken
    if (this.state.status !== 'available' || !token) return
    const timeoutError = new Error(UPDATE_DOWNLOAD_TIMEOUT)
    this.patchState({
      status: 'downloading',
      errorMessage: null,
      progress: {
        percent: 0,
        transferred: 0,
        total: 0,
        bytesPerSecond: 0
      }
    })

    const download = this.runNativeUpdater(
      UPDATE_DOWNLOAD_IDLE_TIMEOUT_MS,
      timeoutError,
      async (signal, reportProgress, setSettled) => {
        let transferred = 0
        const onProgress = (p: UpdateDownloadProgress & { delta: number }) => {
          if (p.transferred > transferred || (p.transferred < transferred && p.delta > 0)) {
            reportProgress()
          }
          transferred = p.transferred
          this.patchState({
            progress: {
              percent: Math.min(100, Math.max(0, Math.round(p.percent * 10) / 10)),
              transferred: p.transferred,
              total: p.total,
              bytesPerSecond: p.bytesPerSecond
            }
          })
        }
        let onDownloaded!: () => void
        const downloaded = new Promise<void>((resolve) => {
          onDownloaded = resolve
        })
        const removeListeners = () => {
          autoUpdater.off('download-progress', onProgress)
          autoUpdater.off('update-downloaded', onDownloaded)
        }
        const onAbort = () => {
          removeListeners()
          token.cancel()
        }
        autoUpdater.on('download-progress', onProgress)
        autoUpdater.on('update-downloaded', onDownloaded)
        signal.addEventListener('abort', onAbort, { once: true })
        try {
          reportProgress()
          const nativeDownload = autoUpdater.downloadUpdate(token)
          nativeDownload.catch(() => undefined)
          setSettled(nativeDownload)
          // Only macOS finishes local Squirrel handoff after emitting `update-downloaded`.
          if (process.platform === 'darwin') {
            await Promise.race([nativeDownload, downloaded])
          } else {
            await nativeDownload
          }
        } finally {
          signal.removeEventListener('abort', onAbort)
          removeListeners()
        }
      }
    )
    this.downloadPromise = download
    try {
      await download
      const total = this.state.progress?.total ?? 0
      this.patchState({
        status: 'downloaded',
        progress: { percent: 100, transferred: total, total, bytesPerSecond: 0 },
        errorMessage: null
      })
    } catch (err) {
      this.patchState({
        status: 'error',
        progress: null,
        errorMessage: err instanceof Error ? err.message : String(err),
        rateLimit: null
      })
      throw err
    } finally {
      this.downloadPromise = null
    }
  }

  installUpdate(): void {
    if (!this.state.canAutoUpdate || this.state.status !== 'downloaded') return
    if (this.onBeforeInstall?.() === false) return
    autoUpdater.quitAndInstall(false, true)
  }
}
