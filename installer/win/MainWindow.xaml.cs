using System;
using System.Diagnostics;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Shapes;
using System.Windows.Threading;

namespace ClearGitSetup
{
    public partial class MainWindow : Window
    {
        private readonly PayloadDescriptor _payload;
        private readonly bool _isUninstallMode;
        private readonly string _uninstallDir;
        private readonly string _existingVersion;
        private bool _isZh;
        private bool _isBusy;
        private bool _optionsExpanded;
        private int _optionsAnimSeq;
        private bool _isErrorCopied;
        private string _completedInstallDir;
        private Strings _strings;
        private DispatcherTimer _copyResetTimer;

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
            _existingVersion = !isUninstallMode ? ShellHelpers.GetInstalledVersion() : null;

            var defaultDir = !string.IsNullOrWhiteSpace(explicitInstallDir)
                ? explicitInstallDir
                : ShellHelpers.GetDefaultInstallDir();

            _uninstallDir = !string.IsNullOrWhiteSpace(explicitUninstallDir)
                ? explicitUninstallDir
                : (ShellHelpers.GetInstalledDirectory() ?? System.IO.Path.GetDirectoryName(InstallerEngine.GetCurrentExePath()) ?? defaultDir);

            InstallDirBox.Text = defaultDir;
            UninstallLocationValue.Text = _uninstallDir;

            if (_payload != null && !string.IsNullOrWhiteSpace(_payload.Version))
            {
                VersionBadgeText.Text = "v" + _payload.Version;
            }

            if (_isUninstallMode)
            {
                ModeBadgeBorder.Visibility = Visibility.Visible;
            }

            ApplyStrings();
            UpdateCompactSummary();
            UpdateRemoveUserDataCardState();
            ShowPanel(_isUninstallMode ? UninstallConfigPanel : InstallConfigPanel, animate: false);

            SourceInitialized += (_, __) =>
            {
                ThemeManager.ApplyWindowFrame(this, ThemeManager.IsSystemDarkMode());
            };
        }

        private void ApplyStrings()
        {
            _strings = Strings.ForLocale(_isZh);
            Title = _isUninstallMode ? _strings.WindowTitleUninstall : _strings.WindowTitleInstall;
            LangSwitchBtn.Content = _strings.LangSwitchLabel;
            ModeBadgeText.Text = _strings.UninstallModeBadge;
            TaglineText.Text = _strings.Tagline;

            var targetVersion = _payload != null && !string.IsNullOrWhiteSpace(_payload.Version)
                ? _payload.Version
                : "0.1.0";
            bool isUpgrade = !_isUninstallMode && !string.IsNullOrWhiteSpace(_existingVersion);

            if (isUpgrade)
            {
                bool isSameVersion = string.Equals(_existingVersion, targetVersion, StringComparison.OrdinalIgnoreCase);
                UpgradeNoticeBorder.Visibility = Visibility.Visible;
                UpgradeNoticeText.Text = string.Format(
                    isSameVersion ? _strings.ReinstallNotice : _strings.UpgradeNotice,
                    _existingVersion);
                InstallStartBtn.Content = string.Format(
                    isSameVersion ? _strings.ReinstallButton : _strings.UpgradeButton,
                    targetVersion);
            }
            else
            {
                UpgradeNoticeBorder.Visibility = Visibility.Collapsed;
                InstallStartBtn.Content = _strings.InstallButton;
            }

            InstallLocationLabel.Text = _strings.InstallLocationLabel;
            BrowseBtn.Content = _strings.Browse;
            DesktopShortcutCheck.Content = _strings.CreateDesktopShortcut;
            StartMenuShortcutCheck.Content = _strings.CreateStartMenuShortcut;
            ToggleOptionsText.Text = _strings.CustomOptionsShow;
            CustomOptionsTitleText.Text = _strings.CustomOptionsTitle;
            OptionsDoneBtn.Content = _strings.DoneButton;

            UninstallTitleText.Text = _strings.UninstallTitle;
            UninstallDescText.Text = _strings.UninstallDesc;
            UninstallLocationLabel.Text = _strings.UninstallLocationLabel;
            RemoveUserDataCheck.Content = _strings.RemoveUserDataTitle;
            RemoveUserDataDescText.Text = _strings.RemoveUserDataDesc;
            UninstallCancelBtn.Content = _strings.CancelButton;
            UninstallStartBtn.Content = _strings.UninstallButton;

            ProgressTitleText.Text = _isUninstallMode ? _strings.UninstallingTitle : _strings.InstallingTitle;
            UpdateStepLabels();

            LaunchAfterFinishCheck.Content = _strings.LaunchAfterFinish;
            UpdateFinishButtonText();

            ErrorTitleText.Text = _strings.ErrorTitle;
            ErrorRetryBtn.Content = _strings.RetryButton;
            ErrorCloseBtn.Content = _strings.CloseButton;
            CopyErrorBtn.Content = _isErrorCopied ? _strings.CopiedErrorButton : _strings.CopyErrorButton;

            if (CompletePanel.Visibility == Visibility.Visible)
            {
                CompleteTitleText.Text = _isUninstallMode ? _strings.UninstallDoneTitle : _strings.InstallDoneTitle;
                CompleteDescText.Text = _isUninstallMode
                    ? _strings.UninstallDoneDesc
                    : string.Format(_strings.InstallDoneDesc, _completedInstallDir ?? InstallDirBox.Text);
            }

            UpdateCompactSummary();
        }

