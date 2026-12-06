using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

public static class InputBridge
{
    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION data; }
    [StructLayout(LayoutKind.Explicit)] struct UNION {
        [FieldOffset(0)] public MOUSEINPUT mouse;
        [FieldOffset(0)] public KEYBDINPUT keyboard;
    }
    [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT {
        public int dx, dy;
        public uint mouseData, dwFlags, time;
        public UIntPtr dwExtraInfo;
    }
    [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT {
        public ushort wVk, wScan;
        public uint dwFlags, time;
        public UIntPtr dwExtraInfo;
    }
    [DllImport("user32.dll", SetLastError=true)] static extern uint SendInput(uint count, INPUT[] inputs, int size);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int x, y; }
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT point);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT point);
    static int guardPid = 0;
    static readonly object Gate = new object();
    static readonly HashSet<int> Keys = new HashSet<int>();
    static readonly HashSet<string> Buttons = new HashSet<string>();
    static DateTime lastSeen = DateTime.UtcNow;
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    static readonly object OutputGate = new object();
    static volatile ClipboardHost clipboard;
    static Thread clipboardThread;
    static Exception clipboardFailure;
    static void Output(object value) { lock(OutputGate) { Console.WriteLine(new JavaScriptSerializer().Serialize(value)); } }
    static void EnsureClipboard() {
        if (clipboardFailure!=null) throw new InvalidOperationException("无法启动剪贴板监听。",clipboardFailure);
        if (clipboard != null) return;
        var ready = new ManualResetEvent(false);
        clipboardThread = new Thread(delegate() {
            try {
                clipboard = new ClipboardHost();
                IntPtr handle = clipboard.Handle;
                ready.Set();
                Application.Run();
                clipboard.Dispose();
            } catch(Exception error) { clipboardFailure=error; ready.Set(); }
        });
        clipboardThread.IsBackground = true; clipboardThread.SetApartmentState(ApartmentState.STA); clipboardThread.Start();
        if (!ready.WaitOne(2000)) throw new InvalidOperationException("剪贴板服务启动超时。");
        if (clipboardFailure!=null) throw new InvalidOperationException("无法启动剪贴板监听。",clipboardFailure);
    }
    sealed class ClipboardHost : Control {
        [DllImport("user32.dll")] static extern bool AddClipboardFormatListener(IntPtr window);
        [DllImport("user32.dll")] static extern bool RemoveClipboardFormatListener(IntPtr window);
        [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
        [DllImport("user32.dll")] static extern bool OpenClipboard(IntPtr owner);
        [DllImport("user32.dll")] static extern bool CloseClipboard();
        [DllImport("user32.dll")] static extern bool EmptyClipboard();
        [DllImport("user32.dll")] static extern IntPtr SetClipboardData(uint format,IntPtr data);
        [DllImport("user32.dll")] static extern IntPtr GetClipboardData(uint format);
        [DllImport("kernel32.dll")] static extern UIntPtr GlobalSize(IntPtr memory);
        [DllImport("kernel32.dll")] static extern IntPtr GlobalAlloc(uint flags,UIntPtr bytes);
        [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr memory);
        [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr memory);
        [DllImport("kernel32.dll")] static extern IntPtr GlobalFree(IntPtr memory);
        bool watching;
        uint observed;
        int attempts;
        readonly System.Windows.Forms.Timer retry = new System.Windows.Forms.Timer();
        public ClipboardHost() { retry.Interval=50; retry.Tick += delegate { ReadChange(); }; }
        public object Watch(bool enabled) {
            bool wasWatching=watching; watching=enabled;
            if (!wasWatching || !enabled) { retry.Stop(); observed=GetClipboardSequenceNumber(); }
            if (enabled && !wasWatching && !AddClipboardFormatListener(Handle)) { watching=false; throw new InvalidOperationException("无法监听剪贴板。"); }
            if (!enabled) RemoveClipboardFormatListener(Handle);
            return new { revision=GetClipboardSequenceNumber().ToString() };
        }
        public object Set(string text,string expected) {
            if (!ValidText(text)) throw new ArgumentException("text");
            uint expectedRevision;
            if (!UInt32.TryParse(expected,out expectedRevision)) throw new ArgumentException("revision");
            byte[] bytes=Encoding.Unicode.GetBytes(text+"\0");
            IntPtr memory=GlobalAlloc(0x0042,new UIntPtr((uint)bytes.Length));
            if (memory==IntPtr.Zero) throw new InvalidOperationException("无法分配剪贴板内存。");
            uint writtenRevision=0;
            try {
                IntPtr pointer=GlobalLock(memory);
                if (pointer==IntPtr.Zero) throw new InvalidOperationException("无法访问剪贴板内存。");
                try { Marshal.Copy(bytes,0,pointer,bytes.Length); } finally { GlobalUnlock(memory); }
                if (!OpenClipboard(Handle)) throw new InvalidOperationException("剪贴板正被其他程序占用。");
                try {
                    if (GetClipboardSequenceNumber()!=expectedRevision) return new { applied=false, revision=GetClipboardSequenceNumber().ToString() };
                    if (!EmptyClipboard() || SetClipboardData(13,memory)==IntPtr.Zero) throw new InvalidOperationException("无法更新剪贴板。");
                    writtenRevision=GetClipboardSequenceNumber();
                    memory=IntPtr.Zero;
                } finally { CloseClipboard(); }
            } finally { if (memory!=IntPtr.Zero) GlobalFree(memory); }
            observed=writtenRevision; retry.Stop();
            return new { applied=true, revision=observed.ToString() };
        }
        static bool ValidText(string text) {
            if (String.IsNullOrEmpty(text) || text.Length>4096) return false;
            for (int i=0;i<text.Length;i++) {
                char c=text[i];
                if ((c<32 && c!='\t' && c!='\r' && c!='\n') || c==127) return false;
                if (Char.IsHighSurrogate(c)) { if (++i>=text.Length || !Char.IsLowSurrogate(text[i])) return false; }
                else if (Char.IsLowSurrogate(c)) return false;
            }
            return true;
        }
        void ReadChange() {
            if (!watching) { retry.Stop(); return; }
            uint revision=GetClipboardSequenceNumber();
            if (revision==observed) { retry.Stop(); return; }
            try {
                IntPtr desktop=OpenInputDesktop(0,false,0x0100);
                if (desktop==IntPtr.Zero) { retry.Stop(); return; }
                CloseDesktop(desktop);
                string text=null;
                if (!OpenClipboard(Handle)) throw new InvalidOperationException("剪贴板正被其他程序占用。");
                try {
                    IntPtr memory=GetClipboardData(13);
                    if (memory!=IntPtr.Zero) {
                        ulong length=GlobalSize(memory).ToUInt64();
                        if (length>=2 && length%2==0) {
                            IntPtr pointer=GlobalLock(memory);
                            if (pointer==IntPtr.Zero) throw new InvalidOperationException("无法读取剪贴板内存。");
                            try {
                                char[] characters=new char[(int)Math.Min(length/2,4097UL)]; Marshal.Copy(pointer,characters,0,characters.Length);
                                int end=Array.IndexOf(characters,'\0'); text=new String(characters,0,end<0 ? characters.Length : end);
                            } finally { GlobalUnlock(memory); }
                        }
                    }
                    revision=GetClipboardSequenceNumber();
                } finally { CloseClipboard(); }
                observed=revision; retry.Stop();
                Output(new { @event="clipboard", revision=revision.ToString(), text=ValidText(text) ? text : null });
            } catch { if (++attempts>=8) retry.Stop(); }
        }
        protected override void WndProc(ref Message message) {
            base.WndProc(ref message);
            if (message.Msg==0x031D && watching) { attempts=0; retry.Start(); }
        }
        protected override void Dispose(bool disposing) { RemoveClipboardFormatListener(Handle); retry.Dispose(); base.Dispose(disposing); }
    }

    static INPUT Mouse(uint flags, int x, int y, int data) {
        INPUT value = new INPUT(); value.type = 0;
        value.data.mouse = new MOUSEINPUT { dx=x, dy=y, mouseData=unchecked((uint)data), dwFlags=flags };
        return value;
    }
    static INPUT Key(int code, bool down) {
        INPUT value = new INPUT(); value.type=1;
        bool extended = (code >= 0x21 && code <= 0x2E && code != 0x29) || (code >= 0xA6 && code <= 0xA8) || (code >= 0xAD && code <= 0xB3);
        value.data.keyboard = new KEYBDINPUT { wVk=(ushort)code, dwFlags=(down ? 0u : 2u) | (extended ? 1u : 0u) };
        return value;
    }
    static INPUT Unicode(char character, bool down) {
        INPUT value = new INPUT(); value.type=1;
        value.data.keyboard = new KEYBDINPUT { wScan=character, dwFlags=4u | (down ? 0u : 2u) };
        return value;
    }
    static uint ButtonFlag(string button, bool down) {
        if (button == "left") return down ? 2u : 4u;
        if (button == "right") return down ? 8u : 16u;
        throw new ArgumentException("button");
    }
    static void Emit(params INPUT[] inputs) {
        if (inputs.Length == 0) return;
        if (SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT))) != inputs.Length)
            throw new InvalidOperationException("Windows 未接受输入。请检查锁屏、安全桌面或目标程序权限。");
    }
    static void ReleaseAll() {
        foreach (int key in new List<int>(Keys)) { try { Emit(Key(key, false)); } catch {} }
        foreach (string button in new List<string>(Buttons)) { try { Emit(Mouse(ButtonFlag(button, false),0,0,0)); } catch {} }
        Keys.Clear(); Buttons.Clear();
    }
    static int Int(Dictionary<string,object> obj, string key) { return Convert.ToInt32(obj[key]); }
    static void Execute(Dictionary<string,object> obj) {
        string op = (string)obj["op"];
        if (op == "heartbeat") return;
        if (op == "releaseAll") { ReleaseAll(); return; }
        if (guardPid != 0) {
            if (op == "media" || op == "audioMute") throw new InvalidOperationException("全局媒体操作不能用于当前桌面的隔离输入测试。");
            uint foregroundPid; GetWindowThreadProcessId(GetForegroundWindow(), out foregroundPid);
            if (foregroundPid != guardPid) throw new InvalidOperationException("测试窗口未处于前台。");
            if (op == "button" || op == "scroll" || op == "move") {
                POINT point; GetCursorPos(out point); uint cursorPid;
                GetWindowThreadProcessId(WindowFromPoint(point),out cursorPid);
                if (cursorPid != guardPid) throw new InvalidOperationException("光标未处于测试窗口。");
            }
        }
        IntPtr desktop = OpenInputDesktop(0, false, 0x0100);
        if (desktop == IntPtr.Zero) throw new InvalidOperationException("当前桌面不可接收输入。请在电脑上解除锁屏或关闭安全桌面提示。");
        CloseDesktop(desktop);
        if (op == "move") { Emit(Mouse(1, Int(obj,"x"), Int(obj,"y"),0)); }
        else if (op == "scroll") {
            int x=Int(obj,"x"), y=Int(obj,"y");
            if (y != 0) Emit(Mouse(0x0800,0,0,y));
            if (x != 0) Emit(Mouse(0x1000,0,0,x));
        }
        else if (op == "button") {
            string button=(string)obj["button"]; bool down=(bool)obj["down"];
            if (down) Buttons.Add(button);
            Emit(Mouse(ButtonFlag(button,down),0,0,0));
            if (!down) Buttons.Remove(button);
        }
        else if (op == "media") {
            int code=Int(obj,"code");
            if (code < 0xAD || code > 0xB3) throw new ArgumentException("code");
            Keys.Add(code); Emit(Key(code,true),Key(code,false)); Keys.Remove(code);
        }
        else if (op == "key") {
            int code=Int(obj,"code"); bool down=(bool)obj["down"];
            if (down) Keys.Add(code);
            Emit(Key(code,down));
            if (!down) Keys.Remove(code);
        }
        else if (op == "text") {
            string text=(string)obj["text"]; List<INPUT> events=new List<INPUT>();
            foreach (char c in text) {
                if (c == '\r') continue;
                if (c == '\n' || c == '\t') {
                    int code=c == '\n' ? 13 : 9; events.Add(Key(code,true)); events.Add(Key(code,false));
                } else { events.Add(Unicode(c,true)); events.Add(Unicode(c,false)); }
            }
            Emit(events.ToArray());
        }
        else throw new ArgumentException("op");
    }
    public static int Main(string[] args) {
        Console.InputEncoding = new UTF8Encoding(false);
        Console.OutputEncoding = new UTF8Encoding(false);
        if (args.Length == 1 && (args[0] == "--protect" || args[0] == "--unprotect")) {
            try {
                string raw=Console.In.ReadToEnd();
                byte[] result=args[0] == "--protect"
                    ? ProtectedData.Protect(Encoding.UTF8.GetBytes(raw),null,DataProtectionScope.CurrentUser)
                    : ProtectedData.Unprotect(Convert.FromBase64String(raw),null,DataProtectionScope.CurrentUser);
                Console.Write(args[0] == "--protect" ? Convert.ToBase64String(result) : Encoding.UTF8.GetString(result));
                return 0;
            } catch { Console.Error.WriteLine("无法读取或保存当前 Windows 用户的设备配置。"); return 1; }
        }
        if (args.Length == 2 && args[0] == "--guard-pid") guardPid=Int32.Parse(args[1]);
        SetProcessDPIAware();
        using (System.Threading.Timer watchdog=new System.Threading.Timer(delegate(object unused) {
            lock(Gate) { if ((DateTime.UtcNow-lastSeen).TotalSeconds > 3) ReleaseAll(); }
        }, null, 500, 500)) {
            Output(new { ready=true });
            try {
                string line;
                while ((line=Console.ReadLine()) != null) {
                    if (line.Length > 40000) break;
                    object id=null;
                    lock(Gate) {
                        string op=null;
                        try {
                            var obj=Json.Deserialize<Dictionary<string,object>>(line); id=obj["id"];
                            lastSeen=DateTime.UtcNow;
                            object result=null;
                            op=(string)obj["op"];
                            if (op=="clipboardWatch" || op=="clipboardSet") {
                                EnsureClipboard();
                                result=clipboard.Invoke(new Func<object>(delegate {
                                    if (op=="clipboardWatch") return clipboard.Watch((bool)obj["enabled"]);
                                    IntPtr desktop=OpenInputDesktop(0,false,0x0100);
                                    if (desktop==IntPtr.Zero) throw new InvalidOperationException("当前桌面不可访问。");
                                    CloseDesktop(desktop);
                                    return clipboard.Set((string)obj["text"],(string)obj["revision"]);
                                }));
                            } else if (op=="audioState" || op=="audioMute") {
                                if (guardPid!=0 && op=="audioMute") throw new ControlException("隔离测试不允许改变系统音量。");
                                AudioControl.Initialize(Output);
                                result=op=="audioState" ? AudioControl.Read() : AudioControl.SetMute((bool)obj["muted"],Int(obj,"revision"));
                            } else if (op=="windowCycle") {
                                IntPtr desktop=OpenInputDesktop(0,false,0x0100);
                                if (desktop==IntPtr.Zero) throw new ControlException("请先在电脑上解除锁屏或关闭安全桌面提示。");
                                CloseDesktop(desktop);
                                result=WindowControl.Cycle((bool)obj["previous"],guardPid);
                            } else if (op=="videoCapture") {
                                if (guardPid!=0) { uint process; GetWindowThreadProcessId(GetForegroundWindow(),out process); if (process!=guardPid) throw new ControlException("测试窗口未处于前台。"); }
                                result=WindowControl.Capture();
                            } else if (op=="videoKey") {
                                WindowControl.CheckVideo((string)obj["window"],Convert.ToUInt32(obj["process"]));
                                int code=Int(obj,"code");
                                if (code!=32 && code!=37 && code!=39 && code!=70) throw new ArgumentException("code");
                                obj["op"]="key"; obj["down"]=true;
                                try { Execute(obj); } finally { obj["down"]=false; Execute(obj); }
                            } else Execute(obj);
                            Output(new { id=id, ok=true, result=result });
                        } catch(Exception error) {
                            if (op!="clipboardWatch" && op!="clipboardSet") ReleaseAll();
                            Output(new { id=id, ok=false, error=error is ControlException ? error.Message : "Windows 操作未完成，请检查目标程序权限、剪贴板占用、锁屏和安全桌面。" });
                        }
                    }
                }
            } finally { lock(Gate) { ReleaseAll(); } AudioControl.Close(); if (clipboard!=null && clipboard.IsHandleCreated) clipboard.BeginInvoke(new Action(delegate { clipboard.Watch(false); Application.ExitThread(); })); }
        }
        return 0;
    }
}
