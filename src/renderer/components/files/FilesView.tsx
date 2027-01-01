import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AssistantMenuItem, attachAssistantContext, useAssistantAvailable } from '@renderer/components/ai/AssistantContextAction'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Text } from '@codemirror/state'
import { InlineCodeEditor, type EditorMatchState, type InlineCodeEditorHandle } from './InlineCodeEditor'
import { EditorFindReplaceBar } from './EditorFindReplaceBar'
import { FilesSearchPanel } from './FilesSearchPanel'
import {
  Bot,
  ChevronRight,
  ChevronsDownUp,
  Code2,
  Copy,
  Crosshair,
  ExternalLink,
  Eye,
  FileCode2,
  FilePlus,
  FileWarning,
  FolderOpen,
  FolderPlus,
  FolderTree,
  History,
  Image as ImageIcon,
  ImageOff,
  ListTree,
  Loader2,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Trash2,
  WrapText,
  X
} from 'lucide-react'
import type {
  FileStatusKind,
  RepoFileContent,
  RepoFsEntry,
  RepoReplaceFileOutcome,
  RepoSearchMatch
} from '@shared/git-types'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { usePanelMinSize } from '@renderer/hooks/usePanelMinSize'
import { Button } from '@renderer/components/ui/primitives'
import { type MarkdownHeading } from '@renderer/components/ui/MarkdownBody'
import {
  MarkdownPreviewPane,
  type MarkdownPreviewHandle,
  type PendingMarkdownAnchor
} from './MarkdownPreviewPane'
import { FileTypeIcon, FolderTypeIcon } from '@renderer/components/ui/FileTypeIcon'
import { FixedContextMenu } from '@renderer/components/ui/FixedContextMenu'
import { cn, formatBytes, splitFilePath } from '@renderer/utils/cn'

const FILE_TREE_MIN_PX = 220
const FILE_EDITOR_MIN_PERCENT = 48
const MARKDOWN_OUTLINE_WIDE_PX = 920

