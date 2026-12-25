using System;
using System.Diagnostics;
using System.IO;
using System.Windows;

namespace ClearGitSetup
{
    public partial class MainWindow : Window
    {
        private readonly PayloadDescriptor _payload;
        private readonly bool _isUninstallMode;
        private readonly string _uninstallDir;
        private bool _isZh;
        private bool _isBusy;
        private string _completedInstallDir;
        private Strings _strings;

        public MainWindow(
            PayloadDescriptor payload,
            bool isUninstallMode,
            string explicitInstallDir,
            string explicitUninstallDir)
        {
            InitializeComponent();
            _payload = payload;
            _isUninstallMode = isUninstallMode;
            _isZh = Strings.IsDefaultChinese();

            var defaultDir = !string.IsNullOrWhiteSpace(explicitInstallDir)
                ? explicitInstallDir
                : ShellHelpers.GetDefaultInstallDir();

            _uninstallDir = !string.IsNullOrWhiteSpace(explicitUninstallDir)
                ? explicitUninstallDir
                : (ShellHelpers.GetInstalledDirectory() ?? Path.GetDirectoryName(InstallerEngine.GetCurrentExePath()) ?? defaultDir);

            InstallDirBox.Text = defaultDir;
            UninstallLocationValue.Text = _uninstallDir;

            if (_payload != null && !string.IsNullOrWhiteSpace(_payload.Version))
            {
                VersionBadgeText.Text = "v" + _payload.Version;
            }

            ApplyStrings();
            ShowPanel(_isUninstallMode ? UninstallConfigPanel : InstallConfigPanel);

            SourceInitialized += (_, __) =>
            {
                ThemeManager.ApplyWindowFrame(this, ThemeManager.IsSystemDarkMode());
            };
        }

        private void ApplyStrings()
        {
            _strings = Strings.ForLocale(_isZh);
            Title = _isUninstallMode ? _strings.WindowTitleUninstall : _strings.WindowTitleInstall;
            TitleBarText.Text = Title;
            LangSwitchBtn.Content = _strings.LangSwitchLabel;
            TaglineText.Text = _strings.Tagline;

            InstallLocationLabel.Text = _strings.InstallLocationLabel;
            BrowseBtn.Content = _strings.Browse;
            DesktopShortcutCheck.Content = _strings.CreateDesktopShortcut;
            StartMenuShortcutCheck.Content = _strings.CreateStartMenuShortcut;
            InstallCancelBtn.Content = _strings.CancelButton;
            InstallStartBtn.Content = _strings.InstallButton;

            UninstallTitleText.Text = _strings.UninstallTitle;
            UninstallDescText.Text = _strings.UninstallDesc;
            UninstallLocationLabel.Text = _strings.UninstallLocationLabel;
            RemoveUserDataCheck.Content = _strings.RemoveUserDataTitle;
            RemoveUserDataDescText.Text = _strings.RemoveUserDataDesc;
            UninstallCancelBtn.Content = _strings.CancelButton;
            UninstallStartBtn.Content = _strings.UninstallButton;

            ProgressTitleText.Text = _isUninstallMode ? _strings.UninstallingTitle : _strings.InstallingTitle;
            LaunchAfterFinishCheck.Content = _strings.LaunchAfterFinish;
            FinishBtn.Content = _strings.FinishButton;

            ErrorTitleText.Text = _strings.ErrorTitle;
            ErrorRetryBtn.Content = _strings.RetryButton;
            ErrorCloseBtn.Content = _strings.CloseButton;

            if (CompletePanel.Visibility == Visibility.Visible)
            {
                CompleteTitleText.Text = _isUninstallMode ? _strings.UninstallDoneTitle : _strings.InstallDoneTitle;
                CompleteDescText.Text = _isUninstallMode
                    ? _strings.UninstallDoneDesc
                    : string.Format(_strings.InstallDoneDesc, _completedInstallDir ?? InstallDirBox.Text);
            }
        }

        private void ShowPanel(UIElement panel)
        {
            InstallConfigPanel.Visibility = panel == InstallConfigPanel ? Visibility.Visible : Visibility.Collapsed;
            UninstallConfigPanel.Visibility = panel == UninstallConfigPanel ? Visibility.Visible : Visibility.Collapsed;
            ProgressPanel.Visibility = panel == ProgressPanel ? Visibility.Visible : Visibility.Collapsed;
            CompletePanel.Visibility = panel == CompletePanel ? Visibility.Visible : Visibility.Collapsed;
            ErrorPanel.Visibility = panel == ErrorPanel ? Visibility.Visible : Visibility.Collapsed;
        }

        private void SetProgress(double percent, string statusText)
        {
            double clamped = Math.Max(0, Math.Min(100, percent));
            ProgressStatusText.Text = statusText ?? "";
            ProgressPercentText.Text = $"{Math.Round(clamped)}%";

            double trackWidth = ActualWidth > 80 ? ActualWidth - 48 : 512;
            ProgressBarFill.Width = trackWidth * (clamped / 100.0);
        }

