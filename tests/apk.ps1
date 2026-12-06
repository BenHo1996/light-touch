param([string]$ApkPath)
$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
Add-Type -AssemblyName System.IO.Compression.FileSystem
$taskVersion = (Get-Content -LiteralPath (Join-Path $taskRoot 'package.json') -Raw | ConvertFrom-Json).version
$taskGradle = Get-Content -LiteralPath (Join-Path $taskRoot 'android\app\build.gradle') -Raw
$taskVersionCode = [regex]::Match($taskGradle, 'versionCode\s+(\d+)').Groups[1].Value
$taskApk = if ($ApkPath) { (Resolve-Path -LiteralPath $ApkPath).Path } else { Join-Path $taskRoot ('downloads\lan-touchpad-android-v' + $taskVersion + '.apk') }
$taskAapt = Join-Path $taskRoot '.tools\android-sdk\build-tools\35.0.0\aapt.exe'
Push-Location -LiteralPath (Split-Path -Parent $taskApk)
try {
    $taskBadging = & $taskAapt dump badging (Split-Path -Leaf $taskApk)
    if ($LASTEXITCODE -ne 0) { throw '无法读取 APK 安装版本。' }
    $taskPackageLine = $taskBadging | Select-String -Pattern '^package:' | Select-Object -First 1
    if (-not $taskPackageLine -or $taskPackageLine.Line -notmatch ("name='cn\.lantouchpad\.app'.*versionCode='" + $taskVersionCode + "'.*versionName='" + [regex]::Escape($taskVersion) + "'")) { throw 'APK 安装版本与当前发布版本不同。' }
    $taskManifest = (& $taskAapt dump xmltree (Split-Path -Leaf $taskApk) AndroidManifest.xml) -join "`n"
    if ($LASTEXITCODE -ne 0) { throw '无法读取 APK 活动配置。' }
    $taskScanActivity = [regex]::Match($taskManifest, '(?s)E: activity[^\r\n]*\r?\n(?:(?!E: activity).)*?cn\.lantouchpad\.app\.PairingCaptureActivity(?:(?!E: activity).)*').Value
    if ($taskScanActivity -notmatch 'android:screenOrientation[^\r\n]*0x1\b' -or $taskScanActivity -notmatch 'android:exported[^\r\n]*0x0\b') { throw 'APK 扫码活动应固定竖屏并限制为应用内部调用。' }
} finally { Pop-Location }
$taskArchive = [IO.Compression.ZipFile]::OpenRead($taskApk)
try {
    foreach ($taskName in @('index.html','style.css','app.js','connection.js','gestures.js','qr.js','native-bridge.js','storage.js','clipboard.js','clipboard-protocol.js','release.js','repeat.js')) {
        $taskEntry = $taskArchive.GetEntry('assets/' + $taskName)
        if (-not $taskEntry) { throw ('APK 缺少本地页面资源：' + $taskName) }
        $taskReader = [IO.StreamReader]::new($taskEntry.Open(), [Text.Encoding]::UTF8)
        try { $taskActual = $taskReader.ReadToEnd() } finally { $taskReader.Dispose() }
        $taskExpected = [IO.File]::ReadAllText((Join-Path $taskRoot ('public\' + $taskName)), [Text.Encoding]::UTF8)
        if (-not [string]::Equals($taskExpected, $taskActual, [StringComparison]::Ordinal)) { throw ('APK 页面资源与当前源代码不同：' + $taskName) }
    }
    foreach ($taskResource in @(
        @{ Name = 'icon.svg'; Source = 'public\icon.svg' },
        @{ Name = 'icon.png'; Source = 'public\icon.png' },
        @{ Name = 'favicon.ico'; Source = 'public\favicon.ico' },
        @{ Name = 'LICENSE.md'; Source = 'LICENSE.md' },
        @{ Name = 'NOTICE'; Source = 'NOTICE' }
    )) {
        $taskEntry = $taskArchive.GetEntry('assets/' + $taskResource.Name)
        if (-not $taskEntry) { throw ('APK 缺少资源：' + $taskResource.Name) }
        $taskStream = $taskEntry.Open()
        $taskMemory = [IO.MemoryStream]::new()
        try {
            $taskStream.CopyTo($taskMemory)
            $taskExpectedBytes = [IO.File]::ReadAllBytes((Join-Path $taskRoot $taskResource.Source))
            if (-not [Linq.Enumerable]::SequenceEqual[byte]($taskExpectedBytes, $taskMemory.ToArray())) { throw ('APK 资源与当前文件不同：' + $taskResource.Name) }
        } finally { $taskStream.Dispose(); $taskMemory.Dispose() }
    }
    if (-not $taskArchive.GetEntry('assets/vendor/jsqr.js')) { throw 'APK 缺少本地二维码识别资源。' }
    Write-Output ('通过：APK 实际安装版本为 v' + $taskVersion + '，12 个页面资源、3 个图标与许可证及 NOTICE 均与当前文件一致，二维码识别资源已包含，扫码活动固定竖屏且不向其他应用开放。')
} finally { $taskArchive.Dispose() }
