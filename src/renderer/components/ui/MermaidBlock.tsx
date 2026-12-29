import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertCircle,
  Check,
  Code2,
  Copy,
  Eye,
  Loader2,
  Maximize2,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import type { ResolvedTheme } from '@shared/settings-types'
import { useI18n } from '@renderer/hooks/useI18n'
import { cn } from '@renderer/utils/cn'
import { Button } from './primitives'

type MermaidModule = (typeof import('mermaid'))['default']

let mermaidLoader: Promise<MermaidModule> | null = null
let renderQueue: Promise<unknown> = Promise.resolve()
let mermaidRenderSeq = 0

function loadMermaid(): Promise<MermaidModule> {
  if (!mermaidLoader) {
    mermaidLoader = import('mermaid').then((m) => m.default)
  }
  return mermaidLoader
}

interface RenderedSvgInfo {
  svg: string
  width: number
  height: number
}

function parseSvgAndSanitize(rawSvg: string): RenderedSvgInfo {
  const parser = new DOMParser()
  const doc = parser.parseFromString(rawSvg, 'image/svg+xml')
  const svgEl = doc.querySelector('svg')
  if (!svgEl) {
    return { svg: rawSvg, width: 640, height: 360 }
  }

  // Strip any script nodes or inline event handlers / javascript: hrefs as defense-in-depth
  for (const script of Array.from(svgEl.querySelectorAll('script'))) {
    script.remove()
  }
  for (const el of [svgEl, ...Array.from(svgEl.querySelectorAll('*'))]) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase()
      const val = attr.value.trim().toLowerCase()
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name)
      } else if ((name === 'href' || name === 'xlink:href') && val.startsWith('javascript:')) {
        el.removeAttribute(attr.name)
      }
    }
  }

  let width = 0
  let height = 0

  const viewBoxAttr = svgEl.getAttribute('viewBox')
  if (viewBoxAttr) {
    const parts = viewBoxAttr
      .trim()
      .split(/[\s,]+/)
      .map((n) => Number(n))
    if (parts.length === 4 && Number.isFinite(parts[2]) && Number.isFinite(parts[3]) && parts[2] > 0 && parts[3] > 0) {
      width = parts[2]
      height = parts[3]
    }
  }

  if (!width || !height) {
    const wAttr = Number.parseFloat(svgEl.getAttribute('width') || '')
    const hAttr = Number.parseFloat(svgEl.getAttribute('height') || '')
    if (Number.isFinite(wAttr) && wAttr > 0) width = wAttr
    if (Number.isFinite(hAttr) && hAttr > 0) height = hAttr
  }

  if (!width || !height) {
    width = 640
    height = 360
  }

  const ceilW = Math.ceil(width)
  const ceilH = Math.ceil(height)
  if (!viewBoxAttr) {
    svgEl.setAttribute('viewBox', `0 0 ${ceilW} ${ceilH}`)
  }
  svgEl.setAttribute('width', String(ceilW))
  svgEl.setAttribute('height', String(ceilH))
  svgEl.style.removeProperty('max-width')
  svgEl.style.display = 'block'
  svgEl.style.width = `${ceilW}px`
  svgEl.style.height = `${ceilH}px`

  const serializer = new XMLSerializer()
  return {
    svg: serializer.serializeToString(svgEl),
    width: ceilW,
    height: ceilH
  }
}

function renderMermaidSerialized(
  code: string,
  resolvedTheme: ResolvedTheme
): Promise<RenderedSvgInfo> {
  const job = async (): Promise<RenderedSvgInfo> => {
    const mermaid = await loadMermaid()
    const fontFamily =
      typeof window !== 'undefined'
        ? getComputedStyle(document.documentElement).getPropertyValue('--font-sans').trim() ||
          'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", sans-serif'
        : 'sans-serif'

    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      theme: resolvedTheme === 'dark' ? 'dark' : 'default',
      fontFamily
    })

    const id = `cg-mermaid-${++mermaidRenderSeq}`
    try {
      const result = await mermaid.render(id, code)
      return parseSvgAndSanitize(result.svg)
    } finally {
      document.getElementById(id)?.remove()
      document.getElementById(`d${id}`)?.remove()
    }
  }

  const next = renderQueue.then(job, job)
  renderQueue = next.catch(() => {})
  return next
}

const MIN_ZOOM = 0.25
const MAX_ZOOM = 4
const ZOOM_STEP = 0.2

function clampZoom(val: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(val * 100) / 100))
}

