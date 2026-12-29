export type NetworkProxyMode = 'system' | 'manual' | 'direct'

export type NetworkProxyProtocol = 'http' | 'https' | 'socks5'

export interface NetworkProxyConfig {
  mode: NetworkProxyMode
  protocol: NetworkProxyProtocol
  host: string
  port: number | null
  bypassList: string
  useAuth: boolean
  username: string
  applyToGit: boolean
  applyToAcp: boolean
}

export const DEFAULT_NETWORK_PROXY_BYPASS = 'localhost, 127.0.0.1, ::1'

export const DEFAULT_NETWORK_PROXY: NetworkProxyConfig = {
  mode: 'system',
  protocol: 'http',
  host: '',
  port: null,
  bypassList: DEFAULT_NETWORK_PROXY_BYPASS,
  useAuth: false,
  username: '',
  applyToGit: true,
  applyToAcp: true
}

export interface NetworkProxySecretStatus {
  encryptionAvailable: boolean
  weakEncryption: boolean
  hasPassword: boolean
}

export interface NetworkProxySaveInput {
  config: NetworkProxyConfig
  /** undefined = keep stored password; '' = clear stored password; non-empty = replace */
  password?: string
}

export interface NetworkProxySaveResult {
  settings: NetworkProxyConfig
  secretStatus: NetworkProxySecretStatus
}

export interface NetworkProxyTestRequest {
  config: NetworkProxyConfig
  /** undefined = use stored password if any; '' = no password; non-empty = override for test */
  password?: string
  targetUrl: string
}

export interface NetworkProxyTestResult {
  ok: boolean
  statusCode?: number
  latencyMs: number
  resolvedProxy?: string
  error?: string
}

export interface NetworkSystemProxyStatus {
  targetUrl: string
  raw: string
  summary: string
  isDirect: boolean
}

export interface ParsedProxyUrl {
  protocol?: NetworkProxyProtocol
  host: string
  port: number | null
  username?: string
  password?: string
}

/**
 * Parses a pasted proxy string such as `http://127.0.0.1:7897`, `https://proxy.corp:8443`,
 * `socks5://user:pass@127.0.0.1:1080`, or `127.0.0.1:7897`.
 */
export function parseProxyUrlInput(raw: string): ParsedProxyUrl | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
  const candidate = hasScheme ? trimmed : `http://${trimmed}`
  try {
    const parsed = new URL(candidate)
    if (!parsed.hostname) return null
    const rawScheme = parsed.protocol.replace(/:$/, '').toLowerCase()
    let protocol: NetworkProxyProtocol | undefined
    if (hasScheme) {
      if (rawScheme === 'http') protocol = 'http'
      else if (rawScheme === 'https') protocol = 'https'
      else if (rawScheme === 'socks5' || rawScheme === 'socks5h' || rawScheme === 'socks') {
        protocol = 'socks5'
      } else {
        return null
      }
    }
    const portNum = parsed.port ? Number(parsed.port) : null
    if (portNum !== null && (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535)) {
      return null
    }
    return {
      protocol,
      host: parsed.hostname.replace(/^\[|\]$/g, ''),
      port: portNum,
      username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
      password: parsed.password ? decodeURIComponent(parsed.password) : undefined
    }
  } catch {
    return null
  }
}

/** Splits a user-edited bypass list (comma, semicolon, or newline separated) into clean entries. */
export function splitProxyBypassList(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\r\n,;]+/)
        .map((item) => item.trim())
        .filter(Boolean)
    )
  )
}

export function sanitizeNetworkProxyConfig(
  input: Partial<NetworkProxyConfig> | undefined
): NetworkProxyConfig {
  const mode: NetworkProxyMode =
    input?.mode === 'manual' || input?.mode === 'direct' || input?.mode === 'system'
      ? input.mode
      : DEFAULT_NETWORK_PROXY.mode
  const protocol: NetworkProxyProtocol =
    input?.protocol === 'https' || input?.protocol === 'socks5' || input?.protocol === 'http'
      ? input.protocol
      : DEFAULT_NETWORK_PROXY.protocol
  const rawPort = input?.port
  const port =
    typeof rawPort === 'number' && Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535
      ? rawPort
      : null
  return {
    mode,
    protocol,
    host: typeof input?.host === 'string' ? input.host.trim() : '',
    port,
    bypassList:
      typeof input?.bypassList === 'string' ? input.bypassList : DEFAULT_NETWORK_PROXY.bypassList,
    useAuth: Boolean(input?.useAuth),
    username: typeof input?.username === 'string' ? input.username.trim() : '',
    applyToGit: input?.applyToGit !== undefined ? Boolean(input.applyToGit) : true,
    applyToAcp: input?.applyToAcp !== undefined ? Boolean(input.applyToAcp) : true
  }
}
