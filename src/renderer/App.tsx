import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import { Compass, Download, FolderPlus, Plus } from 'lucide-react'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { RAIL_COLLAPSED_WIDTH, RepoRail } from '@renderer/components/layout/RepoRail'
import { RepoTabs } from '@renderer/components/layout/RepoTabs'
import { RepoSidebar } from '@renderer/components/layout/RepoSidebar'
import { TopToolbar } from '@renderer/components/layout/TopToolbar'
import { useProtectedBranches } from '@renderer/components/layout/BranchProtection'
import { StatusBarAndLogDrawer } from '@renderer/components/layout/StatusBarAndLogDrawer'
import { ChangesView } from '@renderer/components/changes/ChangesView'
import { HistoryView } from '@renderer/components/history/HistoryView'
import { StashView } from '@renderer/components/history/StashView'
import { ReflogView } from '@renderer/components/history/ReflogView'
import { FileHistoryView } from '@renderer/components/history/FileHistoryView'
import { FilesView } from '@renderer/components/files/FilesView'
import { ForgeView } from '@renderer/components/forge/ForgeView'
import { CiView } from '@renderer/components/forge/CiView'
import { AssistantPanel } from '@renderer/components/ai/AssistantPanel'
import { AcpPermissionDialog } from '@renderer/components/ai/AcpPermissionDialog'
import { AppModals } from '@renderer/components/modals/AppModals'
import { Button, ToastContainer } from '@renderer/components/ui/primitives'
import { GlobalTooltip } from '@renderer/components/ui/GlobalTooltip'
import { GlassAdaptiveContrast } from '@renderer/components/ui/GlassAdaptiveContrast'
import { ClearGitMark } from '@renderer/components/ui/BrandLogo'
import { applyAppearanceToDocument } from '@renderer/utils/appearance'
import { confirmIfWorkspaceUnsaved, hasWorkspaceUnsavedChanges } from '@renderer/utils/unsavedGuard'
import { cn } from '@renderer/utils/cn'

const ASSISTANT_MIN_WIDTH = 260
const ASSISTANT_MAX_WIDTH = 600
/** Cap relative to the window so narrow windows keep a usable main view */
const ASSISTANT_MAX_VW = 35
/** Preferred workspace width, enough for the changes list, resize handle and about 320px of diff */
const MAIN_VIEW_PREFERRED_WIDTH = 540

const assistantWidthCss = (width: number) =>
  `clamp(${ASSISTANT_MIN_WIDTH}px, ${width}px, ${ASSISTANT_MAX_VW}vw)`

function RetainedFilesView({ active }: { active: boolean }) {
  const [visited, setVisited] = useState(active)
  useEffect(() => {
    if (active) setVisited(true)
  }, [active])
  if (!active && !visited) return null
  return (
    <div className={active ? 'h-full w-full' : 'hidden'}>
      <FilesView active={active} />
    </div>
  )
}

