$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
# Public catalogs only. The test submits synthetic requests to a local mock.
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$live = (Invoke-RestMethod 'https://huayi-canvas.top/studio/state' -TimeoutSec 30).models |
  Where-Object kind -eq video
$pear = (Invoke-RestMethod 'https://api.pearapi.ai/system/auth/models/all' -TimeoutSec 30).data |
  Where-Object model_type -eq video
$julian = (Invoke-RestMethod 'https://julianapi.cc/api/pricing' -TimeoutSec 30).data |
  Where-Object model_name -in $live.raw
$other = (Invoke-RestMethod 'https://888api.xin/api/pricing' -TimeoutSec 30).data |
  Where-Object model_name -in $live.id
@{live=@($live);pear=@($pear);julian=@($julian);other=@($other)} |
  ConvertTo-Json -Compress -Depth 12 | node scripts/check-huayi-media.mjs --live
exit $LASTEXITCODE
