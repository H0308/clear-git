# AGENTS.md — ClearGit Engineering Guide

This guide defines the architecture, conventions, and verification boundaries for AI coding agents and contributors working on **ClearGit** (`e:\git-desktop`, repository `https://github.com/H0308/clear-git`).

## Project Overview

ClearGit is a cross-platform desktop Git client built with **Electron 44**, **React 18**, **TypeScript (strict)**, **Tailwind CSS v3.4**, **Radix UI**, and **Zustand**, bundled via **electron-vite**. It combines visual diff & hunk/line staging, commit graph visualization, an integrated PTY terminal, a multi-tab repository file explorer/editor, and multi-forge (GitHub / Gitee / GitLab) PR & Issue management.

## Repository Structure

```text
.
├── .github/workflows/       # CI (typecheck/build/engine verify) & Release (cross-platform installers)
├── resources/               # App icons (icon.ico, icon.png) packaged by electron-builder
├── scripts/                 # Sandbox repo generator & Git engine verification scripts
├── src/
│   ├── main/                # Electron main process (Node.js)
│   │   ├── index.ts         # BrowserWindow lifecycle, Tray, Zoom, nativeTheme sync
│   │   ├── ipc/register.ts  # All ipcMain.handle registrations
│   │   ├── git/             # GitExecutor (spawn/serialized), RepoWatcher, parsers, GitService
│   │   ├── fs/service.ts    # Sandboxed RepoFsService with path-traversal & mtime conflict guards
│   │   ├── forge/           # Pluggable ForgeProvider registry (github.ts, gitee.ts, gitlab.ts)
│   │   ├── terminal/        # node-pty IntegratedTerminalManager & shell profiles
│   │   ├── avatar/          # Author avatar resolver (GitHub / Gravatar / fallback)
│   │   ├── updater/         # App auto-updater & release metadata service
│   │   └── store/           # Persistent JSON SettingsStore (cleargit-settings.json)
│   ├── preload/index.ts     # contextBridge.exposeInMainWorld('gitDesktop', api)
│   ├── shared/              # Shared TypeScript contracts (ipc.ts, git-types.ts, forge-types.ts, settings-types.ts, error-codes.ts)
│   └── renderer/            # React renderer app
│       ├── App.tsx          # Workspace shell, resizable rail/sidebar, global shortcuts
│       ├── stores/          # Zustand appStore (repo state, commit drafts, modals, toasts)
│       ├── components/      # changes/, diff/, files/, forge/, history/, layout/, modals/, ui/
│       ├── i18n/            # Bilingual zh-CN.ts (schema source of truth) & en-US.ts
│       ├── styles/          # globals.css (theme CSS tokens, Islands, Frosted Glass, animations)
│       └── utils/           # appearance.ts, cn.ts (gradients, path helpers)
├── electron-builder.yml     # Cross-platform NSIS / Portable / DMG / AppImage / DEB packaging config
└── electron.vite.config.ts  # electron-vite main / preload / renderer build configuration
```

## Core Architectural Rules

### Process & IPC Boundaries
- **Renderer isolation**: `contextIsolation: true`, `nodeIntegration: false`. Every host operation MUST flow through `src/shared/ipc.ts` -> `src/preload/index.ts` -> `src/main/ipc/register.ts`.
- **Main-process reloads**: Vite HMR only hot-reloads `src/renderer/`. Any edit to `src/main/` or `src/preload/` requires restarting `pnpm dev` to recompile `out/main/` and `out/preload/`.
- **Git command execution**: All Git CLI calls MUST go through `GitExecutor` (`src/main/git/executor.ts`) using `execFile` / `spawn` with argument arrays (never shell string interpolation). Read operations pass `--no-optional-locks`; write operations serialize per repository through `RepoTaskScheduler`.
- **Filesystem security**: `RepoFsService` (`src/main/fs/service.ts`) MUST enforce repo-root path containment, reject writes inside `.git/`, and preserve optimistic concurrency checks (`expectedMtimeMs`).

