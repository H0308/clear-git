**English** | [简体中文](#简体中文)

## English

ClearGit **v0.3.0** brings repository context into the AI Assistant, adds a hosted repository picker for cloning, and gives you clearer controls for protected branches, settings, and local storage.

### AI Assistant

- Attach files and selections, working-tree diffs, commits, branches, reflog entries, stashes, PRs, Issues, CI jobs, or terminal output from the relevant view. Continue a PR summary or CI diagnosis in the sidebar, review PR code changes, and jump back to the source from an attached reference.
- Keep multiple local conversations per repository. Search, rename, or delete conversations, jump between turns from the outline, and edit and resend a question.
- The context meter shows reported or estimated input tokens and displays the share of the model limit when known. Near that limit, ClearGit compacts the history and evidence sent to the model while retaining the original local conversation.
- Reasoning levels are loaded automatically when available, with a retry control if loading fails. The assistant shows when the model is still working or waiting, and you can stop the request or retry after an error.

### Repositories, Git operations, and CI

- Browse, search, and clone accessible repositories on GitHub, Gitee, and GitLab, including self-hosted GitLab instances. ClearGit reuses configured credentials or GitHub CLI credentials where available. The credentials are scoped to the selected repository's HTTPS requests and omitted from remote URLs and command logs.
- See protected remote branches in the sidebar and branch picker when the hosting platform exposes that status. The menu beside **Push** opens **Force Push (with lease)**, which asks you to review the destination and expected remote commit. Git rejects the push if that commit has changed.
- **Stage All** skips conflicted paths. Undo from history follows the current branch's first-parent chain and shows where the branch will land. Cherry-pick and revert of merge commits prompt for a mainline parent. Fixed partial staging, unstaging, and discard for newly added and deleted files, and improved how linked worktrees refresh after Git changes.
- Failed tag pushes can be retried without recreating the local tag. GitLab distinguishes retrying failed or canceled jobs from starting a new pipeline. CI log views also show clearer waiting states.

### Editor, layout, and settings

- The Project Files editor now uses CodeMirror for smoother scrolling and editing in large files. Narrow windows have more room for file breadcrumbs and view controls. Returning to a view preserves more of its state and reduces loading flicker.
- Search Preferences and jump directly to a setting. Use the sidebar toggle in the top repository tab bar, and choose **Liquid Glass** in the **Frosted Popups** settings for refractive dialogs and menus.
- **Storage & Cache** shows how much space ClearGit uses and offers individual or bulk cache cleanup. Clearing AI Assistant conversation history requires a separate confirmation.

### Download and upgrade

Windows users with an installed copy can update from **Settings → About & Updates**. For a fresh install or manual upgrade, choose the matching file under **Assets**.

| Platform | Package |
| --- | --- |
| Windows x64 | `ClearGit-Setup-0.3.0-win-x64.exe` or `ClearGit-Portable-0.3.0-win-x64.exe` |
| macOS Apple Silicon | `ClearGit-0.3.0-mac-arm64.dmg` |
| macOS Intel | `ClearGit-0.3.0-mac-x64.dmg` |
| Linux x64 | `ClearGit-0.3.0-linux-x86_64.AppImage` or `ClearGit-0.3.0-linux-amd64.deb` |

See the [changes since v0.2.1](https://github.com/H0308/clear-git/compare/v0.2.1...v0.3.0).

---

## 简体中文

[返回 English](#english)

ClearGit **v0.3.0** 支持在 AI 助手中引用仓库内容并管理多段对话，新增托管仓库克隆选择器，并改进了分支保护提示、设置查找和本地存储管理。

### AI 助手

- 可从对应视图引用文件与代码选区、工作区差异、提交、分支、Reflog、储藏、PR、Issue、CI 任务或终端输出。在侧栏继续追问 PR 摘要或 CI 诊断、审查 PR 代码变更，也可点击引用返回原处。
- 每个仓库可在本地保存多段对话，支持搜索、重命名和删除会话、从对话目录跳到指定轮次，以及编辑问题后重新发送。
- 「上下文用量」显示供应商报告或应用估算的输入 token 数，模型上限已知时显示已用比例。接近上限时，应用会压缩发送给模型的历史和引用内容，保留本地原对话。
- 应用会自动读取可用的思考等级，读取失败后可以重试。侧栏会区分模型处理与等待响应状态，支持手动停止请求或在失败后重试。

### 托管仓库、Git 操作与 CI

- 可浏览、搜索并克隆有权访问的 GitHub、Gitee 和 GitLab 仓库，包括自建 GitLab 实例。应用复用已配置的凭据，GitHub 也可使用本机 GitHub CLI 凭据。凭据仅用于所选仓库的 HTTPS 请求，远端地址和命令日志中均不含凭据。
- 托管平台提供保护状态时，侧栏与分支选择菜单会标记受保护的远程分支。「推送」旁的「安全强制推送（防误覆盖）」会在执行前要求确认目标与预期远端提交。远端提交变化时，Git 会拒绝推送。
- 「全部暂存」会跳过冲突文件。从历史撤回提交时，目标限定在当前分支第一父提交链，确认时会显示撤回落点。对合并提交执行 Cherry-pick 或 Revert 时可以选择主线父提交。修复新增和删除文件的局部暂存、取消暂存及丢弃问题，并改进关联工作树在 Git 状态变化后的刷新。
- 标签推送失败后可直接重试推送已有的本地标签。GitLab 将重试失败或取消的任务与新建流水线分为独立操作。CI 日志的等待提示更清晰。

### 编辑器、布局与设置

- 「项目文件」改用 CodeMirror 编辑器，大文件滚动和编辑更流畅。窄窗口下给文件面包屑和视图切换控件留出更多空间。切回视图时保留更多操作状态，并减少加载闪烁。
- 可在「偏好设置」中搜索并跳转到具体选项，也可在顶部仓库标签栏折叠侧边栏。「弹层磨砂」新增「液态玻璃」档位，为对话框和菜单提供折射效果。
- 「存储与缓存」显示 ClearGit 的本地空间占用，支持逐项或批量清理缓存。清空 AI 助手对话历史需单独确认。

### 下载与升级

Windows 安装版用户可在「设置 → 关于与更新」中升级。首次安装或手动升级请在 **Assets** 中选择对应的安装包。

| 平台 | 安装包 |
| --- | --- |
| Windows x64 | `ClearGit-Setup-0.3.0-win-x64.exe` 或便携版 `ClearGit-Portable-0.3.0-win-x64.exe` |
| macOS Apple Silicon | `ClearGit-0.3.0-mac-arm64.dmg` |
| macOS Intel | `ClearGit-0.3.0-mac-x64.dmg` |
| Linux x64 | `ClearGit-0.3.0-linux-x86_64.AppImage` 或 `ClearGit-0.3.0-linux-amd64.deb` |

[查看自 v0.2.1 以来的完整变更](https://github.com/H0308/clear-git/compare/v0.2.1...v0.3.0)。
