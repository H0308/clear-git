using System;
using System.IO;
using System.Windows.Forms;
using Microsoft.Win32;

namespace ClearGitSetup
{
    public static class ShellHelpers
    {
        public const string AppName = "ClearGit";
        public const string UninstallRegPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\ClearGit";

        public static string NormalizeDirectoryPath(string raw)
        {
            var p = (raw ?? "").Trim().Trim('"').Replace('/', '\\');
            if (string.IsNullOrWhiteSpace(p)) return "";

            if (p.Length == 2 && char.IsLetter(p[0]) && p[1] == ':')
            {
                p += "\\";
            }
            else if (p.Length > 2 && char.IsLetter(p[0]) && p[1] == ':' && p[2] != '\\')
            {
                p = p.Substring(0, 2) + "\\" + p.Substring(2);
            }

            p = Path.GetFullPath(p);
            if (p.Length > 3)
            {
                p = p.TrimEnd('\\');
            }
            return p;
        }

        public static string EnsureAppSubfolder(string raw)
        {
            var normalized = NormalizeDirectoryPath(raw);
            if (string.IsNullOrWhiteSpace(normalized)) return "";

            var trimmed = normalized.TrimEnd('\\');
            var isDriveRoot = normalized.Length <= 3 && normalized.EndsWith(":\\");
            var leaf = isDriveRoot ? "" : Path.GetFileName(trimmed);
            if (!string.Equals(leaf, AppName, StringComparison.OrdinalIgnoreCase))
            {
                normalized = Path.Combine(normalized, AppName);
            }
            return NormalizeDirectoryPath(normalized);
        }

        public static bool IsSafeUninstallTarget(string dir)
        {
            if (string.IsNullOrWhiteSpace(dir)) return false;
            try
            {
                var full = NormalizeDirectoryPath(dir);
                // Never allow deleting a drive root (e.g. C:\ or E:\) or top-level Windows/Users folders
                if (full.Length <= 3) return false;
                var root = Path.GetPathRoot(full);
                if (string.Equals(full.TrimEnd('\\'), (root ?? "").TrimEnd('\\'), StringComparison.OrdinalIgnoreCase))
                {
                    return false;
                }
                return true;
            }
            catch
            {
                return false;
            }
        }

        public static string GetDefaultInstallDir()
        {
            var saved = GetInstalledDirectory();
            if (!string.IsNullOrWhiteSpace(saved))
            {
                return saved;
            }
            var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return Path.Combine(localAppData, "Programs", AppName);
        }

        public static string GetInstalledDirectory()
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(UninstallRegPath))
                {
                    var dir = key?.GetValue("InstallLocation") as string;
                    if (!string.IsNullOrWhiteSpace(dir))
                    {
                        // Guard against malformed drive-relative paths like "E:ClearGit"
                        if (dir.Length >= 3 && char.IsLetter(dir[0]) && dir[1] == ':' && dir[2] == '\\')
                        {
                            return NormalizeDirectoryPath(dir);
                        }
                    }
                }
            }
            catch
            {
                // Ignore registry read issues
            }
            return null;
        }

        public static string PickFolder(string description, string initialPath)
        {
            using (var dialog = new FolderBrowserDialog())
            {
                dialog.Description = description;
                dialog.ShowNewFolderButton = true;
                if (!string.IsNullOrWhiteSpace(initialPath) && Directory.Exists(initialPath))
                {
                    dialog.SelectedPath = initialPath;
                }
                var result = dialog.ShowDialog();
                if (result == DialogResult.OK && !string.IsNullOrWhiteSpace(dialog.SelectedPath))
                {
                    return dialog.SelectedPath;
                }
            }
            return null;
        }

        public static void CreateShortcut(string shortcutPath, string targetPath, string workingDir, string description)
        {
            var dir = Path.GetDirectoryName(shortcutPath);
            if (!string.IsNullOrEmpty(dir))
            {
                Directory.CreateDirectory(dir);
            }

            var shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null) return;
            dynamic shell = Activator.CreateInstance(shellType);
            dynamic shortcut = shell.CreateShortcut(shortcutPath);
            shortcut.TargetPath = targetPath;
            shortcut.WorkingDirectory = workingDir;
            shortcut.IconLocation = targetPath + ",0";
            shortcut.Description = description;
            shortcut.Save();
        }

        public static string GetDesktopShortcutPath()
        {
            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                AppName + ".lnk");
        }

        public static string GetStartMenuShortcutPath()
        {
            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.Programs),
                AppName,
                AppName + ".lnk");
        }

        public static void RegisterUninstallEntry(string installDir, string version, long estimatedSizeKb)
        {
            var fullDir = NormalizeDirectoryPath(installDir);
            var exePath = Path.Combine(fullDir, "ClearGit.exe");
            var uninstallerPath = Path.Combine(fullDir, "Uninstall ClearGit.exe");

            using (var key = Registry.CurrentUser.CreateSubKey(UninstallRegPath))
            {
                if (key == null) return;
                key.SetValue("DisplayName", AppName);
                key.SetValue("DisplayVersion", version);
                key.SetValue("Publisher", "ClearGit");
                key.SetValue("DisplayIcon", exePath);
                key.SetValue("InstallLocation", fullDir);
                key.SetValue("UninstallString", "\"" + uninstallerPath + "\" --uninstall");
                key.SetValue("URLInfoAbout", "https://github.com/H0308/clear-git");
                key.SetValue("EstimatedSize", (int)Math.Max(1, estimatedSizeKb), RegistryValueKind.DWord);
                key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            }
        }

        public static void RemoveUninstallEntry()
        {
            try
            {
                Registry.CurrentUser.DeleteSubKeyTree(UninstallRegPath, false);
            }
            catch
            {
                // Ignore if already removed
            }
        }

        public static void DeleteFileSafe(string path)
        {
            try
            {
                if (!string.IsNullOrWhiteSpace(path) && File.Exists(path))
                {
                    File.Delete(path);
                }
            }
            catch
            {
                // Ignore best-effort cleanup errors
            }
        }

        public static void DeleteDirectorySafe(string path)
        {
            try
            {
                if (!string.IsNullOrWhiteSpace(path) && Directory.Exists(path))
                {
                    Directory.Delete(path, true);
                }
            }
            catch
            {
                // Ignore best-effort cleanup errors
            }
        }
    }
}
