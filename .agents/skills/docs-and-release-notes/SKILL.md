---
name: docs-and-release-notes
description: >-
  ClearGit 双语 README、GitHub Pages 官网（website/）与双语发布说明（RELEASE_NOTES.md、
  release-notes/、scripts/sync-release-notes.mjs）的联动维护与内容校验规范。
  当修改 README.md、README.zh-CN.md、website/ 页面/脚本/截图、RELEASE_NOTES.md、
  release-notes/ 或 scripts/sync-release-notes.mjs 时使用此 Skill。
---

# README、官网与发布说明规范

当某项变更影响已有文档描述的工作流时，必须一并审阅 README、官网与发布说明，并更新涉及的章节。发布前须对照应用代码、脚本或发布工作流核实菜单名称、快捷键、权限、平台支持、命令及下载文件名。

## README

- 保持 `README.md` 与 `README.zh-CN.md` 在功能覆盖、环境要求、安装方式、命令与快捷键上同步；使用各语言对应的 UI 标签，并保留中英文文件间的互链。
- README 仅承载稳定的产品与贡献者信息，描述读者可预期的操作或结果；详细分步指南放入官网文档，版本专属变更放入发布说明。
- 对照 `package.json` 核实命令示例，对照 `.github/workflows/release.yml` 与打包脚本核实打包信息。产品截图统一使用 `website/assets/screens/` 下的最新文件，替换截图时同步更新 alt 文本。

## Website 官网

- 当前官网使用简体中文文案。`website/index.html` 用于功能概览与下载，`website/docs.html` 用于操作步骤、前置条件、设置项与故障排查；命令、视图与设置名称须与中文 UI 保持一致。
- 移动或重命名文档章节时，同步更新导航链接、章节 ID 与站内搜索结果。站内页面与资源必须使用相对路径，确保在 GitHub Pages 项目子路径下正确解析。
- `website/main.js` 从最新的公开 GitHub Release 拉取版本号与下载链接；必须保证请求失败时静态下载链接依然可用，若构建产物命名调整，须同步检查资源匹配规则。

## Release Notes 发布说明

- 遵循 `RELEASE_NOTES.md` 的双语 Markdown 排版：英文在前，提供中英文互链，并在两个语言章节中覆盖相同的变更、限制与升级说明。
- 总结用户新增能力、已修复问题以及必要的设置或迁移步骤；按相关主题分组并突出用户可见影响。对照上一发布标签到发布提交的范围，确保说明与该版本实际内容一致。
- 对照发布配置核实版本号、对比链接、平台与架构标签以及资源文件名。如需为特定版本留存发布说明，使用 `release-notes/vX.Y.Z.md` 等带版本的文件。`scripts/sync-release-notes.mjs` 按以下优先级读取发布说明：显式传入的文件 → `release-notes/vX.Y.Z.md` → `release-notes/X.Y.Z.md` → 根目录 `RELEASE_NOTES.md` → `CHANGELOG.md` 对应章节 → annotated tag 说明；若以上来源均不存在，则由 GitHub 自动生成。
