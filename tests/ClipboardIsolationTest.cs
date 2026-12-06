using System;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using System.Web.Script.Serialization;

public static class ClipboardIsolationTest {
    [DllImport("user32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateWindowStation(string name,uint flags,uint access,IntPtr security);
    [DllImport("user32.dll")] static extern IntPtr GetProcessWindowStation();
    [DllImport("user32.dll",SetLastError=true)] static extern bool SetProcessWindowStation(IntPtr station);
    [DllImport("user32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateDesktop(string name,IntPtr device,IntPtr mode,uint flags,uint access,IntPtr security);
    [DllImport("user32.dll",SetLastError=true)] static extern bool SetThreadDesktop(IntPtr desktop);
    [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll")] static extern bool CloseWindowStation(IntPtr station);
    static void Require(bool condition,string message) { if(!condition) throw new Exception(message); }
    static object Field(object value,string name) { return value.GetType().GetProperty(name).GetValue(value,null); }
    [STAThread] public static int Main(string[] args) {
        Console.OutputEncoding=new System.Text.UTF8Encoding(false); Console.InputEncoding=new System.Text.UTF8Encoding(false);
        IntPtr original=GetProcessWindowStation(), station=IntPtr.Zero, desktop=IntPtr.Zero;
        try {
            station=CreateWindowStation("LanTouchpadTest-"+Guid.NewGuid().ToString("N"),0,0x0000003F,IntPtr.Zero);
            if (station==IntPtr.Zero && Marshal.GetLastWin32Error()==5) {
                Console.WriteLine(new JavaScriptSerializer().Serialize(new { isolated=false, skipped=new string[]{"独立窗口站中的系统剪贴板读写：当前 Windows 用户无创建权限。"} }));
                return 77;
            }
            Require(station!=IntPtr.Zero && station!=original,"无法创建独立测试窗口站，Windows 错误 "+Marshal.GetLastWin32Error());
            Require(SetProcessWindowStation(station),"无法选择独立测试窗口站。");
            desktop=CreateDesktop("ClipboardTest",IntPtr.Zero,IntPtr.Zero,0,0x000001FF,IntPtr.Zero);
            Require(desktop!=IntPtr.Zero && SetThreadDesktop(desktop),"无法创建独立测试桌面。");
            Assembly assembly=Assembly.LoadFrom(args[0]); Type type=assembly.GetType("InputBridge+ClipboardHost",true);
            using(Control host=(Control)Activator.CreateInstance(type,true)) {
                IntPtr handle=host.Handle; MethodInfo watch=type.GetMethod("Watch"), set=type.GetMethod("Set");
                object result=watch.Invoke(host,new object[]{true}); string baseline=(string)Field(result,"revision");
                string text="剪贴板中文 English 😀\r\n第二行\t符号！";
                result=set.Invoke(host,new object[]{text,baseline}); Require((bool)Field(result,"applied"),"文本未写入测试剪贴板。");
                Require(Clipboard.GetText(TextDataFormat.UnicodeText)==text,"Unicode 文本读取不一致。");
                string revision=(string)Field(result,"revision");
                Clipboard.SetText("测试窗口中后续复制的内容",TextDataFormat.UnicodeText);
                result=set.Invoke(host,new object[]{"较早的同步内容",revision}); Require(!(bool)Field(result,"applied"),"较早内容覆盖了后续复制。");
                Require(Clipboard.GetText(TextDataFormat.UnicodeText)=="测试窗口中后续复制的内容","冲突处理改变了当前内容。");
                string current=GetClipboardSequenceNumber().ToString();
                bool invalidRejected=false;
                try { set.Invoke(host,new object[]{"\u0000",current}); } catch(TargetInvocationException) { invalidRejected=true; }
                Require(invalidRejected,"非法文本被接受。");
                result=set.Invoke(host,new object[]{new String('文',4096),current}); Require((bool)Field(result,"applied"),"长度上限文本写入失败。");
                Require(Clipboard.GetText(TextDataFormat.UnicodeText).Length==4096,"长度上限文本读取不一致。");
                watch.Invoke(host,new object[]{false});
            }
            Console.WriteLine(new JavaScriptSerializer().Serialize(new { isolated=true, passed=new string[]{"独立窗口站与测试剪贴板", "原生 Unicode 文本写入与读取", "换行、制表符和补充字符", "后续复制阻止较早同步覆盖", "非法文本拒绝与长度上限", "剪贴板监听启用与停用"} }));
            return 0;
        } catch(Exception error) { Console.Error.WriteLine(error.Message); return 1; }
        finally { if(original!=IntPtr.Zero) SetProcessWindowStation(original); if(desktop!=IntPtr.Zero) CloseDesktop(desktop); if(station!=IntPtr.Zero) CloseWindowStation(station); }
    }
}
