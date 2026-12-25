import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type { CommandLogEntry } from '@shared/git-types'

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

export class GitExecutor {
  private logs: CommandLogEntry[] = []
  private listeners = new Set<LogListener>()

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

      child.on('error', (err) => {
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
