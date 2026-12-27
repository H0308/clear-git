# ClearGit 操作命令与安全约束审查

基础 Git 命令大多符合操作目的。本次从界面入口追踪到预加载层、主进程及实际命令，核对了 54 个 Git 接口、6 个仓库接口和 19 个托管平台接口，并检查了 AI 助手复用这些操作的路径（接口数量按 [预加载层](../src/preload/index.ts#L34) 和 [主进程注册表](../src/main/ipc/register.ts#L259) 中去重后的通道统计）。

**审查范围与结论分层。** 本文基于源码静态审查与实际桌面使用场景整理，未执行构建、启动应用或沙箱测试，源码链接指向审查时的行号。按真实触发频率、操作后果和修复成本，审查结论分为三类：明确要修、低成本顺手改、评估后暂不修改。

## 明确要修

### 必现缺陷与功能缺失

#### 已删除文件无法通过“丢弃代码块”恢复（含局部补丁同源缺陷）

[Issue #1](https://github.com/H0308/clear-git/issues/1) 报告于 ClearGit 0.2.1（`2a108db`）、macOS、Git 2.49.0。删除已提交的非空文本文件且保持未暂存，在关闭“忽略空白符”时于差异视图点击“丢弃代码块”，预期从暂存区恢复文件内容且暂存区不变，但实际在 `git apply --check -R` 阶段报错 `No such file or directory`。

**已确认的原因。** [差异视图](../src/renderer/components/diff/DiffViewer.tsx#L193) 允许对已删除文件执行局部丢弃，[差异解析器](../src/main/git/parsers/diff.ts#L131) 也识别了删除状态，但 [主进程重建补丁](../src/main/git/service.ts#L1425) 时未传递变更类型和文件模式，[补丁生成器](../src/main/git/patch.ts#L159) 固定输出普通文件头，丢失了 `deleted file mode` 与 `+++ /dev/null`。可对照 [Git 补丁格式](https://git-scm.com/docs/diff-format) 与 [Git 2.49.0 apply.c](https://github.com/git/git/blob/v2.49.0/apply.c#L3514-L3559)。

[代码块操作](../src/renderer/components/changes/ChangesView.tsx#L972) 与 [选中行操作](../src/renderer/components/changes/ChangesView.tsx#L1003) 共用同一套补丁生成逻辑，受影响场景如下（文件列表中的 [整文件丢弃](../src/main/git/service.ts#L1235) 与 [整文件暂存/取消暂存](../src/main/git/service.ts#L1155) 不经过补丁生成器，不受影响）：

| 文件状态与操作 | 当前问题 | 预期行为 |
| --- | --- | --- |
| 未暂存删除，丢弃代码块或选中行 | 反向预检因工作区文件不存在而失败 | 按所选范围在工作区恢复内容，暂存区不变 |
| 未暂存删除，暂存整个代码块或全部删除行 | `git apply --cached` 可能在索引残留空文件 | 全选删除内容时暂存文件删除；部分选中时索引保留其余内容 |
| 已暂存删除，按代码块或选中行取消暂存 | `git apply -R --cached` 因索引中已无该文件而失败 | 在索引恢复所选内容，工作区仍保持删除状态 |
| 已暂存新增，按代码块或选中行取消全部新增内容 | 索引可能残留已暂存的空文件 | 从索引移除新增文件并保留工作区文件；部分取消时保留其余内容 |

**建议修改。** 重建补丁时保留原始变更类型与文件模式，结合操作方向、选中范围及目标文件是否应存在生成补丁头，区分“删除文件”与“清空文件内容”，并保留现有差异哈希校验与同方向预检。

#### 强制删除未合并分支的确认框会被立刻关闭

在 [分支删除流程](../src/renderer/components/layout/RepoSidebar.tsx#L672) 中，普通删除遇到 `BRANCH_NOT_MERGED` 会在 `onConfirm` 回调里再次调用 `openConfirm` 打开强删确认框。但 [通用确认框](../src/renderer/components/modals/AppModals.tsx#L137) 在 `await confirmDialog.onConfirm()` 之后无条件调用 `closeConfirm()`，直接把新打开的强删确认框关掉，导致界面上无法完成未合并分支的强制删除。

**建议修改。** 关闭确认框前比对当前打开的弹窗引用，仅关闭触发回调的原确认框。

#### 合并提交的拣选与撤销缺少主线父提交选择

[主进程拣选与撤销](../src/main/git/service.ts#L1675) 已在提交父节点数大于 1 时校验并要求传入 `-m <mainline>`，但 [历史页面](../src/renderer/components/history/HistoryView.tsx#L647) 和 AI 助手调用均未提供主线选择入口，导致右键撤销（Revert）或拣选合并提交必然报错。

**建议修改。** 针对多父提交在界面展示各父提交信息供选择，确认后再传入 `-m <序号>`。参见 [git-cherry-pick](https://git-scm.com/docs/git-cherry-pick) 与 [git-revert](https://git-scm.com/docs/git-revert)。

#### 关联工作树的 `.git` 元数据监听失效

[仓库监听器](../src/main/git/watcher.ts#L103) 直接拼接并监听工作树目录下的 `.git/HEAD`、`.git/index` 等路径，但关联工作树（Worktree）根目录下的 `.git` 是指向实际目录的文本文件，导致切换至关联工作树后仓库状态和提交历史不会自动刷新。

**建议修改。** 使用 `git rev-parse --git-path` 解析工作树专属与共享元数据目录后再建立监听。参见 [git-worktree](https://git-scm.com/docs/git-worktree)。

### 高发误操作与安全边界

#### “全部暂存”会把未解决的冲突标为已解决

[变更列表](../src/renderer/components/changes/ChangesView.tsx#L857) 将冲突、未暂存与未跟踪文件合并显示，点击“全部暂存”直接执行 [git add -A](../src/main/git/service.ts#L1189)。即便文件中仍留有冲突标记，Git 也会将其写入索引并视为已解决，[继续工作流检查](../src/main/git/service.ts#L2118) 仅看索引是否存在未合并项，容易将未解冲突带入提交。

**建议修改。** 主进程在执行 `stageAll` 时读取最新状态，仅暂存普通未暂存与未跟踪文件，跳过冲突文件；当变更列表只剩冲突文件时禁用“全部暂存”。AI 助手调用同一接口时复用此限制。参见 [git-add](https://git-scm.com/docs/git-add)。

#### 撤回历史提交可能将当前分支移到合并支线上

[撤回逻辑](../src/main/git/service.ts#L1719) 使用 `git merge-base --is-ancestor <目标> HEAD` 校验可达性后执行 `git reset --soft <目标>^1`。祖先可达性包含合并提交的所有父链，但在 [历史菜单](../src/renderer/components/history/HistoryView.tsx#L656) 中该操作面向“撤回此提交及后续提交”。在包含合并提交的历史图里选中合入支线的提交执行撤回，会把当前分支指针移到支线父节点上。

```text
A ── B ── C ── M    main，HEAD
      ╲       ╱
       D ── E        feature
```

**建议修改。** 将“撤回此提交及后续”严格限定在当前分支的第一父提交链（`--first-parent`）上，并明确展示撤回后的目标落点。保留现有 HEAD 变更校验、浅克隆保护与分离 HEAD 限制；需要跳到任意历史节点时仍使用显式 Reset。

#### 强制推送未在所有入口绑定预期远端状态

[工具栏强推](../src/renderer/components/layout/TopToolbar.tsx#L100) 在存在远程跟踪信息时会传入 `expectedRemoteOid`，但 [AI 助手强推](../src/renderer/stores/aiAssistantStore.ts#L108) 未传入该值，且 [主进程推送逻辑](../src/main/git/service.ts#L2270) 在缺少预期哈希时会回退为裸 `--force-with-lease`。在开启 [自动获取](../src/renderer/App.tsx#L318) 时，后台 Fetch 可能推进本地远程跟踪引用，使隐式租约放行用户尚未审阅的远端提交。

**建议修改。** 强推确认框明确展示本地分支、目标远端、目标分支及预期远程提交哈希；AI 助手强推同样绑定预期远程哈希；存在明确上游时执行显式 `--force-with-lease=refs/heads/<目标分支>:<预期哈希>` 并显式指定推送远端与目标引用。无需额外解析冷门的 `pushRemote` 或自定义 `push.default` 规则。参见 [git-push](https://git-scm.com/docs/git-push)。

#### 命令面板撤回绕过已推送确认与提交说明回填

[命令面板撤回](../src/renderer/components/modals/AppModals.tsx#L1838) 直接调用 `undoCommit`，跳过了 [变更页](../src/renderer/components/changes/ChangesView.tsx#L637) 已实现的“已推送提交二次确认”以及“撤回后将原提交说明回填至草稿框”。

**建议修改。** 统一复用变更页的撤回确认与提交说明回填逻辑。

#### 高风险按钮缺少确认与 AI 审阅边界补齐

| 位置 | 当前问题 | 建议修改 |
| --- | --- | --- |
| [跳过变基提交](../src/renderer/components/changes/ChangesView.tsx#L1101) | 按钮紧邻“继续变基”，点击后直接执行 `rebase --skip`，易误丢当前提交及手工冲突修改 | 补二次确认，说明将跳过当前提交并丢弃对应改动 |
| [删除远端](../src/renderer/components/modals/AppModals.tsx#L1444) | 点击即执行 `remote remove`，缺少确认 | 补二次确认，展示远端名称与地址，说明仅移除本地配置 |
| [推送全部标签](../src/renderer/components/layout/RepoSidebar.tsx#L720) | 直接执行 `push <远端> --tags`，容易误将本地临时标签全部推至远端 | 补二次确认，标明目标远端及推送全部标签的范围 |
| [AI 危险步骤分类](../src/shared/ai-types.ts#L271) | `rebase --skip` 与各类 `*-abort` 未纳入危险步骤分类 | 将上述可能丢弃手工修改的步骤纳入危险步骤标记 |
| [AI 计划审阅卡片](../src/renderer/components/ai/AssistantPanel.tsx#L51) | 提交仅显示摘要，附注标签仅显示名称与目标，未展示实际写入的正文与标签说明 | 在审阅卡片中完整展示提交正文与附注标签说明 |

### 日常体验与结果准确性

| 范围 | 当前问题 | 建议修改 |
| --- | --- | --- |
| [储藏恢复失败](../src/renderer/components/history/StashView.tsx#L50) | `stash apply`、`stash pop` 产生冲突返回非零退出码时，界面仅在成功分支刷新状态，导致工作区冲突未同步展示 | 在 [储藏详情](../src/renderer/components/history/StashView.tsx#L50) 与 [侧栏储藏操作](../src/renderer/components/layout/RepoSidebar.tsx#L754) 的失败分支同样刷新工作区与储藏状态 |
| [重命名文件统计](../src/main/git/service.ts#L785) | 提交详情与 [储藏详情](../src/main/git/service.ts#L920) 用普通 `--numstat` 配对 `--name-status -z`，重命名路径格式不一致导致匹配失败并显示 `+0 -0` | 统一使用 `--numstat -z` 解析双路径记录，正确匹配重命名与复制文件行数。参见 [git-diff](https://git-scm.com/docs/git-diff) |
| [忽略此文件](../src/main/git/service.ts#L2029) | 根目录精确文件直接写入文件名会匹配所有子目录同名文件，特殊字符也可能被解析为通配语法 | 区分精确路径与扩展名通配规则，精确路径使用前导 `/` 锚定仓库根目录并转义特殊字符。参见 [gitignore](https://git-scm.com/docs/gitignore) |

## 低成本顺手改

以下问题触发概率较低或仅涉及文案与小交互，改动量小，可在修改对应模块时顺手完成，不必单独排高优先级。

| 范围 | 当前问题 | 建议修改 |
| --- | --- | --- |
| [同名分支与标签](../src/renderer/components/layout/RepoSidebar.tsx#L1010) | 分支与标签同名时，标签菜单传短名给 [检出逻辑](../src/main/git/service.ts#L1562) 会优先命中本地分支，分支菜单合并/变基传短名可能命中标签 | 标签检出直接传已获取的 `tag.targetHash` 并分离 HEAD；分支合并、变基传完整引用 `fullName` |
| [批量丢弃校验顺序](../src/main/git/service.ts#L1225) | 批量丢弃先执行已跟踪文件的 `git restore`，再校验未跟踪文件状态，后者失败时前者已写入 | 将未跟踪文件的状态预检移至 `git restore` 之前执行 |
| [局部文案准确性](../src/renderer/i18n/zh-CN.ts#L322) | `reset --mixed` 提示承诺“不会丢失代码”（实际会重置索引）；`branch -d` 提示容易让人误以为必检当前分支；[基于储藏建分支](../src/renderer/i18n/zh-CN.ts#L263) 未说明成功后会删除该储藏；[删除远端标签确认](../src/renderer/components/layout/RepoSidebar.tsx#L741) 未显示目标远端名 | 修正对应 `i18n` 文案并在确认框补充目标远端名 |
| [修改/删除冲突选项](../src/main/git/service.ts#L2049) | 选择不存在的一侧会执行 `rm -f`，界面仅标明版本归属 | 对会删除文件的一侧明确标注“删除此文件” |
| [修改上次提交](../src/renderer/components/changes/ChangesView.tsx#L541)与[变基](../src/renderer/components/layout/RepoSidebar.tsx#L918) | 可能改写已推送历史时无提示 | 在已知存在上游且 `ahead === 0`（或涉及已推送提交）时给轻量提醒 |
| [创建并推送标签重试](../src/renderer/components/modals/AppModals.tsx#L494) | 本地标签已创建但推送失败时，再次点击确认会重复创建同名标签并报错 | 反馈本地已创建，重试时仅执行未完成的推送 |
| [全局 Git 身份清空](../src/main/git/service.ts#L2357) | 仅写入非空姓名和邮箱，清空字段保存后旧值仍在 | 字段置空保存时执行 `--unset` 清除对应配置 |
| [清理失效工作树](../src/main/git/service.ts#L2220) | 已实现 `pruneWorktrees` 并注册 IPC，但无渲染层入口 | 在工作树管理区补充入口，或移除未使用的死代码 |
| [GitLab CI 重新运行](../src/main/forge/providers/gitlab.ts#L721) | [界面](../src/renderer/components/forge/CiView.tsx#L458) 按分支新建流水线，而非重试原流水线失败任务 | 按需区分“重试失败任务”与“按当前分支新建流水线” |
| 托管平台单页截断提示 | [GitHub PR 详情](../src/main/forge/providers/github.ts#L492)、[GitHub CI](../src/main/forge/providers/github.ts#L734)、[GitLab 评论](../src/main/forge/providers/gitlab.ts#L409) 及 [GitLab CI](../src/main/forge/providers/gitlab.ts#L672) 仅取单页 100 条 | 达到 100 条上限时显示轻量截断提示，无需强行全量翻页 |

## 评估后暂不修改

以下静态审查条目在实际桌面客户端使用中触发概率极低、属于合理取舍或改造成本远高于收益，明确保持现状，避免过度设计。

| 审查条目 | 暂不修改的理由 |
| --- | --- |
| 储藏序号变化竞态校验与清空集合复核 | 依赖用户在打开确认框的数秒内切到外部终端新增储藏再回来点确认，现实极少发生；引入整套哈希复核与重试流程收益过低 |
| 丢弃未跟踪符号链接改走回收站、单文件丢弃快照校验、三段式部分失败报告 | 对符号链接直接 `unlinkSync` 能避免 Windows/Electron 回收站误伤链接目标，是更稳妥的设计；单文件确认期间外部改写属极低概率竞态；无需复杂的部分失败报告弹窗 |
| 硬重置前 HEAD/工作区快照复核与未跟踪文件覆盖说明 | `reset --hard` 已有明确红色高危确认，再做二次快照比对属过度防御；把罕见的未跟踪文件同名覆盖写进弹窗只会稀释主警告 |
| “提交并推送”两次入队被插队的竞态 | 单人桌面端提交期间表单按钮已锁定，数百毫秒内被其他写队列操作插队切分支属纯理论假设 |
| 远端独立 Push URL、删除远程分支租约、多远端无 `origin` 首次推送交互、自动 Fetch 的 `pruneTags` 说明、同名本地分支跟踪同远端异名分支 | 均面向极少数自定义 Git 配置，强行做成界面选项或科普文案会增加绝大多数用户的理解负担 |
| AI 审阅卡片展开 `fetch`、`reset`、`checkout` 的底层参数差异 | 审阅卡片用于快速确认操作意图，展开 `--all --prune` 或空仓库回退命令反而降低可读性 |
| 常规性能上限与极端边界（默认 400 条提交、搜索 3000 条、Reflog 180 条、文件历史 200 条、扫描 50 仓库、500 字符摘要、奇葩特殊字符文件名 `log --follow`、空仓库读取非零退出码、`git init` 重初始化、超时后死等子进程退出） | 数量上限属于防止桌面端卡顿的合理保护；空仓库允许非零退出码是刻意兼容；超时后阻塞队列死等僵死进程反而会导致该仓库彻底锁死 |

## 建议保留的现有约束

以下设计与当前操作目的相符，落实上述修改时应避免削弱已有保护。

| 范围 | 已有行为 |
| --- | --- |
| [命令执行](../src/main/git/executor.ts#L202) 与 [写队列](../src/main/git/scheduler.ts#L53) | 使用参数数组启动 Git，只读命令带 `--no-optional-locks`，同一仓库路径的写操作串行执行 |
| [仓库克隆](../src/main/git/service.ts#L1893) | 校验目标目录范围，托管平台克隆使用限定在目标 HTTPS 地址的临时凭据 |
| [文件暂存与取消暂存](../src/main/git/service.ts#L1155) | 按字面路径传参，区分首次提交前和已有 HEAD 的仓库，重命名取消暂存时包含新旧路径 |
| [局部操作](../src/main/git/service.ts#L1347) | 复核差异哈希，先执行 `apply --check`，方向与实际应用一致；忽略空白时禁用局部操作 |
| [工作流保护](../src/main/git/service.ts#L1199) | 合并、变基、拣选或撤销进行中禁止全部取消暂存；继续流程前检查未解决冲突 |
| [撤回初始提交](../src/main/git/service.ts#L1758) | 校验 HEAD、浅克隆与分离状态，删除分支引用时传入预期原值 |
| [拉取更新](../src/main/git/service.ts#L2259) | 使用 `git pull`，遵循用户已配置的合并、变基或快进策略 |
| [受保护分支](../src/renderer/components/layout/TopToolbar.tsx#L220) | 根据完整上游引用显示保护提示，保留本地提交能力 |
| [检出 PR](../src/main/git/service.ts#L2375) | 默认检查已有本地分支能否快进，分叉时提示另建分支，保留本地独有提交 |
| [工作树移除](../src/renderer/components/layout/RepoSidebar.tsx#L809) | 排除主工作树，默认不使用 `--force`，由 Git 检查工作树是否干净 |
| [文件编辑](../src/main/fs/service.ts#L276) | 写入前检查仓库路径边界、Git 内部目录和文件修改时间，避免静默覆盖外部改动 |
