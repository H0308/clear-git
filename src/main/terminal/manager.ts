import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import * as pty from 'node-pty'
import type {
  TerminalEvent,
  TerminalProfile,
  TerminalProfileId,
  TerminalSessionInfo
} from '@shared/git-types'
import type { TerminalPreference } from '@shared/settings-types'

type TerminalListener = (event: TerminalEvent) => void

interface ActivePtySession {
  info: TerminalSessionInfo
  ptyProc: pty.IPty
}

const TERMINAL_PROFILE_TIMEOUT_MS = 5_000

function findWindowsCommand(name: string): Promise<string | null | undefined> {
  return new Promise((resolve) => {
    execFile(
      'where.exe',
      [name],
      { encoding: 'utf-8', windowsHide: true, timeout: TERMINAL_PROFILE_TIMEOUT_MS },
      (error, stdout) => {
        if (error) {
          resolve(error.killed ? undefined : null)
          return
        }
        const matches = stdout.split(/\r?\n/).map((line) => line.trim())
        resolve(matches.find(Boolean) ?? null)
      }
    )
  })
}

function findGitBashWindows(): string | null {
  const candidates = [
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
    `${process.env.LOCALAPPDATA ?? ''}\\Programs\\Git\\bin\\bash.exe`
  ]
  for (const p of candidates) {
    if (p && existsSync(p)) return p
  }
  return null
}

let cachedProfiles: TerminalProfile[] | null = null
let pendingProfiles: Promise<TerminalProfile[]> | null = null

async function readTerminalProfiles(): Promise<TerminalProfile[]> {
  const list: TerminalProfile[] = []
  if (process.platform === 'win32') {
    const [pwsh, winPs, cmd, wsl] = await Promise.all([
      findWindowsCommand('pwsh.exe'),
      findWindowsCommand('powershell.exe'),
      findWindowsCommand('cmd.exe'),
      findWindowsCommand('wsl.exe')
    ])
    if (pwsh) {
      list.push({ id: 'pwsh', label: 'PowerShell 7', executable: pwsh, args: ['-NoLogo'] })
    }
    const gitBash = findGitBashWindows()
    if (gitBash) {
      list.push({ id: 'git-bash', label: 'Git Bash', executable: gitBash, args: ['--login', '-i'] })
    }
    if (winPs) {
      list.push({
        id: 'powershell',
        label: 'Windows PowerShell',
        executable: winPs,
        args: ['-NoLogo']
      })
    }
    list.push({ id: 'cmd', label: 'Command Prompt (CMD)', executable: cmd || 'cmd.exe', args: [] })

    if (wsl) {
      list.push({ id: 'wsl', label: 'WSL', executable: wsl, args: [] })
    }
    if ([pwsh, winPs, cmd, wsl].includes(undefined)) return list
  } else {
    if (existsSync('/bin/zsh')) {
      list.push({ id: 'zsh', label: 'Zsh', executable: '/bin/zsh', args: ['-l'] })
    }
    if (existsSync('/bin/bash')) {
      list.push({ id: 'bash', label: 'Bash', executable: '/bin/bash', args: ['-l'] })
    }
    if (list.length === 0) {
      list.push({ id: 'sh', label: 'Shell', executable: process.env.SHELL || '/bin/sh', args: [] })
    }
  }

  cachedProfiles = list
  return list
}

export async function detectTerminalProfiles(): Promise<TerminalProfile[]> {
  if (cachedProfiles) return cachedProfiles
  pendingProfiles ??= readTerminalProfiles().finally(() => {
    pendingProfiles = null
  })
  return pendingProfiles
}

let spawnHelperChecked = false

