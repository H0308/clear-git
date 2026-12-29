**English** | [简体中文](#简体中文)

## English

ClearGit **v0.4.0** adds a built-in three-way merge editor, local ACP Agent support in the AI Assistant, multi-account Forge management, unified network proxy settings, file management in Project Files, and expanded Git and Markdown workflows.

### Three-Way Merge and Git Safeguards

- Added a built-in **3-Way Merge** editor for merge, rebase, cherry-pick, and revert conflicts. Compare Current (Ours), Incoming (Theirs), and an optional Common Ancestor (Base) pane; choose Accept Current, Accept Incoming, or Accept Both per block or edit the Result manually; jump between conflicts; switch between **3-Way Merge** and **Raw Diff**; handle modify/delete, binary, and non-UTF-8 conflicts; and review a warning before marking resolved if conflict markers remain.
- Added **Default Pull Strategy** (`Follow Git config`, `--ff-only`, `--no-rebase`, or `--rebase`), **Auto-stash on Pull (`--autostash`)**, and **Prune deleted remote branches on manual Fetch (`--prune`)** settings under **Git & Sync**. Background auto-fetch never runs `--prune`. You can also switch pull strategy temporarily from the menu next to **Push**.
- Partial hunk and line staging, unstaging, and discard now build patches from raw bytes with strict UTF-8 and BOM preservation. ClearGit blocks force-discarding dirty submodules from parent repositories (offering to open the submodule as a standalone repo), adds stale `index.lock` diagnosis and confirmed removal with modification-time checks, and improves activity-based write command timeouts.

### Project Files and Markdown Preview

- Added file and folder creation (including nested paths), renaming, and moving entries to the system Trash directly inside **Project Files**, with path validation and `.git/` protection.
- Added unsaved-draft guards across the built-in file editor and three-way merge editor when switching or removing repositories, closing or quitting the window (without interrupting minimize-to-tray), or running destructive Git actions. Clean background tabs reload after external edits and close automatically when deleted on disk, while dirty tabs remain open with recovery options. Non-UTF-8 files open in read-only preview to prevent encoding corruption.
- Upgraded Markdown preview with local relative image rendering, privacy-first remote image blocking (with one-click per-file loading and an auto-load toggle in **General & Shortcuts**), clickable relative repository links, theme-aware interactive Mermaid diagrams with wheel zoom and drag pan, and a collapsible heading outline with anchor navigation.

### AI Assistant and Local ACP Agents

- Added support for connecting local ACP Agents (Antigravity, Claude Code, Codex, or custom stdio ACP commands) to the AI Assistant with read-only MCP repository tools, per-request approval for read-only terminal commands, and mandatory plan review for Git writes. Files read directly by a local agent bypass ClearGit's redaction.
- Bound dangerous AI action plans to repository state snapshots and aborted execution if unsaved editor or merge drafts exist or if the repository state has drifted.
- Fixed missing final responses after AI tool calls, improved reasoning display, reused existing empty conversations when starting a new thread, and refined quick prompt suggestions above the composer.

### Multi-Account Code Forges and Network Proxy

- Added multi-account profiles for GitHub (including GitHub Enterprise), Gitee, and GitLab (including self-hosted instances). Tokens are encrypted with the OS keychain (migrating legacy plaintext tokens automatically) and routed deterministically by repository binding, SSH Host alias, organization/namespace rules, username, or platform default / local GitHub CLI. Switch the active account per repository directly in the Forge view.
- Added **Network & Proxy** settings with **System Proxy**, **Manual Proxy** (HTTP / HTTPS / SOCKS5 with encrypted credentials and bypass rules), and **Direct (No Proxy)** modes. Test drafts in an isolated session, and optionally apply proxy settings to Git HTTP/HTTPS operations (without modifying `~/.gitconfig`) and local ACP Agents.

### Interface Polish and Fixes

- Added adaptive contrast for frosted and Liquid Glass popovers, View Transition theme switching, unified sidebar and drawer expand/collapse animations, pure fade-in popovers, and viewport-aware context menus (fixing menu and dropdown text shifts).
- Fixed macOS window button and toolbar alignment across interface zoom levels and fullscreen transitions, fixed virtualized diff row-height cache invalidation, and specified the Node TypeScript config for sandbox creation and engine verification scripts.

### Download and upgrade

Windows users with an installed copy can update from **Settings → About & Updates**. For a fresh install or manual upgrade, choose the matching file under **Assets**.

| Platform | Package |
| --- | --- |
| Windows x64 | `ClearGit-Setup-0.4.0-win-x64.exe` or `ClearGit-Portable-0.4.0-win-x64.exe` |
| macOS Apple Silicon | `ClearGit-0.4.0-mac-arm64.dmg` |
| macOS Intel | `ClearGit-0.4.0-mac-x64.dmg` |
| Linux x64 | `ClearGit-0.4.0-linux-x86_64.AppImage` or `ClearGit-0.4.0-linux-amd64.deb` |

See the [changes since v0.3.0](https://github.com/H0308/clear-git/compare/v0.3.0...v0.4.0).

---

## 简体中文

[返回 English](#english)

ClearGit **v0.4.0** 新增内置三方合并编辑器、AI 助手本地 ACP Agent 接入、托管平台多账号管理、统一网络与代理设置，以及项目文件管理与更完善的 Git 和 Markdown 工作流。

### 三方合并与 Git 操作保护

- 新增内置 **三方合并** 编辑器，用于处理合并、变基、Cherry-pick 与 Revert 冲突。可对照当前分支（Ours）、传入分支（Theirs）与可选的共同祖先（Base）栏，逐块选择「采用当前」「采用传入」「保留双方」或手动编辑合并结果，支持冲突间跳转以及在 **三方合并** 与 **原始差异** 间切换；同时覆盖修改/删除、二进制与非 UTF-8 冲突，并在标记已解决前提示残留冲突标记。
- 在 **Git 与同步** 中新增 **默认拉取策略 (Pull)**（`跟随 Git 配置（默认）`、`--ff-only`、`--no-rebase`、`--rebase`）、**拉取时自动临时储藏 (`--autostash`)** 与 **手动获取时清理已删除的远程分支 (`--prune`)** 设置；后台定时自动获取固定不执行 `--prune`。也可在「推送」旁菜单临时切换拉取方式。
- 局部代码块与行级暂存、取消暂存和丢弃改为基于原始字节生成补丁，并严格保留 UTF-8 与 BOM 字节头。新增脏子模块丢弃保护（阻止从父仓库强丢弃并提示独立打开子模块处理）、残留 `index.lock` 诊断与确认清理（含修改时间校验），并改进基于活跃输出的写命令超时处理。

### 项目文件与 Markdown 预览

- 在 **项目文件** 中支持新建文件与文件夹（含多级目录）、重命名和移入系统回收站，并带路径校验与 `.git/` 目录保护。
- 为内置编辑器和三方合并编辑器增加未保存草稿保护，在切换或移除仓库、关闭或退出窗口（不打断最小化到托盘）及执行破坏性 Git 操作前提示风险。后台干净标签页在外部变更后自动重载、磁盘删除后自动关闭，脏标签保留并提供恢复操作。非 UTF-8 文件以只读预览打开以防止编码损坏。
- 增强 Markdown 预览，支持仓库本地相对路径图片、隐私优先的外链图片默认拦截（支持预览顶栏单次放行及在 **常规与快捷键** 中开启自动加载）、可点击的仓库内相对链接、随明暗主题适配且支持滚轮缩放与拖动的交互式 Mermaid 图表，以及可折叠目录与锚点导航。

### AI 助手与本地 ACP Agent

- AI 助手支持接入本地 ACP Agent（Antigravity、Claude Code、Codex 或自定义 stdio ACP 命令），提供只读 MCP 仓库工具、只读终端命令逐次审批与 Git 写入计划强制审阅。需注意本地 Agent 自行读取的文件不经过 ClearGit 的脱敏处理。
- 包含危险步骤的 AI 操作计划现已绑定仓库状态快照，存在未保存草稿或状态漂移时会立即中止执行。
- 修复 AI 助手工具调用后缺少最终回答的问题，改进推理过程展示，新建会话时复用已有空白对话，并优化输入框上方的示例提示交互。

### 多账号托管平台与网络代理

- GitHub（含 GitHub Enterprise）、Gitee 与 GitLab（含自建实例）均支持多账号档案。访问令牌通过系统钥匙串加密保存（自动迁移旧版明文令牌），按仓库绑定、SSH Host 别名、组织/命名空间规则、用户名与平台默认账号或本机 GitHub CLI 确定性路由，并支持在托管平台视图按仓库切换账号。
- 新增 **网络与代理** 设置，支持 **跟随系统**、**手动代理**（HTTP / HTTPS / SOCKS5，含加密认证凭据与绕过列表）与 **直连（禁用代理）** 模式，支持在独立隔离会话中测试草稿连通性，并可选应用于 Git HTTP/HTTPS 网络操作（不修改 `~/.gitconfig`）及本地 ACP Agent。

### 界面体验与修复

- 为磨砂与液态玻璃弹出层增加自适应对比度，主题切换接入 View Transition 过渡动画，统一侧边栏与底部抽屉的展开收起动画，并将弹出层与统一视口内定位的右键菜单改为纯淡入以修复字体与图标偏移。
- 修复 macOS 窗口按钮与工具栏在界面缩放及全屏切换时的布局问题，修复差异视图虚拟列表行高缓存失效问题，并为沙箱创建与引擎验证脚本指定 Node TS 配置。

### 下载与升级

Windows 安装版用户可在「设置 → 关于与更新」中升级。首次安装或手动升级请在 **Assets** 中选择对应的安装包。

| 平台 | 安装包 |
| --- | --- |
| Windows x64 | `ClearGit-Setup-0.4.0-win-x64.exe` 或便携版 `ClearGit-Portable-0.4.0-win-x64.exe` |
| macOS Apple Silicon | `ClearGit-0.4.0-mac-arm64.dmg` |
| macOS Intel | `ClearGit-0.4.0-mac-x64.dmg` |
| Linux x64 | `ClearGit-0.4.0-linux-x86_64.AppImage` 或 `ClearGit-0.4.0-linux-amd64.deb` |

[查看自 v0.3.0 以来的完整变更](https://github.com/H0308/clear-git/compare/v0.3.0...v0.4.0)。
