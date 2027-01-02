---
name: windows-installer
description: >-
  ClearGit 自定义 Windows WPF 安装与卸载器（installer/win/）及打包脚本
  （scripts/build-win-installer.mjs）的架构、注册表路径、载荷格式与安全校验约束。
  当修改 installer/win/ 下的 C#/XAML/csproj、scripts/build-win-installer.mjs、
  pnpm run dist:win 或自动更新静默安装参数时使用此 Skill。
---

# Windows 安装器规范

本 Skill 定义修改 Windows x64 自定义 WPF 安装/卸载器及其打包脚本时必须遵守的结构与安全边界。

## 构建流程与产物

Windows x64 发布使用基于 .NET Framework 4.8 的 `installer/win/ClearGitSetup.csproj` 构建自定义 WPF 安装与卸载程序。`pnpm run dist:win` 与发布工作流均通过 `scripts/build-win-installer.mjs` 执行打包：先用 electron-builder 生成 Electron 应用与独立 Portable `.exe`，再将 ZIP 载荷与尾部索引（footer）附加到 WPF 可执行文件末尾，并基于最终 Setup 文件生成 `latest.yml`。

## 源码职责分工

- `App.xaml.cs`：处理启动模式与命令行参数。
- `MainWindow.xaml` 与 `MainWindow.xaml.cs`：负责交互式安装与卸载界面，依据 `_existingVersion` 区分新装、升级与重装提示及按钮文案，并承载磁盘空间校验、分步进度指示与错误详情复制。
- `Localization.cs`：集中维护安装器的简体中文与英文文案。
- `ThemeManager.cs`：跟随 Windows 系统深浅主题，在 Windows 11（`Build >= 22621` 且未启用高对比度）启用 Mica 背景（`DWMSBT_MAINWINDOW`）并在不可用时退回实色 `BgAppBrush` 与 `1px` 边框；配色统一为品牌蓝色，主按钮采用无内侧高光的纯色样式。
- `InstallerEngine.cs`：通过 `ReadArchiveMetadata` 读取载荷版本与 `UncompressedBytes`（供磁盘空间校验），解压内嵌载荷执行安装与卸载流程，并通过 `ProgressInfo.StepIndex` 报告当前步骤。
- `ShellHelpers.cs`：处理安装路径、快捷方式、`HKEY_CURRENT_USER` 下的卸载注册表项（含 `GetInstalledVersion` 读取 `DisplayVersion`）、磁盘可用空间检测（`TryGetAvailableFreeSpace` / `FormatBytes`）以及原生 COM `IFileDialog`（`FOS_PICKFOLDERS`）目录选择。默认安装路径为 `%LOCALAPPDATA%\Programs\ClearGit`，升级时复用已注册的安装路径。

## 兼容、安全与验证要求

必须保留自动更新器使用的静默安装参数、解压与删除环节既有的路径校验，以及卸载时默认不勾选（opt-in）的「删除应用数据」复选框。变更载荷格式时，必须同步更新 `scripts/build-win-installer.mjs` 与 `InstallerEngine.cs`。验证安装流程必须使用打包后的 Setup 安装包，因为不含内嵌载荷的裸 WPF 可执行文件会自动进入卸载模式。
