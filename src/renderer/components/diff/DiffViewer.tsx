import { attachAssistantContext, useAssistantAvailable } from '@renderer/components/ai/AssistantContextAction'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import hljs from 'highlight.js'
import { diffWordsWithSpace } from 'diff'
import {
  Bot,
  Check,
  Columns2,
  FileWarning,
  FoldVertical,
  Image as ImageIcon,
  Minus,
  Plus,
  RotateCcw,
  Rows3,
  Space,
  UnfoldVertical,
  WrapText,
  X
} from 'lucide-react'
import type { DiffHunk, DiffLine, FileDiff } from '@shared/git-types'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { Button, StatusBadge } from '@renderer/components/ui/primitives'
import { OpenWorkingFileButton } from '@renderer/components/files/OpenWorkingFileButton'
import { cn, formatBytes } from '@renderer/utils/cn'

interface DiffViewerProps {
  diff: FileDiff | null
  loading?: boolean
  interactive?: boolean
  staged?: boolean
  untracked?: boolean
  emptyHint?: string
  extraHeaderActions?: React.ReactNode
  onHunkAction?: (action: 'stage' | 'unstage' | 'discard', hunkIndex: number) => void
  onLinesAction?: (action: 'stage' | 'unstage' | 'discard', hunkGroups: Array<{ hunkIndex: number; lineIds: string[] }>) => void
}

type UnifiedRow =
  | { kind: 'hunk'; hunk: DiffHunk }
  | { kind: 'collapsed'; key: string; count: number }
  | { kind: 'line'; hunkIndex: number; line: DiffLine; pairedContent?: string }

type SplitRow =
  | { kind: 'hunk'; hunk: DiffHunk }
  | { kind: 'collapsed'; key: string; count: number }
  | { kind: 'pair'; hunkIndex: number; left: DiffLine | null; right: DiffLine | null }

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

const HIGHLIGHT_CACHE_LIMIT = 2500
const HIGHLIGHT_MAX_LEN = 600
const highlightCache = new Map<string, string>()

function highlightCode(text: string, language: string): string {
  if (!text) return ' '
  if (language === 'plaintext' || text.length > HIGHLIGHT_MAX_LEN || !hljs.getLanguage(language)) {
    return escapeHtml(text)
  }
  const cacheKey = `${language}\0${text}`
  const cached = highlightCache.get(cacheKey)
  if (cached !== undefined) return cached

  let html: string
  try {
    html = hljs.highlight(text, { language, ignoreIllegals: true }).value
  } catch {
    html = escapeHtml(text)
  }
  if (highlightCache.size >= HIGHLIGHT_CACHE_LIMIT) {
    highlightCache.clear()
  }
  highlightCache.set(cacheKey, html)
  return html
}

interface WordDiffSeg {
  value: string
  changed: boolean
}

const WORD_DIFF_CACHE_LIMIT = 1200
const WORD_DIFF_MAX_LEN = 500
const wordDiffCache = new Map<string, WordDiffSeg[]>()

function getInlineWordDiffSegs(
  content: string,
  otherContent: string,
  side: 'del' | 'add'
): WordDiffSeg[] | null {
  if (content.length > WORD_DIFF_MAX_LEN || otherContent.length > WORD_DIFF_MAX_LEN) {
    return null
  }
  const cacheKey = `${side}\0${content}\0${otherContent}`
  const cached = wordDiffCache.get(cacheKey)
  if (cached !== undefined) return cached

  const parts = diffWordsWithSpace(
    side === 'del' ? content : otherContent,
    side === 'del' ? otherContent : content
  )
  const segs: WordDiffSeg[] = []
  for (const part of parts) {
    if (side === 'del') {
      if (part.added) continue
      segs.push({ value: part.value, changed: Boolean(part.removed) })
    } else {
      if (part.removed) continue
      segs.push({ value: part.value, changed: Boolean(part.added) })
    }
  }
  if (wordDiffCache.size >= WORD_DIFF_CACHE_LIMIT) {
    wordDiffCache.clear()
  }
  wordDiffCache.set(cacheKey, segs)
  return segs
}

function renderInlineWordDiff(
  content: string,
  otherContent: string,
  side: 'del' | 'add',
  language: string
): React.ReactNode {
  const segs = getInlineWordDiffSegs(content, otherContent, side)
  if (!segs) {
    return <span dangerouslySetInnerHTML={{ __html: highlightCode(content, language) }} />
  }
  const cls = side === 'del' ? 'diff-word-del' : 'diff-word-add'
  return segs.map((seg, idx) =>
    seg.changed ? (
      <span key={idx} className={cls}>
        {seg.value}
      </span>
    ) : (
      seg.value
    )
  )
}

