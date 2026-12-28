import { basename } from 'node:path'
import { ASSISTANT_HISTORY_MESSAGE_CHARS, type AiAssistantMessage, type AiPlan, type AiPlanStep, type AiPlanStepKind } from '@shared/ai-types'
import type { LocaleCode } from '@shared/settings-types'
import type { GitService } from '../git/service'
import type { AiChatMessage } from './providers'
import { clipHead, maybeRedact, outputLanguage } from './text'
import type { AiToolDef } from './tool-chat'

const TOOL_OUTPUT_LIMIT = 12_000
export const PROPOSE_PLAN_TOOL = 'propose_plan'
export const MAX_ASSISTANT_TOOL_CALLS = 40

const PLAN_KINDS: readonly AiPlanStepKind[] = [
  'checkout',
  'createBranch',
  'renameBranch',
  'deleteBranch',
  'merge',
  'rebase',
  'cherryPick',
  'revert',
  'reset',
  'stageAll',
  'unstageAll',
  'commit',
  'stashPush',
  'stashApply',
  'stashPop',
  'stashDrop',
  'fetch',
  'pull',
  'push',
  'createTag',
  'workflow'
]
const WORKFLOW_ACTIONS = ['merge-abort', 'rebase-abort', 'rebase-continue', 'rebase-skip', 'cherry-pick-abort', 'revert-abort'] as const

const optionalString = (description: string) => ({ type: 'string', description })

export const ASSISTANT_TOOLS: AiToolDef[] = [
  {
    name: 'git_status',
    description:
      'Working tree status: current branch, upstream ahead/behind, staged/unstaged/untracked files, and any merge, rebase or cherry-pick in progress.',
    parameters: { type: 'object', properties: {} }
  },
  {
    name: 'git_log',
    description: 'Commit graph as one line per commit, newest first.',
    parameters: {
      type: 'object',
      properties: {
        ref: optionalString('Branch, tag or commit to start from (default HEAD)'),
        all: { type: 'boolean', description: 'Include all branches' },
        limit: { type: 'integer', description: 'Number of commits, 1-50 (default 20)' },
        path: optionalString('Only commits touching this path')
      }
    }
  },
  {
    name: 'git_branches',
    description: 'Local and remote branches with their upstream and last commit.',
    parameters: { type: 'object', properties: {} }
  },
  {
    name: 'git_diff',
    description: 'Diff of the working tree (default), the staged changes, or between HEAD and a ref.',
    parameters: {
      type: 'object',
      properties: {
        staged: { type: 'boolean', description: 'Show staged changes' },
        ref: optionalString('Compare the working tree against this ref instead'),
        path: optionalString('Limit to this path')
      }
    }
  },
  {
    name: 'git_show',
    description: 'Details and patch of one commit.',
    parameters: {
      type: 'object',
      properties: { rev: { type: 'string', description: 'Commit hash or ref' } },
      required: ['rev']
    }
  },
  {
    name: 'git_stash_list',
    description: 'Stash entries.',
    parameters: { type: 'object', properties: {} }
  },
  {
    name: 'git_remotes',
    description: 'Configured remotes and their URLs.',
    parameters: { type: 'object', properties: {} }
  },
  {
    name: 'git_tags',
    description: 'Tags, newest first.',
    parameters: { type: 'object', properties: {} }
  },
  {
    name: 'git_reflog',
    description: 'Recent HEAD movements; useful to recover lost commits.',
    parameters: {
      type: 'object',
      properties: { limit: { type: 'integer', description: 'Entries, 1-50 (default 30)' } }
    }
  },
  {
    name: PROPOSE_PLAN_TOOL,
    description:
      'Propose git write operations. Nothing runs until the user confirms; the UI shows each step. Call this at most once, as your last action, after inspecting the repository. Fields used per kind: checkout(target, isRemoteBranch), createBranch(name, startPoint, checkout), renameBranch(oldName, newName), deleteBranch(name, force), merge(ref), rebase(ref), cherryPick(hash), revert(hash), reset(hash, mode), stageAll, unstageAll, commit(subject, body), stashPush(message, includeUntracked), stashApply/stashPop/stashDrop(ref like "stash@{0}"), fetch(remote), pull, push(forceWithLease, setUpstream), createTag(name, target, message), workflow(action).',
    parameters: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: 'One sentence describing what the plan achieves' },
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: [...PLAN_KINDS] },
              reason: { type: 'string', description: 'Why this step is needed' },
              target: optionalString('checkout target or tag target commit'),
              isRemoteBranch: { type: 'boolean' },
              name: optionalString('branch or tag name'),
              startPoint: optionalString('createBranch start point'),
              checkout: { type: 'boolean' },
              oldName: optionalString('renameBranch old name'),
              newName: optionalString('renameBranch new name'),
              force: { type: 'boolean' },
              ref: optionalString('merge/rebase ref or stash ref'),
              hash: optionalString('commit hash or ref'),
              mode: { type: 'string', enum: ['soft', 'mixed', 'hard'] },
              subject: optionalString('commit subject'),
              body: optionalString('commit body'),
              message: optionalString('stash or tag message'),
              includeUntracked: { type: 'boolean' },
              remote: optionalString('remote name'),
              forceWithLease: { type: 'boolean' },
              setUpstream: { type: 'boolean' },
              action: { type: 'string', enum: [...WORKFLOW_ACTIONS] }
            },
            required: ['kind', 'reason']
          }
        }
      },
      required: ['summary', 'steps']
    }
  }
]

