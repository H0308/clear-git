---
name: branch-push-controls
description: >-
  ClearGit 分支保护状态、分支选择器交互与强制推送安全约束。
  当修改 BranchProtection.tsx、侧边栏或工具栏分支选择器、工具栏推送/强制推送菜单
  （toolbarItems.moreActions），或 src/main/forge/ 中的分支保护适配逻辑时使用此 Skill。
---

# 分支与推送控制

本 Skill 定义修改分支保护检测、分支切换菜单以及强制推送交互时必须遵守的一致性与安全规范。

## 分支保护

侧边栏与工具栏分支选择器必须通过 `BranchProtection.tsx` 与 forge 适配器共用同一次查询结果。匹配本地分支时须使用完整的 upstream 引用（full upstream ref）。仅在确认受保护时显示锁图标，并在文案中说明远程可能限制直接推送；本地提交能力保持可用。

## 分支选择器

保持标题标签与新建分支入口始终可见，仅在分支列表本身启用纵向滚动。

## 强制推送

保留二次确认步骤，并使用 `--force-with-lease`。工具栏将该操作置于「推送」按钮旁的下拉菜单中，下拉菜单的显示由既有设置项 `toolbarItems.moreActions` 控制。

工具栏与 AI 助手确认强推时均展示本地分支、远端、目标分支和预期远端提交。主进程复核当前分支及其上游，使用显式目标引用与该预期提交建立租约。缺少已审阅的远端提交时禁止强推。