        private void LangSwitchBtn_Click(object sender, RoutedEventArgs e)
        {
            _isZh = !_isZh;
            ApplyStrings();
        }

        private void MinBtn_Click(object sender, RoutedEventArgs e)
        {
            WindowState = WindowState.Minimized;
        }

        private void CloseBtn_Click(object sender, RoutedEventArgs e)
        {
            if (_isBusy) return;
            Close();
        }

        private void BrowseBtn_Click(object sender, RoutedEventArgs e)
        {
            var picked = ShellHelpers.PickFolder(_strings.FolderPickerTitle, InstallDirBox.Text);
            if (!string.IsNullOrWhiteSpace(picked))
            {
                InstallDirBox.Text = ShellHelpers.EnsureAppSubfolder(picked);
                ValidationErrorText.Visibility = Visibility.Collapsed;
            }
        }

        private async void InstallStartBtn_Click(object sender, RoutedEventArgs e)
        {
            var targetDir = ShellHelpers.NormalizeDirectoryPath(InstallDirBox.Text);
            if (string.IsNullOrWhiteSpace(targetDir))
            {
                ValidationErrorText.Text = _strings.PathEmptyError;
                ValidationErrorText.Visibility = Visibility.Visible;
                return;
            }

            if (!ShellHelpers.IsSafeUninstallTarget(targetDir))
            {
                targetDir = ShellHelpers.EnsureAppSubfolder(targetDir);
            }
            InstallDirBox.Text = targetDir;

            if (!InstallerEngine.CanWriteToDirectory(targetDir))
            {
                ValidationErrorText.Text = _strings.PathWriteAccessError;
                ValidationErrorText.Visibility = Visibility.Visible;
                return;
            }

            ValidationErrorText.Visibility = Visibility.Collapsed;
            _isBusy = true;
            CloseBtn.IsEnabled = false;
            ShowPanel(ProgressPanel);
            ProgressTitleText.Text = _strings.InstallingTitle;
            SetProgress(2, _strings.StatusPreparing);

            var progress = new Progress<ProgressInfo>(info => SetProgress(info.Percent, info.Message));
            try
            {
                var options = new InstallOptions
                {
                    InstallDir = targetDir,
                    CreateDesktopShortcut = DesktopShortcutCheck.IsChecked == true,
                    CreateStartMenuShortcut = StartMenuShortcutCheck.IsChecked == true
                };

                await InstallerEngine.InstallAsync(_payload, options, _strings, progress);
                _completedInstallDir = targetDir;
                CompleteTitleText.Text = _strings.InstallDoneTitle;
                CompleteDescText.Text = string.Format(_strings.InstallDoneDesc, targetDir);
                LaunchAfterFinishCheck.Visibility = Visibility.Visible;
                ShowPanel(CompletePanel);
            }
            catch (Exception ex)
            {
                ErrorDetailText.Text = ex.Message;
                ShowPanel(ErrorPanel);
            }
            finally
            {
                _isBusy = false;
                CloseBtn.IsEnabled = true;
            }
        }

        private async void UninstallStartBtn_Click(object sender, RoutedEventArgs e)
        {
            _isBusy = true;
            CloseBtn.IsEnabled = false;
            ShowPanel(ProgressPanel);
            ProgressTitleText.Text = _strings.UninstallingTitle;
            SetProgress(5, _strings.StatusClosingRunning);

            var progress = new Progress<ProgressInfo>(info => SetProgress(info.Percent, info.Message));
            try
            {
                bool removeUserData = RemoveUserDataCheck.IsChecked == true;
                await InstallerEngine.UninstallAsync(_uninstallDir, removeUserData, _strings, progress);
                CompleteTitleText.Text = _strings.UninstallDoneTitle;
                CompleteDescText.Text = _strings.UninstallDoneDesc;
                LaunchAfterFinishCheck.Visibility = Visibility.Collapsed;
                ShowPanel(CompletePanel);
            }
            catch (Exception ex)
            {
                ErrorDetailText.Text = ex.Message;
                ShowPanel(ErrorPanel);
            }
            finally
            {
                _isBusy = false;
                CloseBtn.IsEnabled = true;
            }
        }

        private void FinishBtn_Click(object sender, RoutedEventArgs e)
        {
            if (!_isUninstallMode && LaunchAfterFinishCheck.IsChecked == true && !string.IsNullOrWhiteSpace(_completedInstallDir))
            {
                var appExe = Path.Combine(_completedInstallDir, "ClearGit.exe");
                if (File.Exists(appExe))
                {
                    try
                    {
                        Process.Start(new ProcessStartInfo
                        {
                            FileName = appExe,
                            WorkingDirectory = _completedInstallDir,
                            UseShellExecute = true
                        });
                    }
                    catch
                    {
                        // Ignore launch errors on finish
                    }
                }
            }
            Close();
        }

        private void ErrorRetryBtn_Click(object sender, RoutedEventArgs e)
        {
            ShowPanel(_isUninstallMode ? UninstallConfigPanel : InstallConfigPanel);
        }
    }
}
