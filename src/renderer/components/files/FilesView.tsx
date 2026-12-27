import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ASSISTANT_MENU_ITEM_CLS, AssistantMenuItem, attachAssistantContext, useAssistantAvailable } from '@renderer/components/ai/AssistantContextAction'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import * as ContextMenu from '@radix-ui/react-context-menu'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import { useVirtualizer } from '@tanstack/react-virtual'
import hljs from 'highlight.js'
import {
  Bot,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronUp,
  Code2,
  Copy,
  Crosshair,
  ExternalLink,
  Eye,
  FileCode2,
  FileWarning,
  FolderOpen,
  FolderTree,
  History,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  WrapText,
  X
} from 'lucide-react'
import type { FileStatusKind, RepoFileContent, RepoFsEntry } from '@shared/git-types'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { usePanelMinSize } from '@renderer/hooks/usePanelMinSize'
import { Button } from '@renderer/components/ui/primitives'
import { MarkdownBody } from '@renderer/components/ui/MarkdownBody'
import { FileTypeIcon, FolderTypeIcon } from '@renderer/components/ui/FileTypeIcon'
import { cn, formatBytes, splitFilePath } from '@renderer/utils/cn'

const FILE_TREE_MIN_PX = 220
const FILE_EDITOR_MIN_PERCENT = 48

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

const HIGHLIGHT_CACHE_LIMIT = 5000
const HIGHLIGHT_MAX_LEN = 600
const HIGHLIGHT_MAX_LINES = 3000
const highlightCache = new Map<string, string>()

function highlightLine(text: string, language: string): string {
  if (!text) return ''
  if (language === 'plaintext' || text.length > HIGHLIGHT_MAX_LEN || !hljs.getLanguage(language)) {
    return escapeHtml(text)
  }
  const key = `${language}\0${text}`
  const cached = highlightCache.get(key)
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
  highlightCache.set(key, html)
  return html
}

function highlightWithSearch(text: string, query: string, caseSensitive: boolean): string {
  const source = caseSensitive ? text : text.toLowerCase()
  const needle = caseSensitive ? query : query.toLowerCase()
  let cursor = 0
  let idx = source.indexOf(needle, cursor)
  let out = ''
  let count = 0
  while (idx !== -1 && count < 40) {
    if (idx > cursor) out += escapeHtml(text.slice(cursor, idx))
    out += `<mark class="rounded-sm bg-status-modifiedBg text-fg-primary ring-1 ring-status-modified">${escapeHtml(
      text.slice(idx, idx + query.length)
    )}</mark>`
    cursor = idx + query.length
    idx = source.indexOf(needle, cursor)
    count += 1
  }
  if (cursor < text.length) out += escapeHtml(text.slice(cursor))
  return out
}

function getStatusBadgeInfo(kind?: FileStatusKind): { letter: string; cls: string } | null {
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
      return { letter: 'A', cls: 'text-status-added' }
    case 'untracked':
      return { letter: 'U', cls: 'text-status-added' }
    case 'renamed':
    case 'copied':
      return { letter: 'R', cls: 'text-status-renamed' }
    default:
      return null
  }
}

function joinNativePath(repoPath: string, relPath: string): string {
  const sep = repoPath.includes('\\') ? '\\' : '/'
  const cleanRoot = repoPath.replace(/[/\\]+$/, '')
  const cleanRel = relPath.replace(/^[/\\]+/, '').replace(/[/\\]+/g, sep)
  return cleanRel ? `${cleanRoot}${sep}${cleanRel}` : cleanRoot
}

interface FlatTreeNode {
  entry: RepoFsEntry
  depth: number
}

/**
 * Direct inline syntax-highlighted code editor using a zero-drift CSS Grid auto-grow overlay.
 * Preserves native selection, undo/redo, Tab/Shift+Tab indentation, Enter auto-indent, and Ctrl+S save.
 */
