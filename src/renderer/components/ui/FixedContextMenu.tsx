import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@renderer/utils/cn'

const VIEWPORT_MARGIN = 8

/**
 * Portal-rendered fixed context menu that measures its unscaled layout size before paint
 * and clamps itself inside the viewport (scrolling internally if taller than the window).
 */
export function FixedContextMenu({
  x,
  y,
  className,
  children
}: {
  x: number
  y: number
  className?: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: x, top: y })

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const width = el.offsetWidth
    const height = el.offsetHeight
    const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - width - VIEWPORT_MARGIN)
    const maxTop = Math.max(VIEWPORT_MARGIN, window.innerHeight - height - VIEWPORT_MARGIN)
    const left = Math.max(VIEWPORT_MARGIN, Math.min(x, maxLeft))
    const top = Math.max(VIEWPORT_MARGIN, Math.min(y, maxTop))
    setPos((prev) => (prev.left === left && prev.top === top ? prev : { left, top }))
  }, [x, y, children])

  return createPortal(
    <div
      ref={ref}
      style={{ left: pos.left, top: pos.top }}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      className={cn(
        'ui-context-anim fixed z-[70] max-h-[calc(100vh-16px)] max-w-[calc(100vw-16px)] overflow-y-auto rounded-lg border border-border-default bg-bg-elevated p-1 text-xs shadow-popover',
        className
      )}
    >
      {children}
    </div>,
    document.body
  )
}
