import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, net } from 'electron'
import type {
  AvatarLookupRequest,
  AvatarResolveResult,
  AvatarSource
} from '@shared/git-types'
import { withProgressTimeout } from '../timeout'

interface CachedAvatarRecord {
  v: number
  dataUrl: string | null
  source: AvatarSource
  triedGitHubRepos: string[]
  expiresAt: number
}

interface RepoAtomCache {
  bySha: Map<string, string>
  expiresAt: number
}

const CACHE_VERSION = 4
const HIT_TTL_MS = 7 * 24 * 60 * 60 * 1000 // 7 days
const MISS_TTL_MS = 10 * 60 * 1000 // 10 minutes
const REPO_ATOM_TTL_MS = 15 * 60 * 1000 // 15 minutes
const FETCH_TIMEOUT_MS = 6000
const MAX_AVATAR_BYTES = 256 * 1024

function md5Hex(input: string): string {
  return createHash('md5').update(input).digest('hex')
}

function parseGitHubRemote(remoteUrl?: string): { owner: string; repo: string; key: string } | null {
  if (!remoteUrl) return null
  const trimmed = remoteUrl.trim().replace(/\/+$/, '')
  const match = trimmed.match(/github\.com[/:]([^/]+)\/([^/\s]+?)(?:\.git)?$/i)
  if (!match) return null
  const owner = match[1]
  const repo = match[2]
  return { owner, repo, key: `${owner.toLowerCase()}/${repo.toLowerCase()}` }
}

function parseGitHubNoreply(email: string): string | null {
  const idMatch = email.match(/^(\d+)\+[^@]+@users\.noreply\.github\.com$/i)
  if (idMatch) {
    return `https://avatars.githubusercontent.com/u/${idMatch[1]}?s=64`
  }
  const userMatch = email.match(/^([a-zA-Z0-9-]+)@users\.noreply\.github\.com$/i)
  if (userMatch) {
    return `https://github.com/${userMatch[1]}.png?size=64`
  }
  return null
}

function normalizeGitHubAvatarUrl(rawUrl: string): string {
  const decoded = rawUrl.replace(/&amp;/g, '&').trim()
  if (/[?&]s=\d+/.test(decoded)) {
    return decoded.replace(/([?&])s=\d+/, '$1s=64')
  }
  return decoded.includes('?') ? `${decoded}&s=64` : `${decoded}?s=64`
}

/**
 * Parse GitHub Atom commit feed (`commits.atom` or `commits/<sha>.atom`) into a map of commit SHA -> real GitHub avatar URL.
 * Unlike `api.github.com` (60 req/hr per IP, frequently 403 on shared proxies), `github.com/.../commits.atom` has no strict API quota.
 */
function parseCommitsAtomFeed(xml: string): Map<string, string> {
  const bySha = new Map<string, string>()
  const entryRegex = /<entry>([\s\S]*?)<\/entry>/g
  let match: RegExpExecArray | null
  while ((match = entryRegex.exec(xml)) !== null) {
    const block = match[1]
    const shaMatch = block.match(/Grit::Commit\/([0-9a-f]{7,40})/i)
    const thumbMatch = block.match(/<media:thumbnail[^>]+url="([^"]+)"/i)
    if (!shaMatch || !thumbMatch) continue

    const sha = shaMatch[1].toLowerCase()
    const rawThumb = thumbMatch[1].replace(/&amp;/g, '&')
    // Only trust genuine GitHub user avatars (avatars.githubusercontent.com/u/<non-zero-id>...)
    if (/avatars\.githubusercontent\.com\/u\/[1-9]\d*/i.test(rawThumb)) {
      bySha.set(sha, normalizeGitHubAvatarUrl(rawThumb))
    }
  }
  return bySha
}

/**
 * Use Electron's net.fetch so requests inherit OS proxy settings (Clash/v2ray/corporate proxy),
 * falling back to Node global fetch outside Electron runtime.
 */
