# 手机触控界面和电脑管理页面

本目录提供浏览器客户端、Android 应用共用的触控界面，以及电脑端管理页面。

| 文件 | 用途 |
| --- | --- |
| [index.html](index.html)、[app.js](app.js)、[style.css](style.css) | 手机操作界面与横竖屏布局 |
| [gestures.js](gestures.js) | 点击、拖动、滚动、缩放、滑动加速和边缘转向 |
| [connection.js](connection.js) | 配对连接、电脑切换、输入发送与重连 |
| [native-bridge.js](native-bridge.js) | 网页与 Android 原生功能之间的消息通信 |
| [storage.js](storage.js)、[clipboard.js](clipboard.js) | 设置保存和文本剪贴板同步 |
| [qr.js](qr.js)、[repeat.js](repeat.js) | 二维码识别和按住按钮时重复操作 |
| [admin.html](admin.html)、[admin.js](admin.js) | 电脑端配对审批、输入权限和启动设置 |
| [icon.svg](icon.svg)、[icon.png](icon.png)、[favicon.ico](favicon.ico) | 与 Android 客户端一致的应用图标 |
| [release.js](release.js) | 网页客户端版本信息 |

在项目根目录执行 `npm start -- --open` 启动服务并打开管理页面。界面预览和连接方法见[项目首页](../README.md)。
