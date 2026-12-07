using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Threading;
using System.Windows.Forms;

static class FrameX {
    static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    static readonly string UserData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Frame X");
    static string Build;
    static string Endpoint(int port) { return "http://127.0.0.1:" + port; }
    static bool Healthy(int port) {
        try {
            var req=(HttpWebRequest)WebRequest.Create(Endpoint(port)+"/api/health");
            req.Proxy=null; req.Timeout=650;
            using(var res=req.GetResponse())
            using(var reader=new StreamReader(res.GetResponseStream()))
                return reader.ReadToEnd().Contains("\"build\":\"" + Build + "\"");
        } catch { return false; }
    }
    static bool Free(int port) {
        var listener=new TcpListener(IPAddress.Loopback,port);
        try { listener.Start(); return true; } catch(SocketException) { return false; } finally { listener.Stop(); }
    }
    static string Find(string exe, params string[] candidates) {
        foreach(var c in candidates) if(File.Exists(c)) return c;
        foreach(var dir in Environment.GetEnvironmentVariable("PATH").Split(';')) {
            if(String.IsNullOrWhiteSpace(dir)) continue;
            string p=Path.Combine(dir.Trim().Trim('"'),exe);
            if(File.Exists(p)) return p;
        }
        return null;
    }
    static string Quote(string s) { return "\"" + s.Replace("\"","\\\"") + "\""; }
    static ProcessStartInfo NodeCommand(string script, string args) {
        string node=Find("node.exe",Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"nodejs","node.exe"));
        if(node==null)throw new Exception("Node.js is missing from this computer.");
        var si=new ProcessStartInfo(node,Quote(Path.Combine(Root,script))+" "+args);
        si.WorkingDirectory=Root; si.UseShellExecute=false; si.CreateNoWindow=true; si.WindowStyle=ProcessWindowStyle.Hidden;
        return si;
    }
    static string CurrentBuild() {
        var si=NodeCommand("frame-x.mjs","--version");
        si.RedirectStandardOutput=true;
        using(var child=Process.Start(si)) {
            string build=child.StandardOutput.ReadToEnd().Trim();
            child.WaitForExit();
            if(child.ExitCode!=0||build.Length==0)throw new Exception("Could not read the Frame X application version.");
            return build;
        }
    }
    static void LaunchAndWait(int port) {
        Process.Start(NodeCommand("desktop.mjs",port.ToString()));
        var timer=Stopwatch.StartNew();
        while(!Healthy(port)&&timer.ElapsedMilliseconds<30000) Thread.Sleep(150);
        if(!Healthy(port))throw new Exception("The local editor did not start. See "+Path.Combine(UserData,"startup.log"));
    }
    static void OpenEditor(int port) {
        string url=Endpoint(port)+"/";
        string app=Find("msedge.exe",Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),"Microsoft","Edge","Application","msedge.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"Google","Chrome","Application","chrome.exe"));
        if(app==null)Process.Start(new ProcessStartInfo(url){UseShellExecute=true});
        else Process.Start(new ProcessStartInfo(app,"--app="+Quote(url)+" --no-first-run"){UseShellExecute=false});
    }
    [STAThread] static void Main() {
        try {
            Directory.CreateDirectory(UserData);
            Build=CurrentBuild();
            int port=4307;
            using(var mutex=new Mutex(false,"Local\\ORX-Frame-X-Launcher")) {
                try { if(!mutex.WaitOne(45000))throw new Exception("Another Frame X launch is still in progress."); } catch(AbandonedMutexException) {}
                try {
                    string state=Path.Combine(UserData,"port.txt");int saved;
                    if(File.Exists(state)&&Int32.TryParse(File.ReadAllText(state),out saved)&&saved>=4307&&saved<4340&&(Healthy(saved)||Free(saved))) {
                        port=saved;
                        if(!Healthy(port)) LaunchAndWait(port);
                    }
                    else {
                        for(;port<4340;port++) if(Healthy(port)||Free(port))break;
                        if(port==4340)throw new Exception("No local editor port is free.");
                        if(!Healthy(port)) {
                            LaunchAndWait(port);
                        }
                        File.WriteAllText(state,port.ToString());
                    }
                } finally {mutex.ReleaseMutex();}
            }
            OpenEditor(port);
        } catch(Exception e) { MessageBox.Show(e.Message,"Frame X",MessageBoxButtons.OK,MessageBoxIcon.Error); }
    }
}
