import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { classifyGitError } from '../../shared/error-codes'
import type {
  BranchInfo,
  CommitDetail,
  CommitFileChange,
  CommitNode,
  CommitQueryOptions,
  CommitResult,
  ConflictFileContext,
  ConflictMarkerCheckResult,
  ConflictResolutionStrategy,
  FetchOptions,
  FileDiff,
  FileHistoryEntry,
  FileStatusKind,
  ForgeCheckoutPrOptions,
  ForgeCheckoutPrResult,
  IndexLockInfo,
  LastCommitMessage,
  PatchActionRequest,
  PullOptions,
  PushOptions,
  ReflogEntry,
  RemoteInfo,
  RepoAddResolution,
  RepoRefs,
  RepoStatus,
  RepoSummary,
  ResetMode,
  SaveConflictResolutionOptions,
  SaveConflictResolutionResult,
  StashEntry,
  TagInfo,
  TextEncodingKind,
  UndoCommitRequest,
  WorkflowControlAction,
  WorktreeInfo
} from '@shared/git-types'
import { countRemainingConflictMarkers } from '@shared/three-way-merge'
import {
  decodeTextBuffer,
  detectTextEncoding,
  encodeTextForDisk,
  looksBinaryBuffer
} from '../fs/encoding'
import { resolveSafeRepoPath } from '../fs/path-guard'
import { GitCommandError, GitExecutor, GitReadCanceledError, type GitCloneAuth, type GitExecResult } from './executor'
import { RepoTaskScheduler } from './scheduler'
import { parsePorcelainV2Status } from './parsers/status'
import {
  buildUntrackedFileDiff,
  detectLanguage,
  getImageMime,
  isImageFile,
  parseUnifiedDiff,
  parseUnifiedDiffBuffer
} from './parsers/diff'
import { buildMultiHunkUnifiedPatchBuffer, parseRawUnifiedDiffForPatch } from './patch'
import { parseRawLogAndBuildGraph } from './graph'

export interface GitServiceOptions {
  trashItem?: (absPath: string) => Promise<void>
}

const MAX_TEXT_DIFF_BYTES = 2 * 1024 * 1024
const NETWORK_GIT_TIMEOUT_MS = 5 * 60_000

function isFullOid(value: string): boolean {
  return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(value)
}

function sha256BufferHex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex')
}

function withLiteralPathspecs(args: string[]): string[] {
  return ['--literal-pathspecs', ...args]
}

const MAX_CMDLINE_PATH_CHARS = 16_000

/**
 * Splits file paths into chunks safe for Windows CreateProcess (~32,767 UTF-16 char limit)
 * with generous headroom for git flags, quoting, and the executable path.
 */
function chunkPathsForCommandLine(paths: string[], maxChars = MAX_CMDLINE_PATH_CHARS): string[][] {
  const chunks: string[][] = []
  let current: string[] = []
  let len = 0
  for (const p of paths) {
    const cost = p.length + 3
    if (current.length > 0 && len + cost > maxChars) {
      chunks.push(current)
      current = []
      len = 0
    }
    current.push(p)
    len += cost
  }
  if (current.length > 0) chunks.push(current)
  return chunks
}

function assertValidRefToken(value: string, kind: string): string {
  const trimmed = value.trim()
  if (!trimmed) {
    throw new Error(`INVALID_REF_NAME: ${kind} cannot be empty`)
  }
  if (trimmed.startsWith('-')) {
    throw new Error(`INVALID_REF_NAME: ${kind} cannot start with '-'`)
  }
  if (/[\0\r\n]/.test(trimmed)) {
    throw new Error(`INVALID_REF_NAME: ${kind} contains control characters`)
  }
  return trimmed
}

function assertNotTruncated(res: GitExecResult, context: string): void {
  if (res.stdoutTruncated) {
    throw new Error(`OUTPUT_TRUNCATED: ${context} output exceeded maximum size limit`)
  }
}

function describeActiveWorkflow(status: RepoStatus): string | null {
  if (status.isMerging) return '合并 (Merge)'
  if (status.isRebasing) return '变基 (Rebase)'
  if (status.isCherryPicking) return '拣选 (Cherry-pick)'
  if (status.isReverting) return '撤销 (Revert)'
  return null
}

function extractReflogDate(gdFull: string): string {
  const match = gdFull.match(/@\{([^}]+)\}$/)
  return match ? match[1] : ''
}

function parseNumstat(raw: string): Map<string, { additions: number; deletions: number; isBinary: boolean }> {
  const stats = new Map<string, { additions: number; deletions: number; isBinary: boolean }>()
  const records = raw.split('\0')
  for (let i = 0; i < records.length; i += 1) {
    const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(records[i])
    if (!match) continue
    const [, added, removed, path] = match
    // Rename/copy records store the old and new paths in the next two NUL fields.
    if (!path) i += 2
    const filePath = path || records[i]
    if (!filePath) continue
    stats.set(filePath, {
      additions: Number(added) || 0,
      deletions: Number(removed) || 0,
      isBinary: added === '-' && removed === '-'
    })
  }
  return stats
}

function mapStatusLetter(letter: string): FileStatusKind {
  switch (letter[0]) {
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
    default:
      return 'modified'
  }
}

export class GitService {
  readonly executor: GitExecutor
  readonly scheduler: RepoTaskScheduler
  private readonly trashItem?: (absPath: string) => Promise<void>

  constructor(executor?: GitExecutor, scheduler?: RepoTaskScheduler, options?: GitServiceOptions) {
    this.executor = executor ?? new GitExecutor()
    this.scheduler = scheduler ?? new RepoTaskScheduler()
    this.trashItem = options?.trashItem
  }

  async validateRepo(repoPath: string): Promise<RepoSummary> {
    const normalized = resolve(repoPath)
    if (!existsSync(normalized)) {
      throw new Error(`not a git repository: ${normalized}`)
    }
    const topRes = await this.executor.exec({
      cwd: normalized,
      args: ['rev-parse', '--show-toplevel'],
      isWrite: false,
      skipLog: true
    })
    const rootPath = resolve(topRes.stdout.trim())
    return this.getRepoSummary(rootPath)
  }

  async scanRepoPath(targetPath: string, maxDepth = 2): Promise<RepoAddResolution> {
    const normalized = resolve(targetPath)
    if (!existsSync(normalized) || !statSync(normalized).isDirectory()) {
      throw new Error(`not a git repository: ${normalized}`)
    }

    // 1. Selected directory itself is a Git repository root
    if (existsSync(join(normalized, '.git'))) {
      const summary = await this.getRepoSummary(normalized)
      return {
        kind: 'repo',
        rootPath: summary.path,
        rootName: summary.name,
        repos: [summary]
      }
    }

    // 2. Scan child directories downward up to `maxDepth` (BFS) when root is not a Git repo
    const depthLimit = Math.max(0, Math.min(6, Math.floor(maxDepth)))
    if (depthLimit > 0) {
      const SKIP_DIRS = new Set([
        'node_modules',
        '.git',
        '.hg',
        '.svn',
        'dist',
        'build',
        'target',
        'out',
        '.next',
        '.nuxt',
        '.venv',
        'venv',
        'vendor',
        '__pycache__',
        '.cache',
        '.idea',
        '.vscode',
        '$recycle.bin',
        'system volume information'
      ])
      const MAX_DIRS_VISITED = 600
      const MAX_REPOS_FOUND = 50

      const queue: Array<{ dir: string; depth: number }> = [{ dir: normalized, depth: 0 }]
      const foundPaths: string[] = []
      let visited = 0
      let truncated = false

      while (queue.length > 0) {
        const current = queue.shift()!
        if (current.depth >= depthLimit) continue

        let entries
        try {
          entries = readdirSync(current.dir, { withFileTypes: true })
        } catch {
          continue
        }

        for (const entry of entries) {
          if (!entry.isDirectory()) continue
          const lowerName = entry.name.toLowerCase()
          if (SKIP_DIRS.has(lowerName) || entry.name.startsWith('.')) continue

          visited += 1
          if (visited > MAX_DIRS_VISITED) {
            truncated = true
            break
          }

          const childPath = join(current.dir, entry.name)
          if (existsSync(join(childPath, '.git'))) {
            foundPaths.push(resolve(childPath))
            if (foundPaths.length >= MAX_REPOS_FOUND) {
              truncated = true
              break
            }
            // Stop descending once a Git repo root is found (avoid scanning nested submodules/deps)
            continue
          }

          if (current.depth + 1 < depthLimit) {
            queue.push({ dir: childPath, depth: current.depth + 1 })
          }
        }
        if (truncated) break
      }

      if (foundPaths.length > 0) {
        foundPaths.sort((a, b) =>
          relative(normalized, a).localeCompare(relative(normalized, b), undefined, {
            sensitivity: 'base'
          })
        )
        const summaries = await Promise.all(foundPaths.map((p) => this.getRepoSummary(p)))
        return {
          kind: 'folder',
          rootPath: normalized,
          rootName: basename(normalized) || normalized,
          repos: summaries,
          truncated
        }
      }
    }

    // 3. Fallback: selected folder may be a subdirectory inside an existing Git repository
    const topRes = await this.executor.exec({
      cwd: normalized,
      args: ['rev-parse', '--show-toplevel'],
      isWrite: false,
      skipLog: true,
      allowNonZeroExit: true
    })
    if (topRes.exitCode === 0 && topRes.stdout.trim()) {
      const rootPath = resolve(topRes.stdout.trim())
      const summary = await this.getRepoSummary(rootPath)
      return {
        kind: 'repo',
        rootPath: summary.path,
        rootName: summary.name,
        repos: [summary]
      }
    }

    if (depthLimit > 0) {
      throw new Error(`NO_SUB_REPOS_FOUND:${depthLimit}`)
    }
    throw new Error(`not a git repository: ${normalized}`)
  }

  async getRepoSummary(repoPath: string): Promise<RepoSummary> {
    const normalized = resolve(repoPath)
    const name = basename(normalized)
    if (!existsSync(normalized)) {
      return {
        path: normalized,
        name,
        branch: null,
        detached: false,
        changesCount: 0,
        ahead: 0,
        behind: 0,
        exists: false
      }
    }

    try {
      const status = await this.getStatus(normalized, true)
      return {
        path: normalized,
        name,
        branch: status.branch,
        detached: status.detached,
        changesCount: status.totalChanges,
        ahead: status.ahead,
        behind: status.behind,
        exists: true
      }
    } catch {
      return {
        path: normalized,
        name,
        branch: null,
        detached: false,
        changesCount: 0,
        ahead: 0,
        behind: 0,
        exists: false
      }
    }
  }

  private async readStatusDirect(repoPath: string, skipLog = true): Promise<RepoStatus> {
    const [statusRes, gitDirRes] = await Promise.all([
      this.executor.exec({
        cwd: repoPath,
        args: ['status', '--porcelain=v2', '--branch', '--untracked-files=all', '-z'],
        isWrite: false,
        skipLog
      }),
      this.executor
        .exec({
          cwd: repoPath,
          args: ['rev-parse', '--git-dir'],
          isWrite: false,
          skipLog: true
        })
        .catch(() => null)
    ])
    assertNotTruncated(statusRes, 'git status')
    const gitDir = gitDirRes ? resolve(repoPath, gitDirRes.stdout.trim()) : undefined
    return parsePorcelainV2Status(repoPath, statusRes.stdout, gitDir)
  }

  async getStatus(repoPath: string, skipLog = false): Promise<RepoStatus> {
    return this.scheduler.runRead(repoPath, () => this.readStatusDirect(repoPath, skipLog))
  }

  private parseRemoteDetails(stdout: string): RemoteInfo[] {
    const remotes = new Map<string, RemoteInfo>()
    for (const line of stdout.split(/\r?\n/)) {
      const match = /^(\S+)\s+(.+?)\s+\((fetch|push)\)$/.exec(line.trim())
      if (!match) continue
      const [, name, url, kind] = match
      const remote = remotes.get(name) ?? { name, fetchUrl: url, pushUrl: url }
      if (kind === 'fetch') remote.fetchUrl = url
      else remote.pushUrl = url
      remotes.set(name, remote)
    }
    return [...remotes.values()]
  }

  async getRemoteDetails(repoPath: string): Promise<RemoteInfo[]> {
    return this.scheduler.runRead(repoPath, async () => this.parseRemoteDetails((await this.executor.exec({
      cwd: repoPath, args: ['remote', '-v'], skipLog: true, timeoutMs: 5000
    })).stdout))
  }