        private void UpdateStepLabels()
        {
            if (_strings == null) return;
            if (_isUninstallMode)
            {
                Step0Text.Text = _strings.StepUninstallClose;
                Step1Text.Text = _strings.StepUninstallFiles;
                Step2Text.Text = _strings.StepUninstallData;
                StepLine2.Visibility = Visibility.Collapsed;
                Step3Panel.Visibility = Visibility.Collapsed;
            }
            else
            {
                Step0Text.Text = _strings.StepPrepare;
                Step1Text.Text = _strings.StepExtract;
                Step2Text.Text = _strings.StepShortcuts;
                Step3Text.Text = _strings.StepRegister;
                StepLine2.Visibility = Visibility.Visible;
                Step3Panel.Visibility = Visibility.Visible;
            }
        }

        private void UpdateFinishButtonText()
        {
            if (_strings == null || FinishBtn == null) return;
            if (!_isUninstallMode && LaunchAfterFinishCheck.IsChecked == true)
            {
                FinishBtn.Content = _strings.LaunchButton;
            }
            else
            {
                FinishBtn.Content = _strings.FinishButton;
            }
        }

        private void UpdateCompactSummary()
        {
            if (_strings == null || CompactPathText == null) return;

            var currentPath = (InstallDirBox.Text ?? "").Trim();
            CompactPathText.Text = currentPath;
            CompactPathText.ToolTip = string.IsNullOrWhiteSpace(currentPath) ? null : currentPath;

            long requiredBytes = _payload != null ? _payload.UncompressedBytes : 0;
            if (requiredBytes > 0)
            {
                CompactSizeText.Text = "· " + string.Format(_strings.DiskSpaceRequired, ShellHelpers.FormatBytes(requiredBytes));
                CompactSizeText.Visibility = Visibility.Visible;
            }
            else
            {
                CompactSizeText.Visibility = Visibility.Collapsed;
            }

            if (DiskSpaceText == null) return;

            if (requiredBytes > 0 && ShellHelpers.TryGetAvailableFreeSpace(currentPath, out long freeBytes))
            {
                var reqText = ShellHelpers.FormatBytes(requiredBytes);
                var freeText = ShellHelpers.FormatBytes(freeBytes);
                DiskSpaceText.Text = string.Format(_strings.DiskSpaceSummary, reqText, freeText);
                DiskSpaceText.SetResourceReference(
                    TextBlock.ForegroundProperty,
                    freeBytes < requiredBytes ? "DangerBrush" : "FgMutedBrush");
            }
            else if (requiredBytes > 0)
            {
                DiskSpaceText.Text = string.Format(_strings.DiskSpaceRequired, ShellHelpers.FormatBytes(requiredBytes));
                DiskSpaceText.SetResourceReference(TextBlock.ForegroundProperty, "FgMutedBrush");
            }
            else
            {
                DiskSpaceText.Text = "";
            }
        }

        private void UpdateAmbientGlow(bool isDanger)
        {
            if (AmbientGlowEllipse == null) return;
            AmbientGlowEllipse.SetResourceReference(
                Shape.FillProperty,
                isDanger ? "DangerGlowBrush" : "HeroGlowBrush");
        }

        private void UpdateRemoveUserDataCardState()
        {
            if (RemoveUserDataCard == null || RemoveUserDataCheck == null) return;
            bool checkedState = RemoveUserDataCheck.IsChecked == true;
            RemoveUserDataCard.SetResourceReference(
                Border.BorderBrushProperty,
                checkedState ? "DangerBorderBrush" : "BorderDefaultBrush");
            RemoveUserDataCard.SetResourceReference(
                Border.BackgroundProperty,
                checkedState ? "DangerSoftBrush" : "BgCardBrush");
        }

