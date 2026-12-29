import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { FileChange, FileStatusKind, RepoStatus, SubmoduleDirtyState } from '@shared/git-types'

function parseSubmoduleMeta(subField?: string): { isSubmodule: true; submoduleDirty: SubmoduleDirtyState } | null {
  if (!subField || !subField.startsWith('S')) return null
  return {
    isSubmodule: true,
    submoduleDirty: {
      commitChanged: subField[1] === 'C',
      trackedModified: subField[2] === 'M',
      untrackedPresent: subField[3] === 'U'
    }
  }
}

function mapCodeToKind(code: string): FileStatusKind {
  switch (code) {
    case 'A':
      return 'added'
    case 'D':
      return 'deleted'
    case 'R':
      return 'renamed'
    case 'C':
      return 'copied'
    case 'T':
      return 'typechange'
    case 'U':
      return 'unmerged'
    case '?':
      return 'untracked'
    default:
      return 'modified'
  }
}

export function parsePorcelainV2Status(repoPath: string, raw: string, gitDir?: string): RepoStatus {
  let branch: string | null = null
  let headOid: string | null = null
  let detached = false
  let upstream: string | null = null
  let ahead = 0
  let behind = 0

  const staged: FileChange[] = []
  const unstaged: FileChange[] = []
  const untracked: FileChange[] = []
  const conflicted: FileChange[] = []

  const entries = raw.split('\0')
  let i = 0
  while (i < entries.length) {
    const entry = entries[i]
    i += 1
    if (!entry) continue

    if (entry.startsWith('# ')) {
      if (entry.startsWith('# branch.oid ')) {
        const oid = entry.slice('# branch.oid '.length)
        headOid = oid === '(initial)' ? null : oid
      } else if (entry.startsWith('# branch.head ')) {
        const head = entry.slice('# branch.head '.length)
        if (head === '(detached)') {
          detached = true
          branch = null
        } else {
          detached = false
          branch = head
        }
      } else if (entry.startsWith('# branch.upstream ')) {
        upstream = entry.slice('# branch.upstream '.length)
      } else if (entry.startsWith('# branch.ab ')) {
        const match = entry.match(/\+(\d+)\s+-(\d+)/)
        if (match) {
          ahead = Number(match[1])
          behind = Number(match[2])
        }
      }
      continue
    }

    if (entry.startsWith('? ')) {
      const filePath = entry.slice(2)
      untracked.push({
        path: filePath,
        status: 'untracked',
        staged: false,
        indexCode: '?',
        worktreeCode: '?'
      })
      continue
    }

    if (entry.startsWith('u ')) {
      // u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>
      const parts = entry.split(' ')
      const xy = parts[1] ?? 'UU'
      const subMeta = parseSubmoduleMeta(parts[2])
      const filePath = parts.slice(10).join(' ')
      conflicted.push({
        path: filePath,
        status: 'unmerged',
        staged: false,
        indexCode: xy[0] ?? 'U',
        worktreeCode: xy[1] ?? 'U',
        ...(subMeta ?? {})
      })
      continue
    }

    if (entry.startsWith('1 ')) {
      // 1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>
      const parts = entry.split(' ')
      const xy = parts[1] ?? '..'
      const subMeta = parseSubmoduleMeta(parts[2])
      const indexCode = xy[0] ?? '.'
      const worktreeCode = xy[1] ?? '.'
      const filePath = parts.slice(8).join(' ')

      if (indexCode !== '.') {
        staged.push({
          path: filePath,
          status: mapCodeToKind(indexCode),
          staged: true,
          indexCode,
          worktreeCode,
          ...(subMeta ?? {})
        })
      }
      if (worktreeCode !== '.') {
        unstaged.push({
          path: filePath,
          status: mapCodeToKind(worktreeCode),
          staged: false,
          indexCode,
          worktreeCode,
          ...(subMeta ?? {})
        })
      }
      continue
    }

    if (entry.startsWith('2 ')) {
      // 2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <X><score> <path>\0<origPath>
      const parts = entry.split(' ')
      const xy = parts[1] ?? '..'
      const subMeta = parseSubmoduleMeta(parts[2])
      const indexCode = xy[0] ?? '.'
      const worktreeCode = xy[1] ?? '.'
      const filePath = parts.slice(9).join(' ')
      const origPath = entries[i] ?? undefined
      i += 1

      if (indexCode !== '.') {
        staged.push({
          path: filePath,
          oldPath: origPath,
          status: mapCodeToKind(indexCode),
          staged: true,
          indexCode,
          worktreeCode,
          ...(subMeta ?? {})
        })
      }
      if (worktreeCode !== '.') {
        unstaged.push({
          path: filePath,
          oldPath: origPath,
          status: mapCodeToKind(worktreeCode),
          staged: false,
          indexCode,
          worktreeCode,
          ...(subMeta ?? {})
        })
      }
    }
  }

  const resolvedGitDir = gitDir || join(repoPath, '.git')
  const isMerging = existsSync(join(resolvedGitDir, 'MERGE_HEAD'))
  const isRebasing =
    existsSync(join(resolvedGitDir, 'rebase-merge')) ||
    existsSync(join(resolvedGitDir, 'rebase-apply'))
  const isCherryPicking = existsSync(join(resolvedGitDir, 'CHERRY_PICK_HEAD'))
  const isReverting = existsSync(join(resolvedGitDir, 'REVERT_HEAD'))

  const uniquePaths = new Set<string>()
  for (const f of [...staged, ...unstaged, ...untracked, ...conflicted]) {
    uniquePaths.add(f.path)
  }

  return {
    repoPath,
    branch,
    headOid,
    detached,
    upstream,
    ahead,
    behind,
    staged,
    unstaged,
    untracked,
    conflicted,
    isMerging,
    isRebasing,
    isCherryPicking,
    isReverting,
    totalChanges: uniquePaths.size
  }
}
