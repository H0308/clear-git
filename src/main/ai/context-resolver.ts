import { assistantContextLabel, assistantForgeKey, MAX_ASSISTANT_CONTEXTS, MAX_ASSISTANT_SNIPPET, type AiAssistantAttachment, type AiAssistantContext } from '@shared/ai-types'
import type { ForgeConfig, ForgeRepoTarget } from '@shared/forge-types'
import type { RepoFsService } from '../fs/service'
import type { ForgeService } from '../forge/service'
import type { GitService } from '../git/service'
import { getConfiguredGitLabHosts } from '../forge/providers/gitlab'
import { clipHead, clipTail, maybeRedact } from './text'
import { isEnvFile, redactEnvText } from './redact'
import { selectComments } from './item-summary'
import { selectLogExcerpt } from './ci-analysis'
import type { AiToolDef } from './tool-chat'

function field(value: unknown, max = 500): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f\x7f]/.test(value)) throw new Error('invalid context field')
  return value
}

function pathField(value: unknown): string {
  const path = field(value, 4096)
  if (/^(?:[\\/]|[a-z]:)/i.test(path) || (process.platform === 'win32' && path.includes(':')) ||
      path.split(/[\\/]/).some((part) => ['..', '.git'].includes(part.toLowerCase()))) throw new Error('invalid repository path')
  return path
}

function refField(value: unknown): string {
  const ref = field(value)
  if (ref.startsWith('-') || !/^[\p{L}\p{N}\p{M}_./@{}~^+-]+$/u.test(ref)) throw new Error('invalid Git reference')
  return ref
}

function positive(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw new Error('invalid positive integer')
  return value
}

export function parseContext(raw: unknown): AiAssistantContext {
  if (!raw || typeof raw !== 'object') throw new Error('invalid context')
  const c = raw as Record<string, unknown>
  switch (c.kind) {
    case 'commit': return { kind: c.kind, hash: refField(c.hash), path: c.path == null ? undefined : pathField(c.path) }
    case 'change':
    case 'diffSelection': {
      if (typeof c.staged !== 'boolean') throw new Error('invalid staged state')
      const path = pathField(c.path)
      return c.kind === 'change' ? { kind: c.kind, path, staged: c.staged } : { kind: c.kind, path, staged: c.staged, range: field(c.range) }
    }
    case 'file': return { kind: c.kind, path: pathField(c.path), startLine: c.startLine == null ? undefined : positive(c.startLine), endLine: c.endLine == null ? undefined : positive(c.endLine) }
    case 'forgeItem':
      if (c.itemKind !== 'pr' && c.itemKind !== 'issue') throw new Error('invalid forge item kind')
      return { kind: c.kind, target: field(c.target), itemKind: c.itemKind, number: positive(c.number), path: c.path == null ? undefined : pathField(c.path) }
    case 'ciJob': return { kind: c.kind, target: field(c.target), runId: field(c.runId), jobId: field(c.jobId) }
    case 'ref': return { kind: c.kind, name: refField(c.name) }
    case 'stash': return { kind: c.kind, ref: refField(c.ref) }
    case 'reflog': return { kind: c.kind, hash: refField(c.hash), selector: field(c.selector) }
    case 'terminal': return { kind: c.kind, shell: field(c.shell, 200) }
    default: throw new Error('unknown context')
  }
}

export function parseAttachments(raw: unknown): AiAssistantAttachment[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw) || raw.length > MAX_ASSISTANT_CONTEXTS) throw new Error('invalid attachment count')
  return raw.map((item) => {
    if (!item || typeof item !== 'object') throw new Error('invalid attachment')
    if (item.snippet !== undefined && (typeof item.snippet !== 'string' || item.snippet.length > MAX_ASSISTANT_SNIPPET)) throw new Error('invalid attachment snapshot')
    return { context: parseContext(item.context), snippet: item.snippet, snippetTruncated: item.snippetTruncated === true }
  })
}

function tool(name: string, description: string, properties: Record<string, { type: string }>, required: string[]): AiToolDef {
  return { name, description, parameters: { type: 'object', properties, required } }
}

const string = { type: 'string' }
const integer = { type: 'integer' }
const fileTools = [
  tool('repo_read_file', 'Read text from the current working tree', { path: string, startLine: integer, endLine: integer }, ['path']),
  tool('repo_search_files', 'Find files by path or name', { query: string, limit: integer }, ['query']),
  tool('git_grep', 'Find literal text in tracked files', { pattern: string, path: string, limit: integer }, ['pattern']),
  tool('git_stash_show', 'Read changes in a stash', { ref: string }, ['ref']),
  tool('git_diff_range', 'Compare branches or commits using their merge base', { base: string, head: string, path: string }, ['base', 'head'])
]
const forgeTools = [
  tool('forge_get_pr', 'Read a pull request in this repository', { number: integer }, ['number']),
  tool('forge_get_issue', 'Read an issue in this repository', { number: integer }, ['number']),
  tool('forge_list_prs', 'Find pull requests in this repository', { state: string, query: string }, [])
]
const ciTools = [
  tool('forge_get_ci_run', 'Read a CI run in this repository', { runId: string }, ['runId']),
  tool('forge_get_ci_job_log', 'Read the tail of a CI job log', { jobId: string }, ['jobId'])
]

