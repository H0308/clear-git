import { app, net, session, type AuthInfo, type ProxyConfig } from 'electron'
import { autoUpdater } from 'electron-updater'
import {
  DEFAULT_NETWORK_PROXY,
  sanitizeNetworkProxyConfig,
  splitProxyBypassList,
  type NetworkProxyConfig,
  type NetworkProxySaveInput,
  type NetworkProxySaveResult,
  type NetworkProxySecretStatus,
  type NetworkProxyTestRequest,
  type NetworkProxyTestResult,
  type NetworkSystemProxyStatus
} from '@shared/network-types'
import type { SettingsStore } from '../store/settings'
import { NetworkProxySecretStore } from './secrets'

const TEST_SESSION_PARTITION = 'cleargit-proxy-test'
const SYSTEM_PROBE_PARTITION = 'cleargit-system-proxy-probe'
const DEFAULT_PROBE_URL = 'https://api.github.com'
const TEST_TIMEOUT_MS = 10_000
const AUTH_RETRY_WINDOW_MS = 15_000
const MAX_AUTH_ATTEMPTS_IN_WINDOW = 2

const PROXY_ENV_KEYS = [
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'all_proxy',
  'no_proxy'
] as const

export interface GitProxyInjection {
  /** Overrides merged into child process env; `undefined` deletes an inherited variable. */
  env: Record<string, string | undefined>
  /** Extra `git -c` config pairs applied via GIT_CONFIG_COUNT (high priority). */
  gitConfig: Array<[string, string]>
  /** Secret fragments to scrub from git logs and error messages. */
  secretsToRedact: string[]
}

export interface AcpProxyInjection {
  env: Record<string, string>
  secretsToRedact: string[]
}

interface ActiveProxyCredentials {
  host: string
  port: number
  username: string
  password: string
}

/**
 * Shared fetch implementation routed through Electron's network stack (respecting the configured
 * proxy and OS proxy rules), falling back to Node's global fetch outside Electron runtime.
 */
export function networkFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  if (typeof net?.fetch === 'function') {
    return net.fetch(input as Parameters<typeof net.fetch>[0], init as Parameters<typeof net.fetch>[1])
  }
  return fetch(input, init)
}

function formatHostForAuthority(host: string): string {
  const clean = host.trim().replace(/^\[|\]$/g, '')
  return clean.includes(':') ? `[${clean}]` : clean
}

function normalizeHostForCompare(host: string): string {
  return host.trim().replace(/^\[|\]$/g, '').toLowerCase()
}

function buildElectronProxyConfig(config: NetworkProxyConfig): ProxyConfig {
  if (config.mode === 'direct') {
    return { mode: 'direct' }
  }
  if (config.mode === 'manual' && config.host && config.port) {
    const authority = `${formatHostForAuthority(config.host)}:${config.port}`
    let proxyRules: string
    if (config.protocol === 'socks5') {
      proxyRules = `socks5://${authority}`
    } else if (config.protocol === 'https') {
      proxyRules = `https://${authority}`
    } else {
      proxyRules = `http=${authority};https=${authority}`
    }
    const bypass = splitProxyBypassList(config.bypassList)
    return {
      mode: 'fixed_servers',
      proxyRules,
      proxyBypassRules: bypass.length > 0 ? bypass.join(',') : undefined
    }
  }
  return { mode: 'system' }
}

/**
 * Builds a proxy URL suitable for curl / git / CLI tools.
 * Uses `socks5h://` for SOCKS5 so DNS resolution also goes through the proxy.
 */
function buildCliProxyUrl(
  config: NetworkProxyConfig,
  password: string | null
): { url: string; secretsToRedact: string[] } | null {
  if (!config.host || !config.port) return null
  const scheme =
    config.protocol === 'socks5'
      ? 'socks5h'
      : config.protocol === 'https'
        ? 'https'
        : 'http'
  const authority = `${formatHostForAuthority(config.host)}:${config.port}`
  const secretsToRedact: string[] = []
  let userinfo = ''
  if (config.useAuth && config.username) {
    const encUser = encodeURIComponent(config.username)
    const rawPass = password ?? ''
    const encPass = encodeURIComponent(rawPass)
    userinfo = rawPass ? `${encUser}:${encPass}@` : `${encUser}@`
    if (rawPass) {
      secretsToRedact.push(rawPass)
      if (encPass !== rawPass) secretsToRedact.push(encPass)
    }
  }
  return {
    url: `${scheme}://${userinfo}${authority}`,
    secretsToRedact
  }
}

