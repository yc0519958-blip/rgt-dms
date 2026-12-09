' Launch rgt-control.ps1 without a visible console window.
' Usage: wscript.exe run-hidden.vbs Start|Stop|UI
Option Explicit

Dim sh, fso, scriptDir, root, ps1, action, cmd, ps
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
root = fso.GetParentFolderName(scriptDir)
ps1 = scriptDir & "\rgt-control.ps1"

action = "UI"
If WScript.Arguments.Count >= 1 Then
  action = WScript.Arguments(0)
End If

ps = sh.ExpandEnvironmentStrings("%SystemRoot%") & "\System32\WindowsPowerShell\v1.0\powershell.exe"
cmd = """" & ps & """ -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & ps1 & """ -Action " & action

' 0 = hidden window, False = do not wait
sh.Run cmd, 0, False
