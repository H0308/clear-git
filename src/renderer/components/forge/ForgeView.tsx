import { assistantForgeKey } from '@shared/ai-types'
import {
  AssistantMenuItem,
  attachAndSendAssistantContext,
  attachAssistantContext,
  useAssistantAvailable
} from '@renderer/components/ai/AssistantContextAction'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Copy,
  ExternalLink,
  FileDiff,
  GitBranch,
  GitMerge,
  GitPullRequest,
  KeyRound,
  Loader2,
  MessageSquare,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Reply,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  XCircle
} from 'lucide-react'
import type {
  ForgeChangedFile,
  ForgeComment,
  ForgeIssue,
  ForgeIssueDetail,
  ForgeItemStateFilter,
  ForgeLabel,
  ForgePullRequest,
  ForgePullRequestDetail,
  ForgeRepoTarget,
  ForgeUpdatedItem,
  ForgeUser
} from '@shared/forge-types'
import {
  describeForgeLoadError,
  readForgeViewSnapshot,
  saveForgeViewSnapshot,
  useForgeViewKey,
  type ForgeLoadError
} from './forgeViewCache'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { LIST_PANE_MIN_PX, usePanelMinSize } from '@renderer/hooks/usePanelMinSize'
import { CompactSearchBox } from '@renderer/components/ui/CompactSearchBox'
import { formatRelativeTime } from '@renderer/i18n'
import { Button } from '@renderer/components/ui/primitives'
import { DialogCloseButton } from '@renderer/components/modals/DialogCloseButton'
import { MarkdownBody } from '@renderer/components/ui/MarkdownBody'
import { FileTypeIcon } from '@renderer/components/ui/FileTypeIcon'
import { FixedContextMenu } from '@renderer/components/ui/FixedContextMenu'
import { OpenWorkingFileButton } from '@renderer/components/files/OpenWorkingFileButton'
import { ForgeAccountSwitcher } from '@renderer/components/forge/ForgeAccountSwitcher'
import { MentionTextarea, type ForgeRefSuggestion } from '@renderer/components/forge/MentionTextarea'
import { cn, getRepoGradient } from '@renderer/utils/cn'

/** Items per PR / Issue list request */
const FORGE_LIST_PAGE_SIZE = 40
/** Start loading the next page once the list's end is this close (px) */
const FORGE_LOAD_MORE_THRESHOLD = 240

/** Pages can overlap when items get updated between requests (lists are sorted by update time) */
function appendUniqueByNumber<T extends { number: number }>(prev: T[], next: T[]): T[] {
  const seen = new Set(prev.map((item) => item.number))
  return [...prev, ...next.filter((item) => !seen.has(item.number))]
}

function buildCreateIssueWebUrl(target: ForgeRepoTarget, title?: string, body?: string): string {
  const base = target.webUrl.replace(/\/+$/, '')
  const url = target.provider === 'gitlab' ? `${base}/-/issues/new` : `${base}/issues/new`
  const params = new URLSearchParams()
  if (title?.trim()) {
    params.set(target.provider === 'gitlab' ? 'issue[title]' : 'title', title.trim())
  }
  if (body?.trim()) {
    params.set(target.provider === 'gitlab' ? 'issue[description]' : 'body', body.trim())
  }
  const qs = params.toString()
  return qs ? `${url}?${qs}` : url
}

function buildCreatePrWebUrl(target: ForgeRepoTarget): string {
  const base = target.webUrl.replace(/\/+$/, '')
  if (target.provider === 'gitlab') return `${base}/-/merge_requests/new`
  if (target.provider === 'gitee') return `${base}/pulls/new`
  return `${base}/compare`
}

export const ForgeUserAvatar = React.memo(function ForgeUserAvatar({
  user,
  size = 'sm'
}: {
  user: ForgeUser
  size?: 'xs' | 'sm' | 'md'
}) {
  const cls =
    size === 'xs'
      ? 'h-4 w-4 text-[9px]'
      : size === 'md'
        ? 'h-6 w-6 text-[11px]'
        : 'h-[18px] w-[18px] text-[9.5px]'
  const initial = (user.login || user.name || '?').trim()[0]?.toUpperCase() || '?'

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full select-none ring-1 ring-black/10 dark:ring-white/15',
        cls
      )}
      style={user.avatarUrl ? undefined : { background: getRepoGradient(user.login) }}
    >
      {user.avatarUrl ? (
        <img
          src={user.avatarUrl}
          alt={user.login}
          loading="lazy"
          draggable={false}
          className="h-full w-full object-cover"
        />
      ) : (
        <span className="font-semibold text-white/95 leading-none">{initial}</span>
      )}
    </span>
  )
})

const LabelPill = React.memo(function LabelPill({ label }: { label: ForgeLabel }) {
  return (
    <span
      style={
        label.color
          ? {
              borderColor: `${label.color}55`,
              backgroundColor: `${label.color}1a`,
              color: label.color
            }
          : undefined
      }
      className={cn(
        'inline-flex items-center rounded-full border px-1.5 py-[1px] text-[10px] font-medium leading-[1.35]',
        !label.color && 'border-border-default bg-bg-surface text-fg-secondary'
      )}
    >
      {label.name}
    </span>
  )
})

const PatchBlock = React.memo(function PatchBlock({
  file,
  headerAction
}: {
  file: ForgeChangedFile
  headerAction?: React.ReactNode
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(true)

  return (
    <div className="rounded-lg border border-border-default bg-bg-app overflow-hidden">
      <div className="flex items-center gap-1 border-b border-border-subtle bg-bg-sidebar/70 pr-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-bg-hover"
        >
          <span className="flex items-center gap-1.5 min-w-0 font-mono text-fg-primary">
            {open ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
            )}
            <FileTypeIcon name={file.filename} className="h-3.5 w-3.5" />
            <span className="truncate">
              {file.previousFilename ? `${file.previousFilename} → ${file.filename}` : file.filename}
            </span>
          </span>
          <span className="flex items-center gap-2 shrink-0 font-mono text-[11px]">
            {file.additions > 0 && <span className="text-status-added">+{file.additions}</span>}
            {file.deletions > 0 && <span className="text-status-deleted">-{file.deletions}</span>}
          </span>
        </button>
        {headerAction}
        <OpenWorkingFileButton path={file.filename} />
      </div>

      {open && (
        <div className="code-diff-text selectable overflow-x-auto bg-bg-app py-1 text-[11.5px] leading-[1.6]">
          {!file.patch ? (
            <div className="px-3 py-2 font-sans text-2xs text-fg-muted">
              {t.forge.noPatchAvailable}
            </div>
          ) : (
            file.patch.split('\n').map((line, idx) => {
              const isHunk = line.startsWith('@@')
              const isAdd = line.startsWith('+') && !line.startsWith('+++')
              const isDel = line.startsWith('-') && !line.startsWith('---')
              return (
                <div
                  key={idx}
                  className={cn(
                    'whitespace-pre px-3',
                    isHunk && 'diff-hunk-bar text-accent font-medium py-0.5',
                    isAdd && 'diff-line-add text-fg-primary',
                    isDel && 'diff-line-del text-fg-primary',
                    !isHunk && !isAdd && !isDel && 'text-fg-secondary'
                  )}
                >
                  {line || ' '}
                </div>
              )
            })
          )}
        </div>
      )}
    </div>
  )
})

interface ReplyTarget {
  nonce: number
  login: string
  excerpt: string
}

function buildQuoteExcerpt(rawBody: string): string {
  const selected = window.getSelection()?.toString().trim()
  const source = selected && selected.length >= 2 ? selected : rawBody
  const lines = source
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => Boolean(l) && !l.startsWith('>') && !l.startsWith('```'))
  const picked: string[] = []
  let total = 0
  for (const line of lines) {
    if (picked.length >= 3 || total >= 160) break
    const clipped = line.length > 100 ? `${line.slice(0, 100)}...` : line
    picked.push(clipped)
    total += clipped.length
  }
  if (picked.length === 0) return ''
  return picked.map((l) => `> ${l}`).join('\n')
}

/**
 * Isolated Original Post card with inline title & description editing.
 */
