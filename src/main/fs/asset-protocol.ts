import { existsSync, realpathSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { protocol } from 'electron'
import { REPO_ASSET_PROTOCOL } from '@shared/repo-asset'
import { getImageMime, isImageFile } from '../git/parsers/diff'
import { resolveSafeRepoPath } from './path-guard'

const MAX_ASSET_BYTES = 15 * 1024 * 1024 // 15 MB

function normalizeRepoKey(repoPath: string): string {
  const resolved = resolve(repoPath)
  const real = existsSync(resolved) ? realpathSync(resolved) : resolved
  return process.platform === 'win32' ? real.toLowerCase() : real
}

function emptyResponse(status: number): Response {
  return new Response(null, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  })
}

/**
 * Must be called before `app.whenReady()`.
 * Registers the read-only local repository image scheme without bypassing CSP.
 */
export function registerRepoAssetScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: REPO_ASSET_PROTOCOL,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: false,
        corsEnabled: false,
        bypassCSP: false
      }
    }
  ])
}

/**
 * Registers the `cleargit-asset://` read-only image handler.
 * Enforces:
 * 1. GET / HEAD only
 * 2. Repository must belong to the active/open repository allowlist
 * 3. Path containment via `resolveSafeRepoPath` (blocks `..`, `.git/`, symlink escapes)
 * 4. Image extension allowlist & size limit
 * 5. Hardened response headers (`nosniff`, sandboxed CSP for SVG) and ETag revalidation
 */
export function registerRepoAssetProtocol(getAllowedRepos: () => string[]): void {
  protocol.handle(REPO_ASSET_PROTOCOL, async (request) => {
    const method = request.method.toUpperCase()
    if (method !== 'GET' && method !== 'HEAD') {
      return emptyResponse(405)
    }

    let parsed: URL
    try {
      parsed = new URL(request.url)
    } catch {
      return emptyResponse(400)
    }

    if (parsed.hostname !== 'repo') {
      return emptyResponse(404)
    }

    const repoParam = parsed.searchParams.get('repo')?.trim()
    const relParam = parsed.searchParams.get('path')?.trim()
    if (!repoParam || !relParam) {
      return emptyResponse(400)
    }

    const allowedKeys = new Set<string>()
    for (const candidate of getAllowedRepos()) {
      if (!candidate) continue
      try {
        allowedKeys.add(normalizeRepoKey(candidate))
      } catch {
        // Ignore inaccessible paths in settings
      }
    }

    let requestedRepoKey: string
    try {
      requestedRepoKey = normalizeRepoKey(repoParam)
    } catch {
      return emptyResponse(403)
    }
    if (!allowedKeys.has(requestedRepoKey)) {
      return emptyResponse(403)
    }

    let absPath: string
    try {
      absPath = resolveSafeRepoPath(repoParam, relParam, {
        allowRoot: false,
        allowGitDir: false,
        followFinalSymlink: true
      })
    } catch {
      return emptyResponse(403)
    }

    if (!isImageFile(absPath)) {
      return emptyResponse(403)
    }

    let info
    try {
      info = await stat(absPath)
    } catch {
      return emptyResponse(404)
    }

    if (!info.isFile()) {
      return emptyResponse(404)
    }
    if (info.size > MAX_ASSET_BYTES) {
      return emptyResponse(413)
    }

    const mime = getImageMime(absPath)
    const etag = `"${Math.trunc(info.mtimeMs)}-${info.size}"`
    const headers: Record<string, string> = {
      'Content-Type': mime,
      'Content-Length': String(info.size),
      ETag: etag,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox"
    }

    if (request.headers.get('if-none-match') === etag) {
      return new Response(null, { status: 304, headers })
    }

    if (method === 'HEAD') {
      return new Response(null, { status: 200, headers })
    }

    try {
      const data = await readFile(absPath)
      return new Response(new Uint8Array(data), { status: 200, headers })
    } catch {
      return emptyResponse(404)
    }
  })
}
