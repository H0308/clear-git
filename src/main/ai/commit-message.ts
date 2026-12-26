import type { AiCommitMessageRequest } from '@shared/ai-types'
import type { GitService } from '../git/service'
import type { AiChatRequest } from './providers'
import { isEnvFile, redactEnvDiff, redactSecrets } from './redact'

/** Total characters of diff text sent to the model */
const DIFF_BUDGET = 24_000
const MIN_FILE_BUDGET = 1_500
const RECENT_SUBJECTS = 20

/** Generated or vendored files: their diff says nothing about intent and wastes the budget */
const NOISE_FILE = [
  /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?|npm-shrinkwrap\.json)$/i,
  /(^|\/)(Cargo\.lock|poetry\.lock|Pipfile\.lock|uv\.lock|composer\.lock|Gemfile\.lock|go\.sum|flake\.lock)$/i,
  /\.lock$/i,
  /\.min\.(js|css)$/i,
  /\.map$/i
]

interface FileDiffChunk {
  path: string
  text: string
}

function splitDiff(raw: string): FileDiffChunk[] {
  const chunks: FileDiffChunk[] = []
  for (const part of raw.split(/^(?=diff --git )/m)) {
    if (!part.startsWith('diff --git ')) continue
    const plus = part.match(/^\+\+\+ b\/(.+)$/m)
    const header = part.match(/^diff --git a\/.+ b\/(.+)$/m)
    chunks.push({ path: (plus?.[1] ?? header?.[1] ?? '').trim(), text: part })
  }
  return chunks
}

function clip(text: string, limit: number): string {
  if (text.length <= limit) return text
  const cut = text.lastIndexOf('\n', limit)
  const kept = text.slice(0, cut > 0 ? cut : limit)
  const omitted = text.slice(kept.length).split('\n').length
  return `${kept}\n... [${omitted} more lines truncated]\n`
}

function buildDiffSection(raw: string, redact: boolean): string {
  const files = splitDiff(raw)
  const skipped: string[] = []
  const kept: FileDiffChunk[] = []
  for (const file of files) {
    if (NOISE_FILE.some((re) => re.test(file.path)) || /^Binary files /m.test(file.text)) {
      skipped.push(file.path)
      continue
    }
    let text = file.text
    if (redact) {
      if (isEnvFile(file.path)) text = redactEnvDiff(text)
      text = redactSecrets(text)
    }
    kept.push({ path: file.path, text })
  }

  const perFile = Math.max(MIN_FILE_BUDGET, Math.floor(DIFF_BUDGET / Math.max(1, kept.length)))
  let remaining = DIFF_BUDGET
  const parts: string[] = []
  let omitted = 0
  for (const file of kept) {
    if (remaining < 200) {
      omitted += 1
      continue
    }
    const piece = clip(file.text, Math.min(perFile, remaining))
    parts.push(piece)
    remaining -= piece.length
  }
  if (omitted > 0) parts.push(`... [diff of ${omitted} more files omitted; see the stat above]\n`)
  if (skipped.length > 0) {
    parts.push(`[Lock / generated / binary files changed, diff not shown: ${skipped.join(', ')}]\n`)
  }
  return parts.join('')
}

/** Throws `AI_ERROR:NO_STAGED` when nothing is staged */
export async function buildCommitMessageChat(
  git: GitService,
  request: AiCommitMessageRequest,
  options: { redact: boolean; extraInstructions: string }
): Promise<AiChatRequest> {
  const cwd = request.repoPath
  const diffArgs = ['diff', '--cached', '--no-color', '--no-ext-diff', '--no-textconv', '-M']
  const [stat, diff, log] = await Promise.all([
    git.executor.exec({ cwd, args: [...diffArgs, '--stat=120'], skipLog: true }),
    git.executor.exec({
      cwd,
      args: [...diffArgs, '-U3'],
      skipLog: true,
      maxOutputBytes: 2 * 1024 * 1024
    }),
    // A repository without commits exits non-zero here; that only means "no style samples"
    git.executor.exec({
      cwd,
      args: ['log', `-n${RECENT_SUBJECTS}`, '--no-merges', '--format=%s'],
      skipLog: true,
      allowNonZeroExit: true
    })
  ])

  if (!diff.stdout.trim()) {
    throw new Error('AI_ERROR:NO_STAGED:')
  }

  const subjects = log.exitCode === 0 ? log.stdout.split('\n').filter((s) => s.trim()) : []
  const fallbackLanguage = request.locale === 'zh-CN' ? 'Simplified Chinese' : 'English'
  const limit = request.summaryLimit > 0 ? request.summaryLimit : 72

  const systemLines = [
    'You write git commit messages for the staged changes of a repository.',
    'Output only the commit message, with no code fences, quotes, or commentary.',
    `Line 1 is the subject, at most ${limit} characters, describing the change as a whole.`,
    'Optionally add a blank line and a short body (a few "- " bullet points) explaining what changed and why. Skip the body for small, self-explanatory changes.',
    subjects.length > 0
      ? 'Match the language, prefix convention (for example "feat:", "fix:", scopes, ticket ids), capitalization and tone of the recent commit subjects. They show the house style; do not copy their content.'
      : `The repository has no history yet: use the Conventional Commits format, written in ${fallbackLanguage}.`,
    'Describe only what the diff shows. Do not invent motivations, issue numbers or test results.'
  ]
  const extra = options.extraInstructions.trim()
  if (extra) systemLines.push('', 'Repository-specific instructions from the user:', extra)

  const userParts: string[] = []
  if (subjects.length > 0) {
    userParts.push(`Recent commit subjects (newest first):\n${subjects.map((s) => `- ${s}`).join('\n')}`)
  }
  userParts.push(`Staged changes (stat):\n${stat.stdout.trim()}`)
  userParts.push(`Staged diff:\n${buildDiffSection(diff.stdout, options.redact)}`)

  return {
    system: systemLines.join('\n'),
    messages: [{ role: 'user', content: userParts.join('\n\n') }],
    // Leaves room for models that spend output tokens on reasoning first
    maxTokens: 2048
  }
}
