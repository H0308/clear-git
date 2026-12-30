using System;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Shell;
using Microsoft.Win32;

namespace ClearGitSetup
{
    public static class ThemeManager
    {
        private const int DWMWA_USE_IMMERSIVE_DARK_MODE_BEFORE_20H1 = 19;
        private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
        private const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
        private const int DWMWA_SYSTEMBACKDROP_TYPE = 38;
        private const int DWMWCP_ROUND = 2;
        private const int DWMSBT_MAINWINDOW = 2; // Mica

        private static bool _isMicaActive;

        public static bool IsMicaActive => _isMicaActive;

        [DllImport("dwmapi.dll", PreserveSig = true)]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        public static bool IsSystemDarkMode()
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"))
                {
                    if (key != null)
                    {
                        var val = key.GetValue("AppsUseLightTheme");
                        if (val is int i)
                        {
                            return i == 0;
                        }
                    }
                }
            }
            catch
            {
                // Default to dark theme if registry lookup fails
            }
            return true;
        }

        public static void ApplySystemTheme(Window window = null)
        {
            var isDark = IsSystemDarkMode();
            ApplyPalette(isDark);
            if (window != null)
            {
                ApplyWindowFrame(window, isDark);
            }
        }

        public static void ApplyWindowFrame(Window window, bool isDark)
        {
            try
            {
                var hwnd = new WindowInteropHelper(window).Handle;
                if (hwnd == IntPtr.Zero) return;

                int darkFlag = isDark ? 1 : 0;
                int darkHr = DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, ref darkFlag, Marshal.SizeOf(typeof(int)));
                if (darkHr != 0)
                {
                    DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE_BEFORE_20H1, ref darkFlag, Marshal.SizeOf(typeof(int)));
                }

                int corner = DWMWCP_ROUND;
                DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, ref corner, Marshal.SizeOf(typeof(int)));

                bool micaApplied = false;
                if (Environment.OSVersion.Version.Build >= 22621 && !SystemParameters.HighContrast)
                {
                    int micaType = DWMSBT_MAINWINDOW;
                    int micaHr = DwmSetWindowAttribute(hwnd, DWMWA_SYSTEMBACKDROP_TYPE, ref micaType, Marshal.SizeOf(typeof(int)));
                    micaApplied = (micaHr == 0);
                }

                _isMicaActive = micaApplied;

                var chrome = WindowChrome.GetWindowChrome(window);
                var outerFrame = window.FindName("OuterFrameBorder") as Border;

                if (micaApplied)
                {
                    if (chrome != null)
                    {
                        chrome.GlassFrameThickness = new Thickness(-1);
                    }
                    var source = HwndSource.FromHwnd(hwnd);
                    if (source?.CompositionTarget != null)
                    {
                        source.CompositionTarget.BackgroundColor = Colors.Transparent;
                    }
                    window.Background = Brushes.Transparent;
                    if (outerFrame != null)
                    {
                        outerFrame.BorderThickness = new Thickness(0);
                    }
                }
                else
                {
                    if (chrome != null)
                    {
                        chrome.GlassFrameThickness = new Thickness(0, 0, 0, 1);
                    }
                    window.SetResourceReference(Control.BackgroundProperty, "BgAppBrush");
                    if (outerFrame != null)
                    {
                        outerFrame.BorderThickness = new Thickness(1);
                    }
                }

                ApplyPalette(isDark);
            }
            catch
            {
                _isMicaActive = false;
                // Keep safe fallback on older Windows builds
            }
        }

        private static void ApplyPalette(bool isDark)
        {
            var res = Application.Current?.Resources;
            if (res == null) return;

            if (isDark)
            {
                SetBrush(res, "WindowBackdropBrush", _isMicaActive ? "#5C0C0D10" : "#0C0D10");
                SetBrush(res, "BgAppBrush", "#0C0D10");
                SetBrush(res, "BgSurfaceBrush", _isMicaActive ? "#78151820" : "#151820");
                SetBrush(res, "BgCardBrush", _isMicaActive ? "#12FFFFFF" : "#151820");
                SetBrush(res, "BgSheetBrush", "#161922");
                SetBrush(res, "ScrimBrush", "#7A000000");
                SetBrush(res, "BgHoverBrush", "#0DFFFFFF");
                SetBrush(res, "BgPressedBrush", "#16FFFFFF");
                SetBrush(res, "BgInputBrush", "#5C07080B");
                SetBrush(res, "BorderSubtleBrush", "#14FFFFFF");
                SetBrush(res, "BorderDefaultBrush", "#21FFFFFF");
                SetBrush(res, "BorderFocusBrush", "#6C7BF0");
                SetBrush(res, "FgPrimaryBrush", "#ECEEF2");
                SetBrush(res, "FgSecondaryBrush", "#A1A7B5");
                SetBrush(res, "FgMutedBrush", "#6E7585");
                SetBrush(res, "AccentBrush", "#6C7BF0");
                SetBrush(res, "AccentHoverBrush", "#7D8BF5");
                SetBrush(res, "AccentPressedBrush", "#5A68DC");
                SetBrush(res, "AccentSoftBrush", "#296C7BF0");
                SetBrush(res, "AccentBorderBrush", "#4D6C7BF0");
                SetColor(res, "AccentGradientStart", "#7D8BF5");
                SetColor(res, "AccentGradientEnd", "#5664D2");
                SetLinearBrush(res, "AccentGradientBrush", "#7D8BF5", "#5664D2", true);
                SetLinearBrush(res, "AccentButtonBrush", "#7786F4", "#5C6BDD", false);
                SetLinearBrush(res, "AccentButtonHoverBrush", "#8895F8", "#6C7BF0", false);
                SetLinearBrush(res, "AccentButtonPressedBrush", "#6170E2", "#505FC9", false);
                SetBrush(res, "AmbientLineBrush", "#ECEEF2");
                SetGlowBrush(res, "HeroGlowBrush", "#386C7BF0", "#146C7BF0", "#006C7BF0");
                SetGlowBrush(res, "DangerGlowBrush", "#32F85149", "#12F85149", "#00F85149");
                SetBrush(res, "SuccessBrush", "#3FB950");
                SetBrush(res, "SuccessSoftBrush", "#243FB950");
                SetBrush(res, "SuccessBorderBrush", "#473FB950");
                SetBrush(res, "DangerBrush", "#F85149");
                SetBrush(res, "DangerHoverBrush", "#FF6B63");
                SetBrush(res, "DangerPressedBrush", "#D0443D");
                SetBrush(res, "DangerSoftBrush", "#24F85149");
                SetBrush(res, "DangerBorderBrush", "#47F85149");
                SetBrush(res, "TrackBrush", "#1AFFFFFF");
            }
            else
            {
                SetBrush(res, "WindowBackdropBrush", _isMicaActive ? "#78FFFFFF" : "#FAFBFC");
                SetBrush(res, "BgAppBrush", "#FAFBFC");
                SetBrush(res, "BgSurfaceBrush", _isMicaActive ? "#A6FFFFFF" : "#FFFFFF");
                SetBrush(res, "BgCardBrush", _isMicaActive ? "#94FFFFFF" : "#FFFFFF");
                SetBrush(res, "BgSheetBrush", "#FFFFFF");
                SetBrush(res, "ScrimBrush", "#2E0F172A");
                SetBrush(res, "BgHoverBrush", "#0C0F172A");
                SetBrush(res, "BgPressedBrush", "#160F172A");
                SetBrush(res, "BgInputBrush", "#CCFFFFFF");
                SetBrush(res, "BorderSubtleBrush", "#140F172A");
                SetBrush(res, "BorderDefaultBrush", "#210F172A");
                SetBrush(res, "BorderFocusBrush", "#4F46E5");
                SetBrush(res, "FgPrimaryBrush", "#111827");
                SetBrush(res, "FgSecondaryBrush", "#4B5563");
                SetBrush(res, "FgMutedBrush", "#6B7280");
                SetBrush(res, "AccentBrush", "#4F46E5");
                SetBrush(res, "AccentHoverBrush", "#4338CA");
                SetBrush(res, "AccentPressedBrush", "#3730A3");
                SetBrush(res, "AccentSoftBrush", "#1A4F46E5");
                SetBrush(res, "AccentBorderBrush", "#3B4F46E5");
                SetColor(res, "AccentGradientStart", "#6366F1");
                SetColor(res, "AccentGradientEnd", "#4338CA");
                SetLinearBrush(res, "AccentGradientBrush", "#6366F1", "#4338CA", true);
                SetLinearBrush(res, "AccentButtonBrush", "#5B54EC", "#473ED8", false);
                SetLinearBrush(res, "AccentButtonHoverBrush", "#6B65F1", "#4F46E5", false);
                SetLinearBrush(res, "AccentButtonPressedBrush", "#4840DB", "#3A32C2", false);
                SetBrush(res, "AmbientLineBrush", "#111827");
                SetGlowBrush(res, "HeroGlowBrush", "#264F46E5", "#0C4F46E5", "#004F46E5");
                SetGlowBrush(res, "DangerGlowBrush", "#20CF222E", "#0ACF222E", "#00CF222E");
                SetBrush(res, "SuccessBrush", "#1A7F37");
                SetBrush(res, "SuccessSoftBrush", "#1C1A7F37");
                SetBrush(res, "SuccessBorderBrush", "#3B1A7F37");
                SetBrush(res, "DangerBrush", "#CF222E");
                SetBrush(res, "DangerHoverBrush", "#B61E29");
                SetBrush(res, "DangerPressedBrush", "#9E1923");
                SetBrush(res, "DangerSoftBrush", "#1ACF222E");
                SetBrush(res, "DangerBorderBrush", "#3BCF222E");
                SetBrush(res, "TrackBrush", "#160F172A");
            }
        }

        private static void SetBrush(ResourceDictionary res, string key, string hex)
        {
            var color = (Color)ColorConverter.ConvertFromString(hex);
            var brush = new SolidColorBrush(color);
            brush.Freeze();
            res[key] = brush;
        }

        private static void SetColor(ResourceDictionary res, string key, string hex)
        {
            res[key] = (Color)ColorConverter.ConvertFromString(hex);
        }

        private static void SetLinearBrush(ResourceDictionary res, string key, string startHex, string endHex, bool diagonal)
        {
            var brush = new LinearGradientBrush
            {
                StartPoint = new Point(0, 0),
                EndPoint = diagonal ? new Point(1, 1) : new Point(0, 1)
            };
            brush.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString(startHex), 0.0));
            brush.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString(endHex), 1.0));
            brush.Freeze();
            res[key] = brush;
        }

        private static void SetGlowBrush(ResourceDictionary res, string key, string innerHex, string midHex, string outerHex)
        {
            var brush = new RadialGradientBrush
            {
                Center = new Point(0.5, 0.5),
                GradientOrigin = new Point(0.5, 0.5),
                RadiusX = 0.5,
                RadiusY = 0.5
            };
            brush.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString(innerHex), 0.0));
            brush.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString(midHex), 0.5));
            brush.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString(outerHex), 1.0));
            brush.Freeze();
            res[key] = brush;
        }
    }
}
