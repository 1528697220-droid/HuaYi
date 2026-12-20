param(
  [string]$Python = "",
  [switch]$UseMirror
)

$ErrorActionPreference = "Stop"

$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
$VenvDir = Join-Path $Root ".venv-backend"
$Req = Join-Path $Root "backend\requirements.txt"
$IndexArgs = @()
$BundledPython = Join-Path $env:USERPROFILE ".cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe"

if (-not $Python) {
  if (Test-Path $BundledPython) {
    $Python = $BundledPython
  } else {
    $Python = "python"
  }
}

if ($UseMirror) {
  $IndexArgs = @("-i", "https://pypi.tuna.tsinghua.edu.cn/simple")
}

Write-Host "Suifeng backend setup" -ForegroundColor Cyan
Write-Host "Project: $Root"
Write-Host "Venv:    $VenvDir"

if (-not (Test-Path $VenvDir)) {
  Write-Host "Creating virtual environment..."
  & $Python -m venv $VenvDir
}

$VenvPython = Join-Path $VenvDir "Scripts\python.exe"
if (-not (Test-Path $VenvPython)) {
  throw "Cannot find venv python: $VenvPython"
}

Write-Host "Upgrading pip..."
& $VenvPython -m pip install --upgrade pip @IndexArgs

Write-Host "Installing backend requirements..."
& $VenvPython -m pip install -r $Req @IndexArgs

Write-Host "Checking backend environment..."
& $VenvPython (Join-Path $Root "scripts\backend-env-check.py")

Write-Host ""
Write-Host "Done. Start backend with:" -ForegroundColor Green
Write-Host "  $VenvPython -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000 --reload"
Write-Host ""
Write-Host "Then smoke test:"
Write-Host "  $VenvPython scripts\backend-smoke-test.py http://127.0.0.1:8000"
