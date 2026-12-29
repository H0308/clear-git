import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { useI18n } from '@renderer/hooks/useI18n'
import {
  MarkdownBody,
  scrollToAnchor,
  type MarkdownHeading
} from '@renderer/components/ui/MarkdownBody'
import { cn } from '@renderer/utils/cn'

export interface PendingMarkdownAnchor {
  path: string
  hash: string
  nonce: number
  sameFile: boolean
}

export interface MarkdownPreviewHandle {
  scrollToHeading: (rawHash: string, behavior?: ScrollBehavior) => boolean
  getActiveHeadingId: () => string | null
}

interface MarkdownPreviewPaneProps {
  filePath: string
  content: string
  repoPath: string
  allowRemoteImages: boolean
  isWide: boolean
  outlineOpen: boolean
  headings: MarkdownHeading[]
  pendingAnchor: PendingMarkdownAnchor | null
  onHeadingsChange: (headings: MarkdownHeading[]) => void
  onBlockedRemoteImagesChange: (count: number) => void
  onAllowRemoteImages: () => void
  onOpenRelativeLink: (relPath: string, hash?: string) => void
  onAnchorHandled: (nonce: number) => void
}

const HEADING_SELECTOR = 'h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]'
const SCROLL_LOCK_DURATION_MS = 450

