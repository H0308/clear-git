import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app, safeStorage } from 'electron'
import type { ForgeSecretStatus } from '@shared/forge-types'

interface ForgeSecretFile {
  version: 1
  /** ForgeAccount.id -> base64 of safeStorage-encrypted PAT */
  entries: Record<string, string>
}

/**
 * Personal access tokens for code forge accounts, encrypted with the OS keychain
 * (DPAPI / Keychain / libsecret) via Electron safeStorage and kept apart from
 * cleargit-settings.json. Plain-text tokens never leave the main process.
 */
export class ForgeSecretStore {
  private readonly filePath: string
  private entries: Record<string, string>
  private revision = 1

  constructor() {
    this.filePath = join(app.getPath('userData'), 'cleargit-forge-secrets.json')
    this.entries = this.load()
  }

  private load(): Record<string, string> {
    try {
      if (!existsSync(this.filePath)) return {}
      const raw = JSON.parse(readFileSync(this.filePath, 'utf-8')) as Partial<ForgeSecretFile>
      if (!raw.entries || typeof raw.entries !== 'object') return {}
      const out: Record<string, string> = {}
      for (const [id, val] of Object.entries(raw.entries)) {
        if (typeof val === 'string' && val) out[id] = val
      }
      return out
    } catch {
      return {}
    }
  }

  private save(): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    const data: ForgeSecretFile = { version: 1, entries: this.entries }
    writeFileSync(this.filePath, JSON.stringify(data, null, 2), { encoding: 'utf-8', mode: 0o600 })
  }

  getStatus(): ForgeSecretStatus {
    const encryptionAvailable = safeStorage.isEncryptionAvailable()
    const weakEncryption =
      process.platform === 'linux' &&
      encryptionAvailable &&
      safeStorage.getSelectedStorageBackend() === 'basic_text'
    const configured: Record<string, boolean> = {}
    for (const id of Object.keys(this.entries)) configured[id] = true
    return {
      encryptionAvailable,
      weakEncryption,
      configured,
      revision: this.revision
    }
  }

  has(accountId: string): boolean {
    return Boolean(this.entries[accountId])
  }

  /** Empty `token` removes the stored secret */
  set(accountId: string, token: string): ForgeSecretStatus {
    const trimmed = token.trim()
    if (!trimmed) {
      if (accountId in this.entries) {
        delete this.entries[accountId]
        this.revision += 1
        this.save()
      }
      return this.getStatus()
    }
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('FORGE_ENCRYPTION_UNAVAILABLE')
    }
    this.entries[accountId] = safeStorage.encryptString(trimmed).toString('base64')
    this.revision += 1
    this.save()
    return this.getStatus()
  }

  get(accountId: string): string | null {
    const encoded = this.entries[accountId]
    if (!encoded) return null
    try {
      return safeStorage.decryptString(Buffer.from(encoded, 'base64'))
    } catch {
      return null
    }
  }

  /** Removes secrets whose accountId no longer exists in settings.forge.accounts */
  prune(validIds: Iterable<string>): boolean {
    const keep = new Set(validIds)
    let changed = false
    for (const id of Object.keys(this.entries)) {
      if (!keep.has(id)) {
        delete this.entries[id]
        changed = true
      }
    }
    if (changed) {
      this.revision += 1
      this.save()
    }
    return changed
  }
}
