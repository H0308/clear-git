import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app } from 'electron'
import type { AiItemSummaryRequest } from '@shared/ai-types'
import type { ForgeComment, ForgeIssueDetail, ForgePullRequestDetail } from '@shared/forge-types'
import type { ForgeTokensConfig } from '@shared/settings-types'
import type { ForgeService } from '../forge/service'
import type { AiChatRequest } from './providers'
import { clipHead, maybeRedact, outputLanguage } from './text'

const BODY_BUDGET = 8_000
const COMMENT_BUDGET = 2_000
const COMMENTS_TOTAL_BUDGET = 22_000
const MAX_FILES_LISTED = 100
const MAX_CACHE_ENTRIES = 300

interface CacheEntry {
  updatedAt: string
  commentsCount: number
  locale: string
  text: string
  savedAt: number
}

export function itemSummaryCacheKey(request: AiItemSummaryRequest): string {
  const { target } = request
  return `${target.provider}|${target.host}|${target.fullPath}|${request.kind}|${request.number}`.toLowerCase()
}

/** Generated summaries keyed by item, valid while the item's `updatedAt` and comment count match */
export class AiSummaryCache {
  private readonly filePath: string
  private entries: Record<string, CacheEntry>

  constructor() {
    this.filePath = join(app.getPath('userData'), 'cleargit-ai-summaries.json')
    this.entries = this.load()
  }

  getFilePath(): string {
    return this.filePath
  }

  getCount(): number {
    return Object.keys(this.entries).length
  }

  clear(): void {
    rmSync(this.filePath, { force: true })
    this.entries = {}
  }

  private load(): Record<string, CacheEntry> {
    try {
      if (!existsSync(this.filePath)) return {}
      const raw = JSON.parse(readFileSync(this.filePath, 'utf-8')) as { entries?: Record<string, CacheEntry> }
      return raw.entries && typeof raw.entries === 'object' ? raw.entries : {}
    } catch {
      return {}
    }
  }

  get(request: AiItemSummaryRequest): string | null {
    const entry = this.entries[itemSummaryCacheKey(request)]
    if (
      !entry ||
      entry.updatedAt !== request.updatedAt ||
      entry.commentsCount !== request.commentsCount ||
      entry.locale !== request.locale
    ) {
      return null
    }
    return entry.text
  }

  set(request: AiItemSummaryRequest, text: string): void {
    this.entries[itemSummaryCacheKey(request)] = {
      updatedAt: request.updatedAt,
      commentsCount: request.commentsCount,
      locale: request.locale,
      text,
      savedAt: Date.now()
    }
    const keys = Object.keys(this.entries)
    if (keys.length > MAX_CACHE_ENTRIES) {
      keys
        .sort((a, b) => this.entries[a].savedAt - this.entries[b].savedAt)
        .slice(0, keys.length - MAX_CACHE_ENTRIES)
        .forEach((k) => delete this.entries[k])
    }
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      writeFileSync(this.filePath, JSON.stringify({ version: 1, entries: this.entries }), 'utf-8')
    } catch {
      // A failed write only costs a regeneration next time
    }
  }
}

function formatComment(c: ForgeComment): string {
  return `[${c.createdAt}] ${c.author.login}:\n${clipHead(c.body.trim() || '(empty)', COMMENT_BUDGET)}`
}

/** All comments when they fit; otherwise the first few and as many of the latest as the budget allows */
export function selectComments(comments: ForgeComment[]): string {
  const formatted = comments.map(formatComment)
  const total = formatted.reduce((sum, s) => sum + s.length, 0)
  if (total <= COMMENTS_TOTAL_BUDGET) return formatted.join('\n\n')
  const head = formatted.slice(0, 3)
  let budget = COMMENTS_TOTAL_BUDGET - head.reduce((sum, s) => sum + s.length, 0)
  const tail: string[] = []
  for (let i = formatted.length - 1; i >= 3 && budget > 0; i--) {
    budget -= formatted[i].length
    if (budget >= 0) tail.unshift(formatted[i])
  }
  const skipped = formatted.length - head.length - tail.length
  return [...head, `... (${skipped} comments in the middle omitted)`, ...tail].join('\n\n')
}

export async function buildItemSummaryChat(
  forge: ForgeService,
  tokens: ForgeTokensConfig,
  request: AiItemSummaryRequest,
  options: { redact: boolean }
): Promise<AiChatRequest> {
  const detail: ForgeIssueDetail | ForgePullRequestDetail =
    request.kind === 'pr'
      ? await forge.getPullRequestDetail(request.target, request.number, tokens)
      : await forge.getIssueDetail(request.target, request.number, tokens)

  const parts = [
    `${request.kind === 'pr' ? 'Pull request' : 'Issue'} #${detail.number}: ${detail.title}`,
    `State: ${detail.state}; author: ${detail.author.login}; labels: ${detail.labels.map((l) => l.name).join(', ') || 'none'}; created ${detail.createdAt}; updated ${detail.updatedAt}`
  ]
  if ('files' in detail) {
    const pr = detail
    parts.push(`Branches: ${pr.headRef} -> ${pr.baseRef}`)
    const files = pr.files
      .slice(0, MAX_FILES_LISTED)
      .map((f) => `- ${f.filename} (${f.status}, +${f.additions} -${f.deletions})`)
    if (pr.files.length > MAX_FILES_LISTED) files.push(`- ... ${pr.files.length - MAX_FILES_LISTED} more files`)
    parts.push(`Changed files:\n${files.join('\n') || '(none)'}`)
  }
  parts.push(`Description:\n${clipHead(detail.body.trim() || '(empty)', BODY_BUDGET)}`)
  parts.push(
    `Comments (${detail.comments.length}, oldest first):\n${detail.comments.length ? selectComments(detail.comments) : '(none)'}`
  )

  const zh = request.locale === 'zh-CN'
  const headings = zh ? ['问题', '当前结论', '待办'] : ['Problem', 'Current Conclusion', 'Open Items']
  return {
    system: [
      'You summarize a code forge discussion so a developer can catch up without reading the whole thread.',
      `Answer in ${outputLanguage(request.locale)} Markdown with exactly these sections:`,
      `## ${headings[0]} — what is being reported or proposed, in 1 to 3 sentences.`,
      `## ${headings[1]} — where the discussion stands: decisions, agreed approach, or the latest findings. Mention who decided when it matters.`,
      `## ${headings[2]} — bullet list of unresolved questions and next actions with owners when known; write a single bullet saying there are none if so.`,
      'Be factual and brief. Do not invent information that is not in the thread.'
    ].join('\n'),
    messages: [{ role: 'user', content: maybeRedact(parts.join('\n\n'), options.redact) }],
    maxTokens: 2048
  }
}
