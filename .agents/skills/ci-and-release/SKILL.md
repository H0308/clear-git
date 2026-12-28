---
name: ci-and-release
description: >-
  ClearGit 的 GitHub Actions 工作流、跨平台 Electron 打包配置（electron-builder.yml 与 node-pty）、
  发布标签流程以及版本号递增规则。当修改 .github/workflows/（ci.yml、pages.yml、release.yml）、
  electron-builder.yml、package.json 版本号或排查跨平台构建与自动更新清单流程时使用此 Skill。
---

# CI、跨平台打包与版本发布

本 Skill 定义维护 GitHub Actions 工作流、跨平台打包配置、发布标签与版本号递增时必须遵守的约定。Windows WPF 安装器细节见 `.agents/skills/windows-installer/SKILL.md`。

## GitHub Actions 工作流

- `.github/workflows/ci.yml`：在 Windows、macOS 与 Linux 上验证桌面端应用，执行类型检查、构建 Electron 产物并基于沙箱仓库校验 Git 引擎。触发条件为推送至 `main` 及目标为 `main` 的 PR；其中 `push` 触发忽略仅修改 `website/**`、`README*` 或 `docs/**` 的提交。
- `.github/workflows/pages.yml`：将 `website/` 中的静态站点与文档部署至 GitHub Pages。推送至 `main` 且涉及 `website/` 或该工作流本身时触发，也支持选定 `main` 分支手动触发。
- `.github/workflows/release.yml`：为 Windows、macOS 与 Linux 打包桌面端应用。推送 `v*` 标签时会创建 GitHub Release 草稿、构建并上传安装包及更新清单，并在构建全部成功后发布。手动运行默认仅保留构建产物为 workflow artifacts；开启 `publish_release` 可发布，使用 `notes_file` 可指定自定义发布说明。

## 打包与发布约定

- `electron-builder.yml` 配置了 macOS DMG/ZIP 与 Linux AppImage/DEB 打包目标，并将 `node-pty` 保持在 ASAR 归档之外；Linux 在 CI 与发布任务中都会重新编译 `node-pty`，macOS 两侧均须为 `node-pty` 的 `spawn-helper` 补加可执行权限（`chmod +x`）。
- 使用与 `package.json` 版本一致的发布标签 `vX.Y.Z`。发布工作流先根据本地发布说明准备草稿，再构建并上传各平台安装包与自动更新清单，所有构建成功后执行发布。

## 版本号递增规则

每次发布只决定一次版本递增幅度。仅统计自上一版本以来新增的独立新功能数量；体验改进与缺陷修复不计入新功能，仅含改进或修复的版本递增 `Z`。

| 本次发布新增功能数 | `X.Y.Z` 中递增的位置 |
| --- | --- |
| 0–5 | `Z`（最右侧位） |
| 6–15 | `Y`（中间位） |
| 16 及以上 | `X`（最左侧位） |
