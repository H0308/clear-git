import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { delimiter, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import type { AiAcpConfig } from '@shared/ai-types'
import type { AcpProxyInjection } from '../../network/proxy'
import { redactSecrets } from '../redact'
import { validateAcpConfig } from './presets'

const windows = process.platform === 'win32'
const GRACE_MS = 750
const INHERITED_ENV = /^(?:PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES(?:\(X86\))?|PROGRAMW6432|COMMONPROGRAMFILES(?:\(X86\))?|HOME|HOMEDRIVE|HOMEPATH|USERPROFILE|USER|USERNAME|LOGNAME|SHELL|LANG(?:UAGE)?|LC_\w+|TMP|TEMP|TMPDIR|TERM|XDG_(?:CONFIG|CACHE|DATA|STATE|RUNTIME)_HOME|XDG_RUNTIME_DIR)$/i

function getEnv(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const actual = windows ? Object.keys(env).find((name) => name.toUpperCase() === key) : key
  return actual ? env[actual] : undefined
}

function findExecutable(command: string, env: NodeJS.ProcessEnv): string | undefined {
  const extensions = windows && !extname(command)
    ? (getEnv(env, 'PATHEXT') ?? '.COM;.EXE;.BAT;.CMD').split(';').filter((ext) => /^\.\w+$/.test(ext))
    : ['']
  const dirs = isAbsolute(command) ? [''] : (getEnv(env, 'PATH') ?? '').split(delimiter)
    .map((dir) => dir.replace(/^"|"$/g, '')).filter(isAbsolute)
  for (const dir of dirs) {
    for (const extension of extensions) {
      const candidate = resolve(dir, command + extension)
      try {
        if (!statSync(candidate).isFile()) continue
        accessSync(candidate, windows ? constants.F_OK : constants.X_OK)
        return candidate
      } catch { /* Check the next PATH entry. */ }
    }
  }
}

export function startAcpProcess(
  config: AiAcpConfig | undefined,
  cwd: string,
  proxyInjection?: AcpProxyInjection
) {
  const { preset, command, args, env: overrides } = validateAcpConfig(config)
  if (!isAbsolute(cwd) || !statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('AI_ERROR:ACP_INVALID_CONFIG:')
  }
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => INHERITED_ENV.test(key)))
  if (preset === 'codex') {
    for (const key of ['CODEX_HOME', 'CODEX_PATH']) {
      const value = getEnv(process.env, key)
      if (value) env[key] = value
    }
  }
  for (const [name, value] of Object.entries(proxyInjection?.env ?? {})) {
    const inherited = windows ? Object.keys(env).find((key) => key.toUpperCase() === name.toUpperCase()) : name
    if (inherited) delete env[inherited]
    env[name] = value
  }
  for (const [name, value] of Object.entries(overrides ?? {})) {
    const inherited = windows ? Object.keys(env).find((key) => key.toUpperCase() === name.toUpperCase()) : name
    if (inherited) delete env[inherited]
    env[name] = value
  }
  if (preset === 'codex' && getEnv(env, 'CODEX_PATH') === undefined) {
    const installed = findExecutable('codex', env)
    if (installed) env.CODEX_PATH = installed
  }
  const target = findExecutable(command, env)
  if (!target) throw new Error('AI_ERROR:ACP_COMMAND_NOT_FOUND:')
  const system = join(getEnv(process.env, 'SYSTEMROOT') ?? 'C:\\Windows', 'System32')
  const child = spawnStdio(target, args, cwd, env, system)
  const codexPath = preset === 'codex' ? getEnv(env, 'CODEX_PATH') : undefined
  const catalogBinary = codexPath && findExecutable(codexPath, env)
  let catalog: Promise<ReadonlyMap<string, number>> | undefined
  const getCatalog = (signal: AbortSignal) => catalog ??= catalogBinary &&
    !getEnv(env, 'CODEX_CONFIG') && !getEnv(env, 'MODEL_PROVIDER')
    ? readCodexCatalog(catalogBinary, cwd, env, system, signal)
    : Promise.resolve(new Map<string, number>())
  let stderr = Buffer.alloc(0)
  let failure: string | undefined
  child.stderr.on('data', (chunk: Buffer) => {
    stderr = Buffer.concat([stderr, chunk]).subarray(-16384)
  })
  const exited = new Promise<void>((done) => {
    child.once('error', (err: NodeJS.ErrnoException) => {
      failure = err.code
      done()
    })
    child.once('exit', (code, signal) => {
      failure = String(code ?? signal ?? '')
      done()
    })
  })
  child.stdin.on('error', () => {})
  child.stdout.on('error', () => {})
  const diagnostic = (error?: unknown) => {
    const message = error instanceof Error ? error.message : ''
    let detail = [failure && 'Exit: ' + failure, message, stderr.toString('utf8')].filter(Boolean).join('\n')
    for (const value of [...Object.values(overrides ?? {}), ...(proxyInjection?.secretsToRedact ?? [])]) {
      if (value) detail = detail.split(value).join('[REDACTED]')
    }
    return redactSecrets(detail).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').trim().slice(-1400)
  }
  let cleanup: Promise<void> | undefined
  return {
    child, exited, diagnostic, getCatalog,
    close: () => cleanup ??= Promise.all([closeTree(child, system), catalog]).then(() => {})
  }
}

