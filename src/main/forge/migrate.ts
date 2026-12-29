import { safeStorage } from 'electron'
import { sanitizeForgeConfig, type ForgeAccount } from '@shared/forge-types'
import type { SettingsStore } from '../store/settings'
import { parseCustomGitLabHosts } from './providers/gitlab'
import type { ForgeSecretStore } from './secrets'

/**
 * One-time migration from legacy plaintext `settings.forgeTokens` into
 * multi-account `settings.forge.accounts` + safeStorage-encrypted `ForgeSecretStore`.
 */
export function migrateLegacyForgeTokens(
  settingsStore: SettingsStore,
  secretStore: ForgeSecretStore
): void {
  const current = settingsStore.get()
  const legacy = current.forgeTokens
  if (!legacy) return

  const ghToken = (legacy.githubToken || '').trim()
  const giteeToken = (legacy.giteeToken || '').trim()
  const glToken = (legacy.gitlabToken || '').trim()
  const glHosts = Array.from(parseCustomGitLabHosts(legacy.gitlabHosts || ''))

  if (!ghToken && !giteeToken && !glToken && glHosts.length === 0) {
    return
  }

  const needsEncryption = Boolean(ghToken || giteeToken || glToken)
  if (needsEncryption && !safeStorage.isEncryptionAvailable()) {
    // Keep legacy tokens intact when OS keychain encryption is unavailable
    return
  }

  const nextAccounts: ForgeAccount[] = [...(current.forge?.accounts ?? [])]
  const existingIds = new Set(nextAccounts.map((a) => a.id))
  const hasGroupDefault = (provider: ForgeAccount['provider'], host: string) =>
    nextAccounts.some((a) => a.provider === provider && a.host === host && a.isDefault)

  const addMigratedAccount = (
    baseId: string,
    provider: ForgeAccount['provider'],
    label: string,
    host: string,
    token: string
  ) => {
    let id = baseId
    let suffix = 1
    while (existingIds.has(id)) {
      id = `${baseId}-${suffix}`
      suffix += 1
    }
    existingIds.add(id)
    nextAccounts.push({
      id,
      provider,
      label,
      host,
      sshHostAliases: [],
      scopes: [],
      ...(hasGroupDefault(provider, host) ? {} : { isDefault: true })
    })
    if (token) {
      secretStore.set(id, token)
    }
  }

  if (ghToken) {
    addMigratedAccount('migrated-github', 'github', 'GitHub', 'github.com', ghToken)
  }

  if (giteeToken) {
    addMigratedAccount('migrated-gitee', 'gitee', 'Gitee', 'gitee.com', giteeToken)
  }

  if (glHosts.length > 0) {
    glHosts.forEach((host, idx) => {
      addMigratedAccount(
        idx === 0 ? 'migrated-gitlab' : `migrated-gitlab-${idx}`,
        'gitlab',
        host === 'gitlab.com' ? 'GitLab' : host,
        host,
        glToken
      )
    })
  } else if (glToken) {
    addMigratedAccount('migrated-gitlab', 'gitlab', 'GitLab', 'gitlab.com', glToken)
  }

  settingsStore.update({
    forge: sanitizeForgeConfig({
      accounts: nextAccounts,
      repoAccounts: current.forge?.repoAccounts ?? {}
    }),
    forgeTokens: {
      githubToken: '',
      giteeToken: '',
      gitlabToken: '',
      gitlabHosts: ''
    }
  })
}
