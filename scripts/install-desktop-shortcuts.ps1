#Requires -Version 5.1
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$Vbs = Join-Path $PSScriptRoot "run-hidden.vbs"
$Desktop = [Environment]::GetFolderPath("Desktop")
$Wscript = Join-Path $env:SystemRoot "System32\wscript.exe"
$StartIcon = Join-Path $Root "assets\rgt-start.ico"
$StopIcon = Join-Path $Root "assets\rgt-stop.ico"
$AppIcon = Join-Path $Root "assets\rgt-app.ico"

if (-not (Test-Path $Vbs)) { throw "Missing: $Vbs" }
foreach ($ico in @($StartIcon, $StopIcon, $AppIcon)) {
  if (-not (Test-Path $ico)) { throw "Missing icon: $ico" }
}

$Wsh = New-Object -ComObject WScript.Shell

function New-RgtShortcut {
  param(
    [string]$Name,
    [string]$ActionArg,
    [string]$IconPath
  )
  $path = Join-Path $Desktop $Name
  $sc = $Wsh.CreateShortcut($path)
  $sc.TargetPath = $Wscript
  $sc.Arguments = "//nologo `"$Vbs`" $ActionArg"
  $sc.WorkingDirectory = $Root
  $sc.WindowStyle = 7
  $sc.IconLocation = "$IconPath,0"
  $sc.Description = "RGT $ActionArg"
  $sc.Save()
  Write-Host "Created: $path"
}

New-RgtShortcut -Name "RGT数据管理 - 启动.lnk" -ActionArg "Start" -IconPath $StartIcon
New-RgtShortcut -Name "RGT数据管理 - 关闭.lnk" -ActionArg "Stop" -IconPath $StopIcon
New-RgtShortcut -Name "RGT数据管理.lnk" -ActionArg "UI" -IconPath $AppIcon

# Refresh icon cache lightly
ie4uinit.exe -show 2>$null

Write-Host "Desktop shortcuts installed (no console window)."