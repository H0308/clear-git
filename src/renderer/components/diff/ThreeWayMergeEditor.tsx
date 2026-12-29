import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentMore,
  indentWithTab,
  insertNewlineKeepIndent,
  invertedEffects
} from '@codemirror/commands'
import { indentUnit } from '@codemirror/language'
import {
  Compartment,
  EditorState,
  StateEffect,
  StateField,
  Text,
  type Extension,
  type Range
} from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  drawSelection,
  EditorView,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  ViewPlugin,
  type ViewUpdate
} from '@codemirror/view'
import hljs from 'highlight.js'
import {
  AlertTriangle,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  CircleHelp,
  Columns2,
  ExternalLink,
  FileWarning,
  Layers,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  Trash2,
  WrapText
} from 'lucide-react'
import type { ConflictFileContext, ConflictResolutionStrategy } from '@shared/git-types'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { Button, StatusBadge } from '@renderer/components/ui/primitives'
import { DialogCloseButton } from '@renderer/components/modals/DialogCloseButton'
import { OpenWorkingFileButton } from '@renderer/components/files/OpenWorkingFileButton'
import { getUnsavedWarningForGitAction } from '@renderer/utils/unsavedGuard'
import { cn, formatBytes } from '@renderer/utils/cn'
import {
  buildThreeWayMergeModel,
  countRemainingConflictMarkers,
  resolveLinesForChoice,
  serializeDocForDisk,
  type ConflictChoice,
  type MergeRegion,
  type ThreeWayMergeModel,
  type TrackedConflictRange
} from '@renderer/utils/threeWayMerge'

interface ThreeWayMergeEditorProps {
  repoPath: string
  filePath: string
  onSwitchToDiff: () => void
}

const HIGHLIGHT_CACHE_LIMIT = 2000
const HIGHLIGHT_MAX_LEN = 600
const lineHighlightCache = new Map<string, string>()

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function highlightLineHtml(text: string, language: string): string {
  if (!text) return ' '
  if (language === 'plaintext' || text.length > HIGHLIGHT_MAX_LEN || !hljs.getLanguage(language)) {
    return escapeHtml(text)
  }
  const cacheKey = `${language}\0${text}`
  const cached = lineHighlightCache.get(cacheKey)
  if (cached !== undefined) return cached
  let html: string
  try {
    html = hljs.highlight(text, { language, ignoreIllegals: true }).value
  } catch {
    html = escapeHtml(text)
  }
  if (lineHighlightCache.size >= HIGHLIGHT_CACHE_LIMIT) {
    lineHighlightCache.clear()
  }
  lineHighlightCache.set(cacheKey, html)
  return html
}

// ---------- CodeMirror 6 Result Editor Extensions ----------

function viewportSyntaxHighlighting(language: string): Extension {
  if (language === 'plaintext' || !hljs.getLanguage(language)) return []
  const cache = new Map<string, Range<Decoration>[]>()
  const template = document.createElement('template')

  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet

      constructor(view: EditorView) {
        this.decorations = this.build(view)
      }

      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = this.build(update.view)
        }
      }

      private build(view: EditorView): DecorationSet {
        const marks: Range<Decoration>[] = []
        const doc = view.state.doc
        let lastLine = 0
        for (const { from, to } of view.visibleRanges) {
          const start = Math.max(lastLine + 1, doc.lineAt(from).number)
          lastLine = doc.lineAt(to).number
          for (let number = start; number <= lastLine; number += 1) {
            const line = doc.line(number)
            if (!line.length || line.length > HIGHLIGHT_MAX_LEN) continue
            let tokens = cache.get(line.text)
            if (!tokens) {
              const lineTokens: Range<Decoration>[] = []
              if (cache.size >= 1000) cache.clear()
              cache.set(line.text, lineTokens)
              tokens = lineTokens
              try {
                template.innerHTML = hljs.highlight(line.text, {
                  language,
                  ignoreIllegals: true
                }).value
              } catch {
                continue
              }
              let offset = 0
              const visit = (node: Node) => {
                const startOffset = offset
                if (node.nodeType === Node.TEXT_NODE) {
                  offset += node.textContent?.length ?? 0
                  return
                }
                node.childNodes.forEach(visit)
                if (node instanceof HTMLSpanElement && node.className && offset > startOffset) {
                  lineTokens.push(
                    Decoration.mark({ class: node.className }).range(startOffset, offset)
                  )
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
      }
    },
    { decorations: (plugin) => plugin.decorations }
  )
}

interface TrackedStateTransition {
  prev: TrackedConflictRange[]
  next: TrackedConflictRange[]
}

const setTrackedConflictsEffect = StateEffect.define<TrackedStateTransition>()
const setActiveConflictEffect = StateEffect.define<string | null>()

const trackedConflictsInverted = invertedEffects.of((tr) => {
  const inverted: StateEffect<unknown>[] = []
  for (const effect of tr.effects) {
    if (effect.is(setTrackedConflictsEffect)) {
      inverted.push(
        setTrackedConflictsEffect.of({
          prev: effect.value.next,
          next: effect.value.prev
        })
      )
    }
  }
  return inverted
})

function mapTrackedOnUserEdit(
  entries: TrackedConflictRange[],
  tr: { changes: { mapPos: (pos: number, assoc?: number) => number; touchesRange: (from: number, to?: number) => boolean | 'cover' } }
): TrackedConflictRange[] {
  return entries.map((entry) => {
    if (entry.from < 0) return entry
    const touched = Boolean(tr.changes.touchesRange(entry.from, entry.to))
    if (entry.empty) {
      const pos = tr.changes.mapPos(entry.from, entry.atDocEnd ? -1 : 1)
      if (!touched) {
        return { ...entry, from: pos, to: pos }
      }
      const endPos = tr.changes.mapPos(entry.to, 1)
      if (endPos > pos) {
        return { ...entry, from: pos, to: endPos, empty: false, atDocEnd: false, choice: 'manual' }
      }
      return { ...entry, from: pos, to: pos, choice: 'manual' }
    }

    const mappedFrom = tr.changes.mapPos(entry.from, 1)
    const mappedTo = tr.changes.mapPos(entry.to, -1)
    if (mappedTo < mappedFrom) {
      return {
        ...entry,
        from: mappedFrom,
        to: mappedFrom,
        empty: true,
        atDocEnd: false,
        choice: touched ? 'manual' : entry.choice
      }
    }
    return {
      ...entry,
      from: mappedFrom,
      to: mappedTo,
      choice: touched ? 'manual' : entry.choice
    }
  })
}

const activeConflictField = StateField.define<string | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setActiveConflictEffect)) return effect.value
    }
    return value
  }
})

function createTrackedConflictsField(initial: TrackedConflictRange[]) {
  return StateField.define<TrackedConflictRange[]>({
    create: () => initial,
    update(value, tr) {
      for (const effect of tr.effects) {
        if (effect.is(setTrackedConflictsEffect)) {
          return effect.value.next
        }
      }
      if (!tr.docChanged) return value
      return mapTrackedOnUserEdit(value, tr)
    }
  })
}

const CONFLICT_LINE_DECOS: Record<ConflictChoice, Decoration> = {
  unresolved: Decoration.line({ class: 'merge-result-line-unresolved' }),
  ours: Decoration.line({ class: 'merge-result-line-ours' }),
  theirs: Decoration.line({ class: 'merge-result-line-theirs' }),
  'both-ours-first': Decoration.line({ class: 'merge-result-line-both' }),
  'both-theirs-first': Decoration.line({ class: 'merge-result-line-both' }),
  manual: Decoration.line({ class: 'merge-result-line-manual' })
}
const ACTIVE_CONFLICT_LINE_DECO = Decoration.line({ class: 'merge-result-line-active' })
const RAW_MARKER_LINE_DECO = Decoration.line({ class: 'merge-result-line-marker' })

