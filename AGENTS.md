# AGENTS.md — ClearGit

ClearGit 桌面 Git 客户端（`https://github.com/H0308/clear-git`），技术栈为 Electron 44、React 18、TypeScript (strict)、Tailwind CSS v3.4、Radix UI、Zustand 与 electron-vite，提供可视化 diff 与 hunk/行暂存、提交图、集成 PTY 终端、多标签仓库文件浏览与编辑、GitHub/Gitee/GitLab 的 PR/Issue/CI 工作流（依平台支持）以及 AI 助手。

## 维护触发条件

当变更涉及架构与入口、工程与安全边界、跨模块共享约定、开发/CI/交付流程、或文档权威性与提交规范时，须在同一变更中同步更新本文件或对应 `.agents/skills/*/SKILL.md`。不影响上述指引的常规修复、样式微调或局部功能增补无需改动（例如将 Windows 打包从 NSIS 迁至 WPF 须更新，调整工具栏图标间距则不必）。

## 目录索引

- `src/main/`：主进程（`index.ts` 窗口/托盘/缩放/nativeTheme、`window/backdrop-luma.ts` 玻璃弹层背景亮度采样、`timeout.ts` 进度超时控制、`ipc/register.ts` 全部 `ipcMain.handle` 注册、`network/` `NetworkProxyService`/`NetworkProxySecretStore` 代理会话协调与加密凭据、`git/` `GitExecutor`/`RepoWatcher`/解析器/`GitService`、`fs/service.ts` 沙箱读写与条目管理、`fs/search.ts` 流式全文检索与安全替换、`fs/asset-protocol.ts` 受限只读仓库图片协议（`cleargit-asset://`）、`forge/` github/gitee/gitlab 适配、`ai/` 供应商/加密凭据/助手工具/聊天存储/`acp/`、`storage/` 应用存储与缓存清理、`terminal/` node-pty `IntegratedTerminalManager` 与 Shell 配置、`avatar/` GitHub/Gravatar/回退头像解析、`updater/` 自动更新与发布元数据、`store/` `cleargit-settings.json`）
- `src/preload/index.ts`：`contextBridge.exposeInMainWorld('gitDesktop', api)`
- `src/shared/`：共享契约（`ipc.ts`、`git-types.ts`、`forge-types.ts`、`ai-types.ts`、`network-types.ts`、`settings-types.ts`、`repo-asset.ts`、`storage-types.ts`、`themes.ts`、`three-way-merge.ts`、`ci-log.ts`、`commit-graph-codec.ts`、`updater-types.ts`、`error-codes.ts`）
- `src/renderer/`：`App.tsx` 工作区/可调栏/全局快捷键、`stores/` Zustand `appStore`/`aiAssistantStore`、`hooks/`（`useResolvedTheme.ts`、`useI18n.ts`、`useAiTask.ts`、`useAiModelCatalog.ts`、`usePanelMinSize.ts`）、`components/`（`ai/` `changes/` `diff/` `files/` `forge/` `history/` `layout/` `modals/` `ui/`）、`i18n/`（`zh-CN.ts` 为 `TranslationSchema` 源、`en-US.ts`）、`styles/globals.css`（主题令牌、Islands、毛玻璃、动画）、`utils/`（`appearance.ts`、`gitActions.ts`、`aiTask.ts`、`unsavedGuard.ts`、`cn.ts`）
- 工程与交付：`.github/workflows/`（CI/发布/Pages）、`installer/win/`（WPF 安装器与资源）、`resources/`（`icon.ico`/`icon.png`/`icon-dev.png`）、`scripts/`（沙箱/验证/Windows 打包/发布说明）、`website/`（GitHub Pages 官网）、`electron-builder.yml`、`electron.vite.config.ts`

## 全局架构红线

