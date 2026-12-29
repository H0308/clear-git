import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as ContextMenu from '@radix-ui/react-context-menu'
import { defaultKeymap, history, historyKeymap, indentMore, indentWithTab, insertNewlineKeepIndent } from '@codemirror/commands'
import { indentUnit } from '@codemirror/language'
import { SearchCursor } from '@codemirror/search'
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
const activeSearchLine = Decoration.line({ class: 'file-editor-active-match' })
const lowerCase = (text: string) => text.toLowerCase()

function searchHighlighting(query: string, caseSensitive: boolean, activeMatch?: number): Extension {
  if (!query) return []
  return viewportDecorations((view) => {
    const doc = view.state.doc
    const marks: Range<Decoration>[] = []
    const normalize = caseSensitive ? undefined : lowerCase
    for (const { from, to } of view.visibleRanges) {
      const cursor = new SearchCursor(doc, query, Math.max(0, from - query.length + 1), Math.min(doc.length, to + query.length - 1), normalize)
      while (!cursor.next().done) {
        const match = cursor.value
        const start = Math.max(from, match.from)
        const end = Math.min(to, match.to)
        if (start < end) marks.push(searchMark.range(start, end))
      }
    }
    if (activeMatch !== undefined && activeMatch <= doc.length) {
      const line = doc.lineAt(activeMatch)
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
  '.file-editor-search-match': { backgroundColor: 'var(--status-modified-bg)' },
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
  findQuery: string
  findCaseSensitive: boolean
  activeMatchIdx: number
  filePath: string
  jump?: { path: string; line: number; endLine?: number }
  attachTriggerRef: React.MutableRefObject<(() => void) | null>
  onChange: (doc: Text) => void
  onMatchesChange: (count: number) => void
}

export const InlineCodeEditor = React.memo(function InlineCodeEditor(props: InlineCodeEditorProps) {
  const { readDocument, revision, language, wordWrap, tabSize, readOnly = false, findOpen, findQuery, findCaseSensitive,
    activeMatchIdx, filePath, jump, attachTriggerRef, onMatchesChange } = props
  const { t } = useI18n()
  const assistantAvailable = useAssistantAvailable()
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(props.onChange)
  const onSearchDocumentChanged = useRef<(() => void) | null>(null)
  const [hasSelection, setHasSelection] = useState(false)
  const [layout] = useState(() => new Compartment())
  const [search] = useState(() => new Compartment())
  const query = useMemo(() => ({ text: findOpen ? findQuery.trim() : '', caseSensitive: findCaseSensitive }),
    [findOpen, findQuery, findCaseSensitive])
  const [matches, setMatches] = useState<{ query: typeof query; positions: number[] }>()
  const positions = matches?.query === query ? matches.positions : undefined
  const activeMatch = positions?.[Math.min(activeMatchIdx, positions.length - 1)]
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
        onSearchDocumentChanged.current?.()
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
    onMatchesChange(0)
    if (!query.text) {
      setMatches(undefined)
      return
    }
    let timer: number | undefined
    const refreshMatches = () => {
      const doc = viewRef.current?.state.doc
      if (!doc) return
      const positions: number[] = []
      const cursor = new SearchCursor(doc, query.text, 0, doc.length, query.caseSensitive ? undefined : lowerCase)
      let lineEnd = -1
      while (!cursor.next().done) {
        const position = cursor.value.from
        if (position <= lineEnd) continue
        lineEnd = doc.lineAt(position).to
        positions.push(position)
      }
      setMatches({ query, positions })
      onMatchesChange(positions.length)
    }
    const scheduleSearch = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(refreshMatches, 100)
    }
    onSearchDocumentChanged.current = scheduleSearch
    scheduleSearch()
    return () => {
      window.clearTimeout(timer)
      onSearchDocumentChanged.current = null
    }
  }, [query, onMatchesChange])

  useLayoutEffect(() => {
    viewRef.current?.dispatch({ effects: search.reconfigure(searchHighlighting(query.text, query.caseSensitive, activeMatch)) })
  }, [query, search, activeMatch, revision])

  useLayoutEffect(() => {
    const view = viewRef.current
    if (!view || activeMatch === undefined || activeMatch > view.state.doc.length) return
    view.dispatch({ effects: EditorView.scrollIntoView(activeMatch, { y: 'center' }) })
  }, [activeMatch, query])

  useLayoutEffect(() => {
    const view = viewRef.current
    if (!view || jump?.path !== filePath) return
    const doc = view.state.doc
    const start = doc.line(Math.min(Math.max(1, jump.line), doc.lines))
    const end = doc.line(Math.min(Math.max(start.number, jump.endLine ?? start.number), doc.lines))
    view.dispatch({
      selection: { anchor: start.from, head: end.to },
      effects: EditorView.scrollIntoView(start.from, { y: 'center' })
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