const OriginalPostCard = React.memo(function OriginalPostCard({
  forgeTarget,
  kind,
  itemNumber,
  webUrl,
  author,
  title,
  body,
  createdAt,
  mentionUsers,
  mentionRefs,
  onReply,
  onUpdated
}: {
  forgeTarget: ForgeRepoTarget
  kind: 'pr' | 'issue'
  itemNumber: number
  webUrl: string
  author: ForgeUser
  title: string
  body: string
  createdAt: string
  mentionUsers: ForgeUser[]
  mentionRefs: ForgeRefSuggestion[]
  onReply: (login: string, rawBody: string) => void
  onUpdated: (updated: ForgeUpdatedItem) => void
}) {
  const { t, locale } = useI18n()
  const assistantAvailable = useAssistantAvailable()
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const [editing, setEditing] = useState(false)
  const [draftTitle, setDraftTitle] = useState(title)
  const [draftBody, setDraftBody] = useState(body)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setEditing(false)
    setDraftTitle(title)
    setDraftBody(body)
  }, [itemNumber, kind, forgeTarget.fullPath, title, body])

  const startEdit = () => {
    setDraftTitle(title)
    setDraftBody(body)
    setEditing(true)
  }

  const saveEdit = async () => {
    if (!draftTitle.trim() || saving) return
    setSaving(true)
    try {
      const res = await window.gitDesktop.forgeUpdateItem(forgeTarget, kind, itemNumber, {
        title: draftTitle.trim(),
        body: draftBody
      })
      if (handleGitResult(res, t.toast.forgeItemUpdated) && res.data) {
        onUpdated(res.data)
        setEditing(false)
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="relative">
      <span className="surface-solid-app absolute -left-5 top-3.5 flex h-[15px] w-[15px] items-center justify-center rounded-full border-2 border-accent" />
      <div className="rounded-xl border border-border-default border-t-2 border-t-accent bg-bg-app shadow-sm overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-b border-border-subtle bg-accent-soft px-3.5 py-2 text-2xs">
          <span className="inline-flex flex-wrap items-center gap-1.5 min-w-0">
            <ForgeUserAvatar user={author} size="sm" />
            <span className="font-semibold text-fg-primary truncate max-w-[160px]">{author.login}</span>
            <span className="shrink-0 whitespace-nowrap rounded-full border border-accent bg-bg-app px-1.5 py-0.5 text-[10px] font-medium text-accent leading-none">
              {t.forge.roleAuthor}
            </span>
            {author.login.toLowerCase() === forgeTarget.owner.toLowerCase() && (
              <span className="shrink-0 whitespace-nowrap rounded-full border border-status-added bg-status-addedBg px-1.5 py-0.5 text-[10px] font-medium text-status-added leading-none">
                {t.forge.roleOwner}
              </span>
            )}
            <span className="shrink-0 whitespace-nowrap text-fg-muted">
              · {kind === 'pr' ? t.forge.postLabelPr : t.forge.postLabelIssue}
            </span>
          </span>
          {/* Shrinkable (not shrink-0): on a narrow card it takes its own line and wraps inside
              instead of overflowing the clipped card */}
          <span className="flex min-w-0 flex-wrap items-center gap-1.5 text-fg-muted">
            <span className="whitespace-nowrap" title={createdAt}>
              {formatRelativeTime(createdAt, locale)}
            </span>
            {!editing && (
              <>
                <button
                  type="button"
                  onClick={startEdit}
                  className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded px-1.5 py-0.5 text-2xs text-fg-secondary hover:bg-bg-app hover:text-accent transition-colors"
                >
                  <Pencil className="h-3 w-3 shrink-0" />
                  <span>{t.forge.editItem}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onReply(author.login, body)}
                  className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded px-1.5 py-0.5 text-2xs text-fg-secondary hover:bg-bg-app hover:text-accent transition-colors"
                >
                  <Reply className="h-3 w-3 shrink-0" />
                  <span>{t.forge.replyComment}</span>
                </button>
                {assistantAvailable && (
                  <button
                    type="button"
                    title={t.ai.draftReplyHint}
                    onClick={() =>
                      attachAssistantContext(
                        {
                          kind: 'forgeItem',
                          target: assistantForgeKey(forgeTarget),
                          itemKind: kind,
                          number: itemNumber
                        },
                        `[Reply target — original ${kind === 'pr' ? 'PR' : 'Issue'} post by @${author.login}]\n${body.slice(0, 3000)}`
                      )
                    }
                    className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded px-1.5 py-0.5 text-2xs text-fg-secondary hover:bg-bg-app hover:text-accent transition-colors"
                  >
                    <Sparkles className="h-3 w-3 shrink-0 text-accent" />
                    <span>{t.ai.draftReply}</span>
                  </button>
                )}
              </>
            )}
          </span>
        </div>

        <div className="p-4">
          {editing ? (
            <div className="space-y-2.5">
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                placeholder={t.forge.issueTitlePlaceholder}
                className="w-full rounded-md border border-border-default bg-bg-app px-2.5 py-1.5 text-xs font-medium text-fg-primary focus:border-accent focus:outline-none"
              />
              <MentionTextarea
                value={draftBody}
                onChange={setDraftBody}
                onSubmitShortcut={() => void saveEdit()}
                placeholder={t.forge.issueBodyPlaceholder}
                users={mentionUsers}
                refs={mentionRefs}
                provider={forgeTarget.provider}
                rows={6}
                minHeightClass="min-h-[124px]"
                maxHeightClass="max-h-[420px]"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  title={t.forge.uploadAttachmentHint}
                  onClick={() => void window.gitDesktop.openExternalUrl(webUrl)}
                  className="inline-flex items-center gap-1 text-2xs text-fg-muted hover:text-accent transition-colors"
                >
                  <Paperclip className="h-3 w-3 shrink-0" />
                  <span>{t.forge.uploadOnWebShort}</span>
                  <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-75" />
                </button>
                <div className="flex items-center gap-2 ml-auto">
                  <Button size="sm" disabled={saving} onClick={() => setEditing(false)}>
                    {t.modals.cancel}
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={!draftTitle.trim() || saving}
                    onClick={() => void saveEdit()}
                  >
                    {saving ? t.forge.savingEdit : t.forge.saveEdit}
                  </Button>
                </div>
              </div>
            </div>
          ) : body.trim() ? (
            <MarkdownBody content={body} />
          ) : (
            <p className="text-xs italic text-fg-subtle">{t.forge.emptyDescription}</p>
          )}
        </div>
      </div>
    </div>
  )
})

/**
 * Isolated Comment card so inline editing a published reply never re-renders sibling cards.
 */
const CommentCard = React.memo(function CommentCard({
  forgeTarget,
  kind,
  itemNumber,
  itemWebUrl,
  comment,
  floor,
  isOp,
  isOwner,
  mentionUsers,
  mentionRefs,
  onReply,
  onUpdated,
  onDeleted
}: {
  forgeTarget: ForgeRepoTarget
  kind: 'pr' | 'issue'
  itemNumber: number
  itemWebUrl: string
  comment: ForgeComment
  floor: number
  isOp: boolean
  isOwner: boolean
  mentionUsers: ForgeUser[]
  mentionRefs: ForgeRefSuggestion[]
  onReply: (login: string, rawBody: string) => void
  onUpdated: (updated: ForgeComment) => void
  onDeleted: (commentId: string) => void
}) {
  const { t, locale } = useI18n()
  const assistantAvailable = useAssistantAvailable()
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const openConfirm = useAppStore((s) => s.openConfirm)
  const [editing, setEditing] = useState(false)
  const [draftBody, setDraftBody] = useState(comment.body)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setDraftBody(comment.body)
  }, [comment.body])

  const dotCls = isOp
    ? 'border-accent bg-accent'
    : isOwner
      ? 'border-status-added bg-status-added'
      : 'border-border-strong surface-solid-elevated'

  const cardBorderCls = isOp
    ? 'border-border-default border-l-[3px] border-l-accent'
    : isOwner
      ? 'border-border-default border-l-[3px] border-l-status-added'
      : 'border-border-default'

  const headerBgCls = isOp
    ? 'bg-accent-soft'
    : isOwner
      ? 'bg-status-addedBg'
      : 'bg-bg-sidebar/80'

  const isEdited =
    Boolean(comment.updatedAt) &&
    comment.updatedAt !== comment.createdAt &&
    new Date(comment.updatedAt!).getTime() - new Date(comment.createdAt).getTime() > 5000

  const saveEdit = async () => {
    if (!draftBody.trim() || saving) return
    setSaving(true)
    try {
      const res = await window.gitDesktop.forgeUpdateComment(
        forgeTarget,
        kind,
        itemNumber,
        comment.id,
        draftBody.trim()
      )
      if (handleGitResult(res, t.toast.forgeCommentUpdated) && res.data) {
        onUpdated(res.data)
        setEditing(false)
      }
    } finally {
      setSaving(false)
    }
  }

  const requestDelete = () => {
    openConfirm({
      title: t.forge.deleteCommentTitle,
      description: t.forge.deleteCommentDesc,
      confirmLabel: t.forge.deleteCommentConfirm,
      danger: true,
      onConfirm: async () => {
        const res = await window.gitDesktop.forgeDeleteComment(
          forgeTarget,
          kind,
          itemNumber,
          comment.id
        )
        if (handleGitResult(res, t.toast.forgeCommentDeleted)) {
          onDeleted(comment.id)
        }
      }
    })
  }

  return (
    <div className="relative">
      <span
        className={cn(
          'absolute -left-[18px] top-3.5 h-2.5 w-2.5 rounded-full border-2',
          dotCls
        )}
      />
      <div className={cn('rounded-xl border bg-bg-app overflow-hidden', cardBorderCls)}>
        <div
          className={cn(
            'flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-b border-border-subtle px-3.5 py-2 text-2xs',
            headerBgCls
          )}
        >
          <span className="inline-flex flex-wrap items-center gap-1.5 min-w-0">
            <ForgeUserAvatar user={comment.author} size="sm" />
            <span className="font-semibold text-fg-primary truncate max-w-[160px]">
              {comment.author.login}
            </span>
            {isOp && (
              <span className="shrink-0 whitespace-nowrap rounded-full border border-accent bg-bg-app px-1.5 py-0.5 text-[10px] font-medium text-accent leading-none">
                {t.forge.roleAuthor}
              </span>
            )}
            {isOwner && (
              <span className="shrink-0 whitespace-nowrap rounded-full border border-status-added bg-bg-app px-1.5 py-0.5 text-[10px] font-medium text-status-added leading-none">
                {t.forge.roleOwner}
              </span>
            )}
          </span>
          {/* Shrinkable so the actions wrap inside the clipped card on narrow widths */}
          <span className="flex min-w-0 flex-wrap items-center gap-1.5 text-fg-muted">
            <span className="whitespace-nowrap" title={comment.createdAt}>
              {formatRelativeTime(comment.createdAt, locale)}
            </span>
            {isEdited && (
              <span className="whitespace-nowrap text-[10px] text-fg-subtle" title={comment.updatedAt}>
                · {t.forge.editedTag}
              </span>
            )}
            <span className="whitespace-nowrap font-mono text-[10px] text-fg-subtle">#{floor}</span>
            {!editing && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setDraftBody(comment.body)
                    setEditing(true)
                  }}
                  className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded px-1.5 py-0.5 text-2xs text-fg-secondary hover:bg-bg-app hover:text-accent transition-colors"
                >
                  <Pencil className="h-3 w-3 shrink-0" />
                  <span>{t.forge.editItem}</span>
                </button>
                <button
                  type="button"
                  onClick={requestDelete}
                  className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded px-1.5 py-0.5 text-2xs text-fg-secondary hover:bg-bg-app hover:text-status-deleted transition-colors"
                >
                  <Trash2 className="h-3 w-3 shrink-0" />
                  <span>{t.forge.deleteComment}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onReply(comment.author.login, comment.body)}
                  className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded px-1.5 py-0.5 text-2xs text-fg-secondary hover:bg-bg-app hover:text-accent transition-colors"
                >
                  <Reply className="h-3 w-3 shrink-0" />
                  <span>{t.forge.replyComment}</span>
                </button>
                {assistantAvailable && (
                  <button
                    type="button"
                    title={t.ai.draftReplyHint}
                    onClick={() =>
                      attachAssistantContext(
                        {
                          kind: 'forgeItem',
                          target: assistantForgeKey(forgeTarget),
                          itemKind: kind,
                          number: itemNumber
                        },
                        `[Reply target — comment #${floor} by @${comment.author.login}]\n${comment.body.slice(0, 3000)}`
                      )
                    }
                    className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded px-1.5 py-0.5 text-2xs text-fg-secondary hover:bg-bg-app hover:text-accent transition-colors"
                  >
                    <Sparkles className="h-3 w-3 shrink-0 text-accent" />
                    <span>{t.ai.draftReply}</span>
                  </button>
                )}
              </>
            )}
          </span>
        </div>

        <div className="p-4">
          {editing ? (
            <div className="space-y-2.5">
              <MentionTextarea
                value={draftBody}
                onChange={setDraftBody}
                onSubmitShortcut={() => void saveEdit()}
                placeholder={t.forge.commentPlaceholder}
                users={mentionUsers}
                refs={mentionRefs}
                provider={forgeTarget.provider}
                rows={5}
                minHeightClass="min-h-[112px]"
                maxHeightClass="max-h-[380px]"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  title={t.forge.uploadAttachmentHint}
                  onClick={() => void window.gitDesktop.openExternalUrl(comment.webUrl || itemWebUrl)}
                  className="inline-flex items-center gap-1 text-2xs text-fg-muted hover:text-accent transition-colors"
                >
                  <Paperclip className="h-3 w-3 shrink-0" />
                  <span>{t.forge.uploadOnWebShort}</span>
                  <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-75" />
                </button>
                <div className="flex items-center gap-2 ml-auto">
                  <Button size="sm" disabled={saving} onClick={() => setEditing(false)}>
                    {t.modals.cancel}
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={!draftBody.trim() || saving}
                    onClick={() => void saveEdit()}
                  >
                    {saving ? t.forge.savingEdit : t.forge.saveEdit}
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <MarkdownBody content={comment.body} />
          )}
        </div>
      </div>
    </div>
  )
})

