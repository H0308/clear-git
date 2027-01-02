**English** | [简体中文](#简体中文)

## English

ClearGit **v0.4.2** is a maintenance release that fixes theme-switching display issues in popups and several workspace surfaces, resolves a PTY input race condition in the engine verification script, and updates internal contributor documentation.

### Theme Switching and Glass Contrast Fixes

- Fixed `Settings`, `Onboarding`, and the `Integrated Terminal` not updating promptly when the OS color scheme changes while **Theme** is set to **System** by subscribing to `prefers-color-scheme` changes via `useResolvedTheme`.
- Improved adaptive contrast sampling for frosted and liquid glass popups during theme and backdrop color changes:
  - Immediately clears stale contrast tone on theme switches and waits for the active View Transition animation to finish before re-sampling backdrop luminance.
  - Debounces re-sampling when backdrop CSS color variables change, and uses a dedicated `resample` state so already-open popups do not replay their entrance animation.
  - Re-tracks popups that were already open when glass mode is turned on, and clears stale tone attributes on opaque popup surfaces.

### Developer Tooling and Maintenance

- Fixed a race condition in `scripts/verify-engine.ts` where writing `git --version` immediately after spawning the interactive shell could race with zsh/ZLE tty setup on macOS: the script now waits for shell output to settle before writing, splits startup (5s) and command output (10s) timeouts, and prints the full PTY buffer as JSON on failure.
- Synchronized `AGENTS.md` and local skill documentation with the latest architecture and implementation constraints.

### Download and upgrade

Windows users with an installed copy can update from **Settings → About & Updates**. For a fresh install or manual upgrade, choose the matching file under **Assets**.

| Platform | Package |
| --- | --- |
| Windows x64 | `ClearGit-Setup-0.4.2-win-x64.exe` or `ClearGit-Portable-0.4.2-win-x64.exe` |
| macOS Apple Silicon | `ClearGit-0.4.2-mac-arm64.dmg` |
| macOS Intel | `ClearGit-0.4.2-mac-x64.dmg` |
| Linux x64 | `ClearGit-0.4.2-linux-x86_64.AppImage` or `ClearGit-0.4.2-linux-amd64.deb` |

See the [changes since v0.4.1](https://github.com/H0308/clear-git/compare/v0.4.1...v0.4.2).

---

## 简体中文

[返回 English](#english)

ClearGit **v0.4.2** 为维护版本，修复了弹出层与部分窗口在切换深浅模式时的显示异常、引擎验证脚本中的终端输入竞态问题，并同步了仓库内部工程文档。

### 深浅模式切换与玻璃对比度修复

- 新增 `useResolvedTheme` 钩子以监听系统 `prefers-color-scheme` 变化，修复 **偏好设置**、**新手引导** 与 **集成终端** 在「跟随系统」外观模式下未即时同步深浅色切换的问题。
- 优化磨砂与液态玻璃弹出层在切换主题或背景配色时的自适应对比度采样：
  - 切换主题时立即清除过期的对比度极性标记，并等待 View Transition 过渡动画完成后再重新采样背景亮度。
  - 背景配色变量变化时通过防抖重新采样，并使用独立的 `resample` 状态避免已打开的弹出层重播入场动画。
  - 开启弹层磨砂时补充追踪已打开的弹出层，并对不透明弹出层清除过期的极性标记。

### 验证脚本与内部维护

- 修复 `scripts/verify-engine.ts` 中启动交互式 Shell 后立即写入 `git --version` 可能与 macOS zsh/ZLE tty 初始化竞争的问题：写入前先等待终端输出静默稳定，拆分启动等待（5 秒）与命令输出等待（10 秒）超时，并在断言失败时以 JSON 格式输出完整 PTY 内容以便排查。
- 同步 `AGENTS.md` 与本地 Skill 文档至最新架构与实现约束。

### 下载与升级

Windows 安装版用户可在「设置 → 关于与更新」中升级。首次安装或手动升级请在 **Assets** 中选择对应的安装包。

| 平台 | 安装包 |
| --- | --- |
| Windows x64 | `ClearGit-Setup-0.4.2-win-x64.exe` 或便携版 `ClearGit-Portable-0.4.2-win-x64.exe` |
| macOS Apple Silicon | `ClearGit-0.4.2-mac-arm64.dmg` |
| macOS Intel | `ClearGit-0.4.2-mac-x64.dmg` |
| Linux x64 | `ClearGit-0.4.2-linux-x86_64.AppImage` 或 `ClearGit-0.4.2-linux-amd64.deb` |

[查看自 v0.4.1 以来的完整变更](https://github.com/H0308/clear-git/compare/v0.4.1...v0.4.2)。