const EXTRA_TOOL_LABELS: Record<string, string> = {
  repo_read_file: 'read file',
  repo_search_files: 'search files',
  git_grep: 'git grep',
  git_stash_show: 'git stash show',
  git_diff_range: 'git diff',
  forge_get_pr: 'PR detail',
  forge_get_issue: 'Issue detail',
  forge_list_prs: 'PR list',
  forge_get_ci_run: 'CI run',
  forge_get_ci_job_log: 'CI job log'
}

export function extraToolLabel(name: string): string {
  return Object.hasOwn(EXTRA_TOOL_LABELS, name) ? EXTRA_TOOL_LABELS[name] : name
}

export class AssistantContextResolver {
  private target?: Promise<ForgeRepoTarget | null>

  constructor(
    private readonly repoPath: string,
    private readonly git: GitService,
    private readonly fs: RepoFsService,
    private readonly forge: ForgeService,
    private readonly forgeConfig: ForgeConfig,
    private readonly redact: boolean,
    private readonly signal: AbortSignal
  ) {}

  private forgeTarget() {
    this.target ??= this.git.getRemoteDetails(this.repoPath).then((remoteDetails) => {
      const target = this.forge.detectFromRemotes(remoteDetails, this.forgeConfig, this.repoPath)
      if (target?.provider === 'gitlab' && target.host !== 'gitlab.com' &&
          !getConfiguredGitLabHosts(this.forgeConfig.accounts).has(target.host.toLowerCase())) return null
      return target
    }).catch(() => null)
    return this.target
  }

  async tools() {
    const target = await this.forgeTarget()
    return [...fileTools, ...(target ? forgeTools : []), ...(target?.ciApiSupported ? ciTools : [])]
  }

  private async exec(args: string[], allowNoMatch = false) {
    this.signal.throwIfAborted()
    const result = await this.git.executor.exec({
      cwd: this.repoPath, args: ['--literal-pathspecs', ...args], skipLog: true,
      maxOutputBytes: 48_000, timeoutMs: 15_000, allowNonZeroExit: allowNoMatch
    })
    if (allowNoMatch && result.exitCode > 1) throw new Error('Git search failed')
    return result.stdout
  }

  private async file(path: string, start = 1, end = start + 249) {
    const result = await this.fs.readFileContent(this.repoPath, path)
    if (result.content === undefined) return `File has no readable text (${result.size} bytes)`
    const content = this.redact && isEnvFile(result.relPath) ? redactEnvText(result.content) : result.content
    const lines = content.split(/\r?\n/)
    return lines.slice(start - 1, Math.min(end, start + 249))
      .map((line, index) => `${start + index}: ${line}`).join('\n') + `\n(${lines.length} total lines)`
  }

  private async remoteItem(target: ForgeRepoTarget, kind: 'pr' | 'issue', number: number, path?: string) {
    const detail = kind === 'pr'
      ? await this.forge.getPullRequestDetail(target, number, this.forgeConfig, this.repoPath)
      : await this.forge.getIssueDetail(target, number, this.forgeConfig, this.repoPath)
    const files = 'files' in detail ? detail.files : []
    const matching = path ? files.find((file) => file.filename === path) : undefined
    return [`${kind} #${number} · ${detail.title} · ${detail.state}`,
      path ? matching?.patch ?? 'No patch available for this file' : files.slice(0, 50).map((file) => file.filename).join('\n'),
      clipHead(detail.body, 4000),
      clipHead(selectComments(detail.comments), 5000)].filter(Boolean).join('\n\n')
  }

