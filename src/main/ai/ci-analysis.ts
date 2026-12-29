import { parseCiLogLines } from '@shared/ci-log'
import type { AiCiAnalysisRequest } from '@shared/ai-types'
import type { ForgeConfig } from '@shared/forge-types'
import type { GitService } from '../git/service'
import type { ForgeService } from '../forge/service'
import type { AiChatRequest } from './providers'
import { clipHead, maybeRedact, outputLanguage } from './text'

const LOG_BUDGET = 18_000
const TAIL_LINES = 120
const CONTEXT_LINES = 8
const WORKFLOW_BUDGET = 8_000
const COMMIT_BUDGET = 8_000

const FAILURE_PATTERN =
  /\b(error|errors|failed|failure|fatal|exception|traceback|panic|assert(ion)?|denied|not found|cannot|unable to|exit code [1-9]\d*|exited with code [1-9]\d*)\b|npm ERR!|ERR_|✖|✗/i

interface NumberedLine {
  n: number
  text: string
}

/**
 * Picks the lines most likely to explain a failure: windows around error-looking lines (latest
 * first) plus the tail. Line numbers match the CI log viewer.
 */
export function selectLogExcerpt(rawLog: string): string {
  const lines = parseCiLogLines(rawLog)
  if (lines.length === 0) return '(empty log)'

  const keep = new Set<number>()
  for (let i = Math.max(0, lines.length - TAIL_LINES); i < lines.length; i++) keep.add(i)

  const hits: number[] = []
  lines.forEach((line, i) => {
    if (line.tone === 'error' || FAILURE_PATTERN.test(line.text)) hits.push(i)
  })

  const size = () => {
    let total = 0
    for (const i of keep) total += lines[i].text.length + 10
    return total
  }
  // Later failures are usually the cause; earlier ones are often warnings or retries
  for (const hit of hits.reverse()) {
    if (size() > LOG_BUDGET) break
    for (let i = Math.max(0, hit - CONTEXT_LINES); i <= Math.min(lines.length - 1, hit + CONTEXT_LINES); i++) {
      keep.add(i)
    }
  }

  const picked: NumberedLine[] = [...keep]
    .sort((a, b) => a - b)
    .map((i) => ({ n: i + 1, text: lines[i].text.slice(0, 400) }))

  const out: string[] = []
  let prev = 0
  for (const line of picked) {
    if (line.n > prev + 1) out.push(`... (lines ${prev + 1}-${line.n - 1} omitted)`)
    out.push(`L${line.n}: ${line.text}`)
    prev = line.n
  }
  if (prev < lines.length) out.push(`... (lines ${prev + 1}-${lines.length} omitted)`)
  // Over budget even after selection: keep the end, where the failure is
  let text = out.join('\n')
  if (text.length > LOG_BUDGET * 1.3) text = text.slice(text.length - LOG_BUDGET * 1.3)
  return text
}

async function commitAvailable(git: GitService, cwd: string, sha: string): Promise<boolean> {
  if (!/^[0-9a-f]{7,64}$/i.test(sha)) return false
  const res = await git.executor.exec({
    cwd,
    args: ['cat-file', '-e', `${sha}^{commit}`],
    skipLog: true,
    allowNonZeroExit: true
  })
  return res.exitCode === 0
}

async function readAtRev(git: GitService, cwd: string, rev: string, path: string): Promise<string | null> {
  const res = await git.executor.exec({
    cwd,
    args: ['show', `${rev}:${path}`],
    skipLog: true,
    allowNonZeroExit: true,
    maxOutputBytes: 256 * 1024
  })
  return res.exitCode === 0 ? res.stdout : null
}