const InlineCodeEditor = React.memo(function InlineCodeEditor({
  value,
  language,
  wordWrap,
  tabSize,
  findOpen,
  findQuery,
  findCaseSensitive,
  activeMatchIdx,
  filePath,
  jump,
  attachTriggerRef,
  onChange,
  onSave,
  onMatchesChange
}: {
  value: string
  language: string
  wordWrap: boolean
  tabSize: number
  findOpen: boolean
  findQuery: string
  findCaseSensitive: boolean
  activeMatchIdx: number
  filePath: string
  jump?: { path: string; line: number; endLine?: number }
  attachTriggerRef?: React.MutableRefObject<(() => void) | null>
  onChange: (next: string) => void
  onSave: () => void
  onMatchesChange: (count: number) => void
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const assistantAvailable = useAssistantAvailable()
  const { t } = useI18n()
  const [hasSelection, setHasSelection] = useState(false)
  useEffect(() => {
    const textarea = textareaRef.current
    if (!textarea || jump?.path !== filePath) return
    const lines = textarea.value.split('\n')
    const startIndex = Math.min(Math.max(1, jump.line), lines.length) - 1
    const endIndex = jump.endLine
      ? Math.min(Math.max(startIndex + 1, jump.endLine), lines.length) - 1
      : startIndex
    const startOffset = lines.slice(0, startIndex).reduce((sum, line) => sum + line.length + 1, 0)
    const endOffset = lines.slice(0, endIndex).reduce((sum, line) => sum + line.length + 1, 0) + lines[endIndex].length
    textarea.focus()
    textarea.setSelectionRange(startOffset, endOffset)
    setCursorLine(startIndex)
    if (scrollRef.current) {
      const lineHeight = Number.parseFloat(getComputedStyle(textarea).lineHeight) || 18
      scrollRef.current.scrollTop = Math.max(0, startIndex * lineHeight - scrollRef.current.clientHeight / 3)
    }
  }, [filePath, jump])
  const attachSelection = () => {
    const textarea = textareaRef.current
    if (!textarea) return
    const { selectionStart, selectionEnd } = textarea
    if (selectionStart === selectionEnd) {
      attachAssistantContext({ kind: 'file', path: filePath })
      return
    }
    const startLine = textarea.value.slice(0, selectionStart).split('\n').length
    const endLine = textarea.value.slice(0, selectionEnd - 1).split('\n').length
    attachAssistantContext({ kind: 'file', path: filePath, startLine, endLine }, textarea.value.slice(selectionStart, selectionEnd))
  }
  useEffect(() => {
    if (!attachTriggerRef) return
    attachTriggerRef.current = attachSelection
    return () => {
      attachTriggerRef.current = null
    }
  })
  const [cursorLine, setCursorLine] = useState(0)

  const lines = useMemo(() => value.split('\n'), [value])

  const matchLines = useMemo(() => {
    const q = findQuery.trim()
    if (!findOpen || !q) return [] as number[]
    const needle = findCaseSensitive ? q : q.toLowerCase()
    const hits: number[] = []
    for (let i = 0; i < lines.length; i += 1) {
      const hay = findCaseSensitive ? lines[i] : lines[i].toLowerCase()
      if (hay.includes(needle)) hits.push(i)
    }
    return hits
  }, [lines, findOpen, findQuery, findCaseSensitive])

  const matchLineSet = useMemo(() => new Set(matchLines), [matchLines])
  const activeMatchLine =
    matchLines.length > 0 ? matchLines[Math.min(activeMatchIdx, matchLines.length - 1)] : -1

  useEffect(() => {
    onMatchesChange(matchLines.length)
  }, [matchLines.length, onMatchesChange])

  // Scroll the active Ctrl+F match line into view cleanly
  useEffect(() => {
    if (activeMatchLine < 0 || !scrollRef.current) return
    const container = scrollRef.current
    const computedFontSize = parseFloat(getComputedStyle(container).fontSize) || 12.5
    const lineH = computedFontSize * 1.6
    const targetTop = Math.max(0, activeMatchLine * lineH - container.clientHeight / 2 + lineH)
    container.scrollTo({ top: targetTop, behavior: 'smooth' })
  }, [activeMatchLine])

  // Per-line cached syntax highlight HTML (trailing newline keeps height synced with textarea)
  const highlightedHtml = useMemo(() => {
    const q = findOpen ? findQuery.trim() : ''
    const allowHighlight = lines.length <= HIGHLIGHT_MAX_LINES
    const rendered = lines.map((line, idx) => {
      if (q && matchLineSet.has(idx)) {
        return highlightWithSearch(line, q, findCaseSensitive)
      }
      return allowHighlight ? highlightLine(line, language) : escapeHtml(line)
    })
    return `${rendered.join('\n')}\n`
  }, [lines, language, findOpen, findQuery, findCaseSensitive, matchLineSet])

  const syncCursorLine = () => {
    const el = textareaRef.current
    if (!el) return
    const pos = el.selectionStart ?? 0
    let line = 0
    for (let i = 0; i < pos; i += 1) {
      if (value.charCodeAt(i) === 10) line += 1
    }
    setCursorLine(line)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget
    const mod = e.ctrlKey || e.metaKey

    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault()
      onSave()
      return
    }

    // Tab / Shift+Tab indentation
    if (e.key === 'Tab') {
      e.preventDefault()
      const start = el.selectionStart
      const end = el.selectionEnd
      const indent = ' '.repeat(tabSize)

      if (start === end && !e.shiftKey) {
        const next = `${value.slice(0, start)}${indent}${value.slice(end)}`
        onChange(next)
        requestAnimationFrame(() => {
          el.setSelectionRange(start + indent.length, start + indent.length)
          syncCursorLine()
        })
        return
      }

      const lineStart = value.lastIndexOf('\n', start - 1) + 1
      const lineEndIdx = value.indexOf('\n', end)
      const blockEnd = lineEndIdx === -1 ? value.length : lineEndIdx
      const block = value.slice(lineStart, blockEnd)
      const blockLines = block.split('\n')

      let deltaStart = 0
      let deltaTotal = 0
      const transformed = blockLines.map((ln, idx) => {
        if (e.shiftKey) {
          let removed = 0
          if (ln.startsWith('\t')) removed = 1
          else {
            while (removed < tabSize && ln[removed] === ' ') removed += 1
          }
          if (idx === 0) deltaStart = -removed
          deltaTotal -= removed
          return ln.slice(removed)
        }
        if (idx === 0) deltaStart = indent.length
        deltaTotal += indent.length
        return indent + ln
      })

      const next = `${value.slice(0, lineStart)}${transformed.join('\n')}${value.slice(blockEnd)}`
      onChange(next)
      requestAnimationFrame(() => {
        const nextStart = Math.max(lineStart, start + deltaStart)
        const nextEnd = Math.max(nextStart, end + deltaTotal)
        el.setSelectionRange(nextStart, nextEnd)
        syncCursorLine()
      })
      return
    }

    // Auto-preserve indentation on Enter
    if (e.key === 'Enter' && !mod && !e.altKey) {
      const start = el.selectionStart
      const end = el.selectionEnd
      const lineStart = value.lastIndexOf('\n', start - 1) + 1
      const currentPrefix = value.slice(lineStart, start)
      const leadingWs = currentPrefix.match(/^[\t ]*/)?.[0] ?? ''
      if (leadingWs) {
        e.preventDefault()
        const insertion = `\n${leadingWs}`
        const next = `${value.slice(0, start)}${insertion}${value.slice(end)}`
        onChange(next)
        requestAnimationFrame(() => {
          const caret = start + insertion.length
          el.setSelectionRange(caret, caret)
          syncCursorLine()
        })
      }
    }
  }

  const gutterDigits = Math.max(3, String(lines.length).length)
  const gutterWidthPx = gutterDigits * 8 + 24

  return (
    <div
      ref={scrollRef}
      style={{ tabSize }}
      className="code-diff-text flex flex-1 overflow-auto bg-bg-app"
    >
      <div className="flex min-h-full min-w-full items-stretch">
        {/* Sticky Line Number Gutter (hidden when wordWrap is on to prevent line-wrap row mismatch) */}
        {!wordWrap && (
          <div
            style={{ width: gutterWidthPx }}
            aria-hidden="true"
            className="surface-solid-app sticky left-0 z-10 shrink-0 select-none border-r border-border-subtle py-2.5 pr-3 pl-2 text-right font-code text-[11px] leading-[1.6]"
          >
            {lines.map((_, idx) => {
              const isMatch = idx === activeMatchLine
              const isCur = idx === cursorLine
              return (
                <div
                  key={idx}
                  className={cn(
                    'leading-[1.6]',
                    isMatch
                      ? 'text-status-modified font-semibold'
                      : isCur
                        ? 'text-accent font-medium'
                        : 'text-fg-subtle'
                  )}
                >
                  {idx + 1}
                </div>
              )
            })}
          </div>
        )}

        {/* Zero-drift CSS Grid Overlay: Highlighted <pre> + Transparent <textarea> */}
        <div className="relative grid flex-1 min-w-0">
          <pre
            aria-hidden="true"
            className={cn(
              'col-start-1 row-start-1 m-0 pointer-events-none select-none py-2.5 pl-3.5 pr-6 font-code leading-[1.6] text-fg-primary',
              wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
            )}
            dangerouslySetInnerHTML={{ __html: highlightedHtml }}
          />
          <ContextMenu.Root>
          <ContextMenu.Trigger asChild disabled={!assistantAvailable || !hasSelection}>
          <textarea
            ref={textareaRef}
            value={value}
            onChange={(e) => {
              onChange(e.target.value)
              syncCursorLine()
            }}
            onKeyDown={handleKeyDown}
            onKeyUp={syncCursorLine}
            onClick={syncCursorLine}
            onSelect={(event) => {
              syncCursorLine()
              setHasSelection(event.currentTarget.selectionStart !== event.currentTarget.selectionEnd)
            }}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            className={cn(
              'code-editor-input selectable col-start-1 row-start-1 m-0 h-full w-full resize-none overflow-hidden border-0 bg-transparent py-2.5 pl-3.5 pr-6 font-code leading-[1.6] focus:outline-none',
              wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
            )}
          />
          </ContextMenu.Trigger>
          <ContextMenu.Portal>
            <ContextMenu.Content className="ui-context-anim z-[70] min-w-[180px] rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs">
              <ContextMenu.Item className={ASSISTANT_MENU_ITEM_CLS} onSelect={attachSelection}>
                <Bot className="h-3.5 w-3.5 shrink-0 text-accent" />
                <span>{t.ai.attachContext}</span>
              </ContextMenu.Item>
            </ContextMenu.Content>
          </ContextMenu.Portal>
          </ContextMenu.Root>
        </div>
      </div>
    </div>
  )
})

