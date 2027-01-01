import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as ContextMenu from '@radix-ui/react-context-menu'
import { defaultKeymap, history, historyKeymap, indentMore, indentWithTab, insertNewlineKeepIndent } from '@codemirror/commands'
import { indentUnit } from '@codemirror/language'
import { SearchQuery } from '@codemirror/search'
import { Compartment, EditorState, type Extension, type Range, type Text } from '@codemirror/state'
import {
  Decoration, type DecorationSet, drawSelection, EditorView, highlightActiveLineGutter,
  keymap, lineNumbers, ViewPlugin, type ViewUpdate
} from '@codemirror/view'
import hljs from 'highlight.js'
import { Bot } from 'lucide-react'
import { ASSISTANT_MENU_ITEM_CLS, attachAssistantContext, useAssistantAvailable } from '@renderer/components/ai/AssistantContextAction'
import { useI18n } from '@renderer/hooks/useI18n'

const HIGHLIGHT_MAX_LINE_LENGTH = 600
const HIGHLIGHT_CACHE_LIMIT = 1000
const MAX_TRACKED_MATCHES = 10000

export interface EditorSearchOptions {
  query: string
  caseSensitive: boolean
  wholeWord: boolean
  regexp: boolean
}

export interface EditorMatchState {
  count: number
  capped: boolean
  activeIdx: number
  regexInvalid: boolean
}

export interface InlineCodeEditorHandle {
  focus: () => void
  getSelectedSingleLineText: () => string | null
  replaceCurrent: (replacement: string) => number
  replaceAll: (replacement: string) => number
}

interface MatchRange {
  from: number
  to: number
}

function viewportDecorations(build: (view: EditorView) => DecorationSet): Extension {
  return ViewPlugin.fromClass(class {
    decorations: DecorationSet

    constructor(view: EditorView) {
      this.decorations = build(view)
    }

    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) this.decorations = build(update.view)
    }
  }, { decorations: (plugin) => plugin.decorations })
}

function syntaxHighlighting(language: string): Extension {
  if (language === 'plaintext' || !hljs.getLanguage(language)) return []

  const cache = new Map<string, Range<Decoration>[]>()
  const template = document.createElement('template')

  return viewportDecorations((view) => {
    const marks: Range<Decoration>[] = []
    const doc = view.state.doc
    let lastLine = 0
    for (const { from, to } of view.visibleRanges) {
      const start = Math.max(lastLine + 1, doc.lineAt(from).number)
      lastLine = doc.lineAt(to).number
      for (let number = start; number <= lastLine; number += 1) {
        const line = doc.line(number)
        if (!line.length || line.length > HIGHLIGHT_MAX_LINE_LENGTH) continue
        let tokens = cache.get(line.text)
        if (!tokens) {
          const lineTokens: Range<Decoration>[] = []
          if (cache.size >= HIGHLIGHT_CACHE_LIMIT) cache.clear()
          cache.set(line.text, lineTokens)
          tokens = lineTokens
          // Highlight.js escapes source text and emits spans with syntax classes.
          try {
            template.innerHTML = hljs.highlight(line.text, { language, ignoreIllegals: true }).value
          } catch {
            continue
          }
          let offset = 0
          const visit = (node: Node) => {
            const start = offset
            if (node.nodeType === Node.TEXT_NODE) {
              offset += node.textContent?.length ?? 0
              return
            }
            node.childNodes.forEach(visit)
            if (node instanceof HTMLSpanElement && node.className && offset > start) {
              lineTokens.push(Decoration.mark({ class: node.className }).range(start, offset))
            }
          }
          template.content.childNodes.forEach(visit)
        }
        for (const token of tokens) {
          marks.push(token.value.range(line.from + token.from, line.from + token.to))
        }
      }
    }
    return Decoration.set(marks, true)
  })
}

const searchMark = Decoration.mark({ class: 'file-editor-search-match' })
const activeSearchMark = Decoration.mark({ class: 'file-editor-search-match-active' })
const activeSearchLine = Decoration.line({ class: 'file-editor-active-match' })

function hasRegExpMatch(value: { from: number; to: number }): value is { from: number; to: number; match: RegExpExecArray } {
  return 'match' in value && Array.isArray((value as { match?: unknown }).match)
}

