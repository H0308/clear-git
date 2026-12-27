import { useEffect, useState } from 'react'
import type { AvatarLookupRequest, AvatarSource } from '@shared/git-types'
import { cn, getRepoGradient } from '@renderer/utils/cn'

interface ClientAvatarEntry {
  dataUrl: string | null
  source: AvatarSource
  triedRemotes: Set<string>
}

const SOURCE_LABELS: Record<AvatarSource, string> = {
  github: 'GitHub',
  gravatar: 'Gravatar',
  cravatar: 'Cravatar',
  none: ''
}

// Module-level cache & micro-batched IPC queue so virtualized commit lists stay 60fps
const avatarCache = new Map<string, ClientAvatarEntry>()
const pendingQueue = new Map<string, AvatarLookupRequest>()
const inflightKeys = new Set<string>()
const listeners = new Set<() => void>()
let flushTimer: ReturnType<typeof setTimeout> | null = null
let cacheGeneration = 0
const EMPTY_AVATAR: ClientAvatarEntry = { dataUrl: null, source: 'none', triedRemotes: new Set() }

export function clearClientAvatarCache(): void {
  cacheGeneration++
  avatarCache.clear()
  pendingQueue.clear()
  inflightKeys.clear()
  if (flushTimer) clearTimeout(flushTimer)
  flushTimer = null
  notifyListeners()
}

function notifyListeners(): void {
  for (const fn of listeners) fn()
}

function normalizeRemoteKey(remoteUrl?: string): string {
  return (remoteUrl || '').trim().toLowerCase()
}

function isCacheSatisfied(entry: ClientAvatarEntry | undefined, remoteUrl?: string): boolean {
  if (!entry) return false
  if (entry.source === 'github' && entry.dataUrl) return true
  const rKey = normalizeRemoteKey(remoteUrl)
  if (rKey && !entry.triedRemotes.has(rKey)) return false
  return true
}

function scheduleFlush(): void {
  if (flushTimer) return
  flushTimer = setTimeout(() => {
    flushTimer = null
    if (pendingQueue.size === 0) return
    const batch = Array.from(pendingQueue.values())
    const generation = cacheGeneration
    pendingQueue.clear()
    const batchKeys = batch.map((b) => `${b.email}|${normalizeRemoteKey(b.remoteUrl)}`)
    for (const k of batchKeys) inflightKeys.add(k)

    const batchRemoteByEmail = new Map(batch.map((b) => [b.email, normalizeRemoteKey(b.remoteUrl)]))
    void window.gitDesktop
      .resolveAvatars(batch)
      .then((res) => {
        if (generation !== cacheGeneration) return
        for (const [email, resolved] of Object.entries(res)) {
          const prev = avatarCache.get(email)
          const tried = new Set(prev?.triedRemotes ?? [])
          const rKey = batchRemoteByEmail.get(email)
          if (rKey) tried.add(rKey)
          avatarCache.set(email, {
            dataUrl: resolved.dataUrl,
            source: resolved.source,
            triedRemotes: tried
          })
        }
      })
      .catch(() => {
        if (generation !== cacheGeneration) return
        for (const item of batch) {
          const prev = avatarCache.get(item.email)
          const tried = new Set(prev?.triedRemotes ?? [])
          const rKey = normalizeRemoteKey(item.remoteUrl)
          if (rKey) tried.add(rKey)
          if (!prev) {
            avatarCache.set(item.email, { dataUrl: null, source: 'none', triedRemotes: tried })
          }
        }
      })
      .finally(() => {
        if (generation !== cacheGeneration) return
        for (const k of batchKeys) inflightKeys.delete(k)
        notifyListeners()
      })
  }, 20)
}

function requestAvatar(req: AvatarLookupRequest): void {
  const email = req.email.trim().toLowerCase()
  if (!email) return
  if (isCacheSatisfied(avatarCache.get(email), req.remoteUrl)) return
  const inflightKey = `${email}|${normalizeRemoteKey(req.remoteUrl)}`
  if (inflightKeys.has(inflightKey)) return

  const queued = pendingQueue.get(email)
  if (queued) {
    const merged = Array.from(
      new Set([
        ...(queued.commitHashes ?? []),
        ...(queued.commitHash ? [queued.commitHash] : []),
        ...(req.commitHashes ?? []),
        ...(req.commitHash ? [req.commitHash] : [])
      ])
    ).slice(0, 8)
    pendingQueue.set(email, {
      ...queued,
      remoteUrl: queued.remoteUrl || req.remoteUrl,
      commitHashes: merged
    })
  } else {
    pendingQueue.set(email, { ...req, email })
  }
  scheduleFlush()
}

function getAuthorInitials(name: string, email: string): string {
  const cleaned = (name || email || '?').trim()
  if (!cleaned) return '?'
  if (/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(cleaned[0])) {
    return cleaned[0]
  }
  const parts = cleaned.split(/[\s._-]+/).filter(Boolean)
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  }
  return cleaned[0].toUpperCase()
}

const SIZE_CLASS: Record<'xs' | 'sm' | 'md', string> = {
  xs: 'h-4 w-4 text-[9px]',
  sm: 'h-[18px] w-[18px] text-[9.5px]',
  md: 'h-6 w-6 text-[11px]'
}

interface AuthorAvatarProps {
  name: string
  email: string
  remoteUrl?: string
  commitHash?: string
  commitHashes?: string[]
  size?: 'xs' | 'sm' | 'md'
  className?: string
}

export function AuthorAvatar({
  name,
  email,
  remoteUrl,
  commitHash,
  commitHashes,
  size = 'sm',
  className
}: AuthorAvatarProps) {
  const key = email.trim().toLowerCase()
  const [entry, setEntry] = useState<ClientAvatarEntry>(() => avatarCache.get(key) ?? EMPTY_AVATAR)

  useEffect(() => {
    setEntry(avatarCache.get(key) ?? EMPTY_AVATAR)
    if (!key) {
      return
    }
    const request = { email: key, name, remoteUrl, commitHash, commitHashes }
    let generation = cacheGeneration
    const onUpdate = () => {
      setEntry(avatarCache.get(key) ?? EMPTY_AVATAR)
      if (generation !== cacheGeneration) {
        generation = cacheGeneration
        requestAvatar(request)
      }
    }
    listeners.add(onUpdate)
    requestAvatar(request)
    return () => {
      listeners.delete(onUpdate)
    }
  }, [key, name, remoteUrl, commitHash, commitHashes])

  const initials = getAuthorInitials(name, email)
  const sourceLabel = SOURCE_LABELS[entry.source]
  const tooltip = sourceLabel
    ? `${name}${email ? ` <${email}>` : ''} · ${sourceLabel}`
    : `${name}${email ? ` <${email}>` : ''}`

  return (
    <span
      title={tooltip}
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full select-none ring-1 ring-black/10 dark:ring-white/15',
        SIZE_CLASS[size],
        className
      )}
      style={
        entry.dataUrl
          ? undefined
          : {
              background: getRepoGradient(key || name)
            }
      }
    >
      {entry.dataUrl ? (
        <img
          src={entry.dataUrl}
          alt={name}
          draggable={false}
          className="h-full w-full object-cover"
        />
      ) : (
        <span className="font-semibold leading-none tracking-tight text-white/95">
          {initials}
        </span>
      )}
    </span>
  )
}
