import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  Copy,
  Plus,
  List,
  Loader2,
  MessageSquare,
  Pencil,
  Play,
  RotateCw,
  Search,
  ShieldAlert,
  Square,
  Trash2,
  Wrench,
  X,
  XCircle
} from 'lucide-react'
import {
  aiRepoKey,
  assistantContextLabel,
  assistantForgeKey,
  MAX_ASSISTANT_CONTEXTS,
  type AiAssistantContext,
  isDangerousPlanStep,
  type AiAssistantMessage,
  type AiPlan,
  type AiPlanStep
} from '@shared/ai-types'
import { useAppStore } from '@renderer/stores/appStore'
import { EMPTY_ASSISTANT_CHAT, useAiAssistantStore } from '@renderer/stores/aiAssistantStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { AssistantModelControls } from '@renderer/components/ai/AssistantModelControls'
import { CopyAiReplyButton } from '@renderer/components/ai/CopyAiReplyButton'
import { MarkdownBody } from '@renderer/components/ui/MarkdownBody'
import { AppCheckbox, AppTooltip, Button } from '@renderer/components/ui/primitives'
import { stripThinking } from '@renderer/utils/aiTask'
import { cn } from '@renderer/utils/cn'
import { attachAssistantContext, jumpToAssistantContext } from './AssistantContextAction'

/** Git-like rendering of a plan step; command syntax reads the same in every UI language */
function describeStep(step: AiPlanStep): string {
  switch (step.kind) {
    case 'checkout':
      return `git checkout ${step.target}`
    case 'createBranch':
      return `git ${step.checkout ? 'checkout -b' : 'branch'} ${step.name}${step.startPoint ? ` ${step.startPoint}` : ''}`
    case 'renameBranch':
      return `git branch -m ${step.oldName} ${step.newName}`
    case 'deleteBranch':
      return `git branch ${step.force ? '-D' : '-d'} ${step.name}`
    case 'merge':
      return `git merge ${step.ref}`
    case 'rebase':
      return `git rebase ${step.ref}`
    case 'cherryPick':
      return `git cherry-pick ${step.hash}`
    case 'revert':
      return `git revert ${step.hash}`
    case 'reset':
      return `git reset --${step.mode} ${step.hash}`
    case 'stageAll':
      return 'git add -A'
    case 'unstageAll':
      return 'git reset'
    case 'commit':
      return `git commit -m "${step.subject}"`
    case 'stashPush':
      return `git stash push${step.includeUntracked ? ' -u' : ''}${step.message ? ` -m "${step.message}"` : ''}`
    case 'stashApply':
      return `git stash apply ${step.ref}`
    case 'stashPop':
      return `git stash pop ${step.ref}`
    case 'stashDrop':
      return `git stash drop ${step.ref}`
    case 'fetch':
      return `git fetch${step.remote ? ` ${step.remote}` : ''}`
    case 'pull':
      return 'git pull'
    case 'push':
      return `git push${step.forceWithLease ? ' --force-with-lease' : ''}${step.setUpstream ? ' -u' : ''}`
    case 'createTag':
      return `git tag ${step.message ? '-a ' : ''}${step.name} ${step.target}`
    case 'workflow': {
      const [op, action] = step.action.split(/-(?=[a-z]+$)/)
      return `git ${op} --${action}`
    }
  }
}

const MAX_INPUT = 4000
const OUTLINE_COLLAPSE_WIDTH = 380

interface TurnEntry {
  id: string
  index: number
  prompt: string
  preview: string
  createdAt: number
}

function summarizeMarkdownPreview(raw: string): string {
  return stripThinking(raw)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function buildTurns(messages: AiAssistantMessage[]): TurnEntry[] {
  const turns: TurnEntry[] = []
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]
    if (m.role !== 'user') continue
    const next = messages[i + 1]
    const preview =
      next && next.role === 'assistant' ? summarizeMarkdownPreview(next.content) : ''
    turns.push({
      id: m.id,
      index: turns.length + 1,
      prompt: m.content.trim() || (m.contexts?.length ? assistantContextLabel(m.contexts[0]) : ''),
      preview,
      createdAt: m.createdAt
    })
  }
  return turns
}

const TurnOutlineRail = React.memo(function TurnOutlineRail({
  turns,
  activeTurnId,
  onJump
}: {
  turns: TurnEntry[]
  activeTurnId: string | null
  onJump: (id: string) => void
}) {
  const [hovered, setHovered] = useState<{ turn: TurnEntry; top: number; left: number } | null>(null)
  const total = turns.length

  const showPreview = (el: HTMLElement, turn: TurnEntry) => {
    const rect = el.getBoundingClientRect()
    const cardW = 248
    const left = Math.min(rect.right + 10, window.innerWidth - cardW - 12)
    const top = Math.min(Math.max(12, rect.top - 12), window.innerHeight - 170)
    setHovered({ turn, top, left })
  }

  return (
    <div
      className="flex w-5 shrink-0 flex-col items-center overflow-y-auto py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      onMouseLeave={() => setHovered(null)}
    >
      <div className="my-auto flex flex-col items-center gap-0.5">
        {turns.map((turn) => {
          const active = turn.id === activeTurnId
          return (
            <button
              key={turn.id}
              type="button"
              aria-label={`${turn.index}/${total}: ${turn.prompt}`}
              onMouseEnter={(e) => showPreview(e.currentTarget, turn)}
              onFocus={(e) => showPreview(e.currentTarget, turn)}
              onBlur={() => setHovered(null)}
              onClick={() => {
                setHovered(null)
                onJump(turn.id)
              }}
              className="group/dot flex h-3 w-4 items-center justify-center rounded focus:outline-none"
            >
              <span
                className={cn(
                  'rounded-full transition-all duration-150',
                  active
                    ? 'h-2 w-2 bg-fg-muted'
                    : 'h-1.5 w-1.5 bg-fg-subtle opacity-45 group-hover/dot:bg-fg-muted group-hover/dot:opacity-80 group-focus-visible/dot:bg-accent group-focus-visible/dot:opacity-100'
                )}
              />
            </button>
          )
        })}
      </div>

      {hovered &&
        createPortal(
          <div
            style={{ top: hovered.top, left: hovered.left }}
            className="assistant-float-surface pointer-events-none fixed z-[75] w-[248px] rounded-xl border border-border-default p-3 shadow-popover"
          >
            <div className="line-clamp-2 text-xs font-semibold leading-snug text-fg-primary [overflow-wrap:anywhere]">
              {hovered.turn.prompt}
            </div>
            {hovered.turn.preview && (
              <p className="mt-1.5 line-clamp-3 text-2xs leading-relaxed text-fg-secondary [overflow-wrap:anywhere]">
                {hovered.turn.preview}
              </p>
            )}
            <div className="mt-2 flex items-center justify-between text-2xs text-fg-subtle tabular-nums">
              <span>
                {hovered.turn.index}/{total}
              </span>
              <span>{formatClockTime(hovered.turn.createdAt)}</span>
            </div>
          </div>,
          document.body
        )}
    </div>
  )
})

