import type { FriendlyGitError } from './error-codes'
import type { ForgeRepoTarget } from './forge-types'
import type { LocaleCode } from './settings-types'

export type AiProviderKind = 'openai' | 'anthropic' | 'gemini' | 'ollama' | 'openai-compatible' | 'acp'

export const AI_ACP_PRESETS = {
  antigravity: { name: 'Antigravity', command: 'agy', args: ['acp'] },
  'claude-code': { name: 'Claude Code', command: 'claude-agent-acp', args: [] },
  codex: { name: 'Codex', command: 'codex-acp', args: [] },
  custom: { name: '', command: '', args: [] }
}

export type AiAcpPreset = keyof typeof AI_ACP_PRESETS
export interface AiAcpConfig {
  preset: AiAcpPreset
  command: string
  args: string[]
  env?: Record<string, string>
}

export interface AiAcpSession {
  providerId: string
  sessionId: string
  prepared?: true
}

/** AI features that can pick their own provider instead of the global default */
export type AiFeature = 'commitMessage' | 'ciAnalysis' | 'itemSummary' | 'terminal' | 'assistant'

export const AI_FEATURES: readonly AiFeature[] = [
  'commitMessage',
  'ciAnalysis',
  'itemSummary',
  'terminal',
  'assistant'
]

export interface AiProviderConfig {
  /** Stable id; also the key of the encrypted API key in the secret store */
  id: string
  kind: AiProviderKind
  /** User-facing label, e.g. "DeepSeek" or "Claude Haiku" */
  name: string
  /** Empty = the SDK's default endpoint (required for `openai-compatible`) */
  baseUrl: string
  model: string
  /** Omitted when the model should use the supplier's default. */
  reasoningEffort?: string
  acp?: AiAcpConfig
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
  'openai-compatible': '',
  acp: ''
}

export function aiProviderNeedsKey(kind: AiProviderKind): boolean {
  return kind !== 'ollama' && !isAssistantOnlyProvider(kind)
}