const MermaidSvgSurface = React.memo(function MermaidSvgSurface({ svg }: { svg: string }) {
  const markup = useMemo(() => ({ __html: svg }), [svg])
  return <div dangerouslySetInnerHTML={markup} />
})

interface InteractiveMermaidCanvasProps {
  rendered: RenderedSvgInfo
  zoom: number
  onZoomChange: (nextZoom: number) => void
  wheelNeedsCtrl: boolean
  className?: string
  canvasPadding?: number
  onDoubleClick?: () => void
  hintText?: string
}

function InteractiveMermaidCanvas({
  rendered,
  zoom,
  onZoomChange,
  wheelNeedsCtrl,
  className,
  canvasPadding = 20,
  onDoubleClick,
  hintText
}: InteractiveMermaidCanvasProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const contentBoxRef = useRef<HTMLDivElement | null>(null)
  const [dragging, setDragging] = useState(false)
  const dragStateRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    scrollLeft: number
    scrollTop: number
  } | null>(null)
  const pendingAnchorRef = useRef<{
    relX: number
    relY: number
    cursorX: number
    cursorY: number
  } | null>(null)
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  const onZoomChangeRef = useRef(onZoomChange)
  onZoomChangeRef.current = onZoomChange

  const scaledWidth = Math.max(40, Math.round(rendered.width * zoom))
  const scaledHeight = Math.max(30, Math.round(rendered.height * zoom))

  useEffect(() => {
    const el = viewportRef.current
    if (!el) return

    const onWheel = (e: WheelEvent) => {
      if (wheelNeedsCtrl && !e.ctrlKey && !e.metaKey) return
      e.preventDefault()

      const prevZoom = zoomRef.current
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12
      const nextZoom = clampZoom(prevZoom * factor)
      if (nextZoom === prevZoom) return

      const boxEl = contentBoxRef.current
      if (boxEl) {
        const vpRect = el.getBoundingClientRect()
        const boxRect = boxEl.getBoundingClientRect()
        pendingAnchorRef.current = {
          relX: (e.clientX - boxRect.left) / prevZoom,
          relY: (e.clientY - boxRect.top) / prevZoom,
          cursorX: e.clientX - vpRect.left,
          cursorY: e.clientY - vpRect.top
        }
      }

      onZoomChangeRef.current(nextZoom)
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [wheelNeedsCtrl])

  // Apply scroll anchor correction synchronously before paint so zoom never flickers by a frame
  useLayoutEffect(() => {
    const anchor = pendingAnchorRef.current
    if (!anchor) return
    pendingAnchorRef.current = null
    const el = viewportRef.current
    const boxEl = contentBoxRef.current
    if (!el || !boxEl) return

    const vpRect = el.getBoundingClientRect()
    const boxRect = boxEl.getBoundingClientRect()
    const currentScreenX = boxRect.left - vpRect.left + anchor.relX * zoom
    const currentScreenY = boxRect.top - vpRect.top + anchor.relY * zoom
    el.scrollLeft += currentScreenX - anchor.cursorX
    el.scrollTop += currentScreenY - anchor.cursorY
  }, [zoom])

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const el = viewportRef.current
    if (!el) return
    const canScroll = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1
    if (!canScroll) return

    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop
    }
    el.setPointerCapture(e.pointerId)
    setDragging(true)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current
    const el = viewportRef.current
    if (!state || !el || state.pointerId !== e.pointerId) return
    el.scrollLeft = state.scrollLeft - (e.clientX - state.startX)
    el.scrollTop = state.scrollTop - (e.clientY - state.startY)
  }

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current
    const el = viewportRef.current
    if (!state || !el || state.pointerId !== e.pointerId) return
    dragStateRef.current = null
    if (el.hasPointerCapture(e.pointerId)) {
      el.releasePointerCapture(e.pointerId)
    }
    setDragging(false)
  }

  return (
    <div
      ref={viewportRef}
      title={hintText}
      onDoubleClick={onDoubleClick}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      className={cn(
        'relative overflow-auto select-none',
        dragging ? 'cursor-grabbing' : 'cursor-grab',
        className
      )}
    >
      <div
        className="flex min-h-full w-fit min-w-full"
        style={{ padding: canvasPadding }}
      >
        <div
          ref={contentBoxRef}
          className="relative m-auto shrink-0 overflow-hidden"
          style={{ width: `${scaledWidth}px`, height: `${scaledHeight}px` }}
        >
          <div
            style={{
              width: `${rendered.width}px`,
              height: `${rendered.height}px`,
              transform: `scale(${zoom})`,
              transformOrigin: '0 0'
            }}
          >
            <MermaidSvgSurface svg={rendered.svg} />
          </div>
        </div>
      </div>
    </div>
  )
}