- 渲染进程隔离：`contextIsolation: true`、`nodeIntegration: false`；所有宿主操作必须经 `src/shared/ipc.ts` → `src/preload/index.ts` → `src/main/ipc/register.ts`。
- 渲染层样式与材质兼容：新增或修改界面、浮层与表单样式时，必须同时兼容亮/暗主题以及无磨砂正常模式、普通磨砂（`data-glass`）和液态玻璃（`data-glass='liquid'`）三种材质；严格使用 `tailwind.config.ts` 已定义的语义背景令牌，严禁臆造未定义令牌（如 `bg-bg-input`）或用硬编码底色绕过材质覆盖；表单输入框与多行文本域须与项目现有控件保持一致（`<textarea>` 统一使用 `resize-none` 隐藏右下角拖拽手柄并保持统一行高与内边距）。
- 渲染层动效与防偏移：严禁对含文本或图标的菜单、浮层与工作区面板使用 `scale` 缩放动画；侧边栏与底部抽屉仅通过外层 `width`/`height` 裁切展开收起，禁止在内层叠加 `transform`/`opacity` 过渡以免触发 Chromium 合成层提层/撤层导致 Windows 下文字与图标偏移；高频主视图切换不加整屏入场动画，深浅主题切换统一经 `document.startViewTransition` 处理（完整规范见 `renderer-ui-and-window` Skill）。
- 渲染层控件一致性与防遮挡/防溢出/防截断：在工具栏、卡片或表单中新增按钮、徽章、切换器或分栏输入项时，必须核算所在行与槽位的实际可用宽度并复用既有控件原语（如 `Button` 尺寸/变体与统一输入框高度），严禁使用风格割裂的裸文本按钮、弹性区反向溢出遮挡相邻控件或半宽输入框 `placeholder` 截断；空间收紧时优先由可折叠控件（如搜索栏）按自身命名容器槽位宽度退化，避免过早隐藏仍有价值的状态信息（完整规范见 `renderer-ui-and-window` Skill）。
- 主进程重载：Vite HMR 仅热重载 `src/renderer/`；修改 `src/main/` 或 `src/preload/` 后须重启 `pnpm dev` 重新编译 `out/main/` 与 `out/preload/`。
- 开发版与正式版隔离：未打包实例（`IS_DEV_INSTANCE = !app.isPackaged`）必须与正式版隔离，使用独立 `userData`/`sessionData`（`ClearGit-Dev`）、更新缓存目录（`cleargit-dev-updater`）、Windows 应用标识（`com.cleargit.app.dev`）、窗口标题与托盘名称（`ClearGit (Dev)`）及开发图标（`resources/icon-dev.png`），并在 `SettingsStore` 中跳过旧版设置迁移。
- Git 命令执行：所有 Git CLI 调用必须经 `GitExecutor`（`src/main/git/executor.ts`）以 `spawn` 参数数组执行；读操作带 `--no-optional-locks`，`RepoTaskScheduler` 按仓库串行化写操作。`spawn` 同步抛错（如 Windows `ENAMETOOLONG`）必须捕获并将已发出的 `running` 日志收口为 `error`，避免残留永久 `0ms` 转圈日志；流式检索复用 `execStream` 支持上限提前终止。为规避 Windows ~32 KB 命令行长度限制，批量文件路径与长文本必须经 `chunkPathsForCommandLine` 分批（`stageFiles`、`unstageFiles`、`discardFiles`）或经 `stdin` 传递（`stageAll` / `stashPush` 使用 `--pathspec-from-file=- --pathspec-file-nul`，`commit` 使用 `-F - --cleanup=whitespace` 以保留 `#` 开头行）。
- Git 操作保护：全部暂存从最新状态中选取非冲突路径；撤回历史仅允许当前分支的第一父提交链；强推须绑定用户审阅的远端提交和明确的目标引用；子模块含内部未提交改动或未跟踪文件时禁止从父仓库强制丢弃（仅允许对纯指针变化执行不带 `--force` 的 `git submodule update`）。
- 写命令超时与锁文件恢复：`GitExecutor` 对写命令采用基于活跃 `stdout` / `stderr` 输出续期的空闲超时与最大总时长上限，超时后回收子进程树（Windows 使用无窗口 `taskkill /T /F`）；严禁后台静默删除 `index.lock`，须经 `inspectIndexLock` 诊断、用户确认且 `mtimeMs` 乐观校验一致后方可手动移除。
- 同步策略边界：拉取策略（`pullStrategy`）与 `pullAutoStash` 显式映射至 `git pull` 参数；手动 Fetch 遵循 `fetchPrune`，后台定时 `autoFetchMinutes` 固定不传递 `--prune`。
- 仓库监听：用 `git rev-parse --git-path` 解析工作树专属和共享元数据位置，适用于普通仓库及关联工作树；文件监听忽略规则必须按仓库内相对路径匹配。
- 后台进度超时：主进程长耗时操作复用 `src/main/timeout.ts` 的 `withProgressTimeout`，按活跃进度续期并统一通过 `AbortSignal` 取消。
- 托管平台多账号与凭据边界：每个托管平台（GitHub、Gitee、GitLab）支持配置多条账号档案（含自建域名、SSH Host 别名与组织/命名空间匹配规则），主进程按「仓库显式绑定 → SSH 别名 / 域名与组织、用户名自动匹配 → 默认账号 / 本机 GitHub CLI」确定性路由，禁止跨账号轮询重试；访问令牌经 `ForgeSecretStore`（`src/main/forge/secrets.ts`）通过 `safeStorage` 加密保存在 `cleargit-forge-secrets.json`，不写入 `cleargit-settings.json` 也不回传明文（旧版 `forgeTokens` 启动时自动迁移并清除明文）。克隆所选仓库时，凭据仅用于该仓库的 HTTPS 请求，不写入远程地址或命令日志。
- 文件系统安全与编码完整性：`RepoFsService`（`src/main/fs/service.ts`）必须强制仓库根目录路径包含校验、拒绝写入或操作 `.git/`，并保留 `expectedMtimeMs` 乐观并发检查。通过 `src/main/fs/encoding.ts` 执行严格 UTF-8 与 BOM 探测：非 UTF-8 文件仅允许只读解码预览（内置编辑器与三方合并器前后端双重拦截写入），`utf-8-bom` 保存时须原样保留 `EF BB BF` 字节头；局部 Hunk/行补丁（`applyPatchAction`）必须在主进程以原始 `Buffer` 字节无损拼接并通过 `stdin` 直写 `git apply`。新建、重命名与删除须校验路径段并拒绝 Windows 非法字符、保留名及目录移入自身子目录；重命名与删除不跟随末尾符号链接，删除操作必须经主进程注入的 `shell.trashItem` 移入系统回收站，不得直接永久删除。Markdown 预览的本地相对路径图片经主进程 `cleargit-asset://` 受限只读协议（`src/main/fs/asset-protocol.ts`）提供，仅放行已打开仓库白名单内通过 `resolveSafeRepoPath` 校验的图片文件（不绕过 CSP）；项目文件 Markdown 预览默认拦截远程外链图片（可通过偏好设置或预览顶栏单次放行）。
- 编辑器草稿守卫与多标签同步：内置编辑器与三方合并器将未保存状态同步至 `appStore.workspaceDirtyState` 及主进程关窗守卫，拦截切库、移库、真正关窗/退出（不打断最小化到托盘），并在破坏性 Git 操作前提示草稿风险；后台干净标签页变更后标记过期并于切回时重载，磁盘已删除的干净标签自动关闭、脏标签保留并提示。
- 全文检索与全局替换边界：`RepoSearchService`（`src/main/fs/search.ts`）经 `GitExecutor.execStream` 流式执行只读 `git grep`（`--no-optional-locks`、`skipLog: true`、`AbortSignal` 取消、`-m <limit + 1>` 精确判定单文件截断与超限提前终止）；正则模式优先使用 `git grep -P`，不支持或不兼容时自动回退至 Node 并发扫描。pathspec 须下推过滤并默认跳过锁文件/压缩文件/映射文件；开启 `--no-index` 时默认排除重型目录（除非在包含模式中显式指定）。默认上限（10,000 处 / 1,000 文件 / 单文件 40 处）支持放宽一档（30,000 处 / 5,000 文件 / 单文件 200 处）并向前端返回 `truncatedReasons` 与 `limits`。全局替换强制经 `resolveSafeRepoPath` 校验并沿用 `encoding.ts` 探测，自动跳过二进制、超过 2 MB 与非 UTF-8 只读文件并保留 `utf-8-bom`。
- 应用存储清理：`StorageService` 仅清理应用数据目录与更新缓存目录下的白名单目标，跳过符号链接。AI 对话历史通过单独的危险确认入口清空，主进程在删除前检查助手任务与更新下载状态。
- 网络代理与凭据边界：`NetworkProxyService`（`src/main/network/proxy.ts`）统一将代理策略同步至 `session.defaultSession` 与 `autoUpdater.netSession`，主进程 HTTP 请求（含 AI 供应商）统一复用 `networkFetch` / `net.fetch`，草稿连接测试在独立无缓存分区执行。代理密码由 `NetworkProxySecretStore` 经 `safeStorage` 加密保存在 `cleargit-network-secrets.json`，不写入 `cleargit-settings.json` 也不回传明文；Electron 代理 407 鉴权通过 `login` 事件回调并带重试熔断，子进程输出与日志须脱敏代理凭据（含 `socks5h?://` 与密码字面量）。联网 Git 命令在跟随系统模式下通过低优先级环境变量桥接（不覆盖 `~/.gitconfig` 已有规则），在手动/直连模式下经 `GIT_CONFIG_COUNT` 按次临时生效（与克隆认证偏移叠加），不得修改用户 `~/.gitconfig`。
- AI 助手与本地 ACP 边界：供应商凭据仅保留在主进程加密存储；Git 写操作须先提交用户审阅并复用应用既有 IPC；包含危险步骤的 AI 计划绑定生成时刻的工作区快照，执行前若存在未保存草稿或状态漂移则立即中止。本地 ACP Agent 仅以独立 stdio 子进程接入助手对话，MCP 工具与只读终端命令严格按当前会话白名单逐次审批，仓库关闭、供应商变更、网络代理保存和应用退出时撤销访问并回收进程（完整规范见 `ai-assistant-and-acp` Skill）。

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
| `renderer-ui-and-window` | `.agents/skills/renderer-ui-and-window/SKILL.md` | 修改渲染层 UI/CSS/Tailwind、动效/过渡、Radix 浮层、字体、`i18n`、窄窗/输入性能，或主进程窗口/材质/亮度采样配置 |
| `ai-assistant-and-acp` | `.agents/skills/ai-assistant-and-acp/SKILL.md` | 修改 AI 助手、上下文引用/用量压缩、流式任务或本地 ACP Agent 与 MCP 桥接逻辑 |
| `branch-push-controls` | `.agents/skills/branch-push-controls/SKILL.md` | 修改分支保护、分支选择器、强制推送或 `src/main/forge/` 保护状态适配 |
| `ci-and-release` | `.agents/skills/ci-and-release/SKILL.md` | 修改 GitHub Actions 工作流、跨平台打包、`node-pty` 配置、版本号递增或发布流程 |
| `windows-installer` | `.agents/skills/windows-installer/SKILL.md` | 修改 `installer/win/`、WPF 安装/卸载逻辑、`scripts/build-win-installer.mjs` 或静默升级参数 |
| `docs-and-release-notes` | `.agents/skills/docs-and-release-notes/SKILL.md` | 修改 `README*.md`、`website/`、`RELEASE_NOTES.md`、`release-notes/` 或 `scripts/sync-release-notes.mjs` |
