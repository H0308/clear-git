import React, { useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema, type Options as SanitizeSchema } from 'rehype-sanitize'
import rehypeSlug from 'rehype-slug'
import hljs from 'highlight.js'
import {
  AlertTriangle,
  Check,
  Copy,
  ImageOff,
  Info,
  Lightbulb,
  MessageSquareWarning,
  OctagonAlert,
  Terminal,
  X
} from 'lucide-react'
import {
  buildRepoAssetUrl,
  extractThemeHashHint,
  isRemoteHttpUrl,
  REPO_ASSET_PROTOCOL,
  resolveRepoRelativePath,
  splitHrefParts
} from '@shared/repo-asset'
import type { ResolvedTheme } from '@shared/settings-types'
import { useI18n } from '@renderer/hooks/useI18n'
import { useAppStore } from '@renderer/stores/appStore'
import { resolveTheme } from '@renderer/utils/appearance'
import { cn } from '@renderer/utils/cn'
import { Button } from './primitives'
import { MermaidBlock } from './MermaidBlock'

const REMARK_PLUGINS = [remarkGfm]

const BADGE_HOSTS = new Set([
  'img.shields.io',
  'shields.io',
  'badge.fury.io',
  'badgen.net',
  'flat.badgen.net',
  'codecov.io',
  'coveralls.io',
  'api.visitorbadge.io',
  'komarev.com'
])

const SANITIZE_SCHEMA: SanitizeSchema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    source: ['srcSet', 'media', 'type']
  },
  protocols: {
    ...defaultSchema.protocols,
    src: [...(defaultSchema.protocols?.src ?? ['http', 'https']), REPO_ASSET_PROTOCOL]
  }
}

const LANG_ALIAS: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  yml: 'yaml',
  html: 'xml',
  vue: 'xml',
  pom: 'xml',
  py: 'python',
  rs: 'rust',
  cs: 'csharp',
  kt: 'kotlin',
  ps1: 'powershell',
  md: 'markdown'
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function markdownUrlTransform(url: string): string {
  const trimmed = url.trim()
  if (trimmed.toLowerCase().startsWith(`${REPO_ASSET_PROTOCOL}:`)) {
    return trimmed
  }
  return defaultUrlTransform(url)
}

function extractHostLabel(rawUrl: string): string {
  try {
    const normalized = rawUrl.startsWith('//') ? `https:${rawUrl}` : rawUrl
    return new URL(normalized).hostname || rawUrl
  } catch {
    return rawUrl
  }
}

function isSafeCandidateUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) return false
  if (isRemoteHttpUrl(trimmed)) return true
  return !/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(trimmed)
}

function parseFirstSrcSetUrl(srcSet: unknown): string | null {
  if (typeof srcSet !== 'string') return null
  const firstCandidate = srcSet.split(',')[0]?.trim()
  if (!firstCandidate) return null
  const url = firstCandidate.split(/\s+/)[0]?.trim()
  if (!url || !isSafeCandidateUrl(url)) return null
  return url
}

function parseColorSchemeMedia(media: unknown): ResolvedTheme | null {
  if (typeof media !== 'string') return null
  const match = media.match(/prefers-color-scheme\s*:\s*(dark|light)/i)
  if (!match) return null
  return match[1].toLowerCase() as ResolvedTheme
}

function parseDimensionCss(raw: unknown): string | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return `${Math.round(raw)}px`
  }
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed)
    return n > 0 ? `${Math.round(n)}px` : undefined
  }
  if (/^\d+(?:\.\d+)?(?:px|%)$/i.test(trimmed)) {
    return trimmed.toLowerCase()
  }
  return undefined
}

function parseNumericPx(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  if (typeof raw !== 'string') return null
  const m = raw.trim().match(/^(\d+(?:\.\d+)?)(?:px)?$/i)
  return m ? Number(m[1]) : null
}

function isLargePercentWidth(raw: unknown): boolean {
  if (typeof raw !== 'string') return false
  const m = raw.trim().match(/^(\d+(?:\.\d+)?)%$/)
  return m ? Number(m[1]) >= 50 : false
}

function resolveAlignClass(align: unknown): string | undefined {
  if (typeof align !== 'string') return undefined
  switch (align.trim().toLowerCase()) {
    case 'center':
      return 'text-center'
    case 'right':
      return 'text-right'
    case 'left':
      return 'text-left'
    default:
      return undefined
  }
}

