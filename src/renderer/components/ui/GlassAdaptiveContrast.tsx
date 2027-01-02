import { useEffect } from 'react'
import type { BackdropLumaGrid } from '@shared/ipc'
import { waitForActiveThemeTransition } from '@renderer/utils/appearance'

const POPUP_SURFACE_SELECTOR =
  '.ui-popover-anim, .ui-context-anim, .ui-dialog-anim, .ui-tooltip-anim, .ui-toast-anim'

const CAPTURE_TIMEOUT_MS = 120
const BACKDROP_RESAMPLE_DEBOUNCE_MS = 100
const GRID_CELL_SIZE_PX = 10
const OPAQUE_ALPHA_THRESHOLD = 0.92

// Hysteresis thresholds to prevent flip jitter when adjusting glass settings
const LIGHT_THEME_TO_DARK_LUMA = 0.52
const LIGHT_THEME_TO_DEFAULT_LUMA = 0.57
const DARK_THEME_TO_LIGHT_LUMA = 0.5
const DARK_THEME_TO_DEFAULT_LUMA = 0.45

interface TrackedSurface {
  medianBgLuma: number | null
  cancelled: boolean
  sampling: boolean
  runId: number
  timer: ReturnType<typeof setTimeout> | null
}

function getBackdropKey(): string {
  const root = document.documentElement
  const style = root.style
  return [
    root.getAttribute('data-theme') ?? '',
    style.getPropertyValue('--bg-app'),
    style.getPropertyValue('--bg-canvas'),
    style.getPropertyValue('--bg-sidebar'),
    style.getPropertyValue('--bg-elevated')
  ].join('|')
}

function isMediaReduced(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return (
    window.matchMedia('(prefers-reduced-transparency: reduce)').matches ||
    window.matchMedia('(prefers-contrast: more)').matches
  )
}

function isAdaptiveGlassActive(): boolean {
  return (
    document.documentElement.hasAttribute('data-glass') &&
    !isMediaReduced() &&
    typeof window.gitDesktop?.sampleBackdropLuma === 'function'
  )
}

function parseColorChannel(raw: string, isSrgbUnit: boolean): number | null {
  const trimmed = raw.trim()
  if (trimmed.endsWith('%')) {
    const pct = Number.parseFloat(trimmed.slice(0, -1))
    return Number.isFinite(pct) ? Math.min(255, Math.max(0, (pct / 100) * 255)) : null
  }
  const num = Number.parseFloat(trimmed)
  if (!Number.isFinite(num)) return null
  return Math.min(255, Math.max(0, isSrgbUnit ? num * 255 : num))
}

function parseAlphaChannel(raw: string | undefined): number {
  if (!raw) return 1
  const trimmed = raw.trim()
  if (trimmed.endsWith('%')) {
    const pct = Number.parseFloat(trimmed.slice(0, -1))
    return Number.isFinite(pct) ? Math.min(1, Math.max(0, pct / 100)) : 1
  }
  const num = Number.parseFloat(trimmed)
  return Number.isFinite(num) ? Math.min(1, Math.max(0, num)) : 1
}

