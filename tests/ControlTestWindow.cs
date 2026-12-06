using System;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

public sealed class ControlTestWindow : ApplicationContext, IMessageFilter
{
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int code);
    readonly Dictionary<string,Form> windows=new Dictionary<string,Form>();
    readonly Dictionary<string,int> down=new Dictionary<string,int>(), up=new Dictionary<string,int>();
    readonly JavaScriptSerializer json=new JavaScriptSerializer();
    readonly Control dispatcher=new Control();
    public ControlTestWindow() {
        IntPtr unused=dispatcher.Handle;
        Add("A"); Add("B"); Add("C");
        windows["A"].Activate();
        Application.AddMessageFilter(this);
        Console.WriteLine("{\"ready\":true}");
        new Thread(ReadCommands) { IsBackground=true }.Start();
    }
    void Add(string name) {
        Form form=new Form { Text="轻触控制测试 "+name, Size=new Size(480,280), StartPosition=FormStartPosition.CenterScreen };
        form.Controls.Add(new Label { Text="本任务专用测试窗口 "+name, Dock=DockStyle.Fill, TextAlign=ContentAlignment.MiddleCenter });
        form.FormClosing+=delegate(object sender,FormClosingEventArgs e) { if (e.CloseReason==CloseReason.UserClosing) e.Cancel=true; };
        windows[name]=form; form.Show();
    }
    public bool PreFilterMessage(ref Message message) {
        if (message.Msg==0x100 || message.Msg==0x101) {
            Dictionary<string,int> target=message.Msg==0x100 ? down : up;
            string code=message.WParam.ToInt32().ToString();
            if (!target.ContainsKey(code)) target[code]=0;
            target[code]++;
        }
        return false;
    }
    object Snapshot() {
        var items=new List<object>();
        foreach(var pair in windows) items.Add(new { name=pair.Key, handle=pair.Value.Handle.ToInt64().ToString(), minimized=pair.Value.WindowState==FormWindowState.Minimized });
        return new { foreground=GetForegroundWindow().ToInt64().ToString(), windows=items, down=down, up=up,
            spaceDown=(GetAsyncKeyState(32)&0x8000)!=0, leftDown=(GetAsyncKeyState(37)&0x8000)!=0,
            rightDown=(GetAsyncKeyState(39)&0x8000)!=0, fDown=(GetAsyncKeyState(70)&0x8000)!=0 };
    }
    void ReadCommands() {
        string line;
        while((line=Console.ReadLine())!=null) {
            string command=line;
            dispatcher.BeginInvoke(new Action(delegate {
                string[] parts=command.Split(' ');
                if (parts[0]=="focus" && windows.ContainsKey(parts[1])) { windows[parts[1]].WindowState=FormWindowState.Normal; windows[parts[1]].Activate(); }
                if (parts[0]=="minimize" && windows.ContainsKey(parts[1])) windows[parts[1]].WindowState=FormWindowState.Minimized;
                if (parts[0]=="remove" && windows.ContainsKey(parts[1])) { windows[parts[1]].Dispose(); windows.Remove(parts[1]); }
                if (parts[0]=="add" && !windows.ContainsKey(parts[1])) Add(parts[1]);
                if (parts[0]=="quit") { foreach(var form in windows.Values) form.Dispose(); dispatcher.Dispose(); ExitThread(); return; }
                Console.WriteLine(json.Serialize(Snapshot()));
            }));
        }
    }
    [STAThread] public static void Main() {
        Console.InputEncoding=new UTF8Encoding(false); Console.OutputEncoding=new UTF8Encoding(false);
        Application.EnableVisualStyles(); Application.Run(new ControlTestWindow());
    }
}