  async getRefs(repoPath: string): Promise<RepoRefs> {
    return this.scheduler.runRead(repoPath, async () => {
      // `lstrip=2` instead of `:short`: `:short` makes git probe every ref name for ambiguity
      // (several file lookups per ref), which costs seconds on repos with thousands of remote
      // branches (vscode: 6.5k refs, 3.7s -> 0.5s). Stripping `refs/<kind>/` yields the same names
      // and is what branch/tag commands expect anyway (no `heads/` disambiguation prefix).
      const branchFormat =
        '%(refname:lstrip=2)%1f%(refname)%1f%(HEAD)%1f%(upstream:lstrip=2)%1f%(upstream:track)%1f%(objectname:short)%1f%(subject)%1f%(committerdate:iso-strict)%1f%(objectname)%1f%(upstream)%1f%(upstream:remotename)%1f%(upstream:remoteref)%1e'
      const tagFormat =
        '%(refname:lstrip=2)%1f%(objectname:short)%1f%(*objectname)%1f%(objecttype)%1f%(contents:subject)%1f%(creatordate:iso-strict)%1f%(objectname)%1e'
      const stashFormat = '%gd%x1f%H%x1f%gs%x1f%aI%x1e'

      const [localRes, remoteRes, tagRes, stashRes, remotesVerboseRes, worktreeRes] =
        await Promise.all([
          this.executor.exec({
            cwd: repoPath,
            args: [
              'for-each-ref',
              '--sort=-committerdate',
              `--format=${branchFormat}`,
              'refs/heads'
            ],
            isWrite: false,
            skipLog: true
          }),
          this.executor.exec({
            cwd: repoPath,
            args: [
              'for-each-ref',
              '--sort=-committerdate',
              `--format=${branchFormat}`,
              'refs/remotes'
            ],
            isWrite: false,
            skipLog: true
          }),
          this.executor.exec({
            cwd: repoPath,
            args: ['for-each-ref', '--sort=-creatordate', `--format=${tagFormat}`, 'refs/tags'],
            isWrite: false,
            skipLog: true
          }),
          this.executor
            .exec({
              cwd: repoPath,
              args: ['stash', 'list', `--format=${stashFormat}`],
              isWrite: false,
              skipLog: true
            })
            .catch(() => ({ stdout: '' })),
          this.executor
            .exec({
              cwd: repoPath,
              args: ['remote', '-v'],
              isWrite: false,
              skipLog: true
            })
            .catch(() => ({ stdout: '' })),
          this.executor
            .exec({
              cwd: repoPath,
              args: ['worktree', 'list', '--porcelain'],
              isWrite: false,
              skipLog: true
            })
            .catch(() => ({ stdout: '' }))
        ])

      assertNotTruncated(localRes, 'local refs')
      assertNotTruncated(remoteRes, 'remote refs')
      assertNotTruncated(tagRes, 'tag refs')

      const parseBranches = (raw: string, isRemote: boolean): BranchInfo[] => {
        const list: BranchInfo[] = []
        for (const rec of raw.split('\x1e')) {
          const clean = rec.replace(/^\n+/, '')
          if (!clean) continue
          const parts = clean.split('\x1f')
          const name = parts[0]?.trim()
          const fullName = parts[1]?.trim() ?? ''
          if (!name || (isRemote && (name.endsWith('/HEAD') || fullName.endsWith('/HEAD')))) {
            continue
          }
          const headFlag = parts[2]?.trim() === '*'
          const upstream = parts[3]?.trim() || undefined
          const track = parts[4]?.trim() || ''
          const aheadMatch = track.match(/ahead (\d+)/)
          const behindMatch = track.match(/behind (\d+)/)
          const commitHash = parts[5]?.trim() || ''
          const subject = parts[6]?.trim() || ''
          const committerDate = parts[7]?.trim() || ''
          const fullCommitHash = parts[8]?.trim() || undefined

          list.push({
            name,
            fullName,
            isRemote,
            remoteName: isRemote ? name.split('/')[0] : undefined,
            current: !isRemote && headFlag,
            upstream,
            upstreamRef: parts[9]?.trim() || undefined,
            upstreamRemote: parts[10]?.trim() || undefined,
            upstreamDestination: parts[11]?.trim() || undefined,
            ahead: aheadMatch ? Number(aheadMatch[1]) : 0,
            behind: behindMatch ? Number(behindMatch[1]) : 0,
            commitHash,
            fullCommitHash,
            subject,
            committerDate
          })
        }
        return list
      }

      const localBranches = parseBranches(localRes.stdout, false)
      const remoteBranches = parseBranches(remoteRes.stdout, true)

      const tags: TagInfo[] = []
      for (const rec of tagRes.stdout.split('\x1e')) {
        const clean = rec.replace(/^\n+/, '')
        if (!clean) continue
        const parts = clean.split('\x1f')
        const name = parts[0]?.trim()
        if (!name) continue
        const hash = parts[1]?.trim() || ''
        const peeledHash = parts[2]?.trim() || ''
        const objType = parts[3]?.trim() || 'commit'
        const message = parts[4]?.trim() || undefined
        const date = parts[5]?.trim() || undefined
        tags.push({
          name,
          hash,
          targetHash: peeledHash || parts[6]?.trim() || hash,
          message,
          date,
          isAnnotated: objType === 'tag'
        })
      }

      const stashes: StashEntry[] = []
      let stashIdx = 0
      for (const rec of stashRes.stdout.split('\x1e')) {
        const clean = rec.replace(/^\n+/, '')
        if (!clean) continue
        const parts = clean.split('\x1f')
        const ref = parts[0]?.trim()
        if (!ref) continue
        const hash = parts[1]?.trim() || ''
        const rawMsg = parts[2]?.trim() || ''
        const date = parts[3]?.trim() || ''
        const branchMatch = rawMsg.match(/^(?:WIP on|On)\s+([^:]+):\s*(.*)$/)
        stashes.push({
          index: stashIdx,
          ref,
          branch: branchMatch ? branchMatch[1] : '',
          message: branchMatch ? branchMatch[2] : rawMsg,
          hash,
          date
        })
        stashIdx += 1
      }

      const remoteDetails = this.parseRemoteDetails(remotesVerboseRes.stdout)
      const remotes = remoteDetails.map((r) => r.name)

      const worktrees: WorktreeInfo[] = []
      const wtBlocks = worktreeRes.stdout.split(/\r?\n\r?\n/)
      for (const block of wtBlocks) {
        const lines = block
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
        if (lines.length === 0) continue
        let wtPath = ''
        let head = ''
        let branch: string | null = null
        let bare = false
        let detached = false
        for (const l of lines) {
          if (l.startsWith('worktree ')) wtPath = resolve(l.slice('worktree '.length))
          else if (l.startsWith('HEAD ')) head = l.slice('HEAD '.length).trim()
          else if (l.startsWith('branch ')) {
            branch = l.slice('branch '.length).replace(/^refs\/heads\//, '')
          } else if (l === 'bare') bare = true
          else if (l === 'detached') detached = true
        }
        if (wtPath) {
          worktrees.push({
            path: wtPath,
            head,
            branch,
            bare,
            detached,
            isMain: worktrees.length === 0
          })
        }
      }

      return { localBranches, remoteBranches, tags, stashes, remotes, remoteDetails, worktrees }
    })
  }

  async getFileDiff(
    repoPath: string,
    filePath: string,
    options: {
      staged: boolean
      untracked?: boolean
      ignoreWhitespace?: boolean
      contextLines?: number
    }
  ): Promise<FileDiff> {
    return this.scheduler.runRead(repoPath, async () => {
      const {
        staged,
        untracked = false,
        ignoreWhitespace = false,
        contextLines = 3
      } = options
      const safeDiskPath =
        untracked || !staged
          ? resolveSafeRepoPath(repoPath, filePath, {
              allowRoot: false,
              allowGitDir: false,
              followFinalSymlink: false
            })
          : join(repoPath, filePath)

      if (untracked && !staged) {
        if (!existsSync(safeDiskPath)) {
          return parseUnifiedDiff('', filePath, 'untracked')
        }
        const safeReadPath = resolveSafeRepoPath(repoPath, filePath, {
          allowRoot: false,
          allowGitDir: false,
          followFinalSymlink: true
        })
        const st = statSync(safeReadPath)
        if (st.size > MAX_TEXT_DIFF_BYTES && !isImageFile(filePath)) {
          return {
            path: filePath,
            isBinary: false,
            isImage: false,
            isTooLarge: true,
            fileSizeBytes: st.size,
            status: 'untracked',
            additions: 0,
            deletions: 0,
            hunks: [],
            language: 'plaintext'
          }
        }
        const buf = readFileSync(safeReadPath)
        return buildUntrackedFileDiff(filePath, buf, MAX_TEXT_DIFF_BYTES)
      }

      // Check file size on disk before generating giant text diff (skip symlinks so tracked external links still diff cleanly)
      if (!staged && !isImageFile(filePath)) {
        try {
          const lst = lstatSync(safeDiskPath)
          if (!lst.isSymbolicLink() && lst.size > MAX_TEXT_DIFF_BYTES) {
            return {
              path: filePath,
              isBinary: false,
              isImage: false,
              isTooLarge: true,
              fileSizeBytes: lst.size,
              status: 'modified',
              additions: 0,
              deletions: 0,
              hunks: [],
              language: 'plaintext'
            }
          }
        } catch {
          // File missing on disk (e.g. deleted); let git diff handle it
        }
      }

      const normalizedPath = filePath.replace(/\\/g, '/')
      const unmergedStages = new Set<'1' | '2' | '3'>()
      if (!staged) {
        const stagesRes = await this.executor.exec({
          cwd: repoPath,
          args: withLiteralPathspecs(['ls-files', '-u', '-z', '--', normalizedPath]),
          isWrite: false,
          skipLog: true,
          allowNonZeroExit: true
        })
        for (const entry of stagesRes.stdout.split('\0')) {
          if (!entry) continue
          const tabIdx = entry.indexOf('\t')
          if (tabIdx <= 0) continue
          if (entry.slice(tabIdx + 1) !== normalizedPath) continue
          const meta = entry.slice(0, tabIdx).trim().split(/\s+/)
          const stage = meta[2]
          if (stage === '1' || stage === '2' || stage === '3') {
            unmergedStages.add(stage)
          }
        }
      }
      const isUnmerged = unmergedStages.size > 0

      const clampedContext = Math.max(1, contextLines)
      const args = withLiteralPathspecs(['diff', `--unified=${clampedContext}`, '--no-color'])
      if (staged) {
        args.push('--cached')
      } else if (isUnmerged) {
        if (unmergedStages.has('2')) args.push('--ours')
        else if (unmergedStages.has('3')) args.push('--theirs')
        else args.push('--base')
      }
      if (ignoreWhitespace) args.push('-w')
      args.push('--', filePath)

      const res = await this.executor.exec({
        cwd: repoPath,
        args,
        isWrite: false,
        captureRawStdout: true,
        skipLog: true
      })
      assertNotTruncated(res, 'git diff')

      const rawBuf = res.rawStdout ?? Buffer.from(res.stdout, 'utf-8')
      const diff = parseUnifiedDiffBuffer(rawBuf, filePath, isUnmerged ? 'unmerged' : 'modified')
      if (isUnmerged) diff.status = 'unmerged'
      diff.rawDiffHash = sha256BufferHex(rawBuf)
      diff.contextLines = clampedContext
      diff.ignoreWhitespace = ignoreWhitespace

      // Populate image previews when comparing image files
      if (diff.isImage) {
        const mime = getImageMime(filePath)
        const oldRef = staged
          ? `HEAD:${filePath}`
          : isUnmerged
            ? unmergedStages.has('2')
              ? `:2:${normalizedPath}`
              : unmergedStages.has('3')
                ? `:3:${normalizedPath}`
                : `:1:${normalizedPath}`
            : `:${filePath}`
        const oldBuf = await this.execPreviewBuffer(repoPath, ['show', oldRef])
        if (oldBuf && oldBuf.length > 0) {
          diff.oldImageDataUrl = `data:${mime};base64,${oldBuf.toString('base64')}`
        }

        if (staged) {
          const newBuf = await this.execPreviewBuffer(repoPath, ['show', `:${filePath}`])
          if (newBuf && newBuf.length > 0) {
            diff.newImageDataUrl = `data:${mime};base64,${newBuf.toString('base64')}`
          }
        } else if (existsSync(safeDiskPath)) {
          const safeImgPath = resolveSafeRepoPath(repoPath, filePath, {
            allowRoot: false,
            allowGitDir: false,
            followFinalSymlink: true
          })
          const newBuf = readFileSync(safeImgPath)
          diff.newImageDataUrl = `data:${mime};base64,${newBuf.toString('base64')}`
        }
      }

      return diff
    })
  }

  private async execPreviewBuffer(cwd: string, args: string[]): Promise<Buffer | null> {
    try {
      return await this.executor.execBuffer(cwd, args)
    } catch (err) {
      if (err instanceof GitReadCanceledError) throw err
      return null
    }
  }

  async getCommitGraph(repoPath: string, options: CommitQueryOptions): Promise<CommitNode[]> {
    return this.scheduler.runRead(repoPath, async () => {
      const limit = options.limit ?? 400
      const skip = options.skip ?? 0
      const search = options.search?.trim()
      // Only include %b (multi-line commit body) when searching to keep graph payloads lean & fast
      const format = search
        ? '%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%at%x1f%s%x1f%b%x1f%D%x1e'
        : '%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%at%x1f%s%x1f%x1f%D%x1e'

      const args = ['log', '--topo-order', '--decorate=short']
      if (limit > 0) {
        args.push(`--max-count=${limit}`)
      }
      if (skip > 0) {
        args.push(`--skip=${skip}`)
      }
      args.push(`--format=${format}`)

      if (options.scope === 'all') {
        args.push('--all')
      }

      if (search) {
        // Support commit hash lookup directly or filter across a deep history window
        const searchLimit = limit === 0 ? 0 : Math.max(limit, 3000)
        const maxIdx = args.findIndex((a) => a.startsWith('--max-count='))
        if (searchLimit > 0) {
          if (maxIdx >= 0) args[maxIdx] = `--max-count=${searchLimit}`
          else args.push(`--max-count=${searchLimit}`)
        } else if (maxIdx >= 0) {
          args.splice(maxIdx, 1)
        }

        const res = await this.executor.exec({
          cwd: repoPath,
          args,
          isWrite: false,
          skipLog: true,
          allowNonZeroExit: true
        })
        const nodes = parseRawLogAndBuildGraph(res.stdout)
        const lower = search.toLowerCase()
        return nodes.filter(
          (n) =>
            n.subject.toLowerCase().includes(lower) ||
            n.body.toLowerCase().includes(lower) ||
            n.authorName.toLowerCase().includes(lower) ||
            n.authorEmail.toLowerCase().includes(lower) ||
            n.hash.toLowerCase().includes(lower) ||
            n.refs.some((r) => r.name.toLowerCase().includes(lower))
        )
      }

      const res = await this.executor.exec({
        cwd: repoPath,
        args,
        isWrite: false,
        skipLog: true,
        allowNonZeroExit: true
      })

      return parseRawLogAndBuildGraph(res.stdout)
    })
  }

  async getCommitDetail(repoPath: string, hash: string): Promise<CommitDetail> {
    return this.scheduler.runRead(repoPath, async () => {
      const metaFmt = '%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%cn%x1f%ce%x1f%cI%x1f%s%x1f%b'
      const [metaRes, numstatRes, statusRes] = await Promise.all([
        this.executor.exec({
          cwd: repoPath,
          args: ['show', '-s', `--format=${metaFmt}`, hash],
          isWrite: false,
          skipLog: true
        }),
        this.executor.exec({
          cwd: repoPath,
          args: ['show', '--numstat', '-z', '--format=', '--first-parent', hash],
          isWrite: false,
          skipLog: true
        }),
        this.executor.exec({
          cwd: repoPath,
          args: ['show', '--name-status', '--format=', '--first-parent', '-z', hash],
          isWrite: false,
          skipLog: true
        })
      ])

      assertNotTruncated(metaRes, 'commit metadata')
      assertNotTruncated(numstatRes, 'commit numstat')
      assertNotTruncated(statusRes, 'commit name-status')

      const fields = metaRes.stdout.split('\x1f')
      const numstatMap = parseNumstat(numstatRes.stdout)

      const files: CommitFileChange[] = []
      const tokens = statusRes.stdout.split('\0').filter((t) => t.length > 0)
      let i = 0
      while (i < tokens.length) {
        const code = tokens[i].trim()
        i += 1
        if (!code) continue

        if (code.startsWith('R') || code.startsWith('C')) {
          const oldPath = tokens[i] ?? ''
          const newPath = tokens[i + 1] ?? ''
          i += 2
          const stat = numstatMap.get(newPath) ?? { additions: 0, deletions: 0, isBinary: false }
          files.push({
            path: newPath,
            oldPath,
            status: mapStatusLetter(code),
            ...stat
          })
        } else {
          const filePath = tokens[i] ?? ''
          i += 1
          if (!filePath) continue
          const stat = numstatMap.get(filePath) ?? { additions: 0, deletions: 0, isBinary: false }
          files.push({
            path: filePath,
            status: mapStatusLetter(code),
            ...stat
          })
        }
      }

      return {
        hash: (fields[0] ?? hash).trim(),
        shortHash: (fields[1] ?? hash.slice(0, 7)).trim(),
        parents: (fields[2] ?? '').trim().split(' ').filter(Boolean),
        authorName: fields[3] ?? '',
        authorEmail: fields[4] ?? '',
        authorDate: fields[5] ?? '',
        committerName: fields[6] ?? '',
        committerEmail: fields[7] ?? '',
        committerDate: fields[8] ?? '',
        subject: (fields[9] ?? '').trim(),
        body: (fields[10] ?? '').trim(),
        files
      }
    })
  }

  async getCommitFileDiff(
    repoPath: string,
    hash: string,
    filePath: string,
    ignoreWhitespace = false,
    contextLines = 3
  ): Promise<FileDiff> {
    return this.scheduler.runRead(repoPath, async () => {
      const args = withLiteralPathspecs([
        'show',
        '--format=',
        `--unified=${Math.max(1, contextLines)}`,
        '--no-color',
        '--first-parent'
      ])
      if (ignoreWhitespace) args.push('-w')
      args.push(hash, '--', filePath)

      const res = await this.executor.exec({
        cwd: repoPath,
        args,
        isWrite: false,
        captureRawStdout: true,
        skipLog: true
      })

      const diff = parseUnifiedDiffBuffer(res.rawStdout ?? Buffer.from(res.stdout, 'utf-8'), filePath)
      if (diff.isImage) {
        const mime = getImageMime(filePath)
        const [oldBuf, newBuf] = await Promise.all([
          this.execPreviewBuffer(repoPath, ['show', `${hash}^:${filePath}`]),
          this.execPreviewBuffer(repoPath, ['show', `${hash}:${filePath}`])
        ])
        if (oldBuf && oldBuf.length > 0) {
          diff.oldImageDataUrl = `data:${mime};base64,${oldBuf.toString('base64')}`
        }
        if (newBuf && newBuf.length > 0) {
          diff.newImageDataUrl = `data:${mime};base64,${newBuf.toString('base64')}`
        }
      }
      return diff
    })
  }

  async getStashDetail(repoPath: string, stashRef: string): Promise<CommitDetail> {
    return this.scheduler.runRead(repoPath, async () => {
      const metaFmt = '%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%cn%x1f%ce%x1f%cI%x1f%s%x1f%b'
      const [metaRes, numstatRes, statusRes] = await Promise.all([
        this.executor.exec({
          cwd: repoPath,
          args: ['show', '-s', `--format=${metaFmt}`, stashRef],
          isWrite: false,
          skipLog: true
        }),
        this.executor
          .exec({
            cwd: repoPath,
            args: ['stash', 'show', '--include-untracked', '--numstat', '-z', stashRef],
            isWrite: false,
            skipLog: true
          })
          .catch(() =>
            this.executor.exec({
              cwd: repoPath,
              args: ['stash', 'show', '--numstat', '-z', stashRef],
              isWrite: false,
              skipLog: true
            })
          ),
        this.executor
          .exec({
            cwd: repoPath,
            args: ['stash', 'show', '--include-untracked', '--name-status', '-z', stashRef],
            isWrite: false,
            skipLog: true
          })
          .catch(() =>
            this.executor.exec({
              cwd: repoPath,
              args: ['stash', 'show', '--name-status', '-z', stashRef],
              isWrite: false,
              skipLog: true
            })
          )
      ])

      assertNotTruncated(metaRes, 'commit metadata')
      assertNotTruncated(numstatRes, 'commit numstat')
      assertNotTruncated(statusRes, 'commit name-status')

      const fields = metaRes.stdout.split('\x1f')
      const numstatMap = parseNumstat(numstatRes.stdout)

      const files: CommitFileChange[] = []
      const tokens = statusRes.stdout.split('\0').filter((t) => t.length > 0)
      let i = 0
      while (i < tokens.length) {
        const code = tokens[i].trim()
        i += 1
        if (!code) continue
        if (code.startsWith('R') || code.startsWith('C')) {
          const oldPath = tokens[i] ?? ''
          const newPath = tokens[i + 1] ?? ''
          i += 2
          const stat = numstatMap.get(newPath) ?? { additions: 0, deletions: 0, isBinary: false }
          files.push({ path: newPath, oldPath, status: mapStatusLetter(code), ...stat })
        } else {
          const filePath = tokens[i] ?? ''
          i += 1
          if (!filePath) continue
          const stat = numstatMap.get(filePath) ?? { additions: 0, deletions: 0, isBinary: false }
          files.push({ path: filePath, status: mapStatusLetter(code), ...stat })
        }
      }

      return {
        hash: (fields[0] ?? stashRef).trim(),
        shortHash: (fields[1] ?? stashRef).trim(),
        parents: (fields[2] ?? '').trim().split(' ').filter(Boolean),
        authorName: fields[3] ?? '',
        authorEmail: fields[4] ?? '',
        authorDate: fields[5] ?? '',
        committerName: fields[6] ?? '',
        committerEmail: fields[7] ?? '',
        committerDate: fields[8] ?? '',
        subject: (fields[9] ?? '').trim(),
        body: (fields[10] ?? '').trim(),
        files
      }
    })
  }

  async getStashFileDiff(
    repoPath: string,
    stashRef: string,
    filePath: string,
    ignoreWhitespace = false,
    contextLines = 3
  ): Promise<FileDiff> {
    return this.scheduler.runRead(repoPath, async () => {
      const args = withLiteralPathspecs(['diff', `--unified=${Math.max(1, contextLines)}`, '--no-color'])
      if (ignoreWhitespace) args.push('-w')
      args.push(`${stashRef}^1`, stashRef, '--', filePath)

      const res = await this.executor.exec({
        cwd: repoPath,
        args,
        isWrite: false,
        captureRawStdout: true,
        allowNonZeroExit: true,
        skipLog: true
      })

      const rawBuf = res.rawStdout ?? Buffer.from(res.stdout, 'utf-8')
      if (res.exitCode === 0 && rawBuf.length > 0 && res.stdout.trim()) {
        return parseUnifiedDiffBuffer(rawBuf, filePath)
      }

      // Untracked files saved via `git stash push -u` live in the 3rd parent (<stash>^3)
      const untrackedBuf = await this.executor.execBuffer(repoPath, [
        'show',
        `${stashRef}^3:${filePath}`
      ])
      if (untrackedBuf) {
        return buildUntrackedFileDiff(filePath, untrackedBuf, MAX_TEXT_DIFF_BYTES)
      }

      return parseUnifiedDiff('', filePath)
    })
  }

  async getReflog(repoPath: string, limit = 150): Promise<ReflogEntry[]> {
    return this.scheduler.runRead(repoPath, async () => {
      const res = await this.executor.exec({
        cwd: repoPath,
        args: [
          'reflog',
          '-n',
          `${limit}`,
          '--date=iso-strict',
          '--format=%H%x1f%h%x1f%gd%x1f%gD%x1f%gs%x1e'
        ],
        isWrite: false,
        allowNonZeroExit: true,
        skipLog: true
      })
      const entries: ReflogEntry[] = []
      for (const rec of res.stdout.split('\x1e')) {
        const clean = rec.replace(/^\n+/, '')
        if (!clean) continue
        const parts = clean.split('\x1f')
        const hash = parts[0]?.trim()
        if (!hash) continue
        const shortHash = parts[1]?.trim() || hash.slice(0, 7)
        const selector = parts[2]?.trim() || ''
        const gdFull = parts[3]?.trim() || ''
        const gs = parts[4]?.trim() || ''
        const date = extractReflogDate(gdFull)
        const colonIdx = gs.indexOf(':')
        const action = colonIdx >= 0 ? gs.slice(0, colonIdx).trim() : gs
        const subject = colonIdx >= 0 ? gs.slice(colonIdx + 1).trim() : ''
        entries.push({ hash, shortHash, selector, action, subject, date })
      }
      return entries
    })
  }

  async getFileHistory(
    repoPath: string,
    filePath: string,
    limit = 200
  ): Promise<FileHistoryEntry[]> {
    return this.scheduler.runRead(repoPath, async () => {
      const res = await this.executor.exec({
        cwd: repoPath,
        args: withLiteralPathspecs([
          'log',
          '--follow',
          '--name-status',
          `-n`,
          `${limit}`,
          '--format=__COMMIT__%x1f%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%s',
          '--',
          filePath
        ]),
        isWrite: false,
        allowNonZeroExit: true,
        skipLog: true
      })
      assertNotTruncated(res, 'file history')

      const entries: FileHistoryEntry[] = []
      const lines = res.stdout.split(/\r?\n/)
      let current: Omit<FileHistoryEntry, 'status' | 'path'> | null = null

      for (const line of lines) {
        if (!line.trim()) continue
        if (line.startsWith('__COMMIT__\x1f')) {
          const parts = line.split('\x1f')
          current = {
            hash: parts[1]?.trim() || '',
            shortHash: parts[2]?.trim() || '',
            authorName: parts[3] ?? '',
            authorEmail: parts[4] ?? '',
            authorDate: parts[5] ?? '',
            subject: parts[6] ?? ''
          }
          continue
        }
        if (current) {
          const cols = line.split('\t')
          const code = cols[0]?.trim() || 'M'
          const actualPath =
            (code.startsWith('R') || code.startsWith('C')) && cols[2]
              ? cols[2].trim()
              : (cols[1] ?? filePath).trim()
          entries.push({
            ...current,
            status: mapStatusLetter(code),
            path: actualPath
          })
          current = null
        }
      }
      return entries
    })
  }

  async getLastCommitMessage(repoPath: string): Promise<LastCommitMessage> {
    return this.scheduler.runRead(repoPath, async () => {
      const res = await this.executor.exec({
        cwd: repoPath,
        args: ['log', '-1', '--format=%s%x1f%b'],
        isWrite: false,
        skipLog: true
      })
      const [subject = '', body = ''] = res.stdout.split('\x1f')
      return { subject: subject.trim(), body: body.trim() }
    })
  }

  // ========== Write Operations (Strictly Serialized per Repo) ==========

  async stageFiles(repoPath: string, paths: string[]): Promise<void> {
    if (paths.length === 0) return
    await this.scheduler.runWrite(repoPath, '暂存文件', async () => {
      for (const chunk of chunkPathsForCommandLine(paths)) {
        await this.executor.exec({
          cwd: repoPath,
          args: withLiteralPathspecs(['add', '--', ...chunk]),
          isWrite: true
        })
      }
    })
  }

  async unstageFiles(repoPath: string, paths: string[]): Promise<void> {
    if (paths.length === 0) return
    const uniquePaths = Array.from(new Set(paths.filter(Boolean)))
    if (uniquePaths.length === 0) return
    await this.scheduler.runWrite(repoPath, '取消暂存', async () => {
      // Works even on initial commit (unborn HEAD) by falling back to rm --cached
      const hasHead = await this.hasHeadCommit(repoPath)
      const baseArgs = hasHead ? ['reset', 'HEAD', '--'] : ['rm', '--cached', '--']
      for (const chunk of chunkPathsForCommandLine(uniquePaths)) {
        await this.executor.exec({
          cwd: repoPath,
          args: withLiteralPathspecs([...baseArgs, ...chunk]),
          isWrite: true
        })
      }
    })
  }

  async stageAll(repoPath: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, '全部暂存', async () => {
      const status = await this.readStatusDirect(repoPath)
      const conflicts = new Set(status.conflicted.map((file) => file.path))
      const paths = new Set(
        [...status.unstaged, ...status.untracked]
          .flatMap((file) => file.status === 'renamed' && file.oldPath ? [file.path, file.oldPath] : [file.path])
          .filter((path) => !conflicts.has(path))
      )
      if (paths.size === 0) return
      // Literal pathspecs can still match descendants when a file is replaced by a directory.
      const pathspecs = [
        ...Array.from(paths, (path) => `:(top,literal)${path}`),
        ...Array.from(conflicts, (path) => `:(top,literal,exclude)${path}`)
      ]
      await this.executor.exec({
        cwd: repoPath,
        args: ['add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'],
        stdin: pathspecs.join('\0') + '\0',
        isWrite: true
      })
    })
  }

