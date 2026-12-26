**English** | [简体中文](#简体中文)

## English

ClearGit **v0.2.1** adds model and reasoning controls to the AI Assistant and improves how the app recovers when updates or AI requests stall.

### AI Assistant

- Switch providers, models, and reasoning effort for the current repository from one menu in the assistant composer. The taller input field gives longer prompts more room.
- Choose from the reasoning levels advertised for the selected model, or use the provider's default. Model settings also let you save a default effort when the provider lists supported levels.
- Copy assistant replies and CI failure analyses as Markdown. An attached action plan is included when copying an assistant reply.
- CI failure analyses and PR and Issue summaries stay open for the current app session until you close their cards. Generation continues when you switch views, so you can return to the same item and pick up where you left off.
- OpenAI-compatible gateways can advertise native Responses or Messages endpoints for models that use them.

### Reliability and interface

- Update checks return control when they time out. Update downloads and AI generation time out after two minutes without progress, so transfers and responses can continue as long as they keep making progress.
- The update screen loads Markdown notes for the exact version offered and distinguishes notes that are still loading from notes that could not be fetched.
- Added timeout and cancellation handling for background operations, including Git reads and terminal profile detection, to prevent stalled work from keeping the interface waiting.
- Fixed a CI type-check failure by updating the Git engine verification script to await terminal profile detection and session creation.
- The file tree retains usable width in narrow windows. The file tab strip keeps the active tab in view and supports horizontal scrolling with the mouse wheel.
- Open a working copy directly in Project Files from the changed-file context menu or from diff headers in commit history, file history, stashes, and pull requests. The editor opens the matching file tab when the file exists locally.
- Added a customizable **Discard** button to the top toolbar. Its confirmation dialog lets you toggle categories or select individual files, with tracked unstaged changes selected by default and untracked files left unchecked until opted in (moved to the system Trash when selected). Staged and conflicted files are preserved, and the working tree status is rechecked before discarding.
- Tooltips appear near the pointer, skip duplicate text when a label is fully visible, and use the frosted-glass style when enabled. Empty-state text is centered in Issues, Pull Requests, and CI/CD.
- The new [ClearGit website and documentation](https://h0308.github.io/clear-git/) provide a feature tour, platform downloads, and setup guides.

### Download and upgrade

Windows users with an installed copy can update from **Settings → About & Updates**. For a fresh install or manual upgrade, choose the matching file under **Assets**.

| Platform | Package |
| --- | --- |
| Windows x64 | `ClearGit-Setup-0.2.1-win-x64.exe` or `ClearGit-Portable-0.2.1-win-x64.exe` |
| macOS Apple Silicon | `ClearGit-0.2.1-mac-arm64.dmg` |
| macOS Intel | `ClearGit-0.2.1-mac-x64.dmg` |
| Linux x64 | `ClearGit-0.2.1-linux-x86_64.AppImage` or `ClearGit-0.2.1-linux-amd64.deb` |

See the [changes since v0.2.0](https://github.com/H0308/clear-git/compare/v0.2.0...v0.2.1).

---

## 简体中文

[返回 English](#english)

ClearGit **v0.2.1** 在 AI 助手侧栏加入模型与思考程度切换，并改进了更新和 AI 请求停滞时的恢复。

### AI 助手

- 在输入区的同一个菜单中，可为当前仓库会话切换服务商、模型和思考程度。输入框也相应加高，方便编辑较长的提示词。
- 根据服务商为所选模型公布的档位调整思考程度，也可选择「供应商默认」。服务商公布可用档位时，可在模型设置中保存默认思考程度。
- AI 助手回复与 CI 失败分析支持复制为 Markdown。复制带有操作计划的助手回复时，会一并复制计划。
- CI 失败分析和 PR、Issue 摘要在当前应用会话中保留，直到手动关闭对应卡片。生成期间切换视图会继续生成，返回原条目即可查看。
- OpenAI 兼容网关可通过模型目录声明原生 Responses 或 Messages 接口，应用会根据模型公布的能力选择接口。

### 稳定性与界面

- 检查更新超时后会结束等待。更新下载与 AI 生成连续两分钟无进展时会超时，持续有进展时可正常完成。
- 更新页按实际检测到的版本加载 Markdown 更新日志，并区分读取中和读取失败的状态。
- 完善 Git 读取、终端配置探测等后台操作的超时与取消处理，减少操作停滞造成的界面等待。
- 修复 Git 引擎校验脚本未等待终端配置探测和会话创建而导致的 CI 类型检查失败。
- 窄窗口下文件树保留可用宽度。文件标签支持通过鼠标滚轮横向浏览，当前标签会自动滚入视野。
- 可从变更文件右键菜单，以及提交历史、文件历史、储藏和 PR 的差异视图直接打开本地工作区文件，并切换到内置编辑器的对应标签。
- 顶部工具栏新增可自定义显示的「丢弃更改」入口，点击后可在确认弹窗中按类别切换或逐个勾选文件。默认勾选已跟踪的未暂存更改，未跟踪新文件默认不勾选并在选中后移至系统回收站；已暂存和冲突文件会被保留，执行前会重新校验工作区状态是否变化。
- 悬停提示显示在指针附近，已完整显示的文字不会重复提示，开启磨砂玻璃时提示也会使用相同效果。Issue、PR 和 CI/CD 的空状态文字换行后会居中。
- 新增 [ClearGit 官网与文档中心](https://h0308.github.io/clear-git/)，提供功能预览、各平台下载和配置指南。

### 下载与升级

Windows 安装版用户可在「设置 → 关于与更新」中升级。首次安装或手动升级请在 **Assets** 中选择对应的安装包。

| 平台 | 安装包 |
| --- | --- |
| Windows x64 | `ClearGit-Setup-0.2.1-win-x64.exe` 或便携版 `ClearGit-Portable-0.2.1-win-x64.exe` |
| macOS Apple Silicon | `ClearGit-0.2.1-mac-arm64.dmg` |
| macOS Intel | `ClearGit-0.2.1-mac-x64.dmg` |
| Linux x64 | `ClearGit-0.2.1-linux-x86_64.AppImage` 或 `ClearGit-0.2.1-linux-amd64.deb` |

[查看自 v0.2.0 以来的完整变更](https://github.com/H0308/clear-git/compare/v0.2.0...v0.2.1)。