/**
 * Isolated comment composer so typing never re-renders the long Markdown body or comment timeline.
 */
const CommentComposer = React.memo(function CommentComposer({
  forgeTarget,
  kind,
  itemNumber,
  webUrl,
  mentionUsers,
  mentionRefs,
  replyTarget,
  onCommentCreated,
  onOpenSettings
}: {
  forgeTarget: ForgeRepoTarget
  kind: 'pr' | 'issue'
  itemNumber: number
  webUrl: string
  mentionUsers: ForgeUser[]
  mentionRefs: ForgeRefSuggestion[]
  replyTarget: ReplyTarget | null
  onCommentCreated: (comment: ForgeComment) => void
  onOpenSettings: () => void
}) {
  const { t } = useI18n()
  const assistantAvailable = useAssistantAvailable()
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const [body, setBody] = useState('')
  const [sending, setSending] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setBody('')
  }, [itemNumber, kind, forgeTarget.fullPath])

  useEffect(() => {
    if (!replyTarget) return
    const quoteLines = [
      `@${replyTarget.login}`,
      replyTarget.excerpt ? replyTarget.excerpt : ''
    ]
      .filter(Boolean)
      .join('\n')
    const snippet = `${quoteLines}\n\n`
    setBody((prev) => {
      const trimmed = prev.trimEnd()
      return trimmed ? `${trimmed}\n\n${snippet}` : snippet
    })
    requestAnimationFrame(() => {
      containerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      const el = textareaRef.current
      if (el) {
        el.focus()
        const end = el.value.length
        el.setSelectionRange(end, end)
      }
    })
  }, [replyTarget])

  const insertQuickTrigger = (ch: '@' | '#') => {
    const el = textareaRef.current
    if (!el) return
    const pos = el.selectionStart ?? body.length
    const before = body.slice(0, pos)
    const after = body.slice(pos)
    const needsSpace = before.length > 0 && !/[\s(（【\[]$/.test(before)
    const prefix = needsSpace ? ` ${ch}` : ch
    const next = `${before}${prefix}${after}`
    const nextPos = before.length + prefix.length
    setBody(next)
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(nextPos, nextPos)
      el.click()
    })
  }

  const submit = async () => {
    if (!body.trim() || sending) return
    setSending(true)
    try {
      const res = await window.gitDesktop.forgeCreateComment(
        forgeTarget,
        kind,
        itemNumber,
        body.trim()
      )
      if (handleGitResult(res, t.toast.forgeCommentSent) && res.data) {
        setBody('')
        onCommentCreated(res.data)
      }
    } finally {
      setSending(false)
    }
  }

  return (
    <div
      ref={containerRef}
      className="rounded-xl border border-border-default bg-bg-sidebar/40 p-3.5 space-y-2.5"
    >
      <MentionTextarea
        textareaRef={textareaRef}
        value={body}
        onChange={setBody}
        onSubmitShortcut={() => void submit()}
        placeholder={t.forge.commentPlaceholder}
        users={mentionUsers}
        refs={mentionRefs}
        provider={forgeTarget.provider}
        rows={5}
        minHeightClass="min-h-[124px]"
        maxHeightClass="max-h-[400px]"
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => insertQuickTrigger('@')}
            className="whitespace-nowrap shrink-0 rounded-md border border-border-subtle bg-bg-app px-2 py-0.5 text-2xs text-fg-secondary hover:border-border-default hover:text-fg-primary"
          >
            {t.forge.mentionUserBtn}
          </button>
          <button
            type="button"
            onClick={() => insertQuickTrigger('#')}
            className="whitespace-nowrap shrink-0 rounded-md border border-border-subtle bg-bg-app px-2 py-0.5 text-2xs text-fg-secondary hover:border-border-default hover:text-fg-primary"
          >
            {t.forge.mentionRefBtn}
          </button>
          {assistantAvailable && (
            <button
              type="button"
              title={t.ai.draftCommentHint}
              onClick={() => {
                const draft = body.trim()
                attachAssistantContext(
                  {
                    kind: 'forgeItem',
                    target: assistantForgeKey(forgeTarget),
                    itemKind: kind,
                    number: itemNumber
                  },
                  draft ? `[My draft notes]\n${draft.slice(0, 4000)}` : undefined
                )
              }}
              className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-border-subtle bg-bg-app px-2 py-0.5 text-2xs text-fg-secondary hover:border-border-default hover:text-accent transition-colors"
            >
              <Sparkles className="h-3 w-3 shrink-0 text-accent" />
              <span>{t.ai.draftComment}</span>
            </button>
          )}
          <button
            type="button"
            title={t.forge.uploadAttachmentHint}
            onClick={() => void window.gitDesktop.openExternalUrl(webUrl)}
            className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-border-subtle bg-bg-app px-2 py-0.5 text-2xs text-fg-secondary hover:border-border-default hover:text-accent transition-colors"
          >
            <Paperclip className="h-3 w-3 shrink-0" />
            <span>{t.forge.uploadOnWebBtn}</span>
            <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-75" />
          </button>
          <span className="text-border-default">·</span>
          <button
            type="button"
            onClick={onOpenSettings}
            className="whitespace-nowrap shrink-0 text-2xs text-fg-muted hover:text-accent"
          >
            {t.forge.goToForgeSettings}
          </button>
        </div>
        <Button
          size="sm"
          variant="primary"
          disabled={!body.trim() || sending}
          onClick={() => void submit()}
          className="ml-auto whitespace-nowrap shrink-0"
        >
          <Send className="h-3.5 w-3.5 shrink-0" />
          {sending ? t.forge.sendingComment : t.forge.sendComment}
        </Button>
      </div>
    </div>
  )
})

/**
 * Isolated New Issue dialog so typing title/body/labels never re-renders the main PR/Issue view.
 */