/** The workflow definition at the run's commit (or HEAD when the commit is not fetched) */
async function findWorkflowFile(
  git: GitService,
  cwd: string,
  rev: string,
  provider: string,
  workflowName: string
): Promise<{ path: string; text: string } | null> {
  if (provider === 'gitlab') {
    const text = await readAtRev(git, cwd, rev, '.gitlab-ci.yml')
    return text === null ? null : { path: '.gitlab-ci.yml', text }
  }
  const ls = await git.executor.exec({
    cwd,
    args: ['ls-tree', '--name-only', rev, '.github/workflows/'],
    skipLog: true,
    allowNonZeroExit: true
  })
  if (ls.exitCode !== 0) return null
  const files = ls.stdout
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => /\.ya?ml$/i.test(s))
  let fallback: { path: string; text: string } | null = null
  for (const path of files) {
    const text = await readAtRev(git, cwd, rev, path)
    if (text === null) continue
    const name = text.match(/^name:\s*['"]?(.+?)['"]?\s*$/m)?.[1]
    if (name && name === workflowName) return { path, text }
    // A workflow without `name:` is shown by its file path
    if (workflowName && (path.endsWith(`/${workflowName}`) || path === workflowName)) {
      return { path, text }
    }
    if (files.length === 1) fallback = { path, text }
  }
  return fallback
}

export async function buildCiAnalysisChat(
  git: GitService,
  forge: ForgeService,
  forgeConfig: ForgeConfig,
  request: AiCiAnalysisRequest,
  options: { redact: boolean }
): Promise<AiChatRequest> {
  const { target, runId, jobId } = request
  const [detail, log] = await Promise.all([
    forge.getCiRunDetail(target, runId, forgeConfig, request.repoPath),
    forge.getCiJobLog(target, jobId, forgeConfig, request.repoPath)
  ])
  const job = detail.jobs.find((j) => j.id === jobId)
  const cwd = request.repoPath

  const hasCommit = await commitAvailable(git, cwd, detail.sha)
  const rev = hasCommit ? detail.sha : 'HEAD'
  const workflow = await findWorkflowFile(git, cwd, rev, target.provider, detail.workflowName)

  let commitSection = ''
  if (hasCommit) {
    const [stat, patch] = await Promise.all([
      git.executor.exec({
        cwd,
        args: ['show', '--no-color', '--stat=120', '--format=%h %s%n%n%b', detail.sha],
        skipLog: true
      }),
      git.executor.exec({
        cwd,
        args: ['show', '--no-color', '--no-ext-diff', '--format=', '-U2', detail.sha],
        skipLog: true,
        maxOutputBytes: 1024 * 1024
      })
    ])
    commitSection = `${stat.stdout.trim()}\n\n${clipHead(patch.stdout, COMMIT_BUDGET)}`
  }

  const steps = job?.steps.length
    ? job.steps.map((s) => `- ${s.name}: ${s.status}`).join('\n')
    : '(no step breakdown)'

  const parts = [
    `Run: ${detail.workflowName || detail.title} #${detail.number} on branch ${detail.branch} (event: ${detail.event}, commit ${detail.sha.slice(0, 10)})`,
    `Failed job: ${job?.name ?? jobId}${job?.stage ? ` (stage ${job.stage})` : ''}, status ${job?.status ?? 'unknown'}`,
    `Steps:\n${steps}`,
    `Job log excerpt (line numbers as shown in the log viewer${log.truncated ? '; the downloaded log was truncated to its tail' : ''}):\n${maybeRedact(selectLogExcerpt(log.text), options.redact)}`
  ]
  if (workflow) {
    parts.push(
      `Workflow definition ${workflow.path}${hasCommit ? '' : ' (from local HEAD; the run commit is not fetched)'}:\n${maybeRedact(clipHead(workflow.text, WORKFLOW_BUDGET), options.redact)}`
    )
  }
  if (commitSection) {
    parts.push(`Commit that triggered the run:\n${maybeRedact(commitSection, options.redact)}`)
  }

  const zh = request.locale === 'zh-CN'
  const headings = zh ? ['根因', '证据', '修复建议'] : ['Root Cause', 'Evidence', 'Suggested Fix']
  return {
    system: [
      'You analyze failed CI jobs for a developer and find why the job failed.',
      `Answer in ${outputLanguage(request.locale)} Markdown with exactly these sections:`,
      `## ${headings[0]} — one or two sentences naming the actual cause.`,
      `## ${headings[1]} — 1 to 5 bullet points, each starting with the log line reference exactly as given (for example "L123") followed by the quoted text.`,
      `## ${headings[2]} — concrete steps or code/config changes. Point to files from the commit or workflow when relevant.`,
      'Distinguish the root failure from follow-on errors. If the excerpt is not enough to be sure, say what is missing instead of guessing.'
    ].join('\n'),
    messages: [{ role: 'user', content: parts.join('\n\n') }],
    maxTokens: 3000
  }
}
