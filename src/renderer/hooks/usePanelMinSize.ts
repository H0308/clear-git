import { useEffect, useState } from 'react'

/** Width the diff pane keeps (when its split has room) so its toolbar and split view never overlap */
export const DIFF_PANE_MIN_PX = 320

/** Width the PR / Issue / CI list keeps so each row's number, author and time fit side by side */
export const LIST_PANE_MIN_PX = 240

/**
 * react-resizable-panels v2 only takes percentage sizes. This turns a pixel minimum into the
 * `minSize` percentage for the element the split fills, re-evaluated as that element resizes.
 * The result stays within [floorPct, capPct]; capPct should leave the other panel its own minSize.
 */
export function usePanelMinSize(
  minPx: number,
  floorPct: number,
  capPct: number
): { ref: (el: HTMLElement | null) => void; minSize: number } {
  // Callback ref via state: the split may mount after this component (loading / empty states)
  const [el, setEl] = useState<HTMLElement | null>(null)
  const [minSize, setMinSize] = useState(floorPct)

  useEffect(() => {
    if (!el) return
    const update = () => {
      const width = el.getBoundingClientRect().width
      if (width <= 0) return
      setMinSize(Math.min(capPct, Math.max(floorPct, Math.ceil((minPx / width) * 100))))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [el, minPx, floorPct, capPct])

  return { ref: setEl, minSize }
}
