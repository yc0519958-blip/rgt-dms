#Requires -Version 5.1
param(
  [ValidateSet('UI','Start','Stop')]
  [string]$Action = 'UI'
)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$BackendDir = Join-Path $Root "backend"
$FrontendDir = Join-Path $Root "frontend"
$LogDir = Join-Path $PSScriptRoot "logs"
$PidFile = Join-Path $LogDir "pids.json"
$ProgressFile = Join-Path $LogDir "progress.json"
$MavenHome = Join-Path $env:TEMP "apache-maven-3.9.11"
$MavenCmd = Join-Path $MavenHome "bin\mvn.cmd"
if (-not (Test-Path $MavenCmd)) {
  foreach ($candidate in @(
      (Join-Path $Root "tools\apache-maven-3.9.11"),
      (Join-Path $Root ".tools\apache-maven-3.9.11")
    )) {
    $candCmd = Join-Path $candidate "bin\mvn.cmd"
    if (Test-Path $candCmd) {
      $MavenHome = $candidate
      $MavenCmd = $candCmd
      break
    }
  }
}
$JarPath = Join-Path $BackendDir "target\rgt-dms-1.0.0.jar"
$LockDb = Join-Path $Root "data\rgt-dms.lock.db"
$FrontendUrl = "http://127.0.0.1:5173/"
$BackendPort = 8080
$FrontendPort = 5173
$script:IsBusy = $false
$script:LastActionText = ""
$script:LastErrorMsg = ""
$script:ProgressReporter = $null
$script:ChildProc = $null
$script:WorkerMode = ""
$script:LastProgressStamp = ""
$form = $null

New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

$NodeDir = "C:\Program Files\nodejs"
if (Test-Path $NodeDir) {
  if ($env:Path -notlike "*$NodeDir*") {
    $env:Path = "$NodeDir;$env:Path"
  }
}

function T([int[]]$Codes) {
  -join ($Codes | ForEach-Object { [char]$_ })
}

function Show-Msg([string]$Text, [string]$Caption, [string]$Icon = "Information") {
  $show = {
    [System.Windows.Forms.MessageBox]::Show($Text, $Caption, "OK", $Icon) | Out-Null
  }
  if ($form -and $form.IsHandleCreated -and $form.InvokeRequired) {
    $form.Invoke($show) | Out-Null
  } else {
    & $show
  }
}

# Fast local port check (no Get-NetTCPConnection).
function Test-PortListening([int]$Port, [int]$TimeoutMs = 60) {
  $client = $null
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $iar = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
    $ok = $iar.AsyncWaitHandle.WaitOne($TimeoutMs)
    if (-not $ok) { return $false }
    $client.EndConnect($iar) | Out-Null
    return $true
  } catch {
    return $false
  } finally {
    if ($client) { try { $client.Close() } catch { } }
  }
}

# One netstat scan → port→pid map (much faster than per-port / CIM).
# Example: TCP  0.0.0.0:8080  0.0.0.0:0  LISTENING  864
function Get-ListeningPidMap {
  $map = @{}
  try {
    foreach ($line in (netstat -ano -p tcp 2>$null)) {
      if ($line -match ':(\d+)\s+\S+\s+LISTENING\s+(\d+)\s*$') {
        $map[[int]$Matches[1]] = [int]$Matches[2]
      }
    }
  } catch { }
  return $map
}

function Get-PortOwnerPid([int]$Port) {
  $map = Get-ListeningPidMap
  if ($map.ContainsKey($Port)) { return [int]$map[$Port] }
  return $null
}

function Save-Pids($BackendPid, $FrontendPid) {
  @{
    backend  = $BackendPid
    frontend = $FrontendPid
    updated  = (Get-Date).ToString("o")
  } | ConvertTo-Json | Set-Content -Path $PidFile -Encoding UTF8
}

function Stop-PortProcess([int]$Port, $PidMap = $null) {
  $ownerPid = $null
  if ($PidMap -and $PidMap.ContainsKey($Port)) {
    $ownerPid = [int]$PidMap[$Port]
  } else {
    $ownerPid = Get-PortOwnerPid $Port
  }
  if (-not $ownerPid) { return }
  try {
    & taskkill.exe /F /T /PID $ownerPid 2>$null | Out-Null
  } catch { }
  try {
    Stop-Process -Id $ownerPid -Force -ErrorAction SilentlyContinue
  } catch { }
}

function Clear-H2Lock {
  if (Test-Path $LockDb) {
    Remove-Item $LockDb -Force -ErrorAction SilentlyContinue
  }
}

function Test-FileWritable([string]$File) {
  try {
    $dir = Split-Path -Parent $File
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    $fs = [System.IO.File]::Open($File, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write, [System.IO.FileShare]::Read)
    $fs.Close()
    return $true
  } catch {
    return $false
  }
}

function Get-WritableLogPair([string]$BaseName) {
  $out = Join-Path $LogDir "$BaseName.log"
  $err = Join-Path $LogDir "$BaseName.err.log"
  if ((Test-FileWritable $out) -and (Test-FileWritable $err)) {
    return @{ Out = $out; Err = $err }
  }
  $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
  return @{
    Out = (Join-Path $LogDir "$BaseName-$stamp.log")
    Err = (Join-Path $LogDir "$BaseName-$stamp.err.log")
  }
}

function Get-LogTail([string]$File, [int]$Lines = 12) {
  if (-not (Test-Path $File)) { return "" }
  try {
    $text = Get-Content $File -Tail $Lines -ErrorAction SilentlyContinue
    if ($null -eq $text) { return "" }
    return ($text -join "`r`n")
  } catch { return "" }
}

function Write-ProgressFile($Info) {
  try {
    $payload = [ordered]@{
      Id      = $Info.Id
      State   = $Info.State
      Detail  = $Info.Detail
      Percent = $Info.Percent
      Marquee = [bool]$Info.Marquee
      Fail    = [bool]$Info.Fail
      BeUp    = [bool]$Info.BeUp
      FeUp    = [bool]$Info.FeUp
      Stamp   = (Get-Date).ToString("o")
    }
    $tmp = "$ProgressFile.tmp"
    ($payload | ConvertTo-Json -Compress) | Set-Content -Path $tmp -Encoding UTF8
    Move-Item -Path $tmp -Destination $ProgressFile -Force
  } catch { }
}

