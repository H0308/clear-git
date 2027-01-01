import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  Regex,
  Replace,
  ReplaceAll,
  Trash2,
  WholeWord,
  X
} from 'lucide-react'
import type {
  FileStatusKind,
  RepoContentSearchResult,
  RepoReplaceFileOutcome,
  RepoReplaceTarget,
  RepoSearchFileResult,
  RepoSearchMatch
} from '@shared/git-types'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { FileTypeIcon } from '@renderer/components/ui/FileTypeIcon'
import { AppTooltip, Button } from '@renderer/components/ui/primitives'
import { cn } from '@renderer/utils/cn'

const EXPANDED_SEARCH_LIMITS = {
  maxFiles: 5000,
  maxMatchesPerFile: 200,
  maxTotalMatches: 30_000
}

function getStatusBadge(kind?: FileStatusKind): { letter: string; cls: string } | null {
  if (!kind) return null
  switch (kind) {
    case 'unmerged':
      return { letter: '!', cls: 'text-status-deleted' }
    case 'deleted':
      return { letter: 'D', cls: 'text-status-deleted' }
    case 'modified':
    case 'typechange':
      return { letter: 'M', cls: 'text-status-modified' }
    case 'added':
    case 'untracked':
      return { letter: kind === 'added' ? 'A' : 'U', cls: 'text-status-added' }
    case 'renamed':
    case 'copied':
      return { letter: 'R', cls: 'text-status-renamed' }
    default:
      return null
  }
}

type FlatSearchRow =
  | { kind: 'file'; key: string; file: RepoSearchFileResult; collapsed: boolean }
  | { kind: 'match'; key: string; file: RepoSearchFileResult; match: RepoSearchMatch }

export interface FilesSearchPanelProps {
  repoPath: string
  active: boolean
  focusRequestNonce: number
  focusReplaceNonce: number
  prefillQuery?: { value: string; nonce: number }
  activeMatch: { path: string; line: number; column: number } | null
  fileStatusMap: Map<string, FileStatusKind>
  isTabDirty: (relPath: string) => boolean
  onOpenMatch: (relPath: string, match: RepoSearchMatch) => void
  onFilesReplaced: (outcomes: RepoReplaceFileOutcome[]) => void
  onMatchCountChange?: (count: number) => void
}

function charDisplayWidth(ch: string): number {
  const code = ch.codePointAt(0) ?? 0
  // Full-width / CJK / Hangul / Kana heuristic (conservative 2-col width so matches stay visible)
  if (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe10 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    code >= 0x1f300
  ) {
    return 2
  }
  return 1
}

function measureDisplayWidth(text: string): number {
  let width = 0
  for (const ch of text) width += charDisplayWidth(ch)
  return width
}

/**
 * Left-clips `before` only when the full snippet overflows the row width, ensuring
 * the highlighted match always remains inside the visible portion of the row.
 */
function clipBeforeToFit(before: string, hit: string, after: string, totalCols: number): string {
  if (!before || totalCols <= 0) return before
  const hitCols = measureDisplayWidth(hit)
  const beforeCols = measureDisplayWidth(before)
  const afterCols = measureDisplayWidth(after)
  if (beforeCols + hitCols + afterCols <= totalCols) return before

  const maxBeforeCols = Math.max(4, Math.min(totalCols - hitCols - 4, Math.floor(totalCols * 0.45)))
  if (beforeCols <= maxBeforeCols) return before

  const chars = Array.from(before)
  let used = 1 // Reserve 1 col for leading ellipsis
  let startIdx = chars.length
  while (startIdx > 0) {
    const w = charDisplayWidth(chars[startIdx - 1])
    if (used + w > maxBeforeCols) break
    used += w
    startIdx -= 1
  }
  const clipped = chars.slice(startIdx).join('')
  return clipped.startsWith('…') ? clipped : `…${clipped}`
}

function validateRegexPattern(query: string, useRegex: boolean): string | null {
  if (!useRegex || !query) return null
  try {
    // Validate with the same base flags used by the main-process engine
    new RegExp(query, 'g')
    return null
  } catch (err) {
    return err instanceof Error ? err.message : 'Invalid regular expression'
  }
}

