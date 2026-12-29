export const REPO_ASSET_PROTOCOL = 'cleargit-asset'

const PROTOCOL_PREFIX_RE = /^[a-zA-Z][a-zA-Z\d+.-]*:/
const WINDOWS_DRIVE_RE = /^[a-zA-Z]:[\\/]/

export function isRemoteHttpUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl) return false
  const trimmed = rawUrl.trim()
  return /^https?:\/\//i.test(trimmed) || trimmed.startsWith('//')
}

export function extractThemeHashHint(rawUrl: string | undefined | null): 'dark' | 'light' | null {
  if (!rawUrl) return null
  const hashIdx = rawUrl.indexOf('#')
  if (hashIdx === -1) return null
  const hash = rawUrl.slice(hashIdx + 1).trim().toLowerCase()
  if (hash === 'gh-dark-mode-only') return 'dark'
  if (hash === 'gh-light-mode-only') return 'light'
  return null
}

/**
 * Strips `#hash` and `?query` from a URL/reference, returning `{ pathPart, hash }`.
 */
export function splitHrefParts(rawHref: string): { pathPart: string; hash: string } {
  const trimmed = rawHref.trim()
  const hashIdx = trimmed.indexOf('#')
  const hash = hashIdx >= 0 ? trimmed.slice(hashIdx + 1) : ''
  const withoutHash = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed
  const queryIdx = withoutHash.indexOf('?')
  const pathPart = queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash
  return { pathPart, hash }
}

/**
 * Resolves a repository-relative href (from a Markdown document at `baseFileRelPath`)
 * into a clean POSIX path inside the repository, or returns `null` if the href is external,
 * anchor-only, absolute filesystem path, escapes the repo root, or targets `.git/`.
 */
export function resolveRepoRelativePath(
  baseFileRelPath: string | undefined,
  rawHref: string | undefined | null
): string | null {
  if (!rawHref) return null
  const trimmed = rawHref.trim()
  if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) return null
  if (PROTOCOL_PREFIX_RE.test(trimmed) || WINDOWS_DRIVE_RE.test(trimmed)) return null

  const { pathPart } = splitHrefParts(trimmed)
  if (!pathPart) return null

  let decoded = pathPart
  try {
    decoded = decodeURIComponent(pathPart)
  } catch {
    // Keep raw path when percent-encoding is malformed
  }

  const normalized = decoded.replace(/\\/g, '/')
  if (normalized.includes('\0') || WINDOWS_DRIVE_RE.test(normalized)) return null

  const isRootRelative = normalized.startsWith('/')
  const baseSegments: string[] = []
  if (!isRootRelative && baseFileRelPath) {
    const cleanBase = baseFileRelPath.replace(/\\/g, '/').replace(/^\/+/, '')
    const parts = cleanBase.split('/').filter(Boolean)
    parts.pop() // drop current file name, keep parent dir
    baseSegments.push(...parts)
  }

  const stack = [...baseSegments]
  for (const seg of normalized.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (stack.length === 0) return null
      stack.pop()
      continue
    }
    if (seg.toLowerCase() === '.git') return null
    stack.push(seg)
  }

  if (stack.length === 0) return null
  return stack.join('/')
}

export function buildRepoAssetUrl(repoPath: string, relPath: string): string {
  const params = new URLSearchParams({
    repo: repoPath,
    path: relPath
  })
  return `${REPO_ASSET_PROTOCOL}://repo/?${params.toString()}`
}