const CreateIssueModal = React.memo(function CreateIssueModal({
  open,
  onOpenChange,
  forgeTarget,
  mentionUsers,
  mentionRefs,
  onCreated,
  onOpenSettings
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  forgeTarget: ForgeRepoTarget
  mentionUsers: ForgeUser[]
  mentionRefs: ForgeRefSuggestion[]
  onCreated: (issue: ForgeIssue) => void
  onOpenSettings: () => void
}) {
  const { t, fmt } = useI18n()
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [labels, setLabels] = useState('')
  const [creating, setCreating] = useState(false)

  const submit = async () => {
    if (!title.trim() || creating) return
    setCreating(true)
    try {
      const parsedLabels = labels
        .split(/[,，]+/)
        .map((s) => s.trim())
        .filter(Boolean)
      const res = await window.gitDesktop.forgeCreateIssue(forgeTarget, {
        title: title.trim(),
        body: body.trim() || undefined,
        labels: parsedLabels.length > 0 ? parsedLabels : undefined
      })
      if (
        handleGitResult(res, fmt(t.toast.forgeIssueCreated, { number: res.data?.number ?? '' })) &&
        res.data
      ) {
        setTitle('')
        setBody('')
        setLabels('')
        onOpenChange(false)
        onCreated(res.data)
      }
    } finally {
      setCreating(false)
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/48 ui-overlay-anim" />
        <Dialog.Content className="ui-dialog-anim pointer-events-auto w-[calc(100%_-_2rem)] max-w-[560px] rounded-xl border border-border-default bg-bg-elevated p-5 shadow-modal focus:outline-none">
          <div className="flex items-center justify-between gap-2">
            <Dialog.Title className="flex min-w-0 items-center gap-2 text-sm font-semibold text-fg-primary">
              <CircleDot className="h-4 w-4 shrink-0 text-status-added" />
              <span className="min-w-0 break-words">{t.forge.createIssueTitle} · {forgeTarget.fullPath}</span>
            </Dialog.Title>
            <DialogCloseButton disabled={creating} />
          </div>

          <div className="mt-4 space-y-3">
            <div>
              <label className="block text-2xs font-medium text-fg-secondary mb-1">
                {t.forge.issueTitleLabel}
              </label>
              <input
                autoFocus
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t.forge.issueTitlePlaceholder}
                className="w-full rounded-md border border-border-default bg-bg-app px-2.5 py-1.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-2xs font-medium text-fg-secondary mb-1">
                {t.forge.issueBodyLabel}
              </label>
              <MentionTextarea
                value={body}
                onChange={setBody}
                onSubmitShortcut={() => void submit()}
                placeholder={t.forge.issueBodyPlaceholder}
                users={mentionUsers}
                refs={mentionRefs}
                provider={forgeTarget.provider}
                rows={6}
                minHeightClass="min-h-[144px]"
                maxHeightClass="max-h-[420px]"
              />
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-bg-sidebar/55 px-2.5 py-1.5 text-2xs text-fg-muted">
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <Paperclip className="h-3 w-3 shrink-0 text-fg-subtle" />
                  <span>{t.forge.uploadAttachmentHint}</span>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void window.gitDesktop.openExternalUrl(
                      buildCreateIssueWebUrl(forgeTarget, title, body)
                    )
                  }
                  className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 font-medium text-accent hover:underline"
                >
                  <span>{t.forge.createIssueOnWeb}</span>
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </button>
              </div>
            </div>

            <div>
              <label className="block text-2xs font-medium text-fg-secondary mb-1">
                {t.forge.issueLabelsLabel}
              </label>
              <input
                type="text"
                value={labels}
                onChange={(e) => setLabels(e.target.value)}
                placeholder={t.forge.issueLabelsPlaceholder}
                className="w-full rounded-md border border-border-default bg-bg-app px-2.5 py-1.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
              />
            </div>
          </div>

          <div className="mt-5 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                onOpenChange(false)
                onOpenSettings()
              }}
              className="text-2xs text-fg-muted hover:text-accent"
            >
              {t.forge.goToForgeSettings}
            </button>
            <div className="flex items-center gap-2">
              <Button disabled={creating} onClick={() => onOpenChange(false)}>
                {t.modals.cancel}
              </Button>
              <Button
                variant="primary"
                disabled={!title.trim() || creating}
                onClick={() => void submit()}
              >
                {creating ? t.forge.creatingIssue : t.forge.createIssueSubmit}
              </Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
})

export function ForgeView({ kind }: { kind: 'pr' | 'issue' }) {
  const cacheKey = useForgeViewKey(kind)
  return <ForgeWorkspace key={cacheKey} kind={kind} cacheKey={cacheKey} />
}

