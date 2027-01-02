---
name: ai-assistant-and-acp
description: >-
  ClearGit AI 助手、多视图上下文引用、流式任务与推理展示、上下文用量压缩，以及本地 ACP Agent 与 MCP 桥接的安全和协作规范。
  当修改 src/main/ai/（含 acp/）、src/renderer/components/ai/、src/renderer/stores/aiAssistantStore.ts、
  src/renderer/utils/aiTask.ts、src/renderer/components/modals/AiSettingsPanel.tsx 或 src/shared/ai-types.ts 时使用此 Skill。
---

# AI 助手与本地 ACP Agent 规范

本 Skill 定义维护 ClearGit AI 助手与本地 ACP Agent 接入时必须遵守的安全边界、上下文处理、任务状态以及生命周期约定。

## 凭据与写操作边界

- 供应商凭据仅保留在主进程，使用 `src/main/ai/secrets.ts` 加密存储，禁止以明文回传或持久化到渲染进程状态。
- 所有 AI 供应商网络请求（OpenAI、OpenAI 兼容、Anthropic、Gemini、Ollama）均通过 `src/main/network/proxy.ts` 提供的 `networkFetch` 发起，以共享应用统一的 Electron 网络栈与代理配置。
- 所有 Git 写操作必须先经由结构化计划提交用户审阅，确认后复用应用既有的 IPC 操作执行，不得绕过既有 Git 安全校验。
- 包含危险步骤（`isDangerousPlanStep`）的 AI 计划必须在生成时刻绑定工作区快照（`workspaceSnapshot`）；执行前与每步推进前校验 `hasWorkspaceUnsavedChanges` 与当前仓库状态快照，若存在未保存草稿、缺少快照或状态漂移则立即中止计划。

## 本地 ACP Agent 与 MCP 桥接

- 本地 ACP Agent 仅接入助手对话，主进程以独立 stdio 子进程运行 Agent。启动时按网络代理设置注入代理环境变量（Agent 自定义环境变量保持更高优先级），诊断日志须脱敏代理凭据。
- ClearGit MCP 工具绑定当前仓库与活跃对话，复用助手的 Git、文件、PR、Issue 与 CI 只读服务。非 HTTP 模式下通过 `src/main/ai/acp/mcp-stdio.cjs?asset` 搭配 `ELECTRON_RUN_AS_NODE=1` 桥接本地回环服务。
- 工具审批必须匹配当前会话的服务名与工具白名单。Git 写入只能通过 `propose_plan` 进入既有计划审阅；文件修改和无法确认为只读的终端请求直接拒绝；明确只读的终端命令经 IPC 逐次审批，禁止长期放行。Agent 自身的文件访问仍受本机账户权限约束。
- 仓库关闭、供应商变更、网络代理保存与应用退出时，必须撤销当前工具访问并回收子进程。
- Codex ACP 预设优先使用 `PATH` 中的本机 Codex，显式 `CODEX_PATH` 优先于自动发现。ACP 模型与思考档位来自 Agent 的会话配置，按仓库和供应商在对话间复用，并在发送前应用到实际会话。
- 删除单条助手对话需要用户确认；主进程只对该对话绑定的 Agent 会话发起删除，并以 Agent 声明的 ACP 删除能力为准。远端同步失败时保留 ClearGit 本地对话以便重试。

## 上下文引用、脱敏与多会话存储

- 业务视图仅传递仓库实体引用，代码选区和日志片段仅随当轮请求发送。主进程负责验证仓库与托管目标（托管平台上下文解析与 CI 日志分析统一经 `ForgeConfig` 与 `repoPath` 路由，沿用多账号规则）、限制取数范围，并统一做长度裁剪与敏感信息脱敏。
- 聊天记录按仓库保存多条会话及其引用元数据；清空全部 AI 对话历史通过存储设置中的独立危险确认入口执行，且主进程在删除前检查助手任务状态。

## 任务状态、推理流与上下文用量

- 主进程通过任务事件报告模型活动、工具调用、推理增量与长时间等待，并在工具调用循环中区分结构化停止原因（如正常结束、长度上限、安全拦截、流提前中断）。等待提示保留正在进行的请求，仅在供应商完成、报错或用户主动停止时结束当轮。
- 渲染层经 `src/renderer/utils/aiTask.ts` 与 `aiAssistantStore.ts` 按动画帧合批流式正文与推理文本，避免高频更新导致界面卡顿。
- 主进程按模型请求报告估算或供应商返回的输入 token 数，最近一次用量随会话保存；ACP 实际上下文窗口来自用量事件，按产生事件的模型归属。缺少请求记录时用已保存的近期消息估算，模型目录提供上限时显示占比；接近已知上限时仅压缩发送给模型的历史与证据，保留原始会话内容。
