const MASK = '[REDACTED]'

/** Whole-token secrets with a recognizable shape */
const TOKEN_PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{30,}\b/g,
  /\bglpat-[A-Za-z0-9_-]{20,}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g
]

/** `name = value` / `"name": "value"` where the name looks secret; only the value is masked */
const ASSIGNMENT_PATTERN =
  /((?:api[_-]?key|secret|token|passw(?:or)?d|pwd|access[_-]?key|private[_-]?key|client[_-]?secret)[A-Za-z0-9_-]*["']?\s*[:=]\s*["']?)([^\s"'`,;]{6,})/gi

const BEARER_PATTERN = /(\b(?:Bearer|Basic)\s+)[A-Za-z0-9._~+/=-]{16,}/g
const URL_CREDENTIALS = /(\b(?:https?|socks5h?|socks4a?):\/\/)[^\s/@'"<>]+@/gi

export function redactSecrets(text: string): string {
  let out = text
  for (const pattern of TOKEN_PATTERNS) out = out.replace(pattern, MASK)
  out = out.replace(BEARER_PATTERN, `$1${MASK}`)
  out = out.replace(ASSIGNMENT_PATTERN, `$1${MASK}`)
  out = out.replace(URL_CREDENTIALS, `$1${MASK}@`)
  return out
}

/** `.env`, `.env.local`, `prod.env`... every value in these files is treated as a secret */
export function isEnvFile(path: string): boolean {
  const name = path.split(/[\\/]/).pop() ?? path
  return /^\.env(\..+)?$/i.test(name) || /\.env$/i.test(name)
}

export function redactEnvText(text: string): string {
  return text.replace(
    /^(\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_.-]*\s*=\s*)(.+)$/gm,
    `$1${MASK}`
  )
}

/** Masks every `KEY=value` on added/removed/context lines of a diff for an env file */
export function redactEnvDiff(diff: string): string {
  return diff.replace(
    /^([+\- ]\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_.-]*\s*=\s*)(.+)$/gm,
    `$1${MASK}`
  )
}
