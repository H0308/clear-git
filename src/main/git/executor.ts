import { AsyncLocalStorage } from 'node:async_hooks'
import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { StringDecoder } from 'node:string_decoder'
import type { CommandLogEntry } from '@shared/git-types'
import type { GitProxyInjection } from '../network/proxy'

const NETWORK_GIT_SUBCOMMANDS = new Set(['clone', 'fetch', 'pull', 'push', 'ls-remote', 'submodule'])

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

export interface GitCloneAuth {
  username: string
  token: string
}

export interface GitExecOptions {
  cwd: string
  args: string[]
  isWrite?: boolean
  stdin?: string | Buffer
  captureRawStdout?: boolean
  allowNonZeroExit?: boolean
  maxOutputBytes?: number
  timeoutMs?: number
  maxTimeoutMs?: number
  skipLog?: boolean
  cloneAuth?: GitCloneAuth
  signal?: AbortSignal
}

export interface GitExecResult {
  stdout: string
  stderr: string
  rawStdout?: Buffer
  stdoutTruncated: boolean
  stderrTruncated: boolean
  exitCode: number
  durationMs: number
  command: string
}

export interface GitStreamOptions {
  cwd: string
  args: string[]
  timeoutMs?: number
  signal?: AbortSignal
  onStdoutChunk: (chunk: Buffer, stop: () => void) => void
}

export interface GitStreamResult {
  exitCode: number
  stderr: string
  stoppedEarly: boolean
  canceled: boolean
  timedOut: boolean
  durationMs: number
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
const DEFAULT_READ_TIMEOUT_MS = 60_000
const DEFAULT_WRITE_INACTIVITY_TIMEOUT_MS = 180_000
const DEFAULT_WRITE_MAX_TIMEOUT_MS = 30 * 60_000

function killChildTree(child: ChildProcess, detached: boolean): void {
  if (process.platform === 'win32' && child.pid) {
    try {
      const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore'
      })
      killer.on('error', () => {
        try {
          child.kill()
        } catch {
          // ignore
        }
      })
      killer.unref()
      return
    } catch {
      // fall through
    }
  } else if (detached && child.pid) {
    try {
      process.kill(-child.pid, 'SIGTERM')
      return
    } catch {
      // fall through
    }
  }
  try {
    child.kill()
  } catch {
    // ignore kill errors
  }
}

/** Keeps the head (what the command started with) and the tail (where errors and results land). */
function truncateLog(text: string): string {
  if (text.length <= MAX_LOG_TEXT_LEN) return text
  const head = 1200
  const tail = MAX_LOG_TEXT_LEN - head
  return `${text.slice(0, head)}\n... (${text.length - MAX_LOG_TEXT_LEN} chars truncated) ...\n${text.slice(-tail)}`
}

/**
 * Applies terminal carriage-return semantics: git redraws progress ("Updating files: 8% ...\r
 * Updating files: 9% ...\r") on one line, which reads as one run-on paragraph when shown raw.
 * Each line keeps only its last non-empty segment; a trailing `\r` is preserved so text appended
 * later (live streaming) still overwrites it. Log copies only — never applied to parsed stdout.
 */
function collapseCarriageReturns(text: string): string {
  if (!text.includes('\r')) return text
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => {
      if (!line.includes('\r')) return line
      const parts = line.split('\r')
      let i = parts.length - 1
      while (i > 0 && parts[i] === '') i--
      return parts[i] + (i < parts.length - 1 ? '\r' : '')
    })
    .join('\n')
}

/** Strips embedded URL userinfo credentials and common access tokens before logging or surfacing errors. */
export function redactSecrets(text: string): string {
  if (!text) return text
  return text
    .replace(/(https?|ssh|ftp|git|socks5h?|socks4a?):\/\/[^\s/@]+@/gi, '$1://***@')
    .replace(/\b(gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,})\b/g, '[REDACTED]')
    .replace(/\b(Bearer|PRIVATE-TOKEN:)\s+[A-Za-z0-9._~+/-]{12,}/gi, '$1 [REDACTED]')
}

/** Final, display-ready log text */
const formatLogText = (text: string) =>
  truncateLog(redactSecrets(collapseCarriageReturns(text).replace(/\r/g, '')))

/** Running commands push their output to the log this often */
const LIVE_LOG_INTERVAL_MS = 200
/** Live output keeps only its tail: enough for the latest progress and messages */
const LIVE_LOG_TAIL_LEN = 8000

