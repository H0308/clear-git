import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Lock } from 'lucide-react'
import {
  DEFAULT_FORGE_CONFIG,
  defaultForgeHost,
  formatForgeAccountDisplayName,
  type ForgeCloneRepository,
  type ForgeCloneSource
} from '@shared/forge-types'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { AppSelect, Button } from '@renderer/components/ui/primitives'
import { cn } from '@renderer/utils/cn'

type PickerProps = {
  onSelect: (source: ForgeCloneSource, repo: ForgeCloneRepository, accountId?: string) => void
  onOpenSettings: () => void
  selectedUrl?: string
  disabled: boolean
}

interface CloneSourceOption {
  key: string
  source: ForgeCloneSource
  accountId?: string
  label: string
}

const PROVIDER_META: ReadonlyArray<{ id: ForgeCloneSource; label: string }> = [
  { id: 'github', label: 'GitHub' },
  { id: 'gitee', label: 'Gitee' },
  { id: 'gitlab', label: 'GitLab' }
]

export function ForgeRepositoryPicker(props: PickerProps) {
  const { t } = useI18n()
  const accounts = useAppStore((s) => (s.settings.forge ?? DEFAULT_FORGE_CONFIG).accounts)

  const options = useMemo<CloneSourceOption[]>(() => {
    const list: CloneSourceOption[] = []
    for (const provider of PROVIDER_META) {
      const matched = accounts.filter((a) => a.provider === provider.id)
      if (matched.length === 0) {
        list.push({ key: provider.id, source: provider.id, label: provider.label })
      } else if (matched.length === 1) {
        const acc = matched[0]
        const customHost = acc.host !== defaultForgeHost(provider.id) ? ` (${acc.host})` : ''
        const suffix = acc.username ? ` · @${acc.username}` : ''
        list.push({
          key: acc.id,
          source: provider.id,
          accountId: acc.id,
          label: `${provider.label}${suffix}${customHost}`
        })
      } else {
        for (const acc of matched) {
          const customHost = acc.host !== defaultForgeHost(provider.id) ? ` · ${acc.host}` : ''
          list.push({
            key: acc.id,
            source: provider.id,
            accountId: acc.id,
            label: `${provider.label} · ${formatForgeAccountDisplayName(acc)}${customHost}`
          })
        }
      }
    }
    return list
  }, [accounts])

  const [selectedKey, setSelectedKey] = useState<string>(() => options[0]?.key ?? 'github')
  const activeOption = options.find((opt) => opt.key === selectedKey) ?? options[0]

  useEffect(() => {
    if (activeOption && activeOption.key !== selectedKey) {
      setSelectedKey(activeOption.key)
    }
  }, [activeOption, selectedKey])

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col gap-2 rounded-lg border border-border-subtle bg-bg-sidebar/50 p-3 text-xs">
      <AppSelect<string>
        className="shrink-0"
        disabled={props.disabled}
        ariaLabel={t.modals.cloneForgeSource}
        value={activeOption.key}
        options={options.map((opt) => ({ value: opt.key, label: opt.label }))}
        onChange={setSelectedKey}
      />
      <ForgeRepositoryList
        key={activeOption.key}
        source={activeOption.source}
        accountId={activeOption.accountId}
        {...props}
      />
    </div>
  )
}

function ForgeRepositoryList({
  source,
  accountId,
  onSelect,
  onOpenSettings,
  selectedUrl,
  disabled
}: PickerProps & { source: ForgeCloneSource; accountId?: string }) {
  const { t, locale } = useI18n()
  const [repos, setRepos] = useState<ForgeCloneRepository[]>([])
  const [query, setQuery] = useState('')
  const [nextPage, setNextPage] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const sequence = useRef(0)

  const load = useCallback(async (page: number) => {
    const id = ++sequence.current
    setLoading(true)
    setError('')
    try {
      const result = await window.gitDesktop.listForgeCloneRepositories(source, page, accountId)
      if (id !== sequence.current) return
      if (!result.ok || !result.data) {
        const error = result.error
        setError(error
          ? (locale === 'en-US' ? error.hintEn || error.titleEn : error.hintZh || error.titleZh)
          : t.modals.forgeReposFailed
        )
        return
      }
      const { items, nextPage } = result.data
      setRepos((previous) => {
        if (page === 1) return items
        const seen = new Set(previous.map((repo) => repo.fullName))
        return [...previous, ...items.filter((repo) => !seen.has(repo.fullName))]
      })
      setNextPage(nextPage)
    } catch {
      if (id === sequence.current) setError(t.modals.forgeReposFailed)
    } finally {
      if (id === sequence.current) setLoading(false)
    }
  }, [accountId, locale, source, t.modals.forgeReposFailed])

  useEffect(() => {
    void load(1)
    return () => { sequence.current += 1 }
  }, [load])

  const term = query.trim().toLowerCase()
  const searching = Boolean(term) && !error && (loading || nextPage !== null)

  // Search the account's paginated list, including private repositories it can access.
  useEffect(() => {
    if (!term || nextPage === null || loading || error || disabled) return
    const timer = window.setTimeout(() => void load(nextPage), 250)
    return () => window.clearTimeout(timer)
  }, [term, nextPage, loading, error, disabled, load])

  const matching = repos.filter((repo) => repo.fullName.toLowerCase().includes(term))
  return (
    <>
      <input
        aria-label={t.modals.forgeRepoFilter}
        placeholder={t.modals.forgeRepoFilter}
        maxLength={255}
        disabled={disabled}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        className="w-full shrink-0 rounded-md border border-border-default bg-bg-app px-2.5 py-1.5 focus:border-accent focus:outline-none"
      />
      {(loading || searching) && (
        <p role="status" className="shrink-0 text-fg-muted">
          {searching ? t.modals.forgeReposSearching : t.modals.forgeReposLoading}
        </p>
      )}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain">
        {error && (
          <div className="space-y-1">
            <p role="alert" className="break-words text-status-deleted">{error}</p>
            <div className="flex flex-wrap gap-1.5">
              <Button size="xs" disabled={disabled} onClick={() => void load(nextPage ?? 1)}>{t.forge.retry}</Button>
              <Button size="xs" disabled={disabled} onClick={onOpenSettings}>{t.forge.goToForgeSettings}</Button>
            </div>
          </div>
        )}
        {!loading && !searching && !error && matching.length === 0 && (
          <p className="text-fg-muted">{t.modals.forgeReposEmpty}</p>
        )}
        {matching.length > 0 && (
          <ul className="space-y-0.5">
            {matching.map((repo) => (
              <li key={repo.fullName}>
                <button
                  type="button"
                  title={repo.fullName}
                  disabled={disabled}
                  aria-pressed={repo.url === selectedUrl}
                  onClick={() => onSelect(source, repo, accountId)}
                  className={cn(
                    'flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left',
                    repo.url === selectedUrl ? 'bg-bg-selected text-fg-primary' : 'hover:bg-bg-hover'
                  )}
                >
                  <span className="min-w-0 flex-1 truncate font-mono">{repo.fullName}</span>
                  {repo.private && <Lock className="h-3 w-3 shrink-0 text-fg-muted" aria-label={t.modals.forgePrivateRepo} />}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {nextPage !== null && !error && !term && (
        <Button size="xs" className="shrink-0 self-start" disabled={loading || disabled} onClick={() => void load(nextPage)}>
          {t.forge.loadMore}
        </Button>
      )}
    </>
  )
}
