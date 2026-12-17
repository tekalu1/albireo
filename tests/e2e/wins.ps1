# Window counter for e2e (ASCII-only source). Prints only handles / classes / counts. Never prints titles.
# -List            : print one line per visible top-level window of Explorer (CabinetWClass) or Notepad: <hwnd>|<class>|<pid>
# -Total           : print TOTAL:<number of visible top-level windows with a title>
# -Close -Hwnds a,b: post WM_CLOSE to those handles only (hwnd decimal)
# -Tabs -Hwnd h    : print TABS:<TabItem count> of the given window
# -Has -Hwnd h -Needle s : print HAS:Y|N (does that window's text contain s; the text itself is never printed)
# -Clear -Hwnd h -Needle s : empty the text control(s) of that window containing s (our own test text only), print CLEARED:n
param([switch]$List,[switch]$Total,[switch]$Close,[switch]$Tabs,[switch]$Has,[switch]$Clear,[string]$Needle='',[string]$Hwnds='',[string]$Hwnd='')
$ErrorActionPreference='SilentlyContinue'
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class WinEnum {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  public static List<string> All() {
    var r = new List<string>();
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h)) return true;
      var sb = new StringBuilder(256); GetClassName(h, sb, 256);
      uint pid; GetWindowThreadProcessId(h, out pid);
      r.Add(h.ToInt64() + "|" + sb.ToString() + "|" + pid + "|" + GetWindowTextLength(h));
      return true;
    }, IntPtr.Zero);
    return r;
  }
}
"@
if($List){
  foreach($line in [WinEnum]::All()){
    $a = $line.Split('|')
    if($a[1] -eq 'CabinetWClass' -or $a[1] -eq 'Notepad'){ Write-Output ($a[0] + '|' + $a[1] + '|' + $a[2]) }
  }
  exit
}
if($Total){
  $n = 0
  foreach($line in [WinEnum]::All()){ $a = $line.Split('|'); if([int]$a[3] -gt 0){ $n++ } }
  Write-Output ("TOTAL:" + $n)
  exit
}
if($Close){
  $c = 0
  foreach($h in $Hwnds.Split(',')){ if($h){ if([WinEnum]::PostMessage([IntPtr][int64]$h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)){ $c++ } } }
  Write-Output ("CLOSED:" + $c)
  exit
}
if($Tabs){
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  $root = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr][int64]$Hwnd)
  $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::TabItem)
  $n = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond).Count
  Write-Output ("TABS:" + $n)
  exit
}
if($Has -or $Clear){
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  $root = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr][int64]$Hwnd)
  $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::IsTextPatternAvailableProperty, $true)
  $els = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
  $hit = $false; $cleared = 0
  foreach($el in $els){
    $t = ''
    try { $t = $el.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern).DocumentRange.GetText(-1) } catch {}
    if($Needle -and $t -match [regex]::Escape($Needle)){
      $hit = $true
      if($Clear){ try { $el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue(''); $cleared++ } catch {} }
    }
  }
  if($Clear){ Write-Output ("CLEARED:" + $cleared) } else { Write-Output ("HAS:" + $(if($hit){'Y'}else{'N'})) }
  exit
}
Write-Output 'NO_MODE'