function spawnStdio(target: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, system: string) {
  const batch = windows && /\.(?:cmd|bat)$/i.test(target)
  let launchArgs = args
  if (batch) {
    // /s removes the outer quotes. Reject expansion and control characters before passing arguments to cmd.
    const shellCharacter = /["%!^&|<>\x00-\x1f]/
    if (shellCharacter.test(target) || args.some((arg) => shellCharacter.test(arg) || /[()]/.test(arg))) {
      throw new Error('AI_ERROR:ACP_INVALID_CONFIG:')
    }
    const quotedArgs = args.map((arg) => arg && !/\s/.test(arg) ? arg : '"' + arg.replace(/\\+$/, '$&$&') + '"')
    launchArgs = ['/d', '/v:off', '/s', '/c', '""' + target + '"' +
      (quotedArgs.length ? ' ' + quotedArgs.join(' ') : '') + '"']
  }
  return spawn(batch ? join(system, 'cmd.exe') : target, launchArgs, {
    cwd, env, stdio: ['pipe', 'pipe', 'pipe'], shell: false, windowsHide: true,
    windowsVerbatimArguments: batch,
    detached: !windows
  })
}

async function readCodexCatalog(
  binary: string, cwd: string, env: NodeJS.ProcessEnv, system: string, connectionSignal: AbortSignal
): Promise<ReadonlyMap<string, number>> {
  const result = new Map<string, number>()
  const signal = AbortSignal.any([connectionSignal, AbortSignal.timeout(5000)])
  if (signal.aborted) return result
  try {
    const child = spawnStdio(binary, ['debug', 'models'], cwd, env, system)
    child.stdin.on('error', () => {})
    child.stderr.resume()
    child.stdin.end()
    const raw = await new Promise<string>((done) => {
      const chunks: Buffer[] = []
      let bytes = 0
      let stopping = false
      const stop = () => {
        if (stopping) return
        stopping = true
        void closeTree(child, system).finally(() => done(''))
      }
      signal.addEventListener('abort', stop, { once: true })
      child.stdout.on('data', (chunk: Buffer) => {
        if (stopping) return
        bytes += chunk.length
        if (bytes > 4 * 1024 * 1024) stop()
        else chunks.push(chunk)
      })
      child.stdout.on('error', stop)
      child.once('error', () => { signal.removeEventListener('abort', stop); done('') })
      child.once('close', (code) => {
        signal.removeEventListener('abort', stop)
        if (!stopping) done(code === 0 ? Buffer.concat(chunks).toString('utf8') : '')
      })
    })
    if (!raw) return result
    const parsed = JSON.parse(raw) as { models?: Array<{ slug?: unknown; context_window?: unknown }> }
    for (const item of Array.isArray(parsed?.models) ? parsed.models : []) {
      if (typeof item?.slug === 'string' && typeof item.context_window === 'number' &&
          Number.isSafeInteger(item.context_window) && item.context_window > 0) {
        result.set(item.slug, item.context_window)
      }
    }
  } catch { /* Live ACP usage remains available without a catalog. */ }
  return result
}

async function closeTree(child: ChildProcessWithoutNullStreams, system: string): Promise<void> {
  const pid = child.pid
  if (!pid) return
  if (windows) {
    // Ask taskkill to enumerate descendants while the root still exists.
    const killer = spawn(join(system, 'taskkill.exe'), ['/pid', String(pid), '/t', '/f'], {
      cwd: dirname(system), stdio: 'ignore', windowsHide: true, shell: false
    })
    child.stdin.end()
    await new Promise<void>((done) => {
      const timer = setTimeout(() => { child.kill(); done() }, 2000)
      const finish = () => { clearTimeout(timer); done() }
      killer.once('error', () => { child.kill(); finish() })
      killer.once('close', finish)
    })
    return
  }
  child.stdin.end()
  try { process.kill(-pid, 'SIGTERM') } catch { /* The group may already be gone. */ }
  await new Promise<void>((done) => setTimeout(done, GRACE_MS))
  try { process.kill(-pid, 'SIGKILL') } catch { /* The group may already be gone. */ }
}
