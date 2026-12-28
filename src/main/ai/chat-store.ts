import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { app } from 'electron'
import { aiRepoKey, MAX_ASSISTANT_CONTEXTS, type AiAcpSession, type AiAssistantContextUsage, type AiAssistantMessage, type AiAssistantThreads, type AiPermissionAuditEntry } from '@shared/ai-types'
import { parseContext } from './context-resolver'

const MAX_MESSAGES_PER_REPO = 100
const MAX_REPOS = 50
const MAX_CONTENT = 40_000

type ChatRepos = Record<string, AiAssistantThreads>
const EMPTY_THREADS: AiAssistantThreads = { activeThreadId: null, threads: [] }

function cleanContextUsage(usage: AiAssistantContextUsage | undefined): AiAssistantContextUsage | undefined {
  if (!usage || typeof usage.providerId !== 'string' || typeof usage.model !== 'string' ||
      !Number.isSafeInteger(usage.inputTokens) || usage.inputTokens <= 0 ||
      typeof usage.estimated !== 'boolean') return undefined
  return {
    providerId: usage.providerId,
    model: usage.model,
    inputTokens: usage.inputTokens,
    contextWindow: typeof usage.contextWindow === 'number' && Number.isSafeInteger(usage.contextWindow) && usage.contextWindow > 0
      ? usage.contextWindow : undefined,
    estimated: usage.estimated,
    historyTruncated: usage.historyTruncated === true,
    attachmentsTruncated: usage.attachmentsTruncated === true,
    compacted: usage.compacted === true
  }
}

function cleanMessages(messages: AiAssistantMessage[]): AiAssistantMessage[] {
  return messages
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-MAX_MESSAGES_PER_REPO)
    .map((m) => ({
      id: m.id, role: m.role, content: m.content.slice(0, MAX_CONTENT), createdAt: m.createdAt,
      plan: m.plan, tools: m.tools,
      reasoning: typeof m.reasoning === 'string' ? m.reasoning.slice(0, MAX_CONTENT) : undefined,
      permissions: cleanPermissions(m.permissions),
      durationMs: typeof m.durationMs === 'number' && Number.isFinite(m.durationMs) && m.durationMs >= 0
        ? Math.floor(m.durationMs) : undefined,
      contexts: Array.isArray(m.contexts) ? m.contexts.slice(0, MAX_ASSISTANT_CONTEXTS).flatMap((context) => {
        try { return [parseContext(context)] } catch { return [] }
      }) : undefined
    }))
}

function cleanSession(session: AiAcpSession | undefined): AiAcpSession | undefined {
  if (!session || typeof session.providerId !== 'string' || !session.providerId || session.providerId.length > 128 ||
      typeof session.sessionId !== 'string' || !session.sessionId || session.sessionId.length > 2048 ||
      session.sessionId.includes('\0')) return undefined
  return { providerId: session.providerId, sessionId: session.sessionId, prepared: session.prepared === true ? true : undefined }
}

function cleanPermissions(entries: AiPermissionAuditEntry[] | undefined): AiPermissionAuditEntry[] | undefined {
  if (!Array.isArray(entries)) return undefined
  return entries.filter((entry) => entry && typeof entry.id === 'string' && typeof entry.title === 'string' &&
    ['file_write', 'execute', 'other'].includes(entry.category) &&
    ['allowed', 'rejected', 'blocked_by_policy', 'cancelled'].includes(entry.outcome) && Number.isFinite(entry.createdAt)
  ).slice(-100).map((entry) => ({
    id: entry.id.slice(0, 64), title: entry.title.slice(0, 500), category: entry.category,
    outcome: entry.outcome, createdAt: entry.createdAt,
    command: typeof entry.command === 'string' ? entry.command.slice(0, 4000) : undefined,
    reason: typeof entry.reason === 'string' ? entry.reason.slice(0, 500) : undefined
  }))
}

/** Assistant conversations per repository, kept across restarts */
export class AiChatStore {
  private readonly filePath: string
  private chats: ChatRepos

  constructor() {
    this.filePath = join(app.getPath('userData'), 'cleargit-ai-chats.json')
    this.chats = this.load()
  }

  getFilePath(): string {
    return this.filePath
  }

