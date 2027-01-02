---
name: renderer-ui-and-window
description: >-
  ClearGit 渲染层 UI、Tailwind v3 样式令牌、动效与防文字偏移、Radix 浮层层级、字体回退、双语 i18n、
  最小窗口布局（1140×680）、输入性能隔离，以及 Electron Windows 无边框窗口与材质约束。
  当修改 src/renderer/ 组件/样式/动效/词典、tailwind.config.ts、src/renderer/styles/globals.css、
  或 src/main/index.ts、src/main/window/ 的窗口边框/材质/亮度采样配置时使用此 Skill。
---

# UI、样式与 Electron Windows 约束

本 Skill 定义修改渲染层界面、样式系统、字体、国际化、性能隔离以及主进程窗口外观配置时必须遵守的项目规范。

## Tailwind v3 与 CSS 变量

语义主题令牌（如 `bg-bg-app`、`bg-accent`、`bg-status-deleted` 等）引用的是原始 CSS 自定义属性（`var(--...)`），**不是** RGB 通道三元组。严禁在 CSS 变量颜色后追加 Tailwind 透明度修饰符（例如 `bg-status-deleted/90`），否则浏览器会直接丢弃整条规则。

背景类名必须严格限定在 `tailwind.config.ts` 已定义的令牌内：`bg-bg-app`、`bg-bg-rail`、`bg-bg-sidebar`、`bg-bg-surface`、`bg-bg-elevated`、`bg-bg-hover`、`bg-bg-active`、`bg-bg-selected`。**严禁臆造未定义的类名**（例如不存在 `bg-bg-input`——写错会导致控件退回透明或浏览器默认白色底，在暗色主题和液态玻璃下失效）。

表单输入控件（`<input>` / `<textarea>`）须与项目既有设置页保持一致：单行 `<input>` 统一使用 `h-8 rounded-lg border border-border-default bg-bg-app`（卡片外可用 `bg-bg-surface`）、`px-2.5 text-xs text-fg-primary placeholder:text-fg-subtle focus:border-accent focus:outline-none`；多行 `<textarea>` 必须显式添加 `resize-none` 隐藏浏览器原生右下角拖拽手柄，并统一使用 `py-1.5 leading-relaxed` 与合适的固定行数（常规 3–4 行，配置/主机列表等技术字段附带 `font-mono` 与 `spellCheck={false}`）。表单与工具栏中的操作按钮（含清空、清除、测试、编辑、删除等次级动作）须统一复用 `src/renderer/components/ui/primitives.tsx` 的 `Button` 原语并与同行输入框等高，禁止使用风格割裂的裸下划线文本链接替代按钮。

主题预设与自定义配色由 `src/shared/themes.ts` 与 `src/renderer/utils/appearance.ts` 统一解析并写入根元素变量。新增语义颜色令牌时，须同时覆盖亮暗两套主题并在 `globals.css` 与 `themes.ts` 中保持一致。

原生输入框和文本域的默认键盘焦点轮廓使用 `--accent`。由组件绘制焦点边框时，复用 `focus:border-accent` 或 `focus-within:border-accent`。

## Radix Portal 与堆叠层级

必须在 `src/renderer/styles/globals.css` 中保留 `#root { position: relative; z-index: 0; }` 与 `[data-radix-popper-content-wrapper] { z-index: 70 !important; }`，确保下拉菜单与右键菜单始终浮于毛玻璃图层之上。

虚拟列表和自定义坐标右键菜单统一复用 `FixedContextMenu`（`src/renderer/components/ui/FixedContextMenu.tsx`），通过 Portal 渲染并在绘制前按未缩放尺寸钳制在视口内，避免在各视图中重复硬编码边界偏移。

## 无边框窗口、缩放与材质

Windows 端使用 `frame: false` 搭配 `thickFrame: true`，并将 Electron 维持在 `>= 39.2.6`（当前为 `44.x`），以保证 Windows 实时缩放窗口时不会出现黑色 swapchain 边框空隙。禁止重新启用搭配 `#00000000` 的 Windows `setBackgroundMaterial('acrylic')`（会导致 DWM 缩放残影），也禁止在 `.island-card` 容器上使用全屏 `backdrop-filter`。

