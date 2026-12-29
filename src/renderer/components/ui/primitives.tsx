import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import * as SwitchPrimitive from '@radix-ui/react-switch'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Info,
  Loader2,
  Search,
  Terminal,
  X
} from 'lucide-react'
import type { FileStatusKind } from '@shared/git-types'
import { cn } from '@renderer/utils/cn'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'

export function AppTooltip({
  content,
  children,
  side = 'bottom'
}: {
  content: React.ReactNode
  children: React.ReactNode
  side?: 'top' | 'right' | 'bottom' | 'left'
}) {
  return (
    <TooltipPrimitive.Root delayDuration={350}>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={6}
          collisionPadding={10}
          className="ui-tooltip-anim z-[90] max-w-[340px] max-h-[220px] overflow-hidden whitespace-pre-wrap break-words rounded-lg border border-border-default bg-bg-elevated px-2.5 py-1.5 text-2xs font-medium leading-relaxed text-fg-primary shadow-popover"
        >
          {content}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  )
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'primary' | 'ghost' | 'danger' | 'subtle'
  size?: 'xs' | 'sm' | 'md'
  /** 执行中：显示旋转图标并禁用点击，与普通禁用相比保持较高的不透明度，表明“正在处理”而非“不可用”。 */
  loading?: boolean
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    { className, variant = 'default', size = 'sm', loading = false, disabled, children, ...props },
    ref
  ) => {
    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        className={cn(
          'ui-press inline-flex items-center justify-center gap-1.5 rounded-md font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:pointer-events-none disabled:opacity-45 whitespace-nowrap',
          size === 'xs' && 'h-6 px-2 text-2xs',
          size === 'sm' && 'h-7 px-2.5 text-xs',
          size === 'md' && 'h-8 px-3 text-xs',
          variant === 'default' &&
            'bg-bg-elevated text-fg-primary border border-border-default hover:bg-bg-hover',
          variant === 'primary' && 'bg-accent-solid text-accent-fg hover:bg-accent-hover shadow-sm',
          variant === 'ghost' && 'text-fg-secondary hover:text-fg-primary hover:bg-bg-hover',
          variant === 'subtle' && 'bg-bg-hover text-fg-primary hover:bg-bg-active',
          variant === 'danger' && 'bg-status-deletedSolid text-white hover:brightness-110 shadow-sm',
          loading && 'disabled:opacity-80',
          className
        )}
        {...props}
      >
        {loading && (
          <Loader2 className={cn('shrink-0 animate-spin', size === 'xs' ? 'h-3 w-3' : 'h-3.5 w-3.5')} />
        )}
        {children}
      </button>
    )
  }
)
Button.displayName = 'Button'

export interface SelectOption<T extends string | number = string> {
  value: T
  label: string
  description?: string
}

export function AppCheckbox({
  checked,
  onCheckedChange,
  label,
  disabled = false,
  className
}: {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  label?: React.ReactNode
  disabled?: boolean
  className?: string
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => !disabled && onCheckedChange(!checked)}
      className={cn(
        'group inline-flex min-w-0 max-w-full items-start gap-2 text-left leading-snug select-none focus-visible:outline-none',
        disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer',
        className
      )}
    >
      {/* 外层高度取标签首行行高（1lh），标签换行时勾选框仍对准第一行 */}
      <span className="flex h-[1lh] shrink-0 items-center">
        <span
          className={cn(
            'ui-press flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-[4.5px] border transition-colors group-focus-visible:ring-1 group-focus-visible:ring-accent',
            checked
              ? 'border-accent-solid bg-accent-solid text-accent-fg shadow-[0_1px_2px_rgba(0,0,0,0.16)]'
              : 'border-border-strong bg-bg-app shadow-[inset_0_1px_1px_rgba(0,0,0,0.06)] group-hover:border-accent'
          )}
        >
          <Check
            className={cn(
              'h-3 w-3 stroke-[2.75] transition-[transform,opacity] duration-150',
              checked ? 'scale-100 opacity-100' : 'scale-50 opacity-0'
            )}
          />
        </span>
      </span>
      {label !== undefined && (
        <span className="min-w-0 break-words text-fg-secondary transition-colors group-hover:text-fg-primary">
          {label}
        </span>
      )}
    </button>
  )
}

