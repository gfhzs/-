// 星海云乐 · Starcloud Music — tiny Win32 launcher.
// Starts the bundled Electron runtime (StarcloudMusicCore.exe) with a clean
// environment, detached from any parent shell/job, and without a console window.
using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Windows.Forms;

namespace StarcloudMusic
{
    internal static class Launcher
    {
        [STAThread]
        private static int Main(string[] args)
        {
            try
            {
                string baseDir = AppDomain.CurrentDomain.BaseDirectory;
                string core = Path.Combine(baseDir, "StarcloudMusicCore.exe");
                if (!File.Exists(core))
                {
                    MessageBox.Show(
                        "未找到 StarcloudMusicCore.exe。\n请保持 runtime\\StarcloudMusic 目录完整，或重新运行安装/构建脚本。",
                        "星海云乐 · 启动失败",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error);
                    return 1;
                }

                var psi = new ProcessStartInfo();
                psi.FileName = core;
                psi.WorkingDirectory = baseDir;
                psi.UseShellExecute = false;

                // Always run the local, bundled Chromium with --no-sandbox on this
                // portable build: the app only loads local files, and sandboxed
                // startup is unreliable in some Windows/RDP/agent environments.
                string extra = "--no-sandbox";
                if (Environment.GetEnvironmentVariable("STARCLOUD_USE_SANDBOX") == "1")
                {
                    extra = "";
                }
                var sb = new StringBuilder();
                if (extra.Length > 0) sb.Append(extra);
                foreach (string a in args)
                {
                    if (sb.Length > 0) sb.Append(' ');
                    sb.Append(QuoteArg(a));
                }
                psi.Arguments = sb.ToString();

                // Do not inherit ELECTRON_RUN_AS_NODE from host tools (DSH etc.).
                try { psi.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE"); } catch { }
                try { psi.EnvironmentVariables["STARCLOUD_LAUNCHER"] = "1"; } catch { }

                Process.Start(psi);
                return 0;
            }
            catch (Exception ex)
            {
                try
                {
                    MessageBox.Show(
                        "启动星海云乐失败：\n" + ex.Message,
                        "星海云乐 · 启动失败",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error);
                }
                catch { }
                return 1;
            }
        }

        private static string QuoteArg(string a)
        {
            if (string.IsNullOrEmpty(a)) return "\"\"";
            if (a.IndexOfAny(new[] { ' ', '\t', '"' }) < 0) return a;
            return "\"" + a.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"";
        }
    }
}