export const FilesSearchPanel = React.memo(function FilesSearchPanel({
  repoPath,
  active,
  focusRequestNonce,
  focusReplaceNonce,
  prefillQuery,
  activeMatch,
  fileStatusMap,
  isTabDirty,
  onOpenMatch,
  onFilesReplaced,
  onMatchCountChange
}: FilesSearchPanelProps) {
  const { t, locale, fmt } = useI18n()
  const openConfirm = useAppStore((s) => s.openConfirm)
  const pushToast = useAppStore((s) => s.pushToast)
  const handleGitResult = useAppStore((s) => s.handleGitResult)

  const [query, setQuery] = useState('')
  const [replaceQuery, setReplaceQuery] = useState('')
  const [replaceOpen, setReplaceOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [wholeWord, setWholeWord] = useState(false)
  const [useRegex, setUseRegex] = useState(false)
  const [includeIgnored, setIncludeIgnored] = useState(false)
  const [includePattern, setIncludePattern] = useState('')
  const [excludePattern, setExcludePattern] = useState('')

  const [results, setResults] = useState<RepoContentSearchResult | null>(null)
  const [searching, setSearching] = useState(false)
  const [replacing, setReplacing] = useState(false)
  const [collapsedFiles, setCollapsedFiles] = useState<Set<string>>(() => new Set())
  const [searchError, setSearchError] = useState<string | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)
  const [expandedLimits, setExpandedLimits] = useState(false)
  const [listWidthPx, setListWidthPx] = useState(320)

  const searchInputRef = useRef<HTMLInputElement>(null)
  const replaceInputRef = useRef<HTMLInputElement>(null)
  const listScrollRef = useRef<HTMLDivElement>(null)
  const searchIdRef = useRef(`global-search-${Math.random().toString(36).slice(2)}`)
  const requestSeqRef = useRef(0)
  const skipNextDebounceRef = useRef(false)
  const preserveCollapseOnceRef = useRef(false)
  const lastPrefillNonceRef = useRef(0)
  const lastFocusNonceRef = useRef(0)
  const lastReplaceFocusNonceRef = useRef(0)

  const localRegexError = useMemo(() => validateRegexPattern(query, useRegex), [query, useRegex])
  const effectiveRegexError = localRegexError || results?.invalidRegex || null

  const truncatedTooltip = useMemo(() => {
    if (!results?.truncated) return null
    const maxTotal = results.limits?.maxTotalMatches ?? 10_000
    const maxFiles = results.limits?.maxFiles ?? 1000
    const maxPerFile = results.limits?.maxMatchesPerFile ?? 40
    const lines: string[] = [t.files.globalSearchTruncatedTitle]
    const reasons = results.truncatedReasons ?? []
    for (const reason of reasons) {
      if (reason === 'max-total-matches') {
        lines.push(`• ${fmt(t.files.globalSearchTruncatedMaxTotal, { limit: maxTotal })}`)
      } else if (reason === 'max-files') {
        lines.push(`• ${fmt(t.files.globalSearchTruncatedMaxFiles, { limit: maxFiles })}`)
      } else if (reason === 'max-per-file') {
        lines.push(`• ${fmt(t.files.globalSearchTruncatedMaxPerFile, { limit: maxPerFile })}`)
      } else if (reason === 'timeout') {
        lines.push(`• ${t.files.globalSearchTruncatedTimeout}`)
      } else if (reason === 'walk-limit') {
        lines.push(`• ${t.files.globalSearchTruncatedWalkLimit}`)
      }
    }
    lines.push(t.files.globalSearchTruncatedHint)
    return lines.join('\n')
  }, [results, fmt, t.files])

  const hasActiveFilters = Boolean(includePattern.trim() || excludePattern.trim() || includeIgnored)

  // Notify parent of match count for badge display
  useEffect(() => {
    onMatchCountChange?.(results?.totalMatches ?? 0)
  }, [results?.totalMatches, onMatchCountChange])

  // Prefill query from editor selection when triggered via shortcut
  useEffect(() => {
    if (!prefillQuery || prefillQuery.nonce === lastPrefillNonceRef.current) return
    lastPrefillNonceRef.current = prefillQuery.nonce
    if (prefillQuery.value) {
      skipNextDebounceRef.current = true
      setQuery(prefillQuery.value)
    }
  }, [prefillQuery])

  // Focus search input on Ctrl+Shift+F or switching to search tab
  useEffect(() => {
    if (!active || focusRequestNonce === 0 || focusRequestNonce === lastFocusNonceRef.current) return
    lastFocusNonceRef.current = focusRequestNonce
    requestAnimationFrame(() => {
      searchInputRef.current?.focus()
      searchInputRef.current?.select()
    })
  }, [active, focusRequestNonce])

  // Expand replace row & focus on Ctrl+Shift+H
  useEffect(() => {
    if (!active || focusReplaceNonce === 0 || focusReplaceNonce === lastReplaceFocusNonceRef.current) {
      return
    }
    lastReplaceFocusNonceRef.current = focusReplaceNonce
    setReplaceOpen(true)
    requestAnimationFrame(() => {
      const hasQuery = Boolean(searchInputRef.current?.value || query)
      const target = hasQuery ? replaceInputRef.current : searchInputRef.current
      target?.focus()
      target?.select()
    })
  }, [active, focusReplaceNonce, query])

  // Cancel any in-flight search on unmount
  useEffect(() => {
    const id = searchIdRef.current
    return () => {
      if (typeof window.gitDesktop.fsCancelSearch === 'function') {
        void window.gitDesktop.fsCancelSearch(id)
      }
    }
  }, [])

  // Track result list width so long-line prefixes clip dynamically to keep matches visible
  useEffect(() => {
    const el = listScrollRef.current
    if (!el) return
    const sync = (w: number) => {
      if (w <= 0) return
      setListWidthPx((prev) => (Math.abs(prev - w) >= 4 ? w : prev))
    }
    sync(el.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) sync(entry.contentRect.width)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const runSearch = useCallback(
    async (preserveCollapse = false, useExpanded = false) => {
      const trimmed = query
      if (!trimmed) {
        requestSeqRef.current += 1
        if (typeof window.gitDesktop.fsCancelSearch === 'function') {
          void window.gitDesktop.fsCancelSearch(searchIdRef.current)
        }
        setResults(null)
        setSearching(false)
        setSearchError(null)
        if (!preserveCollapse) setCollapsedFiles(new Set())
        return
      }

      if (validateRegexPattern(trimmed, useRegex)) {
        requestSeqRef.current += 1
        setSearching(false)
        setSearchError(null)
        return
      }

      if (typeof window.gitDesktop.fsSearchContent !== 'function') {
        setSearching(false)
        setSearchError(t.files.globalSearchBridgeRestartHint)
        return
      }

      const seq = (requestSeqRef.current += 1)
      setSearching(true)
      setSearchError(null)

      try {
        const res = await window.gitDesktop.fsSearchContent(repoPath, {
          query: trimmed,
          caseSensitive,
          wholeWord,
          useRegex,
          includeIgnored,
          includePattern: includePattern.trim() || undefined,
          excludePattern: excludePattern.trim() || undefined,
          ...(useExpanded ? EXPANDED_SEARCH_LIMITS : {}),
          searchId: searchIdRef.current
        })
        if (seq !== requestSeqRef.current) return
        if (!res.ok) {
          const title = res.error ? (locale === 'zh-CN' ? res.error.titleZh : res.error.titleEn) : ''
          setSearchError(
            (res.error?.code === 'UNKNOWN' ? res.error.rawMessage : title) ||
              res.error?.rawMessage ||
              'Search failed'
          )
          setResults(null)
          return
        }
        if (res.data?.canceled) return
        if (res.data) {
          setResults(res.data)
          if (!preserveCollapse) {
            setCollapsedFiles(new Set())
          }
        }
      } catch (err) {
        if (seq !== requestSeqRef.current) return
        setSearchError(err instanceof Error ? err.message : String(err))
      } finally {
        if (seq === requestSeqRef.current) {
          setSearching(false)
        }
      }
    },
    [
      repoPath,
      query,
      caseSensitive,
      wholeWord,
      useRegex,
      includeIgnored,
      includePattern,
      excludePattern,
      locale,
      t.files.globalSearchBridgeRestartHint
    ]
  )

  // Reset expanded limits whenever the query or filters change so typing stays fast
  useEffect(() => {
    setExpandedLimits(false)
  }, [query, caseSensitive, wholeWord, useRegex, includeIgnored, includePattern, excludePattern])

  // Debounced search on query or option changes
  useEffect(() => {
    if (!query) {
      requestSeqRef.current += 1
      if (typeof window.gitDesktop.fsCancelSearch === 'function') {
        void window.gitDesktop.fsCancelSearch(searchIdRef.current)
      }
      setResults(null)
      setSearching(false)
      setSearchError(null)
      return
    }
    if (localRegexError) {
      requestSeqRef.current += 1
      setSearching(false)
      return
    }

    const immediate = skipNextDebounceRef.current
    skipNextDebounceRef.current = false
    const preserveCollapse = preserveCollapseOnceRef.current
    preserveCollapseOnceRef.current = false
    const timer = setTimeout(
      () => {
        void runSearch(preserveCollapse, expandedLimits)
      },
      immediate ? 0 : 300
    )
    return () => clearTimeout(timer)
  }, [
    query,
    caseSensitive,
    wholeWord,
    useRegex,
    includeIgnored,
    includePattern,
    excludePattern,
    refreshTick,
    expandedLimits,
    localRegexError,
    runSearch
  ])

  const triggerImmediateRefresh = useCallback(() => {
    if (!query) return
    skipNextDebounceRef.current = true
    preserveCollapseOnceRef.current = true
    setRefreshTick((n) => n + 1)
  }, [query])

  const clearAll = useCallback(() => {
    requestSeqRef.current += 1
    if (typeof window.gitDesktop.fsCancelSearch === 'function') {
      void window.gitDesktop.fsCancelSearch(searchIdRef.current)
    }
    setQuery('')
    setResults(null)
    setSearchError(null)
    setCollapsedFiles(new Set())
    searchInputRef.current?.focus()
  }, [])

  const toggleFileCollapsed = useCallback((relPath: string) => {
    setCollapsedFiles((prev) => {
      const next = new Set(prev)
      if (next.has(relPath)) next.delete(relPath)
      else next.add(relPath)
      return next
    })
  }, [])

  const allCollapsed = useMemo(() => {
    if (!results || results.files.length === 0) return false
    return results.files.every((f) => collapsedFiles.has(f.relPath))
  }, [results, collapsedFiles])

  const toggleExpandCollapseAll = useCallback(() => {
    if (!results || results.files.length === 0) return
    if (allCollapsed) {
      setCollapsedFiles(new Set())
    } else {
      setCollapsedFiles(new Set(results.files.map((f) => f.relPath)))
    }
  }, [results, allCollapsed])

  const dismissFile = useCallback((relPath: string) => {
    setResults((prev) => {
      if (!prev) return prev
      const target = prev.files.find((f) => f.relPath === relPath)
      if (!target) return prev
      const files = prev.files.filter((f) => f.relPath !== relPath)
      return {
        ...prev,
        files,
        totalFiles: files.length,
        totalMatches: Math.max(0, prev.totalMatches - target.matches.length)
      }
    })
  }, [])

  const dismissMatch = useCallback((relPath: string, match: RepoSearchMatch) => {
    setResults((prev) => {
      if (!prev) return prev
      const nextFiles: RepoSearchFileResult[] = []
      let removed = 0
      for (const file of prev.files) {
        if (file.relPath !== relPath) {
          nextFiles.push(file)
          continue
        }
        const matches = file.matches.filter(
          (m) => !(m.line === match.line && m.column === match.column && m.length === match.length)
        )
        removed += file.matches.length - matches.length
        if (matches.length > 0) {
          nextFiles.push({ ...file, matches, totalMatches: matches.length })
        }
      }
      if (removed === 0) return prev
      return {
        ...prev,
        files: nextFiles,
        totalFiles: nextFiles.length,
        totalMatches: Math.max(0, prev.totalMatches - removed)
      }
    })
  }, [])

  const executeReplace = useCallback(
    async (targets: RepoReplaceTarget[], mode: 'match' | 'file' | 'all') => {
      if (!query || targets.length === 0 || replacing || effectiveRegexError) return
      if (typeof window.gitDesktop.fsReplaceInFiles !== 'function') {
        pushToast({ kind: 'error', title: t.files.globalSearchBridgeRestartHint })
        return
      }
      setReplacing(true)
      try {
        const res = await window.gitDesktop.fsReplaceInFiles(repoPath, {
          query,
          replacement: replaceQuery,
          caseSensitive,
          wholeWord,
          useRegex,
          targets
        })
        if (!res.ok || !res.data) {
          handleGitResult(res)
          return
        }
        const { files, totalFilesChanged, totalReplacements, skippedFiles } = res.data
        if (totalFilesChanged > 0) {
          onFilesReplaced(files)
          if (mode !== 'match') {
            pushToast({
              kind: 'success',
              title: fmt(t.files.globalSearchReplaceDoneToast, {
                files: totalFilesChanged,
                matches: totalReplacements
              })
            })
          }
        } else if (skippedFiles > 0) {
          pushToast({ kind: 'info', title: t.files.globalSearchReplaceNoneToast })
        }
        if (skippedFiles > 0 && totalFilesChanged > 0) {
          pushToast({
            kind: 'info',
            title: fmt(t.files.globalSearchReplaceSkippedToast, { count: skippedFiles })
          })
        }
        // Re-run search silently while preserving collapse state so line/column offsets stay exact
        skipNextDebounceRef.current = true
        preserveCollapseOnceRef.current = true
        setRefreshTick((n) => n + 1)
      } finally {
        setReplacing(false)
      }
    },
    [
      query,
      replaceQuery,
      caseSensitive,
      wholeWord,
      useRegex,
      replacing,
      effectiveRegexError,
      repoPath,
      onFilesReplaced,
      handleGitResult,
      pushToast,
      fmt,
      t.files
    ]
  )

  const handleReplaceSingleMatch = useCallback(
    (file: RepoSearchFileResult, match: RepoSearchMatch) => {
      if (file.readOnly || replacing) return
      const target: RepoReplaceTarget = {
        relPath: file.relPath,
        onlyMatch: { line: match.line, column: match.column, length: match.length }
      }
      if (isTabDirty(file.relPath)) {
        const baseDesc =
          replaceQuery.length > 0
            ? fmt(t.files.globalSearchReplaceConfirmDesc, {
                files: 1,
                matches: 1,
                replacement: replaceQuery
              })
            : fmt(t.files.globalSearchReplaceConfirmEmpty, { files: 1, matches: 1 })
        openConfirm({
          title: t.files.globalSearchReplaceConfirmTitle,
          description: `${baseDesc}\n${fmt(t.files.globalSearchReplaceUnsavedWarning, { count: 1 })}`,
          confirmLabel: t.files.globalSearchReplaceConfirmBtn,
          onConfirm: () => executeReplace([target], 'match')
        })
        return
      }
      void executeReplace([target], 'match')
    },
    [isTabDirty, replaceQuery, replacing, openConfirm, fmt, t.files, executeReplace]
  )

  const handleReplaceSingleFile = useCallback(
    (file: RepoSearchFileResult) => {
      if (file.readOnly || replacing) return
      const target: RepoReplaceTarget = { relPath: file.relPath }
      if (isTabDirty(file.relPath)) {
        const baseDesc =
          replaceQuery.length > 0
            ? fmt(t.files.globalSearchReplaceConfirmDesc, {
                files: 1,
                matches: file.matches.length,
                replacement: replaceQuery
              })
            : fmt(t.files.globalSearchReplaceConfirmEmpty, {
                files: 1,
                matches: file.matches.length
              })
        openConfirm({
          title: t.files.globalSearchReplaceConfirmTitle,
          description: `${baseDesc}\n${fmt(t.files.globalSearchReplaceUnsavedWarning, { count: 1 })}`,
          confirmLabel: t.files.globalSearchReplaceConfirmBtn,
          onConfirm: () => executeReplace([target], 'file')
        })
        return
      }
      void executeReplace([target], 'file')
    },
    [isTabDirty, replaceQuery, replacing, openConfirm, fmt, t.files, executeReplace]
  )

  const replaceableFiles = useMemo(
    () => (results?.files ?? []).filter((f) => !f.readOnly),
    [results?.files]
  )

  const replaceableMatchCount = useMemo(
    () => replaceableFiles.reduce((acc, f) => acc + f.matches.length, 0),
    [replaceableFiles]
  )

  const handleReplaceAll = useCallback(() => {
    if (replaceableFiles.length === 0 || replacing || effectiveRegexError) return
    const dirtyCount = replaceableFiles.filter((f) => isTabDirty(f.relPath)).length
    const baseDesc =
      replaceQuery.length > 0
        ? fmt(t.files.globalSearchReplaceConfirmDesc, {
            files: replaceableFiles.length,
            matches: replaceableMatchCount,
            replacement: replaceQuery
          })
        : fmt(t.files.globalSearchReplaceConfirmEmpty, {
            files: replaceableFiles.length,
            matches: replaceableMatchCount
          })
    const desc =
      dirtyCount > 0
        ? `${baseDesc}\n${fmt(t.files.globalSearchReplaceUnsavedWarning, { count: dirtyCount })}`
        : baseDesc
    openConfirm({
      title: t.files.globalSearchReplaceConfirmTitle,
      description: desc,
      confirmLabel: t.files.globalSearchReplaceConfirmBtn,
      danger: replaceQuery.length === 0,
      onConfirm: () =>
        executeReplace(
          replaceableFiles.map((f) => ({ relPath: f.relPath })),
          'all'
        )
    })
  }, [
    replaceableFiles,
    replaceableMatchCount,
    replacing,
    effectiveRegexError,
    isTabDirty,
    replaceQuery,
    openConfirm,
    fmt,
    t.files,
    executeReplace
  ])

  const flatRows = useMemo<FlatSearchRow[]>(() => {
    if (!results) return []
    const out: FlatSearchRow[] = []
    for (const file of results.files) {
      const collapsed = collapsedFiles.has(file.relPath)
      out.push({ kind: 'file', key: `f:${file.relPath}`, file, collapsed })
      if (!collapsed) {
        for (const match of file.matches) {
          out.push({
            kind: 'match',
            key: `m:${file.relPath}:${match.line}:${match.column}`,
            file,
            match
          })
        }
      }
    }
    return out
  }, [results, collapsedFiles])

  const rowVirtualizer = useVirtualizer({
    count: flatRows.length,
    getScrollElement: () => listScrollRef.current,
    estimateSize: (index) => (flatRows[index]?.kind === 'file' ? 28 : 24),
    overscan: 18
  })

  const headerBtnCls =
    'flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg-primary disabled:pointer-events-none disabled:opacity-40'

  const optionBtnCls = (isOn: boolean) =>
    cn(
      'flex h-5 w-5 shrink-0 items-center justify-center rounded transition-colors',
      isOn
        ? 'bg-accent-soft text-accent'
        : 'text-fg-muted hover:bg-bg-hover hover:text-fg-primary'
    )

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Compact Header */}
      <div className="flex h-8 shrink-0 items-center justify-between gap-2 px-3 pt-1">
        <span className="truncate text-xs font-semibold text-fg-primary">
          {t.files.globalSearchTitle}
        </span>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            disabled={!query || searching}
            onClick={triggerImmediateRefresh}
            aria-label={t.files.globalSearchRefresh}
            title={t.files.globalSearchRefresh}
            className={headerBtnCls}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', searching && 'animate-spin')} />
          </button>
          <button
            type="button"
            disabled={!query && !results}
            onClick={clearAll}
            aria-label={t.files.globalSearchClear}
            title={t.files.globalSearchClear}
            className={headerBtnCls}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!results || results.files.length === 0}
            onClick={toggleExpandCollapseAll}
            aria-label={
              allCollapsed ? t.files.globalSearchExpandAll : t.files.globalSearchCollapseAll
            }
            title={allCollapsed ? t.files.globalSearchExpandAll : t.files.globalSearchCollapseAll}
            className={headerBtnCls}
          >
            {allCollapsed ? (
              <ChevronsUpDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronsDownUp className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Inputs Block */}
      <div className="shrink-0 space-y-1.5 border-b border-border-subtle px-2 pb-2 pt-1">
        <div className="flex items-start gap-1">
          <button
            type="button"
            onClick={() => setReplaceOpen((v) => !v)}
            aria-label={t.files.toggleReplace}
            title={t.files.toggleReplace}
            className="mt-1 flex h-6 w-4 shrink-0 items-center justify-center rounded text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
          >
            {replaceOpen ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
          </button>

          <div className="min-w-0 flex-1 space-y-1.5">
            {/* Search query box with inline Aa / ab / .* toggles */}
            <div
              className={cn(
                'flex h-8 items-center gap-0.5 rounded-lg border bg-bg-app pl-2 pr-1',
                effectiveRegexError
                  ? 'border-status-deleted'
                  : 'border-border-default focus-within:border-accent'
              )}
            >
              <input
                ref={searchInputRef}
                type="text"
                maxLength={500}
                spellCheck={false}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    triggerImmediateRefresh()
                  }
                }}
                placeholder={t.files.globalSearchPlaceholder}
                className="min-w-0 flex-1 bg-transparent text-xs text-fg-primary placeholder:text-fg-subtle focus:outline-none"
              />
              <button
                type="button"
                aria-pressed={caseSensitive}
                aria-label={t.files.matchCase}
                title={t.files.matchCase}
                onClick={() => setCaseSensitive((v) => !v)}
                className={cn(optionBtnCls(caseSensitive), 'font-mono text-[10.5px] font-semibold')}
              >
                Aa
              </button>
              <button
                type="button"
                aria-pressed={wholeWord}
                aria-label={t.files.matchWholeWord}
                title={t.files.matchWholeWord}
                onClick={() => setWholeWord((v) => !v)}
                className={optionBtnCls(wholeWord)}
              >
                <WholeWord className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-pressed={useRegex}
                aria-label={t.files.useRegex}
                title={t.files.useRegex}
                onClick={() => setUseRegex((v) => !v)}
                className={optionBtnCls(useRegex)}
              >
                <Regex className="h-3.5 w-3.5" />
              </button>
            </div>

            {effectiveRegexError && (
              <div className="px-1 text-[10.5px] text-status-deleted leading-snug break-words">
                {t.files.invalidRegexHint}: {effectiveRegexError}
              </div>
            )}

            {/* Replace input row */}
            {replaceOpen && (
              <div className="flex items-center gap-1">
                <input
                  ref={replaceInputRef}
                  type="text"
                  maxLength={500}
                  spellCheck={false}
                  value={replaceQuery}
                  onChange={(e) => setReplaceQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      handleReplaceAll()
                    }
                  }}
                  placeholder={t.files.globalReplacePlaceholder}
                  className="h-8 min-w-0 flex-1 rounded-lg border border-border-default bg-bg-app px-2 text-xs text-fg-primary placeholder:text-fg-subtle focus:border-accent focus:outline-none"
                />
                <button
                  type="button"
                  disabled={replaceableFiles.length === 0 || replacing || Boolean(effectiveRegexError)}
                  onClick={handleReplaceAll}
                  aria-label={t.files.globalSearchReplaceAll}
                  title={t.files.globalSearchReplaceAll}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border-default bg-bg-elevated text-fg-secondary hover:bg-bg-hover hover:text-fg-primary disabled:pointer-events-none disabled:opacity-40"
                >
                  {replacing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ReplaceAll className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Summary + Details Toggle Row */}
        <div className="flex items-center justify-between gap-2 pl-5 pr-0.5">
          <div className="min-w-0 flex-1 truncate text-[11px] text-fg-muted">
            {searching ? (
              <span className="inline-flex items-center gap-1.5">
                <Loader2 className="h-3 w-3 animate-spin text-accent" />
                {t.files.searching}
              </span>
            ) : results && query ? (
              <span className="inline-flex items-center gap-1.5">
                <span>
                  {fmt(t.files.globalSearchSummary, {
                    matches: results.totalMatches,
                    files: results.totalFiles
                  })}
                </span>
                {results.truncated && truncatedTooltip && (
                  <AppTooltip content={truncatedTooltip} side="bottom">
                    <span className="shrink-0 cursor-help rounded bg-status-modifiedBg px-1 py-0.5 text-[10px] font-medium text-status-modified">
                      {t.files.globalSearchTruncated}
                    </span>
                  </AppTooltip>
                )}
              </span>
            ) : null}
          </div>
          <button
            type="button"
            aria-expanded={detailsOpen}
            aria-label={t.files.globalSearchToggleDetails}
            title={t.files.globalSearchToggleDetails}
            onClick={() => setDetailsOpen((v) => !v)}
            className={cn(
              'relative flex h-5 w-6 shrink-0 items-center justify-center rounded text-fg-muted hover:bg-bg-hover hover:text-fg-primary',
              detailsOpen && 'bg-bg-hover text-fg-primary'
            )}
          >
            <MoreHorizontal className="h-3.5 w-3.5" />
            {hasActiveFilters && !detailsOpen && (
              <span className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-accent" />
            )}
          </button>
        </div>

        {/* Collapsible Filters & Ignore Option */}
        {detailsOpen && (
          <div className="space-y-2 pl-5 pr-0.5 pt-0.5">
            <div className="space-y-1">
              <label className="block text-[10.5px] font-medium text-fg-muted">
                {t.files.globalSearchIncludeLabel}
              </label>
              <input
                type="text"
                maxLength={500}
                spellCheck={false}
                value={includePattern}
                onChange={(e) => setIncludePattern(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    triggerImmediateRefresh()
                  }
                }}
                placeholder={t.files.globalSearchIncludePlaceholder}
                className="h-8 w-full rounded-lg border border-border-default bg-bg-app px-2.5 text-xs font-mono text-fg-primary placeholder:font-sans placeholder:text-fg-subtle focus:border-accent focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[10.5px] font-medium text-fg-muted">
                {t.files.globalSearchExcludeLabel}
              </label>
              <input
                type="text"
                maxLength={500}
                spellCheck={false}
                value={excludePattern}
                onChange={(e) => setExcludePattern(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    triggerImmediateRefresh()
                  }
                }}
                placeholder={t.files.globalSearchExcludePlaceholder}
                className="h-8 w-full rounded-lg border border-border-default bg-bg-app px-2.5 text-xs font-mono text-fg-primary placeholder:font-sans placeholder:text-fg-subtle focus:border-accent focus:outline-none"
              />
            </div>

            <div className="space-y-1 pt-0.5">
              <button
                type="button"
                role="switch"
                aria-checked={includeIgnored}
                onClick={() => setIncludeIgnored((v) => !v)}
                className="flex w-full items-center justify-between gap-2 rounded-md py-1 text-left text-xs text-fg-secondary hover:text-fg-primary"
              >
                <span className="min-w-0 flex-1 truncate">{t.files.globalSearchIncludeIgnored}</span>
                <span
                  className={cn(
                    'flex h-4 w-7 shrink-0 items-center rounded-full px-0.5 transition-colors',
                    includeIgnored ? 'justify-end bg-accent-solid' : 'justify-start bg-bg-active'
                  )}
                >
                  <span className="h-3 w-3 rounded-full bg-white shadow-sm" />
                </span>
              </button>
              {includeIgnored && (
                <p className="text-[10.5px] leading-relaxed text-fg-subtle">
                  {t.files.globalSearchIncludeIgnoredHint}
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Results Area */}
      <div ref={listScrollRef} className="min-h-0 flex-1 overflow-y-auto py-1 select-none">
        {searchError ? (
          <div className="px-3 py-6 text-center text-xs text-status-deleted break-words leading-relaxed">
            {searchError}
          </div>
        ) : !query ? (
          <div className="px-4 py-8 text-center text-xs text-fg-subtle leading-relaxed">
            {t.files.globalSearchEmptyHint}
          </div>
        ) : searching && !results ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-fg-muted">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
            <span>{t.files.searching}</span>
          </div>
        ) : results && results.files.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-fg-subtle">
            {t.files.globalSearchNoMatch}
          </div>
        ) : flatRows.length > 0 ? (
          <div
            style={{
              height: rowVirtualizer.getTotalSize(),
              position: 'relative',
              width: '100%'
            }}
          >
            {rowVirtualizer.getVirtualItems().map((vRow) => {
              const row = flatRows[vRow.index]
              if (row.kind === 'file') {
                const { file, collapsed } = row
                const badge = getStatusBadge(fileStatusMap.get(file.relPath))
                const dirty = isTabDirty(file.relPath)
                return (
                  <div
                    key={row.key}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 4,
                      width: 'calc(100% - 8px)',
                      height: 28,
                      transform: `translateY(${vRow.start}px)`
                    }}
                    onClick={() => toggleFileCollapsed(file.relPath)}
                    data-tooltip-kind="content"
                    title={file.relPath}
                    className="group flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-xs text-fg-primary hover:bg-bg-hover"
                  >
                    <ChevronRight
                      className={cn(
                        'h-3 w-3 shrink-0 text-fg-muted transition-transform duration-150',
                        !collapsed && 'rotate-90'
                      )}
                    />
                    <FileTypeIcon name={file.name} />
                    <span className={cn('shrink-0 font-medium', badge && badge.cls)}>
                      {file.name}
                    </span>
                    {file.dir && (
                      <span className="min-w-0 flex-1 truncate text-[10.5px] text-fg-subtle">
                        {file.dir}
                      </span>
                    )}
                    {!file.dir && <span className="flex-1" />}
                    {dirty && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />}
                    {file.readOnly && (
                      <span
                        title={t.files.globalSearchReadOnlyHint}
                        className="shrink-0 rounded bg-bg-active px-1 text-[9.5px] font-medium text-fg-muted"
                      >
                        {t.files.globalSearchReadOnlyBadge}
                      </span>
                    )}
                    <div
                      className="hidden shrink-0 items-center gap-0.5 group-hover:flex group-focus-within:flex"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {replaceOpen && !file.readOnly && (
                        <button
                          type="button"
                          disabled={replacing || Boolean(effectiveRegexError)}
                          onClick={() => handleReplaceSingleFile(file)}
                          aria-label={t.files.globalSearchReplaceFile}
                          title={t.files.globalSearchReplaceFile}
                          className="flex h-5 w-5 items-center justify-center rounded text-fg-muted hover:bg-bg-active hover:text-fg-primary disabled:opacity-40"
                        >
                          <ReplaceAll className="h-3 w-3" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => dismissFile(file.relPath)}
                        aria-label={t.files.globalSearchDismissFile}
                        title={t.files.globalSearchDismissFile}
                        className="flex h-5 w-5 items-center justify-center rounded text-fg-muted hover:bg-bg-active hover:text-fg-primary"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                    <span className="shrink-0 rounded-full bg-bg-active px-1.5 font-mono text-[10px] font-medium text-fg-muted">
                      {file.matches.length}
                      {file.truncated ? '+' : ''}
                    </span>
                  </div>
                )
              }

              const { file, match } = row
              const isSelected =
                activeMatch?.path === file.relPath &&
                activeMatch.line === match.line &&
                activeMatch.column === match.column
              const rawBefore = match.preview.slice(0, match.previewMatchStart)
              const hit = match.preview.slice(
                match.previewMatchStart,
                match.previewMatchStart + match.previewMatchLength
              )
              const after = match.preview.slice(match.previewMatchStart + match.previewMatchLength)
              const textBudgetPx = Math.max(80, listWidthPx - (replaceOpen ? 108 : 90))
              const totalCols = Math.floor(textBudgetPx / 7)
              const before = clipBeforeToFit(rawBefore, hit, after, totalCols)

              return (
                <div
                  key={row.key}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 4,
                    width: 'calc(100% - 8px)',
                    height: 24,
                    transform: `translateY(${vRow.start}px)`
                  }}
                  onClick={() => onOpenMatch(file.relPath, match)}
                  data-tooltip-kind="content"
                  title={`${file.relPath}:${match.line}:${match.column}`}
                  className={cn(
                    'group flex cursor-pointer items-center gap-1.5 rounded-md pl-5 pr-1.5 text-left',
                    isSelected
                      ? 'bg-bg-selected text-fg-primary'
                      : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                  )}
                >
                  <span className="w-7 shrink-0 text-right font-mono text-[10px] text-fg-subtle">
                    {match.line}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-code text-[11px]">
                    {before}
                    <mark className="rounded-[2px] bg-status-modifiedBg px-0 text-fg-primary">
                      {hit}
                    </mark>
                    {after}
                  </span>
                  <div
                    className="hidden shrink-0 items-center gap-0.5 group-hover:flex group-focus-within:flex"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {replaceOpen && !file.readOnly && (
                      <button
                        type="button"
                        disabled={replacing || Boolean(effectiveRegexError)}
                        onClick={() => handleReplaceSingleMatch(file, match)}
                        aria-label={t.files.globalSearchReplaceMatch}
                        title={t.files.globalSearchReplaceMatch}
                        className="flex h-4 w-4 items-center justify-center rounded text-fg-muted hover:bg-bg-active hover:text-fg-primary disabled:opacity-40"
                      >
                        <Replace className="h-3 w-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => dismissMatch(file.relPath, match)}
                      aria-label={t.files.globalSearchDismissMatch}
                      title={t.files.globalSearchDismissMatch}
                      className="flex h-4 w-4 items-center justify-center rounded text-fg-muted hover:bg-bg-active hover:text-fg-primary"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        ) : null}
      </div>

      {/* Expand limits action bar or final cap notice when search is truncated */}
      {results?.truncated && (
        <div className="shrink-0 border-t border-border-subtle bg-bg-sidebar px-2 py-1.5">
          {!expandedLimits ? (
            <Button
              variant="subtle"
              size="xs"
              loading={searching}
              onClick={() => {
                skipNextDebounceRef.current = true
                preserveCollapseOnceRef.current = true
                setExpandedLimits(true)
              }}
              className="w-full"
            >
              {t.files.globalSearchLoadMore}
            </Button>
          ) : (
            <p className="px-0.5 text-[10.5px] leading-relaxed text-fg-muted">
              {t.files.globalSearchLimitReachedHint}
            </p>
          )}
        </div>
      )}
    </div>
  )
})