function measureVisualCols(text: string, tabSize: number): number {
  let cols = 0
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code === 9) {
      cols += tabSize
    } else if (code > 255) {
      cols += 2
    } else {
      cols += 1
    }
  }
  return cols
}

export const DiffViewer = React.memo(function DiffViewer({
  diff,
  loading = false,
  interactive = false,
  staged = false,
  untracked = false,
  emptyHint,
  extraHeaderActions,
  onHunkAction,
  onLinesAction
}: DiffViewerProps) {
  const { t, fmt } = useI18n()
  const assistantAvailable = useAssistantAvailable()
  const diffViewMode = useAppStore((s) => s.settings.diffViewMode)
  const ignoreWhitespace = useAppStore((s) => s.settings.ignoreWhitespace)
  const collapseUnchanged = useAppStore((s) => s.settings.collapseUnchanged)
  const wordWrap = useAppStore((s) => s.settings.wordWrap)
  const tabSize = useAppStore((s) => s.settings.tabSize)
  const codeFontSize = useAppStore((s) => s.settings.codeFontSize)
  const lineHeightPx = Math.max(20, Math.round(codeFontSize * 1.75))
  const setDiffViewMode = useAppStore((s) => s.setDiffViewMode)
  const toggleIgnoreWhitespace = useAppStore((s) => s.toggleIgnoreWhitespace)
  const toggleCollapseUnchanged = useAppStore((s) => s.toggleCollapseUnchanged)
  const toggleWordWrap = useAppStore((s) => s.toggleWordWrap)
  const selectedLineIds = useAppStore((s) => s.selectedLineIds)
  const toggleDiffLineSelection = useAppStore((s) => s.toggleDiffLineSelection)
  const clearDiffLineSelection = useAppStore((s) => s.clearDiffLineSelection)

  const [expandedCollapsed, setExpandedCollapsed] = useState<Record<string, boolean>>({})
  const [showLoading, setShowLoading] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const selectedSet = useMemo(() => new Set(selectedLineIds), [selectedLineIds])

  const canPatch =
    interactive &&
    !untracked &&
    !ignoreWhitespace &&
    Boolean(diff && !diff.isBinary && !diff.isTooLarge && diff.status !== 'unmerged')

  // Map lineId -> hunkIndex for multi-line patch dispatch
  const selectedByHunk = useMemo(() => {
    if (!diff || selectedLineIds.length === 0) return []
    const map = new Map<number, string[]>()
    for (const hunk of diff.hunks) {
      const ids = hunk.lines
        .filter((l) => l.type !== 'context' && selectedSet.has(l.id))
        .map((l) => l.id)
      if (ids.length > 0) {
        map.set(hunk.index, ids)
      }
    }
    return Array.from(map.entries())
      .sort((a, b) => b[0] - a[0]) // apply from bottom hunk upward to preserve earlier line offsets
      .map(([hunkIndex, lineIds]) => ({ hunkIndex, lineIds }))
  }, [diff, selectedLineIds, selectedSet])

  const unifiedRows = useMemo<UnifiedRow[]>(() => {
    if (!diff || diffViewMode !== 'unified') return []
    const rows: UnifiedRow[] = []
    for (const hunk of diff.hunks) {
      rows.push({ kind: 'hunk', hunk })

      // Pre-pair consecutive del/add runs for word-level diff
      const pairedMap = new Map<string, string>()
      let i = 0
      while (i < hunk.lines.length) {
        if (hunk.lines[i].type === 'del') {
          const dels: DiffLine[] = []
          while (i < hunk.lines.length && hunk.lines[i].type === 'del') {
            dels.push(hunk.lines[i])
            i += 1
          }
          const adds: DiffLine[] = []
          while (i < hunk.lines.length && hunk.lines[i].type === 'add') {
            adds.push(hunk.lines[i])
            i += 1
          }
          const pairLen = Math.min(dels.length, adds.length)
          for (let k = 0; k < pairLen; k += 1) {
            pairedMap.set(dels[k].id, adds[k].content)
            pairedMap.set(adds[k].id, dels[k].content)
          }
        } else {
          i += 1
        }
      }

      let idx = 0
      while (idx < hunk.lines.length) {
        const line = hunk.lines[idx]
        if (collapseUnchanged && line.type === 'context') {
          const start = idx
          while (idx < hunk.lines.length && hunk.lines[idx].type === 'context') {
            idx += 1
          }
          const runLen = idx - start
          const key = `${diff.path}-${hunk.index}-${start}`
          if (runLen >= 3 && !expandedCollapsed[key]) {
            rows.push({ kind: 'collapsed', key, count: runLen })
            continue
          }
          for (let j = start; j < idx; j += 1) {
            rows.push({ kind: 'line', hunkIndex: hunk.index, line: hunk.lines[j] })
          }
          continue
        }

        rows.push({
          kind: 'line',
          hunkIndex: hunk.index,
          line,
          pairedContent: pairedMap.get(line.id)
        })
        idx += 1
      }
    }
    return rows
  }, [diff, diffViewMode, collapseUnchanged, expandedCollapsed])

  const splitRows = useMemo<SplitRow[]>(() => {
    if (!diff || diffViewMode !== 'split') return []
    const rows: SplitRow[] = []
    for (const hunk of diff.hunks) {
      rows.push({ kind: 'hunk', hunk })
      let i = 0
      while (i < hunk.lines.length) {
        const cur = hunk.lines[i]
        if (cur.type === 'context') {
          if (collapseUnchanged) {
            const start = i
            while (i < hunk.lines.length && hunk.lines[i].type === 'context') {
              i += 1
            }
            const runLen = i - start
            const key = `${diff.path}-${hunk.index}-${start}`
            if (runLen >= 3 && !expandedCollapsed[key]) {
              rows.push({ kind: 'collapsed', key, count: runLen })
              continue
            }
            for (let j = start; j < i; j += 1) {
              rows.push({
                kind: 'pair',
                hunkIndex: hunk.index,
                left: hunk.lines[j],
                right: hunk.lines[j]
              })
            }
            continue
          }
          rows.push({ kind: 'pair', hunkIndex: hunk.index, left: cur, right: cur })
          i += 1
          continue
        }

        const dels: DiffLine[] = []
        const adds: DiffLine[] = []
        while (i < hunk.lines.length && hunk.lines[i].type === 'del') {
          dels.push(hunk.lines[i])
          i += 1
        }
        while (i < hunk.lines.length && hunk.lines[i].type === 'add') {
          adds.push(hunk.lines[i])
          i += 1
        }
        const maxLen = Math.max(dels.length, adds.length)
        for (let k = 0; k < maxLen; k += 1) {
          rows.push({
            kind: 'pair',
            hunkIndex: hunk.index,
            left: dels[k] ?? null,
            right: adds[k] ?? null
          })
        }
      }
    }
    return rows
  }, [diff, diffViewMode, collapseUnchanged, expandedCollapsed])

  const maxVisualCols = useMemo(() => {
    if (!diff) return 0
    let maxCols = 0
    for (const hunk of diff.hunks) {
      for (const line of hunk.lines) {
        const cols = measureVisualCols(line.content, tabSize)
        if (cols > maxCols) maxCols = cols
      }
    }
    return maxCols
  }, [diff, tabSize])

  const contentMinWidthPx = useMemo(() => {
    if (wordWrap) return undefined
    const charPx = codeFontSize * 0.65
    if (diffViewMode === 'split') {
      const sideWidth = 96 + Math.ceil(maxVisualCols * charPx) + 56
      return Math.max(760, sideWidth * 2)
    }
    return Math.max(520, 148 + Math.ceil(maxVisualCols * charPx) + 64)
  }, [wordWrap, diffViewMode, maxVisualCols, codeFontSize])

  const activeRows = diffViewMode === 'split' ? splitRows : unifiedRows
  const diffVersionRef = useRef(0)
  const diffVersion = useMemo(() => {
    diffVersionRef.current += 1
    return diffVersionRef.current
  }, [diff])

  const getItemKey = useCallback(
    (index: number) => {
      const row = activeRows[index]
      const prefix = `${diffVersion}:${diffViewMode}:${wordWrap ? 1 : 0}:${lineHeightPx}:${codeFontSize}:${tabSize}`
      if (!row) return `${prefix}:empty:${index}`
      if (row.kind === 'hunk') return `${prefix}:h:${row.hunk.index}`
      if (row.kind === 'collapsed') return `${prefix}:c:${row.key}`
      if (row.kind === 'line') return `${prefix}:u:${row.hunkIndex}:${row.line.id}`
      return `${prefix}:s:${row.hunkIndex}:${row.left?.id ?? ''}:${row.right?.id ?? ''}`
    },
    [activeRows, diffVersion, diffViewMode, wordWrap, lineHeightPx, codeFontSize, tabSize]
  )

  const virtualizer = useVirtualizer({
    count: activeRows.length,
    getScrollElement: () => scrollRef.current,
    getItemKey,
    estimateSize: (index) => {
      const row = activeRows[index]
      if (!row) return lineHeightPx
      if (row.kind === 'hunk') return 32
      if (row.kind === 'collapsed') return 26
      return lineHeightPx
    },
    overscan: 10
  })

  useLayoutEffect(() => {
    virtualizer.measure()
    if (!wordWrap) return
    const scroller = scrollRef.current
    if (!scroller) return
    const nodes = scroller.querySelectorAll<HTMLElement>('[data-index]')
    nodes.forEach((node) => virtualizer.measureElement(node))
  }, [diffVersion, lineHeightPx, codeFontSize, tabSize, diffViewMode, wordWrap, virtualizer])

  const diffFileKey = diff ? `${staged ? 'S' : 'U'}:${diff.path}:${diff.oldPath ?? ''}` : null
  const prevDiffFileKeyRef = useRef<string | null>(diffFileKey)
  useEffect(() => {
    if (loading) return
    if (prevDiffFileKeyRef.current !== diffFileKey) {
      prevDiffFileKeyRef.current = diffFileKey
      if (scrollRef.current) {
        scrollRef.current.scrollTop = 0
        scrollRef.current.scrollLeft = 0
      }
    }
  }, [diffFileKey, loading])

  useEffect(() => {
    if (!loading) {
      setShowLoading(false)
      return
    }
    const timer = setTimeout(() => setShowLoading(true), 140)
    return () => clearTimeout(timer)
  }, [loading])

  if (loading && !diff) {
    return (
      <div className="flex h-full items-center justify-center bg-bg-app text-xs text-fg-muted">
        <div className="flex items-center gap-2">
          <div className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-border-strong border-t-accent" />
          <span>{t.diff.loading}</span>
        </div>
      </div>
    )
  }

  if (!diff) {
    return (
      <div className="flex h-full items-center justify-center bg-bg-app px-6 text-center text-xs text-fg-muted">
        {emptyHint || t.changes.selectFileHint}
      </div>
    )
  }

  const codeWrapClass = wordWrap
    ? 'whitespace-pre-wrap [overflow-wrap:anywhere] selectable'
    : 'whitespace-pre selectable'

  const renderCodeContent = (line: DiffLine, pairedContent?: string) => {
    if (pairedContent !== undefined && (line.type === 'del' || line.type === 'add')) {
      return (
        <span className={codeWrapClass}>
          {renderInlineWordDiff(line.content, pairedContent, line.type, diff.language)}
        </span>
      )
    }
    const html = highlightCode(line.content, diff.language)
    return (
      <span
        className={codeWrapClass}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    )
  }

  const renderHunkBar = (hunk: DiffHunk) => (
    <div className="diff-hunk-bar select-none flex h-[32px] items-center justify-between gap-2 overflow-hidden border-y border-border-subtle px-3 text-[11px] font-code">
      <div className="flex items-center gap-2 min-w-0">
        <span className="text-accent font-medium shrink-0 whitespace-nowrap">
          @@ -{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},{hunk.newLines} @@
        </span>
        {hunk.sectionHeading && (
          <span className="truncate text-fg-muted">{hunk.sectionHeading}</span>
        )}
      </div>

      {((interactive && diff && assistantAvailable) || (canPatch && onHunkAction)) && (
        <div className="flex items-center gap-1 shrink-0 font-sans">
          {interactive && diff && assistantAvailable && (
            <button
              type="button"
              disabled={loading}
              title={t.ai.attachContext}
              onClick={() =>
                attachAssistantContext(
                  { kind: 'diffSelection', path: diff.path, staged, range: hunk.header },
                  hunk.lines
                    .map((line) => `${line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' '}${line.content}`)
                    .join('\n')
                )
              }
              className={cn(
                'inline-flex h-5 items-center gap-1 whitespace-nowrap rounded border border-border-default bg-bg-elevated px-1.5 text-[11px] font-medium text-fg-primary hover:bg-bg-hover disabled:pointer-events-none',
                loading && showLoading && 'opacity-50'
              )}
            >
              <Bot className="h-3 w-3 shrink-0 text-accent" />
              <span className="diff-hunk-btn-label">{t.ai.askAi}</span>
            </button>
          )}
          {canPatch && onHunkAction && (staged ? (
            <button
              type="button"
              disabled={loading}
              title={t.diff.unstageHunk}
              onClick={() => onHunkAction('unstage', hunk.index)}
              className={cn(
                'inline-flex h-5 items-center gap-1 whitespace-nowrap rounded border border-border-default bg-bg-elevated px-1.5 text-[11px] font-medium text-fg-primary hover:bg-bg-hover disabled:pointer-events-none',
                loading && showLoading && 'opacity-50'
              )}
            >
              <Minus className="h-3 w-3 shrink-0 text-status-modified" />
              <span className="diff-hunk-btn-label">{t.diff.unstageHunk}</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={loading}
                title={t.diff.stageHunk}
                onClick={() => onHunkAction('stage', hunk.index)}
                className={cn(
                  'inline-flex h-5 items-center gap-1 whitespace-nowrap rounded border border-status-added/35 bg-status-addedBg px-1.5 text-[11px] font-medium text-status-added hover:brightness-110 disabled:pointer-events-none',
                  loading && showLoading && 'opacity-50'
                )}
              >
                <Plus className="h-3 w-3 shrink-0" />
                <span className="diff-hunk-btn-label">{t.diff.stageHunk}</span>
              </button>
              <button
                type="button"
                disabled={loading}
                title={t.diff.discardHunk}
                onClick={() => onHunkAction('discard', hunk.index)}
                className={cn(
                  'inline-flex h-5 items-center gap-1 whitespace-nowrap rounded border border-status-deleted/30 bg-status-deletedBg px-1.5 text-[11px] font-medium text-status-deleted hover:brightness-110 disabled:pointer-events-none',
                  loading && showLoading && 'opacity-50'
                )}
              >
                <RotateCcw className="h-3 w-3 shrink-0" />
                <span className="diff-hunk-btn-label">{t.diff.discardHunk}</span>
              </button>
            </>
          ))}
        </div>
      )}
    </div>
  )

  return (
    <div className="diff-pane-container flex h-full flex-col bg-bg-app min-w-0" aria-busy={loading}>
      {/* Diff Header Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-border-subtle bg-bg-sidebar/60 px-3">
        <div className="flex items-center gap-2 min-w-0">
          <StatusBadge status={diff.status} />
          <span className="truncate font-mono text-xs font-medium text-fg-primary selectable">
            {diff.oldPath ? `${diff.oldPath} → ${diff.path}` : diff.path}
          </span>
          {(diff.additions > 0 || diff.deletions > 0) && (
            <div className="flex items-center gap-1.5 font-mono text-[11px] shrink-0">
              {diff.additions > 0 && <span className="text-status-added">+{diff.additions}</span>}
              {diff.deletions > 0 && <span className="text-status-deleted">-{diff.deletions}</span>}
            </div>
          )}
        </div>

        {/* Diff View Controls */}
        <div className="flex items-center gap-1 shrink-0">
          {loading && showLoading && (
            <span
              role="status"
              aria-label={t.diff.loading}
              className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-border-strong border-t-accent"
            />
          )}
          <OpenWorkingFileButton path={diff.path} />
          {extraHeaderActions}
          {/* Split / Unified switcher */}
          <div className="flex items-center rounded-md border border-border-subtle bg-bg-app p-0.5">
            <button
              type="button"
              aria-label={t.diff.splitView}
              title={t.diff.splitView}
              onClick={() => void setDiffViewMode('split')}
              className={cn(
                'inline-flex h-6 items-center gap-1 whitespace-nowrap rounded px-2 text-[11px] font-medium transition-colors',
                diffViewMode === 'split'
                  ? 'bg-bg-active text-fg-primary'
                  : 'text-fg-muted hover:text-fg-secondary'
              )}
            >
              <Columns2 className="h-3 w-3 shrink-0" />
              <span className="diff-mode-label">{t.diff.splitView}</span>
            </button>
            <button
              type="button"
              aria-label={t.diff.unifiedView}
              title={t.diff.unifiedView}
              onClick={() => void setDiffViewMode('unified')}
              className={cn(
                'inline-flex h-6 items-center gap-1 whitespace-nowrap rounded px-2 text-[11px] font-medium transition-colors',
                diffViewMode === 'unified'
                  ? 'bg-bg-active text-fg-primary'
                  : 'text-fg-muted hover:text-fg-secondary'
              )}
            >
              <Rows3 className="h-3 w-3 shrink-0" />
              <span className="diff-mode-label">{t.diff.unifiedView}</span>
            </button>
          </div>

          <button
            type="button"
            aria-label={t.diff.wordWrap}
            title={t.diff.wordWrap}
            onClick={() => void toggleWordWrap()}
            className={cn(
              'ui-press inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md px-2 text-[11px] border',
              wordWrap
                ? 'border-accent bg-accent-soft text-accent'
                : 'border-transparent text-fg-muted hover:bg-bg-hover hover:text-fg-primary'
            )}
          >
            <WrapText className="h-3.5 w-3.5 shrink-0" />
            <span className="diff-toggle-label">{t.diff.wordWrap}</span>
          </button>

          <button
            type="button"
            aria-label={t.diff.collapseUnchanged}
            title={t.diff.collapseUnchanged}
            onClick={() => void toggleCollapseUnchanged()}
            className={cn(
              'inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md px-2 text-[11px] transition-colors border',
              collapseUnchanged
                ? 'border-accent bg-accent-soft text-accent'
                : 'border-transparent text-fg-muted hover:bg-bg-hover hover:text-fg-primary'
            )}
          >
            {collapseUnchanged ? (
              <UnfoldVertical className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <FoldVertical className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="diff-toggle-label">{t.diff.collapseUnchanged}</span>
          </button>

          <button
            type="button"
            aria-label={t.diff.ignoreWhitespace}
            title={t.diff.ignoreWhitespace}
            onClick={() => void toggleIgnoreWhitespace()}
            className={cn(
              'inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md px-2 text-[11px] transition-colors border',
              ignoreWhitespace
                ? 'border-accent bg-accent-soft text-accent'
                : 'border-transparent text-fg-muted hover:bg-bg-hover hover:text-fg-primary'
            )}
          >
            <Space className="h-3.5 w-3.5 shrink-0" />
            <span className="diff-toggle-label">{t.diff.ignoreWhitespace}</span>
          </button>
        </div>
      </div>

      {/* Interactive selected-lines action ribbon */}
      {canPatch && selectedLineIds.length > 0 && onLinesAction && (
        <div className="flex flex-wrap min-h-[36px] shrink-0 items-center justify-between gap-x-2 gap-y-1 border-b border-accent/25 bg-accent-soft/70 px-3 py-1 text-xs">
          <span className="truncate text-fg-primary font-medium">
            {fmt(
              staged ? t.diff.unstageSelectedLines : t.diff.stageSelectedLines,
              { count: selectedLineIds.length }
            )}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {diff && assistantAvailable && (
              <Button
                size="xs"
                disabled={loading}
                title={t.ai.attachContext}
                onClick={() =>
                  attachAssistantContext(
                    { kind: 'diffSelection', path: diff.path, staged, range: `${selectedLineIds.length} lines` },
                    diff.hunks
                      .flatMap((hunk) => {
                        const lines = hunk.lines.filter((line) => selectedSet.has(line.id))
                        return lines.length
                          ? [
                              hunk.header,
                              ...lines.map(
                                (line) =>
                                  `${line.oldLineNumber ?? ''}:${line.newLineNumber ?? ''} ${line.type === 'add' ? '+' : '-'}${line.content}`
                              )
                            ]
                          : []
                      })
                      .join('\n')
                  )
                }
              >
                <Bot className="h-3 w-3 text-accent" />
                {t.ai.askAi}
              </Button>
            )}
            {staged ? (
              <Button
                size="xs"
                variant="primary"
                disabled={loading}
                onClick={() => onLinesAction('unstage', selectedByHunk)}
              >
                <Minus className="h-3 w-3" />
                {fmt(t.diff.unstageSelectedLines, { count: selectedLineIds.length })}
              </Button>
            ) : (
              <>
                <Button
                  size="xs"
                  variant="primary"
                  disabled={loading}
                  onClick={() => onLinesAction('stage', selectedByHunk)}
                >
                  <Plus className="h-3 w-3" />
                  {fmt(t.diff.stageSelectedLines, { count: selectedLineIds.length })}
                </Button>
                <Button
                  size="xs"
                  variant="danger"
                  disabled={loading}
                  onClick={() => onLinesAction('discard', selectedByHunk)}
                >
                  <RotateCcw className="h-3 w-3" />
                  {fmt(t.diff.discardSelectedLines, { count: selectedLineIds.length })}
                </Button>
              </>
            )}
            <Button size="xs" variant="ghost" onClick={clearDiffLineSelection}>
              <X className="h-3 w-3" />
              {t.diff.clearSelection}
            </Button>
          </div>
        </div>
      )}

      {/* Body: Image / Large / Binary / Empty / Virtualized Code Diff */}
      {diff.isImage ? (
        <div className="flex-1 overflow-auto p-6">
          <div className="mb-3 flex items-center gap-2 text-xs font-medium text-fg-secondary">
            <ImageIcon className="h-4 w-4 text-accent" />
            <span>{t.diff.imageFile}</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-lg border border-border-default bg-bg-surface p-4 flex flex-col items-center gap-3">
              <span className="text-2xs font-semibold text-status-deleted">{t.diff.oldImage}</span>
              {diff.oldImageDataUrl ? (
                <img
                  src={diff.oldImageDataUrl}
                  alt={t.diff.oldImage}
                  className="max-h-[300px] min-h-[64px] object-contain rounded border border-border-subtle bg-bg-app p-2"
                  style={{ imageRendering: 'pixelated' }}
                />
              ) : (
                <span className="text-xs text-fg-muted py-8">—</span>
              )}
            </div>
            <div className="rounded-lg border border-border-default bg-bg-surface p-4 flex flex-col items-center gap-3">
              <span className="text-2xs font-semibold text-status-added">{t.diff.newImage}</span>
              {diff.newImageDataUrl ? (
                <img
                  src={diff.newImageDataUrl}
                  alt={t.diff.newImage}
                  className="max-h-[300px] min-h-[64px] object-contain rounded border border-border-subtle bg-bg-app p-2"
                  style={{ imageRendering: 'pixelated' }}
                />
              ) : (
                <span className="text-xs text-fg-muted py-8">—</span>
              )}
            </div>
          </div>
        </div>
      ) : diff.isTooLarge ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-fg-muted">
          <FileWarning className="h-7 w-7 text-status-modified" />
          <p>{fmt(t.diff.tooLarge, { size: formatBytes(diff.fileSizeBytes) })}</p>
        </div>
      ) : diff.isBinary ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-fg-muted">
          <FileWarning className="h-7 w-7 text-fg-subtle" />
          <p>{t.diff.binaryFile}</p>
        </div>
      ) : diff.hunks.length === 0 ? (
        diff.status === 'unmerged' ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2.5 p-6 text-center">
            <FileWarning className="h-7 w-7 text-status-deleted" />
            <div className="text-xs font-semibold text-fg-primary">{t.diff.unmergedNoDiffTitle}</div>
            <p className="max-w-[400px] text-2xs text-fg-muted leading-relaxed">
              {t.diff.unmergedNoDiffHint}
            </p>
          </div>
        ) : (
          <div className="flex flex-1 items-center justify-center p-6 text-xs text-fg-muted">
            {t.diff.noDiff}
          </div>
        )
      ) : (
        <div className="relative flex-1 flex flex-col min-h-0">
          {canPatch ? (
            <div className="border-b border-border-subtle bg-bg-app px-3 py-1 text-[11px] text-fg-muted">
              {t.diff.selectLineTip}
            </div>
          ) : (
            interactive &&
            !untracked &&
            ignoreWhitespace && (
              <div className="border-b border-status-modified/30 bg-status-modifiedBg px-3 py-1 text-[11px] text-status-modified">
                {t.diff.ignoreWhitespacePatchHint}
              </div>
            )
          )}
          <div
            ref={scrollRef}
            className="code-diff-text selectable flex-1 overflow-auto"
            style={{ lineHeight: `${lineHeightPx}px` }}
          >
            <div
              style={{
                height: `${virtualizer.getTotalSize()}px`,
                width: contentMinWidthPx ? `${contentMinWidthPx}px` : '100%',
                minWidth: '100%',
                position: 'relative'
              }}
            >
              {virtualizer.getVirtualItems().map((vRow) => {
                const row = activeRows[vRow.index]
                if (!row) return null

                return (
                  <div
                    key={vRow.key}
                    data-index={vRow.index}
                    ref={wordWrap ? virtualizer.measureElement : undefined}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      height: wordWrap ? undefined : `${vRow.size}px`,
                      minHeight: wordWrap ? `${lineHeightPx}px` : undefined,
                      transform: `translateY(${vRow.start}px)`
                    }}
                  >
                    {row.kind === 'hunk' && renderHunkBar(row.hunk)}

                    {row.kind === 'collapsed' && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedCollapsed((prev) => ({ ...prev, [row.key]: true }))
                        }
                        className="select-none flex h-[26px] w-full items-center justify-center gap-2 border-y border-border-subtle bg-bg-surface/70 text-[11px] font-sans text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
                      >
                        <UnfoldVertical className="h-3 w-3" />
                        <span>{fmt(t.diff.collapsedLines, { count: row.count })}</span>
                      </button>
                    )}

                    {/* UNIFIED ROW */}
                    {row.kind === 'line' && (() => {
                      const { line, pairedContent } = row
                      const isChanged = line.type === 'add' || line.type === 'del'
                      const isSelected = selectedSet.has(line.id)
                      return (
                        <div
                          className={cn(
                            'flex min-h-full w-full',
                            line.type === 'add' && 'diff-line-add',
                            line.type === 'del' && 'diff-line-del',
                            isSelected && 'ring-1 ring-inset ring-accent'
                          )}
                        >
                          {/* Selection checkbox gutter for changed lines */}
                          <div
                            onClick={() =>
                              !loading && canPatch && isChanged && toggleDiffLineSelection(line.id)
                            }
                            className={cn(
                              'diff-gutter select-none flex w-6 shrink-0 items-center justify-center border-r border-border-subtle',
                              !loading && canPatch && isChanged && 'cursor-pointer hover:bg-bg-hover'
                            )}
                          >
                            {canPatch && isChanged && (
                              <span
                                className={cn(
                                  'flex h-3.5 w-3.5 items-center justify-center rounded border transition-colors',
                                  isSelected
                                    ? 'border-accent-solid bg-accent-solid text-accent-fg'
                                    : 'border-border-default bg-bg-app'
                                )}
                              >
                                {isSelected && <Check className="h-2.5 w-2.5" />}
                              </span>
                            )}
                          </div>
                          <span className="diff-gutter w-11 shrink-0 select-none pr-2 text-right text-[11px] text-fg-subtle">
                            {line.oldLineNumber ?? ''}
                          </span>
                          <span className="diff-gutter w-11 shrink-0 select-none border-r border-border-subtle pr-2 text-right text-[11px] text-fg-subtle">
                            {line.newLineNumber ?? ''}
                          </span>
                          <span
                            className={cn(
                              'w-5 shrink-0 select-none text-center font-semibold',
                              line.type === 'add' && 'text-status-added',
                              line.type === 'del' && 'text-status-deleted',
                              line.type === 'context' && 'text-fg-subtle'
                            )}
                          >
                            {line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' '}
                          </span>
                          <div className="selectable cursor-text min-w-0 flex-1 pr-4 text-fg-primary">
                            {renderCodeContent(line, pairedContent)}
                          </div>
                        </div>
                      )
                    })()}

                    {/* SPLIT ROW */}
                    {row.kind === 'pair' && (() => {
                      const { left, right } = row
                      const leftChanged = left?.type === 'del'
                      const rightChanged = right?.type === 'add'
                      const leftSelected = left ? selectedSet.has(left.id) : false
                      const rightSelected = right ? selectedSet.has(right.id) : false
                      const pairWord = Boolean(leftChanged && rightChanged)

                      return (
                        <div className="grid min-h-full w-full grid-cols-2 divide-x divide-border-subtle">
                          {/* Left pane (Old) */}
                          <div
                            className={cn(
                              'flex min-w-0 min-h-full',
                              left?.type === 'del' && 'diff-line-del',
                              !left && 'diff-empty-cell',
                              leftSelected && 'ring-1 ring-inset ring-accent'
                            )}
                          >
                            <div
                              onClick={() =>
                                !loading &&
                                canPatch &&
                                left &&
                                leftChanged &&
                                toggleDiffLineSelection(left.id)
                              }
                              className={cn(
                                'diff-gutter select-none flex w-6 shrink-0 items-center justify-center border-r border-border-subtle',
                                !loading &&
                                  canPatch &&
                                  leftChanged &&
                                  'cursor-pointer hover:bg-bg-hover'
                              )}
                            >
                              {canPatch && leftChanged && (
                                <span
                                  className={cn(
                                    'flex h-3.5 w-3.5 items-center justify-center rounded border',
                                    leftSelected
                                      ? 'border-accent-solid bg-accent-solid text-accent-fg'
                                      : 'border-border-default bg-bg-app'
                                  )}
                                >
                                  {leftSelected && <Check className="h-2.5 w-2.5" />}
                                </span>
                              )}
                            </div>
                            <span className="diff-gutter w-10 shrink-0 select-none border-r border-border-subtle pr-2 text-right text-[11px] text-fg-subtle">
                              {left?.oldLineNumber ?? ''}
                            </span>
                            <span className="w-4 shrink-0 select-none text-center text-status-deleted font-semibold">
                              {left?.type === 'del' ? '-' : ''}
                            </span>
                            <div className="selectable cursor-text min-w-0 flex-1 pr-3 text-fg-primary">
                              {left
                                ? renderCodeContent(left, pairWord ? right?.content : undefined)
                                : null}
                            </div>
                          </div>

                          {/* Right pane (New) */}
                          <div
                            className={cn(
                              'flex min-w-0 min-h-full',
                              right?.type === 'add' && 'diff-line-add',
                              !right && 'diff-empty-cell',
                              rightSelected && 'ring-1 ring-inset ring-accent'
                            )}
                          >
                            <div
                              onClick={() =>
                                !loading &&
                                canPatch &&
                                right &&
                                rightChanged &&
                                toggleDiffLineSelection(right.id)
                              }
                              className={cn(
                                'diff-gutter select-none flex w-6 shrink-0 items-center justify-center border-r border-border-subtle',
                                !loading &&
                                  canPatch &&
                                  rightChanged &&
                                  'cursor-pointer hover:bg-bg-hover'
                              )}
                            >
                              {canPatch && rightChanged && (
                                <span
                                  className={cn(
                                    'flex h-3.5 w-3.5 items-center justify-center rounded border',
                                    rightSelected
                                      ? 'border-accent-solid bg-accent-solid text-accent-fg'
                                      : 'border-border-default bg-bg-app'
                                  )}
                                >
                                  {rightSelected && <Check className="h-2.5 w-2.5" />}
                                </span>
                              )}
                            </div>
                            <span className="diff-gutter w-10 shrink-0 select-none border-r border-border-subtle pr-2 text-right text-[11px] text-fg-subtle">
                              {right?.newLineNumber ?? ''}
                            </span>
                            <span className="w-4 shrink-0 select-none text-center text-status-added font-semibold">
                              {right?.type === 'add' ? '+' : ''}
                            </span>
                            <div className="selectable cursor-text min-w-0 flex-1 pr-3 text-fg-primary">
                              {right
                                ? renderCodeContent(right, pairWord ? left?.content : undefined)
                                : null}
                            </div>
                          </div>
                        </div>
                      )
                    })()}
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  )
})
