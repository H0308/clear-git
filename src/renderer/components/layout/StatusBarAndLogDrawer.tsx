import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  GitBranch,
  Loader2,
  ScrollText,
  Terminal,
  MinusCircle,
  Trash2,
  XCircle
} from 'lucide-react'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { IntegratedTerminal } from '@renderer/components/layout/IntegratedTerminal'
import { cn } from '@renderer/utils/cn'

type LogFilter = 'all' | 'write' | 'error'

export function StatusBarAndLogDrawer() {
  const { t, fmt } = useI18n()
  const settings = useAppStore((s) => s.settings)
  const repoPath = settings.activeRepoPath
  const isIslands = settings.layoutMode === 'islands'
  const status = useAppStore((s) => s.status)
  const taskStatus = useAppStore((s) => s.taskStatus)
  const commandLogs = useAppStore((s) => s.commandLogs)
  const logDrawerOpen = useAppStore((s) => s.logDrawerOpen)
  const bottomDrawerTab = useAppStore((s) => s.bottomDrawerTab)
  const setLogDrawerOpen = useAppStore((s) => s.setLogDrawerOpen)
  const setBottomDrawerTab = useAppStore((s) => s.setBottomDrawerTab)
  const toggleBottomDrawer = useAppStore((s) => s.toggleBottomDrawer)
  const clearCommandLogs = useAppStore((s) => s.clearCommandLogs)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const pushToast = useAppStore((s) => s.pushToast)

  const [filter, setFilter] = useState<LogFilter>('all')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [drawerHeight, setDrawerHeight] = useState(settings.panelSizes.logDrawerHeight ?? 240)
  const [resizing, setResizing] = useState(false)
  const [hasOpenedDrawer, setHasOpenedDrawer] = useState(logDrawerOpen)
  const dragRef = useRef<{ y: number; startH: number } | null>(null)
  const drawerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (logDrawerOpen) setHasOpenedDrawer(true)
  }, [logDrawerOpen])

  useEffect(() => {
    const saved = settings.panelSizes.logDrawerHeight
    if (saved && saved >= 160 && saved <= 520) {
      setDrawerHeight(saved)
    }
  }, [settings.panelSizes.logDrawerHeight])

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    dragRef.current = { y: e.clientY, startH: drawerHeight }
    setResizing(true)
    document.body.style.cursor = 'row-resize'
    document.body.style.userSelect = 'none'
    let latestH = drawerHeight
    let rafId = 0

    const applyHeight = () => {
      rafId = 0
      if (drawerRef.current) drawerRef.current.style.height = `${latestH}px`
    }

    const onMove = (ev: PointerEvent) => {
      if (!dragRef.current) return
      const next = Math.min(
        520,
        Math.max(160, dragRef.current.startH + (dragRef.current.y - ev.clientY))
      )
      latestH = Math.round(next)
      if (!rafId) rafId = requestAnimationFrame(applyHeight)
    }

    const onUp = () => {
      if (rafId) cancelAnimationFrame(rafId)
      applyHeight()
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      setDrawerHeight(latestH)
      setResizing(false)
      dragRef.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      void updateSettings({
        panelSizes: {
          ...useAppStore.getState().settings.panelSizes,
          logDrawerHeight: latestH
        }
      })
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  const filteredLogs = useMemo(() => {
    const list = [...commandLogs].reverse()
    if (filter === 'write') return list.filter((l) => l.isWrite)
    if (filter === 'error') return list.filter((l) => l.status === 'error')
    return list
  }, [commandLogs, filter])

  const errorCount = useMemo(
    () => commandLogs.filter((l) => l.status === 'error').length,
    [commandLogs]
  )

  const busy = (taskStatus?.activeWriteTasks ?? 0) > 0

  return (
    <div
      className={cn(
        'shrink-0 flex flex-col',
        isIslands ? 'bg-transparent' : 'border-t border-border-subtle bg-bg-rail'
      )}
    >
      {/* Collapsible & resizable bottom drawer (keep mounted once opened so live PTY survives collapse) */}
      {hasOpenedDrawer && (
        <div
          ref={drawerRef}
          style={{ height: drawerHeight }}
          className={cn(
            'relative flex flex-col bg-bg-sidebar',
            logDrawerOpen ? 'ui-drawer-anim' : 'hidden',
            isIslands ? 'island-card mx-2 mb-1' : 'border-b border-border-subtle'
          )}
        >
          {/* Top resize handle */}
          <div
            role="separator"
            aria-orientation="horizontal"
            onPointerDown={startResize}
            className={cn(
              'absolute inset-x-0 top-0 z-10 h-1.5 cursor-row-resize transition-colors',
              resizing ? 'bg-accent' : 'hover:bg-accent'
            )}
          />

          {/* Tab Header */}
          <div className="flex h-8 shrink-0 items-center justify-between border-b border-border-subtle px-2.5">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setBottomDrawerTab('terminal')}
                className={cn(
                  'inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors',
                  bottomDrawerTab === 'terminal'
                    ? 'bg-bg-active text-fg-primary'
                    : 'text-fg-muted hover:bg-bg-hover hover:text-fg-secondary'
                )}
              >
                <Terminal className="h-3.5 w-3.5 text-accent" />
                <span>{t.statusbar.integratedTerminal}</span>
              </button>

              <button
                type="button"
                onClick={() => setBottomDrawerTab('logs')}
                className={cn(
                  'inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors',
                  bottomDrawerTab === 'logs'
                    ? 'bg-bg-active text-fg-primary'
                    : 'text-fg-muted hover:bg-bg-hover hover:text-fg-secondary'
                )}
              >
                <ScrollText className="h-3.5 w-3.5 text-fg-secondary" />
                <span>{t.statusbar.commandLog}</span>
                {errorCount > 0 && (
                  <span className="rounded-full bg-status-deletedBg px-1.5 text-[10px] font-mono text-status-deleted">
                    {errorCount}
                  </span>
                )}
              </button>

              {bottomDrawerTab === 'logs' && (
                <div className="ml-2 flex items-center gap-0.5 rounded-md bg-bg-app p-0.5 border border-border-subtle">
                  {(['all', 'write', 'error'] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setFilter(tab)}
                      className={cn(
                        'rounded px-2 py-0.5 text-[11px] font-medium transition-colors',
                        filter === tab
                          ? 'bg-bg-active text-fg-primary'
                          : 'text-fg-muted hover:text-fg-secondary'
                      )}
                    >
                      {tab === 'all'
                        ? t.statusbar.allCommands
                        : tab === 'write'
                          ? t.statusbar.writeOnly
                          : `${t.statusbar.errorsOnly}${errorCount > 0 ? ` (${errorCount})` : ''}`}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1">
              {bottomDrawerTab === 'logs' && (
                <button
                  type="button"
                  onClick={() => void clearCommandLogs()}
                  className="inline-flex h-6 items-center gap-1 rounded px-2 text-2xs text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
                >
                  <Trash2 className="h-3 w-3" />
                  {t.statusbar.clearLogs}
                </button>
              )}
              <button
                type="button"
                onClick={() => setLogDrawerOpen(false)}
                className="flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
              >
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Drawer Content (keep IntegratedTerminal mounted with visibility instead of display:none so xterm metrics stay intact) */}
          <div className="relative flex-1 min-h-0">
            <div
              className={cn(
                'absolute inset-0',
                bottomDrawerTab === 'terminal'
                  ? 'visible opacity-100 pointer-events-auto z-10'
                  : 'invisible opacity-0 pointer-events-none z-0'
              )}
            >
              <IntegratedTerminal visible={logDrawerOpen && bottomDrawerTab === 'terminal'} />
            </div>

            {bottomDrawerTab === 'logs' && (
              <div className="absolute inset-0 z-20 bg-bg-sidebar overflow-y-auto font-mono text-[11px] divide-y divide-border-subtle">
                {filteredLogs.length === 0 ? (
                  <div className="flex h-full items-center justify-center text-xs text-fg-muted font-sans">
                    {t.statusbar.noLogs}
                  </div>
                ) : (
                  filteredLogs.map((log) => {
                    const isExpanded = expandedId === log.id || log.status === 'error'
                    const hasOutput = Boolean(log.stdout.trim() || log.stderr.trim())
                    return (
                      <div key={log.id} className="px-3 py-1.5 hover:bg-bg-hover/40">
                        <button
                          type="button"
                          onClick={() => setExpandedId(expandedId === log.id ? null : log.id)}
                          className="flex w-full items-center gap-2 text-left"
                        >
                          {log.status === 'running' ? (
                            <Loader2 className="h-3 w-3 shrink-0 animate-spin text-accent" />
                          ) : log.status === 'success' ? (
                            <CheckCircle2 className="h-3 w-3 shrink-0 text-status-added" />
                          ) : log.status === 'canceled' ? (
                            <MinusCircle
                              className="h-3 w-3 shrink-0 text-fg-subtle"
                              aria-label={t.statusbar.logCanceled}
                            />
                          ) : (
                            <XCircle className="h-3 w-3 shrink-0 text-status-deleted" />
                          )}
                          <span
                            className={cn(
                              'rounded px-1 text-[10px]',
                              log.isWrite
                                ? 'bg-accent-soft text-accent'
                                : 'bg-bg-hover text-fg-muted'
                            )}
                          >
                            {log.isWrite ? 'W' : 'R'}
                          </span>
                          <span className="truncate flex-1 text-fg-primary selectable">
                            {log.command}
                          </span>
                          <span className="shrink-0 text-[10px] text-fg-muted">
                            {log.durationMs}ms
                          </span>
                          {log.exitCode !== null && (
                            <span
                              className={cn(
                                'shrink-0 rounded px-1 text-[10px]',
                                log.exitCode === 0
                                  ? 'text-fg-muted'
                                  : 'bg-status-deletedBg text-status-deleted'
                              )}
                            >
                              exit {log.exitCode}
                            </span>
                          )}
                        </button>

                        {isExpanded && hasOutput && (
                          <div className="mt-1.5 ml-5 space-y-1 rounded-md bg-bg-app p-2 border border-border-subtle selectable">
                            {log.stderr.trim() && (
                              <pre className="whitespace-pre-wrap break-all text-status-deleted text-[11px] leading-relaxed">
                                {log.stderr.trim()}
                              </pre>
                            )}
                            {log.stdout.trim() && (
                              <pre className="whitespace-pre-wrap break-all text-fg-secondary text-[11px] leading-relaxed">
                                {log.stdout.trim()}
                              </pre>
                            )}
                          </div>
                        )}
                      </div>
                    )
                  })
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Compact single-row status bar */}
      <footer
        className={cn(
          'flex items-center justify-between gap-3 overflow-hidden text-2xs text-fg-muted select-none',
          isIslands ? 'h-8 px-3.5 pb-0.5' : 'h-7 px-3'
        )}
      >
        <div className="flex items-center gap-3 min-w-0 overflow-hidden">
          {repoPath ? (
            <button
              type="button"
              onClick={async () => {
                await window.gitDesktop.copyToClipboard(repoPath)
                pushToast({ kind: 'info', title: t.toast.copied })
              }}
              className="truncate max-w-[320px] hover:text-fg-primary transition-colors font-mono"
              title={repoPath}
            >
              {repoPath}
            </button>
          ) : (
            <span className="truncate">{t.app.noRepoSelected}</span>
          )}

          {status && (
            <div className="flex items-center gap-1.5 min-w-0 overflow-hidden text-fg-secondary">
              <GitBranch className="h-3 w-3 shrink-0 text-accent" />
              <span
                title={status.detached ? t.toolbar.detachedHead : (status.branch ?? undefined)}
                className="truncate max-w-[160px] font-medium"
              >
                {status.detached ? t.toolbar.detachedHead : status.branch}
              </span>
              {status.upstream && (
                <span
                  title={`${status.upstream}${status.ahead > 0 ? ` ↑${status.ahead}` : ''}${status.behind > 0 ? ` ↓${status.behind}` : ''}`}
                  className="truncate max-w-[180px] text-fg-muted font-mono"
                >
                  ({status.upstream}
                  {status.ahead > 0 ? ` ↑${status.ahead}` : ''}
                  {status.behind > 0 ? ` ↓${status.behind}` : ''})
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {busy ? (
            <span className="inline-flex items-center gap-1.5 text-accent mr-1">
              <Loader2 className="h-3 w-3 animate-spin" />
              {fmt(t.statusbar.runningTask, { label: taskStatus?.currentLabel || '...' })}
            </span>
          ) : (
            <span className="text-fg-subtle mr-1">{t.statusbar.ready}</span>
          )}

          <button
            type="button"
            onClick={() => toggleBottomDrawer('terminal')}
            className={cn(
              'inline-flex h-6 items-center gap-1.5 rounded px-2 transition-colors hover:bg-bg-hover hover:text-fg-primary',
              logDrawerOpen && bottomDrawerTab === 'terminal' && 'bg-bg-active text-fg-primary'
            )}
          >
            <Terminal className="h-3.5 w-3.5" />
            <span>{t.statusbar.integratedTerminal}</span>
          </button>

          <button
            type="button"
            onClick={() => toggleBottomDrawer('logs')}
            className={cn(
              'inline-flex h-6 items-center gap-1.5 rounded px-2 transition-colors hover:bg-bg-hover hover:text-fg-primary',
              logDrawerOpen && bottomDrawerTab === 'logs' && 'bg-bg-active text-fg-primary',
              errorCount > 0 && 'text-status-deleted'
            )}
          >
            <ScrollText className="h-3.5 w-3.5" />
            <span>{t.statusbar.commandLog}</span>
            {commandLogs.length > 0 && (
              <span className="font-mono text-2xs opacity-80">({commandLogs.length})</span>
            )}
            {logDrawerOpen ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </footer>
    </div>
  )
}
