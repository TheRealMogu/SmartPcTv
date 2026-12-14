# Installazione su Windows 11: dipendenze e collegamenti (menu Start e avvio al login). NON PROVATO su un Windows vero.
#   .\install.ps1              installa
#   .\install.ps1 -Uninstall   toglie i collegamenti (i dati restano)
param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$startup = [Environment]::GetFolderPath('Startup')
$menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Salotto.lnk'
$auto = Join-Path $startup 'Salotto.lnk'
if ($Uninstall) {
  Remove-Item -ErrorAction SilentlyContinue $menu, $auto
  Write-Host "Disinstallato. I dati in %APPDATA%\Salotto non sono stati toccati."
  exit 0
}
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { throw 'Serve Node 22 o più.' }
if ([int](& node -p 'process.versions.node.split(".")[0]') -lt 22) { throw 'Serve Node 22 o più.' }
npm ci
$shell = New-Object -ComObject WScript.Shell
foreach ($path in @($menu, $auto)) {
  $l = $shell.CreateShortcut($path)
  $l.TargetPath = $node
  $l.Arguments = '--import tsx src/main.ts'
  $l.WorkingDirectory = $PSScriptRoot
  $l.WindowStyle = 7
  $l.Save()
}
Write-Host 'Fatto. Salotto è nel menu Start e parte al login.'
