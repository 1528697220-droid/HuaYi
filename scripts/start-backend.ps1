param(
  [int]$Port = 8000,
  [string]$HostName = "127.0.0.1"
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$BackendDir = Join-Path $ProjectRoot "backend"
$Python = & (Join-Path $PSScriptRoot "resolve-backend-python.ps1")

Write-Host "使用 Python: $Python" -ForegroundColor Cyan
Write-Host "后端目录: $BackendDir" -ForegroundColor Cyan

Push-Location $BackendDir
try {
  & $Python -c "import fastapi, uvicorn, sqlalchemy, jwt, multipart" 2>$null
  if ($LASTEXITCODE -ne 0) {
    Write-Host "后端依赖未安装。请运行：" -ForegroundColor Yellow
    Write-Host "  `"$Python`" -m pip install -r `"$BackendDir\requirements.txt`"" -ForegroundColor Yellow
    exit 1
  }

  Write-Host "启动 FastAPI: http://$HostName`:$Port" -ForegroundColor Green
  & $Python -m uvicorn app.main:app --host $HostName --port $Port --reload
} finally {
  Pop-Location
}