export function AppSelect<T extends string | number = string>({
  value,
  options,
  onChange,
  placeholder,
  disabled,
  className,
  mono,
  ariaLabel
}: {
  value: T
  options: Array<SelectOption<T>>
  onChange: (value: T) => void
  placeholder?: string
  disabled?: boolean
  className?: string
  mono?: boolean
  ariaLabel?: string
}) {
  const current = options.find((opt) => opt.value === value)

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild disabled={disabled}>
        <button
          type="button"
          aria-label={ariaLabel}
          className={cn(
            'inline-flex h-8 w-full items-center justify-between gap-2 rounded-lg border border-border-default bg-bg-surface px-2.5 text-xs text-fg-primary transition-colors hover:border-border-strong hover:bg-bg-hover focus:border-accent focus:outline-none disabled:opacity-45 disabled:pointer-events-none',
            mono && 'font-mono',
            className
          )}
        >
          <span className={cn('truncate', !current && 'text-fg-subtle')}>
            {current ? current.label : (placeholder ?? '—')}
          </span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={5}
          className="ui-popover-anim z-[60] min-w-[var(--radix-dropdown-menu-trigger-width)] max-h-[260px] overflow-y-auto rounded-lg border border-border-default bg-bg-elevated p-1 shadow-popover text-xs"
        >
          {options.map((opt) => {
            const active = opt.value === value
            return (
              <DropdownMenu.Item
                key={String(opt.value)}
                onSelect={() => onChange(opt.value)}
                className={cn(
                  'flex cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1.5 outline-none transition-colors',
                  active
                    ? 'bg-bg-selected text-fg-primary font-medium'
                    : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary',
                  mono && 'font-mono'
                )}
              >
                <span className="truncate">{opt.label}</span>
                {active && <Check className="h-3.5 w-3.5 shrink-0 text-accent" />}
              </DropdownMenu.Item>
            )
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

export interface FontPresetItem {
  id: string
  label: string
  fontFamilyPreview: string
}

type FontRowItem =
  | { kind: 'header'; key: string; title: string }
  | { kind: 'preset'; key: string; preset: FontPresetItem }
  | { kind: 'system'; key: string; font: string }

function VirtualizedFontList({
  rows,
  loadingFonts,
  isSelected,
  onSelectPreset,
  onSelectSystemFont
}: {
  rows: FontRowItem[]
  loadingFonts: boolean
  isSelected: (kind: 'preset' | 'system', key: string) => boolean
  onSelectPreset: (presetId: string) => void
  onSelectSystemFont: (fontName: string) => void
}) {
  const { t } = useI18n()
  const scrollRef = useRef<HTMLDivElement>(null)

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => (rows[index]?.kind === 'header' ? 26 : 30),
    overscan: 8
  })

  useEffect(() => {
    virtualizer.measure()
  }, [rows, virtualizer])

  if (loadingFonts) {
    return (
      <div className="px-2.5 py-6 text-center text-2xs text-fg-muted">{t.settings.fontLoading}</div>
    )
  }

  if (rows.length === 0) {
    return (
      <div className="px-2.5 py-6 text-center text-2xs text-fg-muted">{t.settings.fontNoMatch}</div>
    )
  }

  return (
    <div ref={scrollRef} className="h-[280px] overflow-y-auto p-1">
      <div
        style={{
          height: `${virtualizer.getTotalSize()}px`,
          width: '100%',
          position: 'relative'
        }}
      >
        {virtualizer.getVirtualItems().map((vRow) => {
          const item = rows[vRow.index]
          if (!item) return null

          return (
            <div
              key={item.key}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: `${vRow.size}px`,
                transform: `translateY(${vRow.start}px)`
              }}
            >
              {item.kind === 'header' ? (
                <div className="flex h-[26px] items-center px-2 text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
                  {item.title}
                </div>
              ) : item.kind === 'preset' ? (
                (() => {
                  const active = isSelected('preset', item.preset.id)
                  return (
                    <button
                      type="button"
                      onClick={() => onSelectPreset(item.preset.id)}
                      className={cn(
                        'flex h-[28px] w-full items-center justify-between gap-2 rounded-md px-2.5 text-left text-xs transition-colors',
                        active
                          ? 'bg-bg-selected text-fg-primary font-medium'
                          : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                      )}
                    >
                      <span className="truncate">{item.preset.label}</span>
                      {active && <Check className="h-3.5 w-3.5 shrink-0 text-accent" />}
                    </button>
                  )
                })()
              ) : (
                (() => {
                  const active = isSelected('system', item.font)
                  return (
                    <button
                      type="button"
                      onClick={() => onSelectSystemFont(item.font)}
                      className={cn(
                        'flex h-[28px] w-full items-center justify-between gap-2 rounded-md px-2.5 text-left text-xs transition-colors',
                        active
                          ? 'bg-bg-selected text-fg-primary font-medium'
                          : 'text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                      )}
                    >
                      <span className="truncate">{item.font}</span>
                      {active && <Check className="h-3.5 w-3.5 shrink-0 text-accent" />}
                    </button>
                  )
                })()
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function FontPicker({
  selectedLabel,
  selectedPreviewFont,
  isSelected,
  presets,
  systemFonts,
  loadingFonts,
  monospaceOnlyHint = false,
  onSelectPreset,
  onSelectSystemFont
}: {
  selectedLabel: string
  selectedPreviewFont: string
  isSelected: (kind: 'preset' | 'system', key: string) => boolean
  presets: FontPresetItem[]
  systemFonts: string[]
  loadingFonts: boolean
  monospaceOnlyHint?: boolean
  onSelectPreset: (presetId: string) => void
  onSelectSystemFont: (fontName: string) => void
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')

  const rows = useMemo<FontRowItem[]>(() => {
    const q = query.trim().toLowerCase()
    const list: FontRowItem[] = []

    const filteredPresets = q
      ? presets.filter((p) => p.label.toLowerCase().includes(q))
      : presets
    if (filteredPresets.length > 0) {
      list.push({
        kind: 'header',
        key: 'hdr-presets',
        title: t.settings.fontRecommendedGroup
      })
      for (const preset of filteredPresets) {
        list.push({ kind: 'preset', key: `preset-${preset.id}`, preset })
      }
    }

    const matched = q
      ? systemFonts.filter((f) => f.toLowerCase().includes(q))
      : systemFonts

    if (monospaceOnlyHint) {
      const monoRe =
        /(mono|code|consolas|courier|fira|jetbrains|cascadia|nerd|sarasa|hack|iosevka|ubuntu mono|source code)/i
      const monos: string[] = []
      const others: string[] = []
      for (const f of matched) {
        if (monoRe.test(f)) monos.push(f)
        else others.push(f)
      }
      if (monos.length > 0) {
        list.push({
          kind: 'header',
          key: 'hdr-mono',
          title: `${t.settings.fontMonoDetectedGroup} (${monos.length})`
        })
        for (const font of monos) {
          list.push({ kind: 'system', key: `mono-${font}`, font })
        }
      }
      if (others.length > 0) {
        list.push({
          kind: 'header',
          key: 'hdr-all',
          title: `${t.settings.fontAllSystemGroup} (${others.length})`
        })
        for (const font of others) {
          list.push({ kind: 'system', key: `sys-${font}`, font })
        }
      }
    } else if (matched.length > 0) {
      list.push({
        kind: 'header',
        key: 'hdr-all',
        title: `${t.settings.fontAllSystemGroup} (${matched.length})`
      })
      for (const font of matched) {
        list.push({ kind: 'system', key: `sys-${font}`, font })
      }
    }

    return list
  }, [presets, systemFonts, query, monospaceOnlyHint, t])

  return (
    <DropdownMenu.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setQuery('')
      }}
    >
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          className="inline-flex h-8 w-full items-center justify-between gap-2 rounded-lg border border-border-default bg-bg-surface px-2.5 text-xs text-fg-primary transition-colors hover:border-border-strong hover:bg-bg-hover focus:border-accent focus:outline-none"
        >
          <span className="truncate" style={{ fontFamily: selectedPreviewFont }}>
            {selectedLabel}
          </span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
        </button>
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={5}
          onCloseAutoFocus={(e) => e.preventDefault()}
          className="ui-popover-anim z-[60] w-[300px] overflow-hidden rounded-xl border border-border-default bg-bg-elevated shadow-popover text-xs"
        >
          {/* Search input inside picker */}
          <div className="flex items-center gap-2 border-b border-border-subtle px-2.5 py-2">
            <Search className="h-3.5 w-3.5 text-fg-muted shrink-0" />
            <input
              autoFocus
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
              placeholder={t.settings.fontSearchPlaceholder}
              className="w-full bg-transparent text-xs text-fg-primary placeholder:text-fg-subtle focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="flex shrink-0 items-center justify-center text-fg-muted hover:text-fg-primary"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          {open && (
            <VirtualizedFontList
              rows={rows}
              loadingFonts={loadingFonts}
              isSelected={isSelected}
              onSelectPreset={(id) => {
                onSelectPreset(id)
                setOpen(false)
              }}
              onSelectSystemFont={(font) => {
                onSelectSystemFont(font)
                setOpen(false)
              }}
            />
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

export function AppSwitch({
  checked,
  onCheckedChange,
  disabled
}: {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  disabled?: boolean
}) {
  return (
    <SwitchPrimitive.Root
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      className={cn(
        'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:opacity-45',
        checked ? 'bg-accent' : 'bg-border-strong'
      )}
    >
      <SwitchPrimitive.Thumb
        className={cn(
          'pointer-events-none block h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-150 ease-out',
          checked ? 'translate-x-4' : 'translate-x-0.5'
        )}
      />
    </SwitchPrimitive.Root>
  )
}

export function StatusBadge({ status }: { status: FileStatusKind }) {
  const { t } = useI18n()
  const config: Record<FileStatusKind, { letter: string; cls: string }> = {
    added: { letter: 'A', cls: 'text-status-added bg-status-addedBg' },
    modified: { letter: 'M', cls: 'text-status-modified bg-status-modifiedBg' },
    deleted: { letter: 'D', cls: 'text-status-deleted bg-status-deletedBg' },
    renamed: { letter: 'R', cls: 'text-status-renamed bg-status-renamedBg' },
    copied: { letter: 'C', cls: 'text-status-renamed bg-status-renamedBg' },
    untracked: { letter: 'U', cls: 'text-status-untracked bg-status-untrackedBg' },
    unmerged: { letter: '!', cls: 'text-status-conflict bg-status-conflictBg' },
    typechange: { letter: 'T', cls: 'text-status-modified bg-status-modifiedBg' }
  }
  const item = config[status] ?? config.modified
  return (
    <span
      title={t.status[status]}
      className={cn(
        'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[10px] font-mono font-semibold',
        item.cls
      )}
    >
      {item.letter}
    </span>
  )
}

export function ToastContainer() {
  const toasts = useAppStore((s) => s.toasts)
  const dismissToast = useAppStore((s) => s.dismissToast)
  const setLogDrawerOpen = useAppStore((s) => s.setLogDrawerOpen)
  const setBottomDrawerTab = useAppStore((s) => s.setBottomDrawerTab)
  const { t } = useI18n()

  if (toasts.length === 0) return null

  return (
    <div className="fixed bottom-10 right-4 z-50 flex flex-col gap-2 w-[360px] max-w-[90vw] pointer-events-none">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={cn(
            'ui-toast-anim pointer-events-auto rounded-lg border bg-bg-elevated p-3 shadow-modal flex items-start gap-2.5',
            toast.kind === 'error'
              ? 'border-status-deleted'
              : toast.kind === 'success'
                ? 'border-status-added'
                : 'border-border-default'
          )}
        >
          {/* 高度取标题首行行高（1lh），图标在其中居中，对准标题首行中线 */}
          <div className="flex h-[1lh] shrink-0 items-center text-xs leading-snug">
            {toast.kind === 'error' ? (
              <AlertCircle className="h-4 w-4 text-status-deleted" />
            ) : toast.kind === 'success' ? (
              <CheckCircle2 className="h-4 w-4 text-status-added" />
            ) : (
              <Info className="h-4 w-4 text-accent" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-fg-primary leading-snug">{toast.title}</div>
            {toast.detail && (
              <div className="mt-1 text-2xs text-fg-secondary leading-relaxed">{toast.detail}</div>
            )}
            {(toast.showLogAction || toast.action) && (
              <div className="mt-2 flex flex-wrap items-center gap-3">
                {toast.action && (
                  <button
                    type="button"
                    onClick={() => {
                      toast.action?.onClick()
                      dismissToast(toast.id)
                    }}
                    className="inline-flex items-center gap-1 text-2xs font-medium text-status-deleted hover:underline"
                  >
                    {toast.action.label}
                  </button>
                )}
                {toast.showLogAction && (
                  <button
                    type="button"
                    onClick={() => {
                      setBottomDrawerTab('logs')
                      setLogDrawerOpen(true)
                      dismissToast(toast.id)
                    }}
                    className="inline-flex items-center gap-1 text-2xs font-medium text-accent hover:underline"
                  >
                    <Terminal className="h-3 w-3" />
                    {t.statusbar.viewLog}
                  </button>
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => dismissToast(toast.id)}
            className="flex h-[1lh] shrink-0 items-center justify-center rounded px-0.5 text-xs leading-snug text-fg-muted hover:text-fg-primary"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  )
}
