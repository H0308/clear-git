# ClearGit 侧边栏 AI 聊天问题排查与精修方案

本文档针对第一版侧边栏 AI 聊天上线后暴露的功能缺陷与全站 UI / 交互问题进行逐项根因分析，并给出可直接指导编码落地的统一修复方案。

## 问题总览

| 编号 | 对应截图 | 涉及模块 | 核心问题 |
| --- | --- | --- | --- |
| P1 | 图 1 | [service.ts](file:///e:/git-desktop/src/main/ai/service.ts)、[tool-chat.ts](file:///e:/git-desktop/src/main/ai/tool-chat.ts)、[context-resolver.ts](file:///e:/git-desktop/src/main/ai/context-resolver.ts) | 多轮工具调用达到轮次上限后未给模型终轮总结机会，直接抛 `EMPTY` 报错终止；扩展工具名称直接裸露下划线标识 |
| P2 | 图 2、图 9、图 10 | [AssistantContextAction.tsx](file:///e:/git-desktop/src/renderer/components/ai/AssistantContextAction.tsx)、[ChangesView.tsx](file:///e:/git-desktop/src/renderer/components/changes/ChangesView.tsx)、[RepoSidebar.tsx](file:///e:/git-desktop/src/renderer/components/layout/RepoSidebar.tsx)、[HistoryView.tsx](file:///e:/git-desktop/src/renderer/components/history/HistoryView.tsx)、[FilesView.tsx](file:///e:/git-desktop/src/renderer/components/files/FilesView.tsx)、[ReflogView.tsx](file:///e:/git-desktop/src/renderer/components/history/ReflogView.tsx) | 全站右键菜单中的「发送到 AI 聊天」缺少图标、位置杂乱（置顶或压在危险删除项下方）、字色与分组分隔线不统一 |
| P3 | 图 3 | [DiffViewer.tsx](file:///e:/git-desktop/src/renderer/components/diff/DiffViewer.tsx)、[HistoryView.tsx](file:///e:/git-desktop/src/renderer/components/history/HistoryView.tsx) | Diff 代码块 Hunk 栏与选中行栏中的 AI 入口采用裸蓝字，与相邻带边框紧凑按钮风格脱节；提交详情 Diff 顶部多余一行裸按钮 |
| P4 | 图 4 | [FilesView.tsx](file:///e:/git-desktop/src/renderer/components/files/FilesView.tsx) | 代码编辑器内部上方单独多出一整行裸蓝字「发送到 AI 聊天」，与顶部统一的图标工具栏割裂 |
| P5 | 图 5、图 6 | [ForgeView.tsx](file:///e:/git-desktop/src/renderer/components/forge/ForgeView.tsx) | PR 与 Issue 列表项右上角绝对定位悬浮「发送到 AI 聊天」按钮，悬停时直接遮挡列表标题且透字 |
| P6 | 图 7 | [CiView.tsx](file:///e:/git-desktop/src/renderer/components/forge/CiView.tsx)、[aiAssistantStore.ts](file:///e:/git-desktop/src/renderer/stores/aiAssistantStore.ts) | CI/CD 日志头部并存「发送到 AI 聊天」与「AI 分析」两个割裂按钮，应合并为单一综合入口 |
| P7 | 图 8 | [ForgeView.tsx](file:///e:/git-desktop/src/renderer/components/forge/ForgeView.tsx)、[AiItemSummary.tsx](file:///e:/git-desktop/src/renderer/components/ai/AiItemSummary.tsx) | PR / Issue 详情页右上角裸蓝字「发送到 AI 聊天」与概览区虚线框「用 AI 总结」割裂且视觉不协调，应合并并重设计样式 |
| P8 | 图 11、图 12 | [AssistantPanel.tsx](file:///e:/git-desktop/src/renderer/components/ai/AssistantPanel.tsx)、[assistant.ts](file:///e:/git-desktop/src/main/ai/assistant.ts) | 「已检查的信息」使用原生 `<details>` 黑三角较生硬；展开区扳手图标与文字未垂直居中对齐；扩展工具名带下划线 |
| P9 | 图 13 | [AssistantPanel.tsx](file:///e:/git-desktop/src/renderer/components/ai/AssistantPanel.tsx) | 助手回复底部的「重新生成」与复制按钮被拆成两行，且「重新生成」为带 `ml-2` 的孤立蓝字 |
| P10 | 图 14、图 15 | [AssistantPanel.tsx](file:///e:/git-desktop/src/renderer/components/ai/AssistantPanel.tsx) | 用户消息的「编辑并重发」被塞在气泡内部显拥挤，应移至气泡外下方改为铅笔图标，并补齐用户消息复制图标与时间戳 |

## 主进程工具循环与无回复误判修复（图 1）

### 根因定位

查看 [service.ts](file:///e:/git-desktop/src/main/ai/service.ts#L49) 与 [runAssistant](file:///e:/git-desktop/src/main/ai/service.ts#L427-L493) 可以确认，当前出现「调用了 18 个工具后提示模型没有返回内容」由三个叠加原因导致：

1. **轮次上限耗尽后直接抛错，缺少终轮收敛**：`MAX_ASSISTANT_ROUNDS` 当前硬编码为 `8`。在 Reflog 恢复、跨分支排查等复杂任务中，模型往往会先连续多轮调用只读工具取证，期间没有输出正文（`produced` 仍为 `false`）。当第 8 轮模型依然返回 `tool_calls` 时，主进程执行完工具并写入 `session.addToolResults(results)` 后直接跳出 `for` 循环，随即执行 `if (!produced && !signal.aborted) throw aiError('EMPTY')`，把已经收集完毕的全部证据直接丢弃并报空回复错误。
2. **工具执行过程没有向模型反馈剩余轮次预算**：模型不知道自己何时接近工具调用上限，容易持续发散调用 `git show`、`git_diff_range`、`git log` 直到撞墙。
3. **长耗时工具执行期间存在超时与状态盲区**：目前 `withProgressTimeout` 仅包裹单次 `session.next(...)` 模型请求；若某轮一次并发或串行调用多个工具，前端只一直显示静态的「正在思考...」，且没有区分工具执行中与文本生成中。

### 修复方案

1. **引入「预算提示 + 终轮强制总结（Final Synthesis）」机制**：
   - 将 `MAX_ASSISTANT_ROUNDS` 从 `8` 提升至 `16`，同时设置单轮对话的总工具调用硬上限（例如 `40` 次）防止模型死循环。
   - 当剩余轮次小于等于 `2` 轮（或总调用次数接近上限）时，在最后一条工具返回结果末尾附加提示，要求模型停止继续探查、尽快整理结论或调用 `propose_plan`。
   - 为 [tool-chat.ts](file:///e:/git-desktop/src/main/ai/tool-chat.ts) 中的 `AiToolSession.next` 增加可选参数 `options?: { disableTools?: boolean }`：
     - OpenAI Chat Completions：不传 `tools`（或显式 `tool_choice: 'none'`）。
     - OpenAI Responses API：不传 `tools`。
     - Anthropic Messages API：不传 `tools`（或 `tool_choice` 不启用工具）。
     - Gemini `generateContentStream`：不传 `tools`。
   - 在 `runAssistant` 中，如果 `for` 循环是因为耗尽轮次/工具预算退出且 `!produced && !signal.aborted`，追加一条收敛引导信息（说明已达到只读检查上限，请严格基于已获取的工具结果直接给出清晰结论与可行步骤，不要再请求工具），再以 `{ disableTools: true }` 调用一次 `session.next(...)` 完成最终文字输出。
2. **修正空回复判定与错误语义**：
   - 仅当终轮强制总结完成后仍然既无文本输出又无 `plan` 时，才返回错误；若此轮已经执行过工具，返回更具指向性的错误提示（如“已完成多轮仓库检查，但模型未能输出最终总结，请重试或换一个模型”），同时保留已执行的工具记录便于排查。
3. **统一工具展示名称与用时记录**：
   - 在 [assistant.ts](file:///e:/git-desktop/src/main/ai/assistant.ts) / [context-resolver.ts](file:///e:/git-desktop/src/main/ai/context-resolver.ts) 中建立完整的工具友好名称映射，消除 `git_diff_range`、`repo_read_file` 等下划线原始函数名裸露：

| 内部工具名 | 统一展示标签 |
| --- | --- |
| `repo_read_file` | `read file` |
| `repo_search_files` | `search files` |
| `git_grep` | `git grep` |
| `git_stash_show` | `git stash show` |
| `git_diff_range` | `git diff` |
| `forge_get_pr` | `PR detail` |
| `forge_get_issue` | `Issue detail` |
| `forge_list_prs` | `PR list` |
| `forge_get_ci_run` | `CI run` |
| `forge_get_ci_job_log` | `CI job log` |

   - 在 `AiAssistantMessage` 可选记录 `durationMs?: number`（或在 `AiTaskEvent` 的 `done` 事件中带回耗时），为图 12 风格的折叠条提供准确的耗时展示能力。

## 全站 AI 入口视觉规范与重构方案（图 2～图 10）

### 统一视觉设计原则

遵循 [renderer-ui-and-window](file:///e:/git-desktop/.agents/skills/renderer-ui-and-window/SKILL.md) 中的项目规范（特别注意：**严禁在语义 CSS 变量颜色后追加 Tailwind 透明度修饰符**，例如禁止 `border-accent/35`、`bg-accent/10`，统一使用已有语义令牌如 `bg-accent-soft`、`border-border-default`、`border-border-subtle`、`bg-bg-elevated`、`bg-bg-hover`、`text-accent`、`text-fg-primary`）：

- **图标统一**：所有「发送到 AI 聊天」类入口统一使用 `<Bot className="h-3.5 w-3.5 shrink-0 text-accent" />`（紧凑按钮如 `h-5` / `size="xs"` 用 `h-3 w-3`）；综合分析/总结类入口使用 `<Sparkles className="h-3.5 w-3.5 shrink-0 text-accent" />`。
- **禁止裸蓝字悬浮**：除内联文本链接外，所有操作按钮必须复用 `Button` 或所在工具栏原有的按钮样式类，不再使用 `AssistantContextAction` 默认的裸 `rounded px-2 py-1 text-xs text-accent`。

### 右键菜单统一改造（图 2、图 9、图 10 及全站核查）

在 [AssistantContextAction.tsx](file:///e:/git-desktop/src/renderer/components/ai/AssistantContextAction.tsx) 中调整 `AssistantContextAction` 默认形态，或新增专用组件 `AssistantMenuItem`（兼容原生 `<button>` 浮动菜单与 Radix `<ContextMenu.Item>`），强制内置 `<Bot className="h-3.5 w-3.5 shrink-0 text-accent" />`，文字颜色统一采用 `text-fg-primary`，内边距与间距严格对齐 `flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-hover`。

各右键菜单的位置与分组统一遵循「核心操作 → 查看/复制操作 → 分隔线 → AI 入口 → 分隔线 → 危险操作（删除/丢弃）」规则：

- [ChangesView.tsx](file:///e:/git-desktop/src/renderer/components/changes/ChangesView.tsx#L229-L234)（图 2）：将「发送到 AI 聊天」从顶部第一行移至常规操作（「暂存/取消暂存」「查看文件历史」）之后，用分隔线与下方的「在项目文件中打开」或「丢弃更改」隔开；若文件处于冲突状态，「用 AI 分析此冲突」放在冲突解决选项组的末尾、分隔线之前。
- [RepoSidebar.tsx](file:///e:/git-desktop/src/renderer/components/layout/RepoSidebar.tsx#L1249-L1257)（图 9、图 10）：停止在 `ContextMenu.Content` 最底部硬追加无分隔线的 AI 菜单项。改为在 `renderContextMenu` 内部分别嵌入本地分支、远程分支、标签、Stash 四个菜单块的**危险删除分隔线之前**（并加前置分隔线或归入查看/复制组末尾），补齐 `<Bot className="h-3.5 w-3.5 shrink-0 text-accent" />` 图标。
- 同步排查并统一以下其余右键菜单（消除同样缺少图标与字色不一致的问题）：
  - [HistoryView.tsx](file:///e:/git-desktop/src/renderer/components/history/HistoryView.tsx#L1066) 提交图右键菜单：放在「复制哈希 / 复制提交信息」之后，加分隔线与 `<Bot>` 图标。
  - [HistoryView.tsx](file:///e:/git-desktop/src/renderer/components/history/HistoryView.tsx#L1292) 提交内变更文件右键菜单：补齐 `<Bot>` 图标与 `flex items-center gap-2 text-fg-primary`。
  - [FilesView.tsx](file:///e:/git-desktop/src/renderer/components/files/FilesView.tsx#L1993) 文件树右键菜单与 [FilesView.tsx](file:///e:/git-desktop/src/renderer/components/files/FilesView.tsx#L413) 编辑器右键菜单：移至「在编辑器中打开 / 查看文件历史」之后，补齐 `<Bot>` 图标与分隔线。
  - [ReflogView.tsx](file:///e:/git-desktop/src/renderer/components/history/ReflogView.tsx#L175)：移至「恢复分支 / 定位提交」之后、Reset 危险操作分隔线之前，补齐 `<Bot>` 图标。

### Diff 代码区入口改造（图 3）

- **Hunk 标题栏（[DiffViewer.tsx](file:///e:/git-desktop/src/renderer/components/diff/DiffViewer.tsx#L428-L465)）**：
  - 删除 Hunk 标题与操作按钮之间孤立的裸 `<AssistantContextAction>`。
  - 将 AI 入口移入右侧的 `<div className="flex items-center gap-1 shrink-0 font-sans">` 操作组内（置于「暂存/取消暂存代码块」左侧），完全复刻同栏按钮规格：
    - 尺寸与边框：`inline-flex h-5 items-center gap-1 whitespace-nowrap rounded border border-border-default bg-bg-elevated px-1.5 text-[11px] font-medium text-fg-primary hover:bg-bg-hover`。
    - 内容：`<Bot className="h-3 w-3 shrink-0 text-accent" />` + `<span className="diff-hunk-btn-label">{t.ai.askAi}</span>`（使用简短标签「问 AI」/「Ask AI」，并复用 `diff-hunk-btn-label` 容器查询规则在窄窗自动折叠为纯图标，与「取消暂存代码块」保持 100% 一致的视觉与响应式表现）。
- **选中行操作条（[DiffViewer.tsx](file:///e:/git-desktop/src/renderer/components/diff/DiffViewer.tsx#L587-L605)）**：
  - 将裸蓝字替换为标准 `<Button size="xs">`（自带 `border-border-default bg-bg-elevated` 样式），内部放置 `<Bot className="h-3 w-3 text-accent" />` 与精简文案，与右侧 `Button size="xs" variant="primary"` 的暂存/取消暂存按钮高度和风格完全对齐。
- **提交历史详情 Diff 顶部（[HistoryView.tsx](file:///e:/git-desktop/src/renderer/components/history/HistoryView.tsx#L1176) 与 [HistoryView.tsx](file:///e:/git-desktop/src/renderer/components/history/HistoryView.tsx#L1302)）**：
  - 移除 `DiffViewer` 上方平白多出的一行裸按钮（第 1302 行），改为在提交详情左上角哈希复制按钮旁边放置同规格紧凑按钮（`h-[22px]` 边框胶囊 + `<Bot className="h-3 w-3 text-accent" />`），提交单文件则通过文件列表右键菜单或 `DiffViewer` 内 Hunk 栏发送。

### 文件视图编辑器入口改造（图 4）

- **删除多余行**：彻底移除 [FilesView.tsx](file:///e:/git-desktop/src/renderer/components/files/FilesView.tsx#L338-L339) 中 `InlineCodeEditor` 顶部的 `self-end` 文本按钮，恢复代码编辑器顶部紧凑整洁的布局。
- **收敛至顶部图标工具栏**：在 [FilesView.tsx](file:///e:/git-desktop/src/renderer/components/files/FilesView.tsx#L1519-L1600) 文件路径面包屑右侧的统一图标工具栏（搜索、自动换行、复制、历史、刷新、外部打开同一排）中，新增一个完全同规格的图标按钮：
  - 样式：`flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-accent`。
  - 图标：`<Bot className="h-3.5 w-3.5" />`，`title` 显示「发送到 AI 聊天（选中代码时仅发送选区）」。
  - 通过给 `InlineCodeEditor` 暴露 `useImperativeHandle`（或共享 ref 回调）触发原有的 `attachSelection()`，并在按钮上保留 `onMouseDown={(e) => e.preventDefault()}`，确保点击顶部图标按钮时不会清空编辑器当前文本选区。
  - 编辑器右键菜单保留并补齐 `<Bot>` 图标，方便选中大段代码后就近右键发送。

### PR 与 Issue 列表项移除悬浮遮挡按钮（图 5、图 6）

- **移除悬浮按钮**：彻底删除 [ForgeView.tsx](file:///e:/git-desktop/src/renderer/components/forge/ForgeView.tsx#L1775-L1776) 中列表项右上角的 `absolute right-1 top-1` 按钮，消除标题遮挡与半透明透字问题。
- **改用右键菜单**：为 PR / Issue 列表接入单一共享浮动右键菜单（参照 [HistoryView.tsx](file:///e:/git-desktop/src/renderer/components/history/HistoryView.tsx) 的 `createPortal` 实现，零每行额外组件开销），菜单项包括：
  - 「在浏览器中打开」
  - 「复制编号 / 链接」
  - 分隔线
  - `<Bot className="h-3.5 w-3.5 shrink-0 text-accent" />`「发送到 AI 聊天」

### CI/CD 日志头部合并为综合性「AI 分析」入口（图 7）

- **按钮合并**：移除 [CiView.tsx](file:///e:/git-desktop/src/renderer/components/forge/CiView.tsx#L912) 单独的裸文本 `AssistantContextAction`，日志头部右侧仅保留**一个统一的「AI 分析」按钮**，使用标准 `<Button size="xs" variant="ghost">` 配 `<Sparkles className="h-3 w-3 text-accent" />`，与右侧复制、刷新、外部打开按钮保持同一视觉基线。
- **可用范围扩展**：只要 `aiEnabled && !aiRepoDisabled && selectedJob && log`，无论该 Job 状态为 `failure` 还是 `success` / `cancelled`，均允许点击该综合按钮。
- **一体化交互流程（先分析 + 直接多轮追问）**：
  - 点击「AI 分析」后，直接打开右侧 AI 助手侧边栏并挂载当前 `ciJob` 上下文：
    - 若 Job 状态为 `failure`：调用新增的 `aiAssistantStore.attachAndSend(repoPath, attachment, prompt)` 动作（先确保加载完成，挂载上下文并自动发出首轮分析请求，默认提示词要求输出根因、带 `L行号` 引用的关键证据与修复建议）。
    - 若 Job 非失败状态（如 `success` / `cancelled`）：打开侧边栏并挂载 `ciJob` 上下文，聚焦输入框并展示语境化快捷芯片（「总结执行过程」「排查警告或耗时问题」），用户可直接提问。
  - **保留日志行号跳转能力**：在 [AssistantPanel.tsx](file:///e:/git-desktop/src/renderer/components/ai/AssistantPanel.tsx) 的 `openReference` 中补充对 `L<数字>`（当当前激活视图为 `ci` 且已加载日志时）的识别，点击 AI 回复中的 `L123` 徽章即可通过 `appStore` 脉冲通知 `CiView` 滚动并高亮对应日志行，使侧边栏完整承接原有 `AiResultCard` 的全部价值，彻底消除“先在卡片里分析、再点继续追问转到侧边栏”的割裂体验。
  - 日志正文 `CiLogViewer` 内的「选中日志右键 → 发送到 AI 聊天」继续保留（补齐 `<Bot>` 图标），作为精准片段提问入口。

### PR / Issue 详情页合并「AI 总结」与「发送到 AI 聊天」（图 8）

- **两处合并为一处**：
  - 移除详情页右上角裸蓝字 `<AssistantContextAction>`（[ForgeView.tsx](file:///e:/git-desktop/src/renderer/components/forge/ForgeView.tsx#L1880)）。
  - 移除概览区正文顶部突兀的虚线框 `<AiItemSummary>` 入口（[ForgeView.tsx](file:///e:/git-desktop/src/renderer/components/forge/ForgeView.tsx#L1970)）。
  - 统一收敛为详情页右上角操作栏中的一个**综合 AI 按钮**（位于「拉取此分支到本地」左侧，与同排按钮完全等高对齐）。
- **按钮样式重设计**：
  - 采用与旁边按钮严格一致的 `Button size="sm"` 高度与圆角，样式上既清晰可辨又不抢主按钮（「拉取此分支到本地」`variant="primary"`）风头：
    - 推荐组合：`<Button size="sm" className="border-border-default bg-accent-soft text-accent hover:bg-bg-hover">` 或标准次级按钮 `<Button size="sm">` 配 `<Sparkles className="h-3.5 w-3.5 text-accent" />` + `text-fg-primary`。文案简明为「AI 总结与问答」或「AI 分析」（窄窗下可缩短为「AI」）。
- **交互设计（兼具一键总结与自由追问）**：
  - 点击该综合按钮采用「Split / 下拉菜单」或「直达侧边栏 + 快捷意图」二选一，推荐**轻量化下拉（或主按钮点击即总结、右小箭头选仅附加）**：
    - 方案 A（推荐，最简且贴合用户描述）：点击综合按钮直接打开侧边栏并挂载当前 PR / Issue 上下文，同时在侧边栏自动触发首轮结构化总结（问题、当前结论、改动风险/待办），总结输出完成后用户即可在当前对话中继续针对此 PR / Issue 追问、审查特定文件或让 AI 生成本地检出/合并计划；若右键菜单从列表发送则仅挂载不自动发送。
    - 方案 B（双意图分离）：做成组合按钮，主区点击「AI 总结」直接总结进侧边栏，右侧小箭头提供「仅发送到 AI 聊天（自定义提问）」「审查此 PR 代码变更」。
- **顺带修复 PR「改动文件」Tab（[ForgeView.tsx](file:///e:/git-desktop/src/renderer/components/forge/ForgeView.tsx#L1962)）**：
  - 不再在 `<PatchBlock />` 外面顶上放一个裸 `<AssistantContextAction>`；改为通过 `headerAction` prop 传入 `PatchBlock` 标题栏最右侧，采用与 Diff Hunk 栏相同的 `h-5` 紧凑边框图标按钮（`<Bot className="h-3 w-3 text-accent" />` + 「审查」）。

## 侧边栏聊天消息与折叠条精修（图 11～图 15）

### 「已检查的信息」折叠条重构与图标对齐（图 11、图 12）

改造 [AssistantPanel.tsx](file:///e:/git-desktop/src/renderer/components/ai/AssistantPanel.tsx#L448-L458) 中助手消息的工具检查区块：

1. **参照图 12 替换原生 `<details>` 样式**：
   - 使用受控 `const [toolsOpen, setToolsOpen] = useState(false)` 配合自定义 `<button>`，彻底去除浏览器默认实心黑三角 `▼`。
   - 折叠触发条样式：`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 -ml-1.5 text-2xs text-fg-muted transition-colors hover:bg-bg-hover hover:text-fg-secondary`。
   - 内容排版：纯文字 + 右侧轻细折线箭头 `<ChevronRight className={cn('h-3 w-3 shrink-0 text-fg-subtle transition-transform duration-150', toolsOpen && 'rotate-90')} />`。若记录了回复耗时，显示如「用时 12 秒 · 已检查 4 项」；否则显示「已检查 4 项信息」。
2. **修复展开区的图标与文字垂直对齐**：
   - 展开内容容器使用 `mt-1.5 flex flex-wrap items-center gap-1.5`（补齐关键的 `items-center`），移除冗长且重复的 `已查看：` 文本前缀。
   - 每个工具标签渲染为独立对齐胶囊：`inline-flex items-center gap-1 rounded-md border border-border-subtle bg-bg-sidebar px-1.5 py-0.5 font-code text-[11px] leading-tight text-fg-secondary`，内部 `<Wrench className="h-2.5 w-2.5 shrink-0 text-fg-subtle" />` 与工具名称（如 `git log`、`git diff`、`git show`）严格水平居中对齐。

### 助手消息「重新生成」与「复制」合并同行（图 13）

改造 [AssistantPanel.tsx](file:///e:/git-desktop/src/renderer/components/ai/AssistantPanel.tsx#L464-L478)：

- 移除正文与 `PlanCard` 之间孤立的 `<button className="ml-2 text-2xs text-accent">重新生成</button>`。
- 在正文与 `PlanCard` 下方建立统一的单行操作栏：`<div className="mt-1.5 flex items-center gap-1 text-fg-muted">`。
- 按顺序并排展示：
  1. `<CopyAiReplyButton text={copyText} />`（仅在有 `copyText` 时显示）。
  2. 重新生成图标按钮（仅在 `canRegenerate` 为真时显示）：复用 `<Button type="button" size="xs" variant="ghost" onClick={() => onResend('', '')} title={t.ai.regenerate} aria-label={t.ai.regenerate}><RotateCw className="h-3.5 w-3.5" /></Button>`。
- 若存在失败的 `PlanCard`，将「分析失败原因」按钮放入 `PlanCard` 内部的错误提示区底部操作行（使用标准 `Button size="xs"`），避免破坏消息正文与操作栏的整齐结构。

### 用户消息操作条移至气泡下方并补齐复制按钮（图 14、图 15）

改造 [AssistantPanel.tsx](file:///e:/git-desktop/src/renderer/components/ai/AssistantPanel.tsx#L417-L437) 中 `message.role === 'user'` 的布局：

1. **气泡内部保持纯净**：外层改为 `<div className="group flex flex-col items-end">`，气泡内仅保留上下文引用胶囊与消息正文（移除气泡内的「编辑并重发」蓝字）。进入编辑模式时，气泡内展开圆角 `<textarea>`，底部使用标准 `Button size="xs"` 的「取消」与「发送」。
2. **气泡外下方新增右对齐图标操作行（参照图 15）**：
   - 在非编辑态下，紧贴用户气泡下方渲染 `<div className="mt-1 flex items-center justify-end gap-1 text-2xs text-fg-subtle">`。
   - 从左到右依次排列：
     - **时间戳**：`<span>{formatClockTime(message.createdAt)}</span>`（如 `12:02`，格式化自 `message.createdAt`）。
     - **复制用户内容按钮**：`<Button type="button" size="xs" variant="ghost" title={t.ai.copyMessage} aria-label={t.ai.copyMessage} onClick={() => void copyUserContent(message.content)}><Copy className="h-3 w-3" /></Button>`。
     - **编辑并重发按钮**：仅在 `!planDisabled` 时显示，`<Button type="button" size="xs" variant="ghost" title={t.ai.assistantEdit} aria-label={t.ai.assistantEdit} onClick={() => setEditing(message.content)}><Pencil className="h-3 w-3" /></Button>`。
   - 图标按钮采用柔和次级色（`text-fg-muted hover:text-fg-primary`），桌面端默认安静可见、悬停时清晰高亮，整体观感与图 15 一致。

### 顺带修复的关联布局细节

- **输入框底栏对齐（[AssistantPanel.tsx](file:///e:/git-desktop/src/renderer/components/ai/AssistantPanel.tsx#L218-L223)）**：`AssistantComposer` 底栏左侧包裹「+ 附加当前对象」按钮与 `AssistantModelControls` 的容器补充 `flex items-center gap-1`，避免 `+` 图标与模型选择器分处两行。
- **快捷指令芯片与上下文标签样式统一**：`AssistantComposer` 上方的上下文标签与快捷指令芯片增加 `border border-border-subtle` 与清晰的内边距，提升亮色主题下的边界层次感。

## 涉及改动文件清单

| 层级 | 文件路径 | 修改要点 |
| --- | --- | --- |
| 主进程 AI | [src/main/ai/service.ts](file:///e:/git-desktop/src/main/ai/service.ts) | 提升轮次上限、增加预算提醒与终轮 `disableTools: true` 强制总结、完善空回复容错与工具友好名称映射 |
| 主进程 AI | [src/main/ai/tool-chat.ts](file:///e:/git-desktop/src/main/ai/tool-chat.ts) | 四大 Provider 的 `AiToolSession.next` 支持 `disableTools` 选项与终轮收敛消息追加 |
| 主进程 AI | [src/main/ai/context-resolver.ts](file:///e:/git-desktop/src/main/ai/context-resolver.ts) | 为全部扩展只读工具补充可读标签映射表，消除下划线标识 |
| 共享与状态 | [src/shared/ai-types.ts](file:///e:/git-desktop/src/shared/ai-types.ts)、[src/renderer/stores/aiAssistantStore.ts](file:///e:/git-desktop/src/renderer/stores/aiAssistantStore.ts)、[src/renderer/stores/appStore.ts](file:///e:/git-desktop/src/renderer/stores/appStore.ts) | 补齐 `attachAndSend` 一步挂载并发送能力、可选 `durationMs` 耗时记录、CI 日志 `L<行号>` 跳转脉冲状态 |
| 侧边栏组件 | [src/renderer/components/ai/AssistantPanel.tsx](file:///e:/git-desktop/src/renderer/components/ai/AssistantPanel.tsx)、[src/renderer/components/ai/AssistantContextAction.tsx](file:///e:/git-desktop/src/renderer/components/ai/AssistantContextAction.tsx) | 重构折叠条（图 11/12）、合并复制与重新生成同行（图 13）、用户消息外置时间+复制+铅笔图标（图 14/15）、封装统一右键菜单项组件与图标规范、修复输入框底栏对齐、支持 `L<行号>` 回跳 CI 日志 |
| 业务视图 | [ChangesView.tsx](file:///e:/git-desktop/src/renderer/components/changes/ChangesView.tsx)、[DiffViewer.tsx](file:///e:/git-desktop/src/renderer/components/diff/DiffViewer.tsx)、[FilesView.tsx](file:///e:/git-desktop/src/renderer/components/files/FilesView.tsx)、[ForgeView.tsx](file:///e:/git-desktop/src/renderer/components/forge/ForgeView.tsx)、[CiView.tsx](file:///e:/git-desktop/src/renderer/components/forge/CiView.tsx)、[HistoryView.tsx](file:///e:/git-desktop/src/renderer/components/history/HistoryView.tsx)、[ReflogView.tsx](file:///e:/git-desktop/src/renderer/components/history/ReflogView.tsx)、[RepoSidebar.tsx](file:///e:/git-desktop/src/renderer/components/layout/RepoSidebar.tsx) | 逐项落实图 2～图 10 的菜单图标、分组位置、工具栏收归、悬浮按钮移除以及 CI 与 PR/Issue 综合 AI 入口合并 |
| 双语词典 | [src/renderer/i18n/zh-CN.ts](file:///e:/git-desktop/src/renderer/i18n/zh-CN.ts)、[src/renderer/i18n/en-US.ts](file:///e:/git-desktop/src/renderer/i18n/en-US.ts) | 同步补全或精简「问 AI」「复制消息」「AI 总结与问答」「用时 ...」等双语键值，确保两份词典键集完全一致 |

## 建议实施顺序与验证要点

1. **第一步：先修主进程工具循环可靠性（P1）**。补齐 `disableTools` 终轮强制总结与扩展工具友好名称映射，彻底解决多轮工具调用被误判空回复终止的问题。
2. **第二步：统一公共入口组件与全站右键菜单（P2、P3、P4、P5）**。改造 `AssistantContextAction` 提供规范化菜单项与工具栏按钮变体，清理所有裸蓝字入口、移除 PR/Issue 列表遮挡按钮与编辑器多余行，将文件视图 AI 入口并入顶部图标栏。
3. **第三步：合并 CI/CD 与 PR/Issue 综合 AI 入口（P6、P7）**。打通「点击即在侧边栏分析/总结 + 原地继续追问 + `L行号` 反向跳转日志」一体化链路，并统一详情页按钮视觉风格。
4. **第四步：精修侧边栏聊天细节（P8、P9、P10）**。落地自定义箭头折叠条、工具图标垂直对齐、回复底部同行图标栏、用户气泡外置时间+复制+编辑图标条。
5. **回归核验**：执行 `pnpm run typecheck` 验证双端 TypeScript 与中英 i18n 键一致性；在 1140×680 最小窗口、亮色/暗色主题与中英双语下逐一复检图 1～图 15 涉及的全部页面，确认无 CSS 变量透明度修饰符、无标题遮挡、无图标错位、无多轮工具调用后提前终止现象。
