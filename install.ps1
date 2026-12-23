<#
Installazione di Salotto su Windows 10/11 per l'utente corrente, dal repository già clonato.
SCRITTO, NON PROVATO su un Windows vero.

  powershell -ExecutionPolicy Bypass -File .\install.ps1               installa tutto e avvia
  powershell -ExecutionPolicy Bypass -File .\install.ps1 -DryRun       mostra cosa farebbe, senza cambiare nulla
  powershell -ExecutionPolicy Bypass -File .\install.ps1 -NoAutostart  senza avvio all'accesso
  powershell -ExecutionPolicy Bypass -File .\install.ps1 -Uninstall    toglie attività, collegamenti e (stampa) la regola firewall

Ciò che richiede l'amministratore (winget per Node/Chrome/Git, regola del firewall) NON viene eseguito:
si stampa alla fine in un unico blocco, da incollare in una PowerShell aperta come amministratore.
#>
[CmdletBinding()]
param([switch]$DryRun, [switch]$Uninstall, [switch]$NoAutostart, [switch]$NoStart)
$ErrorActionPreference = 'Stop'

$Dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Port = if ($env:SALOTTO_PORT) { [int]$env:SALOTTO_PORT } else { 3000 }
$TaskName = 'Salotto'
$RuleName = 'Salotto'
$PowerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$Programs = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
$Priv = New-Object System.Collections.Generic.List[string]
$Notes = New-Object System.Collections.Generic.List[string]

function Say([string]$t) { Write-Host $t }
function Warn([string]$t) { Write-Host "! $t" }
# Esegue un'azione o, con -DryRun, la descrive soltanto.
function Act([string]$what, [scriptblock]$do) { if ($DryRun) { Write-Host "  [prova] $what" } else { & $do } }

function Finish {
  if ($Notes.Count) { Say ''; Say '== Da fare a mano'; foreach ($n in $Notes) { Say "  - $n" } }
  if ($Priv.Count) {
    Say ''; Say '== Comandi da amministratore (non eseguiti: apri PowerShell come amministratore e incollali)'
    Say '----8<----'; foreach ($p in $Priv) { Say $p }; Say '----8<----'
  }
}

# Node con percorso stabile: quello installato in Programmi, non quello di nvm-windows, fnm, volta o temporaneo.
function Find-Node {
  $stable = Join-Path $env:ProgramFiles 'nodejs\node.exe'
  if (Test-Path $stable) { return $stable }
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source -notmatch '\\(fnm|nvm|volta|\.asdf)\\|\\Temp\\') { return $cmd.Source }
  return $null
}

# Rete locale: interfaccia con la rotta predefinita, indirizzo di rete calcolato qui (mai scritto nel repository).
function Get-LanSubnet {
  $route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object RouteMetric | Select-Object -First 1
  if (-not $route) { return $null }
  $ip = Get-NetIPAddress -InterfaceIndex $route.InterfaceIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $ip) { return $null }
  $b = ([System.Net.IPAddress]$ip.IPAddress).GetAddressBytes()
  $len = [int]$ip.PrefixLength
  for ($i = 0; $i -lt 4; $i++) {
    $bits = [Math]::Max(0, [Math]::Min(8, $len - 8 * $i))
    $mask = if ($bits -eq 0) { 0 } else { (0xFF -shl (8 - $bits)) -band 0xFF }
    $b[$i] = $b[$i] -band $mask
  }
  $net = ([System.Net.IPAddress]$b).ToString()
  if ($net -notmatch '^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)') { return $null }
  return [pscustomobject]@{ Subnet = "$net/$len"; InterfaceIndex = $route.InterfaceIndex }
}

# Collegamento in Esecuzione automatica delle versioni precedenti: ora l'avvio all'accesso lo fa l'attività.
$OldStartup = Join-Path ([Environment]::GetFolderPath('Startup')) 'Salotto.lnk'

