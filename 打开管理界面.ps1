$ErrorActionPreference = 'Stop'
$taskEntry = Join-Path $PSScriptRoot 'data\管理界面.url'
if (-not (Test-Path -LiteralPath $taskEntry)) { throw '请先启动服务。' }
Invoke-Item -LiteralPath $taskEntry
