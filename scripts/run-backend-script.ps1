param(
  [Parameter(Mandatory = $true)]
  [string]$Script,
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$ScriptArgs = @()
)

$ErrorActionPreference = "Stop"

$ProjectRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$Python = & (Join-Path $PSScriptRoot "resolve-backend-python.ps1")

$ScriptPath = Join-Path $ProjectRoot $Script
if (-not (Test-Path $ScriptPath)) {
  Write-Host "Script not found: $ScriptPath" -ForegroundColor Red
  exit 1
}

& $Python $ScriptPath @ScriptArgs
exit $LASTEXITCODE
