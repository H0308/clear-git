using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace ClearGitSetup
{
    public sealed class PayloadDescriptor
    {
        public string ExePath { get; set; }
        public long PayloadOffset { get; set; }
        public long PayloadLength { get; set; }
        public string Version { get; set; }
        public long UncompressedBytes { get; set; }
    }

    public sealed class InstallOptions
    {
        public string InstallDir { get; set; }
        public bool CreateDesktopShortcut { get; set; }
        public bool CreateStartMenuShortcut { get; set; }
    }

    public sealed class ProgressInfo
    {
        public double Percent { get; set; }
        public string Message { get; set; }
        public int StepIndex { get; set; }
    }

    public static class InstallerEngine
    {
        private static readonly byte[] FooterMagic = Encoding.ASCII.GetBytes("CGZIP001");
        private const int FooterSize = 16;

        public static string GetCurrentExePath()
        {
            return Assembly.GetExecutingAssembly().Location;
        }

        public static PayloadDescriptor InspectEmbeddedPayload()
        {
            var exePath = GetCurrentExePath();
            if (string.IsNullOrEmpty(exePath) || !File.Exists(exePath)) return null;

            using (var fs = new FileStream(exePath, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                if (fs.Length <= FooterSize) return null;

                fs.Seek(-FooterSize, SeekOrigin.End);
                var footer = new byte[FooterSize];
                if (fs.Read(footer, 0, FooterSize) != FooterSize) return null;

                for (int i = 0; i < FooterMagic.Length; i++)
                {
                    if (footer[i] != FooterMagic[i]) return null;
                }

                long offset = BitConverter.ToInt64(footer, 8);
                long length = fs.Length - FooterSize - offset;
                if (offset <= 0 || length <= 0) return null;

                string version = ReadArchiveMetadata(fs, offset, length, out long uncompressedBytes);
                return new PayloadDescriptor
                {
                    ExePath = exePath,
                    PayloadOffset = offset,
                    PayloadLength = length,
                    Version = version,
                    UncompressedBytes = uncompressedBytes
                };
            }
        }

        private static string ReadArchiveMetadata(Stream baseStream, long offset, long length, out long uncompressedBytes)
        {
            uncompressedBytes = 0;
            try
            {
                using (var sub = new ReadOnlySubStream(baseStream, offset, length))
                using (var archive = new ZipArchive(sub, ZipArchiveMode.Read, true))
                {
                    string version = null;
                    long totalBytes = 0;
                    foreach (var entry in archive.Entries)
                    {
                        if (string.Equals(entry.FullName, "installer-meta.txt", StringComparison.OrdinalIgnoreCase))
                        {
                            using (var reader = new StreamReader(entry.Open(), Encoding.UTF8))
                            {
                                var text = reader.ReadToEnd().Trim();
                                if (!string.IsNullOrEmpty(text)) version = text;
                            }
                        }
                        else if (!string.IsNullOrEmpty(entry.Name))
                        {
                            totalBytes += entry.Length;
                        }
                    }

                    uncompressedBytes = totalBytes;
                    if (!string.IsNullOrEmpty(version)) return version;
                }
            }
            catch
            {
                // Fall back to assembly version
            }

            var asmVer = Assembly.GetExecutingAssembly().GetName().Version;
            return asmVer != null ? $"{asmVer.Major}.{asmVer.Minor}.{asmVer.Build}" : "0.1.0";
        }

        public static bool CanWriteToDirectory(string dir)
        {
            try
            {
                Directory.CreateDirectory(dir);
                var probe = Path.Combine(dir, ".cleargit-write-test-" + Guid.NewGuid().ToString("N"));
                File.WriteAllText(probe, "ok");
                File.Delete(probe);
                return true;
            }
            catch
            {
                return false;
            }
        }

        private static void CloseRunningApp(string installDir)
        {
            var processes = Process.GetProcessesByName("ClearGit");
            foreach (var proc in processes)
            {
                try
                {
                    proc.CloseMainWindow();
                    if (!proc.WaitForExit(3500))
                    {
                        proc.Kill();
                        proc.WaitForExit(2000);
                    }
                }
                catch
                {
                    // Process may have already exited
                }
                finally
                {
                    proc.Dispose();
                }
            }
            Thread.Sleep(250);
        }

        public static Task InstallAsync(
            PayloadDescriptor payload,
            InstallOptions options,
            Strings strings,
            IProgress<ProgressInfo> progress)
        {
            return Task.Run(() =>
            {
                var installDir = ShellHelpers.NormalizeDirectoryPath(options.InstallDir);
                if (!ShellHelpers.IsSafeUninstallTarget(installDir))
                {
                    installDir = ShellHelpers.EnsureAppSubfolder(installDir);
                }

                progress?.Report(new ProgressInfo { Percent = 4, Message = strings.StatusClosingRunning, StepIndex = 0 });
                CloseRunningApp(installDir);

                progress?.Report(new ProgressInfo { Percent = 8, Message = strings.StatusPreparing, StepIndex = 0 });
                Directory.CreateDirectory(installDir);

                long totalBytesExtracted = 0;

                using (var fs = new FileStream(payload.ExePath, FileMode.Open, FileAccess.Read, FileShare.Read))
                using (var sub = new ReadOnlySubStream(fs, payload.PayloadOffset, payload.PayloadLength))
                using (var archive = new ZipArchive(sub, ZipArchiveMode.Read, false))
                {
                    int totalEntries = Math.Max(1, archive.Entries.Count);
                    int processed = 0;
                    string fullDestRoot = Path.GetFullPath(installDir) + Path.DirectorySeparatorChar;

                    foreach (var entry in archive.Entries)
                    {
                        processed++;
                        if (string.Equals(entry.FullName, "installer-meta.txt", StringComparison.OrdinalIgnoreCase))
                        {
                            continue;
                        }

                        var relativePath = entry.FullName.Replace('/', Path.DirectorySeparatorChar);
                        var targetPath = Path.GetFullPath(Path.Combine(installDir, relativePath));
                        if (!targetPath.StartsWith(fullDestRoot, StringComparison.OrdinalIgnoreCase))
                        {
                            continue;
                        }

                        if (string.IsNullOrEmpty(entry.Name))
                        {
                            Directory.CreateDirectory(targetPath);
                        }
                        else
                        {
                            var parent = Path.GetDirectoryName(targetPath);
                            if (!string.IsNullOrEmpty(parent))
                            {
                                Directory.CreateDirectory(parent);
                            }

                            ExtractEntryWithRetry(entry, targetPath);
                            totalBytesExtracted += entry.Length;
                        }

                        if (processed % 8 == 0 || processed == totalEntries)
                        {
                            double pct = 10.0 + (80.0 * processed / totalEntries);
                            progress?.Report(new ProgressInfo
                            {
                                Percent = pct,
                                Message = string.Format(strings.StatusExtracting, processed, totalEntries),
                                StepIndex = 1
                            });
                        }
                    }

                    progress?.Report(new ProgressInfo { Percent = 92, Message = strings.StatusShortcuts, StepIndex = 2 });
                    WriteUninstallerStub(fs, payload.PayloadOffset, Path.Combine(installDir, "Uninstall ClearGit.exe"));
                }

                var appExe = Path.Combine(installDir, "ClearGit.exe");
                if (!File.Exists(appExe))
                {
                    throw new IOException("ClearGit.exe was not found after extraction: " + appExe);
                }
                if (options.CreateDesktopShortcut)
                {
                    ShellHelpers.CreateShortcut(ShellHelpers.GetDesktopShortcutPath(), appExe, installDir, "ClearGit");
                }
                if (options.CreateStartMenuShortcut)
                {
                    ShellHelpers.CreateShortcut(ShellHelpers.GetStartMenuShortcutPath(), appExe, installDir, "ClearGit");
                }

                progress?.Report(new ProgressInfo { Percent = 97, Message = strings.StatusRegistering, StepIndex = 3 });
                ShellHelpers.RegisterUninstallEntry(installDir, payload.Version, totalBytesExtracted / 1024);

                progress?.Report(new ProgressInfo { Percent = 100, Message = strings.InstallDoneTitle, StepIndex = 4 });
            });
        }

        private static void ExtractEntryWithRetry(ZipArchiveEntry entry, string targetPath)
        {
            for (int attempt = 0; attempt < 4; attempt++)
            {
                try
                {
                    using (var src = entry.Open())
                    using (var dst = new FileStream(targetPath, FileMode.Create, FileAccess.Write, FileShare.None))
                    {
                        src.CopyTo(dst);
                    }
                    return;
                }
                catch (IOException) when (attempt < 3)
                {
                    Thread.Sleep(300 * (attempt + 1));
                }
            }
        }

        private static void WriteUninstallerStub(FileStream sourceStream, long stubLength, string destinationPath)
        {
            sourceStream.Seek(0, SeekOrigin.Begin);
            using (var dst = new FileStream(destinationPath, FileMode.Create, FileAccess.Write, FileShare.None))
            {
                var buffer = new byte[65536];
                long remaining = stubLength;
                while (remaining > 0)
                {
                    int toRead = (int)Math.Min(buffer.Length, remaining);
                    int read = sourceStream.Read(buffer, 0, toRead);
                    if (read <= 0) break;
                    dst.Write(buffer, 0, read);
                    remaining -= read;
                }
            }
        }

        public static Task UninstallAsync(
            string installDir,
            bool removeUserData,
            Strings strings,
            IProgress<ProgressInfo> progress)
        {
            return Task.Run(() =>
            {
                progress?.Report(new ProgressInfo { Percent = 10, Message = strings.StatusClosingRunning, StepIndex = 0 });
                CloseRunningApp(installDir);

                progress?.Report(new ProgressInfo { Percent = 30, Message = strings.StatusRemovingFiles, StepIndex = 1 });
                ShellHelpers.DeleteFileSafe(ShellHelpers.GetDesktopShortcutPath());

                var startMenuShortcut = ShellHelpers.GetStartMenuShortcutPath();
                ShellHelpers.DeleteFileSafe(startMenuShortcut);
                var startMenuDir = Path.GetDirectoryName(startMenuShortcut);
                ShellHelpers.DeleteDirectorySafe(startMenuDir);

                ShellHelpers.RemoveUninstallEntry();

                if (ShellHelpers.IsSafeUninstallTarget(installDir) && Directory.Exists(installDir))
                {
                    var normalizedInstallDir = ShellHelpers.NormalizeDirectoryPath(installDir);
                    var currentExe = Path.GetFullPath(GetCurrentExePath());
                    foreach (var file in Directory.GetFiles(normalizedInstallDir, "*", SearchOption.AllDirectories))
                    {
                        if (string.Equals(Path.GetFullPath(file), currentExe, StringComparison.OrdinalIgnoreCase))
                        {
                            continue;
                        }
                        ShellHelpers.DeleteFileSafe(file);
                    }

                    // Remove empty subdirectories bottom-up
                    var dirs = Directory.GetDirectories(normalizedInstallDir, "*", SearchOption.AllDirectories);
                    Array.Sort(dirs, (a, b) => b.Length.CompareTo(a.Length));
                    foreach (var dir in dirs)
                    {
                        ShellHelpers.DeleteDirectorySafe(dir);
                    }

                    ShellHelpers.DeleteDirectorySafe(normalizedInstallDir);
                }

                if (removeUserData)
                {
                    progress?.Report(new ProgressInfo { Percent = 78, Message = strings.StatusRemovingUserData, StepIndex = 2 });
                    var roaming = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
                    var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                    ShellHelpers.DeleteDirectorySafe(Path.Combine(roaming, "ClearGit"));
                    ShellHelpers.DeleteDirectorySafe(Path.Combine(roaming, "cleargit"));
                    ShellHelpers.DeleteDirectorySafe(Path.Combine(local, "ClearGit"));
                    ShellHelpers.DeleteDirectorySafe(Path.Combine(local, "cleargit"));
                    ShellHelpers.DeleteDirectorySafe(Path.Combine(local, "cleargit-updater"));
                }

                progress?.Report(new ProgressInfo { Percent = 100, Message = strings.UninstallDoneTitle, StepIndex = 3 });
            });
        }
    }

    internal sealed class ReadOnlySubStream : Stream
    {
        private readonly Stream _baseStream;
        private readonly long _offset;
        private readonly long _length;
        private long _position;

        public ReadOnlySubStream(Stream baseStream, long offset, long length)
        {
            _baseStream = baseStream;
            _offset = offset;
            _length = length;
            _position = 0;
        }

        public override bool CanRead => true;
        public override bool CanSeek => true;
        public override bool CanWrite => false;
        public override long Length => _length;

        public override long Position
        {
            get => _position;
            set => Seek(value, SeekOrigin.Begin);
        }

        public override int Read(byte[] buffer, int offset, int count)
        {
            long remaining = _length - _position;
            if (remaining <= 0) return 0;
            int toRead = (int)Math.Min(count, remaining);
            _baseStream.Seek(_offset + _position, SeekOrigin.Begin);
            int read = _baseStream.Read(buffer, offset, toRead);
            _position += read;
            return read;
        }

        public override long Seek(long offset, SeekOrigin origin)
        {
            long next;
            switch (origin)
            {
                case SeekOrigin.Begin:
                    next = offset;
                    break;
                case SeekOrigin.Current:
                    next = _position + offset;
                    break;
                case SeekOrigin.End:
                    next = _length + offset;
                    break;
                default:
                    throw new ArgumentOutOfRangeException(nameof(origin));
            }

            if (next < 0) next = 0;
            if (next > _length) next = _length;
            _position = next;
            return _position;
        }

        public override void Flush() { }
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }
}
