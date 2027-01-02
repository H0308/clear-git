<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="src/renderer/assets/brand/cleargit-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="src/renderer/assets/brand/cleargit-light.svg" />
  <img alt="ClearGit" src="src/renderer/assets/brand/cleargit-light.svg" width="220" />
</picture>

<p><strong>清晰、克制、高效的跨平台桌面端 Git 图形化客户端</strong></p>

<p>
  <a href="README.md">English</a> · <strong>简体中文</strong>
</p>

<p>
  <a href="https://h0308.github.io/clear-git/"><img src="https://img.shields.io/badge/官方网站-clear_git-2383e2?style=flat-square&logo=googlechrome&logoColor=white" alt="官方网站" /></a>
  <a href="https://github.com/H0308/clear-git/releases"><img src="https://img.shields.io/github/v/release/H0308/clear-git?display_name=tag&style=flat-square&color=2383e2" alt="Latest Release" /></a>
  <a href="https://github.com/H0308/clear-git/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/H0308/clear-git/ci.yml?branch=main&label=CI&style=flat-square" alt="CI Status" /></a>
  <a href="https://github.com/H0308/clear-git/actions/workflows/release.yml"><img src="https://img.shields.io/github/actions/workflow/status/H0308/clear-git/release.yml?label=Release&style=flat-square" alt="Release Workflow" /></a>
  <img src="https://img.shields.io/badge/Electron-44-47848F?style=flat-square&logo=electron&logoColor=white" alt="Electron 44" />
  <img src="https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react&logoColor=111827" alt="React 18" />
  <img src="https://img.shields.io/badge/TypeScript-5.7-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-64748b?style=flat-square" alt="Cross Platform" />
</p>

<p>
  <a href="https://h0308.github.io/clear-git/">官网</a> ·
  <a href="#界面预览">界面预览</a> ·
  <a href="#核心特性">核心特性</a> ·
  <a href="#技术栈">技术栈</a> ·
  <a href="#安装与使用">安装与使用</a> ·
  <a href="#开发与构建">开发与构建</a> ·
  <a href="#自动构建与发布">自动构建与发布</a> ·
  <a href="#常用快捷键">常用快捷键</a>
</p>

</div>

---

## 简介

**ClearGit** 参考了主流 Git 图形化客户端与现代开发工具的视觉语言和交互体验，致力于在一套轻量、清晰、响应迅速的桌面界面中覆盖日常版本控制、代码审查、文件编辑、远程协作与 CI/CD 查看的完整工作流，并提供可选的 AI 助手。

它提供紧凑型与浮岛式（Islands）双工作台布局、左侧仓库栏与顶部标签栏两种仓库导航方式、深浅色与跟随系统外观、预设配色主题与自定义颜色、磨砂玻璃质感、多套项目图标渐变色板以及细粒度的顶部栏与缩放定制，让你既能直观掌控每一次变更与分支拓扑，又能随时在客户端内完成编辑、终端调试与 PR / Issue 协作。

各版本的主要变更与升级方式见[发布说明](RELEASE_NOTES.md)。

## 界面预览

<p align="center">
  <img src="website/assets/screens/hero.png" alt="ClearGit 主工作区：浮岛式布局与并排差异对比" width="100%" />
</p>

<table>
  <tr>
    <td width="50%">
      <img src="website/assets/screens/diff-staging.png" alt="按行精准暂存" />
      <p align="center"><b>按行精准暂存</b> · 按文件、代码块或单行暂存与丢弃</p>
    </td>
    <td width="50%">
      <img src="website/assets/screens/graph.png" alt="提交图谱与分支右键菜单" />
      <p align="center"><b>提交图谱</b> · 多分支彩色拓扑与右键分支操作</p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="website/assets/screens/pr.png" alt="Pull Request 详情与评论" />
      <p align="center"><b>PR / Issue 协作</b> · 同窗口处理 GitHub、Gitee 与 GitLab</p>
    </td>
    <td width="50%">
      <img src="website/assets/screens/ci.png" alt="CI 运行记录与实时日志" />
      <p align="center"><b>CI / CD 日志</b> · 查看运行状态、筛选日志与重跑失败任务</p>
    </td>
  </tr>
