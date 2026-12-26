import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app, safeStorage } from 'electron'
import type { AiSecretStatus } from '@shared/ai-types'

interface SecretFile {
  version: 1
  /** Provider id -> base64 of the safeStorage-encrypted API key */
  entries: Record<string, string>
}

/**
 * API keys for AI providers, encrypted with the OS keychain (DPAPI / Keychain / libsecret) via
 * Electron safeStorage and kept apart from cleargit-settings.json. Plain-text keys never leave the
 * main process.
 */
export class AiSecretStore {
  private readonly filePath: string
  private entries: Record<string, string>

  constructor() {
    this.filePath = join(app.getPath('userData'), 'cleargit-ai-secrets.json')
    this.entries = this.load()
  }

  private load(): Record<string, string> {
    try {
      if (!existsSync(this.filePath)) return {}
      const raw = JSON.parse(readFileSync(this.filePath, 'utf-8')) as Partial<SecretFile>
      return raw.entries && typeof raw.entries === 'object' ? { ...raw.entries } : {}
    } catch {
      return {}
    }
  }

  private save(): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    const data: SecretFile = { version: 1, entries: this.entries }
    writeFileSync(this.filePath, JSON.stringify(data, null, 2), { encoding: 'utf-8', mode: 0o600 })
  }

  getStatus(): AiSecretStatus {
    const encryptionAvailable = safeStorage.isEncryptionAvailable()
    const weakEncryption =
      process.platform === 'linux' &&
      encryptionAvailable &&
      safeStorage.getSelectedStorageBackend() === 'basic_text'
    const configured: Record<string, boolean> = {}
    for (const id of Object.keys(this.entries)) configured[id] = true
    return { encryptionAvailable, weakEncryption, configured }
  }

  /** Empty `key` removes the stored key */
  set(providerId: string, key: string): void {
    const trimmed = key.trim()
    if (!trimmed) {
      if (providerId in this.entries) {
        delete this.entries[providerId]
        this.save()
      }
      return
    }
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('AI_ERROR:ENCRYPTION_UNAVAILABLE:')
    }
    this.entries[providerId] = safeStorage.encryptString(trimmed).toString('base64')
    this.save()
  }

  get(providerId: string): string | null {
    const encoded = this.entries[providerId]
    if (!encoded) return null
    try {
      return safeStorage.decryptString(Buffer.from(encoded, 'base64'))
    } catch {
      return null
    }
  }
}
