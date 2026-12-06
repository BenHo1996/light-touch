using System;
using System.Runtime.InteropServices;

public static class LauncherInspection
{
    delegate bool WindowCallback(IntPtr window, IntPtr parameter);
    [DllImport("user32.dll")] static extern bool EnumWindows(WindowCallback callback, IntPtr parameter);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);

    public static int Main(string[] arguments)
    {
        if (arguments.Length == 0) return 1;
        int visible = 0;
        EnumWindows(delegate(IntPtr window, IntPtr unused) {
            uint processId; GetWindowThreadProcessId(window, out processId);
            foreach (string value in arguments) if (processId == UInt32.Parse(value) && IsWindowVisible(window)) visible++;
            return true;
        }, IntPtr.Zero);
        Console.WriteLine(visible);
        return 0;
    }
}
