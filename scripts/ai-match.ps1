param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('claim', 'bundle', 'result', 'fail', 'pending', 'latest', 'apply', 'fail-by-raw', 'mark-running', 'candidates')]
  [string]$Action,

  [long]$TaskId = 0,
  [long]$RawId = 0,
  [string]$BodyPath = '',
  [string]$ErrorMessage = '',
  [string]$Asin = '',
  [string]$BaseUrl = 'http://localhost:8080',
  [string]$Token = $env:RGT_TOKEN
)

$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($Token)) {
  Write-Error '缺少 Token。请设置 $env:RGT_TOKEN 为浏览器 localStorage 的 rgt_token。'
}

$headers = @{
  Authorization = "Bearer $Token"
  'Content-Type' = 'application/json'
}

function Invoke-Api {
  param([string]$Method, [string]$Path, [string]$Body = $null)
  $uri = "$BaseUrl$Path"
  if ($null -ne $Body -and $Body.Length -gt 0) {
    return Invoke-RestMethod -Method $Method -Uri $uri -Headers $headers -Body $Body
  }
  return Invoke-RestMethod -Method $Method -Uri $uri -Headers $headers
}

switch ($Action) {
  'pending' {
    $resp = Invoke-Api -Method GET -Path '/api/ai-match/tasks/pending'
    $resp | ConvertTo-Json -Depth 20
  }
  'latest' {
    if ($RawId -le 0) { Write-Error 'latest 需要 -RawId' }
    $resp = Invoke-Api -Method GET -Path "/api/ai-match/tasks?rawId=$RawId"
    $resp | ConvertTo-Json -Depth 20
  }
  'candidates' {
    if ($RawId -le 0 -and [string]::IsNullOrWhiteSpace($Asin)) { Write-Error 'candidates 需要 -RawId 或 -Asin' }
    $q = @()
    if ($RawId -gt 0) { $q += "rawId=$RawId" }
    if (-not [string]::IsNullOrWhiteSpace($Asin)) { $q += "asin=$([uri]::EscapeDataString($Asin))" }
    $resp = Invoke-Api -Method GET -Path ("/api/ai-match/candidates?" + ($q -join '&'))
    $resp | ConvertTo-Json -Depth 30
  }
  'mark-running' {
    if ($RawId -le 0) { Write-Error 'mark-running 需要 -RawId' }
    $resp = Invoke-Api -Method POST -Path "/api/ai-match/mark-running?rawId=$RawId"
    $resp | ConvertTo-Json -Depth 20
  }
  'claim' {
    if ($TaskId -le 0) { Write-Error 'claim 需要 -TaskId' }
    $resp = Invoke-Api -Method POST -Path "/api/ai-match/tasks/$TaskId/claim"
    $resp | ConvertTo-Json -Depth 20
  }
  'bundle' {
    if ($TaskId -le 0) { Write-Error 'bundle 需要 -TaskId' }
    $resp = Invoke-Api -Method GET -Path "/api/ai-match/tasks/$TaskId/bundle"
    $resp | ConvertTo-Json -Depth 30
  }
  'result' {
    if ($TaskId -le 0) { Write-Error 'result 需要 -TaskId' }
    if ([string]::IsNullOrWhiteSpace($BodyPath) -or -not (Test-Path $BodyPath)) {
      Write-Error 'result 需要有效的 -BodyPath JSON 文件'
    }
    $body = Get-Content -Raw -Path $BodyPath
    $resp = Invoke-Api -Method POST -Path "/api/ai-match/tasks/$TaskId/result" -Body $body
    $resp | ConvertTo-Json -Depth 20
  }
  'apply' {
    if ($RawId -le 0) { Write-Error 'apply 需要 -RawId' }
    if ([string]::IsNullOrWhiteSpace($BodyPath) -or -not (Test-Path $BodyPath)) {
      Write-Error 'apply 需要有效的 -BodyPath JSON 文件'
    }
    $body = Get-Content -Raw -Path $BodyPath
    $resp = Invoke-Api -Method POST -Path "/api/ai-match/apply?rawId=$RawId" -Body $body
    $resp | ConvertTo-Json -Depth 20
  }
  'fail' {
    if ($TaskId -le 0) { Write-Error 'fail 需要 -TaskId' }
    $payload = @{ errorMessage = $(if ($ErrorMessage) { $ErrorMessage } else { '选源失败' }) } | ConvertTo-Json
    $resp = Invoke-Api -Method POST -Path "/api/ai-match/tasks/$TaskId/fail" -Body $payload
    $resp | ConvertTo-Json -Depth 20
  }
  'fail-by-raw' {
    if ($RawId -le 0) { Write-Error 'fail-by-raw 需要 -RawId' }
    $payload = @{ errorMessage = $(if ($ErrorMessage) { $ErrorMessage } else { '选源失败' }) } | ConvertTo-Json
    $resp = Invoke-Api -Method POST -Path "/api/ai-match/fail-by-raw?rawId=$RawId" -Body $payload
    $resp | ConvertTo-Json -Depth 20
  }
}
