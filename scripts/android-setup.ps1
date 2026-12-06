$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
$taskTools = Join-Path $taskRoot '.tools'
New-Item -ItemType Directory -Path $taskTools -Force | Out-Null
$taskDownloads = @(
    @{ Name = 'jdk'; Url = 'https://api.adoptium.net/v3/binary/latest/17/ga/windows/x64/jdk/hotspot/normal/eclipse?project=jdk'; File = 'jdk17.zip' },
    @{ Name = 'gradle'; Url = 'https://downloads.gradle.org/distributions/gradle-8.9-bin.zip'; File = 'gradle.zip' },
    @{ Name = 'commandline'; Url = 'https://dl.google.com/android/repository/commandlinetools-win-13114758_latest.zip'; File = 'commandline.zip' }
)
foreach ($taskDownload in $taskDownloads) {
    $taskFolder = Join-Path $taskTools $taskDownload.Name
    if (-not (Test-Path -LiteralPath $taskFolder)) {
        $taskArchive = Join-Path $taskTools $taskDownload.File
        Write-Output ('下载构建工具：' + $taskDownload.Name)
        Invoke-WebRequest -Uri $taskDownload.Url -OutFile $taskArchive
        Expand-Archive -LiteralPath $taskArchive -DestinationPath $taskFolder
    }
}
Write-Output 'Android 构建工具已下载到项目的 .tools 目录。'
