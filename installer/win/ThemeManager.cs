using System;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using Microsoft.Win32;

namespace ClearGitSetup
{
    public static class ThemeManager
    {
        private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
        private const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
        private const int DWMWCP_ROUND = 2;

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
                DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, ref darkFlag, Marshal.SizeOf(typeof(int)));

                int corner = DWMWCP_ROUND;
                DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, ref corner, Marshal.SizeOf(typeof(int)));
            }
            catch
            {
                // Ignore on older Windows builds that do not support DWM corner/dark attributes
            }
        }

        private static void ApplyPalette(bool isDark)
        {
            var res = Application.Current?.Resources;
            if (res == null) return;

            if (isDark)
            {
                SetBrush(res, "BgAppBrush", "#0C0D10");
                SetBrush(res, "BgSurfaceBrush", "#13151B");
                SetBrush(res, "BgCardBrush", "#181B23");
                SetBrush(res, "BgHoverBrush", "#222633");
                SetBrush(res, "BgInputBrush", "#0E1016");
                SetBrush(res, "BorderSubtleBrush", "#222633");
                SetBrush(res, "BorderDefaultBrush", "#2E3344");
                SetBrush(res, "FgPrimaryBrush", "#F3F4F6");
                SetBrush(res, "FgSecondaryBrush", "#B4BAC8");
                SetBrush(res, "FgMutedBrush", "#7F879A");
                SetBrush(res, "AccentBrush", "#6366F1");
                SetBrush(res, "AccentHoverBrush", "#5457E5");
                SetBrush(res, "AccentSoftBrush", "#1F2244");
                SetBrush(res, "SuccessBrush", "#22C55E");
                SetBrush(res, "SuccessSoftBrush", "#142B1E");
                SetBrush(res, "DangerBrush", "#EF4444");
                SetBrush(res, "DangerHoverBrush", "#DC2626");
                SetBrush(res, "DangerSoftBrush", "#2D161A");
                SetBrush(res, "TrackBrush", "#252936");
            }
            else
            {
                SetBrush(res, "BgAppBrush", "#FFFFFF");
                SetBrush(res, "BgSurfaceBrush", "#F7F8FA");
                SetBrush(res, "BgCardBrush", "#F3F5F9");
                SetBrush(res, "BgHoverBrush", "#E8ECF3");
                SetBrush(res, "BgInputBrush", "#FFFFFF");
                SetBrush(res, "BorderSubtleBrush", "#E5E8EF");
                SetBrush(res, "BorderDefaultBrush", "#D4D9E4");
                SetBrush(res, "FgPrimaryBrush", "#111827");
                SetBrush(res, "FgSecondaryBrush", "#4B5563");
                SetBrush(res, "FgMutedBrush", "#6B7280");
                SetBrush(res, "AccentBrush", "#4F46E5");
                SetBrush(res, "AccentHoverBrush", "#4338CA");
                SetBrush(res, "AccentSoftBrush", "#EEF2FF");
                SetBrush(res, "SuccessBrush", "#16A34A");
                SetBrush(res, "SuccessSoftBrush", "#DCFCE7");
                SetBrush(res, "DangerBrush", "#DC2626");
                SetBrush(res, "DangerHoverBrush", "#B91C1C");
                SetBrush(res, "DangerSoftBrush", "#FEE2E2");
                SetBrush(res, "TrackBrush", "#E2E6F0");
            }
        }

        private static void SetBrush(ResourceDictionary res, string key, string hex)
        {
            var color = (Color)ColorConverter.ConvertFromString(hex);
            var brush = new SolidColorBrush(color);
            brush.Freeze();
            res[key] = brush;
        }
    }
}
