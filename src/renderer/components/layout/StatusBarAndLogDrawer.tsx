import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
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

/**
 * Expanded output of one command log entry. While the command runs, the box follows new output
 * like a terminal (unless the user scrolled up to read). Git writes progress and hints to stderr
 * even when it succeeds, so stderr is only tinted red for a failed command.
 */
function LogOutput({
  stdout,
  stderr,
  running,
  failed,
  waitingLabel
}: {
  stdout: string
  stderr: string
  running: boolean
  failed: boolean
  waitingLabel: string
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const followRef = useRef(true)
  const err = stderr.trim()
  const out = stdout.trim()

  useEffect(() => {
    const el = boxRef.current
    if (el && running && followRef.current) el.scrollTop = el.scrollHeight
  }, [stdout, stderr, running])

  return (
    <div
      ref={boxRef}
      onScroll={(e) => {
        const el = e.currentTarget
        followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
      }}
      className="mt-1.5 ml-5 max-h-[260px] space-y-1 overflow-y-auto rounded-md border border-border-subtle bg-bg-app p-2 selectable"
    >
      {err && (
        <pre
          className={cn(
            'whitespace-pre-wrap break-words text-[11px] leading-relaxed',
            failed ? 'text-status-deleted' : 'text-fg-secondary'
          )}
        >
          {err}
        </pre>
      )}
      {out && (
        <pre className="whitespace-pre-wrap break-words text-[11px] leading-relaxed text-fg-secondary">
          {out}
        </pre>
      )}
      {running && !err && !out && (
        <div className="flex items-center gap-1.5 font-sans text-2xs text-fg-muted">
          <Loader2 className="h-3 w-3 animate-spin" />
          {waitingLabel}
        </div>
      )}
    </div>
  )
}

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
  // Failed commands start expanded, everything else collapsed; a click flips that default per entry
  const [toggledIds, setToggledIds] = useState<ReadonlySet<string>>(() => new Set())
  const toggleExpanded = (id: string) =>
    setToggledIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const [drawerHeight, setDrawerHeight] = useState(settings.panelSizes.logDrawerHeight ?? 240)
  const [resizing, setResizing] = useState(false)
  const [hasOpenedDrawer, setHasOpenedDrawer] = useState(logDrawerOpen)
  const [drawerExpanded, setDrawerExpanded] = useState(logDrawerOpen)
  const dragRef = useRef<{ y: number; startH: number } | null>(null)
  const drawerOuterRef = useRef<HTMLDivElement>(null)
  const drawerRef = useRef<HTMLDivElement>(null)
  const hasOpenedDrawerRef = useRef(hasOpenedDrawer)
  hasOpenedDrawerRef.current = hasOpenedDrawer

  useEffect(() => {
    if (logDrawerOpen) {
      if (!hasOpenedDrawerRef.current) {
        setHasOpenedDrawer(true)
      } else {
        setDrawerExpanded(true)
      }
    } else {
      if (
        document.activeElement instanceof HTMLElement &&
        drawerOuterRef.current?.contains(document.activeElement)
      ) {
        document.activeElement.blur()
      }
      setDrawerExpanded(false)
    }
  }, [logDrawerOpen])

  useLayoutEffect(() => {
    if (!logDrawerOpen || !hasOpenedDrawer || drawerExpanded) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setDrawerExpanded(true)
      return
    }
    const outer = drawerOuterRef.current
    if (outer) void outer.offsetHeight
    const raf = requestAnimationFrame(() => {
      setDrawerExpanded(true)
    })
    return () => cancelAnimationFrame(raf)
  }, [logDrawerOpen, hasOpenedDrawer, drawerExpanded])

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
      if (drawerOuterRef.current) {
        drawerOuterRef.current.style.height = `${latestH + (isIslands ? 4 : 0)}px`
      }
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
        'relative shrink-0 flex flex-col',
        isIslands ? 'bg-transparent' : 'border-t border-border-subtle bg-bg-rail'
      )}
    >
      {logDrawerOpen && (
        <div
          role="separator"
          aria-orientation="horizontal"
          onPointerDown={startResize}
          className={cn(
            'group absolute z-20 flex h-2 cursor-row-resize touch-none select-none items-center justify-center',
            isIslands ? 'inset-x-2 -top-2' : 'inset-x-0 -top-1'
          )}
        >
          <span
            className={cn(
              'pointer-events-none h-[2px] rounded-full transition-colors duration-150',
              isIslands ? 'w-9' : 'w-full',
              resizing ? 'bg-accent' : 'bg-transparent group-hover:bg-accent'
            )}
          />
        </div>
      )}
      {/* Collapsible & resizable bottom drawer (keep mounted once opened so live PTY survives collapse) */}
      {hasOpenedDrawer && (
        <div
          ref={drawerOuterRef}
          aria-hidden={!drawerExpanded}
          style={{ height: drawerExpanded ? drawerHeight + (isIslands ? 4 : 0) : 0 }}
          className={cn(
            'overflow-y-clip overflow-x-visible',
            !resizing && 'ui-drawer-shell',
            !drawerExpanded && 'pointer-events-none'
          )}
        >
          <div
            ref={drawerRef}
            style={{ height: drawerHeight }}
            className={cn(
              'ui-drawer-anim relative flex flex-col bg-bg-sidebar',
              isIslands ? 'island-card mx-2 mb-1' : 'border-b border-border-subtle'
            )}
          >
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
              <div className="absolute inset-0 z-20 bg-bg-sidebar overflow-y-auto font-code text-[11px] divide-y divide-border-subtle">
                {filteredLogs.length === 0 ? (
                  <div className="flex h-full items-center justify-center text-xs text-fg-muted font-sans">
                    {t.statusbar.noLogs}
                  </div>
                ) : (
                  filteredLogs.map((log) => {
                    const isExpanded = (log.status === 'error') !== toggledIds.has(log.id)
                    const hasOutput = Boolean(log.stdout.trim() || log.stderr.trim())
                    return (
                      <div key={log.id} className="px-3 py-1.5 hover:bg-bg-hover/40">
                        <button
                          type="button"
                          onClick={() => toggleExpanded(log.id)}
                          aria-expanded={isExpanded}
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

                        {isExpanded && (hasOutput || log.status === 'running') && (
                          <LogOutput
                            stdout={log.stdout}
                            stderr={log.stderr}
                            running={log.status === 'running'}
                            failed={log.status === 'error'}
                            waitingLabel={t.statusbar.logWaitingOutput}
                          />
                        )}
                      </div>
                    )
                  })
                )}
              </div>
            )}
          </div>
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
