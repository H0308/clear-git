import { existsSync } from 'node:fs'
import { join } from 'node:path'
import chokidar, { type FSWatcher } from 'chokidar'
import type { RefreshScope, RepoChangeEvent } from '@shared/git-types'

type RepoChangeListener = (event: RepoChangeEvent) => void

export class RepoWatcher {
  private activeRepoPath: string | null = null
  private worktreeWatcher: FSWatcher | null = null
  private gitMetaWatcher: FSWatcher | null = null
  private pendingScopes = new Set<RefreshScope>()
  private timer: NodeJS.Timeout | null = null
  private listeners = new Set<RepoChangeListener>()

  subscribe(listener: RepoChangeListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private scheduleEmit(repoPath: string, scopes: RefreshScope[]): void {
    for (const s of scopes) {
      this.pendingScopes.add(s)
    }
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      if (this.activeRepoPath !== repoPath || this.pendingScopes.size === 0) return
      const event: RepoChangeEvent = {
        repoPath,
        scopes: Array.from(this.pendingScopes),
        timestamp: Date.now()
      }
      this.pendingScopes.clear()
      for (const listener of this.listeners) {
        listener(event)
      }
    }, 280)
  }

  async watch(repoPath: string | null): Promise<void> {
    if (this.activeRepoPath === repoPath) return
    await this.close()
    this.activeRepoPath = repoPath
    if (!repoPath || !existsSync(repoPath)) return

    const gitDir = join(repoPath, '.git')

    // 1. Watch working tree files (ignore .git and heavy dependency/build directories)
    this.worktreeWatcher = chokidar.watch(repoPath, {
      ignoreInitial: true,
      persistent: true,
      depth: 8,
      ignored: [
        /(^|[/\\])\.git([/\\]|$)/,
        /(^|[/\\])node_modules([/\\]|$)/,
        /(^|[/\\])\.pnpm-store([/\\]|$)/,
        /(^|[/\\])(dist|out|build|release|target|\.next|\.nuxt|\.sandbox)([/\\]|$)/
      ],
      awaitWriteFinish: {
        stabilityThreshold: 120,
        pollInterval: 50
      }
    })

    const onWorktreeChange = (): void => {
      this.scheduleEmit(repoPath, ['status'])
    }
    this.worktreeWatcher
      .on('add', onWorktreeChange)
      .on('change', onWorktreeChange)
      .on('unlink', onWorktreeChange)
      .on('error', () => {
        // Swallow transient watcher permission errors
      })

    // 2. Watch key .git metadata paths for index, HEAD, refs, stash, and merge state
    if (existsSync(gitDir)) {
      const metaTargets = [
        join(gitDir, 'HEAD'),
        join(gitDir, 'index'),
        join(gitDir, 'packed-refs'),
        join(gitDir, 'MERGE_HEAD'),
        join(gitDir, 'REBASE_HEAD'),
        join(gitDir, 'CHERRY_PICK_HEAD'),
        join(gitDir, 'refs'),
        join(gitDir, 'logs', 'refs', 'stash')
      ].filter((p) => existsSync(p) || p.endsWith('HEAD') || p.endsWith('index') || p.endsWith('refs'))

      this.gitMetaWatcher = chokidar.watch(metaTargets, {
        ignoreInitial: true,
        persistent: true,
        depth: 5
      })

      const onMetaChange = (changedPath: string): void => {
        const normalized = changedPath.replace(/\\/g, '/')
        if (normalized.endsWith('/index')) {
          this.scheduleEmit(repoPath, ['status'])
        } else if (normalized.includes('/stash')) {
          this.scheduleEmit(repoPath, ['refs', 'stashes'])
        } else {
          this.scheduleEmit(repoPath, ['status', 'refs', 'history', 'stashes'])
        }
      }

      this.gitMetaWatcher
        .on('add', onMetaChange)
        .on('change', onMetaChange)
        .on('unlink', onMetaChange)
        .on('error', () => {
          // Ignore transient lock-file rename races inside .git
        })
    }
  }

  async close(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.pendingScopes.clear()
    const closers: Array<Promise<void>> = []
    if (this.worktreeWatcher) {
      closers.push(this.worktreeWatcher.close())
      this.worktreeWatcher = null
    }
    if (this.gitMetaWatcher) {
      closers.push(this.gitMetaWatcher.close())
      this.gitMetaWatcher = null
    }
    await Promise.allSettled(closers)
  }
}
