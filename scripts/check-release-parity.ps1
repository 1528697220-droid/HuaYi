param(
  [switch]$SkipTauriBuild,
  [switch]$BuildInstaller,
  [switch]$KeepPreviewOpen,
  [int]$PreviewPort = 1420
)

$ErrorActionPreference = "Continue"

$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $Root

$PreviewProcess = $null
$PreviewLog = Join-Path $env:TEMP "huayi-preview-$PreviewPort.log"
$PreviewErrorLog = Join-Path $env:TEMP "huayi-preview-$PreviewPort.err.log"

function Run-Step {
  param(
    [string]$Name,
    [scriptblock]$Command
  )

  Write-Host ""
  Write-Host "==> $Name" -ForegroundColor Cyan
  $output = & $Command 2>&1
  $code = $LASTEXITCODE
  if ($output) {
    $output | ForEach-Object { Write-Host $_ }
  }
  if ($null -eq $code) { $code = 0 }
  if ($code -ne 0) {
    Write-Host "[FAIL] $Name" -ForegroundColor Red
    return $false
  }
  Write-Host "[OK] $Name" -ForegroundColor Green
  return $true
}

function Test-PreviewUrl {
  param(
    [string]$Url,
    [int]$TimeoutSeconds = 45
  )

  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    try {
      $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 5
      if ($response.StatusCode -ge 200 -and $response.StatusCode -lt 500) {
        return $true
      }
    } catch {
      Start-Sleep -Milliseconds 800
    }
  }
  return $false
}

function Stop-Preview {
  if ($null -eq $PreviewProcess -or $PreviewProcess.HasExited) {
    return
  }

  Write-Host ""
  Write-Host "==> Stop preview server" -ForegroundColor Cyan
  taskkill.exe /PID $PreviewProcess.Id /T /F *> $null
}

function Test-DistDoesNotReferenceDevServer {
  $distPath = Join-Path $Root "dist"
  if (-not (Test-Path $distPath)) {
    Write-Host "dist does not exist. Run build first." -ForegroundColor Red
    exit 1
  }

  $matches = Get-ChildItem -Path $distPath -Recurse -File |
    Select-String -Pattern "localhost:1420", "127.0.0.1:1420" -SimpleMatch
  if ($matches) {
    Write-Host "dist contains dev server references:" -ForegroundColor Red
    $matches | ForEach-Object {
      Write-Host ("  {0}:{1}: {2}" -f $_.Path, $_.LineNumber, $_.Line.Trim())
    }
    exit 1
  }
}

try {
  $ok = $true
  $ok = (Run-Step "Frontend TypeScript" { npm.cmd exec tsc -- --noEmit }) -and $ok
  $ok = (Run-Step "Web build from source" { npm.cmd run build }) -and $ok
  $ok = (Run-Step "Dist dev-server reference audit" { Test-DistDoesNotReferenceDevServer }) -and $ok

  if ($ok) {
    Remove-Item -LiteralPath $PreviewLog -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $PreviewErrorLog -Force -ErrorAction SilentlyContinue
    Write-Host ""
    Write-Host "==> Start built dist preview" -ForegroundColor Cyan
    $PreviewProcess = Start-Process -FilePath "npm.cmd" `
      -ArgumentList @("run", "preview", "--", "--host", "127.0.0.1", "--port", "$PreviewPort") `
      -WorkingDirectory $Root `
      -RedirectStandardOutput $PreviewLog `
      -RedirectStandardError $PreviewErrorLog `
      -PassThru `
      -WindowStyle Hidden

    $previewUrl = "http://127.0.0.1:$PreviewPort/"
    if (Test-PreviewUrl -Url $previewUrl) {
      Write-Host "[OK] Preview serves built dist at $previewUrl" -ForegroundColor Green
      Write-Host "Use this URL for web-side layout comparison before comparing the packaged EXE." -ForegroundColor DarkGray
    } else {
      Write-Host "[FAIL] Preview did not become available at $previewUrl" -ForegroundColor Red
      if (Test-Path $PreviewLog) { Get-Content $PreviewLog -Tail 40 }
      if (Test-Path $PreviewErrorLog) { Get-Content $PreviewErrorLog -Tail 40 }
      $ok = $false
    }
  }

  if ($ok -and -not $SkipTauriBuild) {
    if ($BuildInstaller) {
      $ok = (Run-Step "Tauri installer build" { npm.cmd run tauri build }) -and $ok
    } else {
      $ok = (Run-Step "Tauri EXE build" { npm.cmd run tauri build -- --no-bundle }) -and $ok
    }
  } elseif ($SkipTauriBuild) {
    Write-Host ""
    Write-Host "[WARN] Tauri EXE build skipped. Run without -SkipTauriBuild before release." -ForegroundColor Yellow
  }

  Write-Host ""
  if ($ok) {
    Write-Host "Release parity checks passed." -ForegroundColor Green
    Write-Host ""
    Write-Host "Manual EXE/Web parity checklist:" -ForegroundColor Cyan
    Write-Host "  1. Compare Web preview and EXE at 1280x800 and 960x600."
    Write-Host "  2. Check canvas pan/zoom plus text, image, video, audio model menus."
    Write-Host "  3. Check settings provider pages, API key save/reload, and model refresh."
    Write-Host "  4. Check generation result preview, save, reload, and local media display."
    Write-Host "  5. Accept only native differences: version label, file dialogs, updater, asset URLs."
    Write-Host "  6. Run npm.cmd run check:release -- -BuildInstaller before publishing an installer."
    exit 0
  }

  Write-Host "Release parity checks failed." -ForegroundColor Red
  exit 1
} finally {
  if (-not $KeepPreviewOpen) {
    Stop-Preview
  } elseif ($null -ne $PreviewProcess -and -not $PreviewProcess.HasExited) {
    Write-Host ""
    Write-Host "Preview is still running at http://127.0.0.1:$PreviewPort/ (PID $($PreviewProcess.Id))." -ForegroundColor Yellow
  }
}
