---
name: renderer-ui-and-window
description: >-
  ClearGit 渲染层 UI、Tailwind v3 样式令牌、Radix 浮层层级、字体回退、双语 i18n、
  最小窗口布局（1140×680）、输入性能隔离，以及 Electron Windows 无边框窗口与材质约束。
  当修改 src/renderer/ 组件/样式/词典、tailwind.config.ts、src/renderer/styles/globals.css、
  或 src/main/index.ts 的窗口边框/材质配置时使用此 Skill。
---

# UI、样式与 Electron Windows 约束

本 Skill 定义修改渲染层界面、样式系统、字体、国际化、性能隔离以及主进程窗口外观配置时必须遵守的项目规范。

## Tailwind v3 与 CSS 变量

语义主题令牌（如 `bg-bg-app`、`bg-accent`、`bg-status-deleted` 等）引用的是原始 CSS 自定义属性（`var(--...)`），**不是** RGB 通道三元组。严禁在 CSS 变量颜色后追加 Tailwind 透明度修饰符（例如 `bg-status-deleted/90`），否则浏览器会直接丢弃整条规则。

## Radix Portal 与堆叠层级

必须在 `src/renderer/styles/globals.css` 中保留 `#root { position: relative; z-index: 0; }` 与 `[data-radix-popper-content-wrapper] { z-index: 70 !important; }`，确保下拉菜单与右键菜单始终浮于毛玻璃图层之上。

## Windows 无边框窗口与材质

Windows 端使用 `frame: false` 搭配 `thickFrame: true`（macOS 端使用 `titleBarStyle: 'hiddenInset'`），并将 Electron 维持在 `>= 39.2.6`（当前为 `44.x`），以保证 Windows 实时缩放窗口时不会出现黑色 swapchain 边框空隙。禁止重新启用搭配 `#00000000` 的 Windows `setBackgroundMaterial('acrylic')`（会导致 DWM 缩放残影），也禁止在 `.island-card` 容器上使用全屏 `backdrop-filter`。

## 字体回退栈

两套等宽字体栈都必须在 `monospace` 之前追加当前 UI 字体栈，防止中文字符回退到 Windows 宋体（SimSun）。

- `--font-code`（`font-code` / `.code-diff-text`）：跟随用户的代码字体与 CJK 回退设置，专用于代码表面（diff、文件编辑器、Markdown 代码块、CI 与命令日志、终端）。
- `--font-mono`（`font-mono`）：固定字体栈，用于哈希、分支名、计数、URL 输入框等 UI 标识符。

## 双语 i18n 键一致性

`src/renderer/i18n/zh-CN.ts` 定义 `TranslationSchema`（schema 唯一来源）。`src/renderer/i18n/en-US.ts` 必须与 `zh-CN.ts` 保持精确的键一致。CI 会通过 `pnpm run typecheck` 校验两份词典（本地执行仍须遵守根 `AGENTS.md` 中的用户授权规则）。

## 最小窗口尺寸（1140×680）

所有工具栏、分栏面板、徽章与表单在 `zh-CN` 与 `en-US` 下都必须借助容器查询（`container-type: inline-size`）、`min-w-0` 和 `truncate` 优雅适配窄宽度。避免在小写文本上同时使用 `leading-none` 与 `overflow-hidden` / `truncate`，以免裁切 `g`、`y`、`p` 等下伸字母。

## 性能隔离

将高频输入控件（提交表单、搜索栏、评论编辑器、行内编辑器）隔离到 `React.memo` 子组件中，避免打字触发虚拟列表（`@tanstack/react-virtual`）或 `DiffViewer` 重渲染。同时为单行 `<input>` 限制最大长度（如 `maxLength={500}`），防止 Chromium/Skia 单行 GPU 纹理溢出。