        private void ShowPanel(UIElement panel, bool animate = true)
        {
            InstallConfigPanel.Visibility = panel == InstallConfigPanel ? Visibility.Visible : Visibility.Collapsed;
            UninstallConfigPanel.Visibility = panel == UninstallConfigPanel ? Visibility.Visible : Visibility.Collapsed;
            ProgressPanel.Visibility = panel == ProgressPanel ? Visibility.Visible : Visibility.Collapsed;
            CompletePanel.Visibility = panel == CompletePanel ? Visibility.Visible : Visibility.Collapsed;
            ErrorPanel.Visibility = panel == ErrorPanel ? Visibility.Visible : Visibility.Collapsed;

            bool isDanger = panel == UninstallConfigPanel || panel == ErrorPanel;
            UpdateAmbientGlow(isDanger);

            if (panel == ProgressPanel)
            {
                StartProgressAnimations();
            }
            else
            {
                StopProgressAnimations();
            }

            if (_optionsExpanded)
            {
                SetOptionsExpanded(false, animate: false);
            }

            if (animate && panel != null)
            {
                panel.BeginAnimation(OpacityProperty, null);
                panel.Opacity = 0;
                var fade = new DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(150))
                {
                    EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut }
                };
                panel.BeginAnimation(OpacityProperty, fade);
            }
            else if (panel != null)
            {
                panel.BeginAnimation(OpacityProperty, null);
                panel.Opacity = 1;
            }
        }

        private void SetOptionsExpanded(bool expanded, bool animate = true)
        {
            _optionsExpanded = expanded;
            int seq = ++_optionsAnimSeq;

            OptionsScrim.BeginAnimation(OpacityProperty, null);
            CustomOptionsSheet.BeginAnimation(OpacityProperty, null);
            OptionsSheetTransform.BeginAnimation(TranslateTransform.YProperty, null);

            if (!animate)
            {
                OptionsScrim.Opacity = expanded ? 1 : 0;
                CustomOptionsSheet.Opacity = expanded ? 1 : 0;
                OptionsSheetTransform.Y = expanded ? 0 : 26;
                OptionsOverlay.Visibility = expanded ? Visibility.Visible : Visibility.Collapsed;
                return;
            }

            if (expanded)
            {
                OptionsOverlay.Visibility = Visibility.Visible;
                OptionsScrim.Opacity = 0;
                CustomOptionsSheet.Opacity = 0;
                OptionsSheetTransform.Y = 26;

                var scrimFade = new DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(180))
                {
                    EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut }
                };
                var sheetFade = new DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(180))
                {
                    EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut }
                };
                var sheetSlide = new DoubleAnimation(26, 0, TimeSpan.FromMilliseconds(220))
                {
                    EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut }
                };

                OptionsScrim.BeginAnimation(OpacityProperty, scrimFade);
                CustomOptionsSheet.BeginAnimation(OpacityProperty, sheetFade);
                OptionsSheetTransform.BeginAnimation(TranslateTransform.YProperty, sheetSlide);
            }
            else
            {
                var scrimFade = new DoubleAnimation(OptionsScrim.Opacity, 0, TimeSpan.FromMilliseconds(150))
                {
                    EasingFunction = new CubicEase { EasingMode = EasingMode.EaseIn }
                };
                var sheetFade = new DoubleAnimation(CustomOptionsSheet.Opacity, 0, TimeSpan.FromMilliseconds(150))
                {
                    EasingFunction = new CubicEase { EasingMode = EasingMode.EaseIn }
                };
                var sheetSlide = new DoubleAnimation(OptionsSheetTransform.Y, 22, TimeSpan.FromMilliseconds(170))
                {
                    EasingFunction = new CubicEase { EasingMode = EasingMode.EaseIn }
                };
                sheetSlide.Completed += (_, __) =>
                {
                    if (seq == _optionsAnimSeq && !_optionsExpanded)
                    {
                        OptionsOverlay.Visibility = Visibility.Collapsed;
                    }
                };

                OptionsScrim.BeginAnimation(OpacityProperty, scrimFade);
                CustomOptionsSheet.BeginAnimation(OpacityProperty, sheetFade);
                OptionsSheetTransform.BeginAnimation(TranslateTransform.YProperty, sheetSlide);
            }
        }

        private void StartProgressAnimations()
        {
            var shimmer = new DoubleAnimation(-90, 420, TimeSpan.FromMilliseconds(1450))
            {
                RepeatBehavior = RepeatBehavior.Forever
            };
            ProgressShimmerTransform.BeginAnimation(TranslateTransform.XProperty, shimmer);

            var pulse = new DoubleAnimation(0.38, 0.92, TimeSpan.FromMilliseconds(1200))
            {
                AutoReverse = true,
                RepeatBehavior = RepeatBehavior.Forever,
                EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut }
            };
            ProgressGlowEllipse.BeginAnimation(OpacityProperty, pulse);
        }

        private void StopProgressAnimations()
        {
            ProgressShimmerTransform.BeginAnimation(TranslateTransform.XProperty, null);
            ProgressShimmerTransform.X = -90;
            ProgressGlowEllipse.BeginAnimation(OpacityProperty, null);
            ProgressGlowEllipse.Opacity = 0.65;
        }

        private void SetProgress(double percent, string statusText, int stepIndex)
        {
            double clamped = Math.Max(0, Math.Min(100, percent));
            ProgressStatusText.Text = statusText ?? "";
            ProgressPercentText.Text = $"{Math.Round(clamped)}%";

            double trackWidth = ProgressTrack.ActualWidth > 20 ? ProgressTrack.ActualWidth : 368;
            double targetWidth = trackWidth * (clamped / 100.0);

            if (clamped <= 0)
            {
                ProgressBarFill.BeginAnimation(WidthProperty, null);
                ProgressBarFill.Width = 0;
            }
            else
            {
                var anim = new DoubleAnimation(targetWidth, TimeSpan.FromMilliseconds(140))
                {
                    EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut }
                };
                ProgressBarFill.BeginAnimation(WidthProperty, anim);
            }

            UpdateStepIndicators(stepIndex);
        }

        private void UpdateStepIndicators(int activeStep)
        {
            var dots = new[] { Step0Dot, Step1Dot, Step2Dot, Step3Dot };
            var labels = new[] { Step0Text, Step1Text, Step2Text, Step3Text };
            var lines = new[] { StepLine0, StepLine1, StepLine2 };

            int stepCount = _isUninstallMode ? 3 : 4;
            for (int i = 0; i < stepCount; i++)
            {
                if (i < activeStep)
                {
                    dots[i].SetResourceReference(Shape.FillProperty, "SuccessBrush");
                    labels[i].SetResourceReference(TextBlock.ForegroundProperty, "FgSecondaryBrush");
                    labels[i].FontWeight = FontWeights.Normal;
                }
                else if (i == activeStep)
                {
                    dots[i].SetResourceReference(Shape.FillProperty, "AccentBrush");
                    labels[i].SetResourceReference(TextBlock.ForegroundProperty, "FgPrimaryBrush");
                    labels[i].FontWeight = FontWeights.SemiBold;
                }
                else
                {
                    dots[i].SetResourceReference(Shape.FillProperty, "TrackBrush");
                    labels[i].SetResourceReference(TextBlock.ForegroundProperty, "FgMutedBrush");
                    labels[i].FontWeight = FontWeights.Normal;
                }
            }

            for (int i = 0; i < stepCount - 1; i++)
            {
                bool completed = i < activeStep;
                lines[i].SetResourceReference(Border.BackgroundProperty, completed ? "SuccessBrush" : "BorderDefaultBrush");
                lines[i].Opacity = completed ? 0.65 : 1.0;
            }
        }

        private void ShowValidationError(string message)
        {
            ValidationErrorText.Text = message;
            ValidationErrorBorder.Visibility = Visibility.Visible;
            if (!_optionsExpanded)
            {
                SetOptionsExpanded(true, animate: true);
            }
        }

        private void ClearValidationError()
        {
            if (ValidationErrorBorder != null)
            {
                ValidationErrorBorder.Visibility = Visibility.Collapsed;
            }
        }

        private void Window_PreviewKeyDown(object sender, KeyEventArgs e)
        {
            if (e.Key == Key.Escape)
            {
                if (_optionsExpanded)
                {
                    e.Handled = true;
                    SetOptionsExpanded(false, animate: true);
                }
                else if (!_isBusy)
                {
                    e.Handled = true;
                    Close();
                }
            }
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

        private void ToggleOptionsBtn_Click(object sender, RoutedEventArgs e)
        {
            SetOptionsExpanded(!_optionsExpanded, animate: true);
        }

        private void CloseOptionsBtn_Click(object sender, RoutedEventArgs e)
        {
            SetOptionsExpanded(false, animate: true);
        }

        private void OptionsScrim_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
        {
            SetOptionsExpanded(false, animate: true);
        }

        private void InstallDirBox_TextChanged(object sender, TextChangedEventArgs e)
        {
            if (_strings == null) return;
            ClearValidationError();
            UpdateCompactSummary();
        }

        private void BrowseBtn_Click(object sender, RoutedEventArgs e)
        {
            var ownerHwnd = new WindowInteropHelper(this).Handle;
            var picked = ShellHelpers.PickFolder(_strings.FolderPickerTitle, InstallDirBox.Text, ownerHwnd);
            if (!string.IsNullOrWhiteSpace(picked))
            {
                InstallDirBox.Text = ShellHelpers.EnsureAppSubfolder(picked);
                ClearValidationError();
            }
        }

        private void RemoveUserDataCheck_Changed(object sender, RoutedEventArgs e)
        {
            UpdateRemoveUserDataCardState();
        }

        private void LaunchAfterFinishCheck_Changed(object sender, RoutedEventArgs e)
        {
            UpdateFinishButtonText();
        }

        private void CopyErrorBtn_Click(object sender, RoutedEventArgs e)
        {
            try
            {
                Clipboard.SetText(ErrorDetailText.Text ?? "");
                _isErrorCopied = true;
                CopyErrorBtn.Content = _strings.CopiedErrorButton;

                if (_copyResetTimer == null)
                {
                    _copyResetTimer = new DispatcherTimer
                    {
                        Interval = TimeSpan.FromMilliseconds(1800)
                    };
                    _copyResetTimer.Tick += (_, __) =>
                    {
                        _copyResetTimer.Stop();
                        _isErrorCopied = false;
                        if (_strings != null)
                        {
                            CopyErrorBtn.Content = _strings.CopyErrorButton;
                        }
                    };
                }
                _copyResetTimer.Stop();
                _copyResetTimer.Start();
            }
            catch
            {
                // Ignore clipboard lock errors
            }
        }

        private async void InstallStartBtn_Click(object sender, RoutedEventArgs e)
        {
            var targetDir = ShellHelpers.NormalizeDirectoryPath(InstallDirBox.Text);
            if (string.IsNullOrWhiteSpace(targetDir))
            {
                ShowValidationError(_strings.PathEmptyError);
                return;
            }

            if (!ShellHelpers.IsSafeUninstallTarget(targetDir))
            {
                targetDir = ShellHelpers.EnsureAppSubfolder(targetDir);
            }
            InstallDirBox.Text = targetDir;

            long requiredBytes = _payload != null ? _payload.UncompressedBytes : 0;
            if (requiredBytes > 0 && ShellHelpers.TryGetAvailableFreeSpace(targetDir, out long freeBytes) && freeBytes < requiredBytes)
            {
                ShowValidationError(string.Format(
                    _strings.DiskSpaceInsufficient,
                    ShellHelpers.FormatBytes(requiredBytes),
                    ShellHelpers.FormatBytes(freeBytes)));
                return;
            }

            if (!InstallerEngine.CanWriteToDirectory(targetDir))
            {
                ShowValidationError(_strings.PathWriteAccessError);
                return;
            }

            ClearValidationError();
            _isBusy = true;
            CloseBtn.IsEnabled = false;
            ShowPanel(ProgressPanel);
            ProgressTitleText.Text = _strings.InstallingTitle;
            SetProgress(2, _strings.StatusPreparing, 0);

            var progress = new Progress<ProgressInfo>(info => SetProgress(info.Percent, info.Message, info.StepIndex));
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
                UpdateFinishButtonText();
                ShowPanel(CompletePanel);
            }
            catch (Exception ex)
            {
                _isErrorCopied = false;
                CopyErrorBtn.Content = _strings.CopyErrorButton;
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
            SetProgress(5, _strings.StatusClosingRunning, 0);

            var progress = new Progress<ProgressInfo>(info => SetProgress(info.Percent, info.Message, info.StepIndex));
            try
            {
                bool removeUserData = RemoveUserDataCheck.IsChecked == true;
                await InstallerEngine.UninstallAsync(_uninstallDir, removeUserData, _strings, progress);
                CompleteTitleText.Text = _strings.UninstallDoneTitle;
                CompleteDescText.Text = _strings.UninstallDoneDesc;
                LaunchAfterFinishCheck.Visibility = Visibility.Collapsed;
                UpdateFinishButtonText();
                ShowPanel(CompletePanel);
            }
            catch (Exception ex)
            {
                _isErrorCopied = false;
                CopyErrorBtn.Content = _strings.CopyErrorButton;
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
                var appExe = System.IO.Path.Combine(_completedInstallDir, "ClearGit.exe");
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
