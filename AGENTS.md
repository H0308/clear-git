# AGENTS.md — ClearGit

ClearGit 桌面 Git 客户端（`https://github.com/H0308/clear-git`），技术栈为 Electron 44、React 18、TypeScript (strict)、Tailwind CSS v3.4、Radix UI、Zustand 与 electron-vite，提供可视化 diff 与 hunk/行暂存、提交图、集成 PTY 终端、多标签仓库文件浏览与编辑、GitHub/Gitee/GitLab 的 PR/Issue/CI 工作流（依平台支持）以及 AI 助手。

## 维护触发条件

当变更涉及架构与入口、工程与安全边界、跨模块共享约定、开发/CI/交付流程、或文档权威性与提交规范时，须在同一变更中同步更新本文件或对应 `.agents/skills/*/SKILL.md`。不影响上述指引的常规修复、样式微调或局部功能增补无需改动（例如将 Windows 打包从 NSIS 迁至 WPF 须更新，调整工具栏图标间距则不必）。

## 目录索引

- `src/main/`：主进程（`index.ts` 窗口/托盘/缩放/nativeTheme、`ipc/register.ts` 全部 `ipcMain.handle` 注册、`git/` `GitExecutor`/`RepoWatcher`/解析器/`GitService`、`fs/service.ts` 沙箱读写、`forge/` github/gitee/gitlab 适配、`ai/` 供应商/加密凭据/助手工具/聊天存储、`terminal/` node-pty `IntegratedTerminalManager` 与 Shell 配置、`avatar/` GitHub/Gravatar/回退头像解析、`updater/` 自动更新与发布元数据、`store/` `cleargit-settings.json`）
- `src/preload/index.ts`：`contextBridge.exposeInMainWorld('gitDesktop', api)`
- `src/shared/`：共享契约（`ipc.ts`、`git-types.ts`、`forge-types.ts`、`settings-types.ts`、`error-codes.ts`）
- `src/renderer/`：`App.tsx` 工作区/可调栏/全局快捷键、`stores/` Zustand `appStore`、`components/`（`changes/` `diff/` `files/` `forge/` `history/` `layout/` `modals/` `ui/`）、`i18n/`（`zh-CN.ts` 为 `TranslationSchema` 源、`en-US.ts`）、`styles/globals.css`（主题令牌、Islands、毛玻璃、动画）、`utils/`（`appearance.ts`、`cn.ts`）
- 工程与交付：`.github/workflows/`（CI/发布/Pages）、`installer/win/`（WPF 安装器与资源）、`resources/`（`icon.ico`/`icon.png`）、`scripts/`（沙箱/验证/Windows 打包/发布说明）、`website/`（GitHub Pages 官网）、`electron-builder.yml`、`electron.vite.config.ts`

## 全局架构红线

- 渲染进程隔离：`contextIsolation: true`、`nodeIntegration: false`；所有宿主操作必须经 `src/shared/ipc.ts` → `src/preload/index.ts` → `src/main/ipc/register.ts`。
- 主进程重载：Vite HMR 仅热重载 `src/renderer/`；修改 `src/main/` 或 `src/preload/` 后须重启 `pnpm dev` 重新编译 `out/main/` 与 `out/preload/`。
- Git 命令执行：所有 Git CLI 调用必须经 `GitExecutor`（`src/main/git/executor.ts`）以 `spawn` 参数数组执行；读操作带 `--no-optional-locks`，`RepoTaskScheduler` 按仓库串行化写操作。
- Git 操作保护：全部暂存从最新状态中选取非冲突路径；撤回历史仅允许当前分支的第一父提交链；强推须绑定用户审阅的远端提交和明确的目标引用。
- 仓库监听：用 `git rev-parse --git-path` 解析工作树专属和共享元数据位置，适用于普通仓库及关联工作树。
- 托管仓库选择复用 GitHub、Gitee 和 GitLab 的现有令牌配置，GitHub 还可使用本机 GitHub CLI 凭据。克隆所选仓库时，凭据仅用于该仓库的 HTTPS 请求，不写入远程地址或命令日志。
- 文件系统安全：`RepoFsService`（`src/main/fs/service.ts`）必须强制仓库根目录路径包含校验、拒绝写入 `.git/`，并保留 `expectedMtimeMs` 乐观并发检查。
- 应用存储清理：`StorageService` 仅清理应用数据目录与更新缓存目录下的白名单目标，跳过符号链接。AI 对话历史通过单独的危险确认入口清空，主进程在删除前检查助手任务与更新下载状态。
- AI 助手边界：供应商凭据仅保留在主进程，使用 `src/main/ai/secrets.ts` 加密存储；Git 写操作须先提交用户审阅，确认后复用应用既有 IPC 操作。
- 本地 ACP Agent 仅接入助手对话。主进程以独立 stdio 子进程运行 Agent。ClearGit MCP 工具绑定仓库和活跃对话，复用助手的 Git、文件、PR、Issue 和 CI 只读服务。工具审批必须匹配当前会话的服务名和工具白名单。Git 写入通过 `propose_plan` 进入既有计划审阅，文件修改和无法确认为只读的终端请求直接拒绝。明确只读的终端命令经 IPC 逐次审批，禁止长期放行。Agent 自身的文件访问仍受本机账户权限约束。仓库关闭、供应商变更和应用退出时撤销工具访问并回收进程。
- Codex ACP 预设优先使用 PATH 中的本机 Codex，显式 `CODEX_PATH` 优先于自动发现。ACP 模型和思考档位来自 Agent 的会话配置，按仓库和供应商在对话间复用，并在发送前应用到实际会话。实际上下文窗口来自用量事件，按产生事件的模型归属。
- 删除单条助手对话需要用户确认。主进程只对该对话绑定的 Agent 会话发起删除，并以 Agent 声明的 ACP 删除能力为准。同步失败时保留 ClearGit 对话以便重试。
- AI 助手上下文：业务视图传递仓库实体引用，选区和日志片段仅随当轮请求发送。主进程验证仓库和托管目标并限制取数范围，统一裁剪和脱敏。聊天文件按仓库保存多条会话及引用元数据。
- AI 助手状态：主进程通过任务事件报告模型活动和长时间等待。等待提示保留正在进行的请求，供应商完成或报错、用户主动停止时才结束当轮。
- AI 上下文用量：主进程按模型请求报告估算或供应商返回的输入 token 数，最近一次用量随会话保存。缺少请求记录时用已保存的近期消息估算，模型目录提供上限时显示占比。接近已知上限时压缩发送给模型的历史和证据，原始会话保留。

