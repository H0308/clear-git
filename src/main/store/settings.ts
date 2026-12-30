import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { app } from 'electron'
import { DEFAULT_SETTINGS, type AppSettings, type PullStrategy } from '@shared/settings-types'
import { sanitizeForgeConfig } from '@shared/forge-types'
import { sanitizeNetworkProxyConfig } from '@shared/network-types'

const VALID_PULL_STRATEGIES = new Set<PullStrategy>(['default', 'ff-only', 'merge', 'rebase'])

function normalizeSyncSettings(s: AppSettings): {
  pullStrategy: PullStrategy
  pullAutoStash: boolean
  fetchPrune: boolean
} {
  return {
    pullStrategy: VALID_PULL_STRATEGIES.has(s.pullStrategy) ? s.pullStrategy : DEFAULT_SETTINGS.pullStrategy,
    pullAutoStash: typeof s.pullAutoStash === 'boolean' ? s.pullAutoStash : DEFAULT_SETTINGS.pullAutoStash,
    fetchPrune: typeof s.fetchPrune === 'boolean' ? s.fetchPrune : DEFAULT_SETTINGS.fetchPrune
  }
}

export class SettingsStore {
  private readonly filePath: string
  private cache: AppSettings

  constructor() {
    this.filePath = join(app.getPath('userData'), 'cleargit-settings.json')
    this.cache = this.load()
  }

  private discoverDefaultSandboxRepos(): string[] {
    const candidates = [
      resolve(process.cwd(), '.sandbox', 'demo-app'),
      resolve(process.cwd(), '.sandbox', 'docs-kit')
    ]
    return candidates.filter((p) => existsSync(join(p, '.git')))
  }

  private resolveReadablePath(): { path: string; migrated: boolean } | null {
    if (existsSync(this.filePath)) {
      return { path: this.filePath, migrated: false }
    }
    if (!app.isPackaged) {
      return null
    }
    const legacyCandidates = [
      join(app.getPath('appData'), 'git-desktop', 'git-desktop-settings.json'),
      join(app.getPath('userData'), 'git-desktop-settings.json')
    ]
    for (const candidate of legacyCandidates) {
      if (existsSync(candidate)) {
        return { path: candidate, migrated: true }
      }
    }
    return null
  }

  private load(): AppSettings {
    try {
      const resolved = this.resolveReadablePath()
      if (resolved) {
        const raw = JSON.parse(readFileSync(resolved.path, 'utf-8')) as Partial<AppSettings>
        const merged: AppSettings = {
          ...DEFAULT_SETTINGS,
          ...raw,
          panelSizes: {
            ...DEFAULT_SETTINGS.panelSizes,
            ...(raw.panelSizes ?? {})
          },
          forgeTokens: {
            ...DEFAULT_SETTINGS.forgeTokens,
            ...(raw.forgeTokens ?? {})
          },
          forge: sanitizeForgeConfig(raw.forge),
          toolbarItems: {
            ...DEFAULT_SETTINGS.toolbarItems,
            ...(raw.toolbarItems ?? {})
          },
          // Replaced wholesale on update; only fill fields missing from older files here
          ai: {
            ...DEFAULT_SETTINGS.ai,
            ...(raw.ai ?? {})
          },
          networkProxy: sanitizeNetworkProxyConfig(raw.networkProxy),
          // Replaced wholesale on update (so a cleared seed stays cleared); only fill missing groups here
          customColors: {
            light: { ...(raw.customColors?.light ?? {}) },
            dark: { ...(raw.customColors?.dark ?? {}) }
          }
        }
        Object.assign(merged, normalizeSyncSettings(merged))
        // If user has no repos or folders saved yet, pre-populate sandbox repos if present
        if (merged.openRepos.length === 0 && (merged.repoFolders?.length ?? 0) === 0) {
          const sandboxes = this.discoverDefaultSandboxRepos()
          if (sandboxes.length > 0) {
            merged.openRepos = sandboxes
            merged.activeRepoPath = sandboxes[0]
          }
        }
        if (resolved.migrated) {
          try {
            mkdirSync(dirname(this.filePath), { recursive: true })
            writeFileSync(this.filePath, JSON.stringify(merged, null, 2), 'utf-8')
          } catch {
            // Keep running with migrated in-memory settings even if write fails
          }
        }
        return merged
      }
    } catch {
      // Fall back to defaults on corrupted file
    }

    const sandboxes = this.discoverDefaultSandboxRepos()
    return {
      ...DEFAULT_SETTINGS,
      openRepos: sandboxes,
      activeRepoPath: sandboxes[0] ?? null
    }
  }

  private save(): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    writeFileSync(this.filePath, JSON.stringify(this.cache, null, 2), 'utf-8')
  }

  get(): AppSettings {
    return this.cache
  }

  update(partial: Partial<AppSettings>): AppSettings {
    this.cache = {
      ...this.cache,
      ...partial,
      panelSizes: {
        ...this.cache.panelSizes,
        ...(partial.panelSizes ?? {})
      },
      forgeTokens: {
        ...this.cache.forgeTokens,
        ...(partial.forgeTokens ?? {})
      },
      ...(partial.forge ? { forge: sanitizeForgeConfig(partial.forge) } : {}),
      toolbarItems: {
        ...this.cache.toolbarItems,
        ...(partial.toolbarItems ?? {})
      },
      ...(partial.networkProxy
        ? { networkProxy: sanitizeNetworkProxyConfig(partial.networkProxy) }
        : {})
    }
    Object.assign(this.cache, normalizeSyncSettings(this.cache))
    this.save()
    return this.cache
  }
}
