$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
$taskArchive = Get-ChildItem -LiteralPath (Join-Path $taskRoot 'dist') -Filter '*.zip' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $taskArchive) { throw '请先生成 Windows 程序包。' }
$taskTarget = Join-Path $taskRoot ('test-results\package-' + [Guid]::NewGuid().ToString('N'))
Expand-Archive -LiteralPath $taskArchive.FullName -DestinationPath $taskTarget
$taskFolder = Get-ChildItem -LiteralPath $taskTarget -Directory | Select-Object -First 1
node (Join-Path $PSScriptRoot 'package.mjs') $taskFolder.FullName
if ($LASTEXITCODE -ne 0) { throw '程序包测试失败。' }
