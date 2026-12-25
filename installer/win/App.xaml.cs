using System;
using System.Diagnostics;
using System.IO;
using System.Windows;
using Microsoft.Win32;

namespace ClearGitSetup
{
    public partial class App : Application
    {
        private MainWindow _mainWindow;

        protected override async void OnStartup(StartupEventArgs e)
        {
            base.OnStartup(e);

            bool silent = false;
            bool forceRun = false;
            bool forceUninstall = false;
            string explicitInstallDir = null;
            string explicitUninstallDir = null;

            foreach (var rawArg in e.Args)
            {
                if (string.IsNullOrWhiteSpace(rawArg)) continue;
                var arg = rawArg.Trim();
                if (arg.Equals("/S", StringComparison.OrdinalIgnoreCase) ||
                    arg.Equals("--silent", StringComparison.OrdinalIgnoreCase))
                {
                    silent = true;
                }
                else if (arg.Equals("--updated", StringComparison.OrdinalIgnoreCase) ||
                         arg.Equals("--force-run", StringComparison.OrdinalIgnoreCase))
                {
                    forceRun = true;
                }
                else if (arg.Equals("--uninstall", StringComparison.OrdinalIgnoreCase))
                {
                    forceUninstall = true;
                }
                else if (arg.StartsWith("/D=", StringComparison.OrdinalIgnoreCase))
                {
                    explicitInstallDir = arg.Substring(3).Trim().Trim('"');
                }
                else if (arg.StartsWith("--uninstall-dir=", StringComparison.OrdinalIgnoreCase))
                {
                    explicitUninstallDir = arg.Substring("--uninstall-dir=".Length).Trim().Trim('"');
                }
            }

            var payload = InstallerEngine.InspectEmbeddedPayload();
            bool isUninstallMode = forceUninstall || payload == null;

            // When uninstalling from inside the install folder, relaunch from %TEMP% so the install folder can be deleted cleanly
            if (isUninstallMode && string.IsNullOrWhiteSpace(explicitUninstallDir))
            {
                var currentExe = InstallerEngine.GetCurrentExePath();
                var currentDir = Path.GetDirectoryName(currentExe) ?? "";
                var registeredDir = ShellHelpers.GetInstalledDirectory();
                var targetUninstallDir = !string.IsNullOrWhiteSpace(registeredDir) ? registeredDir : currentDir;

                if (!string.IsNullOrWhiteSpace(targetUninstallDir) &&
                    currentDir.TrimEnd('\\').Equals(targetUninstallDir.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase))
                {
                    try
                    {
                        var tempExe = Path.Combine(Path.GetTempPath(), "ClearGit-Uninstaller-" + Guid.NewGuid().ToString("N").Substring(0, 8) + ".exe");
                        File.Copy(currentExe, tempExe, true);
                        var psi = new ProcessStartInfo
                        {
                            FileName = tempExe,
                            Arguments = $"--uninstall --uninstall-dir=\"{targetUninstallDir}\"" + (silent ? " /S" : ""),
                            UseShellExecute = false
                        };
                        Process.Start(psi);
                        Shutdown(0);
                        return;
                    }
                    catch
                    {
                        // Continue in-place if temp copy fails
                    }
                }
            }

            if (silent && !isUninstallMode && payload != null)
            {
                try
                {
                    var strings = Strings.ForLocale(Strings.IsDefaultChinese());
                    var targetDir = !string.IsNullOrWhiteSpace(explicitInstallDir)
                        ? explicitInstallDir
                        : ShellHelpers.GetDefaultInstallDir();

                    var options = new InstallOptions
                    {
                        InstallDir = targetDir,
                        CreateDesktopShortcut = File.Exists(ShellHelpers.GetDesktopShortcutPath()),
                        CreateStartMenuShortcut = true
                    };

                    await InstallerEngine.InstallAsync(payload, options, strings, null);

                    if (forceRun)
                    {
                        var appExe = Path.Combine(targetDir, "ClearGit.exe");
                        if (File.Exists(appExe))
                        {
                            Process.Start(new ProcessStartInfo
                            {
                                FileName = appExe,
                                WorkingDirectory = targetDir,
                                UseShellExecute = true
                            });
                        }
                    }

                    Shutdown(0);
                }
                catch
                {
                    Shutdown(1);
                }
                return;
            }

            ThemeManager.ApplySystemTheme();
            SystemEvents.UserPreferenceChanged += OnUserPreferenceChanged;

            _mainWindow = new MainWindow(payload, isUninstallMode, explicitInstallDir, explicitUninstallDir);
            _mainWindow.Closed += (_, __) =>
            {
                SystemEvents.UserPreferenceChanged -= OnUserPreferenceChanged;
                Shutdown(0);
            };
            _mainWindow.Show();
        }

        private void OnUserPreferenceChanged(object sender, UserPreferenceChangedEventArgs e)
        {
            if (e.Category == UserPreferenceCategory.General ||
                e.Category == UserPreferenceCategory.Color ||
                e.Category == UserPreferenceCategory.VisualStyle)
            {
                Dispatcher.BeginInvoke(new Action(() =>
                {
                    ThemeManager.ApplySystemTheme(_mainWindow);
                }));
            }
        }
    }
}