function Remove-Shortcuts {
  foreach ($p in @((Join-Path $Programs 'Salotto.lnk'), (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Salotto.lnk'), $OldStartup)) {
    if (Test-Path $p) { Act "rimuovo $p" { Remove-Item -Force $p } }
  }
}

if ($DryRun) { Say '(prova: nessuna modifica, solo ciò che verrebbe fatto)' }

# ---------------------------------------------------------------- disinstallazione
if ($Uninstall) {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Act "fermo e tolgo l'attività pianificata $TaskName" { Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue; Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false }
  }
  Remove-Shortcuts
  if (Get-NetFirewallRule -DisplayName $RuleName -ErrorAction SilentlyContinue) { $Priv.Add("Remove-NetFirewallRule -DisplayName '$RuleName'") }
  Say "Disinstallato. I dati in $env:APPDATA\Salotto non sono stati toccati."
  Finish
  exit 0
}

# ---------------------------------------------------------------- requisiti
Say '== Controlli'
$Node = Find-Node
$nodeOk = $false
if ($Node) { $nodeOk = [int](& $Node -p "process.versions.node.split('.')[0]") -ge 22 }
if (-not $nodeOk) { Warn 'Node.js 22 o più recente non trovato in Programmi.'; $Priv.Add('winget install --id OpenJS.NodeJS.LTS -e --source winget --accept-package-agreements --accept-source-agreements') }
$chrome = @($env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:LOCALAPPDATA) | Where-Object { $_ } | ForEach-Object { Join-Path $_ 'Google\Chrome\Application\chrome.exe' } | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $chrome) { Warn 'Google Chrome non trovato.'; $Priv.Add('winget install --id Google.Chrome -e --source winget --accept-package-agreements --accept-source-agreements') }
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Warn 'git non trovato: serve per gli aggiornamenti dall''app.'; $Priv.Add('winget install --id Git.Git -e --source winget --accept-package-agreements --accept-source-agreements') }
if (-not $nodeOk) {
  $Notes.Add('dopo aver installato Node, chiudi e riapri PowerShell e rilancia .\install.ps1')
  Finish
  if ($DryRun) { exit 0 } else { exit 1 }
}
$Npm = Join-Path (Split-Path $Node) 'node_modules\npm\bin\npm-cli.js'

# ---------------------------------------------------------------- dipendenze
Say '== Dipendenze'
Act "npm ci in $Dir" {
  Push-Location $Dir
  try { & $Node $Npm ci --no-audit --no-fund; if ($LASTEXITCODE) { throw "npm ci: codice $LASTEXITCODE" } } finally { Pop-Location }
}

# ---------------------------------------------------------------- attività pianificata
Say "== Avvio all'accesso (attività pianificata $TaskName)"
# Il supervisore riavvia Salotto se si ferma da solo (o per un aggiornamento) e resta chiuso dopo «Esci».
$user = "$env:USERDOMAIN\$env:USERNAME"
Act "registro l'attività $TaskName per $user" {
  $action = New-ScheduledTaskAction -Execute $PowerShell -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Dir\scripts\salotto-win.ps1`"" -WorkingDirectory $Dir
  $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
  $params = @{ TaskName = $TaskName; Action = $action; Principal = $principal; Settings = $settings; Force = $true; Description = 'Salotto: home TV e telecomando' }
  if (-not $NoAutostart) { $params.Trigger = New-ScheduledTaskTrigger -AtLogOn -User $user }
  Register-ScheduledTask @params | Out-Null
}

# ---------------------------------------------------------------- collegamenti (doppio clic)
Say '== Collegamenti nel menu Start e sul desktop'
if (Test-Path $OldStartup) { Act "tolgo il vecchio avvio da $OldStartup (lo sostituisce l'attività)" { Remove-Item -Force $OldStartup } }
foreach ($lnk in @((Join-Path $Programs 'Salotto.lnk'), (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Salotto.lnk'))) {
  Act "creo $lnk" {
    $s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
    $s.TargetPath = $PowerShell
    $s.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Dir\scripts\salotto-launch.ps1`""
    $s.WorkingDirectory = $Dir
    if ($chrome) { $s.IconLocation = "$chrome,0" }
    $s.Save()
  }
}

# ---------------------------------------------------------------- firewall
Say '== Firewall'
$lan = Get-LanSubnet
if (-not $lan) {
  Warn 'nessuna rete locale privata rilevata: regola non preparata (rilancia quando sei in rete)'
} else {
  Say "rete locale rilevata: $($lan.Subnet) (porta $Port solo da lì, solo profilo Privato)"
  $Priv.Add("Remove-NetFirewallRule -DisplayName '$RuleName' -ErrorAction SilentlyContinue; New-NetFirewallRule -DisplayName '$RuleName' -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Port -RemoteAddress $($lan.Subnet) -Profile Private -Program '$Node'")
  $profile = Get-NetConnectionProfile -InterfaceIndex $lan.InterfaceIndex -ErrorAction SilentlyContinue
  if ($profile -and $profile.NetworkCategory -eq 'Public') {
    Warn "la rete «$($profile.Name)» è Pubblica: la regola vale solo sulle reti Private. Rendila Privata solo se è la rete di casa."
    $Priv.Add("Set-NetConnectionProfile -InterfaceIndex $($lan.InterfaceIndex) -NetworkCategory Private")
  }
}

# ---------------------------------------------------------------- avvio
if (-not $NoStart) {
  Say '== Avvio'
  Act "avvio l'attività $TaskName" { Start-ScheduledTask -TaskName $TaskName }
}

Finish
Say ''
Say '== Prova finale (un solo comando):'
Say '  npm run doctor'
if (-not $DryRun) {
  Start-Sleep -Seconds 3
  Push-Location $Dir
  try { & $Node $Npm run -s doctor } finally { Pop-Location }
}
