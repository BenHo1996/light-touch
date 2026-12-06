# Windows 原生输入和启动器

本目录使用 C# 调用 Windows 系统功能，由电脑端服务和启动器使用。

| 文件 | 用途 |
| --- | --- |
| [InputBridge.cs](InputBridge.cs) | 鼠标、键盘、文本剪贴板和 DPAPI 数据保护 |
| [AudioControl.cs](AudioControl.cs) | 读取和设置系统音量及静音状态 |
| [WindowControl.cs](WindowControl.cs) | 切换应用窗口，确定视频快捷操作的目标窗口 |
| [Startup.cs](Startup.cs) | 管理当前用户登录 Windows 后自动启动的设置 |
| [Launcher.cs](Launcher.cs) | 启动和停止服务，提供托盘菜单和管理页面入口 |

在项目根目录执行 `npm run build:native` 构建输入程序，执行 `npm run package:windows` 构建包含启动器的完整程序包。构建使用 Windows 自带的 .NET Framework 编译器，输出位于 `build/` 和 `dist/`。

更多安装和构建说明见[使用指南](../docs/使用指南.md)。