function proxyFetch<T>(
  url: string,
  read: (response: Response) => Promise<T>,
  headers?: Record<string, string>
): Promise<T> {
  const fetchImpl = typeof net?.fetch === 'function' ? net.fetch.bind(net) : fetch
  return withProgressTimeout(
    FETCH_TIMEOUT_MS,
    new Error('Avatar request timed out'),
    async (signal) => {
      const response = await fetchImpl(url, {
        redirect: 'follow',
        signal,
        headers: {
          'User-Agent': 'ClearGit/0.1',
          ...headers
        }
      })
      return read(response)
    }
  )
}

async function fetchImageAsDataUrl(url: string): Promise<string | null> {
  try {
    return await proxyFetch(url, async (res) => {
      if (!res.ok) return null
      const contentType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
      if (!contentType.startsWith('image/')) return null
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length === 0 || buf.length > MAX_AVATAR_BYTES) return null
      return `data:${contentType};base64,${buf.toString('base64')}`
    })
  } catch {
    return null
  }
}

export class AvatarService {
  private memoryCache = new Map<string, CachedAvatarRecord>()
  private inflight = new Map<string, Promise<AvatarResolveResult>>()
  private repoAtomCache = new Map<string, RepoAtomCache>()
  private repoAtomInflight = new Map<string, Promise<Map<string, string>>>()
  private cacheDir: string | null = null
  private cacheGeneration = 0
  private cacheClear: Promise<void> | null = null

  getCacheDirPath(): string {
    return join(app.getPath('userData'), 'avatar-cache')
  }

  clearMemoryCache(): void {
    this.cacheGeneration++
    this.memoryCache.clear()
    this.repoAtomCache.clear()
    this.inflight.clear()
    this.repoAtomInflight.clear()
  }

  async clearCache(removeFiles: () => Promise<void>): Promise<void> {
    this.clearMemoryCache()
    const pending = removeFiles()
    this.cacheClear = pending
    try {
      await pending
    } finally {
      this.cacheClear = null
    }
  }

  private getCacheDir(): string | null {
    if (this.cacheDir) return this.cacheDir
    try {
      const dir = this.getCacheDirPath()
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
      this.cacheDir = dir
      return dir
    } catch {
      return null
    }
  }

