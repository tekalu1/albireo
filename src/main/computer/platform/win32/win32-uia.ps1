# Based on Pleiad desktop/chrome-os/win32-uia.ps1. Keep element references in this process.
using namespace System.Windows.Automation
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase,UIAutomationClientsideProviders
# On some .NET builds the first LoadDefaultProxies throws and leaves legacy controls as Panes.
$proxies = [UIAutomationClientsideProviders.UIAutomationClientSideProviders]::ClientSideProviderDescriptionTable
try { [ClientSettings]::RegisterClientSideProviders($proxies) }
catch [NullReferenceException] { [ClientSettings]::RegisterClientSideProviders($proxies) }
# Standard multiline Edit exposes only TextPattern (read-only). Address its UIA handle directly.
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class Memo {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool IsChild(IntPtr root, IntPtr child);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int index);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(
    IntPtr h, uint msg, IntPtr wp, string text, uint flags, uint ms, out IntPtr result);
  // The legacy Button Invoke proxy can activate the form. Deliver BN_CLICKED to its own parent.
  [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  public static bool OwnedBy(IntPtr popup, IntPtr root) {
    return popup!=IntPtr.Zero && GetWindow(popup,4)==root; // GW_OWNER
  }
  // A popup or dialog is owned by the window, or by another popup the window owns (a dialog opened from a dialog).
  public static bool OwnedByChain(IntPtr popup, IntPtr root) {
    var seen = new System.Collections.Generic.HashSet<IntPtr>();
    for (var h = popup; h!=IntPtr.Zero && seen.Add(h); h = GetWindow(h,4)) {
      if (GetWindow(h,4)==root) return true;
    }
    return false;
  }
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  // The top-level window that holds a control: the window itself, or a popup it owns. Zero for any other window.
  public static IntPtr RootOf(IntPtr root, IntPtr control) {
    var top = GetAncestor(control,2); // GA_ROOT
    return top==root || OwnedByChain(top,root) ? top : IntPtr.Zero;
  }
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(
    IntPtr h, uint msg, IntPtr wp, IntPtr lp, uint flags, uint ms, out IntPtr result);
  public static bool Click(IntPtr root, IntPtr button) {
    IntPtr result, parent = GetParent(button);
    if (parent == IntPtr.Zero || !IsChild(root,button)) return false;
    return SendMessageTimeout(parent,0x111,(IntPtr)(GetDlgCtrlID(button)&65535),button,2,800,out result)!=IntPtr.Zero;
  }
  // The Win32 menu UIA provider calls SetFocus and sends Enter. Use the UIA
  // access key to address the window's own menu instead (WM_SYSCOMMAND / SC_KEYMENU).
  [DllImport("user32.dll")] static extern IntPtr GetMenu(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetSubMenu(IntPtr menu, int index);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern bool PostMessage(
    IntPtr h, uint msg, IntPtr wp, IntPtr lp);
  public static bool OpenMenu(IntPtr root, int index, char key) {
    return GetSubMenu(GetMenu(root),index)!=IntPtr.Zero &&
      PostMessage(root,0x112,(IntPtr)0xf100,(IntPtr)(int)key);
  }
  [DllImport("user32.dll")] static extern int GetMenuItemCount(IntPtr menu);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetMenuString(
    IntPtr menu, int position, StringBuilder label, int length, uint flags);
  public static string[] Labels(IntPtr root, int index) {
    var menu = GetSubMenu(GetMenu(root),index);
    var labels = new System.Collections.Generic.List<string>();
    int count = Math.Min(40,GetMenuItemCount(menu));
    for (int i=0; i<count; i++) {
      var label = new StringBuilder(256);
      if (GetMenuString(menu,i,label,label.Capacity,0x400)>0) labels.Add(label.ToString());
    }
    return labels.ToArray();
  }
  public static bool Writable(IntPtr root, IntPtr edit) {
    return IsChild(root, edit) && (GetWindowLong(edit,-16) & 0x820) == 0;
  }
  public static bool Empty(IntPtr edit) {
    IntPtr length;
    return SendMessageTimeout(edit,14,IntPtr.Zero,IntPtr.Zero,2,100,out length)!=IntPtr.Zero && length==IntPtr.Zero;
  }
  public static bool Write(IntPtr root, IntPtr edit, string text) {
    IntPtr result;
    return Writable(root, edit) && SendMessageTimeout(edit,12,IntPtr.Zero,text,2,800,out result)!=IntPtr.Zero && result!=IntPtr.Zero;
  }
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(
    IntPtr h, uint msg, IntPtr wp, StringBuilder text, uint flags, uint ms, out IntPtr result);
  public static string Read(IntPtr root, IntPtr edit) {
    IntPtr length, count;
    if (!Writable(root,edit) || SendMessageTimeout(edit,14,IntPtr.Zero,IntPtr.Zero,2,800,out length)==IntPtr.Zero
      || length.ToInt64()<0 || length.ToInt64()>16777216) throw new InvalidOperationException();
    var value = new StringBuilder(length.ToInt32()+2);
    if (SendMessageTimeout(edit,13,(IntPtr)value.Capacity,value,2,800,out count)==IntPtr.Zero
      || count.ToInt64()!=value.Length || value.Length>=value.Capacity-1) throw new InvalidOperationException();
    return value.ToString();
  }
  public static bool Append(IntPtr root, IntPtr edit, string text) {
    // EM_SETSEL / EM_REPLACESEL, never replace an existing selection or activate the window.
    IntPtr result, end=(IntPtr)Int32.MaxValue;
    return Writable(root,edit) && SendMessageTimeout(edit,0xb1,end,end,2,800,out result)!=IntPtr.Zero
      && Writable(root,edit) && SendMessageTimeout(edit,0xc2,(IntPtr)1,text,2,800,out result)!=IntPtr.Zero;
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
function checkForeground {
  if ($q.expectedForeground -and [Memo]::GetForegroundWindow().ToInt64() -ne $q.expectedForeground) { throw 'background' }
}
function inventory($root,$popupHwnd) {
  if ($items.Count -ge 512) { return }
  $active = $cache.Activate()
  try {
    $all = $root.FindAll([TreeScope]::Descendants, [Condition]::TrueCondition)
  } finally { $active.Dispose() }
  foreach ($e in $all) {
    $c = $e.Cached
    if (!$c.IsEnabled -or $c.IsOffscreen -or $c.IsPassword) { continue }
    $b = $c.BoundingRectangle
    if ($b.IsEmpty -or $b.Width -lt 1 -or $b.Height -lt 1) { continue }
    # Explorer can return untyped descendants. One missing provider must
    # not discard the controls of the entire window.
    if (!$c.ControlType -or !$c.ControlType.ProgrammaticName) { continue }
    $role = $c.ControlType.ProgrammaticName.Substring(12)
    # Remember the selected tabs during inventory, without walking the whole tree on each action.
    if ($role -eq 'TabItem') {
      $selection = $null
      if ($e.TryGetCurrentPattern([SelectionItemPattern]::Pattern,[ref]$selection) -and $selection.Current.IsSelected) {
        $selected.Add($selection)
      }
    }
    if ($role -eq 'TitleBar') { $caption = $b; continue }
    # A standard menu bar shares an edge with the caption. Rect.IntersectsWith
    # treats even that zero-height intersection as part of the title bar.
    if ($caption -and $caption.IntersectsWith($b) -and $b.Top -lt $caption.Bottom) { continue }
    if ($c.AutomationId -match '^(Minimize|Maximize|Close|Restore|SystemMenu|TitleBar)$') { continue }
    $pattern = $null
    foreach ($p in 'Toggle','Invoke','SelectionItem','ExpandCollapse') {
      $key = 'Is' + $p + 'PatternAvailableProperty'
      if ($e.GetCachedPropertyValue([AutomationElement]::$key)) { $pattern = $p; break }
    }
    try {
      if ($role -eq 'MenuItem' -and $c.AutomationId -match '^Item \d+$') {
        if ($pattern -ne 'ExpandCollapse' -or $e.Current.AccessKey -notmatch '^Alt\+[A-Z0-9]$') { continue }
        $pattern = 'NativeMenu'
      } elseif ($role -eq 'MenuItem' -and $pattern -in 'Invoke','ExpandCollapse') {
        # WinUI offers both Invoke and ExpandCollapse. Only the menu bar opens a
        # list here. Invoking a command inside it would perform a different action.
        $parent = [TreeWalker]::ControlViewWalker.GetParent($e)
        if ($e.Current.ClassName -like '*MenuBarItem' -or ($parent -and $parent.Current.ControlType -eq [ControlType]::MenuBar)) {
          $pattern = 'MenuBarItem'
        }
      }
      $fill = $e.GetCachedPropertyValue([AutomationElement]::IsValuePatternAvailableProperty) -and !$e.GetCachedPropertyValue([ValuePattern]::IsReadOnlyProperty)
      $edit = $null
      $editRoot = $null
      if ($role -in 'Document','Edit' -and $e.Current.NativeWindowHandle -and $e.Current.ClassName -match '^(WindowsForms\d+\.)?(RichEdit\w*|Edit)(\.|$)') {
        $edit = [IntPtr]$e.Current.NativeWindowHandle
        $editRoot = [Memo]::RootOf([IntPtr]([long]$q.hwnd),$edit)
        $fill = $editRoot -ne [IntPtr]::Zero -and [Memo]::Writable($editRoot,$edit)
      }
      if (!$pattern -and !$fill) { continue }
      $name = $c.Name
      if (!$name -and !$fill) { continue }
      $n = $items.Count + 1
      $entry = @{ n=$n; name=$name; role=$role; actionable=[bool]$pattern; fillable=$fill
         rect=@{x=[int]$b.X;y=[int]$b.Y;w=[int]$b.Width;h=[int]$b.Height} }
      if ($popupHwnd) { $entry.popup = $popupHwnd.ToInt64() }
      if ($edit -and $fill) { $entry.empty = [Memo]::Empty($edit) }
      if ($pattern -in 'NativeMenu','MenuBarItem' -and $e.GetCachedPropertyValue([AutomationElement]::IsExpandCollapsePatternAvailableProperty)) {
        $entry.expanded = $e.GetCurrentPattern([ExpandCollapsePattern]::Pattern).Current.ExpandCollapseState -eq 'Expanded'
      }
    } catch [ElementNotAvailableException] { continue }
      catch [InvalidOperationException] { continue }
    $items[$n] = @{ element=$e; name=$name; pattern=$pattern; fill=$fill; edit=$edit; document=($role -eq 'Document'); root=$editRoot }
    $entry
    if ($n -ge 512) { break }
  }
}
# Popups and dialogs the window owns (a WinUI ContentDialog or flyout is its own top-level HWND in the same
# process, so it is not under the window's UIA subtree). Returns @(element, hwnd) pairs.
function ownedPopups($rootHwnd) {
  $sameProcess = [PropertyCondition]::new([AutomationElement]::ProcessIdProperty,[int]$q.pid)
  foreach ($win in [AutomationElement]::RootElement.FindAll([TreeScope]::Children,$sameProcess)) {
    try {
      $h = [IntPtr]$win.Current.NativeWindowHandle
      if ($h -eq [IntPtr]::Zero -or $h -eq $rootHwnd -or $win.Current.IsOffscreen) { continue }
      if ([Memo]::OwnedByChain($h,$rootHwnd)) { ,@($win,$h) }
    } catch [ElementNotAvailableException] { continue }
  }
}
$menuType = [PropertyCondition]::new([AutomationElement]::ControlTypeProperty,[ControlType]::Menu)
$menuItemType = [PropertyCondition]::new([AutomationElement]::ControlTypeProperty,[ControlType]::MenuItem)
function menuLabels($container) {
  foreach ($menu in $container.FindAll([TreeScope]::Subtree,$menuType)) {
    if ($menu.Current.IsOffscreen) { continue }
    $labels = foreach ($entry in $menu.FindAll([TreeScope]::Descendants,$menuItemType)) {
      $info = $entry.Current
      if (!$info.IsOffscreen -and $info.Name) { $info.Name }
    }
    if ($labels) { return $labels }
  }
}
function openMenuBarItem($root,$item) {
  $expand = $null
  if ($item.TryGetCurrentPattern([ExpandCollapsePattern]::Pattern,[ref]$expand)) {
    if ($expand.Current.ExpandCollapseState -ne 'Expanded') { $expand.Expand() }
  } else {
    $item.GetCurrentPattern([InvokePattern]::Pattern).Invoke()
  }
  $sameProcess = [PropertyCondition]::new([AutomationElement]::ProcessIdProperty,[int]$q.pid)
  for ($i=0; $i -lt 15; $i++) {
    if ($i) { Start-Sleep -Milliseconds 40 }
    try {
      if ($expand -and $expand.Current.ExpandCollapseState -ne 'Expanded') { continue }
      # Notepad exposes MenuFlyout in the same UIA tree, even with a separate HWND.
      $names = menuLabels $root
      if ($names) { return $names }
      if ($i % 3 -ne 2) { continue }
      foreach ($win in [AutomationElement]::RootElement.FindAll([TreeScope]::Children,$sameProcess)) {
        if (![Memo]::OwnedBy([IntPtr]$win.Current.NativeWindowHandle,[IntPtr]([long]$q.hwnd))) { continue }
        $names = menuLabels $win
        if ($names) { return $names }
      }
    } catch [ElementNotAvailableException] {}
  }
}
while ($null -ne ($line = [Console]::ReadLine())) {
  try {
    $q = $line | ConvertFrom-Json
    $root = [AutomationElement]::FromHandle([IntPtr]([long]$q.hwnd))
    if (!$root -or $root.Current.ProcessId -ne $q.pid) { throw 'window' }
    if ($q.op -eq 'list') {
      $selected = [Collections.Generic.List[object]]::new()
      $window = $q.hwnd
      $items.Clear()
      $rootHwnd = [IntPtr]([long]$q.hwnd)
      # Popups first: while a dialog is open, its controls are what the caller needs.
      $list = @()
      try {
        foreach ($popup in @(ownedPopups $rootHwnd)) { $list += @(inventory $popup[0] $popup[1]) }
      } catch {}
      $list += @(inventory $root)
      $reply = @{ok=$true; list=$list}
    } else {
      $it = $items[[int]$q.n]
      if ($window -ne $q.hwnd -or !$it) { throw 'stale' }
      foreach ($tab in $selected) {
        if (!$tab.Current.IsSelected) { throw 'stale' }
      }
      $e = $it.element
      $c = $e.Current
      if (!$c.IsEnabled -or $c.IsOffscreen -or $c.IsPassword -or $c.Name -cne $it.name) { throw 'stale' }
      $reply = @{ok=$true}
      if ($q.op -eq 'fill' -and $it.fill) {
        $hwnd = $it.root
        $append = $q.mode -in 'append','newLine' -or (!$q.mode -and $it.document)
        $before = ''
        if ($it.edit) {
          if ([IntPtr]$c.NativeWindowHandle -ne $it.edit) { throw 'edit' }
          if ($append) { $before = [Memo]::Read($hwnd,$it.edit) }
        } else {
          $value = $e.GetCurrentPattern([ValuePattern]::Pattern)
          if ($append) { $before = $value.Current.Value }
        }
        $text = [string]$q.text
        if ($text.Contains([char]0)) { throw 'nul' }
        if ($q.mode -eq 'newLine' -and $before.Length -and $before -notmatch '[\r\n]\z' -and $text -notmatch '^[\r\n]') {
          $text = [Environment]::NewLine + $text
        }
        $expected = $before + $text
        checkForeground
        $sent = $true
        if ($it.edit) {
          $text = $text -replace '\r\n?|\n',[Environment]::NewLine
          if ($append) { $sent = [Memo]::Append($hwnd,$it.edit,$text) }
          else { $sent = [Memo]::Write($hwnd,$it.edit,$text) }
        } else {
          if ($append -and $value.Current.Value -cne $before) { throw 'stale' }
          $value.SetValue($expected)
        }
        # Compare locally. Never send the previous document or selection to a model.
        $reply.matched = $false
        $reply.appended = $append -and $before.Length -gt 0
        for ($i=0; $sent -and $i -lt 6; $i++) {
          if ($i) { Start-Sleep -Milliseconds 40 }
          try {
            if ($it.edit) { $actual = [Memo]::Read($hwnd,$it.edit) } else { $actual = $value.Current.Value }
            if ([string]::Equals(($actual -replace '\r\n?|\n',"`n"),($expected -replace '\r\n?|\n',"`n"))) {
              $reply.matched = $true
              break
            }
          } catch {}
        }
      } elseif ($q.op -eq 'click') {
        checkForeground
        switch ($it.pattern) {
          'MenuBarItem' {
            $reply.menu = @(openMenuBarItem $root $e)
          }
          'NativeMenu' {
            if ($c.AutomationId -notmatch '^Item (\d+)$') { throw 'menu' }
            $index = [int]$Matches[1] - 1
            if ($c.AccessKey -notmatch '^Alt\+([A-Z0-9])$') { throw 'menu' }
            $key = [char]$Matches[1]
            $p = $e.GetCurrentPattern([ExpandCollapsePattern]::Pattern)
            if ($p.Current.ExpandCollapseState -ne 'Expanded') {
              if (![Memo]::OpenMenu([IntPtr]([long]$q.hwnd),$index,$key)) { throw 'menu' }
              for ($i=0; $i -lt 20 -and $p.Current.ExpandCollapseState -ne 'Expanded'; $i++) { Start-Sleep -Milliseconds 20 }
              if ($p.Current.ExpandCollapseState -ne 'Expanded') { throw 'menu' }
            }
            $reply.menu = [Memo]::Labels([IntPtr]([long]$q.hwnd),$index)
          }
          'Invoke' {
            if ($c.NativeWindowHandle -and $c.ClassName -match '^(WindowsForms\d+\.)?Button(\.|$)' -and $c.ControlType -eq [ControlType]::Button) {
              # A button in a dialog the window owns belongs to that dialog, not to the window.
              $buttonRoot = [Memo]::RootOf([IntPtr]([long]$q.hwnd),[IntPtr]$c.NativeWindowHandle)
              if ($buttonRoot -eq [IntPtr]::Zero -or ![Memo]::Click($buttonRoot,[IntPtr]$c.NativeWindowHandle)) { throw 'button' }
              $reply.delivered = $true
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
    }
  } catch [ElementNotAvailableException] { $reply = @{ok=$false; stale=$true} }
    catch { $reply = @{ok=$false; background=($_.Exception.Message -eq 'background'); stale=($_.Exception.Message -in 'stale','window')} }
  [Console]::WriteLine(($reply | ConvertTo-Json -Depth 5 -Compress))
}
