import React, { useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, CircleDot, GitMerge, GitPullRequest } from 'lucide-react'
import type { ForgeProviderId, ForgeUser } from '@shared/forge-types'
import { cn, getRepoGradient } from '@renderer/utils/cn'

export interface ForgeRefSuggestion {
  kind: 'pr' | 'issue'
  number: number
  title: string
  state: 'open' | 'closed' | 'merged'
  draft?: boolean
}

interface ActiveTrigger {
  char: '@' | '#'
  startIndex: number
  query: string
}

function detectTrigger(text: string, cursorPos: number): ActiveTrigger | null {
  const before = text.slice(0, cursorPos)
  const match = before.match(/(?:^|[\s(（【\[])([@#])([^\s@#]{0,32})$/)
  if (!match) return null
  const char = match[1] as '@' | '#'
  const query = match[2] ?? ''
  const startIndex = cursorPos - query.length - 1
  return { char, startIndex, query }
}

export const MentionTextarea = React.memo(function MentionTextarea({
  value,
  onChange,
  onSubmitShortcut,
  placeholder,
  users,
  refs,
  provider,
  minHeightClass = 'min-h-[124px]',
  maxHeightClass = 'max-h-[380px]',
  rows = 5,
  autoFocus = false,
  className,
  textareaRef: externalRef
}: {
  value: string
  onChange: (value: string) => void
  onSubmitShortcut?: () => void
  placeholder?: string
  users: ForgeUser[]
  refs: ForgeRefSuggestion[]
  provider: ForgeProviderId
  minHeightClass?: string
  maxHeightClass?: string
  rows?: number
  autoFocus?: boolean
  className?: string
  textareaRef?: React.RefObject<HTMLTextAreaElement>
}) {
  const internalRef = useRef<HTMLTextAreaElement>(null)
  const areaRef = externalRef ?? internalRef
  const [trigger, setTrigger] = useState<ActiveTrigger | null>(null)
  const [activeIdx, setActiveIdx] = useState(0)

  const userMatches = useMemo(() => {
    if (!trigger || trigger.char !== '@') return []
    const q = trigger.query.toLowerCase()
    const filtered = q
      ? users.filter(
          (u) =>
            u.login.toLowerCase().includes(q) || (u.name && u.name.toLowerCase().includes(q))
        )
      : users
    return filtered.slice(0, 8)
  }, [trigger, users])

  const refMatches = useMemo(() => {
    if (!trigger || trigger.char !== '#') return []
    const q = trigger.query.toLowerCase()
    const filtered = q
      ? refs.filter(
          (r) => String(r.number).includes(q) || r.title.toLowerCase().includes(q)
        )
      : refs
    return filtered.slice(0, 10)
  }, [trigger, refs])

  const hasMenu =
    trigger !== null && (trigger.char === '@' ? userMatches.length > 0 : refMatches.length > 0)
  const itemCount = trigger?.char === '@' ? userMatches.length : refMatches.length

  useEffect(() => {
    setActiveIdx(0)
  }, [trigger?.char, trigger?.query])

  const refreshTrigger = (nextText: string, cursorPos: number | null) => {
    if (cursorPos === null) {
      setTrigger(null)
      return
    }
    setTrigger(detectTrigger(nextText, cursorPos))
  }

  const insertToken = (token: string) => {
    const el = areaRef.current
    if (!el || !trigger) return
    const cursorPos = el.selectionStart ?? value.length
    const before = value.slice(0, trigger.startIndex)
    const after = value.slice(cursorPos)
    const insertText = `${token} `
    const nextValue = `${before}${insertText}${after}`
    const nextCursor = before.length + insertText.length

    onChange(nextValue)
    setTrigger(null)
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(nextCursor, nextCursor)
    })
  }

  const selectIndex = (idx: number) => {
    if (!trigger) return
    if (trigger.char === '@') {
      const user = userMatches[idx]
      if (user) insertToken(`@${user.login}`)
    } else {
      const refItem = refMatches[idx]
      if (refItem) {
        const prefix = provider === 'gitlab' && refItem.kind === 'pr' ? '!' : '#'
        insertToken(`${prefix}${refItem.number}`)
      }
    }
  }

  return (
    <div className="relative">
      {/* Floating @mention / #reference autocomplete popup */}
      {hasMenu && trigger && (
        <div
          onMouseDown={(e) => e.preventDefault()}
          className="ui-popover-anim absolute bottom-full left-0 right-0 z-[60] mb-1.5 max-h-[220px] overflow-y-auto rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs"
        >
          {trigger.char === '@'
            ? userMatches.map((user, idx) => {
                const isAct = idx === activeIdx
                const initial = (user.login || '?')[0]?.toUpperCase() || '?'
                return (
                  <button
                    key={user.login}
                    type="button"
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => selectIndex(idx)}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left transition-colors',
                      isAct
                        ? 'bg-bg-selected text-fg-primary'
                        : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                    )}
                  >
                    <span
                      className="inline-flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded-full ring-1 ring-black/10 dark:ring-white/15"
                      style={
                        user.avatarUrl ? undefined : { background: getRepoGradient(user.login) }
                      }
                    >
                      {user.avatarUrl ? (
                        <img
                          src={user.avatarUrl}
                          alt={user.login}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span className="text-[10px] font-semibold text-white">{initial}</span>
                      )}
                    </span>
                    <span className="font-medium text-fg-primary">@{user.login}</span>
                    {user.name && user.name !== user.login && (
                      <span className="truncate text-2xs text-fg-muted">{user.name}</span>
                    )}
                  </button>
                )
              })
            : refMatches.map((refItem, idx) => {
                const isAct = idx === activeIdx
                const prefix = provider === 'gitlab' && refItem.kind === 'pr' ? '!' : '#'
                return (
                  <button
                    key={`${refItem.kind}-${refItem.number}`}
                    type="button"
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => selectIndex(idx)}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left transition-colors',
                      isAct
                        ? 'bg-bg-selected text-fg-primary'
                        : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                    )}
                  >
                    <span className="flex shrink-0 items-center">
                      {refItem.state === 'merged' ? (
                        <GitMerge className="h-3.5 w-3.5 text-accent" />
                      ) : refItem.state === 'closed' ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-status-deleted" />
                      ) : refItem.kind === 'pr' ? (
                        <GitPullRequest className="h-3.5 w-3.5 text-status-added" />
                      ) : (
                        <CircleDot className="h-3.5 w-3.5 text-status-added" />
                      )}
                    </span>
                    <span className="shrink-0 font-mono text-2xs font-medium text-accent">
                      {prefix}
                      {refItem.number}
                    </span>
                    <span className="truncate text-xs text-fg-primary">{refItem.title}</span>
                  </button>
                )
              })}
        </div>
      )}

      <textarea
        ref={areaRef}
        autoFocus={autoFocus}
        rows={rows}
        value={value}
        onChange={(e) => {
          onChange(e.target.value)
          refreshTrigger(e.target.value, e.target.selectionStart)
        }}
        onClick={(e) => refreshTrigger(e.currentTarget.value, e.currentTarget.selectionStart)}
        onKeyUp={(e) => {
          if (['ArrowUp', 'ArrowDown', 'Enter', 'Escape', 'Tab'].includes(e.key)) return
          refreshTrigger(e.currentTarget.value, e.currentTarget.selectionStart)
        }}
        onBlur={() => {
          // Delay slightly so click selection on popup registers before closing
          setTimeout(() => setTrigger(null), 120)
        }}
        onKeyDown={(e) => {
          if (hasMenu) {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setActiveIdx((i) => (i + 1) % itemCount)
              return
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault()
              setActiveIdx((i) => (i - 1 + itemCount) % itemCount)
              return
            }
            if (e.key === 'Enter' || e.key === 'Tab') {
              e.preventDefault()
              selectIndex(activeIdx)
              return
            }
            if (e.key === 'Escape') {
              e.preventDefault()
              setTrigger(null)
              return
            }
          }

          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && onSubmitShortcut) {
            e.preventDefault()
            onSubmitShortcut()
          }
        }}
        placeholder={placeholder}
        className={cn(
          'w-full resize-none rounded-lg border border-border-default bg-bg-app px-3 py-2.5 text-xs leading-relaxed text-fg-primary placeholder:text-fg-subtle focus:border-accent focus:outline-none',
          minHeightClass,
          maxHeightClass,
          className
        )}
      />
    </div>
  )
})
