$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$candidates = @(
  (Join-Path $root ".venv-backend\Scripts\python.exe")
  (Join-Path $env:USERPROFILE ".cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe")
  (Get-Command python.exe -All -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source)
)
foreach ($path in $candidates) {
  if (-not $path -or $path -like "*\WindowsApps\python.exe" -or -not (Test-Path -LiteralPath $path)) { continue }
  try {
    & $path -I -c "import sys; sys.exit(int(sys.version_info < (3, 11)))" 2>$null
    if ($LASTEXITCODE -ne 0) { continue }
    $config = Join-Path $root ".venv-backend\pyvenv.cfg"
    $packages = Join-Path $root ".venv-backend\Lib\site-packages"
    if ($path -ne $candidates[0] -and (Test-Path $config) -and (Test-Path $packages)) {
      $version = & $path -I -c "import sys; print('%d.%d' % sys.version_info[:2])"
      if (Select-String -LiteralPath $config -Pattern "^version\s*=\s*$([regex]::Escape($version))\." -Quiet) {
        $env:PYTHONPATH = (@($packages, $env:PYTHONPATH) | Where-Object { $_ }) -join [IO.Path]::PathSeparator
      }
    }
    return $path
  } catch { continue }
}
throw "No working Python 3.11+ found. Check the backend virtual environment."
