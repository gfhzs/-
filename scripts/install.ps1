#requires -Version 5.1
<#
  星海云乐 · Starcloud Music — 安装 Stellaris Mod 并接入启动器。
  1. 复制 mod\starcloud-music 到 文档\Paradox Interactive\Stellaris\mod\starcloud-music
  2. 生成 starcloud-music.mod，并把 mod/starcloud-music.mod 加入 dlc_load.json（保留原有 mod）
  3. 尽可能登记到 Paradox 启动器 playset（需启动器未运行；失败不影响游戏直接启动）
  用法： powershell -ExecutionPolicy Bypass -File scripts\install.ps1
  选项： -SkipLauncherDb  不写启动器数据库
#>
param([switch]$SkipLauncherDb)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$docs = Join-Path $env:USERPROFILE 'Documents\Paradox Interactive\Stellaris'
$modRoot = Join-Path $docs 'mod'
$modSrc = Join-Path $root 'mod\starcloud-music'
$installDir = Join-Path $modRoot 'starcloud-music'
$modFile = Join-Path $modRoot 'starcloud-music.mod'
$modRegistryId = 'mod/starcloud-music.mod'
$dlcLoad = Join-Path $docs 'dlc_load.json'
$launcherDb = Join-Path $docs 'launcher-v2.sqlite'
$pyScript = Join-Path $PSScriptRoot 'register_mod_db.py'

function Write-Step($msg) { Write-Host "==> $msg" -ForegroundColor Cyan }
function Write-Ok($msg) { Write-Host "    $msg" -ForegroundColor Green }
function Write-Warn2($msg) { Write-Host "    ! $msg" -ForegroundColor Yellow }

if (-not (Test-Path -LiteralPath (Join-Path $modSrc 'descriptor.mod'))) { throw "找不到 Mod 源文件：$modSrc" }
if (-not (Test-Path -LiteralPath $docs)) { throw "未找到 Stellaris 用户目录：$docs（请先启动一次游戏，或确认游戏已安装）" }
New-Item -ItemType Directory -Force -Path $modRoot | Out-Null

Write-Step "安装 Mod 到 $installDir"
if (Test-Path -LiteralPath $installDir) { Remove-Item -LiteralPath $installDir -Recurse -Force }
New-Item -ItemType Directory -Force -Path $installDir | Out-Null
Copy-Item -Path (Join-Path $modSrc '*') -Destination $installDir -Recurse -Force
Write-Ok ("已复制 {0} 个文件" -f (Get-ChildItem -LiteralPath $installDir -Recurse -File).Count)

Write-Step "写入 mod 描述符"
$pathForMod = $installDir.Replace('\', '/')
$descriptor = @"
version="1.0.0"
tags={
	"Sound"
	"Interface"
}
name="星海云乐 | Starcloud Music"
picture="thumbnail.png"
supported_version="v4.6.*"
path="$pathForMod"
"@
[System.IO.File]::WriteAllText($modFile, $descriptor, (New-Object System.Text.UTF8Encoding($false)))
Write-Ok $modFile

Write-Step "更新 dlc_load.json（保留已有 Mod）"
if (-not (Test-Path -LiteralPath $dlcLoad)) {
  $newLoad = [ordered]@{ enabled_mods = @($modRegistryId); disabled_dlcs = @() }
  [System.IO.File]::WriteAllText($dlcLoad, ($newLoad | ConvertTo-Json -Depth 5), (New-Object System.Text.UTF8Encoding($false)))
} else {
  $backup = "$dlcLoad.starcloud-backup"
  if (-not (Test-Path -LiteralPath $backup)) { Copy-Item -LiteralPath $dlcLoad -Destination $backup -Force }
  $raw = [System.IO.File]::ReadAllText($dlcLoad, [System.Text.Encoding]::UTF8)
  try { $load = $raw | ConvertFrom-Json } catch { throw "无法解析 dlc_load.json：$($_.Exception.Message)" }
  $mods = @()
  if ($load.enabled_mods) { $mods = @($load.enabled_mods) }
  if ($mods -notcontains $modRegistryId) { $mods += $modRegistryId }
  $ordered = [ordered]@{}
  foreach ($p in $load.PSObject.Properties) { $ordered[$p.Name] = $p.Value }
  $ordered['enabled_mods'] = $mods
  if (-not $ordered.Contains('disabled_dlcs')) { $ordered['disabled_dlcs'] = @() }
  [System.IO.File]::WriteAllText($dlcLoad, ($ordered | ConvertTo-Json -Depth 5), (New-Object System.Text.UTF8Encoding($false)))
}
Write-Ok "enabled_mods += $modRegistryId"

if (-not $SkipLauncherDb) {
  Write-Step "登记到 Paradox 启动器 playset（可选）"
  $launcherRunning = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match 'paradox|launcher|bootstrapper' }
  if ($launcherRunning) {
    Write-Warn2 "检测到 Paradox 启动器正在运行，跳过数据库登记；请在启动器 Mod 列表手动启用「星海云乐」，或关闭启动器后重新运行本脚本。"
  } elseif (-not (Test-Path -LiteralPath $launcherDb)) {
    Write-Warn2 "未找到 launcher-v2.sqlite，跳过启动器登记；直接启动游戏仍会加载 Mod。"
  } else {
    $dbBackup = "$launcherDb.starcloud-backup"
    if (-not (Test-Path -LiteralPath $dbBackup)) { Copy-Item -LiteralPath $launcherDb -Destination $dbBackup -Force }
    $python = $null
    foreach ($cand in @((Join-Path $env:USERPROFILE '.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe'), 'python.exe', 'python3.exe')) {
      if (Test-Path -LiteralPath $cand) { $python = $cand; break }
      $cmd = Get-Command $cand -ErrorAction SilentlyContinue
      if ($cmd) { $python = $cmd.Source; break }
    }
    if (-not $python) {
      Write-Warn2 "未找到 Python，跳过启动器数据库登记；直接启动游戏仍会加载 Mod。"
    } else {
      try {
        $out = & $python $pyScript add $launcherDb $installDir $modRegistryId 2>&1
        if ($LASTEXITCODE -eq 0) { Write-Ok "已登记到当前 playset（备份：$dbBackup）" }
        else { Write-Warn2 "启动器登记失败（不影响直接启动）：$out" }
      } catch {
        Write-Warn2 "启动器登记失败（不影响直接启动）：$($_.Exception.Message)"
      }
    }
  }
}

Write-Host ""
Write-Host "安装完成。" -ForegroundColor Green
Write-Host "  1) 启动桌面端：  $root\启动星海云乐.cmd"
Write-Host "  2) 在桌面端点「启动星海」，或从 Steam / 启动器启动 Stellaris（Mod 已启用）。"
Write-Host "  3) 进入游戏后按 Ctrl+Shift+M 呼出悬浮 HUD；音乐按钮打开「星海云乐」桥接面板。"
Write-Host "  卸载： powershell -ExecutionPolicy Bypass -File scripts\uninstall.ps1"