### UI, Styling & Electron Windows Constraints
- **Tailwind v3 + CSS variables**: Semantic theme tokens (`bg-bg-app`, `bg-accent`, `bg-status-deleted`, etc.) reference raw CSS custom properties (`var(--...)`), **not** RGB channel triplets. Never append Tailwind opacity modifiers like `bg-status-deleted/90` to CSS-variable colors — browsers drop the rule.
- **Radix Portals & Stacking**: Keep `#root { position: relative; z-index: 0; }` and `[data-radix-popper-content-wrapper] { z-index: 70 !important; }` in `src/renderer/styles/globals.css` so dropdowns/context menus always float above frosted-glass layers.
- **Windows Frameless Window**: Use `frame: false` with `thickFrame: true` on Windows (`titleBarStyle: 'hiddenInset'` on macOS) and keep Electron `>= 39.2.6` (currently `44.x`) so Windows live-resizing has zero black swapchain gutter. Do **not** re-enable Windows `setBackgroundMaterial('acrylic')` with `#00000000` (causes DWM resize ghosting) or full-screen `backdrop-filter` on `.island-card` containers.
- **Font Fallback**: Both mono stacks append the active UI font stack before `monospace` so CJK characters never fall back to Windows SimSun. `--font-code` (`font-code` / `.code-diff-text`) follows the user's code font and CJK fallback settings and is reserved for code surfaces (diff, file editor, Markdown code, CI and command logs, terminal). `--font-mono` (`font-mono`) is a fixed stack for UI identifiers such as hashes, branch names, counts and URL inputs.
- **i18n Parity**: `src/renderer/i18n/zh-CN.ts` defines `TranslationSchema`; `en-US.ts` MUST satisfy `TranslationSchema` with exact key parity. Always verify with `pnpm run typecheck`.
- **Minimum Window Size (`1024×680`)**: All toolbars, split panes, badges, and forms must gracefully handle narrow widths in both `zh-CN` and `en-US` via container queries (`container-type: inline-size`), `min-w-0`, and `truncate`. Avoid `leading-none` paired with `overflow-hidden` / `truncate` on lowercase text (clips descenders like `g`, `y`, `p`).
- **Performance Isolation**: Isolate high-frequency inputs (commit form, search bars, comment composers, inline editors) into `React.memo` child components so typing never re-renders virtualized lists (`@tanstack/react-virtual`) or `DiffViewer`. Cap single-line `<input>` lengths (e.g., `maxLength={500}`) to avoid Chromium/Skia single-line GPU texture overflow.

## Verification & Development Commands

```bash
pnpm run typecheck       # Type-check both Node (main/preload) and Web (renderer) TS configs
pnpm run build           # Build production bundles into out/
pnpm run dev             # Launch Electron + Vite dev server
pnpm run sandbox:create  # Generate isolated .sandbox/demo-app and .sandbox/docs-kit test repos
pnpm run verify:engine   # Run automated Git engine verification against sandbox repos
```

## Packaging & Release Conventions

- Packaging is configured via `electron-builder.yml` (`node-pty` unpacked from ASAR; N-API prebuilds on Windows/macOS, native rebuild on Linux CI).
- Pushing a version tag (`vX.Y.Z` matching `package.json` `version`) triggers `.github/workflows/release.yml`, which builds Windows NSIS Setup + Portable `.exe`, macOS DMG + ZIP, and Linux AppImage + DEB installers along with auto-update manifests (`latest*.yml`) and publishes them to GitHub Releases.

## Safety Guardrails

- Never run destructive Git operations or auto-commit inside the working repository unless explicitly asked by the user.
- Test Git write features against `.sandbox/` repositories, never against real user repositories.
- Never install new dependencies or edit build outputs (`out/`, `release/`) without explicit user confirmation.
