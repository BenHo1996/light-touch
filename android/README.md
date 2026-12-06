# Android 手机客户端

本目录提供 Android 8.0 及以上版本的轻触应用。应用使用本地 WebView 加载触控界面，通过原生网络连接控制局域网内的 Windows 电脑。

| 路径 | 用途 |
| --- | --- |
| [app/src/main/java/cn/lantouchpad/app/](app/src/main/java/cn/lantouchpad/app/) | 应用入口、原生网络通信、加密存储、扫码和文本剪贴板 |
| [app/src/main/res/](app/src/main/res/) | 应用图标、主题和系统配置 |
| [app/src/main/AndroidManifest.xml](app/src/main/AndroidManifest.xml) | 权限与活动声明 |
| [app/src/test/](app/src/test/) 与 [app/src/androidTest/](app/src/androidTest/) | JVM 单元测试和设备测试 |
| [app/build.gradle](app/build.gradle) | 应用版本、构建类型和依赖配置 |

在项目根目录使用 PowerShell 7 执行 `npm run build:android`，即可在 `downloads/` 获得带版本号的 APK。构建使用 `public/` 中的网页资源和 `.private/android-signing/` 中的签名文件。

安装与配对方法见[使用指南](../docs/使用指南.md#安装安卓应用)，已构建的 APK 可从 [GitHub Releases](https://github.com/BenHo1996/light-touch/releases) 下载。
