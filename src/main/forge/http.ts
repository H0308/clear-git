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

/** Maps a failed forge response to the `FORGE_*` error codes understood by `error-codes.ts` */
async function throwIfNotOk(
  res: Response,
  options: { providerLabel: string; hasToken?: boolean }
): Promise<void> {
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
    redirect?: 'follow' | 'error'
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
      redirect: options.redirect ?? 'follow',
      signal: controller.signal
    })

    await throwIfNotOk(res, options)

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

export async function listProtectedBranchNames(
  fetchPage: (page: number, perPage: number) => Promise<Array<{ name: string; protected?: boolean }>>
): Promise<string[]> {
  const names: string[] = []
  const perPage = 100
  for (let page = 1; ; page += 1) {
    const branches = await fetchPage(page, perPage)
    for (const branch of branches) {
      if (branch.protected === true) names.push(branch.name)
    }
    if (branches.length < perPage) return names
  }
}

/** CI logs can be large and slow to produce, so they get a longer timeout than API calls */
const FORGE_TEXT_TIMEOUT_MS = 45000

/** Statuses whose `Response` must not carry a body */
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304])

/**
 * One request through Electron's network stack (system proxy included) that stops at a redirect
 * and reports its target instead of following it. `net.fetch` cannot do this: in `manual` mode it
 * rejects with "Redirect was cancelled" and never exposes the Location.
 */
function requestStoppingAtRedirect(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal
): Promise<{ redirectUrl: string } | { response: Response }> {
  return new Promise((resolve, reject) => {
    let settled = false
    const settle = (fn: () => void): void => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', onAbort)
      fn()
    }
    const req = net.request({ url, redirect: 'manual' })
    const onAbort = (): void => {
      req.abort()
      settle(() => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
    }
    signal.addEventListener('abort', onAbort)
    for (const [key, value] of Object.entries(headers)) req.setHeader(key, value)

    // Not calling `req.followRedirect()` here cancels the redirect, which is what we want
    req.on('redirect', (_status, _method, redirectUrl) => {
      settle(() => resolve({ redirectUrl }))
      req.abort()
    })
    req.on('response', (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('error', (err: Error) => settle(() => reject(err)))
      res.on('end', () => {
        const responseHeaders = new Headers()
        for (const [key, value] of Object.entries(res.headers)) {
          for (const v of Array.isArray(value) ? value : [value]) responseHeaders.append(key, v)
        }
        const body = NULL_BODY_STATUSES.has(res.statusCode) ? null : Buffer.concat(chunks)
        settle(() =>
          resolve({
            response: new Response(body, { status: res.statusCode, headers: responseHeaders })
          })
        )
      })
    })
    req.on('error', (err) => settle(() => reject(err)))
    req.end()
  })
}

/**
 * Downloads a plain-text resource (CI job logs). Redirects are followed by hand without the auth
 * headers: GitHub answers log requests with a 302 to a pre-signed blob URL that rejects a token.
 */
export async function forgeFetchText(
  url: string,
  options: { providerLabel: string; headers?: Record<string, string>; hasToken?: boolean }
): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FORGE_TEXT_TIMEOUT_MS)
  const baseHeaders = { 'User-Agent': 'ClearGit/0.1', 'Cache-Control': 'no-cache' }

  try {
    const first = await requestStoppingAtRedirect(
      url,
      { ...baseHeaders, ...options.headers },
      controller.signal
    )
    const res =
      'response' in first
        ? first.response
        : await net.fetch(new URL(first.redirectUrl, url).toString(), {
            headers: baseHeaders,
            redirect: 'follow',
            signal: controller.signal
          })
    await throwIfNotOk(res, options)
    return await res.text()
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

/** Longest log kept for display; longer logs keep their tail, where failures usually are */
const CI_LOG_MAX_CHARS = 2_000_000

/**
 * Normalizes a raw CI log for display: strips ANSI escapes, GitLab collapsible-section markers and
 * GitHub's per-line timestamps, and resolves carriage-return progress lines to their final state.
 */
export function cleanCiLog(raw: string): { text: string; truncated: boolean } {
  const truncated = raw.length > CI_LOG_MAX_CHARS
  let text = truncated ? raw.slice(raw.length - CI_LOG_MAX_CHARS) : raw
  if (truncated) text = text.slice(text.indexOf('\n') + 1)
  text = text
    .replace(/section_(?:start|end):\d+:[^\r\n]*\r?/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '')
  const lines = text.split(/\r?\n/).map((line) => {
    const cr = line.lastIndexOf('\r')
    const visible = cr >= 0 ? line.slice(cr + 1) : line
    return visible.replace(/^\uFEFF?\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z /, '')
  })
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return { text: lines.join('\n'), truncated }
}
