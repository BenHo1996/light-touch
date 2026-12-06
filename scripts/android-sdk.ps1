$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
$taskTools = Join-Path $taskRoot '.tools'
$taskJdk = Get-ChildItem -LiteralPath (Join-Path $taskTools 'jdk') -Directory | Select-Object -First 1
$taskJava = Join-Path $taskJdk.FullName 'bin\java.exe'
$taskSdk = Join-Path $taskTools 'android-sdk'
New-Item -ItemType Directory -Path $taskSdk -Force | Out-Null
$taskClasspath = Join-Path $taskTools 'commandline\cmdline-tools\lib\sdkmanager-classpath.jar'
$taskAnswers = 1..40 | ForEach-Object { 'y' }
$taskAnswers | & $taskJava '-Duser.home=.tools/java-user' '-classpath' $taskClasspath 'com.android.sdklib.tool.sdkmanager.SdkManagerCli' ('--sdk_root=' + $taskSdk) '--licenses'
if ($LASTEXITCODE -ne 0) { throw 'Android SDK 许可处理未完成。' }
$taskAnswers | & $taskJava '-Duser.home=.tools/java-user' '-classpath' $taskClasspath 'com.android.sdklib.tool.sdkmanager.SdkManagerCli' ('--sdk_root=' + $taskSdk) 'platforms;android-35' 'build-tools;35.0.0' 'platform-tools'
if ($LASTEXITCODE -ne 0) { throw 'Android SDK 安装失败。' }