function conflictLineDecorations(
  trackedField: StateField<TrackedConflictRange[]>
): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet

      constructor(view: EditorView) {
        this.decorations = this.build(view)
      }

      update(update: ViewUpdate) {
        if (
          update.docChanged ||
          update.viewportChanged ||
          update.state.field(trackedField) !== update.startState.field(trackedField) ||
          update.state.field(activeConflictField) !== update.startState.field(activeConflictField)
        ) {
          this.decorations = this.build(update.view)
        }
      }

      private build(view: EditorView): DecorationSet {
        const doc = view.state.doc
        const tracked = view.state.field(trackedField)
        const activeId = view.state.field(activeConflictField)
        const decos: Range<Decoration>[] = []

        for (const entry of tracked) {
          if (entry.from < 0 || entry.empty || entry.from > doc.length) continue
          const clampedFrom = Math.min(entry.from, doc.length)
          const clampedTo = Math.min(Math.max(entry.to, clampedFrom), doc.length)
          const startLine = doc.lineAt(clampedFrom).number
          const endLine = doc.lineAt(clampedTo).number
          const deco = CONFLICT_LINE_DECOS[entry.choice]
          for (let lineNo = startLine; lineNo <= endLine; lineNo += 1) {
            const lineFrom = doc.line(lineNo).from
            decos.push(deco.range(lineFrom))
            if (entry.conflictId === activeId) {
              decos.push(ACTIVE_CONFLICT_LINE_DECO.range(lineFrom))
            }
          }
        }

        // Always highlight any raw conflict marker lines visible in the viewport
        let lastLine = 0
        for (const { from, to } of view.visibleRanges) {
          const start = Math.max(lastLine + 1, doc.lineAt(from).number)
          lastLine = doc.lineAt(to).number
          for (let lineNo = start; lineNo <= lastLine; lineNo += 1) {
            const line = doc.line(lineNo)
            if (/^(?:<{7}|={7}|\|{7}|>{7})(?:\s|$)/.test(line.text)) {
              decos.push(RAW_MARKER_LINE_DECO.range(line.from))
            }
          }
        }

        return Decoration.set(decos, true)
      }
    },
    { decorations: (plugin) => plugin.decorations }
  )
}

const resultEditorTheme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--bg-app)', color: 'var(--fg-primary)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.65' },
  '.cm-content': { padding: '8px 0', caretColor: 'var(--fg-primary)', userSelect: 'text' },
  '.cm-line': { padding: '0 20px 0 12px' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 10px 0 8px', fontSize: '0.85em' },
  '.cm-gutters': {
    backgroundColor: 'var(--bg-app)',
    borderRight: '1px solid var(--border-subtle)',
    color: 'var(--fg-subtle)'
  },
  '.cm-activeLineGutter': { color: 'var(--accent)', backgroundColor: 'var(--accent-soft)' },
  '.cm-cursor': { borderLeftColor: 'var(--fg-primary)' },
  '& .cm-selectionLayer .cm-selectionBackground': { backgroundColor: 'var(--accent-soft)' }
})

/**
 * Computes the CodeMirror change spec and updated tracked ranges when replacing one conflict block.
 */
function computeConflictReplacement(
  doc: EditorState['doc'],
  entries: TrackedConflictRange[],
  conflictId: string,
  newLines: string[],
  nextChoice: ConflictChoice
): { change: { from: number; to: number; insert: string }; nextEntries: TrackedConflictRange[] } | null {
  const targetIdx = entries.findIndex((e) => e.conflictId === conflictId)
  if (targetIdx === -1) return null
  const target = entries[targetIdx]
  if (target.from < 0 || target.from > doc.length) return null

  const newText = newLines.join('\n')
  let changeFrom: number
  let changeTo: number
  let insert: string
  let newEntryFrom: number
  let newEntryTo: number
  let newEmpty = false
  let newAtDocEnd = false

  if (target.empty) {
    if (newLines.length === 0) {
      return {
        change: { from: target.from, to: target.from, insert: '' },
        nextEntries: entries.map((e, i) => (i === targetIdx ? { ...e, choice: nextChoice } : e))
      }
    }
    changeFrom = target.from
    changeTo = target.from
    if (doc.length === 0) {
      insert = newText
      newEntryFrom = 0
      newEntryTo = newText.length
    } else if (target.atDocEnd) {
      insert = `\n${newText}`
      newEntryFrom = target.from + 1
      newEntryTo = newEntryFrom + newText.length
    } else {
      insert = `${newText}\n`
      newEntryFrom = target.from
      newEntryTo = target.from + newText.length
    }
  } else if (newLines.length === 0) {
    const startLine = doc.lineAt(Math.min(target.from, doc.length))
    const endLine = doc.lineAt(Math.min(Math.max(target.to, target.from), doc.length))
    if (endLine.to < doc.length) {
      // Remove block plus its trailing newline
      changeFrom = startLine.from
      changeTo = endLine.to + 1
      insert = ''
      newEntryFrom = startLine.from
      newEntryTo = startLine.from
      newEmpty = true
      newAtDocEnd = false
    } else if (startLine.from > 0) {
      // Block sits at the end of document; remove preceding newline + block
      changeFrom = startLine.from - 1
      changeTo = endLine.to
      insert = ''
      newEntryFrom = startLine.from - 1
      newEntryTo = startLine.from - 1
      newEmpty = true
      newAtDocEnd = true
    } else {
      // Entire document was this single conflict block
      changeFrom = 0
      changeTo = doc.length
      insert = ''
      newEntryFrom = 0
      newEntryTo = 0
      newEmpty = true
      newAtDocEnd = true
    }
  } else {
    changeFrom = target.from
    changeTo = Math.min(Math.max(target.to, target.from), doc.length)
    insert = newText
    newEntryFrom = changeFrom
    newEntryTo = changeFrom + newText.length
  }

  const delta = insert.length - (changeTo - changeFrom)
  const nextEntries = entries.map((entry, idx) => {
    if (idx === targetIdx) {
      return {
        conflictId: entry.conflictId,
        from: newEntryFrom,
        to: newEntryTo,
        empty: newEmpty,
        atDocEnd: newAtDocEnd,
        choice: nextChoice
      }
    }
    if (entry.from < 0) return entry
    if (entry.from >= changeTo) {
      return {
        ...entry,
        from: entry.from + delta,
        to: entry.to + delta
      }
    }
    return entry
  })

  return {
    change: { from: changeFrom, to: changeTo, insert },
    nextEntries
  }
}

// ---------- Isolated Bottom Result Editor ----------

interface MergeResultEditorHandle {
  getText: () => string
  markSaved: () => void
  applyChoice: (conflictId: string, newLines: string[], choice: ConflictChoice) => boolean
  applyBatchChoices: (
    updates: Array<{ conflictId: string; newLines: string[]; choice: ConflictChoice }>
  ) => void
  scrollToConflict: (conflictId: string) => void
  resetDocument: (docText: string, tracked: TrackedConflictRange[]) => void
}

interface MergeResultEditorProps {
  editorRef: React.MutableRefObject<MergeResultEditorHandle | null>
  initialDocText: string
  initialTracked: TrackedConflictRange[]
  revision: number
  language: string
  wordWrap: boolean
  tabSize: number
  activeConflictId: string | null
  onStateChange: (snapshot: {
    tracked: TrackedConflictRange[]
    lineCount: number
    dirty: boolean
    remainingMarkers: number
  }) => void
  onSaveShortcut: () => void
}