</table>

更多外观切换、完整功能演示与安装包直达下载，欢迎访问 [ClearGit 官网](https://h0308.github.io/clear-git/)。

## 核心特性

| 模块 | 能力亮点 |
| --- | --- |
| **精准变更与差异对比** | 并排对比 / 统一视图切换、词级高亮、自动换行、折叠上下文、忽略空白符；按原始字节生成补丁并保留 UTF-8 / BOM，支持按文件、按代码块（Hunk）甚至按单行精准暂存、取消暂存与丢弃；内置三方合并冲突编辑器（当前 / 传入 / 可选共同祖先），支持与原始差异切换及图片差异预览 |
| **直观提交与安全回退** | 支持提交并推送下拉模式切换、Amend 修改上次提交、撤回上次提交（含初始提交安全撤回并自动回填提交说明）、按仓库持久化的草稿保护，以及完整 Reflog 操作历史找回；撤回前校验 HEAD、强制推送前校验远端提交，支持配置拉取策略（`--ff-only` / `--no-rebase` / `--rebase`）、`--autostash` 与手动 Fetch `--prune`，新增脏子模块丢弃保护、`index.lock` 诊断与确认清理、Git 命令超时控制、日志凭据自动脱敏，以及顶部工具栏按类别或逐文件丢弃更改（保留已暂存和冲突文件，未跟踪文件默认不勾选并移入系统回收站） |
| **高性能提交图谱** | 虚拟滚动与分批加载渲染万级提交、多分支彩色拓扑线、作者真实头像解析、全部分支 / 当前分支切换、按提交信息 / 作者 / Hash 实时检索，以及右键签出、合并、变基、Cherry-pick、Revert、Reset 与单文件历史 |
| **多仓库与工作区目录** | 仓库可显示在左侧仓库栏或顶部标签栏，支持独立仓库与父目录多级子仓库自动扫描折叠展示、五套渐变配色风格（典雅 / 鲜艳 / 柔彩 / 海韵 / 极简）或关闭项目图标仅显示名称，支持自定义分支、标签、储藏（Stash）、远端与 Worktree 管理 |
| **内置文件浏览器与编辑器** | 懒加载虚拟化目录树、Git 状态角标、快速搜索文件、仓库级内容搜索与替换（区分大小写、全字匹配、正则、路径筛选与可选被忽略文件）、新建文件或文件夹、重命名与移入系统回收站，以及基于 CodeMirror 的多标签编辑（含支持正则捕获组的编辑器内查找与替换）。编辑器保留 CRLF/LF 与 UTF-8 BOM，切库、关窗和破坏性 Git 操作前保护未保存草稿，保存前检查外部改动，非 UTF-8 文件只读预览，并支持 Markdown（含 GitHub 警示块、本地与外链图片隐私控制、交互式 Mermaid 图表及目录锚点导航）、SVG 和图片预览。可从变更文件右键菜单或差异视图顶部直接打开工作区文件 |
| **原生集成终端与命令日志** | 基于 `node-pty` 与 `xterm.js` 的真实多标签集成终端，支持在界面内即时切换 PowerShell 7 / Git Bash / CMD / WSL 等 Shell；同步保留实时透明的 Git 命令执行日志抽屉 |
| **托管仓库与 PR / Issue 协作** | 浏览并克隆 GitHub（含 GitHub Enterprise）、Gitee 与 GitLab（含自建实例）中有权访问的仓库。每个平台支持多账号档案与系统钥匙串加密令牌，按 SSH 别名、组织范围或用户名自动路由，并支持按仓库切换账号。平台返回分支保护状态时显示标记，支持浏览和筛选 PR / Issue、检出 PR 分支、管理条目和评论，以及 `@成员` / `#引用` 补全 |
| **CI/CD 运行与日志** | 查看 GitHub Actions 与 GitLab 流水线运行记录，按状态和分支筛选，查看任务与日志（运行中自动刷新）、复制日志，支持重新运行、重跑失败任务与取消运行；Gitee Go 提供网页端流水线入口 |
| **AI 助手（可选）** | 支持 OpenAI、Anthropic、Gemini、Ollama、OpenAI 兼容服务与本地 ACP Agent（Antigravity、Claude Code、Codex 或自定义）。每个仓库可保存多段对话，引用文件、差异、提交、PR、Issue 或日志，并查看上下文用量。可生成提交信息、分析 CI 失败、总结讨论、解释终端输出和生成 Shell 命令。操作计划需确认后执行（危险计划校验仓库快照与未保存草稿），本地 ACP 终端命令需逐次审批，API 密钥加密保存，支持发送差异前脱敏及按仓库禁用 AI |
| **桌面设置与自动更新** | 紧凑型与浮岛式布局、预设与自定义配色、View Transition 主题切换、支持自适应对比度的弹层磨砂和液态玻璃、代码字体与中文备选字体、全局缩放（`80%–130%`）、自定义顶部导航栏、关闭时最小化到系统托盘、网络与代理设置（跟随系统 / 手动 / 直连，含加密凭据及可选 Git / ACP 作用范围）和中英双语界面。支持搜索设置项、查看存储占用、清理缓存和通过 GitHub Releases 在应用内更新 |

## 技术栈

- **桌面运行时**：Electron 44 · electron-vite · electron-builder · electron-updater
- **前端与状态**：React 18 · TypeScript (Strict) · Zustand · Tailwind CSS v3.4 · Radix UI · Lucide Icons
- **编辑与渲染**：CodeMirror 6 · `@tanstack/react-virtual`（长列表虚拟化） · `react-resizable-panels`（多栏自由拖拽） · `highlight.js` · `react-markdown` + `remark-gfm` · `mermaid` · `diff`
- **系统集成**：`node-pty` + `@xterm/xterm`（真实伪终端） · `chokidar`（文件变更监听） · 原生 Git CLI 串行调度引擎

## 安装与使用

前往 [Releases 页面](https://github.com/H0308/clear-git/releases) 下载对应平台的安装程序或免安装版本：

- **Windows**：`ClearGit-Setup-<version>-win-x64.exe`（安装程序，支持 Mica 界面、保留配置升级/重装与自动更新）或 `ClearGit-Portable-<version>-win-x64.exe`（便携版）
- **macOS**：`ClearGit-<version>-mac-arm64.dmg`（Apple Silicon） / `ClearGit-<version>-mac-x64.dmg`（Intel）
- **Linux（x64）**：`ClearGit-<version>-linux-x86_64.AppImage` 或 `ClearGit-<version>-linux-amd64.deb`

> [!NOTE]
> - 请先确保本机已安装 `git` 并配置到系统 `PATH`。
> - 当前开源构建暂未进行商业代码签名：在 **Windows** 上若出现 SmartScreen 拦截，点击「更多信息 → 仍要运行」即可；在 **macOS** 上拖入 `/Applications` 后，如遇安全提示可在终端执行 `xattr -cr /Applications/ClearGit.app`（或在「系统设置 → 隐私与安全性」允许运行）；在 **Linux** 上运行 `.AppImage` 前需先执行 `chmod +x ClearGit-*.AppImage`。

客户端内置检查更新功能，可在「设置 → 关于与更新」中查看当前版本、拉取最新版本更新日志、一键下载安装更新或直达 GitHub 仓库。

## 开发与构建

### 环境要求

- Node.js `>= 20`（推荐 `22` / `24`）
- pnpm `>= 9`
- 本机已安装 `git` 并配置至 `PATH`

### 本地启动

```bash
pnpm install
pnpm run sandbox:create
pnpm run dev
```

首次启动若未配置仓库，会自动载入本地沙盒仓库 `.sandbox/demo-app` 与 `.sandbox/docs-kit`，不会触碰电脑上的其他正式仓库。随时可重新执行 `pnpm run sandbox:create` 重置沙盒环境。

### 校验与打包

```bash
pnpm run typecheck        # 校验主进程、预加载与渲染层 TypeScript 类型
pnpm run build            # 构建 Electron 生产产物至 out/
pnpm run verify:engine    # 运行 Git 引擎沙盒自动化校验
pnpm run dist:win         # 本地打包 Windows 安装程序与便携版至 release/
pnpm run dist:mac         # 本地打包 macOS DMG / ZIP 至 release/
pnpm run dist:linux       # 本地打包 Linux AppImage / DEB 至 release/
```

## 自动构建与发布

项目已配置完整的 GitHub Actions 工作流：

- **持续集成**（`.github/workflows/ci.yml`）：每次推送或提交 PR 至 `main` 分支，自动在 Windows / macOS / Linux 三端运行类型检查、生产构建与 Git 引擎校验（仅修改 `website/**`、`README*` 或 `docs/**` 的分支推送不会触发）。
- **官网自动部署**（`.github/workflows/pages.yml`）：`main` 分支的 `website/` 内容变更时，自动将官网部署到 [GitHub Pages](https://h0308.github.io/clear-git/)，也可在 Actions 页面手动触发。
- **自动发版**（`.github/workflows/release.yml`）：更新 `package.json` 版本号、在本地编写好发布说明并推送语义化标签后，流水线会自动读取本地发布内容创建草稿 Release，待 Windows / macOS / Linux 三端安装包与自动更新清单（`latest*.yml`）全部上传完毕后再正式发布：

```bash
git tag v0.4.2
git push origin v0.4.2
```

本地发布说明按以下优先级自动匹配（支持完整 GitHub Markdown 与警示块语法，发布前可执行 `node scripts/sync-release-notes.mjs preview` 预览识别结果）：

1. 按版本归档的独立文件：`release-notes/v0.4.2.md`（或 `release-notes/0.4.2.md`，推荐）
2. 仓库根目录单文件：`RELEASE_NOTES.md`
3. `CHANGELOG.md` 中对应的 `## [v0.4.2]` 或 `## 0.4.2` 章节
4. 附注标签正文（`git tag -a v0.4.2 -m "..."`）
5. 若以上均不存在或为空，则自动使用 GitHub 自动生成的 Release Notes

也可以在 GitHub Actions 页面手动触发 `Release` 工作流，指定自定义 `notes_file` 路径，并选择直接发布为 Release 或仅保留工作流构建产物。

## 常用快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl / Cmd + K` | 打开全局命令面板 |
| `Ctrl / Cmd + ,` | 打开偏好设置 |
| `Ctrl / Cmd + 1 / 2 / 3 / 4` | 快速切换「工作区变更 / 提交历史 / 操作历史 / 项目文件」 |
| `Ctrl / Cmd + F` / `Ctrl / Cmd + H`（macOS 下亦支持 `Cmd + Alt + F`） | 在当前文件编辑器中查找 / 替换 |
| `Ctrl / Cmd + Shift + F / H` | 在项目文件中全局搜索 / 替换内容 |
| `Ctrl / Cmd + B` | 展开 / 收起仓库导航侧栏 |
| `` Ctrl / Cmd + ` `` | 展开 / 收起内置集成终端 |
| `Ctrl / Cmd + J` | 展开 / 收起底部 Git 命令日志抽屉 |
| `Ctrl / Cmd + Shift + A` | 展开 / 收起 AI 助手侧栏（需启用 AI） |
| `Ctrl / Cmd + = / - / 0` | 放大 / 缩小 / 重置全局界面缩放 |
| `Ctrl / Cmd + Enter` | 在提交框或 PR/Issue 评论框中快速提交 |

## 工程协作

如果使用 AI 编程助手或参与二次开发，请先阅读 [AGENTS.md](AGENTS.md) 了解架构边界、IPC 约定与打包规范。
