using System.Globalization;

namespace ClearGitSetup
{
    public sealed class Strings
    {
        public string WindowTitleInstall { get; set; }
        public string WindowTitleUninstall { get; set; }
        public string LangSwitchLabel { get; set; }
        public string Tagline { get; set; }
        public string InstallLocationLabel { get; set; }
        public string Browse { get; set; }
        public string CreateDesktopShortcut { get; set; }
        public string CreateStartMenuShortcut { get; set; }
        public string InstallButton { get; set; }
        public string CancelButton { get; set; }
        public string InstallingTitle { get; set; }
        public string StatusPreparing { get; set; }
        public string StatusClosingRunning { get; set; }
        public string StatusExtracting { get; set; }
        public string StatusShortcuts { get; set; }
        public string StatusRegistering { get; set; }
        public string InstallDoneTitle { get; set; }
        public string InstallDoneDesc { get; set; }
        public string LaunchAfterFinish { get; set; }
        public string FinishButton { get; set; }
        public string ErrorTitle { get; set; }
        public string RetryButton { get; set; }
        public string CloseButton { get; set; }
        public string UninstallTitle { get; set; }
        public string UninstallDesc { get; set; }
        public string UninstallLocationLabel { get; set; }
        public string RemoveUserDataTitle { get; set; }
        public string RemoveUserDataDesc { get; set; }
        public string UninstallButton { get; set; }
        public string UninstallingTitle { get; set; }
        public string StatusRemovingFiles { get; set; }
        public string StatusRemovingUserData { get; set; }
        public string UninstallDoneTitle { get; set; }
        public string UninstallDoneDesc { get; set; }
        public string FolderPickerTitle { get; set; }
        public string PathEmptyError { get; set; }
        public string PathWriteAccessError { get; set; }
        public string UpgradeButton { get; set; }
        public string UpgradeNotice { get; set; }
        public string ReinstallButton { get; set; }
        public string ReinstallNotice { get; set; }
        public string CustomOptionsShow { get; set; }
        public string CustomOptionsHide { get; set; }
        public string CustomOptionsTitle { get; set; }
        public string DoneButton { get; set; }
        public string DiskSpaceRequired { get; set; }
        public string DiskSpaceSummary { get; set; }
        public string DiskSpaceInsufficient { get; set; }
        public string UninstallModeBadge { get; set; }
        public string StepPrepare { get; set; }
        public string StepExtract { get; set; }
        public string StepShortcuts { get; set; }
        public string StepRegister { get; set; }
        public string StepUninstallClose { get; set; }
        public string StepUninstallFiles { get; set; }
        public string StepUninstallData { get; set; }
        public string CopyErrorButton { get; set; }
        public string CopiedErrorButton { get; set; }
        public string LaunchButton { get; set; }

        public static bool IsDefaultChinese()
        {
            var name = CultureInfo.CurrentUICulture.Name;
            return name.StartsWith("zh", System.StringComparison.OrdinalIgnoreCase);
        }