export const MermaidBlock = React.memo(function MermaidBlock({
  rawCode,
  resolvedTheme
}: {
  rawCode: string
  resolvedTheme: ResolvedTheme
}) {
  const { locale } = useI18n()
  const isEn = locale === 'en-US'
  const [mode, setMode] = useState<'diagram' | 'source'>('diagram')
  const [rendered, setRendered] = useState<RenderedSvgInfo | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [copied, setCopied] = useState(false)
  const [inlineZoom, setInlineZoom] = useState<number>(1)
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const [lightboxZoom, setLightboxZoom] = useState<number>(1)
  const inlineWrapperRef = useRef<HTMLDivElement | null>(null)
  const hasRenderedOnceRef = useRef(false)

  const computeInlineFitZoom = useCallback((info: RenderedSvgInfo): number => {
    const containerWidth = inlineWrapperRef.current?.clientWidth ?? 760
    const availableWidth = Math.max(240, containerWidth - 40)
    if (info.width <= availableWidth) return 1
    return clampZoom(availableWidth / info.width)
  }, [])

  const computeLightboxFitZoom = useCallback((info: RenderedSvgInfo): number => {
    if (typeof window === 'undefined') return 1
    const availW = Math.max(320, window.innerWidth - 112)
    const availH = Math.max(240, window.innerHeight - 140)
    const fit = Math.min(availW / info.width, availH / info.height)
    return clampZoom(Math.min(1.5, Math.max(MIN_ZOOM, fit)))
  }, [])

  useEffect(() => {
    const trimmed = rawCode.trim()
    if (!trimmed) {
      setRendered(null)
      setErrorMsg(null)
      setLoading(false)
      return
    }

    let cancelled = false
    const delay = hasRenderedOnceRef.current ? 180 : 0
    if (!hasRenderedOnceRef.current) {
      setLoading(true)
    }

    const timer = setTimeout(() => {
      void renderMermaidSerialized(trimmed, resolvedTheme)
        .then((info) => {
          if (cancelled) return
          hasRenderedOnceRef.current = true
          setRendered(info)
          setErrorMsg(null)
          setLoading(false)
          setInlineZoom(computeInlineFitZoom(info))
        })
        .catch((err) => {
          if (cancelled) return
          const msg = err instanceof Error ? err.message : String(err)
          setErrorMsg(msg)
          setLoading(false)
        })
    }, delay)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [rawCode, resolvedTheme, computeInlineFitZoom])

  const openLightbox = useCallback(() => {
    if (!rendered) return
    setLightboxZoom(computeLightboxFitZoom(rendered))
    setLightboxOpen(true)
  }, [rendered, computeLightboxFitZoom])

  useEffect(() => {
    if (!lightboxOpen || !rendered) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        setLightboxOpen(false)
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault()
        setLightboxZoom((z) => clampZoom(z + ZOOM_STEP))
      } else if (e.key === '-') {
        e.preventDefault()
        setLightboxZoom((z) => clampZoom(z - ZOOM_STEP))
      } else if (e.key === '0') {
        e.preventDefault()
        setLightboxZoom(computeLightboxFitZoom(rendered))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [lightboxOpen, rendered, computeLightboxFitZoom])

  const handleCopy = () => {
    void window.gitDesktop.copyToClipboard(rawCode)
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }

  const labels = useMemo(
    () => ({
      diagram: isEn ? 'Diagram' : '图表',
      source: isEn ? 'Source' : '源码',
      copy: isEn ? 'Copy' : '复制',
      copied: isEn ? 'Copied' : '已复制',
      zoomOut: isEn ? 'Zoom Out' : '缩小',
      zoomIn: isEn ? 'Zoom In' : '放大',
      fitWidth: isEn ? 'Reset / Fit Width' : '重置 / 适应宽度',
      fitWindow: isEn ? 'Fit Window' : '适应窗口',
      actualSize: isEn ? '100% Actual Size' : '100% 原始尺寸',
      fullscreen: isEn ? 'Expand Fullscreen' : '全屏缩放查看',
      close: isEn ? 'Close (Esc)' : '关闭 (Esc)',
      rendering: isEn ? 'Rendering diagram…' : '正在渲染图表…',
      renderError: isEn ? 'Mermaid syntax error — showing source' : 'Mermaid 语法解析失败，已展示源码',
      inlineHint: isEn
        ? 'Ctrl + Scroll to zoom, drag to pan, double-click for fullscreen'
        : 'Ctrl + 滚轮缩放，拖拽平移，双击全屏查看',
      lightboxHint: isEn
        ? 'Scroll to zoom, drag to pan, Esc to close'
        : '滚轮缩放，按住左键拖拽平移，Esc 关闭'
    }),
    [isEn]
  )

  const showDiagram = mode === 'diagram' && rendered && !errorMsg

  return (
    <>
      <div
        ref={inlineWrapperRef}
        className="group relative my-2 overflow-hidden rounded-lg border border-border-subtle bg-bg-sidebar text-left"
      >
        {/* Header Bar */}
        <div className="flex h-7 items-center justify-between gap-2 border-b border-border-subtle bg-bg-sidebar px-2.5 select-none">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-mono text-[10.5px] uppercase tracking-wider text-fg-subtle">
              mermaid
            </span>
            <div className="flex h-5 items-center rounded border border-border-subtle bg-bg-app p-0.5">
              <button
                type="button"
                onClick={() => setMode('diagram')}
                className={cn(
                  'inline-flex h-full items-center gap-1 rounded-sm px-1.5 text-[10.5px] font-medium transition-colors',
                  mode === 'diagram'
                    ? 'bg-bg-active text-fg-primary'
                    : 'text-fg-muted hover:text-fg-secondary'
                )}
              >
                <Eye className="h-2.5 w-2.5 shrink-0" />
                <span>{labels.diagram}</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('source')}
                className={cn(
                  'inline-flex h-full items-center gap-1 rounded-sm px-1.5 text-[10.5px] font-medium transition-colors',
                  mode === 'source'
                    ? 'bg-bg-active text-fg-primary'
                    : 'text-fg-muted hover:text-fg-secondary'
                )}
              >
                <Code2 className="h-2.5 w-2.5 shrink-0" />
                <span>{labels.source}</span>
              </button>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            {showDiagram && (
              <>
                <button
                  type="button"
                  title={labels.zoomOut}
                  disabled={inlineZoom <= MIN_ZOOM}
                  onClick={() => setInlineZoom((z) => clampZoom(z - ZOOM_STEP))}
                  className="flex h-5 w-5 items-center justify-center rounded text-fg-muted hover:bg-bg-hover hover:text-fg-primary disabled:opacity-40 transition-colors"
                >
                  <ZoomOut className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  title={labels.fitWidth}
                  onClick={() => setInlineZoom(computeInlineFitZoom(rendered))}
                  className="h-5 min-w-[40px] rounded px-1 font-mono text-[10.5px] text-fg-secondary hover:bg-bg-hover hover:text-fg-primary transition-colors"
                >
                  {Math.round(inlineZoom * 100)}%
                </button>
                <button
                  type="button"
                  title={labels.zoomIn}
                  disabled={inlineZoom >= MAX_ZOOM}
                  onClick={() => setInlineZoom((z) => clampZoom(z + ZOOM_STEP))}
                  className="flex h-5 w-5 items-center justify-center rounded text-fg-muted hover:bg-bg-hover hover:text-fg-primary disabled:opacity-40 transition-colors"
                >
                  <ZoomIn className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  title={labels.fullscreen}
                  onClick={openLightbox}
                  className="flex h-5 w-5 items-center justify-center rounded text-fg-muted hover:bg-bg-hover hover:text-fg-primary transition-colors"
                >
                  <Maximize2 className="h-3 w-3" />
                </button>
              </>
            )}

            <Button type="button" size="xs" variant="ghost" onClick={handleCopy}>
              {copied ? (
                <>
                  <Check className="h-3 w-3 shrink-0 text-status-added" />
                  <span className="text-status-added">{labels.copied}</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3 shrink-0" />
                  <span>{labels.copy}</span>
                </>
              )}
            </Button>
          </div>
        </div>

        {/* Body */}
        {mode === 'source' ? (
          <pre className="code-diff-text m-0 overflow-x-auto p-3 text-[12px] leading-[1.6] text-fg-primary">
            <code className="font-code">{rawCode}</code>
          </pre>
        ) : loading && !rendered ? (
          <div className="flex h-28 items-center justify-center gap-2 bg-bg-app text-xs text-fg-muted">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>{labels.rendering}</span>
          </div>
        ) : errorMsg ? (
          <div>
            <div className="flex items-start gap-2 border-b border-border-subtle bg-status-modifiedBg px-3 py-2 text-2xs text-status-modified">
              <span className="flex h-[1lh] shrink-0 items-center">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              </span>
              <span className="min-w-0 break-words">
                {labels.renderError}：{errorMsg}
              </span>
            </div>
            <pre className="code-diff-text m-0 overflow-x-auto p-3 text-[12px] leading-[1.6] text-fg-primary">
              <code className="font-code">{rawCode}</code>
            </pre>
          </div>
        ) : rendered ? (
          <InteractiveMermaidCanvas
            rendered={rendered}
            zoom={inlineZoom}
            onZoomChange={setInlineZoom}
            wheelNeedsCtrl={true}
            onDoubleClick={openLightbox}
            hintText={labels.inlineHint}
            className="max-h-[540px] bg-bg-app"
          />
        ) : null}
      </div>

      {/* Fullscreen Interactive Zoom & Pan Lightbox */}
      {lightboxOpen &&
        rendered &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={() => setLightboxOpen(false)}
            className="ui-overlay-anim fixed inset-0 z-[80] flex flex-col bg-black/75 p-5"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border-default bg-bg-app shadow-modal"
            >
              {/* Lightbox Toolbar */}
              <div className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-border-subtle bg-bg-sidebar px-3.5 select-none">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="font-mono text-2xs uppercase tracking-wider text-fg-subtle">
                    mermaid
                  </span>
                  <span className="truncate text-2xs text-fg-muted">{labels.lightboxHint}</span>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    title={labels.zoomOut}
                    disabled={lightboxZoom <= MIN_ZOOM}
                    onClick={() => setLightboxZoom((z) => clampZoom(z - ZOOM_STEP))}
                    className="flex h-6 w-6 items-center justify-center rounded-md border border-border-subtle bg-bg-app text-fg-secondary hover:bg-bg-hover hover:text-fg-primary disabled:opacity-40 transition-colors"
                  >
                    <ZoomOut className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title={labels.actualSize}
                    onClick={() => setLightboxZoom(1)}
                    className="h-6 min-w-[48px] rounded-md border border-border-subtle bg-bg-app px-2 font-mono text-2xs text-fg-primary hover:bg-bg-hover transition-colors"
                  >
                    {Math.round(lightboxZoom * 100)}%
                  </button>
                  <button
                    type="button"
                    title={labels.zoomIn}
                    disabled={lightboxZoom >= MAX_ZOOM}
                    onClick={() => setLightboxZoom((z) => clampZoom(z + ZOOM_STEP))}
                    className="flex h-6 w-6 items-center justify-center rounded-md border border-border-subtle bg-bg-app text-fg-secondary hover:bg-bg-hover hover:text-fg-primary disabled:opacity-40 transition-colors"
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title={labels.fitWindow}
                    onClick={() => setLightboxZoom(computeLightboxFitZoom(rendered))}
                    className="inline-flex h-6 items-center gap-1 rounded-md border border-border-subtle bg-bg-app px-2 text-2xs font-medium text-fg-secondary hover:bg-bg-hover hover:text-fg-primary transition-colors"
                  >
                    <RotateCcw className="h-3 w-3 shrink-0" />
                    <span>{labels.fitWindow}</span>
                  </button>
                  <button
                    type="button"
                    title={labels.copy}
                    onClick={handleCopy}
                    className="inline-flex h-6 items-center gap-1 rounded-md border border-border-subtle bg-bg-app px-2 text-2xs font-medium text-fg-secondary hover:bg-bg-hover hover:text-fg-primary transition-colors"
                  >
                    {copied ? (
                      <>
                        <Check className="h-3 w-3 shrink-0 text-status-added" />
                        <span className="text-status-added">{labels.copied}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3 shrink-0" />
                        <span>{labels.copy}</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    title={labels.close}
                    onClick={() => setLightboxOpen(false)}
                    className="ml-1 flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg-primary transition-colors"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Lightbox Canvas */}
              <InteractiveMermaidCanvas
                rendered={rendered}
                zoom={lightboxZoom}
                onZoomChange={setLightboxZoom}
                wheelNeedsCtrl={false}
                canvasPadding={32}
                className="min-h-0 flex-1 bg-bg-app"
              />
            </div>
          </div>,
          document.body
        )}
    </>
  )
})
