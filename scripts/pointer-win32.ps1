# Ponte del mouse per Windows. Legge righe da stdin: vedi src/platform/script-pointer.ts.
# NON PROVATO su un Windows vero.
Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public static class Mouse {
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, int dx, int dy, int data, System.UIntPtr extra);
}
'@
$MOVE = 0x0001; $LD = 0x0002; $LU = 0x0004; $RD = 0x0008; $RU = 0x0010; $WHEEL = 0x0800; $HWHEEL = 0x1000
$held = @{}  # pulsanti tenuti giù: alla chiusura si rilasciano
function Release-All {
  if ($held['L']) { [Mouse]::mouse_event($LU, 0, 0, 0, [UIntPtr]::Zero) }
  if ($held['R']) { [Mouse]::mouse_event($RU, 0, 0, 0, [UIntPtr]::Zero) }
  $held.Clear()
}
try {
while (($line = [Console]::In.ReadLine()) -ne $null) {
  $t = $line.Trim() -split '\s+'
  try {
    switch ($t[0]) {
      'm' { [Mouse]::mouse_event($MOVE, [int]$t[1], [int]$t[2], 0, [UIntPtr]::Zero) }
      'd' { [Mouse]::mouse_event($(if ($t[1] -eq 'R') { $RD } else { $LD }), 0, 0, 0, [UIntPtr]::Zero); $held[$(if ($t[1] -eq 'R') { 'R' } else { 'L' })] = $true }
      'u' { [Mouse]::mouse_event($(if ($t[1] -eq 'R') { $RU } else { $LU }), 0, 0, 0, [UIntPtr]::Zero); $held.Remove($(if ($t[1] -eq 'R') { 'R' } else { 'L' })) }
      'w' {
        # Al massimo 50 tacche per comando (stesso limite del server)
        $t[1] = [Math]::Max(-50, [Math]::Min(50, [int]$t[1])); $t[2] = [Math]::Max(-50, [Math]::Min(50, [int]$t[2]))
        # DY > 0: la pagina scorre verso il basso = rotellina indietro (valore negativo)
        if ([int]$t[2] -ne 0) { [Mouse]::mouse_event($WHEEL, 0, 0, -120 * [int]$t[2], [UIntPtr]::Zero) }
        if ([int]$t[1] -ne 0) { [Mouse]::mouse_event($HWHEEL, 0, 0, 120 * [int]$t[1], [UIntPtr]::Zero) }
      }
    }
  } catch { [Console]::Error.WriteLine("pointer-win32: $_") }
}
} finally { Release-All }
