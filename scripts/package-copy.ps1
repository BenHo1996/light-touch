param([Parameter(Mandatory)][string]$SourceRoot, [Parameter(Mandatory)][string]$Destination, [Parameter(Mandatory)][string]$NodePath, [Parameter(Mandatory)][string]$LauncherPath)
$ErrorActionPreference = 'Stop'
$taskSource = (Resolve-Path -LiteralPath $SourceRoot).Path
$taskDestination = (Resolve-Path -LiteralPath $Destination).Path
$taskDistRoot = Join-Path $taskSource 'dist'
if (-not $taskDestination.StartsWith($taskDistRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw '程序包目录必须在项目的 dist 子目录中。' }
foreach ($taskEntry in @('server', 'public', 'native', 'scripts', 'docs', '启动.ps1', '打开管理界面.ps1', 'config.example.json', 'README.md', 'LICENSE.md', 'NOTICE', 'THIRD-PARTY.md', 'package.json')) {
    Copy-Item -LiteralPath (Join-Path $taskSource $taskEntry) -Destination (Join-Path $taskDestination $taskEntry) -Recurse
}
$taskVersion = (Get-Content -LiteralPath (Join-Path $taskSource 'package.json') -Raw | ConvertFrom-Json).version
if ($taskVersion -notmatch '^\d+\.\d+\.\d+$') { throw '程序版本格式无效。' }
New-Item -ItemType Directory -Path (Join-Path $taskDestination 'downloads') | Out-Null
$taskApkName = 'lan-touchpad-android-v' + $taskVersion + '.apk'
Copy-Item -LiteralPath (Join-Path $taskSource ('downloads\' + $taskApkName)) -Destination (Join-Path $taskDestination ('downloads\' + $taskApkName))
Copy-Item -LiteralPath (Join-Path $taskSource ('downloads\' + $taskApkName)) -Destination (Join-Path $taskDestination 'downloads\lan-touchpad-android.apk')
Copy-Item -LiteralPath $LauncherPath -Destination (Join-Path $taskDestination '轻触启动器.exe')
New-Item -ItemType Directory -Path (Join-Path $taskDestination 'build'), (Join-Path $taskDestination 'runtime'), (Join-Path $taskDestination 'node_modules') | Out-Null
Copy-Item -LiteralPath (Join-Path $taskSource 'build\InputBridge.exe') -Destination (Join-Path $taskDestination 'build\InputBridge.exe')
Copy-Item -LiteralPath (Join-Path $taskSource 'build\Startup.exe') -Destination (Join-Path $taskDestination 'build\Startup.exe')
Copy-Item -LiteralPath $NodePath -Destination (Join-Path $taskDestination 'runtime\node.exe')
Copy-Item -LiteralPath (Join-Path $taskSource 'docs\Node-LICENSE.txt') -Destination (Join-Path $taskDestination 'runtime\LICENSE.txt')
Get-ChildItem -LiteralPath (Join-Path $taskSource 'node_modules') -Force | Where-Object { $_.Name -notin @('playwright-core', '.bin', '.package-lock.json') } | ForEach-Object {
    Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $taskDestination 'node_modules' $_.Name) -Recurse
}
Compress-Archive -LiteralPath $taskDestination -DestinationPath ($taskDestination + '.zip') -CompressionLevel Optimal