function isMarkdownPath(relPath: string): boolean {
  return /\.(md|markdown)$/i.test(relPath)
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

type FlatTreeNode =
  | { kind: 'entry'; entry: RepoFsEntry; depth: number }
  | { kind: 'draft'; draftKind: 'file' | 'dir'; parentDir: string; depth: number }

type TreeEditState =
  | { mode: 'create-file' | 'create-dir'; parentDir: string }
  | { mode: 'rename'; entry: RepoFsEntry }

const CLIENT_INVALID_NAME_RE = /[<>:"/\\|?*\x00-\x1f]/
const CLIENT_RESERVED_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i

function isValidEntryName(raw: string, allowSlashes: boolean): boolean {
  const trimmed = raw.trim().replace(/^[/\\]+|[/\\]+$/g, '')
  if (!trimmed) return false
  const parts = allowSlashes ? trimmed.split(/[/\\]+/) : [trimmed]
  for (const part of parts) {
    if (!part || part === '.' || part === '..') return false
    if (part.toLowerCase() === '.git') return false
    if (CLIENT_INVALID_NAME_RE.test(part)) return false
    if (/[. ]$/.test(part)) return false
    if (CLIENT_RESERVED_NAME_RE.test(part)) return false
  }
  return true
}

function matchesRelPath(path: string, target: string, isDir: boolean): boolean {
  return path === target || (isDir && path.startsWith(`${target}/`))
}

function remapRelPath(path: string, oldRel: string, newRel: string, isDir: boolean): string {
  if (path === oldRel) return newRel
  if (isDir && path.startsWith(`${oldRel}/`)) return `${newRel}${path.slice(oldRel.length)}`
  return path
}

/** Isolated inline editor so typing inside the virtualized tree never re-renders the whole list */
const InlineTreeInput = React.memo(function InlineTreeInput({
  initialValue,
  selectStem,
  allowSlashes,
  placeholder,
  invalidMessage,
  onCommit,
  onCancel
}: {
  initialValue: string
  selectStem: boolean
  allowSlashes: boolean
  placeholder?: string
  invalidMessage: string
  onCommit: (value: string) => void | Promise<void>
  onCancel: () => void
}) {
  const [draft, setDraft] = useState(initialValue)
  const inputRef = useRef<HTMLInputElement>(null)
  const settledRef = useRef(false)

  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    const frame = requestAnimationFrame(() => {
      el.focus()
      if (selectStem && initialValue) {
        const dot = initialValue.lastIndexOf('.')
        el.setSelectionRange(0, dot > 0 ? dot : initialValue.length)
      } else {
        el.select()
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [initialValue, selectStem])

  const trimmed = draft.trim()
  const invalid = trimmed !== '' && !isValidEntryName(trimmed, allowSlashes)

  const submit = (cancelIfInvalid: boolean) => {
    if (settledRef.current) return
    const value = draft.trim().replace(/^[/\\]+|[/\\]+$/g, '')
    if (!value || (initialValue && value === initialValue)) {
      settledRef.current = true
      onCancel()
      return
    }
    if (!isValidEntryName(value, allowSlashes)) {
      if (cancelIfInvalid) {
        settledRef.current = true
        onCancel()
      }
      return
    }
    settledRef.current = true
    void onCommit(value)
  }

  return (
    <input
      ref={inputRef}
      type="text"
      maxLength={500}
      spellCheck={false}
      value={draft}
      placeholder={placeholder}
      title={invalid ? invalidMessage : undefined}
      aria-invalid={invalid || undefined}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => submit(true)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
          e.preventDefault()
          submit(false)
        } else if (e.key === 'Escape') {
          e.preventDefault()
          settledRef.current = true
          onCancel()
        }
      }}
      className={cn(
        'h-[22px] min-w-0 flex-1 rounded border bg-bg-app px-1.5 text-xs text-fg-primary placeholder:text-fg-subtle focus:outline-none',
        invalid ? 'border-status-deleted' : 'border-accent'
      )}
    />
  )
})

export function FilesView({ active }: { active: boolean }) {
  const { t, fmt } = useI18n()
  const assistantAvailable = useAssistantAvailable()
  const editorAttachRef = useRef<(() => void) | null>(null)
  const fileTreePane = usePanelMinSize(FILE_TREE_MIN_PX, 18, 100 - FILE_EDITOR_MIN_PERCENT)
  const repoPath = useAppStore((s) => s.settings.activeRepoPath)
  const fileToOpen = useAppStore((s) => s.fileToOpen)
  const [assistantLineJump, setAssistantLineJump] = useState<{
    path: string
    line: number
    endLine?: number
    column?: number
    length?: number
    nonce?: number
  }>()
  const jumpNonceRef = useRef(0)
  const [sidebarMode, setSidebarMode] = useState<'explorer' | 'search'>('explorer')
  const [globalSearchCount, setGlobalSearchCount] = useState(0)
  const [searchFocusNonce, setSearchFocusNonce] = useState(0)
  const [searchReplaceFocusNonce, setSearchReplaceFocusNonce] = useState(0)
  const [searchPrefill, setSearchPrefill] = useState<{ value: string; nonce: number } | undefined>()
  const [activeSearchMatch, setActiveSearchMatch] = useState<{
    path: string
    line: number
    column: number
  } | null>(null)
  const isIslands = useAppStore((s) => s.settings.layoutMode === 'islands')
  const defaultWordWrap = useAppStore((s) => s.settings.wordWrap)
  const markdownLoadRemoteImages = useAppStore((s) => s.settings.markdownLoadRemoteImages)
  const tabSize = useAppStore((s) => s.settings.tabSize)
  const status = useAppStore((s) => s.status)
  const openFileHistory = useAppStore((s) => s.openFileHistory)
  const refreshActiveRepo = useAppStore((s) => s.refreshActiveRepo)
  const openConfirm = useAppStore((s) => s.openConfirm)
  const pushToast = useAppStore((s) => s.pushToast)
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const setDirtyFilePaths = useAppStore((s) => s.setDirtyFilePaths)
  const diskOverwriteEvent = useAppStore((s) => s.diskOverwriteEvent)

  // Explorer state
  const [dirCache, setDirCache] = useState<Record<string, RepoFsEntry[]>>({})
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set())
  const [loadingDirs, setLoadingDirs] = useState<Set<string>>(() => new Set())
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<RepoFsEntry[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [treeCtxMenu, setTreeCtxMenu] = useState<{
    entry: RepoFsEntry | null
    x: number
    y: number
  } | null>(null)
  const [treeEdit, setTreeEdit] = useState<TreeEditState | null>(null)
  const [selectedTreePath, setSelectedTreePath] = useState<string | null>(null)

  // Multi-tab editor state
  const [openTabs, setOpenTabs] = useState<string[]>([])
  const [activeFile, setActiveFile] = useState<string | null>(null)
  const tabScrollRef = useRef<HTMLDivElement>(null)
  const [fileCache, setFileCache] = useState<Record<string, RepoFileContent>>({})
  const savedDocs = useRef(new Map<string, Text>())
  const editedDocs = useRef(new Map<string, Text>())
  const [draftMetadata, setDraftMetadata] = useState<Record<string, {
    dirty: boolean
    lineCount: number
    revision: number
  }>>({})
  const [eolCache, setEolCache] = useState<Record<string, '\r\n' | '\n'>>({})
  const [externalConflictFiles, setExternalConflictFiles] = useState<Set<string>>(() => new Set())
  const [externalDeletedFiles, setExternalDeletedFiles] = useState<Set<string>>(() => new Set())
  const staleTabsRef = useRef<Set<string>>(new Set())
  const openTabsRef = useRef<string[]>([])
  const activeFileRef = useRef<string | null>(null)
  const fileCacheRef = useRef<Record<string, RepoFileContent>>({})
  const draftMetadataRef = useRef(draftMetadata)
  const externalConflictFilesRef = useRef(externalConflictFiles)
  const externalDeletedFilesRef = useRef(externalDeletedFiles)
  const loadFileRef = useRef<((relPath: string, force?: boolean) => Promise<void>) | null>(null)
  openTabsRef.current = openTabs
  activeFileRef.current = activeFile
  fileCacheRef.current = fileCache
  draftMetadataRef.current = draftMetadata
  externalConflictFilesRef.current = externalConflictFiles
  externalDeletedFilesRef.current = externalDeletedFiles
  const [fileLoading, setFileLoading] = useState(false)
  const [savingFile, setSavingFile] = useState(false)
  const [wordWrap, setWordWrap] = useState<boolean>(defaultWordWrap)
  const [previewMode, setPreviewMode] = useState<'preview' | 'source'>('preview')
  const previewModeRef = useRef<'preview' | 'source'>(previewMode)
  previewModeRef.current = previewMode
  const [outlineOpen, setOutlineOpen] = useState(true)
  const [outlinePopoverOpen, setOutlinePopoverOpen] = useState(false)
  const [popoverActiveHeadingId, setPopoverActiveHeadingId] = useState<string | null>(null)
  const [markdownHeadings, setMarkdownHeadings] = useState<MarkdownHeading[]>([])
  const [viewerIsWide, setViewerIsWide] = useState(false)
  const [pendingMarkdownAnchor, setPendingMarkdownAnchor] = useState<PendingMarkdownAnchor | null>(
    null
  )
  const viewerHeaderRef = useRef<HTMLDivElement | null>(null)
  const markdownPreviewRef = useRef<MarkdownPreviewHandle | null>(null)
  const anchorNonceRef = useRef(0)
  const [allowedRemoteImageTabs, setAllowedRemoteImageTabs] = useState<Set<string>>(() => new Set())
  const [blockedRemoteImageCount, setBlockedRemoteImageCount] = useState(0)
  const [imageZoomActual, setImageZoomActual] = useState(false)
  const [tabCtxMenu, setTabCtxMenu] = useState<{ tabPath: string; x: number; y: number } | null>(
    null
  )

  // In-file Ctrl+F / Ctrl+H find & replace state
  const [findOpen, setFindOpen] = useState(false)
  const [replaceOpen, setReplaceOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findCaseSensitive, setFindCaseSensitive] = useState(false)
  const [findWholeWord, setFindWholeWord] = useState(false)
  const [findRegex, setFindRegex] = useState(false)
  const [matchCount, setMatchCount] = useState(0)
  const [matchesCapped, setMatchesCapped] = useState(false)
  const [regexInvalid, setRegexInvalid] = useState(false)
  const [activeMatchIdx, setActiveMatchIdx] = useState(0)
  const [findScrollNonce, setFindScrollNonce] = useState(0)
  const findInputRef = useRef<HTMLInputElement>(null)
  const replaceInputRef = useRef<HTMLInputElement>(null)
  const replaceQueryRef = useRef('')
  const findQueryRef = useRef(findQuery)
  findQueryRef.current = findQuery
  const editorHandleRef = useRef<InlineCodeEditorHandle | null>(null)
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
    (relPath: string): boolean => draftMetadata[relPath]?.dirty ?? false,
    [draftMetadata]
  )

  const readDocument = useCallback((relPath: string): Text =>
    editedDocs.current.get(relPath) ?? savedDocs.current.get(relPath) ?? Text.empty, [])

  const updateDraft = useCallback((relPath: string, draft?: Text, resetEditor = false) => {
    const saved = savedDocs.current.get(relPath)
    if (draft) editedDocs.current.set(relPath, draft)
    else editedDocs.current.delete(relPath)
    const doc = draft ?? saved
    const dirty = Boolean(draft && saved && !draft.eq(saved))
    const lineCount = doc?.length ? doc.lines : 0
    setDraftMetadata((prev) => {
      const before = prev[relPath]
      if (!resetEditor && before && before.dirty === dirty && before.lineCount === lineCount) return prev
      const revision = (before?.revision ?? 0) + Number(resetEditor)
      return { ...prev, [relPath]: { dirty, lineCount, revision } }
    })
  }, [])

  const discardDraft = useCallback((relPath: string) => {
    updateDraft(relPath, undefined, true)
  }, [updateDraft])

  useEffect(() => {
    if (!repoPath) return
    const dirtyPaths = Object.entries(draftMetadata)
      .filter(([path, meta]) => meta.dirty && openTabs.includes(path))
      .map(([path]) => path)
    setDirtyFilePaths(repoPath, dirtyPaths)
  }, [repoPath, draftMetadata, openTabs, setDirtyFilePaths])

  useEffect(() => {
    if (!repoPath) return
    return () => {
      setDirtyFilePaths(repoPath, [])
    }
  }, [repoPath, setDirtyFilePaths])

  const removeTabsSilently = useCallback((targets: string[]) => {
    if (targets.length === 0) return
    const targetSet = new Set(targets)
    for (const p of targets) {
      staleTabsRef.current.delete(p)
      savedDocs.current.delete(p)
      editedDocs.current.delete(p)
    }
    const prevTabs = openTabsRef.current
    const curActive = activeFileRef.current
    let switchingActive = false
    let fallback: string | null = null
    if (curActive && targetSet.has(curActive)) {
      switchingActive = true
      const next = prevTabs.filter((p) => !targetSet.has(p))
      const oldIdx = prevTabs.indexOf(curActive)
      fallback = next[Math.min(oldIdx, next.length - 1)] ?? null
    }
    setOpenTabs((prev) => prev.filter((p) => !targetSet.has(p)))
    if (switchingActive) {
      setActiveFile(fallback)
      if (fallback) void loadFileRef.current?.(fallback)
      else setFindOpen(false)
    }
    setFileCache((prev) => {
      let changed = false
      const next: Record<string, RepoFileContent> = {}
      for (const [k, v] of Object.entries(prev)) {
        if (targetSet.has(k)) changed = true
        else next[k] = v
      }
      return changed ? next : prev
    })
    setDraftMetadata((prev) => {
      let changed = false
      const next: typeof prev = {}
      for (const [k, v] of Object.entries(prev)) {
        if (targetSet.has(k)) changed = true
        else next[k] = v
      }
      return changed ? next : prev
    })
    setEolCache((prev) => {
      let changed = false
      const next: typeof prev = {}
      for (const [k, v] of Object.entries(prev)) {
        if (targetSet.has(k)) changed = true
        else next[k] = v
      }
      return changed ? next : prev
    })
    setExternalConflictFiles((prev) => {
      let changed = false
      const next = new Set(prev)
      for (const p of targets) {
        if (next.delete(p)) changed = true
      }
      return changed ? next : prev
    })
    setExternalDeletedFiles((prev) => {
      let changed = false
      const next = new Set(prev)
      for (const p of targets) {
        if (next.delete(p)) changed = true
      }
      return changed ? next : prev
    })
    setAllowedRemoteImageTabs((prev) => {
      let changed = false
      const next = new Set(prev)
      for (const p of targets) {
        if (next.delete(p)) changed = true
      }
      return changed ? next : prev
    })
  }, [])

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
    if (data.content === undefined) {
      savedDocs.current.delete(relPath)
    } else {
      const content = data.content
      const eol = content.includes('\r\n') ? '\r\n' : '\n'
      setEolCache((prev) => ({ ...prev, [relPath]: eol }))
      savedDocs.current.set(relPath, Text.of(content.split(/\r?\n/)))
    }
    discardDraft(relPath)
  }, [discardDraft])

  const loadFile = useCallback(
    async (relPath: string, force = false) => {
      if (!repoPath) return
      if (!force && fileCacheRef.current[relPath] && !staleTabsRef.current.has(relPath)) return
      setFileLoading(true)
      try {
        const res = await window.gitDesktop.fsReadFile(repoPath, relPath)
        if (res.ok && res.data) {
          staleTabsRef.current.delete(relPath)
          cacheFile(relPath, res.data)
          setExternalConflictFiles((prev) => {
            if (!prev.has(relPath)) return prev
            const next = new Set(prev)
            next.delete(relPath)
            return next
          })
          setExternalDeletedFiles((prev) => {
            if (!prev.has(relPath)) return prev
            const next = new Set(prev)
            next.delete(relPath)
            return next
          })
        } else if (res.error?.code === 'FS_NOT_FOUND' && !draftMetadataRef.current[relPath]?.dirty && openTabsRef.current.includes(relPath)) {
          removeTabsSilently([relPath])
        } else {
          handleGitResult(res)
        }
      } finally {
        setFileLoading(false)
      }
    },
    [repoPath, handleGitResult, cacheFile, removeTabsSilently]
  )
  loadFileRef.current = loadFile

  const handleDiscardDraft = useCallback(
    (relPath: string) => {
      if (externalDeletedFilesRef.current.has(relPath)) {
        removeTabsSilently([relPath])
        return
      }
      if (externalConflictFilesRef.current.has(relPath)) {
        void loadFile(relPath, true)
        return
      }
      discardDraft(relPath)
    },
    [removeTabsSilently, loadFile, discardDraft]
  )

  const saveFile = useCallback(
    async (relPath: string, force = false) => {
      if (!repoPath || savingFile) return
      if (typeof window.gitDesktop.fsWriteFile !== 'function') {
        pushToast({ kind: 'error', title: t.files.restartRequiredHint })
        return
      }
      const file = fileCache[relPath]
      const draft = editedDocs.current.get(relPath) ?? savedDocs.current.get(relPath)
      if (!file || !draft) return
      if (file.encoding === 'non-utf8') {
        pushToast({
          kind: 'error',
          title: fmt(t.files.nonUtf8ReadOnlyBanner, { encoding: file.displayEncoding || 'Legacy' })
        })
        return
      }
      const eol = eolCache[relPath] ?? '\n'
      const diskText = draft.sliceString(0, draft.length, eol)
      setSavingFile(true)
      try {
        const res = await window.gitDesktop.fsWriteFile(repoPath, relPath, diskText, {
          expectedMtimeMs: file.mtimeMs,
          force
        })
        if (!res.ok && res.error?.code === 'FS_CONFLICT') {
          if (res.error.rawMessage.startsWith('FS_EXTERNAL_DELETED:')) {
            setExternalDeletedFiles((prev) => new Set(prev).add(relPath))
          } else {
            setExternalConflictFiles((prev) => new Set(prev).add(relPath))
          }
          handleGitResult(res)
          return
        }
        if (handleGitResult(res, fmt(t.toast.fileSaved, { name: file.name })) && res.data) {
          const updatedMeta = res.data
          staleTabsRef.current.delete(relPath)
          savedDocs.current.set(relPath, draft)
          const latestDraft = editedDocs.current.get(relPath)
          updateDraft(relPath, latestDraft === draft ? undefined : latestDraft)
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
          setExternalDeletedFiles((prev) => {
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
      eolCache,
      updateDraft,
      handleGitResult,
      pushToast,
      fmt,
      t.toast.fileSaved,
      t.files.restartRequiredHint,
      t.files.nonUtf8ReadOnlyBanner,
      refreshActiveRepo
    ]
  )

  // The parent mounts a fresh file workspace for each repository.
  useEffect(() => {
    void loadDirectory('')
  }, [loadDirectory])

  // Watch external disk modifications across active tab AND all dirty background tabs;
  // mark clean background tabs stale so switching back reloads them from disk without a read storm.
  useEffect(() => {
    if (!repoPath) return
    let cancelled = false
    const checkDiskTab = (tabPath: string) => {
      const cached = fileCacheRef.current[tabPath]
      if (!cached) return
      const savedAtRead = savedDocs.current.get(tabPath)
      void window.gitDesktop.fsReadFile(repoPath, tabPath).then((res) => {
        if (cancelled) return
        if (savedDocs.current.get(tabPath) !== savedAtRead) return
        if (!res.ok) {
          if (res.error?.code === 'FS_NOT_FOUND') {
            const draft = editedDocs.current.get(tabPath)
            const saved = savedDocs.current.get(tabPath)
            const isDirty = Boolean(draft && saved && !draft.eq(saved))
            if (isDirty) {
              setExternalDeletedFiles((prev) => new Set(prev).add(tabPath))
              setExternalConflictFiles((prev) => {
                if (!prev.has(tabPath)) return prev
                const next = new Set(prev)
                next.delete(tabPath)
                return next
              })
            } else {
              removeTabsSilently([tabPath])
            }
          }
          return
        }
        if (!res.data) return
        const disk = res.data
        // Clear stale deleted flag if the file reappeared on disk
        setExternalDeletedFiles((prev) => {
          if (!prev.has(tabPath)) return prev
          const next = new Set(prev)
          next.delete(tabPath)
          return next
        })
        if (Math.abs(disk.mtimeMs - cached.mtimeMs) <= 2) return
        const draft = editedDocs.current.get(tabPath)
        const saved = savedDocs.current.get(tabPath)
        if (!draft || (saved && draft.eq(saved))) {
          staleTabsRef.current.delete(tabPath)
          cacheFile(tabPath, disk)
        } else {
          setExternalConflictFiles((prev) => new Set(prev).add(tabPath))
        }
      })
    }

    const unsub = window.gitDesktop.onRepoChanged((event) => {
      if (event.repoPath.toLowerCase() !== repoPath.toLowerCase()) return
      const tabs = openTabsRef.current
      const currentActive = activeFileRef.current
      const dirtyMeta = draftMetadataRef.current
      for (const tabPath of tabs) {
        const isDirty = Boolean(dirtyMeta[tabPath]?.dirty)
        if (tabPath === currentActive || isDirty) {
          checkDiskTab(tabPath)
        } else {
          staleTabsRef.current.add(tabPath)
        }
      }
    })
    return () => {
      cancelled = true
      unsub()
    }
  }, [repoPath, cacheFile, removeTabsSilently])

  // Immediately flag dirty tabs affected by an in-app destructive Git action (discard / reset --hard / etc.)
  useEffect(() => {
    if (!repoPath || !diskOverwriteEvent) return
    if (diskOverwriteEvent.repoPath.toLowerCase() !== repoPath.toLowerCase()) return
    const targetSet =
      diskOverwriteEvent.paths === 'all'
        ? null
        : new Set(diskOverwriteEvent.paths.map((p) => p.replace(/\\/g, '/').replace(/^\/+/, '')))
    const impactedDirty: string[] = []
    for (const tabPath of openTabsRef.current) {
      const norm = tabPath.replace(/\\/g, '/').replace(/^\/+/, '')
      if (targetSet && !targetSet.has(norm)) continue
      if (draftMetadataRef.current[tabPath]?.dirty) {
        impactedDirty.push(tabPath)
      } else if (tabPath !== activeFileRef.current) {
        staleTabsRef.current.add(tabPath)
      }
    }
    if (impactedDirty.length > 0) {
      setExternalConflictFiles((prev) => {
        const next = new Set(prev)
        for (const p of impactedDirty) next.add(p)
        return next
      })
    }
  }, [repoPath, diskOverwriteEvent])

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
  const closeFindBar = useCallback(() => {
    setFindOpen(false)
    requestAnimationFrame(() => editorHandleRef.current?.focus())
  }, [])

  const openFindBar = useCallback((withReplace: boolean) => {
    if (!activeFile) return
    const file = fileCacheRef.current[activeFile]
    if (!file || file.content === undefined) return
    const lower = activeFile.toLowerCase()
    const isPreviewable =
      (isMarkdownPath(activeFile) && !file.isBinary && !file.isLarge) ||
      (lower.endsWith('.svg') && !file.isLarge)
    if (isPreviewable && previewModeRef.current !== 'source') return

    const readOnly = file.encoding === 'non-utf8'
    const activeEl = document.activeElement
    const insideFindBar =
      activeEl !== null &&
      (activeEl === findInputRef.current || activeEl === replaceInputRef.current)
    let nextQuery = findQueryRef.current
    if (!insideFindBar) {
      const selected = editorHandleRef.current?.getSelectedSingleLineText()
      if (selected) {
        nextQuery = selected
        findQueryRef.current = selected
        setFindQuery(selected)
        setActiveMatchIdx(0)
        setFindScrollNonce((n) => n + 1)
      }
    }
    setFindOpen(true)
    const shouldFocusReplace = withReplace && !readOnly && nextQuery.length > 0
    if (withReplace && !readOnly) setReplaceOpen(true)
    requestAnimationFrame(() => {
      const target = shouldFocusReplace ? replaceInputRef.current : findInputRef.current
      target?.focus()
      target?.select()
    })
  }, [activeFile])

  const stepMatch = useCallback((delta: number) => {
    if (matchCount === 0 || regexInvalid) return
    setActiveMatchIdx((prev) => (prev + delta + matchCount) % matchCount)
    setFindScrollNonce((n) => n + 1)
  }, [matchCount, regexInvalid])

  // Bind Ctrl+F, Ctrl+H (Cmd+Alt+F on macOS), F3/Shift+F3, Esc and Ctrl+S inside FilesView
  useEffect(() => {
    if (!active) {
      setTreeCtxMenu(null)
      setTabCtxMenu(null)
      setTreeEdit(null)
    }
  }, [active])

  useEffect(() => {
    if (!active) return
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey
      const key = e.key.toLowerCase()
      if (mod && e.shiftKey && !e.altKey && (key === 'f' || key === 'h')) {
        e.preventDefault()
        const selected = editorHandleRef.current?.getSelectedSingleLineText()
        if (selected) {
          jumpNonceRef.current += 1
          setSearchPrefill({ value: selected, nonce: jumpNonceRef.current })
        }
        setSidebarMode('search')
        if (key === 'h') setSearchReplaceFocusNonce((n) => n + 1)
        else setSearchFocusNonce((n) => n + 1)
      } else if (mod && !e.shiftKey && !e.altKey && key === 'f') {
        if (!activeFile) return
        e.preventDefault()
        openFindBar(false)
      } else if (
        (mod && !e.shiftKey && !e.altKey && key === 'h') ||
        (e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey && key === 'f')
      ) {
        if (!activeFile) return
        e.preventDefault()
        openFindBar(true)
      } else if (e.key === 'F3' && findOpen) {
        e.preventDefault()
        stepMatch(e.shiftKey ? -1 : 1)
      } else if (mod && key === 's') {
        if (!activeFile || !isTabDirty(activeFile)) return
        if (fileCacheRef.current[activeFile]?.encoding === 'non-utf8') return
        e.preventDefault()
        void saveFile(activeFile)
      } else if (e.key === 'Escape' && findOpen) {
        e.preventDefault()
        closeFindBar()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [active, activeFile, findOpen, isTabDirty, saveFile, openFindBar, stepMatch, closeFindBar])

  const openFileTab = useCallback(
    (relPath: string, preloaded?: RepoFileContent, showSource = false) => {
      setOpenTabs((prev) => (prev.includes(relPath) ? prev : [...prev, relPath]))
      setActiveFile(relPath)
      setImageZoomActual(false)
      const lower = relPath.toLowerCase()
      setPreviewMode(
        !showSource && (lower.endsWith('.md') || lower.endsWith('.markdown') || lower.endsWith('.svg'))
          ? 'preview'
          : 'source'
      )
      setActiveMatchIdx(0)
      const isStale = staleTabsRef.current.has(relPath) && !draftMetadataRef.current[relPath]?.dirty
      if (isStale) {
        staleTabsRef.current.delete(relPath)
        void loadFile(relPath, true)
      } else if (!fileCache[relPath]) {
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
    if (line) setFindOpen(false)
    useAppStore.setState({ fileToOpen: null, assistantFileLine: undefined, assistantFileEndLine: undefined })
    openFileTab(fileToOpen.relPath, fileToOpen, Boolean(line))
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
        for (const path of targets) {
          discardDraft(path)
          staleTabsRef.current.delete(path)
        }
        setPendingMarkdownAnchor((prev) => (prev && targetSet.has(prev.path) ? null : prev))
        setExternalConflictFiles((prev) => {
          let changed = false
          const next = new Set(prev)
          for (const path of targets) {
            if (next.delete(path)) changed = true
          }
          return changed ? next : prev
        })
        setExternalDeletedFiles((prev) => {
          let changed = false
          const next = new Set(prev)
          for (const path of targets) {
            if (next.delete(path)) changed = true
          }
          return changed ? next : prev
        })
        setAllowedRemoteImageTabs((prev) => {
          let changed = false
          const next = new Set(prev)
          for (const path of targets) {
            if (next.delete(path)) changed = true
          }
          return changed ? next : prev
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
    [activeFile, isTabDirty, loadFile, openConfirm, fmt, t.files, discardDraft]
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
      setSidebarMode('explorer')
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

  const entryByPath = useMemo(() => {
    const map = new Map<string, RepoFsEntry>()
    for (const entries of Object.values(dirCache)) {
      for (const entry of entries) map.set(entry.relPath, entry)
    }
    if (searchResults) {
      for (const entry of searchResults) map.set(entry.relPath, entry)
    }
    return map
  }, [dirCache, searchResults])

  const hasFsMutationBridge = useCallback((): boolean => {
    if (
      typeof window.gitDesktop.fsCreateFile !== 'function' ||
      typeof window.gitDesktop.fsCreateDir !== 'function' ||
      typeof window.gitDesktop.fsRenameEntry !== 'function' ||
      typeof window.gitDesktop.fsDeleteEntry !== 'function'
    ) {
      pushToast({ kind: 'error', title: t.files.fsWriteBridgeRestartHint })
      return false
    }
    return true
  }, [pushToast, t.files.fsWriteBridgeRestartHint])

  const refreshAncestors = useCallback(
    async (relPath: string, expandAll = false) => {
      const parts = relPath.split('/').filter(Boolean)
      const dirs = new Set<string>([''])
      let acc = ''
      for (let i = 0; i < parts.length; i += 1) {
        acc = acc ? `${acc}/${parts[i]}` : parts[i]
        dirs.add(acc)
      }
      await Promise.all(Array.from(dirs).map((d) => loadDirectory(d)))
      if (expandAll) {
        setExpandedDirs((prev) => {
          const next = new Set(prev)
          for (const d of dirs) {
            if (d) next.add(d)
          }
          return next
        })
      }
    },
    [loadDirectory]
  )

  const startCreateEntry = useCallback(
    async (mode: 'create-file' | 'create-dir', parentDir: string) => {
      if (!hasFsMutationBridge()) return
      setTreeCtxMenu(null)
      setSearchQuery('')
      setSearchResults(null)
      if (parentDir) {
        await revealDirPath(parentDir)
      } else if (!dirCache['']) {
        await loadDirectory('')
      }
      setTreeEdit({ mode, parentDir })
    },
    [hasFsMutationBridge, revealDirPath, dirCache, loadDirectory]
  )

  const startRenameEntry = useCallback(
    (entry: RepoFsEntry) => {
      if (!hasFsMutationBridge()) return
      setTreeCtxMenu(null)
      setSelectedTreePath(entry.relPath)
      setTreeEdit({ mode: 'rename', entry })
    },
    [hasFsMutationBridge]
  )

  const handleCommitTreeEdit = useCallback(
    async (rawValue: string) => {
      const edit = treeEdit
      setTreeEdit(null)
      if (!edit || !repoPath) return

      if (edit.mode === 'create-file' || edit.mode === 'create-dir') {
        const targetRel = edit.parentDir ? `${edit.parentDir}/${rawValue}` : rawValue
        const res =
          edit.mode === 'create-file'
            ? await window.gitDesktop.fsCreateFile(repoPath, targetRel)
            : await window.gitDesktop.fsCreateDir(repoPath, targetRel)
        if (!res.ok || !res.data) {
          handleGitResult(res)
          return
        }
        const createdRel = res.data.relPath
        const parentOfCreated = splitFilePath(createdRel).dir
        await refreshAncestors(parentOfCreated, true)
        if (edit.mode === 'create-dir') {
          await loadDirectory(createdRel)
          setExpandedDirs((prev) => new Set(prev).add(createdRel))
        } else {
          openFileTab(createdRel, undefined, true)
        }
        setSelectedTreePath(createdRel)
        pushToast({ kind: 'success', title: fmt(t.files.entryCreated, { name: splitFilePath(createdRel).name }) })
        void refreshActiveRepo(['status'])
        return
      }

      if (edit.mode !== 'rename') return
      const { entry } = edit
      const parentDir = splitFilePath(entry.relPath).dir
      const nextRel = parentDir ? `${parentDir}/${rawValue}` : rawValue
      const res = await window.gitDesktop.fsRenameEntry(repoPath, entry.relPath, nextRel)
      if (!res.ok || !res.data) {
        handleGitResult(res)
        return
      }
      const { oldRelPath, newRelPath, kind } = res.data
      const isDir = kind === 'dir'

      // Remap CodeMirror immutable doc refs
      const remapMap = (map: Map<string, Text>) => {
        const updates: Array<[string, Text]> = []
        for (const [key, doc] of Array.from(map.entries())) {
          if (matchesRelPath(key, oldRelPath, isDir)) {
            map.delete(key)
            updates.push([remapRelPath(key, oldRelPath, newRelPath, isDir), doc])
          }
        }
        for (const [key, doc] of updates) map.set(key, doc)
      }
      remapMap(savedDocs.current)
      remapMap(editedDocs.current)

      setOpenTabs((prev) => prev.map((p) => remapRelPath(p, oldRelPath, newRelPath, isDir)))
      setActiveFile((prev) => (prev ? remapRelPath(prev, oldRelPath, newRelPath, isDir) : prev))
      setSelectedTreePath((prev) => (prev ? remapRelPath(prev, oldRelPath, newRelPath, isDir) : prev))
      setFileCache((prev) => {
        let changed = false
        const next: Record<string, RepoFileContent> = {}
        for (const [key, value] of Object.entries(prev)) {
          const newKey = remapRelPath(key, oldRelPath, newRelPath, isDir)
          if (newKey !== key) {
            changed = true
            next[newKey] = { ...value, relPath: newKey, name: splitFilePath(newKey).name }
          } else {
            next[key] = value
          }
        }
        return changed ? next : prev
      })
      setDraftMetadata((prev) => {
        let changed = false
        const next: typeof prev = {}
        for (const [key, value] of Object.entries(prev)) {
          const newKey = remapRelPath(key, oldRelPath, newRelPath, isDir)
          if (newKey !== key) changed = true
          next[newKey] = value
        }
        return changed ? next : prev
      })
      setEolCache((prev) => {
        let changed = false
        const next: typeof prev = {}
        for (const [key, value] of Object.entries(prev)) {
          const newKey = remapRelPath(key, oldRelPath, newRelPath, isDir)
          if (newKey !== key) changed = true
          next[newKey] = value
        }
        return changed ? next : prev
      })
      setExternalConflictFiles((prev) => {
        const next = new Set<string>()
        let changed = false
        for (const key of prev) {
          const newKey = remapRelPath(key, oldRelPath, newRelPath, isDir)
          if (newKey !== key) changed = true
          next.add(newKey)
        }
        return changed ? next : prev
      })
      setExternalDeletedFiles((prev) => {
        const next = new Set<string>()
        let changed = false
        for (const key of prev) {
          const newKey = remapRelPath(key, oldRelPath, newRelPath, isDir)
          if (newKey !== key) changed = true
          next.add(newKey)
        }
        return changed ? next : prev
      })
      {
        const nextStale = new Set<string>()
        for (const key of staleTabsRef.current) {
          nextStale.add(remapRelPath(key, oldRelPath, newRelPath, isDir))
        }
        staleTabsRef.current = nextStale
      }
      setAllowedRemoteImageTabs((prev) => {
        const next = new Set<string>()
        let changed = false
        for (const key of prev) {
          const newKey = remapRelPath(key, oldRelPath, newRelPath, isDir)
          if (newKey !== key) changed = true
          next.add(newKey)
        }
        return changed ? next : prev
      })
      if (isDir) {
        setExpandedDirs((prev) => {
          const next = new Set<string>()
          for (const key of prev) next.add(remapRelPath(key, oldRelPath, newRelPath, true))
          return next
        })
        setDirCache((prev) => {
          const next: Record<string, RepoFsEntry[]> = {}
          for (const [key, entries] of Object.entries(prev)) {
            const newDirKey = remapRelPath(key, oldRelPath, newRelPath, true)
            next[newDirKey] = entries.map((item) => {
              const newItemRel = remapRelPath(item.relPath, oldRelPath, newRelPath, true)
              if (newItemRel === item.relPath) return item
              return { ...item, relPath: newItemRel, name: splitFilePath(newItemRel).name }
            })
          }
          return next
        })
      }
      await loadDirectory(parentDir)
      if (searchResults !== null) {
        setSearchResults((prev) =>
          prev
            ? prev.map((item) => {
                const newItemRel = remapRelPath(item.relPath, oldRelPath, newRelPath, isDir)
                return newItemRel === item.relPath
                  ? item
                  : { ...item, relPath: newItemRel, name: splitFilePath(newItemRel).name }
              })
            : prev
        )
      }
      pushToast({ kind: 'success', title: fmt(t.files.entryRenamed, { name: splitFilePath(newRelPath).name }) })
      void refreshActiveRepo(['status'])
    },
    [
      treeEdit,
      repoPath,
      handleGitResult,
      refreshAncestors,
      loadDirectory,
      openFileTab,
      pushToast,
      fmt,
      t.files.entryCreated,
      t.files.entryRenamed,
      refreshActiveRepo,
      searchResults
    ]
  )

  const confirmDeleteEntry = useCallback(
    (entry: RepoFsEntry) => {
      if (!repoPath || !hasFsMutationBridge()) return
      setTreeCtxMenu(null)
      const isDir = entry.kind === 'dir'
      const dirtyCount = openTabs.filter((p) => matchesRelPath(p, entry.relPath, isDir) && isTabDirty(p)).length
      const baseDesc = fmt(isDir ? t.files.deleteFolderDesc : t.files.deleteFileDesc, { path: entry.relPath })
      const desc = dirtyCount > 0 ? `${baseDesc}\n${fmt(t.files.deleteUnsavedWarning, { count: dirtyCount })}` : baseDesc

      openConfirm({
        title: isDir ? t.files.deleteFolderTitle : t.files.deleteFileTitle,
        description: desc,
        confirmLabel: t.files.deleteConfirm,
        danger: true,
        onConfirm: async () => {
          const res = await window.gitDesktop.fsDeleteEntry(repoPath, entry.relPath)
          if (!res.ok || !res.data) {
            handleGitResult(res)
            return
          }
          const deletedRel = res.data.relPath
          const deletedIsDir = res.data.kind === 'dir'

          for (const key of Array.from(savedDocs.current.keys())) {
            if (matchesRelPath(key, deletedRel, deletedIsDir)) savedDocs.current.delete(key)
          }
          for (const key of Array.from(editedDocs.current.keys())) {
            if (matchesRelPath(key, deletedRel, deletedIsDir)) editedDocs.current.delete(key)
          }

          setOpenTabs((prev) => {
            const next = prev.filter((p) => !matchesRelPath(p, deletedRel, deletedIsDir))
            if (activeFile && matchesRelPath(activeFile, deletedRel, deletedIsDir)) {
              const oldIdx = prev.indexOf(activeFile)
              const fallback = next[Math.min(oldIdx, next.length - 1)] ?? null
              setActiveFile(fallback)
              if (fallback) void loadFile(fallback)
              else setFindOpen(false)
            }
            return next
          })
          setFileCache((prev) => {
            const next: Record<string, RepoFileContent> = {}
            for (const [k, v] of Object.entries(prev)) {
              if (!matchesRelPath(k, deletedRel, deletedIsDir)) next[k] = v
            }
            return next
          })
          setDraftMetadata((prev) => {
            const next: typeof prev = {}
            for (const [k, v] of Object.entries(prev)) {
              if (!matchesRelPath(k, deletedRel, deletedIsDir)) next[k] = v
            }
            return next
          })
          setEolCache((prev) => {
            const next: typeof prev = {}
            for (const [k, v] of Object.entries(prev)) {
              if (!matchesRelPath(k, deletedRel, deletedIsDir)) next[k] = v
            }
            return next
          })
          setExternalConflictFiles((prev) => {
            const next = new Set<string>()
            for (const k of prev) {
              if (!matchesRelPath(k, deletedRel, deletedIsDir)) next.add(k)
            }
            return next
          })
          setExternalDeletedFiles((prev) => {
            const next = new Set<string>()
            for (const k of prev) {
              if (!matchesRelPath(k, deletedRel, deletedIsDir)) next.add(k)
            }
            return next
          })
          for (const k of Array.from(staleTabsRef.current)) {
            if (matchesRelPath(k, deletedRel, deletedIsDir)) staleTabsRef.current.delete(k)
          }
          if (deletedIsDir) {
            setExpandedDirs((prev) => {
              const next = new Set<string>()
              for (const k of prev) {
                if (!matchesRelPath(k, deletedRel, true)) next.add(k)
              }
              return next
            })
            setDirCache((prev) => {
              const next: Record<string, RepoFsEntry[]> = {}
              for (const [k, v] of Object.entries(prev)) {
                if (!matchesRelPath(k, deletedRel, true)) next[k] = v
              }
              return next
            })
          }
          setSelectedTreePath((prev) => (prev && matchesRelPath(prev, deletedRel, deletedIsDir) ? null : prev))
          await loadDirectory(splitFilePath(deletedRel).dir)
          if (searchResults !== null) {
            setSearchResults((prev) =>
              prev ? prev.filter((item) => !matchesRelPath(item.relPath, deletedRel, deletedIsDir)) : prev
            )
          }
          pushToast({ kind: 'success', title: fmt(t.files.entryDeleted, { name: entry.name }) })
          void refreshActiveRepo(['status'])
        }
      })
    },
    [
      repoPath,
      hasFsMutationBridge,
      openTabs,
      isTabDirty,
      activeFile,
      loadFile,
      loadDirectory,
      openConfirm,
      handleGitResult,
      pushToast,
      fmt,
      t.files,
      searchResults,
      refreshActiveRepo
    ]
  )

  const targetCreateParent = useMemo(() => {
    if (!selectedTreePath) return ''
    const selected = entryByPath.get(selectedTreePath)
    if (!selected) return ''
    return selected.kind === 'dir' ? selected.relPath : splitFilePath(selected.relPath).dir
  }, [selectedTreePath, entryByPath])

  // Flatten visible directory tree for virtualized rendering
  const flatNodes = useMemo<FlatTreeNode[]>(() => {
    const out: FlatTreeNode[] = []
    const walk = (parentRel: string, depth: number) => {
      if (
        (treeEdit?.mode === 'create-file' || treeEdit?.mode === 'create-dir') &&
        treeEdit.parentDir === parentRel
      ) {
        out.push({
          kind: 'draft',
          draftKind: treeEdit.mode === 'create-file' ? 'file' : 'dir',
          parentDir: parentRel,
          depth
        })
      }
      const children = dirCache[parentRel]
      if (!children) return
      for (const entry of children) {
        out.push({ kind: 'entry', entry, depth })
        if (entry.kind === 'dir' && expandedDirs.has(entry.relPath)) {
          walk(entry.relPath, depth + 1)
        }
      }
    }
    walk('', 0)
    return out
  }, [dirCache, expandedDirs, treeEdit])

  const treeVirtualizer = useVirtualizer({
    count: flatNodes.length,
    getScrollElement: () => treeScrollRef.current,
    estimateSize: () => 28,
    overscan: 16
  })

  useEffect(() => {
    if (!treeEdit || searchResults !== null) return
    const targetIdx = flatNodes.findIndex((node) =>
      treeEdit.mode === 'rename'
        ? node.kind === 'entry' && node.entry.relPath === treeEdit.entry.relPath
        : node.kind === 'draft'
    )
    if (targetIdx >= 0) {
      treeVirtualizer.scrollToIndex(targetIdx, { align: 'auto' })
    }
  }, [treeEdit, flatNodes, searchResults, treeVirtualizer])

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
    if (!active || !repoPath) return
    const current = useAppStore.getState().assistantCurrentContext
    if (activeFile) useAppStore.setState({
      assistantCurrentContext: { repoPath, view: 'files', context: { kind: 'file', path: activeFile } }
    })
    else if (current?.repoPath === repoPath && current.view === 'files') {
      useAppStore.setState({ assistantCurrentContext: undefined })
    }
  }, [active, activeFile, repoPath])
  const currentDoc = activeFile ? readDocument(activeFile) : Text.empty
  const currentDirty = activeFile ? isTabDirty(activeFile) : false
  const currentReadOnly = Boolean(activeFile && fileCache[activeFile]?.encoding === 'non-utf8')
  const handleEditorChange = useCallback((doc: Text) => {
    if (activeFile) updateDraft(activeFile, doc)
  }, [activeFile, updateDraft])
  const currentLineCount = activeFile && currentFile?.content !== undefined
    ? draftMetadata[activeFile]?.lineCount
    : currentFile?.lineCount

  const isMarkdownFile = Boolean(
    currentFile &&
      !currentFile.isBinary &&
      !currentFile.isLarge &&
      isMarkdownPath(currentFile.name)
  )
  const hasCurrentFile = Boolean(currentFile)
  const isSvgFile = Boolean(
    currentFile && !currentFile.isLarge && currentFile.name.toLowerCase().endsWith('.svg')
  )
  const supportsPreviewToggle = isMarkdownFile || isSvgFile
  const allowRemoteImages = Boolean(
    currentFile && (markdownLoadRemoteImages || allowedRemoteImageTabs.has(currentFile.relPath))
  )
  const previewText = useMemo(() =>
    supportsPreviewToggle && previewMode === 'preview' ? currentDoc.toString() : '',
  [supportsPreviewToggle, previewMode, currentDoc])
  const outlineMinLevel = useMemo(
    () => (markdownHeadings.length > 0 ? Math.min(...markdownHeadings.map((h) => h.level)) : 1),
    [markdownHeadings]
  )

  useEffect(() => {
    const el = viewerHeaderRef.current
    if (!el) return
    const updateWidth = (width: number) => {
      const next = width >= MARKDOWN_OUTLINE_WIDE_PX
      setViewerIsWide((prev) => (prev === next ? prev : next))
    }
    updateWidth(el.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) updateWidth(entry.contentRect.width)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasCurrentFile])

  useEffect(() => {
    if (!isMarkdownFile || previewMode !== 'preview') {
      setBlockedRemoteImageCount(0)
      setMarkdownHeadings([])
    }
  }, [isMarkdownFile, previewMode, activeFile])

  useEffect(() => {
    if (
      viewerIsWide ||
      !isMarkdownFile ||
      previewMode !== 'preview' ||
      markdownHeadings.length === 0
    ) {
      setOutlinePopoverOpen(false)
    }
  }, [viewerIsWide, isMarkdownFile, previewMode, markdownHeadings.length])

  const handleAllowCurrentRemoteImages = useCallback(() => {
    if (!activeFile) return
    setAllowedRemoteImageTabs((prev) => {
      if (prev.has(activeFile)) return prev
      const next = new Set(prev)
      next.add(activeFile)
      return next
    })
  }, [activeFile])

  const handleToggleCurrentRemoteImages = useCallback(() => {
    if (!activeFile) return
    setAllowedRemoteImageTabs((prev) => {
      const next = new Set(prev)
      if (next.has(activeFile)) next.delete(activeFile)
      else next.add(activeFile)
      return next
    })
  }, [activeFile])

  const handleAnchorHandled = useCallback((nonce: number) => {
    setPendingMarkdownAnchor((prev) => (prev && prev.nonce === nonce ? null : prev))
  }, [])

  const handleOpenRelativeLink = useCallback(
    async (relPath: string, hash?: string) => {
      if (!repoPath) return
      const openTarget = (fileData: RepoFileContent) => {
        const sameFile = relPath === activeFileRef.current && previewModeRef.current === 'preview'
        openFileTab(relPath, fileData)
        if (hash && isMarkdownPath(relPath)) {
          anchorNonceRef.current += 1
          setPendingMarkdownAnchor({
            path: relPath,
            hash,
            nonce: anchorNonceRef.current,
            sameFile
          })
        } else {
          setPendingMarkdownAnchor(null)
        }
      }
      const cached = fileCache[relPath]
      if (cached) {
        if ((!cached.isBinary || cached.isImage) && !cached.isLarge) {
          openTarget(cached)
        } else {
          void window.gitDesktop.openFileInSystem(repoPath, relPath)
        }
        return
      }
      const res = await window.gitDesktop.fsReadFile(repoPath, relPath)
      if (res.ok && res.data) {
        if ((!res.data.isBinary || res.data.isImage) && !res.data.isLarge) {
          openTarget(res.data)
        } else {
          void window.gitDesktop.openFileInSystem(repoPath, relPath)
        }
        return
      }
      const dirRes = await window.gitDesktop.fsReadDir(repoPath, relPath)
      if (dirRes.ok && dirRes.data) {
        await revealDirPath(relPath)
        setSelectedTreePath(relPath)
        return
      }
      pushToast({
        kind: 'error',
        title: fmt(t.files.relativeLinkOpenFailed, { path: relPath })
      })
    },
    [repoPath, fileCache, openFileTab, revealDirPath, pushToast, fmt, t.files.relativeLinkOpenFailed]
  )

  const handleMarkdownRelativeLink = useCallback(
    (relPath: string, hash?: string) => {
      void handleOpenRelativeLink(relPath, hash)
    },
    [handleOpenRelativeLink]
  )
  const svgPreviewUrl = useMemo(() => {
    if (!isSvgFile) return currentFile?.imageDataUrl
    if (!currentDirty && currentFile?.imageDataUrl) return currentFile.imageDataUrl
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(previewText)}`
  }, [isSvgFile, currentDirty, currentFile?.imageDataUrl, previewText])

  const copyText = async (text: string) => {
    await window.gitDesktop.copyToClipboard(text)
    pushToast({ kind: 'info', title: t.toast.copied })
  }

  const handleMatchStateChange = useCallback((state: EditorMatchState) => {
    setMatchCount(state.count)
    setMatchesCapped(state.capped)
    setRegexInvalid(state.regexInvalid)
    setActiveMatchIdx(state.activeIdx)
  }, [])

  const editorSearchOptions = useMemo(
    () => ({
      query: findQuery,
      caseSensitive: findCaseSensitive,
      wholeWord: findWholeWord,
      regexp: findRegex
    }),
    [findQuery, findCaseSensitive, findWholeWord, findRegex]
  )

  const handleFindQueryChange = useCallback((value: string) => {
    findQueryRef.current = value
    setFindQuery(value)
    setActiveMatchIdx(0)
    setFindScrollNonce((n) => n + 1)
  }, [])

  const handleReplaceQueryChange = useCallback((value: string) => {
    replaceQueryRef.current = value
  }, [])

  const handleToggleCaseSensitive = useCallback(() => {
    setFindCaseSensitive((v) => !v)
    setActiveMatchIdx(0)
    setFindScrollNonce((n) => n + 1)
  }, [])

  const handleToggleWholeWord = useCallback(() => {
    setFindWholeWord((v) => !v)
    setActiveMatchIdx(0)
    setFindScrollNonce((n) => n + 1)
  }, [])

  const handleToggleUseRegex = useCallback(() => {
    setFindRegex((v) => !v)
    setActiveMatchIdx(0)
    setFindScrollNonce((n) => n + 1)
  }, [])

  const handleToggleReplace = useCallback(() => {
    setReplaceOpen((v) => !v)
  }, [])

  const handleReplaceCurrent = useCallback((replacement: string) => {
    replaceQueryRef.current = replacement
    editorHandleRef.current?.replaceCurrent(replacement)
  }, [])

  const handleReplaceAll = useCallback((replacement: string) => {
    replaceQueryRef.current = replacement
    const count = editorHandleRef.current?.replaceAll(replacement) ?? 0
    if (count > 0) {
      pushToast({ kind: 'info', title: fmt(t.files.replacedAllToast, { count }) })
    }
  }, [pushToast, fmt, t.files.replacedAllToast])

  const handleOpenSearchMatch = useCallback(
    (relPath: string, match: RepoSearchMatch) => {
      jumpNonceRef.current += 1
      setFindOpen(false)
      setActiveSearchMatch({ path: relPath, line: match.line, column: match.column })
      setAssistantLineJump({
        path: relPath,
        line: match.line,
        column: match.column,
        length: match.length,
        nonce: jumpNonceRef.current
      })
      openFileTab(relPath, undefined, true)
    },
    [openFileTab]
  )

  const handleGlobalFilesReplaced = useCallback(
    (outcomes: RepoReplaceFileOutcome[]) => {
      const changed = outcomes.filter((o) => o.replacedCount > 0).map((o) => o.relPath)
      if (changed.length === 0) return
      const dirtyConflicts: string[] = []
      for (const relPath of changed) {
        if (!openTabsRef.current.includes(relPath)) continue
        if (draftMetadataRef.current[relPath]?.dirty) {
          dirtyConflicts.push(relPath)
        } else if (relPath === activeFileRef.current) {
          staleTabsRef.current.delete(relPath)
          void loadFile(relPath, true)
        } else {
          staleTabsRef.current.add(relPath)
        }
      }
      if (dirtyConflicts.length > 0) {
        setExternalConflictFiles((prev) => {
          const next = new Set(prev)
          for (const p of dirtyConflicts) next.add(p)
          return next
        })
      }
      void refreshActiveRepo(['status'])
    },
    [loadFile, refreshActiveRepo]
  )

  if (!repoPath) return null

  const treeActions = [
    { label: t.files.newFile, icon: FilePlus, run: () => void startCreateEntry('create-file', targetCreateParent) },
    { label: t.files.newFolder, icon: FolderPlus, run: () => void startCreateEntry('create-dir', targetCreateParent) },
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
        {/* Left: Modern Directory Tree Explorer + Global Search */}
        <Panel
          id="files-explorer-tree"
          defaultSize={Math.max(25, fileTreePane.minSize)}
          minSize={fileTreePane.minSize}
          maxSize={Math.max(46, fileTreePane.minSize)}
          className="files-explorer-pane flex min-w-0 flex-col bg-bg-sidebar/40"
        >
          {/* Explorer / Global Search Mode Switcher */}
          <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border-subtle px-2">
            <button
              type="button"
              onClick={() => setSidebarMode('explorer')}
              aria-pressed={sidebarMode === 'explorer'}
              className={cn(
                'flex h-6 flex-1 min-w-0 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors',
                sidebarMode === 'explorer'
                  ? 'bg-bg-selected text-fg-primary'
                  : 'text-fg-muted hover:bg-bg-hover hover:text-fg-primary'
              )}
            >
              <FolderTree className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{t.files.tabExplorer}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSidebarMode('search')
                setSearchFocusNonce((n) => n + 1)
              }}
              aria-pressed={sidebarMode === 'search'}
              className={cn(
                'flex h-6 flex-1 min-w-0 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors',
                sidebarMode === 'search'
                  ? 'bg-bg-selected text-fg-primary'
                  : 'text-fg-muted hover:bg-bg-hover hover:text-fg-primary'
              )}
            >
              <Search className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{t.files.tabSearch}</span>
              {globalSearchCount > 0 && (
                <span className="shrink-0 rounded-full bg-accent-soft px-1.5 font-mono text-[10px] font-medium text-accent">
                  {globalSearchCount > 999 ? '999+' : globalSearchCount}
                </span>
              )}
            </button>
          </div>

          <div className={cn(sidebarMode === 'search' ? 'flex min-h-0 flex-1 flex-col' : 'hidden')}>
            <FilesSearchPanel
              repoPath={repoPath}
              active={active && sidebarMode === 'search'}
              focusRequestNonce={searchFocusNonce}
              focusReplaceNonce={searchReplaceFocusNonce}
              prefillQuery={searchPrefill}
              activeMatch={activeSearchMatch}
              fileStatusMap={fileStatusMap}
              isTabDirty={isTabDirty}
              onOpenMatch={handleOpenSearchMatch}
              onFilesReplaced={handleGlobalFilesReplaced}
              onMatchCountChange={setGlobalSearchCount}
            />
          </div>

          <div className={cn(sidebarMode === 'explorer' ? 'flex min-h-0 flex-1 flex-col' : 'hidden')}>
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
                  const isRenaming = treeEdit?.mode === 'rename' && treeEdit.entry.relPath === entry.relPath
                  if (isRenaming) {
                    return (
                      <div
                        key={entry.relPath}
                        className="flex w-full items-center gap-2 rounded-md bg-bg-selected px-2 py-1 text-xs"
                      >
                        <FileTypeIcon name={entry.name} />
                        <InlineTreeInput
                          initialValue={entry.name}
                          selectStem={entry.kind === 'file'}
                          allowSlashes={false}
                          invalidMessage={t.files.invalidEntryName}
                          onCommit={handleCommitTreeEdit}
                          onCancel={() => setTreeEdit(null)}
                        />
                      </div>
                    )
                  }
                  return (
                    <button
                      key={entry.relPath}
                      type="button"
                      onClick={() => {
                        setSelectedTreePath(entry.relPath)
                        openFileTab(entry.relPath)
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        setSelectedTreePath(entry.relPath)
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
            <div
              ref={treeScrollRef}
              tabIndex={-1}
              onKeyDown={(e) => {
                if (treeEdit || !selectedTreePath) return
                const target = entryByPath.get(selectedTreePath)
                if (!target) return
                if (e.key === 'F2') {
                  e.preventDefault()
                  startRenameEntry(target)
                } else if (e.key === 'Delete') {
                  e.preventDefault()
                  confirmDeleteEntry(target)
                }
              }}
              onContextMenu={(e) => {
                if (e.defaultPrevented) return
                e.preventDefault()
                setTabCtxMenu(null)
                setTreeCtxMenu({ entry: null, x: e.clientX, y: e.clientY })
              }}
              className="flex-1 overflow-y-auto py-1.5 select-none focus:outline-none"
            >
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
                    const node = flatNodes[vRow.index]
                    if (node.kind === 'draft') {
                      const isDraftDir = node.draftKind === 'dir'
                      return (
                        <div
                          key={`__draft__:${node.parentDir}:${node.draftKind}`}
                          style={{
                            position: 'absolute',
                            top: 0,
                            left: 6,
                            width: 'calc(100% - 12px)',
                            height: 26,
                            transform: `translateY(${vRow.start + 1}px)`,
                            paddingLeft: 6 + node.depth * 14
                          }}
                          className="relative flex items-center gap-1.5 rounded-md bg-bg-selected pr-2 text-xs"
                        >
                          {node.depth > 0 &&
                            Array.from({ length: node.depth }).map((_, level) => (
                              <span
                                key={level}
                                style={{ left: 12 + level * 14 }}
                                className="pointer-events-none absolute top-0 bottom-0 w-px bg-border-subtle"
                              />
                            ))}
                          <span className="w-3 shrink-0" />
                          {isDraftDir ? (
                            <FolderTypeIcon name="" open={false} />
                          ) : (
                            <FileTypeIcon name="" />
                          )}
                          <InlineTreeInput
                            initialValue=""
                            selectStem={false}
                            allowSlashes
                            placeholder={isDraftDir ? t.files.newFolderPlaceholder : t.files.newFilePlaceholder}
                            invalidMessage={t.files.invalidEntryName}
                            onCommit={handleCommitTreeEdit}
                            onCancel={() => setTreeEdit(null)}
                          />
                        </div>
                      )
                    }

                    const { entry, depth } = node
                    const isDir = entry.kind === 'dir'
                    const isOpen = isDir && expandedDirs.has(entry.relPath)
                    const isLoadingDir = isDir && loadingDirs.has(entry.relPath)
                    const isAct = !isDir && activeFile === entry.relPath
                    const isTreeSelected = selectedTreePath === entry.relPath
                    const dirty = !isDir && isTabDirty(entry.relPath)
                    const badge = !isDir ? getStatusBadgeInfo(fileStatusMap.get(entry.relPath)) : null
                    const hasDirtyChildren = isDir && dirtyFolders.has(entry.relPath)
                    const isRenaming = treeEdit?.mode === 'rename' && treeEdit.entry.relPath === entry.relPath

                    if (isRenaming) {
                      return (
                        <div
                          key={entry.relPath}
                          style={{
                            position: 'absolute',
                            top: 0,
                            left: 6,
                            width: 'calc(100% - 12px)',
                            height: 26,
                            transform: `translateY(${vRow.start + 1}px)`,
                            paddingLeft: 6 + depth * 14
                          }}
                          className="relative flex items-center gap-1.5 rounded-md bg-bg-selected pr-2 text-xs"
                        >
                          {depth > 0 &&
                            Array.from({ length: depth }).map((_, level) => (
                              <span
                                key={level}
                                style={{ left: 12 + level * 14 }}
                                className="pointer-events-none absolute top-0 bottom-0 w-px bg-border-subtle"
                              />
                            ))}
                          {isDir ? (
                            <ChevronRight
                              className={cn(
                                'h-3 w-3 shrink-0 text-fg-muted',
                                isOpen && 'rotate-90'
                              )}
                            />
                          ) : (
                            <span className="w-3 shrink-0" />
                          )}
                          {isDir ? (
                            <FolderTypeIcon name={entry.name} open={isOpen} />
                          ) : (
                            <FileTypeIcon name={entry.name} />
                          )}
                          <InlineTreeInput
                            initialValue={entry.name}
                            selectStem={!isDir}
                            allowSlashes={false}
                            invalidMessage={t.files.invalidEntryName}
                            onCommit={handleCommitTreeEdit}
                            onCancel={() => setTreeEdit(null)}
                          />
                        </div>
                      )
                    }

                    return (
                      <button
                        key={entry.relPath}
                        type="button"
                        data-tooltip-kind="content"
                        title={entry.relPath}
                        onClick={() => {
                          setSelectedTreePath(entry.relPath)
                          if (isDir) toggleDir(entry.relPath)
                          else openFileTab(entry.relPath)
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          e.stopPropagation()
                          setSelectedTreePath(entry.relPath)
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
                            : isTreeSelected
                              ? 'bg-bg-hover text-fg-primary'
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
          </div>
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
                  const hasExternalIssue =
                    externalConflictFiles.has(tabPath) || externalDeletedFiles.has(tabPath)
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
                            <span
                              className={cn(
                                'h-2 w-2 rounded-full group-hover:hidden',
                                hasExternalIssue ? 'bg-status-modified' : 'bg-accent'
                              )}
                            />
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
              <div
                ref={viewerHeaderRef}
                className="flex h-9 shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-border-subtle bg-bg-sidebar/25 px-3"
              >
                {/* Clickable file breadcrumbs */}
                {(() => {
                  const segments = currentFile.relPath.split('/')
                  const fileSeg = segments[segments.length - 1]
                  const parentSegs = segments.slice(0, -1)
                  const parentPath = parentSegs.join('/')
                  return (
                    <div className="flex flex-1 min-w-0 items-center gap-1 overflow-hidden text-xs">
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
                            aria-label={currentFile.relPath}
                            title={currentFile.relPath}
                            onClick={() => void revealDirPath(parentPath)}
                            className="files-crumb-collapsed shrink-0 items-center gap-0.5 rounded px-1 font-mono text-fg-muted hover:bg-bg-hover hover:text-accent transition-colors"
                          >
                            <span>…</span>
                            <ChevronRight className="h-3 w-3 shrink-0 text-fg-subtle" />
                          </button>
                        </>
                      )}

                      <span
                        data-tooltip-truncated={currentFile.relPath}
                        className="min-w-0 truncate font-mono font-medium text-fg-primary"
                      >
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
                  {currentDirty && !currentReadOnly && (
                    <>
                      <Button
                        size="sm"
                        disabled={savingFile}
                        onClick={() => handleDiscardDraft(currentFile.relPath)}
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

                  {isMarkdownFile && previewMode === 'preview' && !markdownLoadRemoteImages && (
                    !allowRemoteImages && blockedRemoteImageCount > 0 ? (
                      <button
                        type="button"
                        onClick={handleAllowCurrentRemoteImages}
                        title={fmt(t.files.loadRemoteImagesTooltip, {
                          count: blockedRemoteImageCount
                        })}
                        className="inline-flex h-6 items-center gap-1 rounded-md border border-border-subtle bg-bg-app px-2 text-2xs font-medium text-status-modified hover:bg-bg-hover transition-colors mx-0.5"
                      >
                        <ImageOff className="h-3 w-3 shrink-0" />
                        <span className="files-mode-label">{t.files.loadRemoteImages}</span>
                        <span className="font-mono text-[10.5px]">({blockedRemoteImageCount})</span>
                      </button>
                    ) : allowRemoteImages ? (
                      <button
                        type="button"
                        onClick={handleToggleCurrentRemoteImages}
                        title={t.files.remoteImagesLoadedTooltip}
                        className="inline-flex h-6 items-center gap-1 rounded-md border border-border-subtle bg-accent-soft px-2 text-2xs font-medium text-accent hover:bg-bg-hover transition-colors mx-0.5"
                      >
                        <ImageIcon className="h-3 w-3 shrink-0" />
                        <span className="files-mode-label">{t.files.remoteImagesLoaded}</span>
                      </button>
                    ) : null
                  )}

                  {supportsPreviewToggle && (
                    <div className="flex h-6 items-center rounded-md border border-border-subtle bg-bg-app p-0.5 mx-0.5">
                      <button
                        type="button"
                        aria-label={t.files.modePreview}
                        title={t.files.modePreview}
                        onClick={() => setPreviewMode('preview')}
                        className={cn(
                          'inline-flex h-full items-center gap-1 rounded px-2 text-2xs font-medium transition-colors',
                          previewMode === 'preview'
                            ? 'bg-bg-active text-fg-primary'
                            : 'text-fg-muted hover:text-fg-secondary'
                        )}
                      >
                        <Eye className="h-3 w-3 shrink-0" />
                        <span className="files-mode-label">{t.files.modePreview}</span>
                      </button>
                      <button
                        type="button"
                        aria-label={t.files.modeSource}
                        title={t.files.modeSource}
                        onClick={() => {
                          setPendingMarkdownAnchor(null)
                          setPreviewMode('source')
                        }}
                        className={cn(
                          'inline-flex h-full items-center gap-1 rounded px-2 text-2xs font-medium transition-colors',
                          previewMode === 'source'
                            ? 'bg-bg-active text-fg-primary'
                            : 'text-fg-muted hover:text-fg-secondary'
                        )}
                      >
                        <Code2 className="h-3 w-3 shrink-0" />
                        <span className="files-mode-label">{t.files.modeSource}</span>
                      </button>
                    </div>
                  )}

                  {isMarkdownFile && previewMode === 'preview' && markdownHeadings.length > 0 && (
                    viewerIsWide ? (
                      <button
                        type="button"
                        aria-label={outlineOpen ? t.files.hideOutline : t.files.showOutline}
                        aria-pressed={outlineOpen}
                        title={outlineOpen ? t.files.hideOutline : t.files.showOutline}
                        onClick={() => setOutlineOpen((v) => !v)}
                        className={cn(
                          'flex h-6 w-6 items-center justify-center rounded-md transition-colors',
                          outlineOpen
                            ? 'bg-accent-soft text-accent'
                            : 'text-fg-muted hover:bg-bg-hover hover:text-fg-primary'
                        )}
                      >
                        <ListTree className="h-3.5 w-3.5" />
                      </button>
                    ) : (
                      <DropdownMenu.Root
                        open={outlinePopoverOpen}
                        onOpenChange={(open) => {
                          if (open) {
                            setPopoverActiveHeadingId(
                              markdownPreviewRef.current?.getActiveHeadingId() ?? null
                            )
                          }
                          setOutlinePopoverOpen(open)
                        }}
                      >
                        <DropdownMenu.Trigger asChild>
                          <button
                            type="button"
                            aria-label={t.files.outline}
                            title={t.files.outline}
                            className={cn(
                              'flex h-6 w-6 items-center justify-center rounded-md transition-colors',
                              outlinePopoverOpen
                                ? 'bg-accent-soft text-accent'
                                : 'text-fg-muted hover:bg-bg-hover hover:text-fg-primary'
                            )}
                          >
                            <ListTree className="h-3.5 w-3.5" />
                          </button>
                        </DropdownMenu.Trigger>
                        <DropdownMenu.Portal>
                          <DropdownMenu.Content
                            align="end"
                            sideOffset={6}
                            collisionPadding={12}
                            onCloseAutoFocus={(e) => e.preventDefault()}
                            className="ui-popover-anim w-[260px] max-w-[calc(100vw-24px)] rounded-lg border border-border-default bg-bg-elevated p-1.5 shadow-popover"
                          >
                            <div className="flex items-center justify-between gap-2 border-b border-border-subtle px-2 pb-1.5 pt-0.5 text-[11px] font-medium text-fg-muted select-none">
                              <span className="truncate">{t.files.outline}</span>
                              <span className="shrink-0 font-mono text-[10px] text-fg-subtle tabular-nums">
                                {markdownHeadings.length}
                              </span>
                            </div>
                            <div className="max-h-[min(60vh,420px)] overflow-y-auto space-y-0.5 py-1">
                              {markdownHeadings.map((heading) => {
                                const depth = heading.level - outlineMinLevel
                                const isActive = popoverActiveHeadingId === heading.id
                                return (
                                  <DropdownMenu.Item
                                    key={heading.id}
                                    onSelect={() => {
                                      markdownPreviewRef.current?.scrollToHeading(heading.id)
                                    }}
                                    style={{ paddingLeft: `${8 + depth * 12}px` }}
                                    className={cn(
                                      'cursor-pointer truncate rounded-md py-1 pr-2 text-left text-[11.5px] leading-[1.45] outline-none transition-colors',
                                      isActive
                                        ? 'bg-accent-soft text-accent font-medium'
                                        : 'text-fg-secondary data-[highlighted]:bg-bg-hover data-[highlighted]:text-fg-primary'
                                    )}
                                  >
                                    {heading.text}
                                  </DropdownMenu.Item>
                                )
                              })}
                            </div>
                          </DropdownMenu.Content>
                        </DropdownMenu.Portal>
                      </DropdownMenu.Root>
                    )
                  )}

                  {currentFile.content !== undefined &&
                    (!supportsPreviewToggle || previewMode === 'source') && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            if (findOpen) closeFindBar()
                            else openFindBar(false)
                          }}
                          title={
                            !currentReadOnly
                              ? `${t.files.findAndReplace} (Ctrl+F / Ctrl+H)`
                              : `${t.files.findInFile} (Ctrl+F)`
                          }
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
                          onClick={() => void copyText(readDocument(currentFile.relPath).toString())}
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

              {/* Non-UTF-8 Read-Only Preview Banner */}
              {currentReadOnly && (
                <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border-subtle bg-status-modifiedBg px-3.5 py-2 text-xs">
                  <span className="inline-flex items-center gap-2 min-w-0 text-status-modified font-medium">
                    <FileWarning className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">
                      {fmt(t.files.nonUtf8ReadOnlyBanner, {
                        encoding: currentFile.displayEncoding || 'Legacy'
                      })}
                    </span>
                  </span>
                  <Button
                    size="sm"
                    className="shrink-0"
                    onClick={() =>
                      void window.gitDesktop.openFileInSystem(repoPath, currentFile.relPath)
                    }
                  >
                    <ExternalLink className="h-3 w-3" />
                    {t.files.openInExternalEditor}
                  </Button>
                </div>
              )}

              {/* External Deletion Banner (for dirty tabs whose backing file disappeared on disk) */}
              {externalDeletedFiles.has(currentFile.relPath) && (
                <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border-subtle bg-status-modifiedBg px-3.5 py-2 text-xs">
                  <span className="inline-flex items-center gap-2 min-w-0 text-status-modified font-medium">
                    <FileWarning className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{t.files.externalDeletedBanner}</span>
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={fileLoading || savingFile}
                      onClick={() => removeTabsSilently([currentFile.relPath])}
                    >
                      <X className="h-3 w-3" />
                      {t.files.closeAndDiscardDraft}
                    </Button>
                    {!currentReadOnly && (
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={fileLoading || savingFile}
                        onClick={() => void saveFile(currentFile.relPath, true)}
                      >
                        <Save className="h-3 w-3" />
                        {t.files.forceRecreateSave}
                      </Button>
                    )}
                  </div>
                </div>
              )}

              {/* External Modification Conflict Banner */}
              {!externalDeletedFiles.has(currentFile.relPath) && externalConflictFiles.has(currentFile.relPath) && (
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
                <MarkdownPreviewPane
                  ref={markdownPreviewRef}
                  filePath={currentFile.relPath}
                  content={previewText}
                  repoPath={repoPath}
                  allowRemoteImages={allowRemoteImages}
                  isWide={viewerIsWide}
                  outlineOpen={outlineOpen}
                  headings={markdownHeadings}
                  pendingAnchor={pendingMarkdownAnchor}
                  onHeadingsChange={setMarkdownHeadings}
                  onBlockedRemoteImagesChange={setBlockedRemoteImageCount}
                  onAllowRemoteImages={handleAllowCurrentRemoteImages}
                  onOpenRelativeLink={handleMarkdownRelativeLink}
                  onAnchorHandled={handleAnchorHandled}
                />
              ) : (
                <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                  {findOpen && (
                    <EditorFindReplaceBar
                      readOnly={currentReadOnly}
                      replaceOpen={replaceOpen}
                      findQuery={findQuery}
                      caseSensitive={findCaseSensitive}
                      wholeWord={findWholeWord}
                      useRegex={findRegex}
                      initialReplaceQuery={replaceQueryRef.current}
                      matchCount={matchCount}
                      matchesCapped={matchesCapped}
                      activeMatchIdx={activeMatchIdx}
                      regexInvalid={regexInvalid}
                      findInputRef={findInputRef}
                      replaceInputRef={replaceInputRef}
                      onFindQueryChange={handleFindQueryChange}
                      onReplaceQueryChange={handleReplaceQueryChange}
                      onToggleCaseSensitive={handleToggleCaseSensitive}
                      onToggleWholeWord={handleToggleWholeWord}
                      onToggleUseRegex={handleToggleUseRegex}
                      onToggleReplace={handleToggleReplace}
                      onStepMatch={stepMatch}
                      onReplaceCurrent={handleReplaceCurrent}
                      onReplaceAll={handleReplaceAll}
                      onClose={closeFindBar}
                    />
                  )}
                  <InlineCodeEditor
                    key={currentFile.relPath}
                    readDocument={readDocument}
                    revision={draftMetadata[currentFile.relPath]?.revision ?? 0}
                    filePath={currentFile.relPath}
                    jump={assistantLineJump}
                    attachTriggerRef={editorAttachRef}
                    language={currentFile.language}
                    wordWrap={wordWrap}
                    tabSize={tabSize}
                    readOnly={currentReadOnly}
                    findOpen={findOpen}
                    searchOptions={editorSearchOptions}
                    activeMatchIdx={activeMatchIdx}
                    findScrollNonce={findScrollNonce}
                    editorHandleRef={editorHandleRef}
                    onChange={handleEditorChange}
                    onMatchStateChange={handleMatchStateChange}
                  />
                </div>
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
            <FixedContextMenu
              x={tabCtxMenu.x}
              y={tabCtxMenu.y}
              className="min-w-[204px]"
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
                      handleDiscardDraft(tabCtxMenu.tabPath)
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
            </FixedContextMenu>
          )
        })()}

      {/* Tree Row / Root Background Context Menu */}
      {treeCtxMenu && (() => {
        const entry = treeCtxMenu.entry
        const targetParent = entry ? (entry.kind === 'dir' ? entry.relPath : splitFilePath(entry.relPath).dir) : ''
        return (
          <FixedContextMenu
            x={treeCtxMenu.x}
            y={treeCtxMenu.y}
            className="min-w-[196px]"
          >
            {entry?.kind === 'file' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    openFileTab(entry.relPath)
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
                    void openFileHistory(entry.relPath)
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
                    void window.gitDesktop.openFileInSystem(repoPath, entry.relPath)
                    setTreeCtxMenu(null)
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
                >
                  <ExternalLink className="h-3.5 w-3.5 text-fg-muted" />
                  {t.changes.openFile}
                </button>
                <div className="my-1 h-px bg-border-subtle" />
              </>
            )}

            <button
              type="button"
              onClick={() => void startCreateEntry('create-file', targetParent)}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
            >
              <FilePlus className="h-3.5 w-3.5 text-fg-muted" />
              {t.files.newFile}
            </button>
            <button
              type="button"
              onClick={() => void startCreateEntry('create-dir', targetParent)}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
            >
              <FolderPlus className="h-3.5 w-3.5 text-fg-muted" />
              {t.files.newFolder}
            </button>

            {entry && (
              <>
                <div className="my-1 h-px bg-border-subtle" />
                <button
                  type="button"
                  onClick={() => startRenameEntry(entry)}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
                >
                  <Pencil className="h-3.5 w-3.5 text-fg-muted" />
                  {t.files.renameEntry}
                </button>
                <button
                  type="button"
                  onClick={() => confirmDeleteEntry(entry)}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-status-deleted hover:bg-bg-hover"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t.files.deleteEntry}
                </button>
              </>
            )}

            {entry?.kind === 'file' && assistantAvailable && (
              <>
                <div className="my-1 h-px bg-border-subtle" />
                <AssistantMenuItem
                  context={{ kind: 'file', path: entry.relPath }}
                  onDone={() => setTreeCtxMenu(null)}
                />
              </>
            )}

            <div className="my-1 h-px bg-border-subtle" />
            <button
              type="button"
              onClick={() => {
                void window.gitDesktop.showInExplorer(
                  entry ? joinNativePath(repoPath, entry.relPath) : repoPath
                )
                setTreeCtxMenu(null)
              }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
            >
              <FolderOpen className="h-3.5 w-3.5 text-fg-muted" />
              {t.toolbar.showInExplorer}
            </button>
            {entry && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    void copyText(entry.relPath)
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
                    void copyText(joinNativePath(repoPath, entry.relPath))
                    setTreeCtxMenu(null)
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
                >
                  <Copy className="h-3.5 w-3.5 text-fg-muted" />
                  {t.files.copyFullPath}
                </button>
              </>
            )}
          </FixedContextMenu>
        )
      })()}
    </div>
  )
}
