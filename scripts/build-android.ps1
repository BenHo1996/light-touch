param([switch]$DebugBuild, [switch]$ConnectedTests)
function Invoke-AndroidBuild {
$ErrorActionPreference = 'Stop'
$taskRoot = if ($env:LAN_TOUCHPAD_BUILD_ROOT) { $env:LAN_TOUCHPAD_BUILD_ROOT } else { Split-Path -Parent $PSScriptRoot }
$taskTools = Join-Path $taskRoot '.tools'
$taskJdkFolder = Join-Path $taskTools 'jdk'
if (-not (Test-Path -LiteralPath $taskJdkFolder)) { & (Join-Path $PSScriptRoot 'android-setup.ps1') }
$taskJdk = Get-ChildItem -LiteralPath $taskJdkFolder -Directory | Select-Object -First 1
$taskJava = Join-Path $taskJdk.FullName 'bin\java.exe'
$env:JAVA_HOME = $taskJdk.FullName
$env:ANDROID_HOME = Join-Path $taskTools 'android-sdk'
$env:GRADLE_USER_HOME = Join-Path $taskTools 'gradle-cache'
if (-not (Test-Path -LiteralPath (Join-Path $env:ANDROID_HOME 'platforms\android-35\android.jar'))) { & (Join-Path $PSScriptRoot 'android-sdk.ps1') }
$taskAssets = Join-Path $taskRoot 'android\app\src\main\assets'
New-Item -ItemType Directory -Path (Join-Path $taskAssets 'vendor') -Force | Out-Null
foreach ($taskFile in @('index.html','style.css','app.js','connection.js','gestures.js','qr.js','native-bridge.js','storage.js','clipboard.js','clipboard-protocol.js','release.js','repeat.js','icon.svg','icon.png','favicon.ico')) {
    Copy-Item -LiteralPath (Join-Path $taskRoot ('public\' + $taskFile)) -Destination (Join-Path $taskAssets $taskFile) -Force
}
Copy-Item -LiteralPath (Join-Path $taskRoot 'node_modules\jsqr\dist\jsQR.js') -Destination (Join-Path $taskAssets 'vendor\jsqr.js') -Force
New-Item -ItemType Directory -Path (Join-Path $taskRoot '.private\android-signing') -Force | Out-Null
if ($DebugBuild) {
    $taskDebugKey = Join-Path $taskRoot '.private\android-signing\debug.keystore'
    if (-not (Test-Path -LiteralPath $taskDebugKey)) {
        & (Join-Path $taskJdk.FullName 'bin\keytool.exe') '-genkeypair' '-storetype' 'JKS' '-keystore' $taskDebugKey '-alias' 'androiddebugkey' '-keyalg' 'RSA' '-keysize' '2048' '-validity' '10000' '-dname' 'CN=Android Debug, O=Android, C=US' '-storepass' 'android' '-keypass' 'android'
        if ($LASTEXITCODE -ne 0) { throw '无法创建独立测试应用的签名密钥。' }
    }
}
Copy-Item -LiteralPath (Join-Path $taskRoot 'THIRD-PARTY.md') -Destination (Join-Path $taskAssets 'THIRD-PARTY.md') -Force
Copy-Item -LiteralPath (Join-Path $taskRoot 'LICENSE.md') -Destination (Join-Path $taskAssets 'LICENSE.md') -Force
Copy-Item -LiteralPath (Join-Path $taskRoot 'NOTICE') -Destination (Join-Path $taskAssets 'NOTICE') -Force
if (Test-Path -LiteralPath (Join-Path $taskRoot 'docs\licenses')) { Copy-Item -LiteralPath (Join-Path $taskRoot 'docs\licenses') -Destination $taskAssets -Recurse -Force }
if (-not $DebugBuild) {
    $taskSigning = Join-Path $taskRoot '.private\android-signing'
    New-Item -ItemType Directory -Path $taskSigning -Force | Out-Null
    $taskPasswordFile = Join-Path $taskSigning 'password.dat'
    $env:LAN_TOUCHPAD_KEYSTORE = Join-Path $taskSigning 'client.keystore'
    if (Test-Path -LiteralPath $taskPasswordFile) {
        $taskSecurePassword = Get-Content -LiteralPath $taskPasswordFile -Raw | ConvertTo-SecureString
    } else {
        if (Test-Path -LiteralPath $env:LAN_TOUCHPAD_KEYSTORE) { throw '缺少签名密钥的本机密码文件，请恢复 .private/android-signing 的备份。' }
        $taskSecret = [Convert]::ToBase64String([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
        $taskSecurePassword = ConvertTo-SecureString -String $taskSecret -AsPlainText -Force
        [IO.File]::WriteAllText($taskPasswordFile, (ConvertFrom-SecureString -SecureString $taskSecurePassword))
    }
    $taskPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($taskSecurePassword)
    try { $env:LAN_TOUCHPAD_STORE_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($taskPointer) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($taskPointer) }
    if (-not (Test-Path -LiteralPath $env:LAN_TOUCHPAD_KEYSTORE)) {
        & (Join-Path $taskJdk.FullName 'bin\keytool.exe') '-genkeypair' '-storetype' 'PKCS12' '-keystore' $env:LAN_TOUCHPAD_KEYSTORE '-alias' 'lantouchpad' '-keyalg' 'RSA' '-keysize' '2048' '-validity' '10000' '-dname' 'CN=Lan Touchpad, O=Local LAN, C=CN' '-storepass:env' 'LAN_TOUCHPAD_STORE_PASSWORD' '-keypass:env' 'LAN_TOUCHPAD_STORE_PASSWORD'
        if ($LASTEXITCODE -ne 0) { throw '无法创建 Android 程序签名密钥。' }
    }
}
$taskGradle = Join-Path $taskTools 'gradle\gradle-8.9\lib\gradle-launcher-8.9.jar'
$taskTargets = if ($DebugBuild) { @('testDebugUnitTest','assembleDebug','assembleDebugAndroidTest') } else { @('testReleaseUnitTest','assembleRelease') }
if ($ConnectedTests) { $taskTargets += 'connectedDebugAndroidTest' }
try {
    & $taskJava '-classpath' $taskGradle 'org.gradle.launcher.GradleMain' '--no-daemon' '--console=plain' '-p' (Join-Path $taskRoot 'android') @taskTargets
    if ($LASTEXITCODE -ne 0) { throw 'Android 构建或测试未通过。' }
    if (-not $DebugBuild) {
        $taskOutput = Join-Path $taskRoot 'downloads'
        New-Item -ItemType Directory -Path $taskOutput -Force | Out-Null
        Copy-Item -LiteralPath (Join-Path $taskRoot 'android\app\build\outputs\apk\release\app-release.apk') -Destination (Join-Path $taskOutput 'lan-touchpad-android.apk') -Force
        $taskVersion = (Get-Content -LiteralPath (Join-Path $taskRoot 'package.json') -Raw | ConvertFrom-Json).version
        if ($taskVersion -notmatch '^\d+\.\d+\.\d+$') { throw '程序版本格式无效。' }
        $taskNamedApk = 'lan-touchpad-android-v' + $taskVersion + '.apk'
        Copy-Item -LiteralPath (Join-Path $taskOutput 'lan-touchpad-android.apk') -Destination (Join-Path $taskOutput $taskNamedApk) -Force
        Write-Output ('可安装的 Android APK：' + (Join-Path (Split-Path -Parent $PSScriptRoot) ('downloads\' + $taskNamedApk)))
    }
} finally { Remove-Item Env:LAN_TOUCHPAD_STORE_PASSWORD -ErrorAction SilentlyContinue }
}

$taskMappedDrive = $null
try {
    $taskOriginalRoot = Split-Path -Parent $PSScriptRoot
    if ($taskOriginalRoot -match '[^\x00-\x7F]') {
        foreach ($taskDrive in @('R:','S:','T:','U:','V:','W:','X:','Y:','Z:')) {
            if (-not (Test-Path -LiteralPath ($taskDrive + '\'))) { $taskMappedDrive = $taskDrive; break }
        }
        if (-not $taskMappedDrive) { throw 'Android 构建需要一个可用的临时盘符，以支持含中文的项目路径。' }
        & subst.exe $taskMappedDrive $taskOriginalRoot
        if ($LASTEXITCODE -ne 0) { $taskMappedDrive = $null; throw '无法为 Android 构建创建临时路径。' }
        $env:LAN_TOUCHPAD_BUILD_ROOT = $taskMappedDrive + '\'
    }
    Invoke-AndroidBuild
} finally {
    Remove-Item Env:LAN_TOUCHPAD_BUILD_ROOT -ErrorAction SilentlyContinue
    if ($taskMappedDrive) { & subst.exe $taskMappedDrive '/D' }
}