function resolveReplacement(replacement: string, regexp: boolean, match?: RegExpExecArray | null): string {
  if (!regexp) return replacement
  const unescaped = replacement.replace(/\\([nrt\\])/g, (_, ch: string) =>
    ch === 'n' ? '\n' : ch === 'r' ? '\r' : ch === 't' ? '\t' : '\\'
  )
  if (!match) return unescaped
  return unescaped.replace(/\$([$&]|\d+)/g, (full, token: string) => {
    if (token === '&') return match[0] ?? ''
    if (token === '$') return '$'
    for (let len = token.length; len > 0; len -= 1) {
      const groupIdx = Number(token.slice(0, len))
      if (groupIdx > 0 && groupIdx < match.length) {
        return (match[groupIdx] ?? '') + token.slice(len)
      }
    }
    return full
  })
}

function execMatchAt(state: EditorState, sq: SearchQuery, from: number, to: number): RegExpExecArray | null {
  if (!sq.regexp) return null
  const cursor = sq.getCursor(state, from, to)
  const step = cursor.next()
  if (!step.done && hasRegExpMatch(step.value) && step.value.from === from && step.value.to === to) {
    return step.value.match
  }
  try {
    const flags = `mu${sq.caseSensitive ? '' : 'i'}`
    return new RegExp(sq.search, flags).exec(state.doc.sliceString(from, to))
  } catch {
    return null
  }
}

function collectMatches(state: EditorState, sq: SearchQuery, limit: number): { matches: MatchRange[]; capped: boolean } {
  const matches: MatchRange[] = []
  let capped = false
  const cursor = sq.getCursor(state)
  let prevFrom = -1
  let prevTo = -1
  for (;;) {
    const step = cursor.next()
    if (step.done) break
    const { from, to } = step.value
    if (from === prevFrom && to === prevTo) break
    prevFrom = from
    prevTo = to
    if (matches.length >= limit) {
      capped = true
      break
    }
    matches.push({ from, to })
  }
  return { matches, capped }
}

function searchHighlighting(sq: SearchQuery | null, activeMatch?: MatchRange): Extension {
  if (!sq || !sq.valid) return []
  return viewportDecorations((view) => {
    const doc = view.state.doc
    const marks: Range<Decoration>[] = []
    const seen = new Set<string>()
    const margin = sq.regexp ? 250 : Math.max(sq.search.length + 2, 16)
    for (const { from, to } of view.visibleRanges) {
      const rangeFrom = Math.max(0, from - margin)
      const rangeTo = Math.min(doc.length, to + margin)
      const cursor = sq.getCursor(view.state, rangeFrom, rangeTo)
      let prevFrom = -1
      let prevTo = -1
      for (;;) {
        const step = cursor.next()
        if (step.done) break
        const match = step.value
        if (match.from === prevFrom && match.to === prevTo) break
        prevFrom = match.from
        prevTo = match.to
        if (match.to <= from || match.from >= to) continue
        const start = Math.max(from, match.from)
        const end = Math.min(to, match.to)
        if (start >= end) continue
        const key = `${start}:${end}`
        if (seen.has(key)) continue
        seen.add(key)
        const isActive = Boolean(activeMatch && match.from === activeMatch.from && match.to === activeMatch.to)
        marks.push((isActive ? activeSearchMark : searchMark).range(start, end))
      }
    }
    if (activeMatch && activeMatch.from <= doc.length) {
      const line = doc.lineAt(activeMatch.from)
      marks.push(activeSearchLine.range(line.from))
    }
    return Decoration.set(marks, true)
  })
}

const editorTheme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--bg-app)', color: 'var(--fg-primary)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.6' },
  '.cm-content': { padding: '10px 0', caretColor: 'var(--fg-primary)', userSelect: 'text' },
  '.cm-line': { padding: '0 24px 0 14px' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 12px 0 8px', fontSize: '0.85em' },
  '.cm-gutters': {
    backgroundColor: 'var(--bg-app)',
    borderRight: '1px solid var(--border-subtle)', color: 'var(--fg-subtle)'
  },
  '.cm-activeLineGutter': { color: 'var(--accent)', backgroundColor: 'var(--accent-soft)' },
  '.cm-cursor': { borderLeftColor: 'var(--fg-primary)' },
  '& .cm-selectionLayer .cm-selectionBackground': { backgroundColor: 'var(--accent-soft)' },
  '.file-editor-search-match': { backgroundColor: 'var(--status-modified-bg)', borderRadius: '2px' },
  '.file-editor-search-match-active': {
    backgroundColor: 'var(--accent-soft)',
    outline: '1px solid var(--accent)',
    borderRadius: '2px'
  },
  '.file-editor-active-match': { backgroundColor: 'var(--accent-soft)' }
})