function ForgeWorkspace({ kind, cacheKey }: { kind: 'pr' | 'issue'; cacheKey: string }) {
  const { t, locale, fmt } = useI18n()
  // Cap = the list's maxSize
  const listPane = usePanelMinSize(LIST_PANE_MIN_PX, 24, 50)
  const repoPath = useAppStore((s) => s.settings.activeRepoPath)
  const isIslands = useAppStore((s) => s.settings.layoutMode === 'islands')
  const forgeTarget = useAppStore((s) => s.forgeTarget)
  const setSettingsModalOpen = useAppStore((s) => s.setSettingsModalOpen)
  const refreshActiveRepo = useAppStore((s) => s.refreshActiveRepo)
  const handleGitResult = useAppStore((s) => s.handleGitResult)
  const openConfirm = useAppStore((s) => s.openConfirm)

  const [cached] = useState(() => readForgeViewSnapshot(kind, cacheKey))
  const [stateFilter, setStateFilter] = useState<ForgeItemStateFilter>(cached?.stateFilter ?? 'open')
  const [debouncedSearch, setDebouncedSearch] = useState(cached?.search ?? '')
  const queryKey = JSON.stringify([stateFilter, debouncedSearch])
  const cachedQuery = useRef(cached ? queryKey : null)
  const [loadedQuery, setLoadedQuery] = useState(cachedQuery.current)
  const [loadingList, setLoadingList] = useState(false)
  const [listError, setListError] = useState<ForgeLoadError | null>(null)
  /** Cursor for the next page of the current list; `null` once everything is loaded */
  const [nextPage, setNextPage] = useState<number | null>(cached?.nextPage ?? null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadMoreError, setLoadMoreError] = useState<ForgeLoadError | null>(null)

  const [prs, setPrs] = useState<ForgePullRequest[]>(cached?.prs ?? [])
  const [issues, setIssues] = useState<ForgeIssue[]>(cached?.issues ?? [])
  const [otherRefs, setOtherRefs] = useState<ForgeRefSuggestion[]>(cached?.otherRefs ?? [])
  const [otherUsers, setOtherUsers] = useState<ForgeUser[]>(cached?.otherUsers ?? [])
  const [otherLoaded, setOtherLoaded] = useState(cached?.otherLoaded ?? false)
  const [selectedNumber, setSelectedNumber] = useState<number | null>(cached?.selectedNumber ?? null)
  const assistantAvailable = useAssistantAvailable()
  const assistantJump = useAppStore((s) => s.assistantForgeJump)
  const assistantFile = useRef<{ number: number; path: string } | null>(null)
  const [listCtxMenu, setListCtxMenu] = useState<{
    item: ForgePullRequest | ForgeIssue
    x: number
    y: number
  } | null>(null)

  useEffect(() => {
    if (!listCtxMenu) return
    const close = () => setListCtxMenu(null)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', onKey)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('blur', close)
    }
  }, [listCtxMenu])
  useEffect(() => setListCtxMenu(null), [kind, forgeTarget?.fullPath])

  const [detailLoading, setDetailLoading] = useState(false)
  const [prDetail, setPrDetail] = useState<ForgePullRequestDetail | null>(cached?.prDetail ?? null)
  const [issueDetail, setIssueDetail] = useState<ForgeIssueDetail | null>(cached?.issueDetail ?? null)
  const [prTab, setPrTab] = useState<'overview' | 'files'>(cached?.prTab ?? 'overview')
  const cachedDetailNumber = useRef((cached?.prDetail ?? cached?.issueDetail)?.number)
  const [checkingOutPr, setCheckingOutPr] = useState(false)
  const [updatingState, setUpdatingState] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [replyTarget, setReplyTarget] = useState<ReplyTarget | null>(null)

  const openForgeSettings = useCallback(
    () => setSettingsModalOpen(true, 'forge'),
    [setSettingsModalOpen]
  )
  const triggerQuoteReply = useCallback((login: string, rawBody: string) => {
    setReplyTarget({
      nonce: Date.now(),
      login,
      excerpt: buildQuoteExcerpt(rawBody)
    })
  }, [])

  useLayoutEffect(() => {
    if (!forgeTarget || loadedQuery !== queryKey || loadingList) return
    saveForgeViewSnapshot(cacheKey, forgeTarget.provider, {
      stateFilter,
      search: debouncedSearch,
      nextPage,
      prs,
      issues,
      otherRefs,
      otherUsers,
      otherLoaded,
      selectedNumber,
      prDetail: prDetail?.number === selectedNumber ? prDetail : null,
      issueDetail: issueDetail?.number === selectedNumber ? issueDetail : null,
      prTab
    })
  }, [cacheKey, forgeTarget, loadedQuery, queryKey, loadingList, stateFilter, debouncedSearch,
    nextPage, prs, issues, otherRefs, otherUsers, otherLoaded, selectedNumber, prDetail, issueDetail, prTab])

  // Bumped by every fresh (first-page) load, so a "load more" response for an older filter /
  // search is dropped instead of being appended to the new list
  const listSeqRef = useRef(0)
  const listScrollRef = useRef<HTMLDivElement>(null)

  const loadList = useCallback(async () => {
    if (!forgeTarget) return
    const seq = ++listSeqRef.current
    setLoadedQuery(null)
    setLoadingList(true)
    setListError(null)
    setLoadingMore(false)
    setLoadMoreError(null)
    setNextPage(null)
    try {
      const query = {
        state: stateFilter,
        search: debouncedSearch || undefined,
        perPage: FORGE_LIST_PAGE_SIZE
      }
      if (kind === 'pr') {
        const res = await window.gitDesktop.forgeListPullRequests(forgeTarget, query)
        if (seq !== listSeqRef.current) return
        if (!res.ok || !res.data) {
          setListError({ error: res.error })
          setPrs([])
          return
        }
        const list = res.data.items
        setPrs(list)
        setNextPage(res.data.nextPage)
        setSelectedNumber((prev) =>
          prev && list.some((p) => p.number === prev) ? prev : (list[0]?.number ?? null)
        )
      } else {
        const res = await window.gitDesktop.forgeListIssues(forgeTarget, query)
        if (seq !== listSeqRef.current) return
        if (!res.ok || !res.data) {
          setListError({ error: res.error })
          setIssues([])
          return
        }
        const list = res.data.items
        setIssues(list)
        setNextPage(res.data.nextPage)
        setSelectedNumber((prev) =>
          prev && list.some((i) => i.number === prev) ? prev : (list[0]?.number ?? null)
        )
      }
      setLoadedQuery(queryKey)
    } finally {
      if (seq === listSeqRef.current) setLoadingList(false)
    }
  }, [forgeTarget, kind, stateFilter, debouncedSearch, queryKey])

  const loadMore = useCallback(async () => {
    if (!forgeTarget || nextPage === null || loadingMore || loadingList) return
    const seq = listSeqRef.current
    setLoadingMore(true)
    setLoadMoreError(null)
    try {
      const query = {
        state: stateFilter,
        search: debouncedSearch || undefined,
        perPage: FORGE_LIST_PAGE_SIZE,
        page: nextPage
      }
      if (kind === 'pr') {
        const res = await window.gitDesktop.forgeListPullRequests(forgeTarget, query)
        if (seq !== listSeqRef.current) return
        if (!res.ok || !res.data) {
          setLoadMoreError({ error: res.error })
          return
        }
        const page = res.data
        setPrs((prev) => appendUniqueByNumber(prev, page.items))
        setNextPage(page.nextPage)
      } else {
        const res = await window.gitDesktop.forgeListIssues(forgeTarget, query)
        if (seq !== listSeqRef.current) return
        if (!res.ok || !res.data) {
          setLoadMoreError({ error: res.error })
          return
        }
        const page = res.data
        setIssues((prev) => appendUniqueByNumber(prev, page.items))
        setNextPage(page.nextPage)
      }
    } finally {
      if (seq === listSeqRef.current) setLoadingMore(false)
    }
  }, [
    forgeTarget,
    kind,
    stateFilter,
    debouncedSearch,
    nextPage,
    loadingMore,
    loadingList
  ])

  const listLength = kind === 'pr' ? prs.length : issues.length
  // Keep loading while the end of the list is within reach: covers scrolling down, a first page
  // too short to fill the panel, and a page that came back empty (all of it filtered out)
  const maybeLoadMore = useCallback(() => {
    const el = listScrollRef.current
    if (!el || loadedQuery !== queryKey || nextPage === null || loadingList || loadingMore || loadMoreError) return
    if (el.scrollHeight - el.scrollTop - el.clientHeight < FORGE_LOAD_MORE_THRESHOLD) {
      void loadMore()
    }
  }, [loadedQuery, queryKey, nextPage, loadingList, loadingMore, loadMoreError, loadMore])

  useEffect(() => {
    maybeLoadMore()
  }, [maybeLoadMore, listLength])

  useEffect(() => {
    if (cachedQuery.current === queryKey) return
    cachedQuery.current = null
    setSelectedNumber(null)
    setPrDetail(null)
    setIssueDetail(null)
    setPrTab('overview')
    void loadList()
  }, [loadList, queryKey])

  useEffect(() => {
    const context = assistantJump?.context
    if (!repoPath || assistantJump?.repoPath !== repoPath || !forgeTarget || context?.kind !== 'forgeItem' ||
        context.itemKind !== kind || context.target !== assistantForgeKey(forgeTarget)) return
    setSelectedNumber(context.number)
    assistantFile.current = context.path && kind === 'pr' ? { number: context.number, path: context.path } : null
    if (assistantFile.current) setPrTab('files')
    useAppStore.setState({ assistantForgeJump: undefined })
  }, [assistantJump, forgeTarget, kind, repoPath])

  useEffect(() => {
    if (!repoPath) return
    const view = kind === 'pr' ? 'prs' : 'issues'
    const current = useAppStore.getState().assistantCurrentContext
    if (forgeTarget && selectedNumber !== null) useAppStore.setState({
      assistantCurrentContext: { repoPath, view,
        context: { kind: 'forgeItem', target: assistantForgeKey(forgeTarget), itemKind: kind, number: selectedNumber } }
    })
    else if (current?.repoPath === repoPath && current.view === view) {
      useAppStore.setState({ assistantCurrentContext: undefined })
    }
  }, [forgeTarget, kind, repoPath, selectedNumber])

  // Silently preload the counterpart list (Issues when viewing PRs, PRs when viewing Issues)
  // so `#` autocomplete suggests both PRs & Issues and `@` includes broader repo participants.
  useEffect(() => {
    if (otherLoaded) return
    if (!forgeTarget) {
      setOtherRefs([])
      setOtherUsers([])
      return
    }
    let cancelled = false
    const run = async () => {
      if (kind === 'pr') {
        const res = await window.gitDesktop.forgeListIssues(forgeTarget, { state: 'all', perPage: 30 })
        if (cancelled || !res.ok || !res.data) return
        const list = res.data.items
        setOtherRefs(
          list.map((i) => ({ kind: 'issue', number: i.number, title: i.title, state: i.state }))
        )
        setOtherUsers(list.map((i) => i.author))
        setOtherLoaded(true)
      } else {
        const res = await window.gitDesktop.forgeListPullRequests(forgeTarget, { state: 'all', perPage: 30 })
        if (cancelled || !res.ok || !res.data) return
        const list = res.data.items
        setOtherRefs(
          list.map((p) => ({
            kind: 'pr',
            number: p.number,
            title: p.title,
            state: p.state,
            draft: p.draft
          }))
        )
        setOtherUsers(list.map((p) => p.author))
        setOtherLoaded(true)
      }
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [otherLoaded, forgeTarget, kind])

  useEffect(() => {
    if (cachedDetailNumber.current === selectedNumber) return
    cachedDetailNumber.current = undefined
    if (!forgeTarget || selectedNumber === null) {
      setPrDetail(null)
      setIssueDetail(null)
      setDetailLoading(false)
      return
    }
    let cancelled = false
    setDetailLoading(true)
    setPrTab(assistantFile.current?.number === selectedNumber ? 'files' : 'overview')
    setReplyTarget(null)

    const run = async () => {
      try {
        if (kind === 'pr') {
          const res = await window.gitDesktop.forgeGetPullRequestDetail(forgeTarget, selectedNumber)
          if (cancelled) return
          if (res.ok && res.data) setPrDetail(res.data)
          else handleGitResult(res)
        } else {
          const res = await window.gitDesktop.forgeGetIssueDetail(forgeTarget, selectedNumber)
          if (cancelled) return
          if (res.ok && res.data) setIssueDetail(res.data)
          else handleGitResult(res)
        }
      } finally {
        if (!cancelled) setDetailLoading(false)
      }
    }

    void run()
    return () => {
      cancelled = true
    }
  }, [forgeTarget, kind, selectedNumber, handleGitResult])

  const handleCommentCreated = useCallback(
    (created: ForgeComment) => {
      if (kind === 'pr') {
        setPrDetail((prev) =>
          prev
            ? {
                ...prev,
                commentsCount: prev.commentsCount + 1,
                comments: [...prev.comments, created]
              }
            : prev
        )
      } else {
        setIssueDetail((prev) =>
          prev
            ? {
                ...prev,
                commentsCount: prev.commentsCount + 1,
                comments: [...prev.comments, created]
              }
            : prev
        )
      }
    },
    [kind]
  )

  const handleCommentUpdated = useCallback(
    (updated: ForgeComment) => {
      if (kind === 'pr') {
        setPrDetail((prev) =>
          prev
            ? {
                ...prev,
                comments: prev.comments.map((c) => (c.id === updated.id ? updated : c))
              }
            : prev
        )
      } else {
        setIssueDetail((prev) =>
          prev
            ? {
                ...prev,
                comments: prev.comments.map((c) => (c.id === updated.id ? updated : c))
              }
            : prev
        )
      }
    },
    [kind]
  )

  const handleCommentDeleted = useCallback(
    (commentId: string) => {
      if (kind === 'pr') {
        setPrDetail((prev) =>
          prev
            ? {
                ...prev,
                commentsCount: Math.max(0, prev.commentsCount - 1),
                comments: prev.comments.filter((c) => c.id !== commentId)
              }
            : prev
        )
      } else {
        setIssueDetail((prev) =>
          prev
            ? {
                ...prev,
                commentsCount: Math.max(0, prev.commentsCount - 1),
                comments: prev.comments.filter((c) => c.id !== commentId)
              }
            : prev
        )
      }
    },
    [kind]
  )

  const handleItemUpdated = useCallback(
    (updated: ForgeUpdatedItem) => {
      const matchesFilter = (st: 'open' | 'closed' | 'merged') =>
        stateFilter === 'all' ||
        (stateFilter === 'open' ? st === 'open' : st === 'closed' || st === 'merged')

      if (kind === 'pr') {
        setPrDetail((prev) =>
          prev
            ? {
                ...prev,
                state: updated.state,
                title: updated.title,
                body: updated.body,
                updatedAt: updated.updatedAt
              }
            : prev
        )
        setPrs((prev) => {
          if (!matchesFilter(updated.state)) {
            return prev.filter((p) => p.number !== selectedNumber)
          }
          const exists = prev.some((p) => p.number === selectedNumber)
          if (exists) {
            return prev.map((p) =>
              p.number === selectedNumber
                ? { ...p, state: updated.state, title: updated.title, updatedAt: updated.updatedAt }
                : p
            )
          }
          return prDetail
            ? [
                {
                  ...prDetail,
                  state: updated.state,
                  title: updated.title,
                  updatedAt: updated.updatedAt
                },
                ...prev
              ]
            : prev
        })
      } else {
        const nextState = updated.state === 'closed' ? 'closed' : 'open'
        setIssueDetail((prev) =>
          prev
            ? {
                ...prev,
                state: nextState,
                title: updated.title,
                body: updated.body,
                updatedAt: updated.updatedAt
              }
            : prev
        )
        setIssues((prev) => {
          if (!matchesFilter(nextState)) {
            return prev.filter((i) => i.number !== selectedNumber)
          }
          const exists = prev.some((i) => i.number === selectedNumber)
          if (exists) {
            return prev.map((i) =>
              i.number === selectedNumber
                ? { ...i, state: nextState, title: updated.title, updatedAt: updated.updatedAt }
                : i
            )
          }
          return issueDetail
            ? [
                {
                  ...issueDetail,
                  state: nextState,
                  title: updated.title,
                  updatedAt: updated.updatedAt
                },
                ...prev
              ]
            : prev
        })
      }
    },
    [kind, selectedNumber, stateFilter, prDetail, issueDetail]
  )

  const handleIssueCreated = useCallback((created: ForgeIssue) => {
    setIssues((prev) => [created, ...prev.filter((i) => i.number !== created.number)])
    setSelectedNumber(created.number)
  }, [])

  const activeDetail = kind === 'pr' ? prDetail : issueDetail

  // Build deduplicated @mention user pool (current thread participants prioritized first)
  const mentionUsers = useMemo<ForgeUser[]>(() => {
    const map = new Map<string, ForgeUser>()
    const add = (u?: ForgeUser | null) => {
      if (!u || !u.login) return
      const key = u.login.toLowerCase()
      if (!map.has(key)) map.set(key, u)
    }
    if (activeDetail) {
      add(activeDetail.author)
      for (const c of activeDetail.comments) add(c.author)
    }
    for (const p of prs) add(p.author)
    for (const i of issues) add(i.author)
    for (const u of otherUsers) add(u)
    return Array.from(map.values())
  }, [activeDetail, prs, issues, otherUsers])

  // Build deduplicated #reference pool combining both PRs and Issues sorted by newest number
  const mentionRefs = useMemo<ForgeRefSuggestion[]>(() => {
    const map = new Map<string, ForgeRefSuggestion>()
    for (const p of prs) {
      map.set(`pr-${p.number}`, {
        kind: 'pr',
        number: p.number,
        title: p.title,
        state: p.state,
        draft: p.draft
      })
    }
    for (const i of issues) {
      map.set(`issue-${i.number}`, {
        kind: 'issue',
        number: i.number,
        title: i.title,
        state: i.state
      })
    }
    for (const r of otherRefs) {
      const k = `${r.kind}-${r.number}`
      if (!map.has(k)) map.set(k, r)
    }
    return Array.from(map.values()).sort((a, b) => b.number - a.number)
  }, [prs, issues, otherRefs])

  if (!forgeTarget || !repoPath) return null

  const items = kind === 'pr' ? prs : issues
  const headerTitle =
    kind === 'pr'
      ? forgeTarget.provider === 'gitlab'
        ? t.forge.mrTitle
        : t.forge.prTitle
      : t.forge.issueTitle

  const handleToggleState = async () => {
    if (!activeDetail || activeDetail.state === 'merged' || updatingState) return
    const nextState: 'open' | 'closed' = activeDetail.state === 'open' ? 'closed' : 'open'
    setUpdatingState(true)
    try {
      const res = await window.gitDesktop.forgeUpdateItem(
        forgeTarget,
        kind,
        activeDetail.number,
        { state: nextState }
      )
      const toastMsg =
        nextState === 'closed'
          ? fmt(t.toast.forgeItemClosed, { number: activeDetail.number })
          : fmt(t.toast.forgeItemReopened, { number: activeDetail.number })
      if (handleGitResult(res, toastMsg) && res.data) {
        handleItemUpdated(res.data)
      }
    } finally {
      setUpdatingState(false)
    }
  }

  const handleCheckoutPr = async () => {
    if (!prDetail) return
    setCheckingOutPr(true)
    try {
      const res = await window.gitDesktop.forgeCheckoutPr(
        repoPath,
        forgeTarget,
        prDetail.number,
        prDetail.fetchRef
      )
      if (!res.ok) {
        handleGitResult(res)
        return
      }
      if (res.data?.status === 'conflict') {
        const conflict = res.data
        openConfirm({
          title: t.modals.prConflictTitle,
          description: fmt(t.modals.prConflictDesc, {
            branch: conflict.branch,
            localHash: conflict.localOid.slice(0, 7),
            prHash: conflict.prOid.slice(0, 7),
            suggested: conflict.suggestedBranch
          }),
          confirmLabel: fmt(t.modals.prConflictCreateNew, { suggested: conflict.suggestedBranch }),
          danger: false,
          onConfirm: async () => {
            const retryRes = await window.gitDesktop.forgeCheckoutPr(
              repoPath,
              forgeTarget,
              prDetail.number,
              prDetail.fetchRef,
              { localBranch: conflict.suggestedBranch, strategy: 'safe' }
            )
            if (
              retryRes.ok &&
              retryRes.data?.status === 'checked-out' &&
              handleGitResult(
                retryRes,
                fmt(t.toast.forgePrCheckedOut, { branch: retryRes.data.branch })
              )
            ) {
              await refreshActiveRepo(['status', 'refs', 'history'])
            } else if (!retryRes.ok) {
              handleGitResult(retryRes)
            }
          }
        })
        return
      }
      if (
        res.data?.status === 'checked-out' &&
        handleGitResult(res, fmt(t.toast.forgePrCheckedOut, { branch: res.data.branch }))
      ) {
        await refreshActiveRepo(['status', 'refs', 'history'])
      }
    } finally {
      setCheckingOutPr(false)
    }
  }

  const renderStateBadge = (state: 'open' | 'closed' | 'merged', draft?: boolean) => {
    if (draft && state === 'open') {
      return (
        <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full border border-border-default bg-bg-surface px-2 py-0.5 text-[11px] font-medium text-fg-muted">
          <GitPullRequest className="h-3 w-3 shrink-0" />
          {t.forge.badgeDraft}
        </span>
      )
    }
    if (state === 'merged') {
      return (
        <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full border border-accent bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent">
          <GitMerge className="h-3 w-3 shrink-0" />
          {t.forge.badgeMerged}
        </span>
      )
    }
    if (state === 'closed') {
      return (
        <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full border border-status-deleted bg-status-deletedBg px-2 py-0.5 text-[11px] font-medium text-status-deleted">
          <CheckCircle2 className="h-3 w-3 shrink-0" />
          {t.forge.badgeClosed}
        </span>
      )
    }
    return (
      <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full border border-status-added bg-status-addedBg px-2 py-0.5 text-[11px] font-medium text-status-added">
        {kind === 'pr' ? (
          <GitPullRequest className="h-3 w-3 shrink-0" />
        ) : (
          <CircleDot className="h-3 w-3 shrink-0" />
        )}
        {t.forge.badgeOpen}
      </span>
    )
  }

  return (
    <div className={cn('forge-view-container flex h-full flex-col bg-bg-app min-w-0', isIslands && 'island-card')}>
      {/* Top filter & actions bar */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-border-subtle bg-bg-sidebar/60 px-3">
        <div className="flex items-center gap-2 min-w-0 shrink-0">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-fg-primary shrink-0">
            {kind === 'pr' ? (
              <GitPullRequest className="h-4 w-4 text-accent shrink-0" />
            ) : (
              <CircleDot className="h-4 w-4 text-status-added shrink-0" />
            )}
            {headerTitle}
          </span>
          <span className="forge-repo-pill rounded-md border border-border-subtle bg-bg-app px-2 py-0.5 font-mono text-2xs text-fg-muted truncate max-w-[180px]">
            {forgeTarget.providerLabel} · {forgeTarget.fullPath}
          </span>
          <ForgeAccountSwitcher repoPath={repoPath} target={forgeTarget} variant="pill" />

          <div className="flex items-center rounded-md border border-border-subtle bg-bg-app p-0.5 shrink-0">
            {(['open', 'closed', 'all'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStateFilter(st)}
                className={cn(
                  'whitespace-nowrap rounded px-2 py-0.5 text-2xs font-medium transition-colors',
                  stateFilter === st
                    ? 'bg-bg-active text-fg-primary'
                    : 'text-fg-muted hover:text-fg-secondary'
                )}
              >
                {st === 'open'
                  ? t.forge.stateOpen
                  : st === 'closed'
                    ? t.forge.stateClosed
                    : t.forge.stateAll}
              </button>
            ))}
          </div>
        </div>

        <div className="forge-toolbar-actions flex flex-1 items-center justify-end gap-1.5 min-w-0 overflow-hidden">
          <CompactSearchBox
            placeholder={t.forge.searchPlaceholder}
            debounceMs={260}
            inlineClassName="max-w-[300px]"
            onDebouncedChange={setDebouncedSearch}
            initialValue={cached?.search}
          />

          <Button size="sm" onClick={() => void loadList()} disabled={loadingList} title={t.forge.refresh}>
            <RefreshCw className={cn('h-3.5 w-3.5', loadingList && 'animate-spin')} />
          </Button>

          {kind === 'issue' ? (
            <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)} className="whitespace-nowrap shrink-0">
              <Plus className="h-3.5 w-3.5 shrink-0" />
              {t.forge.newIssue}
            </Button>
          ) : (
            <Button
              size="sm"
              title={t.forge.uploadAttachmentHint}
              onClick={() => void window.gitDesktop.openExternalUrl(buildCreatePrWebUrl(forgeTarget))}
              className="whitespace-nowrap shrink-0"
            >
              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
              {forgeTarget.provider === 'gitlab' ? t.forge.newMrOnWeb : t.forge.newPrOnWeb}
            </Button>
          )}
        </div>
      </div>

      {/* Main 2-pane master-detail split */}
      <div ref={listPane.ref} className="flex-1 min-h-0">
        <PanelGroup direction="horizontal" autoSaveId={`forge-${kind}-split`} className="h-full">
          {/* Left: Item list */}
          <Panel
            defaultSize={35}
            minSize={listPane.minSize}
            maxSize={50}
            className="flex flex-col bg-bg-sidebar/35 min-w-0"
          >
            <div
              ref={listScrollRef}
              onScroll={maybeLoadMore}
              className="flex-1 overflow-y-auto divide-y divide-border-subtle"
            >
              {loadingList && items.length === 0 ? (
                <div className="flex h-full items-center justify-center gap-2 text-xs text-fg-muted">
                  <Loader2 className="h-4 w-4 animate-spin text-accent" />
                  <span>Loading...</span>
                </div>
              ) : listError ? (
                <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                  <AlertCircle className="h-7 w-7 text-status-modified" />
                  <p className="text-xs text-fg-secondary leading-relaxed">{describeForgeLoadError(listError, locale)}</p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <ForgeAccountSwitcher repoPath={repoPath} target={forgeTarget} variant="button" />
                    <Button size="sm" variant="primary" onClick={openForgeSettings}>
                      <KeyRound className="h-3.5 w-3.5" />
                      {t.forge.goToForgeSettings}
                    </Button>
                  </div>
                </div>
              ) : items.length === 0 ? (
                <div className="flex h-full items-center justify-center p-6 text-center text-xs text-fg-muted">
                  {t.forge.noItems}
                </div>
              ) : (
                items.map((item) => {
                  const isAct = item.number === selectedNumber
                  const isPr = kind === 'pr'
                  const prItem = isPr ? (item as ForgePullRequest) : null
                  return (
                    <button
                      key={item.number}
                      type="button"
                      onClick={() => setSelectedNumber(item.number)}
                      onContextMenu={(e) => {
                        e.preventDefault()
                        setListCtxMenu({
                          item,
                          x: e.clientX,
                          y: e.clientY
                        })
                      }}
                      className={cn(
                        'flex w-full flex-col gap-1.5 px-3 py-2.5 text-left transition-colors',
                        isAct ? 'bg-bg-selected' : 'hover:bg-bg-hover'
                      )}
                    >
                      <div className="flex items-start gap-2">
                        <span className="flex h-[1lh] shrink-0 items-center text-xs leading-snug">
                          {item.state === 'merged' ? (
                            <GitMerge className="h-3.5 w-3.5 text-accent" />
                          ) : item.state === 'closed' ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-status-deleted" />
                          ) : isPr ? (
                            <GitPullRequest
                              className={cn(
                                'h-3.5 w-3.5',
                                prItem?.draft ? 'text-fg-muted' : 'text-status-added'
                              )}
                            />
                          ) : (
                            <CircleDot className="h-3.5 w-3.5 text-status-added" />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div
                            className="text-xs font-medium text-fg-primary leading-snug line-clamp-2"
                          >
                            {item.title}
                          </div>
                        </div>
                      </div>

                      {item.labels.length > 0 && (
                        <div className="flex flex-wrap gap-1 pl-5">
                          {item.labels.slice(0, 4).map((l) => (
                            <LabelPill key={l.name} label={l} />
                          ))}
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2 pl-5 text-2xs text-fg-muted">
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span className="shrink-0 font-mono text-fg-subtle">#{item.number}</span>
                          <span className="flex shrink-0">
                            <ForgeUserAvatar user={item.author} size="xs" />
                          </span>
                          <span className="truncate">{item.author.login}</span>
                        </span>
                        <span className="flex items-center gap-2 shrink-0">
                          {item.commentsCount > 0 && (
                            <span className="inline-flex items-center gap-0.5">
                              <MessageSquare className="h-3 w-3" />
                              {item.commentsCount}
                            </span>
                          )}
                          <span title={item.updatedAt}>{formatRelativeTime(item.updatedAt, locale)}</span>
                        </span>
                      </div>
                    </button>
                  )
                })
              )}

              {!listError && items.length > 0 && (
                <div className="flex min-h-[40px] items-center justify-center gap-2 px-3 py-2 text-2xs text-fg-muted">
                  {loadingMore ? (
                    <span className="inline-flex items-center gap-1.5 text-accent">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      {t.forge.loadingMore}
                    </span>
                  ) : loadMoreError ? (
                    <>
                      <span className="min-w-0 truncate" title={describeForgeLoadError(loadMoreError, locale)}>
                        {describeForgeLoadError(loadMoreError, locale)}
                      </span>
                      <Button size="xs" onClick={() => void loadMore()}>
                        {t.forge.retry}
                      </Button>
                    </>
                  ) : nextPage !== null ? (
                    <Button size="xs" variant="ghost" onClick={() => void loadMore()}>
                      {t.forge.loadMore}
                    </Button>
                  ) : (
                    <span className="text-fg-subtle">
                      {fmt(t.forge.allLoaded, { count: items.length })}
                    </span>
                  )}
                </div>
              )}
            </div>
          </Panel>

          <PanelResizeHandle className="w-[1px]" />

          {/* Right: Detail + Markdown + Comments + PR Files */}
          <Panel defaultSize={65} minSize={42} className="flex flex-col min-w-0 bg-bg-app">
            {detailLoading ? (
              <div className="flex h-full items-center justify-center gap-2 text-xs text-fg-muted">
                <Loader2 className="h-4 w-4 animate-spin text-accent" />
                <span>Loading...</span>
              </div>
            ) : !activeDetail ? (
              <div className="flex h-full items-center justify-center px-6 text-center text-xs text-fg-muted">
                {t.forge.selectItemHint}
              </div>
            ) : (
              <>
                {/* Detail Header */}
                <div className="shrink-0 border-b border-border-subtle bg-bg-sidebar/40 px-4 py-3 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2.5">
                    <div className="min-w-[180px] flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        {renderStateBadge(
                          activeDetail.state,
                          kind === 'pr' ? (activeDetail as ForgePullRequestDetail).draft : false
                        )}
                        <span className="font-mono text-xs text-fg-muted whitespace-nowrap">
                          #{activeDetail.number}
                        </span>
                        {kind === 'pr' && prDetail?.headRef && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-border-subtle bg-bg-app px-2 py-0.5 font-mono text-[11px] text-fg-secondary max-w-full overflow-hidden">
                            <GitBranch className="h-3 w-3 text-accent shrink-0" />
                            <span className="truncate">{prDetail.headRef}</span>
                            <span className="text-fg-subtle shrink-0">→</span>
                            <span className="truncate">{prDetail.baseRef}</span>
                          </span>
                        )}
                      </div>
                      <h2 className="selectable text-sm font-semibold text-fg-primary leading-snug break-words">
                        {activeDetail.title}
                      </h2>
                    </div>

                    {/* Shrinkable so the buttons wrap instead of running past the pane edge */}
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      {activeDetail.state !== 'merged' && (
                        <Button
                          size="sm"
                          disabled={updatingState}
                          onClick={() => void handleToggleState()}
                        >
                          {activeDetail.state === 'open' ? (
                            <>
                              <XCircle className="h-3.5 w-3.5 text-status-deleted" />
                              {updatingState
                                ? t.forge.closingItem
                                : kind === 'pr'
                                  ? forgeTarget.provider === 'gitlab'
                                    ? t.forge.closeMr
                                    : t.forge.closePr
                                  : t.forge.closeIssue}
                            </>
                          ) : (
                            <>
                              <RotateCcw className="h-3.5 w-3.5 text-status-added" />
                              {updatingState ? t.forge.reopeningItem : t.forge.reopenItem}
                            </>
                          )}
                        </Button>
                      )}
                      {assistantAvailable && (
                        <div className="inline-flex h-7 shrink-0 items-center overflow-hidden rounded-md border border-border-default bg-bg-elevated text-xs font-medium text-fg-primary shadow-sm">
                          <button
                            type="button"
                            onClick={() =>
                              attachAndSendAssistantContext(
                                {
                                  kind: 'forgeItem',
                                  target: assistantForgeKey(forgeTarget),
                                  itemKind: kind,
                                  number: activeDetail.number
                                },
                                kind === 'pr' ? t.ai.prSummaryPrompt : t.ai.issueSummaryPrompt,
                                locale,
                                { newThread: true }
                              )
                            }
                            title={kind === 'pr' ? t.ai.summarizePr : t.ai.summarizeIssue}
                            className="inline-flex h-full items-center gap-1.5 whitespace-nowrap px-2.5 transition-colors hover:bg-bg-hover"
                          >
                            <Sparkles className="h-3.5 w-3.5 shrink-0 text-accent" />
                            <span>{t.ai.aiSummaryAction}</span>
                          </button>
                          <DropdownMenu.Root>
                            <DropdownMenu.Trigger asChild>
                              <button
                                type="button"
                                aria-label={t.ai.moreAiActions}
                                title={t.ai.moreAiActions}
                                className="inline-flex h-full w-6 items-center justify-center border-l border-border-subtle text-fg-muted transition-colors hover:bg-bg-hover hover:text-fg-primary"
                              >
                                <ChevronDown className="h-3.5 w-3.5" />
                              </button>
                            </DropdownMenu.Trigger>
                            <DropdownMenu.Portal>
                              <DropdownMenu.Content
                                align="end"
                                sideOffset={4}
                                className="ui-context-anim z-[70] min-w-[196px] rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs"
                              >
                                <DropdownMenu.Item
                                  onSelect={() =>
                                    attachAndSendAssistantContext(
                                      {
                                        kind: 'forgeItem',
                                        target: assistantForgeKey(forgeTarget),
                                        itemKind: kind,
                                        number: activeDetail.number
                                      },
                                      kind === 'pr' ? t.ai.prSummaryPrompt : t.ai.issueSummaryPrompt,
                                      locale,
                                      { newThread: true }
                                    )
                                  }
                                  className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover data-[highlighted]:bg-bg-hover"
                                >
                                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-accent" />
                                  <span>{kind === 'pr' ? t.ai.summarizePr : t.ai.summarizeIssue}</span>
                                </DropdownMenu.Item>
                                {kind === 'pr' && (
                                  <DropdownMenu.Item
                                    onSelect={() =>
                                      attachAndSendAssistantContext(
                                        {
                                          kind: 'forgeItem',
                                          target: assistantForgeKey(forgeTarget),
                                          itemKind: 'pr',
                                          number: activeDetail.number
                                        },
                                        t.ai.assistantReview,
                                        locale,
                                        { newThread: true }
                                      )
                                    }
                                    className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover data-[highlighted]:bg-bg-hover"
                                  >
                                    <FileDiff className="h-3.5 w-3.5 shrink-0 text-accent" />
                                    <span>{t.ai.reviewPrChanges}</span>
                                  </DropdownMenu.Item>
                                )}
                                <DropdownMenu.Separator className="my-1 h-px bg-border-subtle" />
                                <DropdownMenu.Item
                                  onSelect={() =>
                                    attachAssistantContext({
                                      kind: 'forgeItem',
                                      target: assistantForgeKey(forgeTarget),
                                      itemKind: kind,
                                      number: activeDetail.number
                                    })
                                  }
                                  className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-fg-primary outline-none hover:bg-bg-hover data-[highlighted]:bg-bg-hover"
                                >
                                  <Bot className="h-3.5 w-3.5 shrink-0 text-accent" />
                                  <span>{t.ai.attachOnly}</span>
                                </DropdownMenu.Item>
                              </DropdownMenu.Content>
                            </DropdownMenu.Portal>
                          </DropdownMenu.Root>
                        </div>
                      )}
                      {kind === 'pr' && prDetail && (
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={checkingOutPr}
                          onClick={() => void handleCheckoutPr()}
                        >
                          <GitBranch className="h-3.5 w-3.5" />
                          {checkingOutPr ? t.forge.checkingOutPr : t.forge.checkoutPr}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        onClick={() => void window.gitDesktop.openExternalUrl(activeDetail.webUrl)}
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        {t.forge.openInBrowser}
                      </Button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-2xs text-fg-muted">
                    <span className="inline-flex items-center gap-1.5 text-fg-secondary font-medium">
                      <ForgeUserAvatar user={activeDetail.author} size="sm" />
                      {activeDetail.author.login}
                    </span>
                    <span>·</span>
                    <span title={activeDetail.createdAt}>
                      {formatRelativeTime(activeDetail.createdAt, locale)}
                    </span>
                    {activeDetail.labels.length > 0 && (
                      <div className="flex flex-wrap gap-1 ml-1">
                        {activeDetail.labels.map((l) => (
                          <LabelPill key={l.name} label={l} />
                        ))}
                      </div>
                    )}
                  </div>

                  {kind === 'pr' && prDetail && (
                    <div className="flex items-center gap-1 pt-1">
                      <button
                        type="button"
                        onClick={() => setPrTab('overview')}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                          prTab === 'overview'
                            ? 'bg-bg-active text-fg-primary'
                            : 'text-fg-muted hover:bg-bg-hover hover:text-fg-secondary'
                        )}
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        {t.forge.tabOverview} ({prDetail.comments.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setPrTab('files')}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                          prTab === 'files'
                            ? 'bg-bg-active text-fg-primary'
                            : 'text-fg-muted hover:bg-bg-hover hover:text-fg-secondary'
                        )}
                      >
                        <FileDiff className="h-3.5 w-3.5" />
                        {t.forge.tabFiles} ({prDetail.files.length})
                      </button>
                    </div>
                  )}
                </div>

                {/* Detail Body */}
                {kind === 'pr' && prTab === 'files' && prDetail ? (
                  <div className="flex-1 overflow-y-auto p-4 space-y-3">
                    {prDetail.filesMayBeTruncated && (
                      <p className="text-xs text-fg-muted">{t.modals.truncatedItems}</p>
                    )}
                    {prDetail.files.map((f) => (
                      <div key={f.filename} ref={(element) => {
                        if (element && assistantFile.current?.number === prDetail.number && assistantFile.current.path === f.filename) {
                          assistantFile.current = null
                          element.scrollIntoView({ block: 'nearest' })
                        }
                      }}>
                        <PatchBlock
                          file={f}
                          headerAction={
                            assistantAvailable ? (
                              <button
                                type="button"
                                title={t.ai.assistantReview}
                                onClick={() =>
                                  attachAssistantContext(
                                    {
                                      kind: 'forgeItem',
                                      target: assistantForgeKey(forgeTarget),
                                      itemKind: 'pr',
                                      number: prDetail.number,
                                      path: f.filename
                                    },
                                    undefined,
                                    t.ai.assistantReview
                                  )
                                }
                                className="inline-flex h-5 shrink-0 items-center gap-1 whitespace-nowrap rounded border border-border-default bg-bg-elevated px-1.5 text-[11px] font-medium text-fg-primary hover:bg-bg-hover"
                              >
                                <Bot className="h-3 w-3 shrink-0 text-accent" />
                                <span>{t.ai.askAi}</span>
                              </button>
                            ) : undefined
                          }
                        />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
                    {/* Visual timeline container connecting Original Post -> Comments */}
                    <div className="relative pl-5 space-y-4 before:absolute before:left-[7px] before:top-3 before:bottom-3 before:w-[1.5px] before:bg-border-default before:content-['']">
                      {/* Original Post Card (isolated inline editing + distinct author styling) */}
                      <OriginalPostCard
                        forgeTarget={forgeTarget}
                        kind={kind}
                        itemNumber={activeDetail.number}
                        webUrl={activeDetail.webUrl}
                        author={activeDetail.author}
                        title={activeDetail.title}
                        body={activeDetail.body}
                        createdAt={activeDetail.createdAt}
                        mentionUsers={mentionUsers}
                        mentionRefs={mentionRefs}
                        onReply={triggerQuoteReply}
                        onUpdated={handleItemUpdated}
                      />

                      {/* Discussion Divider */}
                      <div className="relative flex items-center gap-2 pt-1">
                        <span className="absolute -left-[17px] h-2 w-2 rounded-full bg-border-strong" />
                        <span className="text-xs font-semibold text-fg-secondary">
                          {fmt(t.forge.commentsHeader, { count: activeDetail.comments.length })}
                        </span>
                      </div>

                      {/* Comment Timeline */}
                      {activeDetail.commentsMayBeTruncated && (
                        <p className="text-xs text-fg-muted">{t.modals.truncatedItems}</p>
                      )}
                      {activeDetail.comments.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-border-subtle py-5 text-center text-2xs text-fg-subtle">
                          {t.forge.noComments}
                        </div>
                      ) : (
                        activeDetail.comments.map((comment, idx) => {
                          const authorLogin = comment.author.login.toLowerCase()
                          return (
                            <CommentCard
                              key={comment.id}
                              forgeTarget={forgeTarget}
                              kind={kind}
                              itemNumber={activeDetail.number}
                              itemWebUrl={activeDetail.webUrl}
                              comment={comment}
                              floor={idx + 1}
                              isOp={authorLogin === activeDetail.author.login.toLowerCase()}
                              isOwner={authorLogin === forgeTarget.owner.toLowerCase()}
                              mentionUsers={mentionUsers}
                              mentionRefs={mentionRefs}
                              onReply={triggerQuoteReply}
                              onUpdated={handleCommentUpdated}
                              onDeleted={handleCommentDeleted}
                            />
                          )
                        })
                      )}
                    </div>

                    {/* Isolated Inline Comment Composer */}
                    <CommentComposer
                      forgeTarget={forgeTarget}
                      kind={kind}
                      itemNumber={activeDetail.number}
                      webUrl={activeDetail.webUrl}
                      mentionUsers={mentionUsers}
                      mentionRefs={mentionRefs}
                      replyTarget={replyTarget}
                      onCommentCreated={handleCommentCreated}
                      onOpenSettings={openForgeSettings}
                    />
                  </div>
                )}
              </>
            )}
          </Panel>
        </PanelGroup>
      </div>

      {/* Shared PR / Issue list item context menu */}
      {listCtxMenu && (
        <FixedContextMenu x={listCtxMenu.x} y={listCtxMenu.y} className="min-w-[200px]">
            <button
              type="button"
              onClick={() => {
                const url = listCtxMenu.item.webUrl
                setListCtxMenu(null)
                if (url) void window.gitDesktop.openExternalUrl(url)
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
            >
              <ExternalLink className="h-3.5 w-3.5 text-fg-muted" />
              <span>{t.forge.openInBrowser}</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                const num = `#${listCtxMenu.item.number}`
                setListCtxMenu(null)
                await window.gitDesktop.copyToClipboard(num)
                useAppStore.getState().pushToast({ kind: 'info', title: t.toast.copied })
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover"
            >
              <Copy className="h-3.5 w-3.5 text-fg-muted" />
              <span>{t.forge.copyItemNumber} (#{listCtxMenu.item.number})</span>
            </button>
            {assistantAvailable && forgeTarget && (
              <>
                <div className="my-1 h-px bg-border-subtle" />
                <AssistantMenuItem
                  context={{
                    kind: 'forgeItem',
                    target: assistantForgeKey(forgeTarget),
                    itemKind: kind,
                    number: listCtxMenu.item.number
                  }}
                  onDone={() => setListCtxMenu(null)}
                />
              </>
            )}
        </FixedContextMenu>
      )}

      {/* Isolated Create Issue Modal */}
      {kind === 'issue' && (
        <CreateIssueModal
          open={createOpen}
          onOpenChange={setCreateOpen}
          forgeTarget={forgeTarget}
          mentionUsers={mentionUsers}
          mentionRefs={mentionRefs}
          onCreated={handleIssueCreated}
          onOpenSettings={openForgeSettings}
        />
      )}
    </div>
  )
}