function ensureUnixSpawnHelperExecutable(): void {
  if (spawnHelperChecked || process.platform === 'win32') return
  spawnHelperChecked = true
  try {
    const req = createRequire(__filename)
    const pkgPath = req.resolve('node-pty/package.json')
    const rootDir = dirname(pkgPath).replace('app.asar', 'app.asar.unpacked')
    const candidates = [
      join(rootDir, 'prebuilds', `${process.platform}-${process.arch}`, 'spawn-helper'),
      join(rootDir, 'build', 'Release', 'spawn-helper')
    ]
    for (const helperPath of candidates) {
      if (!existsSync(helperPath)) continue
      const mode = statSync(helperPath).mode
      if ((mode & 0o111) === 0) {
        chmodSync(helperPath, 0o755)
      }
    }
  } catch {
    // Ignore permission errors on read-only app bundles (handled at package time)
  }
}

export class IntegratedTerminalManager {
  private sessions = new Map<string, ActivePtySession>()
  private listeners = new Set<TerminalListener>()
  private sessionGeneration = 0

  subscribe(listener: TerminalListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit(event: TerminalEvent): void {
    for (const l of this.listeners) {
      l(event)
    }
  }

  listProfiles(): Promise<TerminalProfile[]> {
    return detectTerminalProfiles()
  }

  private async resolveProfile(
    requestedId: TerminalProfileId | undefined,
    defaultPref: TerminalPreference
  ): Promise<TerminalProfile> {
    const profiles = await this.listProfiles()
    if (requestedId) {
      const exact = profiles.find((p) => p.id === requestedId)
      if (exact) return exact
    }
    if (defaultPref && defaultPref !== 'auto' && defaultPref !== 'wt') {
      const prefMatch = profiles.find((p) => p.id === defaultPref)
      if (prefMatch) return prefMatch
    }
    return profiles[0]
  }

  async createSession(
    repoPath: string,
    defaultPref: TerminalPreference,
    options?: { profileId?: TerminalProfileId; cols?: number; rows?: number }
  ): Promise<TerminalSessionInfo> {
    const generation = this.sessionGeneration
    const profile = await this.resolveProfile(options?.profileId, defaultPref)
    if (generation !== this.sessionGeneration) {
      throw new Error('Terminal session creation was cancelled')
    }
    const cwd = existsSync(repoPath) ? repoPath : process.cwd()
    const cols = Math.max(20, options?.cols ?? 100)
    const rows = Math.max(6, options?.rows ?? 20)
    const sessionId = randomUUID()

    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined) env[k] = v
    }
    env.TERM = 'xterm-256color'
    env.COLORTERM = 'truecolor'

    ensureUnixSpawnHelperExecutable()

    const ptyProc = pty.spawn(profile.executable, profile.args, {
      name: 'xterm-256color',
      cols,
      rows,
      cwd,
      env
    })

    const info: TerminalSessionInfo = {
      sessionId,
      repoPath,
      profileId: profile.id,
      label: profile.label,
      cwd
    }

    this.sessions.set(sessionId, { info, ptyProc })

    ptyProc.onData((data) => {
      this.emit({ sessionId, kind: 'data', data })
    })

    ptyProc.onExit(({ exitCode }) => {
      if (this.sessions.has(sessionId)) {
        this.sessions.delete(sessionId)
        this.emit({ sessionId, kind: 'exit', data: '', exitCode })
      }
    })

    return info
  }

  write(sessionId: string, data: string): void {
    const session = this.sessions.get(sessionId)
    if (!session) return
    session.ptyProc.write(data)
  }

  resize(sessionId: string, cols: number, rows: number): void {
    const session = this.sessions.get(sessionId)
    if (!session) return
    try {
      session.ptyProc.resize(Math.max(20, Math.floor(cols)), Math.max(4, Math.floor(rows)))
    } catch {
      // Ignore transient resize race while closing
    }
  }

  kill(sessionId: string): void {
    const session = this.sessions.get(sessionId)
    if (!session) return
    this.sessions.delete(sessionId)
    try {
      session.ptyProc.kill()
    } catch {
      // ignore
    }
  }

  closeAll(): void {
    this.sessionGeneration += 1
    for (const session of this.sessions.values()) {
      try {
        session.ptyProc.kill()
      } catch {
        // ignore
      }
    }
    this.sessions.clear()
  }
}
