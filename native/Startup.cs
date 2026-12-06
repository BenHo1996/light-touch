using System;
using System.Text;
using System.Web.Script.Serialization;
using Microsoft.Win32;

public static class Startup
{
    const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";

    public static int Main(string[] arguments)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        var json = new JavaScriptSerializer();
        try {
            if (arguments.Length != 3) throw new ArgumentException();
            string action = arguments[0], name = arguments[1], command = arguments[2];
            if (name != "LanTouchpad" && !System.Text.RegularExpressions.Regex.IsMatch(name, @"^LanTouchpad\.Test\.[a-zA-Z0-9-]{1,64}$")) throw new ArgumentException();
            if (command.Length == 0 || command.Length > 4096 || command.IndexOfAny(new[] { '\r', '\n', '\0' }) >= 0 || (action == "enable" && command.Length > 260)) throw new ArgumentException();
            if (action != "status" && action != "enable" && action != "disable") throw new ArgumentException();
            if (action == "status") {
                using (var key = Registry.CurrentUser.OpenSubKey(RunKey, false)) {
                    string value = key == null ? null : key.GetValue(name, null, RegistryValueOptions.DoNotExpandEnvironmentNames) as string;
                    Console.WriteLine(json.Serialize(new { ok = true, enabled = !String.IsNullOrEmpty(value), currentInstallation = String.Equals(value, command, StringComparison.OrdinalIgnoreCase) }));
                }
            } else {
                using (var key = Registry.CurrentUser.CreateSubKey(RunKey)) {
                    if (action == "enable") key.SetValue(name, command, RegistryValueKind.String);
                    else key.DeleteValue(name, false);
                    key.Flush();
                }
                Console.WriteLine(json.Serialize(new { ok = true, enabled = action == "enable", currentInstallation = action == "enable" }));
            }
            return 0;
        } catch (UnauthorizedAccessException) {
            Console.WriteLine(json.Serialize(new { ok = false, error = "Windows 未允许修改当前用户的启动设置，请检查组织策略或安全软件。" }));
        } catch (System.Security.SecurityException) {
            Console.WriteLine(json.Serialize(new { ok = false, error = "Windows 未允许访问当前用户的启动设置，请检查组织策略或安全软件。" }));
        } catch {
            Console.WriteLine(json.Serialize(new { ok = false, error = "无法读取或保存开机自启设置，请检查程序目录及 Windows 启动应用设置。" }));
        }
        return 1;
    }
}
