import { existsSync, watch as fsWatch } from 'node:fs'
import { relative, resolve } from 'node:path'
import chokidar, { type FSWatcher } from 'chokidar'
import type { RefreshScope, RepoChangeEvent } from '@shared/git-types'
import type { GitExecutor } from './executor'

type RepoChangeListener = (event: RepoChangeEvent) => void

/** Quiet period before (re)building watchers for a newly selected repository */
const REBUILD_DELAY_MS = 400

/** Working-tree paths whose changes never affect what the app shows (.git is watched separately) */
const WORKTREE_IGNORED = [
  /(^|[/\\])\.git([/\\]|$)/,
  /(^|[/\\])node_modules([/\\]|$)/,
  /(^|[/\\])\.pnpm-store([/\\]|$)/,
  /(^|[/\\])(dist|out|build|release|target|\.next|\.nuxt|\.sandbox)([/\\]|$)/
]

const isIgnoredWorktreePath = (path: string): boolean =>
  WORKTREE_IGNORED.some((pattern) => pattern.test(path))

/**
 * On Windows and macOS the working tree uses Node's native recursive `fs.watch`: one OS handle
 * (ReadDirectoryChangesW / FSEvents) and no initial walk. chokidar 3 instead opens a watcher per
 * directory and stats the whole tree up front on the main process, which stalls IPC for seconds on
 * big repos (vscode: ~4.7k directories). Linux's recursive mode is itself a JS tree walk with one
 * inotify watch per directory, so chokidar stays there.
 */
const NATIVE_RECURSIVE_WATCH = process.platform === 'win32' || process.platform === 'darwin'

interface ClosableWatcher {
  close(): void | Promise<void>
}

export class RepoWatcher {
  /** Repository whose watchers are currently built (events are only emitted for it) */
  private activeRepoPath: string | null = null
  /** Latest repository requested via `watch()` (may not be built yet) */
  private targetRepoPath: string | null = null
  private generation = 0
  private rebuildTimer: NodeJS.Timeout | null = null
  private worktreeWatcher: ClosableWatcher | null = null
  private gitMetaWatcher: FSWatcher | null = null
  private pendingScopes = new Set<RefreshScope>()
  private timer: NodeJS.Timeout | null = null
  private listeners = new Set<RepoChangeListener>()

  constructor(private readonly executor: GitExecutor) {}

  subscribe(listener: RepoChangeListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private scheduleEmit(repoPath: string, scopes: RefreshScope[]): void {
    if (this.activeRepoPath !== repoPath) return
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

  /**
   * Points the watcher at `repoPath`. The old watchers close right away, but the new ones are only
   * built once the target has been stable for `REBUILD_DELAY_MS`: building a chokidar watcher scans
   * the whole working tree on the main process (slow on large repos on Windows), and rapid repo
   * switching would otherwise rebuild — and stall IPC — for every repo clicked through. Last call
   * wins; a generation counter also stops overlapping calls from each building (and leaking) one.
   */
  async watch(repoPath: string | null): Promise<void> {
    if (this.targetRepoPath === repoPath) return
    this.targetRepoPath = repoPath
    const closing = this.close()
    const generation = this.generation
    await closing
    if (generation !== this.generation || !repoPath) return

    this.rebuildTimer = setTimeout(() => {
      this.rebuildTimer = null
      if (generation !== this.generation) return
      void this.build(repoPath, generation)
    }, REBUILD_DELAY_MS)
  }

  private async build(repoPath: string, generation: number): Promise<void> {
    this.activeRepoPath = repoPath
    if (!existsSync(repoPath)) return

    // 1. Watch working tree files (ignore .git and heavy dependency/build directories)
    const onWorktreeChange = (): void => {
      this.scheduleEmit(repoPath, ['status'])
    }

    if (NATIVE_RECURSIVE_WATCH) {
      try {
        const watcher = fsWatch(repoPath, { recursive: true, persistent: true }, (_event, filename) => {
          // `filename` is relative to the repo root; null when the OS doesn't report it
          if (filename && isIgnoredWorktreePath(filename)) return
          onWorktreeChange()
        })
        watcher.on('error', () => {
          // Swallow transient watcher permission errors (e.g. the repo folder being removed)
        })
        this.worktreeWatcher = watcher
      } catch {
        // The folder disappeared between the existence check and the watch call
      }
    } else {
      this.worktreeWatcher = chokidar
        .watch(repoPath, {
          ignoreInitial: true,
          persistent: true,
          depth: 8,
          // Match repository entries, not directory names above the repository root.
          ignored: (path: string) => isIgnoredWorktreePath(relative(repoPath, path)),
          awaitWriteFinish: {
            stabilityThreshold: 120,
            pollInterval: 50
          }
        })
        .on('add', onWorktreeChange)
        .on('change', onWorktreeChange)
        .on('unlink', onWorktreeChange)
        .on('error', () => {
          // Swallow transient watcher permission errors
        })
    }

    const metadata = [
      'HEAD', 'index', 'packed-refs', 'MERGE_HEAD', 'REBASE_HEAD',
      'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'refs', 'refs/stash', 'logs/refs/stash',
      'rebase-merge', 'rebase-apply'
    ]
    const result = await this.executor.exec({
      cwd: repoPath,
      args: ['rev-parse', ...metadata.flatMap((entry) => ['--git-path', entry])],
      isWrite: false,
      skipLog: true
    }).catch(() => null)
    if (generation !== this.generation || !result) return
    const metaTargets = result.stdout.replace(/\r?\n$/, '').split(/\r?\n/)
    if (metaTargets.length === metadata.length) {
      const paths = new Map(metadata.map((name, index) => [name, resolve(repoPath, metaTargets[index])]))
      const indexPath = paths.get('index')
      const stashRefPath = paths.get('refs/stash')
      const stashLogPath = paths.get('logs/refs/stash')

      this.gitMetaWatcher = chokidar.watch([...paths.values()], {
        ignoreInitial: true,
        persistent: true,
        disableGlobbing: true
      })

      const onMetaChange = (changedPath: string): void => {
        const absolutePath = resolve(changedPath)
        if (absolutePath === indexPath) {
          this.scheduleEmit(repoPath, ['status'])
        } else if (absolutePath === stashRefPath || absolutePath === stashLogPath) {
          this.scheduleEmit(repoPath, ['refs', 'stashes'])
        } else {
          this.scheduleEmit(repoPath, ['status', 'refs', 'history', 'stashes'])
        }
      }

      this.gitMetaWatcher
        .on('add', onMetaChange)
        .on('addDir', onMetaChange)
        .on('change', onMetaChange)
        .on('unlink', onMetaChange)
        .on('unlinkDir', onMetaChange)
        .on('error', () => {
          // Ignore transient lock-file rename races inside .git
        })
    }
  }

  async close(): Promise<void> {
    this.generation += 1
    if (this.rebuildTimer) {
      clearTimeout(this.rebuildTimer)
      this.rebuildTimer = null
    }
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.activeRepoPath = null
    this.pendingScopes.clear()
    const closers: Array<Promise<void>> = []
    if (this.worktreeWatcher) {
      closers.push(Promise.resolve(this.worktreeWatcher.close()))
      this.worktreeWatcher = null
    }
    if (this.gitMetaWatcher) {
      closers.push(this.gitMetaWatcher.close())
      this.gitMetaWatcher = null
    }
    await Promise.allSettled(closers)
  }
}
