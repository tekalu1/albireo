# Foreground check for e2e (ASCII-only source). Never prints window titles.
# -Needle s : find visible top-level windows whose title contains s (our own test page only).
# Prints FG:<pid>|<process name>|zorder=<rank> of the foreground window, then one line per match: WIN:<hwnd>|<pid>|iconic=<0/1>|fg=<0/1>|zorder=<rank>
# zorder is the rank among visible top-level windows (1 = top). A smaller rank than the foreground window means it is in front of it.
param([string]$Needle='')
$ErrorActionPreference='SilentlyContinue'
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class Front {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  public static int FgRank = 0;
  public static List<string> Find(string needle) {
    var r = new List<string>(); var fg = GetForegroundWindow(); int rank = 0;
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h)) return true;
      rank++;
      if (h == fg) FgRank = rank;
      var sb = new StringBuilder(512); GetWindowText(h, sb, 512);
      if (needle.Length > 0 && sb.ToString().Contains(needle)) {
        uint pid; GetWindowThreadProcessId(h, out pid);
        r.Add("WIN:" + h.ToInt64() + "|" + pid + "|iconic=" + (IsIconic(h) ? 1 : 0) + "|fg=" + (h == fg ? 1 : 0) + "|zorder=" + rank);
      }
      return true;
    }, IntPtr.Zero);
    return r;
  }
}
"@
$fg = [Front]::GetForegroundWindow()
$fpid = 0
[void][Front]::GetWindowThreadProcessId($fg, [ref]$fpid)
$name = (Get-Process -Id $fpid).ProcessName
$found = [Front]::Find($Needle)
Write-Output ("FG:" + $fpid + "|" + $name + "|zorder=" + [Front]::FgRank)
foreach ($l in $found) { Write-Output $l }
