using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

public sealed class ControlException : Exception { public ControlException(string message) : base(message) {} }

public static class WindowControl
{
    delegate bool EnumProc(IntPtr window, IntPtr parameter);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback, IntPtr parameter);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr window, int command);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint command);
    [DllImport("user32.dll", EntryPoint="GetWindowLongW")] static extern int GetWindowLong(IntPtr window, int index);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowTextLength(IntPtr window);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out int value, int size);
    [ComImport, Guid("AA509086-5CA9-4C25-8F95-589D3C07B48A")] class VirtualDesktopManager {}
    [ComImport, Guid("A5CD92FF-29BE-454C-8D04-D82879FB3F1B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IVirtualDesktopManager {
        [PreserveSig] int IsWindowOnCurrentVirtualDesktop(IntPtr window, [MarshalAs(UnmanagedType.Bool)] out bool current);
        [PreserveSig] int GetWindowDesktopId(IntPtr window, out Guid desktop);
        [PreserveSig] int MoveWindowToDesktop(IntPtr window, ref Guid desktop);
    }
    sealed class Target {
        public IntPtr Window; public uint Process;
        public Target(IntPtr window) { Window=window; GetWindowThreadProcessId(window,out Process); }
        public bool Valid() { uint process; GetWindowThreadProcessId(Window,out process); return IsWindow(Window) && Process==process; }
    }
    static readonly List<Target> Order=new List<Target>();
    static IVirtualDesktopManager desktops;
    static bool Eligible(IntPtr window, int guardPid) {
        if (!IsWindowVisible(window) || GetWindowTextLength(window)==0) return false;
        uint process; GetWindowThreadProcessId(window,out process);
        if (guardPid!=0 && process!=guardPid) return false;
        int style=GetWindowLong(window,-20);
        if ((style & (0x80 | 0x08000000))!=0 || (GetWindow(window,4)!=IntPtr.Zero && (style & 0x40000)==0)) return false;
        int cloaked; if (DwmGetWindowAttribute(window,14,out cloaked,4)==0 && cloaked!=0) return false;
        bool current;
        if (desktops.IsWindowOnCurrentVirtualDesktop(window,out current)<0 || !current) return false;
        return true;
    }
    public static object Cycle(bool previous, int guardPid) {
        if (desktops==null) {
            try { desktops=(IVirtualDesktopManager)new VirtualDesktopManager(); }
            catch { throw new ControlException("无法读取当前虚拟桌面的窗口，请在普通 Windows 桌面重试。"); }
        }
        List<IntPtr> available=new List<IntPtr>();
        EnumWindows(delegate(IntPtr window,IntPtr parameter) {
            try { if (Eligible(window,guardPid)) available.Add(window); } catch(COMException) {}
            return true;
        },IntPtr.Zero);
        Order.RemoveAll(target=>!target.Valid() || !available.Contains(target.Window));
        foreach (IntPtr window in available) if (!Order.Exists(target=>target.Window==window)) Order.Add(new Target(window));
        if (Order.Count<2) return new { switched=false, count=Order.Count };
        IntPtr foreground=GetForegroundWindow();
        int index=Order.FindIndex(target=>target.Window==foreground);
        int next=index<0 ? (previous ? Order.Count-1 : 0) : (index+(previous ? -1 : 1)+Order.Count)%Order.Count;
        Target destination=Order[next];
        if (!destination.Valid()) throw new ControlException("目标窗口已关闭，请重新点击窗口按钮。");
        if (IsIconic(destination.Window)) {
            ShowWindowAsync(destination.Window,9);
            for(int i=0;i<10 && IsIconic(destination.Window);i++) Thread.Sleep(15);
        }
        bool accepted=SetForegroundWindow(destination.Window);
        for(int i=0;i<10 && GetForegroundWindow()!=destination.Window;i++) Thread.Sleep(15);
        if (!accepted || GetForegroundWindow()!=destination.Window) throw new ControlException("Windows 未允许切换到此窗口，请在电脑上确认目标程序权限或关闭弹出提示。");
        return new { switched=true, count=Order.Count };
    }
    public static object Capture() {
        IntPtr window=GetForegroundWindow(); uint process; GetWindowThreadProcessId(window,out process);
        if (window==IntPtr.Zero || process==0) throw new ControlException("当前没有可控制的视频窗口。");
        return new { window=window.ToInt64().ToString(), process=process };
    }
    public static void CheckVideo(string windowValue, uint process) {
        long raw;
        if (!Int64.TryParse(windowValue,out raw)) throw new ControlException("请先确认视频焦点。");
        IntPtr window=new IntPtr(raw); uint current; GetWindowThreadProcessId(window,out current);
        if (!IsWindow(window) || GetForegroundWindow()!=window || current!=process) throw new ControlException("视频窗口已失去焦点，请重新确认。");
    }
}
