param(
    [int]$Port,
    [string]$TlsCert,
    [string]$TlsKey
)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$taskNode = Join-Path $PSScriptRoot 'runtime\node.exe'
if (-not (Test-Path -LiteralPath $taskNode)) {
    $taskCommand = Get-Command node -ErrorAction SilentlyContinue
    if (-not $taskCommand) { throw '请安装 Node.js 22 或以上版本，或使用带有 runtime 文件夹的 Windows 程序包。' }
    $taskNode = $taskCommand.Source
}
$taskMissing = @('ws', 'qrcode', 'jsqr', 'ajv') | Where-Object { -not (Test-Path -LiteralPath (Join-Path $PSScriptRoot "node_modules\$_\package.json")) }
if ($taskMissing) {
    npm install --ignore-scripts --no-audit --no-fund --package-lock=false --cache (Join-Path $PSScriptRoot '.npm-cache')
    if ($LASTEXITCODE -ne 0) { throw '依赖安装失败，请检查网络连接和目录写入权限。' }
}
$taskArguments = @('server/main.js', '--open')
if ($PSBoundParameters.ContainsKey('Port')) { $taskArguments += @('--port', $Port) }
if ($TlsCert) { $taskArguments += @('--tls-cert', $TlsCert) }
if ($TlsKey) { $taskArguments += @('--tls-key', $TlsKey) }
& $taskNode @taskArguments
