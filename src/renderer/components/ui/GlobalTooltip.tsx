import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@renderer/utils/cn'

interface ActiveTooltip {
  host: HTMLElement
  text: string
  x: number
  y: number
}

interface TooltipTarget {
  host: HTMLElement
  title?: string
  text: string
  kind: 'control' | 'content'
}

const CONTROL_DELAY_MS = 350
const CONTENT_DELAY_MS = 550
const WARM_DELAY_MS = 80
const WARM_WINDOW_MS = 450
const MOVE_THRESHOLD_PX = 4
const MAX_TOOLTIP_CHARS = 900
const VIEWPORT_PAD = 10
const ANCHOR_MAX_HEIGHT = 44
const ANCHOR_GAP = 6
const POINTER_OFFSET_Y = 16

function isTextTruncated(element: HTMLElement): boolean {
  const style = window.getComputedStyle(element)
  const clipsHorizontally = style.overflowX === 'hidden' || style.overflowX === 'clip'
  return (
    (style.textOverflow === 'ellipsis' &&
      clipsHorizontally &&
      element.scrollWidth > element.clientWidth + 1) ||
    (Number.parseInt(style.webkitLineClamp, 10) > 0 && element.scrollHeight > element.clientHeight + 2)
  )
}

function normalizeText(text: string): string {
  return text.trim().replace(/\s+/g, ' ')
}

function clampText(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.length <= MAX_TOOLTIP_CHARS) return trimmed
  return `${trimmed.slice(0, MAX_TOOLTIP_CHARS).trimEnd()}...`
}

/**
 * Global custom themed tooltip that seamlessly replaces ugly native OS `title` tooltips
 * with zero per-row React overhead across virtualized lists.
 */