const READ_TOOL_LABEL: Record<string, string> = {
  git_status: 'git status',
  git_log: 'git log',
  git_branches: 'git branch -a',
  git_diff: 'git diff',
  git_show: 'git show',
  git_stash_list: 'git stash list',
  git_remotes: 'git remote -v',
  git_tags: 'git tag',
  git_reflog: 'git reflog'
}

export function readToolLabel(name: string): string | null {
  return Object.hasOwn(READ_TOOL_LABEL, name) ? READ_TOOL_LABEL[name] : null
}

/** Refs and revisions from the model go into argument arrays; still refuse option-like values */
function revArg(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${field} is required`)
  const v = value.trim()
  if (v.length > 200 || v.startsWith('-') || !/^[\w./@{}~^+-]+$/.test(v)) {
    throw new Error(`invalid ${field}: ${v}`)
  }
  return v
}

function optionalRev(value: unknown, field: string): string | undefined {
  return value === undefined || value === null || value === '' ? undefined : revArg(value, field)
}

function pathArg(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string' || value.length > 500 || value.startsWith('-')) {
    throw new Error('invalid path')
  }
  return value
}

function limitArg(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? Math.floor(value) : Number.parseInt(String(value ?? ''), 10)
  return Number.isFinite(n) ? Math.min(50, Math.max(1, n)) : fallback
}

export async function runReadTool(
  git: GitService,
  cwd: string,
  name: string,
  input: Record<string, unknown>,
  redact: boolean
): Promise<string> {
  const exec = async (args: string[], maxOutputBytes = 1024 * 1024) => {
    const res = await git.executor.exec({
      cwd, args: ['--literal-pathspecs', ...args], skipLog: true, allowNonZeroExit: true, maxOutputBytes
    })
    if (res.exitCode !== 0) throw new Error(res.stderr.trim() || `git exited with ${res.exitCode}`)
    return res.stdout
  }
  let out: string
  switch (name) {
    case 'git_status':
      out = await exec(['-c', 'color.status=false', 'status'])
      break
    case 'git_log': {
      const args = ['log', '--graph', '--decorate', '--oneline', '--no-color', `-n${limitArg(input.limit, 20)}`]
      if (input.all === true) args.push('--all')
      else {
        const ref = optionalRev(input.ref, 'ref')
        if (ref) args.push(ref)
      }
      const path = pathArg(input.path)
      if (path) args.push('--', path)
      out = await exec(args)
      break
    }
    case 'git_branches':
      out = await exec(['branch', '-a', '-vv', '--no-color'])
      break
    case 'git_diff': {
      const base = ['diff', '--no-color', '--no-ext-diff', '--no-textconv']
      if (input.staged === true) base.push('--cached')
      else {
        const ref = optionalRev(input.ref, 'ref')
        if (ref) base.push(ref)
      }
      const path = pathArg(input.path)
      const tail = path ? ['--', path] : []
      const [stat, patch] = await Promise.all([
        exec([...base, '--stat=120', ...tail]),
        exec([...base, '-U3', ...tail], 2 * 1024 * 1024)
      ])
      out = stat.trim() ? `${stat.trim()}\n\n${patch}` : '(no differences)'
      break
    }
    case 'git_show': {
      const rev = revArg(input.rev, 'rev')
      out = await exec(['show', '--no-color', '--no-ext-diff', '--no-textconv', '--stat=120', '--format=fuller', '-p', rev], 2 * 1024 * 1024)
      break
    }
    case 'git_stash_list':
      out = (await exec(['stash', 'list'])) || '(no stashes)'
      break
    case 'git_remotes':
      out = (await exec(['remote', '-v'])) || '(no remotes)'
      break
    case 'git_tags':
      out = (await exec(['tag', '--sort=-creatordate', '-n1'])).split('\n').slice(0, 60).join('\n') || '(no tags)'
      break
    case 'git_reflog':
      out = await exec(['reflog', '--no-color', '-n', String(limitArg(input.limit, 30))])
      break
    default:
      throw new Error(`unknown tool: ${name}`)
  }
  return maybeRedact(clipHead(out, TOOL_OUTPUT_LIMIT), redact)
}

function text(value: unknown, field: string, max = 500): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${field} is required`)
  return value.trim().slice(0, max)
}