interface InlineCodeEditorProps {
  readDocument: (filePath: string) => Text
  revision: number
  language: string
  wordWrap: boolean
  tabSize: number
  readOnly?: boolean
  findOpen: boolean
  searchOptions: EditorSearchOptions
  activeMatchIdx: number
  findScrollNonce: number
  filePath: string
  jump?: { path: string; line: number; endLine?: number; column?: number; length?: number; nonce?: number }
  attachTriggerRef: React.MutableRefObject<(() => void) | null>
  editorHandleRef: React.MutableRefObject<InlineCodeEditorHandle | null>
  onChange: (doc: Text) => void
  onMatchStateChange: (state: EditorMatchState) => void
}

export const InlineCodeEditor = React.memo(function InlineCodeEditor(props: InlineCodeEditorProps) {
  const {
    readDocument, revision, language, wordWrap, tabSize, readOnly = false,
    findOpen, searchOptions, activeMatchIdx, findScrollNonce, filePath, jump,
    attachTriggerRef, editorHandleRef, onMatchStateChange
  } = props
  const { t } = useI18n()
  const assistantAvailable = useAssistantAvailable()
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(props.onChange)
  const onMatchStateChangeRef = useRef(onMatchStateChange)
  const onSearchDocumentChanged = useRef<(() => void) | null>(null)
  const searchTimerRef = useRef<number | undefined>(undefined)
  const suppressScheduledSearchRef = useRef(false)
  const [hasSelection, setHasSelection] = useState(false)
  const [layout] = useState(() => new Compartment())
  const [search] = useState(() => new Compartment())

  const searchQuery = useMemo(() => {
    if (!findOpen || !searchOptions.query) return null
    return new SearchQuery({
      search: searchOptions.query,
      caseSensitive: searchOptions.caseSensitive,
      wholeWord: searchOptions.wholeWord,
      regexp: searchOptions.regexp,
      literal: !searchOptions.regexp
    })
  }, [findOpen, searchOptions.query, searchOptions.caseSensitive, searchOptions.wholeWord, searchOptions.regexp])

  const findOpenRef = useRef(findOpen)
  const searchQueryRef = useRef<SearchQuery | null>(searchQuery)
  const activeMatchIdxRef = useRef(activeMatchIdx)
  const [matchState, setMatchState] = useState<{ query: SearchQuery | null; matches: MatchRange[]; capped: boolean }>({
    query: null,
    matches: [],
    capped: false
  })
  const matches = matchState.query === searchQuery ? matchState.matches : []
  const matchesRef = useRef<MatchRange[]>(matches)
  const activeMatch = matches.length > 0 ? matches[Math.min(Math.max(0, activeMatchIdx), matches.length - 1)] : undefined
  const lastScrolledNonceRef = useRef<number>(-1)

  findOpenRef.current = findOpen
  searchQueryRef.current = searchQuery
  activeMatchIdxRef.current = activeMatchIdx
  matchesRef.current = matches
  onMatchStateChangeRef.current = onMatchStateChange

  const configuration = useMemo(() => [
    EditorState.tabSize.of(tabSize), indentUnit.of(' '.repeat(tabSize)),
    wordWrap ? EditorView.lineWrapping : [],
    EditorState.readOnly.of(Boolean(readOnly))
  ], [tabSize, wordWrap, readOnly])
  const extensions = useMemo(() => [
    history(), lineNumbers(), highlightActiveLineGutter(), drawSelection(), editorTheme,
    syntaxHighlighting(language), search.of([]),
    keymap.of([
      {
        ...indentWithTab,
        run: (view) => {
          if (view.state.readOnly) return false
          const { state } = view
          if (state.selection.ranges.some((range) => !range.empty)) return indentMore(view)
          view.dispatch(state.replaceSelection(state.facet(indentUnit)), { scrollIntoView: true, userEvent: 'input.indent' })
          return true
        }
      },
      { key: 'Enter', run: insertNewlineKeepIndent },
      ...defaultKeymap, ...historyKeymap
    ]),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        onChangeRef.current(update.state.doc)
        if (!suppressScheduledSearchRef.current) {
          onSearchDocumentChanged.current?.()
        }
      }
      if (update.selectionSet || update.docChanged) {
        setHasSelection(!update.state.selection.main.empty)
      }
    })
  ], [language, search])

  useLayoutEffect(() => {
    onChangeRef.current = props.onChange
  }, [props.onChange])

  // A new document from disk or an explicit discard resets the editor. Local
  // transactions already own the same document instance held by the workspace.
  useLayoutEffect(() => {
    const doc = readDocument(filePath)
    const view = viewRef.current
    if (view?.state.doc === doc) return
    const state = EditorState.create({ doc, extensions: [extensions, layout.of(configuration)] })
    if (view) view.setState(state)
    else if (hostRef.current) viewRef.current = new EditorView({ state, parent: hostRef.current })
    setHasSelection(false)
    onSearchDocumentChanged.current?.()
  }, [readDocument, filePath, revision, extensions, configuration, layout])

  useLayoutEffect(() => () => {
    window.clearTimeout(searchTimerRef.current)
    viewRef.current?.destroy()
    viewRef.current = null
  }, [])

  useLayoutEffect(() => {
    const view = viewRef.current
    if (view && layout.get(view.state) !== configuration) {
      view.dispatch({ effects: layout.reconfigure(configuration) })
    }
  }, [configuration, layout])

  useEffect(() => {
    if (!searchQuery) {
      window.clearTimeout(searchTimerRef.current)
      setMatchState({ query: null, matches: [], capped: false })
      matchesRef.current = []
      onMatchStateChangeRef.current({ count: 0, capped: false, activeIdx: 0, regexInvalid: false })
      return
    }
    if (!searchQuery.valid) {
      window.clearTimeout(searchTimerRef.current)
      setMatchState({ query: searchQuery, matches: [], capped: false })
      matchesRef.current = []
      onMatchStateChangeRef.current({ count: 0, capped: false, activeIdx: 0, regexInvalid: true })
      return
    }
    const refreshMatches = () => {
      const view = viewRef.current
      if (!view) return
      const { matches: nextMatches, capped } = collectMatches(view.state, searchQuery, MAX_TRACKED_MATCHES)
      const nextActiveIdx = nextMatches.length === 0 ? 0 : Math.min(Math.max(0, activeMatchIdxRef.current), nextMatches.length - 1)
      matchesRef.current = nextMatches
      activeMatchIdxRef.current = nextActiveIdx
      setMatchState({ query: searchQuery, matches: nextMatches, capped })
      onMatchStateChangeRef.current({ count: nextMatches.length, capped, activeIdx: nextActiveIdx, regexInvalid: false })
    }
    const scheduleSearch = () => {
      window.clearTimeout(searchTimerRef.current)
      searchTimerRef.current = window.setTimeout(refreshMatches, 100)
    }
    onSearchDocumentChanged.current = scheduleSearch
    scheduleSearch()
    return () => {
      window.clearTimeout(searchTimerRef.current)
      onSearchDocumentChanged.current = null
    }
  }, [searchQuery, revision])

  useLayoutEffect(() => {
    viewRef.current?.dispatch({ effects: search.reconfigure(searchHighlighting(searchQuery, activeMatch)) })
  }, [searchQuery, search, activeMatch, revision])

  useLayoutEffect(() => {
    const view = viewRef.current
    if (!view || !activeMatch || activeMatch.from > view.state.doc.length) return
    if (lastScrolledNonceRef.current === findScrollNonce) return
    lastScrolledNonceRef.current = findScrollNonce
    view.dispatch({ effects: EditorView.scrollIntoView(activeMatch.from, { y: 'center' }) })
  }, [activeMatch, findScrollNonce])

  useLayoutEffect(() => {
    const view = viewRef.current
    if (!view || jump?.path !== filePath) return
    const doc = view.state.doc
    const start = doc.line(Math.min(Math.max(1, jump.line), doc.lines))
    const end = doc.line(Math.min(Math.max(start.number, jump.endLine ?? start.number), doc.lines))
    const hasColumn =
      jump.column !== undefined && jump.column >= 1 && jump.length !== undefined && jump.length > 0
    const anchor = hasColumn ? Math.min(start.from + jump.column! - 1, start.to) : start.from
    const head = hasColumn ? Math.min(anchor + jump.length!, start.to) : end.to
    view.dispatch({
      selection: { anchor, head },
      effects: EditorView.scrollIntoView(anchor, { y: 'center' })
    })
    view.focus()
  }, [filePath, jump])

  const attachSelection = () => {
    const view = viewRef.current
    if (!view) return
    const { from, to, empty } = view.state.selection.main
    if (empty) {
      attachAssistantContext({ kind: 'file', path: filePath })
      return
    }
    const { doc } = view.state
    attachAssistantContext({
      kind: 'file', path: filePath, startLine: doc.lineAt(from).number, endLine: doc.lineAt(to - 1).number
    }, doc.sliceString(from, to))
  }

  useLayoutEffect(() => {
    attachTriggerRef.current = attachSelection
    return () => { attachTriggerRef.current = null }
  }, [attachTriggerRef, filePath])

  useLayoutEffect(() => {
    editorHandleRef.current = {
      focus: () => {
        viewRef.current?.focus()
      },
      getSelectedSingleLineText: () => {
        const view = viewRef.current
        if (!view) return null
        const { from, to, empty } = view.state.selection.main
        if (empty || to - from > 200) return null
        const selected = view.state.doc.sliceString(from, to)
        if (selected.includes('\n') || selected.includes('\r')) return null
        return selected
      },
      replaceCurrent: (replacement: string) => {
        const view = viewRef.current
        const sq = searchQueryRef.current
        if (!view || view.state.readOnly || !findOpenRef.current || !sq || !sq.valid) return 0
        const currentMatches = matchesRef.current
        if (currentMatches.length === 0) return 0
        const idx = Math.min(Math.max(0, activeMatchIdxRef.current), currentMatches.length - 1)
        const target = currentMatches[idx]
        if (!target || target.from < 0 || target.to > view.state.doc.length) return 0
        const match = execMatchAt(view.state, sq, target.from, target.to)
        const insertText = resolveReplacement(replacement, sq.regexp, match)
        window.clearTimeout(searchTimerRef.current)
        suppressScheduledSearchRef.current = true
        try {
          view.dispatch({
            changes: { from: target.from, to: target.to, insert: insertText },
            userEvent: 'input.replace'
          })
        } finally {
          suppressScheduledSearchRef.current = false
        }
        const { matches: nextMatches, capped } = collectMatches(view.state, sq, MAX_TRACKED_MATCHES)
        const afterPos = target.from + insertText.length
        let nextIdx = 0
        if (nextMatches.length > 0) {
          const found = nextMatches.findIndex((m) => m.from >= afterPos)
          nextIdx = found >= 0 ? found : 0
        }
        const nextActive = nextMatches[nextIdx]
        matchesRef.current = nextMatches
        activeMatchIdxRef.current = nextIdx
        setMatchState({ query: sq, matches: nextMatches, capped })
        onMatchStateChangeRef.current({ count: nextMatches.length, capped, activeIdx: nextIdx, regexInvalid: false })
        if (nextActive) {
          view.dispatch({
            effects: [
              search.reconfigure(searchHighlighting(sq, nextActive)),
              EditorView.scrollIntoView(nextActive.from, { y: 'center' })
            ]
          })
        } else {
          view.dispatch({ effects: search.reconfigure(searchHighlighting(sq, undefined)) })
        }
        return 1
      },
      replaceAll: (replacement: string) => {
        const view = viewRef.current
        const sq = searchQueryRef.current
        if (!view || view.state.readOnly || !findOpenRef.current || !sq || !sq.valid) return 0
        const changes: Array<{ from: number; to: number; insert: string }> = []
        const cursor = sq.getCursor(view.state)
        let prevFrom = -1
        let prevTo = -1
        for (;;) {
          const step = cursor.next()
          if (step.done) break
          const { from, to } = step.value
          if (from === prevFrom && to === prevTo) break
          prevFrom = from
          prevTo = to
          const match = sq.regexp
            ? (hasRegExpMatch(step.value) ? step.value.match : execMatchAt(view.state, sq, from, to))
            : null
          const insert = resolveReplacement(replacement, sq.regexp, match)
          changes.push({ from, to, insert })
        }
        if (changes.length === 0) return 0
        window.clearTimeout(searchTimerRef.current)
        suppressScheduledSearchRef.current = true
        try {
          view.dispatch({ changes, userEvent: 'input.replace' })
        } finally {
          suppressScheduledSearchRef.current = false
        }
        const { matches: nextMatches, capped } = collectMatches(view.state, sq, MAX_TRACKED_MATCHES)
        matchesRef.current = nextMatches
        activeMatchIdxRef.current = 0
        setMatchState({ query: sq, matches: nextMatches, capped })
        onMatchStateChangeRef.current({ count: nextMatches.length, capped, activeIdx: 0, regexInvalid: false })
        view.dispatch({ effects: search.reconfigure(searchHighlighting(sq, nextMatches[0])) })
        return changes.length
      }
    }
    return () => {
      editorHandleRef.current = null
    }
  }, [editorHandleRef, search])

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild disabled={!assistantAvailable || !hasSelection}>
        <div className="file-code-editor code-diff-text relative isolate min-h-0 min-w-0 flex-1 overflow-hidden">
          <div ref={hostRef} className="absolute inset-0" />
        </div>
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
  )
})
