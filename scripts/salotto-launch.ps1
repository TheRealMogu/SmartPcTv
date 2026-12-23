# Avvia Salotto su Windows, o se c'è già lo porta in primo piano. Lo usano i collegamenti di install.ps1.
# SCRITTO, NON PROVATO su un Windows vero.
$Port = if ($env:SALOTTO_PORT) { $env:SALOTTO_PORT } else { 3000 }
$DataDir = if ($env:SALOTTO_DIR) { $env:SALOTTO_DIR } else { Join-Path $env:APPDATA 'Salotto' }
$TokenFile = Join-Path $DataDir 'local.token'
if (Test-Path $TokenFile) {
  $token = (Get-Content -Raw $TokenFile).Trim()
  try {
    Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$Port/api/focus" -Headers @{ Authorization = "Bearer $token" } -TimeoutSec 3 | Out-Null
    exit 0
  } catch { }
}
Start-ScheduledTask -TaskName 'Salotto'