function optionalText(value: unknown, max = 2000): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined
}

const bool = (value: unknown) => value === true

function parseStep(raw: unknown): AiPlanStep {
  if (!raw || typeof raw !== 'object') throw new Error('step must be an object')
  const s = raw as Record<string, unknown>
  const kind = s.kind as AiPlanStepKind
  if (!PLAN_KINDS.includes(kind)) throw new Error(`unsupported step kind: ${String(s.kind)}`)
  const reason = optionalText(s.reason, 300) ?? ''
  switch (kind) {
    case 'checkout':
      return { kind, reason, target: revArg(s.target, 'target'), isRemoteBranch: bool(s.isRemoteBranch) }
    case 'createBranch':
      return {
        kind,
        reason,
        name: revArg(s.name, 'name'),
        startPoint: optionalRev(s.startPoint, 'startPoint'),
        checkout: bool(s.checkout)
      }
    case 'renameBranch':
      return { kind, reason, oldName: revArg(s.oldName, 'oldName'), newName: revArg(s.newName, 'newName') }
    case 'deleteBranch':
      return { kind, reason, name: revArg(s.name, 'name'), force: bool(s.force) }
    case 'merge':
    case 'rebase':
      return { kind, reason, ref: revArg(s.ref, 'ref') }
    case 'cherryPick':
    case 'revert':
      return { kind, reason, hash: revArg(s.hash, 'hash') }
    case 'reset': {
      const mode = s.mode === 'soft' || s.mode === 'hard' ? s.mode : 'mixed'
      return { kind, reason, hash: revArg(s.hash, 'hash'), mode }
    }
    case 'stageAll':
    case 'unstageAll':
    case 'pull':
      return { kind, reason }
    case 'commit':
      return { kind, reason, subject: text(s.subject, 'subject'), body: optionalText(s.body) }
    case 'stashPush':
      return { kind, reason, message: optionalText(s.message, 500), includeUntracked: bool(s.includeUntracked) }
    case 'stashApply':
    case 'stashPop':
    case 'stashDrop':
      return { kind, reason, ref: revArg(s.ref, 'ref') }
    case 'fetch':
      return { kind, reason, remote: optionalRev(s.remote, 'remote') }
    case 'push':
      return { kind, reason, forceWithLease: bool(s.forceWithLease), setUpstream: bool(s.setUpstream) }
    case 'createTag':
      return {
        kind,
        reason,
        name: revArg(s.name, 'name'),
        target: revArg(s.target ?? 'HEAD', 'target'),
        message: optionalText(s.message, 500)
      }
    case 'workflow': {
      const action = WORKFLOW_ACTIONS.find((a) => a === s.action)
      if (!action) throw new Error(`unsupported workflow action: ${String(s.action)}`)
      return { kind, reason, action }
    }
  }
}

