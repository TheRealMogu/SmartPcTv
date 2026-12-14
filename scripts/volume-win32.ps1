# Volume di Windows (Core Audio). Uso: volume-win32.ps1 get | set <0-100> | mute <0|1>
# Stampa "PERCENTUALE MUTO" (es. "45 0"). NON PROVATO su un Windows vero.
param([string]$Action = 'get', [double]$Value = 0)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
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
switch ($Action) {
  'set'  { [Vol]::Set([float]($Value / 100)) }
  'mute' { [Vol]::Mute([bool]($Value -ne 0)) }
}
[Vol]::Get()