const MergeResultEditor = React.memo(function MergeResultEditor({
  editorRef,
  initialDocText,
  initialTracked,
  revision,
  language,
  wordWrap,
  tabSize,
  activeConflictId,
  onStateChange,
  onSaveShortcut
}: MergeResultEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const trackedFieldRef = useRef<StateField<TrackedConflictRange[]> | null>(null)
  const savedDocTextRef = useRef(initialDocText)
  const onStateChangeRef = useRef(onStateChange)
  const onSaveShortcutRef = useRef(onSaveShortcut)
  const [layout] = useState(() => new Compartment())

  useLayoutEffect(() => {
    onStateChangeRef.current = onStateChange
    onSaveShortcutRef.current = onSaveShortcut
  }, [onStateChange, onSaveShortcut])

  const layoutConfig = useMemo(
    () => [
      EditorState.tabSize.of(tabSize),
      indentUnit.of(' '.repeat(tabSize)),
      wordWrap ? EditorView.lineWrapping : []
    ],
    [tabSize, wordWrap]
  )
  const layoutConfigRef = useRef(layoutConfig)
  layoutConfigRef.current = layoutConfig

  const mountState = useCallback(
    (docText: string, tracked: TrackedConflictRange[], markSaved: boolean) => {
      const trackedField = createTrackedConflictsField(tracked)
      trackedFieldRef.current = trackedField
      if (markSaved) savedDocTextRef.current = docText

      const extensions: Extension[] = [
        history(),
        trackedConflictsInverted,
        activeConflictField,
        trackedField,
        lineNumbers(),
        highlightActiveLineGutter(),
        drawSelection(),
        resultEditorTheme,
        viewportSyntaxHighlighting(language),
        conflictLineDecorations(trackedField),
        layout.of(layoutConfigRef.current),
        keymap.of([
          {
            key: 'Mod-s',
            run: () => {
              onSaveShortcutRef.current()
              return true
            }
          },
          {
            ...indentWithTab,
            run: (view) => {
              const { state } = view
              if (state.selection.ranges.some((r) => !r.empty)) return indentMore(view)
              view.dispatch(state.replaceSelection(state.facet(indentUnit)), {
                scrollIntoView: true,
                userEvent: 'input.indent'
              })
              return true
            }
          },
          { key: 'Enter', run: insertNewlineKeepIndent },
          ...defaultKeymap,
          ...historyKeymap
        ]),
        EditorView.updateListener.of((update) => {
          const prevTracked = update.startState.field(trackedField)
          const nextTracked = update.state.field(trackedField)
          if (update.docChanged || prevTracked !== nextTracked) {
            const text = update.state.doc.toString()
            onStateChangeRef.current({
              tracked: nextTracked,
              lineCount: update.state.doc.lines,
              dirty: text !== savedDocTextRef.current,
              remainingMarkers: countRemainingConflictMarkers(text)
            })
          }
        })
      ]

      const state = EditorState.create({ doc: docText, extensions })
      if (viewRef.current) {
        viewRef.current.setState(state)
      } else if (hostRef.current) {
        viewRef.current = new EditorView({ state, parent: hostRef.current })
      }
      onStateChangeRef.current({
        tracked,
        lineCount: state.doc.lines,
        dirty: docText !== savedDocTextRef.current,
        remainingMarkers: countRemainingConflictMarkers(docText)
      })
    },
    [language, layout]
  )

  useLayoutEffect(() => {
    mountState(initialDocText, initialTracked, true)
  }, [initialDocText, initialTracked, revision, mountState])

  useLayoutEffect(
    () => () => {
      viewRef.current?.destroy()
      viewRef.current = null
    },
    []
  )

  useLayoutEffect(() => {
    const view = viewRef.current
    if (view && layout.get(view.state) !== layoutConfig) {
      view.dispatch({ effects: layout.reconfigure(layoutConfig) })
    }
  }, [layout, layoutConfig])

  useLayoutEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({ effects: setActiveConflictEffect.of(activeConflictId) })
  }, [activeConflictId, revision])

  useLayoutEffect(() => {
    editorRef.current = {
      getText: () => viewRef.current?.state.doc.toString() ?? '',
      markSaved: () => {
        const text = viewRef.current?.state.doc.toString() ?? ''
        savedDocTextRef.current = text
      },
      applyChoice: (conflictId, newLines, choice) => {
        const view = viewRef.current
        const field = trackedFieldRef.current
        if (!view || !field) return false
        const prev = view.state.field(field)
        const res = computeConflictReplacement(view.state.doc, prev, conflictId, newLines, choice)
        if (!res) return false
        view.dispatch({
          changes: res.change,
          effects: setTrackedConflictsEffect.of({ prev, next: res.nextEntries }),
          scrollIntoView: false
        })
        return true
      },
      applyBatchChoices: (updates) => {
        const view = viewRef.current
        const field = trackedFieldRef.current
        if (!view || !field || updates.length === 0) return
        // Apply from bottom-most conflict upward so earlier offsets stay invariant across steps,
        // or sequentially via view.dispatch; batching into one transaction keeps a single Ctrl+Z step.
        let workingDoc = view.state.doc
        const initialPrev = view.state.field(field)
        let currentTracked = initialPrev
        const ordered = [...updates].sort((a, b) => {
          const ea = initialPrev.find((item) => item.conflictId === a.conflictId)
          const eb = initialPrev.find((item) => item.conflictId === b.conflictId)
          return (eb?.from ?? -1) - (ea?.from ?? -1)
        })
        const changes: Array<{ from: number; to: number; insert: string }> = []
        for (const upd of ordered) {
          const res = computeConflictReplacement(
            workingDoc,
            currentTracked,
            upd.conflictId,
            upd.newLines,
            upd.choice
          )
          if (!res) continue
          changes.push(res.change)
          // Rebuild doc incrementally so subsequent upper offsets remain accurate
          workingDoc = workingDoc.replace(
            res.change.from,
            res.change.to,
            Text.of(res.change.insert.split('\n'))
          )
          currentTracked = res.nextEntries
        }
        if (changes.length === 0) return
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: workingDoc.toString() },
          effects: setTrackedConflictsEffect.of({ prev: initialPrev, next: currentTracked })
        })
      },
      scrollToConflict: (conflictId) => {
        const view = viewRef.current
        const field = trackedFieldRef.current
        if (!view || !field) return
        const entry = view.state.field(field).find((e) => e.conflictId === conflictId)
        if (!entry || entry.from < 0 || entry.from > view.state.doc.length) return
        view.dispatch({
          effects: EditorView.scrollIntoView(entry.from, { y: 'center' })
        })
      },
      resetDocument: (docText, tracked) => {
        mountState(docText, tracked, false)
      }
    }
    return () => {
      editorRef.current = null
    }
  }, [editorRef, mountState])

  return (
    <div className="file-code-editor code-diff-text relative isolate min-h-0 min-w-0 flex-1 overflow-hidden">
      <div ref={hostRef} className="absolute inset-0" />
    </div>
  )
})

// ---------- Read-Only Top Reference Pane (Ours / Base / Theirs) ----------

interface MergeSidePaneProps {
  side: 'ours' | 'theirs' | 'base'
  title: string
  refLabel?: string
  language: string
  wordWrap: boolean
  regions: MergeRegion[]
  trackedById: Map<string, TrackedConflictRange>
  activeConflictId: string | null
  registerConflictNode: (side: 'ours' | 'theirs' | 'base', conflictId: string, el: HTMLElement | null) => void
  onSelectConflict: (conflictIndex: number) => void
  onApplyChoice?: (conflictId: string, choice: Exclude<ConflictChoice, 'manual'>) => void
  onApplyAll?: () => void
  applyAllLabel?: string
  hasTrackedConflicts?: boolean
}

