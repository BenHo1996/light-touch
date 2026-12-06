# Windows 电脑端服务

本目录运行本地 HTTP 或 HTTPS 服务和 WebSocket 连接，接收已配对手机的输入指令。

| 文件 | 用途 |
| --- | --- |
| [main.js](main.js) | 读取配置、启动服务和原生程序、处理退出 |
| [service.js](service.js) | 提供网页资源、配对、管理接口、授权连接和 APK 下载 |
| [input.js](input.js) | 验证输入指令，管理按键状态和执行队列 |
| [native.js](native.js) | 与 Windows 原生输入程序通信，提供模拟输入实现 |
| [clipboard.js](clipboard.js) | 在已授权设备之间同步文本剪贴板 |
| [startup.js](startup.js) | 读取和修改当前用户的自动启动设置 |
| [diagnostics.js](diagnostics.js) | 保存容量和保留时间受限的音频诊断记录 |

在项目根目录执行 `npm start -- --open` 启动服务并打开管理页面。默认端口为 `8765`。配对记录与在管理页面保存的设置位于 `data/`，启动时所用的配置项可参考 [config.example.json](../config.example.json)。

仅在可信局域网使用。配置 HTTPS 和多电脑连接的方法见[使用指南](../docs/使用指南.md)。
