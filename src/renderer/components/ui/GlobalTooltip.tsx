import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@renderer/utils/cn'

interface ActiveTooltip {
  text: string
  x: number
  y: number
}

const SHOW_DELAY_MS = 320
const WARM_DELAY_MS = 80
const WARM_WINDOW_MS = 450
const MAX_TOOLTIP_CHARS = 900
const VIEWPORT_PAD = 10
const OFFSET_Y = 7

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
  const hoveredElRef = useRef<HTMLElement | null>(null)
  const hoveredTextRef = useRef('')
  const pointer = useRef({ x: 0, y: 0 })
  const timerRef = useRef<number | null>(null)
  const lastClosedAtRef = useRef<number>(0)

  useEffect(() => {
    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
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
      setActive((prev) => {
        if (prev) lastClosedAtRef.current = Date.now()
        return null
      })
    }

    const hideNow = () => {
      hideTooltip()
      restoreElement(hoveredElRef.current)
      hoveredElRef.current = null
      hoveredTextRef.current = ''
    }

    const findTooltipTarget = (
      target: EventTarget | null
    ): { host: HTMLElement; title?: string; text: string } | null => {
      const start =
        target instanceof HTMLElement ? target : (target as Node | null)?.parentElement ?? null
      if (!start) return null

      const allowTruncation = !start.closest('.xterm, .code-diff-text, pre, textarea, input')
      let titleHost: HTMLElement | null = null
      let title: string | undefined
      let node: HTMLElement | null = start
      while (node && node !== document.body) {
        const value = node.getAttribute('title')
        if (value !== null) {
          title = (value || node.dataset.origTitle)?.trim()
          if (title) {
            // Responsive controls can keep hidden label text in the DOM.
            if (normalizeText(title) !== normalizeText(node.innerText ?? '')) {
              return { host: node, title, text: title }
            }
            titleHost = node
          }
          break
        }
        node = node.parentElement
      }

      // A title that repeats the label is useful only if the label is actually clipped.
      if (titleHost && title) {
        node = start
        while (node) {
          if (allowTruncation && isTextTruncated(node)) return { host: titleHost, title, text: title }
          if (node === titleHost) break
          node = node.parentElement
        }
        // Still capture the title so Chromium doesn't show the redundant native tooltip instead.
        return { host: titleHost, title, text: '' }
      }

      if (!allowTruncation) return null
      node = start
      for (let depth = 0; node && node !== document.body && depth < 5; depth += 1) {
        if (node.tagName !== 'SELECT' && isTextTruncated(node)) {
          const fullText = (node.textContent || '').trim()
          if (fullText.length > 1) {
            return { host: node, text: fullText }
          }
        }
        node = node.parentElement
      }

      return null
    }

    const onPointerOver = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return
      pointer.current = { x: e.clientX, y: e.clientY }
      const found = findTooltipTarget(e.target)
      if (!found) {
        if (hoveredElRef.current) hideNow()
        return
      }
      const { host, text: rawText, title } = found
      if (host === hoveredElRef.current && rawText === hoveredTextRef.current) return

      hideNow()
      hoveredElRef.current = host
      hoveredTextRef.current = rawText

      const originalTitle = host.getAttribute('title')
      if (title && originalTitle) {
        host.dataset.origTitle = originalTitle
        host.setAttribute('title', '')
      }

      if (!rawText) return

      const text = clampText(rawText)
      const isWarm = Date.now() - lastClosedAtRef.current < WARM_WINDOW_MS
      const delay = isWarm ? WARM_DELAY_MS : SHOW_DELAY_MS

      timerRef.current = window.setTimeout(() => {
        timerRef.current = null
        if (hoveredElRef.current !== host || !host.isConnected) return
        if (!host.getClientRects().length) return
        setCoords((c) => ({ ...c, ready: false }))
        setActive({ text, ...pointer.current })
      }, delay)
    }

    const onPointerMove = (e: PointerEvent) => {
      if (timerRef.current !== null && e.pointerType !== 'touch') {
        pointer.current = { x: e.clientX, y: e.clientY }
      }
    }

    const onPointerOut = (e: PointerEvent) => {
      const host = hoveredElRef.current
      if (!host) return
      const related = e.relatedTarget as Node | null
      if (related && host.contains(related)) return
      hideNow()
    }

    const onDismiss = () => {
      if (hoveredTextRef.current) hideTooltip()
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
      restoreElement(hoveredElRef.current)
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
    const { x, y } = active

    // Prefer below target; flip above if bottom overflows
    let top = y + OFFSET_Y
    if (top + tipH > vh - VIEWPORT_PAD) {
      const above = y - tipH - OFFSET_Y
      if (above >= VIEWPORT_PAD) {
        top = above
      } else {
        top = Math.max(VIEWPORT_PAD, vh - tipH - VIEWPORT_PAD)
      }
    }

    const left = Math.max(VIEWPORT_PAD, Math.min(x + OFFSET_Y, vw - tipW - VIEWPORT_PAD))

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
          ? 'max-w-[360px] max-h-[240px] overflow-hidden px-3 py-2 whitespace-pre-wrap break-words leading-relaxed font-normal'
          : 'whitespace-nowrap px-2.5 py-1 font-medium leading-snug'
      )}
    >
      {active.text}
    </div>,
    document.body
  )
}
