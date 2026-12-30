using System;
using System.IO;
using System.Runtime.InteropServices;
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

        public static string GetInstalledVersion()
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(UninstallRegPath))
                {
                    var version = key?.GetValue("DisplayVersion") as string;
                    if (!string.IsNullOrWhiteSpace(version))
                    {
                        return version.Trim();
                    }
                }
            }
            catch
            {
                // Ignore registry read issues
            }
            return null;
        }

        public static bool TryGetAvailableFreeSpace(string dirPath, out long freeBytes)
        {
            freeBytes = 0;
            if (string.IsNullOrWhiteSpace(dirPath)) return false;
            try
            {
                var normalized = NormalizeDirectoryPath(dirPath);
                if (string.IsNullOrWhiteSpace(normalized)) return false;
                var root = Path.GetPathRoot(normalized);
                if (string.IsNullOrWhiteSpace(root) || root.StartsWith(@"\\", StringComparison.Ordinal))
                {
                    return false;
                }
                var drive = new DriveInfo(root);
                if (!drive.IsReady) return false;
                freeBytes = drive.AvailableFreeSpace;
                return true;
            }
            catch
            {
                return false;
            }
        }

        public static string FormatBytes(long bytes)
        {
            if (bytes < 0) bytes = 0;
            const double mb = 1024.0 * 1024.0;
            const double gb = 1024.0 * 1024.0 * 1024.0;
            if (bytes < 1024L * 1024L * 1024L)
            {
                return $"{Math.Max(1, Math.Round(bytes / mb))} MB";
            }
            return $"{bytes / gb:0.0} GB";
        }

        private const int HRESULT_CANCELLED = unchecked((int)0x800704C7);
        private const uint FOS_PICKFOLDERS = 0x00000020;
        private const uint FOS_FORCEFILESYSTEM = 0x00000040;
        private const uint FOS_PATHMUSTEXIST = 0x00000800;
        private const uint SIGDN_FILESYSPATH = 0x80058000;

        [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
        private static extern int SHCreateItemFromParsingName(
            [MarshalAs(UnmanagedType.LPWStr)] string pszPath,
            IntPtr pbc,
            ref Guid riid,
            out IShellItem ppv);

        [ComImport]
        [Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
        private class FileOpenDialogClass
        {
        }

        [ComImport]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        [Guid("42f85136-db7e-439c-85f1-e4075d135fc8")]
        private interface IFileDialog
        {
            [PreserveSig] int Show(IntPtr hwndOwner);
            [PreserveSig] int SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
            [PreserveSig] int SetFileTypeIndex(uint iFileType);
            [PreserveSig] int GetFileTypeIndex(out uint piFileType);
            [PreserveSig] int Advise(IntPtr pfde, out uint pdwCookie);
            [PreserveSig] int Unadvise(uint dwCookie);
            [PreserveSig] int SetOptions(uint fos);
            [PreserveSig] int GetOptions(out uint pfos);
            [PreserveSig] int SetDefaultFolder(IShellItem psi);
            [PreserveSig] int SetFolder(IShellItem psi);
            [PreserveSig] int GetFolder(out IShellItem ppsi);
            [PreserveSig] int GetCurrentSelection(out IShellItem ppsi);
            [PreserveSig] int SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
            [PreserveSig] int GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
            [PreserveSig] int SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
            [PreserveSig] int SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
            [PreserveSig] int SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
            [PreserveSig] int GetResult(out IShellItem ppsi);
            [PreserveSig] int AddPlace(IShellItem psi, int fdap);
            [PreserveSig] int SetDefaultExtension([MarshalAs(UnmanagedType.LPWStr)] string pszDefaultExtension);
            [PreserveSig] int Close(int hr);
            [PreserveSig] int SetClientGuid(ref Guid guid);
            [PreserveSig] int ClearClientData();
            [PreserveSig] int SetFilter(IntPtr pFilter);
        }

        [ComImport]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        [Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe")]
        private interface IShellItem
        {
            [PreserveSig] int BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
            [PreserveSig] int GetParent(out IShellItem ppsi);
            [PreserveSig] int GetDisplayName(uint sigdnName, out IntPtr ppszName);
            [PreserveSig] int GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
            [PreserveSig] int Compare(IShellItem psi, uint hint, out int piOrder);
        }

        private static string FindNearestExistingDirectory(string rawPath)
        {
            try
            {
                var current = NormalizeDirectoryPath(rawPath);
                while (!string.IsNullOrWhiteSpace(current))
                {
                    if (Directory.Exists(current)) return current;
                    var parent = Path.GetDirectoryName(current);
                    if (string.IsNullOrWhiteSpace(parent) || string.Equals(parent, current, StringComparison.OrdinalIgnoreCase))
                    {
                        break;
                    }
                    current = parent;
                }
            }
            catch
            {
                // Ignore invalid path
            }
            return null;
        }

        public static string PickFolder(string description, string initialPath, IntPtr ownerHwnd = default(IntPtr))
        {
            IFileDialog dialog = null;
            IShellItem initialItem = null;
            IShellItem resultItem = null;
            try
            {
                dialog = (IFileDialog)new FileOpenDialogClass();
                dialog.GetOptions(out uint options);
                dialog.SetOptions(options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST);

                if (!string.IsNullOrWhiteSpace(description))
                {
                    dialog.SetTitle(description);
                }

                var existingDir = FindNearestExistingDirectory(initialPath);
                if (!string.IsNullOrWhiteSpace(existingDir))
                {
                    var shellItemGuid = typeof(IShellItem).GUID;
                    if (SHCreateItemFromParsingName(existingDir, IntPtr.Zero, ref shellItemGuid, out initialItem) == 0 &&
                        initialItem != null)
                    {
                        dialog.SetFolder(initialItem);
                    }
                }

                int hr = dialog.Show(ownerHwnd);
                if (hr == HRESULT_CANCELLED)
                {
                    return null;
                }
                if (hr != 0)
                {
                    return PickFolderFallback(description, initialPath);
                }

                if (dialog.GetResult(out resultItem) == 0 && resultItem != null)
                {
                    IntPtr ptr = IntPtr.Zero;
                    if (resultItem.GetDisplayName(SIGDN_FILESYSPATH, out ptr) == 0 && ptr != IntPtr.Zero)
                    {
                        try
                        {
                            return Marshal.PtrToStringUni(ptr);
                        }
                        finally
                        {
                            Marshal.FreeCoTaskMem(ptr);
                        }
                    }
                }
                return null;
            }
            catch
            {
                return PickFolderFallback(description, initialPath);
            }
            finally
            {
                if (resultItem != null) Marshal.ReleaseComObject(resultItem);
                if (initialItem != null) Marshal.ReleaseComObject(initialItem);
                if (dialog != null) Marshal.ReleaseComObject(dialog);
            }
        }

        private static string PickFolderFallback(string description, string initialPath)
        {
            using (var dialog = new FolderBrowserDialog())
            {
                dialog.Description = description;
                dialog.ShowNewFolderButton = true;
                var existing = FindNearestExistingDirectory(initialPath);
                if (!string.IsNullOrWhiteSpace(existing))
                {
                    dialog.SelectedPath = existing;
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