        public static Strings ForLocale(bool isZh)
        {
            if (isZh)
            {
                return new Strings
                {
                    WindowTitleInstall = "ClearGit 安装向导",
                    WindowTitleUninstall = "卸载 ClearGit",
                    LangSwitchLabel = "EN",
                    Tagline = "清晰、克制、高效的跨平台桌面端 Git 客户端",
                    InstallLocationLabel = "安装位置",
                    Browse = "浏览...",
                    CreateDesktopShortcut = "创建桌面快捷方式",
                    CreateStartMenuShortcut = "创建开始菜单快捷方式",
                    InstallButton = "立即安装",
                    CancelButton = "取消",
                    InstallingTitle = "正在安装 ClearGit...",
                    StatusPreparing = "正在准备安装环境...",
                    StatusClosingRunning = "正在关闭运行中的 ClearGit...",
                    StatusExtracting = "正在解压应用文件 ({0}/{1})...",
                    StatusShortcuts = "正在创建快捷方式与卸载程序...",
                    StatusRegistering = "正在写入系统应用信息...",
                    InstallDoneTitle = "ClearGit 已安装完成",
                    InstallDoneDesc = "已成功安装至：{0}",
                    LaunchAfterFinish = "立即启动 ClearGit",
                    FinishButton = "完成",
                    ErrorTitle = "操作未能完成",
                    RetryButton = "重试",
                    CloseButton = "关闭",
                    UninstallTitle = "确认卸载 ClearGit？",
                    UninstallDesc = "将移除 ClearGit 应用程序、快捷方式及系统卸载项。你的本地 Git 仓库代码不会受到任何影响。",
                    UninstallLocationLabel = "当前安装目录",
                    RemoveUserDataTitle = "同时删除用户配置与缓存数据",
                    RemoveUserDataDesc = "勾选后会清理 %APPDATA%\\ClearGit 与更新缓存（包含偏好设置、仓库列表与平台 Token）。默认保留以便后续重装。",
                    UninstallButton = "开始卸载",
                    UninstallingTitle = "正在卸载 ClearGit...",
                    StatusRemovingFiles = "正在移除程序文件与快捷方式...",
                    StatusRemovingUserData = "正在清理用户配置与缓存数据...",
                    UninstallDoneTitle = "ClearGit 已卸载完成",
                    UninstallDoneDesc = "应用程序已从当前计算机移除。",
                    FolderPickerTitle = "选择 ClearGit 安装目录",
                    PathEmptyError = "请选择有效的安装目录。",
                    PathWriteAccessError = "当前权限无法写入所选目录，请选择用户目录或以管理员身份运行安装程序。",
                    UpgradeButton = "更新至 v{0}",
                    UpgradeNotice = "检测到已安装 v{0}，将保留你的配置并直接升级",
                    ReinstallButton = "重新安装 v{0}",
                    ReinstallNotice = "检测到已安装 v{0}，重新安装将保留你的配置",
                    CustomOptionsShow = "自定义选项",
                    CustomOptionsHide = "收起选项",
                    CustomOptionsTitle = "自定义安装选项",
                    DoneButton = "完成",
                    DiskSpaceRequired = "约需 {0}",
                    DiskSpaceSummary = "需要 {0} · 可用 {1}",
                    DiskSpaceInsufficient = "磁盘剩余空间不足（需要 {0}，当前可用 {1}）",
                    UninstallModeBadge = "卸载程序",
                    StepPrepare = "准备",
                    StepExtract = "解压",
                    StepShortcuts = "快捷方式",
                    StepRegister = "注册",
                    StepUninstallClose = "关闭应用",
                    StepUninstallFiles = "移除文件",
                    StepUninstallData = "清理完成",
                    CopyErrorButton = "复制错误",
                    CopiedErrorButton = "已复制",
                    LaunchButton = "立即启动"
                };
            }

            return new Strings
            {
                WindowTitleInstall = "ClearGit Setup",
                WindowTitleUninstall = "Uninstall ClearGit",
                LangSwitchLabel = "中",
                Tagline = "A clean, calm, high-efficiency desktop Git client",
                InstallLocationLabel = "Install Location",
                Browse = "Browse...",
                CreateDesktopShortcut = "Create Desktop shortcut",
                CreateStartMenuShortcut = "Create Start Menu shortcut",
                InstallButton = "Install ClearGit",
                CancelButton = "Cancel",
                InstallingTitle = "Installing ClearGit...",
                StatusPreparing = "Preparing installation...",
                StatusClosingRunning = "Closing running ClearGit instance...",
                StatusExtracting = "Extracting files ({0}/{1})...",
                StatusShortcuts = "Creating shortcuts and uninstaller...",
                StatusRegistering = "Registering application info...",
                InstallDoneTitle = "ClearGit Installed",
                InstallDoneDesc = "Installed to: {0}",
                LaunchAfterFinish = "Launch ClearGit now",
                FinishButton = "Finish",
                ErrorTitle = "Operation Failed",
                RetryButton = "Retry",
                CloseButton = "Close",
                UninstallTitle = "Uninstall ClearGit?",
                UninstallDesc = "This removes ClearGit, shortcuts, and app registration. Your local Git repositories are never touched.",
                UninstallLocationLabel = "Installed Directory",
                RemoveUserDataTitle = "Also delete user settings and cache data",
                RemoveUserDataDesc = "Removes %APPDATA%\\ClearGit and updater caches (preferences, repo list, and forge tokens). Unchecked by default.",
                UninstallButton = "Uninstall",
                UninstallingTitle = "Uninstalling ClearGit...",
                StatusRemovingFiles = "Removing application files and shortcuts...",
                StatusRemovingUserData = "Removing user settings and cache data...",
                UninstallDoneTitle = "ClearGit Uninstalled",
                UninstallDoneDesc = "ClearGit has been removed from this computer.",
                FolderPickerTitle = "Select ClearGit Installation Folder",
                PathEmptyError = "Please select a valid installation directory.",
                PathWriteAccessError = "Cannot write to the selected folder. Choose a user directory or run Setup as administrator.",
                UpgradeButton = "Update to v{0}",
                UpgradeNotice = "Detected v{0}. Your settings will be preserved during upgrade.",
                ReinstallButton = "Reinstall v{0}",
                ReinstallNotice = "v{0} is already installed. Reinstalling preserves your settings.",
                CustomOptionsShow = "Custom options",
                CustomOptionsHide = "Hide options",
                CustomOptionsTitle = "Installation Options",
                DoneButton = "Done",
                DiskSpaceRequired = "~{0} required",
                DiskSpaceSummary = "{0} required · {1} free",
                DiskSpaceInsufficient = "Not enough disk space ({0} required, {1} available)",
                UninstallModeBadge = "Uninstaller",
                StepPrepare = "Prepare",
                StepExtract = "Extract",
                StepShortcuts = "Shortcuts",
                StepRegister = "Register",
                StepUninstallClose = "Close app",
                StepUninstallFiles = "Remove files",
                StepUninstallData = "Finalize",
                CopyErrorButton = "Copy error",
                CopiedErrorButton = "Copied",
                LaunchButton = "Launch ClearGit"
            };
        }
    }
}
