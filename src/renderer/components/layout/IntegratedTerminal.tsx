import { ASSISTANT_MENU_ITEM_CLS, attachAssistantContext } from '@renderer/components/ai/AssistantContextAction'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as ContextMenu from '@radix-ui/react-context-menu'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Terminal as XTerm, type ITheme } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import {
  Bot,
  Check,
  ChevronDown,
  ExternalLink,
  Plus,
  RotateCw,
  Sparkles,
  Terminal,
  Trash2,
  Wand2,
  X
} from 'lucide-react'
import type { TerminalProfile, TerminalProfileId, TerminalSessionInfo } from '@shared/git-types'
import { aiRepoKey } from '@shared/ai-types'
import {
  TerminalCommandPanel,
  TerminalExplainPanel,
  readRecentTerminalText,
  terminalAiOverlayCls
} from '@renderer/components/ai/TerminalAi'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { resolveSettingsMonoFontFamily } from '@renderer/utils/appearance'
import { useResolvedTheme } from '@renderer/hooks/useResolvedTheme'
import { fade, resolveThemeColors, type ResolvedThemeColors } from '@shared/themes'
import { cn } from '@renderer/utils/cn'

interface LiveTerminalInstance {
  info: TerminalSessionInfo
  term: XTerm
  fit: FitAddon
  containerEl: HTMLDivElement
  lastCols: number
  lastRows: number
}

function buildXtermTheme(colors: ResolvedThemeColors): ITheme {
  const { palette: p, isDark, accent } = colors
  const a = p.ansi
  return {
    background: p.app,
    foreground: p.fg,
    cursor: accent,
    cursorAccent: p.app,
    selectionBackground: fade(accent, isDark ? 0.33 : 0.22),
    overviewRulerBorder: 'transparent',
    scrollbarSliderBackground: fade(p.fg, 0.14),
    scrollbarSliderHoverBackground: fade(p.fg, 0.24),
    scrollbarSliderActiveBackground: fade(p.fg, 0.34),
    black: a[0],
    red: a[1],
    green: a[2],
    yellow: a[3],
    blue: a[4],
    magenta: a[5],
    cyan: a[6],
    white: a[7],
    brightBlack: a[8],
    brightRed: a[9],
    brightGreen: a[10],
    brightYellow: a[11],
    brightBlue: a[12],
    brightMagenta: a[13],
    brightCyan: a[14],
    brightWhite: a[15]
  }
}