export function App() {
  const { t, fmt } = useI18n()
  const initApp = useAppStore((s) => s.initApp)
  const initialized = useAppStore((s) => s.initialized)
  const settings = useAppStore((s) => s.settings)
  const activeRepoPath = settings.activeRepoPath
  const activeView = useAppStore((s) => s.activeView)
  const assistantOpen = useAppStore((s) => s.assistantOpen)
  const aiEnabled = useAppStore((s) => s.settings.ai?.enabled ?? false)
  const upsertCommandLog = useAppStore((s) => s.upsertCommandLog)
  const setTaskStatus = useAppStore((s) => s.setTaskStatus)
  const setUpdateState = useAppStore((s) => s.setUpdateState)
  const pushToast = useAppStore((s) => s.pushToast)
  const refreshActiveRepo = useAppStore((s) => s.refreshActiveRepo)
  const addRepository = useAppStore((s) => s.addRepository)
  const setCloneModalOpen = useAppStore((s) => s.setCloneModalOpen)
  const setInitModalOpen = useAppStore((s) => s.setInitModalOpen)
  const setSettingsModalOpen = useAppStore((s) => s.setSettingsModalOpen)
  const setOnboardingModalOpen = useAppStore((s) => s.setOnboardingModalOpen)
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const openReflog = useAppStore((s) => s.openReflog)
  const setLogDrawerOpen = useAppStore((s) => s.setLogDrawerOpen)
  const toggleBottomDrawer = useAppStore((s) => s.toggleBottomDrawer)
  const toggleSidebarCollapsed = useAppStore((s) => s.toggleSidebarCollapsed)
  const updateSettings = useAppStore((s) => s.updateSettings)

  const [railWidth, setRailWidth] = useState(228)
  const [draggingRail, setDraggingRail] = useState(false)
  const railDragRef = useRef<{ x: number; startW: number } | null>(null)
  const railElRef = useRef<HTMLElement>(null)

  const [sidebarWidth, setSidebarWidth] = useState(224)
  const [draggingSidebar, setDraggingSidebar] = useState(false)
  const dragStartRef = useRef<{ x: number; startW: number } | null>(null)
  const sidebarOuterRef = useRef<HTMLDivElement>(null)
  const sidebarInnerRef = useRef<HTMLDivElement>(null)
  const notifiedVersionRef = useRef<string | null>(null)
  const windowCloseConfirmPendingRef = useRef(false)

  const [assistantWidth, setAssistantWidth] = useState(360)
  const [draggingAssistant, setDraggingAssistant] = useState(false)
  const assistantElRef = useRef<HTMLDivElement>(null)
  const mainViewRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const saved = settings.panelSizes.rail
    if (saved && saved >= 180 && saved <= 340) {
      setRailWidth(saved)
    }
  }, [settings.panelSizes.rail])

  useEffect(() => {
    const saved = settings.panelSizes.sidebar
    if (saved && saved >= 185 && saved <= 320) {
      setSidebarWidth(saved)
    } else if (saved && saved > 320) {
      setSidebarWidth(320)
    }
  }, [settings.panelSizes.sidebar])

  useEffect(() => {
    const saved = settings.panelSizes.assistant
    if (saved && saved >= ASSISTANT_MIN_WIDTH && saved <= ASSISTANT_MAX_WIDTH) {
      setAssistantWidth(saved)
    }
  }, [settings.panelSizes.assistant])

  const startRailResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    railDragRef.current = { x: e.clientX, startW: railWidth }
    if (railElRef.current) railElRef.current.style.transition = 'none'
    setDraggingRail(true)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    let latestW = railWidth
    let rafId = 0

    const applyWidth = () => {
      rafId = 0
      if (railElRef.current) railElRef.current.style.width = `${latestW}px`
    }

    const onMove = (ev: PointerEvent) => {
      if (!railDragRef.current) return
      const next = Math.min(
        340,
        Math.max(180, railDragRef.current.startW + (ev.clientX - railDragRef.current.x))
      )
      latestW = Math.round(next)
      if (!rafId) rafId = requestAnimationFrame(applyWidth)
    }

    const onUp = () => {
      if (rafId) cancelAnimationFrame(rafId)
      applyWidth()
      if (railElRef.current) railElRef.current.style.transition = ''
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      setRailWidth(latestW)
      setDraggingRail(false)
      railDragRef.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      void updateSettings({
        panelSizes: {
          ...useAppStore.getState().settings.panelSizes,
          rail: latestW
        }
      })
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  const startSidebarResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    dragStartRef.current = { x: e.clientX, startW: sidebarWidth }
    if (sidebarOuterRef.current) sidebarOuterRef.current.style.transition = 'none'
    setDraggingSidebar(true)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    let latestW = sidebarWidth
    let rafId = 0

    const applyWidth = () => {
      rafId = 0
      if (sidebarOuterRef.current) sidebarOuterRef.current.style.width = `${latestW}px`
      if (sidebarInnerRef.current) sidebarInnerRef.current.style.width = `${latestW}px`
    }

    const onMove = (ev: PointerEvent) => {
      if (!dragStartRef.current) return
      const next = Math.min(
        320,
        Math.max(185, dragStartRef.current.startW + (ev.clientX - dragStartRef.current.x))
      )
      latestW = Math.round(next)
      if (!rafId) rafId = requestAnimationFrame(applyWidth)
    }

    const onUp = () => {
      if (rafId) cancelAnimationFrame(rafId)
      applyWidth()
      if (sidebarOuterRef.current) sidebarOuterRef.current.style.transition = ''
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      setSidebarWidth(latestW)
      setDraggingSidebar(false)
      dragStartRef.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      void updateSettings({
        panelSizes: {
          ...useAppStore.getState().settings.panelSizes,
          sidebar: latestW
        }
      })
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  // The panel sits on the right, so dragging left widens it
  const startAssistantResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const startX = e.clientX
    // Start from the rendered width, which may be smaller than the saved preference.
    const startW = assistantElRef.current?.getBoundingClientRect().width ?? assistantWidth
    // Past the main view's preferred width the flex layout would not let the panel grow anyway
    const mainW = mainViewRef.current?.getBoundingClientRect().width ?? MAIN_VIEW_PREFERRED_WIDTH
    const roomW = startW + Math.max(0, mainW - MAIN_VIEW_PREFERRED_WIDTH)
    const maxW = Math.max(
      ASSISTANT_MIN_WIDTH,
      Math.min(ASSISTANT_MAX_WIDTH, (window.innerWidth * ASSISTANT_MAX_VW) / 100, roomW)
    )
    setDraggingAssistant(true)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    let latestW = Math.max(ASSISTANT_MIN_WIDTH, Math.round(startW))
    let rafId = 0

    const applyWidth = () => {
      rafId = 0
      if (assistantElRef.current) assistantElRef.current.style.width = assistantWidthCss(latestW)
    }

    const onMove = (ev: PointerEvent) => {
      latestW = Math.round(
        Math.min(maxW, Math.max(ASSISTANT_MIN_WIDTH, startW - (ev.clientX - startX)))
      )
      if (!rafId) rafId = requestAnimationFrame(applyWidth)
    }

    const onUp = () => {
      if (rafId) cancelAnimationFrame(rafId)
      applyWidth()
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      setAssistantWidth(latestW)
      setDraggingAssistant(false)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      void updateSettings({
        panelSizes: {
          ...useAppStore.getState().settings.panelSizes,
          assistant: latestW
        }
      })
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  useEffect(() => {
    void initApp()

    const unsubLog = window.gitDesktop.onCommandLog((entry) => {
      upsertCommandLog(entry)
    })
    const unsubTask = window.gitDesktop.onTaskStatus((event) => {
      setTaskStatus(event.activeWriteTasks > 0 ? event : null)
    })
    const unsubRepo = window.gitDesktop.onRepoChanged((event) => {
      const currentRepo = useAppStore.getState().settings.activeRepoPath
      if (currentRepo && currentRepo.toLowerCase() === event.repoPath.toLowerCase()) {
        void refreshActiveRepo(event.scopes)
      }
    })

    let unsubUpdate: (() => void) | undefined
    if (typeof window.gitDesktop.updaterGetState === 'function') {
      const previous = useAppStore.getState().updateState
      void window.gitDesktop.updaterGetState().then((snapshot) => {
        if (useAppStore.getState().updateState === previous) setUpdateState(snapshot)
      })
    }
    if (typeof window.gitDesktop.onUpdateState === 'function') {
      unsubUpdate = window.gitDesktop.onUpdateState((snapshot) => {
        setUpdateState(snapshot)
        if (
          snapshot.status === 'available' &&
          snapshot.release?.version &&
          notifiedVersionRef.current !== snapshot.release.version
        ) {
          notifiedVersionRef.current = snapshot.release.version
          pushToast({
            kind: 'info',
            title: t.toast.updateAvailableTitle,
            detail: fmt(t.toast.updateAvailableDetail, { version: snapshot.release.tagName })
          })
        }
      })
    }

    let unsubCloseRequest: (() => void) | undefined
    if (typeof window.gitDesktop.onRequestWindowClose === 'function') {
      unsubCloseRequest = window.gitDesktop.onRequestWindowClose(() => {
        if (windowCloseConfirmPendingRef.current) return
        const currentRepo = useAppStore.getState().settings.activeRepoPath
        if (hasWorkspaceUnsavedChanges(currentRepo)) {
          windowCloseConfirmPendingRef.current = true
          confirmIfWorkspaceUnsaved(
            currentRepo,
            () => {
              windowCloseConfirmPendingRef.current = false
              void window.gitDesktop.confirmWindowClose()
            },
            {
              isWindowClose: true,
              onCancel: () => {
                windowCloseConfirmPendingRef.current = false
                void window.gitDesktop.cancelWindowClose()
              }
            }
          )
        } else {
          void window.gitDesktop.confirmWindowClose()
        }
      })
    }

    return () => {
      unsubLog()
      unsubTask()
      unsubRepo()
      unsubUpdate?.()
      unsubCloseRequest?.()
    }
  }, [initApp, upsertCommandLog, setTaskStatus, setUpdateState, pushToast, refreshActiveRepo, t, fmt])

  // Follow OS dark/light preference dynamically when theme === 'system'
  useEffect(() => {
    if (settings.theme !== 'system' || !window.matchMedia) return
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => applyAppearanceToDocument(useAppStore.getState().settings)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [settings.theme])

  // Optional background auto-fetch
  useEffect(() => {
    if (!activeRepoPath || settings.autoFetchMinutes <= 0) return
    const ms = settings.autoFetchMinutes * 60 * 1000
    const timer = setInterval(async () => {
      const state = useAppStore.getState()
      if (!state.settings.activeRepoPath) return
      if ((state.taskStatus?.activeWriteTasks ?? 0) > 0) return
      if ((state.refs?.remotes.length ?? 0) === 0) return
      const res = await window.gitDesktop.fetch(state.settings.activeRepoPath, undefined, {
        prune: false
      })
      if (res.ok) {
        await state.refreshActiveRepo(['status', 'refs', 'history'])
      }
    }, ms)
    return () => clearInterval(timer)
  }, [activeRepoPath, settings.autoFetchMinutes])

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey
      if (!mod) return
      const key = e.key.toLowerCase()
      if (e.shiftKey && key === 'a') {
        const state = useAppStore.getState()
        if (state.settings.ai?.enabled && state.settings.activeRepoPath) {
          e.preventDefault()
          state.setAssistantOpen(!state.assistantOpen)
        }
        return
      }
      if (key === 'k') {
        e.preventDefault()
        setCommandPaletteOpen(!useAppStore.getState().commandPaletteOpen)
      } else if (key === ',') {
        e.preventDefault()
        setSettingsModalOpen(!useAppStore.getState().settingsModalOpen)
      } else if (key === '1') {
        e.preventDefault()
        setActiveView('changes')
      } else if (key === '2') {
        e.preventDefault()
        setActiveView('history')
      } else if (key === '3') {
        e.preventDefault()
        void openReflog()
      } else if (key === '4') {
        e.preventDefault()
        setActiveView('files')
      } else if (key === 'j') {
        e.preventDefault()
        setLogDrawerOpen(!useAppStore.getState().logDrawerOpen)
      } else if (key === '`' || e.code === 'Backquote') {
        e.preventDefault()
        toggleBottomDrawer('terminal')
      } else if (key === 'b') {
        e.preventDefault()
        void toggleSidebarCollapsed()
      } else if (key === '=' || key === '+') {
        e.preventDefault()
        const cur = useAppStore.getState().settings.zoomFactor ?? 1
        const next = Math.min(1.3, Math.round((cur + 0.05) * 100) / 100)
        void updateSettings({ zoomFactor: next })
      } else if (key === '-') {
        e.preventDefault()
        const cur = useAppStore.getState().settings.zoomFactor ?? 1
        const next = Math.max(0.8, Math.round((cur - 0.05) * 100) / 100)
        void updateSettings({ zoomFactor: next })
      } else if (key === '0') {
        e.preventDefault()
        void updateSettings({ zoomFactor: 1 })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    setCommandPaletteOpen,
    setSettingsModalOpen,
    setActiveView,
    openReflog,
    setLogDrawerOpen,
    toggleBottomDrawer,
    toggleSidebarCollapsed,
    updateSettings
  ])

  // All hooks stay above the `!initialized` early return below (Rules of Hooks).
  const protectedBranches = useProtectedBranches(activeRepoPath)
  const isIslands = settings.layoutMode === 'islands'
  const assistantGap = isIslands ? '0.5rem' : '0px'
  const railCollapsed = Boolean(settings.railCollapsed)
  const sidebarCollapsed = Boolean(settings.sidebarCollapsed)
  const useRepoTabs = settings.repoNavPosition === 'tabs'
  const assistantVisible = assistantOpen && aiEnabled
  const [assistantMounted, setAssistantMounted] = useState(assistantVisible)
  const [assistantExpanded, setAssistantExpanded] = useState(assistantVisible)
  const [assistantLockedWidth, setAssistantLockedWidth] = useState<number | null>(null)
  const assistantMountedRef = useRef(assistantMounted)
  assistantMountedRef.current = assistantMounted
  const assistantLayoutRef = useRef({ assistantWidth, isIslands })
  assistantLayoutRef.current = { assistantWidth, isIslands }

  useEffect(() => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let timer: ReturnType<typeof setTimeout> | undefined

    if (assistantVisible) {
      const { assistantWidth: curWidth, isIslands: curIslands } = assistantLayoutRef.current
      const gapPx = curIslands ? 8 : 0
      const workspaceW =
        mainViewRef.current?.parentElement?.getBoundingClientRect().width ?? window.innerWidth
      const preferredW = Math.max(
        ASSISTANT_MIN_WIDTH,
        Math.min(curWidth, Math.floor((window.innerWidth * ASSISTANT_MAX_VW) / 100))
      )
      const maxAllowedW = Math.min(
        Math.max(0, workspaceW - gapPx),
        Math.max(ASSISTANT_MIN_WIDTH, workspaceW - gapPx - MAIN_VIEW_PREFERRED_WIDTH)
      )
      const targetPx = Math.max(ASSISTANT_MIN_WIDTH, Math.round(Math.min(preferredW, maxAllowedW)))

      if (!reducedMotion) {
        setAssistantLockedWidth(targetPx)
      }

      if (!assistantMountedRef.current) {
        setAssistantMounted(true)
      } else {
        setAssistantExpanded(true)
      }

      if (!reducedMotion) {
        timer = setTimeout(() => {
          setAssistantLockedWidth(null)
        }, 280)
      }
    } else if (assistantMountedRef.current) {
      if (
        document.activeElement instanceof HTMLElement &&
        assistantElRef.current?.contains(document.activeElement)
      ) {
        document.activeElement.blur()
      }
      const curW = Math.round(assistantElRef.current?.getBoundingClientRect().width ?? 0)
      if (!reducedMotion && curW > 0) {
        setAssistantLockedWidth(curW)
      }
      if (reducedMotion) {
        setAssistantExpanded(false)
        setAssistantMounted(false)
        setAssistantLockedWidth(null)
      } else {
        setAssistantExpanded(false)
        timer = setTimeout(() => {
          setAssistantMounted(false)
          setAssistantLockedWidth(null)
        }, 250)
      }
    }

    return () => {
      if (timer) clearTimeout(timer)
    }
  }, [assistantVisible])

  // Start the expand transition only after the collapsed shell has committed to the DOM and laid out.
  useLayoutEffect(() => {
    if (!assistantVisible || !assistantMounted || assistantExpanded) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setAssistantExpanded(true)
      return
    }
    const shell = assistantElRef.current
    if (shell) void shell.offsetWidth
    const raf = requestAnimationFrame(() => {
      setAssistantExpanded(true)
    })
    return () => cancelAnimationFrame(raf)
  }, [assistantVisible, assistantMounted, assistantExpanded])
  const expandedRail = !useRepoTabs && !railCollapsed
  const expandedNavCount = Number(expandedRail) + Number(!sidebarCollapsed)
  let navigationMaxWidth: string | undefined
  if (activeRepoPath && expandedNavCount > 0) {
    const collapsedRailWidth = !useRepoTabs && railCollapsed ? RAIL_COLLAPSED_WIDTH : 0
    const reservedWidth =
      MAIN_VIEW_PREFERRED_WIDTH + collapsedRailWidth + (assistantVisible ? ASSISTANT_MIN_WIDTH : 0)
    const gaps = isIslands ? '2.5rem' : '1px'
    navigationMaxWidth = `max(120px, calc((100vw - ${reservedWidth}px - ${gaps}) / ${expandedNavCount}))`
  }

  // Track user-initiated switches between left rail and top tabs (skip initial settings hydration).
  const [prevUseRepoTabs, setPrevUseRepoTabs] = useState<boolean | null>(null)
  const [animateNavEnter, setAnimateNavEnter] = useState(false)
  if (initialized && prevUseRepoTabs !== useRepoTabs) {
    setPrevUseRepoTabs(useRepoTabs)
    setAnimateNavEnter(prevUseRepoTabs !== null)
  }

  if (!initialized) {
    return <div className="h-full w-full bg-bg-app" />
  }

  return (
    <TooltipPrimitive.Provider delayDuration={300}>
      <div
        className={cn(
          'flex h-full w-full flex-col overflow-hidden text-fg-primary',
          isIslands ? 'bg-canvas' : 'bg-bg-app'
        )}
      >
        {/* Top single-line modern toolbar */}
        <TopToolbar protectedBranches={protectedBranches} />

        {/* Optional browser-style repository tabs (replaces the left rail) */}
        {useRepoTabs && <RepoTabs animateEnter={animateNavEnter} />}

        {/* Middle main workspace area */}
        <div className={cn('flex flex-1 min-h-0', isIslands && 'px-2 pb-2')}>
          {!useRepoTabs && (
            <>
              {/* Zone 1: Resizable & collapsible multi-repo rail */}
              <RepoRail
                ref={railElRef}
                expandedWidth={railWidth}
                maxExpandedWidth={navigationMaxWidth}
                dragging={draggingRail}
                animateEnter={animateNavEnter}
              />

              {/* Resize handle / Islands gap between RepoRail and right workspace */}
              <div
                role={railCollapsed ? undefined : 'separator'}
                aria-orientation={railCollapsed ? undefined : 'vertical'}
                onPointerDown={railCollapsed ? undefined : startRailResize}
                className={cn(
                  'group relative z-20 shrink-0 select-none',
                  isIslands
                    ? railCollapsed
                      ? 'w-2 bg-transparent'
                      : 'w-2 cursor-col-resize bg-transparent'
                    : railCollapsed
                      ? 'w-0'
                      : 'w-0 cursor-col-resize before:absolute before:inset-y-0 before:-left-[4px] before:-right-[3px] before:content-[""]'
                )}
              >
                {!railCollapsed && (
                  <span
                    className={cn(
                      'pointer-events-none absolute inset-y-0 left-1/2 my-auto -translate-x-1/2 rounded-full transition-colors duration-150',
                      isIslands ? 'h-9 w-[2px]' : 'h-full w-[2px]',
                      draggingRail ? 'bg-accent' : 'bg-transparent group-hover:bg-accent'
                    )}
                  />
                )}
              </div>
            </>
          )}

          {/* Zone 2 & 3: Resizable sidebar + active content view */}
          {!activeRepoPath ? (
            <main
              className={cn(
                'flex flex-1 flex-col items-center justify-center bg-bg-app px-8 text-center',
                isIslands && 'island-card'
              )}
            >
              <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border border-border-default bg-bg-surface text-accent shadow-sm">
                <ClearGitMark className="h-8 w-8" />
              </div>
              <div className="mb-2 text-sm font-semibold tracking-[-0.025em] text-accent">
                {t.app.name}
              </div>
              <h1 className="text-base font-semibold text-fg-primary">{t.app.welcomeTitle}</h1>
              <p className="mt-2 max-w-[400px] text-xs text-fg-muted leading-relaxed">
                {t.app.welcomeDesc}
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                <Button variant="primary" size="md" onClick={() => void addRepository()}>
                  <Plus className="h-4 w-4" />
                  {t.app.addRepo}
                </Button>
                <Button size="md" onClick={() => setCloneModalOpen(true)}>
                  <Download className="h-4 w-4" />
                  {t.app.cloneRepo}
                </Button>
                <Button size="md" onClick={() => setInitModalOpen(true)}>
                  <FolderPlus className="h-4 w-4" />
                  {t.app.initRepo}
                </Button>
              </div>
              <button
                type="button"
                onClick={() => setOnboardingModalOpen(true)}
                className="mt-4 inline-flex items-center gap-1.5 text-xs text-fg-muted hover:text-accent transition-colors"
              >
                <Compass className="h-3.5 w-3.5" />
                <span>{t.onboarding.openGuideBtn}</span>
              </button>
            </main>
          ) : (
            <div className="flex flex-1 min-w-0 h-full">
              {/* Smoothly animated collapsible & resizable RepoSidebar */}
              <div
                ref={sidebarOuterRef}
                style={{ width: sidebarCollapsed ? 0 : sidebarWidth, maxWidth: navigationMaxWidth }}
                className={cn(
                  'h-full shrink-0 overflow-x-clip overflow-y-visible',
                  !draggingSidebar && 'ui-assistant-shell'
                )}
              >
                <div
                  ref={sidebarInnerRef}
                  aria-hidden={sidebarCollapsed}
                  style={{ width: sidebarWidth, maxWidth: navigationMaxWidth }}
                  className={cn('h-full', sidebarCollapsed && 'pointer-events-none')}
                >
                  <RepoSidebar protectedBranches={protectedBranches} />
                </div>
              </div>

              {/* Resize handle between RepoSidebar and main workspace */}
              <div
                role="separator"
                aria-orientation="vertical"
                onPointerDown={sidebarCollapsed ? undefined : startSidebarResize}
                className={cn(
                  'group relative z-20 shrink-0 select-none',
                  !draggingSidebar &&
                    'transition-[width,opacity] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
                  sidebarCollapsed
                    ? 'w-0 opacity-0 pointer-events-none'
                    : isIslands
                      ? 'w-2 cursor-col-resize bg-transparent'
                      : 'w-[1px] cursor-col-resize bg-border-subtle hover:bg-accent before:absolute before:inset-y-0 before:-left-[3px] before:-right-[3px] before:content-[""]'
                )}
              >
                {isIslands && !sidebarCollapsed && (
                  <span
                    className={cn(
                      'pointer-events-none absolute inset-y-0 left-1/2 my-auto h-9 w-[2px] -translate-x-1/2 rounded-full transition-colors duration-150',
                      draggingSidebar ? 'bg-accent' : 'bg-transparent group-hover:bg-accent'
                    )}
                  />
                )}
              </div>

              <div className="flex min-w-0 flex-1">
                {/* Main workspace view */}
                <div ref={mainViewRef} className="h-full min-w-0 flex-1">
                  <RetainedFilesView key={activeRepoPath} active={activeView === 'files'} />
                  {activeView !== 'files' && (
                    <div key={activeView} className="h-full w-full">
                      {activeView === 'changes' ? (
                        <ChangesView />
                      ) : activeView === 'history' ? (
                        <HistoryView />
                      ) : activeView === 'stash' ? (
                        <StashView />
                      ) : activeView === 'reflog' ? (
                        <ReflogView />
                      ) : activeView === 'prs' ? (
                        <ForgeView kind="pr" />
                      ) : activeView === 'issues' ? (
                        <ForgeView kind="issue" />
                      ) : activeView === 'ci' ? (
                        <CiView />
                      ) : (
                        <FileHistoryView />
                      )}
                    </div>
                  )}
                </div>

                {/* Zone 3b: AI assistant side panel */}
                {assistantMounted && (
                  <>
                    {/* Resize handle / Islands gap between main workspace and the assistant */}
                    <div
                      role="separator"
                      aria-orientation="vertical"
                      onPointerDown={assistantExpanded ? startAssistantResize : undefined}
                      style={{ width: assistantExpanded ? assistantGap : '0px' }}
                      className={cn(
                        'group relative z-20 shrink-0 select-none',
                        !draggingAssistant && 'ui-assistant-handle',
                        assistantExpanded
                          ? cn(
                              'cursor-col-resize opacity-100',
                              isIslands
                                ? 'bg-transparent'
                                : 'before:absolute before:inset-y-0 before:-left-[3px] before:-right-[4px] before:content-[""]'
                            )
                          : 'pointer-events-none opacity-0'
                      )}
                    >
                      {assistantExpanded && (
                        <span
                          className={cn(
                            'pointer-events-none absolute inset-y-0 left-1/2 my-auto -translate-x-1/2 rounded-full transition-colors duration-150',
                            isIslands ? 'h-9 w-[2px]' : 'h-full w-[2px]',
                            draggingAssistant ? 'bg-accent' : 'bg-transparent group-hover:bg-accent'
                          )}
                        />
                      )}
                    </div>
                    <div
                      ref={assistantElRef}
                      aria-hidden={!assistantExpanded}
                      className={cn(
                        'h-full shrink-0 overflow-x-clip overflow-y-visible',
                        !draggingAssistant && 'ui-assistant-shell'
                      )}
                      style={{
                        width: assistantExpanded
                          ? assistantLockedWidth
                            ? `${assistantLockedWidth}px`
                            : assistantWidthCss(assistantWidth)
                          : '0px',
                        maxWidth: `min(
                          calc(100% - ${assistantGap}),
                          max(${ASSISTANT_MIN_WIDTH}px, calc(100% - ${assistantGap} - ${MAIN_VIEW_PREFERRED_WIDTH}px))
                        )`
                      }}
                    >
                      <div
                        style={{
                          width: assistantLockedWidth ? `${assistantLockedWidth}px` : '100%'
                        }}
                        className={cn('h-full', !assistantExpanded && 'pointer-events-none')}
                      >
                        <AssistantPanel />
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Zone 4: Bottom status bar & collapsible command log drawer */}
        <StatusBarAndLogDrawer />

        {/* Global modals, command palette, tooltips & toast notifications */}
        <AppModals />
        <AcpPermissionDialog />
        <ToastContainer />
        <GlobalTooltip />
        <GlassAdaptiveContrast />
      </div>
    </TooltipPrimitive.Provider>
  )
}