/**
 * Parses Electron `session.resolveProxy(url)` output (PAC format like
 * `PROXY 127.0.0.1:7897; DIRECT`, `HTTPS proxy.corp:8443`, `SOCKS5 127.0.0.1:1080`, `DIRECT`).
 */
export function parseResolvedProxyString(raw: string): {
  isDirect: boolean
  cliUrl: string | null
  summary: string
} {
  const entries = raw
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)

  for (const entry of entries) {
    const upper = entry.toUpperCase()
    if (upper === 'DIRECT') {
      return { isDirect: true, cliUrl: null, summary: 'DIRECT' }
    }
    const match = /^(PROXY|HTTP|HTTPS|SOCKS5|SOCKS4|SOCKS)\s+(.+)$/i.exec(entry)
    if (!match) continue
    const kind = match[1].toUpperCase()
    const target = match[2].trim()
    if (!target) continue
    if (kind === 'SOCKS5' || kind === 'SOCKS') {
      return { isDirect: false, cliUrl: `socks5h://${target}`, summary: `socks5://${target}` }
    }
    if (kind === 'SOCKS4') {
      return { isDirect: false, cliUrl: `socks4a://${target}`, summary: `socks4://${target}` }
    }
    if (kind === 'HTTPS') {
      return { isDirect: false, cliUrl: `https://${target}`, summary: `https://${target}` }
    }
    return { isDirect: false, cliUrl: `http://${target}`, summary: `http://${target}` }
  }

  return { isDirect: true, cliUrl: null, summary: raw.trim() || 'DIRECT' }
}

function mergeNoProxy(existing: string | undefined, extraHosts: string[]): string {
  const items = new Set<string>()
  if (existing) {
    for (const part of splitProxyBypassList(existing)) items.add(part)
  }
  for (const host of extraHosts) {
    const clean = host.trim()
    if (clean) items.add(clean)
  }
  return Array.from(items).join(',')
}

function getEnvCaseInsensitive(env: NodeJS.ProcessEnv, key: string): string | undefined {
  if (env[key]) return env[key]
  const upper = key.toUpperCase()
  const lower = key.toLowerCase()
  if (env[upper]) return env[upper]
  if (env[lower]) return env[lower]
  const found = Object.keys(env).find((name) => name.toUpperCase() === upper)
  return found ? env[found] : undefined
}

function extractHttpUrls(urls: string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of urls) {
    const trimmed = raw.trim()
    if (!/^https?:\/\//i.test(trimmed)) continue
    try {
      const parsed = new URL(trimmed)
      if (!seen.has(parsed.href)) {
        seen.add(parsed.href)
        out.push(parsed.href)
      }
    } catch {
      // Ignore malformed URLs
    }
  }
  return out
}

export class NetworkProxyService {
  private readonly authAttempts = new Map<string, { count: number; lastAt: number }>()
  private testAuthOverride: ActiveProxyCredentials | null = null
  private testAuthAttempts = 0
  private loginRegistered = false

  constructor(
    private readonly settingsStore: SettingsStore,
    private readonly secretStore: NetworkProxySecretStore
  ) {}

  getConfig(): NetworkProxyConfig {
    return sanitizeNetworkProxyConfig(this.settingsStore.get().networkProxy ?? DEFAULT_NETWORK_PROXY)
  }

  getSecretStatus(): NetworkProxySecretStatus {
    return this.secretStore.getStatus()
  }

  private getActiveCredentials(): ActiveProxyCredentials | null {
    const config = this.getConfig()
    if (config.mode !== 'manual' || !config.useAuth || !config.host || !config.port || !config.username) {
      return null
    }
    const password = this.secretStore.getPassword() ?? ''
    return {
      host: normalizeHostForCompare(config.host),
      port: config.port,
      username: config.username,
      password
    }
  }