macOS 端使用 `titleBarStyle: 'hiddenInset'`，`src/main/index.ts` 按 `zoomFactor` 在 `44px` 工具栏内动态计算 `trafficLightPosition` / `setWindowButtonPosition` 使窗口按钮垂直居中；`TopToolbar` 须同步全屏状态（`windowIsFullScreen` / `onWindowFullScreenChange`），非全屏时按 `Math.ceil(82 / zoomFactor)` 补偿左侧内边距，退出全屏后重新定位窗口按钮。

未打包开发版（`IS_DEV_INSTANCE = !app.isPackaged`）须保持专用图标（`resources/icon-dev.png`）、标题（`ClearGit (Dev)`）、`AppUserModelId` 与独立数据目录，避免覆盖或混淆正式版窗口与设置。

### 三种材质模式兼容约束（无磨砂 / 普通磨砂 / 液态玻璃）

新增或调整任何浮层、弹窗、抽屉、卡片或表单控件样式时，必须同时兼顾三种材质模式与亮/暗两套主题，不得只顾其中一种：

- **无磨砂正常模式（无 `data-glass`）**：外层浮层与内层卡片、输入框本身必须具备完整且层次清晰的语义实色背景（如浮层 `bg-bg-elevated`、区块卡片 `bg-bg-sidebar`、输入控件 `bg-bg-app`）和边框，不得依赖透明底色假设。
- **普通磨砂（`html[data-glass]`）**：浮层容器通过共享入口类（`ui-dialog-anim`、`ui-popover-anim`、`ui-context-anim`、`ui-tooltip-anim`、`ui-toast-anim`、`ui-drawer-anim`、`assistant-float-surface`）统一获取 `--glass-surface-tint` 半透底色与 `backdrop-filter`。对话框内层大面积布局分区使用 `glass-pane-clear`（全透明）或 `glass-pane-tint`（轻度着色），避免多层不透明底色盖住磨砂效果；需要遮挡下方滚动内容的元素（如粘性槽位、时间轴圆点）显式使用 `.surface-solid-app` 或 `.surface-solid-elevated`。
- **液态玻璃（`html[data-glass='liquid']`）**：液态玻璃是普通磨砂 100% 之后的独立档位，开启 SVG 位移折射滤镜与反光高光（系统要求降低透明度或提高对比度时自动退回实色背景）。`globals.css` 通过选择器对浮层（`.ui-dialog-anim` / `.ui-popover-anim` / `.ui-context-anim`）内带有 `.bg-bg-app`、`.bg-bg-sidebar`、`.bg-bg-surface`、`.bg-bg-elevated` 四个标准类的子元素自动混入半透明玻璃底色，并在交互控件（`button`、`input`、`textarea`、`select`、`a`）`:hover` / `:focus-visible` 时提升不透明度。因此浮层内的按钮、输入框、文本域、卡片与提示框**必须**使用这四个标准语义背景类之一，严禁使用硬编码颜色、内联 `backgroundColor`（色块选择器预览等数据驱动颜色除外）或未命中规则的自定义背景类，否则会在液态玻璃下出现突兀的实心块或原生白底。

对话框、弹出面板和上下文菜单保留 `ui-dialog-anim`、`ui-popover-anim` 或 `ui-context-anim` 作为浮层入口，内层常规控件继续使用语义背景色，半透底色由 `globals.css` 统一处理。

### 玻璃弹出层自适应对比度

普通磨砂与液态玻璃开启且系统未要求降低透明度或提高对比度时，`GlassAdaptiveContrast` 会请求主进程 `src/main/window/backdrop-luma.ts` 对浮层后方区域进行低分辨率采样；主进程仅回传感知亮度网格（`0..255`），原始截屏像素不得离开主进程。

- 首次挂载采样使用 `data-glass-sampling='1'`，已打开浮层的背景变化重采样使用 `data-glass-sampling='resample'`（后者不得设置 `animation: none`，以免重置并重放弹层入场动画）。
- `data-theme` 切换时须立即移除过期的 `data-glass-tone`，再经 `waitForActiveThemeTransition()` 等待 View Transition 结束后重采；非主题引起的背景令牌变化按 `100ms` 防抖重采。
- `data-glass-tone` 触发反色前景后，内部实色表面（`.surface-solid-app`、`.surface-solid-elevated` 等及普通磨砂下浅/暗反色输入框）须在 `globals.css` 中同步重置 `--fg-*` 与 `text-shadow: none`。