export function FilesView() {
  const { t, fmt } = useI18n()
  const assistantAvailable = useAssistantAvailable()
  const editorAttachRef = useRef<(() => void) | null>(null)
  const fileTreePane = usePanelMinSize(FILE_TREE_MIN_PX, 18, 100 - FILE_EDITOR_MIN_PERCENT)
  const repoPath = useAppStore((s) => s.settings.activeRepoPath)
  const fileToOpen = useAppStore((s) => s.fileToOpen)
  const [assistantLineJump, setAssistantLineJump] = useState<{ path: string; line: number; endLine?: number }>()
  const isIslands = useAppStore((s) => s.settings.layoutMode === 'islands')
  const defaultWordWrap = useAppStore((s) => s.settings.wordWrap)
  const tabSize = useAppStore((s) => s.settings.tabSize)
  const status = useAppStore((s) => s.status)
  const openFileHistory = useAppStore((s) => s.openFileHistory)
  const refreshActiveRepo = useAppStore((s) => s.refreshActiveRepo)
  const openConfirm = useAppStore((s) => s.openConfirm)
  const pushToast = useAppStore((s) => s.pushToast)
  const handleGitResult = useAppStore((s) => s.handleGitResult)

  // Explorer state
  const [dirCache, setDirCache] = useState<Record<string, RepoFsEntry[]>>({})
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set())
  const [loadingDirs, setLoadingDirs] = useState<Set<string>>(() => new Set())
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<RepoFsEntry[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [treeCtxMenu, setTreeCtxMenu] = useState<{
    entry: RepoFsEntry
    x: number
    y: number
  } | null>(null)

  // Multi-tab editor state
  const [openTabs, setOpenTabs] = useState<string[]>([])
  const [activeFile, setActiveFile] = useState<string | null>(null)
  const tabScrollRef = useRef<HTMLDivElement>(null)
  const [fileCache, setFileCache] = useState<Record<string, RepoFileContent>>({})
  const [draftCache, setDraftCache] = useState<Record<string, string>>({})
  const [eolCache, setEolCache] = useState<Record<string, '\r\n' | '\n'>>({})
  const [externalConflictFiles, setExternalConflictFiles] = useState<Set<string>>(() => new Set())
  const [fileLoading, setFileLoading] = useState(false)
  const [savingFile, setSavingFile] = useState(false)
  const [wordWrap, setWordWrap] = useState<boolean>(defaultWordWrap)
  const [previewMode, setPreviewMode] = useState<'preview' | 'source'>('preview')
  const [imageZoomActual, setImageZoomActual] = useState(false)
  const [tabCtxMenu, setTabCtxMenu] = useState<{ tabPath: string; x: number; y: number } | null>(
    null
  )

  // In-file Ctrl+F find state
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findCaseSensitive, setFindCaseSensitive] = useState(false)
  const [matchCount, setMatchCount] = useState(0)
  const [activeMatchIdx, setActiveMatchIdx] = useState(0)
  const findInputRef = useRef<HTMLInputElement>(null)
  const treeScrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const tab = tabScrollRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
    tab?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeFile, openTabs.length])

  const repoName = useMemo(() => {
    if (!repoPath) return ''
    return repoPath.replace(/\\/g, '/').split('/').filter(Boolean).pop() || repoPath
  }, [repoPath])

  const isTabDirty = useCallback(
    (relPath: string): boolean => {
      const file = fileCache[relPath]
      if (!file || file.content === undefined) return false
      const draft = draftCache[relPath]
      if (draft === undefined) return false
      return draft !== file.content.replace(/\r\n/g, '\n')
    },
    [fileCache, draftCache]
  )

  // Git status lookup map for files + ancestor folders
  const { fileStatusMap, dirtyFolders } = useMemo(() => {
    const fMap = new Map<string, FileStatusKind>()
    const dSet = new Set<string>()
    const priority: Record<FileStatusKind, number> = {
      unmerged: 6,
      deleted: 5,
      modified: 4,
      typechange: 4,
      added: 3,
      renamed: 2,
      copied: 2,
      untracked: 1
    }
    const register = (rawPath: string, kind: FileStatusKind) => {
      const p = rawPath.replace(/\\/g, '/').replace(/^\/+/, '')
      const prev = fMap.get(p)
      if (!prev || priority[kind] > priority[prev]) {
        fMap.set(p, kind)
      }
      const parts = p.split('/')
      for (let i = 1; i < parts.length; i += 1) {
        dSet.add(parts.slice(0, i).join('/'))
      }
    }
    if (status) {
      for (const f of status.staged) register(f.path, f.status)
      for (const f of status.unstaged) register(f.path, f.status)
      for (const f of status.untracked) register(f.path, f.status)
    }
    return { fileStatusMap: fMap, dirtyFolders: dSet }
  }, [status])

  const loadDirectory = useCallback(
    async (relPath: string) => {
      if (!repoPath) return
      setLoadingDirs((prev) => new Set(prev).add(relPath))
      try {
        const res = await window.gitDesktop.fsReadDir(repoPath, relPath)
        if (res.ok && res.data) {
          setDirCache((prev) => ({ ...prev, [relPath]: res.data! }))
        } else {
          handleGitResult(res)
        }
      } finally {
        setLoadingDirs((prev) => {
          const next = new Set(prev)
          next.delete(relPath)
          return next
        })
      }
    },
    [repoPath, handleGitResult]
  )

  const cacheFile = useCallback((relPath: string, data: RepoFileContent) => {
    setFileCache((prev) => ({ ...prev, [relPath]: data }))
    if (data.content === undefined) return
    const content = data.content
    const eol = content.includes('\r\n') ? '\r\n' : '\n'
    setEolCache((prev) => ({ ...prev, [relPath]: eol }))
    setDraftCache((prev) => ({ ...prev, [relPath]: content.replace(/\r\n/g, '\n') }))
  }, [])

  const loadFile = useCallback(
    async (relPath: string, force = false) => {
      if (!repoPath) return
      if (!force && fileCache[relPath]) return
      setFileLoading(true)
      try {
        const res = await window.gitDesktop.fsReadFile(repoPath, relPath)
        if (res.ok && res.data) {
          cacheFile(relPath, res.data)
          setExternalConflictFiles((prev) => {
            if (!prev.has(relPath)) return prev
            const next = new Set(prev)
            next.delete(relPath)
            return next
          })
        } else {
          handleGitResult(res)
        }
      } finally {
        setFileLoading(false)
      }
    },
    [repoPath, fileCache, handleGitResult, cacheFile]
  )

  const saveFile = useCallback(
    async (relPath: string, force = false) => {
      if (!repoPath || savingFile) return
      if (typeof window.gitDesktop.fsWriteFile !== 'function') {
        pushToast({ kind: 'error', title: t.files.restartRequiredHint })
        return
      }
      const file = fileCache[relPath]
      const draft = draftCache[relPath]
      if (!file || draft === undefined) return
      const eol = eolCache[relPath] ?? '\n'
      const diskText = eol === '\r\n' ? draft.replace(/\n/g, '\r\n') : draft
      setSavingFile(true)
      try {
        const res = await window.gitDesktop.fsWriteFile(repoPath, relPath, diskText, {
          expectedMtimeMs: file.mtimeMs,
          force
        })
        if (!res.ok && res.error?.code === 'FS_CONFLICT') {
          setExternalConflictFiles((prev) => new Set(prev).add(relPath))
          handleGitResult(res)
          return
        }
        if (handleGitResult(res, fmt(t.toast.fileSaved, { name: file.name })) && res.data) {
          const updatedMeta = res.data
          setFileCache((prev) => {
            const cur = prev[relPath]
            if (!cur) return prev
            return {
              ...prev,
              [relPath]: {
                ...cur,
                content: diskText,
                size: updatedMeta.size,
                lineCount: updatedMeta.lineCount,
                mtimeMs: updatedMeta.mtimeMs
              }
            }
          })
          setExternalConflictFiles((prev) => {
            if (!prev.has(relPath)) return prev
            const next = new Set(prev)
            next.delete(relPath)
            return next
          })
          void refreshActiveRepo(['status'])
        }
      } finally {
        setSavingFile(false)
      }
    },
    [
      repoPath,
      savingFile,
      fileCache,
      draftCache,
      eolCache,
      handleGitResult,
      pushToast,
      fmt,
      t.toast.fileSaved,
      t.files.restartRequiredHint,
      refreshActiveRepo
    ]
  )

  const revertDraft = useCallback(
    (relPath: string) => {
      const file = fileCache[relPath]
      if (!file || file.content === undefined) return
      setDraftCache((prev) => ({ ...prev, [relPath]: file.content!.replace(/\r\n/g, '\n') }))
    },
    [fileCache]
  )

  // The parent mounts a fresh file workspace for each repository.
  useEffect(() => {
    void loadDirectory('')
  }, [loadDirectory])

  // Watch external disk modifications on the active open file:
  // auto-sync if clean, or surface a non-destructive conflict banner if dirty.
  useEffect(() => {
    if (!repoPath || !activeFile) return
    const unsub = window.gitDesktop.onRepoChanged((event) => {
      if (event.repoPath.toLowerCase() !== repoPath.toLowerCase()) return
      const cached = fileCache[activeFile]
      if (!cached) return
      void window.gitDesktop.fsReadFile(repoPath, activeFile).then((res) => {
        if (!res.ok || !res.data) return
        const disk = res.data
        if (Math.abs(disk.mtimeMs - cached.mtimeMs) <= 2) return
        if (!isTabDirty(activeFile)) {
          setFileCache((prev) => ({ ...prev, [activeFile]: disk }))
          if (disk.content !== undefined) {
            const eol: '\r\n' | '\n' = disk.content.includes('\r\n') ? '\r\n' : '\n'
            setEolCache((prev) => ({ ...prev, [activeFile]: eol }))
            setDraftCache((prev) => ({ ...prev, [activeFile]: disk.content!.replace(/\r\n/g, '\n') }))
          }
        } else {
          setExternalConflictFiles((prev) => new Set(prev).add(activeFile))
        }
      })
    })
    return unsub
  }, [repoPath, activeFile, fileCache, isTabDirty])

  // Debounced cross-repo filename search
  useEffect(() => {
    if (!repoPath) return
    const q = searchQuery.trim()
    if (!q) {
      setSearchResults(null)
      setSearching(false)
      return
    }
    let cancelled = false
    setSearching(true)
    const timer = setTimeout(async () => {
      try {
        const res = await window.gitDesktop.fsSearchFiles(repoPath, q)
        if (!cancelled) {
          setSearchResults(res.ok && res.data ? res.data : [])
        }
      } finally {
        if (!cancelled) setSearching(false)
      }
    }, 180)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [repoPath, searchQuery])

  // Close floating menus on outside click or Escape
  useEffect(() => {
    if (!treeCtxMenu && !tabCtxMenu) return
    const close = () => {
      setTreeCtxMenu(null)
      setTabCtxMenu(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [treeCtxMenu, tabCtxMenu])

  // Bind Ctrl+F and Ctrl+S inside FilesView
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'f') {
        if (!activeFile) return
        e.preventDefault()
        setFindOpen(true)
        requestAnimationFrame(() => {
          findInputRef.current?.focus()
          findInputRef.current?.select()
        })
      } else if (mod && e.key.toLowerCase() === 's') {
        if (!activeFile || !isTabDirty(activeFile)) return
        e.preventDefault()
        void saveFile(activeFile)
      } else if (e.key === 'Escape' && findOpen) {
        setFindOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeFile, findOpen, isTabDirty, saveFile])

  const openFileTab = useCallback(
    (relPath: string, preloaded?: RepoFileContent) => {
      setOpenTabs((prev) => (prev.includes(relPath) ? prev : [...prev, relPath]))
      setActiveFile(relPath)
      setImageZoomActual(false)
      const lower = relPath.toLowerCase()
      setPreviewMode(
        lower.endsWith('.md') || lower.endsWith('.markdown') || lower.endsWith('.svg')
          ? 'preview'
          : 'source'
      )
      setActiveMatchIdx(0)
      if (!fileCache[relPath]) {
        if (preloaded) cacheFile(relPath, preloaded)
        else void loadFile(relPath)
      }
    },
    [loadFile, fileCache, cacheFile]
  )

  useEffect(() => {
    if (!fileToOpen || useAppStore.getState().fileToOpen !== fileToOpen) return
    const line = useAppStore.getState().assistantFileLine
    const endLine = useAppStore.getState().assistantFileEndLine
    setAssistantLineJump(line ? { path: fileToOpen.relPath, line, endLine } : undefined)
    useAppStore.setState({ fileToOpen: null, assistantFileLine: undefined, assistantFileEndLine: undefined })
    openFileTab(fileToOpen.relPath, fileToOpen)
  }, [fileToOpen, openFileTab])

  // Unified batch tab closer with unsaved-changes protection
  const closeTabs = useCallback(
    (targets: string[]) => {
      if (targets.length === 0) return
      const targetSet = new Set(targets)
      const dirtyTargets = targets.filter((p) => isTabDirty(p))

      const executeClose = () => {
        setOpenTabs((prev) => {
          const next = prev.filter((p) => !targetSet.has(p))
          if (activeFile && targetSet.has(activeFile)) {
            const oldIdx = prev.indexOf(activeFile)
            const fallback = next[Math.min(oldIdx, next.length - 1)] ?? null
            setActiveFile(fallback)
            if (fallback) void loadFile(fallback)
            else setFindOpen(false)
          }
          return next
        })
        setDraftCache((prev) => {
          const next = { ...prev }
          for (const p of targets) delete next[p]
          return next
        })
      }

      if (dirtyTargets.length > 0) {
        const desc =
          dirtyTargets.length === 1
            ? fmt(t.files.unsavedCloseDesc, { name: splitFilePath(dirtyTargets[0]).name })
            : fmt(t.files.unsavedCloseMultiDesc, { count: dirtyTargets.length })
        openConfirm({
          title: t.files.unsavedCloseTitle,
          description: desc,
          confirmLabel: t.files.discardAndClose,
          danger: true,
          onConfirm: executeClose
        })
        return
      }

      executeClose()
    },
    [activeFile, isTabDirty, loadFile, openConfirm, fmt, t.files]
  )

  const toggleDir = useCallback(
    (relPath: string) => {
      setExpandedDirs((prev) => {
        const next = new Set(prev)
        if (next.has(relPath)) {
          next.delete(relPath)
        } else {
          next.add(relPath)
          if (!dirCache[relPath]) {
            void loadDirectory(relPath)
          }
        }
        return next
      })
    },
    [dirCache, loadDirectory]
  )

  const revealDirPath = useCallback(
    async (dirRelPath: string) => {
      setSearchQuery('')
      setSearchResults(null)
      const parts = dirRelPath.split('/').filter(Boolean)
      const nextExpanded = new Set(expandedDirs)
      let acc = ''
      for (const part of parts) {
        acc = acc ? `${acc}/${part}` : part
        nextExpanded.add(acc)
        if (!dirCache[acc]) {
          await loadDirectory(acc)
        }
      }
      setExpandedDirs(nextExpanded)
    },
    [expandedDirs, dirCache, loadDirectory]
  )

  const refreshTree = useCallback(async () => {
    const dirsToRefresh = ['', ...Array.from(expandedDirs)]
    await Promise.all(dirsToRefresh.map((d) => loadDirectory(d)))
    if (activeFile && !isTabDirty(activeFile)) {
      await loadFile(activeFile, true)
    }
  }, [expandedDirs, loadDirectory, activeFile, isTabDirty, loadFile])

  // Flatten visible directory tree for virtualized rendering
  const flatNodes = useMemo<FlatTreeNode[]>(() => {
    const out: FlatTreeNode[] = []
    const walk = (parentRel: string, depth: number) => {
      const children = dirCache[parentRel]
      if (!children) return
      for (const entry of children) {
        out.push({ entry, depth })
        if (entry.kind === 'dir' && expandedDirs.has(entry.relPath)) {
          walk(entry.relPath, depth + 1)
        }
      }
    }
    walk('', 0)
    return out
  }, [dirCache, expandedDirs])

  const treeVirtualizer = useVirtualizer({
    count: flatNodes.length,
    getScrollElement: () => treeScrollRef.current,
    estimateSize: () => 28,
    overscan: 16
  })

  // Disambiguate duplicate tab filenames (just like VS Code)
  const duplicateTabNames = useMemo(() => {
    const counts = new Map<string, number>()
    for (const p of openTabs) {
      const { name } = splitFilePath(p)
      counts.set(name, (counts.get(name) ?? 0) + 1)
    }
    const dupes = new Set<string>()
    for (const [k, v] of counts) {
      if (v > 1) dupes.add(k)
    }
    return dupes
  }, [openTabs])

  const currentFile = activeFile ? fileCache[activeFile] ?? null : null
  useEffect(() => {
    if (!repoPath) return
    const current = useAppStore.getState().assistantCurrentContext
    if (activeFile) useAppStore.setState({
      assistantCurrentContext: { repoPath, view: 'files', context: { kind: 'file', path: activeFile } }
    })
    else if (current?.repoPath === repoPath && current.view === 'files') {
      useAppStore.setState({ assistantCurrentContext: undefined })
    }
  }, [activeFile, repoPath])
  const currentDraft =
    activeFile && draftCache[activeFile] !== undefined
      ? draftCache[activeFile]
      : (currentFile?.content ?? '').replace(/\r\n/g, '\n')
  const currentDirty = activeFile ? isTabDirty(activeFile) : false
  const currentLineCount = useMemo(() => {
    if (!currentFile || currentFile.content === undefined) return currentFile?.lineCount
    return currentDraft.length === 0 ? 0 : currentDraft.split('\n').length
  }, [currentFile, currentDraft])

  const isMarkdownFile = Boolean(
    currentFile &&
      !currentFile.isBinary &&
      !currentFile.isLarge &&
      /\.(md|markdown)$/i.test(currentFile.name)
  )
  const isSvgFile = Boolean(
    currentFile && !currentFile.isLarge && currentFile.name.toLowerCase().endsWith('.svg')
  )
  const supportsPreviewToggle = isMarkdownFile || isSvgFile
  const svgPreviewUrl = useMemo(() => {
    if (!isSvgFile) return currentFile?.imageDataUrl
    if (!currentDirty && currentFile?.imageDataUrl) return currentFile.imageDataUrl
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(currentDraft)}`
  }, [isSvgFile, currentDirty, currentFile?.imageDataUrl, currentDraft])

  const copyText = async (text: string) => {
    await window.gitDesktop.copyToClipboard(text)
    pushToast({ kind: 'info', title: t.toast.copied })
  }

  const handleMatchesChange = useCallback((count: number) => {
    setMatchCount(count)
    setActiveMatchIdx((prev) => (count === 0 ? 0 : Math.min(prev, count - 1)))
  }, [])

  const stepMatch = (delta: number) => {
    if (matchCount === 0) return
    setActiveMatchIdx((prev) => (prev + delta + matchCount) % matchCount)
  }

  if (!repoPath) return null

  const treeActions = [
    { label: t.files.collapseAll, icon: ChevronsDownUp, run: () => setExpandedDirs(new Set()) },
    { label: t.files.refresh, icon: RefreshCw, run: () => void refreshTree() },
    {
      label: t.toolbar.showInExplorer,
      icon: FolderOpen,
      run: () => void window.gitDesktop.showInExplorer(repoPath)
    }
  ]
  const treeActionClass =
    'h-6 w-6 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg-primary'

  return (
    <div
      ref={fileTreePane.ref}
      className={cn('flex h-full flex-col bg-bg-app', isIslands && 'island-card')}
    >
      <PanelGroup direction="horizontal" autoSaveId="files-explorer-split" className="h-full">
        {/* Left: Modern Directory Tree Explorer */}
        <Panel
          id="files-explorer-tree"
          defaultSize={Math.max(25, fileTreePane.minSize)}
          minSize={fileTreePane.minSize}
          maxSize={Math.max(46, fileTreePane.minSize)}
          className="files-explorer-pane flex min-w-0 flex-col bg-bg-sidebar/40"
        >
          {/* Explorer Header */}
          <div className="files-explorer-header flex h-10 shrink-0 items-center gap-2 border-b border-border-subtle px-3">
            <span className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-xs font-semibold text-fg-primary">
              <FolderTree className="h-3.5 w-3.5 shrink-0 text-accent" />
              <span className="min-w-0 truncate" title={repoName}>
                {repoName}
              </span>
            </span>
            <div className="files-explorer-actions flex shrink-0 items-center gap-0.5">
              {treeActions.map(({ label, icon: Icon, run }) => (
                <button
                  key={label}
                  type="button"
                  onClick={run}
                  aria-label={label}
                  title={label}
                  className={cn('flex', treeActionClass)}
                >
                  <Icon className="h-3.5 w-3.5" />
                </button>
              ))}
            </div>
            <DropdownMenu.Root modal={false}>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  aria-label={t.toolbar.moreActions}
                  title={t.toolbar.moreActions}
                  className={cn('files-explorer-more max-w-full', treeActionClass)}
                >
                  <MoreHorizontal className="h-3.5 w-3.5" />
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  align="end"
                  sideOffset={6}
                  hideWhenDetached
                  className="ui-popover-anim z-50 rounded-lg border border-border-default bg-bg-elevated p-1 text-xs shadow-popover"
                >
                  {treeActions.map(({ label, icon: Icon, run }) => (
                    <DropdownMenu.Item
                      key={label}
                      onSelect={run}
                      className="flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-2.5 py-1.5 text-fg-primary outline-none data-[highlighted]:bg-bg-hover"
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                      {label}
                    </DropdownMenu.Item>
                  ))}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>

          {/* Quick File Search */}
          <div className="shrink-0 border-b border-border-subtle p-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t.files.searchPlaceholder}
                className={cn(
                  'h-7 w-full rounded-lg border border-border-default bg-bg-app pl-8 text-xs text-fg-primary placeholder:text-fg-subtle focus:border-accent focus:outline-none',
                  searchQuery ? 'pr-7' : 'pr-2.5'
                )}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-fg-muted hover:text-fg-primary"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          {/* Search Results OR Virtualized Directory Tree */}
          {searchResults !== null ? (
            <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
              {searching ? (
                <div className="flex items-center justify-center gap-2 py-8 text-xs text-fg-muted">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                  <span>{t.files.searching}</span>
                </div>
              ) : searchResults.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-fg-subtle">
                  {t.files.noSearchMatch}
                </div>
              ) : (
                searchResults.map((entry) => {
                  const { name, dir } = splitFilePath(entry.relPath)
                  const badge = getStatusBadgeInfo(fileStatusMap.get(entry.relPath))
                  const isAct = activeFile === entry.relPath
                  const dirty = isTabDirty(entry.relPath)
                  return (
                    <button
                      key={entry.relPath}
                      type="button"
                      title={entry.relPath}
                      onClick={() => openFileTab(entry.relPath)}
                      onContextMenu={(e) => {
                        e.preventDefault()
                        setTabCtxMenu(null)
                        setTreeCtxMenu({ entry, x: e.clientX, y: e.clientY })
                      }}
                      className={cn(
                        'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors',
                        isAct
                          ? 'bg-bg-selected text-fg-primary font-medium'
                          : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                      )}
                    >
                      <FileTypeIcon name={entry.name} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate leading-tight">{name}</div>
                        {dir && (
                          <div className="truncate text-[10.5px] text-fg-subtle leading-tight mt-0.5">
                            {dir}
                          </div>
                        )}
                      </div>
                      {dirty && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />}
                      {badge && (
                        <span
                          className={cn('font-mono text-[10.5px] font-semibold shrink-0', badge.cls)}
                        >
                          {badge.letter}
                        </span>
                      )}
                    </button>
                  )
                })
              )}
            </div>
          ) : (
            <div ref={treeScrollRef} className="flex-1 overflow-y-auto py-1.5 select-none">
              {loadingDirs.has('') && flatNodes.length === 0 ? (
                <div className="flex items-center justify-center gap-2 py-8 text-xs text-fg-muted">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                </div>
              ) : flatNodes.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-fg-subtle">
                  {t.files.emptyDir}
                </div>
              ) : (
                <div
                  style={{
                    height: treeVirtualizer.getTotalSize(),
                    position: 'relative',
                    width: '100%'
                  }}
                >
                  {treeVirtualizer.getVirtualItems().map((vRow) => {
                    const { entry, depth } = flatNodes[vRow.index]
                    const isDir = entry.kind === 'dir'
                    const isOpen = isDir && expandedDirs.has(entry.relPath)
                    const isLoadingDir = isDir && loadingDirs.has(entry.relPath)
                    const isAct = !isDir && activeFile === entry.relPath
                    const dirty = !isDir && isTabDirty(entry.relPath)
                    const badge = !isDir ? getStatusBadgeInfo(fileStatusMap.get(entry.relPath)) : null
                    const hasDirtyChildren = isDir && dirtyFolders.has(entry.relPath)

                    return (
                      <button
                        key={entry.relPath}
                        type="button"
                        title={entry.relPath}
                        onClick={() => (isDir ? toggleDir(entry.relPath) : openFileTab(entry.relPath))}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          setTabCtxMenu(null)
                          setTreeCtxMenu({ entry, x: e.clientX, y: e.clientY })
                        }}
                        style={{
                          position: 'absolute',
                          top: 0,
                          left: 6,
                          width: 'calc(100% - 12px)',
                          height: 26,
                          transform: `translateY(${vRow.start + 1}px)`,
                          paddingLeft: 6 + depth * 14
                        }}
                        className={cn(
                          'group relative flex items-center gap-1.5 rounded-md pr-2 text-left text-xs transition-colors',
                          isAct
                            ? 'bg-bg-selected text-fg-primary font-medium'
                            : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary',
                          entry.muted && !isAct && 'opacity-60'
                        )}
                      >
                        {/* 1px vertical indentation guide lines */}
                        {depth > 0 &&
                          Array.from({ length: depth }).map((_, level) => (
                            <span
                              key={level}
                              style={{ left: 12 + level * 14 }}
                              className="pointer-events-none absolute top-0 bottom-0 w-px bg-border-subtle"
                            />
                          ))}

                        {isDir ? (
                          isLoadingDir ? (
                            <Loader2 className="h-3 w-3 shrink-0 animate-spin text-fg-muted" />
                          ) : (
                            <ChevronRight
                              className={cn(
                                'h-3 w-3 shrink-0 text-fg-muted transition-transform duration-150',
                                isOpen && 'rotate-90'
                              )}
                            />
                          )
                        ) : (
                          <span className="w-3 shrink-0" />
                        )}

                        {isDir ? (
                          <FolderTypeIcon name={entry.name} open={isOpen} />
                        ) : (
                          <FileTypeIcon name={entry.name} />
                        )}

                        <span className={cn('truncate flex-1', badge && !isAct && badge.cls)}>
                          {entry.name}
                        </span>

                        {dirty && (
                          <span
                            title={t.files.unsavedTag}
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent"
                          />
                        )}
                        {badge && (
                          <span
                            className={cn(
                              'font-mono text-[10.5px] font-semibold shrink-0',
                              badge.cls
                            )}
                          >
                            {badge.letter}
                          </span>
                        )}
                        {hasDirtyChildren && (
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-status-modified" />
                        )}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </Panel>

        <PanelResizeHandle className="w-[1px]" />

        {/* Right: Modern Pill Tabs + Inline Editor / Preview */}
        <Panel
          id="files-explorer-editor"
          minSize={FILE_EDITOR_MIN_PERCENT}
          className="files-viewer-pane flex min-w-0 flex-col bg-bg-app"
        >
          {/* Modern Floating Pill Tabs Bar */}
          {openTabs.length > 0 && (
            <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border-subtle bg-bg-sidebar/45 px-1.5">
              <div
                ref={tabScrollRef}
                onWheel={(e) => {
                  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY
                }}
                className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overflow-y-hidden px-1 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                {openTabs.map((tabPath) => {
                  const { name, dir } = splitFilePath(tabPath)
                  const isAct = tabPath === activeFile
                  const dirty = isTabDirty(tabPath)
                  const badge = getStatusBadgeInfo(fileStatusMap.get(tabPath))
                  const showParent = duplicateTabNames.has(name) && dir
                  const shortParent = dir.split('/').pop()

                  return (
                    <div
                      key={tabPath}
                      role="tab"
                      aria-selected={isAct}
                      title={tabPath}
                      onClick={() => openFileTab(tabPath)}
                      onContextMenu={(e) => {
                        e.preventDefault()
                        setTreeCtxMenu(null)
                        setTabCtxMenu({ tabPath, x: e.clientX, y: e.clientY })
                      }}
                      onAuxClick={(e) => {
                        if (e.button === 1) {
                          e.preventDefault()
                          closeTabs([tabPath])
                        }
                      }}
                      className={cn(
                        'group relative flex h-7 max-w-[220px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs transition-all duration-150 select-none',
                        isAct
                          ? 'tab-pill-active border-transparent font-medium'
                          : 'border-transparent text-fg-muted hover:bg-bg-hover hover:text-fg-primary'
                      )}
                    >
                      <FileTypeIcon name={name} className="h-3.5 w-3.5" />
                      <span className={cn('truncate', badge && !isAct && badge.cls)}>{name}</span>
                      {showParent && (
                        <span className="truncate text-[10.5px] text-fg-subtle">{shortParent}</span>
                      )}

                      {/* Unsaved accent dot OR close button (exact VS Code / Zed rhythm) */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          closeTabs([tabPath])
                        }}
                        title={dirty ? `${t.files.unsavedTag} · ${t.files.tabClose}` : t.files.tabClose}
                        className="ml-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-bg-active hover:text-fg-primary"
                      >
                        {dirty ? (
                          <>
                            <span className="h-2 w-2 rounded-full bg-accent group-hover:hidden" />
                            <X className="hidden h-3 w-3 group-hover:block" />
                          </>
                        ) : (
                          <X
                            className={cn(
                              'h-3 w-3 transition-opacity',
                              isAct ? 'opacity-70 hover:opacity-100' : 'opacity-0 group-hover:opacity-100'
                            )}
                          />
                        )}
                      </button>
                    </div>
                  )
                })}
              </div>

              {openTabs.length > 1 && (
                <button
                  type="button"
                  onClick={() => closeTabs(openTabs)}
                  title={t.files.tabCloseAll}
                  className="flex h-6 shrink-0 items-center rounded-md px-2 text-2xs text-fg-muted hover:bg-bg-hover hover:text-fg-primary transition-colors"
                >
                  {t.files.closeAllTabs}
                </button>
              )}
            </div>
          )}

          {/* File Content Area */}
          {!activeFile ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2.5 p-8 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-border-default bg-bg-surface text-fg-muted">
                <FolderTree className="h-5 w-5" />
              </div>
              <div className="text-xs font-medium text-fg-secondary">{t.files.emptyTitle}</div>
              <p className="max-w-[380px] text-2xs text-fg-subtle leading-relaxed">
                {t.files.emptyHint}
              </p>
            </div>
          ) : fileLoading && !currentFile ? (
            <div className="flex flex-1 items-center justify-center gap-2 text-xs text-fg-muted">
              <Loader2 className="h-4 w-4 animate-spin text-accent" />
              <span>Loading...</span>
            </div>
          ) : !currentFile ? null : (
            <>
              {/* Breadcrumb & Editor Controls */}
              <div className="flex h-9 shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-border-subtle bg-bg-sidebar/25 px-3">
                {/* Priority-ordered Clickable Breadcrumbs (filename always preserved) */}
                {(() => {
                  const segments = currentFile.relPath.split('/')
                  const fileSeg = segments[segments.length - 1]
                  const parentSegs = segments.slice(0, -1)
                  const parentPath = parentSegs.join('/')
                  const fullTooltip = [
                    currentFile.relPath,
                    `${currentFile.language}${
                      currentLineCount !== undefined
                        ? ` · ${currentLineCount} ${t.files.linesUnit}`
                        : ''
                    } · ${formatBytes(currentFile.size)}`
                  ].join('\n')

                  return (
                    <div
                      title={fullTooltip}
                      className="flex flex-1 min-w-0 items-center gap-1 overflow-hidden text-xs"
                    >
                      {parentSegs.length > 0 && (
                        <>
                          <span className="files-crumb-parents inline-flex items-center gap-1 min-w-0 overflow-hidden shrink">
                            {parentSegs.map((seg, idx) => {
                              const segPath = parentSegs.slice(0, idx + 1).join('/')
                              return (
                                <React.Fragment key={segPath}>
                                  {idx > 0 && (
                                    <ChevronRight className="h-3 w-3 shrink-0 text-fg-subtle" />
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => void revealDirPath(segPath)}
                                    className="truncate max-w-[110px] font-mono text-fg-muted hover:text-accent transition-colors"
                                  >
                                    {seg}
                                  </button>
                                </React.Fragment>
                              )
                            })}
                            <ChevronRight className="h-3 w-3 shrink-0 text-fg-subtle" />
                          </span>

                          <button
                            type="button"
                            onClick={() => void revealDirPath(parentPath)}
                            className="files-crumb-collapsed shrink-0 items-center gap-0.5 rounded px-1 font-mono text-fg-muted hover:bg-bg-hover hover:text-accent transition-colors"
                          >
                            <span>…</span>
                            <ChevronRight className="h-3 w-3 shrink-0 text-fg-subtle" />
                          </button>
                        </>
                      )}

                      <span className="min-w-[60px] truncate font-mono font-medium text-fg-primary">
                        {fileSeg}
                      </span>

                      <span className="files-meta-group ml-1.5 inline-flex shrink-0 items-center gap-1.5">
                        <span className="rounded bg-bg-surface px-1.5 py-0.5 font-mono text-[10px] text-fg-subtle">
                          {currentFile.language}
                        </span>
                        {currentLineCount !== undefined && (
                          <span className="whitespace-nowrap tabular-nums text-[10.5px] text-fg-subtle">
                            {currentLineCount} {t.files.linesUnit}
                          </span>
                        )}
                        <span className="whitespace-nowrap font-mono text-[10.5px] text-fg-subtle">
                          {formatBytes(currentFile.size)}
                        </span>
                      </span>

                      {currentDirty && (
                        <span className="ml-1 shrink-0 whitespace-nowrap rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-medium text-accent leading-none">
                          {t.files.unsavedTag}
                        </span>
                      )}
                    </div>
                  )
                })()}

                {/* Editor & Preview Actions */}
                <div className="flex items-center gap-1 shrink-0">
                  {currentDirty && (
                    <>
                      <Button
                        size="sm"
                        disabled={savingFile}
                        onClick={() => revertDraft(currentFile.relPath)}
                        title={t.files.discardEdits}
                      >
                        <RotateCcw className="h-3 w-3" />
                        {t.files.discardEdits}
                      </Button>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={savingFile}
                        onClick={() => void saveFile(currentFile.relPath)}
                        title={`${t.files.saveFile} (Ctrl+S)`}
                      >
                        <Save className="h-3 w-3" />
                        {savingFile ? t.files.savingFile : t.files.saveFile}
                      </Button>
                    </>
                  )}

                  {supportsPreviewToggle && (
                    <div className="flex items-center rounded-md border border-border-subtle bg-bg-app p-0.5 mx-0.5">
                      <button
                        type="button"
                        onClick={() => setPreviewMode('preview')}
                        className={cn(
                          'inline-flex items-center gap-1 rounded px-2 py-0.5 text-2xs font-medium transition-colors',
                          previewMode === 'preview'
                            ? 'bg-bg-active text-fg-primary'
                            : 'text-fg-muted hover:text-fg-secondary'
                        )}
                      >
                        <Eye className="h-3 w-3" />
                        {t.files.modePreview}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewMode('source')}
                        className={cn(
                          'inline-flex items-center gap-1 rounded px-2 py-0.5 text-2xs font-medium transition-colors',
                          previewMode === 'source'
                            ? 'bg-bg-active text-fg-primary'
                            : 'text-fg-muted hover:text-fg-secondary'
                        )}
                      >
                        <Code2 className="h-3 w-3" />
                        {t.files.modeSource}
                      </button>
                    </div>
                  )}

                  {currentFile.content !== undefined &&
                    (!supportsPreviewToggle || previewMode === 'source') && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setFindOpen((v) => !v)
                            requestAnimationFrame(() => findInputRef.current?.focus())
                          }}
                          title={`${t.files.findInFile} (Ctrl+F)`}
                          className={cn(
                            'flex h-6 w-6 items-center justify-center rounded-md transition-colors',
                            findOpen
                              ? 'bg-accent-soft text-accent'
                              : 'text-fg-muted hover:bg-bg-hover hover:text-fg-primary'
                          )}
                        >
                          <Search className="h-3.5 w-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => setWordWrap((v) => !v)}
                          title={t.diff.wordWrap}
                          className={cn(
                            'flex h-6 w-6 items-center justify-center rounded-md transition-colors',
                            wordWrap
                              ? 'bg-accent-soft text-accent'
                              : 'text-fg-muted hover:bg-bg-hover hover:text-fg-primary'
                          )}
                        >
                          <WrapText className="h-3.5 w-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => void copyText(currentDraft)}
                          title={t.files.copyContent}
                          className="flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}

                  {assistantAvailable && currentFile.content !== undefined && (
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        if (supportsPreviewToggle && previewMode === 'preview') {
                          attachAssistantContext({ kind: 'file', path: currentFile.relPath })
                        } else if (editorAttachRef.current) {
                          editorAttachRef.current()
                        } else {
                          attachAssistantContext({ kind: 'file', path: currentFile.relPath })
                        }
                      }}
                      title={t.ai.attachContext}
                      className="flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-accent"
                    >
                      <Bot className="h-3.5 w-3.5" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void openFileHistory(currentFile.relPath)}
                    title={t.changes.fileHistory}
                    className="flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
                  >
                    <History className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => void loadFile(currentFile.relPath, true)}
                    title={t.files.reloadFile}
                    className="flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
                  >
                    <RefreshCw className={cn('h-3.5 w-3.5', fileLoading && 'animate-spin')} />
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      void window.gitDesktop.openFileInSystem(repoPath, currentFile.relPath)
                    }
                    title={t.changes.openFile}
                    className="flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* External Modification Conflict Banner */}
              {externalConflictFiles.has(currentFile.relPath) && (
                <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border-subtle bg-status-modifiedBg px-3.5 py-2 text-xs">
                  <span className="inline-flex items-center gap-2 min-w-0 text-status-modified font-medium">
                    <FileWarning className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{t.files.externalConflictBanner}</span>
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      size="sm"
                      disabled={fileLoading || savingFile}
                      onClick={() => void loadFile(currentFile.relPath, true)}
                    >
                      <RefreshCw className="h-3 w-3" />
                      {t.files.reloadFromDisk}
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={fileLoading || savingFile}
                      onClick={() => void saveFile(currentFile.relPath, true)}
                    >
                      <Save className="h-3 w-3" />
                      {t.files.forceOverwriteSave}
                    </Button>
                  </div>
                </div>
              )}

              {/* In-File Find Bar (Ctrl+F) */}
              {findOpen &&
                currentFile.content !== undefined &&
                (!supportsPreviewToggle || previewMode === 'source') && (
                  <div className="flex shrink-0 items-center justify-end gap-1.5 border-b border-border-subtle bg-bg-sidebar/60 px-3 py-1.5 text-xs">
                    <div className="relative w-[240px]">
                      <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
                      <input
                        ref={findInputRef}
                        type="text"
                        value={findQuery}
                        onChange={(e) => {
                          setFindQuery(e.target.value)
                          setActiveMatchIdx(0)
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            stepMatch(e.shiftKey ? -1 : 1)
                          } else if (e.key === 'Escape') {
                            setFindOpen(false)
                          }
                        }}
                        placeholder={t.files.findPlaceholder}
                        className="h-6 w-full rounded border border-border-default bg-bg-app pl-7 pr-2 text-xs text-fg-primary focus:border-accent focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setFindCaseSensitive((v) => !v)}
                      title={t.files.matchCase}
                      className={cn(
                        'flex h-6 items-center justify-center rounded border px-1.5 font-mono text-[11px] transition-colors',
                        findCaseSensitive
                          ? 'border-accent bg-accent-soft text-accent'
                          : 'border-border-subtle bg-bg-app text-fg-muted hover:text-fg-primary'
                      )}
                    >
                      Aa
                    </button>
                    <span className="min-w-[52px] text-center font-mono text-[11px] text-fg-muted">
                      {findQuery.trim()
                        ? matchCount > 0
                          ? `${activeMatchIdx + 1} / ${matchCount}`
                          : '0 / 0'
                        : ''}
                    </span>
                    <button
                      type="button"
                      disabled={matchCount === 0}
                      onClick={() => stepMatch(-1)}
                      className="flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:bg-bg-hover hover:text-fg-primary disabled:opacity-40"
                    >
                      <ChevronUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={matchCount === 0}
                      onClick={() => stepMatch(1)}
                      className="flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:bg-bg-hover hover:text-fg-primary disabled:opacity-40"
                    >
                      <ChevronDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setFindOpen(false)}
                      className="flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

              {/* Viewer / Editor Body */}
              {currentFile.isLarge ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
                  <FileWarning className="h-8 w-8 text-status-modified" />
                  <div className="text-xs font-medium text-fg-primary">
                    {t.files.largeFileTitle} ({formatBytes(currentFile.size)})
                  </div>
                  <p className="max-w-[360px] text-2xs text-fg-muted">{t.files.largeFileHint}</p>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() =>
                        void window.gitDesktop.openFileInSystem(repoPath, currentFile.relPath)
                      }
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      {t.changes.openFile}
                    </Button>
                    <Button
                      size="sm"
                      onClick={() =>
                        void window.gitDesktop.showInExplorer(
                          joinNativePath(repoPath, currentFile.relPath)
                        )
                      }
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      {t.toolbar.showInExplorer}
                    </Button>
                  </div>
                </div>
              ) : currentFile.isImage &&
                svgPreviewUrl &&
                (!isSvgFile || previewMode === 'preview') ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-4 overflow-auto p-6 bg-bg-app">
                  <div
                    onClick={() => setImageZoomActual((v) => !v)}
                    title={imageZoomActual ? t.files.fitWindow : t.files.actualSize}
                    className="cursor-zoom-in rounded-xl border border-border-default bg-bg-surface p-4 shadow-sm"
                  >
                    <img
                      src={svgPreviewUrl}
                      alt={currentFile.name}
                      className={cn(
                        'block',
                        imageZoomActual
                          ? 'max-w-none'
                          : 'max-h-[68vh] max-w-full object-contain'
                      )}
                    />
                  </div>
                  <div className="text-2xs text-fg-muted">
                    {currentFile.name} · {formatBytes(currentFile.size)} ·{' '}
                    {imageZoomActual ? t.files.actualSize : t.files.fitWindow}
                  </div>
                </div>
              ) : currentFile.isBinary ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
                  <FileWarning className="h-8 w-8 text-fg-muted" />
                  <div className="text-xs font-medium text-fg-primary">
                    {t.files.binaryFileTitle} ({formatBytes(currentFile.size)})
                  </div>
                  <p className="max-w-[360px] text-2xs text-fg-muted">{t.files.binaryFileHint}</p>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() =>
                        void window.gitDesktop.openFileInSystem(repoPath, currentFile.relPath)
                      }
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      {t.changes.openFile}
                    </Button>
                    <Button
                      size="sm"
                      onClick={() =>
                        void window.gitDesktop.showInExplorer(
                          joinNativePath(repoPath, currentFile.relPath)
                        )
                      }
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      {t.toolbar.showInExplorer}
                    </Button>
                  </div>
                </div>
              ) : isMarkdownFile && previewMode === 'preview' ? (
                <div className="flex-1 overflow-y-auto px-8 py-6">
                  <div className="mx-auto max-w-[820px]">
                    <MarkdownBody content={currentDraft} />
                  </div>
                </div>
              ) : (
                <InlineCodeEditor
                  value={currentDraft}
                  filePath={currentFile.relPath}
                  jump={assistantLineJump}
                  attachTriggerRef={editorAttachRef}
                  language={currentFile.language}
                  wordWrap={wordWrap}
                  tabSize={tabSize}
                  findOpen={findOpen}
                  findQuery={findQuery}
                  findCaseSensitive={findCaseSensitive}
                  activeMatchIdx={activeMatchIdx}
                  onChange={(nextVal) =>
                    setDraftCache((prev) => ({ ...prev, [currentFile.relPath]: nextVal }))
                  }
                  onSave={() => void saveFile(currentFile.relPath)}
                  onMatchesChange={handleMatchesChange}
                />
              )}
            </>
          )}
        </Panel>
      </PanelGroup>

      {/* Tab Right-Click Context Menu */}
      {tabCtxMenu &&
        (() => {
          const idx = openTabs.indexOf(tabCtxMenu.tabPath)
          const others = openTabs.filter((p) => p !== tabCtxMenu.tabPath)
          const rightTabs = idx >= 0 ? openTabs.slice(idx + 1) : []
          const leftTabs = idx > 0 ? openTabs.slice(0, idx) : []
          const savedTabs = openTabs.filter((p) => !isTabDirty(p))
          const dirty = isTabDirty(tabCtxMenu.tabPath)
          const parentDir = splitFilePath(tabCtxMenu.tabPath).dir

          return (
            <div
              style={{
                position: 'fixed',
                left: Math.min(tabCtxMenu.x, window.innerWidth - 220),
                top: Math.min(tabCtxMenu.y, window.innerHeight - 340)
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className="ui-context-anim z-50 min-w-[204px] rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs"
            >
              {dirty && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      void saveFile(tabCtxMenu.tabPath)
                      setTabCtxMenu(null)
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-accent hover:bg-bg-hover"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {t.files.saveFile}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      revertDraft(tabCtxMenu.tabPath)
                      setTabCtxMenu(null)
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
                  >
                    <RotateCcw className="h-3.5 w-3.5 text-fg-muted" />
                    {t.files.discardEdits}
                  </button>
                  <div className="my-1 h-px bg-border-subtle" />
                </>
              )}

              <button
                type="button"
                onClick={() => {
                  closeTabs([tabCtxMenu.tabPath])
                  setTabCtxMenu(null)
                }}
                className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
              >
                <span>{t.files.tabClose}</span>
              </button>
              <button
                type="button"
                disabled={others.length === 0}
                onClick={() => {
                  closeTabs(others)
                  setTabCtxMenu(null)
                }}
                className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover disabled:opacity-40 disabled:pointer-events-none"
              >
                <span>{t.files.tabCloseOthers}</span>
              </button>
              <button
                type="button"
                disabled={rightTabs.length === 0}
                onClick={() => {
                  closeTabs(rightTabs)
                  setTabCtxMenu(null)
                }}
                className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover disabled:opacity-40 disabled:pointer-events-none"
              >
                <span>{t.files.tabCloseRight}</span>
              </button>
              <button
                type="button"
                disabled={leftTabs.length === 0}
                onClick={() => {
                  closeTabs(leftTabs)
                  setTabCtxMenu(null)
                }}
                className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover disabled:opacity-40 disabled:pointer-events-none"
              >
                <span>{t.files.tabCloseLeft}</span>
              </button>
              <button
                type="button"
                disabled={savedTabs.length === 0}
                onClick={() => {
                  closeTabs(savedTabs)
                  setTabCtxMenu(null)
                }}
                className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover disabled:opacity-40 disabled:pointer-events-none"
              >
                <span>{t.files.tabCloseSaved}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  closeTabs(openTabs)
                  setTabCtxMenu(null)
                }}
                className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-status-deleted hover:bg-status-deletedBg"
              >
                <span>{t.files.tabCloseAll}</span>
              </button>

              <div className="my-1 h-px bg-border-subtle" />

              <button
                type="button"
                onClick={() => {
                  if (parentDir) void revealDirPath(parentDir)
                  setTabCtxMenu(null)
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
              >
                <Crosshair className="h-3.5 w-3.5 text-fg-muted" />
                {t.files.revealInTree}
              </button>
              <button
                type="button"
                onClick={() => {
                  void openFileHistory(tabCtxMenu.tabPath)
                  setTabCtxMenu(null)
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
              >
                <History className="h-3.5 w-3.5 text-fg-muted" />
                {t.changes.fileHistory}
              </button>
              <button
                type="button"
                onClick={() => {
                  void copyText(tabCtxMenu.tabPath)
                  setTabCtxMenu(null)
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
              >
                <Copy className="h-3.5 w-3.5 text-fg-muted" />
                {t.files.copyRelPath}
              </button>
              <button
                type="button"
                onClick={() => {
                  void window.gitDesktop.showInExplorer(
                    joinNativePath(repoPath, tabCtxMenu.tabPath)
                  )
                  setTabCtxMenu(null)
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
              >
                <FolderOpen className="h-3.5 w-3.5 text-fg-muted" />
                {t.toolbar.showInExplorer}
              </button>
            </div>
          )
        })()}

      {/* Tree Row Context Menu */}
      {treeCtxMenu && (
        <div
          style={{
            position: 'fixed',
            left: Math.min(treeCtxMenu.x, window.innerWidth - 210),
            top: Math.min(treeCtxMenu.y, window.innerHeight - 220)
          }}
          onPointerDown={(e) => e.stopPropagation()}
          className="ui-context-anim z-50 min-w-[196px] rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs"
        >
          {treeCtxMenu.entry.kind === 'file' && (
            <>
              <button
                type="button"
                onClick={() => {
                  openFileTab(treeCtxMenu.entry.relPath)
                  setTreeCtxMenu(null)
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
              >
                <FileCode2 className="h-3.5 w-3.5 text-accent" />
                {t.files.openInViewer}
              </button>
              <button
                type="button"
                onClick={() => {
                  void openFileHistory(treeCtxMenu.entry.relPath)
                  setTreeCtxMenu(null)
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
              >
                <History className="h-3.5 w-3.5 text-fg-muted" />
                {t.changes.fileHistory}
              </button>
              <button
                type="button"
                onClick={() => {
                  void window.gitDesktop.openFileInSystem(repoPath, treeCtxMenu.entry.relPath)
                  setTreeCtxMenu(null)
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
              >
                <ExternalLink className="h-3.5 w-3.5 text-fg-muted" />
                {t.changes.openFile}
              </button>
              {assistantAvailable && (
                <>
                  <div className="my-1 h-px bg-border-subtle" />
                  <AssistantMenuItem
                    context={{ kind: 'file', path: treeCtxMenu.entry.relPath }}
                    onDone={() => setTreeCtxMenu(null)}
                  />
                </>
              )}
              <div className="my-1 h-px bg-border-subtle" />
            </>
          )}
          <button
            type="button"
            onClick={() => {
              void window.gitDesktop.showInExplorer(
                joinNativePath(repoPath, treeCtxMenu.entry.relPath)
              )
              setTreeCtxMenu(null)
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
          >
            <FolderOpen className="h-3.5 w-3.5 text-fg-muted" />
            {t.toolbar.showInExplorer}
          </button>
          <button
            type="button"
            onClick={() => {
              void copyText(treeCtxMenu.entry.relPath)
              setTreeCtxMenu(null)
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
          >
            <Copy className="h-3.5 w-3.5 text-fg-muted" />
            {t.files.copyRelPath}
          </button>
          <button
            type="button"
            onClick={() => {
              void copyText(joinNativePath(repoPath, treeCtxMenu.entry.relPath))
              setTreeCtxMenu(null)
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
          >
            <Copy className="h-3.5 w-3.5 text-fg-muted" />
            {t.files.copyFullPath}
          </button>
        </div>
      )}
    </div>
  )
}
