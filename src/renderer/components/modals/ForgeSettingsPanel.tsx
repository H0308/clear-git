import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Pencil,
  Plus,
  Star,
  Trash2
} from 'lucide-react'
import {
  defaultForgeHost,
  normalizeForgeHost,
  parseForgeList,
  sanitizeForgeConfig,
  type ForgeAccount,
  type ForgeBuiltinProviderId,
  type ForgeSecretStatus
} from '@shared/forge-types'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { AppSwitch, Button } from '@renderer/components/ui/primitives'
import { cn } from '@renderer/utils/cn'

const PROVIDERS: ReadonlyArray<{
  id: ForgeBuiltinProviderId
  label: string
  supportsCustomHost: boolean
}> = [
  { id: 'github', label: 'GitHub', supportsCustomHost: true },
  { id: 'gitee', label: 'Gitee', supportsCustomHost: false },
  { id: 'gitlab', label: 'GitLab', supportsCustomHost: true }
]

const inputCls =
  'h-8 w-full rounded-lg border border-border-default bg-bg-app px-2.5 text-xs text-fg-primary placeholder:text-fg-subtle focus:border-accent focus:outline-none'

interface AccountDraft {
  /** Existing account id when editing, or null when creating */
  editingId: string | null
  provider: ForgeBuiltinProviderId
  label: string
  token: string
  host: string
  scopes: string
  sshHostAliases: string
  isDefault: boolean
  username?: string
}

type StatusMessage = { ok: boolean; text: string }

function createAccountId(provider: ForgeBuiltinProviderId): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10)
  return `${provider}-${Date.now().toString(36)}-${rand}`
}