const TurnOutlinePopover = React.memo(function TurnOutlinePopover({
  turns,
  activeTurnId,
  onJump,
  onClose
}: {
  turns: TurnEntry[]
  activeTurnId: string | null
  onJump: (id: string) => void
  onClose: () => void
}) {
  const { t, fmt } = useI18n()
  const total = turns.length

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <>
      <div className="absolute inset-0 z-20" onClick={onClose} aria-hidden="true" />
      <div className="ui-popover-anim assistant-float-surface absolute bottom-2 left-2 top-2 z-30 flex w-[238px] max-w-[calc(100%-16px)] flex-col overflow-hidden rounded-xl border border-border-default shadow-popover">
        <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-3">
          <span className="truncate text-2xs font-semibold text-fg-primary">
            {fmt(t.ai.assistantOutlineCount, { count: total })}
          </span>
          <Button type="button" size="xs" variant="ghost" onClick={onClose} title={t.ai.close} aria-label={t.ai.close}>
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
        <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-1.5">
          {turns.map((turn) => {
            const active = turn.id === activeTurnId
            return (
              <button
                key={turn.id}
                type="button"
                onClick={() => {
                  onJump(turn.id)
                  onClose()
                }}
                className={cn(
                  'block w-full rounded-lg px-2.5 py-2 text-left transition-colors',
                  active ? 'bg-bg-selected' : 'hover:bg-bg-hover'
                )}
              >
                <div className="flex items-start gap-1.5">
                  <span
                    className={cn(
                      'mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full',
                      active ? 'bg-accent' : 'bg-fg-subtle opacity-60'
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="line-clamp-2 text-xs font-medium leading-snug text-fg-primary [overflow-wrap:anywhere]">
                      {turn.prompt}
                    </div>
                    {turn.preview && (
                      <div className="mt-0.5 line-clamp-2 text-2xs leading-relaxed text-fg-muted [overflow-wrap:anywhere]">
                        {turn.preview}
                      </div>
                    )}
                    <div className="mt-1 flex items-center justify-between text-2xs text-fg-subtle tabular-nums">
                      <span>
                        {turn.index}/{total}
                      </span>
                      <span>{formatClockTime(turn.createdAt)}</span>
                    </div>
                  </div>
                </div>
              </button>
            )
          })}
        </div>
      </div>
    </>
  )
})

const ThreadSwitcher = React.memo(function ThreadSwitcher({
  threads,
  activeThreadId,
  disabled,
  onSelect,
  onDelete,
  onStartRename
}: {
  threads: ReadonlyArray<{ id: string; title: string }>
  activeThreadId: string | null
  disabled: boolean
  onSelect: (id: string) => void
  onDelete: (id: string) => void
  onStartRename: () => void
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => searchRef.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [open])

  const activeTitle =
    threads.find((thread) => thread.id === activeThreadId)?.title || t.ai.assistantUntitled
  const trimmed = query.trim().toLowerCase()
  const filtered = trimmed
    ? threads.filter((thread) => (thread.title || t.ai.assistantUntitled).toLowerCase().includes(trimmed))
    : threads

  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <DropdownMenu.Root
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) setQuery('')
        }}
      >
        <DropdownMenu.Trigger asChild disabled={disabled}>
          <button
            type="button"
            aria-label={t.ai.assistantHistory}
            title={activeTitle}
            className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-border-default bg-bg-app px-2 text-left text-xs text-fg-primary transition-colors hover:bg-bg-hover focus:border-accent focus:outline-none disabled:opacity-50"
          >
            <MessageSquare className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
            <span className="min-w-0 flex-1 truncate">{activeTitle}</span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="start"
            sideOffset={4}
            collisionPadding={8}
            className="ui-popover-anim flex w-[var(--radix-dropdown-menu-trigger-width)] min-w-[220px] max-w-[var(--radix-dropdown-menu-content-available-width)] max-h-[min(19rem,var(--radix-dropdown-menu-content-available-height))] flex-col rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs"
          >
            <div className="mb-1 flex shrink-0 items-center gap-1.5 border-b border-border-subtle px-1.5 pb-1.5 pt-1">
              <Search className="h-3.5 w-3.5 shrink-0 text-fg-subtle" />
              <input
                ref={searchRef}
                type="text"
                maxLength={100}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && filtered.length > 0) {
                    e.preventDefault()
                    onSelect(filtered[0].id)
                    setOpen(false)
                    setQuery('')
                    return
                  }
                  if (e.key !== 'Escape') e.stopPropagation()
                }}
                placeholder={t.ai.assistantSearchPlaceholder}
                className="min-w-0 flex-1 bg-transparent text-xs text-fg-primary placeholder:text-fg-subtle focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  aria-label={t.ai.close}
                  onClick={() => {
                    setQuery('')
                    searchRef.current?.focus()
                  }}
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-fg-muted hover:bg-bg-hover hover:text-fg-primary"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain space-y-0.5">
              {filtered.length === 0 ? (
                <div className="px-2 py-2.5 text-center text-2xs text-fg-muted">
                  {t.ai.assistantSearchEmpty}
                </div>
              ) : (
                filtered.map((thread) => {
                  const title = thread.title || t.ai.assistantUntitled
                  const isActive = thread.id === activeThreadId
                  return (
                    <div
                      key={thread.id}
                      className="group flex min-w-0 items-center gap-0.5 rounded-md hover:bg-bg-hover has-[[data-highlighted]]:bg-bg-hover"
                    >
                      <DropdownMenu.Item
                        onSelect={() => {
                          onSelect(thread.id)
                          setQuery('')
                        }}
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-fg-primary outline-none"
                      >
                        <span className="min-w-0 flex-1 truncate" title={title}>
                          {title}
                        </span>
                        {isActive && <Check className="h-3.5 w-3.5 shrink-0 text-accent" />}
                      </DropdownMenu.Item>
                      <button
                        type="button"
                        title={t.ai.assistantDelete}
                        aria-label={t.ai.assistantDelete}
                        onClick={(e) => {
                          e.stopPropagation()
                          setOpen(false)
                          setQuery('')
                          onDelete(thread.id)
                        }}
                        className="mr-1 flex h-5 w-5 shrink-0 items-center justify-center rounded text-fg-subtle opacity-0 transition-opacity hover:bg-status-deletedBg hover:text-status-deleted focus-visible:opacity-100 group-hover:opacity-100"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  )
                })
              )}
            </div>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        disabled={disabled || !activeThreadId}
        title={t.ai.assistantRename}
        aria-label={t.ai.assistantRename}
        onClick={onStartRename}
      >
        <Pencil className="h-3.5 w-3.5" />
      </Button>
    </div>
  )
})

function formatClockTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
}

function formatDurationLabel(ms: number, locale: string): string {
  const zh = locale === 'zh-CN'
  if (ms < 1000) return zh ? '用时 <1 秒' : 'Thought <1s'
  const totalSec = Math.round(ms / 1000)
  if (totalSec < 60) return zh ? `用时 ${totalSec} 秒` : `Thought ${totalSec}s`
  const min = Math.floor(totalSec / 60)
  const sec = totalSec % 60
  if (zh) return sec > 0 ? `用时 ${min} 分钟 ${sec} 秒` : `用时 ${min} 分钟`
  return sec > 0 ? `Thought ${min}m ${sec}s` : `Thought ${min}m`
}