function Read-ProgressFile {
  if (-not (Test-Path $ProgressFile)) { return $null }
  try {
    $raw = Get-Content -Path $ProgressFile -Raw -ErrorAction Stop
    if (-not $raw) { return $null }
    return ($raw | ConvertFrom-Json)
  } catch {
    return $null
  }
}

# Launch via a temp .cmd so log redirects belong to that process tree, not this PowerShell.
# UTF-8 BOM + chcp 65001 keeps Chinese paths intact.
function Start-DetachedLogged([string]$WorkDir, [string]$CommandLine) {
  $stamp = Get-Date -Format "yyyyMMddHHmmssfff"
  $bat = Join-Path $LogDir ("run-" + $stamp + ".cmd")
  $content = @(
    "@echo off",
    "chcp 65001 >nul",
    "cd /d `"$WorkDir`"",
    $CommandLine
  ) -join "`r`n"
  $utf8Bom = New-Object System.Text.UTF8Encoding $true
  [System.IO.File]::WriteAllText($bat, $content + "`r`n", $utf8Bom)
  Start-Process -FilePath $bat -WorkingDirectory $WorkDir -WindowStyle Hidden | Out-Null
  return $true
}

function Emit-Step {
  param(
    [string]$Id,
    [string]$State = "active",
    [string]$Detail = "",
    [int]$Percent = -1,
    [bool]$Marquee = $false,
    [bool]$Fail = $false
  )
  $info = @{
    Id      = $Id
    State   = $State
    Detail  = $Detail
    Percent = $Percent
    Marquee = $Marquee
    Fail    = $Fail
    BeUp    = (Test-PortListening $BackendPort)
    FeUp    = (Test-PortListening $FrontendPort)
  }
  Write-ProgressFile $info
  if ($script:ProgressReporter) {
    & $script:ProgressReporter $info
  }
}

function Ensure-BackendJar {
  $force = ($env:RGT_FORCE_BUILD -eq "1")
  $jar = Get-Item -LiteralPath $JarPath -ErrorAction SilentlyContinue
  $newerInput = $false
  if ($jar -and -not $force) {
    $inputs = Get-ChildItem -LiteralPath (Join-Path $BackendDir "src\main") -File -Recurse
    $inputs += Get-Item -LiteralPath (Join-Path $BackendDir "pom.xml")
    $newerInput = @($inputs | Where-Object { $_.LastWriteTimeUtc -gt $jar.LastWriteTimeUtc }).Count -gt 0
  }
  if ($jar -and -not $force -and -not $newerInput) {
    Emit-Step "build" "done" (T @(0x5DF2,0x6709,0x20,0x4A,0x41,0x52,0xFF0C,0x8DF3,0x8FC7,0x7F16,0x8BD1)) 35
    return $true
  }

  if (-not (Test-Path $MavenCmd)) {
    $script:LastErrorMsg = "Maven not found: $MavenCmd"
    Emit-Step "build" "failed" $script:LastErrorMsg -1 $false $true
    return $false
  }

  # Release file lock on the fat jar before Maven repackages it.
  if (Test-PortListening $BackendPort) {
    Emit-Step "build" "active" "Stopping backend before rebuild…" 18 $true
    Stop-PortProcess $BackendPort
    Start-Sleep -Milliseconds 800
  }
  Get-CimInstance Win32_Process -Filter "Name='java.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and ($_.CommandLine -like '*rgt-dms-1.0.0.jar*' -or $_.CommandLine -like "*$JarPath*") } |
    ForEach-Object {
      try { & taskkill.exe /F /T /PID $_.ProcessId 2>$null | Out-Null } catch { }
    }

  Emit-Step "build" "active" (T @(0x6B63,0x5728,0x7F16,0x8BD1,0x540E,0x7AEF,0x20,0x4A,0x41,0x52,0x2026)) 20 $true

  $buildLogs = Get-WritableLogPair "backend-build"
  $build = Start-Process -FilePath $MavenCmd `
    -ArgumentList @("-DskipTests", "package") `
    -WorkingDirectory $BackendDir `
    -NoNewWindow -PassThru `
    -RedirectStandardOutput $buildLogs.Out `
    -RedirectStandardError $buildLogs.Err

  while (-not $build.HasExited) {
    Emit-Step "build" "active" (T @(0x6B63,0x5728,0x7F16,0x8BD1,0x540E,0x7AEF,0x20,0x4A,0x41,0x52,0x2026)) 25 $true
    Start-Sleep -Milliseconds 350
    try { $build.Refresh() } catch { }
  }

  if ($build.ExitCode -ne 0 -or -not (Test-Path $JarPath)) {
    $tailOut = Get-LogTail $buildLogs.Out 20
    $tailErr = Get-LogTail $buildLogs.Err 20
    $tail = @($tailErr, $tailOut) | Where-Object { $_ -and $_.Trim() } | Select-Object -First 1
    if (-not $tail) { $tail = "exit=$($build.ExitCode); see $($buildLogs.Out) / $($buildLogs.Err)" }
    $script:LastErrorMsg = "Backend build failed.`r`n$tail"
    Emit-Step "build" "failed" $script:LastErrorMsg -1 $false $true
    return $false
  }

  Emit-Step "build" "done" "" 40
  return $true
}

function Start-BackendProcess {
  if (Test-PortListening $BackendPort) {
    Emit-Step "be" "done" "" 55
    return $true
  }

  Emit-Step "be" "active" (T @(0x6B63,0x5728,0x542F,0x52A8,0x540E,0x7AEF,0x2026)) 48 $true
  $logs = Get-WritableLogPair "backend-run"
  # TieredStopAtLevel=1 speeds cold Spring Boot; banner off cuts a bit more.
  $cmd = "java -XX:TieredStopAtLevel=1 -jar `"$JarPath`" --spring.main.banner-mode=off > `"$($logs.Out)`" 2> `"$($logs.Err)`""
  try {
    Start-DetachedLogged $BackendDir $cmd | Out-Null
  } catch {
    $script:LastErrorMsg = "Backend start failed:`r`n" + $_.Exception.Message
    Emit-Step "be" "failed" $script:LastErrorMsg -1 $false $true
    return $false
  }
  Emit-Step "be" "done" "" 55
  return $true
}

function Start-FrontendProcess {
  if (Test-PortListening $FrontendPort) {
    Emit-Step "fe" "done" "" 70
    return $true
  }

  Emit-Step "fe" "active" (T @(0x6B63,0x5728,0x542F,0x52A8,0x524D,0x7AEF,0x2026)) 60 $true

  $logs = Get-WritableLogPair "frontend"
  $runLog = $logs.Out
  $runErr = $logs.Err
  $script:LastFrontendLog = $runLog
  $script:LastFrontendErr = $runErr

  $nodeExe = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
  if (-not $nodeExe -and (Test-Path "$NodeDir\node.exe")) {
    $nodeExe = "$NodeDir\node.exe"
  }
  if (-not $nodeExe) {
    $script:LastErrorMsg = "node.exe not found. Please install Node.js."
    Emit-Step "fe" "failed" $script:LastErrorMsg -1 $false $true
    return $false
  }

  $viteJs = Join-Path $FrontendDir "node_modules\vite\bin\vite.js"
  if (-not (Test-Path $viteJs)) {
    $script:LastErrorMsg = "Vite not found. Run npm install in frontend."
    Emit-Step "fe" "failed" $script:LastErrorMsg -1 $false $true
    return $false
  }

  $cmd = "`"$nodeExe`" `"$viteJs`" --host 127.0.0.1 --port $FrontendPort --strictPort --clearScreen false > `"$runLog`" 2> `"$runErr`""
  try {
    Start-DetachedLogged $FrontendDir $cmd | Out-Null
  } catch {
    $script:LastErrorMsg = "Frontend start failed:`r`n" + $_.Exception.Message
    Emit-Step "fe" "failed" $script:LastErrorMsg -1 $false $true
    return $false
  }
  Emit-Step "fe" "done" "" 72
  return $true
}

function Wait-ForPorts([int]$TimeoutSec = 45) {
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  $started = Get-Date
  $lastEmit = Get-Date
  $beReady = $false
  $feReady = $false
  while ((Get-Date) -lt $deadline) {
    if (-not $beReady) { $beReady = Test-PortListening $BackendPort 40 }
    if (-not $feReady) { $feReady = Test-PortListening $FrontendPort 40 }
    $now = Get-Date
    if ((($now - $lastEmit).TotalMilliseconds -ge 400) -or ($beReady -and $feReady)) {
      $elapsed = [math]::Max(0, ($now - $started).TotalSeconds)
      $pct = [int][math]::Min(98, 75 + ($elapsed / $TimeoutSec) * 23)
      Emit-Step "health" "active" (T @(0x506C,0x5EB7,0x68C0,0x67E5,0x4E2D,0x2026)) $pct $false
      $lastEmit = $now
    }
    if ($beReady -and $feReady) { return $true }
    Start-Sleep -Milliseconds 120
  }
  return ((Test-PortListening $BackendPort) -and (Test-PortListening $FrontendPort))
}

function Invoke-ProjectStart {
  $script:LastErrorMsg = ""
  try {
    Emit-Step "env" "active" (T @(0x73AF,0x5883,0x68C0,0x6D4B,0x4E2D,0x2026)) 5 $true

    $beUp = Test-PortListening $BackendPort
    $feUp = Test-PortListening $FrontendPort
    if ($beUp -and $feUp) {
      Emit-Step "env" "done" "" 100
      Emit-Step "build" "done" "" 100
      Emit-Step "be" "done" "" 100
      Emit-Step "fe" "done" "" 100
      Emit-Step "health" "done" "" 100
      Emit-Step "done" "done" "" 100
      return "Already"
    }

    Emit-Step "env" "done" "" 12

    # Prepare jar first (if needed), then launch BE + FE back-to-back so they boot in parallel.
    if (-not $beUp) {
      if (-not (Ensure-BackendJar)) { return "Failed" }
    } else {
      Emit-Step "build" "done" "" 40
      Emit-Step "be" "done" "" 55
    }

    if (-not $beUp) {
      if (-not (Start-BackendProcess)) { return "Failed" }
    }
    if (-not $feUp) {
      if (-not (Start-FrontendProcess)) { return "Failed" }
    } else {
      Emit-Step "fe" "done" "" 72
    }

    Emit-Step "health" "active" (T @(0x506C,0x5EB7,0x68C0,0x67E5,0x4E2D,0x2026)) 78 $false
    $ok = Wait-ForPorts 45
    if ($ok) {
      Emit-Step "health" "done" "" 95
      Emit-Step "done" "done" (T @(0x542F,0x52A8,0x5B8C,0x6210)) 100
      return "Ok"
    }

    if (-not (Test-PortListening $FrontendPort)) {
      $errFile = $script:LastFrontendErr
      if (-not $errFile) { $errFile = Join-Path $LogDir "frontend.err.log" }
      $tail = Get-LogTail $errFile
      if (-not $tail) { $tail = Get-LogTail (Join-Path $LogDir "frontend.log") }
      if ($tail) {
        $script:LastErrorMsg = "Frontend timeout on :$FrontendPort`r`n`r`n" + $tail
        Emit-Step "health" "failed" $script:LastErrorMsg -1 $false $true
        return "Failed"
      }
    }
    if (-not (Test-PortListening $BackendPort)) {
      $tail = Get-LogTail (Join-Path $LogDir "backend-run.err.log")
      if (-not $tail) { $tail = Get-LogTail (Join-Path $LogDir "backend-run.log") }
      if ($tail) {
        $script:LastErrorMsg = "Backend timeout on :$BackendPort`r`n`r`n" + $tail
        Emit-Step "health" "failed" $script:LastErrorMsg -1 $false $true
        return "Failed"
      }
    }
    Emit-Step "health" "failed" (T @(0x542F,0x52A8,0x8D85,0x65F6)) -1 $false $true
    return "Timeout"
  } finally {
    $script:ProgressReporter = $null
  }
}

function Invoke-ProjectStop {
  try {
    Emit-Step "stopFe" "active" (T @(0x6B63,0x5728,0x505C,0x6B62,0x524D,0x7AEF,0x2026)) 20 $true
    $map = Get-ListeningPidMap
    Stop-PortProcess $FrontendPort $map
    Emit-Step "stopFe" "done" "" 45

    Emit-Step "stopBe" "active" (T @(0x6B63,0x5728,0x505C,0x6B62,0x540E,0x7AEF,0x2026)) 60 $true
    Stop-PortProcess $BackendPort $map
    # Quick re-scan if either still up
    if ((Test-PortListening $FrontendPort 30) -or (Test-PortListening $BackendPort 30)) {
      $map2 = Get-ListeningPidMap
      Stop-PortProcess $FrontendPort $map2
      Stop-PortProcess $BackendPort $map2
    }
    Emit-Step "stopBe" "done" "" 80

    Emit-Step "cleanup" "active" "" 90 $true
    Clear-H2Lock
    Emit-Step "cleanup" "done" "" 96
    Emit-Step "stopDone" "done" (T @(0x5DF2,0x5173,0x95ED)) 100
    return $true
  } finally {
    $script:ProgressReporter = $null
  }
}

function Open-Admin {
  $browserCandidates = @(
    (Join-Path $env:LOCALAPPDATA "Google\Chrome\Application\chrome.exe"),
    (Join-Path ${env:ProgramFiles} "Google\Chrome\Application\chrome.exe"),
    (Join-Path ${env:ProgramFiles(x86)} "Google\Chrome\Application\chrome.exe"),
    (Join-Path ${env:ProgramFiles(x86)} "Microsoft\Edge\Application\msedge.exe"),
    (Join-Path ${env:ProgramFiles} "Microsoft\Edge\Application\msedge.exe")
  )
  foreach ($browser in $browserCandidates) {
    if ($browser -and (Test-Path -LiteralPath $browser)) {
      Start-Process -FilePath $browser -ArgumentList $FrontendUrl | Out-Null
      return
    }
  }
  Start-Process $FrontendUrl
}

$S = @{
  Title     = (T @(0x52,0x47,0x54,0x20,0x6570,0x636E,0x7BA1,0x7406,0x7CFB,0x7EDF))
  Panel     = (T @(0x52,0x47,0x54,0x20,0x63A7,0x5236,0x9762,0x677F))
  Start     = (T @(0x542F,0x52A8,0x9879,0x76EE))
  Stop      = (T @(0x5173,0x95ED,0x9879,0x76EE))
  Open      = (T @(0x6253,0x5F00,0x7BA1,0x7406,0x53F0))
  Hint      = (T @(0x7528,0x5B8C,0x70B9,0x300C,0x5173,0x95ED,0x9879,0x76EE,0x300D,0xFF0C,0x4E0B,0x6B21,0x518D,0x70B9,0x300C,0x542F,0x52A8,0x9879,0x76EE,0x300D))
  Checking  = (T @(0x68C0,0x6D4B,0x4E2D,0x2E,0x2E,0x2E))
  Starting  = (T @(0x6B63,0x5728,0x542F,0x52A8,0x2E,0x2E,0x2E))
  Stopping  = (T @(0x6B63,0x5728,0x5173,0x95ED,0x2E,0x2E,0x2E))
  StartBusy = (T @(0x542F,0x52A8,0x4E2D,0x2026))
  StopBusy  = (T @(0x5173,0x95ED,0x4E2D,0x2026))
  Running   = (T @(0x8FD0,0x884C,0x4E2D))
  StartOk   = (T @(0x542F,0x52A8,0x6210,0x529F))
  Closed    = (T @(0x5DF2,0x5173,0x95ED))
  Timeout   = (T @(0x542F,0x52A8,0x8D85,0x65F6)) + " scripts\logs"
  ProgStart = (T @(0x7CFB,0x7EDF,0x542F,0x52A8,0x8FDB,0x5EA6))
  ProgStop  = (T @(0x7CFB,0x7EDF,0x5173,0x95ED,0x8FDB,0x5EA6))
  ProgIdle  = (T @(0x5C31,0x7EEA,0x5C31,0x7EEA,0x5F85,0x547D))
  Current   = (T @(0x5F53,0x524D))
  Elapsed   = (T @(0x5DF2,0x7528))
  FeNotReady = (T @(0x524D,0x7AEF,0x672A,0x5C31,0x7EEA))
  StartFail = (T @(0x542F,0x52A8,0x5931,0x8D25))
}

# Desktop shortcuts / CLI: no success popups
if ($Action -eq 'Start') {
  $result = Invoke-ProjectStart
  if ($result -eq "Ok" -or $result -eq "Already") {
    # UI child already opens admin from the panel; avoid double browser.
    if ($env:RGT_UI_CHILD -ne "1") { Open-Admin }
    exit 0
  }
  if ($result -eq "Timeout") {
    Write-Host $S.Timeout
    exit 1
  }
  if ($script:LastErrorMsg) { Write-Host $script:LastErrorMsg }
  exit 1
}

if ($Action -eq 'Stop') {
  Invoke-ProjectStop | Out-Null
  exit 0
}

# ---- UI mode ----
function Get-Dot([bool]$Up) {
  if ($Up) { return [char]0x25CF } else { return [char]0x25CB }
}

function Set-ActionStatus([string]$Text, [string]$Kind = "info") {
  $script:LastActionText = $Text
  if (-not $lblAction) { return }
  $lblAction.Text = $Text
  switch ($Kind) {
    "ok"   { $lblAction.ForeColor = [System.Drawing.Color]::FromArgb(22, 163, 74) }
    "busy" { $lblAction.ForeColor = [System.Drawing.Color]::FromArgb(37, 99, 235) }
    "off"  { $lblAction.ForeColor = [System.Drawing.Color]::FromArgb(100, 116, 139) }
    "err"  { $lblAction.ForeColor = [System.Drawing.Color]::FromArgb(220, 38, 38) }
    default { $lblAction.ForeColor = [System.Drawing.Color]::FromArgb(37, 99, 235) }
  }
}

function Format-Elapsed([datetime]$Since) {
  $span = (Get-Date) - $Since
  return ("{0:00}:{1:00}" -f [int]$span.TotalMinutes, $span.Seconds)
}

function Update-PortLabels([bool]$Be, [bool]$Fe) {
  $beLabel = T @(0x540E,0x7AEF)
  $feLabel = T @(0x524D,0x7AEF)
  $running = T @(0x8FD0,0x884C,0x4E2D)
  $stopped = T @(0x672A,0x542F,0x52A8)
  $beState = if ($Be) { $running } else { $stopped }
  $feState = if ($Fe) { $running } else { $stopped }
  $lblBe.Text = "$(Get-Dot $Be)  $beLabel  :$BackendPort  $beState"
  $lblFe.Text = "$(Get-Dot $Fe)  $feLabel  :$FrontendPort  $feState"
  $lblBe.ForeColor = if ($Be) { [System.Drawing.Color]::FromArgb(22, 163, 74) } else { [System.Drawing.Color]::FromArgb(100, 116, 139) }
  $lblFe.ForeColor = if ($Fe) { [System.Drawing.Color]::FromArgb(22, 163, 74) } else { [System.Drawing.Color]::FromArgb(100, 116, 139) }
}

function Update-StatusLabel {
  if ($script:IsBusy) { return }
  $be = Test-PortListening $BackendPort
  $fe = Test-PortListening $FrontendPort
  Update-PortLabels $be $fe
  $btnOpen.Enabled = $fe
  if ($script:LastActionText) {
    # keep last success/closed text until next action
  } elseif ($be -and $fe) {
    Set-ActionStatus $S.Running "ok"
  } else {
    Set-ActionStatus "" "off"
  }
}

function Set-Busy([bool]$Busy, [string]$Msg = "", [string]$Mode = "") {
  $script:IsBusy = $Busy
  $btnStart.Enabled = -not $Busy
  $btnStop.Enabled = -not $Busy
  $btnOpen.Enabled = (-not $Busy) -and (Test-PortListening $FrontendPort)
  $form.Cursor = if ($Busy) { [System.Windows.Forms.Cursors]::AppStarting } else { [System.Windows.Forms.Cursors]::Default }
  if ($Busy) {
    if ($Mode -eq "start") {
      $btnStart.Text = $S.StartBusy
      $btnStart.BackColor = [System.Drawing.Color]::FromArgb(5, 150, 105)
    } elseif ($Mode -eq "stop") {
      $btnStop.Text = $S.StopBusy
      $btnStop.BackColor = [System.Drawing.Color]::FromArgb(185, 28, 28)
    }
    if ($Msg) { Set-ActionStatus $Msg "busy" }
    $elapsedTimer.Start()
    $progressTimer.Start()
  } else {
    $btnStart.Text = $S.Start
    $btnStop.Text = $S.Stop
    $btnStart.BackColor = [System.Drawing.Color]::FromArgb(16, 185, 129)
    $btnStop.BackColor = [System.Drawing.Color]::FromArgb(239, 68, 68)
    $elapsedTimer.Stop()
    $progressTimer.Stop()
  }
}

function Reset-ProgressPanel([string]$Title, [string[]]$StepIds, [hashtable]$Labels) {
  $lblProgTitle.Text = $Title
  $script:StepOrder = $StepIds
  $script:StepLabels = $Labels
  $script:StepStates = @{}
  foreach ($id in $StepIds) { $script:StepStates[$id] = "pending" }
  $progressBar.Style = "Continuous"
  $progressBar.Value = 0
  $lblProgDetail.Text = "$($S.Current): $($S.ProgIdle)"
  $lblProgPct.Text = "0%"
  $script:LastProgressStamp = ""
  Render-StepList
  $pnlProgress.Visible = $true
}

function Render-StepList {
  if (-not $script:StepOrder) { return }
  $lines = New-Object System.Collections.Generic.List[string]
  foreach ($id in $script:StepOrder) {
    $state = $script:StepStates[$id]
    $label = $script:StepLabels[$id]
    $mark = switch ($state) {
      "done"   { [char]0x2714 }
      "active" { [char]0x25B6 }
      "failed" { [char]0x2716 }
      default  { [char]0x25CB }
    }
    $lines.Add("$mark  $label")
  }
  $lblSteps.Text = ($lines -join "`r`n")
  $activeId = $null
  foreach ($id in $script:StepOrder) {
    if ($script:StepStates[$id] -eq "active") { $activeId = $id; break }
    if ($script:StepStates[$id] -eq "failed") { $activeId = $id; break }
  }
  if ($activeId -and $script:StepStates[$activeId] -eq "failed") {
    $lblSteps.ForeColor = [System.Drawing.Color]::FromArgb(252, 165, 165)
  } elseif ($activeId) {
    $lblSteps.ForeColor = [System.Drawing.Color]::FromArgb(186, 230, 253)
  } else {
    $lblSteps.ForeColor = [System.Drawing.Color]::FromArgb(203, 213, 225)
  }
}

function Apply-ProgressUpdate($Info) {
  if (-not $Info) { return }
  if ($null -ne $Info.BeUp -and $null -ne $Info.FeUp) {
    Update-PortLabels ([bool]$Info.BeUp) ([bool]$Info.FeUp)
  }
  if ($Info.Id -and $script:StepStates.ContainsKey([string]$Info.Id)) {
    $script:StepStates[[string]$Info.Id] = [string]$Info.State
    if ($Info.State -eq "active" -or $Info.State -eq "done") {
      foreach ($id in $script:StepOrder) {
        if ($id -eq $Info.Id) { break }
        if ($script:StepStates[$id] -eq "pending" -or $script:StepStates[$id] -eq "active") {
          $script:StepStates[$id] = "done"
        }
      }
    }
    Render-StepList
  }
  if ($Info.Marquee) {
    if ($progressBar.Style -ne "Marquee") {
      $progressBar.Style = "Marquee"
      $progressBar.MarqueeAnimationSpeed = 28
    }
    $lblProgPct.Text = "..."
  } elseif ($Info.Percent -ge 0) {
    if ($progressBar.Style -ne "Continuous") {
      $progressBar.Style = "Continuous"
    }
    $val = [math]::Max(0, [math]::Min(100, [int]$Info.Percent))
    $progressBar.Value = $val
    $lblProgPct.Text = "$val%"
  }
  $detail = if ($Info.Detail) { [string]$Info.Detail } else { $S.ProgIdle }
  $elapsed = if ($script:BusySince) { Format-Elapsed $script:BusySince } else { "00:00" }
  $lblProgDetail.Text = "$($S.Current): $detail    $($S.Elapsed) $elapsed"
  if ($Info.Fail) {
    $lblProgDetail.ForeColor = [System.Drawing.Color]::FromArgb(252, 165, 165)
  } elseif ($Info.State -eq "done" -and $Info.Id -in @("done", "stopDone")) {
    $lblProgDetail.ForeColor = [System.Drawing.Color]::FromArgb(134, 239, 172)
  } else {
    $lblProgDetail.ForeColor = [System.Drawing.Color]::FromArgb(148, 163, 184)
  }
}

function Start-ChildAction([string]$ChildAction) {
  $ps = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
  $args = @(
    "-NoProfile",
    "-ExecutionPolicy", "Bypass",
    "-File", $PSCommandPath,
    "-Action", $ChildAction
  )
  if (Test-Path $ProgressFile) {
    Remove-Item $ProgressFile -Force -ErrorAction SilentlyContinue
  }
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $ps
  $psi.Arguments = ($args | ForEach-Object {
    if ($_ -match '\s') { '"' + $_ + '"' } else { $_ }
  }) -join ' '
  $psi.WorkingDirectory = $Root
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
  $psi.EnvironmentVariables["RGT_UI_CHILD"] = "1"
  $script:ChildProc = [System.Diagnostics.Process]::Start($psi)
}

function Complete-ChildAction {
  $mode = $script:WorkerMode
  $exitCode = 0
  if ($script:ChildProc) {
    try {
      if (-not $script:ChildProc.HasExited) {
        # Wait briefly; if still running, leave it (should already have exited)
        $script:ChildProc.WaitForExit(2000) | Out-Null
      }
      $exitCode = $script:ChildProc.ExitCode
    } catch {
      $exitCode = 1
    }
  }
  $script:ChildProc = $null

  $be = Test-PortListening $BackendPort
  $fe = Test-PortListening $FrontendPort
  Update-PortLabels $be $fe

  if ($mode -eq "start") {
    if ($exitCode -eq 0 -and $be -and $fe) {
      Set-ActionStatus $S.StartOk "ok"
      Apply-ProgressUpdate @{ Id = "done"; State = "done"; Detail = $S.StartOk; Percent = 100; Marquee = $false; BeUp = $be; FeUp = $fe }
      Open-Admin
    } elseif ($be -and $fe) {
      Set-ActionStatus $S.Running "ok"
      Apply-ProgressUpdate @{ Id = "done"; State = "done"; Detail = $S.Running; Percent = 100; Marquee = $false; BeUp = $be; FeUp = $fe }
      Open-Admin
    } else {
      $prog = Read-ProgressFile
      $detail = if ($prog -and $prog.Detail) { [string]$prog.Detail } else { $S.Timeout }
      Set-ActionStatus $S.StartFail "err"
      Apply-ProgressUpdate @{ Id = "health"; State = "failed"; Detail = $detail; Fail = $true; Percent = -1; Marquee = $false; BeUp = $be; FeUp = $fe }
    }
  } elseif ($mode -eq "stop") {
    if (-not $be -and -not $fe) {
      Set-ActionStatus $S.Closed "off"
      Apply-ProgressUpdate @{ Id = "stopDone"; State = "done"; Detail = $S.Closed; Percent = 100; Marquee = $false; BeUp = $false; FeUp = $false }
    } else {
      Set-ActionStatus $S.Closed "off"
      Apply-ProgressUpdate @{ Id = "stopDone"; State = "done"; Detail = $S.Closed; Percent = 100; Marquee = $false; BeUp = $be; FeUp = $fe }
    }
  }

  Set-Busy $false
  Update-StatusLabel
}

$form = New-Object System.Windows.Forms.Form
$form.Text = $S.Title
$form.Size = New-Object System.Drawing.Size(500, 520)
$form.StartPosition = "CenterScreen"
$form.FormBorderStyle = "FixedDialog"
$form.MaximizeBox = $false
$form.MinimizeBox = $true
$form.BackColor = [System.Drawing.Color]::FromArgb(248, 250, 252)
$form.Font = New-Object System.Drawing.Font("Microsoft YaHei UI", 10)
$appIco = Join-Path $Root "assets\rgt-app.ico"
if (Test-Path $appIco) {
  try { $form.Icon = New-Object System.Drawing.Icon $appIco } catch { }
}

$lblTitle = New-Object System.Windows.Forms.Label
$lblTitle.Text = $S.Panel
$lblTitle.Font = New-Object System.Drawing.Font("Microsoft YaHei UI", 14, [System.Drawing.FontStyle]::Bold)
$lblTitle.Location = New-Object System.Drawing.Point(24, 16)
$lblTitle.AutoSize = $true

$lblAction = New-Object System.Windows.Forms.Label
$lblAction.Location = New-Object System.Drawing.Point(220, 22)
$lblAction.Size = New-Object System.Drawing.Size(250, 24)
$lblAction.Text = ""
$lblAction.Font = New-Object System.Drawing.Font("Microsoft YaHei UI", 10, [System.Drawing.FontStyle]::Bold)

$lblBe = New-Object System.Windows.Forms.Label
$lblBe.Location = New-Object System.Drawing.Point(28, 56)
$lblBe.Size = New-Object System.Drawing.Size(440, 22)
$lblBe.Text = $S.Checking

$lblFe = New-Object System.Windows.Forms.Label
$lblFe.Location = New-Object System.Drawing.Point(28, 78)
$lblFe.Size = New-Object System.Drawing.Size(440, 22)
$lblFe.Text = ""

$lblHint = New-Object System.Windows.Forms.Label
$lblHint.Text = $S.Hint
$lblHint.Location = New-Object System.Drawing.Point(28, 104)
$lblHint.Size = New-Object System.Drawing.Size(440, 20)
$lblHint.ForeColor = [System.Drawing.Color]::FromArgb(148, 163, 184)
$lblHint.Font = New-Object System.Drawing.Font("Microsoft YaHei UI", 8.5)

$btnStart = New-Object System.Windows.Forms.Button
$btnStart.Text = $S.Start
$btnStart.Size = New-Object System.Drawing.Size(190, 46)
$btnStart.Location = New-Object System.Drawing.Point(28, 134)
$btnStart.BackColor = [System.Drawing.Color]::FromArgb(16, 185, 129)
$btnStart.ForeColor = [System.Drawing.Color]::White
$btnStart.FlatStyle = "Flat"
$btnStart.FlatAppearance.BorderSize = 0
$btnStart.Font = New-Object System.Drawing.Font("Microsoft YaHei UI", 11, [System.Drawing.FontStyle]::Bold)
$btnStart.Cursor = [System.Windows.Forms.Cursors]::Hand
$btnStart.Add_MouseDown({ $btnStart.BackColor = [System.Drawing.Color]::FromArgb(4, 120, 87) })
$btnStart.Add_MouseUp({ if (-not $script:IsBusy) { $btnStart.BackColor = [System.Drawing.Color]::FromArgb(16, 185, 129) } })
$btnStart.Add_MouseLeave({ if (-not $script:IsBusy) { $btnStart.BackColor = [System.Drawing.Color]::FromArgb(16, 185, 129) } })

$btnStop = New-Object System.Windows.Forms.Button
$btnStop.Text = $S.Stop
$btnStop.Size = New-Object System.Drawing.Size(190, 46)
$btnStop.Location = New-Object System.Drawing.Point(278, 134)
$btnStop.BackColor = [System.Drawing.Color]::FromArgb(239, 68, 68)
$btnStop.ForeColor = [System.Drawing.Color]::White
$btnStop.FlatStyle = "Flat"
$btnStop.FlatAppearance.BorderSize = 0
$btnStop.Font = New-Object System.Drawing.Font("Microsoft YaHei UI", 11, [System.Drawing.FontStyle]::Bold)
$btnStop.Cursor = [System.Windows.Forms.Cursors]::Hand
$btnStop.Add_MouseDown({ $btnStop.BackColor = [System.Drawing.Color]::FromArgb(153, 27, 27) })
$btnStop.Add_MouseUp({ if (-not $script:IsBusy) { $btnStop.BackColor = [System.Drawing.Color]::FromArgb(239, 68, 68) } })
$btnStop.Add_MouseLeave({ if (-not $script:IsBusy) { $btnStop.BackColor = [System.Drawing.Color]::FromArgb(239, 68, 68) } })

$btnOpen = New-Object System.Windows.Forms.Button
$btnOpen.Text = $S.Open
$btnOpen.Size = New-Object System.Drawing.Size(440, 38)
$btnOpen.Location = New-Object System.Drawing.Point(28, 190)
$btnOpen.FlatStyle = "Flat"
$btnOpen.BackColor = [System.Drawing.Color]::White
$btnOpen.FlatAppearance.BorderColor = [System.Drawing.Color]::FromArgb(203, 213, 225)
$btnOpen.Cursor = [System.Windows.Forms.Cursors]::Hand
$btnOpen.Enabled = $false
$btnOpen.Add_MouseDown({ if ($btnOpen.Enabled) { $btnOpen.BackColor = [System.Drawing.Color]::FromArgb(241, 245, 249) } })
$btnOpen.Add_MouseUp({ $btnOpen.BackColor = [System.Drawing.Color]::White })
$btnOpen.Add_MouseLeave({ $btnOpen.BackColor = [System.Drawing.Color]::White })

$pnlProgress = New-Object System.Windows.Forms.Panel
$pnlProgress.Location = New-Object System.Drawing.Point(28, 242)
$pnlProgress.Size = New-Object System.Drawing.Size(440, 210)
$pnlProgress.BackColor = [System.Drawing.Color]::FromArgb(15, 23, 42)

$lblProgTitle = New-Object System.Windows.Forms.Label
$lblProgTitle.Text = $S.ProgIdle
$lblProgTitle.Font = New-Object System.Drawing.Font("Microsoft YaHei UI", 10, [System.Drawing.FontStyle]::Bold)
$lblProgTitle.ForeColor = [System.Drawing.Color]::FromArgb(226, 232, 240)
$lblProgTitle.Location = New-Object System.Drawing.Point(14, 10)
$lblProgTitle.Size = New-Object System.Drawing.Size(300, 22)

$lblProgPct = New-Object System.Windows.Forms.Label
$lblProgPct.Text = "0%"
$lblProgPct.Font = New-Object System.Drawing.Font("Consolas", 11, [System.Drawing.FontStyle]::Bold)
$lblProgPct.ForeColor = [System.Drawing.Color]::FromArgb(56, 189, 248)
$lblProgPct.Location = New-Object System.Drawing.Point(340, 10)
$lblProgPct.Size = New-Object System.Drawing.Size(80, 22)
$lblProgPct.TextAlign = "MiddleRight"

$progressBar = New-Object System.Windows.Forms.ProgressBar
$progressBar.Location = New-Object System.Drawing.Point(14, 40)
$progressBar.Size = New-Object System.Drawing.Size(412, 14)
$progressBar.Minimum = 0
$progressBar.Maximum = 100
$progressBar.Value = 0
$progressBar.Style = "Continuous"

$lblSteps = New-Object System.Windows.Forms.Label
$lblSteps.Location = New-Object System.Drawing.Point(14, 64)
$lblSteps.Size = New-Object System.Drawing.Size(412, 108)
$lblSteps.ForeColor = [System.Drawing.Color]::FromArgb(203, 213, 225)
$lblSteps.Font = New-Object System.Drawing.Font("Consolas", 9.5)
$lblSteps.Text = ""

$lblProgDetail = New-Object System.Windows.Forms.Label
$lblProgDetail.Location = New-Object System.Drawing.Point(14, 176)
$lblProgDetail.Size = New-Object System.Drawing.Size(412, 24)
$lblProgDetail.ForeColor = [System.Drawing.Color]::FromArgb(148, 163, 184)
$lblProgDetail.Font = New-Object System.Drawing.Font("Microsoft YaHei UI", 8.5)
$lblProgDetail.Text = "$($S.Current): $($S.ProgIdle)"

$pnlProgress.Controls.AddRange(@($lblProgTitle, $lblProgPct, $progressBar, $lblSteps, $lblProgDetail))

$startStepIds = @("env", "build", "be", "fe", "health", "done")
$startStepLabels = @{
  env    = (T @(0x73AF,0x5883,0x68C0,0x6D4B))
  build  = (T @(0x7F16,0x8BD1,0x540E,0x7AEF)) + " (Maven)"
  be     = (T @(0x542F,0x52A8,0x540E,0x7AEF)) + " :$BackendPort"
  fe     = (T @(0x542F,0x52A8,0x524D,0x7AEF)) + " :$FrontendPort"
  health = (T @(0x506C,0x5EB7,0x68C0,0x67E5))
  done   = (T @(0x5B8C,0x6210))
}
$stopStepIds = @("stopFe", "stopBe", "cleanup", "stopDone")
$stopStepLabels = @{
  stopFe   = (T @(0x505C,0x6B62,0x524D,0x7AEF))
  stopBe   = (T @(0x505C,0x6B62,0x540E,0x7AEF))
  cleanup  = (T @(0x6E05,0x7406,0x9501,0x6587,0x4EF6))
  stopDone = (T @(0x5B8C,0x6210))
}

$script:StepOrder = $startStepIds
$script:StepLabels = $startStepLabels
$script:StepStates = @{}
$script:BusySince = $null

$elapsedTimer = New-Object System.Windows.Forms.Timer
$elapsedTimer.Interval = 250
$elapsedTimer.Add_Tick({
  if (-not $script:IsBusy -or -not $script:BusySince) { return }
  $elapsed = Format-Elapsed $script:BusySince
  $cur = $lblProgDetail.Text
  if ($cur -match [regex]::Escape($S.Elapsed)) {
    $lblProgDetail.Text = ($cur -replace "$([regex]::Escape($S.Elapsed))\s+\d{2}:\d{2}", "$($S.Elapsed) $elapsed")
  }
})

# Poll progress.json written by child Start/Stop process
$progressTimer = New-Object System.Windows.Forms.Timer
$progressTimer.Interval = 250
$progressTimer.Add_Tick({
  if (-not $script:IsBusy) { return }
  $prog = Read-ProgressFile
  if ($prog) {
    $stamp = [string]$prog.Stamp
    if ($stamp -and $stamp -ne $script:LastProgressStamp) {
      $script:LastProgressStamp = $stamp
      Apply-ProgressUpdate $prog
    }
  }
  if ($script:ChildProc) {
    try {
      if ($script:ChildProc.HasExited) {
        Complete-ChildAction
      }
    } catch {
      Complete-ChildAction
    }
  }
})

$btnStart.Add_Click({
  if ($script:IsBusy) { return }
  $script:BusySince = Get-Date
  $script:WorkerMode = "start"
  Reset-ProgressPanel $S.ProgStart $startStepIds $startStepLabels
  Set-Busy $true $S.Starting "start"
  Apply-ProgressUpdate @{
    Id = "env"; State = "active"
    Detail = (T @(0x73AF,0x5883,0x68C0,0x6D4B,0x4E2D,0x2026))
    Percent = 3; Marquee = $true
    BeUp = (Test-PortListening $BackendPort)
    FeUp = (Test-PortListening $FrontendPort)
  }
  Start-ChildAction "Start"
})

$btnStop.Add_Click({
  if ($script:IsBusy) { return }
  $script:BusySince = Get-Date
  $script:WorkerMode = "stop"
  Reset-ProgressPanel $S.ProgStop $stopStepIds $stopStepLabels
  Set-Busy $true $S.Stopping "stop"
  Apply-ProgressUpdate @{
    Id = "stopFe"; State = "active"
    Detail = (T @(0x6B63,0x5728,0x505C,0x6B62,0x524D,0x7AEF,0x2026))
    Percent = 5; Marquee = $true
  }
  Start-ChildAction "Stop"
})

$btnOpen.Add_Click({
  if (-not (Test-PortListening $FrontendPort)) {
    Set-ActionStatus $S.FeNotReady "off"
    return
  }
  Open-Admin
})

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 2000
$timer.Add_Tick({ Update-StatusLabel })
$form.Add_Shown({
  Reset-ProgressPanel $S.ProgIdle $startStepIds $startStepLabels
  $lblProgDetail.Text = "$($S.Current): $($S.ProgIdle)"
  Update-StatusLabel
  $timer.Start()
})
$form.Add_FormClosed({
  $timer.Stop()
  $timer.Dispose()
  $elapsedTimer.Stop()
  $elapsedTimer.Dispose()
  $progressTimer.Stop()
  $progressTimer.Dispose()
  # Closing the panel must NOT stop backend/frontend (detached processes).
})

$form.Controls.AddRange(@($lblTitle, $lblAction, $lblBe, $lblFe, $lblHint, $btnStart, $btnStop, $btnOpen, $pnlProgress))
[void]$form.ShowDialog()
