#requires -Version 5.1
<#
  卸载 星海云乐 Stellaris Mod（保留桌面端、设置与音乐缓存）。
  自动恢复 dlc_load.json / 启动器数据库中的 Mod 条目，不删除其他 Mod。
#>
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$docs = Join-Path $env:USERPROFILE 'Documents\Paradox Interactive\Stellaris'
$modRoot = Join-Path $docs 'mod'
$installDir = Join-Path $modRoot 'starcloud-music'
$modFile = Join-Path $modRoot 'starcloud-music.mod'
$modRegistryId = 'mod/starcloud-music.mod'
$dlcLoad = Join-Path $docs 'dlc_load.json'
$launcherDb = Join-Path $docs 'launcher-v2.sqlite'
$pyScript = Join-Path $PSScriptRoot 'register_mod_db.py'

Write-Host "==> 移除 Mod 文件" -ForegroundColor Cyan
if (Test-Path -LiteralPath $installDir) { Remove-Item -LiteralPath $installDir -Recurse -Force; Write-Host "    已删除 $installDir" }
if (Test-Path -LiteralPath $modFile) { Remove-Item -LiteralPath $modFile -Force; Write-Host "    已删除 $modFile" }

Write-Host "==> 从 dlc_load.json 移除条目" -ForegroundColor Cyan
if (Test-Path -LiteralPath $dlcLoad) {
  try {
    $raw = [System.IO.File]::ReadAllText($dlcLoad, [System.Text.Encoding]::UTF8)
    $load = $raw | ConvertFrom-Json
    $mods = @()
    if ($load.enabled_mods) { $mods = @($load.enabled_mods | Where-Object { $_ -ne $modRegistryId }) }
    $ordered = [ordered]@{}
    foreach ($p in $load.PSObject.Properties) { $ordered[$p.Name] = $p.Value }
    $ordered['enabled_mods'] = $mods
    [System.IO.File]::WriteAllText($dlcLoad, ($ordered | ConvertTo-Json -Depth 5), (New-Object System.Text.UTF8Encoding($false)))
    Write-Host "    已移除 $modRegistryId"
  } catch { Write-Host "    ! 无法更新 dlc_load.json：$($_.Exception.Message)" -ForegroundColor Yellow }
}

if (Test-Path -LiteralPath $launcherDb) {
  $python = $null
  foreach ($cand in @((Join-Path $env:USERPROFILE '.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe'), 'python.exe', 'python3.exe')) {
    if (Test-Path -LiteralPath $cand) { $python = $cand; break }
    $cmd = Get-Command $cand -ErrorAction SilentlyContinue
    if ($cmd) { $python = $cmd.Source; break }
  }
  if ($python) {
    try {
      $out = & $python $pyScript remove $launcherDb $modRegistryId 2>&1
      if ($LASTEXITCODE -eq 0) { Write-Host "==> 已从启动器 playset 移除" -ForegroundColor Cyan } else { Write-Host "    ! 启动器数据库移除失败：$out" -ForegroundColor Yellow }
    } catch { Write-Host "    ! 启动器数据库移除失败：$($_.Exception.Message)" -ForegroundColor Yellow }
  }
}
Write-Host "卸载完成（桌面端与个人设置保留）。" -ForegroundColor Green
