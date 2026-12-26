import { AsyncLocalStorage } from 'node:async_hooks'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type { CommandLogEntry } from '@shared/git-types'

/** Marks reads started on behalf of the renderer's *active* repository (see `runForegroundRead`). */
interface ForegroundScope {
  repoKey: string
}

interface ForegroundChild {
  repoKey: string
  child: ChildProcess
  canceled: boolean
}

const normRepoKey = (p: string) => p.replace(/[\\/]+$/, '').toLowerCase()

export interface GitExecOptions {
  cwd: string
  args: string[]
  isWrite?: boolean
  stdin?: string
  allowNonZeroExit?: boolean
  maxOutputBytes?: number
  skipLog?: boolean
}

export interface GitExecResult {
  stdout: string
  stderr: string
  exitCode: number
  durationMs: number
  command: string
}

export class GitCommandError extends Error {
  readonly exitCode: number
  readonly stderr: string
  readonly stdout: string
  readonly command: string

  constructor(message: string, exitCode: number, stdout: string, stderr: string, command: string) {
    super(message)
    this.name = 'GitCommandError'
    this.exitCode = exitCode
    this.stdout = stdout
    this.stderr = stderr
    this.command = command
  }
}

type LogListener = (entry: CommandLogEntry) => void

const MAX_LOG_HISTORY = 300
const MAX_LOG_TEXT_LEN = 4000

function truncateLog(text: string): string {
  if (text.length <= MAX_LOG_TEXT_LEN) return text
  return `${text.slice(0, MAX_LOG_TEXT_LEN)}\n... (${text.length - MAX_LOG_TEXT_LEN} chars truncated)`
}

