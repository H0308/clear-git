**English** | [简体中文](#简体中文)

---

## English

Welcome to the initial release of **ClearGit (`v0.1.0`)** — a clean, calm, cross-platform desktop Git client designed for fast daily version control, code review, file editing, and multi-forge collaboration.

### Highlights

- **Visual Diff & Precision Staging**: Split and unified diff views with word-level highlighting, line wrapping, unchanged context collapsing, whitespace toggle, image diff preview, and file / hunk / single-line staging, unstaging, and discard. Built-in Ours / Theirs merge conflict resolution.
- **Safe Commits & History Recovery**: Commit and Commit & Push modes, Amend, safe Undo Last Commit (including initial/root commits, automatically restoring the previous commit message into the composer), per-repository draft persistence, and full Reflog recovery.
- **High-Performance Commit Graph**: Virtualized multi-branch commit topology with color-coded lanes, author avatars, All / Current branch filtering, instant search by message / author / hash, and context actions for Checkout, Merge, Rebase, Cherry-pick, Revert, Reset, and File History.
- **Multi-Repository & Nested Folder Workspace**: Manage standalone repositories alongside parent folders with configurable multi-level sub-repository auto-discovery, five gradient project icon palettes, and sidebar management for branches, tags, stashes, remotes, and worktrees.
- **Built-In File Explorer & Editor**: Virtualized lazy-loaded file tree with Git status indicators, quick repository-wide file search, multi-tab editing with syntax highlighting, original CRLF/LF preservation, external modification conflict detection, Markdown preview (including GitHub Alerts), and SVG/image preview.
- **Integrated PTY Terminal & Command Log**: Real multi-tab terminal powered by `node-pty` and `xterm.js` with instant shell profile switching (PowerShell 7, Git Bash, CMD, WSL, etc.), paired with a transparent real-time Git command log drawer.
- **Multi-Forge PR & Issue Workflow**: Native GitHub, Gitee, and GitLab (including self-hosted domains) integration to browse, filter, comment, quote-reply, inline-edit, create, close/reopen PRs & Issues, fetch PR branches locally, and use `@member` / `#reference` autocomplete.
- **Customizable Desktop Experience & Auto-Updates**: Compact and Islands layouts, Light / Dark / System themes, frosted glass intensity, interface zoom (`80%–130%`), customizable top toolbar, minimize-to-tray option, English / Simplified Chinese UI, and built-in update checking via GitHub Releases.

### Download & Installation

Choose the package matching your operating system from the **Assets** section below:

| Platform | File | Notes |
| --- | --- | --- |
| **Windows (x64)** | `ClearGit-Setup-0.1.0-win-x64.exe` | Standard installer (recommended, supports in-app auto-updates) |
| **Windows (x64)** | `ClearGit-Portable-0.1.0-win-x64.exe` | Standalone portable executable (no installation required) |
| **macOS (Apple Silicon)** | `ClearGit-0.1.0-mac-arm64.dmg` | For M1 / M2 / M3 / M4 Macs |
| **macOS (Intel)** | `ClearGit-0.1.0-mac-x64.dmg` | For Intel-based Macs |
| **Linux (x64)** | `ClearGit-0.1.0-linux-x64.AppImage` | Portable universal Linux package |
| **Linux (Debian / Ubuntu)** | `ClearGit-0.1.0-linux-x64.deb` | Native `.deb` package |

> [!NOTE]
> **First-Launch & Platform Notes**
> - **Git Prerequisite**: ClearGit invokes your local `git` binary. Please make sure Git is installed and available in your system `PATH`.
> - **Windows**: This open-source release is not yet signed with a commercial code-signing certificate. If Windows Defender SmartScreen displays a warning on first launch, click **More info → Run anyway**.
> - **macOS**: Because this build is not Apple-notarized yet, macOS Gatekeeper may warn that the app is damaged or from an unidentified developer. After dragging `ClearGit.app` into `/Applications`, run `xattr -cr /Applications/ClearGit.app` in Terminal (or allow it in **System Settings → Privacy & Security**).
> - **Linux**: For `.AppImage`, grant execute permission before running (`chmod +x ClearGit-0.1.0-linux-x64.AppImage && ./ClearGit-0.1.0-linux-x64.AppImage`). For `.deb`, install with `sudo apt install ./ClearGit-0.1.0-linux-x64.deb`.

---

## 简体中文

[返回 English](#english)

欢迎使用 **ClearGit（`v0.1.0`）** 首个正式版本——一款清晰、克制、高效的跨平台桌面端 Git 客户端，覆盖日常版本控制、代码审查、文件编辑与远程托管平台协作的完整工作流。

### 版本亮点

- **精准变更与差异对比**：支持并排对比与统一视图切换、词级高亮、自动换行、折叠未修改上下文、忽略空白符与图片差异预览；支持按文件、代码块（Hunk）和单行精准暂存、取消暂存与丢弃，内置 Ours / Theirs 冲突解决。
- **直观提交与安全回退**：支持「提交」与「提交并推送」模式切换、Amend 修改上次提交、安全撤回上次提交（兼容首次初始提交并自动将原提交信息回填至输入框）、按仓库持久化的草稿保护，以及完整的 Reflog 操作历史找回。
- **高性能提交图谱**：虚拟滚动流畅渲染大规模提交记录、彩色多分支拓扑连线、作者真实头像解析、全部分支 / 当前分支切换、按提交信息 / 作者 / Hash 实时筛选，支持右键签出、合并、变基、Cherry-pick、Revert、Reset 与单文件历史。
- **多仓库与工作区目录**：左侧仓库栏支持独立仓库与父目录多级子仓库自动扫描折叠展示、五套渐变配色风格（典雅 / 鲜艳 / 柔彩 / 海韵 / 极简），侧栏统一管理分支、标签、储藏（Stash）、远端与 Worktree。
- **内置文件浏览器与编辑器**：虚拟化懒加载目录树与 Git 状态角标、跨仓库快速搜文件、多标签页管理、语法高亮行内编辑（保留原 CRLF/LF、外部改动冲突提醒）、Markdown 实时预览（支持 GitHub 警示块）以及 SVG/图片预览。
- **原生集成终端与命令日志**：基于 `node-pty` 与 `xterm.js` 的真实多标签集成终端，支持一键切换 PowerShell 7 / Git Bash / CMD / WSL 等 Shell；同步提供实时透明的 Git 命令日志抽屉。
- **多平台 PR / Issue 协作**：原生支持 GitHub、Gitee 与 GitLab（含企业自建域名），可在客户端内查看与筛选 PR / Issue、拉取 PR 分支到本地、发表 / 引用回复 / 行内编辑与删除评论、新建与关闭/重开条目，支持 `@成员` 与 `#引用` 补全。
- **高度可定制桌面体验与自动更新**：紧凑型与浮岛式（Islands）双布局、深浅色与跟随系统主题、磨砂玻璃程度调节、界面缩放（`80%–130%`）、自定义顶部导航栏、关闭最小化到托盘、中英双语切换，以及内置检查更新与自动升级能力。

### 下载与安装提示

请在下方 **Assets** 列表中选择对应平台的安装包：

| 平台 | 文件名 | 说明 |
| --- | --- | --- |
| **Windows (x64)** | `ClearGit-Setup-0.1.0-win-x64.exe` | 标准安装程序（推荐，支持应用内一键自动更新） |
| **Windows (x64)** | `ClearGit-Portable-0.1.0-win-x64.exe` | 单文件便携版（免安装，双击即用） |
| **macOS (Apple Silicon)** | `ClearGit-0.1.0-mac-arm64.dmg` | 适用于 M1 / M2 / M3 / M4 芯片 Mac |
| **macOS (Intel)** | `ClearGit-0.1.0-mac-x64.dmg` | 适用于 Intel 芯片 Mac |
| **Linux (x64)** | `ClearGit-0.1.0-linux-x64.AppImage` | Linux 通用免安装包 |
| **Linux (Debian / Ubuntu)** | `ClearGit-0.1.0-linux-x64.deb` | Debian / Ubuntu 原生安装包 |

> [!NOTE]
> **首次安装与运行提示**
> - **Git 环境依赖**：ClearGit 通过调用本机 `git` 执行所有版本控制操作，请先确保本机已安装 Git 并加入系统 `PATH`。
> - **Windows 提示**：当前开源版本暂未购买商业代码签名证书，首次运行若弹出 Windows SmartScreen 安全拦截提示，点击**「更多信息 → 仍要运行」**即可。
> - **macOS 提示**：由于暂未进行 Apple 公证，首次打开时系统可能提示“无法验证开发者”或“文件已损坏”。将 `ClearGit.app` 拖入 `/Applications` 后，在终端执行 `xattr -cr /Applications/ClearGit.app`（或在「系统设置 → 隐私与安全性」中点击「仍要打开」）即可正常运行。
> - **Linux 提示**：使用 `.AppImage` 前请先赋予可执行权限（`chmod +x ClearGit-0.1.0-linux-x64.AppImage && ./ClearGit-0.1.0-linux-x64.AppImage`）；使用 `.deb` 可执行 `sudo apt install ./ClearGit-0.1.0-linux-x64.deb` 安装。
