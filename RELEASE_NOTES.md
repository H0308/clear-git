**English** | [简体中文](#简体中文)

---

## English

**ClearGit `v0.2.0`** adds an optional AI assistant, in-app CI/CD runs and logs, color themes, and a top-tab repository layout. It also speeds up large repositories and hardens several Git write operations.

### New Features

- **AI Assistant (optional, off by default)**
  - Connect OpenAI, Anthropic, Gemini, Ollama, or any OpenAI-compatible service, pick a model, and test the connection from **Settings → AI Assistant**.
  - Generate commit messages from staged changes with streaming output and cancel support. You can customize the commit prompt or disable AI per repository.
  - Chat with the assistant per repository. It can look up Git status and propose action plans that run only after you confirm them. Open the panel with `Ctrl / Cmd + Shift + A` and drag its edge to resize it.
  - Analyze failed CI logs, and generate cached summaries for PRs and Issues.
  - In the integrated terminal, explain command output or turn a description into a shell command, with warnings for high-risk commands.
  - API keys are stored encrypted, and common secrets can be masked before staged diffs are sent to the model.
- **CI/CD View**: Browse GitHub Actions and GitLab pipeline runs, filter by status and branch, inspect jobs and logs (auto-refreshing while a run is in progress), copy logs, and rerun, rerun failed jobs, or cancel runs. Gitee Go has no public pipeline API, so ClearGit links to its web pipeline page instead.
- **Color Themes**: Preset themes (Default, GitHub, One, Catppuccin, Notion Style), each with light and dark palettes, plus accent colors and custom background, sidebar, foreground, accent, and border colors saved separately for light and dark mode.
- **Top Tab Layout**: Repositories can now be shown as tabs at the top of the window instead of in the left rail.
- **Project Icons Toggle**: Turn off repository icons to show a name-only list.
- **Code Font Fallback**: Choose a fallback font for code. Code surfaces (diff, file editor, Markdown code blocks, CI and command logs, terminal) follow your code font, while hashes, branch names, and counts use a fixed monospace stack. CJK text no longer falls back to SimSun.

### Improvements

- Faster repository switching and smoother browsing in large repositories, with incremental commit graph loading.
- PR and Issue lists support pagination to load more items.
- Reduced sidebar lag in the repository sidebar.
- Refined layouts for narrow windows; the minimum window size is now `1140×680`.
- Polished settings and action button styles, icons, frosted glass effects, and update-check wording.

### Safety & Fixes

- Repository file paths are validated, Git commands have timeouts, and credentials are redacted from the command log.
- Undo Last Commit verifies `HEAD`, force push verifies the remote commit, and checking out a PR handles conflicts with existing local branches.
- Partial (hunk / line) patches preserve CRLF line endings. Patch actions are disabled when whitespace is ignored or the file has merge conflicts.
- Discarded untracked files are moved to the system trash, and rebase conflict guidance is clearer.
- Fixed title bar drag and double-click maximize not working in some cases.
- Fixed the Git command log not expanding while a command was running.
- Fixed CI log line numbers disappearing on horizontal scroll and frosted backgrounds showing through.
- Fixed scrollbars not showing in some views, some list items rendering incorrectly, and console warnings.

### Download & Installation

Choose the package matching your operating system from the **Assets** section below:

| Platform | File | Notes |
| --- | --- | --- |
| **Windows (x64)** | `ClearGit-Setup-0.2.0-win-x64.exe` | Standard installer (recommended, supports in-app auto-updates) |
| **Windows (x64)** | `ClearGit-Portable-0.2.0-win-x64.exe` | Standalone portable executable (no installation required) |
| **macOS (Apple Silicon)** | `ClearGit-0.2.0-mac-arm64.dmg` | For M1 / M2 / M3 / M4 Macs |
| **macOS (Intel)** | `ClearGit-0.2.0-mac-x64.dmg` | For Intel-based Macs |
| **Linux (x64)** | `ClearGit-0.2.0-linux-x64.AppImage` | Portable universal Linux package |
| **Linux (Debian / Ubuntu)** | `ClearGit-0.2.0-linux-x64.deb` | Native `.deb` package |

Existing `v0.1.0` installer users can update from **Settings → About & Updates**.

> [!NOTE]
> **First-Launch & Platform Notes**
> - **Git Prerequisite**: ClearGit invokes your local `git` binary. Please make sure Git is installed and available in your system `PATH`.
> - **AI Privacy**: AI features are off until you configure a provider. When enabled, staged diffs, CI logs, PR/Issue content, or terminal output you choose to analyze are sent to the provider you configured.
> - **Windows**: This open-source release is not yet signed with a commercial code-signing certificate. If Windows Defender SmartScreen displays a warning on first launch, click **More info → Run anyway**.
> - **macOS**: Because this build is not Apple-notarized yet, macOS Gatekeeper may warn that the app is damaged or from an unidentified developer. After dragging `ClearGit.app` into `/Applications`, run `xattr -cr /Applications/ClearGit.app` in Terminal (or allow it in **System Settings → Privacy & Security**).
> - **Linux**: For `.AppImage`, grant execute permission before running (`chmod +x ClearGit-0.2.0-linux-x64.AppImage && ./ClearGit-0.2.0-linux-x64.AppImage`). For `.deb`, install with `sudo apt install ./ClearGit-0.2.0-linux-x64.deb`.

---

## 简体中文

[返回 English](#english)

**ClearGit `v0.2.0`** 新增可选的 AI 助手、客户端内 CI/CD 运行记录与日志查看、配色主题和顶部标签栏仓库布局，同时提升了大型仓库的浏览性能，并加强了多项 Git 写操作的安全防护。

### 新增功能

- **AI 助手（可选，默认关闭）**
  - 可在「设置 → AI 助手」中接入 OpenAI、Anthropic、Gemini、Ollama 或任意 OpenAI 兼容服务，选择模型并测试连接。
  - 根据暂存改动流式生成提交信息，支持随时取消；可自定义提交提示词，也可按仓库禁用 AI。
  - 按仓库保存与助手的对话，助手可查询 Git 状态并给出操作计划，经你确认后才会执行。使用 `Ctrl / Cmd + Shift + A` 打开侧栏，拖动边缘可调整宽度。
  - 分析 CI 失败日志，并为 PR 和 Issue 生成摘要（结果会缓存）。
  - 在集成终端中解释命令输出，或按文字描述生成 Shell 命令，遇到高风险命令时给出提示。
  - API 密钥加密保存，发送暂存差异前可自动遮盖常见敏感信息。
- **CI/CD 视图**：查看 GitHub Actions 与 GitLab 流水线运行记录，按状态和分支筛选，查看任务与日志（运行中自动刷新），支持复制日志、重新运行、重跑失败任务和取消运行。Gitee Go 未开放流水线查询接口，因此提供网页端流水线入口。
- **配色主题**：提供默认、GitHub、One、Catppuccin、Notion 风格等预设主题，每套主题都包含浅色和深色配色；支持切换强调色，并可分别为浅色和深色模式自定义背景、侧栏、前景、强调色和边框颜色。
- **顶部标签栏布局**：仓库列表除了显示在左侧仓库栏，现在也可以显示为窗口顶部的标签栏。
- **关闭项目图标**：可隐藏仓库图标，仓库列表仅显示名称。
- **代码备选字体**：新增代码备选字体设置。差异视图、文件编辑器、Markdown 代码块、CI 与命令日志、终端等代码区域使用你设置的代码字体，哈希、分支名、计数等界面标识使用固定等宽字体，中文不再回退到宋体。

### 体验优化

- 优化大型仓库的切换速度与浏览流畅度，提交图谱支持分批加载。
- PR 与 Issue 列表支持分页加载更多。
- 减少仓库侧边栏卡顿。
- 优化窄窗口下的工作区布局，主窗口最小尺寸调整为 `1140×680`。
- 优化设置按钮与操作按钮样式、部分图标、磨砂玻璃效果以及检查更新的提示文案。

### 安全加固与问题修复

- 校验仓库内文件路径，为 Git 命令设置超时，并对命令日志中的凭据进行脱敏。
- 撤回上次提交前校验 `HEAD`，强制推送前校验远端提交，检出 PR 时处理与本地已有分支的冲突。
- 按代码块或单行生成部分补丁时保留 CRLF 换行；在忽略空白或文件存在合并冲突时禁用补丁操作。
- 丢弃的未跟踪文件改为移入系统回收站，并完善变基冲突时的操作提示。
- 修复标题栏在部分情况下无法拖动和双击最大化的问题。
- 修复 Git 命令运行时日志无法展开的问题。
- 修复 CI 日志横向滚动时行号消失以及磨砂背景透底的问题。
- 修复部分视图滚动条不显示、部分列表项显示异常以及控制台警告等问题。

### 下载与安装提示

请在下方 **Assets** 列表中选择对应平台的安装包：

| 平台 | 文件名 | 说明 |
| --- | --- | --- |
| **Windows (x64)** | `ClearGit-Setup-0.2.0-win-x64.exe` | 标准安装程序（推荐，支持应用内一键自动更新） |
| **Windows (x64)** | `ClearGit-Portable-0.2.0-win-x64.exe` | 单文件便携版（免安装，双击即用） |
| **macOS (Apple Silicon)** | `ClearGit-0.2.0-mac-arm64.dmg` | 适用于 M1 / M2 / M3 / M4 芯片 Mac |
| **macOS (Intel)** | `ClearGit-0.2.0-mac-x64.dmg` | 适用于 Intel 芯片 Mac |
| **Linux (x64)** | `ClearGit-0.2.0-linux-x64.AppImage` | Linux 通用免安装包 |
| **Linux (Debian / Ubuntu)** | `ClearGit-0.2.0-linux-x64.deb` | Debian / Ubuntu 原生安装包 |

已安装 `v0.1.0` 安装版的用户，可在「设置 → 关于与更新」中直接升级。

> [!NOTE]
> **首次安装与运行提示**
> - **Git 环境依赖**：ClearGit 通过调用本机 `git` 执行所有版本控制操作，请先确保本机已安装 Git 并加入系统 `PATH`。
> - **AI 隐私说明**：未配置服务商前 AI 功能不会启用。启用后，你主动发起分析的暂存差异、CI 日志、PR / Issue 内容或终端输出会发送到你配置的服务商。
> - **Windows 提示**：当前开源版本暂未购买商业代码签名证书，首次运行若弹出 Windows SmartScreen 安全拦截提示，点击**「更多信息 → 仍要运行」**即可。
> - **macOS 提示**：由于暂未进行 Apple 公证，首次打开时系统可能提示“无法验证开发者”或“文件已损坏”。将 `ClearGit.app` 拖入 `/Applications` 后，在终端执行 `xattr -cr /Applications/ClearGit.app`（或在「系统设置 → 隐私与安全性」中点击「仍要打开」）即可正常运行。
> - **Linux 提示**：使用 `.AppImage` 前请先赋予可执行权限（`chmod +x ClearGit-0.2.0-linux-x64.AppImage && ./ClearGit-0.2.0-linux-x64.AppImage`）；使用 `.deb` 可执行 `sudo apt install ./ClearGit-0.2.0-linux-x64.deb` 安装。