/** Throws with a message the model can act on when the plan is malformed */
export function parsePlan(input: Record<string, unknown>): AiPlan {
  const steps = Array.isArray(input.steps) ? input.steps : []
  if (steps.length === 0) throw new Error('steps must contain at least one step')
  if (steps.length > 12) throw new Error('at most 12 steps')
  return {
    summary: optionalText(input.summary, 300) ?? '',
    steps: steps.map((raw, i) => {
      try {
        return parseStep(raw)
      } catch (err) {
        throw new Error(`step ${i + 1}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }),
    status: 'pending'
  }
}

export function describePlanOutcome(plan: AiPlan): string {
  const steps = plan.steps.map((s, i) => `${i + 1}. ${s.kind}`).join(', ')
  const outcome =
    plan.status === 'done'
      ? 'the user ran every step successfully'
      : plan.status === 'failed'
        ? `step ${(plan.failedStep ?? 0) + 1} failed: ${plan.error ?? 'unknown error'}; later steps did not run`
        : plan.status === 'dismissed'
          ? 'the user dismissed it; nothing ran'
          : 'not run yet'
  return `[Proposed plan "${plan.summary}" (${steps}): ${outcome}]`
}

/** Stored conversation -> plain chat turns (tool calls are not replayed; plan outcomes are noted) */
export function toChatHistory(messages: AiAssistantMessage[]): { history: AiChatMessage[]; truncated: boolean } {
  const out: AiChatMessage[] = []
  let truncated = false
  for (const m of messages) {
    let content = m.content.trim()
    if (m.role === 'assistant' && m.plan) content = `${content}\n\n${describePlanOutcome(m.plan)}`.trim()
    if (!content) continue
    // Providers want alternating roles; merge accidental repeats
    const last = out[out.length - 1]
    if (last && last.role === m.role) {
      const merged = `${last.content}\n\n${content}`
      if (merged.length > ASSISTANT_HISTORY_MESSAGE_CHARS) {
        truncated = true
        last.content = merged.slice(0, ASSISTANT_HISTORY_MESSAGE_CHARS)
      } else {
        last.content = merged
      }
    } else {
      if (content.length > ASSISTANT_HISTORY_MESSAGE_CHARS) truncated = true
      out.push({ role: m.role, content: content.slice(0, ASSISTANT_HISTORY_MESSAGE_CHARS) })
    }
  }
  if (out[0]?.role === 'assistant') {
    out.shift()
    truncated = true
  }
  return { history: out, truncated }
}

export function buildAssistantSystem(repoPath: string, locale: LocaleCode): string {
  return [
    'You are the Git assistant inside ClearGit, a desktop Git client.',
    `The user has the repository "${basename(repoPath)}" open. Answer questions about its state and help with Git tasks.`,
    'Use the read-only git_* tools to look at the repository before answering; do not guess its state.',
    `When the user wants something changed, call ${PROPOSE_PLAN_TOOL} with the exact steps. You cannot run write commands yourself: the user reviews and confirms each step in the app. Never claim a change was made.`,
    'Prefer the safest plan that achieves the goal. Warn clearly about steps that discard work or rewrite pushed history (reset --hard, force push, deleting unmerged branches, dropping stashes), and suggest a backup branch or stash first when work could be lost.',
    'If the task is outside what the plan steps support (for example interactive rebase or editing files), explain how to do it in the app or terminal instead.',
    `Answer in ${outputLanguage(locale)}, using Markdown. Be concise.`
  ].join('\n')
}