export function ForgeSettingsPanel() {
  const { t, fmt, locale } = useI18n()
  const forgeConfig = useAppStore((s) => s.settings.forge)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const detectForgeTarget = useAppStore((s) => s.detectForgeTarget)
  const setForgeSecretRevision = useAppStore((s) => s.setForgeSecretRevision)

  const [secretStatus, setSecretStatus] = useState<ForgeSecretStatus>({
    encryptionAvailable: true,
    weakEncryption: false,
    configured: {},
    revision: 0
  })
  const [draft, setDraft] = useState<AccountDraft | null>(null)
  const [showDraftToken, setShowDraftToken] = useState(false)
  const [draftError, setDraftError] = useState('')
  const [saving, setSaving] = useState(false)
  const [testingKey, setTestingKey] = useState<string | null>(null)
  const [statusMap, setStatusMap] = useState<Record<string, StatusMessage>>({})

  const refreshSecretStatus = useCallback(async () => {
    const status = await window.gitDesktop.forgeGetSecretStatus()
    setSecretStatus(status)
    setForgeSecretRevision(status.revision)
  }, [setForgeSecretRevision])

  useEffect(() => {
    void refreshSecretStatus()
  }, [refreshSecretStatus])

  const accounts = forgeConfig?.accounts ?? []

  const commitForgeAccounts = useCallback(
    async (nextAccounts: ForgeAccount[]) => {
      const sanitized = sanitizeForgeConfig({
        accounts: nextAccounts,
        repoAccounts: forgeConfig?.repoAccounts ?? {}
      })
      await updateSettings({ forge: sanitized })
      await refreshSecretStatus()
      await detectForgeTarget()
    },
    [forgeConfig?.repoAccounts, updateSettings, refreshSecretStatus, detectForgeTarget]
  )

  const startCreate = (provider: ForgeBuiltinProviderId) => {
    const host = defaultForgeHost(provider)
    const hasDefaultForHost = accounts.some(
      (a) => a.provider === provider && a.host === host && a.isDefault
    )
    setDraft({
      editingId: null,
      provider,
      label: '',
      token: '',
      host,
      scopes: '',
      sshHostAliases: '',
      isDefault: !hasDefaultForHost
    })
    setShowDraftToken(false)
    setDraftError('')
  }

  const startEdit = (account: ForgeAccount) => {
    setDraft({
      editingId: account.id,
      provider: account.provider,
      label: account.label,
      token: '',
      host: account.host,
      scopes: account.scopes.join(', '),
      sshHostAliases: account.sshHostAliases.join(', '),
      isDefault: Boolean(account.isDefault),
      username: account.username
    })
    setShowDraftToken(false)
    setDraftError('')
  }

  const cancelDraft = () => {
    setDraft(null)
    setDraftError('')
  }

  const formatTestOk = (username?: string, host?: string, provider?: ForgeBuiltinProviderId) => {
    const base = username || ''
    const isCustomHost = host && provider && host !== defaultForgeHost(provider)
    const display = isCustomHost ? `${base} (${host})` : base
    return fmt(t.settings.forgeTestOk, { user: display })
  }

  const testSavedAccount = async (account: ForgeAccount) => {
    setTestingKey(account.id)
    try {
      const res = await window.gitDesktop.forgeTestAuth(account.provider, {
        accountId: account.id
      })
      setStatusMap((prev) => ({
        ...prev,
        [account.id]: {
          ok: res.ok,
          text: res.ok
            ? formatTestOk(res.username, res.host ?? account.host, account.provider)
            : res.message || 'Auth failed'
        }
      }))
      if (res.ok && res.username && res.username !== account.username) {
        const nextAccounts = accounts.map((a) =>
          a.id === account.id ? { ...a, username: res.username } : a
        )
        await commitForgeAccounts(nextAccounts)
      }
    } finally {
      setTestingKey(null)
    }
  }

  const testLocalGh = async () => {
    setTestingKey('github-gh')
    try {
      const res = await window.gitDesktop.forgeTestAuth('github', { host: 'github.com' })
      setStatusMap((prev) => ({
        ...prev,
        'github-gh': {
          ok: res.ok,
          text: res.ok
            ? formatTestOk(res.username, res.host, 'github')
            : res.message || 'Auth failed'
        }
      }))
    } finally {
      setTestingKey(null)
    }
  }

  const testDraft = async () => {
    if (!draft) return
    const key = 'draft'
    setTestingKey(key)
    setDraftError('')
    try {
      const canonicalHost =
        draft.provider === 'gitee'
          ? 'gitee.com'
          : normalizeForgeHost(draft.host, defaultForgeHost(draft.provider))
      const res = await window.gitDesktop.forgeTestAuth(draft.provider, {
        accountId: draft.editingId ?? undefined,
        token: draft.token.trim() || undefined,
        host: canonicalHost
      })
      setStatusMap((prev) => ({
        ...prev,
        [key]: {
          ok: res.ok,
          text: res.ok
            ? formatTestOk(res.username, res.host ?? canonicalHost, draft.provider)
            : res.message || 'Auth failed'
        }
      }))
      if (res.ok && res.username) {
        setDraft((prev) =>
          prev
            ? {
                ...prev,
                username: res.username,
                label: prev.label.trim() ? prev.label : res.username || prev.label
              }
            : prev
        )
      }
    } finally {
      setTestingKey(null)
    }
  }

  const saveDraft = async () => {
    if (!draft || saving) return
    const existingHasToken = Boolean(draft.editingId && secretStatus.configured[draft.editingId])
    const trimmedToken = draft.token.trim()
    if (!trimmedToken && !existingHasToken) {
      setDraftError(t.settings.forgeTokenRequiredError)
      return
    }
    setSaving(true)
    setDraftError('')
    try {
      const fallbackHost = defaultForgeHost(draft.provider)
      const host =
        draft.provider === 'gitee'
          ? fallbackHost
          : normalizeForgeHost(draft.host, fallbackHost)
      const id = draft.editingId ?? createAccountId(draft.provider)

      if (trimmedToken) {
        const secretRes = await window.gitDesktop.forgeSetAccountToken(id, trimmedToken)
        if (!secretRes.ok || !secretRes.data) {
          const err = secretRes.error
          setDraftError(
            err
              ? locale === 'en-US'
                ? `${err.titleEn}: ${err.hintEn}`
                : `${err.titleZh}：${err.hintZh}`
              : t.settings.forgeEncryptionUnavailable
          )
          return
        }
        setSecretStatus(secretRes.data)
        setForgeSecretRevision(secretRes.data.revision)
      }

      const label =
        draft.label.trim() ||
        draft.username?.trim() ||
        (host === fallbackHost
          ? PROVIDERS.find((p) => p.id === draft.provider)?.label || host
          : host)

      const nextAccount: ForgeAccount = {
        id,
        provider: draft.provider,
        label,
        host,
        scopes: parseForgeList(draft.scopes),
        sshHostAliases: parseForgeList(draft.sshHostAliases).filter((alias) => alias !== host),
        ...(draft.username ? { username: draft.username } : {}),
        ...(draft.isDefault ? { isDefault: true } : {})
      }

      const baseList = draft.editingId
        ? accounts.map((a) => (a.id === draft.editingId ? nextAccount : a))
        : [...accounts, nextAccount]

      // Ensure at most one default account per provider + host
      const normalized = nextAccount.isDefault
        ? baseList.map((a) =>
            a.id !== nextAccount.id &&
            a.provider === nextAccount.provider &&
            a.host === nextAccount.host
              ? { ...a, isDefault: false }
              : a
          )
        : baseList

      await commitForgeAccounts(normalized)
      setStatusMap((prev) => {
        const next = { ...prev }
        delete next.draft
        return next
      })
      setDraft(null)
    } finally {
      setSaving(false)
    }
  }

  const clearAccountToken = async (accountId: string) => {
    const res = await window.gitDesktop.forgeSetAccountToken(accountId, '')
    if (res.ok && res.data) {
      setSecretStatus(res.data)
      setForgeSecretRevision(res.data.revision)
    }
  }

  const setDefaultAccount = async (target: ForgeAccount) => {
    const nextAccounts = accounts.map((a) => {
      if (a.provider !== target.provider || a.host !== target.host) return a
      return { ...a, isDefault: a.id === target.id }
    })
    await commitForgeAccounts(nextAccounts)
  }

  const deleteAccount = async (target: ForgeAccount) => {
    const remaining = accounts.filter((a) => a.id !== target.id)
    // Promote another account on the same provider + host if we deleted the default
    const promoted =
      target.isDefault &&
      !remaining.some((a) => a.provider === target.provider && a.host === target.host && a.isDefault)
        ? (() => {
            let assigned = false
            return remaining.map((a) => {
              if (!assigned && a.provider === target.provider && a.host === target.host) {
                assigned = true
                return { ...a, isDefault: true }
              }
              return a
            })
          })()
        : remaining
    if (draft?.editingId === target.id) setDraft(null)
    await commitForgeAccounts(promoted)
  }

  const providerDesc = (id: ForgeBuiltinProviderId) => {
    if (id === 'github') return t.settings.forgeGithubDesc
    if (id === 'gitee') return t.settings.forgeGiteeDesc
    return t.settings.forgeGitlabDesc
  }

  return (
    <div className="space-y-4">
      <p data-setting="forgeAccountsTitle" tabIndex={-1} className="text-2xs text-fg-muted leading-relaxed">
        {t.settings.forgeIntro}
      </p>

      {!secretStatus.encryptionAvailable && (
        <div className="flex items-start gap-2 rounded-lg border border-status-deleted bg-status-deletedBg px-3 py-2 text-2xs text-status-deleted">
          <span className="flex h-[1lh] shrink-0 items-center text-2xs leading-relaxed">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          </span>
          <span className="leading-relaxed">{t.settings.forgeEncryptionUnavailable}</span>
        </div>
      )}

      {secretStatus.weakEncryption && (
        <div className="flex items-start gap-2 rounded-lg border border-status-modified bg-status-modifiedBg px-3 py-2 text-2xs text-status-modified">
          <span className="flex h-[1lh] shrink-0 items-center text-2xs leading-relaxed">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          </span>
          <span className="leading-relaxed">{t.settings.forgeEncryptionWeak}</span>
        </div>
      )}

      {PROVIDERS.map((provider) => {
        const providerAccounts = accounts.filter((a) => a.provider === provider.id)
        const isCreatingHere = draft !== null && draft.editingId === null && draft.provider === provider.id
        const ghFallbackStatus = provider.id === 'github' ? statusMap['github-gh'] : undefined

        return (
          <section
            key={provider.id}
            data-setting={provider.id}
            tabIndex={-1}
            className="rounded-lg border border-border-default bg-bg-sidebar p-3.5 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs font-semibold text-fg-primary">{provider.label}</span>
                {providerAccounts.length > 0 && (
                  <span className="rounded-full border border-border-subtle bg-bg-app px-1.5 py-0.5 font-mono text-[10px] text-fg-muted">
                    {providerAccounts.length}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {provider.id === 'github' && providerAccounts.length === 0 && (
                  <Button
                    size="xs"
                    disabled={testingKey === 'github-gh'}
                    onClick={() => void testLocalGh()}
                  >
                    {testingKey === 'github-gh' ? t.settings.forgeTesting : t.settings.forgeTestLocalGh}
                  </Button>
                )}
                <Button
                  size="xs"
                  disabled={!secretStatus.encryptionAvailable || isCreatingHere}
                  onClick={() => startCreate(provider.id)}
                >
                  <Plus className="h-3 w-3 shrink-0" />
                  {t.settings.forgeAddAccount}
                </Button>
              </div>
            </div>

            <p className="text-2xs text-fg-muted leading-relaxed">{providerDesc(provider.id)}</p>

            {ghFallbackStatus && providerAccounts.length === 0 && (
              <div
                className={cn(
                  'text-2xs',
                  ghFallbackStatus.ok ? 'text-status-added' : 'text-status-deleted'
                )}
              >
                {ghFallbackStatus.text}
              </div>
            )}

            {providerAccounts.length === 0 && !isCreatingHere && (
              <div className="rounded-md border border-dashed border-border-subtle bg-bg-app px-3 py-2 text-2xs text-fg-muted leading-relaxed">
                {provider.id === 'github'
                  ? t.settings.forgeGithubEmptyHint
                  : t.settings.forgeEmptyHint}
              </div>
            )}

            {providerAccounts.length > 0 && (
              <div className="space-y-2">
                {providerAccounts.map((account) => {
                  const isEditingThis = draft?.editingId === account.id
                  const hasToken = Boolean(secretStatus.configured[account.id])
                  const rowStatus = statusMap[account.id]
                  const showHost = account.host !== defaultForgeHost(account.provider)

                  if (isEditingThis && draft) {
                    return (
                      <AccountForm
                        key={account.id}
                        draft={draft}
                        supportsCustomHost={provider.supportsCustomHost}
                        hasSavedToken={hasToken}
                        showToken={showDraftToken}
                        onToggleShowToken={() => setShowDraftToken((v) => !v)}
                        onChange={setDraft}
                        onTest={() => void testDraft()}
                        onSave={() => void saveDraft()}
                        onCancel={cancelDraft}
                        onClearToken={hasToken ? () => void clearAccountToken(account.id) : undefined}
                        testing={testingKey === 'draft'}
                        saving={saving}
                        error={draftError}
                        testStatus={statusMap.draft}
                      />
                    )
                  }

                  return (
                    <div
                      key={account.id}
                      className="rounded-lg border border-border-subtle bg-bg-app px-3 py-2.5 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span className="text-xs font-medium text-fg-primary truncate max-w-[180px]">
                            {account.label}
                          </span>
                          {account.username && (
                            <span className="font-mono text-2xs text-fg-secondary truncate max-w-[140px]">
                              @{account.username}
                            </span>
                          )}
                          {showHost && (
                            <span className="rounded border border-border-subtle bg-bg-surface px-1.5 py-0.5 font-mono text-[10px] text-fg-muted">
                              {account.host}
                            </span>
                          )}
                          {account.isDefault && (
                            <span className="inline-flex items-center gap-0.5 rounded-full border border-accent bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent">
                              <Star className="h-2.5 w-2.5 shrink-0" />
                              {t.settings.forgeAccountDefaultBadge}
                            </span>
                          )}
                          <span
                            className={cn(
                              'inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[10px]',
                              hasToken
                                ? 'border-status-added bg-status-addedBg text-status-added'
                                : 'border-status-modified bg-status-modifiedBg text-status-modified'
                            )}
                          >
                            <KeyRound className="h-2.5 w-2.5 shrink-0" />
                            {hasToken
                              ? t.settings.forgeTokenSavedBadge
                              : t.settings.forgeTokenMissingBadge}
                          </span>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <Button
                            size="xs"
                            disabled={testingKey === account.id}
                            onClick={() => void testSavedAccount(account)}
                          >
                            {testingKey === account.id
                              ? t.settings.forgeTesting
                              : t.settings.forgeTestBtn}
                          </Button>
                          {!account.isDefault && (
                            <Button size="xs" onClick={() => void setDefaultAccount(account)}>
                              {t.settings.forgeSetDefaultBtn}
                            </Button>
                          )}
                          <Button
                            size="xs"
                            title={t.settings.forgeEditBtn}
                            onClick={() => startEdit(account)}
                          >
                            <Pencil className="h-3 w-3 shrink-0" />
                          </Button>
                          <Button
                            size="xs"
                            title={t.settings.forgeDeleteBtn}
                            onClick={() => void deleteAccount(account)}
                          >
                            <Trash2 className="h-3 w-3 shrink-0 text-status-deleted" />
                          </Button>
                        </div>
                      </div>

                      {(account.scopes.length > 0 || account.sshHostAliases.length > 0) && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-fg-muted">
                          {account.scopes.length > 0 && (
                            <span className="truncate">
                              {t.settings.forgeScopesMeta}
                              <span className="font-mono text-fg-secondary">
                                {account.scopes.join(', ')}
                              </span>
                            </span>
                          )}
                          {account.sshHostAliases.length > 0 && (
                            <span className="truncate">
                              {t.settings.forgeSshAliasesMeta}
                              <span className="font-mono text-fg-secondary">
                                {account.sshHostAliases.join(', ')}
                              </span>
                            </span>
                          )}
                        </div>
                      )}

                      {rowStatus && (
                        <div
                          className={cn(
                            'text-2xs',
                            rowStatus.ok ? 'text-status-added' : 'text-status-deleted'
                          )}
                        >
                          {rowStatus.text}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            {isCreatingHere && draft && (
              <AccountForm
                draft={draft}
                supportsCustomHost={provider.supportsCustomHost}
                hasSavedToken={false}
                showToken={showDraftToken}
                onToggleShowToken={() => setShowDraftToken((v) => !v)}
                onChange={setDraft}
                onTest={() => void testDraft()}
                onSave={() => void saveDraft()}
                onCancel={cancelDraft}
                testing={testingKey === 'draft'}
                saving={saving}
                error={draftError}
                testStatus={statusMap.draft}
              />
            )}
          </section>
        )
      })}

      <div className="rounded-lg border border-border-subtle bg-bg-surface px-3 py-2 text-2xs text-fg-muted leading-relaxed">
        {t.settings.forgeExtensibleTip}
      </div>
    </div>
  )
}

function AccountForm({
  draft,
  supportsCustomHost,
  hasSavedToken,
  showToken,
  onToggleShowToken,
  onChange,
  onTest,
  onSave,
  onCancel,
  onClearToken,
  testing,
  saving,
  error,
  testStatus
}: {
  draft: AccountDraft
  supportsCustomHost: boolean
  hasSavedToken: boolean
  showToken: boolean
  onToggleShowToken: () => void
  onChange: (next: AccountDraft) => void
  onTest: () => void
  onSave: () => void
  onCancel: () => void
  onClearToken?: () => void
  testing: boolean
  saving: boolean
  error: string
  testStatus?: StatusMessage
}) {
  const { t } = useI18n()

  return (
    <div className="rounded-lg border border-accent bg-bg-surface p-3 space-y-2.5">
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-2xs font-medium text-fg-secondary">
            {t.settings.forgeLabelField}
          </label>
          <input
            type="text"
            maxLength={80}
            value={draft.label}
            placeholder={t.settings.forgeLabelPlaceholder}
            onChange={(e) => onChange({ ...draft, label: e.target.value })}
            className={inputCls}
          />
        </div>

        {supportsCustomHost && (
          <div data-setting="forgeHostField" tabIndex={-1}>
            <label className="mb-1 block text-2xs font-medium text-fg-secondary">
              {t.settings.forgeHostField}
            </label>
            <input
              type="text"
              maxLength={255}
              spellCheck={false}
              value={draft.host}
              placeholder={
                draft.provider === 'github'
                  ? t.settings.forgeGithubHostPlaceholder
                  : t.settings.forgeGitlabHostPlaceholder
              }
              onChange={(e) => onChange({ ...draft, host: e.target.value })}
              className={cn(inputCls, 'font-mono')}
            />
          </div>
        )}
      </div>

      <div>
        <label className="mb-1 block text-2xs font-medium text-fg-secondary">
          {t.settings.forgeTokenField}
        </label>
        <div className="flex items-center gap-1.5">
          <div className="relative min-w-0 flex-1">
            <input
              type={showToken ? 'text' : 'password'}
              maxLength={4096}
              spellCheck={false}
              value={draft.token}
              placeholder={
                hasSavedToken
                  ? t.settings.forgeTokenSavedPlaceholder
                  : t.settings.forgeTokenPlaceholder
              }
              onChange={(e) => onChange({ ...draft, token: e.target.value })}
              className={cn(inputCls, 'pr-8 font-mono')}
            />
            <button
              type="button"
              onClick={onToggleShowToken}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-fg-muted hover:text-fg-primary"
            >
              {showToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
          </div>
          {onClearToken && (
            <Button
              size="sm"
              disabled={saving}
              onClick={onClearToken}
              className="h-8 shrink-0 text-status-deleted"
            >
              {t.settings.forgeClearTokenBtn}
            </Button>
          )}
        </div>
      </div>

      <div data-setting="forgeScopesField" tabIndex={-1}>
        <label className="mb-1 block text-2xs font-medium text-fg-secondary">
          {t.settings.forgeScopesField}
        </label>
        <input
          type="text"
          maxLength={500}
          spellCheck={false}
          value={draft.scopes}
          placeholder={t.settings.forgeScopesPlaceholder}
          onChange={(e) => onChange({ ...draft, scopes: e.target.value })}
          className={cn(inputCls, 'font-mono')}
        />
        <p className="mt-1 text-[11px] text-fg-muted leading-relaxed">
          {t.settings.forgeScopesHint}
        </p>
      </div>

      <div data-setting="forgeSshAliasesField" tabIndex={-1}>
        <label className="mb-1 block text-2xs font-medium text-fg-secondary">
          {t.settings.forgeSshAliasesField}
        </label>
        <input
          type="text"
          maxLength={500}
          spellCheck={false}
          value={draft.sshHostAliases}
          placeholder={t.settings.forgeSshAliasesPlaceholder}
          onChange={(e) => onChange({ ...draft, sshHostAliases: e.target.value })}
          className={cn(inputCls, 'font-mono')}
        />
        <p className="mt-1 text-[11px] text-fg-muted leading-relaxed">
          {t.settings.forgeSshAliasesHint}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <label className="flex items-center gap-2 text-2xs text-fg-secondary cursor-pointer">
          <AppSwitch
            checked={draft.isDefault}
            onCheckedChange={(checked) => onChange({ ...draft, isDefault: checked })}
          />
          <span>{t.settings.forgeDefaultField}</span>
        </label>

        <div className="flex items-center gap-1.5">
          <Button size="xs" disabled={testing || saving} onClick={onTest}>
            {testing ? t.settings.forgeTesting : t.settings.forgeTestBtn}
          </Button>
          <Button size="xs" disabled={saving} onClick={onCancel}>
            {t.settings.forgeCancelBtn}
          </Button>
          <Button size="xs" variant="primary" loading={saving} onClick={onSave}>
            <Check className="h-3 w-3 shrink-0" />
            {t.settings.forgeSaveBtn}
          </Button>
        </div>
      </div>

      {error && <div className="text-2xs text-status-deleted">{error}</div>}
      {testStatus && (
        <div
          className={cn(
            'text-2xs',
            testStatus.ok ? 'text-status-added' : 'text-status-deleted'
          )}
        >
          {testStatus.text}
        </div>
      )}
    </div>
  )
}
