# 构建和程序打包

本目录提供 Windows 原生程序、应用图标、Android APK 和 Windows 离线程序包的构建脚本。

在项目根目录打开 PowerShell 7，按需执行下列命令。

| 命令 | 用途 |
| --- | --- |
| `npm run build:native` | 编译 Windows 原生输入程序 |
| `npm run build:icons` | 从 Android 图标生成网页和 Windows 图标 |
| `npm run build:android` | 构建正式 Android APK，输出至 `downloads/` |
| `npm run package:windows` | 构建包含运行时、启动器和 APK 的 Windows ZIP，输出至 `dist/` |

[build-android.ps1](build-android.ps1) 负责 Android 资源复制、签名和构建。[android-setup.ps1](android-setup.ps1)、[android-sdk.ps1](android-sdk.ps1) 与 [android-emulator-setup.ps1](android-emulator-setup.ps1) 用于准备开发工具和模拟器。

[package.js](package.js) 与 [package-copy.ps1](package-copy.ps1) 负责 Windows 程序包构建和文件复制。签名文件与本地工具分别保存在项目的 `.private/` 和 `.tools/`。

环境要求和完整操作见[使用指南](../docs/使用指南.md#测试与制作程序包)。
