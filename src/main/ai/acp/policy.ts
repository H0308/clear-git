import { isAbsolute, relative, resolve, win32 } from 'node:path'
import type { RequestPermissionRequest } from '@agentclientprotocol/sdk'
import type { AiPermissionRequest } from '@shared/ai-types'

type ToolCall = RequestPermissionRequest['toolCall']
const writeAction = /(?:^|[\s_:/\\.-])(?:edit|write|delete|move|remove|rename|patch|replace|create|overwrite|insert|truncate|notebook_edit|str_replace)(?=$|[\s_:/\\.-])/i
const commandField = /^(?:cmd|command(?:line|_line)?|args|argv|script|shell|powershell|bash|terminal)$/i
const writeField = /^(?:diff|patch|new_?text|new_?content|old_?text|replace(?:ment)?|edits|changes|destination|target_?path)$/i

function commandInput(input: unknown): { command?: string; write: boolean; shell: boolean } {
  if (typeof input === 'string') return { command: input, write: false, shell: false }
  const result: { command?: string; write: boolean; shell: boolean } = { write: false, shell: false }
  let argv: string[] | undefined
  const stack = [input]
  while (stack.length) {
    const value = stack.pop()
    if (!value || typeof value !== 'object') continue
    if ('content' in value && ('path' in value || 'filePath' in value || 'file_path' in value)) result.write = true
    for (const [key, field] of Object.entries(value)) {
      if (writeField.test(key)) result.write = true
      if (/^(?:tool|name|tool_?name|action|operation)$/i.test(key) && typeof field === 'string' && writeAction.test(field)) result.write = true
      if (commandField.test(key)) {
        result.shell = true
        if (typeof field === 'string' && field.trim()) result.command ??= field
        if (Array.isArray(field) && field.every((part) => typeof part === 'string')) argv ??= field
      }
      if (field && typeof field === 'object') stack.push(field)
    }
  }
  if (argv?.length) {
    const display = (arg: string) => /^[\w./:\\-]+$/.test(arg) ? arg : JSON.stringify(arg)
    result.command = [result.command, ...argv.map(display)].filter(Boolean).join(' ')
  }
  return result
}

export function classifyAcpTool(call: ToolCall) {
  const title = call.title || call.kind || 'ACP'
  const input = commandInput(call.rawInput)
  const explicitExecute = call.kind === 'execute' || /\b(?:terminal|powershell|bash|shell|exec(?:ute)?)\b/i.test(title)
  if (writeAction.test(call.kind ?? '') ||
      input.write || call.content?.some((part) => part.type === 'diff') ||
      (!explicitExecute && writeAction.test(title.replace(/([a-z])([A-Z])/g, '$1 $2')))) {
    return { category: 'file_write' as const, title }
  }
  if (explicitExecute || input.shell) {
    return {
      category: 'execute' as const, title,
      command: input.command ?? (/^(?:run|execute|shell|terminal)\s*:\s*(.+)$/is.exec(title)?.[1])
    }
  }
  return { category: call.kind === 'read' || call.kind === 'search' ? 'read' as const : 'other' as const, title }
}

/** Terminal approval is only offered for bounded read-only commands. Git changes use a plan. */
export function isReadOnlyAcpCommand(command: string | undefined): boolean {
  if (!command || !/^[a-zA-Z0-9_.=\-\t ]+$/.test(command)) return false
  const [git, action, ...args] = command.trim().split(/[ \t]+/)
  if (git !== 'git') return false
  switch (action) {
    case 'status':
      return args.every((arg) => /^(?:-s|-b|-sb|--short|--branch|--porcelain(?:=v[12])?)$/.test(arg))
    case 'log':
      return /^(?:--oneline |--stat |--graph |--decorate |-n ?[1-9]\d? |--max-count=[1-9]\d? )*$/.test(args.length ? args.join(' ') + ' ' : '')
    case 'branch':
      return args.every((arg) => /^(?:--list|-a|-r|-v|-vv|--show-current)$/.test(arg))
    case 'rev-parse':
      return args.length === 1 && (args[0] === 'HEAD' || args[0] === '--show-toplevel')
    default:
      return false
  }
}

export function acpRiskReasons(command: string | undefined, repoPath: string): AiPermissionRequest['riskReasons'] {
  if (!command) return ['unknown']
  const reasons: string[] = []
  if (/>|(?:^|[\s;|&/\\])(?:rm|del|rmdir|remove-item|set-content|out-file|tee|mv|move-item|chmod|chown)(?=$|[\s;|&])|\bsed\s+[^;\n]*-i\b/i.test(command)) reasons.push('write')
  if (/\bgit(?:\.exe)?\b[^\r\n;&|]*(?:\breset\b[^\r\n;&|]*--hard\b|\bclean\b|\bpush\b[^\r\n;&|]*(?:--force(?:-with-lease)?\b|(?:^|\s)-f\b)|\bbranch\b[^\r\n;&|]*\s-D\b|\bcheckout\s+--(?:\s|$))/i.test(command) ||
      /(?:^|[=\s'"\\/])\.git(?:$|[\s'"\\/])/i.test(command)) reasons.push('git')
  if (/(?:^|['"\s/\\])\.\.(?:$|['"\s/\\])/.test(command) ||
      [...command.matchAll(/(?:^|[\s=])(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/g)].some((match) => {
        const token = match[1] ?? match[2] ?? match[3]
        const paths = win32.isAbsolute(repoPath) && /^[A-Za-z]:|^\\\\/.test(repoPath) ? win32 : { isAbsolute, relative, resolve }
        if (!paths.isAbsolute(token)) return win32.isAbsolute(token)
        const rel = paths.relative(repoPath, paths.resolve(repoPath, token))
        return rel === '..' || /^\.\.[\\/]/.test(rel) || paths.isAbsolute(rel)
      })) reasons.push('path')
  if (/\bsudo\b|\b(?:curl|wget|irm|iwr)\b[^|]*\|\s*(?:sh|bash|iex|powershell|pwsh)\b/i.test(command)) reasons.push('privilege')
  return reasons
}
