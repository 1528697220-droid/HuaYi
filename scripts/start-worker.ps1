param(
  [string]$LogLevel = "info"
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$BackendDir = Join-Path $ProjectRoot "backend"
$Python = & (Join-Path $PSScriptRoot "resolve-backend-python.ps1")

Push-Location $BackendDir
try {
  & $Python -c "import celery, redis" 2>$null
  if ($LASTEXITCODE -ne 0) {
    Write-Host "Celery/Redis 依赖未安装。请运行：" -ForegroundColor Yellow
    Write-Host "  `"$Python`" -m pip install -r `"$BackendDir\requirements.txt`"" -ForegroundColor Yellow
    exit 1
  }

  Write-Host "启动 Celery worker，需要 Redis 正在运行。" -ForegroundColor Green
  & $Python -m celery -A app.worker.celery_app.celery_app worker --loglevel $LogLevel --pool solo
} finally {
  Pop-Location
}
