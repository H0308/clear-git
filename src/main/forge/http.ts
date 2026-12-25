import { net } from 'electron'

const FORGE_TIMEOUT_MS = 12000

export interface ParsedRemoteUrl {
  host: string
  fullPath: string
  owner: string
  repo: string
}

/**
 * Parses HTTPS, HTTP, SCP-style SSH (`git@host:owner/repo.git`), and `ssh://` Git remote URLs.
 * Supports nested GitLab subgroups (`group/subgroup/repo`).
 */
export function parseGitRemoteUrl(remoteUrl: string): ParsedRemoteUrl | null {
  const trimmed = remoteUrl.trim()
  if (!trimmed) return null

  let host = ''
  let pathPart = ''

  if (/^https?:\/\//i.test(trimmed) || /^ssh:\/\//i.test(trimmed)) {
    try {
      const u = new URL(trimmed)
      host = u.hostname.toLowerCase()
      pathPart = u.pathname.replace(/^\/+/, '')
    } catch {
      return null
    }
  } else {
    // SCP-like syntax: git@github.com:owner/repo.git
    const scp = trimmed.match(/^(?:[^@]+@)?([^:/\s]+):(.+)$/)
    if (!scp) return null
    host = scp[1].toLowerCase()
    pathPart = scp[2].replace(/^\/+/, '')
  }

  pathPart = pathPart.replace(/\/+$/, '').replace(/\.git$/i, '')
  const segments = pathPart.split('/').filter(Boolean)
  if (!host || segments.length < 2) return null

  const repo = segments[segments.length - 1]
  const owner = segments.slice(0, -1).join('/')
  return {
    host,
    fullPath: `${owner}/${repo}`,
    owner,
    repo
  }
}

export async function forgeFetchJson<T>(
  url: string,
  options: {
    providerLabel: string
    method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
    headers?: Record<string, string>
    body?: unknown
    hasToken?: boolean
    requireAuthHint?: boolean
  }
): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FORGE_TIMEOUT_MS)

  try {
    const fetchImpl = typeof net?.fetch === 'function' ? net.fetch.bind(net) : fetch
    const method = options.method ?? 'GET'
    const headers: Record<string, string> = {
      'User-Agent': 'ClearGit/0.1',
      Accept: 'application/json',
      ...(method === 'GET'
        ? { 'Cache-Control': 'no-cache, no-store, max-age=0', Pragma: 'no-cache' }
        : {}),
      ...options.headers
    }
    let bodyStr: string | undefined
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json'
      bodyStr = JSON.stringify(options.body)
    }

    const res = await fetchImpl(url, {
      method,
      headers,
      body: bodyStr,
      redirect: 'follow',
      signal: controller.signal
    })

    if (res.status === 401) {
      throw new Error(`FORGE_AUTH_REQUIRED:${options.providerLabel}`)
    }
    if (res.status === 429) {
      throw new Error(`FORGE_RATE_LIMIT:${options.providerLabel}`)
    }
    if (res.status === 403) {
      let errMsg = ''
      try {
        const errJson = (await res.json()) as { message?: string; error?: string }
        errMsg = errJson.message || errJson.error || ''
      } catch {
        // ignore non-json error body
      }
      const remaining = res.headers.get('x-ratelimit-remaining')
      if (remaining === '0' || /rate\s*limit/i.test(errMsg)) {
        throw new Error(`FORGE_RATE_LIMIT:${options.providerLabel}`)
      }
      throw new Error(`FORGE_FORBIDDEN:${options.providerLabel}:${errMsg || 'HTTP 403'}`)
    }
    if (res.status === 404) {
      if (!options.hasToken) {
        throw new Error(`FORGE_AUTH_REQUIRED:${options.providerLabel}`)
      }
      throw new Error(`FORGE_NOT_FOUND:${options.providerLabel}`)
    }
    if (!res.ok) {
      let detail = `HTTP ${res.status}`
      try {
        const errJson = (await res.json()) as { message?: string; error?: string }
        if (errJson.message) detail = `${detail}: ${errJson.message}`
        else if (errJson.error) detail = `${detail}: ${errJson.error}`
      } catch {
        // ignore non-json error body
      }
      throw new Error(`FORGE_API_ERROR:${options.providerLabel}:${detail}`)
    }

    if (res.status === 204) {
      return undefined as T
    }
    const text = await res.text()
    if (!text.trim()) {
      return undefined as T
    }
    return JSON.parse(text) as T
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('FORGE_')) {
      throw err
    }
    const msg =
      err instanceof Error && err.name === 'AbortError'
        ? '请求超时'
        : err instanceof Error
          ? err.message
          : String(err)
    throw new Error(`FORGE_NETWORK_ERROR:${options.providerLabel}:${msg}`)
  } finally {
    clearTimeout(timer)
  }
}