interface HastNode {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

function countMeaningfulChildren(children: HastNode[] | undefined): {
  nonBlankText: boolean
  elementCount: number
} {
  let nonBlankText = false
  let elementCount = 0
  for (const child of children ?? []) {
    if (child.type === 'text') {
      if (child.value && child.value.trim().length > 0) nonBlankText = true
    } else if (child.type === 'element') {
      elementCount += 1
    }
  }
  return { nonBlankText, elementCount }
}

/**
 * Resolves `<picture>` theme sources, removes `#gh-dark-mode-only` / `#gh-light-mode-only`
 * mismatches, tags inline/link images, and blocks remote http(s) image requests when privacy
 * protection is active — all on the sanitized HAST before React renders any `<img>`.
 */
function createMarkdownMediaPlugin(
  resolvedTheme: ResolvedTheme,
  allowRemoteImages: boolean,
  blockedCounter: { count: number }
) {
  return () => (tree: HastNode) => {
    blockedCounter.count = 0

    const transformNode = (
      node: HastNode,
      inLink: boolean,
      parentHasInlineSiblings: boolean
    ): HastNode | null => {
      if (node.type === 'element' && node.tagName === 'picture') {
        const children = node.children ?? []
        let chosenSrc: string | null = null
        let fallbackImg: HastNode | null = null

        for (const child of children) {
          if (child.type !== 'element') continue
          if (child.tagName === 'source' && !chosenSrc) {
            const mediaTheme = parseColorSchemeMedia(child.properties?.media)
            if (mediaTheme === resolvedTheme) {
              const candidate = parseFirstSrcSetUrl(child.properties?.srcSet)
              if (candidate) chosenSrc = candidate
            }
          } else if (child.tagName === 'img' && !fallbackImg) {
            fallbackImg = {
              ...child,
              properties: { ...(child.properties ?? {}) }
            }
          }
        }

        if (!fallbackImg) return null
        if (chosenSrc) {
          fallbackImg.properties = { ...(fallbackImg.properties ?? {}), src: chosenSrc }
        }
        return transformNode(fallbackImg, inLink, parentHasInlineSiblings)
      }

      if (node.type === 'element' && node.tagName === 'img') {
        const props = { ...(node.properties ?? {}) }
        const rawSrc = typeof props.src === 'string' ? props.src.trim() : ''
        const themeHint = extractThemeHashHint(rawSrc)
        if (themeHint && themeHint !== resolvedTheme) {
          return null
        }

        const isRemote = isRemoteHttpUrl(rawSrc)
        if (isRemote && !allowRemoteImages) {
          blockedCounter.count += 1
          props['data-remote-blocked'] = 'true'
        }

        if (inLink) {
          props['data-inside-link'] = 'true'
        }

        const widthPx = parseNumericPx(props.width)
        const heightPx = parseNumericPx(props.height)
        const fullWidth = isLargePercentWidth(props.width) || (widthPx !== null && widthPx >= 240)
        const isBadgeHost = isRemote && BADGE_HOSTS.has(extractHostLabel(rawSrc).toLowerCase())
        const isSmallHeight = heightPx !== null && heightPx <= 36
        const isInline = !fullWidth && (parentHasInlineSiblings || isBadgeHost || isSmallHeight)
        if (isInline) {
          props['data-inline-image'] = 'true'
        }

        return { ...node, properties: props }
      }

      if (node.children && node.children.length > 0) {
        const isLinkEl = node.type === 'element' && node.tagName === 'a'
        const nextInLink = inLink || isLinkEl
        const summary = countMeaningfulChildren(node.children)
        const isInlineContainer =
          node.type === 'element' &&
          (node.tagName === 'p' ||
            node.tagName === 'span' ||
            node.tagName === 'li' ||
            node.tagName === 'td' ||
            node.tagName === 'th')
        const childrenHaveInlineSiblings = isLinkEl
          ? parentHasInlineSiblings || summary.nonBlankText || summary.elementCount > 1
          : isInlineContainer
            ? summary.nonBlankText || summary.elementCount > 1
            : false

        const nextChildren: HastNode[] = []
        for (const child of node.children) {
          const transformed = transformNode(child, nextInLink, childrenHaveInlineSiblings)
          if (transformed) nextChildren.push(transformed)
        }
        return { ...node, children: nextChildren }
      }

      return node
    }

    if (tree.children) {
      const nextRootChildren: HastNode[] = []
      for (const child of tree.children) {
        const transformed = transformNode(child, false, false)
        if (transformed) nextRootChildren.push(transformed)
      }
      tree.children = nextRootChildren
    }
  }
}

function useResolvedAppTheme(): ResolvedTheme {
  const themeMode = useAppStore((s) => s.settings.theme)
  const [resolved, setResolved] = useState<ResolvedTheme>(() => resolveTheme(themeMode))

  useEffect(() => {
    setResolved(resolveTheme(themeMode))
    if (themeMode !== 'system' || typeof window === 'undefined' || !window.matchMedia) {
      return
    }
    const mql = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => setResolved(mql.matches ? 'dark' : 'light')
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [themeMode])

  return resolved
}

const MarkdownCodeBlock = React.memo(function MarkdownCodeBlock({
  rawCode,
  rawLang,
  onTerminalCommand
}: {
  rawCode: string
  rawLang?: string
  onTerminalCommand?: (command: string) => void
}) {
  const { locale, t } = useI18n()
  const [copied, setCopied] = useState(false)

  const { html, displayLang } = useMemo(() => {
    const cleanLang = (rawLang || '').trim().toLowerCase()
    const mapped = LANG_ALIAS[cleanLang] ?? cleanLang
    if (!rawCode) return { html: '', displayLang: cleanLang }

    try {
      if (mapped && hljs.getLanguage(mapped)) {
        const res = hljs.highlight(rawCode, { language: mapped, ignoreIllegals: true })
        return { html: res.value, displayLang: cleanLang || mapped }
      }
      if (!mapped && rawCode.length <= 12000) {
        const auto = hljs.highlightAuto(rawCode)
        if (auto.relevance >= 3) {
          return { html: auto.value, displayLang: auto.language || '' }
        }
      }
    } catch {
      // Fall back to escaped plain text
    }
    return { html: escapeHtml(rawCode), displayLang: cleanLang }
  }, [rawCode, rawLang])

  const handleCopy = () => {
    void window.gitDesktop.copyToClipboard(rawCode)
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }

  return (
    <div className="group relative my-2 overflow-hidden rounded-lg border border-border-subtle bg-bg-sidebar text-left">
      <div className="flex h-7 items-center justify-between gap-2 border-b border-border-subtle bg-bg-sidebar px-3">
        <span className="min-w-0 truncate font-mono text-[10.5px] uppercase tracking-wider text-fg-subtle select-none">
          {displayLang || 'code'}
        </span>
        <div className="flex shrink-0 items-center gap-0.5 select-none">
          {onTerminalCommand &&
            /^(shell|bash|sh|zsh|pwsh|powershell|ps1)$/.test(displayLang) &&
            rawCode.trim() &&
            !/[\x00-\x1f\x7f-\x9f]/.test(rawCode) && (
              <Button type="button" size="xs" variant="ghost" onClick={() => onTerminalCommand(rawCode)}>
                <Terminal className="h-3 w-3 shrink-0" />
                {t.ai.assistantInsertTerminal}
              </Button>
            )}
          <Button type="button" size="xs" variant="ghost" onClick={handleCopy}>
            {copied ? (
              <>
                <Check className="h-3 w-3 shrink-0 text-status-added" />
                <span className="text-status-added">{locale === 'en-US' ? 'Copied' : '已复制'}</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3 shrink-0" />
                <span>{locale === 'en-US' ? 'Copy' : '复制'}</span>
              </>
            )}
          </Button>
        </div>
      </div>
      <pre className="code-diff-text overflow-x-auto p-3 m-0 text-[12px] leading-[1.6] text-fg-primary">
        <code className="font-code" dangerouslySetInnerHTML={{ __html: html }} />
      </pre>
    </div>
  )
})

type GithubAlertKind = 'NOTE' | 'TIP' | 'IMPORTANT' | 'WARNING' | 'CAUTION'

const GITHUB_ALERT_META: Record<
  GithubAlertKind,
  {
    zh: string
    en: string
    Icon: typeof Info
    borderCls: string
    bgCls: string
    titleCls: string
  }
> = {
  NOTE: {
    zh: '注',
    en: 'Note',
    Icon: Info,
    borderCls: 'border-l-status-renamed',
    bgCls: 'bg-status-renamedBg',
    titleCls: 'text-status-renamed'
  },
  TIP: {
    zh: '提示',
    en: 'Tip',
    Icon: Lightbulb,
    borderCls: 'border-l-status-added',
    bgCls: 'bg-status-addedBg',
    titleCls: 'text-status-added'
  },
  IMPORTANT: {
    zh: '重要',
    en: 'Important',
    Icon: MessageSquareWarning,
    borderCls: 'border-l-accent',
    bgCls: 'bg-accent-soft',
    titleCls: 'text-accent'
  },
  WARNING: {
    zh: '警告',
    en: 'Warning',
    Icon: AlertTriangle,
    borderCls: 'border-l-status-modified',
    bgCls: 'bg-status-modifiedBg',
    titleCls: 'text-status-modified'
  },
  CAUTION: {
    zh: '注意',
    en: 'Caution',
    Icon: OctagonAlert,
    borderCls: 'border-l-status-deleted',
    bgCls: 'bg-status-deletedBg',
    titleCls: 'text-status-deleted'
  }
}

const ALERT_MARKER_RE = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]*\r?\n|[ \t]*$)/i