## 授权与安全红线

- 未经用户明确授权，不得执行本地构建、启动应用或预览、类型检查、测试、安装新依赖，也不得修改构建产物目录（`out/`、`release/`）。
- 未经用户明确要求，不得在工作仓库执行破坏性 Git 操作或自动提交；所有 Git 写入验证必须在 `.sandbox/` 仓库中进行，严禁针对真实用户仓库。

## 常用命令

- `pnpm run typecheck`：检查 Node（main/preload）与 Web（renderer）双端 TS 配置，同时校验 `zh-CN.ts`/`en-US.ts` 的 i18n 键一致性
- `pnpm run build`：打包生产产物到 `out/`
- `pnpm run dev`：启动 Electron + Vite 开发服务器
- `pnpm run sandbox:create`：生成隔离的 `.sandbox/demo-app` 与 `.sandbox/docs-kit` 测试仓库
- `pnpm run verify:engine`：对沙箱仓库执行 Git 引擎自动化校验

## 提交信息约定

- 使用 `<type>: <concise Simplified Chinese subject>`：小写英文 `type`、ASCII 冒号与空格，动词开头、指明受影响行为或区域、省略句末标点；`type` 取 `feat`（新功能）、`fix`（修复）、`update`（文档/发布/版本/工作流）、`chore`（日常维护）。
- 每次提交聚焦单一变更；如需补充背景，在标题后空一行并在正文说明原因或兼容性影响，必要时提及关联 Issue 或 PR。示例：`feat: 标记受保护的远程分支并提示推送限制`、`fix: 固定分支菜单标题与新建入口仅滚动分支列表`、`update: 同步 v0.2.1 发布说明、双语文档与官网`。

## 按需加载的局部 Skills

| Skill | 路径 | 触发场景 |
| --- | --- | --- |
| `renderer-ui-and-window` | `.agents/skills/renderer-ui-and-window/SKILL.md` | 修改渲染层 UI/CSS/Tailwind、Radix 浮层、字体、`i18n`、窄窗/输入性能，或主进程窗口/材质配置 |
| `branch-push-controls` | `.agents/skills/branch-push-controls/SKILL.md` | 修改分支保护、分支选择器、强制推送或 `src/main/forge/` 保护状态适配 |
| `ci-and-release` | `.agents/skills/ci-and-release/SKILL.md` | 修改 GitHub Actions 工作流、跨平台打包、`node-pty` 配置、版本号递增或发布流程 |
| `windows-installer` | `.agents/skills/windows-installer/SKILL.md` | 修改 `installer/win/`、WPF 安装/卸载逻辑、`scripts/build-win-installer.mjs` 或静默升级参数 |
| `docs-and-release-notes` | `.agents/skills/docs-and-release-notes/SKILL.md` | 修改 `README*.md`、`website/`、`RELEASE_NOTES.md`、`release-notes/` 或 `scripts/sync-release-notes.mjs` |
