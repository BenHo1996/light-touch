# 第三方组件

本项目复用以下组件。分发目录中的各组件许可文件保留在对应目录。

| 组件 | 用途 | 许可与项目 |
| --- | --- | --- |
| Node.js 24.13.1 | 本地运行时、HTTP 与 TLS | [Node.js](https://github.com/nodejs/node)，许可及依赖声明随 `runtime/LICENSE.txt` 提供 |
| ws 8.18.3 | WebSocket | [MIT](https://github.com/websockets/ws/blob/master/LICENSE) |
| Ajv 8.17.1 | JSON Schema 指令校验 | [MIT](https://github.com/ajv-validator/ajv/blob/master/LICENSE) |
| qrcode 1.5.4 | 本地生成配对二维码 | [MIT](https://github.com/soldair/node-qrcode/blob/master/license) |
| jsQR 1.4.0 | 浏览器内二维码图片识别 | [Apache-2.0](https://github.com/cozmo/jsQR/blob/master/LICENSE) |
| Playwright Core 1.56.1 | 开发阶段浏览器交互测试 | [Apache-2.0](https://github.com/microsoft/playwright/blob/main/LICENSE)，不包含在 Windows 程序包中 |
| AndroidX WebKit 1.12.1 | APK 本地网页加载和安全消息桥接 | [Apache-2.0](https://android.googlesource.com/platform/frameworks/support/+/androidx-main/LICENSE.txt) |
| AndroidX Core 1.15.0 | 安卓状态栏、屏幕安全区域与键盘兼容 | [Apache-2.0](https://android.googlesource.com/platform/frameworks/support/+/androidx-main/LICENSE.txt) |
| OkHttp 4.12.0、Okio | 安卓原生 HTTP/TLS/WebSocket | [Apache-2.0](https://github.com/square/okhttp/blob/master/LICENSE.txt) |
| ZXing Android Embedded 4.3.0、ZXing Core | 安卓相机二维码识别 | [Apache-2.0](https://github.com/journeyapps/zxing-android-embedded/blob/master/COPYING) |
| AndroidX 传递组件、Kotlin 标准库 | 安卓运行支持 | Apache-2.0；[AndroidX](https://android.googlesource.com/platform/frameworks/support/)、[Kotlin](https://github.com/JetBrains/kotlin/blob/master/license/LICENSE.txt) |
| JUnit 4.13.2、MockWebServer 4.12.0、org.json 20240303、AndroidX Test | 开发阶段 Android 测试 | 仅用于测试，不包含在正式 APK 中 |

Node.js 传递依赖及其许可保留在 `node_modules`。Apache 2.0 许可文本和 jsQR 许可随 `docs/licenses` 提供，并复制到 APK 的本地 assets 中。程序运行不需要公共 CDN，不加载远程字体或统计脚本。