## 动画与防文字偏移约束

Windows 端在系统非整数缩放（如 125%、150%）或应用内缩放下，Chromium（Skia）对独立 GPU 合成层与主文档层的文本/SVG 光栅化对齐方式不同。新增或调整任何动画时，必须遵守以下约束以避免文字与图标出现 0.5–1px 偏移或发虚跳动：

- **禁止对含文本与小图标的浮层/菜单使用 `scale` 缩放动画**：`scale(0.96) → none` 在动画结束切回 1:1 重光栅化时会导致文字与图标明显跳动。下拉面板（`.ui-popover-anim`）、右键菜单（`.ui-context-anim`）与悬停提示（`.ui-tooltip-anim`）统一使用 `uiFloatIn`（仅 `opacity` 与整数像素短距离 `translateY`），对话框使用 `uiDialogIn` / `uiDialogOut`。
- **侧边栏与底部抽屉仅用外层尺寸裁切展开收起**：左右侧边栏（`RepoSidebar`、AI 助手侧边栏）和底部日志/终端抽屉使用外层 `width` / `height` 过渡（`.ui-assistant-shell`、`.ui-drawer-shell`）配合 `overflow-x-clip` / `overflow-y-clip`，**禁止在内层内容容器上叠加 `transform` 或 `opacity` 过渡**，让正文、分支列表与代码块全程留在主文档层，避免临时提层与撤层引起的文字偏移。过渡期间锁定内层固定像素尺寸防止文本挤压换行，拖拽调宽/调高时禁用过渡，首次挂载展开须在 `useLayoutEffect` 强制回流（读取 `offsetWidth`/`offsetHeight`）后再于下一帧切换展开态以确保每次都稳定触发。
- **高频主工作区视图切换不加整屏入场动画**：变更、历史、文件、PR、Issue、CI 等主视图切换直接渲染，禁止对 Diff、提交图、文件树等大面积高密度文本区域套用 `transform` / `opacity` 入场动画。
- **深浅主题切换使用 View Transitions API**：主题切换在 `src/renderer/utils/appearance.ts` 中通过 `document.startViewTransition` 配合 `globals.css` 中的 `::view-transition-old(root)` / `::view-transition-new(root)` 完成整窗快照交叉淡入淡出，禁止使用通配符 CSS 颜色过渡造成大视图掉帧与变色不同步。依赖解析后 `'dark' | 'light'` 值的组件（如 `IntegratedTerminal`、`OnboardingModal`、`SettingsModal`）必须使用 `useResolvedTheme`（`src/renderer/hooks/useResolvedTheme.ts`）而非直接调用 `resolveTheme`，确保 `mode === 'system'` 时随系统配色变化同步更新；依赖主进程截屏或 DOM 重采样的异步逻辑须经 `waitForActiveThemeTransition()` 等待过渡完成。
- **统一适配 `prefers-reduced-motion: reduce`**：新增任何 CSS 动画、过渡或 JS 延迟卸载逻辑，都必须在 `globals.css` 及对应组件中同步提供减弱动态效果降级，且复用既有曲线令牌（`--ease-out`、`--ease-drawer`），严禁使用 `transition: all`。

## 悬停提示

- 普通截断文本由 `GlobalTooltip` 自动补全。需要在截断时显示不同的完整内容（例如面包屑文件名对应的完整路径）时，在截断元素上使用 `data-tooltip-truncated`。
- 可点击列表行如果有显式 `title`，使用 `data-tooltip-kind="content"`，让行内提示使用内容延迟。行内图标操作按钮可以保留独立的控件提示。
- 按钮带角标或计数时，可在响应式文字标签上添加 `data-tooltip-label`。按钮可用且标签完整可见时，抑制重复提示。输入控件默认抑制提示，只有控件自身同时声明 `title`、`data-tooltip-kind` 且没有 `placeholder` 时才允许显示。

## 字体回退栈

