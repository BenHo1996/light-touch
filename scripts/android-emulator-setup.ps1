$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
$taskTools = Join-Path $taskRoot '.tools'
$taskJdk = Get-ChildItem -LiteralPath (Join-Path $taskTools 'jdk') -Directory | Select-Object -First 1
$taskJava = Join-Path $taskJdk.FullName 'bin\java.exe'
$env:ANDROID_HOME = Join-Path $taskTools 'android-sdk'
$env:ANDROID_AVD_HOME = Join-Path $taskTools 'avd'
New-Item -ItemType Directory -Path $env:ANDROID_AVD_HOME -Force | Out-Null
$taskClasspath = Join-Path $taskTools 'commandline\cmdline-tools\lib\sdkmanager-classpath.jar'
& $taskJava '-classpath' $taskClasspath 'com.android.sdklib.tool.sdkmanager.SdkManagerCli' ('--sdk_root=' + $env:ANDROID_HOME) 'emulator' 'system-images;android-35;google_apis;x86_64'
if ($LASTEXITCODE -ne 0) { throw 'Android 模拟器资源安装失败。' }
$taskSdkTools = Join-Path $env:ANDROID_HOME 'cmdline-tools\latest'
if (-not (Test-Path -LiteralPath $taskSdkTools)) {
    New-Item -ItemType Directory -Path (Split-Path -Parent $taskSdkTools) -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $taskTools 'commandline\cmdline-tools') -Destination $taskSdkTools -Recurse
}
$taskAvdClasspath = Join-Path $taskSdkTools 'lib\avdmanager-classpath.jar'
if (-not (Test-Path -LiteralPath (Join-Path $env:ANDROID_AVD_HOME 'lan-touchpad-test.ini'))) {
    'no' | & $taskJava ('-Dcom.android.sdkmanager.toolsdir=' + $taskSdkTools) '-classpath' $taskAvdClasspath 'com.android.sdklib.tool.AvdManagerCli' 'create' 'avd' '--name' 'lan-touchpad-test' '--package' 'system-images;android-35;google_apis;x86_64' '--device' 'pixel_5'
    if ($LASTEXITCODE -ne 0) { throw '无法创建项目专用 Android 模拟设备。' }
}