function parseCssColorToRgba(
  raw: string
): { r: number; g: number; b: number; a: number } | null {
  const s = raw.trim().toLowerCase()
  if (!s) return null
  if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 }

  // Modern color(srgb r g b / a) returned by color-mix()
  const srgbMatch = s.match(
    /^color\(\s*srgb\s+([^\s/]+)\s+([^\s/]+)\s+([^\s/]+)(?:\s*\/\s*([^)]+))?\s*\)$/
  )
  if (srgbMatch) {
    const r = parseColorChannel(srgbMatch[1], true)
    const g = parseColorChannel(srgbMatch[2], true)
    const b = parseColorChannel(srgbMatch[3], true)
    if (r === null || g === null || b === null) return null
    return { r, g, b, a: parseAlphaChannel(srgbMatch[4]) }
  }

  // Standard rgb()/rgba() with either comma or space/slash syntax
  const rgbMatch = s.match(/^rgba?\(([^)]+)\)$/)
  if (rgbMatch) {
    const body = rgbMatch[1].trim()
    let channels: string[]
    let alphaPart: string | undefined
    if (body.includes('/')) {
      const [colorSide, aSide] = body.split('/')
      channels = colorSide.trim().split(/[\s,]+/)
      alphaPart = aSide
    } else {
      const parts = body.split(/[\s,]+/).filter(Boolean)
      channels = parts.slice(0, 3)
      alphaPart = parts[3]
    }
    if (channels.length < 3) return null
    const r = parseColorChannel(channels[0], false)
    const g = parseColorChannel(channels[1], false)
    const b = parseColorChannel(channels[2], false)
    if (r === null || g === null || b === null) return null
    return { r, g, b, a: parseAlphaChannel(alphaPart) }
  }

  return null
}

function readSurfaceTint(surface: HTMLElement): { luma: number; alpha: number } {
  const isLight = document.documentElement.getAttribute('data-theme') === 'light'
  const fallback = isLight ? { luma: 0.99, alpha: 0.5 } : { luma: 0.13, alpha: 0.5 }
  const parsed = parseCssColorToRgba(window.getComputedStyle(surface).backgroundColor)
  if (!parsed) return fallback
  const luma = (0.2126 * parsed.r + 0.7152 * parsed.g + 0.0722 * parsed.b) / 255
  return { luma, alpha: parsed.a }
}

/** Computes the median luminance (0..1) via a 256-bucket histogram so small gaps do not skew the whole popup. */
function computeMedianLuma(luma: Uint8Array): number | null {
  if (luma.length === 0) return null
  const hist = new Uint32Array(256)
  for (let i = 0; i < luma.length; i += 1) {
    hist[luma[i]] += 1
  }
  const target = Math.floor(luma.length / 2)
  let acc = 0
  for (let bucket = 0; bucket < 256; bucket += 1) {
    acc += hist[bucket]
    if (acc >= target) return bucket / 255
  }
  return 1
}

function applySurfaceTone(surface: HTMLElement, medianBgLuma: number): void {
  if (!isAdaptiveGlassActive()) {
    surface.removeAttribute('data-glass-tone')
    return
  }

  const { luma: tintLuma, alpha: tintAlpha } = readSurfaceTint(surface)
  if (tintAlpha >= OPAQUE_ALPHA_THRESHOLD) {
    surface.removeAttribute('data-glass-tone')
    return
  }

  const theme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark'
  const surfaceLuma = tintAlpha * tintLuma + (1 - tintAlpha) * medianBgLuma
  const currentTone = surface.getAttribute('data-glass-tone')
  let nextTone: 'dark' | 'light' | null = null

  if (theme === 'light') {
    if (currentTone === 'dark') {
      nextTone = surfaceLuma > LIGHT_THEME_TO_DEFAULT_LUMA ? null : 'dark'
    } else {
      nextTone = surfaceLuma < LIGHT_THEME_TO_DARK_LUMA ? 'dark' : null
    }
  } else {
    if (currentTone === 'light') {
      nextTone = surfaceLuma < DARK_THEME_TO_DEFAULT_LUMA ? null : 'light'
    } else {
      nextTone = surfaceLuma > DARK_THEME_TO_LIGHT_LUMA ? 'light' : null
    }
  }

  if (nextTone === null) {
    if (currentTone !== null) surface.removeAttribute('data-glass-tone')
  } else if (currentTone !== nextTone) {
    surface.setAttribute('data-glass-tone', nextTone)
  }
}

function isRectVisibleInViewport(rect: DOMRect): boolean {
  return (
    rect.width >= 4 &&
    rect.height >= 4 &&
    rect.right > 0 &&
    rect.bottom > 0 &&
    rect.left < window.innerWidth &&
    rect.top < window.innerHeight
  )
}

