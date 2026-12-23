# Supervisore di Salotto su Windows: lo lancia l'attività pianificata «Salotto» (install.ps1).
# Codice d'uscita di Salotto:  0 = «Esci da Salotto», resta chiuso
#                             75 = aggiornamento installato, riparte subito
#                         altro = errore, riparte dopo 3 s (60 s se è caduto 5 volte nell'ultimo minuto)
# SCRITTO, NON PROVATO su un Windows vero.
$ErrorActionPreference = 'Stop'
$Dir = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$Node = Join-Path $env:ProgramFiles 'nodejs\node.exe'
if (-not (Test-Path $Node)) { $Node = (Get-Command node).Source }
$env:SALOTTO_SERVICE = 'Salotto'   # così l'aggiornamento dall'app sa che c'è chi lo fa ripartire
$Logs = Join-Path $env:LOCALAPPDATA 'Salotto'
New-Item -ItemType Directory -Force $Logs | Out-Null
$RestartExit = 75
$falls = @()

while ($true) {
  $p = Start-Process -FilePath $Node -WorkingDirectory $Dir -NoNewWindow -PassThru -Wait `
    -ArgumentList @('--import', 'tsx', 'src\main.ts') `
    -RedirectStandardOutput (Join-Path $Logs 'salotto.log') -RedirectStandardError (Join-Path $Logs 'salotto-errori.log')
  $code = $p.ExitCode
  if ($code -eq 0) { exit 0 }
  if ($code -eq $RestartExit) { continue }
  $now = Get-Date
  $falls = @($falls | Where-Object { ($now - $_).TotalSeconds -lt 60 }) + $now
  Start-Sleep -Seconds $(if ($falls.Count -ge 5) { 60 } else { 3 })
}
