import React, { useEffect, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Regex,
  Replace,
  ReplaceAll,
  WholeWord,
  X
} from 'lucide-react'
import { useI18n } from '@renderer/hooks/useI18n'
import { cn } from '@renderer/utils/cn'

interface EditorFindReplaceBarProps {
  readOnly: boolean
  replaceOpen: boolean
  findQuery: string
  caseSensitive: boolean
  wholeWord: boolean
  useRegex: boolean
  initialReplaceQuery: string
  matchCount: number
  matchesCapped: boolean
  activeMatchIdx: number
  regexInvalid: boolean
  findInputRef: React.RefObject<HTMLInputElement>
  replaceInputRef: React.RefObject<HTMLInputElement>
  onFindQueryChange: (value: string) => void
  onReplaceQueryChange: (value: string) => void
  onToggleCaseSensitive: () => void
  onToggleWholeWord: () => void
  onToggleUseRegex: () => void
  onToggleReplace: () => void
  onStepMatch: (delta: number) => void
  onReplaceCurrent: (replacement: string) => void
  onReplaceAll: (replacement: string) => void
  onClose: () => void
}

export const EditorFindReplaceBar = React.memo(function EditorFindReplaceBar({
  readOnly,
  replaceOpen,
  findQuery,
  caseSensitive,
  wholeWord,
  useRegex,
  initialReplaceQuery,
  matchCount,
  matchesCapped,
  activeMatchIdx,
  regexInvalid,
  findInputRef,
  replaceInputRef,
  onFindQueryChange,
  onReplaceQueryChange,
  onToggleCaseSensitive,
  onToggleWholeWord,
  onToggleUseRegex,
  onToggleReplace,
  onStepMatch,
  onReplaceCurrent,
  onReplaceAll,
  onClose
}: EditorFindReplaceBarProps) {
  const { t } = useI18n()
  const [replaceQuery, setReplaceQuery] = useState(initialReplaceQuery)

  useEffect(() => {
    setReplaceQuery(initialReplaceQuery)
  }, [initialReplaceQuery])

  const showReplaceRow = !readOnly && replaceOpen
  const hasQuery = findQuery.length > 0
  const noMatches = hasQuery && !regexInvalid && matchCount === 0
  const canReplace = !readOnly && hasQuery && !regexInvalid && matchCount > 0

  const optionBtnCls = (active: boolean) =>
    cn(
      'flex h-5 shrink-0 items-center justify-center rounded transition-colors',
      active
        ? 'bg-accent-soft text-accent'
        : 'text-fg-muted hover:bg-bg-hover hover:text-fg-primary'
    )

  const iconBtnCls =
    'flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-bg-hover hover:text-fg-primary disabled:pointer-events-none disabled:opacity-40'

  return (
    <div
      className={cn(
        'ui-popover-anim absolute right-4 top-2 z-20 max-w-[calc(100%-28px)] rounded-lg border border-border-default bg-bg-elevated p-1.5 text-xs shadow-popover',
        readOnly ? 'w-[396px]' : 'w-[420px]'
      )}
    >
      <div
        className={cn(
          'grid w-full items-center gap-x-1.5 gap-y-1.5',
          readOnly ? 'grid-cols-[minmax(0,1fr)_auto]' : 'grid-cols-[20px_minmax(0,1fr)_auto]'
        )}
      >
        {/* Row 1: Find */}
        {!readOnly && (
          <button
            type="button"
            aria-expanded={replaceOpen}
            aria-label={t.files.toggleReplace}
            title={`${t.files.toggleReplace} (Ctrl+H)`}
            onClick={onToggleReplace}
            className={cn(
              'flex w-5 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-bg-hover hover:text-fg-primary',
              replaceOpen ? 'row-span-2 self-stretch' : 'h-7'
            )}
          >
            {replaceOpen ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0" />
            )}
          </button>
        )}

        <div
          className={cn(
            'flex h-7 w-full min-w-0 items-center gap-0.5 rounded-md border bg-bg-app pl-2 pr-1 transition-colors',
            regexInvalid
              ? 'border-status-deleted focus-within:border-status-deleted'
              : 'border-border-default focus-within:border-accent'
          )}
        >
          <input
            ref={findInputRef}
            type="text"
            maxLength={500}
            spellCheck={false}
            value={findQuery}
            onChange={(e) => onFindQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Enter') {
                e.preventDefault()
                onStepMatch(e.shiftKey ? -1 : 1)
              } else if (e.key === 'Escape') {
                e.preventDefault()
                onClose()
              }
            }}
            placeholder={t.files.findPlaceholder}
            aria-label={t.files.findPlaceholder}
            aria-invalid={regexInvalid || undefined}
            className="h-full min-w-0 flex-1 bg-transparent text-xs text-fg-primary placeholder:text-fg-subtle focus:outline-none"
          />
          <button
            type="button"
            aria-pressed={caseSensitive}
            aria-label={t.files.matchCase}
            title={t.files.matchCase}
            onClick={onToggleCaseSensitive}
            className={cn(optionBtnCls(caseSensitive), 'px-1 font-mono text-[11px] font-medium')}
          >
            Aa
          </button>
          <button
            type="button"
            aria-pressed={wholeWord}
            aria-label={t.files.matchWholeWord}
            title={t.files.matchWholeWord}
            onClick={onToggleWholeWord}
            className={cn(optionBtnCls(wholeWord), 'w-5')}
          >
            <WholeWord className="h-3.5 w-3.5 shrink-0" />
          </button>
          <button
            type="button"
            aria-pressed={useRegex}
            aria-label={t.files.useRegex}
            title={t.files.useRegex}
            onClick={onToggleUseRegex}
            className={cn(optionBtnCls(useRegex), 'w-5')}
          >
            <Regex className="h-3.5 w-3.5 shrink-0" />
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {hasQuery && (
            <span
              title={regexInvalid ? t.files.invalidRegexHint : undefined}
              className={cn(
                'px-1 text-center font-mono text-[11px] tabular-nums whitespace-nowrap',
                regexInvalid || noMatches ? 'text-status-deleted' : 'text-fg-muted'
              )}
            >
              {regexInvalid
                ? t.files.invalidRegexShort
                : matchCount > 0
                  ? `${activeMatchIdx + 1} / ${matchCount}${matchesCapped ? '+' : ''}`
                  : '0 / 0'}
            </span>
          )}
          <button
            type="button"
            disabled={matchCount === 0 || regexInvalid}
            aria-label={t.files.previousMatch}
            title={`${t.files.previousMatch} (Shift+Enter)`}
            onClick={() => onStepMatch(-1)}
            className={iconBtnCls}
          >
            <ChevronUp className="h-3.5 w-3.5 shrink-0" />
          </button>
          <button
            type="button"
            disabled={matchCount === 0 || regexInvalid}
            aria-label={t.files.nextMatch}
            title={`${t.files.nextMatch} (Enter)`}
            onClick={() => onStepMatch(1)}
            className={iconBtnCls}
          >
            <ChevronDown className="h-3.5 w-3.5 shrink-0" />
          </button>
          <button
            type="button"
            aria-label={t.files.closeFind}
            title={`${t.files.closeFind} (Esc)`}
            onClick={onClose}
            className={iconBtnCls}
          >
            <X className="h-3.5 w-3.5 shrink-0" />
          </button>
        </div>

        {/* Row 2: Replace */}
        {showReplaceRow && (
          <>
            <div className="flex h-7 w-full min-w-0 items-center rounded-md border border-border-default bg-bg-app px-2 transition-colors focus-within:border-accent">
              <input
                ref={replaceInputRef}
                type="text"
                maxLength={500}
                spellCheck={false}
                value={replaceQuery}
                onChange={(e) => {
                  const next = e.target.value
                  setReplaceQuery(next)
                  onReplaceQueryChange(next)
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    if ((e.ctrlKey || e.metaKey) && e.altKey) {
                      onReplaceAll(replaceQuery)
                    } else if (!e.ctrlKey && !e.metaKey && !e.altKey) {
                      onReplaceCurrent(replaceQuery)
                    }
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    onClose()
                  }
                }}
                placeholder={t.files.replacePlaceholder}
                aria-label={t.files.replacePlaceholder}
                className="h-full min-w-0 flex-1 bg-transparent text-xs text-fg-primary placeholder:text-fg-subtle focus:outline-none"
              />
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                disabled={!canReplace}
                aria-label={t.files.replaceCurrent}
                title={`${t.files.replaceCurrent} (Enter)`}
                onClick={() => onReplaceCurrent(replaceQuery)}
                className={iconBtnCls}
              >
                <Replace className="h-3.5 w-3.5 shrink-0" />
              </button>
              <button
                type="button"
                disabled={!canReplace}
                aria-label={t.files.replaceAll}
                title={`${t.files.replaceAll} (Ctrl+Alt+Enter)`}
                onClick={() => onReplaceAll(replaceQuery)}
                className={iconBtnCls}
              >
                <ReplaceAll className="h-3.5 w-3.5 shrink-0" />
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
})