function waitForSettledRect(
  surface: HTMLElement,
  state: TrackedSurface,
  runId: number,
  maxFrames = 3
): Promise<DOMRect | null> {
  return new Promise((resolve) => {
    let attempts = 0
    const step = () => {
      if (state.cancelled || state.runId !== runId || !surface.isConnected) {
        resolve(null)
        return
      }
      const rect = surface.getBoundingClientRect()
      if (isRectVisibleInViewport(rect)) {
        resolve(rect)
        return
      }
      attempts += 1
      if (attempts >= maxFrames) {
        resolve(null)
        return
      }
      requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  })
}

async function sampleWithTimeout(rect: DOMRect): Promise<BackdropLumaGrid | null> {
  let timer: ReturnType<typeof setTimeout> | null = null
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), CAPTURE_TIMEOUT_MS)
  })
  try {
    return await Promise.race([
      window.gitDesktop.sampleBackdropLuma({
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
        cellSize: GRID_CELL_SIZE_PX
      }),
      timeout
    ])
  } catch {
    return null
  } finally {
    if (timer !== null) clearTimeout(timer)
  }
}

/**
 * Samples the real backdrop pixels behind newly mounted frosted/liquid-glass
 * popups via the main process and uniformly flips foreground tokens on the popup
 * surface based on the median backdrop luminance, preserving original glass settings.
 */