  private handleProxyAuth(
    authInfo: AuthInfo,
    callback: (username?: string, password?: string) => void
  ): boolean {
    if (!authInfo.isProxy) return false

    const authHost = normalizeHostForCompare(authInfo.host || '')
    const authPort = authInfo.port

    // First check if an isolated proxy test is running against this exact proxy host/port.
    if (
      this.testAuthOverride &&
      this.testAuthOverride.host === authHost &&
      this.testAuthOverride.port === authPort
    ) {
      this.testAuthAttempts += 1
      if (this.testAuthAttempts > MAX_AUTH_ATTEMPTS_IN_WINDOW) {
        callback()
        return true
      }
      callback(this.testAuthOverride.username, this.testAuthOverride.password)
      return true
    }

    const active = this.getActiveCredentials()
    if (!active || active.host !== authHost || active.port !== authPort) {
      return false
    }

    const key = `${authHost}:${authPort}`
    const now = Date.now()
    const record = this.authAttempts.get(key)
    const count = record && now - record.lastAt < AUTH_RETRY_WINDOW_MS ? record.count + 1 : 1
    this.authAttempts.set(key, { count, lastAt: now })
    if (count > MAX_AUTH_ATTEMPTS_IN_WINDOW) {
      callback()
      return true
    }
    callback(active.username, active.password)
    return true
  }

  /** Registers Electron proxy auth hooks and applies the persisted proxy to all Electron sessions. */
  async initialize(): Promise<void> {
    if (!this.loginRegistered) {
      this.loginRegistered = true
      app.on('login', (event, _webContents, _details, authInfo, callback) => {
        if (!authInfo.isProxy) return
        event.preventDefault()
        if (!this.handleProxyAuth(authInfo, callback)) {
          callback()
        }
      })
      autoUpdater.on('login', (authInfo, callback) => {
        const respond = callback as (username?: string, password?: string) => void
        if (!this.handleProxyAuth(authInfo, respond)) {
          respond()
        }
      })
    }
    await this.applyToElectronSessions()
  }

  async applyToElectronSessions(): Promise<void> {
    this.authAttempts.clear()
    const proxyConfig = buildElectronProxyConfig(this.getConfig())
    const targets = [session.defaultSession]
    try {
      const updaterSession = autoUpdater.netSession
      if (updaterSession && updaterSession !== session.defaultSession) {
        targets.push(updaterSession)
      }
    } catch {
      // autoUpdater.netSession may be unavailable in non-standard test contexts
    }

    await Promise.all(
      targets.map(async (target) => {
        await target.setProxy(proxyConfig)
        try {
          await target.closeAllConnections()
        } catch {
          // Ignore connection cleanup errors
        }
      })
    )
  }

  async saveConfig(input: NetworkProxySaveInput): Promise<NetworkProxySaveResult> {
    const clean = sanitizeNetworkProxyConfig(input.config)
    if (clean.mode === 'manual') {
      if (!clean.host) {
        throw new Error('PROXY_ERROR:INVALID_HOST')
      }
      if (!clean.port) {
        throw new Error('PROXY_ERROR:INVALID_PORT')
      }
    }

    if (input.password !== undefined) {
      this.secretStore.setPassword(input.password)
    }

    this.settingsStore.update({ networkProxy: clean })
    await this.applyToElectronSessions()
    return {
      settings: clean,
      secretStatus: this.secretStore.getStatus()
    }
  }

  async resolveSystemProxyStatus(targetUrl = DEFAULT_PROBE_URL): Promise<NetworkSystemProxyStatus> {
    let validUrl = DEFAULT_PROBE_URL
    try {
      const parsed = new URL(targetUrl.trim() || DEFAULT_PROBE_URL)
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        validUrl = parsed.href
      }
    } catch {
      validUrl = DEFAULT_PROBE_URL
    }

