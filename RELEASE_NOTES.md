**English** | [简体中文](#简体中文)

## English

ClearGit **v0.4.1** adds repository-wide content search and replace, in-editor find and replace, a redesigned Windows installer with upgrade and uninstall flows, dev/production isolation, and Windows command-line length safeguards for batch Git operations.

### Global Content Search and In-Editor Find & Replace

- Added a **Search** tab inside **Project Files** (`Ctrl / Cmd + Shift + F` to search, `Ctrl / Cmd + Shift + H` to replace) powered by streaming `git grep`. Supports match case, whole word, regular expressions (falling back automatically to concurrent Node scanning when unsupported), include/exclude path patterns, and an optional **Include ignored files** toggle (heavy directories such as `node_modules`, `dist`, and `out` remain skipped unless explicitly named in **Files to include**). Preview matches, jump directly to the editor location, cancel searches at any time, and replace a single match, a single file, or all matches. Non-UTF-8 read-only files, binary files, and files over 2 MB are skipped automatically while `utf-8-bom` headers are preserved; files with unsaved editor drafts display a conflict notice. When default limits (10,000 matches / 1,000 files / 40 per file) are reached, partial results and truncation reasons are shown with an option to expand up to 30,000 matches.
- Upgraded the built-in file editor with **Find and Replace** (`Ctrl / Cmd + F` to find, `Ctrl / Cmd + H` on Windows/Linux or `Cmd + Alt + F` on macOS to replace). Supports match case, whole word, and regular expressions with inline syntax validation, match highlighting, `Enter` / `Shift + Enter` and `F3` / `Shift + F3` navigation, pre-filling from a single-line selection, and replacing the current match (`Enter`) or all matches (`Ctrl / Cmd + Alt + Enter`) with regex capture group support.

### Redesigned Windows Installer and Brand Refresh

- Redesigned the Windows installer and uninstaller with Mica backdrop support and step-by-step progress indicators (**Prepare**, **Extract**, **Shortcuts**, **Register** / **Close App**, **Remove Files**, **Cleanup**).
- Automatically detects existing ClearGit installations and offers in-place **Update** or **Reinstall** flows that preserve user configuration, alongside disk space checks, native folder selection, and one-click error detail copying.
- Unified the blue brand palette across application icons, brand marks, site favicon, README badges, and the Windows installer's light and dark themes.

### Reliability and Developer Experience

- Fixed batch Git operations (`stage`, `unstage`, `discard`, and `submodule update`) to chunk file paths and pass commit messages and stash pathspecs via `stdin`, avoiding Windows ~32 KB command-line length limits while preserving single-stash behavior. Synchronous Git spawn failures (such as `ENAMETOOLONG`) are now caught so command log entries finalize cleanly instead of staying in a running state.
- Isolated ClearGit development builds from production builds with separate user data directories, update caches, icons, window titles, tray labels, and Windows app IDs, skipping legacy settings migration in dev mode.

### Download and upgrade

Windows users with an installed copy can update from **Settings → About & Updates**. For a fresh install or manual upgrade, choose the matching file under **Assets**.

| Platform | Package |
| --- | --- |
| Windows x64 | `ClearGit-Setup-0.4.1-win-x64.exe` or `ClearGit-Portable-0.4.1-win-x64.exe` |
| macOS Apple Silicon | `ClearGit-0.4.1-mac-arm64.dmg` |
| macOS Intel | `ClearGit-0.4.1-mac-x64.dmg` |
| Linux x64 | `ClearGit-0.4.1-linux-x86_64.AppImage` or `ClearGit-0.4.1-linux-amd64.deb` |

See the [changes since v0.4.0](https://github.com/H0308/clear-git/compare/v0.4.0...v0.4.1).

---

## 简体中文

[返回 English](#english)

ClearGit **v0.4.1** 新增仓库级内容搜索与替换、内置编辑器查找与替换、重设计的 Windows 安装与卸载器、开发版与正式版隔离，并修复 Windows 下批量 Git 操作的命令行长度限制问题。

### 全局内容搜索与编辑器查找替换

- 在 **项目文件** 侧栏新增 **搜索** 标签页（`Ctrl / Cmd + Shift + F` 搜索、`Ctrl / Cmd + Shift + H` 替换），基于流式 `git grep` 实现。支持区分大小写、全字匹配、正则表达式（不支持或不兼容时自动回退至 Node 并发扫描）、包含/排除文件筛选，以及可选的 **包含被忽略文件**（默认仍跳过 `node_modules`、`dist`、`out` 等重型目录，除非在「包含文件」中显式指定）。支持在结果面板预览匹配并跳转至编辑器对应位置、随时取消搜索，以及单处、单文件或全部替换；替换自动跳过非 UTF-8 只读文件、二进制文件与超过 2 MB 的文件并保留 `utf-8-bom` 文件头，目标文件存在未保存草稿时会提示冲突。达到默认上限（10,000 处 / 1,000 个文件 / 单文件 40 处）时保留已有结果并显示截断原因，可放宽至 30,000 处。
- 内置文件编辑器新增 **查找与替换**（`Ctrl / Cmd + F` 查找，`Ctrl / Cmd + H` 或 macOS 下 `Cmd + Alt + F` 打开替换）。支持区分大小写、全字匹配与正则表达式（实时提示无效正则）、匹配高亮、`Enter` / `Shift + Enter` 与 `F3` / `Shift + F3` 跳转、自动填入单行选中文本，以及替换当前匹配项（`Enter`）或全部匹配项（`Ctrl / Cmd + Alt + Enter`，正则替换支持引用捕获组）。

### Windows 安装器重设计与品牌配色统一

- 重设计 Windows 安装与卸载界面，支持 Mica 背景与分步进度展示（**准备**、**解压**、**快捷方式**、**注册** / **关闭应用**、**移除文件**、**清理完成**）。
- 自动检测已安装版本，提供保留用户配置的升级与重装入口，并新增磁盘空间检查、原生目录选择与错误信息一键复制。
- 统一应用图标、品牌标识、站点图标、README 徽章与 Windows 安装器深浅主题的蓝色配色。

### 可靠性修复与开发体验

- 修复批量 Git 操作（暂存、取消暂存、工作区还原与子模块更新）在 Windows 下可能超出 ~32 KB 命令行长度限制的问题：改为分批执行路径参数，并通过标准输入（`stdin`）传入提交消息与贮藏路径（保留单次贮藏行为）；同时捕获 Git 进程启动时的同步异常（如 `ENAMETOOLONG`），确保命令日志状态正常收口。
- 隔离 ClearGit 开发版与正式版：开发版使用独立的数据目录与更新缓存并跳过旧版设置迁移，同时配置专用图标、窗口标题、托盘名称与 Windows 应用标识。

### 下载与升级

Windows 安装版用户可在「设置 → 关于与更新」中升级。首次安装或手动升级请在 **Assets** 中选择对应的安装包。

| 平台 | 安装包 |
| --- | --- |
| Windows x64 | `ClearGit-Setup-0.4.1-win-x64.exe` 或便携版 `ClearGit-Portable-0.4.1-win-x64.exe` |
| macOS Apple Silicon | `ClearGit-0.4.1-mac-arm64.dmg` |
| macOS Intel | `ClearGit-0.4.1-mac-x64.dmg` |
| Linux x64 | `ClearGit-0.4.1-linux-x86_64.AppImage` 或 `ClearGit-0.4.1-linux-amd64.deb` |

[查看自 v0.4.0 以来的完整变更](https://github.com/H0308/clear-git/compare/v0.4.0...v0.4.1)。