/** Isolated so typing never re-renders the message list */
const AssistantComposer = React.memo(function AssistantComposer({
  repoKey,
  repoPath,
  busy,
  canSend,
  usesAcp,
  onSend,
  onStop
}: {
  repoKey: string
  repoPath: string
  busy: boolean
  canSend: boolean
  usesAcp: boolean
  onSend: (text: string) => void
  onStop: () => void
}) {
  const { t, fmt } = useI18n()
  const [text, setText] = useState('')
  const textarea = useRef<HTMLTextAreaElement>(null)
  const pending = useAiAssistantStore((s) => (s.chats[repoKey] ?? EMPTY_ASSISTANT_CHAT).pending)
  const focusPulse = useAiAssistantStore((s) => s.chats[repoKey]?.focusPulse)
  const suggestedPrompt = useAiAssistantStore((s) => s.chats[repoKey]?.suggestedPrompt)
  const hasMessages = useAiAssistantStore((s) => Boolean(s.chats[repoKey]?.messages.length))
  const showPrompts = !text && !busy && (pending.length > 0 || !hasMessages)
  const promptList = useRef<HTMLUListElement>(null)
  const [hasPromptsToLeft, setHasPromptsToLeft] = useState(false)
  const [hasPromptsToRight, setHasPromptsToRight] = useState(false)
  const updatePromptOverflow = useCallback(() => {
    const list = promptList.current
    const lastPrompt = list?.lastElementChild
    if (list && lastPrompt) {
      setHasPromptsToLeft(list.scrollLeft > 1)
      setHasPromptsToRight(lastPrompt.getBoundingClientRect().right > list.getBoundingClientRect().right + 1)
    }
  }, [])
  useLayoutEffect(() => {
    const list = promptList.current
    if (!showPrompts || !list) return
    updatePromptOverflow()
    const observer = new ResizeObserver(updatePromptOverflow)
    observer.observe(list)
    return () => observer.disconnect()
  }, [showPrompts, updatePromptOverflow])
  const [fileMatches, setFileMatches] = useState<AiAssistantContext[]>([])
  const [mentionIndex, setMentionIndex] = useState(0)
  const mention = /(?:^|\s)@([^\s@]*)$/.exec(text)
  const query = mention?.[1]
  const refs = useAppStore((s) => s.refs)
  const commits = useAppStore((s) => s.commits)
  const canAttachCurrent = useAppStore((s) =>
    (s.activeView === 'changes' && Boolean(s.selectedChange)) ||
    (s.activeView === 'history' && Boolean(s.selectedCommitHash)) ||
    (s.activeView === 'stash' && Boolean(s.selectedStashRef)) ||
    (s.assistantCurrentContext?.repoPath === repoPath && s.assistantCurrentContext.view === s.activeView))
  useEffect(() => {
    if (!focusPulse) return
    textarea.current?.focus()
    if (suggestedPrompt) setText((current) => current || suggestedPrompt)
  }, [focusPulse, suggestedPrompt])
  useEffect(() => {
    setMentionIndex(0)
    setFileMatches([])
    if (!query) return
    let live = true
    const timer = setTimeout(() => {
      void window.gitDesktop.fsSearchFiles(repoPath, query).then((result) => {
        if (live && result.ok) setFileMatches((result.data ?? []).slice(0, 4).map((entry) => ({ kind: 'file', path: entry.relPath })))
      }).catch(() => {})
    }, 150)
    return () => { live = false; clearTimeout(timer) }
  }, [query, repoPath])
  const branches = [...(refs?.localBranches ?? []), ...(refs?.remoteBranches ?? [])]
  const options: AiAssistantContext[] = query === undefined ? [] : [
    ...fileMatches,
    ...branches
      .filter((ref) => ref.name.toLowerCase().includes(query.toLowerCase())).slice(0, 3)
      .map((ref): AiAssistantContext => ({ kind: 'ref', name: ref.fullName })),
    ...commits.filter((commit) => commit.hash.startsWith(query) || commit.subject.toLowerCase().includes(query.toLowerCase())).slice(0, 3)
      .map((commit): AiAssistantContext => ({ kind: 'commit', hash: commit.hash })),
    ...(refs?.stashes ?? []).filter((stash) => stash.ref.includes(query)).slice(0, 2)
      .map((stash): AiAssistantContext => ({ kind: 'stash', ref: stash.ref }))
  ]
  const choose = (context: AiAssistantContext) => {
    if (pending.length >= MAX_ASSISTANT_CONTEXTS || query === undefined) return
    attachAssistantContext(context)
    setText((current) => current.slice(0, -(query.length + 1)))
  }
  const attachCurrent = () => {
    const state = useAppStore.getState()
    if (state.activeView === 'changes' && state.selectedChange) {
      const { path, staged } = state.selectedChange
      attachAssistantContext({ kind: 'change', path, staged })
    } else if (state.activeView === 'history' && state.selectedCommitHash) {
      attachAssistantContext({ kind: 'commit', hash: state.selectedCommitHash })
    } else if (state.activeView === 'stash' && state.selectedStashRef) {
      attachAssistantContext({ kind: 'stash', ref: state.selectedStashRef })
    } else if (state.assistantCurrentContext?.repoPath === repoPath &&
      state.assistantCurrentContext.view === state.activeView) {
      attachAssistantContext(state.assistantCurrentContext.context)
    }
  }
  const send = () => {
    const value = text.trim()
    if ((!value && !pending.length) || busy || !canSend) return
    onSend(value)
    setText('')
  }
  const fillPrompt = (prompt: string) => {
    setText(prompt)
    textarea.current?.focus()
  }
  const prompts = pending.length > 0
    ? [
        pending.some(({ context }) => context.kind === 'ciJob') ? t.ai.assistantDiagnose :
          pending.some(({ context }) => context.kind === 'reflog') ? t.ai.assistantRecover : t.ai.assistantExplain,
        t.ai.assistantReview
      ]
    : [t.ai.assistantExample1, t.ai.assistantExample2]
  const sendDisabled = !busy && ((!text.trim() && !pending.length) || !canSend)
  return (
    <div className="min-w-0">
      {showPrompts && (
        <div className="relative mb-1">
          <ul
            ref={promptList}
            aria-label={t.ai.assistantExamples}
            className="pointer-events-auto flex w-full min-w-0 gap-1.5 overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            onScroll={updatePromptOverflow}
            onWheel={(event) => {
              if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
                event.currentTarget.scrollLeft += event.deltaY
              }
            }}
          >
            {prompts.map((prompt) => (
              <li key={prompt} className="w-40 max-w-full shrink-0">
                <button type="button"
                  className="assistant-float-surface assistant-prompt-enter flex w-full items-center rounded-full border border-border-subtle px-2.5 py-1 text-left text-xs text-fg-secondary hover:bg-bg-hover hover:text-fg-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent [--glass-reflection:none]"
                  onClick={() => fillPrompt(prompt)}>
                  <span className="truncate">{prompt}</span>
                </button>
              </li>
            ))}
          </ul>
          {hasPromptsToLeft && (
            <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 z-10 w-5 bg-gradient-to-r from-bg-app to-transparent" />
          )}
          {hasPromptsToRight && (
            <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 z-10 w-5 bg-gradient-to-l from-bg-app to-transparent" />
          )}
        </div>
      )}
      <div className="assistant-float-surface pointer-events-auto rounded-[22px] border border-border-subtle px-2.5 pb-2 pt-3 shadow-[0_2px_5px_#0f172a14,0_8px_20px_-3px_#0f172a29] transition-colors focus-within:border-border-default dark:shadow-[0_2px_6px_#0000004d,0_8px_20px_-3px_#00000066]">
        {pending.length > 0 && <div className="mb-1.5 flex max-h-20 flex-wrap gap-1 overflow-auto">
          {pending.map((item, index) => <button key={index} type="button"
            className="inline-flex max-w-full items-center gap-1 rounded-md border border-border-subtle bg-bg-sidebar px-1.5 py-0.5 text-2xs text-fg-secondary hover:bg-bg-hover hover:text-fg-primary"
            title={assistantContextLabel(item.context)}
            onClick={() => useAiAssistantStore.getState().removeAttachment(repoPath, item)}>
            <span className="truncate">{assistantContextLabel(item.context)}</span><X className="h-3 w-3 shrink-0" />
          </button>)}
        </div>}
        {pending.length >= MAX_ASSISTANT_CONTEXTS && <div className="mb-1 text-2xs text-fg-muted">
          {fmt(t.ai.assistantAttachmentLimit, { count: MAX_ASSISTANT_CONTEXTS })}
        </div>}
        <textarea
          ref={textarea}
          rows={2}
          maxLength={MAX_INPUT}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (options.length && pending.length < MAX_ASSISTANT_CONTEXTS && !e.nativeEvent.isComposing) {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                setMentionIndex((index) => (index + options.length + (e.key === 'ArrowDown' ? 1 : -1)) % options.length)
                return
              }
              if (e.key === 'Enter' || e.key === 'Tab') {
                e.preventDefault()
                choose(options[mentionIndex % options.length])
                return
              }
              if (e.key === 'Escape' && query !== undefined) {
                e.stopPropagation()
                setText((current) => current.slice(0, -(query.length + 1)))
                return
              }
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              send()
            }
          }}
          placeholder={t.ai.assistantPlaceholder}
          aria-label={t.ai.assistantPlaceholder}
          className="block max-h-[8.5em] min-h-[3em] w-full resize-none bg-transparent px-1 text-sm text-fg-primary placeholder:text-fg-muted focus:outline-none [field-sizing:content]"
        />
        {options.length > 0 && pending.length < MAX_ASSISTANT_CONTEXTS && <div className="max-h-28 overflow-auto rounded border border-border-subtle">
          {options.map((option, index) => <button key={JSON.stringify(option)} type="button"
            className={cn('block w-full truncate px-2 py-1 text-left text-xs hover:bg-bg-hover', index === mentionIndex % options.length && 'bg-bg-selected')}
            onClick={() => choose(option)}>{assistantContextLabel(option)}</button>)}
        </div>}
        <div className="assistant-composer-bar mt-1.5 flex min-w-0 items-center gap-1.5">
          <button type="button" title={t.ai.attachCurrent} aria-label={t.ai.attachCurrent}
            className="ui-press flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-fg-secondary hover:bg-bg-hover hover:text-fg-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:opacity-40" onClick={attachCurrent}
            disabled={!canAttachCurrent || pending.length >= MAX_ASSISTANT_CONTEXTS}><Plus className="h-4 w-4" /></button>
          <div className="ml-auto flex min-w-0 items-center gap-0.5">
            <AssistantModelControls repoKey={repoKey} busy={busy} />
          </div>
          <AppTooltip side="top" content={busy ? t.ai.stop : t.ai.assistantSendShortcut}>
            <button
              type="button"
              aria-label={busy ? t.ai.stop : t.ai.send}
              aria-disabled={sendDisabled}
              onClick={busy ? onStop : send}
              className={cn(
                'flex h-8 w-8 shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg-elevated',
                sendDisabled ? 'bg-bg-hover text-fg-muted' : 'ui-press bg-fg-primary text-bg-elevated hover:bg-fg-secondary'
              )}
            >
              {busy ? <Square className="h-3 w-3 fill-current" /> : <ArrowUp className="h-4 w-4" strokeWidth={2.25} />}
            </button>
          </AppTooltip>
        </div>
        {usesAcp && (
          <p className="mt-1 break-words px-1 text-center text-2xs leading-relaxed text-fg-muted" title={t.ai.acpScope}>
            {t.ai.acpPrivacy}
          </p>
        )}
      </div>
    </div>
  )
})

