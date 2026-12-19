# Window / process helper for the release bench (ASCII-only source).
# Never prints window titles or text. Only handles, classes, process names and hashes.
#   -Snap                 : JSON array of visible top-level windows: {h, c, p, n} (hwnd, class, pid, process name)
#   -Close -Hwnds a,b     : post WM_CLOSE to those handles only
#   -TextHash -Hwnd h     : JSON {n, hash} over the text of all text controls of that window (UI Automation)
#   -Idle                 : seconds since the last keyboard/mouse input
#   -Procs                : JSON array of all processes: {p, n} (pid, process name)
param([switch]$Idle, [switch]$Snap, [switch]$Procs, [switch]$Close, [switch]$TextHash, [string]$Hwnds = '', [string]$Hwnd = '')
$ErrorActionPreference = 'SilentlyContinue'
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class BenchWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int s);
  [StructLayout(LayoutKind.Sequential)] public struct LII { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LII p);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  public static List<string> All() {
    var r = new List<string>();
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h) || GetWindowTextLength(h) == 0) return true;
      int cloaked = 0; DwmGetWindowAttribute(h, 14, out cloaked, 4);
      if (cloaked != 0) return true;
      var sb = new StringBuilder(256); GetClassName(h, sb, 256);
      uint pid; GetWindowThreadProcessId(h, out pid);
      r.Add(h.ToInt64() + "|" + sb.ToString() + "|" + pid);
      return true;
    }, IntPtr.Zero);
    return r;
  }
}
"@
if ($Snap) {
  $names = @{}
  Get-Process | ForEach-Object { $names[[int]$_.Id] = $_.ProcessName }
  $out = foreach ($line in [BenchWin]::All()) {
    $a = $line.Split('|')
    [pscustomobject]@{ h = $a[0]; c = $a[1]; p = [int]$a[2]; n = $names[[int]$a[2]] }
  }
  ConvertTo-Json -Compress -InputObject @($out)
  exit
}
if ($Idle) {
  $l = New-Object BenchWin+LII; $l.cbSize = 8
  [void][BenchWin]::GetLastInputInfo([ref]$l)
  Write-Output ([int](([Environment]::TickCount - [int]$l.dwTime) / 1000))
  exit
}
if ($Procs) {
  $out = Get-Process | ForEach-Object { [pscustomobject]@{ p = [int]$_.Id; n = $_.ProcessName } }
  ConvertTo-Json -Compress -InputObject @($out)
  exit
}
if ($Close) {
  $c = 0
  foreach ($h in $Hwnds.Split(',')) { if ($h) { if ([BenchWin]::PostMessage([IntPtr][int64]$h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)) { $c++ } } }
  Write-Output ("CLOSED:" + $c)
  exit
}
if ($TextHash) {
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  $root = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr][int64]$Hwnd)
  $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::IsTextPatternAvailableProperty, $true)
  $all = ''
  foreach ($el in $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)) {
    try { $all += $el.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern).DocumentRange.GetText(-1) + "`n" } catch {}
  }
  $sha = [System.Security.Cryptography.SHA256]::Create().ComputeHash([System.Text.Encoding]::UTF8.GetBytes($all))
  ConvertTo-Json -Compress -InputObject @{ n = $all.Length; hash = ([BitConverter]::ToString($sha) -replace '-', '').Substring(0, 16) }
  exit
}
Write-Output 'NO_MODE'
