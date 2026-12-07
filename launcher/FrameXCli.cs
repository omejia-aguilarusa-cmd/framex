using System;
using System.Diagnostics;
using System.IO;
using System.Text;

class FrameXCli {
    // Match Windows argv quoting, including embedded quotes and trailing backslashes.
    static string Quote(string value) {
        var text = new StringBuilder("\""); int slash = 0;
        foreach (char c in value) {
            if (c == '\\') { slash++; continue; }
            text.Append('\\', c == '"' ? 2 * slash + 1 : slash);
            text.Append(c); slash = 0;
        }
        return text.Append('\\', 2 * slash).Append('"').ToString();
    }
    static int Main(string[] args) {
        try {
            var profile = Environment.GetEnvironmentVariable("USERPROFILE") ?? Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            var app = Environment.GetEnvironmentVariable("FRAME_X_HOME") ?? AppDomain.CurrentDomain.BaseDirectory;
            var script = Path.Combine(app, "frame-x.mjs");
            if (!File.Exists(script)) script = Path.Combine(profile, "ORX-Videos", "Frame X", "frame-x.mjs");
            var command = new StringBuilder(Quote(script));
            foreach (var arg in args) command.Append(" ").Append(Quote(arg));
            var start = new ProcessStartInfo("node.exe", command.ToString()) { UseShellExecute = false };
            start.EnvironmentVariables["PATH"] = Path.GetDirectoryName(script) + Path.PathSeparator + Environment.GetEnvironmentVariable("PATH");
            using (var child = Process.Start(start)) { child.WaitForExit(); return child.ExitCode; }
        } catch (Exception e) { Console.Error.WriteLine(e.Message); return 1; }
    }
}