两套等宽字体栈都必须在 `monospace` 之前追加当前 UI 字体栈，防止中文字符回退到 Windows 宋体（SimSun）。

- `--font-code`（`font-code` / `.code-diff-text`）：跟随用户的代码字体与 CJK 回退设置，专用于代码表面（diff、文件编辑器、Markdown 代码块、CI 与命令日志、终端）。
- `--font-mono`（`font-mono`）：固定字体栈，用于哈希、分支名、计数、URL 输入框等 UI 标识符。

## 双语 i18n 键一致性

`src/renderer/i18n/zh-CN.ts` 定义 `TranslationSchema`（schema 唯一来源）。`src/renderer/i18n/en-US.ts` 必须与 `zh-CN.ts` 保持精确的键一致。CI 会通过 `pnpm run typecheck` 校验两份词典（本地执行仍须遵守根 `AGENTS.md` 中的用户授权规则）。

渲染层展示 IPC 返回的 `res.error` 时，应按当前 `locale` 读取 `titleZh` / `titleEn`（需要补充说明时配 `hintZh` / `hintEn`），仅在 `code === 'UNKNOWN'` 或缺少本地化标题时回退到 `rawMessage`，避免直接展示硬编码英文提示或 `summary`。

## 图标与文字的视觉对齐

- 按钮、徽章等单行控件中的图标与标签使用同一行容器垂直居中，图标固定尺寸且不随文字收缩。
- 列表条目、卡片标题和提示文案中的前置图标与对应文字的首行垂直居中：外层 flex 容器必须显式使用 `items-start`，图标槽使用 `flex h-[1lh] shrink-0 items-center` 随行高变化。文字换行、追加说明或计数时，图标仍跟随首行，避免使用固定的顶部外边距凑齐位置。
- `1lh` 取的是图标槽自身计算后的 `line-height`，而非兄弟文字节点。字号与行高应声明在共同父容器上且不在首行覆盖，或由图标槽显式声明与首行完全一致的 `text-*` 与 `leading-*`；同时图标尺寸不应大于首行行高，避免超出槽位上下边缘。
- 检查中英文文案、应用缩放和窄窗换行下的对齐。同一组条目使用一致的图标尺寸和间距。

## 最小窗口尺寸（1140×680）

所有工具栏、分栏面板、徽章与表单在 `zh-CN` 与 `en-US` 下都必须借助容器查询（`container-type: inline-size`）、`min-w-0` 和 `truncate` 优雅适配窄宽度。避免在小写文本上同时使用 `leading-none` 与 `overflow-hidden` / `truncate`，以免裁切 `g`、`y`、`p` 等下伸字母。

可关闭的 Radix 对话框在标题栏右侧复用 `DialogCloseButton`，由现有的 `onOpenChange` 处理关闭。如果当前操作禁止关闭，关闭按钮与取消按钮应一起禁用。允许后台运行的操作关闭窗口后可以继续执行。

同时使用 `ui-overlay-anim` 和 `ui-dialog-anim` 时，`Dialog.Overlay` 和 `Dialog.Content` 应直接放在 `Dialog.Portal` 内。关闭时保留 `Dialog.Root`，让 Radix 根据 `data-state` 播完退出动画再卸载。

### 工具栏与表单的防遮挡、防溢出与防截断

- **新增元素必须重算整行空间预算**：往既有工具栏或卡片标题行新增按钮、筛选器、下拉胶囊或徽章时，必须同时核对同行的固定宽度项、最小宽度子项（如带 `min-w-*` 的内联搜索框）与既有容器查询断点，禁止只追加控件却沿用旧断点，导致窄宽下折叠未及时触发。
- **防范弹性区反向溢出遮挡**：右侧操作区同时使用 `flex-1 min-w-0 justify-end` 与带最小宽度的子项时，一旦剩余宽度不足，内容会向左溢出并直接遮挡左侧筛选器或标签。应在操作槽位自身建立**命名容器查询**（`container-type: inline-size; container-name: ...`）配合 `overflow-hidden`（弹出面板经 Portal 渲染），按该槽位实际剩余宽度触发折叠；注意为嵌套容器显式命名，避免未命名的外层 `@container` 规则误匹配内层窄容器。
- **退化顺序：先折叠交互态，再隐藏信息**：空间不足时，优先让本身具备无损折叠态的控件退化（例如内联搜索框收起为图标按钮 + 浮层输入框），在确认折叠态可释放足够空间的前提下，再考虑收窄或隐藏次要只读信息，不要在可折叠控件生效前就过早隐藏状态标识。
- **输入框 `placeholder` 防截断**：在多列网格（如 `sm:grid-cols-2`）、紧凑弹窗或同行附带操作按钮的输入框中，`placeholder` 必须按 `zh-CN` 与 `en-US` 双语下该控件的最窄实际宽度保持简短，仅放简明示例；较长的规则说明应放在输入框下方的辅助提示文案中，避免占位内容被截断。

