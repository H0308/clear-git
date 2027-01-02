import { useEffect, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Check,
  Compass,
  Download,
  FileCode2,
  FileDiff,
  FolderOpen,
  GitBranch,
  GitMerge,
  Globe,
  Keyboard,
  LayoutPanelLeft,
  MessageSquare,
  Monitor,
  Moon,
  Network,
  Plus,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Terminal
} from 'lucide-react'
import type { AccentChoice, ThemeMode } from '@shared/settings-types'
import { getThemePalette } from '@shared/themes'
import { useAppStore } from '@renderer/stores/appStore'
import { useI18n } from '@renderer/hooks/useI18n'
import { ClearGitMark } from '@renderer/components/ui/BrandLogo'
import { Button } from '@renderer/components/ui/primitives'
import { DialogCloseButton } from '@renderer/components/modals/DialogCloseButton'
import { ACCENT_PALETTES } from '@renderer/utils/appearance'
import { useResolvedTheme } from '@renderer/hooks/useResolvedTheme'
import { cn } from '@renderer/utils/cn'

const TOTAL_STEPS = 6

export function OnboardingModal() {
  const { t, fmt } = useI18n()
  const open = useAppStore((s) => s.onboardingModalOpen)
  const setOpen = useAppStore((s) => s.setOnboardingModalOpen)
  const settings = useAppStore((s) => s.settings)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const addRepository = useAppStore((s) => s.addRepository)
  const setCloneModalOpen = useAppStore((s) => s.setCloneModalOpen)
  const setSettingsModalOpen = useAppStore((s) => s.setSettingsModalOpen)

  const [step, setStep] = useState(0)

  useEffect(() => {
    if (open) {
      setStep(0)
    }
  }, [open])

  const finishAndClose = () => {
    setOpen(false)
    if (!settings.onboardingCompleted) {
      void updateSettings({ onboardingCompleted: true })
    }
  }

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault()
        setStep((s) => Math.min(TOTAL_STEPS - 1, s + 1))
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        setStep((s) => Math.max(0, s - 1))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])

  const resolvedTheme = useResolvedTheme(settings.theme)
  const themePalette = getThemePalette(settings.colorTheme, resolvedTheme === 'dark')
  const accentOptions: Array<{ id: AccentChoice; label: string; swatch: string; checkColor?: string }> = [
    { id: 'theme', label: t.settings.accentTheme, swatch: themePalette.accent, checkColor: themePalette.accentFg },
    { id: 'indigo', label: t.settings.accentIndigo, swatch: ACCENT_PALETTES.indigo[resolvedTheme].swatch },
    { id: 'blue', label: t.settings.accentBlue, swatch: ACCENT_PALETTES.blue[resolvedTheme].swatch },
    { id: 'emerald', label: t.settings.accentEmerald, swatch: ACCENT_PALETTES.emerald[resolvedTheme].swatch },
    { id: 'teal', label: t.settings.accentTeal, swatch: ACCENT_PALETTES.teal[resolvedTheme].swatch },
    { id: 'amber', label: t.settings.accentAmber, swatch: ACCENT_PALETTES.amber[resolvedTheme].swatch },
    { id: 'rose', label: t.settings.accentRose, swatch: ACCENT_PALETTES.rose[resolvedTheme].swatch },
    { id: 'slate', label: t.settings.accentSlate, swatch: ACCENT_PALETTES.slate[resolvedTheme].swatch }
  ]

  const themeOptions: Array<{ mode: ThemeMode; label: string; icon: JSX.Element }> = [
    { mode: 'dark', label: t.settings.themeDark, icon: <Moon className="h-3.5 w-3.5" /> },
    { mode: 'light', label: t.settings.themeLight, icon: <Sun className="h-3.5 w-3.5" /> },
    { mode: 'system', label: t.settings.themeSystem, icon: <Monitor className="h-3.5 w-3.5" /> }
  ]

  const stepMeta = [
    {
      icon: <ClearGitMark className="h-5 w-5" />,
      title: t.onboarding.steps.welcomeTitle,
      desc: t.onboarding.steps.welcomeDesc
    },
    {
      icon: <LayoutPanelLeft className="h-5 w-5" />,
      title: t.onboarding.steps.workspaceTitle,
      desc: t.onboarding.steps.workspaceDesc
    },
    {
      icon: <FileDiff className="h-5 w-5" />,
      title: t.onboarding.steps.diffTitle,
      desc: t.onboarding.steps.diffDesc
    },
    {
      icon: <Terminal className="h-5 w-5" />,
      title: t.onboarding.steps.toolsTitle,
      desc: t.onboarding.steps.toolsDesc
    },
    {
      icon: <Sparkles className="h-5 w-5" />,
      title: t.onboarding.steps.aiTitle,
      desc: t.onboarding.steps.aiDesc
    },
    {
      icon: <Keyboard className="h-5 w-5" />,
      title: t.onboarding.steps.shortcutsTitle,
      desc: t.onboarding.steps.shortcutsDesc
    }
  ]

  const isTopTabs = (settings.repoNavPosition ?? 'sidebar') === 'tabs'

  const current = stepMeta[step]

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) finishAndClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/48 ui-overlay-anim" />
        <Dialog.Content className="ui-dialog-anim pointer-events-auto flex max-h-[86vh] w-[680px] max-w-[92vw] flex-col overflow-hidden rounded-xl border border-border-default bg-bg-elevated shadow-modal focus:outline-none">
          {/* Header */}
          <div className="glass-pane-tint flex shrink-0 items-center justify-between gap-3 border-b border-border-subtle bg-bg-sidebar px-5 py-3.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="inline-flex items-center gap-1.5 rounded-md bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">
                <Compass className="h-3.5 w-3.5" />
                <span>{t.onboarding.badge}</span>
              </span>
              <span className="text-[11px] font-mono text-fg-muted">
                {fmt(t.onboarding.stepCounter, { current: step + 1, total: TOTAL_STEPS })}
              </span>
            </div>

            <div className="flex items-center gap-3">
              {/* Clickable step indicator dots */}
              <div className="flex items-center gap-1.5">
                {stepMeta.map((meta, idx) => (
                  <button
                    key={meta.title}
                    type="button"
                    aria-label={meta.title}
                    onClick={() => setStep(idx)}
                    className={cn(
                      'h-2 rounded-full transition-[width,background-color] duration-150',
                      idx === step
                        ? 'w-5 bg-accent'
                        : idx < step
                          ? 'w-2 bg-accent-soft border border-accent'
                          : 'w-2 bg-border-default hover:bg-fg-subtle'
                    )}
                  />
                ))}
              </div>

              <DialogCloseButton />
            </div>
          </div>

          {/* Body */}
          <div className="glass-pane-clear flex-1 overflow-y-auto bg-bg-app p-5">
            <div key={step} className="ui-overlay-anim space-y-4">
              {/* Step Title Hero */}
              <div className="flex items-start gap-3.5">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-solid text-accent-fg shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]">
                  {current.icon}
                </span>
                <div className="min-w-0">
                  <Dialog.Title className="text-base font-semibold text-fg-primary">
                    {current.title}
                  </Dialog.Title>
                  <Dialog.Description className="mt-1 text-xs leading-relaxed text-fg-secondary">
                    {current.desc}
                  </Dialog.Description>
                </div>
              </div>

              {/* STEP 0: Welcome & Live Preferences */}
              {step === 0 && (
                <div className="space-y-3 rounded-xl border border-border-default bg-bg-surface p-3.5">
                  {/* Language */}
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-xs font-medium text-fg-primary">
                      {t.onboarding.steps.welcomeLangLabel}
                    </span>
                    <div className="flex items-center rounded-lg border border-border-default bg-bg-app p-0.5">
                      {(['zh-CN', 'en-US'] as const).map((lang) => (
                        <button
                          key={lang}
                          type="button"
                          onClick={() => void updateSettings({ locale: lang })}
                          className={cn(
                            'rounded-md px-3 py-1 text-xs font-medium transition-colors',
                            settings.locale === lang
                              ? 'bg-accent-solid text-accent-fg'
                              : 'text-fg-secondary hover:text-fg-primary'
                          )}
                        >
                          {lang === 'zh-CN' ? '简体中文' : 'English'}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Theme Mode */}
                  <div className="space-y-2 border-t border-border-subtle pt-3">
                    <div className="text-xs font-medium text-fg-primary">
                      {t.onboarding.steps.welcomeThemeLabel}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {themeOptions.map((opt) => {
                        const active = settings.theme === opt.mode
                        return (
                          <button
                            key={opt.mode}
                            type="button"
                            onClick={() => void updateSettings({ theme: opt.mode })}
                            className={cn(
                              'ui-press flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium',
                              active
                                ? 'border-accent bg-accent-soft text-accent'
                                : 'border-border-default bg-bg-app text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                            )}
                          >
                            {opt.icon}
                            <span>{opt.label}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {/* Layout Mode */}
                  <div className="space-y-2 border-t border-border-subtle pt-3">
                    <div className="text-xs font-medium text-fg-primary">
                      {t.onboarding.steps.welcomeLayoutLabel}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {(
                        [
                          { id: 'compact', label: t.settings.layoutCompact },
                          { id: 'islands', label: t.settings.layoutIslands }
                        ] as const
                      ).map((opt) => {
                        const active = (settings.layoutMode || 'compact') === opt.id
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => void updateSettings({ layoutMode: opt.id })}
                            className={cn(
                              'ui-press flex items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-xs font-medium',
                              active
                                ? 'border-accent bg-accent-soft text-accent'
                                : 'border-border-default bg-bg-app text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                            )}
                          >
                            {opt.id === 'compact' ? (
                              <div className="flex h-6 w-9 shrink-0 overflow-hidden rounded-[3px] border border-current/35 bg-bg-app">
                                <div className="w-2 border-r border-current/25 bg-current/15" />
                                <div className="w-2.5 border-r border-current/25 bg-current/10" />
                                <div className="flex-1" />
                              </div>
                            ) : (
                              <div className="flex h-6 w-9 shrink-0 gap-[2px] rounded-[4px] bg-current/10 p-[2px]">
                                <div className="w-2 rounded-[2px] border border-current/35 bg-bg-app" />
                                <div className="w-2.5 rounded-[2px] border border-current/35 bg-bg-app" />
                                <div className="flex-1 rounded-[2px] border border-current/35 bg-bg-app" />
                              </div>
                            )}
                            <span className="truncate">{opt.label}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {/* Repository List Position */}
                  <div className="space-y-2 border-t border-border-subtle pt-3">
                    <div className="text-xs font-medium text-fg-primary">
                      {t.onboarding.steps.welcomeRepoNavLabel}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {(
                        [
                          { id: 'sidebar', label: t.settings.repoNavSidebar },
                          { id: 'tabs', label: t.settings.repoNavTabs }
                        ] as const
                      ).map((opt) => {
                        const active = (settings.repoNavPosition ?? 'sidebar') === opt.id
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => void updateSettings({ repoNavPosition: opt.id })}
                            className={cn(
                              'ui-press flex items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-xs font-medium',
                              active
                                ? 'border-accent bg-accent-soft text-accent'
                                : 'border-border-default bg-bg-app text-fg-secondary hover:bg-bg-hover hover:text-fg-primary'
                            )}
                          >
                            {opt.id === 'sidebar' ? (
                              <div className="flex h-6 w-9 shrink-0 overflow-hidden rounded-[3px] border border-current/35 bg-bg-app">
                                <div className="flex w-2.5 flex-col gap-[2px] border-r border-current/25 bg-current/10 p-[2px]">
                                  <div className="h-[2.5px] rounded-[1px] bg-current/45" />
                                  <div className="h-[2.5px] rounded-[1px] bg-current/25" />
                                  <div className="h-[2.5px] rounded-[1px] bg-current/25" />
                                </div>
                                <div className="flex-1" />
                              </div>
                            ) : (
                              <div className="flex h-6 w-9 shrink-0 flex-col overflow-hidden rounded-[3px] border border-current/35 bg-bg-app">
                                <div className="flex h-2 items-end gap-[2px] border-b border-current/25 bg-current/10 px-[2px]">
                                  <div className="h-[4px] w-2 rounded-t-[1px] bg-current/45" />
                                  <div className="h-[4px] w-2 rounded-t-[1px] bg-current/25" />
                                  <div className="h-[4px] w-2 rounded-t-[1px] bg-current/25" />
                                </div>
                                <div className="flex-1" />
                              </div>
                            )}
                            <span className="truncate">{opt.label}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {/* Accent Swatches */}
                  <div className="space-y-2 border-t border-border-subtle pt-3">
                    <div className="text-xs font-medium text-fg-primary">
                      {t.onboarding.steps.welcomeAccentLabel}
                    </div>
                    <div className="grid grid-cols-8 gap-1.5">
                      {accentOptions.map((opt) => {
                        const active = settings.accentColor === opt.id
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => void updateSettings({ accentColor: opt.id })}
                            className={cn(
                              'ui-press flex flex-col items-center gap-1 rounded-lg border px-1 py-1.5 text-[11px] font-medium',
                              active
                                ? 'border-accent bg-accent-soft text-fg-primary'
                                : 'border-border-subtle bg-bg-app text-fg-secondary hover:border-border-default hover:text-fg-primary'
                            )}
                          >
                            <span
                              className="flex h-4 w-4 items-center justify-center rounded-full"
                              style={{ backgroundColor: opt.swatch }}
                            >
                              {active && (
                                <Check
                                  className="h-2.5 w-2.5 stroke-[3]"
                                  style={{ color: opt.checkColor ?? '#ffffff' }}
                                />
                              )}
                            </span>
                            <span className="truncate max-w-full">{opt.label}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* STEP 1: Workspace & Multi-Repo */}
              {step === 1 && (
                <div className="space-y-3">
                  {/* Visual workspace schematic */}
                  <div className="rounded-xl border border-border-default bg-bg-sidebar p-3">
                    {isTopTabs ? (
                      <div className="flex h-[104px] flex-col gap-2">
                        <div className="flex h-7 items-center gap-1.5 rounded-lg border border-border-default bg-bg-app px-2">
                          <span className="h-3.5 w-14 rounded bg-accent-soft border border-accent" />
                          <span className="h-3.5 w-12 rounded bg-border-subtle" />
                          <span className="h-3.5 w-12 rounded bg-border-subtle" />
                          <span className="ml-auto text-[10px] font-semibold text-accent truncate">
                            {t.onboarding.steps.zoneRailTitle}
                          </span>
                        </div>
                        <div className="grid flex-1 grid-cols-12 gap-2">
                          <div className="col-span-4 flex flex-col justify-between rounded-lg border border-border-default bg-bg-app p-2">
                            <div className="space-y-1">
                              <div className="h-2 w-full rounded bg-accent-soft" />
                              <div className="h-2 w-3/4 rounded bg-border-subtle" />
                            </div>
                            <span className="text-[10px] font-semibold text-fg-primary truncate">
                              {t.onboarding.steps.zoneSidebarTitle}
                            </span>
                          </div>
                          <div className="col-span-8 flex flex-col justify-between rounded-lg border border-border-default bg-bg-app p-2">
                            <div className="grid grid-cols-2 gap-1.5">
                              <div className="h-6 rounded border border-border-subtle bg-bg-sidebar p-1">
                                <div className="h-1.5 w-3/4 rounded bg-status-deletedBg" />
                              </div>
                              <div className="h-6 rounded border border-border-subtle bg-bg-sidebar p-1">
                                <div className="h-1.5 w-4/5 rounded bg-status-addedBg" />
                              </div>
                            </div>
                            <span className="text-[10px] font-semibold text-fg-primary truncate">
                              {t.onboarding.steps.zoneCanvasTitle}
                            </span>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-12 gap-2 h-[104px]">
                        <div className="col-span-3 flex flex-col justify-between rounded-lg border border-border-default bg-bg-app p-2">
                          <div className="flex items-center gap-1.5">
                            <span className="h-4 w-4 rounded bg-accent" />
                            <span className="h-2 flex-1 rounded bg-border-default" />
                          </div>
                          <div className="space-y-1">
                            <div className="h-2 w-4/5 rounded bg-border-subtle" />
                            <div className="h-2 w-3/5 rounded bg-border-subtle" />
                          </div>
                          <span className="text-[10px] font-semibold text-accent truncate">
                            {t.onboarding.steps.zoneRailTitle}
                          </span>
                        </div>
                        <div className="col-span-3 flex flex-col justify-between rounded-lg border border-border-default bg-bg-app p-2">
                          <div className="space-y-1">
                            <div className="h-2 w-full rounded bg-accent-soft" />
                            <div className="h-2 w-3/4 rounded bg-border-subtle" />
                            <div className="h-2 w-2/3 rounded bg-border-subtle" />
                          </div>
                          <span className="text-[10px] font-semibold text-fg-primary truncate">
                            {t.onboarding.steps.zoneSidebarTitle}
                          </span>
                        </div>
                        <div className="col-span-6 flex flex-col justify-between rounded-lg border border-border-default bg-bg-app p-2">
                          <div className="grid grid-cols-2 gap-1.5">
                            <div className="h-10 rounded border border-border-subtle bg-bg-sidebar p-1 space-y-1">
                              <div className="h-1.5 w-3/4 rounded bg-status-deletedBg" />
                              <div className="h-1.5 w-1/2 rounded bg-border-subtle" />
                            </div>
                            <div className="h-10 rounded border border-border-subtle bg-bg-sidebar p-1 space-y-1">
                              <div className="h-1.5 w-4/5 rounded bg-status-addedBg" />
                              <div className="h-1.5 w-2/3 rounded bg-border-subtle" />
                            </div>
                          </div>
                          <span className="text-[10px] font-semibold text-fg-primary truncate">
                            {t.onboarding.steps.zoneCanvasTitle}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {[
                      {
                        icon: <FolderOpen className="h-4 w-4 text-accent" />,
                        title: t.onboarding.steps.zoneRailTitle,
                        desc: t.onboarding.steps.zoneRailDesc
                      },
                      {
                        icon: <GitBranch className="h-4 w-4 text-accent" />,
                        title: t.onboarding.steps.zoneSidebarTitle,
                        desc: t.onboarding.steps.zoneSidebarDesc
                      },
                      {
                        icon: <LayoutPanelLeft className="h-4 w-4 text-accent" />,
                        title: t.onboarding.steps.zoneCanvasTitle,
                        desc: t.onboarding.steps.zoneCanvasDesc
                      }
                    ].map((card) => (
                      <div
                        key={card.title}
                        className="rounded-xl border border-border-default bg-bg-surface p-3 space-y-1.5"
                      >
                        <div className="flex items-start gap-2 text-xs font-semibold text-fg-primary">
                          <span className="flex h-[1lh] shrink-0 items-center">{card.icon}</span>
                          <span>{card.title}</span>
                        </div>
                        <p className="text-2xs leading-relaxed text-fg-muted">{card.desc}</p>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <Button
                      size="xs"
                      onClick={() => {
                        finishAndClose()
                        setCloneModalOpen(true)
                      }}
                    >
                      <Download className="h-3.5 w-3.5" />
                      {t.onboarding.steps.quickCloneRepo}
                    </Button>
                    <Button
                      size="xs"
                      onClick={() => {
                        finishAndClose()
                        void addRepository()
                      }}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {t.onboarding.steps.quickAddRepo}
                    </Button>
                  </div>
                </div>
              )}

              {/* STEP 2: Precision Diff, 3-Way Merge & Safe Git */}
              {step === 2 && (
                <div className="space-y-2.5">
                  {[
                    {
                      icon: <FileDiff className="h-4 w-4 text-accent" />,
                      title: t.onboarding.steps.diffCard1Title,
                      desc: t.onboarding.steps.diffCard1Desc
                    },
                    {
                      icon: <GitMerge className="h-4 w-4 text-status-modified" />,
                      title: t.onboarding.steps.diffCard2Title,
                      desc: t.onboarding.steps.diffCard2Desc
                    },
                    {
                      icon: <ShieldCheck className="h-4 w-4 text-status-added" />,
                      title: t.onboarding.steps.diffCard3Title,
                      desc: t.onboarding.steps.diffCard3Desc
                    }
                  ].map((item) => (
                    <div
                      key={item.title}
                      className="flex items-start gap-3 rounded-xl border border-border-default bg-bg-surface p-3.5"
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-bg-app">
                        {item.icon}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-fg-primary">{item.title}</div>
                        <p className="mt-1 text-2xs leading-relaxed text-fg-muted">{item.desc}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* STEP 3: Built-in Editor, Terminal & Forges */}
              {step === 3 && (
                <div className="space-y-2.5">
                  {[
                    {
                      icon: <FileCode2 className="h-4 w-4 text-accent" />,
                      title: t.onboarding.steps.toolsCard1Title,
                      desc: t.onboarding.steps.toolsCard1Desc
                    },
                    {
                      icon: <Terminal className="h-4 w-4 text-status-added" />,
                      title: t.onboarding.steps.toolsCard2Title,
                      desc: t.onboarding.steps.toolsCard2Desc
                    },
                    {
                      icon: <Globe className="h-4 w-4 text-status-renamed" />,
                      title: t.onboarding.steps.toolsCard3Title,
                      desc: t.onboarding.steps.toolsCard3Desc
                    }
                  ].map((item) => (
                    <div
                      key={item.title}
                      className="flex items-start gap-3 rounded-xl border border-border-default bg-bg-surface p-3.5"
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-bg-app">
                        {item.icon}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-fg-primary">{item.title}</div>
                        <p className="mt-1 text-2xs leading-relaxed text-fg-muted">{item.desc}</p>
                      </div>
                    </div>
                  ))}

                  <div className="flex justify-end pt-0.5">
                    <Button
                      size="xs"
                      onClick={() => {
                        finishAndClose()
                        setSettingsModalOpen(true, 'forge')
                      }}
                    >
                      <Settings className="h-3.5 w-3.5" />
                      {t.onboarding.steps.openForgeConfig}
                    </Button>
                  </div>
                </div>
              )}

              {/* STEP 4: Optional AI Assistant & Local ACP Agents */}
              {step === 4 && (
                <div className="space-y-2.5">
                  {[
                    {
                      icon: <Bot className="h-4 w-4 text-accent" />,
                      title: t.onboarding.steps.aiCard1Title,
                      desc: t.onboarding.steps.aiCard1Desc
                    },
                    {
                      icon: <MessageSquare className="h-4 w-4 text-status-added" />,
                      title: t.onboarding.steps.aiCard2Title,
                      desc: t.onboarding.steps.aiCard2Desc
                    },
                    {
                      icon: <ShieldCheck className="h-4 w-4 text-status-modified" />,
                      title: t.onboarding.steps.aiCard3Title,
                      desc: t.onboarding.steps.aiCard3Desc
                    }
                  ].map((item) => (
                    <div
                      key={item.title}
                      className="flex items-start gap-3 rounded-xl border border-border-default bg-bg-surface p-3.5"
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-bg-app">
                        {item.icon}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-fg-primary">{item.title}</div>
                        <p className="mt-1 text-2xs leading-relaxed text-fg-muted">{item.desc}</p>
                      </div>
                    </div>
                  ))}

                  <div className="flex justify-end pt-0.5">
                    <Button
                      size="xs"
                      onClick={() => {
                        finishAndClose()
                        setSettingsModalOpen(true, 'ai')
                      }}
                    >
                      <Settings className="h-3.5 w-3.5" />
                      {t.onboarding.steps.openAiConfig}
                    </Button>
                  </div>
                </div>
              )}

              {/* STEP 5: Shortcuts & Finish */}
              {step === 5 && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {[
                      { label: t.settings.shortcutPalette, keys: 'Ctrl + K' },
                      { label: t.settings.shortcutSettings, keys: 'Ctrl + ,' },
                      { label: t.settings.shortcutChanges, keys: 'Ctrl + 1' },
                      { label: t.settings.shortcutHistory, keys: 'Ctrl + 2' },
                      { label: t.settings.shortcutFiles, keys: 'Ctrl + 4' },
                      { label: t.settings.shortcutSidebar, keys: 'Ctrl + B' },
                      { label: t.settings.shortcutTerminal, keys: 'Ctrl + `' },
                      { label: t.settings.shortcutLogs, keys: 'Ctrl + J' },
                      { label: t.settings.shortcutAssistant, keys: 'Ctrl + Shift + A' },
                      { label: t.settings.shortcutZoom, keys: 'Ctrl + = / - / 0' }
                    ].map((row) => (
                      <div
                        key={row.keys}
                        className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-bg-surface px-3 py-2 text-xs"
                      >
                        <span className="truncate text-fg-secondary">{row.label}</span>
                        <kbd className="shrink-0 rounded border border-border-default bg-bg-app px-2 py-0.5 font-mono text-[11px] text-fg-primary">
                          {row.keys}
                        </kbd>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-start gap-2 rounded-xl border border-border-subtle bg-bg-sidebar px-3.5 py-2.5 text-2xs leading-relaxed text-fg-secondary">
                    <span className="flex h-[1lh] shrink-0 items-center">
                      <Sparkles className="h-3.5 w-3.5 text-accent" />
                    </span>
                    <span>{t.onboarding.steps.reopenTip}</span>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <Button
                      size="xs"
                      onClick={() => {
                        finishAndClose()
                        setSettingsModalOpen(true, 'git')
                      }}
                    >
                      <GitBranch className="h-3.5 w-3.5" />
                      {t.onboarding.steps.openGitConfig}
                    </Button>
                    <Button
                      size="xs"
                      onClick={() => {
                        finishAndClose()
                        setSettingsModalOpen(true, 'network')
                      }}
                    >
                      <Network className="h-3.5 w-3.5" />
                      {t.onboarding.steps.openNetworkConfig}
                    </Button>
                    <Button
                      size="xs"
                      onClick={() => {
                        finishAndClose()
                        setSettingsModalOpen(true, 'forge')
                      }}
                    >
                      <Globe className="h-3.5 w-3.5" />
                      {t.onboarding.steps.openForgeConfig}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="glass-pane-tint flex shrink-0 items-center justify-between gap-3 border-t border-border-subtle bg-bg-sidebar px-5 py-3">
            <button
              type="button"
              onClick={finishAndClose}
              className="text-xs text-fg-muted hover:text-fg-primary transition-colors"
            >
              {t.onboarding.skip}
            </button>

            <div className="flex items-center gap-2">
              {step > 0 && (
                <Button size="sm" onClick={() => setStep((s) => Math.max(0, s - 1))}>
                  <ArrowLeft className="h-3.5 w-3.5" />
                  {t.onboarding.prev}
                </Button>
              )}

              {step < TOTAL_STEPS - 1 ? (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => setStep((s) => Math.min(TOTAL_STEPS - 1, s + 1))}
                >
                  {t.onboarding.next}
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              ) : (
                <Button variant="primary" size="sm" onClick={finishAndClose}>
                  <Check className="h-3.5 w-3.5" />
                  {t.onboarding.finish}
                </Button>
              )}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