function extractGithubAlert(
  children: React.ReactNode
): { kind: GithubAlertKind; bodyNodes: React.ReactNode[] } | null {
  const nodes = React.Children.toArray(children).filter(
    (n) => !(typeof n === 'string' && n.trim() === '')
  )
  if (nodes.length === 0) return null

  const first = nodes[0]
  if (!React.isValidElement<{ children?: React.ReactNode }>(first)) return null

  const firstChildren = React.Children.toArray(first.props.children)
  if (firstChildren.length === 0 || typeof firstChildren[0] !== 'string') return null

  const match = firstChildren[0].match(ALERT_MARKER_RE)
  if (!match) return null

  const kind = match[1].toUpperCase() as GithubAlertKind
  const remainder = firstChildren[0].slice(match[0].length)
  const nextFirstChildren: React.ReactNode[] = []
  if (remainder.length > 0) nextFirstChildren.push(remainder)
  let droppedBr = false
  for (let i = 1; i < firstChildren.length; i += 1) {
    const item = firstChildren[i]
    if (
      nextFirstChildren.length === 0 &&
      React.isValidElement(item) &&
      item.type === 'br'
    ) {
      droppedBr = true
      continue
    }
    if (droppedBr && nextFirstChildren.length === 0 && typeof item === 'string') {
      droppedBr = false
      const trimmed = item.replace(/^\r?\n/, '')
      if (trimmed.length > 0) nextFirstChildren.push(trimmed)
      continue
    }
    nextFirstChildren.push(item)
  }

  const bodyNodes: React.ReactNode[] = []
  if (nextFirstChildren.length > 0) {
    bodyNodes.push(React.cloneElement(first, { key: first.key ?? 'alert-first' }, nextFirstChildren))
  }
  bodyNodes.push(...nodes.slice(1))
  return { kind, bodyNodes }
}