    const probeSession = session.fromPartition(SYSTEM_PROBE_PARTITION, { cache: false })
    await probeSession.setProxy({ mode: 'system' })
    const raw = await probeSession.resolveProxy(validUrl)
    const parsed = parseResolvedProxyString(raw)
    return {
      targetUrl: validUrl,
      raw,
      summary: parsed.summary,
      isDirect: parsed.isDirect
    }
  }

  async testProxy(request: NetworkProxyTestRequest): Promise<NetworkProxyTestResult> {
    const clean = sanitizeNetworkProxyConfig(request.config)
    let targetUrl: string
    try {
      const parsed = new URL((request.targetUrl || DEFAULT_PROBE_URL).trim())
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('Only HTTP/HTTPS URLs are supported')
      }
      targetUrl = parsed.href
    } catch {
      return {
        ok: false,
        latencyMs: 0,
        error: 'Invalid test URL'
      }
    }

    if (clean.mode === 'manual' && (!clean.host || !clean.port)) {
      return {
        ok: false,
        latencyMs: 0,
        error: !clean.host ? 'Proxy host is required' : 'Proxy port must be between 1 and 65535'
      }
    }

    const testSession = session.fromPartition(TEST_SESSION_PARTITION, { cache: false })
    const proxyConfig = buildElectronProxyConfig(clean)
    const effectivePassword =
      request.password !== undefined ? request.password : (this.secretStore.getPassword() ?? '')

    const startedAt = Date.now()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), TEST_TIMEOUT_MS)

    try {
      await testSession.setProxy(proxyConfig)
      try {
        await testSession.closeAllConnections()
      } catch {
        // Ignore cleanup errors
      }

      if (clean.mode === 'manual' && clean.useAuth && clean.host && clean.port && clean.username) {
        this.testAuthAttempts = 0
        this.testAuthOverride = {
          host: normalizeHostForCompare(clean.host),
          port: clean.port,
          username: clean.username,
          password: effectivePassword
        }
      } else {
        this.testAuthOverride = null
      }

      const resolvedRaw = await testSession.resolveProxy(targetUrl)
      const resolved = parseResolvedProxyString(resolvedRaw)

      const res = await testSession.fetch(targetUrl, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': `ClearGit/${app.getVersion()}`,
          'Cache-Control': 'no-cache, no-store, max-age=0'
        }
      })
      // Cancel response body promptly; we only care that the connection & TLS/proxy handshake succeeded.
      try {
        await res.body?.cancel()
      } catch {
        // Ignore stream cancellation error
      }
      const latencyMs = Date.now() - startedAt
      if (res.status === 407) {
        return {
          ok: false,
          statusCode: 407,
          latencyMs,
          resolvedProxy: resolved.summary,
          error: 'Proxy authentication required (HTTP 407)'
        }
      }
      return {
        ok: true,
        statusCode: res.status,
        latencyMs,
        resolvedProxy: resolved.summary
      }
    } catch (err) {
      const latencyMs = Date.now() - startedAt
      const rawMsg =
        err instanceof Error && err.name === 'AbortError'
          ? 'Connection timed out'
          : err instanceof Error
            ? err.message
            : String(err)
      return {
        ok: false,
        latencyMs,
        error: rawMsg
      }
    } finally {
      clearTimeout(timer)
      this.testAuthOverride = null
      this.testAuthAttempts = 0
      try {
        await testSession.closeAllConnections()
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  /**
   * Builds per-command proxy overrides for Git CLI network operations without touching ~/.gitconfig.
   *
   * - `manual`: high-priority `http.proxy` via GIT_CONFIG_COUNT + NO_PROXY
   * - `direct`: clears proxy env vars + high-priority empty `http.proxy` via GIT_CONFIG_COUNT
   * - `system`: low-priority automatic bridge via HTTP_PROXY / HTTPS_PROXY env vars so user
   *   `.gitconfig` proxy rules keep higher precedence while unconfigured users work out of the box
   */
  async resolveGitProxyEnv(remoteUrls: string[]): Promise<GitProxyInjection | null> {
    const config = this.getConfig()
    if (!config.applyToGit) return null

    if (config.mode === 'direct') {
      const env: Record<string, string | undefined> = {}
      for (const key of PROXY_ENV_KEYS) env[key] = undefined
      return {
        env,
        gitConfig: [['http.proxy', '']],
        secretsToRedact: []
      }
    }

    if (config.mode === 'manual') {
      const built = buildCliProxyUrl(config, this.secretStore.getPassword())
      if (!built) return null
      const bypass = splitProxyBypassList(config.bypassList)
      const env: Record<string, string | undefined> = {}
      if (bypass.length > 0) {
        const joined = bypass.join(',')
        env.NO_PROXY = joined
        env.no_proxy = joined
      }
      return {
        env,
        gitConfig: [['http.proxy', built.url]],
        secretsToRedact: built.secretsToRedact
      }
    }

    // System mode: low-priority automatic bridge for HTTP(S) remotes.
    const httpUrls = extractHttpUrls(remoteUrls)
    if (httpUrls.length === 0) return null

    const directHosts: string[] = []
    let detectedHttpProxy: string | null = null
    let detectedHttpsProxy: string | null = null

    for (const url of httpUrls) {
      try {
        const raw = await session.defaultSession.resolveProxy(url)
        const parsed = parseResolvedProxyString(raw)
        if (parsed.isDirect || !parsed.cliUrl) {
          const host = new URL(url).hostname
          if (host) directHosts.push(host)
          continue
        }
        if (url.startsWith('https://')) {
          detectedHttpsProxy ??= parsed.cliUrl
        } else {
          detectedHttpProxy ??= parsed.cliUrl
        }
      } catch {
        // Ignore single-URL probe failure
      }
    }

    if (!detectedHttpProxy && !detectedHttpsProxy) return null

    const env: Record<string, string | undefined> = {}
    const primary = detectedHttpsProxy ?? detectedHttpProxy!
    env.HTTP_PROXY = detectedHttpProxy ?? primary
    env.http_proxy = env.HTTP_PROXY
    env.HTTPS_PROXY = detectedHttpsProxy ?? primary
    env.https_proxy = env.HTTPS_PROXY

    if (directHosts.length > 0) {
      const merged = mergeNoProxy(getEnvCaseInsensitive(process.env, 'NO_PROXY'), directHosts)
      env.NO_PROXY = merged
      env.no_proxy = merged
    }

    return {
      env,
      gitConfig: [],
      secretsToRedact: []
    }
  }

  /**
   * Builds proxy environment variables for local ACP Agent child processes.
   * User-specified ACP custom env overrides still take highest precedence in spawn.ts.
   */
  async resolveAcpProxyEnv(): Promise<AcpProxyInjection> {
    const config = this.getConfig()
    if (!config.applyToAcp || config.mode === 'direct') {
      return { env: {}, secretsToRedact: [] }
    }

    if (config.mode === 'manual') {
      const built = buildCliProxyUrl(config, this.secretStore.getPassword())
      if (!built) return { env: {}, secretsToRedact: [] }
      const bypass = splitProxyBypassList(config.bypassList).join(',')
      const env: Record<string, string> = {
        HTTP_PROXY: built.url,
        HTTPS_PROXY: built.url,
        ALL_PROXY: built.url,
        http_proxy: built.url,
        https_proxy: built.url,
        all_proxy: built.url
      }
      if (bypass) {
        env.NO_PROXY = bypass
        env.no_proxy = bypass
      }
      return { env, secretsToRedact: built.secretsToRedact }
    }

    // System mode: prefer existing process env proxy variables, otherwise bridge from OS proxy.
    const env: Record<string, string> = {}
    for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY'] as const) {
      const value = getEnvCaseInsensitive(process.env, key)
      if (value) {
        env[key] = value
        env[key.toLowerCase()] = value
      }
    }
    if (env.HTTP_PROXY || env.HTTPS_PROXY || env.ALL_PROXY) {
      return { env, secretsToRedact: [] }
    }

    try {
      const raw = await session.defaultSession.resolveProxy(DEFAULT_PROBE_URL)
      const parsed = parseResolvedProxyString(raw)
      if (!parsed.isDirect && parsed.cliUrl) {
        env.HTTP_PROXY = parsed.cliUrl
        env.HTTPS_PROXY = parsed.cliUrl
        env.http_proxy = parsed.cliUrl
        env.https_proxy = parsed.cliUrl
        if (parsed.cliUrl.startsWith('socks')) {
          env.ALL_PROXY = parsed.cliUrl
          env.all_proxy = parsed.cliUrl
        }
        const noProxy = mergeNoProxy(getEnvCaseInsensitive(process.env, 'NO_PROXY'), [
          'localhost',
          '127.0.0.1',
          '::1'
        ])
        env.NO_PROXY = noProxy
        env.no_proxy = noProxy
      }
    } catch {
      // Ignore system proxy probe failure
    }
    return { env, secretsToRedact: [] }
  }
}
