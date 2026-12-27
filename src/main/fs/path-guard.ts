import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'

export interface SafePathOptions {
  allowRoot?: boolean
  allowGitDir?: boolean
  /** When true (default), reject symlinks whose target escapes the repository root. Set false when deleting a symlink itself. */
  followFinalSymlink?: boolean
}

function normalizeForPlatform(p: string): string {
  return process.platform === 'win32' ? p.toLowerCase() : p
}

function isInsideRoot(root: string, target: string): boolean {
  const rel = relative(normalizeForPlatform(root), normalizeForPlatform(target))
  if (rel === '') return true
  if (isAbsolute(rel)) return false
  return rel !== '..' && !rel.startsWith(`..${sep}`)
}

function isGitInternalRel(rel: string): boolean {
  return rel.split(sep).some((part) => part.toLowerCase() === '.git')
}

function checkRealAncestor(realRoot: string, target: string, allowGitDir: boolean): void {
  let cursor = target
  while (!existsSync(cursor)) {
    const parent = dirname(cursor)
    if (parent === cursor) break
    cursor = parent
  }
  if (!existsSync(cursor)) return
  const realCursor = realpathSync(cursor)
  if (!isInsideRoot(realRoot, realCursor)) {
    throw new Error('PATH_ESCAPE: real path escapes repository root')
  }
  if (!allowGitDir && isGitInternalRel(relative(realRoot, realCursor))) {
    throw new Error('PATH_ESCAPE: access inside .git directory is denied')
  }
}

/**
 * Resolves a repository-relative path and guarantees containment inside the real repository root,
 * rejecting prefix collisions (e.g. `repo-backup`), `..` traversal, `.git/` internals (unless
 * allowed), and symlink/junction escapes.
 */
export function resolveSafeRepoPath(
  repoPath: string,
  relPath = '',
  options: SafePathOptions = {}
): string {
  const { allowRoot = false, allowGitDir = false, followFinalSymlink = true } = options

  const resolvedRoot = resolve(repoPath)
  const realRoot = existsSync(resolvedRoot) ? realpathSync(resolvedRoot) : resolvedRoot

  if (relPath === '') {
    if (!allowRoot) {
      throw new Error('PATH_ESCAPE: empty path is not allowed')
    }
    return realRoot
  }

  // Reject null bytes and absolute paths (POSIX, Windows drive, UNC)
  if (relPath.includes('\0')) {
    throw new Error('PATH_ESCAPE: null byte in path')
  }
  if (isAbsolute(relPath) || /^[a-zA-Z]:/.test(relPath) || relPath.startsWith('\\\\')) {
    throw new Error('PATH_ESCAPE: absolute path is not allowed')
  }

  const target = resolve(realRoot, relPath)
  const rel = relative(normalizeForPlatform(realRoot), normalizeForPlatform(target))

  if (rel === '') {
    if (!allowRoot) {
      throw new Error('PATH_ESCAPE: repository root is not a valid target')
    }
    return realRoot
  }

  if (isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`)) {
    throw new Error('PATH_ESCAPE: path escapes repository root')
  }

  if (!allowGitDir && isGitInternalRel(rel)) {
    throw new Error('PATH_ESCAPE: access inside .git directory is denied')
  }

  // Always verify every existing parent directory resolves inside the real repo root
  // (blocks intermediate symlinks and Windows junctions pointing outside).
  const parentDir = dirname(target)
  checkRealAncestor(realRoot, parentDir, allowGitDir)

  // If target exists and is a symlink, handle according to caller intent.
  if (followFinalSymlink) {
    checkRealAncestor(realRoot, target, allowGitDir)
  } else {
    try {
      const lst = lstatSync(target)
      if (!lst.isSymbolicLink()) {
        // Non-symlink target: verify its resolved path stays inside root as well
        const realTarget = realpathSync(target)
        if (!isInsideRoot(realRoot, realTarget)) {
          throw new Error('PATH_ESCAPE: target escapes repository root')
        }
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code !== 'ENOENT') {
        throw err
      }
    }
  }

  return target
}
