import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronDown, Settings, UserRound } from 'lucide-react'
import {
  DEFAULT_FORGE_CONFIG,
  forgeRepoKey,
  formatForgeAccountDisplayName,
  listMatchingForgeAccounts,
  type ForgeAccountMatchReason,
  type ForgeRepoTarget
} from '@shared/forge-types'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { Button } from '@renderer/components/ui/primitives'
import { cn } from '@renderer/utils/cn'

export function ForgeAccountSwitcher({
  repoPath,
  target,
  variant = 'pill'
}: {
  repoPath: string
  target: ForgeRepoTarget
  variant?: 'pill' | 'button'
}) {
  const { t } = useI18n()
  const forgeConfig = useAppStore((s) => s.settings.forge ?? DEFAULT_FORGE_CONFIG)
  const setRepoForgeAccount = useAppStore((s) => s.setRepoForgeAccount)
  const setSettingsModalOpen = useAppStore((s) => s.setSettingsModalOpen)

  const matchingAccounts = listMatchingForgeAccounts(forgeConfig, target)
  const explicitBinding = forgeConfig.repoAccounts[forgeRepoKey(repoPath)]
  const activeAccount = target.accountId
    ? matchingAccounts.find((a) => a.id === target.accountId)
    : undefined

  // In header pill mode, only display when switching makes sense (2+ matching accounts or explicit repo pin)
  if (variant === 'pill' && matchingAccounts.length < 2 && !explicitBinding) {
    return null
  }
  // In error button mode, display whenever at least one matching account exists to try
  if (variant === 'button' && matchingAccounts.length === 0) {
    return null
  }

  const reasonLabel = (reason?: ForgeAccountMatchReason): string => {
    switch (reason) {
      case 'repo':
        return t.forge.accountReasonRepo
      case 'sshAlias':
        return t.forge.accountReasonSsh
      case 'scope':
        return t.forge.accountReasonScope
      case 'username':
        return t.forge.accountReasonUsername
      case 'default':
        return t.forge.accountReasonDefault
      default:
        return ''
    }
  }

  const activeLabel = activeAccount
    ? formatForgeAccountDisplayName(activeAccount)
    : target.provider === 'github' && target.host === 'github.com'
      ? t.forge.accountLocalGh
      : t.forge.accountAnonymous

  const itemCls =
    'flex w-full cursor-pointer select-none items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs text-fg-primary outline-none data-[highlighted]:bg-bg-hover'

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        {variant === 'button' ? (
          <Button size="sm">
            <UserRound className="h-3.5 w-3.5 shrink-0" />
            <span>{t.forge.accountSwitchBtn}</span>
            <ChevronDown className="h-3 w-3 shrink-0 text-fg-muted" />
          </Button>
        ) : (
          <button
            type="button"
            title={`${t.forge.accountSwitchLabel}：${activeLabel}${
              target.matchedBy ? ` (${reasonLabel(target.matchedBy)})` : ''
            }`}
            className="inline-flex max-w-[140px] shrink-0 items-center gap-1 rounded-md border border-border-subtle bg-bg-app px-2 py-0.5 text-2xs text-fg-secondary transition-colors hover:border-border-default hover:bg-bg-hover hover:text-fg-primary"
          >
            <UserRound className="h-3 w-3 shrink-0 text-fg-muted" />
            <span className="min-w-0 truncate">{activeLabel}</span>
            <ChevronDown className="h-3 w-3 shrink-0 text-fg-subtle" />
          </button>
        )}
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={4}
          className="ui-popover-anim z-50 min-w-[220px] max-w-[280px] rounded-lg border border-border-default bg-bg-elevated p-1 shadow-lg"
        >
          <div className="px-2 py-1 text-[10px] font-medium text-fg-muted">
            {t.forge.accountSwitchLabel}
          </div>

          <DropdownMenu.Item
            className={itemCls}
            onSelect={() => void setRepoForgeAccount(repoPath, null)}
          >
            <div className="min-w-0 flex-1">
              <div className="truncate">{t.forge.accountAuto}</div>
              {!explicitBinding && target.matchedBy && (
                <div className="truncate text-[10px] text-fg-muted">
                  {reasonLabel(target.matchedBy)}
                </div>
              )}
            </div>
            {!explicitBinding && <Check className="h-3.5 w-3.5 shrink-0 text-accent" />}
          </DropdownMenu.Item>

          <DropdownMenu.Separator className="my-1 h-px bg-border-subtle" />

          {matchingAccounts.map((account) => {
            const isSelected = Boolean(explicitBinding && explicitBinding === account.id)
            const isActive = target.accountId === account.id
            return (
              <DropdownMenu.Item
                key={account.id}
                className={itemCls}
                onSelect={() => void setRepoForgeAccount(repoPath, account.id)}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">
                    {formatForgeAccountDisplayName(account)}
                  </div>
                  {(account.scopes.length > 0 || isActive) && (
                    <div className="truncate text-[10px] text-fg-muted">
                      {isActive && target.matchedBy
                        ? reasonLabel(target.matchedBy)
                        : account.scopes.join(', ')}
                    </div>
                  )}
                </div>
                <Check
                  className={cn(
                    'h-3.5 w-3.5 shrink-0',
                    isSelected
                      ? 'text-accent opacity-100'
                      : isActive
                        ? 'text-fg-muted opacity-70'
                        : 'opacity-0'
                  )}
                />
              </DropdownMenu.Item>
            )
          })}

          <DropdownMenu.Separator className="my-1 h-px bg-border-subtle" />

          <DropdownMenu.Item
            className={itemCls}
            onSelect={() => setSettingsModalOpen(true, 'forge')}
          >
            <span className="inline-flex items-center gap-1.5 text-fg-secondary">
              <Settings className="h-3.5 w-3.5 shrink-0" />
              <span>{t.forge.accountManage}</span>
            </span>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