export function GlobalTooltip() {
  const [active, setActive] = useState<ActiveTooltip | null>(null)
  const [coords, setCoords] = useState<{ left: number; top: number; ready: boolean }>({
    left: 0,
    top: 0,
    ready: false
  })
  const tipRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let hovered: TooltipTarget | null = null
    let pointer = { x: 0, y: 0 }
    let timerOrigin = pointer
    let timer: number | null = null
    let controlVisible = false
    let lastControlClosedAt = -Infinity

    const clearTimer = () => {
      if (timer !== null) {
        window.clearTimeout(timer)
        timer = null
      }
    }

    const restoreElement = (el: HTMLElement | null) => {
      if (!el) return
      const orig = el.dataset.origTitle
      if (orig !== undefined) {
        if (el.getAttribute('title') === '') {
          el.setAttribute('title', orig)
        }
        delete el.dataset.origTitle
      }
    }

    const hideTooltip = () => {
      clearTimer()
      if (controlVisible) lastControlClosedAt = performance.now()
      controlVisible = false
      setActive(null)
    }

    const hideNow = () => {
      hideTooltip()
      restoreElement(hovered?.host ?? null)
      hovered = null
    }

    const findTooltipTarget = (target: EventTarget | null): TooltipTarget | null => {
      let start = target instanceof Element ? target : null
      while (start && !(start instanceof HTMLElement)) start = start.parentElement
      if (!start) return null

      const editor = start.closest(
        'input, textarea, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]'
      )
      const allowTruncation = !editor && !start.closest('.xterm, .code-diff-text, pre')
      let node: HTMLElement | null = start
      while (node && node !== document.body) {
        const value = node.getAttribute('title')
        if (value !== null) {
          const title = (value || node.dataset.origTitle)?.trim()
          if (title) {
            const explicitKind = node.dataset.tooltipKind
            const hasExplicitKind = explicitKind === 'control' || explicitKind === 'content'
            const defaultKind = node.matches('button, [role="button"], a[href]') ? 'control' : 'content'
            const kind = hasExplicitKind ? explicitKind : defaultKind
            if (
              editor &&
              (node !== editor || !hasExplicitKind || editor.hasAttribute('placeholder'))
            ) {
              return { host: node, title, text: '', kind }
            }
            // A visible action label can be accompanied by a badge or count.
            const label = node.querySelector<HTMLElement>('[data-tooltip-label]')
            if (
              label &&
              !node.matches(':disabled, [aria-disabled="true"]') &&
              label.getClientRects().length &&
              !isTextTruncated(label)
            ) {
              return { host: node, title, text: '', kind }
            }
            if (normalizeText(title) !== normalizeText(node.innerText ?? '')) {
              return { host: node, title, text: title, kind }
            }
            let child: HTMLElement | null = start
            while (allowTruncation && child) {
              if (isTextTruncated(child)) return { host: node, title, text: title, kind: 'content' }
              if (child === node) break
              child = child.parentElement
            }
            // Capture redundant titles so Chromium doesn't show a native tooltip.
            return { host: node, title, text: '', kind }
          }
          break
        }
        node = node.parentElement
      }

      if (!allowTruncation) return null
      node = start
      for (let depth = 0; node && node !== document.body && depth < 5; depth += 1) {
        if (node.tagName !== 'SELECT' && isTextTruncated(node)) {
          const fullText = (node.dataset.tooltipTruncated ?? node.textContent ?? '').trim()
          if (fullText.length > 1) {
            return { host: node, text: fullText, kind: 'content' }
          }
        }
        node = node.parentElement
      }

      return null
    }

    const scheduleTooltip = () => {
      clearTimer()
      if (!hovered?.text) return
      const { host, kind } = hovered
      const isWarm = performance.now() - lastControlClosedAt < WARM_WINDOW_MS
      const delay = kind === 'content' ? CONTENT_DELAY_MS : isWarm ? WARM_DELAY_MS : CONTROL_DELAY_MS
      timerOrigin = pointer

      timer = window.setTimeout(() => {
        timer = null
        if (!host.isConnected || !host.getClientRects().length) return
        const current = findTooltipTarget(document.elementFromPoint(pointer.x, pointer.y))
        if (current?.host !== host || current.kind !== kind || !current.text) return
        controlVisible = kind === 'control'
        setCoords((c) => ({ ...c, ready: false }))
        setActive({ host, text: clampText(current.text), ...pointer })
      }, delay)
    }

    const onPointerOver = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return
      pointer = { x: e.clientX, y: e.clientY }
      const found = findTooltipTarget(e.target)
      if (!found) {
        if (hovered) hideNow()
        return
      }
      const { host, text, title, kind } = found
      if (host === hovered?.host && text === hovered.text && kind === hovered.kind) return

      hideNow()
      hovered = found

      const originalTitle = host.getAttribute('title')
      if (title && originalTitle) {
        host.dataset.origTitle = originalTitle
        host.setAttribute('title', '')
      }

      scheduleTooltip()
    }

    const onPointerMove = (e: PointerEvent) => {
      if (timer === null || e.pointerType === 'touch') return
      pointer = { x: e.clientX, y: e.clientY }
      const distance = Math.abs(pointer.x - timerOrigin.x) + Math.abs(pointer.y - timerOrigin.y)
      if (distance > MOVE_THRESHOLD_PX) scheduleTooltip()
    }

    const onPointerOut = (e: PointerEvent) => {
      const host = hovered?.host
      if (!host) return
      if (e.relatedTarget instanceof Node && host.contains(e.relatedTarget)) return
      hideNow()
    }

    const onDismiss = () => {
      if (hovered?.text) hideTooltip()
    }

    document.addEventListener('pointerover', onPointerOver, true)
    document.addEventListener('pointermove', onPointerMove, true)
    document.addEventListener('pointerout', onPointerOut, true)
    document.addEventListener('pointerdown', onDismiss, true)
    document.addEventListener('scroll', onDismiss, true)
    window.addEventListener('keydown', onDismiss, true)
    window.addEventListener('blur', hideNow)
    window.addEventListener('resize', onDismiss)

    return () => {
      clearTimer()
      restoreElement(hovered?.host ?? null)
      document.removeEventListener('pointerover', onPointerOver, true)
      document.removeEventListener('pointermove', onPointerMove, true)
      document.removeEventListener('pointerout', onPointerOut, true)
      document.removeEventListener('pointerdown', onDismiss, true)
      document.removeEventListener('scroll', onDismiss, true)
      window.removeEventListener('keydown', onDismiss, true)
      window.removeEventListener('blur', hideNow)
      window.removeEventListener('resize', onDismiss)
    }
  }, [])

  useLayoutEffect(() => {
    if (!active || !tipRef.current) return
    const tip = tipRef.current
    const tipW = tip.offsetWidth
    const tipH = tip.offsetHeight
    const vw = window.innerWidth
    const vh = window.innerHeight
    const { host, x, y } = active
    const rect = host.getBoundingClientRect()
    const anchorToElement = rect.height <= ANCHOR_MAX_HEIGHT
    const below = anchorToElement ? rect.bottom + ANCHOR_GAP : y + POINTER_OFFSET_Y
    const above = (anchorToElement ? rect.top - ANCHOR_GAP : y - POINTER_OFFSET_Y) - tipH
    const maxTop = vh - tipH - VIEWPORT_PAD
    const top = Math.max(VIEWPORT_PAD, Math.min(below > maxTop ? above : below, maxTop))
    const left = Math.max(VIEWPORT_PAD, Math.min(x + ANCHOR_GAP, vw - tipW - VIEWPORT_PAD))

    setCoords({ left: Math.round(left), top: Math.round(top), ready: true })
  }, [active])

  if (!active) return null

  const isMultilineOrLong = active.text.includes('\n') || active.text.length > 34

  return createPortal(
    <div
      ref={tipRef}
      role="tooltip"
      style={{
        left: coords.left,
        top: coords.top,
        opacity: coords.ready ? undefined : 0
      }}
      className={cn(
        'ui-tooltip-anim pointer-events-none fixed z-[90] rounded-lg border border-border-default bg-bg-elevated text-2xs text-fg-primary shadow-popover',
        isMultilineOrLong
          ? 'max-w-[360px] max-h-[160px] overflow-hidden px-3 py-2 whitespace-pre-wrap break-words leading-relaxed font-normal'
          : 'whitespace-nowrap px-2.5 py-1 font-medium leading-snug'
      )}
    >
      {active.text}
    </div>,
    document.body
  )
}
