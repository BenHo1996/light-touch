# 功能和程序包测试

本目录检查触控手势、连接授权、Windows 原生功能、Android 资源和发布程序包。

在项目根目录打开 PowerShell 7，按需执行下列命令。

| 命令 | 检查内容 |
| --- | --- |
| `npm test` | 单元、服务接口、权限、手势和资源一致性 |
| `npm run test:edge-browser` | 浏览器中的边缘移动和向量转向 |
| `npm run test:drag-browser` | 拖拽加速、四周边缘转向和左键释放 |
| `npm run test:deferred-tap-browser` | 五档点击等待时间、设置保存、双击滚动、长按拖拽和暂存点击取消 |
| `npm run test:compact-layout` | 手机横竖屏布局 |
| `npm run test:android-client` | 模拟 Android 原生接口的网页交互 |
| `npm run test:apk` | 已构建 APK 的安装版本和本地资源 |
| `npm run test:package` | 已构建 Windows ZIP 的启动、下载、退出和敏感文件排除 |
| `npm run screenshots` | 使用模拟输入生成项目首页截图 |

浏览器测试需要 Microsoft Edge。原生测试会操作 Windows 系统输入和剪贴板，应在专用测试环境中执行。APK 和程序包检查需要先完成相应构建。

测试记录见[测试结果](../docs/测试结果.md)，完整命令见项目的 [package.json](../package.json)。
