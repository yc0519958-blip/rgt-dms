$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$mavenHome = "$env:TEMP\apache-maven-3.9.11"
if (-not (Test-Path "$mavenHome\bin\mvn.cmd")) {
  Write-Error "Maven not found at $mavenHome. Install Maven or place apache-maven-3.9.11 there."
}
Set-Location "$root\backend"
& "$mavenHome\bin\mvn.cmd" -DskipTests spring-boot:run
