import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app, safeStorage } from 'electron'
import type { NetworkProxySecretStatus } from '@shared/network-types'

interface ProxySecretFile {
  version: 1
  /** base64 of safeStorage-encrypted proxy password */
  password?: string
}

/**
 * Stores the manual proxy password encrypted with the OS keychain (DPAPI / Keychain / libsecret)
 * via Electron safeStorage, isolated from cleargit-settings.json. Plain-text passwords never
 * leave the main process.
 */
export class NetworkProxySecretStore {
  private readonly filePath: string
  private encryptedPassword: string | null

  constructor() {
    this.filePath = join(app.getPath('userData'), 'cleargit-network-secrets.json')
    this.encryptedPassword = this.load()
  }

  private load(): string | null {
    try {
      if (!existsSync(this.filePath)) return null
      const raw = JSON.parse(readFileSync(this.filePath, 'utf-8')) as Partial<ProxySecretFile>
      return typeof raw.password === 'string' && raw.password ? raw.password : null
    } catch {
      return null
    }
  }

  private save(): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    const data: ProxySecretFile = this.encryptedPassword
      ? { version: 1, password: this.encryptedPassword }
      : { version: 1 }
    writeFileSync(this.filePath, JSON.stringify(data, null, 2), { encoding: 'utf-8', mode: 0o600 })
  }

  getStatus(): NetworkProxySecretStatus {
    const encryptionAvailable = safeStorage.isEncryptionAvailable()
    const weakEncryption =
      process.platform === 'linux' &&
      encryptionAvailable &&
      safeStorage.getSelectedStorageBackend() === 'basic_text'
    return {
      encryptionAvailable,
      weakEncryption,
      hasPassword: Boolean(this.encryptedPassword)
    }
  }

  /** Empty string removes the stored password */
  setPassword(password: string): void {
    if (!password) {
      if (this.encryptedPassword !== null) {
        this.encryptedPassword = null
        this.save()
      }
      return
    }
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('PROXY_ERROR:ENCRYPTION_UNAVAILABLE')
    }
    this.encryptedPassword = safeStorage.encryptString(password).toString('base64')
    this.save()
  }

  getPassword(): string | null {
    if (!this.encryptedPassword) return null
    try {
      return safeStorage.decryptString(Buffer.from(this.encryptedPassword, 'base64'))
    } catch {
      return null
    }
  }
}
