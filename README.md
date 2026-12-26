<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="src/renderer/assets/brand/cleargit-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="src/renderer/assets/brand/cleargit-light.svg" />
  <img alt="ClearGit" src="src/renderer/assets/brand/cleargit-light.svg" width="220" />
</picture>

<p><strong>A clean, calm, high-efficiency cross-platform desktop Git client</strong></p>

<p>
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
</p>

<p>
  <a href="https://h0308.github.io/clear-git/"><img src="https://img.shields.io/badge/Website-clear_git-4f46e5?style=flat-square&logo=googlechrome&logoColor=white" alt="Official Website" /></a>
  <a href="https://github.com/H0308/clear-git/releases"><img src="https://img.shields.io/github/v/release/H0308/clear-git?display_name=tag&style=flat-square&color=4f46e5" alt="Latest Release" /></a>
  <a href="https://github.com/H0308/clear-git/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/H0308/clear-git/ci.yml?branch=main&label=CI&style=flat-square" alt="CI Status" /></a>
  <a href="https://github.com/H0308/clear-git/actions/workflows/release.yml"><img src="https://img.shields.io/github/actions/workflow/status/H0308/clear-git/release.yml?label=Release&style=flat-square" alt="Release Workflow" /></a>
  <img src="https://img.shields.io/badge/Electron-44-47848F?style=flat-square&logo=electron&logoColor=white" alt="Electron 44" />
  <img src="https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react&logoColor=111827" alt="React 18" />
  <img src="https://img.shields.io/badge/TypeScript-5.7-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-64748b?style=flat-square" alt="Cross Platform" />
</p>

<p>
  <a href="https://h0308.github.io/clear-git/">Website</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#features">Features</a> ·
  <a href="#tech-stack">Tech Stack</a> ·
  <a href="#download--installation">Download &amp; Installation</a> ·
  <a href="#development--build">Development</a> ·
  <a href="#cicd--automated-releases">Releases</a> ·
  <a href="#keyboard-shortcuts">Shortcuts</a>
</p>

</div>

---

## Overview

**ClearGit** draws inspiration from mainstream desktop Git GUI clients and modern developer tools, bringing daily version control, visual code review, in-app file editing, an integrated terminal, multi-forge PR/Issue and CI/CD collaboration, and an optional AI assistant together in one lightweight, responsive desktop workspace.

It ships with Compact and Islands layouts, a left rail or top tabs for repositories, Dark / Light / System appearance with preset color themes and custom colors, adjustable frosted glass, five gradient repository icon palettes, customizable top navigation controls, and global interface zoom, so you can stay in control of every change and branch graph without leaving the app.

**In v0.2.1**, switch AI providers, models, and supported reasoning levels from one menu. Copy assistant replies and CI failure analyses as Markdown, and return to CI analyses or PR and Issue summaries after switching views. A customizable Discard action in the top toolbar lets you revert selected unstaged changes or move selected untracked files to the system trash. This version also improves recovery when updates or AI requests stall and keeps the file tree usable in narrow windows. See the [release notes](RELEASE_NOTES.md) for details.

## Screenshots

<p align="center">
  <img src="website/assets/screens/hero.png" alt="ClearGit main workspace — Islands layout with side-by-side diff" width="100%" />
</p>

<table>
  <tr>
    <td width="50%">
      <img src="website/assets/screens/diff-staging.png" alt="Line-level diff staging" />
      <p align="center"><b>Line-level Staging</b> · Stage, unstage or discard exact lines and hunks</p>
    </td>
    <td width="50%">
      <img src="website/assets/screens/graph.png" alt="Commit graph and branch context menu" />
      <p align="center"><b>Commit Graph</b> · Multi-lane topology and inline branch actions</p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="website/assets/screens/pr.png" alt="Pull request details and comments" />
      <p align="center"><b>Pull Requests & Issues</b> · GitHub, Gitee and GitLab in one place</p>
    </td>
    <td width="50%">
      <img src="website/assets/screens/ci.png" alt="CI runs and live logs" />
      <p align="center"><b>CI / CD Logs</b> · Inspect runs, filter logs and rerun failed jobs</p>
    </td>
  </tr>
</table>

