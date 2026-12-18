#requires -Version 5.1
<#
  Build the portable 星海云乐 runtime:
    runtime\StarcloudMusic\StarcloudMusic.exe        (launcher, custom icon)
    runtime\StarcloudMusic\StarcloudMusicCore.exe    (renamed Electron 44.11.5)
    runtime\StarcloudMusic\resources\app\...        (copy of app\)
  Run from anywhere:  powershell -ExecutionPolicy Bypass -File scripts\build.ps1
#>
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$base = Join-Path $root 'runtime\electron-base'
$target = Join-Path $root 'runtime\StarcloudMusic'
$appSrc = Join-Path $root 'app'
$launcherSrc = Join-Path $root 'launcher\StarcloudMusicLauncher.cs'
$icon = Join-Path $appSrc 'assets\icon.ico'
$csc = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'

if (-not (Test-Path -LiteralPath (Join-Path $base 'electron.exe'))) {
  $zip = Join-Path $root 'vendor\electron-v44.11.5-win32-x64.zip'
  if (-not (Test-Path -LiteralPath $zip)) { throw "Missing Electron base: $base or $zip" }
  Write-Host "Extracting Electron base from vendor zip..." -ForegroundColor Cyan
  New-Item -ItemType Directory -Force -Path $base | Out-Null
  Expand-Archive -LiteralPath $zip -DestinationPath $base -Force
}
if (-not (Test-Path -LiteralPath $csc)) { throw "csc.exe not found: $csc" }

Write-Host "Preparing runtime\StarcloudMusic ..." -ForegroundColor Cyan
if (Test-Path -LiteralPath $target) {
  Get-Process -Name 'StarcloudMusicCore','StarcloudMusic' -ErrorAction SilentlyContinue | ForEach-Object { try { $_.Kill() } catch {} }
  Start-Sleep -Milliseconds 400
  Remove-Item -LiteralPath $target -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $target | Out-Null
Copy-Item -Path (Join-Path $base '*') -Destination $target -Recurse -Force
$core = Join-Path $target 'StarcloudMusicCore.exe'
Move-Item -LiteralPath (Join-Path $target 'electron.exe') -Destination $core -Force
$defaultApp = Join-Path $target 'resources\default_app.asar'
if (Test-Path -LiteralPath $defaultApp) { Remove-Item -LiteralPath $defaultApp -Force }
$appDst = Join-Path $target 'resources\app'
if (Test-Path -LiteralPath $appDst) { Remove-Item -LiteralPath $appDst -Recurse -Force }
New-Item -ItemType Directory -Force -Path $appDst | Out-Null
Copy-Item -Path (Join-Path $appSrc '*') -Destination $appDst -Recurse -Force

Write-Host "Compiling launcher..." -ForegroundColor Cyan
$launcher = Join-Path $target 'StarcloudMusic.exe'
& $csc /nologo /target:winexe /optimize+ /win32icon:"$icon" /r:System.Windows.Forms.dll /out:"$launcher" "$launcherSrc"
if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $launcher)) { throw "Launcher compile failed ($LASTEXITCODE)" }

Write-Host "Build complete:" -ForegroundColor Green
Write-Host "  $launcher"
Write-Host "  $core"
Write-Host "  $appDst"
$size = (Get-ChildItem -LiteralPath $target -Recurse -File | Measure-Object Length -Sum).Sum
Write-Host ("  total size: {0:N1} MB" -f ($size / 1MB))
