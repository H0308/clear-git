import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app } from 'electron'
import { aiRepoKey, type AiAssistantMessage } from '@shared/ai-types'

const MAX_MESSAGES_PER_REPO = 100
const MAX_REPOS = 50
const MAX_CONTENT = 40_000

interface ChatFile {
  version: 1
  chats: Record<string, { updatedAt: number; messages: AiAssistantMessage[] }>
}

/** Assistant conversations per repository, kept across restarts */
export class AiChatStore {
  private readonly filePath: string
  private chats: ChatFile['chats']

  constructor() {
    this.filePath = join(app.getPath('userData'), 'cleargit-ai-chats.json')
    this.chats = this.load()
  }

  private load(): ChatFile['chats'] {
    try {
      if (!existsSync(this.filePath)) return {}
      const raw = JSON.parse(readFileSync(this.filePath, 'utf-8')) as Partial<ChatFile>
      return raw.chats && typeof raw.chats === 'object' ? raw.chats : {}
    } catch {
      return {}
    }
  }

  private save(): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    const data: ChatFile = { version: 1, chats: this.chats }
    writeFileSync(this.filePath, JSON.stringify(data), 'utf-8')
  }

  get(repoPath: string): AiAssistantMessage[] {
    return this.chats[aiRepoKey(repoPath)]?.messages ?? []
  }

  set(repoPath: string, messages: AiAssistantMessage[]): void {
    const key = aiRepoKey(repoPath)
    if (!Array.isArray(messages) || messages.length === 0) {
      delete this.chats[key]
      this.save()
      return
    }
    const clean = messages
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .slice(-MAX_MESSAGES_PER_REPO)
      .map((m) => ({ ...m, content: m.content.slice(0, MAX_CONTENT) }))
    this.chats[key] = { updatedAt: Date.now(), messages: clean }
    const keys = Object.keys(this.chats)
    if (keys.length > MAX_REPOS) {
      keys
        .sort((a, b) => this.chats[a].updatedAt - this.chats[b].updatedAt)
        .slice(0, keys.length - MAX_REPOS)
        .forEach((k) => delete this.chats[k])
    }
    this.save()
  }
}
