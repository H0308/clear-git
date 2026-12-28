import React, { useMemo, useState } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import hljs from 'highlight.js'
import {
  AlertTriangle,
  Check,
  Copy,
  Info,
  Lightbulb,
  MessageSquareWarning,
  OctagonAlert,
  Terminal,
  X
} from 'lucide-react'
import { useI18n } from '@renderer/hooks/useI18n'
import { cn } from '@renderer/utils/cn'
import { Button } from './primitives'

const REMARK_PLUGINS = [remarkGfm]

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
    <div className="group relative my-2 overflow-hidden rounded-lg border border-border-subtle bg-bg-sidebar">
      <div className="flex h-7 items-center justify-between gap-2 border-b border-border-subtle bg-bg-sidebar/80 px-3">
        <span className="min-w-0 truncate font-mono text-[10.5px] uppercase tracking-wider text-fg-subtle select-none">
          {displayLang || 'code'}
        </span>
        <div className="flex shrink-0 items-center gap-0.5 select-none">
          {onTerminalCommand && /^(shell|bash|sh|zsh|pwsh|powershell|ps1)$/.test(displayLang) &&
            rawCode.trim() && !/[\x00-\x1f\x7f-\x9f]/.test(rawCode) && (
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

/**
 * Safely converts common GitHub/Gitee/GitLab inline HTML (like pasted `<img ... src="https://..." />`
 * and `<br/>`) into standard Markdown outside of fenced code blocks & inline code spans,
 * keeping react-markdown 100% XSS-safe without enabling raw HTML execution.
 */
function normalizeSafeHtmlToMarkdown(raw: string): string {
  // Split by fenced code blocks (```...``` or ~~~...~~~) so code samples stay untouched
  const segments = raw.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/g)
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg
      // Split by inline code spans (`...`)
      return seg
        .split(/(`[^`\n]+`)/g)
        .map((part, pIdx) => {
          if (pIdx % 2 === 1) return part
          return part
            .replace(/<!--[\s\S]*?-->/g, '')
            .replace(/<img\b([^>]*?)\/?>/gi, (full, attrs: string) => {
              const srcMatch =
                attrs.match(/\bsrc\s*=\s*"([^"]+)"/i) || attrs.match(/\bsrc\s*=\s*'([^']+)'/i)
              const src = srcMatch?.[1]?.trim()
              if (!src || !/^https?:\/\//i.test(src)) return full
              const altMatch =
                attrs.match(/\balt\s*=\s*"([^"]*)"/i) || attrs.match(/\balt\s*=\s*'([^']*)'/i)
              const alt = (altMatch?.[1] ?? 'image').replace(/[\[\]]/g, '')
              return `\n\n![${alt}](${src})\n\n`
            })
            .replace(/<br\s*\/?>/gi, '  \n')
            .replace(/<summary[^>]*>([\s\S]*?)<\/summary>/gi, '\n**$1**\n\n')
            .replace(/<\/?details[^>]*>/gi, '\n')
            .replace(/\n{3,}/g, '\n\n')
        })
        .join('')
    })
    .join('')
}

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

function createMarkdownComponents(
  onZoomImage: (src: string, alt: string) => void,
  locale: string,
  onReference?: (reference: string) => boolean,
  onTerminalCommand?: (command: string) => void,
  bareForgeReferences = false,
  ciLogReferences = false
): Components {
  const references = (children: React.ReactNode, inlineCode = false) => {
    if (!onReference) return children
    return React.Children.map(children, (child) => {
      if (typeof child !== 'string') return child
      const parts = child.split(/(\b(?:PR|Issue)\s+#\d+\b|#\d+\b|\bL[1-9]\d{0,6}\b|\b[0-9a-f]{7,64}\b|(?<![\w./-])(?:[\w.@()-]+\/)+[\w.@()-]+\.[\w-]+(?::[1-9]\d*(?:[-–][1-9]\d*)?)?|(?<![\w./-])[\w.-]+\.[\w-]+:[1-9]\d*(?:[-–][1-9]\d*)?)/gi)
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
        ) : part
      })
    })
  }
  return {
    h1: ({ children }) => (
      <h1 className="text-base font-semibold text-fg-primary border-b border-border-subtle pb-1.5 mt-3 first:mt-0">
        {children}
      </h1>
    ),
    h2: ({ children }) => (
      <h2 className="text-sm font-semibold text-fg-primary border-b border-border-subtle pb-1 mt-3 first:mt-0">
        {children}
      </h2>
    ),
    h3: ({ children }) => (
      <h3 className="text-xs font-semibold text-fg-primary mt-2.5 first:mt-0">{children}</h3>
    ),
    p: ({ children }) => (
      <p className="whitespace-pre-line leading-relaxed text-fg-primary/95">{references(children)}</p>
    ),
    ul: ({ children }) => <ul className="list-disc pl-5 space-y-1">{stripBlankText(children)}</ul>,
    ol: ({ children }) => (
      <ol className="list-decimal pl-5 space-y-1">{stripBlankText(children)}</ol>
    ),
    li: ({ children }) => (
      <li className="whitespace-pre-line leading-relaxed [&>p+*]:mt-1">
        {references(stripBlankText(children))}
      </li>
    ),
    blockquote: ({ children }) => {
      const alert = extractGithubAlert(children)
      if (alert) {
        const meta = GITHUB_ALERT_META[alert.kind]
        const AlertIcon = meta.Icon
        return (
          <div
            className={cn(
              'my-2 rounded-r-lg border border-border-subtle border-l-[3px] px-3.5 py-2.5 space-y-1.5',
              meta.borderCls,
              meta.bgCls
            )}
          >
            <div className={cn('flex items-center gap-1.5 text-xs font-semibold', meta.titleCls)}>
              <AlertIcon className="h-3.5 w-3.5 shrink-0" />
              <span>{locale === 'en-US' ? meta.en : meta.zh}</span>
            </div>
            {alert.bodyNodes.length > 0 && (
              <div className="whitespace-normal space-y-1.5 text-fg-primary/95">
                {stripBlankText(alert.bodyNodes)}
              </div>
            )}
          </div>
        )
      }
      return (
        <blockquote className="whitespace-normal space-y-1.5 rounded-r border-l-2 border-accent bg-bg-sidebar px-3 py-1 text-fg-secondary">
          {stripBlankText(children)}
        </blockquote>
      )
    },
    hr: () => <hr className="border-border-subtle my-3" />,
    a: ({ href, children }) => (
      <a
        href={href}
        onClick={(e) => {
          e.preventDefault()
          if (href && /^https?:\/\//i.test(href)) {
            void window.gitDesktop.openExternalUrl(href)
          }
        }}
        className="text-accent underline underline-offset-2 hover:opacity-85 cursor-pointer"
      >
        {children}
      </a>
    ),
    pre: ({ children }) => {
      const child = React.Children.toArray(children)[0]
      if (React.isValidElement<{ className?: string; children?: React.ReactNode }>(child)) {
        const cls = child.props.className || ''
        const langMatch = cls.match(/language-([\w+-]+)/i)
        const rawCode = String(child.props.children ?? '').replace(/\n$/, '')
        return <MarkdownCodeBlock rawCode={rawCode} rawLang={langMatch?.[1]} onTerminalCommand={onTerminalCommand} />
      }
      return (
        <pre className="code-diff-text overflow-x-auto rounded-lg border border-border-subtle bg-bg-sidebar p-3 font-code text-[12px] leading-[1.6] text-fg-primary">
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
    th: ({ children }) => (
      <th className="border border-border-subtle bg-bg-sidebar px-2.5 py-1.5 font-semibold text-fg-primary">
        {children}
      </th>
    ),
    td: ({ children }) => (
      <td className="border border-border-subtle px-2.5 py-1.5 text-fg-secondary">{children}</td>
    ),
    img: ({ src, alt }) => {
      if (!src) return null
      return (
        <img
          src={src}
          alt={alt || ''}
          loading="lazy"
          referrerPolicy="no-referrer"
          onClick={() => onZoomImage(src, alt || '')}
          className="max-w-full max-h-[420px] rounded-lg border border-border-subtle my-1.5 object-contain cursor-zoom-in transition-opacity hover:opacity-95"
        />
      )
    }
  }
}

export const MarkdownBody = React.memo(function MarkdownBody({
  content,
  className,
  onReference,
  onTerminalCommand,
  bareForgeReferences,
  ciLogReferences
}: {
  content: string
  className?: string
  onReference?: (reference: string) => boolean
  onTerminalCommand?: (command: string) => void
  bareForgeReferences?: boolean
  ciLogReferences?: boolean
}) {
  const { locale } = useI18n()
  const [zoomed, setZoomed] = useState<{ src: string; alt: string } | null>(null)

  const normalized = useMemo(() => normalizeSafeHtmlToMarkdown(content), [content])
  const components = useMemo(
    () =>
      createMarkdownComponents(
        (src, alt) => setZoomed({ src, alt }),
        locale,
        onReference,
        onTerminalCommand,
        bareForgeReferences,
        ciLogReferences
      ),
    [locale, onReference, onTerminalCommand, bareForgeReferences, ciLogReferences]
  )

  if (!content.trim()) {
    return null
  }

  return (
    <>
      <div
        className={cn(
          'selectable min-w-0 text-xs leading-relaxed text-fg-primary space-y-2.5 [overflow-wrap:anywhere]',
          className
        )}
      >
        <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={components}>
          {normalized}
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
