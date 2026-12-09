param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('sdk_auto', 'paste_send')]
  [string]$Mode,

  [Parameter(Mandatory = $true)]
  [string]$PromptFile,

  [string]$ProjectRoot = '',
  [long]$RawId = 0
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $PromptFile)) {
  Write-Error "PromptFile not found: $PromptFile"
}
# Java writes UTF-8 without BOM; default Get-Content uses system ANSI and garbles Chinese.
$prompt = [System.IO.File]::ReadAllText($PromptFile, [System.Text.UTF8Encoding]::new($false))
if ([string]::IsNullOrWhiteSpace($prompt)) {
  Write-Error 'Prompt is empty'
}

if ([string]::IsNullOrWhiteSpace($ProjectRoot)) {
  $ProjectRoot = Split-Path -Parent $PSScriptRoot
}
$ProjectRoot = (Resolve-Path $ProjectRoot).Path

if ($Mode -eq 'paste_send') {
  Set-Clipboard -Value $prompt
  Start-Sleep -Milliseconds 250

  Add-Type -AssemblyName System.Windows.Forms

  # Prefer process named Cursor with a main window; fall back to title containing Cursor.
  $procs = @(Get-Process -ErrorAction SilentlyContinue | Where-Object {
    $_.MainWindowHandle -ne [IntPtr]::Zero -and (
      $_.ProcessName -match '^(?i)Cursor$' -or
      ($_.MainWindowTitle -and $_.MainWindowTitle -match '(?i)Cursor')
    )
  } | Sort-Object {
    if ($_.ProcessName -match '^(?i)Cursor$') { 0 } else { 1 }
  }, {
    # Prefer larger / more recently active-looking windows by id desc as weak heuristic
    -$_.Id
  })

  $target = $procs | Select-Object -First 1
  if (-not $target) {
    Write-Output 'PASTE_SEND_SKIP: 未找到 Cursor 窗口；提示词已在剪贴板，请手动 Ctrl+V'
    exit 2
  }

  if (-not ([System.Management.Automation.PSTypeName]'RgtWin').Type) {
    Add-Type @"
using System;
using System.Runtime.InteropServices;
public class RgtWin {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  public const int SW_RESTORE = 9;
  public const byte VK_MENU = 0x12;
  public const uint KEYEVENTF_KEYUP = 0x0002;

  public static void ForceForeground(IntPtr hWnd) {
    if (IsIconic(hWnd)) ShowWindow(hWnd, SW_RESTORE);
    IntPtr fg = GetForegroundWindow();
    uint fgTid = 0, curTid = GetCurrentThreadId(), targetPid = 0;
    uint targetTid = GetWindowThreadProcessId(hWnd, out targetPid);
    if (fg != IntPtr.Zero) {
      uint fgPid;
      fgTid = GetWindowThreadProcessId(fg, out fgPid);
    }
    bool attached = false;
    if (fgTid != 0 && fgTid != curTid) {
      attached = AttachThreadInput(curTid, fgTid, true);
    }
    try {
      keybd_event(VK_MENU, 0, 0, UIntPtr.Zero);
      keybd_event(VK_MENU, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
      BringWindowToTop(hWnd);
      ShowWindow(hWnd, SW_RESTORE);
      SetForegroundWindow(hWnd);
    } finally {
      if (attached) AttachThreadInput(curTid, fgTid, false);
    }
  }
}
"@
  }

  [RgtWin]::ForceForeground($target.MainWindowHandle)
  Start-Sleep -Milliseconds 600

  $fg = [RgtWin]::GetForegroundWindow()
  if ($fg -ne $target.MainWindowHandle) {
    [RgtWin]::ForceForeground($target.MainWindowHandle)
    Start-Sleep -Milliseconds 500
    $fg = [RgtWin]::GetForegroundWindow()
  }

  if ($fg -ne $target.MainWindowHandle) {
    Write-Output ("PASTE_SEND_SKIP: 未能聚焦 Cursor（pid={0}）；提示词已在剪贴板，请点开 Agent 输入框后手动 Ctrl+V" -f $target.Id)
    exit 2
  }

  # Give Agent composer a moment to accept focus after window activate
  Start-Sleep -Milliseconds 200
  [System.Windows.Forms.SendKeys]::SendWait('^a')
  Start-Sleep -Milliseconds 80
  [System.Windows.Forms.SendKeys]::SendWait('^v')
  Start-Sleep -Milliseconds 280
  [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
  Write-Output ("PASTE_SEND_OK pid={0} title={1}" -f $target.Id, $target.MainWindowTitle)
  exit 0
}

# sdk_auto
$sdkScript = Join-Path $ProjectRoot 'scripts\ai-match-sdk.mjs'
if (-not (Test-Path -LiteralPath $sdkScript)) {
  Write-Output 'SDK_SKIP: scripts/ai-match-sdk.mjs missing; use clipboard or paste_send'
  exit 3
}
if (-not $env:CURSOR_API_KEY) {
  Write-Output 'SDK_SKIP: CURSOR_API_KEY not set; use clipboard or paste_send'
  exit 4
}

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Write-Output 'SDK_SKIP: node not found'
  exit 5
}

& node $sdkScript --cwd $ProjectRoot --prompt-file $PromptFile
exit $LASTEXITCODE
