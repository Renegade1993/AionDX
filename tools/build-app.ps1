<#
.SYNOPSIS
  Trial build of the desktop app from AionUi's public source (phase 1 of the independence plan, December 22nd, 2026).
  Builds into its own folder, never into upstream\, vendor\ or dist\. Every step has a deadline and stops when the stop file appears.

.EXAMPLE
  powershell -NoProfile -File tools\build-app.ps1                 (all steps: clone, install, compile, package)
  powershell -NoProfile -File tools\build-app.ps1 -From compile   (start at a later step, keeping the clone)

  Output: <work>\aionui\out\win-unpacked\AionUi.exe; one log per step in <work>\logs.
  Stop: create <work>\stop. The trial app takes the name AionUi and the aionui:// handler, so start it only through tools\live-app.js.
#>
param(
  [string]$Tag = 'v2.2.2',
  [string]$Work = (Join-Path $env:LOCALAPPDATA 'aiondx-build\app'),
  [ValidateSet('clone', 'install', 'compile', 'package')][string]$From = 'clone'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$src = Join-Path $Work 'aionui'
$logs = Join-Path $Work 'logs'
$stop = Join-Path $Work 'stop'
New-Item -ItemType Directory -Force $logs | Out-Null
if (Test-Path $stop) { Remove-Item -LiteralPath $stop -Force }

# The variables upstream's CI sets, or that keep this PC's paths and keys out of the result (see the research note 06).
$env:HUSKY = '0'
$env:CI = 'true'
$env:AIONUI_HUB_TAG = 'dist-ebc6a2b'
$env:NODE_OPTIONS = '--max-old-space-size=8192'
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
$env:ELECTRON_CACHE = Join-Path $Work 'cache\electron'
$env:ELECTRON_BUILDER_CACHE = Join-Path $Work 'cache\electron-builder'
foreach ($v in 'SENTRY_DSN', 'SENTRY_AUTH_TOKEN', 'IS_DISCONTINUED_BUILD', 'AIONUI_BACKEND_RUN_ID') { Remove-Item "Env:$v" -ErrorAction SilentlyContinue }

function Invoke-Step([string]$name, [string]$dir, [string]$command, [int]$minutes) {
  $log = Join-Path $logs "$name.log"
  Write-Host "== $name (limit $minutes min)"
  $p = Start-Process -FilePath cmd.exe -ArgumentList "/c $command > `"$log`" 2>&1" -WorkingDirectory $dir -WindowStyle Hidden -PassThru
  $null = $p.Handle
  $end = (Get-Date).AddMinutes($minutes)
  while (-not $p.WaitForExit(5000)) {
    if ((Get-Date) -gt $end -or (Test-Path $stop)) {
      taskkill.exe /PID $p.Id /T /F | Out-Null
      throw "$name stopped: $(if (Test-Path $stop) { 'stop file' } else { "over $minutes minutes" }). Log: $log"
    }
  }
  if ($p.ExitCode -ne 0) { throw "$name failed with exit $($p.ExitCode). Log: $log" }
}

$order = @('clone', 'install', 'compile', 'package')
$start = $order.IndexOf($From)

if ($start -le 0) {
  if (Test-Path $src) { throw "$src already exists; delete it or use -From install" }
  Invoke-Step 'clone' $Work "git -c advice.detachedHead=false clone --branch $Tag `"$(Join-Path $root 'upstream')`" aionui" 15
}
if ($start -le 1) { Invoke-Step 'install' $src 'bun install --frozen-lockfile' 40 }
if ($start -le 2) {
  Invoke-Step 'compile' $src 'bunx electron-vite build --config packages/desktop/electron.vite.config.ts' 40
  Invoke-Step 'mcp-servers' $src 'node scripts/build-mcp-servers.js' 10
}
# AionDX's own AionCore, the Node it manages and the hub files go beside the app before it is packaged.
$core = Join-Path $root 'vendor\release\stage\AionDX\resources\bundled-aioncore'
$hub = Join-Path $root 'vendor\aionui-base\resources\hub'
foreach ($need in $core, $hub) { if (-not (Test-Path $need)) { throw "missing $need" } }
New-Item -ItemType Directory -Force (Join-Path $src 'resources') | Out-Null
foreach ($pair in @(@($core, 'resources\bundled-aioncore'), @($hub, 'resources\hub'))) {
  $to = Join-Path $src $pair[1]
  if (Test-Path $to) { Remove-Item -LiteralPath $to -Recurse -Force }
  Copy-Item -LiteralPath $pair[0] -Destination $to -Recurse
}
Invoke-Step 'package' $src 'bunx electron-builder --config packages/desktop/electron-builder.yml --win --x64 --dir --publish=never --config.win.signAndEditExecutable=false' 30

$exe = Join-Path $src 'out\win-unpacked\AionUi.exe'
if (-not (Test-Path $exe)) { throw "no app at $exe" }
$size = [math]::Round(((Get-ChildItem (Split-Path $exe) -Recurse -File | Measure-Object Length -Sum).Sum) / 1MB)
Write-Host "built $exe ($size MB)"
