using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Reflection;

public static class MediaInputInspection
{
    static object Field(object value, string name) { return value.GetType().GetField(name).GetValue(value); }
    public static int Main(string[] arguments) {
        Console.OutputEncoding=new System.Text.UTF8Encoding(false);
        try {
            Type bridge=Assembly.LoadFrom(arguments[0]).GetType("InputBridge",true);
            MethodInfo key=bridge.GetMethod("Key",BindingFlags.NonPublic|BindingFlags.Static);
            for (int code=0xAD; code<=0xB3; code++) {
                foreach (bool down in new bool[] { true,false }) {
                    object input=key.Invoke(null,new object[] { code,down });
                    object keyboard=Field(Field(input,"data"),"keyboard");
                    if ((uint)Field(input,"type")!=1 || (ushort)Field(keyboard,"wVk")!=code || (uint)Field(keyboard,"dwFlags")!=(down ? 1u : 3u)) throw new Exception("媒体按键编码不符合预期。");
                }
            }
            foreach (bool down in new bool[] { true,false }) {
                object input=key.Invoke(null,new object[] { 70,down });
                object keyboard=Field(Field(input,"data"),"keyboard");
                if ((uint)Field(input,"type")!=1 || (ushort)Field(keyboard,"wVk")!=70 || (uint)Field(keyboard,"dwFlags")!=(down ? 0u : 2u)) throw new Exception("视频全屏按键编码不符合预期。");
            }
            bridge.GetField("guardPid",BindingFlags.NonPublic|BindingFlags.Static).SetValue(null,Process.GetCurrentProcess().Id);
            MethodInfo execute=bridge.GetMethod("Execute",BindingFlags.NonPublic|BindingFlags.Static);
            for (int code=0xAD; code<=0xB3; code++) {
                bool rejected=false;
                try { execute.Invoke(null,new object[] { new Dictionary<string,object> { { "op","media" },{ "code",code } } }); }
                catch (TargetInvocationException error) { rejected=error.InnerException is InvalidOperationException && error.InnerException.Message.Contains("全局媒体"); }
                if (!rejected) throw new Exception("隔离测试应拒绝全局媒体操作。");
            }
            Console.WriteLine("通过：七种 Windows 媒体键与视频全屏 F 键的按下、抬起和扩展标志正确；隔离测试拒绝全局媒体操作。未调用 SendInput，也未改变系统音量或播放内容。");
            return 0;
        } catch (Exception error) { Console.Error.WriteLine(error.Message); return 1; }
    }
}
