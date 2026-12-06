param([switch]$DebugBuild, [switch]$ConnectedTests)
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'scripts\build-android.ps1') -DebugBuild:$DebugBuild -ConnectedTests:$ConnectedTests
