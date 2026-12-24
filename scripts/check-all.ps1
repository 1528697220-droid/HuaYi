$ErrorActionPreference = "Continue"

$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $Root

function Run-Step {
  param(
    [string]$Name,
    [scriptblock]$Command,
    [switch]$AllowFailure
  )

  Write-Host ""
  Write-Host "==> $Name" -ForegroundColor Cyan
  & $Command | Out-Host
  $code = $LASTEXITCODE
  if ($null -eq $code) { $code = 0 }
  if ($code -ne 0 -and -not $AllowFailure) {
    Write-Host "[FAIL] $Name" -ForegroundColor Red
    return $false
  }
  if ($code -ne 0 -and $AllowFailure) {
    Write-Host "[WARN] $Name exited with $code" -ForegroundColor Yellow
    return $true
  }
  Write-Host "[OK] $Name" -ForegroundColor Green
  return $true
}

$Python = & (Join-Path $PSScriptRoot "resolve-backend-python.ps1")
if (-not $Python) { exit 1 }

$ok = $true
$ok = (Run-Step "Video retry and recovery" { node scripts/check-video-recovery.mjs }) -and $ok
$ok = (Run-Step "Drama assistant" { node scripts/check-drama-assistant.mjs }) -and $ok
$ok = (Run-Step "Canvas agent" { node scripts/check-canvas-agent.mjs }) -and $ok
$ok = (Run-Step "Storyboard prompts" { node scripts/check-storyboard-prompts.mjs }) -and $ok
if (Test-Path '../*/done-hub-local/media888/core.mjs') {
  $ok = (Run-Step "Huayi video catalog and gateway" { node scripts/check-huayi-media.mjs }) -and $ok
}
$ok = (Run-Step "Frontend TypeScript" { npm.cmd exec tsc -- --noEmit }) -and $ok
$ok = (Run-Step "Backend static structure" { & $Python .\scripts\backend-static-check.py }) -and $ok
$ok = (Run-Step "Backend Python compile" { & $Python -m compileall .\backend .\scripts\backend-smoke-test.py .\scripts\backend-static-check.py .\scripts\backend-env-check.py }) -and $ok

# Environment check is allowed to fail because dependencies/FFmpeg may be intentionally absent on a fresh machine.
Run-Step "Backend environment report" { & $Python .\scripts\backend-env-check.py } -AllowFailure | Out-Null

Write-Host ""
if ($ok) {
  Write-Host "All required checks passed. Backend runtime may still need dependencies/FFmpeg; see environment report above." -ForegroundColor Green
  exit 0
}

Write-Host "Some required checks failed." -ForegroundColor Red
exit 1
