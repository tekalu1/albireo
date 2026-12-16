# Based on Pleiad desktop/chrome-os/win32-uia.ps1. Keep element references in this process.
using namespace System.Windows.Automation
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase,UIAutomationClientsideProviders
# On some .NET builds the first LoadDefaultProxies throws and leaves legacy controls as Panes.
$proxies = [UIAutomationClientsideProviders.UIAutomationClientSideProviders]::ClientSideProviderDescriptionTable
try { [ClientSettings]::RegisterClientSideProviders($proxies) }
catch [NullReferenceException] { [ClientSettings]::RegisterClientSideProviders($proxies) }
# Standard multiline Edit exposes only TextPattern (read-only). Address its UIA handle directly.
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Memo {
  [DllImport("user32.dll")] static extern bool IsChild(IntPtr root, IntPtr child);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int index);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(
    IntPtr h, uint msg, IntPtr wp, string text, uint flags, uint ms, out IntPtr result);
  // The legacy Button Invoke proxy can activate the form. Deliver BN_CLICKED to its own parent.
  [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr h);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(
    IntPtr h, uint msg, IntPtr wp, IntPtr lp, uint flags, uint ms, out IntPtr result);
  public static bool Click(IntPtr root, IntPtr button) {
    IntPtr result, parent = GetParent(button);
    if (parent == IntPtr.Zero || !IsChild(root,button)) return false;
    return SendMessageTimeout(parent,0x111,(IntPtr)(GetDlgCtrlID(button)&65535),button,2,800,out result)!=IntPtr.Zero;
  }
  public static bool Writable(IntPtr root, IntPtr edit) {
    return IsChild(root, edit) && (GetWindowLong(edit,-16) & 0x820) == 0;
  }
  public static bool Write(IntPtr root, IntPtr edit, string text) {
    IntPtr result;
    return Writable(root, edit) && SendMessageTimeout(edit,12,IntPtr.Zero,text,2,800,out result)!=IntPtr.Zero && result!=IntPtr.Zero;
  }
}
"@
$cache = [CacheRequest]::new()
foreach ($p in 'Name','ControlType','BoundingRectangle','IsOffscreen','IsEnabled','IsPassword','AutomationId','IsInvokePatternAvailable','IsTogglePatternAvailable','IsSelectionItemPatternAvailable','IsExpandCollapsePatternAvailable','IsValuePatternAvailable') {
  $key = $p + 'Property'
  $cache.Add([AutomationElement]::$key)
}
$cache.Add([ValuePattern]::IsReadOnlyProperty)
$items = @{}
function inventory($root) {
  $active = $cache.Activate()
  try {
    $all = $root.FindAll([TreeScope]::Descendants, [Condition]::TrueCondition)
  } finally { $active.Dispose() }
  foreach ($e in $all) {
    $c = $e.Cached
    if (!$c.IsEnabled -or $c.IsOffscreen -or $c.IsPassword) { continue }
    $b = $c.BoundingRectangle
    if ($b.IsEmpty -or $b.Width -lt 1 -or $b.Height -lt 1) { continue }
    $role = $c.ControlType.ProgrammaticName.Substring(12)
    if ($role -eq 'TitleBar') { $caption = $b; continue }
    if ($caption -and $caption.IntersectsWith($b)) { continue }
    if ($c.AutomationId -match '^(Minimize|Maximize|Close|Restore|SystemMenu|TitleBar)$') { continue }
    $pattern = $null
    foreach ($p in 'Toggle','Invoke','SelectionItem','ExpandCollapse') {
      $key = 'Is' + $p + 'PatternAvailableProperty'
      if ($e.GetCachedPropertyValue([AutomationElement]::$key)) { $pattern = $p; break }
    }
    $fill = $e.GetCachedPropertyValue([AutomationElement]::IsValuePatternAvailableProperty) -and !$e.GetCachedPropertyValue([ValuePattern]::IsReadOnlyProperty)
    $edit = $null
    if (!$fill -and $role -in 'Document','Edit' -and $e.Current.ClassName -match '^(WindowsForms\d+\.)?(RichEdit\w*|Edit)(\.|$)') {
      $edit = [IntPtr]$e.Current.NativeWindowHandle
      $fill = [Memo]::Writable([IntPtr]([long]$q.hwnd),$edit)
    }
    if (!$pattern -and !$fill) { continue }
    $name = $c.Name
    if (!$name -and !$fill) { continue }
    $n = $items.Count + 1
    $items[$n] = @{ element=$e; name=$name; pattern=$pattern; fill=$fill; edit=$edit }
    @{ n=$n; name=$name; role=$role; actionable=[bool]$pattern; fillable=$fill
       rect=@{x=[int]$b.X;y=[int]$b.Y;w=[int]$b.Width;h=[int]$b.Height} }
    if ($n -ge 512) { break }
  }
}
while ($null -ne ($line = [Console]::ReadLine())) {
  try {
    $q = $line | ConvertFrom-Json
    $root = [AutomationElement]::FromHandle([IntPtr]([long]$q.hwnd))
    if (!$root -or $root.Current.ProcessId -ne $q.pid) { throw 'window' }
    if ($q.op -eq 'list') {
      $window = $q.hwnd
      $items.Clear()
      $list = @(inventory $root)
      $reply = @{ok=$true; list=$list}
    } else {
      $it = $items[[int]$q.n]
      if ($window -ne $q.hwnd -or !$it) { throw 'stale' }
      $e = $it.element
      $c = $e.Current
      if (!$c.IsEnabled -or $c.IsOffscreen -or $c.IsPassword -or $c.Name -cne $it.name) { throw 'stale' }
      if ($q.op -eq 'fill' -and $it.fill) {
        if ($it.edit) {
          if ([IntPtr]$c.NativeWindowHandle -ne $it.edit -or ![Memo]::Write([IntPtr]([long]$q.hwnd),$it.edit,[string]$q.text)) { throw 'edit' }
        } else { $e.GetCurrentPattern([ValuePattern]::Pattern).SetValue([string]$q.text) }
      } elseif ($q.op -eq 'click') {
        switch ($it.pattern) {
          'Invoke' {
            if ($c.NativeWindowHandle -and $c.ClassName -match '^(WindowsForms\d+\.)?Button(\.|$)' -and $c.ControlType -eq [ControlType]::Button) {
              if (![Memo]::Click([IntPtr]([long]$q.hwnd),[IntPtr]$c.NativeWindowHandle)) { throw 'button' }
            } else { $e.GetCurrentPattern([InvokePattern]::Pattern).Invoke() }
          }
          'Toggle' { $e.GetCurrentPattern([TogglePattern]::Pattern).Toggle() }
          'SelectionItem' { $e.GetCurrentPattern([SelectionItemPattern]::Pattern).Select() }
          'ExpandCollapse' {
            $p = $e.GetCurrentPattern([ExpandCollapsePattern]::Pattern)
            if ($p.Current.ExpandCollapseState -eq 'Expanded') { $p.Collapse() } else { $p.Expand() }
          }
          default { throw 'pattern' }
        }
      } else { throw 'unsupported' }
      $reply = @{ok=$true}
    }
  } catch { $reply = @{ok=$false} }
  [Console]::WriteLine(($reply | ConvertTo-Json -Depth 5 -Compress))
}