const MergeSidePane = React.memo(function MergeSidePane({
  side,
  title,
  refLabel,
  language,
  wordWrap,
  regions,
  trackedById,
  activeConflictId,
  registerConflictNode,
  onSelectConflict,
  onApplyChoice,
  onApplyAll,
  applyAllLabel,
  hasTrackedConflicts = false
}: MergeSidePaneProps) {
  const { t, fmt } = useI18n()

  const dotClass =
    side === 'ours'
      ? 'bg-status-added'
      : side === 'theirs'
        ? 'bg-status-renamed'
        : 'bg-status-modified'

  const headerTintClass =
    side === 'ours'
      ? 'text-status-added'
      : side === 'theirs'
        ? 'text-status-renamed'
        : 'text-status-modified'

  const choiceLabel = (choice: ConflictChoice): string => {
    switch (choice) {
      case 'ours':
        return t.merge.choiceOurs
      case 'theirs':
        return t.merge.choiceTheirs
      case 'both-ours-first':
      case 'both-theirs-first':
        return t.merge.choiceBoth
      case 'manual':
        return t.merge.choiceManual
      default:
        return t.merge.choiceUnresolved
    }
  }

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col bg-bg-app">
      {/* Sub-header */}
      <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-bg-sidebar px-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className={cn('h-2 w-2 shrink-0 rounded-full', dotClass)} />
          <span className={cn('truncate text-xs font-semibold', headerTintClass)}>{title}</span>
          {refLabel && (
            <span
              data-tooltip-truncated={refLabel}
              className="merge-ref-pill max-w-[140px] truncate rounded bg-bg-active px-1.5 py-0.5 font-mono text-[10px] text-fg-secondary"
            >
              {refLabel}
            </span>
          )}
        </div>
        {onApplyAll && applyAllLabel && hasTrackedConflicts && (
          <Button size="xs" variant="ghost" onClick={onApplyAll} title={applyAllLabel}>
            <Check className="h-3 w-3 shrink-0" />
            <span className="merge-side-btn-label">{applyAllLabel}</span>
          </Button>
        )}
      </div>

      {/* Scrollable syntax-highlighted content */}
      <div className="flex-1 min-h-0 overflow-auto code-diff-text">
        <div className="py-1">
          {regions.map((region) => {
            const lines =
              side === 'ours'
                ? region.oursLines
                : side === 'theirs'
                  ? region.theirsLines
                  : region.baseLines
            const range =
              side === 'ours'
                ? region.oursRange
                : side === 'theirs'
                  ? region.theirsRange
                  : region.baseRange

            if (region.kind === 'conflict') {
              const tracked = trackedById.get(region.id)
              const choice = tracked?.choice ?? 'unresolved'
              const isTracked = Boolean(tracked && tracked.from >= 0)
              const isActive = activeConflictId === region.id
              const isSideChosen =
                (side === 'ours' && choice === 'ours') ||
                (side === 'theirs' && choice === 'theirs')
              const isBothChosen =
                (side === 'ours' && choice === 'both-ours-first') ||
                (side === 'theirs' && choice === 'both-theirs-first')

              const blockLeftBorderClass = isActive
                ? 'border-l-accent'
                : choice === 'unresolved'
                  ? 'border-l-status-conflict'
                  : 'border-l-transparent'

              const blockBgClass =
                side === 'ours'
                  ? 'bg-status-addedBg'
                  : side === 'theirs'
                    ? 'bg-status-renamedBg'
                    : 'bg-status-modifiedBg'

              return (
                <div
                  key={region.id}
                  ref={(el) => registerConflictNode(side, region.id, el)}
                  onClick={() => onSelectConflict(region.conflictIndex)}
                  className={cn(
                    'my-1 border-t border-b border-t-border-subtle border-b-border-subtle border-l-2 transition-colors',
                    blockLeftBorderClass,
                    choice === 'unresolved' ? 'bg-status-conflictBg' : blockBgClass
                  )}
                >
                  {/* Conflict block mini-toolbar */}
                  <div className="flex flex-wrap items-center justify-between gap-1 border-b border-border-subtle bg-bg-surface px-2 py-1 font-sans text-[11px]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={cn(
                          'shrink-0 font-mono text-[10px] font-semibold',
                          isActive ? 'text-accent' : 'text-fg-primary'
                        )}
                      >
                        #{region.conflictIndex + 1}
                      </span>
                      <span
                        className={cn(
                          'truncate rounded px-1.5 py-0.5 text-[10px] font-medium',
                          choice === 'unresolved'
                            ? 'bg-status-conflictBg text-status-conflict'
                            : 'bg-status-addedBg text-status-added'
                        )}
                      >
                        {choiceLabel(choice)}
                      </span>
                    </div>

                    {side !== 'base' && onApplyChoice && isTracked && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            onSelectConflict(region.conflictIndex)
                            onApplyChoice(region.id, side === 'ours' ? 'ours' : 'theirs')
                          }}
                          className={cn(
                            'ui-press inline-flex h-5 items-center gap-1 rounded border px-1.5 text-[11px] font-medium transition-colors',
                            isSideChosen
                              ? 'border-accent bg-accent-solid text-accent-fg'
                              : side === 'ours'
                                ? 'border-border-default bg-bg-app text-status-added hover:bg-bg-hover'
                                : 'border-border-default bg-bg-app text-status-renamed hover:bg-bg-hover'
                          )}
                        >
                          <Check className="h-3 w-3 shrink-0" />
                          <span>
                            {lines.length === 0
                              ? t.merge.acceptEmpty
                              : side === 'ours'
                                ? t.merge.acceptCurrent
                                : t.merge.acceptIncoming}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            onSelectConflict(region.conflictIndex)
                            onApplyChoice(
                              region.id,
                              side === 'ours' ? 'both-ours-first' : 'both-theirs-first'
                            )
                          }}
                          title={
                            side === 'ours' ? t.merge.acceptBothOursFirst : t.merge.acceptBothTheirsFirst
                          }
                          className={cn(
                            'ui-press inline-flex h-5 items-center gap-1 rounded border px-1.5 text-[11px] font-medium transition-colors',
                            isBothChosen
                              ? 'border-accent bg-accent-solid text-accent-fg'
                              : 'border-border-default bg-bg-app text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                          )}
                        >
                          <span>{t.merge.acceptBoth}</span>
                        </button>
                        {choice !== 'unresolved' && (
                          <button
                            type="button"
                            title={t.merge.resetConflictBlock}
                            onClick={(e) => {
                              e.stopPropagation()
                              onSelectConflict(region.conflictIndex)
                              onApplyChoice(region.id, 'unresolved')
                            }}
                            className="ui-press inline-flex h-5 w-5 items-center justify-center rounded border border-border-default bg-bg-app text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
                          >
                            <RotateCcw className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {lines.length === 0 ? (
                    <div className="px-3 py-1.5 font-sans text-2xs italic text-fg-muted">
                      {fmt(t.merge.deletedOnSide, { side: title })}
                    </div>
                  ) : (
                    lines.map((line, idx) => (
                      <div key={idx} className="flex items-start leading-[1.6]">
                        <span className="w-11 shrink-0 select-none border-r border-border-subtle pr-2 text-right font-mono text-[11px] text-fg-subtle">
                          {range.startLine + idx}
                        </span>
                        <span
                          className={cn(
                            'flex-1 px-2.5 text-fg-primary selectable',
                            wordWrap ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'
                          )}
                          dangerouslySetInnerHTML={{ __html: highlightLineHtml(line, language) }}
                        />
                      </div>
                    ))
                  )}
                </div>
              )
            }

            // Non-conflict region: highlight if this side contributed an auto-merged edit
            const isAutoChange =
              (side === 'ours' && (region.kind === 'ours-only' || region.kind === 'both-same')) ||
              (side === 'theirs' &&
                (region.kind === 'theirs-only' || region.kind === 'both-same'))

            const rowBg = isAutoChange
              ? side === 'ours'
                ? 'bg-status-addedBg'
                : 'bg-status-renamedBg'
              : ''

            if (lines.length === 0) return null

            return (
              <div key={region.id} className={rowBg}>
                {lines.map((line, idx) => (
                  <div key={idx} className="flex items-start leading-[1.6]">
                    <span className="w-11 shrink-0 select-none border-r border-border-subtle pr-2 text-right font-mono text-[11px] text-fg-subtle">
                      {range.startLine + idx}
                    </span>
                    <span
                      className={cn(
                        'flex-1 px-2.5 text-fg-primary selectable',
                        wordWrap ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'
                      )}
                      dangerouslySetInnerHTML={{ __html: highlightLineHtml(line, language) }}
                    />
                  </div>
                ))}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
})

// ---------- Three-Way Merge Guide Dialog ----------

function MergeGuideDialog({
  open,
  onOpenChange
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()

  const steps = [
    { num: '1', title: t.merge.guideStep1Title, desc: t.merge.guideStep1Desc },
    { num: '2', title: t.merge.guideStep2Title, desc: t.merge.guideStep2Desc },
    { num: '3', title: t.merge.guideStep3Title, desc: t.merge.guideStep3Desc }
  ]

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/48 ui-overlay-anim" />
        <Dialog.Content className="ui-dialog-anim pointer-events-auto flex max-h-[85vh] w-[560px] max-w-[92vw] flex-col overflow-hidden rounded-xl border border-border-default bg-bg-elevated shadow-modal focus:outline-none">
          {/* Header */}
          <div className="glass-pane-tint flex shrink-0 items-start justify-between gap-3 border-b border-border-subtle bg-bg-sidebar px-5 py-3.5">
            <div className="flex min-w-0 items-start gap-2.5">
              <span className="flex h-[1lh] shrink-0 items-center text-sm text-accent">
                <CircleHelp className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <Dialog.Title className="text-sm font-semibold text-fg-primary">
                  {t.merge.guideTitle}
                </Dialog.Title>
                <Dialog.Description className="mt-0.5 text-2xs leading-relaxed text-fg-muted">
                  {t.merge.guideSubtitle}
                </Dialog.Description>
              </div>
            </div>
            <DialogCloseButton />
          </div>

          {/* Body */}
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
            {/* Section 1: 2-Up + Result visual diagram */}
            <div className="space-y-2">
              <div className="text-xs font-semibold text-fg-primary">
                {t.merge.guideLayoutTitle}
              </div>
              <div className="space-y-2 rounded-lg border border-border-subtle bg-bg-sidebar p-2.5">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="rounded-md border border-border-subtle bg-bg-app p-2.5">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-status-added">
                      <span className="h-2 w-2 shrink-0 rounded-full bg-status-added" />
                      <span className="truncate">{t.merge.oursTitle}</span>
                    </div>
                    <p className="mt-1 text-2xs leading-relaxed text-fg-muted">
                      {t.merge.guideOursDesc}
                    </p>
                  </div>
                  <div className="rounded-md border border-border-subtle bg-bg-app p-2.5">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-status-renamed">
                      <span className="h-2 w-2 shrink-0 rounded-full bg-status-renamed" />
                      <span className="truncate">{t.merge.theirsTitle}</span>
                    </div>
                    <p className="mt-1 text-2xs leading-relaxed text-fg-muted">
                      {t.merge.guideTheirsDesc}
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-2 rounded-md border border-dashed border-border-default bg-bg-surface px-2.5 py-1.5 text-2xs text-fg-secondary">
                  <span className="flex h-[1lh] shrink-0 items-center">
                    <span className="h-2 w-2 rounded-full bg-status-modified" />
                  </span>
                  <div className="min-w-0 leading-relaxed">
                    <span className="font-semibold text-status-modified">{t.merge.baseTitle}</span>
                    <span className="mx-1.5 text-fg-subtle">·</span>
                    <span className="text-fg-muted">{t.merge.guideBaseDesc}</span>
                  </div>
                </div>

                <div className="rounded-md border border-border-default bg-bg-app p-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-accent">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-accent" />
                    <span className="truncate">{t.merge.resultTitle}</span>
                  </div>
                  <p className="mt-1 text-2xs leading-relaxed text-fg-muted">
                    {t.merge.guideResultDesc}
                  </p>
                </div>
              </div>
            </div>

            {/* Section 2: Workflow steps */}
            <div className="space-y-2">
              <div className="text-xs font-semibold text-fg-primary">
                {t.merge.guideStepsTitle}
              </div>
              <div className="space-y-2">
                {steps.map((step) => (
                  <div
                    key={step.num}
                    className="flex items-start gap-2.5 rounded-lg border border-border-subtle bg-bg-sidebar px-3 py-2.5 text-xs"
                  >
                    <span className="flex h-[1lh] shrink-0 items-center">
                      <span className="flex h-4 w-4 items-center justify-center rounded-full bg-accent-soft font-mono text-[10px] font-semibold text-accent">
                        {step.num}
                      </span>
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-medium text-fg-primary">{step.title}</div>
                      <p className="text-2xs leading-relaxed text-fg-muted">{step.desc}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="flex shrink-0 justify-end border-t border-border-subtle bg-bg-sidebar px-5 py-3">
            <Button size="sm" variant="primary" onClick={() => onOpenChange(false)}>
              {t.merge.guideGotIt}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

// ---------- Main Three-Way Merge Editor Component ----------

export function ThreeWayMergeEditor({
  repoPath,
  filePath,
  onSwitchToDiff
}: ThreeWayMergeEditorProps) {
  const { t, fmt } = useI18n()
  const locale = useAppStore((s) => s.settings.locale)
  const wordWrap = useAppStore((s) => s.settings.wordWrap)
  const tabSize = useAppStore((s) => s.settings.tabSize)
  const toggleWordWrap = useAppStore((s) => s.toggleWordWrap)
  const refreshActiveRepo = useAppStore((s) => s.refreshActiveRepo)
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const openConfirm = useAppStore((s) => s.openConfirm)
  const setDirtyConflictFile = useAppStore((s) => s.setDirtyConflictFile)
  const notifyDiskOverwrite = useAppStore((s) => s.notifyDiskOverwrite)

  const [ctx, setCtx] = useState<ConflictFileContext | null>(null)
  const [loading, setLoading] = useState(true)
  const [showLoading, setShowLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  const [showBase, setShowBase] = useState(false)
  const [activeConflictIdx, setActiveConflictIdx] = useState(0)
  const [saving, setSaving] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [editorSnapshot, setEditorSnapshot] = useState<{
    tracked: TrackedConflictRange[]
    lineCount: number
    dirty: boolean
    remainingMarkers: number
  }>({
    tracked: [],
    lineCount: 0,
    dirty: false,
    remainingMarkers: 0
  })

  const loadSeqRef = useRef(0)
  const expectedMtimeMsRef = useRef<number | null>(null)
  const resultEditorRef = useRef<MergeResultEditorHandle | null>(null)
  const conflictNodesRef = useRef<Map<string, HTMLElement>>(new Map())

  const registerConflictNode = useCallback(
    (side: 'ours' | 'theirs' | 'base', conflictId: string, el: HTMLElement | null) => {
      const key = `${side}:${conflictId}`
      if (el) conflictNodesRef.current.set(key, el)
      else conflictNodesRef.current.delete(key)
    },
    []
  )

  const loadContext = useCallback(async () => {
    const seq = ++loadSeqRef.current
    setLoading(true)
    setLoadError(null)
    const res = await window.gitDesktop.getConflictContext(repoPath, filePath)
    if (seq !== loadSeqRef.current) return
    setLoading(false)
    if (res.ok && res.data) {
      expectedMtimeMsRef.current = res.data.workingMtimeMs
      setCtx(res.data)
      setActiveConflictIdx(0)
      setRevision((v) => v + 1)
    } else {
      setCtx(null)
      const errTitle = locale === 'zh-CN' ? res.error?.titleZh : res.error?.titleEn
      setLoadError(errTitle || res.error?.rawMessage || t.merge.loadFailed)
      handleGitResult(res)
    }
  }, [repoPath, filePath, locale, handleGitResult, t.merge.loadFailed])

  useEffect(() => {
    void loadContext()
  }, [loadContext])

  useEffect(() => {
    setDirtyConflictFile(repoPath, editorSnapshot.dirty ? filePath : null)
  }, [repoPath, filePath, editorSnapshot.dirty, setDirtyConflictFile])

  useEffect(() => {
    return () => {
      setDirtyConflictFile(repoPath, null)
    }
  }, [repoPath, setDirtyConflictFile])

  useEffect(() => {
    if (!loading) {
      setShowLoading(false)
      return
    }
    const timer = window.setTimeout(() => setShowLoading(true), 180)
    return () => window.clearTimeout(timer)
  }, [loading])

  const model: ThreeWayMergeModel | null = useMemo(() => {
    if (!ctx || ctx.kind !== 'content') return null
    return buildThreeWayMergeModel({
      baseContent: ctx.baseContent,
      oursContent: ctx.oursContent ?? '',
      theirsContent: ctx.theirsContent ?? '',
      workingContent: ctx.workingContent,
      oursLabel: ctx.oursLabel,
      theirsLabel: ctx.theirsLabel
    })
  }, [ctx])

  const trackedById = useMemo(() => {
    const map = new Map<string, TrackedConflictRange>()
    for (const item of editorSnapshot.tracked) {
      map.set(item.conflictId, item)
    }
    return map
  }, [editorSnapshot.tracked])

  const conflicts = model?.conflicts ?? []
  const activeConflict = conflicts[activeConflictIdx] ?? conflicts[0] ?? null
  const activeConflictId = activeConflict?.id ?? null

  const unresolvedCount = useMemo(() => {
    if (!model) return 0
    const unresolvedTracked = editorSnapshot.tracked.filter((e) => e.choice === 'unresolved').length
    return Math.max(unresolvedTracked, editorSnapshot.remainingMarkers)
  }, [model, editorSnapshot.tracked, editorSnapshot.remainingMarkers])

  const hasTrackedConflicts = useMemo(
    () => editorSnapshot.tracked.some((e) => e.from >= 0),
    [editorSnapshot.tracked]
  )

  const scrollToConflict = useCallback(
    (index: number) => {
      if (conflicts.length === 0) return
      const clamped = ((index % conflicts.length) + conflicts.length) % conflicts.length
      setActiveConflictIdx(clamped)
      const target = conflicts[clamped]
      if (!target) return
      for (const side of ['ours', 'theirs', 'base'] as const) {
        const el = conflictNodesRef.current.get(`${side}:${target.id}`)
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }
      resultEditorRef.current?.scrollToConflict(target.id)
    },
    [conflicts]
  )

  const handleApplyChoice = useCallback(
    (conflictId: string, choice: Exclude<ConflictChoice, 'manual'>) => {
      if (!model || !ctx) return
      const region = model.conflicts.find((c) => c.id === conflictId)
      if (!region) return
      const lines = resolveLinesForChoice(region, choice, ctx.oursLabel, ctx.theirsLabel)
      resultEditorRef.current?.applyChoice(conflictId, lines, choice)
    },
    [model, ctx]
  )

  const handleApplyAll = useCallback(
    (choice: 'ours' | 'theirs') => {
      if (!model || !ctx) return
      const updates = model.conflicts
        .filter((c) => {
          const tracked = trackedById.get(c.id)
          return tracked && tracked.from >= 0
        })
        .map((c) => ({
          conflictId: c.id,
          newLines: resolveLinesForChoice(c, choice, ctx.oursLabel, ctx.theirsLabel),
          choice
        }))
      resultEditorRef.current?.applyBatchChoices(updates)
    },
    [model, ctx, trackedById]
  )

  const handleResetToCanonical = useCallback(() => {
    if (!model) return
    const run = () => {
      resultEditorRef.current?.resetDocument(model.canonicalDocText, model.canonicalTracked)
    }
    if (editorSnapshot.dirty || model.loadedFromWorkingTree) {
      openConfirm({
        title: t.merge.resetTitle,
        description: t.merge.resetDesc,
        danger: true,
        onConfirm: run
      })
      return
    }
    run()
  }, [model, editorSnapshot.dirty, openConfirm, t.merge.resetTitle, t.merge.resetDesc])

  const executeSave = useCallback(
    async (stage: boolean, force = false) => {
      if (!ctx || !resultEditorRef.current || saving) return
      const rawDocText = resultEditorRef.current.getText()
      const diskContent = serializeDocForDisk(rawDocText, ctx.eol)
      setSaving(true)
      try {
        const res = await window.gitDesktop.saveConflictResolution(repoPath, filePath, {
          content: diskContent,
          expectedMtimeMs: expectedMtimeMsRef.current,
          force,
          stage
        })
        if (res.ok && res.data) {
          expectedMtimeMsRef.current = res.data.mtimeMs
          resultEditorRef.current?.markSaved()
          setEditorSnapshot((prev) => ({ ...prev, dirty: false }))
          if (stage) {
            handleGitResult(res, fmt(t.toast.conflictResolved, { path: filePath }))
            await refreshActiveRepo(['status'])
          } else {
            handleGitResult(res, t.merge.savedToast)
          }
          return
        }

        if (!force && res.error?.code === 'FS_CONFLICT') {
          openConfirm({
            title: t.merge.externalConflictTitle,
            description: t.merge.externalConflictDesc,
            confirmLabel: t.merge.forceOverwrite,
            danger: true,
            onConfirm: async () => {
              await executeSave(stage, true)
            }
          })
          return
        }

        handleGitResult(res)
      } finally {
        setSaving(false)
      }
    },
    [
      ctx,
      saving,
      repoPath,
      filePath,
      handleGitResult,
      fmt,
      t.toast.conflictResolved,
      t.merge.savedToast,
      t.merge.externalConflictTitle,
      t.merge.externalConflictDesc,
      t.merge.forceOverwrite,
      refreshActiveRepo,
      openConfirm
    ]
  )

  const handleSaveAndStage = useCallback(() => {
    if (!resultEditorRef.current) return
    const text = resultEditorRef.current.getText()
    const markers = countRemainingConflictMarkers(text)
    if (markers > 0) {
      openConfirm({
        title: t.merge.remainingMarkersTitle,
        description: fmt(t.merge.remainingMarkersDesc, { count: markers }),
        confirmLabel: t.merge.stageAnyway,
        danger: true,
        onConfirm: async () => {
          await executeSave(true)
        }
      })
      return
    }
    void executeSave(true)
  }, [
    openConfirm,
    t.merge.remainingMarkersTitle,
    t.merge.remainingMarkersDesc,
    t.merge.stageAnyway,
    fmt,
    executeSave
  ])

  const handleQuickResolve = useCallback(
    (strategy: ConflictResolutionStrategy) => {
      const sideLabel =
        strategy === 'ours'
          ? ctx?.isRebasing
            ? t.changes.useOursRebase
            : t.changes.useOurs
          : ctx?.isRebasing
            ? t.changes.useTheirsRebase
            : t.changes.useTheirs
      const willDelete =
        ctx != null &&
        ((strategy === 'ours' && !ctx.hasOurs) || (strategy === 'theirs' && !ctx.hasTheirs))
      const baseDesc = willDelete
        ? fmt(t.merge.quickResolveDeleteConfirmDesc, { path: filePath, side: sideLabel })
        : fmt(t.merge.quickResolveOverwriteConfirmDesc, { path: filePath, side: sideLabel })
      const unsavedWarn = getUnsavedWarningForGitAction(repoPath, [filePath])
      const desc = unsavedWarn ? `${baseDesc}\n\n${unsavedWarn}` : baseDesc

      openConfirm({
        title: t.merge.quickResolveConfirmTitle,
        description: desc,
        confirmLabel: t.modals.execute,
        danger: true,
        onConfirm: async () => {
          setSaving(true)
          try {
            const res = await window.gitDesktop.resolveConflict(repoPath, filePath, strategy)
            if (handleGitResult(res, fmt(t.toast.conflictResolved, { path: filePath }))) {
              setDirtyConflictFile(repoPath, null)
              notifyDiskOverwrite(repoPath, [filePath])
              await refreshActiveRepo(['status'])
            }
          } finally {
            setSaving(false)
          }
        }
      })
    },
    [
      ctx,
      repoPath,
      filePath,
      fmt,
      t.changes.useOurs,
      t.changes.useOursRebase,
      t.changes.useTheirs,
      t.changes.useTheirsRebase,
      t.merge.quickResolveConfirmTitle,
      t.merge.quickResolveDeleteConfirmDesc,
      t.merge.quickResolveOverwriteConfirmDesc,
      t.modals.execute,
      t.toast.conflictResolved,
      openConfirm,
      handleGitResult,
      setDirtyConflictFile,
      notifyDiskOverwrite,
      refreshActiveRepo
    ]
  )

  const handleStageAsIs = useCallback(async () => {
    const doStage = async () => {
      setSaving(true)
      try {
        const res = await window.gitDesktop.stageFiles(repoPath, [filePath])
        if (handleGitResult(res, fmt(t.toast.conflictResolved, { path: filePath }))) {
          setDirtyConflictFile(repoPath, null)
          await refreshActiveRepo(['status'])
        }
      } finally {
        setSaving(false)
      }
    }
    if (typeof window.gitDesktop.checkConflictMarkers === 'function') {
      const checkRes = await window.gitDesktop.checkConflictMarkers(repoPath, filePath)
      const markerCount = checkRes.ok ? (checkRes.data?.markerCount ?? 0) : 0
      if (markerCount > 0) {
        openConfirm({
          title: t.merge.remainingMarkersTitle,
          description: fmt(t.merge.remainingMarkersDesc, { count: markerCount }),
          confirmLabel: t.merge.stageAnyway,
          danger: true,
          onConfirm: doStage
        })
        return
      }
    }
    await doStage()
  }, [
    repoPath,
    filePath,
    handleGitResult,
    fmt,
    t.toast.conflictResolved,
    t.merge.remainingMarkersTitle,
    t.merge.remainingMarkersDesc,
    t.merge.stageAnyway,
    openConfirm,
    setDirtyConflictFile,
    refreshActiveRepo
  ])

  const oursTitle = ctx?.isRebasing ? t.merge.oursTitleRebase : t.merge.oursTitle
  const theirsTitle = ctx?.isRebasing ? t.merge.theirsTitleRebase : t.merge.theirsTitle

  // Top Header Bar (shared across content & fallback states)
  const headerBar = (
    <>
    <div className="flex h-9 shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-border-subtle bg-bg-sidebar px-3">
      <div className="flex min-w-0 items-center gap-2">
        <StatusBadge status="unmerged" />
        <span className="truncate font-mono text-xs font-medium text-fg-primary selectable">
          {filePath}
        </span>
        {ctx?.kind === 'content' && model && (
          <span
            className={cn(
              'shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 font-mono text-[10px] font-medium leading-tight',
              unresolvedCount > 0
                ? 'bg-status-conflictBg text-status-conflict'
                : 'bg-status-addedBg text-status-added'
            )}
          >
            {unresolvedCount > 0
              ? fmt(t.merge.unresolvedBadge, { count: unresolvedCount })
              : t.merge.allResolvedBadge}
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {loading && showLoading && (
          <span
            role="status"
            aria-label={t.diff.loading}
            className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-border-strong border-t-accent"
          />
        )}

        {ctx?.kind === 'content' && conflicts.length > 0 && (
          <div className="flex items-center rounded-md border border-border-subtle bg-bg-app p-0.5">
            <button
              type="button"
              title={t.merge.prevConflict}
              aria-label={t.merge.prevConflict}
              onClick={() => scrollToConflict(activeConflictIdx - 1)}
              className="inline-flex h-6 w-6 items-center justify-center rounded text-fg-secondary hover:bg-bg-hover hover:text-fg-primary"
            >
              <ChevronUp className="h-3.5 w-3.5" />
            </button>
            <span className="px-1.5 font-mono text-[10px] text-fg-muted select-none">
              {activeConflictIdx + 1}/{conflicts.length}
            </span>
            <button
              type="button"
              title={t.merge.nextConflict}
              aria-label={t.merge.nextConflict}
              onClick={() => scrollToConflict(activeConflictIdx + 1)}
              className="inline-flex h-6 w-6 items-center justify-center rounded text-fg-secondary hover:bg-bg-hover hover:text-fg-primary"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {ctx?.kind === 'content' && ctx.hasBase && (
          <button
            type="button"
            title={t.merge.toggleBase}
            onClick={() => setShowBase((v) => !v)}
            className={cn(
              'ui-press inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md border px-2 text-[11px]',
              showBase
                ? 'border-accent bg-accent-soft text-accent'
                : 'border-transparent text-fg-muted hover:bg-bg-hover hover:text-fg-primary'
            )}
          >
            <Layers className="h-3.5 w-3.5 shrink-0" />
            <span className="merge-toggle-label">{t.merge.baseShort}</span>
          </button>
        )}

        {ctx?.kind === 'content' && (
          <button
            type="button"
            title={t.diff.wordWrap}
            aria-label={t.diff.wordWrap}
            onClick={() => void toggleWordWrap()}
            className={cn(
              'ui-press inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md border px-2 text-[11px]',
              wordWrap
                ? 'border-accent bg-accent-soft text-accent'
                : 'border-transparent text-fg-muted hover:bg-bg-hover hover:text-fg-primary'
            )}
          >
            <WrapText className="h-3.5 w-3.5 shrink-0" />
            <span className="merge-toggle-label">{t.diff.wordWrap}</span>
          </button>
        )}

        <button
          type="button"
          title={t.merge.reload}
          aria-label={t.merge.reload}
          onClick={() => void loadContext()}
          className="ui-press inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          title={t.merge.guideTooltip}
          aria-label={t.merge.guideTooltip}
          onClick={() => setGuideOpen(true)}
          className="ui-press inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
        >
          <CircleHelp className="h-3.5 w-3.5" />
        </button>

        <OpenWorkingFileButton path={filePath} />

        {/* Switch back to Raw Diff */}
        <button
          type="button"
          title={t.merge.modeRawDiff}
          onClick={onSwitchToDiff}
          className="ui-press inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md border border-border-default bg-bg-app px-2 text-[11px] font-medium text-fg-secondary transition-colors hover:bg-bg-hover hover:text-fg-primary"
        >
          <Columns2 className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
          <span className="merge-mode-label">{t.merge.modeRawDiff}</span>
        </button>
      </div>
    </div>
    <MergeGuideDialog open={guideOpen} onOpenChange={setGuideOpen} />
    </>
  )

  if (loading && !ctx) {
    return (
      <div className="merge-pane-container flex h-full min-w-0 flex-col bg-bg-app">
        {headerBar}
        <div className="flex flex-1 items-center justify-center text-xs text-fg-muted">
          {showLoading ? t.merge.loading : null}
        </div>
      </div>
    )
  }

  if (loadError || !ctx) {
    return (
      <div className="merge-pane-container flex h-full min-w-0 flex-col bg-bg-app">
        {headerBar}
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <AlertTriangle className="h-7 w-7 text-status-modified" />
          <div className="text-xs font-medium text-fg-primary">{loadError || t.merge.loadFailed}</div>
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={() => void loadContext()}>
              <RefreshCw className="h-3.5 w-3.5" />
              {t.merge.reload}
            </Button>
            <Button size="sm" variant="ghost" onClick={onSwitchToDiff}>
              {t.merge.modeRawDiff}
            </Button>
          </div>
        </div>
      </div>
    )
  }

  // Fallback 1: Modify / Delete conflict
  if (ctx.kind === 'modify-delete') {
    const survivingSide: 'ours' | 'theirs' = ctx.hasOurs ? 'ours' : 'theirs'
    const deletedSide: 'ours' | 'theirs' = ctx.hasOurs ? 'theirs' : 'ours'
    const survivingContent = ctx.hasOurs ? ctx.oursContent ?? '' : ctx.theirsContent ?? ''
    const survivingLabel = ctx.hasOurs ? oursTitle : theirsTitle
    const deletedLabel = ctx.hasOurs ? theirsTitle : oursTitle
    const previewLines = survivingContent ? survivingContent.replace(/\r\n/g, '\n').split('\n') : []

    return (
      <div className="merge-pane-container flex h-full min-w-0 flex-col bg-bg-app">
        {headerBar}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border-subtle bg-bg-surface px-4 py-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <span className="flex h-[1lh] shrink-0 items-center text-status-conflict">
              <FileWarning className="h-4 w-4" />
            </span>
            <div className="min-w-0 space-y-0.5 text-xs">
              <div className="font-semibold text-fg-primary">{t.merge.modifyDeleteTitle}</div>
              <p className="text-2xs text-fg-muted leading-relaxed">
                {fmt(t.merge.modifyDeleteDesc, {
                  modifiedSide: survivingLabel,
                  deletedSide: deletedLabel
                })}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              size="sm"
              variant="primary"
              disabled={saving}
              onClick={() => void handleQuickResolve(survivingSide)}
            >
              <Check className="h-3.5 w-3.5" />
              {fmt(t.merge.keepModifiedSide, { side: survivingLabel })}
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={saving}
              onClick={() => void handleQuickResolve(deletedSide)}
            >
              <Trash2 className="h-3.5 w-3.5" />
              {fmt(t.merge.acceptDeletionSide, { side: deletedLabel })}
            </Button>
          </div>
        </div>
        <div className="flex-1 min-h-0 overflow-auto code-diff-text py-2">
          {previewLines.map((line, idx) => (
            <div key={idx} className="flex items-start leading-[1.6]">
              <span className="w-11 shrink-0 select-none border-r border-border-subtle pr-2 text-right font-mono text-[11px] text-fg-subtle">
                {idx + 1}
              </span>
              <span
                className={cn(
                  'flex-1 px-2.5 text-fg-primary selectable',
                  wordWrap ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'
                )}
                dangerouslySetInnerHTML={{ __html: highlightLineHtml(line, ctx.language) }}
              />
            </div>
          ))}
        </div>
      </div>
    )
  }

  // Fallback 2: Binary / Too-Large / Unsupported-Encoding / Not-Unmerged
  if (ctx.kind !== 'content' || !model) {
    const title =
      ctx.kind === 'binary'
        ? t.merge.binaryTitle
        : ctx.kind === 'unsupported-encoding'
          ? t.merge.unsupportedEncodingTitle
          : ctx.kind === 'too-large'
            ? t.merge.tooLargeTitle
            : t.diff.unmergedNoDiffTitle
    const desc =
      ctx.kind === 'binary'
        ? t.merge.binaryDesc
        : ctx.kind === 'unsupported-encoding'
          ? fmt(t.merge.unsupportedEncodingDesc, { encoding: ctx.displayEncoding || 'Legacy' })
          : ctx.kind === 'too-large'
            ? fmt(t.diff.tooLarge, { size: formatBytes(ctx.sizeBytes ?? 0) })
            : t.diff.unmergedNoDiffHint

    return (
      <div className="merge-pane-container flex h-full min-w-0 flex-col bg-bg-app">
        {headerBar}
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-status-conflictBg text-status-conflict">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <div className="text-xs font-semibold text-fg-primary">{title}</div>
          <p className="max-w-md text-2xs leading-relaxed text-fg-muted">{desc}</p>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
            {ctx.kind !== 'not-unmerged' && (
              <>
                <Button
                  size="sm"
                  variant="default"
                  disabled={saving}
                  onClick={() => void handleQuickResolve('ours')}
                >
                  {ctx.isRebasing ? t.changes.useOursRebase : t.changes.useOurs}
                </Button>
                <Button
                  size="sm"
                  variant="default"
                  disabled={saving}
                  onClick={() => void handleQuickResolve('theirs')}
                >
                  {ctx.isRebasing ? t.changes.useTheirsRebase : t.changes.useTheirs}
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={saving}
                  onClick={() => void handleStageAsIs()}
                >
                  <Check className="h-3.5 w-3.5" />
                  {t.changes.markResolved}
                </Button>
              </>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void window.gitDesktop.openFileInSystem(repoPath, filePath)}
            >
              <ExternalLink className="h-3.5 w-3.5" />
              {t.changes.openFile}
            </Button>
          </div>
        </div>
      </div>
    )
  }

  // Primary View: Top-2 (Ours | [Base] | Theirs) + Bottom-1 (Result CodeMirror)
  return (
    <div className="merge-pane-container flex h-full min-w-0 flex-col bg-bg-app">
      {headerBar}

      <div className="flex-1 min-h-0">
        <PanelGroup direction="vertical" autoSaveId="cleargit-merge-vertical-v1" className="h-full">
          {/* Top Row: Ours + Optional Base + Theirs */}
          <Panel defaultSize={48} minSize={20} className="min-h-0">
            <PanelGroup
              direction="horizontal"
              autoSaveId={showBase ? 'cleargit-merge-top-3col-v1' : 'cleargit-merge-top-2col-v1'}
              className="h-full"
            >
              <Panel defaultSize={showBase ? 34 : 50} minSize={20} className="min-w-0">
                <MergeSidePane
                  side="ours"
                  title={oursTitle}
                  refLabel={ctx.oursLabel}
                  language={ctx.language}
                  wordWrap={wordWrap}
                  regions={model.regions}
                  trackedById={trackedById}
                  activeConflictId={activeConflictId}
                  registerConflictNode={registerConflictNode}
                  onSelectConflict={scrollToConflict}
                  onApplyChoice={handleApplyChoice}
                  onApplyAll={() => handleApplyAll('ours')}
                  applyAllLabel={t.merge.acceptAllCurrent}
                  hasTrackedConflicts={hasTrackedConflicts}
                />
              </Panel>

              {showBase && ctx.hasBase && (
                <>
                  <PanelResizeHandle className="w-[1px]" />
                  <Panel defaultSize={32} minSize={18} className="min-w-0">
                    <MergeSidePane
                      side="base"
                      title={t.merge.baseTitle}
                      language={ctx.language}
                      wordWrap={wordWrap}
                      regions={model.regions}
                      trackedById={trackedById}
                      activeConflictId={activeConflictId}
                      registerConflictNode={registerConflictNode}
                      onSelectConflict={scrollToConflict}
                    />
                  </Panel>
                </>
              )}

              <PanelResizeHandle className="w-[1px]" />

              <Panel defaultSize={showBase ? 34 : 50} minSize={20} className="min-w-0">
                <MergeSidePane
                  side="theirs"
                  title={theirsTitle}
                  refLabel={ctx.theirsLabel}
                  language={ctx.language}
                  wordWrap={wordWrap}
                  regions={model.regions}
                  trackedById={trackedById}
                  activeConflictId={activeConflictId}
                  registerConflictNode={registerConflictNode}
                  onSelectConflict={scrollToConflict}
                  onApplyChoice={handleApplyChoice}
                  onApplyAll={() => handleApplyAll('theirs')}
                  applyAllLabel={t.merge.acceptAllIncoming}
                  hasTrackedConflicts={hasTrackedConflicts}
                />
              </Panel>
            </PanelGroup>
          </Panel>

          <PanelResizeHandle className="h-[1px]" />

          {/* Bottom Row: Editable Result Pane */}
          <Panel defaultSize={52} minSize={22} className="flex min-h-0 flex-col bg-bg-app">
            <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-bg-sidebar px-3">
              <div className="flex min-w-0 items-center gap-2">
                <span className="h-2 w-2 shrink-0 rounded-full bg-accent" />
                <span className="truncate text-xs font-semibold text-fg-primary">
                  {t.merge.resultTitle}
                </span>
                {editorSnapshot.dirty && (
                  <span className="shrink-0 rounded bg-status-modifiedBg px-1.5 py-0.5 text-[10px] font-medium text-status-modified">
                    {t.merge.unsavedBadge}
                  </span>
                )}
                {model.loadedFromWorkingTree && !editorSnapshot.dirty && (
                  <span className="merge-meta-pill truncate rounded bg-bg-active px-1.5 py-0.5 text-[10px] text-fg-muted">
                    {t.merge.loadedWorkingHint}
                  </span>
                )}
                <span className="merge-meta-pill shrink-0 font-mono text-[10px] text-fg-subtle">
                  {fmt(t.merge.resultMeta, {
                    lines: editorSnapshot.lineCount,
                    eol: ctx.eol === '\r\n' ? 'CRLF' : 'LF'
                  })}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={saving}
                  title={t.merge.resetToInitial}
                  onClick={handleResetToCanonical}
                >
                  <RotateCcw className="h-3 w-3 shrink-0" />
                  <span className="merge-action-label">{t.merge.resetToInitial}</span>
                </Button>
                <Button
                  size="xs"
                  variant="default"
                  disabled={saving || !editorSnapshot.dirty}
                  title={`${t.merge.saveOnly} (Ctrl+S)`}
                  onClick={() => void executeSave(false)}
                >
                  <Save className="h-3 w-3 shrink-0" />
                  <span className="merge-action-label">{t.merge.saveOnly}</span>
                </Button>
                <Button
                  size="xs"
                  variant="primary"
                  disabled={saving}
                  onClick={handleSaveAndStage}
                >
                  <CheckCheck className="h-3 w-3 shrink-0" />
                  <span>{t.merge.saveAndResolve}</span>
                </Button>
              </div>
            </div>

            <MergeResultEditor
              editorRef={resultEditorRef}
              initialDocText={model.initialDocText}
              initialTracked={model.initialTracked}
              revision={revision}
              language={ctx.language}
              wordWrap={wordWrap}
              tabSize={tabSize}
              activeConflictId={activeConflictId}
              onStateChange={setEditorSnapshot}
              onSaveShortcut={() => void executeSave(false)}
            />
          </Panel>
        </PanelGroup>
      </div>
    </div>
  )
}
