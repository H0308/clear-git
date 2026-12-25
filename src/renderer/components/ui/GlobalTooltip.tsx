import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@renderer/utils/cn'

interface ActiveTooltip {
  text: string
  rect: DOMRect
}

const SHOW_DELAY_MS = 320
const WARM_DELAY_MS = 80
const WARM_WINDOW_MS = 450
const MAX_TOOLTIP_CHARS = 900
const VIEWPORT_PAD = 10
const OFFSET_Y = 7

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
        if (!el.hasAttribute('title')) {
          el.setAttribute('title', orig)
        }
        delete el.dataset.origTitle
      }
    }

    const hideNow = () => {
      clearTimer()
      restoreElement(hoveredElRef.current)
      hoveredElRef.current = null
      setActive((prev) => {
        if (prev) lastClosedAtRef.current = Date.now()
        return null
      })
    }

    const findTooltipTarget = (
      target: EventTarget | null
    ): { host: HTMLElement; text: string; isNativeTitle: boolean } | null => {
      const start =
        target instanceof HTMLElement ? target : (target as Node | null)?.parentElement ?? null
      if (!start) return null

      // 1. Prefer explicit `title` / captured `data-orig-title`
      let node: HTMLElement | null = start
      while (node && node !== document.body) {
        const title = node.getAttribute('title')
        if (title && title.trim()) {
          return { host: node, text: title, isNativeTitle: true }
        }
        if (node.dataset.origTitle) {
          return { host: node, text: node.dataset.origTitle, isNativeTitle: true }
        }
        node = node.parentElement
      }

      // 2. Fallback: auto-detect any visually truncated (`truncate` / `line-clamp`) text element
      if (start.closest('.xterm, .code-diff-text, pre, textarea, input')) {
        return null
      }
      node = start
      let depth = 0
      while (node && node !== document.body && depth < 5) {
        const tag = node.tagName
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT' && tag !== 'PRE') {
          const style = window.getComputedStyle(node)
          const isEllipsisOverflow =
            style.textOverflow === 'ellipsis' &&
            (style.overflowX === 'hidden' || style.overflowX === 'clip') &&
            node.scrollWidth > node.clientWidth + 1
          const isLineClamped =
            Boolean(style.webkitLineClamp) &&
            style.webkitLineClamp !== 'none' &&
            node.scrollHeight > node.clientHeight + 2

          if (isEllipsisOverflow || isLineClamped) {
            const fullText = (node.textContent || '').trim()
            if (fullText.length > 1) {
              return { host: node, text: fullText, isNativeTitle: false }
            }
          }
        }
        node = node.parentElement
        depth += 1
      }

      return null
    }

    const onPointerOver = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return
      const found = findTooltipTarget(e.target)
      if (!found) {
        if (hoveredElRef.current) hideNow()
        return
      }
      const { host, text: rawText, isNativeTitle } = found
      if (host === hoveredElRef.current) return

      clearTimer()
      restoreElement(hoveredElRef.current)
      hoveredElRef.current = host

      if (!rawText.trim()) {
        hoveredElRef.current = null
        setActive(null)
        return
      }

      // Suppress native browser tooltip while hovered; restored on leave
      if (isNativeTitle && host.hasAttribute('title')) {
        host.dataset.origTitle = rawText
        host.removeAttribute('title')
      }

      const text = clampText(rawText)
      const isWarm = Date.now() - lastClosedAtRef.current < WARM_WINDOW_MS
      const delay = isWarm ? WARM_DELAY_MS : SHOW_DELAY_MS

      timerRef.current = window.setTimeout(() => {
        if (hoveredElRef.current !== host || !host.isConnected) return
        const rect = host.getBoundingClientRect()
        if (rect.width === 0 && rect.height === 0) return
        setCoords((c) => ({ ...c, ready: false }))
        setActive({ text, rect })
      }, delay)
    }

    const onPointerOut = (e: PointerEvent) => {
      const host = hoveredElRef.current
      if (!host) return
      const related = e.relatedTarget as Node | null
      if (related && host.contains(related)) return
      hideNow()
    }

    const onDismiss = () => {
      if (hoveredElRef.current || timerRef.current !== null) {
        hideNow()
      }
    }

    document.addEventListener('pointerover', onPointerOver, true)
    document.addEventListener('pointerout', onPointerOut, true)
    document.addEventListener('pointerdown', onDismiss, true)
    document.addEventListener('scroll', onDismiss, true)
    window.addEventListener('keydown', onDismiss, true)
    window.addEventListener('blur', onDismiss)
    window.addEventListener('resize', onDismiss)

    return () => {
      clearTimer()
      restoreElement(hoveredElRef.current)
      document.removeEventListener('pointerover', onPointerOver, true)
      document.removeEventListener('pointerout', onPointerOut, true)
      document.removeEventListener('pointerdown', onDismiss, true)
      document.removeEventListener('scroll', onDismiss, true)
      window.removeEventListener('keydown', onDismiss, true)
      window.removeEventListener('blur', onDismiss)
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
    const { rect } = active

    // Prefer below target; flip above if bottom overflows
    let top = rect.bottom + OFFSET_Y
    if (top + tipH > vh - VIEWPORT_PAD) {
      const above = rect.top - tipH - OFFSET_Y
      if (above >= VIEWPORT_PAD) {
        top = above
      } else {
        top = Math.max(VIEWPORT_PAD, vh - tipH - VIEWPORT_PAD)
      }
    }

    // Center horizontally and clamp cleanly within viewport bounds
    let left = rect.left + rect.width / 2 - tipW / 2
    left = Math.max(VIEWPORT_PAD, Math.min(left, vw - tipW - VIEWPORT_PAD))

    setCoords({ left: Math.round(left), top: Math.round(top), ready: true })
  }, [active])

  if (!active) return null

  const isMultilineOrLong = active.text.includes('\n') || active.text.length > 34

  return (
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
    </div>
  )
}