  getStats(): { repoCount: number; threadCount: number } {
    const counts = Object.values(this.chats).map((repo) =>
      Array.isArray(repo?.threads) ? repo.threads.length : 0
    )
    return {
      repoCount: counts.filter(Boolean).length,
      threadCount: counts.reduce((sum, count) => sum + count, 0)
    }
  }

  clearAll(): void {
    rmSync(this.filePath + '.tmp', { force: true })
    rmSync(this.filePath, { force: true })
    this.chats = {}
  }

  private load(): ChatRepos {
    try {
      if (!existsSync(this.filePath)) return {}
      const raw = JSON.parse(readFileSync(this.filePath, 'utf-8')) as {
        version?: number
        repos?: ChatRepos
        chats?: Record<string, { updatedAt: number; messages: AiAssistantMessage[] }>
      }
      if (raw.version === 2 && raw.repos && typeof raw.repos === 'object') {
        return Object.fromEntries(Object.entries(raw.repos).flatMap(([key, repo]) =>
          Array.isArray(repo?.threads) ? [[key, { ...repo, threads: repo.threads
            .filter((thread) => thread && Array.isArray(thread.messages))
            .map((thread) => ({ ...thread, messages: cleanMessages(thread.messages), acpSession: cleanSession(thread.acpSession) })) }]] : []
        ))
      }
      if (raw.version !== 1 || !raw.chats) return {}
      const migrated: ChatRepos = Object.fromEntries(Object.entries(raw.chats).flatMap(([repo, old]) => {
        if (!Array.isArray(old?.messages) || !old.messages.length) return []
        const id = randomUUID()
        const messages = cleanMessages(old.messages)
        const title = messages.find((m) => m.role === 'user')?.content.trim().slice(0, 24) || ''
        return [[repo, { activeThreadId: id, threads: [{ id, title, createdAt: messages[0]?.createdAt ?? old.updatedAt, updatedAt: old.updatedAt, messages }] }]]
      }))
      try { this.save(migrated) } catch { /* A later save can finish migration. */ }
      return migrated
    } catch {
      return {}
    }
  }

  private save(repos: ChatRepos): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    const temporary = this.filePath + '.tmp'
    writeFileSync(temporary, JSON.stringify({ version: 2, repos }), 'utf-8')
    renameSync(temporary, this.filePath)
    this.chats = repos
  }

  get(repoPath: string): AiAssistantThreads {
    return this.chats[aiRepoKey(repoPath)] ?? EMPTY_THREADS
  }

  bindAcpSession(repoPath: string, threadId: string, session: AiAcpSession): void {
    const current = this.get(repoPath)
    const existing = current.threads.find((thread) => thread.id === threadId)
    if (!existing || (existing.acpSession?.sessionId === session.sessionId &&
      existing.acpSession.providerId === session.providerId && existing.acpSession.prepared === session.prepared)) return
    this.set(repoPath, current, { threadId, session })
  }

  set(repoPath: string, value: AiAssistantThreads, binding?: { threadId: string; session: AiAcpSession }): void {
    const key = aiRepoKey(repoPath)
    const saved = new Map(this.get(repoPath).threads.map((thread) => [thread.id, thread.acpSession]))
    const threads = value.threads
      .filter((thread) => thread && typeof thread.id === 'string' && Array.isArray(thread.messages))
      .slice(0, 20)
      .map((thread) => ({
        id: thread.id, title: String(thread.title ?? '').slice(0, 100), createdAt: thread.createdAt,
        updatedAt: thread.updatedAt, messages: cleanMessages(thread.messages),
        contextUsage: cleanContextUsage(thread.contextUsage),
        acpSession: cleanSession(binding?.threadId === thread.id ? binding.session : saved.get(thread.id))
      }))
    const repos = { ...this.chats }
    if (threads.length) repos[key] = {
      activeThreadId: threads.find((thread) => thread.id === value.activeThreadId)?.id ?? threads[0].id,
      threads
    }
    else delete repos[key]
    const keys = Object.keys(repos).sort((a, b) =>
      Math.max(...repos[b].threads.map((thread) => thread.updatedAt)) - Math.max(...repos[a].threads.map((thread) => thread.updatedAt))
    )
    this.save(Object.fromEntries(keys.slice(0, MAX_REPOS).map((repo) => [repo, repos[repo]])))
  }
}
