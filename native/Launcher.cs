using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

public class Launcher : Form
{
    readonly string folder=AppDomain.CurrentDomain.BaseDirectory;
    readonly TextBox log=new TextBox();
    readonly Button manage=new Button();
    readonly Label state=new Label();
    readonly bool background;
    readonly string[] serviceArguments;
    readonly string dataFolder;
    readonly EventWaitHandle openEvent;
    readonly EventWaitHandle stopEvent;
    bool showRequested;
    bool openRequested;
    Process server;
    bool stopping=false;
    bool ready=false;
    NotifyIcon tray;
    readonly System.Windows.Forms.Timer detector=new System.Windows.Forms.Timer();
    public Launcher(bool silent, string[] arguments, string dataDirectory, EventWaitHandle open, EventWaitHandle stopSignal) {
        background=silent; serviceArguments=arguments; dataFolder=dataDirectory; openEvent=open; stopEvent=stopSignal;
        ShowInTaskbar=!background;
        Text="轻触 · 局域网触控板服务"; Size=new Size(720,430); StartPosition=FormStartPosition.CenterScreen;
        Icon=System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Font=new Font("Microsoft YaHei UI",10); BackColor=Color.FromArgb(24,38,48); ForeColor=Color.White;
        state.Text="正在启动本地服务…"; state.SetBounds(24,20,640,38); state.Font=new Font(Font.FontFamily,16); Controls.Add(state);
        log.Multiline=true; log.ReadOnly=true; log.ScrollBars=ScrollBars.Vertical; log.SetBounds(24,72,650,230); log.Anchor=AnchorStyles.Top|AnchorStyles.Bottom|AnchorStyles.Left|AnchorStyles.Right; log.BackColor=Color.FromArgb(16,25,33); log.ForeColor=Color.White; Controls.Add(log);
        manage.Text="打开管理界面"; manage.SetBounds(24,320,175,46); manage.Anchor=AnchorStyles.Bottom|AnchorStyles.Left; manage.Enabled=false; manage.Click+=delegate { OpenManager(); }; Controls.Add(manage);
        var stop=new Button { Text="停止服务并退出" }; stop.SetBounds(215,320,175,46); stop.Anchor=AnchorStyles.Bottom|AnchorStyles.Left; stop.Click+=delegate { Close(); }; Controls.Add(stop);
        tray=new NotifyIcon { Icon=Icon, Text="轻触局域网触控板", Visible=true };
        tray.DoubleClick+=delegate { OpenManager(); };
        var menu=new ContextMenuStrip(); menu.Items.Add("打开管理界面",null,delegate { OpenManager(); }); menu.Items.Add("显示服务窗口",null,delegate { ShowServiceWindow(); }); menu.Items.Add("停止服务并退出",null,delegate { Close(); }); tray.ContextMenuStrip=menu;
        Resize+=delegate { if (WindowState==FormWindowState.Minimized) Hide(); };
        FormClosing+=delegate { StopServer(); tray.Dispose(); };
        detector.Interval=500; detector.Tick+=delegate {
            if (stopEvent.WaitOne(0)) { Close(); return; }
            if (openEvent.WaitOne(0)) { if (ready) OpenManager(); else openRequested=true; }
            if (ready) return;
            try {
                string file=Path.Combine(DataFolder(),"runtime.json");
                if (server != null && !server.HasExited && File.Exists(file)) {
                    var runtime=new JavaScriptSerializer().Deserialize<System.Collections.Generic.Dictionary<string,object>>(File.ReadAllText(file,Encoding.UTF8));
                    if (Convert.ToInt32(runtime["pid"])==server.Id) MarkReady();
                }
            } catch { }
        };
        var windowHandle=Handle;
        BeginInvoke(new Action(StartServer));
    }
    protected override void SetVisibleCore(bool value) { base.SetVisibleCore(value && (!background || showRequested)); }
    void ShowServiceWindow() { showRequested=true; ShowInTaskbar=true; Show(); WindowState=FormWindowState.Normal; Activate(); }
    void Append(string line) {
        if (String.IsNullOrEmpty(line) || IsDisposed) return;
        BeginInvoke(new Action(delegate {
            log.AppendText(line+Environment.NewLine);
            if (line.StartsWith("局域网触控板已启动")) MarkReady();
        }));
    }
    void StartServer() {
        detector.Start();
        try {
            string node=Path.Combine(folder,"runtime","node.exe"); if (!File.Exists(node)) node="node.exe";
            var command=new List<string> { QuoteArgument(Path.Combine(folder,"server","main.js")) };
            foreach (string argument in serviceArguments) command.Add(QuoteArgument(argument));
            server=new Process(); server.StartInfo=new ProcessStartInfo {
                FileName=node, Arguments=String.Join(" ",command), WorkingDirectory=folder,
                UseShellExecute=false, CreateNoWindow=true, WindowStyle=ProcessWindowStyle.Hidden,
                RedirectStandardInput=true, RedirectStandardOutput=true, RedirectStandardError=true,
                StandardOutputEncoding=new UTF8Encoding(false), StandardErrorEncoding=new UTF8Encoding(false)
            };
            server.OutputDataReceived+=delegate(object sender,DataReceivedEventArgs e) { Append(e.Data); };
            server.ErrorDataReceived+=delegate(object sender,DataReceivedEventArgs e) { Append(e.Data); };
            server.EnableRaisingEvents=true;
            server.Exited+=delegate { if (!stopping && !IsDisposed) BeginInvoke(new Action(delegate { ready=false; state.Text="服务已停止，请查看下方信息"; tray.Text="轻触服务已停止"; manage.Enabled=false; })); };
            server.Start(); server.BeginOutputReadLine(); server.BeginErrorReadLine();
        } catch { state.Text="无法启动服务"; Append("请确认使用完整的 Windows 程序包，或安装 Node.js 22 及以上版本后运行启动.ps1。"); }
    }
    string DataFolder() { return dataFolder; }
    static string ResolveDataFolder(string[] arguments) {
        string folder=AppDomain.CurrentDomain.BaseDirectory;
        string configFile=Path.Combine(folder,"config.json");
        for (int i=0; i<arguments.Length-1; i++) {
            if (arguments[i]=="--data-dir") return Path.GetFullPath(Path.Combine(folder,arguments[i+1]));
            if (arguments[i]=="--config") configFile=Path.GetFullPath(Path.Combine(folder,arguments[i+1]));
        }
        if (File.Exists(configFile)) {
            var config=new JavaScriptSerializer().Deserialize<System.Collections.Generic.Dictionary<string,object>>(File.ReadAllText(configFile,Encoding.UTF8));
            if (config.ContainsKey("dataDirectory")) return Path.GetFullPath(Path.Combine(folder,(string)config["dataDirectory"]));
        }
        return Path.Combine(folder,"data");
    }
    void MarkReady() {
        if (ready || stopping || server==null || server.HasExited) return; ready=true; state.Text="服务正在运行"; manage.Enabled=true;
        if (log.TextLength==0) log.Text="服务正在运行，请在管理界面选择接入地址并配对手机。";
        if (!background || openRequested) { openRequested=false; OpenManager(); }
    }
    void OpenManager() {
        if (!ready) return;
        ThreadPool.QueueUserWorkItem(delegate(object unused) {
            try { string file=Path.Combine(DataFolder(),"管理界面.url"); if (File.Exists(file)) Process.Start(new ProcessStartInfo(file) { UseShellExecute=true }); }
            catch { MessageBox.Show("请手动打开配置目录中的管理界面.url。","轻触"); }
        });
    }
    void StopServer() {
        stopping=true;
        detector.Stop();
        try {
            if (server != null && !server.HasExited) {
                server.StandardInput.WriteLine("quit"); server.StandardInput.Flush();
                if (!server.WaitForExit(5000)) server.Kill();
            }
        } catch { }
    }
    static string QuoteArgument(string value) {
        return "\""+System.Text.RegularExpressions.Regex.Replace(System.Text.RegularExpressions.Regex.Replace(value,@"(\\*)""", "$1$1\\\""),@"(\\+)$", "$1$1")+"\"";
    }
    [STAThread] public static int Main(string[] arguments) {
        bool background=Array.IndexOf(arguments,"--background")>=0;
        try {
            bool stop=Array.IndexOf(arguments,"--stop")>=0;
            var forwarded=new List<string>();
            for (int i=0; i<arguments.Length; i++) {
                string argument=arguments[i];
                if (argument=="--background" || argument=="--stop") continue;
                if (argument=="--simulate") { forwarded.Add(argument); continue; }
                if (Array.IndexOf(new[] { "--config", "--data-dir", "--port", "--host", "--name", "--tls-cert", "--tls-key" },argument)<0 || i+1>=arguments.Length) throw new ArgumentException();
                forwarded.Add(argument); forwarded.Add(arguments[++i]);
            }
            string dataDirectory=ResolveDataFolder(forwarded.ToArray());
            string identity="Local\\LanTouchpad."+dataDirectory.TrimEnd('\\').ToUpperInvariant().Replace('\\','|').Replace(':','*');
            if (stop) {
                try { using (var signal=EventWaitHandle.OpenExisting(identity+".Stop")) signal.Set(); } catch (WaitHandleCannotBeOpenedException) { }
                return 0;
            }
            bool created;
            using (var mutex=new Mutex(true,identity+".Instance",out created)) {
                if (!created) {
                    if (!background) { try { using (var signal=EventWaitHandle.OpenExisting(identity+".Open")) signal.Set(); } catch (WaitHandleCannotBeOpenedException) { } }
                    return 0;
                }
                using (var open=new EventWaitHandle(false,EventResetMode.AutoReset,identity+".Open"))
                using (var stopSignal=new EventWaitHandle(false,EventResetMode.AutoReset,identity+".Stop")) {
                    Application.EnableVisualStyles(); Application.Run(new Launcher(background,forwarded.ToArray(),dataDirectory,open,stopSignal));
                }
            }
            return 0;
        } catch {
            if (!background) MessageBox.Show("无法启动服务。请确认启动参数、配置文件与程序目录完整。","轻触");
            return 1;
        }
    }
}