export function GlassAdaptiveContrast() {
  useEffect(() => {
    const tracked = new Map<HTMLElement, TrackedSurface>()

    let lastTheme = document.documentElement.getAttribute('data-theme')
    let lastBackdropKey = getBackdropKey()

    const cleanupSurface = (surface: HTMLElement, clearTone: boolean) => {
      const state = tracked.get(surface)
      if (!state) return
      state.cancelled = true
      state.sampling = false
      if (state.timer !== null) {
        clearTimeout(state.timer)
        state.timer = null
      }
      surface.removeAttribute('data-glass-sampling')
      if (clearTone) surface.removeAttribute('data-glass-tone')
      tracked.delete(surface)
    }

    const cleanupAll = (clearTone: boolean) => {
      for (const surface of Array.from(tracked.keys())) {
        cleanupSurface(surface, clearTone)
      }
    }

    const scheduleSample = (
      surface: HTMLElement,
      state: TrackedSurface,
      options: { initialMount: boolean; delayMs?: number }
    ) => {
      if (state.timer !== null) {
        clearTimeout(state.timer)
        state.timer = null
      }
      const runId = ++state.runId
      state.sampling = true

      const execute = async () => {
        try {
          if (!options.initialMount) {
            await waitForActiveThemeTransition()
            if (
              state.cancelled ||
              state.runId !== runId ||
              !surface.isConnected ||
              !isAdaptiveGlassActive()
            ) {
              return
            }
          }

          const { alpha } = readSurfaceTint(surface)
          if (alpha >= OPAQUE_ALPHA_THRESHOLD) {
            surface.removeAttribute('data-glass-tone')
            return
          }

          if (!options.initialMount) {
            surface.setAttribute('data-glass-sampling', 'resample')
          }

          const rect = await waitForSettledRect(surface, state, runId)
          if (!rect || state.cancelled || state.runId !== runId || !surface.isConnected) return

          const grid = await sampleWithTimeout(rect)
          if (!grid || state.cancelled || state.runId !== runId || !surface.isConnected) return

          const median = computeMedianLuma(grid.luma)
          if (median === null) return

          state.medianBgLuma = median
          applySurfaceTone(surface, median)
        } finally {
          if (state.runId === runId) {
            state.sampling = false
            surface.removeAttribute('data-glass-sampling')
          }
        }
      }

      if (options.initialMount) {
        surface.setAttribute('data-glass-sampling', '1')
      }

      if (options.delayMs && options.delayMs > 0) {
        state.timer = setTimeout(() => {
          state.timer = null
          if (
            state.cancelled ||
            state.runId !== runId ||
            !surface.isConnected ||
            !isAdaptiveGlassActive()
          ) {
            if (state.runId === runId) state.sampling = false
            return
          }
          void execute()
        }, options.delayMs)
      } else {
        void execute()
      }
    }

    const trackSurface = (surface: HTMLElement, initialMount: boolean) => {
      if (!isAdaptiveGlassActive()) return
      if (tracked.has(surface)) return
      if (surface.getAttribute('data-glass-adaptive') === 'off') return
      if (surface.getAttribute('data-state') === 'closed') return

      const state: TrackedSurface = {
        medianBgLuma: null,
        cancelled: false,
        sampling: false,
        runId: 0,
        timer: null
      }
      tracked.set(surface, state)
      scheduleSample(surface, state, { initialMount })
    }

    const collectMatchingSurfaces = (node: Node): HTMLElement[] => {
      if (!(node instanceof HTMLElement)) return []
      const matches: HTMLElement[] = []
      if (node.matches(POPUP_SURFACE_SELECTOR)) matches.push(node)
      const nested = node.querySelectorAll<HTMLElement>(POPUP_SURFACE_SELECTOR)
      for (const el of nested) matches.push(el)
      return matches
    }

    const domObserver = new MutationObserver((mutations) => {
      const active = isAdaptiveGlassActive()
      for (const mutation of mutations) {
        if (mutation.removedNodes.length > 0) {
          for (const node of mutation.removedNodes) {
            for (const surface of collectMatchingSurfaces(node)) {
              cleanupSurface(surface, false)
            }
          }
        }
        if (active && mutation.addedNodes.length > 0) {
          for (const node of mutation.addedNodes) {
            for (const surface of collectMatchingSurfaces(node)) {
              trackSurface(surface, true)
            }
          }
        }
      }
    })

    domObserver.observe(document.body, { childList: true, subtree: true })

    const rootObserver = new MutationObserver(() => {
      const nextTheme = document.documentElement.getAttribute('data-theme')
      const nextBackdropKey = getBackdropKey()
      const themeChanged = nextTheme !== lastTheme
      const backdropChanged = themeChanged || nextBackdropKey !== lastBackdropKey
      lastTheme = nextTheme
      lastBackdropKey = nextBackdropKey

      if (!isAdaptiveGlassActive()) {
        cleanupAll(true)
        return
      }

      for (const [surface, state] of tracked) {
        if (!surface.isConnected) {
          cleanupSurface(surface, false)
          continue
        }
        if (surface.getAttribute('data-state') === 'closed') continue

        if (backdropChanged) {
          state.medianBgLuma = null
          // Drop stale polarity immediately on theme switch so the view transition snapshot is clean.
          if (themeChanged) {
            surface.removeAttribute('data-glass-tone')
          }
          scheduleSample(surface, state, {
            initialMount: false,
            delayMs: themeChanged ? 0 : BACKDROP_RESAMPLE_DEBOUNCE_MS
          })
        } else if (state.medianBgLuma !== null) {
          applySurfaceTone(surface, state.medianBgLuma)
        } else if (!state.sampling && readSurfaceTint(surface).alpha < OPAQUE_ALPHA_THRESHOLD) {
          scheduleSample(surface, state, { initialMount: false })
        }
      }

      // Re-track any popups that were already open when glass was turned on.
      const connectedSurfaces = document.body.querySelectorAll<HTMLElement>(POPUP_SURFACE_SELECTOR)
      for (const surface of connectedSurfaces) {
        if (!tracked.has(surface)) {
          trackSurface(surface, false)
        }
      }
    })

    rootObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-glass', 'data-theme', 'style']
    })

    return () => {
      domObserver.disconnect()
      rootObserver.disconnect()
      cleanupAll(true)
    }
  }, [])

  return null
}
