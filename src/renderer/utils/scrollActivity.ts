/** Class set on an element while it scrolls; globals.css shows its scrollbar thumb */
const SCROLLING_CLASS = 'is-scrolling'
/** How long the thumb stays visible after the last scroll event */
const HIDE_DELAY_MS = 800

const hideTimers = new WeakMap<Element, number>()

/**
 * Shows scrollbars while their element scrolls, however the scroll was caused (wheel, keyboard,
 * programmatic scrollTo / scrollIntoView). `scroll` does not bubble, so one capture-phase listener
 * on the document sees every scroll container.
 */
export function installScrollActivity(): void {
  document.addEventListener(
    'scroll',
    (e) => {
      const el = e.target
      if (!(el instanceof Element)) return
      el.classList.add(SCROLLING_CLASS)
      const pending = hideTimers.get(el)
      if (pending !== undefined) window.clearTimeout(pending)
      hideTimers.set(
        el,
        window.setTimeout(() => {
          el.classList.remove(SCROLLING_CLASS)
          hideTimers.delete(el)
        }, HIDE_DELAY_MS)
      )
    },
    { capture: true, passive: true }
  )
}
