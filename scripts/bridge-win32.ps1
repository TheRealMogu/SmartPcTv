# Ponte unico di Salotto su Windows: UN processo PowerShell sempre attivo per mouse, volume e sospensione
# (non uno per pressione). Legge righe da stdin (vedi src/platform/line-bridge.ts e script-pointer.ts):
#   m DX DY | d L|R | u L|R | w DX DY          mouse, senza risposta
#   r ID v get | r ID v set N | r ID v mute 0|1  volume → "ID PERCENTUALE MUTO" (es. "7 45 0")
#   r ID p suspend                               sospensione (mai ibernazione) → "ID ok", poi sospende
# Errori di una richiesta: "ID ERR messaggio". SCRITTO, NON PROVATO su un Windows vero.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Mouse {
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, int dx, int dy, int data, UIntPtr extra);
}
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  int a(); int b(); int c(); int d();
  int SetMasterVolumeLevelScalar(float level, ref Guid ctx);
  int e();
  int GetMasterVolumeLevelScalar(out float level);
  int f(); int g(); int h(); int i();
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx);
  int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref Guid iid, int clsCtx, IntPtr p, out IAudioEndpointVolume v); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int a(); int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice dev); }
[ComImport, Guid("BCDE0395-E52F-49B9-8F0A-4C8DE2B9E4D8")] class MMDeviceEnumeratorCom { }
public static class Vol {
  // L'uscita predefinita si rilegge a ogni richiesta: se cambia (cuffie, HDMI) si segue quella nuova.
  static IAudioEndpointVolume Ep() {
    var en = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
    IMMDevice dev; en.GetDefaultAudioEndpoint(0, 1, out dev);
    var iid = typeof(IAudioEndpointVolume).GUID; IAudioEndpointVolume v;
    dev.Activate(ref iid, 23, IntPtr.Zero, out v); return v;
  }
  public static string Get() { float l; bool m; var e = Ep(); e.GetMasterVolumeLevelScalar(out l); e.GetMute(out m); return Math.Round(l * 100) + " " + (m ? 1 : 0); }
  public static void Set(float l) { var g = Guid.Empty; Ep().SetMasterVolumeLevelScalar(Math.Max(0f, Math.Min(1f, l)), ref g); }
  public static void Mute(bool m) { var g = Guid.Empty; Ep().SetMute(m, ref g); }
}
'@
$MOVE = 0x0001; $LD = 0x0002; $LU = 0x0004; $RD = 0x0008; $RU = 0x0010; $WHEEL = 0x0800; $HWHEEL = 0x1000
$held = @{}  # pulsanti tenuti giù: alla chiusura si rilasciano
function Reply([string]$id, [string]$text) { [Console]::Out.WriteLine("$id $text"); [Console]::Out.Flush() }
function Release-All {
  if ($held['L']) { [Mouse]::mouse_event($LU, 0, 0, 0, [UIntPtr]::Zero) }
  if ($held['R']) { [Mouse]::mouse_event($RU, 0, 0, 0, [UIntPtr]::Zero) }
  $held.Clear()
}
function Clamp([int]$v) { [Math]::Max(-50, [Math]::Min(50, $v)) }

try {
  while (($line = [Console]::In.ReadLine()) -ne $null) {
    $t = $line.Trim() -split '\s+'
    try {
      switch ($t[0]) {
        'm' { [Mouse]::mouse_event($MOVE, [int]$t[1], [int]$t[2], 0, [UIntPtr]::Zero) }
        'd' { $b = $(if ($t[1] -eq 'R') { 'R' } else { 'L' }); [Mouse]::mouse_event($(if ($b -eq 'R') { $RD } else { $LD }), 0, 0, 0, [UIntPtr]::Zero); $held[$b] = $true }
        'u' { $b = $(if ($t[1] -eq 'R') { 'R' } else { 'L' }); [Mouse]::mouse_event($(if ($b -eq 'R') { $RU } else { $LU }), 0, 0, 0, [UIntPtr]::Zero); $held.Remove($b) }
        'w' {
          # Al massimo 50 tacche per comando (stesso limite del server). DY > 0: la pagina scende = rotellina indietro.
          $dx = Clamp ([int]$t[1]); $dy = Clamp ([int]$t[2])
          if ($dy -ne 0) { [Mouse]::mouse_event($WHEEL, 0, 0, -120 * $dy, [UIntPtr]::Zero) }
          if ($dx -ne 0) { [Mouse]::mouse_event($HWHEEL, 0, 0, 120 * $dx, [UIntPtr]::Zero) }
        }
        'r' {
          $id = $t[1]
          if ($id -notmatch '^\d+$') { break }
          try {
            switch ("$($t[2]) $($t[3])") {
              'v get' { Reply $id ([Vol]::Get()) }
              'v set' { [Vol]::Set([float]([Math]::Max(0, [Math]::Min(100, [int]$t[4])) / 100)); Reply $id ([Vol]::Get()) }
              'v mute' { [Vol]::Mute([bool]([int]$t[4] -ne 0)); Reply $id ([Vol]::Get()) }
              'p suspend' {
                Reply $id 'ok'
                # Sospensione vera (non ibernazione): PowerState.Suspend, senza forzare, senza bloccare i risvegli.
                if (-not [System.Windows.Forms.Application]::SetSuspendState([System.Windows.Forms.PowerState]::Suspend, $false, $false)) {
                  [Console]::Error.WriteLine('sospensione rifiutata dal sistema')
                }
              }
              default { Reply $id 'ERR comando sconosciuto' }
            }
          } catch { Reply $id "ERR $($_.Exception.Message -replace '\s+', ' ')" }
        }
      }
    } catch { [Console]::Error.WriteLine("bridge-win32: $_") }
  }
} finally { Release-All }
