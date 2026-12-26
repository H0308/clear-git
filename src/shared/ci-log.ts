export type CiLogTone = 'normal' | 'group' | 'error' | 'warning' | 'command'

export interface CiLogLine {
  text: string
  tone: CiLogTone
}

/**
 * Turns GitHub workflow commands (`##[group]`, `##[error]`, ...) into styled lines. Shared by the log
 * viewer and the AI analysis so line numbers cited by the model match the numbers on screen.
 */
export function parseCiLogLines(text: string): CiLogLine[] {
  const out: CiLogLine[] = []
  for (const raw of text.split('\n')) {
    const m = raw.match(/^##\[(\w+)\](.*)$/)
    if (!m) {
      out.push({ text: raw, tone: 'normal' })
      continue
    }
    const [, cmd, rest] = m
    if (cmd === 'endgroup') continue
    if (cmd === 'group') out.push({ text: rest, tone: 'group' })
    else if (cmd === 'error') out.push({ text: rest, tone: 'error' })
    else if (cmd === 'warning') out.push({ text: rest, tone: 'warning' })
    else if (cmd === 'command') out.push({ text: rest, tone: 'command' })
    else out.push({ text: rest, tone: 'normal' })
  }
  return out
}
