import { basename } from 'node:path'
import type { AiTerminalCommandRequest, AiTerminalExplainRequest } from '@shared/ai-types'
import type { AiChatRequest } from './providers'
import { clipTail, maybeRedact, outputLanguage } from './text'

const OUTPUT_LIMIT = 16_000
const PROMPT_LIMIT = 1_000

function osName(): string {
  if (process.platform === 'win32') return 'Windows'
  if (process.platform === 'darwin') return 'macOS'
  return 'Linux'
}

export function buildTerminalExplainChat(
  request: AiTerminalExplainRequest,
  options: { redact: boolean }
): AiChatRequest {
  const output = maybeRedact(clipTail(request.output, OUTPUT_LIMIT), options.redact)
  return {
    system: [
      `You help a developer understand terminal output on ${osName()} in the shell "${request.shell}".`,
      `Answer in ${outputLanguage(request.locale)} Markdown, briefly:`,
      '1. What happened, in one or two sentences (if there is no error, say what the output means).',
      '2. The most likely cause.',
      `3. How to fix it, with commands written for "${request.shell}" in code blocks.`,
      'Focus on the most recent command when the output contains several. Do not repeat the output back.'
    ].join('\n'),
    messages: [
      {
        role: 'user',
        content: `Repository folder: ${basename(request.repoPath)}\n\nTerminal output:\n${output}`
      }
    ],
    maxTokens: 2048
  }
}

export function buildTerminalCommandChat(request: AiTerminalCommandRequest): AiChatRequest {
  return {
    system: [
      `You turn a request into one command line for the shell "${request.shell}" on ${osName()}.`,
      'The command runs in the root folder of a git repository.',
      'Output only the command, on a single line, with no explanation, quotes, or code fences.',
      `Use syntax that works in "${request.shell}" (for example PowerShell cmdlets in PowerShell, POSIX syntax in bash).`,
      'Prefer safe, non-destructive forms. If the request cannot be done in one line, chain commands with the operator that shell supports.',
      `If the request is unclear or unsafe to guess, output a shell comment line explaining why, written in ${outputLanguage(request.locale)}.`
    ].join('\n'),
    messages: [{ role: 'user', content: request.prompt.slice(0, PROMPT_LIMIT) }],
    maxTokens: 1024
  }
}