/**
 * react-markdown keeps the source's line breaks as `"\n"` text nodes between block children
 * (between `<li>`s, and around the `<p>` / nested list inside a loose list item). List items use
 * `whitespace-pre-line` so soft line breaks inside their text show up, but that also turns each of
 * those formatting newlines into an empty line. Dropping whitespace-only text between blocks
 * removes the gaps and leaves the item's own text (and its line breaks) untouched.
 */
const BLOCK_TAGS = new Set([
  'p',
  'ul',
  'ol',
  'li',
  'pre',
  'blockquote',
  'table',
  'hr',
  'div',
  'details',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6'
])

/** Overridden elements carry their hast node (react-markdown `passNode`); plain ones are tag strings */
function isBlockChild(child: React.ReactNode): boolean {
  if (!React.isValidElement<{ node?: { tagName?: string } }>(child)) return false
  const tag = typeof child.type === 'string' ? child.type : child.props.node?.tagName
  return tag !== undefined && BLOCK_TAGS.has(tag)
}

function stripBlankText(children: React.ReactNode): React.ReactNode[] {
  const list = React.Children.toArray(children)
  return list.filter((child, i) => {
    if (typeof child !== 'string' || child.trim() !== '') return true
    // Keep spaces between inline content ("**a** **b**"); drop them next to a block or at an edge
    const prev = list[i - 1]
    const next = list[i + 1]
    return !(prev === undefined || next === undefined || isBlockChild(prev) || isBlockChild(next))
  })
}

export interface MarkdownHeading {
  id: string
  level: 1 | 2 | 3 | 4 | 5 | 6
  text: string
}

function extractHastHeadingText(node: HastNode): string {
  if (node.type === 'text') return node.value ?? ''
  if (node.type === 'element' && node.tagName === 'img') {
    return typeof node.properties?.alt === 'string' ? node.properties.alt : ''
  }
  if (!node.children || node.children.length === 0) return ''
  let text = ''
  for (const child of node.children) {
    text += extractHastHeadingText(child)
  }
  return text
}

function createHeadingCollectorPlugin(collector: { items: MarkdownHeading[] }) {
  return () => (tree: HastNode) => {
    const items: MarkdownHeading[] = []
    const visit = (node: HastNode) => {
      if (
        node.type === 'element' &&
        typeof node.tagName === 'string' &&
        /^h([1-6])$/.test(node.tagName)
      ) {
        const id = typeof node.properties?.id === 'string' ? node.properties.id.trim() : ''
        const text = extractHastHeadingText(node).replace(/\s+/g, ' ').trim()
        if (id && text) {
          items.push({
            id,
            level: Number(node.tagName[1]) as 1 | 2 | 3 | 4 | 5 | 6,
            text
          })
        }
        return
      }
      if (node.children) {
        for (const child of node.children) visit(child)
      }
    }
    visit(tree)
    collector.items = items
  }
}

function areHeadingsEqual(a: MarkdownHeading[], b: MarkdownHeading[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].id !== b[i].id || a[i].level !== b[i].level || a[i].text !== b[i].text) {
      return false
    }
  }
  return true
}

