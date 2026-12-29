import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Info,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Wifi
} from 'lucide-react'
import {
  DEFAULT_NETWORK_PROXY,
  DEFAULT_NETWORK_PROXY_BYPASS,
  parseProxyUrlInput,
  type NetworkProxyConfig,
  type NetworkProxyMode,
  type NetworkProxyProtocol,
  type NetworkProxySecretStatus,
  type NetworkProxyTestResult,
  type NetworkSystemProxyStatus
} from '@shared/network-types'
import { useI18n } from '@renderer/hooks/useI18n'
import { useAppStore } from '@renderer/stores/appStore'
import { AppSelect, AppSwitch, Button } from '@renderer/components/ui/primitives'
import { cn } from '@renderer/utils/cn'

const DEFAULT_TEST_URL = 'https://api.github.com'

function configsEqual(a: NetworkProxyConfig, b: NetworkProxyConfig): boolean {
  return (
    a.mode === b.mode &&
    a.protocol === b.protocol &&
    a.host === b.host &&
    a.port === b.port &&
    a.bypassList === b.bypassList &&
    a.useAuth === b.useAuth &&
    a.username === b.username &&
    a.applyToGit === b.applyToGit &&
    a.applyToAcp === b.applyToAcp
  )
}

export const NetworkSettingsPanel = memo(function NetworkSettingsPanel() {
  const {
    t: { settings: text },
    fmt,
    locale
  } = useI18n()
  const savedConfig = useAppStore((s) => s.settings.networkProxy ?? DEFAULT_NETWORK_PROXY)
  const pushToast = useAppStore((s) => s.pushToast)

  const [draft, setDraft] = useState<NetworkProxyConfig>(savedConfig)
  const [portText, setPortText] = useState<string>(savedConfig.port ? String(savedConfig.port) : '')
  const [passwordDraft, setPasswordDraft] = useState('')
  const [clearPassword, setClearPassword] = useState(false)
  const [showPassword, setShowPassword] = useState(false)

  const [secretStatus, setSecretStatus] = useState<NetworkProxySecretStatus>({
    encryptionAvailable: true,
    weakEncryption: false,
    hasPassword: false
  })
  const [systemStatus, setSystemStatus] = useState<NetworkSystemProxyStatus | null>(null)
  const [probingSystem, setProbingSystem] = useState(false)

  const [testUrl, setTestUrl] = useState(DEFAULT_TEST_URL)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<NetworkProxyTestResult | null>(null)
  const [saving, setSaving] = useState(false)

  const probeSeq = useRef(0)

  useEffect(() => {
    setDraft(savedConfig)
    setPortText(savedConfig.port ? String(savedConfig.port) : '')
  }, [savedConfig])

  const loadSecretStatus = useCallback(async () => {
    try {
      const status = await window.gitDesktop.networkGetProxySecretStatus()
      setSecretStatus(status)
    } catch {
      // Keep default status on bridge unavailability
    }
  }, [])

  const probeSystemProxy = useCallback(async () => {
    const seq = ++probeSeq.current
    setProbingSystem(true)
    try {
      const res = await window.gitDesktop.networkResolveSystemProxy(DEFAULT_TEST_URL)
      if (seq === probeSeq.current && res.ok && res.data) {
        setSystemStatus(res.data)
      }
    } finally {
      if (seq === probeSeq.current) setProbingSystem(false)
    }
  }, [])

  useEffect(() => {
    void loadSecretStatus()
    void probeSystemProxy()
    return () => {
      probeSeq.current++
    }
  }, [loadSecretStatus, probeSystemProxy])

  const effectivePort = useMemo<number | null>(() => {
    const trimmed = portText.trim()
    if (!trimmed) return null
    if (!/^\d+$/.test(trimmed)) return null
    const num = Number(trimmed)
    return num >= 1 && num <= 65535 ? num : null
  }, [portText])

  const currentDraft = useMemo<NetworkProxyConfig>(
    () => ({ ...draft, port: effectivePort }),
    [draft, effectivePort]
  )

  const hasChanges = useMemo(() => {
    if (!configsEqual(currentDraft, savedConfig)) return true
    if (passwordDraft.length > 0) return true
    if (clearPassword && secretStatus.hasPassword) return true
    return false
  }, [currentDraft, savedConfig, passwordDraft, clearPassword, secretStatus.hasPassword])

  const manualInvalid =
    currentDraft.mode === 'manual' && (!currentDraft.host.trim() || currentDraft.port === null)

  const handleHostChange = (value: string) => {
    if (value.includes('://')) {
      const parsed = parseProxyUrlInput(value)
      if (parsed) {
        setDraft((prev) => ({
          ...prev,
          protocol: parsed.protocol ?? prev.protocol,
          host: parsed.host,
          port: parsed.port ?? prev.port,
          useAuth: parsed.username ? true : prev.useAuth,
          username: parsed.username ?? prev.username
        }))
        if (parsed.port !== null) setPortText(String(parsed.port))
        if (parsed.password !== undefined) {
          setPasswordDraft(parsed.password)
          setClearPassword(false)
        }
        return
      }
    }
    setDraft((prev) => ({ ...prev, host: value }))
  }

  const handleReset = () => {
    setDraft(savedConfig)
    setPortText(savedConfig.port ? String(savedConfig.port) : '')
    setPasswordDraft('')
    setClearPassword(false)
    setTestResult(null)
  }

  const handleSave = async () => {
    if (manualInvalid || saving) return
    setSaving(true)
    try {
      const passwordParam =
        passwordDraft.length > 0 ? passwordDraft : clearPassword ? '' : undefined
      const res = await window.gitDesktop.networkSaveProxy({
        config: currentDraft,
        password: passwordParam
      })
      if (!res.ok || !res.data) {
        const err = res.error
        const detail = err ? (locale === 'en-US' ? err.hintEn : err.hintZh) : undefined
        pushToast({ kind: 'error', title: text.networkProxySaveFailedToast, detail })
        return
      }
      useAppStore.setState((state) => ({
        settings: { ...state.settings, networkProxy: res.data!.settings }
      }))
      setSecretStatus(res.data.secretStatus)
      setPasswordDraft('')
      setClearPassword(false)
      pushToast({ kind: 'success', title: text.networkProxySavedToast })
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async () => {
    if (testing) return
    setTesting(true)
    setTestResult(null)
    try {
      const passwordParam =
        passwordDraft.length > 0 ? passwordDraft : clearPassword ? '' : undefined
      const res = await window.gitDesktop.networkTestProxy({
        config: currentDraft,
        password: passwordParam,
        targetUrl: testUrl.trim() || DEFAULT_TEST_URL
      })
      if (res.ok && res.data) {
        setTestResult(res.data)
      } else {
        setTestResult({
          ok: false,
          latencyMs: 0,
          error:
            (locale === 'en-US' ? res.error?.hintEn : res.error?.hintZh) ||
            res.error?.rawMessage ||
            'Unknown error'
        })
      }
    } finally {
      setTesting(false)
    }
  }

  const modes: Array<{ id: NetworkProxyMode; label: string; desc: string }> = [
    { id: 'system', label: text.networkProxyModeSystem, desc: text.networkProxyModeSystemDesc },
    { id: 'manual', label: text.networkProxyModeManual, desc: text.networkProxyModeManualDesc },
    { id: 'direct', label: text.networkProxyModeDirect, desc: text.networkProxyModeDirectDesc }
  ]

  const protocolOptions: Array<{ value: NetworkProxyProtocol; label: string }> = [
    { value: 'http', label: 'HTTP' },
    { value: 'https', label: 'HTTPS' },
    { value: 'socks5', label: 'SOCKS5' }
  ]

  return (
    <div className="min-w-0 space-y-5 [container-type:inline-size]">
      {/* Proxy Mode */}
      <section data-setting="networkProxyModeLabel" tabIndex={-1} className="space-y-3">
        <div>
          <h3 className="text-xs font-semibold text-fg-primary">{text.networkProxyModeLabel}</h3>
          <p className="mt-0.5 text-2xs text-fg-muted">{text.networkProxyModeDesc}</p>
        </div>

        <div className="grid grid-cols-1 gap-2 @[440px]:grid-cols-3">
          {modes.map((item) => {
            const active = draft.mode === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setDraft((prev) => ({ ...prev, mode: item.id }))
                  setTestResult(null)
                }}
                className={cn(
                  'flex flex-col items-start rounded-xl border p-3 text-left transition-colors',
                  active
                    ? 'border-accent bg-accent-soft text-fg-primary'
                    : 'border-border-default bg-bg-sidebar text-fg-secondary hover:bg-bg-hover'
                )}
              >
                <span className="text-xs font-semibold text-fg-primary">{item.label}</span>
                <span className="mt-1 text-2xs leading-relaxed text-fg-muted">{item.desc}</span>
              </button>
            )
          })}
        </div>

        {draft.mode === 'system' && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-default bg-bg-sidebar px-3 py-2.5 text-xs">
            <div className="flex min-w-0 flex-1 items-start gap-2">
              <span className="flex h-[1lh] shrink-0 items-center text-fg-muted" aria-hidden="true">
                <Wifi className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                <span className="text-fg-secondary">{text.networkProxySystemDetected}: </span>
                <span className="break-all font-mono text-fg-primary">
                  {probingSystem && !systemStatus
                    ? text.networkProxySystemDetecting
                    : systemStatus && !systemStatus.isDirect
                      ? systemStatus.summary
                      : text.networkProxySystemDirect}
                </span>
              </div>
            </div>
            <Button
              type="button"
              size="xs"
              loading={probingSystem}
              onClick={() => void probeSystemProxy()}
            >
              {!probingSystem && <RefreshCw className="h-3 w-3" aria-hidden="true" />}
              {text.networkProxySystemRefresh}
            </Button>
          </div>
        )}
      </section>

      {/* Manual Server Config */}
      {draft.mode === 'manual' && (
        <section
          data-setting="networkProxyServerTitle"
          tabIndex={-1}
          className="space-y-4 rounded-xl border border-border-default bg-bg-sidebar p-3.5"
        >
          <div>
            <h3 className="text-xs font-semibold text-fg-primary">{text.networkProxyServerTitle}</h3>
            <p className="mt-0.5 text-2xs text-fg-muted">{text.networkProxyPasteHint}</p>
          </div>

          <div className="grid grid-cols-1 gap-3 @[480px]:grid-cols-[120px_minmax(0,1fr)_110px]">
            <div className="space-y-1">
              <label className="block text-2xs font-medium text-fg-secondary">
                {text.networkProxyProtocolLabel}
              </label>
              <AppSelect
                value={draft.protocol}
                onChange={(value) =>
                  setDraft((prev) => ({ ...prev, protocol: value as NetworkProxyProtocol }))
                }
                options={protocolOptions}
                className="w-full"
              />
            </div>

            <div className="min-w-0 space-y-1">
              <label
                htmlFor="network-proxy-host"
                className="block text-2xs font-medium text-fg-secondary"
              >
                {text.networkProxyHostLabel}
              </label>
              <input
                id="network-proxy-host"
                type="text"
                maxLength={500}
                value={draft.host}
                onChange={(e) => handleHostChange(e.target.value)}
                placeholder={text.networkProxyHostPlaceholder}
                className="h-8 w-full rounded-lg border border-border-default bg-bg-app px-2.5 font-mono text-xs text-fg-primary placeholder:text-fg-subtle focus:border-accent focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="network-proxy-port"
                className="block text-2xs font-medium text-fg-secondary"
              >
                {text.networkProxyPortLabel}
              </label>
              <input
                id="network-proxy-port"
                type="text"
                inputMode="numeric"
                maxLength={10}
                value={portText}
                onChange={(e) => setPortText(e.target.value.replace(/[^\d]/g, ''))}
                placeholder={text.networkProxyPortPlaceholder}
                className="h-8 w-full rounded-lg border border-border-default bg-bg-app px-2.5 font-mono text-xs tabular-nums text-fg-primary placeholder:text-fg-subtle focus:border-accent focus:outline-none"
              />
            </div>
          </div>

          {/* Authentication */}
          <div
            data-setting="networkProxyAuthLabel"
            tabIndex={-1}
            className="space-y-3 border-t border-border-subtle pt-3"
          >
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-xs font-medium text-fg-primary">
                  {text.networkProxyAuthLabel}
                </div>
                <p className="mt-0.5 text-2xs text-fg-muted">{text.networkProxyAuthDesc}</p>
              </div>
              <AppSwitch
                checked={draft.useAuth}
                onCheckedChange={(checked) => setDraft((prev) => ({ ...prev, useAuth: checked }))}
              />
            </div>

            {draft.useAuth && (
              <div className="space-y-2.5">
                {!secretStatus.encryptionAvailable && (
                  <div className="flex items-start gap-2 rounded-lg border border-border-default bg-bg-app px-2.5 py-2 text-2xs text-status-deleted">
                    <span className="flex h-[1lh] shrink-0 items-center" aria-hidden="true">
                      <ShieldAlert className="h-3.5 w-3.5" />
                    </span>
                    <span>{text.networkProxyEncryptionUnavailable}</span>
                  </div>
                )}
                {secretStatus.encryptionAvailable && secretStatus.weakEncryption && (
                  <div className="flex items-start gap-2 rounded-lg border border-border-default bg-bg-app px-2.5 py-2 text-2xs text-fg-secondary">
                    <span className="flex h-[1lh] shrink-0 items-center text-fg-muted" aria-hidden="true">
                      <Info className="h-3.5 w-3.5" />
                    </span>
                    <span>{text.networkProxyEncryptionWeak}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 @[480px]:grid-cols-2">
                  <div className="min-w-0 space-y-1">
                    <label
                      htmlFor="network-proxy-username"
                      className="block text-2xs font-medium text-fg-secondary"
                    >
                      {text.networkProxyUsernameLabel}
                    </label>
                    <input
                      id="network-proxy-username"
                      type="text"
                      maxLength={500}
                      autoComplete="off"
                      value={draft.username}
                      onChange={(e) => setDraft((prev) => ({ ...prev, username: e.target.value }))}
                      placeholder={text.networkProxyUsernamePlaceholder}
                      className="h-8 w-full rounded-lg border border-border-default bg-bg-app px-2.5 text-xs text-fg-primary placeholder:text-fg-subtle focus:border-accent focus:outline-none"
                    />
                  </div>

                  <div className="min-w-0 space-y-1">
                    <label
                      htmlFor="network-proxy-password"
                      className="block text-2xs font-medium text-fg-secondary"
                    >
                      {text.networkProxyPasswordLabel}
                    </label>
                    <div className="relative flex items-center">
                      <input
                        id="network-proxy-password"
                        type={showPassword ? 'text' : 'password'}
                        maxLength={500}
                        autoComplete="new-password"
                        disabled={!secretStatus.encryptionAvailable}
                        value={passwordDraft}
                        onChange={(e) => {
                          setPasswordDraft(e.target.value)
                          if (e.target.value) setClearPassword(false)
                        }}
                        placeholder={
                          secretStatus.hasPassword && !clearPassword
                            ? text.networkProxyPasswordSavedPlaceholder
                            : text.networkProxyPasswordPlaceholder
                        }
                        className="h-8 w-full rounded-lg border border-border-default bg-bg-app pl-2.5 pr-8 text-xs text-fg-primary placeholder:text-fg-subtle focus:border-accent focus:outline-none disabled:opacity-50"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-2 flex h-5 w-5 items-center justify-center rounded text-fg-muted hover:text-fg-primary"
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                      >
                        {showPassword ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                {secretStatus.hasPassword && !passwordDraft && (
                  <div className="flex items-center justify-between gap-2 text-2xs">
                    <span className="text-fg-muted">
                      {clearPassword ? text.networkProxyPasswordWillClear : ''}
                    </span>
                    {!clearPassword && (
                      <button
                        type="button"
                        onClick={() => setClearPassword(true)}
                        className="text-fg-muted underline-offset-2 hover:text-status-deleted hover:underline"
                      >
                        {text.networkProxyPasswordClear}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Bypass List */}
          <div
            data-setting="networkProxyBypassLabel"
            tabIndex={-1}
            className="space-y-1.5 border-t border-border-subtle pt-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <label
                  htmlFor="network-proxy-bypass"
                  className="block text-xs font-medium text-fg-primary"
                >
                  {text.networkProxyBypassLabel}
                </label>
                <p className="mt-0.5 text-2xs text-fg-muted">{text.networkProxyBypassDesc}</p>
              </div>
              <Button
                type="button"
                size="xs"
                onClick={() =>
                  setDraft((prev) => ({ ...prev, bypassList: DEFAULT_NETWORK_PROXY_BYPASS }))
                }
              >
                {text.networkProxyBypassReset}
              </Button>
            </div>
            <textarea
              id="network-proxy-bypass"
              rows={3}
              maxLength={4000}
              spellCheck={false}
              value={draft.bypassList}
              onChange={(e) => setDraft((prev) => ({ ...prev, bypassList: e.target.value }))}
              placeholder={text.networkProxyBypassPlaceholder}
              className="w-full resize-none rounded-lg border border-border-default bg-bg-app px-2.5 py-1.5 font-mono text-xs leading-relaxed text-fg-primary placeholder:text-fg-subtle focus:border-accent focus:outline-none"
            />
          </div>
        </section>
      )}

      {/* Scope */}
      <section
        data-setting="networkProxyScopeTitle"
        tabIndex={-1}
        className="space-y-3 rounded-xl border border-border-default bg-bg-sidebar p-3.5"
      >
        <div>
          <h3 className="text-xs font-semibold text-fg-primary">{text.networkProxyScopeTitle}</h3>
          <p className="mt-0.5 text-2xs text-fg-muted">{text.networkProxyScopeBuiltinNote}</p>
        </div>

        <div
          data-setting="networkProxyApplyGitLabel"
          tabIndex={-1}
          className="flex items-start justify-between gap-4 border-t border-border-subtle pt-3"
        >
          <div className="min-w-0">
            <div className="text-xs font-medium text-fg-primary">
              {text.networkProxyApplyGitLabel}
            </div>
            <p className="mt-0.5 text-2xs leading-relaxed text-fg-muted">
              {text.networkProxyApplyGitDesc}
            </p>
          </div>
          <AppSwitch
            checked={draft.applyToGit}
            onCheckedChange={(checked) => setDraft((prev) => ({ ...prev, applyToGit: checked }))}
          />
        </div>

        <div
          data-setting="networkProxyApplyAcpLabel"
          tabIndex={-1}
          className="flex items-start justify-between gap-4 border-t border-border-subtle pt-3"
        >
          <div className="min-w-0">
            <div className="text-xs font-medium text-fg-primary">
              {text.networkProxyApplyAcpLabel}
            </div>
            <p className="mt-0.5 text-2xs leading-relaxed text-fg-muted">
              {text.networkProxyApplyAcpDesc}
            </p>
          </div>
          <AppSwitch
            checked={draft.applyToAcp}
            onCheckedChange={(checked) => setDraft((prev) => ({ ...prev, applyToAcp: checked }))}
          />
        </div>
      </section>

      {/* Connection Test */}
      <section
        data-setting="networkProxyTestTitle"
        tabIndex={-1}
        className="space-y-3 rounded-xl border border-border-default bg-bg-sidebar p-3.5"
      >
        <div>
          <h3 className="text-xs font-semibold text-fg-primary">{text.networkProxyTestTitle}</h3>
          <p className="mt-0.5 text-2xs text-fg-muted">{text.networkProxyTestDesc}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="url"
            maxLength={500}
            aria-label={text.networkProxyTestUrlLabel}
            value={testUrl}
            onChange={(e) => setTestUrl(e.target.value)}
            placeholder={DEFAULT_TEST_URL}
            className="h-8 min-w-[200px] flex-1 rounded-lg border border-border-default bg-bg-app px-2.5 font-mono text-xs text-fg-primary placeholder:text-fg-subtle focus:border-accent focus:outline-none"
          />
          <Button
            type="button"
            size="sm"
            disabled={manualInvalid || testing}
            loading={testing}
            onClick={() => void handleTest()}
          >
            {text.networkProxyTestBtn}
          </Button>
        </div>

        {testResult && (
          <div
            className={cn(
              'flex items-start gap-2 rounded-lg border px-3 py-2 text-xs',
              testResult.ok
                ? 'border-border-default bg-bg-app text-status-added'
                : 'border-border-default bg-bg-app text-status-deleted'
            )}
          >
            <span className="flex h-[1lh] shrink-0 items-center" aria-hidden="true">
              {testResult.ok ? (
                <CheckCircle2 className="h-4 w-4" />
              ) : (
                <AlertCircle className="h-4 w-4" />
              )}
            </span>
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="break-words font-medium">
                {testResult.ok
                  ? fmt(text.networkProxyTestSuccess, {
                      status: testResult.statusCode ?? 200,
                      ms: testResult.latencyMs
                    })
                  : fmt(text.networkProxyTestFailed, {
                      ms: testResult.latencyMs,
                      error: testResult.error ?? 'Unknown error'
                    })}
              </div>
              {testResult.resolvedProxy && (
                <div className="break-all font-mono text-2xs text-fg-muted">
                  {fmt(text.networkProxyTestRoute, { route: testResult.resolvedProxy })}
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Action bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-3">
        <span className="text-2xs text-fg-muted">
          {hasChanges ? text.networkProxyUnsavedHint : ''}
        </span>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={!hasChanges || saving}
            onClick={handleReset}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            {text.networkProxyResetBtn}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="primary"
            disabled={!hasChanges || manualInvalid || saving}
            loading={saving}
            onClick={() => void handleSave()}
          >
            {text.networkProxySaveBtn}
          </Button>
        </div>
      </div>
    </div>
  )
})