For the full interactive showcase, layout previews and direct downloads, visit the [ClearGit Website](https://h0308.github.io/clear-git/).

## Features

| Area | Capabilities |
| --- | --- |
| **Visual Diff & Precision Staging** | Split / Unified diff views, word-level highlights, line wrap, collapsible unchanged context, whitespace toggle, image diff preview, and file / hunk / single-line staging, unstaging, and discard; built-in Ours / Theirs merge conflict resolution |
| **Safe Commits & Undo** | Commit and Commit & Push split button, Amend last commit, safe Undo Last Commit (including initial/root commits, auto-filling the previous commit message back into the form), per-repo draft persistence, and full Reflog recovery; HEAD checks before undo, remote checks before force push, Git command timeouts, credential redaction in logs, and a customizable toolbar Discard dialog to revert selected unstaged files or move selected untracked files to the system trash while keeping staged and conflicted files |
| **High-Performance Commit Graph** | Virtualized rendering and incremental loading for large repositories, color-coded multi-branch lanes, author avatar resolution, All / Current branch scope switching, instant search by message / author / hash, plus Checkout, Merge, Rebase, Cherry-pick, Revert, Reset, and File History |
| **Multi-Repo & Nested Folder Workspace** | Repositories shown in the left rail or as top tabs, standalone repos and multi-level sub-repo auto-discovery under parent folders, five gradient color palettes (Elegant / Vibrant / Soft / Ocean / Minimal) or name-only lists with icons turned off, and sidebar management for branches, tags, stashes, remotes, and worktrees |
| **Built-In File Explorer & Editor** | Lazy-loaded virtualized file tree with Git badges, quick repo-wide file search, multi-tab management with context actions, syntax-highlighted inline editing (preserving CRLF/LF with external modification conflict checks), Markdown preview (with GitHub Alerts), and SVG/image preview. Open the working copy directly from a changed file's context menu or a diff header |
| **Integrated PTY Terminal & Command Log** | Real multi-tab terminal built on `node-pty` and `xterm.js` with instant switching across PowerShell 7 / Git Bash / CMD / WSL; transparent real-time Git command log drawer |
| **Multi-Forge PR & Issue Workflow** | Native GitHub, Gitee, and GitLab (including self-hosted hosts) support to inspect & filter PRs/Issues with paginated loading, fetch PR branches locally, post / quote-reply / inline-edit & delete comments, create & close/reopen items, with `@member` and `#reference` autocomplete |
| **CI/CD Runs & Logs** | Browse GitHub Actions and GitLab pipeline runs filtered by status and branch, inspect jobs and logs with auto-refresh while running, copy logs, and rerun, rerun failed jobs, or cancel runs; Gitee Go links to its web pipeline page |
| **AI Assistant (Optional)** | Works with OpenAI, Anthropic, Gemini, Ollama, and OpenAI-compatible services; generates commit messages from staged changes with streaming and custom prompts, chats per repository with Git status lookup and confirm-before-run action plans, analyzes failed CI logs, summarizes PRs/Issues, and explains terminal output or turns descriptions into shell commands with high-risk warnings. API keys are stored encrypted, common secrets can be masked before diffs are sent, and AI can be disabled per repository |
| **Desktop Polish & Auto-Updates** | Compact / Islands layouts with corner radius tuning, preset color themes (Default / GitHub / One / Catppuccin / Notion Style) with accent and per-mode custom colors, frosted glass intensity, separate code font with CJK fallback, interface zoom (`80%–130%`), customizable top toolbar, minimize-to-tray, English / Simplified Chinese UI, and built-in GitHub Releases update checking & auto-upgrade |

## Tech Stack

- **Desktop Runtime**: Electron 44 · electron-vite · electron-builder · electron-updater
- **Frontend & State**: React 18 · TypeScript (Strict) · Zustand · Tailwind CSS v3.4 · Radix UI · Lucide Icons
- **Performance & Rendering**: `@tanstack/react-virtual` · `react-resizable-panels` · `highlight.js` · `react-markdown` + `remark-gfm` · `diff`
- **System Integration**: `node-pty` + `@xterm/xterm` (native PTY) · `chokidar` (file watching) · serialized native Git CLI engine

## Download & Installation

Download the installer or portable package for your platform from the [GitHub Releases](https://github.com/H0308/clear-git/releases) page:

- **Windows (x64)**: `ClearGit-Setup-<version>-win-x64.exe` (recommended installer with in-app auto-updates) or `ClearGit-Portable-<version>-win-x64.exe` (portable)
- **macOS**: `ClearGit-<version>-mac-arm64.dmg` (Apple Silicon) or `ClearGit-<version>-mac-x64.dmg` (Intel)
- **Linux (x64)**: `ClearGit-<version>-linux-x86_64.AppImage` or `ClearGit-<version>-linux-amd64.deb`

> [!NOTE]
> - Make sure `git` is installed and available on your system `PATH`.
> - Current open-source builds are unsigned: on **Windows**, click **More info → Run anyway** if SmartScreen prompts; on **macOS**, run `xattr -cr /Applications/ClearGit.app` after copying to `/Applications` (or allow it in **System Settings → Privacy & Security**); on **Linux**, run `chmod +x ClearGit-*.AppImage` before executing the AppImage.

Once installed, open **Settings → About & Updates** to check for updates, read Markdown release notes, download and install updates in-app, or jump straight to the GitHub repository.

## Development & Build

### Prerequisites

- Node.js `>= 20` (`22` or `24` recommended)
- pnpm `>= 9`
- `git` available in `PATH`

### Local Development

```bash
pnpm install
pnpm run sandbox:create
pnpm run dev
```

On first launch without configured repositories, ClearGit automatically opens isolated sandbox repositories (`.sandbox/demo-app` and `.sandbox/docs-kit`) without touching your real repositories. Re-run `pnpm run sandbox:create` anytime to reset them.

### Verification & Local Packaging

```bash
pnpm run typecheck        # Type-check main, preload, and renderer TypeScript configs
pnpm run build            # Build Electron production bundles into out/
pnpm run verify:engine    # Run automated Git engine checks against sandbox repos
pnpm run dist:win         # Package Windows NSIS installer & portable exe into release/
pnpm run dist:mac         # Package macOS DMG / ZIP into release/
pnpm run dist:linux       # Package Linux AppImage / DEB into release/
```

## CI/CD & Automated Releases

- **Continuous Integration** (`.github/workflows/ci.yml`): Runs typecheck, production build, and sandbox Git engine verification across Windows, macOS, and Linux on pushes and pull requests to `main` (pushes touching only `website/**`, `README*` or `docs/**` are ignored).
- **GitHub Pages Website** (`.github/workflows/pages.yml`): Publishes `website/` to [GitHub Pages](https://h0308.github.io/clear-git/) when website files change on `main` or when dispatched manually.
- **Automated Releases** (`.github/workflows/release.yml`): Update `version` in `package.json`, write your local release notes, commit and push, then push a matching `vX.Y.Z` tag:

```bash
git tag v0.2.1
git push origin v0.2.1
```

The release pipeline automatically reads your local release notes in the following priority order (preview locally anytime with `node scripts/sync-release-notes.mjs preview`), creates a draft release, builds and uploads installers plus `latest*.yml` manifests for Windows / macOS / Linux, and publishes the release atomically once all platforms finish:

1. Per-version archive file: `release-notes/v0.2.1.md` (or `release-notes/0.2.1.md`)
2. Repository root file: `RELEASE_NOTES.md`
3. Matching `## [v0.2.1]` or `## 0.2.1` section in `CHANGELOG.md`
4. Annotated tag body (`git tag -a v0.2.1 -m "..."`)
5. Fallback to GitHub auto-generated release notes

You can also trigger the `Release` workflow manually via `workflow_dispatch`, optionally passing a custom `notes_file` path and choosing whether to publish a GitHub Release or keep workflow artifacts only.

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl / Cmd + K` | Open Command Palette |
| `Ctrl / Cmd + ,` | Open Preferences |
| `Ctrl / Cmd + 1 / 2 / 3 / 4` | Switch between Changes / History / Reflog / File Explorer |
| `Ctrl / Cmd + B` | Toggle Repository Sidebar |
| `` Ctrl / Cmd + ` `` | Toggle Integrated Terminal |
| `Ctrl / Cmd + J` | Toggle Git Command Log Drawer |
| `Ctrl / Cmd + Shift + A` | Toggle AI Assistant Panel (when AI is enabled) |
| `Ctrl / Cmd + = / - / 0` | Zoom In / Zoom Out / Reset Interface Zoom |
| `Ctrl / Cmd + Enter` | Quick Submit in Commit or PR/Issue Comment Composer |

## Contributing

For architecture boundaries, IPC contracts, UI styling constraints, and verification rules, please read [AGENTS.md](AGENTS.md).
