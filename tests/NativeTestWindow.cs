using System;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

public class NativeTestWindow : Form, IMessageFilter
{
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int code);
    readonly RichTextBox editor = new RichTextBox();
    readonly Dictionary<string,int> counts = new Dictionary<string,int>();
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    public NativeTestWindow() {
        Text="轻触系统输入测试"; Size=new Size(800,570); StartPosition=FormStartPosition.CenterScreen;
        Font=new Font("Microsoft YaHei UI",12); BackColor=Color.FromArgb(24,38,48); ForeColor=Color.White;
        var title=new Label { Text="专用测试窗口：系统鼠标与键盘输入", AutoSize=true, Location=new Point(24,20) };
        var hint=new Label { Text="此窗口仅用于本项目的自动化测试。请保持窗口位于前台。", AutoSize=true, Location=new Point(24,58) };
        editor.Location=new Point(24,108); editor.Size=new Size(730,370); editor.Font=new Font("Microsoft YaHei UI",17);
        editor.Multiline=true; editor.AcceptsTab=true; editor.ContextMenuStrip=new ContextMenuStrip(); editor.ImeMode=ImeMode.Disable;
        editor.AccessibleName="系统输入测试编辑区";
        Controls.Add(title); Controls.Add(hint); Controls.Add(editor);
        Application.AddMessageFilter(this);
        Shown += delegate { editor.Focus(); Console.WriteLine("{\"ready\":true}"); new Thread(ReadCommands) { IsBackground=true }.Start(); };
    }
    public bool PreFilterMessage(ref Message message) {
        string label=null;
        if (message.Msg == 0x200) label="move";
        if (message.Msg == 0x201) label="leftDown";
        if (message.Msg == 0x202) label="leftUp";
        if (message.Msg == 0x203) label="doubleClick";
        if (message.Msg == 0x204) label="rightDown";
        if (message.Msg == 0x205) label="rightUp";
        if (message.Msg == 0x20A) label="wheel";
        if (message.Msg == 0x20E) label="horizontalWheel";
        if (message.Msg == 0x100) label="keyDown";
        if (message.Msg == 0x101) label="keyUp";
        if (label != null) { if (!counts.ContainsKey(label)) counts[label]=0; counts[label]++; }
        return false;
    }
    void ReadCommands() {
        string line;
        while ((line=Console.ReadLine()) != null) {
            string command=line;
            BeginInvoke(new Action(delegate {
                if (command == "snapshot") Console.WriteLine(json.Serialize(new {
                    text=editor.Text, counts=counts, foreground=GetForegroundWindow()==Handle, zoomFactor=editor.ZoomFactor,
                    controlDown=(GetAsyncKeyState(17)&0x8000)!=0, shiftDown=(GetAsyncKeyState(16)&0x8000)!=0,
                    leftDown=(GetAsyncKeyState(1)&0x8000)!=0, cursorX=Cursor.Position.X, cursorY=Cursor.Position.Y
                }));
                if (command == "reset") { editor.Clear(); counts.Clear(); editor.Focus(); Cursor.Position=editor.PointToScreen(new Point(110,60)); Console.WriteLine("{\"reset\":true}"); }
                if (command == "quit") Close();
            }));
        }
    }
    [STAThread] public static void Main() {
        Console.InputEncoding=new UTF8Encoding(false); Console.OutputEncoding=new UTF8Encoding(false);
        Application.EnableVisualStyles(); Application.Run(new NativeTestWindow());
    }
}