const liveTail = (text: string) =>
  text.length > LIVE_LOG_TAIL_LEN ? text.slice(-LIVE_LOG_TAIL_LEN) : text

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
  private proxyResolver?: (remoteUrls: string[]) => Promise<GitProxyInjection | null>

  setProxyResolver(resolver: (remoteUrls: string[]) => Promise<GitProxyInjection | null>): void {
    this.proxyResolver = resolver
  }

  private async readRemoteUrlsForProxy(cwd: string): Promise<string[]> {
    try {
      const res = await this.exec({
        cwd,
        args: ['remote', '-v'],
        isWrite: false,
        skipLog: true,
        allowNonZeroExit: true,
        timeoutMs: 5_000
      })
      if (res.exitCode !== 0 || !res.stdout) return []
      const urls = new Set<string>()
      for (const line of res.stdout.split(/\r?\n/)) {
        const parts = line.trim().split(/\s+/)
        if (parts.length >= 2 && /^https?:\/\//i.test(parts[1])) {
          urls.add(parts[1])
        }
      }
      return Array.from(urls)
    } catch {
      return []
    }
  }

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
      captureRawStdout = false,
      allowNonZeroExit = false,
      maxOutputBytes = 12 * 1024 * 1024,
      timeoutMs,
      maxTimeoutMs,
      skipLog = false,
      cloneAuth,
      signal
    } = options

    const prefixArgs = ['-c', 'core.quotepath=false', '-c', 'i18n.logOutputEncoding=utf-8']
    if (!isWrite) {
      prefixArgs.unshift('--no-optional-locks')
    }
    const finalArgs = [...prefixArgs, ...args]
    let encodedCloneAuth = ''
    const extraGitConfigs: Array<[string, string]> = []
    const cloneEnv: NodeJS.ProcessEnv = {}
    if (cloneAuth) {
      const sepIdx = args.indexOf('--')
      const url = sepIdx >= 1 ? args[sepIdx + 1] : undefined
      const endpoint = url ? new URL(url) : null
      const preArgs = sepIdx >= 1 ? args.slice(1, sepIdx) : []
      if (args[0] !== 'clone' || sepIdx < 1 || !preArgs.every((a) => a === '--progress') ||
          !endpoint || endpoint.protocol !== 'https:' ||
          endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
          !endpoint.pathname.endsWith('.git')) {
        throw new Error('Repository credentials require a clean HTTPS clone URL')
      }
      encodedCloneAuth = Buffer.from(`${cloneAuth.username}:${cloneAuth.token}`, 'utf8').toString('base64')
      extraGitConfigs.push(
        [`http.${url}.extraHeader`, ''],
        [`http.${url}.extraHeader`, `Authorization: Basic ${encodedCloneAuth}`],
        [`http.${url}.followRedirects`, 'false'],
        [`http.${url}.sslVerify`, 'true']
      )
      cloneEnv.GIT_TRACE_CURL = '0'
      cloneEnv.GIT_CURL_VERBOSE = '0'
      cloneEnv.GIT_TRACE2 = '0'
      cloneEnv.GIT_TRACE2_EVENT = '0'
      cloneEnv.GIT_TRACE2_PERF = '0'
      cloneEnv.GIT_TRACE2_CONFIG_PARAMS = ''
      cloneEnv.GIT_TRACE2_ENV_VARS = ''
    }

    let proxyInjection: GitProxyInjection | null = null
    if (this.proxyResolver && args.length > 0 && NETWORK_GIT_SUBCOMMANDS.has(args[0])) {
      try {
        const remoteUrls =
          args[0] === 'clone'
            ? args.filter((arg) => /^https?:\/\//i.test(arg))
            : await this.readRemoteUrlsForProxy(cwd)
        proxyInjection = await this.proxyResolver(remoteUrls)
      } catch {
        proxyInjection = null
      }
    }
    if (proxyInjection?.gitConfig.length) {
      extraGitConfigs.push(...proxyInjection.gitConfig)
    }

    const childEnv: NodeJS.ProcessEnv = { ...process.env }
    if (proxyInjection?.env) {
      for (const [key, value] of Object.entries(proxyInjection.env)) {
        if (value === undefined) {
          delete childEnv[key]
        } else {
          childEnv[key] = value
        }
      }
    }
    Object.assign(childEnv, cloneEnv)
    if (extraGitConfigs.length > 0) {
      const configured = Number(childEnv.GIT_CONFIG_COUNT ?? 0)
      const offset = Number.isSafeInteger(configured) && configured >= 0 ? configured : 0
      extraGitConfigs.forEach(([key, value], index) => {
        childEnv[`GIT_CONFIG_KEY_${offset + index}`] = key
        childEnv[`GIT_CONFIG_VALUE_${offset + index}`] = value
      })
      childEnv.GIT_CONFIG_COUNT = String(offset + extraGitConfigs.length)
    }
    childEnv.GIT_PAGER = 'cat'
    childEnv.GIT_TERMINAL_PROMPT = '0'

    const runtimeSecrets = [
      ...(cloneAuth ? [cloneAuth.token, encodedCloneAuth] : []),
      ...(proxyInjection?.secretsToRedact ?? [])
    ].filter(Boolean)
    const redactRuntimeOutput = (text: string) => {
      let out = text
      for (const secret of runtimeSecrets) {
        out = out.replaceAll(secret, '[REDACTED]')
      }
      return out
    }
    const displayArgs = finalArgs.map(redactSecrets)
    const displayCommand = `git ${displayArgs.map(formatArgForDisplay).join(' ')}`
    if (signal?.aborted) {
      return Promise.reject(new GitReadCanceledError(displayCommand))
    }
    const startedAt = Date.now()
    const id = randomUUID()

    if (!skipLog) {
      this.emitLog({
        id,
        repoPath: cwd,
        command: displayCommand,
        args: displayArgs,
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
      const useDetached = isWrite && process.platform !== 'win32'
      let child: ChildProcessWithoutNullStreams
      try {
        child = spawn('git', finalArgs, {
          cwd,
          windowsHide: true,
          detached: useDetached,
          env: childEnv
        })
      } catch (err) {
        const durationMs = Date.now() - startedAt
        const rawMsg = err instanceof Error ? err.message : String(err)
        const safeMsg = redactSecrets(rawMsg)
        if (!skipLog) {
          this.emitLog({
            id,
            repoPath: cwd,
            command: displayCommand,
            args: displayArgs,
            cwd,
            startedAt,
            durationMs,
            exitCode: -1,
            stdout: '',
            stderr: safeMsg,
            isWrite,
            status: 'error'
          })
        }
        reject(new GitCommandError(safeMsg, -1, '', safeMsg, displayCommand))
        return
      }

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
      let stdoutTruncated = false
      let stderrTruncated = false
      let settled = false
      let abortedBySignal = false
      let inactivityTimer: NodeJS.Timeout | null = null
      let ceilingTimer: NodeJS.Timeout | null = null

      const onAbort = (): void => {
        if (settled) return
        abortedBySignal = true
        settled = true
        clearTimer()
        stopLive()
        if (tracked) this.foregroundChildren.delete(tracked)
        killChildTree(child, useDetached)
        if (!skipLog) {
          this.emitLog({
            id,
            repoPath: cwd,
            command: displayCommand,
            args: displayArgs,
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
      }
      const detachAbort = (): void => {
        if (signal) signal.removeEventListener('abort', onAbort)
      }
      if (signal) {
        if (signal.aborted) {
          abortedBySignal = true
          settled = true
          killChildTree(child, useDetached)
          reject(new GitReadCanceledError(displayCommand))
          return
        }
        signal.addEventListener('abort', onAbort, { once: true })
      }

      const refreshWriteTimer = (): void => {
        if (isWrite && !settled) {
          inactivityTimer?.refresh()
        }
      }

      // Live output for logged commands: decoded incrementally (multi-byte safe), progress lines
      // collapsed, tail-capped, and pushed to the log at most every LIVE_LOG_INTERVAL_MS while running.
      const live = skipLog || cloneAuth
        ? null
        : {
            out: '',
            err: '',
            outDecoder: new StringDecoder('utf8'),
            errDecoder: new StringDecoder('utf8'),
            timer: null as NodeJS.Timeout | null,
            finished: false
          }
      const flushLive = (): void => {
        if (!live || live.finished) return
        live.timer = null
        this.emitLog({
          id,
          repoPath: cwd,
          command: displayCommand,
          args: displayArgs,
          cwd,
          startedAt,
          durationMs: Date.now() - startedAt,
          exitCode: null,
          stdout: redactSecrets(redactRuntimeOutput(live.out.replace(/\r/g, ''))),
          stderr: redactSecrets(redactRuntimeOutput(live.err.replace(/\r/g, ''))),
          isWrite,
          status: 'running'
        })
      }
      const appendLive = (stream: 'out' | 'err', chunk: Buffer): void => {
        if (!live || live.finished) return
        if (stream === 'out') {
          live.out = liveTail(collapseCarriageReturns(live.out + live.outDecoder.write(chunk)))
        } else {
          live.err = liveTail(collapseCarriageReturns(live.err + live.errDecoder.write(chunk)))
        }
        if (!live.timer) live.timer = setTimeout(flushLive, LIVE_LOG_INTERVAL_MS)
      }
      const stopLive = (): void => {
        if (!live) return
        live.finished = true
        if (live.timer) {
          clearTimeout(live.timer)
          live.timer = null
        }
      }

      child.stdout.on('data', (chunk: Buffer) => {
        if (stdoutSize < maxOutputBytes) {
          const remaining = maxOutputBytes - stdoutSize
          if (chunk.length <= remaining) {
            stdoutChunks.push(chunk)
            stdoutSize += chunk.length
          } else {
            stdoutChunks.push(chunk.subarray(0, remaining))
            stdoutSize += remaining
            stdoutTruncated = true
          }
        } else {
          stdoutTruncated = true
        }
        appendLive('out', chunk)
        refreshWriteTimer()
      })

      child.stderr.on('data', (chunk: Buffer) => {
        if (stderrSize < maxOutputBytes) {
          const remaining = maxOutputBytes - stderrSize
          if (chunk.length <= remaining) {
            stderrChunks.push(chunk)
            stderrSize += chunk.length
          } else {
            stderrChunks.push(chunk.subarray(0, remaining))
            stderrSize += remaining
            stderrTruncated = true
          }
        } else {
          stderrTruncated = true
        }
        appendLive('err', chunk)
        refreshWriteTimer()
      })

      const clearTimer = (): void => {
        if (inactivityTimer) {
          clearTimeout(inactivityTimer)
          inactivityTimer = null
        }
        if (ceilingTimer) {
          clearTimeout(ceilingTimer)
          ceilingTimer = null
        }
      }

      const effectiveTimeoutMs =
        timeoutMs === undefined
          ? isWrite
            ? DEFAULT_WRITE_INACTIVITY_TIMEOUT_MS
            : DEFAULT_READ_TIMEOUT_MS
          : timeoutMs

      const failTimeout = (reason: 'inactivity' | 'ceiling', limitMs: number): void => {
        if (settled) return
        settled = true
        detachAbort()
        clearTimer()
        stopLive()
        if (tracked) this.foregroundChildren.delete(tracked)
        killChildTree(child, useDetached)
        const durationMs = Date.now() - startedAt
        const isNetwork = args.length > 0 && NETWORK_GIT_SUBCOMMANDS.has(args[0])
        const msg = isWrite
          ? reason === 'ceiling'
            ? `GIT_TIMEOUT:ceiling: command exceeded ${limitMs}ms`
            : `GIT_TIMEOUT:${isNetwork ? 'network' : 'local'}:inactivity: command had no output for ${limitMs}ms`
          : `GIT_TIMEOUT: command timed out after ${limitMs}ms`
        if (!skipLog) {
          this.emitLog({
            id,
            repoPath: cwd,
            command: displayCommand,
            args: displayArgs,
            cwd,
            startedAt,
            durationMs,
            exitCode: -1,
            stdout: '',
            stderr: msg,
            isWrite,
            status: 'error'
          })
        }
        reject(new GitCommandError(msg, -1, '', msg, displayCommand))
      }

      if (effectiveTimeoutMs > 0) {
        inactivityTimer = setTimeout(() => failTimeout('inactivity', effectiveTimeoutMs), effectiveTimeoutMs)
        if (isWrite) {
          const ceilingMs = Math.max(maxTimeoutMs ?? DEFAULT_WRITE_MAX_TIMEOUT_MS, effectiveTimeoutMs)
          ceilingTimer = setTimeout(() => failTimeout('ceiling', ceilingMs), ceilingMs)
        }
      }

      // A killed read must settle as "canceled" (quietly logged), never as a git failure
      const settleCanceled = (): boolean => {
        if (abortedBySignal) return true
        if (!tracked) return false
        this.foregroundChildren.delete(tracked)
        if (!tracked.canceled) return false
        detachAbort()
        clearTimer()
        stopLive()
        // `error` and `close` can both fire for a killed child: settle once
        if (settled) return true
        settled = true
        if (!skipLog) {
          this.emitLog({
            id,
            repoPath: cwd,
            command: displayCommand,
            args: displayArgs,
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
        if (settled) return
        settled = true
        detachAbort()
        clearTimer()
        stopLive()
        const durationMs = Date.now() - startedAt
        const safeMsg = redactSecrets(err.message)
        if (!skipLog) {
          this.emitLog({
            id,
            repoPath: cwd,
            command: displayCommand,
            args: displayArgs,
            cwd,
            startedAt,
            durationMs,
            exitCode: -1,
            stdout: '',
            stderr: safeMsg,
            isWrite,
            status: 'error'
          })
        }
        reject(new GitCommandError(safeMsg, -1, '', safeMsg, displayCommand))
      })

      child.on('close', (code) => {
        if (settleCanceled()) return
        if (settled) return
        settled = true
        detachAbort()
        clearTimer()
        stopLive()
        const exitCode = code ?? -1
        const durationMs = Date.now() - startedAt
        const stdoutBuf = Buffer.concat(stdoutChunks)
        const stdout = redactRuntimeOutput(stdoutBuf.toString('utf-8'))
        const stderr = redactRuntimeOutput(Buffer.concat(stderrChunks).toString('utf-8'))
        const ok = exitCode === 0 || allowNonZeroExit

        if (!skipLog) {
          this.emitLog({
            id,
            repoPath: cwd,
            command: displayCommand,
            args: displayArgs,
            cwd,
            startedAt,
            durationMs,
            exitCode,
            stdout: formatLogText(stdout),
            stderr: formatLogText(stderr),
            isWrite,
            status: ok ? 'success' : 'error'
          })
        }

        if (!ok) {
          const message = redactSecrets(
            stderr.trim() || stdout.trim() || `git exited with code ${exitCode}`
          )
          reject(
            new GitCommandError(
              message,
              exitCode,
              redactSecrets(stdout),
              redactSecrets(stderr),
              displayCommand
            )
          )
          return
        }

        resolve({
          stdout,
          stderr,
          ...(captureRawStdout ? { rawStdout: stdoutBuf } : {}),
          stdoutTruncated,
          stderrTruncated,
          exitCode,
          durationMs,
          command: displayCommand
        })
      })

      if (stdin !== undefined) {
        if (Buffer.isBuffer(stdin)) {
          child.stdin.write(stdin)
        } else {
          child.stdin.write(stdin, 'utf-8')
        }
      }
      child.stdin.end()
    })
  }

  async execStream(options: GitStreamOptions): Promise<GitStreamResult> {
    const { cwd, args, timeoutMs = DEFAULT_READ_TIMEOUT_MS, signal, onStdoutChunk } = options
    const startedAt = Date.now()
    if (signal?.aborted) {
      return { exitCode: -1, stderr: '', stoppedEarly: false, canceled: true, timedOut: false, durationMs: 0 }
    }

    const finalArgs = [
      '--no-optional-locks',
      '-c',
      'core.quotepath=false',
      '-c',
      'i18n.logOutputEncoding=utf-8',
      ...args
    ]

    return new Promise<GitStreamResult>((resolve, reject) => {
      let child: ChildProcessWithoutNullStreams
      try {
        child = spawn('git', finalArgs, {
          cwd,
          windowsHide: true,
          env: { ...process.env, GIT_PAGER: 'cat', GIT_TERMINAL_PROMPT: '0' }
        })
      } catch (err) {
        reject(new Error(redactSecrets(err instanceof Error ? err.message : String(err))))
        return
      }

      let settled = false
      let stoppedEarly = false
      let canceled = false
      let timedOut = false
      let stderrSize = 0
      const stderrChunks: Buffer[] = []
      const MAX_STREAM_STDERR = 8 * 1024
      let timer: NodeJS.Timeout | null = null

      const finish = (exitCode: number): void => {
        if (settled) return
        settled = true
        if (timer) {
          clearTimeout(timer)
          timer = null
        }
        if (signal) signal.removeEventListener('abort', onAbort)
        resolve({
          exitCode,
          stderr: redactSecrets(Buffer.concat(stderrChunks).toString('utf-8')),
          stoppedEarly,
          canceled,
          timedOut,
          durationMs: Date.now() - startedAt
        })
      }

      const stop = (): void => {
        if (settled) return
        stoppedEarly = true
        killChildTree(child, false)
        finish(0)
      }

      const onAbort = (): void => {
        if (settled) return
        canceled = true
        killChildTree(child, false)
        finish(-1)
      }

      if (signal) {
        if (signal.aborted) {
          onAbort()
          return
        }
        signal.addEventListener('abort', onAbort, { once: true })
      }

      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          if (settled) return
          timedOut = true
          killChildTree(child, false)
          finish(-1)
        }, timeoutMs)
      }

      child.stdout.on('data', (chunk: Buffer) => {
        if (settled) return
        onStdoutChunk(chunk, stop)
      })

      child.stderr.on('data', (chunk: Buffer) => {
        if (stderrSize >= MAX_STREAM_STDERR) return
        const remain = MAX_STREAM_STDERR - stderrSize
        const slice = chunk.length <= remain ? chunk : chunk.subarray(0, remain)
        stderrChunks.push(slice)
        stderrSize += slice.length
      })

      child.stdin.on('error', () => {})
      child.stdin.end()

      child.on('error', (err) => {
        if (settled) return
        settled = true
        if (timer) {
          clearTimeout(timer)
          timer = null
        }
        if (signal) signal.removeEventListener('abort', onAbort)
        reject(new Error(redactSecrets(err.message)))
      })

      child.on('close', (code) => {
        finish(code ?? -1)
      })
    })
  }

  async execBuffer(cwd: string, args: string[]): Promise<Buffer | null> {
    const finalArgs = ['--no-optional-locks', '-c', 'core.quotepath=false', ...args]
    return new Promise((resolve, reject) => {
      let child: ChildProcessWithoutNullStreams
      try {
        child = spawn('git', finalArgs, {
          cwd,
          windowsHide: true,
          env: { ...process.env, GIT_PAGER: 'cat', GIT_TERMINAL_PROMPT: '0' }
        })
      } catch {
        resolve(null)
        return
      }
      const scope = this.foregroundScope.getStore()
      const tracked: ForegroundChild | null = scope
        ? { repoKey: scope.repoKey, child, canceled: false }
        : null
      if (tracked) this.foregroundChildren.add(tracked)

      let settled = false
      let timer: NodeJS.Timeout | null = null
      const clearTimer = (): void => {
        if (timer) {
          clearTimeout(timer)
          timer = null
        }
      }
      const cleanupTracked = (): void => {
        if (tracked) this.foregroundChildren.delete(tracked)
      }
      const displayCommand = `git ${args.map(redactSecrets).map(formatArgForDisplay).join(' ')}`
      const settleCanceled = (): boolean => {
        cleanupTracked()
        if (!tracked?.canceled) return false
        clearTimer()
        if (settled) return true
        settled = true
        reject(new GitReadCanceledError(displayCommand))
        return true
      }

      timer = setTimeout(() => {
        if (settled) return
        settled = true
        clearTimer()
        cleanupTracked()
        const message = `GIT_TIMEOUT: command timed out after ${DEFAULT_READ_TIMEOUT_MS}ms`
        try {
          child.kill()
        } catch {
          // The process may have already exited.
        }
        reject(new GitCommandError(message, -1, '', message, displayCommand))
      }, DEFAULT_READ_TIMEOUT_MS)

      const chunks: Buffer[] = []
      let total = 0
      let truncated = false
      const limit = 8 * 1024 * 1024
      child.stdout.on('data', (chunk: Buffer) => {
        if (settled || truncated) return
        if (total + chunk.length <= limit) {
          chunks.push(chunk)
          total += chunk.length
        } else {
          truncated = true
          settled = true
          clearTimer()
          cleanupTracked()
          try {
            child.kill()
          } catch {
            // ignore
          }
          resolve(null)
        }
      })
      child.stdin.on('error', () => {})
      child.stderr.resume()
      child.on('error', () => {
        if (settleCanceled()) return
        if (settled) return
        settled = true
        clearTimer()
        resolve(null)
      })
      child.on('close', (code) => {
        if (settleCanceled()) return
        if (settled) return
        settled = true
        clearTimer()
        if (code !== 0 || truncated) {
          resolve(null)
          return
        }
        resolve(Buffer.concat(chunks))
      })
      child.stdin.end()
    })
  }
}
