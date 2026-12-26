import { app, net, shell } from 'electron'
import { autoUpdater, type UpdateInfo } from 'electron-updater'
import type {
  AppRuntimeInfo,
  ReleaseNoteAsset,
  UpdateReleaseInfo,
  UpdateStateSnapshot
} from '@shared/updater-types'

export const GITHUB_OWNER = 'H0308'
export const GITHUB_REPO = 'clear-git'
export const GITHUB_REPO_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}`
export const GITHUB_RELEASES_URL = `${GITHUB_REPO_URL}/releases`
export const GITHUB_ISSUES_URL = `${GITHUB_REPO_URL}/issues`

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

function extractReleaseNotes(rawNotes: UpdateInfo['releaseNotes']): string {
  if (!rawNotes) return ''
  if (typeof rawNotes === 'string') return rawNotes.trim()
  if (Array.isArray(rawNotes)) {
    return rawNotes
      .map((entry) => {
        const heading = entry.version ? `### ${entry.version}\n` : ''
        return `${heading}${entry.note ?? ''}`.trim()
      })
      .filter(Boolean)
      .join('\n\n')
  }
  return ''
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
  private readonly onBeforeInstall?: () => void
  private state: UpdateStateSnapshot
  private checkingPromise: Promise<UpdateStateSnapshot> | null = null

  constructor(options?: { onBeforeInstall?: () => void }) {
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

    autoUpdater.on('checking-for-update', () => {
      this.patchState({
        status: 'checking',
        errorMessage: null,
        progress: null
      })
    })

    autoUpdater.on('update-available', (info: UpdateInfo) => {
      const version = normalizeVersion(info.version)
      const fallbackRelease: UpdateReleaseInfo = {
        version,
        tagName: `v${version}`,
        releaseName: info.releaseName || `ClearGit v${version}`,
        releaseDate: info.releaseDate || '',
        releaseNotes: extractReleaseNotes(info.releaseNotes),
        htmlUrl: `${GITHUB_RELEASES_URL}/tag/v${version}`,
        assets: []
      }
      this.patchState({
        status: 'available',
        release: this.state.release?.version === version ? this.state.release : fallbackRelease,
        progress: null,
        errorMessage: null,
        lastCheckedAt: new Date().toISOString()
      })
      // Enrich with full GitHub Release Markdown & downloadable assets when available
      void this.fetchLatestGithubRelease().then((ghRelease) => {
        if (ghRelease && ghRelease.version === version) {
          this.patchState({ release: ghRelease })
        }
      })
    })

    autoUpdater.on('update-not-available', () => {
      this.patchState({
        status: 'not-available',
        progress: null,
        errorMessage: null,
        lastCheckedAt: new Date().toISOString()
      })
    })

    autoUpdater.on('download-progress', (p) => {
      this.patchState({
        status: 'downloading',
        progress: {
          percent: Math.min(100, Math.max(0, Math.round(p.percent * 10) / 10)),
          transferred: p.transferred,
          total: p.total,
          bytesPerSecond: p.bytesPerSecond
        }
      })
    })

    autoUpdater.on('update-downloaded', () => {
      this.patchState({
        status: 'downloaded',
        progress: {
          percent: 100,
          transferred: this.state.progress?.total ?? 0,
          total: this.state.progress?.total ?? 0,
          bytesPerSecond: 0
        },
        errorMessage: null
      })
    })

    autoUpdater.on('error', (err) => {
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

  private async fetchLatestGithubRelease(): Promise<UpdateReleaseInfo | null> {
    const res = await net.fetch(
      `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`,
      {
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
      releaseNotes: (data.body || '').trim(),
      htmlUrl: data.html_url || `${GITHUB_RELEASES_URL}/tag/${tagName}`,
      assets
    }
  }

  async checkForUpdates(options?: { silent?: boolean }): Promise<UpdateStateSnapshot> {
    if (this.checkingPromise) return this.checkingPromise
    const silent = Boolean(options?.silent)

    this.checkingPromise = (async () => {
      this.patchState({
        status: 'checking',
        errorMessage: null,
        rateLimit: null,
        progress: null
      })

      try {
        if (this.state.canAutoUpdate) {
          // Run native electron-updater check; also fetch GitHub Release metadata for rich notes
          const [ghRelease] = await Promise.all([
            this.fetchLatestGithubRelease().catch(() => null),
            autoUpdater.checkForUpdates()
          ])
          if (ghRelease) {
            this.patchState({ release: ghRelease })
          }
          if (this.state.status === 'checking') {
            this.patchState({
              status: 'not-available',
              lastCheckedAt: new Date().toISOString()
            })
          }
          return this.state
        }

        // Dev mode / portable fallback: query GitHub Releases directly so release info & version check still work
        const ghRelease = await this.fetchLatestGithubRelease()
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
        if (silent) {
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
    this.patchState({
      status: 'downloading',
      errorMessage: null,
      progress: this.state.progress ?? {
        percent: 0,
        transferred: 0,
        total: 0,
        bytesPerSecond: 0
      }
    })
    await autoUpdater.downloadUpdate()
  }

  installUpdate(): void {
    if (!this.state.canAutoUpdate || this.state.status !== 'downloaded') return
    this.onBeforeInstall?.()
    autoUpdater.quitAndInstall(false, true)
  }
}
