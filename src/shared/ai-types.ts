import type { FriendlyGitError } from './error-codes'
import type { LocaleCode } from './settings-types'

export type AiProviderKind = 'openai' | 'anthropic' | 'gemini' | 'ollama' | 'openai-compatible'

/** AI features that can pick their own provider instead of the global default */
export type AiFeature = 'commitMessage'

export interface AiProviderConfig {
  /** Stable id; also the key of the encrypted API key in the secret store */
  id: string
  kind: AiProviderKind
  /** User-facing label, e.g. "DeepSeek" or "Claude Haiku" */
  name: string
  /** Empty = the SDK's default endpoint (required for `openai-compatible`) */
  baseUrl: string
  model: string
}

export interface AiSettings {
  enabled: boolean
  providers: AiProviderConfig[]
  defaultProviderId: string | null
  /** Feature -> provider id; a missing entry falls back to `defaultProviderId` */
  featureProviders: Partial<Record<AiFeature, string>>
  /** Repository keys (see `aiRepoKey`) whose content must never be sent to a model */
  disabledRepos: string[]
  /** Mask common secrets (keys, tokens, private keys, .env values) before sending */
  redactSecrets: boolean
  /** Repository key -> extra instructions appended to the commit message prompt */
  commitPrompts: Record<string, string>
}

export const DEFAULT_AI_SETTINGS: AiSettings = {
  enabled: false,
  providers: [],
  defaultProviderId: null,
  featureProviders: {},
  disabledRepos: [],
  redactSecrets: true,
  commitPrompts: {}
}

export const AI_PROVIDER_DEFAULT_BASE_URL: Record<AiProviderKind, string> = {
  openai: '',
  anthropic: '',
  gemini: '',
  ollama: 'http://localhost:11434/v1',
  'openai-compatible': ''
}

/** Ollama runs locally and needs no key */
export function aiProviderNeedsKey(kind: AiProviderKind): boolean {
  return kind !== 'ollama'
}

/** Case/separator-insensitive key for per-repository AI settings */
export function aiRepoKey(repoPath: string): string {
  return repoPath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

export interface AiModelInfo {
  /** Value sent as the `model` parameter */
  id: string
  /** Human-readable name when the service provides one */
  label?: string
}

export interface AiSecretStatus {
  /** OS-backed encryption is usable; when false, keys cannot be saved */
  encryptionAvailable: boolean
  /** Linux without a keyring: Electron falls back to a hard-coded password */
  weakEncryption: boolean
  /** Provider id -> an API key is stored */
  configured: Record<string, boolean>
}

export interface AiCommitMessageRequest {
  feature: 'commitMessage'
  repoPath: string
  /** Used for the output language only when the repository has no commit history */
  locale: LocaleCode
  summaryLimit: number
}

export type AiTaskRequest = AiCommitMessageRequest

export type AiTaskEvent =
  | { taskId: string; kind: 'delta'; text: string }
  | { taskId: string; kind: 'done' }
  | { taskId: string; kind: 'error'; error: FriendlyGitError }