export function scrollToAnchor(
  container: HTMLElement | null,
  rawHash: string,
  options?: {
    scrollContainer?: HTMLElement | null
    behavior?: ScrollBehavior
    offsetTop?: number
  }
): string | null {
  if (!container) return null
  const rawId = rawHash.replace(/^#/, '')
  if (!rawId) return null
  let decoded = rawId
  try {
    decoded = decodeURIComponent(rawId)
  } catch {
    // Keep raw id when percent-encoding is malformed
  }

  let target: HTMLElement | null = null
  const candidates = container.querySelectorAll<HTMLElement>('[id]')
  const lowerTarget = decoded.toLowerCase()
  for (const el of candidates) {
    if (el.id === decoded) {
      target = el
      break
    }
    if (!target && el.id.toLowerCase() === lowerTarget) {
      target = el
    }
  }
  if (!target) return null

  let ancestor = target.parentElement
  while (ancestor && ancestor !== container) {
    if (ancestor instanceof HTMLDetailsElement && !ancestor.open) {
      ancestor.open = true
    }
    ancestor = ancestor.parentElement
  }

  const reducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const behavior: ScrollBehavior = reducedMotion ? 'auto' : (options?.behavior ?? 'smooth')

  const scrollContainer = options?.scrollContainer
  if (scrollContainer) {
    const offsetTop = options?.offsetTop ?? 16
    const targetTop =
      target.getBoundingClientRect().top -
      scrollContainer.getBoundingClientRect().top +
      scrollContainer.scrollTop -
      offsetTop
    scrollContainer.scrollTo({ top: Math.max(0, targetTop), behavior })
  } else {
    target.scrollIntoView({ behavior, block: 'start' })
  }
  return target.id
}

interface MarkdownComponentsOptions {
  onZoomImage: (src: string, alt: string) => void
  locale: string
  resolvedTheme: ResolvedTheme
  containerRef: React.RefObject<HTMLDivElement | null>
  repoPath?: string
  basePath?: string
  preserveSoftBreaks?: boolean
  onReference?: (reference: string) => boolean
  onTerminalCommand?: (command: string) => void
  onAllowRemoteImages?: () => void
  onOpenRelativeLink?: (relPath: string, hash?: string) => void
  onHashLinkClick?: (hash: string) => void
  bareForgeReferences?: boolean
  ciLogReferences?: boolean
}

function createMarkdownComponents(options: MarkdownComponentsOptions): Components {
  const {
    onZoomImage,
    locale,
    resolvedTheme,
    containerRef,
    repoPath,
    basePath,
    preserveSoftBreaks = true,
    onReference,
    onTerminalCommand,
    onAllowRemoteImages,
    onOpenRelativeLink,
    onHashLinkClick,
    bareForgeReferences = false,
    ciLogReferences = false
  } = options

  const isEn = locale === 'en-US'

  const references = (children: React.ReactNode, inlineCode = false) => {
    if (!onReference) return children
    return React.Children.map(children, (child) => {
      if (typeof child !== 'string') return child
      const parts = child.split(
        /(\b(?:PR|Issue)\s+#\d+\b|#\d+\b|\bL[1-9]\d{0,6}\b|\b[0-9a-f]{7,64}\b|(?<![\w./-])(?:[\w.@()-]+\/)+[\w.@()-]+\.[\w-]+(?::[1-9]\d*(?:[-–][1-9]\d*)?)?|(?<![\w./-])[\w.-]+\.[\w-]+:[1-9]\d*(?:[-–][1-9]\d*)?)/gi
      )
      return parts.map((part, index) => {
        const isMatch = index % 2 === 1
        const isCiLine = /^L[1-9]\d{0,6}$/.test(part)
        const shouldLink =
          (isMatch &&
            (!part.startsWith('#') || bareForgeReferences) &&
            (!isCiLine || ciLogReferences)) ||
          (inlineCode && parts.length === 1 && /^[\w.-]+\.[a-z][a-z0-9_-]*$/i.test(part))
        return shouldLink ? (
          <span
            key={index}
            role="button"
            tabIndex={0}
            className={cn(
              'cursor-pointer whitespace-normal text-accent [overflow-wrap:anywhere] hover:underline focus-visible:outline-none focus-visible:underline',
              !inlineCode && 'rounded bg-bg-hover px-0.5'
            )}
            onClick={() => onReference(part)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onReference(part)
              }
            }}
          >
            {part}
          </span>
        ) : (
          part
        )
      })
    })
  }

  return {
    div: ({ children, ...rest }) => {
      const alignCls = resolveAlignClass((rest as { align?: string }).align)
      return <div className={cn('space-y-2.5', alignCls)}>{stripBlankText(children)}</div>
    },
    h1: ({ id, children, ...rest }) => (
      <h1
        id={id}
        className={cn(
          'scroll-mt-4 text-base font-semibold text-fg-primary border-b border-border-subtle pb-1.5 mt-3 first:mt-0',
          resolveAlignClass((rest as { align?: string }).align)
        )}
      >
        {children}
      </h1>
    ),
    h2: ({ id, children, ...rest }) => (
      <h2
        id={id}
        className={cn(
          'scroll-mt-4 text-sm font-semibold text-fg-primary border-b border-border-subtle pb-1 mt-3 first:mt-0',
          resolveAlignClass((rest as { align?: string }).align)
        )}
      >
        {children}
      </h2>
    ),
    h3: ({ id, children, ...rest }) => (
      <h3
        id={id}
        className={cn(
          'scroll-mt-4 text-xs font-semibold text-fg-primary mt-2.5 first:mt-0',
          resolveAlignClass((rest as { align?: string }).align)
        )}
      >
        {children}
      </h3>
    ),
    h4: ({ id, children, ...rest }) => (
      <h4
        id={id}
        className={cn(
          'scroll-mt-4 text-xs font-semibold text-fg-secondary mt-2 first:mt-0',
          resolveAlignClass((rest as { align?: string }).align)
        )}
      >
        {children}
      </h4>
    ),
    h5: ({ id, children, ...rest }) => (
      <h5
        id={id}
        className={cn(
          'scroll-mt-4 text-2xs font-semibold text-fg-secondary mt-2 first:mt-0',
          resolveAlignClass((rest as { align?: string }).align)
        )}
      >
        {children}
      </h5>
    ),
    h6: ({ id, children, ...rest }) => (
      <h6
        id={id}
        className={cn(
          'scroll-mt-4 text-2xs font-semibold text-fg-muted mt-2 first:mt-0',
          resolveAlignClass((rest as { align?: string }).align)
        )}
      >
        {children}
      </h6>
    ),
    p: ({ children, ...rest }) => (
      <p
        className={cn(
          preserveSoftBreaks ? 'whitespace-pre-line' : 'whitespace-normal',
          'leading-relaxed text-fg-primary',
          resolveAlignClass((rest as { align?: string }).align)
        )}
      >
        {references(children)}
      </p>
    ),
    ul: ({ children }) => <ul className="list-disc pl-5 space-y-1 text-left">{stripBlankText(children)}</ul>,
    ol: ({ children }) => (
      <ol className="list-decimal pl-5 space-y-1 text-left">{stripBlankText(children)}</ol>
    ),
    li: ({ children }) => (
      <li
        className={cn(
          preserveSoftBreaks ? 'whitespace-pre-line' : 'whitespace-normal',
          'leading-relaxed [&>p+*]:mt-1'
        )}
      >
        {references(stripBlankText(children))}
      </li>
    ),
    details: ({ open, children }) => (
      <details
        open={Boolean(open)}
        className="my-2 rounded-lg border border-border-subtle bg-bg-sidebar px-3 py-2 text-left [&[open]>summary]:mb-2"
      >
        {stripBlankText(children)}
      </details>
    ),
    summary: ({ children }) => (
      <summary className="cursor-pointer select-none font-medium text-fg-primary hover:text-accent">
        {children}
      </summary>
    ),
    kbd: ({ children }) => (
      <kbd className="inline-block rounded border border-border-default bg-bg-surface px-1.5 py-0.5 font-mono text-[11px] leading-tight text-fg-primary">
        {children}
      </kbd>
    ),
    blockquote: ({ children }) => {
      const alert = extractGithubAlert(children)
      if (alert) {
        const meta = GITHUB_ALERT_META[alert.kind]
        const AlertIcon = meta.Icon
        return (
          <div
            className={cn(
              'my-2 rounded-r-lg border border-border-subtle border-l-[3px] px-3.5 py-2.5 space-y-1.5 text-left',
              meta.borderCls,
              meta.bgCls
            )}
          >
            <div className={cn('flex items-center gap-1.5 text-xs font-semibold', meta.titleCls)}>
              <AlertIcon className="h-3.5 w-3.5 shrink-0" />
              <span>{isEn ? meta.en : meta.zh}</span>
            </div>
            {alert.bodyNodes.length > 0 && (
              <div className="whitespace-normal space-y-1.5 text-fg-primary">
                {stripBlankText(alert.bodyNodes)}
              </div>
            )}
          </div>
        )
      }
      return (
        <blockquote className="whitespace-normal space-y-1.5 rounded-r border-l-2 border-accent bg-bg-sidebar px-3 py-1 text-left text-fg-secondary">
          {stripBlankText(children)}
        </blockquote>
      )
    },
    hr: () => <hr className="border-border-subtle my-3" />,
    a: ({ href, title, children }) => {
      const trimmedHref = href?.trim()
      const handleClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
        e.preventDefault()
        if (!trimmedHref) return
        if (trimmedHref.startsWith('#')) {
          if (onHashLinkClick) {
            onHashLinkClick(trimmedHref)
          } else {
            scrollToAnchor(containerRef.current, trimmedHref)
          }
          return
        }
        if (/^https?:\/\//i.test(trimmedHref)) {
          void window.gitDesktop.openExternalUrl(trimmedHref)
          return
        }
        if (onOpenRelativeLink) {
          const relPath = resolveRepoRelativePath(basePath, trimmedHref)
          if (relPath) {
            const { hash } = splitHrefParts(trimmedHref)
            onOpenRelativeLink(relPath, hash || undefined)
          }
        }
      }

      return (
        <a
          href={trimmedHref}
          title={title}
          onClick={handleClick}
          className="text-accent underline underline-offset-2 hover:opacity-85 cursor-pointer"
        >
          {children}
        </a>
      )
    },
    pre: ({ children }) => {
      const child = React.Children.toArray(children)[0]
      if (React.isValidElement<{ className?: string; children?: React.ReactNode }>(child)) {
        const cls = child.props.className || ''
        const langMatch = cls.match(/language-([\w+-]+)/i)
        const rawCode = String(child.props.children ?? '').replace(/\n$/, '')
        if (langMatch?.[1]?.toLowerCase() === 'mermaid') {
          return <MermaidBlock rawCode={rawCode} resolvedTheme={resolvedTheme} />
        }
        return (
          <MarkdownCodeBlock
            rawCode={rawCode}
            rawLang={langMatch?.[1]}
            onTerminalCommand={onTerminalCommand}
          />
        )
      }
      return (
        <pre className="code-diff-text overflow-x-auto rounded-lg border border-border-subtle bg-bg-sidebar p-3 text-left font-code text-[12px] leading-[1.6] text-fg-primary">
          {children}
        </pre>
      )
    },
    code: ({ className: codeClass, children }) => {
      const isBlock = Boolean(codeClass)
      if (isBlock) {
        return <code className={cn('font-code', codeClass)}>{children}</code>
      }
      return (
        <code className="rounded bg-bg-hover px-1.5 py-0.5 font-code text-[11px] text-fg-primary [overflow-wrap:anywhere]">
          {references(children, true)}
        </code>
      )
    },
    table: ({ children }) => (
      <div className="overflow-x-auto my-2">
        <table className="w-full border-collapse text-left text-2xs border border-border-default">
          {children}
        </table>
      </div>
    ),
    th: ({ children, colSpan, rowSpan, ...rest }) => {
      const widthCss = parseDimensionCss((rest as { width?: unknown }).width)
      return (
        <th
          colSpan={colSpan}
          rowSpan={rowSpan}
          style={widthCss ? { width: widthCss } : undefined}
          className={cn(
            'border border-border-subtle bg-bg-sidebar px-2.5 py-1.5 font-semibold text-fg-primary',
            resolveAlignClass((rest as { align?: string }).align)
          )}
        >
          {children}
        </th>
      )
    },
    td: ({ children, colSpan, rowSpan, ...rest }) => {
      const widthCss = parseDimensionCss((rest as { width?: unknown }).width)
      return (
        <td
          colSpan={colSpan}
          rowSpan={rowSpan}
          style={widthCss ? { width: widthCss } : undefined}
          className={cn(
            'border border-border-subtle px-2.5 py-1.5 align-top text-fg-secondary',
            resolveAlignClass((rest as { align?: string }).align)
          )}
        >
          {children}
        </td>
      )
    },
    img: ({ src, alt, title, width, height, ...rest }) => {
      const rawSrc = typeof src === 'string' ? src.trim() : ''
      if (!rawSrc) return null

      const dataProps = rest as Record<string, unknown>
      const isRemoteBlocked = dataProps['data-remote-blocked'] === 'true'
      const isInsideLink = dataProps['data-inside-link'] === 'true'
      const isInlineImage = dataProps['data-inline-image'] === 'true'

      if (isRemoteBlocked) {
        const host = extractHostLabel(rawSrc)
        const label = alt?.trim() || host
        const blockedTitle = isEn
          ? `Remote image blocked for privacy (${host})`
          : `已为隐私保护阻止外链图片（${host}）`

        if (isInlineImage || isInsideLink) {
          if (!isInsideLink && onAllowRemoteImages) {
            return (
              <button
                type="button"
                title={blockedTitle}
                onClick={onAllowRemoteImages}
                className="inline-flex items-center gap-1 rounded border border-border-subtle bg-bg-sidebar px-1.5 py-0.5 text-[11px] leading-[1.35] text-fg-muted align-middle my-0.5 mx-0.5 hover:border-accent hover:text-fg-primary transition-colors cursor-pointer"
              >
                <ImageOff className="h-3 w-3 shrink-0" />
                <span className="max-w-[180px] truncate">{label}</span>
              </button>
            )
          }
          return (
            <span
              title={blockedTitle}
              className="inline-flex items-center gap-1 rounded border border-border-subtle bg-bg-sidebar px-1.5 py-0.5 text-[11px] leading-[1.35] text-fg-muted align-middle my-0.5 mx-0.5 no-underline"
            >
              <ImageOff className="h-3 w-3 shrink-0" />
              <span className="max-w-[180px] truncate">{label}</span>
            </span>
          )
        }

        return (
          <span
            title={blockedTitle}
            className="my-2 flex w-full items-center justify-between gap-3 rounded-lg border border-dashed border-border-default bg-bg-sidebar px-3 py-2 text-left text-xs text-fg-muted"
          >
            <span className="flex min-w-0 items-start gap-2">
              <span className="flex h-[1lh] shrink-0 items-center">
                <ImageOff className="h-3.5 w-3.5 shrink-0" />
              </span>
              <span className="min-w-0 truncate">
                {alt?.trim() ? `${alt.trim()} · ${host}` : blockedTitle}
              </span>
            </span>
            {onAllowRemoteImages && (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  onAllowRemoteImages()
                }}
                className="shrink-0 rounded border border-border-default bg-bg-surface px-2 py-0.5 text-2xs font-medium text-fg-primary hover:border-accent hover:text-accent transition-colors"
              >
                {isEn ? 'Load remote images' : '加载外链图片'}
              </button>
            )}
          </span>
        )
      }

      let resolvedSrc: string | null = null
      if (isRemoteHttpUrl(rawSrc)) {
        resolvedSrc = rawSrc.startsWith('//') ? `https:${rawSrc}` : rawSrc
      } else if (rawSrc.toLowerCase().startsWith(`${REPO_ASSET_PROTOCOL}:`)) {
        resolvedSrc = rawSrc
      } else if (repoPath) {
        const relPath = resolveRepoRelativePath(basePath, rawSrc)
        if (relPath) {
          resolvedSrc = buildRepoAssetUrl(repoPath, relPath)
        }
      }

      if (!resolvedSrc) return null

      const widthCss = parseDimensionCss(width)
      const heightCss = parseDimensionCss(height)
      const widthPx = parseNumericPx(width)
      const isSvgAsset = /\.svg(?:[?#]|$)/i.test(rawSrc)
      const hasFixedPixelSize = widthPx !== null && widthPx <= 320
      const inlineStyle: React.CSSProperties | undefined =
        widthCss || heightCss
          ? {
              ...(widthCss ? { width: widthCss } : {}),
              ...(heightCss ? { height: heightCss } : {})
            }
          : undefined

      const isStandaloneShowcase = !isInlineImage && !isSvgAsset && !hasFixedPixelSize

      return (
        <img
          src={resolvedSrc}
          alt={alt || ''}
          title={title}
          loading="lazy"
          referrerPolicy="no-referrer"
          style={inlineStyle}
          onClick={
            isInsideLink
              ? undefined
              : () => onZoomImage(resolvedSrc, alt || '')
          }
          className={cn(
            'inline-block align-middle max-w-full',
            !heightCss && 'h-auto',
            isInlineImage
              ? 'mx-0.5 my-0.5'
              : isStandaloneShowcase
                ? cn(
                    'my-1.5 rounded-lg border border-border-subtle object-contain',
                    !heightCss && !widthCss && 'max-h-[420px]'
                  )
                : 'my-1.5 object-contain',
            !isInsideLink && 'cursor-zoom-in transition-opacity hover:opacity-95'
          )}
        />
      )
    }
  }
}