### 工作区宽度分配

- 新增或扩大工具栏、侧栏、分栏时，先确定主内容的可用宽度、空间不足时的布局，以及必须可见的操作。工作区页面复用 `src/renderer/App.tsx` 的宽度分配。页面内部按实际容器宽度选择布局，避免仅靠窗口宽度判断分栏是否放得下。
- 空间不足时，导航栏优先收窄，次要工具栏操作收进菜单，给编辑器、Diff、详情和日志正文留出空间。如果仍无法并排，Diff 切为统一视图，列表和详情切为单栏导航，AI 助手可改用可关闭的抽屉。窄窗下的显示方式不得覆盖用户保存的栏宽和视图偏好。
- 可滚动内容应在自己的区域滚动。长路径、分支名、代码和日志可在内容区换行、截断或横向滚动，标题栏、状态图标和主要操作必须留在各自容器内。检查弹性子元素的 `min-w-0` 与 `min-h-0` 是否允许正确收缩。

### 窄窗回归检查

- 变更布局时，以 1140×680 为基准覆盖默认缩放和应用内放大、双侧栏与 AI 助手同时展开、`zh-CN` 和 `en-US` 长文案，以及从窄窗拉宽后的恢复。改动共享工作区时，检查工作区变更、提交历史、项目文件、Reflog、PR、Issue 和 CI/CD。
- 自动化回归用元素尺寸、可见性和操作结果判定。至少验证 Diff 正文达到该布局要求的可用宽度或已切换为统一视图，助手的关闭和发送按钮可见且在面板内，CI/CD 运行及排队提示没有越过日志内容区。失败时记录页面、窗口尺寸、缩放和布局状态，并附截图。本地构建、启动和测试仍须遵守根 `AGENTS.md` 的授权规则。

## 共享交互与设置索引约定

- 双仓库导航布局：仓库导航同时支持左侧 `RepoRail` 与顶部 `RepoTabs` 两种形态，数据源、下拉菜单项与右键菜单项统一复用 `src/renderer/components/layout/repoNavShared.tsx`，修改仓库导航交互时须确保两种模式一致。
- 设置项搜索同步：在设置弹窗中新增、重命名或移动设置项时，须在对应控件上标注 `data-setting` 锚点，并同步更新 `src/renderer/components/modals/SettingsSearch.tsx` 中的搜索条目，保证设置搜索与定位跳转可用。

## 性能隔离与视图保活

将高频输入控件（提交表单、搜索栏、评论编辑器、行内编辑器）隔离到 `React.memo` 子组件中，避免打字触发虚拟列表（`@tanstack/react-virtual`）或 `DiffViewer` 重渲染。同时为单行 `<input>` 限制最大长度（如 `maxLength={500}`），防止 Chromium/Skia 单行 GPU 纹理溢出。

项目文件的文本编辑区使用 CodeMirror 6 管理文档、可见行、行号和换行。语法和搜索装饰按可见区域生成。`FilesView` 用 CodeMirror 的不可变 `Text` 保存各标签的草稿，只将行数和未保存状态交给 React 状态。保存、复制和文件预览在读取全文时再转为字符串，磁盘写入继续走已有 IPC 和修改时间校验。

文件视图以及 PR、Issue、CI 页面（`src/renderer/components/forge/forgeViewCache.ts`）通过内存快照保留视图切换状态与筛选条件。切换仓库或文件时须过滤过期异步请求并延迟显示加载提示，避免界面闪烁和跨仓库数据串台。