export const MarkdownPreviewPane = React.memo(
  React.forwardRef<MarkdownPreviewHandle, MarkdownPreviewPaneProps>(function MarkdownPreviewPane(
    {
      filePath,
      content,
      repoPath,
      allowRemoteImages,
      isWide,
      outlineOpen,
      headings,
      pendingAnchor,
      onHeadingsChange,
      onBlockedRemoteImagesChange,
      onAllowRemoteImages,
      onOpenRelativeLink,
      onAnchorHandled
    },
    ref
  ) {
    const { t } = useI18n()
    const scrollContainerRef = useRef<HTMLDivElement | null>(null)
    const contentHostRef = useRef<HTMLDivElement | null>(null)
    const outlineListRef = useRef<HTMLElement | null>(null)
    const activeIdRef = useRef<string | null>(null)
    const scrollLockUntilRef = useRef(0)
    const headingsRef = useRef<MarkdownHeading[]>(headings)
    const pendingAnchorRef = useRef<PendingMarkdownAnchor | null>(pendingAnchor)
    headingsRef.current = headings
    pendingAnchorRef.current = pendingAnchor

    const [activeId, setActiveId] = useState<string | null>(null)

    const updateActiveId = useCallback((next: string | null) => {
      if (activeIdRef.current === next) return
      activeIdRef.current = next
      setActiveId(next)
    }, [])

    const syncActiveHeading = useCallback(() => {
      if (performance.now() < scrollLockUntilRef.current) return
      const currentHeadings = headingsRef.current
      if (currentHeadings.length === 0) {
        updateActiveId(null)
        return
      }
      const scrollContainer = scrollContainerRef.current
      const contentHost = contentHostRef.current
      if (!scrollContainer || !contentHost) return

      const nodeMap = new Map<string, HTMLElement>()
      const elements = contentHost.querySelectorAll<HTMLElement>(HEADING_SELECTOR)
      for (const el of elements) {
        if (el.id && !nodeMap.has(el.id)) nodeMap.set(el.id, el)
      }

      const containerRect = scrollContainer.getBoundingClientRect()
      const threshold = containerRect.top + 32
      let current: string | null = null

      for (const heading of currentHeadings) {
        const el = nodeMap.get(heading.id)
        if (!el) continue
        if (el.getBoundingClientRect().top <= threshold) {
          current = heading.id
        } else {
          break
        }
      }

      const isAtBottom =
        scrollContainer.scrollHeight > scrollContainer.clientHeight + 4 &&
        scrollContainer.scrollTop + scrollContainer.clientHeight >= scrollContainer.scrollHeight - 6
      if (isAtBottom) {
        for (const heading of currentHeadings) {
          const el = nodeMap.get(heading.id)
          if (!el) continue
          const top = el.getBoundingClientRect().top
          if (top >= containerRect.top - 4 && top <= containerRect.bottom) {
            current = heading.id
          }
        }
      }

      if (!current) {
        current = currentHeadings[0].id
      }
      updateActiveId(current)
    }, [updateActiveId])

    const scrollToHeading = useCallback(
      (rawHash: string, behavior: ScrollBehavior = 'smooth'): boolean => {
        const matchedId = scrollToAnchor(contentHostRef.current, rawHash, {
          scrollContainer: scrollContainerRef.current,
          behavior,
          offsetTop: 16
        })
        if (!matchedId) return false
        updateActiveId(matchedId)
        const reducedMotion =
          typeof window !== 'undefined' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches
        if (behavior !== 'auto' && !reducedMotion) {
          scrollLockUntilRef.current = performance.now() + SCROLL_LOCK_DURATION_MS
        } else {
          scrollLockUntilRef.current = 0
        }
        return true
      },
      [updateActiveId]
    )

    const handleHashLinkClick = useCallback(
      (hash: string) => {
        scrollToHeading(hash, 'smooth')
      },
      [scrollToHeading]
    )

    useImperativeHandle(
      ref,
      () => ({
        scrollToHeading,
        getActiveHeadingId: () => activeIdRef.current
      }),
      [scrollToHeading]
    )

    // ScrollSpy listener with rAF throttling and immediate unlock on user scroll input
    useEffect(() => {
      const container = scrollContainerRef.current
      if (!container) return

      let rafId = 0
      const onScroll = () => {
        if (rafId) return
        rafId = requestAnimationFrame(() => {
          rafId = 0
          syncActiveHeading()
        })
      }
      const unlock = () => {
        scrollLockUntilRef.current = 0
      }

      container.addEventListener('scroll', onScroll, { passive: true })
      container.addEventListener('wheel', unlock, { passive: true })
      container.addEventListener('pointerdown', unlock, { passive: true })
      container.addEventListener('touchstart', unlock, { passive: true })

      return () => {
        if (rafId) cancelAnimationFrame(rafId)
        container.removeEventListener('scroll', onScroll)
        container.removeEventListener('wheel', unlock)
        container.removeEventListener('pointerdown', unlock)
        container.removeEventListener('touchstart', unlock)
      }
    }, [syncActiveHeading])

    // Reset scroll position when switching to a different file without a pending anchor
    useEffect(() => {
      scrollLockUntilRef.current = 0
      const pending = pendingAnchorRef.current
      if (pending && pending.path === filePath) return
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = 0
      }
      const rafId = requestAnimationFrame(() => {
        syncActiveHeading()
      })
      return () => cancelAnimationFrame(rafId)
    }, [filePath, syncActiveHeading])

    // Re-evaluate active heading whenever the collected heading list updates
    useEffect(() => {
      const rafId = requestAnimationFrame(() => {
        syncActiveHeading()
      })
      return () => cancelAnimationFrame(rafId)
    }, [headings, syncActiveHeading])

    // Apply pending anchor navigation after the target Markdown content renders
    useEffect(() => {
      if (!pendingAnchor || pendingAnchor.path !== filePath || !content.trim()) return
      const rafId = requestAnimationFrame(() => {
        scrollToHeading(pendingAnchor.hash, pendingAnchor.sameFile ? 'smooth' : 'auto')
        onAnchorHandled(pendingAnchor.nonce)
      })
      return () => cancelAnimationFrame(rafId)
    }, [pendingAnchor, filePath, content, headings, scrollToHeading, onAnchorHandled])

    const showSidebar = isWide && outlineOpen && headings.length > 0

    // Keep the active outline entry visible when scrolling through long documents
    useEffect(() => {
      if (!showSidebar || !activeId) return
      const list = outlineListRef.current
      if (!list) return
      const buttons = list.querySelectorAll<HTMLButtonElement>('button[data-heading-id]')
      for (const btn of buttons) {
        if (btn.dataset.headingId === activeId) {
          btn.scrollIntoView({ block: 'nearest' })
          break
        }
      }
    }, [showSidebar, activeId])

    const minLevel = useMemo(
      () => (headings.length > 0 ? Math.min(...headings.map((h) => h.level)) : 1),
      [headings]
    )

    return (
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div ref={scrollContainerRef} className="min-w-0 flex-1 overflow-y-auto px-8 py-6">
          <div ref={contentHostRef} className="mx-auto max-w-[820px]">
            <MarkdownBody
              content={content}
              repoPath={repoPath}
              basePath={filePath}
              preserveSoftBreaks={false}
              allowRemoteImages={allowRemoteImages}
              onBlockedRemoteImagesChange={onBlockedRemoteImagesChange}
              onAllowRemoteImages={onAllowRemoteImages}
              onOpenRelativeLink={onOpenRelativeLink}
              onHeadingsChange={onHeadingsChange}
              onHashLinkClick={handleHashLinkClick}
            />
          </div>
        </div>

        {isWide && (
          <div
            className={cn(
              'ui-outline-shell shrink-0 overflow-x-clip',
              showSidebar ? 'w-[224px]' : 'w-0'
            )}
            aria-hidden={!showSidebar || undefined}
          >
            <aside className="flex h-full w-[224px] shrink-0 flex-col border-l border-border-subtle">
              <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-3 text-[11px] font-medium text-fg-muted select-none">
                <span className="truncate">{t.files.outline}</span>
                <span className="shrink-0 font-mono text-[10px] text-fg-subtle tabular-nums">
                  {headings.length}
                </span>
              </div>
              <nav
                ref={outlineListRef}
                aria-label={t.files.outline}
                className="min-h-0 flex-1 overflow-y-auto px-2 py-2 space-y-0.5"
              >
                {headings.map((heading) => {
                  const depth = heading.level - minLevel
                  const isActive = activeId === heading.id
                  return (
                    <button
                      key={heading.id}
                      type="button"
                      data-heading-id={heading.id}
                      onClick={() => scrollToHeading(heading.id, 'smooth')}
                      style={{ paddingLeft: `${8 + depth * 12}px` }}
                      aria-current={isActive ? 'location' : undefined}
                      className={cn(
                        'block w-full truncate rounded-md py-1 pr-2 text-left text-[11.5px] leading-[1.45] transition-colors',
                        isActive
                          ? 'bg-accent-soft text-accent font-medium'
                          : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                      )}
                    >
                      {heading.text}
                    </button>
                  )
                })}
              </nav>
            </aside>
          </div>
        )}
      </div>
    )
  })
)
