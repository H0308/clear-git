import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Search, X } from 'lucide-react'
import { Button } from '@renderer/components/ui/primitives'
import { cn } from '@renderer/utils/cn'

/**
 * Debounced toolbar search, isolated so typing never re-renders the list or detail panes.
 * Wide containers show the input inline; below the container breakpoint (`.compact-search-*` in
 * globals.css) it collapses to a button that opens the same input in a floating panel. Both share
 * one value, so the filter survives the switch.
 */
export const CompactSearchBox = React.memo(function CompactSearchBox({
  placeholder,
  debounceMs,
  maxLength = 500,
  initialValue = '',
  inlineClassName,
  onDebouncedChange
}: {
  placeholder: string
  debounceMs: number
  maxLength?: number
  initialValue?: string
  /** Width limits of the inline field, e.g. `max-w-[300px]` */
  inlineClassName?: string
  onDebouncedChange: (value: string) => void
}) {
  const [value, setValue] = useState(initialValue)
  /** Toggle button rect while the floating panel is open */
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const timer = setTimeout(() => onDebouncedChange(value.trim()), debounceMs)
    return () => clearTimeout(timer)
  }, [value, debounceMs, onDebouncedChange])

  // Close on outside press, and on resize (the anchor moves, or the inline field comes back)
  useEffect(() => {
    if (!anchor) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (panelRef.current?.contains(target) || toggleRef.current?.contains(target)) return
      setAnchor(null)
    }
    const onResize = () => setAnchor(null)
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('resize', onResize)
    }
  }, [anchor])

  const closePanel = () => {
    setAnchor(null)
    toggleRef.current?.focus()
  }

  const renderField = (floating: boolean) => (
    <div className={cn('relative', floating ? 'w-full' : 'compact-search-inline flex-1 min-w-[110px]', !floating && inlineClassName)}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
      <input
        type="text"
        value={value}
        maxLength={maxLength}
        autoFocus={floating}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={
          floating
            ? (e) => {
                if (e.key === 'Escape' || e.key === 'Enter') {
                  e.preventDefault()
                  closePanel()
                }
              }
            : undefined
        }
        placeholder={placeholder}
        className={cn(
          'h-7 w-full rounded-md border border-border-default bg-bg-app pl-8 text-xs text-fg-primary placeholder:text-fg-subtle focus:border-accent focus:outline-none',
          value ? 'pr-7' : 'pr-2.5'
        )}
      />
      {value && (
        <button
          type="button"
          onClick={() => setValue('')}
          className="absolute right-2 top-1/2 -translate-y-1/2 text-fg-muted hover:text-fg-primary"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  )

  return (
    <>
      {renderField(false)}

      <span className="compact-search-toggle shrink-0">
        <Button
          ref={toggleRef}
          size="sm"
          title={value ? `${placeholder}: ${value}` : placeholder}
          aria-expanded={Boolean(anchor)}
          onClick={() =>
            setAnchor(anchor ? null : (toggleRef.current?.getBoundingClientRect() ?? null))
          }
          // An active filter stays visible while the field is hidden
          className={cn(value && 'border-accent bg-accent-soft text-accent hover:bg-accent-soft')}
        >
          <Search className="h-3.5 w-3.5" />
        </Button>
      </span>

      {anchor &&
        createPortal(
          // Portaled: the toolbar clips overflow
          <div
            ref={panelRef}
            style={{ top: anchor.bottom + 6, right: Math.max(8, window.innerWidth - anchor.right) }}
            className="ui-popover-anim fixed z-[70] w-[280px] max-w-[calc(100vw-1rem)] rounded-lg border border-border-default bg-bg-elevated p-1.5 shadow-popover"
          >
            {renderField(true)}
          </div>,
          document.body
        )}
    </>
  )
})
