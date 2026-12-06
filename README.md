<p align="center"><img src="public/icon.png" width="88" height="88" alt="轻触图标"></p>

# LightTouch · 轻触

把手机变成 Windows 电脑的无线触控板和键盘。同一局域网内直接连接，无需账号或中转服务。

## 可以做什么

- 移动鼠标、点击、右键、拖动、滚动和缩放，支持横竖屏。
- 普通移动和长按拖拽均支持快速滑动时平滑加速；开启边缘移动后，保持触摸可持续移动，沿边滑动可转向。
- 输入中文和英文，使用功能键与常用快捷键。
- 切换多台电脑和应用窗口，控制媒体、系统音量及视频快捷键。
- Android 应用可选择同步手机与当前电脑的文本剪贴板。

电脑端支持 Windows 10 / 11，Android 应用支持 Android 8.0 及以上；也提供适合手机和平板浏览器的网页客户端。

## 界面预览

以下为当前网页界面的手机尺寸截图，连接的是模拟电脑。Android 应用使用相同的操作界面。

| 触控板 | 文字与快捷键 | 媒体控制 |
| --- | --- | --- |
| <img src="docs/images/phone-touchpad.png" width="230" alt="轻触竖屏触控板"> | <img src="docs/images/phone-keyboard.png" width="230" alt="轻触文字输入与快捷键"> | <img src="docs/images/phone-media.png" width="230" alt="轻触媒体控制面板"> |

<details>
<summary>查看横屏触控板</summary>

![横屏触控板](docs/images/touchpad-landscape.png)

</details>

## 快速开始

1. 下载 [Windows 程序包](https://github.com/BenHo1996/light-touch/releases/download/v1.6.0/LightTouch-Windows-x64-v1.6.0.zip)，完整解压后双击 `轻触启动器.exe`，打开电脑管理页面。程序包自带运行环境。
2. 手机与电脑连接同一个可信局域网。手机浏览器打开管理页显示的客户端接入地址；使用 Android 应用时，选择菜单中的添加设备并扫描电脑二维码。
3. 在电脑端确认配对请求，再点击允许远程输入。手机显示正在控制后即可操作。

Android 手机可直接下载 [v1.6.0 APK](https://github.com/BenHo1996/light-touch/releases/download/v1.6.0/lan-touchpad-android-v1.6.0.apk)，也可通过电脑管理页面下载。查看[全部版本](https://github.com/BenHo1996/light-touch/releases)。

本版改进拖拽加速与边缘转向，滚动速度最高 10 倍，视频快退与快进支持低频持续控制，并增加点击和边缘操作的触动反馈。详见 [v1.6.0 更新说明](docs/releases/v1.6.0.md)。

<details>
<summary>从源码运行</summary>

安装 Node.js 22 或以上版本，在项目根目录打开 PowerShell 7：

```powershell
npm install --ignore-scripts --no-audit --no-fund --package-lock=false
npm start -- --open
```

构建 Android APK 和 Windows 程序包的方法见[使用指南](docs/使用指南.md#测试与制作程序包)。

</details>

## 常用手势

| 手势 | 功能 |
| --- | --- |
| 单指滑动 / 轻点 | 移动鼠标 / 左键点击 |
| 连续轻点两次 / 双指轻点 | 双击 / 右键 |
| 长按后移动 | 拖动，支持移动加速和边缘持续移动，抬手释放 |
| 轻点一次，再按住并滑动 | 滚动；也可在设置中启用双指滚动 |
| 双指张开或捏合 | 放大或缩小 |
| 开启边缘移动，滑向边缘并保持触摸 | 持续移动；左右边缘上下滑动可转向，抬手停止 |

## 使用与开发

详细的安装、连接、HTTPS、构建和故障排查说明见 [使用指南](docs/使用指南.md)。应用设置中也有离线使用说明。

各目录附有用途说明。[Android 应用](https://github.com/BenHo1996/light-touch/tree/main/android) · [文档与图片](docs/) · [Windows 原生程序](native/) · [网页界面](public/) · [构建脚本](scripts/) · [电脑服务](server/) · [测试](https://github.com/BenHo1996/light-touch/tree/main/tests)

```powershell
npm test                   # 单元与服务测试
npm run test:compact-layout # 横竖屏布局测试，需要 Microsoft Edge
npm run screenshots        # 更新说明中的界面截图，使用模拟输入
npm run build:android      # 构建 Android APK
```

Android 首次构建需要下载开发工具与依赖，并确认 Android SDK 许可。电脑服务默认使用端口 8765，每台被控电脑分别运行一份服务。

## 安全提示

仅在可信局域网使用，不要将端口直接开放到公网。默认 HTTP 不加密，长期使用建议配置受手机信任的 HTTPS 证书。锁屏、UAC 安全桌面和较高权限程序需要在电脑上处理。

配对数据、签名密钥和本地配置不属于源码分发内容，请妥善保管。

## 许可

源码公开，采用 [PolyForm Noncommercial 1.0.0](LICENSE.md)，允许许可范围内的非商业使用、修改与分发，商业使用需另行获得授权。分发时请保留许可证及 [NOTICE](NOTICE)。第三方组件遵循各自的许可，见 [THIRD-PARTY.md](THIRD-PARTY.md)。
