# ClearGit 操作安全修复复审记录

本文对照 [git-operations-audit.md](./git-operations-audit.md) 的审查结论，复核当前工作区（基于 `d7c5847` 的 33 个修改文件与 1 个新增文件 [gitActions.ts](../src/renderer/utils/gitActions.ts)）的源码实现。本次为静态代码审查，未执行构建、类型检查或运行沙箱脚本。

整体落地质量较高：文档中列出的“明确要修”和“低成本顺手改”基本都已完成，且未引入“评估后暂不修改”中的过度设计。核查中发现四处需要修正的缺陷或边界问题，以及若干提交前可顺手确认的细节。

## 明确需要修正的问题

### 仓库监听器元数据路径下标错位

在 [watcher.ts](../src/main/git/watcher.ts#L142-L159) 中，`metadata` 数组新增了 `'REVERT_HEAD'`（下标 `6`），导致 `'refs'` 变为下标 `7`、`'logs/refs/stash'` 变为下标 `8`，但下方仍硬编码为：

```ts
const indexPath = paths[1]
const stashLogPath = paths[7]
const stashRefPath = resolve(paths[6], 'stash')
```

**实际影响。** `stashRefPath` 指向了不存在的 `REVERT_HEAD/stash`，而 `stashLogPath` 误指向整个 `.git/refs` 目录。结果是 `refs` 目录事件被归为 stash 仅刷新 `['refs', 'stashes']`，真正的 stash 日志变更反而落入 `else` 分支触发全量刷新。

**建议修改。** 改为按 `metadata` 名称映射（例如 `Map`）读取对应路径，彻底消除下标依赖。另外，`git rev-parse --path-format=absolute` 依赖 Git 2.31 及以上版本；由于下方已经对每条输出执行 `resolve(repoPath, path)`，省略 `--path-format=absolute` 也能兼容更旧版本的 Git。

### 确认框点“确认”后仍会触发 `onCancel`

在 [AppModals.tsx](../src/renderer/components/modals/AppModals.tsx#L141-L149) 中，`ConfirmModal` 执行完 `await confirmDialog.onConfirm(choice)` 后调用 `closeConfirm()`，而 [appStore.ts](../src/renderer/stores/appStore.ts#L1414-L1421) 的 `closeConfirm` 与 `openConfirm` 均无条件触发当前弹窗的 `onCancel?.()`。

**实际影响。** 当前仅 [chooseMainline](../src/renderer/utils/gitActions.ts#L65-L76) 与 [confirmForcePush](../src/renderer/utils/gitActions.ts#L22-L36) 传入了 `onCancel`，碰巧受 `Promise` 只能 resolve 一次的特性兜底才未暴露异常；但只要后续任何调用方在 `onCancel` 中放入状态回滚、提示或清理副作用，用户点击“确认”后也会错误执行 `onCancel`。

**建议修改。** 区分“确认完成后的关闭”与“用户取消/被新弹窗打断”，例如为 `closeConfirm` 增加标记（或提供单独的内部关闭路径），仅在取消或未确认即被替换时触发 `onCancel`。

### 历史视图撤回提交的已推送漏判与交互细节

在 [HistoryView.tsx](../src/renderer/components/history/HistoryView.tsx#L660-L674) 中存在三处细节问题：

- **已推送提醒漏判**：`published` 仅检查 `status.upstream && status.ahead === 0`。当本地领先远端 1 个提交（`ahead === 1`），但用户在提交图中选择 3 个提交之前（早已推送到远端）的节点执行“撤回此提交及后续”时，`ahead === 0` 为 `false`，不会展示 `publishedHistoryHint`。
- **分离 HEAD 下右键菜单无响应**：[右键菜单](../src/renderer/components/history/HistoryView.tsx#L954-L964) 在分离 HEAD 状态下仍显示“撤回此提交”，但 `doUndoCommit` 开头直接 `if (!status?.headOid || status.detached) return`，导致点击后没有任何反馈。建议分离 HEAD 时隐藏或禁用该菜单项。
- **完整哈希显示过长**：`undoCommitRangeDesc` 中的 `{destination}` 传入完整 40 位 `node.parents[0]`，与前文 7 位 `node.shortHash` 不一致；[chooseMainline](../src/renderer/utils/gitActions.ts#L60) 的父提交单选列表也直接拼接了 40 位完整哈希，容易将父提交标题挤至换行。建议统一截断为 7 位短哈希。

### `addToGitignore` 精确路径模式的空串与斜杠边界

在 [service.ts](../src/main/git/service.ts#L2089-L2096) 中：

```ts
const cleanPattern = exactPath
  ? `/${pattern.replace(/[\\*?\[\]#! ]/g, '\\$&')}`
  : pattern.trim()
if (!cleanPattern) return
```

**实际影响。** 当 `exactPath` 为 `true` 且 `pattern` 为空字符串时，`cleanPattern` 会拼出 `"/"`，绕过 `if (!cleanPattern) return` 直接向 `.gitignore` 写入 `/`；若传入自带前导 `/` 的路径则会拼出 `//`。此外，如将来有调用方传入 Windows 反斜杠路径，当前正则会把 `\` 转义为 `\\`（来自 Git status 的路径均为 `/` 暂不受影响）。

**建议修改。** 在拼接前导 `/` 前先判空并去掉可能重复的前导 `/`，确保空路径不会写入规则。

## 顺手确认与补充细节

| 范围 | 当前情况 | 建议 |
| --- | --- | --- |
| 分离 HEAD 撤回策略 | [service.ts](../src/main/git/service.ts#L1776-L1778) 与 [ChangesView.tsx](../src/renderer/components/changes/ChangesView.tsx#L558) 将分离 HEAD 下的全部撤回一并禁止（此前仅禁止分离 HEAD 撤回初始提交） | 确认是否刻意收紧；若保持该策略，[service.ts](../src/main/git/service.ts#L1830-L1838) 后半段针对分离 HEAD 初始提交的 `symRef` 检查可按需精简或保留作防御 |
| 局部补丁验证覆盖 | [verify-engine.ts](../scripts/verify-engine.ts#L609-L643) 已验证未暂存删除的局部丢弃、整块暂存及已暂存删除的取消暂存 | 顺手补充一条“已暂存新增文件按块取消全部暂存后索引不残留空文件”的断言，覆盖 `patch.ts` 的 `create` 反向路径 |
| 冲突删除条件可读性 | [ChangesView.tsx](../src/renderer/components/changes/ChangesView.tsx#L242-L257) 的 `indexCode === 'D' \|\| worktreeCode === 'A' && indexCode === 'U'` 与 ours/theirs 映射正确 | 为 `&&` 子表达式加括号提升可读性 |
| 工作区杂项与行尾 | 当前工作区混入了 [AssistantPanel.tsx](../src/renderer/components/ai/AssistantPanel.tsx#L327-L331)（`ThreadSwitcher` 焦点）、[FilesView.tsx](../src/renderer/components/files/FilesView.tsx#L1-L6) 和 [StorageSettingsPanel.tsx](../src/renderer/components/modals/StorageSettingsPanel.tsx#L20-L26) 的顺手清理，部分文件行尾转为 LF | 提交前按需拆分无关改动并留意换行符一致性 |

## 已核实落地良好的核心修复

以下关键改造经逐行核查未发现逻辑问题，后续调整上述细节时注意保持不变。

| 模块 | 核查要点 |
| --- | --- |
| 局部补丁生成（[patch.ts](../src/main/git/patch.ts#L162-L168)、[service.ts](../src/main/git/service.ts#L1441-L1459)） | 正确提取 `fileMode` 与 `allChangesSelected`，覆盖未暂存删除丢弃/暂存与已暂存增删取消暂存的双向头信息 |
| 强制删除分支确认框（[AppModals.tsx](../src/renderer/components/modals/AppModals.tsx#L146)） | 关闭前校验 `useAppStore.getState().confirmDialog === confirmDialog`，普通删除失败后弹出的强删确认框不再被误关 |
| 全部暂存跳过冲突（[service.ts](../src/main/git/service.ts#L1190-L1211)、[ChangesView.tsx](../src/renderer/components/changes/ChangesView.tsx#L1171)） | 主进程采用 `--pathspec-from-file=- --pathspec-file-nul` 配合 `:(top,literal)` 与 `:(top,literal,exclude)` 精确排除冲突文件，界面仅剩冲突文件时禁用按钮 |
| 撤回限定第一父提交链（[service.ts](../src/main/git/service.ts#L1781-L1806)） | 以 `rev-list --first-parent --count` 与 `rev-parse expectedHead~d` 校验第一父链归属，兼顾正确性与开销 |
| 强推租约与目标绑定（[service.ts](../src/main/git/service.ts#L2340-L2358)、[gitActions.ts](../src/renderer/utils/gitActions.ts#L8-L36)、[aiAssistantStore.ts](../src/renderer/stores/aiAssistantStore.ts#L378-L396)） | 工具栏与 AI 助手统一走 `ForcePushLease` 审阅确认，主进程用 `for-each-ref` 复核上游并显式指定推送目标与租约 |
| 其他高发问题与顺手改进 | 合并提交 `-m` 主线选择、命令面板撤回统一、跳过变基/删远端/推全部标签二次确认、AI 危险步骤分类与正文/标签说明展示、储藏恢复失败刷新、重命名 `--numstat -z` 解析、同名分支与标签消歧、批量丢弃预检前移、标签推送失败单独重试、全局身份 `--unset` 清空、`pruneWorktrees` 入口、GitLab 重试文案区分及单页 100 条截断提示均已合理实现 |