export function isAssistantOnlyProvider(kind: AiProviderKind): boolean {
  return kind === 'acp'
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
  reasoningLevels?: string[]
  inputTokenLimit?: number
  /** Nominal model capacity from the Codex catalog, before session overrides. */
  catalogContextWindow?: number
  /** Native transport advertised by an OpenAI-compatible gateway. */
  nativeTransport?: 'responses' | 'messages'
  adaptiveThinking?: boolean
  toolCalling?: boolean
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

export interface AiCiAnalysisRequest {
  feature: 'ciAnalysis'
  repoPath: string
  locale: LocaleCode
  target: ForgeRepoTarget
  runId: string
  jobId: string
}

export interface AiItemSummaryRequest {
  feature: 'itemSummary'
  repoPath: string
  locale: LocaleCode
  target: ForgeRepoTarget
  kind: 'pr' | 'issue'
  number: number
  /** From the detail the renderer shows; together they decide whether the cached summary is current */
  updatedAt: string
  commentsCount: number
  /** Ignore the cache and generate again */
  refresh?: boolean
}

export interface AiTerminalExplainRequest {
  feature: 'terminalExplain'
  repoPath: string
  locale: LocaleCode
  /** Shell profile label, e.g. "PowerShell 7" or "Git Bash" */
  shell: string
  /** Selected text, or the last lines of the terminal buffer */
  output: string
}

export interface AiTerminalCommandRequest {
  feature: 'terminalCommand'
  repoPath: string
  locale: LocaleCode
  shell: string
  /** What the user wants to do, in natural language */
  prompt: string
}

export interface AiAssistantSelection {
  providerId: string
  model: string
  /** null explicitly uses the supplier's default, undefined inherits the saved model setting. */
  reasoningEffort?: string | null
}

export const MAX_ASSISTANT_CONTEXTS = 5
export const MAX_ASSISTANT_SNIPPET = 6000
export const ASSISTANT_HISTORY_MESSAGES = 20
export const ASSISTANT_HISTORY_MESSAGE_CHARS = 8000

/** Roughly four UTF-8 bytes per token, before provider-specific framing and tokenization. */
export function estimateAiInputTokens(input: object): number {
  return Math.ceil(new TextEncoder().encode(JSON.stringify(input)).length / 4)
}

export type AiAssistantContext =
  | { kind: 'commit'; hash: string; path?: string }
  | { kind: 'change'; path: string; staged: boolean }
  | { kind: 'diffSelection'; path: string; staged: boolean; range: string }
  | { kind: 'file'; path: string; startLine?: number; endLine?: number }
  | { kind: 'forgeItem'; target: string; itemKind: 'pr' | 'issue'; number: number; path?: string }
  | { kind: 'ciJob'; target: string; runId: string; jobId: string }
  | { kind: 'ref'; name: string }
  | { kind: 'stash'; ref: string }
  | { kind: 'reflog'; hash: string; selector: string }
  | { kind: 'terminal'; shell: string }

export function assistantForgeKey(target: ForgeRepoTarget): string {
  return [target.provider, target.host, target.fullPath].join(':')
}

export function assistantContextLabel(context: AiAssistantContext): string {
  switch (context.kind) {
    case 'commit': return context.hash.slice(0, 10) + (context.path ? ` · ${context.path}` : '')
    case 'change': return `${context.path} (${context.staged ? 'index' : 'working tree'})`
    case 'diffSelection': return `${context.path} · ${context.range}`
    case 'file': return context.startLine ? `${context.path}:${context.startLine}` : context.path
    case 'forgeItem': return `${context.itemKind === 'pr' ? 'PR' : 'Issue'} #${context.number}${context.path ? ` · ${context.path}` : ''}`
    case 'ciJob': return `CI · ${context.jobId}`
    case 'ref': return context.name
    case 'stash': return context.ref
    case 'reflog': return context.selector
    case 'terminal': return context.shell
  }
}

export interface AiAssistantThread {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  messages: AiAssistantMessage[]
  contextUsage?: AiAssistantContextUsage
  acpSession?: AiAcpSession
}

export interface AiAssistantThreads {
  activeThreadId: string | null
  threads: AiAssistantThread[]
}

/** The snapshot is sent with the current turn only. */
export interface AiAssistantAttachment {
  context: AiAssistantContext
  snippet?: string
  snippetTruncated?: boolean
}

export interface AiAssistantRequest {
  feature: 'assistant'
  repoPath: string
  locale: LocaleCode
  /** Conversation so far; the last entry is the user's new message */
  messages: AiAssistantMessage[]
  attachments?: AiAssistantAttachment[]
  selection?: AiAssistantSelection
  threadId?: string
  restartSession?: boolean
}

export type AiTaskRequest =
  | AiCommitMessageRequest
  | AiCiAnalysisRequest
  | AiItemSummaryRequest
  | AiTerminalExplainRequest
  | AiTerminalCommandRequest
  | AiAssistantRequest

export const AI_TASK_FEATURES: ReadonlyArray<AiTaskRequest['feature']> = [
  'commitMessage',
  'ciAnalysis',
  'itemSummary',
  'terminalExplain',
  'terminalCommand',
  'assistant'
]

/** Which per-feature model setting a task uses */
export function aiFeatureOfTask(feature: AiTaskRequest['feature']): AiFeature {
  if (feature === 'terminalExplain' || feature === 'terminalCommand') return 'terminal'
  return feature
}

/**
 * Git write operations the assistant may propose. Each maps to an existing IPC call and only runs
 * after the user confirms it in the UI.
 */
export type AiPlanStep = { reason: string } & (
  | { kind: 'checkout'; target: string; isRemoteBranch?: boolean }
  | { kind: 'createBranch'; name: string; startPoint?: string; checkout?: boolean }
  | { kind: 'renameBranch'; oldName: string; newName: string }
  | { kind: 'deleteBranch'; name: string; force?: boolean }
  | { kind: 'merge'; ref: string }
  | { kind: 'rebase'; ref: string }
  | { kind: 'cherryPick'; hash: string }
  | { kind: 'revert'; hash: string }
  | { kind: 'reset'; hash: string; mode: 'soft' | 'mixed' | 'hard' }
  | { kind: 'stageAll' }
  | { kind: 'unstageAll' }
  | { kind: 'commit'; subject: string; body?: string }
  | { kind: 'stashPush'; message?: string; includeUntracked?: boolean }
  | { kind: 'stashApply'; ref: string }
  | { kind: 'stashPop'; ref: string }
  | { kind: 'stashDrop'; ref: string }
  | { kind: 'fetch'; remote?: string }
  | { kind: 'pull' }
  | { kind: 'push'; forceWithLease?: boolean; setUpstream?: boolean }
  | { kind: 'createTag'; name: string; target: string; message?: string }
  | {
      kind: 'workflow'
      action: 'merge-abort' | 'rebase-abort' | 'rebase-continue' | 'rebase-skip' | 'cherry-pick-abort' | 'revert-abort'
    }
)

export type AiPlanStepKind = AiPlanStep['kind']

/** Steps that can lose work or rewrite shared history; the UI asks a second time for these */
export function isDangerousPlanStep(step: AiPlanStep): boolean {
  switch (step.kind) {
    case 'reset':
      return step.mode === 'hard'
    case 'deleteBranch':
      return Boolean(step.force)
    case 'push':
      return Boolean(step.forceWithLease)
    case 'stashDrop':
      return true
    case 'workflow':
      return step.action === 'rebase-skip' || step.action.endsWith('-abort')
    default:
      return false
  }
}

export type AiPlanStatus = 'pending' | 'running' | 'done' | 'failed' | 'dismissed'

export interface AiPlanWorkspaceSnapshot {
  headOid: string | null
  branch: string | null
  detached: boolean
  entries: string[]
}

export interface AiPlan {
  summary: string
  steps: AiPlanStep[]
  status: AiPlanStatus
  /** Index of the step that failed, when `status` is `failed` */
  failedStep?: number
  error?: string
  workspaceSnapshot?: AiPlanWorkspaceSnapshot
}

export interface AiAssistantMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  reasoning?: string
  contexts?: AiAssistantContext[]
  /** Read tools the assistant ran for this answer, e.g. "git status" */
  tools?: string[]
  permissions?: AiPermissionAuditEntry[]
  /** Total elapsed generation time in milliseconds */
  durationMs?: number
  plan?: AiPlan
  createdAt: number
}