const PlanCard = React.memo(function PlanCard({
  plan,
  disabled,
  onRun,
  onDismiss,
  onDiagnose
}: {
  plan: AiPlan
  disabled: boolean
  onRun: () => void
  onDismiss: () => void
  onDiagnose?: () => void
}) {
  const { t } = useI18n()
  const [riskAccepted, setRiskAccepted] = useState(false)
  const dangerous = plan.steps.some(isDangerousPlanStep)
  const pending = plan.status === 'pending'

  const stepState = (index: number): 'done' | 'failed' | 'skipped' | 'idle' => {
    if (plan.status === 'done') return 'done'
    if (plan.status === 'failed' && plan.failedStep !== undefined) {
      if (index < plan.failedStep) return 'done'
      if (index === plan.failedStep) return 'failed'
      return 'skipped'
    }
    return 'idle'
  }

  return (
    <div className="mt-2 rounded-lg border border-border-default bg-bg-app">
      <div className="border-b border-border-subtle px-3 py-2">
        <div className="text-2xs font-semibold uppercase tracking-wide text-fg-muted">{t.ai.planTitle}</div>
        {plan.summary && <div className="mt-0.5 text-xs text-fg-primary">{plan.summary}</div>}
      </div>
      <ol className="space-y-1.5 px-3 py-2">
        {plan.steps.map((step, i) => {
          const state = stepState(i)
          const risky = isDangerousPlanStep(step)
          return (
            <li key={i} className="flex items-start gap-2">
              <span className="mt-0.5 shrink-0">
                {state === 'done' ? (
                  <Check className="h-3.5 w-3.5 text-status-added" />
                ) : state === 'failed' ? (
                  <XCircle className="h-3.5 w-3.5 text-status-deleted" />
                ) : plan.status === 'running' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-fg-muted" />
                ) : (
                  <CircleDashed className="h-3.5 w-3.5 text-fg-subtle" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <code
                  className={cn(
                    'block break-all font-code text-xs',
                    risky ? 'text-status-deleted' : 'text-fg-primary',
                    state === 'skipped' && 'opacity-50'
                  )}
                >
                  {describeStep(step)}
                </code>
                {((step.kind === 'commit' && step.body) || (step.kind === 'createTag' && step.message)) && (
                  <pre className="selectable mt-1 whitespace-pre-wrap break-words font-code text-xs text-fg-primary">
                    {step.kind === 'commit' ? step.body : step.kind === 'createTag' ? step.message : null}
                  </pre>
                )}
                {step.reason && <div className="text-2xs leading-relaxed text-fg-muted">{step.reason}</div>}
              </div>
            </li>
          )
        })}
      </ol>
      {plan.status === 'failed' && (
        <div className="space-y-2 border-t border-border-subtle px-3 py-2">
          {plan.error && (
            <p className="text-2xs leading-relaxed text-status-deleted [overflow-wrap:anywhere]">
              {plan.error}
            </p>
          )}
          {!disabled && onDiagnose && (
            <div className="flex justify-end">
              <Button size="xs" onClick={onDiagnose}>
                <Bot className="h-3 w-3 text-accent" />
                {t.ai.assistantDiagnoseShort}
              </Button>
            </div>
          )}
        </div>
      )}
      {pending && (
        <div className="space-y-2 border-t border-border-subtle px-3 py-2">
          {dangerous && (
            <div className="space-y-1.5">
              <p className="flex items-start gap-1.5 text-2xs leading-relaxed text-status-deleted">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {t.ai.planDangerWarning}
              </p>
              <AppCheckbox
                checked={riskAccepted}
                onCheckedChange={setRiskAccepted}
                label={t.ai.planDangerAccept}
              />
            </div>
          )}
          <div className="flex items-center justify-end gap-1.5">
            <Button size="xs" variant="ghost" onClick={onDismiss} disabled={disabled}>
              {t.ai.planDismiss}
            </Button>
            <Button
              size="xs"
              variant={dangerous ? 'danger' : 'primary'}
              disabled={disabled || (dangerous && !riskAccepted)}
              onClick={onRun}
            >
              <Play className="h-3 w-3" />
              {t.ai.planRun}
            </Button>
          </div>
        </div>
      )}
      {plan.status === 'dismissed' && (
        <p className="border-t border-border-subtle px-3 py-1.5 text-2xs text-fg-muted">{t.ai.planDismissed}</p>
      )}
      {plan.status === 'done' && (
        <p className="border-t border-border-subtle px-3 py-1.5 text-2xs text-status-added">{t.ai.planDone}</p>
      )}
    </div>
  )
})

const MessageView = React.memo(function MessageView({
  message,
  planDisabled,
  onRunPlan,
  onDismissPlan,
  onResend,
  onDiagnose,
  onReference,
  onTerminal,
  bareForgeReferences,
  ciLogReferences,
  canRegenerate
}: {
  message: AiAssistantMessage
  planDisabled: boolean
  onRunPlan: (id: string) => void
  onDismissPlan: (id: string) => void
  onResend: (id: string, text: string) => void
  onDiagnose: (plan: AiPlan) => void
  onReference: (reference: string) => boolean
  onTerminal: (command: string) => void
  bareForgeReferences: boolean
  ciLogReferences: boolean
  canRegenerate: boolean
}) {
  const { t, locale, fmt } = useI18n()
  const pushToast = useAppStore((s) => s.pushToast)
  const [editing, setEditing] = useState<string | null>(null)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [reasoningOpen, setReasoningOpen] = useState(false)

  const copyUserMessage = async () => {
    try {
      await window.gitDesktop.copyToClipboard(message.content)
      pushToast({ kind: 'success', title: t.toast.copied })
    } catch {
      pushToast({ kind: 'error', title: t.ai.copyReplyFailed })
    }
  }

  if (message.role === 'user') {
    return (
      <div className="group/msg flex flex-col items-end">
        <div
          className={cn(
            'selectable max-w-[85%] whitespace-pre-wrap rounded-2xl bg-bg-selected px-3 py-2 text-xs leading-relaxed text-fg-primary [overflow-wrap:anywhere]',
            editing !== null && 'w-[85%]'
          )}
        >
          {message.contexts?.map((context, index) => (
            <button
              type="button"
              key={index}
              className="mb-1 mr-1 max-w-full truncate rounded-md border border-border-subtle bg-bg-app px-1.5 py-0.5 text-2xs text-accent hover:bg-bg-hover"
              onClick={() => jumpToAssistantContext(context)}
            >
              {assistantContextLabel(context)}
            </button>
          ))}
          {editing === null ? (
            <div>{message.content}</div>
          ) : (
            <div className="space-y-2">
              <textarea
                autoFocus
                rows={3}
                maxLength={MAX_INPUT}
                value={editing}
                className="block w-full resize-none rounded-md border border-border-default bg-bg-app p-1.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                onChange={(event) => setEditing(event.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    if (!planDisabled && editing.trim()) {
                      onResend(message.id, editing)
                      setEditing(null)
                    }
                  } else if (e.key === 'Escape') {
                    setEditing(null)
                  }
                }}
              />
              <div className="flex items-center justify-end gap-1.5">
                <Button size="xs" variant="ghost" onClick={() => setEditing(null)}>
                  {t.ai.close}
                </Button>
                <Button
                  size="xs"
                  variant="primary"
                  disabled={planDisabled || !editing.trim()}
                  onClick={() => {
                    onResend(message.id, editing)
                    setEditing(null)
                  }}
                >
                  {t.ai.send}
                </Button>
              </div>
            </div>
          )}
        </div>
        {editing === null && (
          <div className="mt-1 flex items-center justify-end gap-0.5 text-2xs text-fg-subtle opacity-0 transition-opacity duration-150 group-hover/msg:opacity-100 focus-within:opacity-100">
            <span className="mr-1 leading-none -translate-y-[0.5px] tabular-nums">{formatClockTime(message.createdAt)}</span>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="w-6 px-0"
              title={t.ai.copyMessage}
              aria-label={t.ai.copyMessage}
              onClick={() => void copyUserMessage()}
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
            {!planDisabled && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="w-6 px-0"
                title={t.ai.assistantEdit}
                aria-label={t.ai.assistantEdit}
                onClick={() => setEditing(message.content)}
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            )}
          </div>
        )}
      </div>
    )
  }
  const text = stripThinking(message.content)
  const reasoning = message.reasoning?.trim()
  const permissionLabels = {
    allowed: t.ai.acpAllowed, rejected: t.ai.acpRejected,
    blocked_by_policy: t.ai.acpBlocked, cancelled: t.ai.acpCancelled
  }
  const plan = message.plan
  let copyText = text
  if (plan) {
    const steps = plan.steps.map((step, index) => {
      const command = `${index + 1}. ${describeStep(step)}`
      return step.reason ? `${command}\n   ${step.reason}` : command
    })
    copyText = [text, `### ${t.ai.planTitle}`, plan.summary, steps.join('\n')]
      .filter(Boolean)
      .join('\n\n')
  }
  const toolsSummary = message.tools?.length
    ? message.durationMs !== undefined
      ? `${formatDurationLabel(message.durationMs, locale)} · ${fmt(t.ai.assistantCheckedCount, { count: message.tools.length })}`
      : fmt(t.ai.assistantCheckedCount, { count: message.tools.length })
    : ''
  return (
    <div className="group/msg min-w-0">
      {reasoning && (
        <div className="mb-2">
          <button type="button" aria-expanded={reasoningOpen} onClick={() => setReasoningOpen((open) => !open)}
            className="-ml-1.5 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-2xs text-fg-muted transition-colors hover:bg-bg-hover hover:text-fg-secondary">
            <span>{t.ai.acpThink}</span>
            <ChevronRight aria-hidden="true" className={cn('h-3 w-3 shrink-0 text-fg-subtle transition-transform duration-150', reasoningOpen && 'rotate-90')} />
          </button>
          {reasoningOpen && (
            <div className="selectable mt-1.5 whitespace-pre-wrap text-2xs text-fg-muted [overflow-wrap:anywhere]">{reasoning}</div>
          )}
        </div>
      )}
      {message.permissions?.map((entry) => (
        <div key={entry.id} className="mb-2 rounded-md border border-border-subtle px-2 py-1.5 text-2xs">
          <details>
            <summary className="flex cursor-pointer items-start gap-1.5 [overflow-wrap:anywhere]">
              <span className="flex h-[1lh] shrink-0 items-center">
                {entry.outcome === 'allowed' ? <Check className="h-3.5 w-3.5 text-status-added" /> :
                  <ShieldAlert className={cn('h-3.5 w-3.5', entry.outcome === 'blocked_by_policy' ? 'text-status-deleted' : 'text-fg-muted')} />}
              </span>
              <span className="min-w-0 flex-1">{entry.reason === 'plan_required' ? t.ai.acpPlanRequired : permissionLabels[entry.outcome]}</span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
            </summary>
            <p className="mt-1 text-fg-muted [overflow-wrap:anywhere]">{entry.title}</p>
            {entry.command && (
              <div className="mt-1 flex min-w-0 items-start gap-1">
                <code className="selectable min-w-0 flex-1 whitespace-pre-wrap font-code [overflow-wrap:anywhere]">{entry.command}</code>
                <CopyAiReplyButton text={entry.command} />
              </div>
            )}
          </details>
        </div>
      ))}
      {message.tools && message.tools.length > 0 && (
        <div className="mb-2">
          <button
            type="button"
            aria-expanded={toolsOpen}
            onClick={() => setToolsOpen((open) => !open)}
            className="-ml-1.5 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-2xs text-fg-muted transition-colors hover:bg-bg-hover hover:text-fg-secondary"
          >
            <span>{toolsSummary}</span>
            <ChevronRight
              className={cn(
                'h-3 w-3 shrink-0 text-fg-subtle transition-transform duration-150',
                toolsOpen && 'rotate-90'
              )}
            />
          </button>
          {toolsOpen && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {message.tools.map((label, i) => (
                <span
                  key={`${label}-${i}`}
                  className="inline-flex h-5 items-center gap-1 rounded-md border border-border-subtle bg-bg-sidebar px-1.5 font-mono text-[11px] leading-none text-fg-secondary"
                >
                  <Wrench className="h-3 w-3 shrink-0 text-fg-subtle" aria-hidden="true" />
                  <span>{label}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
      {text && (
        <div className="selectable text-xs">
          <MarkdownBody
            content={text}
            onReference={onReference}
            onTerminalCommand={onTerminal}
            bareForgeReferences={bareForgeReferences}
            ciLogReferences={ciLogReferences}
          />
        </div>
      )}
      {plan && (
        <PlanCard
          plan={plan}
          disabled={planDisabled}
          onRun={() => onRunPlan(message.id)}
          onDismiss={() => onDismissPlan(message.id)}
          onDiagnose={() => onDiagnose(plan)}
        />
      )}
      {(copyText || canRegenerate) && (
        <div className="mt-1.5 flex items-center gap-0.5 text-2xs text-fg-subtle opacity-0 transition-opacity duration-150 group-hover/msg:opacity-100 focus-within:opacity-100">
          {copyText && <CopyAiReplyButton text={copyText} />}
          {canRegenerate && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="w-6 px-0"
              onClick={() => onResend('', '')}
              title={t.ai.regenerate}
              aria-label={t.ai.regenerate}
            >
              <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          )}
          <span className="ml-1 leading-none -translate-y-[0.5px] tabular-nums">{formatClockTime(message.createdAt)}</span>
        </div>
      )}
    </div>
  )
})

export function AssistantPanel() {
  const { t, locale } = useI18n()
  const repoPath = useAppStore((s) => s.settings.activeRepoPath)
  const isIslands = useAppStore((s) => s.settings.layoutMode === 'islands')
  const repoDisabled = useAppStore((s) =>
    !s.settings.ai.enabled || !repoPath || s.settings.ai.disabledRepos.includes(aiRepoKey(repoPath))
  )
  const setAssistantOpen = useAppStore((s) => s.setAssistantOpen)

  // The conversation and its running reply live in the store: closing the panel only hides them
  const repoKey = repoPath ? aiRepoKey(repoPath) : ''
  const chat = useAiAssistantStore((s) => s.chats[repoKey] ?? EMPTY_ASSISTANT_CHAT)
  const { messages, busy, activity, runningPlan, error, loaded, selection } = chat
  const usesAcp = useAppStore((s) => {
    const ai = s.settings.ai
    const id = selection?.providerId ?? (ai.featureProviders.assistant || ai.defaultProviderId)
    return ai.providers.some((item) => item.id === id && item.kind === 'acp')
  })
  const canSend = loaded && !runningPlan && !chat.deletingThread && (usesAcp || !selection || Boolean(selection.model))
  const activityText = {
    waiting: t.ai.assistantWaiting,
    active: t.ai.assistantThinking,
    delayed: t.ai.assistantDelayed,
    loadingModels: t.ai.modelsLoading,
    tool: t.ai.assistantReading
  }[activity ?? 'waiting']
  const [rename, setRename] = useState<string | null>(null)
  const [isCompact, setIsCompact] = useState(false)
  const [outlineOpen, setOutlineOpen] = useState(false)
  const [activeTurnId, setActiveTurnId] = useState<string | null>(null)
  const [showScrollBottom, setShowScrollBottom] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLDivElement>(null)

  const turns = useMemo(() => buildTurns(messages), [messages])
  const showOutlineRail = !repoDisabled && !isCompact && turns.length >= 2

  const updateScrollState = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    setShowScrollBottom(el.scrollHeight - el.scrollTop - el.clientHeight > 120)
    const nodes = el.querySelectorAll<HTMLElement>('[data-turn-id]')
    if (nodes.length === 0) {
      setActiveTurnId(null)
      return
    }
    const containerTop = el.getBoundingClientRect().top
    let current = nodes[0].dataset.turnId ?? null
    for (const node of nodes) {
      if (node.getBoundingClientRect().top - containerTop <= 48) {
        current = node.dataset.turnId ?? current
      } else {
        break
      }
    }
    setActiveTurnId(current)
  }, [])

  useEffect(() => {
    const el = bodyRef.current
    if (!el) return
    const sync = (width: number) => {
      const compact = width < OUTLINE_COLLAPSE_WIDTH
      setIsCompact(compact)
      if (!compact) setOutlineOpen(false)
    }
    sync(el.getBoundingClientRect().width)
    const observer = new ResizeObserver(([entry]) => sync(entry.contentRect.width))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (repoPath && !chat.loaded) void useAiAssistantStore.getState().load(repoPath)
  }, [repoPath, chat.loaded])
  useEffect(() => {
    setRename(null)
    setOutlineOpen(false)
  }, [repoPath, chat.activeThreadId])

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
    const frame = requestAnimationFrame(updateScrollState)
    return () => cancelAnimationFrame(frame)
  }, [messages, updateScrollState])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const composer = composerRef.current
    let previousHeight = el.clientHeight
    let previousComposerHeight = composer?.offsetHeight ?? 0
    let raf = 0
    const onScroll = () => {
      if (raf) return
      raf = requestAnimationFrame(() => {
        raf = 0
        updateScrollState()
      })
    }
    const observer = new ResizeObserver(() => {
      const height = el.clientHeight
      const composerHeight = composer?.offsetHeight ?? 0
      bodyRef.current?.style.setProperty('--assistant-composer-height', `${composerHeight}px`)
      const spaceLost = previousHeight - height + composerHeight - previousComposerHeight
      if (spaceLost > 0 && el.scrollHeight - el.scrollTop - height <= spaceLost + 2) {
        el.scrollTop = el.scrollHeight
      }
      previousHeight = height
      previousComposerHeight = composerHeight
      onScroll()
    })
    observer.observe(el)
    if (composer) observer.observe(composer)
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', onScroll)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [repoDisabled, updateScrollState])

  const jumpToTurn = useCallback((turnId: string) => {
    const el = scrollRef.current
    if (!el) return
    const target = Array.from(el.querySelectorAll<HTMLElement>('[data-turn-id]')).find(
      (node) => node.dataset.turnId === turnId
    )
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' })
      setActiveTurnId(turnId)
    }
  }, [])

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [])

  const send = useCallback(
    (content: string) => {
      if (repoPath) useAiAssistantStore.getState().send(repoPath, content, locale)
    },
    [repoPath, locale]
  )

  const stop = useCallback(() => {
    if (repoPath) useAiAssistantStore.getState().stop(repoPath)
  }, [repoPath])

  const handleRunPlan = useCallback(
    (id: string) => {
      if (repoPath) void useAiAssistantStore.getState().runPlan(repoPath, id, locale)
    },
    [repoPath, locale]
  )

  const dismissPlan = useCallback(
    (id: string) => {
      if (repoPath) useAiAssistantStore.getState().dismissPlan(repoPath, id)
    },
    [repoPath]
  )

  const deleteThreadById = useCallback((threadId: string) => {
    if (!repoPath) return
    const target = useAiAssistantStore.getState().chats[repoKey]?.threads.find((thread) => thread.id === threadId)
    if (!target) return
    useAppStore.getState().openConfirm({
      title: t.ai.assistantDelete,
      description: target.acpSession || usesAcp
        ? `${target.title || t.ai.assistantUntitled} · ${t.ai.acpDeleteConfirm}`
        : target.title || t.ai.assistantUntitled,
      confirmLabel: t.ai.assistantDelete,
      danger: true,
      onConfirm: () => useAiAssistantStore.getState().deleteThread(repoPath, threadId, locale)
    })
  }, [repoPath, repoKey, locale, usesAcp, t.ai.assistantDelete, t.ai.assistantUntitled, t.ai.acpDeleteConfirm])

  const clear = () => {
    if (chat.activeThreadId) deleteThreadById(chat.activeThreadId)
  }
  const resend = useCallback((id: string, text: string) => {
    if (!repoPath) return
    const store = useAiAssistantStore.getState()
    const latest = store.chats[repoKey]?.messages.slice().reverse().find((message) => message.role === 'user')
    if (id) store.send(repoPath, text, locale, id)
    else if (latest) store.send(repoPath, latest.content, locale, latest.id)
  }, [repoPath, repoKey, locale])
  const diagnose = useCallback((plan: AiPlan) => {
    const step = plan.steps[plan.failedStep ?? 0]
    send(`${t.ai.assistantDiagnose}\n\n${step ? describeStep(step) : ''}\n${(plan.error ?? '').slice(0, MAX_INPUT)}`)
  }, [send, t.ai.assistantDiagnose])
  const openReference = useCallback((reference: string) => {
    const ciLine = /^L([1-9]\d{0,6})$/.exec(reference)
    const app = useAppStore.getState()
    if (ciLine && app.activeView === 'ci' && repoPath) {
      useAppStore.setState({ assistantCiLogJump: { repoPath, line: Number(ciLine[1]), seq: Date.now() } })
      return true
    }
    if (/^[a-f\d]{7,64}$/i.test(reference)) {
      jumpToAssistantContext({ kind: 'commit', hash: reference })
      return true
    }
    const item = /^(?:(PR|Issue)\s+)?#(\d+)$/i.exec(reference)
    const itemKind = item?.[1] ? (item[1].toLowerCase() === 'pr' ? 'pr' : 'issue')
      : app.activeView === 'prs' ? 'pr' : app.activeView === 'issues' ? 'issue' : undefined
    if (item && itemKind && app.forgeTarget && Number.isSafeInteger(Number(item[2])) && Number(item[2]) > 0) {
      jumpToAssistantContext({ kind: 'forgeItem', target: assistantForgeKey(app.forgeTarget), itemKind, number: Number(item[2]) })
      return true
    }
    const file = /^((?:[\w.@()-]+\/)*[\w.@()-]+(?:\.[\w-]+))(?::([1-9]\d*)(?:[-–]([1-9]\d*))?)?$/.exec(reference)
    if (!file || file[1].split('/').some((segment) => segment === '..' || segment.toLowerCase() === '.git')) return false
    const startLine = file[2] ? Number(file[2]) : undefined
    const endLine = file[3] ? Number(file[3]) : undefined
    jumpToAssistantContext({
      kind: 'file',
      path: file[1],
      startLine,
      endLine: startLine && endLine && endLine >= startLine ? endLine : undefined
    })
    return true
  }, [repoPath])
  const canResolveBareForgeRef = useAppStore((s) => Boolean(s.forgeTarget && (s.activeView === 'prs' || s.activeView === 'issues')))
  const canResolveCiLogRef = useAppStore((s) => s.activeView === 'ci')
  const insertTerminal = useCallback((command: string) => {
    if (!repoPath || /[\x00-\x1f\x7f-\x9f]/.test(command) || !command.trim()) return
    useAppStore.setState({ logDrawerOpen: true, bottomDrawerTab: 'terminal', assistantTerminalInsert: { repoPath, command } })
  }, [repoPath])

  return (
    <aside
      className={cn(
        // Width and the Islands gap come from the resizable wrapper in App.tsx
        'flex h-full w-full flex-col bg-bg-app',
        isIslands ? 'island-card' : 'border-l border-border-subtle'
      )}
    >
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-3">
        <span className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-fg-primary">
          <Bot className="h-4 w-4 shrink-0 text-accent" />
          <span className="truncate">{t.ai.assistantTitle}</span>
        </span>
        <span className="flex shrink-0 items-center gap-0.5">
          {!repoDisabled && isCompact && turns.length >= 2 && (
            <Button
              size="xs"
              variant="ghost"
              className={outlineOpen ? 'bg-bg-selected text-accent' : undefined}
              title={t.ai.assistantOutline}
              aria-label={t.ai.assistantOutline}
              aria-expanded={outlineOpen}
              onClick={() => setOutlineOpen((open) => !open)}
            >
              <List className="h-3.5 w-3.5" />
            </Button>
          )}
          <Button size="xs" variant="ghost" title={t.ai.assistantNewThread} disabled={!loaded || repoDisabled || busy || runningPlan}
            onClick={() => repoPath && useAiAssistantStore.getState().switchThread(repoPath, null)}>
            <Plus className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="xs"
            variant="ghost"
            onClick={clear}
            disabled={busy || runningPlan || !chat.activeThreadId}
            title={t.ai.assistantDelete}
            aria-label={t.ai.assistantDelete}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
          <Button size="xs" variant="ghost" onClick={() => setAssistantOpen(false)} title={t.ai.close}>
            <X className="h-3.5 w-3.5" />
          </Button>
        </span>
      </div>
      {!repoDisabled && chat.threads.length > 0 && (
        <div className="flex shrink-0 items-center gap-1 border-b border-border-subtle px-2.5 py-1.5">
          {rename === null ? (
            <ThreadSwitcher
              threads={chat.threads}
              activeThreadId={chat.activeThreadId}
              disabled={busy || runningPlan}
              onSelect={(id) => repoPath && useAiAssistantStore.getState().switchThread(repoPath, id)}
              onDelete={deleteThreadById}
              onStartRename={() =>
                setRename(chat.threads.find((thread) => thread.id === chat.activeThreadId)?.title ?? '')
              }
            />
          ) : (
            <form
              className="flex min-w-0 flex-1 items-center gap-1"
              onSubmit={(event) => {
                event.preventDefault()
                if (repoPath) useAiAssistantStore.getState().renameThread(repoPath, rename)
                setRename(null)
              }}
            >
              <input
                autoFocus
                maxLength={100}
                aria-label={t.ai.assistantRename}
                value={rename}
                onChange={(event) => setRename(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setRename(null)
                }}
                className="h-7 min-w-0 flex-1 rounded-md border border-border-default bg-bg-app px-2 text-xs text-fg-primary focus:border-accent focus:outline-none"
              />
              <Button type="submit" size="xs" variant="primary" title={t.ai.send} aria-label={t.ai.send}>
                <Check className="h-3.5 w-3.5" />
              </Button>
              <Button type="button" size="xs" variant="ghost" title={t.ai.close} aria-label={t.ai.close} onClick={() => setRename(null)}>
                <X className="h-3.5 w-3.5" />
              </Button>
            </form>
          )}
        </div>
      )}

      <div ref={bodyRef} className="relative flex min-h-0 flex-1 overflow-hidden">
        {showOutlineRail && (
          <div className="absolute left-0 top-0 z-10 flex [bottom:var(--assistant-composer-height,0px)]">
            <TurnOutlineRail turns={turns} activeTurnId={activeTurnId} onJump={jumpToTurn} />
          </div>
        )}

        {!repoDisabled && isCompact && outlineOpen && turns.length >= 2 && (
          <TurnOutlinePopover
            turns={turns}
            activeTurnId={activeTurnId}
            onJump={jumpToTurn}
            onClose={() => setOutlineOpen(false)}
          />
        )}

        <div ref={scrollRef} className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden">
          <div className="flex min-h-full flex-col">
            <div className={cn('flex grow flex-col gap-4 px-3 py-3', showOutlineRail && 'pl-8')}>
              {repoDisabled ? (
                <p className="text-xs leading-relaxed text-fg-muted">{t.ai.generateRepoDisabled}</p>
              ) : messages.length === 0 && loaded ? (
                <div className="flex grow flex-col items-center justify-center px-6 text-center">
                  <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl border border-border-subtle bg-accent-soft text-accent">
                    <Bot className="h-5 w-5" />
                  </div>
                  <h3 className="text-sm font-semibold text-fg-primary">{t.ai.assistantEmptyTitle}</h3>
                  <p className="mt-1.5 max-w-[260px] text-xs leading-relaxed text-fg-muted">
                    {t.ai.assistantEmpty}
                  </p>
                </div>
              ) : (
                messages.map((m) => (
                  <div
                    key={m.id}
                    data-turn-id={m.role === 'user' ? m.id : undefined}
                    className={m.role === 'user' ? 'scroll-mt-3' : undefined}
                  >
                    <MessageView
                      message={m}
                      planDisabled={busy || runningPlan}
                      onRunPlan={handleRunPlan}
                      onDismissPlan={dismissPlan}
                      onResend={resend}
                      onDiagnose={diagnose}
                      onReference={openReference}
                      onTerminal={insertTerminal}
                      bareForgeReferences={canResolveBareForgeRef}
                      ciLogReferences={canResolveCiLogRef}
                      canRegenerate={m.role === 'assistant' && m === messages[messages.length - 1] && !busy && !runningPlan}
                    />
                  </div>
                ))
              )}
              {busy && (
                <div role="status" className="flex items-start gap-2 text-2xs text-fg-muted">
                  <span className="flex h-[1lh] shrink-0 items-center">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                  </span>
                  {chat.pendingPermissions.length ? t.ai.acpPending : activityText}
                </div>
              )}
              {error && (
                <div className="flex flex-wrap items-center gap-2">
                  <p role="alert" className="text-xs leading-relaxed text-status-deleted [overflow-wrap:anywhere]">{error}</p>
                  {canSend && !busy && !repoDisabled && (
                    <Button size="xs" variant="ghost" onClick={() => resend('', '')}>
                      {t.ai.assistantRetry}
                    </Button>
                  )}
                </div>
              )}
            </div>

            {!repoDisabled && repoPath && (
              // The sticky footer stays in the scroll flow so the last message can clear it.
              <div ref={composerRef} className="pointer-events-none sticky bottom-0 z-20 shrink-0 px-3 pb-2.5">
                {showScrollBottom && messages.length > 0 && (
                  <button
                    type="button"
                    title={t.ai.assistantScrollBottom}
                    aria-label={t.ai.assistantScrollBottom}
                    onClick={scrollToBottom}
                    className="assistant-float-surface pointer-events-auto absolute bottom-full left-1/2 mb-2 flex h-8 w-8 -translate-x-1/2 items-center justify-center rounded-full border border-border-default text-fg-secondary shadow-[var(--shadow-island)] transition-colors hover:text-fg-primary"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                )}
                <AssistantComposer
                  key={`${repoKey}:${chat.activeThreadId ?? ''}`}
                  repoKey={repoKey}
                  repoPath={repoPath}
                  busy={busy}
                  canSend={canSend}
                  usesAcp={usesAcp}
                  onSend={send}
                  onStop={stop}
                />
              </div>
            )}
          </div>
        </div>
      </div>
    </aside>
  )
}
