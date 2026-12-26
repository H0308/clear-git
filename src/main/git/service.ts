import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, relative, resolve } from 'node:path'
import type {
  BranchInfo,
  CommitDetail,
  CommitFileChange,
  CommitNode,
  CommitQueryOptions,
  ConflictResolutionStrategy,
  FileDiff,
  FileHistoryEntry,
  FileStatusKind,
  LastCommitMessage,
  PatchActionRequest,
  ReflogEntry,
  RemoteInfo,
  RepoAddResolution,
  RepoRefs,
  RepoStatus,
  RepoSummary,
  ResetMode,
  StashEntry,
  TagInfo,
  WorkflowControlAction,
  WorktreeInfo
} from '@shared/git-types'
import { GitExecutor } from './executor'
import { RepoTaskScheduler } from './scheduler'
import { parsePorcelainV2Status } from './parsers/status'
import {
  buildUntrackedFileDiff,
  getImageMime,
  isImageFile,
  parseUnifiedDiff
} from './parsers/diff'
import { buildPartialUnifiedPatch } from './patch'
import { parseRawLogAndBuildGraph } from './graph'

const MAX_TEXT_DIFF_BYTES = 2 * 1024 * 1024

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

  constructor(executor?: GitExecutor, scheduler?: RepoTaskScheduler) {
    this.executor = executor ?? new GitExecutor()
    this.scheduler = scheduler ?? new RepoTaskScheduler()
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

  async getStatus(repoPath: string, skipLog = false): Promise<RepoStatus> {
    return this.scheduler.runRead(repoPath, async () => {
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

      const gitDir = gitDirRes ? resolve(repoPath, gitDirRes.stdout.trim()) : undefined
      return parsePorcelainV2Status(repoPath, statusRes.stdout, gitDir)
    })
  }

  async getRefs(repoPath: string): Promise<RepoRefs> {
    return this.scheduler.runRead(repoPath, async () => {
      // `lstrip=2` instead of `:short`: `:short` makes git probe every ref name for ambiguity
      // (several file lookups per ref), which costs seconds on repos with thousands of remote
      // branches (vscode: 6.5k refs, 3.7s -> 0.5s). Stripping `refs/<kind>/` yields the same names
      // and is what branch/tag commands expect anyway (no `heads/` disambiguation prefix).
      const branchFormat =
        '%(refname:lstrip=2)%1f%(refname)%1f%(HEAD)%1f%(upstream:lstrip=2)%1f%(upstream:track)%1f%(objectname:short)%1f%(subject)%1f%(committerdate:iso-strict)%1e'
      const tagFormat =
        '%(refname:lstrip=2)%1f%(objectname:short)%1f%(*objectname:short)%1f%(objecttype)%1f%(contents:subject)%1f%(creatordate:iso-strict)%1e'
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

          list.push({
            name,
            fullName,
            isRemote,
            remoteName: isRemote ? name.split('/')[0] : undefined,
            current: !isRemote && headFlag,
            upstream,
            ahead: aheadMatch ? Number(aheadMatch[1]) : 0,
            behind: behindMatch ? Number(behindMatch[1]) : 0,
            commitHash,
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
          targetHash: peeledHash || hash,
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

      const remoteMap = new Map<string, RemoteInfo>()
      for (const line of remotesVerboseRes.stdout.split(/\r?\n/)) {
        const trimmed = line.trim()
        if (!trimmed) continue
        const match = trimmed.match(/^(\S+)\s+(.+?)\s+\((fetch|push)\)$/)
        if (!match) continue
        const [, name, url, kind] = match
        const existing = remoteMap.get(name) ?? { name, fetchUrl: url, pushUrl: url }
        if (kind === 'fetch') existing.fetchUrl = url
        else existing.pushUrl = url
        remoteMap.set(name, existing)
      }
      const remoteDetails = Array.from(remoteMap.values())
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
      const fullPath = join(repoPath, filePath)

      if (untracked && !staged) {
        if (!existsSync(fullPath)) {
          return parseUnifiedDiff('', filePath, 'untracked')
        }
        const st = statSync(fullPath)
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
        const buf = readFileSync(fullPath)
        return buildUntrackedFileDiff(filePath, buf, MAX_TEXT_DIFF_BYTES)
      }

      // Check file size on disk before generating giant text diff
      if (!staged && existsSync(fullPath) && !isImageFile(filePath)) {
        const st = statSync(fullPath)
        if (st.size > MAX_TEXT_DIFF_BYTES) {
          return {
            path: filePath,
            isBinary: false,
            isImage: false,
            isTooLarge: true,
            fileSizeBytes: st.size,
            status: 'modified',
            additions: 0,
            deletions: 0,
            hunks: [],
            language: 'plaintext'
          }
        }
      }

      const args = ['diff', `--unified=${Math.max(1, contextLines)}`, '--no-color']
      if (staged) args.push('--cached')
      if (ignoreWhitespace) args.push('-w')
      args.push('--', filePath)

      const res = await this.executor.exec({
        cwd: repoPath,
        args,
        isWrite: false,
        skipLog: true
      })

      const diff = parseUnifiedDiff(res.stdout, filePath)

      // Populate image previews when comparing image files
      if (diff.isImage) {
        const mime = getImageMime(filePath)
        const oldRef = staged ? `HEAD:${filePath}` : `:${filePath}`
        const oldBuf = await this.executor.execBuffer(repoPath, ['show', oldRef])
        if (oldBuf && oldBuf.length > 0) {
          diff.oldImageDataUrl = `data:${mime};base64,${oldBuf.toString('base64')}`
        }

        if (staged) {
          const newBuf = await this.executor.execBuffer(repoPath, ['show', `:${filePath}`])
          if (newBuf && newBuf.length > 0) {
            diff.newImageDataUrl = `data:${mime};base64,${newBuf.toString('base64')}`
          }
        } else if (existsSync(fullPath)) {
          const newBuf = readFileSync(fullPath)
          diff.newImageDataUrl = `data:${mime};base64,${newBuf.toString('base64')}`
        }
      }

      return diff
    })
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
          args: ['show', '--numstat', '--format=', '--first-parent', hash],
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

      const fields = metaRes.stdout.split('\x1f')
      const numstatMap = new Map<string, { additions: number; deletions: number; isBinary: boolean }>()

      for (const line of numstatRes.stdout.split(/\r?\n/)) {
        if (!line.trim()) continue
        const parts = line.split('\t')
        if (parts.length < 3) continue
        const isBinary = parts[0] === '-' && parts[1] === '-'
        const additions = isBinary ? 0 : Number(parts[0]) || 0
        const deletions = isBinary ? 0 : Number(parts[1]) || 0
        const filePath = parts.slice(2).join('\t').trim()
        numstatMap.set(filePath, { additions, deletions, isBinary })
      }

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
      const args = [
        'show',
        '--format=',
        `--unified=${Math.max(1, contextLines)}`,
        '--no-color',
        '--first-parent'
      ]
      if (ignoreWhitespace) args.push('-w')
      args.push(hash, '--', filePath)

      const res = await this.executor.exec({
        cwd: repoPath,
        args,
        isWrite: false,
        skipLog: true
      })

      const diff = parseUnifiedDiff(res.stdout, filePath)
      if (diff.isImage) {
        const mime = getImageMime(filePath)
        const [oldBuf, newBuf] = await Promise.all([
          this.executor.execBuffer(repoPath, ['show', `${hash}^:${filePath}`]),
          this.executor.execBuffer(repoPath, ['show', `${hash}:${filePath}`])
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
            args: ['stash', 'show', '--include-untracked', '--numstat', stashRef],
            isWrite: false,
            skipLog: true
          })
          .catch(() =>
            this.executor.exec({
              cwd: repoPath,
              args: ['stash', 'show', '--numstat', stashRef],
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

      const fields = metaRes.stdout.split('\x1f')
      const numstatMap = new Map<string, { additions: number; deletions: number; isBinary: boolean }>()
      for (const line of numstatRes.stdout.split(/\r?\n/)) {
        if (!line.trim()) continue
        const parts = line.split('\t')
        if (parts.length < 3) continue
        const isBinary = parts[0] === '-' && parts[1] === '-'
        numstatMap.set(parts.slice(2).join('\t').trim(), {
          additions: isBinary ? 0 : Number(parts[0]) || 0,
          deletions: isBinary ? 0 : Number(parts[1]) || 0,
          isBinary
        })
      }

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
      const args = ['diff', `--unified=${Math.max(1, contextLines)}`, '--no-color']
      if (ignoreWhitespace) args.push('-w')
      args.push(`${stashRef}^1`, stashRef, '--', filePath)

      const res = await this.executor.exec({
        cwd: repoPath,
        args,
        isWrite: false,
        allowNonZeroExit: true,
        skipLog: true
      })

      if (res.exitCode === 0 && res.stdout.trim()) {
        return parseUnifiedDiff(res.stdout, filePath)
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
        args: ['reflog', `-n`, `${limit}`, '--format=%H%x1f%h%x1f%gd%x1f%gs%x1f%aI%x1e'],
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
        const gs = parts[3]?.trim() || ''
        const date = parts[4]?.trim() || ''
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
        args: [
          'log',
          '--follow',
          '--name-status',
          `-n`,
          `${limit}`,
          '--format=__COMMIT__%x1f%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%s',
          '--',
          filePath
        ],
        isWrite: false,
        allowNonZeroExit: true,
        skipLog: true
      })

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
      await this.executor.exec({
        cwd: repoPath,
        args: ['add', '--', ...paths],
        isWrite: true
      })
    })
  }

  async unstageFiles(repoPath: string, paths: string[]): Promise<void> {
    if (paths.length === 0) return
    await this.scheduler.runWrite(repoPath, '取消暂存', async () => {
      // Works even on initial commit (unborn HEAD) by falling back to rm --cached
      const hasHead = await this.hasHeadCommit(repoPath)
      if (hasHead) {
        await this.executor.exec({
          cwd: repoPath,
          args: ['reset', 'HEAD', '--', ...paths],
          isWrite: true
        })
      } else {
        await this.executor.exec({
          cwd: repoPath,
          args: ['rm', '--cached', '--', ...paths],
          isWrite: true
        })
      }
    })
  }

  async stageAll(repoPath: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, '全部暂存', async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['add', '-A'],
        isWrite: true
      })
    })
  }

  async unstageAll(repoPath: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, '全部取消暂存', async () => {
      const hasHead = await this.hasHeadCommit(repoPath)
      if (hasHead) {
        await this.executor.exec({
          cwd: repoPath,
          args: ['reset', 'HEAD'],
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
    files: Array<{ path: string; untracked?: boolean }>
  ): Promise<void> {
    if (files.length === 0) return
    await this.scheduler.runWrite(repoPath, '丢弃工作区更改', async () => {
      const tracked = files.filter((f) => !f.untracked).map((f) => f.path)
      const untracked = files.filter((f) => f.untracked).map((f) => f.path)

      if (tracked.length > 0) {
        await this.executor.exec({
          cwd: repoPath,
          args: ['checkout', '--', ...tracked],
          isWrite: true
        })
      }
      for (const relPath of untracked) {
        const abs = resolve(repoPath, relPath)
        // Safety guard: ensure target stays inside repository root
        if (abs.startsWith(resolve(repoPath)) && existsSync(abs)) {
          rmSync(abs, { recursive: true, force: true })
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

    await this.scheduler.runWrite(req.repoPath, labelMap[req.action], async () => {
      const diffArgs = ['diff', '--unified=3', '--no-color']
      if (req.staged) diffArgs.push('--cached')
      diffArgs.push('--', req.filePath)

      const diffRes = await this.executor.exec({
        cwd: req.repoPath,
        args: diffArgs,
        isWrite: false,
        skipLog: true
      })

      const parsed = parseUnifiedDiff(diffRes.stdout, req.filePath)
      const hunk = parsed.hunks[req.hunkIndex]
      if (!hunk) {
        throw new Error('patch does not apply: hunk no longer exists')
      }

      const patchText = buildPartialUnifiedPatch({
        filePath: req.filePath,
        oldPath: parsed.oldPath,
        hunk,
        selectedLineIds: req.lineIds,
        mode: req.action
      })

      const applyArgs = ['apply', '--unidiff-zero', '--whitespace=nowarn']
      if (req.action === 'stage') {
        applyArgs.push('--cached')
      } else if (req.action === 'unstage') {
        applyArgs.push('-R', '--cached')
      } else {
        applyArgs.push('-R')
      }

      await this.executor.exec({
        cwd: req.repoPath,
        args: applyArgs,
        stdin: patchText,
        isWrite: true
      })
    })
  }

  async commit(
    repoPath: string,
    options: { subject: string; body?: string; amend?: boolean; pushAfter?: boolean }
  ): Promise<void> {
    await this.scheduler.runWrite(repoPath, options.amend ? '修改上次提交' : '提交更改', async () => {
      const subject = options.subject.trim()
      if (!subject) {
        throw new Error('Commit summary is required')
      }
      const message = options.body?.trim() ? `${subject}\n\n${options.body.trim()}` : subject
      const args = ['commit', '-m', message]
      if (options.amend) {
        args.push('--amend')
      }
      await this.executor.exec({
        cwd: repoPath,
        args,
        isWrite: true
      })
    })

    if (options.pushAfter) {
      await this.push(repoPath, { setUpstream: true })
    }
  }

  async checkout(repoPath: string, target: string, isRemoteBranch = false): Promise<void> {
    await this.scheduler.runWrite(repoPath, `切换到 ${target}`, async () => {
      if (isRemoteBranch) {
        const localName = target.includes('/') ? target.slice(target.indexOf('/') + 1) : target
        // If local branch already exists, switch directly; else create tracking branch
        const check = await this.executor.exec({
          cwd: repoPath,
          args: ['show-ref', '--verify', '--quiet', `refs/heads/${localName}`],
          isWrite: false,
          allowNonZeroExit: true,
          skipLog: true
        })
        if (check.exitCode === 0) {
          await this.executor.exec({
            cwd: repoPath,
            args: ['checkout', localName],
            isWrite: true
          })
        } else {
          await this.executor.exec({
            cwd: repoPath,
            args: ['checkout', '-b', localName, '--track', target],
            isWrite: true
          })
        }
        return
      }

      await this.executor.exec({
        cwd: repoPath,
        args: ['checkout', target],
        isWrite: true
      })
    })
  }

  async createBranch(
    repoPath: string,
    name: string,
    startPoint?: string,
    checkoutAfter = true
  ): Promise<void> {
    await this.scheduler.runWrite(repoPath, `新建分支 ${name}`, async () => {
      const args = checkoutAfter ? ['checkout', '-b', name] : ['branch', name]
      if (startPoint?.trim()) {
        args.push(startPoint.trim())
      }
      await this.executor.exec({
        cwd: repoPath,
        args,
        isWrite: true
      })
    })
  }

  async deleteBranch(repoPath: string, name: string, force = false): Promise<void> {
    await this.scheduler.runWrite(repoPath, `删除分支 ${name}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['branch', force ? '-D' : '-d', name],
        isWrite: true
      })
    })
  }

  async merge(repoPath: string, sourceRef: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, `合并 ${sourceRef}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['merge', sourceRef],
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
    await this.scheduler.runWrite(repoPath, `新建标签 ${name}`, async () => {
      const args = message?.trim()
        ? ['tag', '-a', name, targetHash, '-m', message.trim()]
        : ['tag', name, targetHash]
      await this.executor.exec({
        cwd: repoPath,
        args,
        isWrite: true
      })
    })
  }

  async deleteTag(repoPath: string, name: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, `删除标签 ${name}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['tag', '-d', name],
        isWrite: true
      })
    })
  }

  async cherryPick(repoPath: string, hash: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, `拣选提交 ${hash.slice(0, 7)}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['cherry-pick', hash],
        isWrite: true
      })
    })
  }

  async revertCommit(repoPath: string, hash: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, `撤销提交 ${hash.slice(0, 7)}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['revert', '--no-edit', hash],
        isWrite: true
      })
    })
  }

  async resetToCommit(repoPath: string, hash: string, mode: ResetMode): Promise<void> {
    await this.scheduler.runWrite(repoPath, `重置分支 (${mode})`, async () => {
      if (mode === 'soft' && (hash === 'HEAD~1' || hash === '__UNBORN_HEAD__')) {
        const hasTarget =
          hash === 'HEAD~1'
            ? (
                await this.executor.exec({
                  cwd: repoPath,
                  args: ['rev-parse', '--verify', '--quiet', 'HEAD~1'],
                  isWrite: false,
                  skipLog: true,
                  allowNonZeroExit: true
                })
              ).exitCode === 0
            : false

        if (!hasTarget) {
          // Undo initial/root commit: delete the current branch ref so HEAD returns to unborn
          // while keeping every file intact in the staging area (index) and working tree.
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
          await this.executor.exec({
            cwd: repoPath,
            args: ['update-ref', '-d', refName],
            isWrite: true
          })
          return
        }
      }

      await this.executor.exec({
        cwd: repoPath,
        args: ['reset', `--${mode}`, hash],
        isWrite: true
      })
    })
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
      if (options.paths && options.paths.length > 0) {
        args.push('--', ...options.paths)
      }
      await this.executor.exec({
        cwd: repoPath,
        args,
        isWrite: true
      })
    })
  }

  async stashApply(repoPath: string, stashRef: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, `应用储藏 ${stashRef}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['stash', 'apply', stashRef],
        isWrite: true
      })
    })
  }

  async stashPop(repoPath: string, stashRef: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, `弹出储藏 ${stashRef}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['stash', 'pop', stashRef],
        isWrite: true
      })
    })
  }

  async stashDrop(repoPath: string, stashRef: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, `删除储藏 ${stashRef}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['stash', 'drop', stashRef],
        isWrite: true
      })
    })
  }

  async stashBranch(repoPath: string, branchName: string, stashRef: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, `从储藏建分支 ${branchName}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['stash', 'branch', branchName.trim(), stashRef],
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

  async cloneRepo(url: string, parentDir: string, folderName?: string): Promise<RepoSummary> {
    const cleanUrl = url.trim()
    if (!cleanUrl) throw new Error('Repository URL is required')
    const derived =
      folderName?.trim() ||
      cleanUrl
        .replace(/[/\\]+$/, '')
        .split(/[/\\:]/)
        .pop()
        ?.replace(/\.git$/i, '') ||
      'cloned-repo'
    const targetPath = resolve(parentDir, derived)
    mkdirSync(resolve(parentDir), { recursive: true })
    await this.executor.exec({
      cwd: resolve(parentDir),
      args: ['clone', cleanUrl, targetPath],
      isWrite: true
    })
    return this.getRepoSummary(targetPath)
  }

  async initRepo(targetDir: string, initialBranch = 'main'): Promise<RepoSummary> {
    const normalized = resolve(targetDir)
    mkdirSync(normalized, { recursive: true })
    await this.executor.exec({
      cwd: normalized,
      args: ['init', '-b', initialBranch.trim() || 'main'],
      isWrite: true
    })
    return this.getRepoSummary(normalized)
  }

  async renameBranch(repoPath: string, oldName: string, newName: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, `重命名分支 ${oldName}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['branch', '-m', oldName, newName.trim()],
        isWrite: true
      })
    })
  }

  async deleteRemoteBranch(
    repoPath: string,
    remoteName: string,
    branchName: string
  ): Promise<void> {
    await this.scheduler.runWrite(repoPath, `删除远程分支 ${remoteName}/${branchName}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['push', remoteName, '--delete', branchName],
        isWrite: true
      })
    })
  }

  async rebase(repoPath: string, targetRef: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, `变基到 ${targetRef}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['rebase', targetRef],
        isWrite: true
      })
    })
  }

  async pushTag(repoPath: string, tagName: string, remote?: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, `推送标签 ${tagName}`, async () => {
      const targetRemote = remote || (await this.getDefaultRemote(repoPath))
      await this.executor.exec({
        cwd: repoPath,
        args: ['push', targetRemote, `refs/tags/${tagName}`],
        isWrite: true
      })
    })
  }

  async pushAllTags(repoPath: string, remote?: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, '推送全部标签', async () => {
      const targetRemote = remote || (await this.getDefaultRemote(repoPath))
      await this.executor.exec({
        cwd: repoPath,
        args: ['push', targetRemote, '--tags'],
        isWrite: true
      })
    })
  }

  async deleteRemoteTag(repoPath: string, tagName: string, remote?: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, `删除远程标签 ${tagName}`, async () => {
      const targetRemote = remote || (await this.getDefaultRemote(repoPath))
      await this.executor.exec({
        cwd: repoPath,
        args: ['push', targetRemote, '--delete', `refs/tags/${tagName}`],
        isWrite: true
      })
    })
  }

  async addToGitignore(repoPath: string, pattern: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, `写入 .gitignore`, async () => {
      const cleanPattern = pattern.trim().replace(/\\/g, '/')
      if (!cleanPattern) return
      const ignorePath = join(repoPath, '.gitignore')
      let content = existsSync(ignorePath) ? readFileSync(ignorePath, 'utf-8') : ''
      const existingLines = content.split(/\r?\n/).map((l) => l.trim())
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
      await this.executor.exec({
        cwd: repoPath,
        args: ['checkout', strategy === 'ours' ? '--ours' : '--theirs', '--', filePath],
        isWrite: true
      })
      await this.executor.exec({
        cwd: repoPath,
        args: ['add', '--', filePath],
        isWrite: true
      })
    })
  }

  async workflowControl(repoPath: string, action: WorkflowControlAction): Promise<void> {
    const labelMap: Record<WorkflowControlAction, string> = {
      'merge-abort': '中止合并',
      'rebase-abort': '中止变基',
      'rebase-continue': '继续变基',
      'cherry-pick-abort': '中止拣选',
      'revert-abort': '中止撤销'
    }
    await this.scheduler.runWrite(repoPath, labelMap[action], async () => {
      const argsMap: Record<WorkflowControlAction, string[]> = {
        'merge-abort': ['merge', '--abort'],
        'rebase-abort': ['rebase', '--abort'],
        'rebase-continue': ['-c', 'core.editor=true', 'rebase', '--continue'],
        'cherry-pick-abort': ['cherry-pick', '--abort'],
        'revert-abort': ['revert', '--abort']
      }
      await this.executor.exec({
        cwd: repoPath,
        args: argsMap[action],
        isWrite: true
      })
    })
  }

  async addRemote(repoPath: string, name: string, url: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, `添加远端 ${name}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['remote', 'add', name.trim(), url.trim()],
        isWrite: true
      })
    })
  }

  async setRemoteUrl(repoPath: string, name: string, url: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, `更新远端 ${name}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['remote', 'set-url', name.trim(), url.trim()],
        isWrite: true
      })
    })
  }

  async removeRemote(repoPath: string, name: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, `移除远端 ${name}`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['remote', 'remove', name.trim()],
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
    await this.scheduler.runWrite(repoPath, `新建工作树`, async () => {
      const normalized = resolve(targetPath)
      const args = ['worktree', 'add']
      if (createNewBranch) {
        args.push('-b', branch.trim(), normalized)
        if (startPoint?.trim()) args.push(startPoint.trim())
      } else {
        args.push(normalized, branch.trim())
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

  async fetch(repoPath: string, remote?: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, '获取远程更新 (Fetch)', async () => {
      const args = remote ? ['fetch', remote, '--prune'] : ['fetch', '--all', '--prune']
      await this.executor.exec({
        cwd: repoPath,
        args,
        isWrite: true
      })
    })
  }

  async pull(repoPath: string): Promise<void> {
    await this.scheduler.runWrite(repoPath, '拉取远程更新 (Pull)', async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['pull'],
        isWrite: true
      })
    })
  }

  async push(
    repoPath: string,
    options?: { forceWithLease?: boolean; setUpstream?: boolean }
  ): Promise<void> {
    await this.scheduler.runWrite(repoPath, '推送到远程 (Push)', async () => {
      const status = await this.getStatus(repoPath, true)
      const args = ['push']
      if (options?.forceWithLease) {
        args.push('--force-with-lease')
      }
      if (!status.upstream && status.branch && options?.setUpstream !== false) {
        const remotesRes = await this.executor.exec({
          cwd: repoPath,
          args: ['remote'],
          isWrite: false,
          skipLog: true
        })
        const firstRemote = remotesRes.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0]
        if (firstRemote) {
          args.push('-u', firstRemote, status.branch)
        }
      }
      await this.executor.exec({
        cwd: repoPath,
        args,
        isWrite: true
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
    if (identity.userName.trim()) {
      await this.executor.exec({
        cwd,
        args: ['config', '--global', 'user.name', identity.userName.trim()],
        isWrite: true
      })
    }
    if (identity.userEmail.trim()) {
      await this.executor.exec({
        cwd,
        args: ['config', '--global', 'user.email', identity.userEmail.trim()],
        isWrite: true
      })
    }
  }

  async checkoutForgePr(
    repoPath: string,
    remoteName: string,
    fetchRef: string,
    localBranch: string
  ): Promise<string> {
    await this.scheduler.runWrite(repoPath, `检出 PR 分支 (${localBranch})`, async () => {
      await this.executor.exec({
        cwd: repoPath,
        args: ['fetch', remoteName, `${fetchRef}:refs/heads/${localBranch}`, '--force'],
        isWrite: true
      })
      await this.executor.exec({
        cwd: repoPath,
        args: ['checkout', localBranch],
        isWrite: true
      })
    })
    return localBranch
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