  private async resolve({ context: c, snippet }: AiAssistantAttachment) {
    this.signal.throwIfAborted()
    switch (c.kind) {
      case 'commit':
      case 'reflog': return this.exec(['show', '--no-color', '--no-ext-diff', '--no-textconv', '--format=fuller', '--stat', '-p', c.hash, '--', ...(c.kind === 'commit' && c.path ? [c.path] : [])])
      case 'change': {
        const diff = await this.exec(['diff', '--no-color', '--no-ext-diff', '--no-textconv', ...(c.staged ? ['--cached'] : []), '--stat', '-p', '--', c.path])
        if (diff.trim() || c.staged) return diff || '(no staged changes)'
        return (await this.exec(['ls-files', '--others', '--exclude-standard', '--', c.path])).trim()
          ? this.file(c.path) : '(no working tree diff)'
      }
      case 'file': return snippet ?? this.file(c.path, c.startLine, c.endLine)
      case 'terminal':
      case 'diffSelection': return snippet ?? '(snapshot unavailable)'
      case 'stash': return this.exec(['stash', 'show', '--no-ext-diff', '--no-textconv', '--stat', '-p', c.ref, '--'])
      case 'ref': {
        const log = await this.exec(['log', '--no-color', '--oneline', '-n15', c.name, '--'])
        const stat = await this.exec(['diff', '--no-color', '--no-ext-diff', '--stat', `HEAD...${c.name}`, '--']).catch(() => '')
        return [log, stat].filter(Boolean).join('\n\n')
      }
      case 'forgeItem':
      case 'ciJob': {
        const target = await this.forgeTarget()
        if (!target || assistantForgeKey(target) !== c.target) throw new Error('Forge target changed')
        if (c.kind === 'forgeItem') {
          const thread = await this.remoteItem(target, c.itemKind, c.number, c.path)
          return snippet
            ? `Focused excerpt / note (prioritize this):\n${snippet}\n\nFull thread context:\n${thread}`
            : thread
        }
        if (!target.ciApiSupported) throw new Error('CI is unavailable')
        const run = await this.forge.getCiRunDetail(target, c.runId, this.forgeConfig, this.repoPath)
        const job = run.jobs.find((item) => item.id === c.jobId)
        if (!job) throw new Error('Job is no longer in this run')
        const log = snippet ? '' : selectLogExcerpt((await this.forge.getCiJobLog(target, c.jobId, this.forgeConfig, this.repoPath)).text)
        return [run.title, JSON.stringify(job), snippet, log].filter(Boolean).join('\n\n')
      }
    }
  }

  async attachments(items: AiAssistantAttachment[]) {
    const budget = Math.min(14_000, Math.floor((28_000 - 2 * items.length) / Math.max(items.length, 1)))
    let truncated = items.some((item) => item.snippetTruncated)
    const limit = (text: string) => {
      const redacted = maybeRedact(text, this.redact)
      const bytes = Buffer.from(redacted, 'utf8')
      if (bytes.length <= budget) return redacted
      truncated = true
      return bytes.subarray(0, budget - 28).toString('utf8').replace(/\ufffd$/, '') + '\n[Context truncated]'
    }
    const resolved = await Promise.all(items.map(async (item) => {
      const heading = `[${item.context.kind}] ${assistantContextLabel(item.context)}`
      try {
        const content = await this.resolve(item)
        return limit(`${heading}\n${content}`)
      } catch {
        this.signal.throwIfAborted()
        return limit([heading, '(Context could not be loaded.)', item.snippet].filter(Boolean).join('\n'))
      }
    }))
    return { text: resolved.join('\n\n'), truncated }
  }

  async run(name: string, input: Record<string, unknown>) {
    this.signal.throwIfAborted()
    const max = input.limit == null ? 20 : Math.min(50, positive(input.limit))
    let output: string
    switch (name) {
      case 'repo_read_file': output = await this.file(pathField(input.path), input.startLine == null ? undefined : positive(input.startLine), input.endLine == null ? undefined : positive(input.endLine)); break
      case 'repo_search_files': output = (await this.fs.searchFiles(this.repoPath, field(input.query), max)).map((f) => f.relPath).join('\n'); break
      case 'git_grep': output = (await this.exec(['grep', '-F', '-n', '-I', '--no-color', '-e', field(input.pattern), '--', ...(input.path ? [pathField(input.path)] : [])], true)).split('\n').slice(0, max).join('\n'); break
      case 'git_stash_show': output = await this.resolve({ context: { kind: 'stash', ref: refField(input.ref) } }); break
      case 'git_diff_range': output = await this.exec(['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--stat', '-p', `${refField(input.base)}...${refField(input.head)}`, '--', ...(input.path ? [pathField(input.path)] : [])]); break
      default: {
        const target = await this.forgeTarget()
        if (!target) throw new Error('Forge is unavailable')
        if (name === 'forge_get_pr' || name === 'forge_get_issue') output = await this.remoteItem(target, name === 'forge_get_pr' ? 'pr' : 'issue', positive(input.number))
        else if (name === 'forge_list_prs') {
          const state = input.state === 'closed' || input.state === 'all' ? input.state : 'open'
          const result = await this.forge.listPullRequests(target, { state, search: input.query ? field(input.query) : undefined, perPage: 20 }, this.forgeConfig, this.repoPath)
          output = result.items.map((item) => `#${item.number} ${item.title} (${item.state})`).join('\n')
        } else if (name === 'forge_get_ci_run' && target.ciApiSupported) output = JSON.stringify(await this.forge.getCiRunDetail(target, field(input.runId), this.forgeConfig, this.repoPath))
        else if (name === 'forge_get_ci_job_log' && target.ciApiSupported) output = clipTail(selectLogExcerpt((await this.forge.getCiJobLog(target, field(input.jobId), this.forgeConfig, this.repoPath)).text), 12_000)
        else throw new Error('Unknown assistant tool')
      }
    }
    return clipHead(maybeRedact(output, this.redact), 12_000)
  }
}