function formatArgForDisplay(arg: string): string {
  if (/[\s"'`\\]/.test(arg)) {
    return `"${arg.replace(/"/g, '\\"')}"`
  }
  return arg
}

/** Rejection of a foreground read killed because the user moved on to another repository. */
export class GitReadCanceledError extends Error {
  constructor(readonly command: string) {
    super('Git read canceled: superseded by another repository')
    this.name = 'GitReadCanceledError'
  }
}

export class GitExecutor {
  private logs: CommandLogEntry[] = []
  private listeners = new Set<LogListener>()
  private readonly foregroundScope = new AsyncLocalStorage<ForegroundScope>()
  private readonly foregroundChildren = new Set<ForegroundChild>()

  /**
   * Runs `task` as a foreground read of `repoPath` (the repository the renderer is showing). Any
   * still-running foreground reads of *other* repositories are killed first: their results would be
   * discarded anyway, and during rapid repo switching they otherwise pile up and starve the git
   * processes of the repository the user actually landed on. Only reads are tracked; they run with
   * `--no-optional-locks`, so killing them never leaves `index.lock` behind. Background reads (rail
   * summaries, forge, avatars) never enter this scope and are never canceled.
   */
  runForegroundRead<T>(repoPath: string, task: () => Promise<T>): Promise<T> {
    const repoKey = normRepoKey(repoPath)
    for (const fc of this.foregroundChildren) {
      if (fc.repoKey !== repoKey && !fc.canceled) {
        fc.canceled = true
        fc.child.kill()
      }
    }
    return this.foregroundScope.run({ repoKey }, task)
  }

  subscribeLogs(listener: LogListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getLogs(repoPath?: string): CommandLogEntry[] {
    if (!repoPath) return [...this.logs]
    return this.logs.filter((item) => item.repoPath === repoPath)
  }

  clearLogs(): void {
    this.logs = []
  }

  private emitLog(entry: CommandLogEntry): void {
    const idx = this.logs.findIndex((item) => item.id === entry.id)
    if (idx >= 0) {
      this.logs[idx] = entry
    } else {
      this.logs.push(entry)
      if (this.logs.length > MAX_LOG_HISTORY) {
        this.logs.splice(0, this.logs.length - MAX_LOG_HISTORY)
      }
    }
    for (const listener of this.listeners) {
      listener(entry)
    }
  }

  async exec(options: GitExecOptions): Promise<GitExecResult> {
    const {
      cwd,
      args,
      isWrite = false,
      stdin,
      allowNonZeroExit = false,
      maxOutputBytes = 12 * 1024 * 1024,
      skipLog = false
    } = options

    const prefixArgs = ['-c', 'core.quotepath=false', '-c', 'i18n.logOutputEncoding=utf-8']
    if (!isWrite) {
      prefixArgs.unshift('--no-optional-locks')
    }
    const finalArgs = [...prefixArgs, ...args]
    const displayCommand = `git ${finalArgs.map(formatArgForDisplay).join(' ')}`
    const startedAt = Date.now()
    const id = randomUUID()

    if (!skipLog) {
      this.emitLog({
        id,
        repoPath: cwd,
        command: displayCommand,
        args: finalArgs,
        cwd,
        startedAt,
        durationMs: 0,
        exitCode: null,
        stdout: '',
        stderr: '',
        isWrite,
        status: 'running'
      })
    }

    return new Promise<GitExecResult>((resolve, reject) => {
      const child = spawn('git', finalArgs, {
        cwd,
        windowsHide: true,
        env: {
          ...process.env,
          GIT_PAGER: 'cat',
          GIT_TERMINAL_PROMPT: '0'
        }
      })

      // Foreground reads of the active repo can be killed by a switch to another repository
      const scope = isWrite ? undefined : this.foregroundScope.getStore()
      const tracked: ForegroundChild | null = scope
        ? { repoKey: scope.repoKey, child, canceled: false }
        : null
      if (tracked) this.foregroundChildren.add(tracked)

      const stdoutChunks: Buffer[] = []
      const stderrChunks: Buffer[] = []
      let stdoutSize = 0
      let stderrSize = 0

      child.stdout.on('data', (chunk: Buffer) => {
        if (stdoutSize < maxOutputBytes) {
          stdoutChunks.push(chunk)
          stdoutSize += chunk.length
        }
      })

      child.stderr.on('data', (chunk: Buffer) => {
        if (stderrSize < maxOutputBytes) {
          stderrChunks.push(chunk)
          stderrSize += chunk.length
        }
      })

      // A killed read must settle as "canceled" (quietly logged), never as a git failure
      let canceledSettled = false
      const settleCanceled = (): boolean => {
        if (!tracked) return false
        this.foregroundChildren.delete(tracked)
        if (!tracked.canceled) return false
        // `error` and `close` can both fire for a killed child: settle once
        if (canceledSettled) return true
        canceledSettled = true
        if (!skipLog) {
          this.emitLog({
            id,
            repoPath: cwd,
            command: displayCommand,
            args: finalArgs,
            cwd,
            startedAt,
            durationMs: Date.now() - startedAt,
            exitCode: null,
            stdout: '',
            stderr: '',
            isWrite,
            status: 'canceled'
          })
        }
        reject(new GitReadCanceledError(displayCommand))
        return true
      }
      // The pipe may break when a read is killed; never let that surface as an unhandled error
      child.stdin.on('error', () => {})

      child.on('error', (err) => {
        if (settleCanceled()) return
        const durationMs = Date.now() - startedAt
        if (!skipLog) {
          this.emitLog({
            id,
            repoPath: cwd,
            command: displayCommand,
            args: finalArgs,
            cwd,
            startedAt,
            durationMs,
            exitCode: -1,
            stdout: '',
            stderr: err.message,
            isWrite,
            status: 'error'
          })
        }
        reject(new GitCommandError(err.message, -1, '', err.message, displayCommand))
      })

      child.on('close', (code) => {
        if (settleCanceled()) return
        const exitCode = code ?? -1
        const durationMs = Date.now() - startedAt
        const stdout = Buffer.concat(stdoutChunks).toString('utf-8')
        const stderr = Buffer.concat(stderrChunks).toString('utf-8')
        const ok = exitCode === 0 || allowNonZeroExit

        if (!skipLog) {
          this.emitLog({
            id,
            repoPath: cwd,
            command: displayCommand,
            args: finalArgs,
            cwd,
            startedAt,
            durationMs,
            exitCode,
            stdout: truncateLog(stdout),
            stderr: truncateLog(stderr),
            isWrite,
            status: ok ? 'success' : 'error'
          })
        }

        if (!ok) {
          const message = stderr.trim() || stdout.trim() || `git exited with code ${exitCode}`
          reject(new GitCommandError(message, exitCode, stdout, stderr, displayCommand))
          return
        }

        resolve({
          stdout,
          stderr,
          exitCode,
          durationMs,
          command: displayCommand
        })
      })

      if (stdin !== undefined) {
        child.stdin.write(stdin, 'utf-8')
      }
      child.stdin.end()
    })
  }

  async execBuffer(cwd: string, args: string[]): Promise<Buffer | null> {
    const finalArgs = ['--no-optional-locks', '-c', 'core.quotepath=false', ...args]
    return new Promise((resolve) => {
      const child = spawn('git', finalArgs, {
        cwd,
        windowsHide: true,
        env: { ...process.env, GIT_PAGER: 'cat', GIT_TERMINAL_PROMPT: '0' }
      })
      const chunks: Buffer[] = []
      let total = 0
      const limit = 8 * 1024 * 1024
      child.stdout.on('data', (chunk: Buffer) => {
        if (total < limit) {
          chunks.push(chunk)
          total += chunk.length
        }
      })
      child.on('error', () => resolve(null))
      child.on('close', (code) => {
        if (code !== 0) {
          resolve(null)
          return
        }
        resolve(Buffer.concat(chunks))
      })
      child.stdin.end()
    })
  }
}