export type AiAssistantActivity = 'waiting' | 'active' | 'delayed'

export interface AiAssistantContextUsage {
  providerId: string
  model: string
  inputTokens: number
  /** Effective context window measured by an ACP Agent for this model. */
  contextWindow?: number
  estimated: boolean
  historyTruncated: boolean
  attachmentsTruncated: boolean
  compacted?: boolean
}

export interface AiAcpSessionOptions {
  providerId: string
  models: AiModelInfo[]
  model?: string
  efforts: AiModelInfo[]
  effort?: string
}

export type AiPermissionRiskLevel = 'normal' | 'high'
export type AiPermissionDecision = { action: 'allow_once' | 'reject_once'; optionId?: string }
export type AiPermissionOutcome = 'allowed' | 'rejected' | 'blocked_by_policy' | 'cancelled'

export interface AiPermissionRequest {
  requestId: string
  taskId: string
  providerName: string
  repoPath: string
  category: 'execute' | 'other'
  title: string
  command?: string
  rawInput?: string
  riskLevel: AiPermissionRiskLevel
  riskReasons: string[]
  options: Array<{ optionId: string; name: string; kind: string }>
}

export interface AiPermissionAuditEntry {
  id: string
  category: 'file_write' | 'execute' | 'other'
  title: string
  command?: string
  outcome: AiPermissionOutcome
  reason?: string
  createdAt: number
}

export type AiTaskEvent =
  | { taskId: string; kind: 'delta'; text: string }
  | { taskId: string; kind: 'thought'; text: string }
  | { taskId: string; kind: 'activity'; activity: AiAssistantActivity }
  | { taskId: string; kind: 'contextUsage'; usage: AiAssistantContextUsage }
  | { taskId: string; kind: 'permissionRequest'; request: AiPermissionRequest }
  | { taskId: string; kind: 'permissionResolved'; requestId: string; audit: AiPermissionAuditEntry }
  | ({ taskId: string; kind: 'sessionBound' } & AiAcpSession)
  | ({ taskId: string; kind: 'sessionModels' } & AiAcpSessionOptions)
  | { taskId: string; kind: 'repoRefresh'; repoPath: string }
  /** The assistant ran a read-only tool; `label` is a short description such as "git status" */
  | { taskId: string; kind: 'tool'; label: string }
  /** The assistant proposed write operations; nothing has run yet */
  | { taskId: string; kind: 'plan'; plan: AiPlan }
  /** `cached`: the text came from the local summary cache */
  | { taskId: string; kind: 'done'; cached?: boolean; durationMs?: number }
  | { taskId: string; kind: 'error'; error: FriendlyGitError }
