# Window / process helper for the release bench (ASCII-only source).
# Never prints window titles or text. Only handles, classes, process names and hashes.
#   -Snap                 : JSON array of visible top-level windows: {h, c, p, n} (hwnd, class, pid, process name)
#   -Close -Hwnds a,b     : post WM_CLOSE to those handles only
#   -TextHash -Hwnd h     : JSON {n, hash} over the text of all text controls of that window (UI Automation)
#   -Idle                 : seconds since the last keyboard/mouse input
#   -Procs                : JSON array of all processes: {p, n} (pid, process name)
#   -NoteFile path -Draft text : prepare an unsaved edit; -Note -Hwnd h : inspect it
param([switch]$Note, [string]$NoteFile, [string]$Draft, [switch]$Idle, [switch]$Snap, [switch]$Procs, [switch]$Close, [switch]$TextHash, [string]$Hwnds = '', [string]$Hwnd = '')
$ErrorActionPreference = 'SilentlyContinue'
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class BenchWin {
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, IntPtr title);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr w, string text);
  [DllImport("user32.dll", EntryPoint="SendMessageW")] public static extern IntPtr SelectRange(IntPtr h, uint msg, IntPtr start, IntPtr end);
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
if ($NoteFile -or $Note) {
  $ErrorActionPreference = 'Stop'
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  if ($NoteFile) {
    $saved = [IO.File]::ReadAllText($NoteFile)
    Start-Process notepad.exe -ArgumentList ('"' + $NoteFile + '"')
  }
  $deadline = [datetime]::UtcNow.AddSeconds(15)
  do {
    foreach ($line in [BenchWin]::All()) {
      $h, $class, $procId = $line.Split('|')
      if ($class -ne 'Notepad' -or ($Note -and $h -ne $Hwnd)) { continue }
      $proc = Get-Process -Id $procId
      if ($proc.ProcessName -ne 'Notepad') { continue }
      foreach ($kind in 'RichEditD2DPT','Edit') {
        $edit = [BenchWin]::FindWindowEx([IntPtr][long]$h, [IntPtr]::Zero, $kind, [IntPtr]::Zero)
        if ($edit -eq [IntPtr]::Zero) { continue }
        $el = [System.Windows.Automation.AutomationElement]::FromHandle($edit)
        if ($el.Current.IsOffscreen) { continue }
        $pattern = $el.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern)
        $body = $pattern.DocumentRange.GetText(-1).TrimEnd([char[]]"`r`n")
        if ($NoteFile) {
          if ($body -cne $saved) { continue }
          # EM_SETSEL (end), EM_REPLACESEL. Target only this editor, never the foreground window.
          [void][BenchWin]::SelectRange($edit, 0xB1, [IntPtr]$saved.Length, [IntPtr]$saved.Length)
          [void][BenchWin]::SendMessage($edit, 0xC2, [IntPtr]1, "`r`n" + $Draft)
          $body = $pattern.DocumentRange.GetText(-1)
        }
        $body = ($body -replace '\r\n?', "`n").TrimEnd([char]10)
        $hash = [System.Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($body))
        ConvertTo-Json -Compress -InputObject @{
          id = "$h/$procId/$($proc.StartTime.Ticks)/$edit"; h = $h
          hash = ([BitConverter]::ToString($hash) -replace '-', '').Substring(0, 16).ToLowerInvariant()
        }
        exit
      }
    }
    if ($Note) { exit }
    Start-Sleep -Milliseconds 150
  } while ([datetime]::UtcNow -lt $deadline)
  throw 'note-not-ready'
}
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