  async unstageAll(repoPath: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, '全部取消暂存', async () => {
      const status = await this.readStatusDirect(repoPath)
      const activeFlow = describeActiveWorkflow(status)
      if (activeFlow) {
        throw new Error(
          `WORKFLOW_IN_PROGRESS: 当前处于${activeFlow}流程中，为避免破坏流程状态已禁止全部取消暂存。`
        )
      }
      const hasHead = await this.hasHeadCommit(repoPath)
      if (hasHead) {
        await this.executor.exec({
          cwd: repoPath,
          args: ['restore', '--staged', '--', '.'],
          isWrite: true
        })
      } else {
        await this.executor.exec({
          cwd: repoPath,
          args: ['rm', '-r', '--cached', '.'],
          isWrite: true
        })
      }
    })
  }

  async discardFiles(
    repoPath: string,
    files: Array<{ path: string; untracked?: boolean }>,
    options?: { permanent?: boolean }
  ): Promise<void> {
    if (files.length === 0) return
    await this.scheduler.runWrite(repoPath, '丢弃工作区更改', async () => {
      const tracked = files.filter((f) => !f.untracked).map((f) => f.path)
      const untracked = files.filter((f) => f.untracked).map((f) => f.path)

      let resolvedTargets: Array<{ relPath: string; canonicalRel: string; abs: string }> = []
      if (untracked.length > 0) {
        const realRoot = existsSync(resolve(repoPath)) ? realpathSync(resolve(repoPath)) : resolve(repoPath)
        // First validate every path against the real repository boundary without following the final symlink.
        resolvedTargets = untracked.map((relPath) => {
          const abs = resolveSafeRepoPath(repoPath, relPath, {
            allowRoot: false,
            allowGitDir: false,
            followFinalSymlink: false
          })
          const canonicalRel = relative(realRoot, abs).split(sep).join('/')
          return { relPath, canonicalRel, abs }
        })

        // Re-verify exact Git status so files that became staged/tracked after UI snapshot are never deleted.
        const stRes = await this.executor.exec({
          cwd: repoPath,
          args: withLiteralPathspecs([
            'status',
            '--porcelain=v2',
            '--untracked-files=all',
            '-z',
            '--',
            ...resolvedTargets.map((t) => t.canonicalRel)
          ]),
          isWrite: false,
          skipLog: true
        })
        assertNotTruncated(stRes, 'git status (discard verification)')

        const untrackedPaths = new Set<string>()
        const nonUntrackedPaths = new Set<string>()
        const tokens = stRes.stdout.split('\0')
        let i = 0
        while (i < tokens.length) {
          const entry = tokens[i]
          i += 1
          if (!entry) continue
          if (entry.startsWith('? ')) {
            untrackedPaths.add(entry.slice(2).replace(/\\/g, '/'))
          } else if (entry.startsWith('2 ')) {
            const p = entry.split(' ').slice(9).join(' ').replace(/\\/g, '/')
            nonUntrackedPaths.add(p)
            const orig = tokens[i]
            if (orig) nonUntrackedPaths.add(orig.replace(/\\/g, '/'))
            i += 1
          } else if (entry.startsWith('1 ')) {
            nonUntrackedPaths.add(entry.split(' ').slice(8).join(' ').replace(/\\/g, '/'))
          } else if (entry.startsWith('u ')) {
            nonUntrackedPaths.add(entry.split(' ').slice(10).join(' ').replace(/\\/g, '/'))
          }
        }

        for (const { relPath, canonicalRel } of resolvedTargets) {
          const normRel = canonicalRel.replace(/\/+$/, '')
          const hasNonUntracked =
            nonUntrackedPaths.has(normRel) ||
            Array.from(nonUntrackedPaths).some((p) => p.startsWith(`${normRel}/`))
          const hasUntracked =
            untrackedPaths.has(normRel) ||
            Array.from(untrackedPaths).some((p) => p.startsWith(`${normRel}/`))
          if (hasNonUntracked || !hasUntracked) {
            throw new Error(`UNTRACKED_STATE_CHANGED:${relPath}`)
          }
        }
      }

      if (tracked.length > 0) {
        const latestStatus = await this.readStatusDirect(repoPath, true)
        const submoduleByPath = new Map(
          latestStatus.unstaged
            .filter((item) => item.isSubmodule)
            .map((item) => [item.path.replace(/\\/g, '/'), item])
        )
        const regularTracked: string[] = []
        const submodulePaths: string[] = []

        for (const p of tracked) {
          const normP = p.replace(/\\/g, '/')
          const sub = submoduleByPath.get(normP)
          if (sub) {
            if (sub.submoduleDirty?.trackedModified || sub.submoduleDirty?.untrackedPresent) {
              throw new Error(`SUBMODULE_DIRTY_DISCARD:${p}`)
            }
            submodulePaths.push(p)
          } else {
            regularTracked.push(p)
          }
        }

        if (regularTracked.length > 0) {
          for (const chunk of chunkPathsForCommandLine(regularTracked)) {
            await this.executor.exec({
              cwd: repoPath,
              args: withLiteralPathspecs(['restore', '--worktree', '--', ...chunk]),
              isWrite: true
            })
          }
        }
        if (submodulePaths.length > 0) {
          for (const chunk of chunkPathsForCommandLine(submodulePaths)) {
            await this.executor.exec({
              cwd: repoPath,
              args: ['submodule', 'update', '--checkout', '--progress', '--', ...chunk],
              isWrite: true
            })
          }
        }
      }

      for (const { relPath, abs } of resolvedTargets) {
        let lst
        try {
          lst = lstatSync(abs)
        } catch (err) {
          const code = (err as NodeJS.ErrnoException)?.code
          if (code === 'ENOENT') continue
          throw err
        }

        // Always unlink symlinks directly so we remove only the link itself without touching its target.
        if (lst.isSymbolicLink()) {
          unlinkSync(abs)
          continue
        }

        if (options?.permanent) {
          if (!lst.isDirectory()) {
            unlinkSync(abs)
          } else {
            rmSync(abs, { recursive: true, force: false })
          }
          continue
        }

        if (!this.trashItem) {
          throw new Error(`TRASH_FAILED: 系统回收站接口不可用 (${relPath})`)
        }
        try {
          await this.trashItem(abs)
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          throw new Error(`TRASH_FAILED:${msg}`)
        }
      }
    })
  }

  async applyPatchAction(req: PatchActionRequest): Promise<void> {
    const labelMap = {
      stage: '局部暂存补丁',
      unstage: '局部取消暂存',
      discard: '局部丢弃补丁'
    }

    // Direction validation
    if (req.action === 'stage' && req.staged) {
      throw new Error('Invalid patch action: cannot stage an already staged diff')
    }
    if (req.action === 'unstage' && !req.staged) {
      throw new Error('Invalid patch action: cannot unstage an unstaged diff')
    }
    if (req.action === 'discard' && req.staged) {
      throw new Error('Invalid patch action: cannot discard from a staged diff')
    }
    if (req.ignoreWhitespace) {
      throw new Error('PATCH_IGNORE_WS: ignoreWhitespace is enabled')
    }

    const rawSelections =
      req.selections !== undefined
        ? req.selections
        : req.hunkIndex !== undefined
          ? [{ hunkIndex: req.hunkIndex, lineIds: req.lineIds }]
          : []
    if (rawSelections.length === 0) {
      throw new Error('No changed lines selected for patch operation')
    }
    for (const sel of rawSelections) {
      if (sel.lineIds !== undefined && sel.lineIds.length === 0) {
        throw new Error('No changed lines selected for patch operation')
      }
    }

    const clampedContext = Math.max(1, req.contextLines ?? 3)

    await this.scheduler.runWrite(req.repoPath, labelMap[req.action], async () => {
      const diffArgs = withLiteralPathspecs([
        'diff',
        `--unified=${clampedContext}`,
        '--no-color'
      ])
      if (req.staged) diffArgs.push('--cached')
      diffArgs.push('--', req.filePath)

      const diffRes = await this.executor.exec({
        cwd: req.repoPath,
        args: diffArgs,
        isWrite: false,
        captureRawStdout: true,
        skipLog: true
      })
      assertNotTruncated(diffRes, 'git diff (patch)')

      const rawDiffBuf = diffRes.rawStdout ?? Buffer.from(diffRes.stdout, 'utf-8')
      if (req.expectedDiffHash) {
        const currentHash = sha256BufferHex(rawDiffBuf)
        if (currentHash !== req.expectedDiffHash) {
          throw new Error('DIFF_STALE: diff content changed since last load')
        }
      }

      const parsed = parseRawUnifiedDiffForPatch(rawDiffBuf)
      if (parsed.isCombined || parsed.status === 'unmerged') {
        throw new Error('patch does not apply: partial staging is not supported for conflicted files')
      }
      const hunkSelections = rawSelections.map((sel) => {
        const hunk = parsed.hunks[sel.hunkIndex]
        if (!hunk) {
          throw new Error('DIFF_STALE: patch does not apply: hunk no longer exists')
        }
        return { hunk, selectedLineIds: sel.lineIds }
      })

      const fileChange = parsed.fileMode && (parsed.status === 'added' || parsed.status === 'deleted')
        ? {
            kind: parsed.status,
            fileMode: parsed.fileMode,
            allChangesSelected: parsed.hunks.every((hunk) => {
              const selection = hunkSelections.find((item) => item.hunk === hunk)
              if (!selection) return false
              const selected = new Set(selection.selectedLineIds)
              return !selection.selectedLineIds ||
                hunk.lines.every((line) => line.type === 'context' || selected.has(line.id))
            })
          } as const
        : undefined
      const patchBuffer = buildMultiHunkUnifiedPatchBuffer({
        filePath: req.filePath,
        oldPath: parsed.oldPath,
        fileChange,
        selections: hunkSelections,
        mode: req.action
      })

      const baseApplyArgs = ['apply', '--unidiff-zero', '--whitespace=nowarn']
      if (req.action === 'stage') {
        baseApplyArgs.push('--cached')
      } else if (req.action === 'unstage') {
        baseApplyArgs.push('-R', '--cached')
      } else {
        baseApplyArgs.push('-R')
      }

      // Pre-check with identical target/direction flags before applying.
      await this.executor.exec({
        cwd: req.repoPath,
        args: ['apply', '--check', ...baseApplyArgs.slice(1)],
        stdin: patchBuffer,
        isWrite: false,
        skipLog: true
      })

      await this.executor.exec({
        cwd: req.repoPath,
        args: baseApplyArgs,
        stdin: patchBuffer,
        isWrite: true
      })
    })
  }

  async commit(
    repoPath: string,
    options: { subject: string; body?: string; amend?: boolean; pushAfter?: boolean }
  ): Promise<CommitResult> {
    let commitOid: string | undefined
    await this.scheduler.runWrite(repoPath, options.amend ? '修改上次提交' : '提交更改', async () => {
      const subject = options.subject.trim()
      if (!subject) {
        throw new Error('Commit summary is required')
      }
      const message = options.body?.trim() ? `${subject}\n\n${options.body.trim()}` : subject
      // Use stdin (`-F -`) with `--cleanup=whitespace` to match `-m` semantics (preserving `#` lines) without argv length limits
      const args = ['commit', '-F', '-', '--cleanup=whitespace']
      if (options.amend) {
        args.push('--amend')
      }
      await this.executor.exec({
        cwd: repoPath,
        args,
        stdin: message,
        isWrite: true
      })
      const oidRes = await this.executor.exec({
        cwd: repoPath,
        args: ['rev-parse', '--verify', 'HEAD'],
        isWrite: false,
        allowNonZeroExit: true,
        skipLog: true
      })
      if (oidRes.exitCode === 0) {
        commitOid = oidRes.stdout.trim()
      }
    })

    if (options.pushAfter) {
      try {
        await this.push(repoPath, { setUpstream: true })
        return { commitSucceeded: true, commitOid, pushSucceeded: true }
      } catch (err) {
        const pushError =
          err instanceof GitCommandError
            ? classifyGitError(err.message, err.command)
            : classifyGitError(err instanceof Error ? err.message : String(err))
        return { commitSucceeded: true, commitOid, pushSucceeded: false, pushError }
      }
    }

    return { commitSucceeded: true, commitOid }
  }

  async checkout(repoPath: string, target: string, isRemoteBranch = false, detach = false): Promise<void> {
    const cleanTarget = assertValidRefToken(target, 'branch/commit')
    await this.scheduler.runWrite(repoPath, `切换到 ${cleanTarget}`, async () => {
      const status = await this.readStatusDirect(repoPath)
      const activeFlow = describeActiveWorkflow(status)
      if (activeFlow) {
        throw new Error(
          `WORKFLOW_IN_PROGRESS: 当前处于${activeFlow}流程中，请先完成或中止后再切换分支。`
        )
      }

      if (detach) {
        await this.executor.exec({
          cwd: repoPath,
          args: ['switch', '--detach', '--', cleanTarget],
          isWrite: true
        })
        return
      }

      if (isRemoteBranch) {
        const slashIdx = cleanTarget.indexOf('/')
        const remoteName = slashIdx > 0 ? cleanTarget.slice(0, slashIdx) : ''
        const localName = slashIdx > 0 ? cleanTarget.slice(slashIdx + 1) : cleanTarget
        assertValidRefToken(localName, 'branch')

        const check = await this.executor.exec({
          cwd: repoPath,
          args: ['show-ref', '--verify', '--quiet', `refs/heads/${localName}`],
          isWrite: false,
          allowNonZeroExit: true,
          skipLog: true
        })
        if (check.exitCode === 0) {
          if (remoteName) {
            const trackRes = await this.executor.exec({
              cwd: repoPath,
              args: ['config', '--get', `branch.${localName}.remote`],
              isWrite: false,
              allowNonZeroExit: true,
              skipLog: true
            })
            const trackedRemote = trackRes.exitCode === 0 ? trackRes.stdout.trim() : ''
            if (trackedRemote && trackedRemote !== remoteName) {
              throw new Error(
                `REMOTE_BRANCH_CONFLICT: 本地分支 ${localName} 已跟踪远端 ${trackedRemote}，与所选 ${cleanTarget} 不一致。`
              )
            }
          }
          await this.executor.exec({
            cwd: repoPath,
            args: ['switch', '--progress', localName],
            isWrite: true
          })
        } else {
          await this.executor.exec({
            cwd: repoPath,
            args: ['switch', '--progress', '-c', localName, '--track', cleanTarget],
            isWrite: true
          })
        }
        return
      }

      // Check local branch first; never fall back to `git checkout <arg>` which could restore a same-named file.
      const localBranchCheck = await this.executor.exec({
        cwd: repoPath,
        args: ['show-ref', '--verify', '--quiet', `refs/heads/${cleanTarget}`],
        isWrite: false,
        allowNonZeroExit: true,
        skipLog: true
      })
      if (localBranchCheck.exitCode === 0) {
        await this.executor.exec({
          cwd: repoPath,
          args: ['switch', '--progress', cleanTarget],
          isWrite: true
        })
        return
      }

      const commitCheck = await this.executor.exec({
        cwd: repoPath,
        args: ['rev-parse', '--verify', '--quiet', `${cleanTarget}^{commit}`],
        isWrite: false,
        allowNonZeroExit: true,
        skipLog: true
      })
      if (commitCheck.exitCode === 0) {
        await this.executor.exec({
          cwd: repoPath,
          args: ['switch', '--progress', '--detach', cleanTarget],
          isWrite: true
        })
        return
      }

      throw new Error(`BRANCH_NOT_FOUND:${cleanTarget}`)
    })
  }

  async createBranch(
    repoPath: string,
    name: string,
    startPoint?: string,
    checkoutAfter = true
  ): Promise<void> {
    const cleanName = assertValidRefToken(name, 'branch')
    const cleanStart = startPoint?.trim()
      ? assertValidRefToken(startPoint, 'start point')
      : undefined
    await this.scheduler.runWrite(repoPath, `新建分支 ${cleanName}`, async () => {
      const args = checkoutAfter ? ['switch', '-c', cleanName] : ['branch', cleanName]
      if (cleanStart) {
        args.push(cleanStart)
      }
      await this.executor.exec({
        cwd: repoPath,
        args,
        isWrite: true
      })
    })
  }

  async deleteBranch(repoPath: string, name: string, force = false): Promise<void> {
    const cleanName = assertValidRefToken(name, 'branch')
    await this.scheduler.runWrite(repoPath, `删除分支 ${cleanName}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['branch', force ? '-D' : '-d', cleanName],
        isWrite: true
      })
    })
  }

  async merge(repoPath: string, sourceRef: string): Promise<void> {
    const cleanSource = assertValidRefToken(sourceRef, 'source ref')
    await this.scheduler.runWrite(repoPath, `合并 ${cleanSource}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['merge', cleanSource],
        isWrite: true
      })
    })
  }

  async createTag(
    repoPath: string,
    name: string,
    targetHash: string,
    message?: string
  ): Promise<void> {
    const cleanName = assertValidRefToken(name, 'tag')
    const cleanTarget = assertValidRefToken(targetHash, 'target commit')
    await this.scheduler.runWrite(repoPath, `新建标签 ${cleanName}`, async () => {
      const args = message?.trim()
        ? ['tag', '-a', cleanName, cleanTarget, '-m', message.trim()]
        : ['tag', cleanName, cleanTarget]
      await this.executor.exec({
        cwd: repoPath,
        args,
        isWrite: true
      })
    })
  }

  async deleteTag(repoPath: string, name: string): Promise<void> {
    const cleanName = assertValidRefToken(name, 'tag')
    await this.scheduler.runWrite(repoPath, `删除标签 ${cleanName}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['tag', '-d', cleanName],
        isWrite: true
      })
    })
  }

  async cherryPick(
    repoPath: string,
    hash: string,
    options?: { mainline?: number }
  ): Promise<void> {
    const cleanHash = assertValidRefToken(hash, 'commit hash')
    await this.scheduler.runWrite(repoPath, `拣选提交 ${cleanHash.slice(0, 7)}`, async () => {
      const parentCount = await this.getCommitParentCount(repoPath, cleanHash)
      if (parentCount > 1 && !options?.mainline) {
        throw new Error('MERGE_COMMIT_NEEDS_MAINLINE: cherry-pick requires mainline parent')
      }
      const args = ['cherry-pick']
      if (options?.mainline) args.push('-m', String(options.mainline))
      args.push(cleanHash)
      await this.executor.exec({
        cwd: repoPath,
        args,
        isWrite: true
      })
    })
  }

  async revertCommit(
    repoPath: string,
    hash: string,
    options?: { mainline?: number }
  ): Promise<void> {
    const cleanHash = assertValidRefToken(hash, 'commit hash')
    await this.scheduler.runWrite(repoPath, `撤销提交 ${cleanHash.slice(0, 7)}`, async () => {
      const parentCount = await this.getCommitParentCount(repoPath, cleanHash)
      if (parentCount > 1 && !options?.mainline) {
        throw new Error('MERGE_COMMIT_NEEDS_MAINLINE: revert requires mainline parent')
      }
      const args = ['revert', '--no-edit']
      if (options?.mainline) args.push('-m', String(options.mainline))
      args.push(cleanHash)
      await this.executor.exec({
        cwd: repoPath,
        args,
        isWrite: true
      })
    })
  }

  async isCommitInUpstream(repoPath: string, hash: string): Promise<boolean> {
    const target = assertValidRefToken(hash, 'commit hash')
    return this.scheduler.runRead(repoPath, async () => {
      const result = await this.executor.exec({
        cwd: repoPath,
        args: ['merge-base', '--is-ancestor', target, '@{upstream}'],
        isWrite: false,
        allowNonZeroExit: true,
        skipLog: true
      })
      if (result.exitCode !== 0 && result.exitCode !== 1) {
        throw new Error(result.stderr || 'Unable to check the upstream commit')
      }
      return result.exitCode === 0
    })
  }

  async undoCommit(repoPath: string, req: UndoCommitRequest): Promise<void> {
    const target = assertValidRefToken(req.targetCommitHash, 'commit hash')
    const expectedHead = assertValidRefToken(req.expectedHeadOid, 'expected HEAD OID')

    await this.scheduler.runWrite(repoPath, '撤回提交', async () => {
      const status = await this.readStatusDirect(repoPath)
      const activeFlow = describeActiveWorkflow(status)
      if (activeFlow) {
        throw new Error(
          `WORKFLOW_IN_PROGRESS: 当前处于${activeFlow}流程中，请先完成或中止后再撤回提交。`
        )
      }

      if (!status.headOid || status.headOid !== expectedHead) {
        throw new Error('HEAD_CHANGED: HEAD moved before undo could run')
      }

      if (status.detached) {
        throw new Error('UNDO_DETACHED: undo requires an active branch')
      }

      // Resolve abbreviated hashes and refs once before comparing them with the first-parent chain.
      const targetHash = isFullOid(target)
        ? target.toLowerCase()
        : (await this.executor.exec({
            cwd: repoPath,
            args: ['rev-parse', '--verify', '--end-of-options', `${target}^{commit}`],
            isWrite: false,
            skipLog: true
          })).stdout.trim()

      // Count the first-parent commits before the chain intersects the target's ancestry.
      const distance = await this.executor.exec({
        cwd: repoPath,
        args: ['rev-list', '--first-parent', '--count', `${targetHash}..${expectedHead}`],
        isWrite: false,
        skipLog: true
      })
      const chainTarget = await this.executor.exec({
        cwd: repoPath,
        args: ['rev-parse', '--verify', `${expectedHead}~${distance.stdout.trim()}`],
        isWrite: false,
        allowNonZeroExit: true,
        skipLog: true
      })
      if (chainTarget.exitCode !== 0 || chainTarget.stdout.trim() !== targetHash) {
        throw new Error('NOT_ANCESTOR: target commit is not on the current branch first-parent chain')
      }

      const parentCount = await this.getCommitParentCount(repoPath, targetHash)
      if (parentCount > 0) {
        await this.executor.exec({
          cwd: repoPath,
          args: ['reset', '--soft', `${targetHash}^1`],
          isWrite: true
        })
        return
      }

      // Target has no visible parents: refuse in shallow clones where parent history is truncated.
      const shallowRes = await this.executor.exec({
        cwd: repoPath,
        args: ['rev-parse', '--is-shallow-repository'],
        isWrite: false,
        allowNonZeroExit: true,
        skipLog: true
      })
      if (shallowRes.stdout.trim() === 'true') {
        throw new Error('SHALLOW_ROOT_UNDO: shallow repository hides parent commits')
      }

      const symRef = await this.executor.exec({
        cwd: repoPath,
        args: ['symbolic-ref', '--quiet', 'HEAD'],
        isWrite: false,
        skipLog: true,
        allowNonZeroExit: true
      })
      const refName = symRef.stdout.trim()
      if (symRef.exitCode !== 0 || !refName) {
        throw new Error('当前处于分离 HEAD 状态，无法撤回初始提交')
      }

      // Atomically delete branch ref only if it still points to expectedHead.
      await this.executor.exec({
        cwd: repoPath,
        args: ['update-ref', '-d', refName, expectedHead],
        isWrite: true
      })
    })
  }

  async resetToCommit(repoPath: string, hash: string, mode: ResetMode): Promise<void> {
    const cleanHash = assertValidRefToken(hash, 'commit hash')
    await this.scheduler.runWrite(repoPath, `重置分支 (${mode})`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['reset', `--${mode}`, cleanHash],
        isWrite: true
      })
    })
  }

  private async getCommitParentCount(repoPath: string, hash: string): Promise<number> {
    const res = await this.executor.exec({
      cwd: repoPath,
      args: ['rev-list', '--parents', '-n', '1', hash],
      isWrite: false,
      skipLog: true
    })
    const tokens = res.stdout.trim().split(/\s+/).filter(Boolean)
    return Math.max(0, tokens.length - 1)
  }

  async stashPush(
    repoPath: string,
    options: {
      message?: string
      includeUntracked?: boolean
      keepIndex?: boolean
      paths?: string[]
    }
  ): Promise<void> {
    await this.scheduler.runWrite(repoPath, '储藏工作区改动', async () => {
      const args = ['stash', 'push']
      if (options.includeUntracked) args.push('-u')
      if (options.keepIndex) args.push('--keep-index')
      if (options.message?.trim()) args.push('-m', options.message.trim())
      const hasPaths = Boolean(options.paths && options.paths.length > 0)
      let stdin: string | undefined
      if (hasPaths && options.paths) {
        // Pass paths via NUL-delimited stdin so large selections stay in a single stash and never hit argv limits
        args.push('--pathspec-from-file=-', '--pathspec-file-nul')
        stdin = options.paths.map((p) => `:(top,literal)${p}`).join('\0') + '\0'
      }
      await this.executor.exec({
        cwd: repoPath,
        args,
        stdin,
        isWrite: true
      })
    })
  }

  async stashApply(repoPath: string, stashRef: string): Promise<void> {
    const cleanRef = assertValidRefToken(stashRef, 'stash ref')
    await this.scheduler.runWrite(repoPath, `应用储藏 ${cleanRef}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['stash', 'apply', cleanRef],
        isWrite: true
      })
    })
  }

  async stashPop(repoPath: string, stashRef: string): Promise<void> {
    const cleanRef = assertValidRefToken(stashRef, 'stash ref')
    await this.scheduler.runWrite(repoPath, `弹出储藏 ${cleanRef}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['stash', 'pop', cleanRef],
        isWrite: true
      })
    })
  }

  async stashDrop(repoPath: string, stashRef: string): Promise<void> {
    const cleanRef = assertValidRefToken(stashRef, 'stash ref')
    await this.scheduler.runWrite(repoPath, `删除储藏 ${cleanRef}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['stash', 'drop', cleanRef],
        isWrite: true
      })
    })
  }

  async stashBranch(repoPath: string, branchName: string, stashRef: string): Promise<void> {
    const cleanBranch = assertValidRefToken(branchName, 'branch')
    const cleanRef = assertValidRefToken(stashRef, 'stash ref')
    await this.scheduler.runWrite(repoPath, `从储藏建分支 ${cleanBranch}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['stash', 'branch', cleanBranch, cleanRef],
        isWrite: true
      })
    })
  }

  async stashClear(repoPath: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, '清空全部储藏', async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['stash', 'clear'],
        isWrite: true
      })
    })
  }

  async cloneRepo(url: string, parentDir: string, folderName?: string, cloneAuth?: GitCloneAuth): Promise<RepoSummary> {
    const cleanUrl = assertValidRefToken(url, 'repository URL')
    const derived =
      folderName?.trim() ||
      cleanUrl
        .replace(/[/\\]+$/, '')
        .split(/[/\\:]/)
        .pop()
        ?.replace(/\.git$/i, '') ||
      'cloned-repo'
    if (/[\0\r\n]/.test(derived) || isAbsolute(derived)) {
      throw new Error('PATH_ESCAPE: invalid clone folder name')
    }
    const resolvedParent = resolve(parentDir)
    const targetPath = resolve(resolvedParent, derived)
    const rel = relative(resolvedParent, targetPath)
    if (!rel || isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`)) {
      throw new Error('PATH_ESCAPE: clone folder escapes selected parent directory')
    }
    try {
      const parent = statSync(resolvedParent, { throwIfNoEntry: false })
      if (!parent) {
        mkdirSync(resolvedParent, { recursive: true })
      } else if (!parent.isDirectory()) {
        throw new Error(resolvedParent)
      }
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err)
      throw new Error(`CLONE_PARENT_FAILED:${detail}`)
    }
    await this.executor.exec({
      cwd: resolvedParent,
      args: ['clone', '--progress', '--', cleanUrl, targetPath],
      cloneAuth,
      isWrite: true,
      timeoutMs: NETWORK_GIT_TIMEOUT_MS
    })
    return this.getRepoSummary(targetPath)
  }

  async initRepo(targetDir: string, initialBranch = 'main'): Promise<RepoSummary> {
    const normalized = resolve(targetDir)
    const cleanBranch = assertValidRefToken(initialBranch || 'main', 'initial branch')
    mkdirSync(normalized, { recursive: true })
    await this.executor.exec({
      cwd: normalized,
      args: ['init', '-b', cleanBranch],
      isWrite: true
    })
    return this.getRepoSummary(normalized)
  }

  async renameBranch(repoPath: string, oldName: string, newName: string): Promise<void> {
    const cleanOld = assertValidRefToken(oldName, 'old branch name')
    const cleanNew = assertValidRefToken(newName, 'new branch name')
    await this.scheduler.runWrite(repoPath, `重命名分支 ${cleanOld}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['branch', '-m', cleanOld, cleanNew],
        isWrite: true
      })
    })
  }

  async deleteRemoteBranch(
    repoPath: string,
    remoteName: string,
    branchName: string
  ): Promise<void> {
    const cleanRemote = assertValidRefToken(remoteName, 'remote')
    const cleanBranch = assertValidRefToken(branchName, 'branch')
    await this.scheduler.runWrite(repoPath, `删除远程分支 ${cleanRemote}/${cleanBranch}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['push', cleanRemote, '--delete', `refs/heads/${cleanBranch}`],
        isWrite: true,
        timeoutMs: NETWORK_GIT_TIMEOUT_MS
      })
    })
  }

  async rebase(repoPath: string, targetRef: string): Promise<void> {
    const cleanTarget = assertValidRefToken(targetRef, 'target ref')
    await this.scheduler.runWrite(repoPath, `变基到 ${cleanTarget}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['rebase', cleanTarget],
        isWrite: true
      })
    })
  }

  async pushTag(repoPath: string, tagName: string, remote?: string): Promise<void> {
    const cleanTag = assertValidRefToken(tagName, 'tag')
    await this.scheduler.runWrite(repoPath, `推送标签 ${cleanTag}`, async () => {
      const targetRemote = remote
        ? assertValidRefToken(remote, 'remote')
        : await this.getDefaultRemote(repoPath)
      await this.executor.exec({
        cwd: repoPath,
        args: ['push', targetRemote, `refs/tags/${cleanTag}`],
        isWrite: true,
        timeoutMs: NETWORK_GIT_TIMEOUT_MS
      })
    })
  }

  async pushAllTags(repoPath: string, remote?: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, '推送全部标签', async () => {
      const targetRemote = remote
        ? assertValidRefToken(remote, 'remote')
        : await this.getDefaultRemote(repoPath)
      await this.executor.exec({
        cwd: repoPath,
        args: ['push', targetRemote, '--tags'],
        isWrite: true,
        timeoutMs: NETWORK_GIT_TIMEOUT_MS
      })
    })
  }

  async deleteRemoteTag(repoPath: string, tagName: string, remote?: string): Promise<void> {
    const cleanTag = assertValidRefToken(tagName, 'tag')
    await this.scheduler.runWrite(repoPath, `删除远程标签 ${cleanTag}`, async () => {
      const targetRemote = remote
        ? assertValidRefToken(remote, 'remote')
        : await this.getDefaultRemote(repoPath)
      await this.executor.exec({
        cwd: repoPath,
        args: ['push', targetRemote, '--delete', `refs/tags/${cleanTag}`],
        isWrite: true,
        timeoutMs: NETWORK_GIT_TIMEOUT_MS
      })
    })
  }

  async addToGitignore(repoPath: string, pattern: string, exactPath = false): Promise<void> {
    await this.scheduler.runWrite(repoPath, `写入 .gitignore`, async () => {
      if (/[\r\n]/.test(pattern)) throw new Error('A gitignore rule cannot contain a newline')
      const rule = exactPath
        ? (sep === '\\' ? pattern.replace(/\\/g, '/') : pattern).replace(/^\/+/, '')
        : pattern.trim()
      if (!rule) return
      const cleanPattern = exactPath ? `/${rule.replace(/[\\*?\[\]#! ]/g, '\\$&')}` : rule
      const ignorePath = resolveSafeRepoPath(repoPath, '.gitignore', {
        allowRoot: false,
        allowGitDir: false,
        followFinalSymlink: true
      })
      let content = existsSync(ignorePath) ? readFileSync(ignorePath, 'utf-8') : ''
      const existingLines = content.split(/\r?\n/)
      if (existingLines.includes(cleanPattern)) return
      if (content.length > 0 && !content.endsWith('\n')) {
        content += '\n'
      }
      content += `${cleanPattern}\n`
      writeFileSync(ignorePath, content, 'utf-8')
    })
  }

  async resolveConflict(
    repoPath: string,
    filePath: string,
    strategy: ConflictResolutionStrategy
  ): Promise<void> {
    await this.scheduler.runWrite(repoPath, `解决冲突 (${strategy})`, async () => {
      // Inspect index stages (2 = ours, 3 = theirs) to handle modify/delete conflicts cleanly.
      const stagesRes = await this.executor.exec({
        cwd: repoPath,
        args: withLiteralPathspecs(['ls-files', '-u', '-z', '--', filePath]),
        isWrite: false,
        skipLog: true,
        allowNonZeroExit: true
      })
      const targetStage = strategy === 'ours' ? '2' : '3'
      const presentStages = new Set<string>()
      for (const entry of stagesRes.stdout.split('\0')) {
        if (!entry) continue
        const tabIdx = entry.indexOf('\t')
        if (tabIdx <= 0) continue
        const meta = entry.slice(0, tabIdx).trim().split(/\s+/)
        if (meta[2]) presentStages.add(meta[2])
      }

      if (presentStages.size > 0 && !presentStages.has(targetStage)) {
        await this.executor.exec({
          cwd: repoPath,
          args: withLiteralPathspecs(['rm', '-f', '--', filePath]),
          isWrite: true
        })
        return
      }

      await this.executor.exec({
        cwd: repoPath,
        args: withLiteralPathspecs([
          'checkout',
          strategy === 'ours' ? '--ours' : '--theirs',
          '--',
          filePath
        ]),
        isWrite: true
      })
      await this.executor.exec({
        cwd: repoPath,
        args: withLiteralPathspecs(['add', '--', filePath]),
        isWrite: true
      })
    })
  }

  private async resolveConflictSideLabels(
    repoPath: string,
    status: RepoStatus
  ): Promise<{ oursLabel: string; theirsLabel: string }> {
    const shortRev = async (ref: string): Promise<string | null> => {
      const res = await this.executor.exec({
        cwd: repoPath,
        args: ['rev-parse', '--short', ref],
        isWrite: false,
        skipLog: true,
        allowNonZeroExit: true
      })
      return res.exitCode === 0 ? res.stdout.trim() || null : null
    }

    const readGitFile = async (relGitPath: string): Promise<string | null> => {
      const pathRes = await this.executor.exec({
        cwd: repoPath,
        args: ['rev-parse', '--git-path', relGitPath],
        isWrite: false,
        skipLog: true,
        allowNonZeroExit: true
      })
      if (pathRes.exitCode !== 0 || !pathRes.stdout.trim()) return null
      const fullPath = resolve(repoPath, pathRes.stdout.trim())
      if (!existsSync(fullPath)) return null
      try {
        return readFileSync(fullPath, 'utf-8').trim()
      } catch {
        return null
      }
    }

    const headLabel = status.branch || (await shortRev('HEAD')) || 'HEAD'

    if (status.isRebasing) {
      const headNameRaw =
        (await readGitFile('rebase-merge/head-name')) ||
        (await readGitFile('rebase-apply/head-name'))
      const rebasedBranch = headNameRaw?.replace(/^refs\/heads\//, '') || null
      const rebaseHead = await shortRev('REBASE_HEAD')
      const theirsLabel =
        rebasedBranch && rebaseHead
          ? `${rebasedBranch} (${rebaseHead})`
          : rebasedBranch || rebaseHead || 'Rebased'
      return {
        oursLabel: headLabel,
        theirsLabel
      }
    }

    if (status.isMerging) {
      const mergeMsg = await readGitFile('MERGE_MSG')
      const firstLine = mergeMsg?.split(/\r?\n/)[0]?.trim() || ''
      const branchMatch =
        /^Merge (?:remote-tracking )?branch '([^']+)'/.exec(firstLine) ||
        /^Merge tag '([^']+)'/.exec(firstLine) ||
        /^Merge pull request (#\d+)/.exec(firstLine)
      const mergeHead = await shortRev('MERGE_HEAD')
      return {
        oursLabel: headLabel,
        theirsLabel: branchMatch?.[1] || mergeHead || 'Incoming'
      }
    }

    if (status.isCherryPicking) {
      const cpHead = await shortRev('CHERRY_PICK_HEAD')
      return {
        oursLabel: headLabel,
        theirsLabel: cpHead ? `cherry-pick ${cpHead}` : 'Cherry-pick'
      }
    }

    if (status.isReverting) {
      const revHead = await shortRev('REVERT_HEAD')
      return {
        oursLabel: headLabel,
        theirsLabel: revHead ? `revert ${revHead}` : 'Revert'
      }
    }

    return {
      oursLabel: headLabel,
      theirsLabel: 'Incoming'
    }
  }

  async getConflictContext(repoPath: string, filePath: string): Promise<ConflictFileContext> {
    return this.scheduler.runRead(repoPath, async () => {
      const normalizedPath = filePath.replace(/\\/g, '/')
      const language = detectLanguage(normalizedPath)
      const [status, stagesRes] = await Promise.all([
        this.readStatusDirect(repoPath, true),
        this.executor.exec({
          cwd: repoPath,
          args: withLiteralPathspecs(['ls-files', '-u', '-z', '--', normalizedPath]),
          isWrite: false,
          skipLog: true,
          allowNonZeroExit: true
        })
      ])

      const { oursLabel, theirsLabel } = await this.resolveConflictSideLabels(repoPath, status)
      const stages = new Map<'1' | '2' | '3', { mode: string; oid: string }>()
      for (const entry of stagesRes.stdout.split('\0')) {
        if (!entry) continue
        const tabIdx = entry.indexOf('\t')
        if (tabIdx <= 0) continue
        const entryPath = entry.slice(tabIdx + 1)
        if (entryPath !== normalizedPath) continue
        const meta = entry.slice(0, tabIdx).trim().split(/\s+/)
        const stage = meta[2]
        if ((stage === '1' || stage === '2' || stage === '3') && meta[1]) {
          stages.set(stage, { mode: meta[0], oid: meta[1] })
        }
      }

      const absPath = resolveSafeRepoPath(repoPath, normalizedPath, {
        allowRoot: false,
        allowGitDir: false,
        followFinalSymlink: true
      })

      let workingExists = false
      let workingMtimeMs: number | null = null
      let workingSize = 0
      try {
        const st = statSync(absPath)
        if (st.isFile()) {
          workingExists = true
          workingMtimeMs = st.mtimeMs
          workingSize = st.size
        }
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
          throw err
        }
      }

      const hasBase = stages.has('1')
      const hasOurs = stages.has('2')
      const hasTheirs = stages.has('3')

      if (workingExists && workingSize > MAX_TEXT_DIFF_BYTES) {
        return {
          path: normalizedPath,
          language,
          kind: 'too-large',
          hasBase,
          hasOurs,
          hasTheirs,
          baseContent: null,
          oursContent: null,
          theirsContent: null,
          workingContent: null,
          workingExists,
          workingMtimeMs,
          eol: '\n',
          oursLabel,
          theirsLabel,
          isRebasing: status.isRebasing,
          sizeBytes: workingSize
        }
      }

      if (stages.size === 0) {
        let workingContent: string | null = null
        let eol: '\r\n' | '\n' = '\n'
        if (workingExists) {
          const buf = readFileSync(absPath)
          if (!looksBinaryBuffer(buf)) {
            workingContent = buf.toString('utf-8')
            if (workingContent.includes('\r\n')) eol = '\r\n'
          }
        }
        return {
          path: normalizedPath,
          language,
          kind: 'not-unmerged',
          hasBase: false,
          hasOurs: false,
          hasTheirs: false,
          baseContent: null,
          oursContent: null,
          theirsContent: null,
          workingContent,
          workingExists,
          workingMtimeMs,
          eol,
          oursLabel,
          theirsLabel,
          isRebasing: status.isRebasing
        }
      }

      // Check blob sizes before pulling content into memory
      const stageKeys: Array<'1' | '2' | '3'> = ['1', '2', '3']
      const stageSizes = await Promise.all(
        stageKeys.map(async (key) => {
          const info = stages.get(key)
          if (!info) return 0
          const sizeRes = await this.executor.exec({
            cwd: repoPath,
            args: ['cat-file', '-s', info.oid],
            isWrite: false,
            skipLog: true,
            allowNonZeroExit: true
          })
          return sizeRes.exitCode === 0 ? Number.parseInt(sizeRes.stdout.trim(), 10) || 0 : 0
        })
      )
      const maxStageSize = Math.max(...stageSizes)
      if (maxStageSize > MAX_TEXT_DIFF_BYTES) {
        return {
          path: normalizedPath,
          language,
          kind: 'too-large',
          hasBase,
          hasOurs,
          hasTheirs,
          baseContent: null,
          oursContent: null,
          theirsContent: null,
          workingContent: null,
          workingExists,
          workingMtimeMs,
          eol: '\n',
          oursLabel,
          theirsLabel,
          isRebasing: status.isRebasing,
          sizeBytes: maxStageSize
        }
      }

      const [baseBuf, oursBuf, theirsBuf] = await Promise.all(
        stageKeys.map(async (key) => {
          const info = stages.get(key)
          if (!info) return null
          return this.executor.execBuffer(repoPath, ['cat-file', '-p', info.oid])
        })
      )
      const workingBuf = workingExists ? readFileSync(absPath) : null

      if (
        (baseBuf && looksBinaryBuffer(baseBuf)) ||
        (oursBuf && looksBinaryBuffer(oursBuf)) ||
        (theirsBuf && looksBinaryBuffer(theirsBuf)) ||
        (workingBuf && looksBinaryBuffer(workingBuf))
      ) {
        return {
          path: normalizedPath,
          language,
          kind: 'binary',
          hasBase,
          hasOurs,
          hasTheirs,
          baseContent: null,
          oursContent: null,
          theirsContent: null,
          workingContent: null,
          workingExists,
          workingMtimeMs,
          eol: '\n',
          oursLabel,
          theirsLabel,
          isRebasing: status.isRebasing
        }
      }

      const baseDecoded = baseBuf ? decodeTextBuffer(baseBuf) : null
      const oursDecoded = oursBuf ? decodeTextBuffer(oursBuf) : null
      const theirsDecoded = theirsBuf ? decodeTextBuffer(theirsBuf) : null
      const workingDecoded = workingBuf ? decodeTextBuffer(workingBuf) : null

      const nonUtf8Decoded = [workingDecoded, oursDecoded, theirsDecoded, baseDecoded].find(
        (d) => d?.encoding === 'non-utf8'
      )
      if (nonUtf8Decoded) {
        return {
          path: normalizedPath,
          language,
          kind: 'unsupported-encoding',
          hasBase,
          hasOurs,
          hasTheirs,
          baseContent: null,
          oursContent: null,
          theirsContent: null,
          workingContent: null,
          workingExists,
          workingMtimeMs,
          eol: '\n',
          oursLabel,
          theirsLabel,
          isRebasing: status.isRebasing,
          encoding: 'non-utf8',
          displayEncoding: nonUtf8Decoded.displayEncoding
        }
      }

      const encoding: TextEncodingKind = [workingDecoded, oursDecoded, theirsDecoded, baseDecoded].some(
        (d) => d?.encoding === 'utf-8-bom'
      )
        ? 'utf-8-bom'
        : 'utf-8'

      const baseContent = baseDecoded ? baseDecoded.text : null
      const oursContent = oursDecoded ? oursDecoded.text : null
      const theirsContent = theirsDecoded ? theirsDecoded.text : null
      const workingContent = workingDecoded ? workingDecoded.text : null

      const eol: '\r\n' | '\n' =
        workingContent?.includes('\r\n') ||
        oursContent?.includes('\r\n') ||
        theirsContent?.includes('\r\n')
          ? '\r\n'
          : '\n'

      return {
        path: normalizedPath,
        language,
        kind: hasOurs && hasTheirs ? 'content' : 'modify-delete',
        hasBase,
        hasOurs,
        hasTheirs,
        baseContent,
        oursContent,
        theirsContent,
        workingContent,
        workingExists,
        workingMtimeMs,
        eol,
        oursLabel,
        theirsLabel,
        isRebasing: status.isRebasing,
        encoding,
        displayEncoding: encoding === 'utf-8-bom' ? 'UTF-8 BOM' : 'UTF-8'
      }
    })
  }

  async saveConflictResolution(
    repoPath: string,
    filePath: string,
    options: SaveConflictResolutionOptions
  ): Promise<SaveConflictResolutionResult> {
    const normalizedPath = filePath.replace(/\\/g, '/')
    return this.scheduler.runWrite(
      repoPath,
      options.stage ? `保存并解决冲突 ${normalizedPath}` : `保存冲突文件 ${normalizedPath}`,
      async () => {
        const absPath = resolveSafeRepoPath(repoPath, normalizedPath, {
          allowRoot: false,
          allowGitDir: false,
          followFinalSymlink: true
        })

        if (!options.force && options.expectedMtimeMs !== undefined) {
          if (options.expectedMtimeMs === null) {
            if (existsSync(absPath)) {
              throw new Error(`FS_EXTERNAL_CONFLICT:${basename(absPath)}`)
            }
          } else {
            try {
              const existing = statSync(absPath)
              if (Math.abs(existing.mtimeMs - options.expectedMtimeMs) > 2) {
                throw new Error(`FS_EXTERNAL_CONFLICT:${basename(absPath)}`)
              }
            } catch (err) {
              if (err instanceof Error && err.message.startsWith('FS_EXTERNAL_')) {
                throw err
              }
              if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
                throw new Error(`FS_EXTERNAL_DELETED:${basename(absPath)}`)
              }
              throw err
            }
          }
        }

        const parentRel = relative(resolve(repoPath), dirname(absPath)).split(sep).join('/')
        if (parentRel && parentRel !== '.') {
          resolveSafeRepoPath(repoPath, parentRel, {
            allowRoot: false,
            allowGitDir: false,
            followFinalSymlink: true
          })
          mkdirSync(dirname(absPath), { recursive: true })
        }

        let targetEncoding: 'utf-8' | 'utf-8-bom' = 'utf-8'
        if (existsSync(absPath)) {
          const existingBuf = readFileSync(absPath)
          if (existingBuf.length > 0) {
            if (looksBinaryBuffer(existingBuf) || detectTextEncoding(existingBuf) === 'non-utf8') {
              throw new Error(`FS_UNSUPPORTED_ENCODING:${basename(absPath)}`)
            }
            if (detectTextEncoding(existingBuf) === 'utf-8-bom') {
              targetEncoding = 'utf-8-bom'
            }
          }
        }
        const stagesRes = await this.executor.exec({
          cwd: repoPath,
          args: withLiteralPathspecs(['ls-files', '-u', '-z', '--', normalizedPath]),
          isWrite: false,
          skipLog: true,
          allowNonZeroExit: true
        })
        for (const entry of stagesRes.stdout.split('\0')) {
          if (!entry) continue
          const tabIdx = entry.indexOf('\t')
          if (tabIdx <= 0 || entry.slice(tabIdx + 1) !== normalizedPath) continue
          const meta = entry.slice(0, tabIdx).trim().split(/\s+/)
          const oid = meta[1]
          if (!oid) continue
          const stageBuf = await this.executor.execBuffer(repoPath, ['cat-file', '-p', oid])
          if (!stageBuf || stageBuf.length === 0) continue
          if (looksBinaryBuffer(stageBuf) || detectTextEncoding(stageBuf) === 'non-utf8') {
            throw new Error(`FS_UNSUPPORTED_ENCODING:${basename(absPath)}`)
          }
          if (targetEncoding === 'utf-8' && (meta[2] === '2' || meta[2] === '3') && detectTextEncoding(stageBuf) === 'utf-8-bom') {
            targetEncoding = 'utf-8-bom'
          }
        }

        writeFileSync(absPath, encodeTextForDisk(options.content, targetEncoding))
        const nextStat = statSync(absPath)

        if (options.stage) {
          await this.executor.exec({
            cwd: repoPath,
            args: withLiteralPathspecs(['add', '--', normalizedPath]),
            isWrite: true
          })
        }

        return {
          mtimeMs: nextStat.mtimeMs,
          staged: Boolean(options.stage)
        }
      }
    )
  }

  async checkConflictMarkers(repoPath: string, filePath: string): Promise<ConflictMarkerCheckResult> {
    return this.scheduler.runRead(repoPath, async () => {
      const normalizedPath = filePath.replace(/\\/g, '/')
      const absPath = resolveSafeRepoPath(repoPath, normalizedPath, {
        allowRoot: false,
        allowGitDir: false,
        followFinalSymlink: true
      })
      let st
      try {
        st = statSync(absPath)
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
          return { markerCount: 0, skipped: 'missing' }
        }
        throw err
      }
      if (!st.isFile()) return { markerCount: 0, skipped: 'missing' }
      if (st.size > MAX_TEXT_DIFF_BYTES) return { markerCount: 0, skipped: 'too-large' }
      const buf = readFileSync(absPath)
      if (looksBinaryBuffer(buf)) return { markerCount: 0, skipped: 'binary' }
      const decoded = decodeTextBuffer(buf)
      return { markerCount: countRemainingConflictMarkers(decoded.text) }
    })
  }

  private async resolveSafeIndexLockPath(repoPath: string): Promise<string> {
    const [lockPathRes, gitDirRes, commonDirRes] = await Promise.all([
      this.executor.exec({
        cwd: repoPath,
        args: ['rev-parse', '--git-path', 'index.lock'],
        isWrite: false,
        skipLog: true
      }),
      this.executor.exec({
        cwd: repoPath,
        args: ['rev-parse', '--git-dir'],
        isWrite: false,
        skipLog: true
      }),
      this.executor.exec({
        cwd: repoPath,
        args: ['rev-parse', '--git-common-dir'],
        isWrite: false,
        skipLog: true
      })
    ])
    const lockAbs = resolve(repoPath, lockPathRes.stdout.trim())
    if (basename(lockAbs).toLowerCase() !== 'index.lock') {
      throw new Error('PATH_ESCAPE: resolved lock path is not index.lock')
    }
    const allowedDirs = [
      resolve(repoPath, gitDirRes.stdout.trim()),
      resolve(repoPath, commonDirRes.stdout.trim())
    ]
    const norm = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p)
    const isInsideAllowed = allowedDirs.some((dir) => {
      const rel = relative(norm(dir), norm(lockAbs))
      return Boolean(rel) && !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`)
    })
    if (!isInsideAllowed) {
      throw new Error('PATH_ESCAPE: index.lock path escapes repository git metadata directory')
    }
    return lockAbs
  }

  async inspectIndexLock(repoPath: string): Promise<IndexLockInfo> {
    const lockPath = await this.resolveSafeIndexLockPath(repoPath)
    const hasActiveWriteTasks = this.scheduler.hasActiveWrites(repoPath)
    try {
      const lst = lstatSync(lockPath)
      if (!lst.isFile()) {
        return { exists: false, lockPath, hasActiveWriteTasks }
      }
      return {
        exists: true,
        lockPath,
        sizeBytes: lst.size,
        mtimeMs: lst.mtimeMs,
        ageMs: Math.max(0, Date.now() - lst.mtimeMs),
        hasActiveWriteTasks
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return { exists: false, lockPath, hasActiveWriteTasks }
      }
      throw err
    }
  }

  async removeStaleIndexLock(repoPath: string, expectedMtimeMs: number): Promise<void> {
    if (this.scheduler.hasActiveWrites(repoPath)) {
      throw new Error('LOCK_ACTIVE_INTERNAL: active internal write task')
    }
    const lockPath = await this.resolveSafeIndexLockPath(repoPath)
    let lst
    try {
      lst = lstatSync(lockPath)
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return
      throw err
    }
    if (lst.isSymbolicLink() || !lst.isFile()) {
      throw new Error('PATH_ESCAPE: index.lock is not a regular file')
    }
    if (Math.abs(lst.mtimeMs - expectedMtimeMs) > 2) {
      throw new Error('LOCK_CHANGED: index.lock mtime changed')
    }
    if (this.scheduler.hasActiveWrites(repoPath)) {
      throw new Error('LOCK_ACTIVE_INTERNAL: active internal write task')
    }
    unlinkSync(lockPath)
  }

  async workflowControl(repoPath: string, action: WorkflowControlAction): Promise<void> {
    const labelMap: Record<WorkflowControlAction, string> = {
      'merge-abort': '中止合并',
      'merge-continue': '继续合并',
      'rebase-abort': '中止变基',
      'rebase-continue': '继续变基',
      'rebase-skip': '跳过当前变基提交',
      'cherry-pick-abort': '中止拣选',
      'cherry-pick-continue': '继续拣选',
      'revert-abort': '中止撤销',
      'revert-continue': '继续撤销'
    }
    const continueActions = new Set<WorkflowControlAction>([
      'merge-continue',
      'rebase-continue',
      'cherry-pick-continue',
      'revert-continue'
    ])
    await this.scheduler.runWrite(repoPath, labelMap[action], async () => {
      if (continueActions.has(action)) {
        const status = await this.readStatusDirect(repoPath)
        if (status.conflicted.length > 0) {
          throw new Error('CONFLICTS_REMAIN: unresolved conflict files remain')
        }
      }
      const argsMap: Record<WorkflowControlAction, string[]> = {
        'merge-abort': ['merge', '--abort'],
        'merge-continue': ['-c', 'core.editor=true', 'merge', '--continue'],
        'rebase-abort': ['rebase', '--abort'],
        'rebase-continue': ['-c', 'core.editor=true', 'rebase', '--continue'],
        'rebase-skip': ['rebase', '--skip'],
        'cherry-pick-abort': ['cherry-pick', '--abort'],
        'cherry-pick-continue': ['-c', 'core.editor=true', 'cherry-pick', '--continue'],
        'revert-abort': ['revert', '--abort'],
        'revert-continue': ['-c', 'core.editor=true', 'revert', '--continue']
      }
      await this.executor.exec({
        cwd: repoPath,
        args: argsMap[action],
        isWrite: true
      })
    })
  }

  async addRemote(repoPath: string, name: string, url: string): Promise<void> {
    const cleanName = assertValidRefToken(name, 'remote')
    const cleanUrl = assertValidRefToken(url, 'remote URL')
    await this.scheduler.runWrite(repoPath, `添加远端 ${cleanName}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['remote', 'add', cleanName, cleanUrl],
        isWrite: true
      })
    })
  }

  async setRemoteUrl(repoPath: string, name: string, url: string): Promise<void> {
    const cleanName = assertValidRefToken(name, 'remote')
    const cleanUrl = assertValidRefToken(url, 'remote URL')
    await this.scheduler.runWrite(repoPath, `更新远端 ${cleanName}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['remote', 'set-url', cleanName, cleanUrl],
        isWrite: true
      })
    })
  }

  async removeRemote(repoPath: string, name: string): Promise<void> {
    const cleanName = assertValidRefToken(name, 'remote')
    await this.scheduler.runWrite(repoPath, `移除远端 ${cleanName}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['remote', 'remove', cleanName],
        isWrite: true
      })
    })
  }

  async addWorktree(
    repoPath: string,
    targetPath: string,
    branch: string,
    createNewBranch = false,
    startPoint?: string
  ): Promise<void> {
    const cleanBranch = assertValidRefToken(branch, 'branch')
    const cleanStart = startPoint?.trim()
      ? assertValidRefToken(startPoint, 'start point')
      : undefined
    await this.scheduler.runWrite(repoPath, `新建工作树`, async () => {
      const normalized = resolve(targetPath)
      const args = ['worktree', 'add']
      if (createNewBranch) {
        args.push('-b', cleanBranch, normalized)
        if (cleanStart) args.push(cleanStart)
      } else {
        args.push(normalized, cleanBranch)
      }
      await this.executor.exec({
        cwd: repoPath,
        args,
        isWrite: true
      })
    })
  }

  async removeWorktree(repoPath: string, worktreePath: string, force = false): Promise<void> {
    await this.scheduler.runWrite(repoPath, `移除工作树`, async () => {
      const args = ['worktree', 'remove']
      if (force) args.push('--force')
      args.push(worktreePath)
      await this.executor.exec({
        cwd: repoPath,
        args,
        isWrite: true
      })
    })
  }

  async pruneWorktrees(repoPath: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, '清理无效工作树', async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['worktree', 'prune'],
        isWrite: true
      })
    })
  }

  private async getDefaultRemote(repoPath: string): Promise<string> {
    const res = await this.executor.exec({
      cwd: repoPath,
      args: ['remote'],
      isWrite: false,
      skipLog: true
    })
    const remotes = res.stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (remotes.includes('origin')) return 'origin'
    if (remotes.length > 0) return remotes[0]
    throw new Error('does not appear to be a git repository remote configured')
  }

  async fetch(repoPath: string, remote?: string, options?: FetchOptions): Promise<void> {
    const cleanRemote = remote ? assertValidRefToken(remote, 'remote') : undefined
    const shouldPrune = options?.prune !== false
    await this.scheduler.runWrite(repoPath, '获取远程更新 (Fetch)', async () => {
      const args = cleanRemote ? ['fetch', '--progress', cleanRemote] : ['fetch', '--progress', '--all']
      if (shouldPrune) args.push('--prune')
      await this.executor.exec({
        cwd: repoPath,
        args,
        isWrite: true,
        timeoutMs: NETWORK_GIT_TIMEOUT_MS
      })
    })
  }

  async pull(repoPath: string, options?: PullOptions): Promise<void> {
    const strategy = options?.strategy ?? 'default'
    const autoStash = options?.autoStash
    await this.scheduler.runWrite(repoPath, '拉取远程更新 (Pull)', async () => {
      const args = ['pull', '--progress']
      if (strategy === 'ff-only') args.push('--ff-only')
      else if (strategy === 'merge') args.push('--no-rebase')
      else if (strategy === 'rebase') args.push('--rebase')

      if (autoStash === true) {
        args.push('--autostash')
      } else if (autoStash === false && (strategy === 'merge' || strategy === 'rebase')) {
        args.push('--no-autostash')
      }
      await this.executor.exec({
        cwd: repoPath,
        args,
        isWrite: true,
        timeoutMs: NETWORK_GIT_TIMEOUT_MS
      })
    })
  }

  async push(
    repoPath: string,
    options?: PushOptions
  ): Promise<void> {
    await this.scheduler.runWrite(repoPath, '推送到远程 (Push)', async () => {
      const status = await this.readStatusDirect(repoPath)
      const args = ['push']
      if (options?.forceWithLease) {
        const lease = options.lease
        if (!lease || !isFullOid(lease.expectedOid) || !status.branch || status.detached ||
            lease.localRef !== `refs/heads/${status.branch}`) {
          throw new Error('Force push requires a reviewed remote commit and the same active branch')
        }
        const upstream = await this.executor.exec({
          cwd: repoPath,
          args: ['for-each-ref', '--format=%(refname)%00%(upstream:remotename)%00%(upstream:remoteref)', lease.localRef],
          isWrite: false,
          skipLog: true
        })
        const [localRef, remote, remoteRef] = upstream.stdout.trimEnd().split('\0')
        if (localRef !== lease.localRef || !remote || remote === '.' || remote !== lease.remote ||
            !remoteRef?.startsWith('refs/heads/') || remoteRef !== lease.remoteRef) {
          throw new Error('The upstream changed after force push was reviewed')
        }
        args.push(`--force-with-lease=${remoteRef}:${lease.expectedOid}`, '--', remote, `${localRef}:${remoteRef}`)
      }
      if (!options?.forceWithLease && !status.upstream && status.branch && options?.setUpstream !== false) {
        let targetRemote = options?.remote ? assertValidRefToken(options.remote, 'remote') : ''
        if (!targetRemote) {
          const remotesRes = await this.executor.exec({
            cwd: repoPath,
            args: ['remote'],
            isWrite: false,
            skipLog: true
          })
          const remotes = remotesRes.stdout
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean)
          if (remotes.includes('origin')) {
            targetRemote = 'origin'
          } else if (remotes.length === 1) {
            targetRemote = remotes[0]
          } else if (remotes.length > 1) {
            throw new Error('REMOTE_REQUIRED: multiple remotes exist without origin')
          }
        }
        if (targetRemote) {
          args.push('-u', targetRemote, status.branch)
        }
      }
      await this.executor.exec({
        cwd: repoPath,
        args,
        isWrite: true,
        timeoutMs: NETWORK_GIT_TIMEOUT_MS
      })
    })
  }

  async getGlobalGitIdentity(): Promise<{ userName: string; userEmail: string }> {
    const cwd = process.cwd()
    const [nameRes, emailRes] = await Promise.all([
      this.executor.exec({
        cwd,
        args: ['config', '--global', '--get', 'user.name'],
        isWrite: false,
        allowNonZeroExit: true,
        skipLog: true
      }),
      this.executor.exec({
        cwd,
        args: ['config', '--global', '--get', 'user.email'],
        isWrite: false,
        allowNonZeroExit: true,
        skipLog: true
      })
    ])
    return {
      userName: nameRes.exitCode === 0 ? nameRes.stdout.trim() : '',
      userEmail: emailRes.exitCode === 0 ? emailRes.stdout.trim() : ''
    }
  }

  async setGlobalGitIdentity(identity: { userName: string; userEmail: string }): Promise<void> {
    const cwd = process.cwd()
    for (const [key, field] of [['user.name', identity.userName], ['user.email', identity.userEmail]]) {
      const value = field.trim()
      const result = await this.executor.exec({
        cwd,
        args: value ? ['config', '--global', key, value] : ['config', '--global', '--unset-all', key],
        isWrite: true,
        allowNonZeroExit: !value
      })
      if (result.exitCode !== 0 && result.exitCode !== 5) {
        throw new Error(result.stderr || `Unable to clear ${key}`)
      }
    }
  }

  async checkoutForgePr(
    repoPath: string,
    remoteName: string,
    fetchRef: string,
    localBranch: string,
    options?: ForgeCheckoutPrOptions
  ): Promise<ForgeCheckoutPrResult> {
    const cleanRemote = assertValidRefToken(remoteName, 'remote')
    const cleanFetchRef = assertValidRefToken(fetchRef, 'fetch ref')
    const cleanLocal = assertValidRefToken(localBranch, 'branch')
    const strategy = options?.strategy ?? 'safe'

    return this.scheduler.runWrite(repoPath, `检出 PR 分支 (${cleanLocal})`, async () => {
      const status = await this.readStatusDirect(repoPath)
      const activeFlow = describeActiveWorkflow(status)
      if (activeFlow) {
        throw new Error(
          `WORKFLOW_IN_PROGRESS: 当前处于${activeFlow}流程中，请先完成或中止后再检出 PR 分支。`
        )
      }

      // Fetch into FETCH_HEAD first so existing local branches are never overwritten by default.
      await this.executor.exec({
        cwd: repoPath,
        args: ['fetch', '--progress', cleanRemote, cleanFetchRef],
        isWrite: true,
        timeoutMs: NETWORK_GIT_TIMEOUT_MS
      })

      const prOidRes = await this.executor.exec({
        cwd: repoPath,
        args: ['rev-parse', '--verify', 'FETCH_HEAD'],
        isWrite: false,
        skipLog: true
      })
      const prOid = prOidRes.stdout.trim()

      const existsRes = await this.executor.exec({
        cwd: repoPath,
        args: ['show-ref', '--verify', '--quiet', `refs/heads/${cleanLocal}`],
        isWrite: false,
        allowNonZeroExit: true,
        skipLog: true
      })

      if (existsRes.exitCode !== 0) {
        await this.executor.exec({
          cwd: repoPath,
          args: ['switch', '-c', cleanLocal, 'FETCH_HEAD'],
          isWrite: true
        })
        return { status: 'checked-out', branch: cleanLocal, prOid }
      }

      const localOidRes = await this.executor.exec({
        cwd: repoPath,
        args: ['rev-parse', '--verify', `refs/heads/${cleanLocal}`],
        isWrite: false,
        skipLog: true
      })
      const localOid = localOidRes.stdout.trim()

      if (strategy === 'force') {
        if (options?.expectedLocalOid && options.expectedLocalOid !== localOid) {
          throw new Error('HEAD_CHANGED: local PR branch moved since confirmation')
        }
        if (status.branch === cleanLocal) {
          await this.executor.exec({
            cwd: repoPath,
            args: ['reset', '--keep', 'FETCH_HEAD'],
            isWrite: true
          })
        } else {
          await this.executor.exec({
            cwd: repoPath,
            args: ['branch', '-f', cleanLocal, 'FETCH_HEAD'],
            isWrite: true
          })
          await this.executor.exec({
            cwd: repoPath,
            args: ['switch', cleanLocal],
            isWrite: true
          })
        }
        return { status: 'checked-out', branch: cleanLocal, prOid }
      }

      // Safe mode: allow exact match or fast-forward without unique local commits.
      if (localOid === prOid) {
        if (status.branch !== cleanLocal) {
          await this.executor.exec({
            cwd: repoPath,
            args: ['switch', cleanLocal],
            isWrite: true
          })
        }
        return { status: 'checked-out', branch: cleanLocal, prOid }
      }

      const isAncestorRes = await this.executor.exec({
        cwd: repoPath,
        args: ['merge-base', '--is-ancestor', localOid, prOid],
        isWrite: false,
        allowNonZeroExit: true,
        skipLog: true
      })
      if (isAncestorRes.exitCode === 0) {
        // Switch BEFORE fast-forwarding so a blocked checkout never leaves the branch pointer moved.
        if (status.branch !== cleanLocal) {
          await this.executor.exec({
            cwd: repoPath,
            args: ['switch', cleanLocal],
            isWrite: true
          })
        }
        await this.executor.exec({
          cwd: repoPath,
          args: ['merge', '--ff-only', 'FETCH_HEAD'],
          isWrite: true
        })
        return { status: 'checked-out', branch: cleanLocal, prOid }
      }

      // Diverged local branch: find an unused alternative branch name and ask the user.
      const candidates = [
        `${cleanLocal}-${cleanRemote}`,
        ...Array.from({ length: 20 }, (_, i) => `${cleanLocal}-${i + 2}`)
      ]
      let suggestedBranch = `${cleanLocal}-${Date.now().toString(36)}`
      for (const candidate of candidates) {
        const cRes = await this.executor.exec({
          cwd: repoPath,
          args: ['show-ref', '--verify', '--quiet', `refs/heads/${candidate}`],
          isWrite: false,
          allowNonZeroExit: true,
          skipLog: true
        })
        if (cRes.exitCode !== 0) {
          suggestedBranch = candidate
          break
        }
      }

      return {
        status: 'conflict',
        branch: cleanLocal,
        localOid,
        prOid,
        suggestedBranch
      }
    })
  }

  private async hasHeadCommit(repoPath: string): Promise<boolean> {
    const res = await this.executor.exec({
      cwd: repoPath,
      args: ['rev-parse', '--verify', 'HEAD'],
      isWrite: false,
      allowNonZeroExit: true,
      skipLog: true
    })
    return res.exitCode === 0
  }
}
