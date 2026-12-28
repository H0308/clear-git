import { AI_ACP_PRESETS, type AiAcpConfig } from '@shared/ai-types'

export function validateAcpConfig(value: AiAcpConfig | undefined): AiAcpConfig {
  const valid = (text: unknown, max: number): text is string =>
    typeof text === 'string' && text.length <= max && !text.includes('\0')
  const invalid = () => new Error('AI_ERROR:ACP_INVALID_CONFIG:')
  if (!value || !Object.hasOwn(AI_ACP_PRESETS, value.preset) ||
      !valid(value.command, 4096) || !value.command.trim() ||
      !Array.isArray(value.args) || value.args.length > 128 || !value.args.every((arg) => valid(arg, 4096))) {
    throw invalid()
  }
  const env = value.env ?? {}
  if (typeof env !== 'object' || Array.isArray(env)) throw invalid()
  const entries = Object.entries(env)
  if (entries.length > 64 || entries.some(([key, val]) =>
    !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(key) || !valid(val, 8192) ||
    /^(ELECTRON_|NODE_OPTIONS$|COMSPEC$|SYSTEMROOT$|WINDIR$)/i.test(key))) {
    throw invalid()
  }
  return { ...value, command: value.command.trim(), env: Object.fromEntries(entries) }
}