  private readDiskCache(keyHash: string): CachedAvatarRecord | null {
    const dir = this.getCacheDir()
    if (!dir) return null
    const file = join(dir, `${keyHash}.json`)
    if (!existsSync(file)) return null
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf-8')) as Partial<CachedAvatarRecord>
      if (
        parsed.v === CACHE_VERSION &&
        typeof parsed.expiresAt === 'number' &&
        parsed.expiresAt > Date.now()
      ) {
        return {
          v: CACHE_VERSION,
          dataUrl: parsed.dataUrl ?? null,
          source: parsed.source ?? 'none',
          triedGitHubRepos: Array.isArray(parsed.triedGitHubRepos) ? parsed.triedGitHubRepos : [],
          expiresAt: parsed.expiresAt
        }
      }
    } catch {
      // ignore corrupted cache
    }
    return null
  }

  private writeDiskCache(keyHash: string, record: CachedAvatarRecord): void {
    const dir = this.getCacheDir()
    if (!dir) return
    try {
      writeFileSync(join(dir, `${keyHash}.json`), JSON.stringify(record), 'utf-8')
    } catch {
      // ignore disk write failure
    }
  }

  private async fetchAtomMap(url: string): Promise<Map<string, string>> {
    try {
      return await proxyFetch<Map<string, string>>(
        url,
        async (res) => (res.ok ? parseCommitsAtomFeed(await res.text()) : new Map()),
        { Accept: 'application/atom+xml, application/xml, text/xml' }
      )
    } catch {
      return new Map()
    }
  }

  /**
   * Fetch the latest commits Atom feed for a GitHub repo once (cached for 15 min).
   */
  private async getGitHubRepoAtomMap(owner: string, repo: string): Promise<Map<string, string>> {
    const repoKey = `${owner.toLowerCase()}/${repo.toLowerCase()}`
    const cached = this.repoAtomCache.get(repoKey)
    if (cached && cached.expiresAt > Date.now()) {
      return cached.bySha
    }
    const existing = this.repoAtomInflight.get(repoKey)
    if (existing) return existing

    const generation = this.cacheGeneration
    const task = (async (): Promise<Map<string, string>> => {
      const bySha = await this.fetchAtomMap(
        `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits.atom`
      )
      if (generation === this.cacheGeneration) {
        this.repoAtomCache.set(repoKey, { bySha, expiresAt: Date.now() + REPO_ATOM_TTL_MS })
      }
      return bySha
    })()

    this.repoAtomInflight.set(repoKey, task)
    try {
      return await task
    } finally {
      if (this.repoAtomInflight.get(repoKey) === task) this.repoAtomInflight.delete(repoKey)
    }
  }

  /**
   * Resolve exact GitHub avatar for an author on a GitHub repo via Atom feeds (zero api.github.com rate limit).
   * Tries the cached latest repo Atom feed first, then probes up to 2 pushed commit SHAs via `commits/<sha>.atom`.
   */
  private async resolveFromGitHubAtom(
    owner: string,
    repo: string,
    candidateHashes: string[]
  ): Promise<string | null> {
    if (candidateHashes.length === 0) return null
    const generation = this.cacheGeneration
    const repoMap = await this.getGitHubRepoAtomMap(owner, repo)
    for (const h of candidateHashes) {
      const hit = repoMap.get(h)
      if (hit) return hit
    }

    // Older commits (or unpushed HEAD followed by an older pushed commit): check `commits/<sha>.atom`
    // Pick up to 2 spread candidates (e.g. first & last) so an unpushed HEAD doesn't block older pushed commits
    const probes: string[] = [candidateHashes[0]]
    if (candidateHashes.length > 1) {
      probes.push(candidateHashes[candidateHashes.length - 1])
    }
    for (const sha of probes) {
      const shaMap = await this.fetchAtomMap(
        `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(sha)}.atom`
      )
      // Merge discovered SHAs into repo cache to benefit other authors too
      const cachedRepo = this.repoAtomCache.get(`${owner.toLowerCase()}/${repo.toLowerCase()}`)
      if (cachedRepo && generation === this.cacheGeneration) {
        for (const [k, v] of shaMap.entries()) {
          if (!cachedRepo.bySha.has(k)) cachedRepo.bySha.set(k, v)
        }
      }
      for (const h of candidateHashes) {
        const hit = shaMap.get(h)
        if (hit) return hit
      }
    }

    return null
  }

  private async resolveSingle(req: AvatarLookupRequest): Promise<AvatarResolveResult> {
    while (this.cacheClear) await this.cacheClear.catch(() => undefined)
    const email = req.email.trim().toLowerCase()
    if (!email) return { dataUrl: null, source: 'none' }
    const now = Date.now()
    const keyHash = md5Hex(email)
    const ghRemote = parseGitHubRemote(req.remoteUrl)
    const candidateHashes = Array.from(
      new Set(
        [...(req.commitHashes ?? []), ...(req.commitHash ? [req.commitHash] : [])]
          .map((h) => h.trim().toLowerCase())
          .filter((h) => /^[0-9a-f]{7,40}$/.test(h))
      )
    ).slice(0, 8)

    const shouldUseCache = (rec: CachedAvatarRecord): boolean => {
      if (rec.expiresAt <= now) return false
      // Once resolved from GitHub, always reuse across all repos
      if (rec.source === 'github' && rec.dataUrl) return true
      // If we now have a GitHub repo + commit hashes that haven't been tried yet, allow upgrading fallback -> GitHub
      if (ghRemote && candidateHashes.length > 0 && !rec.triedGitHubRepos.includes(ghRemote.key)) {
        return false
      }
      return true
    }

    const mem = this.memoryCache.get(email)
    if (mem && shouldUseCache(mem)) {
      return { dataUrl: mem.dataUrl, source: mem.source }
    }

    const disk = this.readDiskCache(keyHash)
    if (disk) {
      this.memoryCache.set(email, disk)
      if (shouldUseCache(disk)) {
        return { dataUrl: disk.dataUrl, source: disk.source }
      }
    }

    const inflightKey = ghRemote ? `${email}@${ghRemote.key}` : email
    const existing = this.inflight.get(inflightKey)
    if (existing) return existing

    const prevRecord = mem ?? disk
    const generation = this.cacheGeneration
    const task = (async (): Promise<AvatarResolveResult> => {
      let dataUrl: string | null = null
      let source: AvatarSource = 'none'

      // 1. GitHub noreply email (100% exact)
      const ghNoreply = parseGitHubNoreply(email)
      if (ghNoreply) {
        dataUrl = await fetchImageAsDataUrl(ghNoreply)
        if (dataUrl) source = 'github'
      }

      // 2. GitHub repo commits Atom feed (zero api.github.com 403 rate limit, cryptographically matched by commit SHA)
      if (!dataUrl && ghRemote && candidateHashes.length > 0 && generation === this.cacheGeneration) {
        const ghAvatarUrl = await this.resolveFromGitHubAtom(
          ghRemote.owner,
          ghRemote.repo,
          candidateHashes
        )
        if (ghAvatarUrl) {
          dataUrl = await fetchImageAsDataUrl(ghAvatarUrl)
          if (dataUrl) source = 'github'
        }
      }

      // 3. Reuse previous Gravatar/Cravatar fallback if GitHub didn't resolve, else query Gravatar -> Cravatar
      if (!dataUrl && prevRecord?.dataUrl) {
        dataUrl = prevRecord.dataUrl
        source = prevRecord.source
      }
      if (!dataUrl) {
        dataUrl = await fetchImageAsDataUrl(`https://www.gravatar.com/avatar/${keyHash}?s=64&d=404`)
        if (dataUrl) source = 'gravatar'
      }
      if (!dataUrl) {
        dataUrl = await fetchImageAsDataUrl(`https://cravatar.cn/avatar/${keyHash}?s=64&d=404`)
        if (dataUrl) source = 'cravatar'
      }

      const triedGitHubRepos = new Set(prevRecord?.triedGitHubRepos ?? [])
      if (ghRemote && candidateHashes.length > 0) {
        triedGitHubRepos.add(ghRemote.key)
      }

      const record: CachedAvatarRecord = {
        v: CACHE_VERSION,
        dataUrl,
        source,
        triedGitHubRepos: Array.from(triedGitHubRepos),
        expiresAt: Date.now() + (dataUrl ? HIT_TTL_MS : MISS_TTL_MS)
      }
      if (generation === this.cacheGeneration) {
        this.memoryCache.set(email, record)
        this.writeDiskCache(keyHash, record)
      }
      return { dataUrl, source }
    })()

    this.inflight.set(inflightKey, task)
    try {
      return await task
    } finally {
      if (this.inflight.get(inflightKey) === task) this.inflight.delete(inflightKey)
    }
  }

  async resolveMany(
    requests: AvatarLookupRequest[]
  ): Promise<Record<string, AvatarResolveResult>> {
    const unique = new Map<string, AvatarLookupRequest>()
    for (const r of requests) {
      const email = r.email?.trim().toLowerCase()
      if (!email) continue
      const prev = unique.get(email)
      if (!prev) {
        unique.set(email, { ...r, email })
      } else {
        const merged = Array.from(
          new Set([
            ...(prev.commitHashes ?? []),
            ...(prev.commitHash ? [prev.commitHash] : []),
            ...(r.commitHashes ?? []),
            ...(r.commitHash ? [r.commitHash] : [])
          ])
        ).slice(0, 8)
        unique.set(email, {
          ...prev,
          remoteUrl: prev.remoteUrl || r.remoteUrl,
          commitHashes: merged
        })
      }
    }

    const entries = await Promise.all(
      Array.from(unique.entries()).map(async ([email, req]) => {
        const resolved = await this.resolveSingle(req)
        return [email, resolved] as const
      })
    )

    const result: Record<string, AvatarResolveResult> = {}
    for (const [email, resolved] of entries) {
      result[email] = resolved
    }
    return result
  }
}