export function IntegratedTerminal({ visible }: { visible: boolean }) {
  const { t } = useI18n()
  const settings = useAppStore((s) => s.settings)
  const repoPath = settings.activeRepoPath

  const [profiles, setProfiles] = useState<TerminalProfile[]>([])
  const [sessions, setSessions] = useState<TerminalSessionInfo[]>([])
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)

  const hostRef = useRef<HTMLDivElement>(null)
  const instancesRef = useRef<Map<string, LiveTerminalInstance>>(new Map())
  const pendingDataRef = useRef<Map<string, string[]>>(new Map())
  const creatingRef = useRef(false)
  const mountedRef = useRef(true)
  const visibleRef = useRef(visible)
  visibleRef.current = visible
  const activeIdRef = useRef(activeSessionId)
  activeIdRef.current = activeSessionId

  const aiEnabled = Boolean(settings.ai?.enabled)
  const aiAvailable =
    aiEnabled && Boolean(repoPath) && !settings.ai.disabledRepos.includes(aiRepoKey(repoPath ?? ''))
  const [aiPanel, setAiPanel] = useState<
    | null
    | { mode: 'explain'; output: string; fromSelection: boolean; seq: number }
    | { mode: 'command'; seq: number }
  >(null)
  const [menuHasSelection, setMenuHasSelection] = useState(false)

  // A panel belongs to the session (and repository) it was opened for
  useEffect(() => {
    setAiPanel(null)
  }, [activeSessionId, repoPath])

  // Key handlers are attached once per xterm instance; they read the latest actions through this ref
  const aiActionsRef = useRef<{ enabled: boolean; explain: () => void; command: () => void }>({
    enabled: false,
    explain: () => {},
    command: () => {}
  })

  const resolvedTheme = useResolvedTheme(settings.theme)
  const fontFamily = resolveSettingsMonoFontFamily(settings)
  const fontSize = Math.max(11, settings.codeFontSize)

  const { colorTheme, accentColor, customColors } = settings
  const xtermTheme = useMemo(
    () =>
      buildXtermTheme(
        resolveThemeColors({ colorTheme, accentColor, customColors }, resolvedTheme === 'dark')
      ),
    [colorTheme, accentColor, customColors, resolvedTheme]
  )

  const syncInstanceSize = useCallback((inst: LiveTerminalInstance, forceRefresh = false) => {
    const host = hostRef.current
    // Never measure or resize while collapsed (display:none -> offsetParent === null) or too small
    if (!host || host.offsetParent === null || host.clientWidth < 80 || host.clientHeight < 40) {
      return
    }
    try {
      const proposed = inst.fit.proposeDimensions()
      if (!proposed || proposed.cols < 20 || proposed.rows < 4) return

      if (inst.term.cols !== proposed.cols || inst.term.rows !== proposed.rows) {
        inst.term.resize(proposed.cols, proposed.rows)
      }
      // Only notify ConPTY when cols/rows genuinely changed (duplicate resize garbles Windows ConPTY prompts)
      if (proposed.cols !== inst.lastCols || proposed.rows !== inst.lastRows) {
        inst.lastCols = proposed.cols
        inst.lastRows = proposed.rows
        void window.gitDesktop.terminalResize(inst.info.sessionId, proposed.cols, proposed.rows)
      }
      if (forceRefresh) {
        inst.term.refresh(0, Math.max(0, inst.term.rows - 1))
      }
    } catch {
      // ignore transient layout race
    }
  }, [])

  // Fetch available system terminal profiles once
  useEffect(() => {
    void window.gitDesktop.terminalListProfiles().then(setProfiles)
  }, [])

  // Subscribe to PTY data & exit events from main process
  useEffect(() => {
    const unsub = window.gitDesktop.onTerminalEvent((ev) => {
      const inst = instancesRef.current.get(ev.sessionId)
      if (!inst) {
        if (ev.kind === 'data' && ev.data) {
          const buf = pendingDataRef.current.get(ev.sessionId) ?? []
          buf.push(ev.data)
          pendingDataRef.current.set(ev.sessionId, buf)
        }
        return
      }
      if (ev.kind === 'data') {
        inst.term.write(ev.data)
      } else if (ev.kind === 'exit') {
        inst.term.writeln(`\r\n\x1b[90m[Process exited with code ${ev.exitCode ?? 0}]\x1b[0m`)
      }
    })
    return unsub
  }, [])

  // Clean up all xterm instances on unmount
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      for (const inst of instancesRef.current.values()) {
        void window.gitDesktop.terminalKill(inst.info.sessionId)
        inst.term.dispose()
      }
      instancesRef.current.clear()
    }
  }, [])

  // Live theme sync (does not alter character metrics, so never trigger ConPTY resize)
  useEffect(() => {
    for (const inst of instancesRef.current.values()) {
      inst.term.options.theme = xtermTheme
      inst.term.refresh(0, Math.max(0, inst.term.rows - 1))
    }
  }, [xtermTheme])

  // Live font sync (may change cell dimensions, so refit once settled)
  useEffect(() => {
    for (const inst of instancesRef.current.values()) {
      inst.term.options.fontFamily = fontFamily
      inst.term.options.fontSize = fontSize
    }
    if (!visibleRef.current) return
    const raf = requestAnimationFrame(() => {
      for (const inst of instancesRef.current.values()) {
        syncInstanceSize(inst, true)
      }
    })
    return () => cancelAnimationFrame(raf)
  }, [fontFamily, fontSize, syncInstanceSize])

  const spawnTerminalTab = useCallback(
    async (profileId?: TerminalProfileId) => {
      const host = hostRef.current
      if (!repoPath || !host || host.offsetParent === null || host.clientWidth < 80) return
      creatingRef.current = true

      // Create & measure xterm in a real-sized container BEFORE spawning ConPTY so initial cols/rows match 1:1
      const containerEl = document.createElement('div')
      containerEl.className = 'absolute inset-0'
      containerEl.style.visibility = 'hidden'
      containerEl.style.opacity = '0'
      containerEl.style.pointerEvents = 'none'
      containerEl.style.zIndex = '0'
      host.appendChild(containerEl)

      const term = new XTerm({
        cursorBlink: true,
        cursorStyle: 'bar',
        fontFamily,
        fontSize,
        lineHeight: 1.32,
        theme: xtermTheme,
        allowProposedApi: true,
        scrollback: 3000,
        convertEol: false
      })
      const fit = new FitAddon()
      term.loadAddon(fit)
      term.open(containerEl)

      let initialCols = 100
      let initialRows = 16
      try {
        const proposed = fit.proposeDimensions()
        if (proposed && proposed.cols >= 20 && proposed.rows >= 4) {
          term.resize(proposed.cols, proposed.rows)
          initialCols = proposed.cols
          initialRows = proposed.rows
        }
      } catch {
        // fallback to defaults
      }

      try {
        const res = await window.gitDesktop.terminalCreate(repoPath, {
          profileId,
          cols: initialCols,
          rows: initialRows
        })
        if (!res.ok || !res.data) {
          term.dispose()
          containerEl.remove()
          return
        }
        const info = res.data
        if (!mountedRef.current) {
          void window.gitDesktop.terminalKill(info.sessionId)
          term.dispose()
          containerEl.remove()
          return
        }

        // Let global app shortcuts pass through & support VS Code-style Ctrl+C / Ctrl+V
        term.attachCustomKeyEventHandler((e) => {
          const mod = e.ctrlKey || e.metaKey
          if (!mod || e.type !== 'keydown') return true
          const k = e.key.toLowerCase()

          if (k === 'k' || k === '`' || e.code === 'Backquote' || k === 'j' || k === ',' || k === 'b') {
            return false
          }
          // AI: Ctrl+Shift+E explains output, Ctrl+Shift+G opens command generation
          if (e.shiftKey && (k === 'e' || k === 'g') && aiActionsRef.current.enabled) {
            e.preventDefault()
            if (k === 'e') aiActionsRef.current.explain()
            else aiActionsRef.current.command()
            return false
          }
          if (k === 'c' && (term.hasSelection() || e.shiftKey)) {
            const sel = term.getSelection()
            if (sel) {
              e.preventDefault()
              void window.gitDesktop.copyToClipboard(sel)
              term.clearSelection()
              return false
            }
          }
          if (k === 'v') {
            e.preventDefault()
            void window.gitDesktop.readFromClipboard().then((clip) => {
              if (clip) void window.gitDesktop.terminalWrite(info.sessionId, clip)
            })
            return false
          }
          return true
        })

        term.onData((data) => {
          void window.gitDesktop.terminalWrite(info.sessionId, data)
        })

        instancesRef.current.set(info.sessionId, {
          info,
          term,
          fit,
          containerEl,
          lastCols: initialCols,
          lastRows: initialRows
        })

        const queued = pendingDataRef.current.get(info.sessionId)
        if (queued) {
          for (const chunk of queued) term.write(chunk)
          pendingDataRef.current.delete(info.sessionId)
        }

        setSessions((prev) => [...prev, info])
        setActiveSessionId(info.sessionId)
      } catch {
        term.dispose()
        containerEl.remove()
      } finally {
        creatingRef.current = false
      }
    },
    [repoPath, fontFamily, fontSize, xtermTheme]
  )

  const closeSession = useCallback(
    (sessionId: string) => {
      const inst = instancesRef.current.get(sessionId)
      if (inst) {
        void window.gitDesktop.terminalKill(sessionId)
        inst.term.dispose()
        inst.containerEl.remove()
        instancesRef.current.delete(sessionId)
      }
      setSessions((prev) => {
        const next = prev.filter((s) => s.sessionId !== sessionId)
        setActiveSessionId((cur) => {
          if (cur !== sessionId) return cur
          const sameRepo = repoPath
            ? next.filter((s) => s.repoPath.toLowerCase() === repoPath.toLowerCase())
            : []
          return sameRepo[sameRepo.length - 1]?.sessionId ?? null
        })
        return next
      })
    },
    [repoPath]
  )

  const switchCurrentShellProfile = useCallback(
    async (profileId: TerminalProfileId) => {
      const curId = activeSessionId
      if (curId) {
        const inst = instancesRef.current.get(curId)
        if (inst && inst.info.profileId === profileId) return
        closeSession(curId)
      }
      await spawnTerminalTab(profileId)
    },
    [activeSessionId, closeSession, spawnTerminalTab]
  )

  const restartActiveSession = useCallback(async () => {
    const curId = activeSessionId
    if (!curId) {
      await spawnTerminalTab()
      return
    }
    const inst = instancesRef.current.get(curId)
    const profileId = inst?.info.profileId
    closeSession(curId)
    await spawnTerminalTab(profileId)
  }, [activeSessionId, closeSession, spawnTerminalTab])

  const clearActiveSession = useCallback(() => {
    if (!activeSessionId) return
    const inst = instancesRef.current.get(activeSessionId)
    inst?.term.clear()
    inst?.term.focus()
  }, [activeSessionId])

  const repoSessions = useMemo(
    () => (repoPath ? sessions.filter((s) => s.repoPath.toLowerCase() === repoPath.toLowerCase()) : []),
    [sessions, repoPath]
  )

  // Ensure active repository always has at least one terminal session when visible
  useEffect(() => {
    if (!visible || !repoPath) return
    if (repoSessions.length === 0) {
      if (!creatingRef.current) {
        const raf = requestAnimationFrame(() => {
          if (!creatingRef.current) void spawnTerminalTab()
        })
        return () => cancelAnimationFrame(raf)
      }
      return
    }
    if (!activeSessionId || !repoSessions.some((s) => s.sessionId === activeSessionId)) {
      setActiveSessionId(repoSessions[0].sessionId)
    }
    return undefined
  }, [visible, repoPath, repoSessions, activeSessionId, spawnTerminalTab])

  // Switch active terminal via visibility/z-index (never display:none) & refresh cleanly
  useEffect(() => {
    for (const [id, inst] of instancesRef.current.entries()) {
      const show = id === activeSessionId
      inst.containerEl.style.visibility = show ? 'visible' : 'hidden'
      inst.containerEl.style.opacity = show ? '1' : '0'
      inst.containerEl.style.pointerEvents = show ? 'auto' : 'none'
      inst.containerEl.style.zIndex = show ? '1' : '0'
    }

    if (!visible || !activeSessionId) return
    const inst = instancesRef.current.get(activeSessionId)
    if (!inst) return

    const raf = requestAnimationFrame(() => {
      syncInstanceSize(inst, true)
      inst.term.focus()
    })
    return () => cancelAnimationFrame(raf)
  }, [activeSessionId, visible, syncInstanceSize])

  // Debounced ResizeObserver to refit open terminals smoothly when drawer or window resizes
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let timer: ReturnType<typeof setTimeout> | null = null

    const observer = new ResizeObserver(() => {
      if (!visibleRef.current) return
      if (host.offsetParent === null || host.clientWidth < 80 || host.clientHeight < 40) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        const curId = activeIdRef.current
        if (!curId) return
        const inst = instancesRef.current.get(curId)
        if (inst) syncInstanceSize(inst, true)
      }, 45)
    })

    observer.observe(host)
    return () => {
      if (timer) clearTimeout(timer)
      observer.disconnect()
    }
  }, [syncInstanceSize])

  const activeSession = repoSessions.find((s) => s.sessionId === activeSessionId) ?? null
  const assistantInsert = useAppStore((s) => s.assistantTerminalInsert)
  const shellLabel = activeSession?.label || profiles[0]?.label || 'shell'
  useEffect(() => {
    if (!visible || !assistantInsert) return
    if (assistantInsert.repoPath !== repoPath || !aiAvailable) {
      useAppStore.setState({ assistantTerminalInsert: undefined })
      return
    }
    if (!activeSessionId || !activeSession) return
    const instance = instancesRef.current.get(activeSessionId)
    if (!instance) return
    useAppStore.setState({ assistantTerminalInsert: undefined })
    const command = assistantInsert.command.trim()
    if (!command || /[\x00-\x1f\x7f-\x9f]/.test(command)) return
    instance.term.paste(command)
    instance.term.focus()
  }, [activeSession, activeSessionId, aiAvailable, assistantInsert, repoPath, visible])

  const explainOutput = () => {
    if (!aiAvailable || !activeSessionId) return
    const inst = instancesRef.current.get(activeSessionId)
    if (!inst) return
    const selection = inst.term.getSelection().trim()
    const output = selection || readRecentTerminalText(inst.term)
    if (!output) return
    setAiPanel((prev) => ({
      mode: 'explain',
      output,
      fromSelection: Boolean(selection),
      seq: (prev?.seq ?? 0) + 1
    }))
  }
  const openCommandPanel = () => {
    if (!aiAvailable) return
    setAiPanel((prev) => ({ mode: 'command', seq: (prev?.seq ?? 0) + 1 }))
  }
  // Without AI the shortcuts pass through to the shell
  aiActionsRef.current = { enabled: aiAvailable, explain: explainOutput, command: openCommandPanel }

  const closeAiPanel = () => {
    setAiPanel(null)
    if (activeSessionId) instancesRef.current.get(activeSessionId)?.term.focus()
  }

  const insertCommand = (command: string) => {
    if (!activeSessionId) return
    // Typed into the prompt only: line breaks and control characters would run or alter it
    const safe = command.replace(/[\x00-\x1f\x7f]/g, ' ').trim()
    if (!safe) return
    void window.gitDesktop.terminalWrite(activeSessionId, safe)
    setAiPanel(null)
    instancesRef.current.get(activeSessionId)?.term.focus()
  }

  if (!repoPath) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-fg-muted">
        {t.app.noRepoSelected}
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col bg-bg-app">
      {/* VS Code-style Terminal Profile & Session Bar */}
      <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-bg-sidebar/60 px-2.5 text-[11px]">
        <div className="flex items-center gap-1 min-w-0 overflow-x-auto">
          {/* Switch current terminal shell type dropdown */}
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                title={t.statusbar.switchShellType}
                className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border border-border-default bg-bg-surface px-2 text-[11px] font-medium text-fg-primary hover:border-border-strong hover:bg-bg-hover"
              >
                <Terminal className="h-3 w-3 text-accent" />
                <span>{activeSession?.label || profiles[0]?.label || 'Terminal'}</span>
                <ChevronDown className="h-3 w-3 text-fg-muted" />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="start"
                sideOffset={5}
                className="ui-popover-anim z-[60] min-w-[205px] rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs"
              >
                <DropdownMenu.Label className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
                  {t.statusbar.switchShellType}
                </DropdownMenu.Label>
                {profiles.map((p) => {
                  const isCur = activeSession?.profileId === p.id
                  return (
                    <DropdownMenu.Item
                      key={p.id}
                      onSelect={() => void switchCurrentShellProfile(p.id)}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover"
                    >
                      <span className="flex items-center gap-2 truncate">
                        <Terminal className="h-3.5 w-3.5 text-fg-muted" />
                        {p.label}
                      </span>
                      {isCur && <Check className="h-3.5 w-3.5 text-accent shrink-0" />}
                    </DropdownMenu.Item>
                  )
                })}
                <DropdownMenu.Separator className="my-1 h-px bg-border-subtle" />
                <DropdownMenu.Label className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
                  {t.statusbar.newTerminalTab}
                </DropdownMenu.Label>
                {profiles.map((p) => (
                  <DropdownMenu.Item
                    key={`new-${p.id}`}
                    onSelect={() => void spawnTerminalTab(p.id)}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-secondary outline-none hover:bg-bg-hover hover:text-fg-primary"
                  >
                    <Plus className="h-3.5 w-3.5 text-fg-muted" />
                    <span className="truncate">{p.label}</span>
                  </DropdownMenu.Item>
                ))}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>

          {/* Session tabs */}
          <div className="flex items-center gap-0.5 ml-1">
            {repoSessions.map((sess, idx) => {
              const isAct = sess.sessionId === activeSessionId
              return (
                <div
                  key={sess.sessionId}
                  onClick={() => setActiveSessionId(sess.sessionId)}
                  className={cn(
                    'group flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[11px] transition-colors',
                    isAct
                      ? 'bg-bg-selected text-fg-primary font-medium'
                      : 'text-fg-muted hover:bg-bg-hover hover:text-fg-secondary'
                  )}
                >
                  <span className="truncate max-w-[110px]">
                    {sess.label}
                    {repoSessions.length > 1 ? ` #${idx + 1}` : ''}
                  </span>
                  {repoSessions.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        closeSession(sess.sessionId)
                      }}
                      className="flex shrink-0 items-center justify-center rounded p-0.5 text-fg-muted opacity-60 hover:bg-bg-active hover:text-fg-primary hover:opacity-100"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  )}
                </div>
              )
            })}

            <button
              type="button"
              onClick={() => void spawnTerminalTab()}
              title={t.statusbar.newTerminalTab}
              className="flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Right utility actions */}
        <div className="flex items-center gap-1 shrink-0">
          {aiAvailable && (
            <>
              <button
                type="button"
                onClick={explainOutput}
                title={`${t.ai.terminalExplainHint} (Ctrl+Shift+E)`}
                className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-2xs text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
              >
                <Sparkles className="h-3 w-3 text-accent" />
                {t.ai.terminalExplain}
              </button>
              <button
                type="button"
                onClick={openCommandPanel}
                title={`${t.ai.terminalCommandHint} (Ctrl+Shift+G)`}
                className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-2xs text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
              >
                <Wand2 className="h-3 w-3 text-accent" />
                {t.ai.terminalCommand}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => void restartActiveSession()}
            className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-2xs text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
          >
            <RotateCw className="h-3 w-3" />
            {t.statusbar.terminalRestart}
          </button>
          <button
            type="button"
            onClick={clearActiveSession}
            className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-2xs text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
          >
            <Trash2 className="h-3 w-3" />
            {t.statusbar.terminalClear}
          </button>
          <button
            type="button"
            onClick={() => void window.gitDesktop.openInTerminal(repoPath)}
            className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-2xs text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
            title={t.toolbar.openExternalTerminal}
          >
            <ExternalLink className="h-3 w-3" />
            {t.statusbar.externalTerminal}
          </button>
        </div>
      </div>

      {/* Real xterm.js PTY host (inner relative box has zero padding so FitAddon measures exact area) */}
      <div
        onClick={() => {
          if (activeSessionId) {
            instancesRef.current.get(activeSessionId)?.term.focus()
          }
        }}
        className="relative flex-1 min-h-0 w-full px-2.5 py-1.5"
        style={{ backgroundColor: xtermTheme.background }}
      >
        {/* The host element must stay the same node: xterm containers are appended into it */}
        <ContextMenu.Root
          onOpenChange={(open) => {
            if (!open || !activeSessionId) return
            // Read before the menu takes focus; xterm keeps the selection while the menu is open
            const sel = instancesRef.current.get(activeSessionId)?.term.getSelection().trim()
            setMenuHasSelection(Boolean(sel))
          }}
        >
          <ContextMenu.Trigger asChild disabled={!aiAvailable}>
            <div ref={hostRef} className="relative h-full w-full overflow-hidden" />
          </ContextMenu.Trigger>
            <ContextMenu.Portal>
              <ContextMenu.Content className="ui-context-anim z-50 min-w-[200px] rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs">
                {aiAvailable && (
                  <ContextMenu.Item
                    className={ASSISTANT_MENU_ITEM_CLS}
                    onSelect={() => {
                      const terminal = activeSessionId ? instancesRef.current.get(activeSessionId)?.term : undefined
                      if (!terminal) return
                      const output = terminal.getSelection().trim() || readRecentTerminalText(terminal)
                      if (output) attachAssistantContext({ kind: 'terminal', shell: shellLabel }, output)
                    }}
                  >
                    <Bot className="h-3.5 w-3.5 shrink-0 text-accent" />
                    <span>{t.ai.attachContext}</span>
                  </ContextMenu.Item>
                )}
                <ContextMenu.Item
                  onSelect={explainOutput}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover data-[highlighted]:bg-bg-hover"
                >
                  <Sparkles className="h-3.5 w-3.5 text-accent" />
                  {menuHasSelection ? t.ai.terminalExplainSelection : t.ai.terminalExplainRecent}
                </ContextMenu.Item>
                <ContextMenu.Item
                  onSelect={openCommandPanel}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover data-[highlighted]:bg-bg-hover"
                >
                  <Wand2 className="h-3.5 w-3.5 text-accent" />
                  {t.ai.terminalCommandHint}
                </ContextMenu.Item>
              </ContextMenu.Content>
            </ContextMenu.Portal>
        </ContextMenu.Root>
        {aiPanel && aiAvailable && repoPath && (
          // Clicks inside the panel must not move focus back to xterm
          <div className={terminalAiOverlayCls} onClick={(e) => e.stopPropagation()}>
            {aiPanel.mode === 'explain' ? (
              <TerminalExplainPanel
                key={aiPanel.seq}
                repoPath={repoPath}
                shell={shellLabel}
                output={aiPanel.output}
                fromSelection={aiPanel.fromSelection}
                onClose={closeAiPanel}
              />
            ) : (
              <TerminalCommandPanel
                key={aiPanel.seq}
                repoPath={repoPath}
                shell={shellLabel}
                onInsert={insertCommand}
                onClose={closeAiPanel}
              />
            )}
          </div>
        )}
      </div>
    </div>
  )
}