export interface MarkdownBodyProps {
  content: string
  className?: string
  onReference?: (reference: string) => boolean
  onTerminalCommand?: (command: string) => void
  bareForgeReferences?: boolean
  ciLogReferences?: boolean
  repoPath?: string
  basePath?: string
  preserveSoftBreaks?: boolean
  allowRemoteImages?: boolean
  onBlockedRemoteImagesChange?: (count: number) => void
  onAllowRemoteImages?: () => void
  onOpenRelativeLink?: (relPath: string, hash?: string) => void
  onHeadingsChange?: (headings: MarkdownHeading[]) => void
  onHashLinkClick?: (hash: string) => void
}

export const MarkdownBody = React.memo(function MarkdownBody({
  content,
  className,
  onReference,
  onTerminalCommand,
  bareForgeReferences,
  ciLogReferences,
  repoPath,
  basePath,
  preserveSoftBreaks = true,
  allowRemoteImages = true,
  onBlockedRemoteImagesChange,
  onAllowRemoteImages,
  onOpenRelativeLink,
  onHeadingsChange,
  onHashLinkClick
}: MarkdownBodyProps) {
  const { locale } = useI18n()
  const resolvedTheme = useResolvedAppTheme()
  const containerRef = useRef<HTMLDivElement | null>(null)
  const blockedCounterRef = useRef({ count: 0 })
  const headingsCollectorRef = useRef<{ items: MarkdownHeading[] }>({ items: [] })
  const lastReportedHeadingsRef = useRef<MarkdownHeading[] | null>(null)
  const [zoomed, setZoomed] = useState<{ src: string; alt: string } | null>(null)
  const collectHeadings = Boolean(onHeadingsChange)

  const rehypePlugins = useMemo(
    () => [
      rehypeRaw,
      [rehypeSanitize, SANITIZE_SCHEMA] as [typeof rehypeSanitize, SanitizeSchema],
      rehypeSlug,
      createMarkdownMediaPlugin(resolvedTheme, allowRemoteImages, blockedCounterRef.current),
      ...(collectHeadings ? [createHeadingCollectorPlugin(headingsCollectorRef.current)] : [])
    ],
    [resolvedTheme, allowRemoteImages, collectHeadings]
  )

  const components = useMemo(
    () =>
      createMarkdownComponents({
        onZoomImage: (src, alt) => setZoomed({ src, alt }),
        locale,
        resolvedTheme,
        containerRef,
        repoPath,
        basePath,
        preserveSoftBreaks,
        onReference,
        onTerminalCommand,
        onAllowRemoteImages,
        onOpenRelativeLink,
        onHashLinkClick,
        bareForgeReferences,
        ciLogReferences
      }),
    [
      locale,
      resolvedTheme,
      repoPath,
      basePath,
      preserveSoftBreaks,
      onReference,
      onTerminalCommand,
      onAllowRemoteImages,
      onOpenRelativeLink,
      onHashLinkClick,
      bareForgeReferences,
      ciLogReferences
    ]
  )

  useEffect(() => {
    if (!onBlockedRemoteImagesChange) return
    onBlockedRemoteImagesChange(content.trim() ? blockedCounterRef.current.count : 0)
  }, [content, rehypePlugins, onBlockedRemoteImagesChange])

  useEffect(() => {
    if (!onHeadingsChange) return
    const next = content.trim() ? [...headingsCollectorRef.current.items] : []
    if (
      lastReportedHeadingsRef.current === null ||
      !areHeadingsEqual(lastReportedHeadingsRef.current, next)
    ) {
      lastReportedHeadingsRef.current = next
      onHeadingsChange(next)
    }
  }, [content, rehypePlugins, onHeadingsChange])

  if (!content.trim()) {
    return null
  }

  return (
    <>
      <div
        ref={containerRef}
        className={cn(
          'selectable min-w-0 text-xs leading-relaxed text-fg-primary space-y-2.5 [overflow-wrap:anywhere]',
          className
        )}
      >
        <ReactMarkdown
          remarkPlugins={REMARK_PLUGINS}
          rehypePlugins={rehypePlugins}
          urlTransform={markdownUrlTransform}
          components={components}
        >
          {content}
        </ReactMarkdown>
      </div>

      {/* Lightbox preview for clicked Markdown images */}
      {zoomed && (
        <div
          onClick={() => setZoomed(null)}
          className="ui-overlay-anim fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-6 cursor-zoom-out"
        >
          <button
            type="button"
            onClick={() => setZoomed(null)}
            className="absolute right-5 top-5 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80"
          >
            <X className="h-4 w-4" />
          </button>
          <img
            src={zoomed.src}
            alt={zoomed.alt}
            referrerPolicy="no-referrer"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90vh] max-w-[92vw] rounded-lg border border-white/15 shadow-modal object-contain cursor-default"
          />
        </div>
      )}
    </>
  )
})
