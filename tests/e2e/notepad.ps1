# Notepad helper for round 3 of the walkthrough. ASCII-only source (PowerShell 5.1 reads BOM-less UTF-8 as ANSI).
# Output is UTF-8. Never prints document text or window titles; only counts / booleans.
# -Spawn              : start a new Notepad, print STARTED:<pid> and PID:<pid> (no title).
# -NewTab  -ProcId n  : invoke the tab-strip AddButton, print NEWTAB:<1|0>.
# -CloseTab -ProcId n : invoke the visible tab close button, print CLOSED:<1|0>.
# -Check -ProcId n -Needle s : print CHECK:els=|withText=|has=Y/N|len=|titleHas=Y/N
# -Menu  -ProcId n    : print MENU:n=<visible MenuItem count>|hit=<standard Notepad labels present>
param([switch]$Spawn,[switch]$NewTab,[switch]$CloseTab,[switch]$Check,[switch]$Menu,[string]$Needle='',[int]$ProcId=0)
$ErrorActionPreference='SilentlyContinue'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$closePat = -join @([char]0x9589,[char]0x3058)   # "tojiru" prefix of the tab close button name
function Find-Notepad([int]$wanted){
  $ps = Get-Process -Name Notepad -ErrorAction SilentlyContinue
  if(-not $ps){ return $null }
  $withWin = @($ps | Where-Object { $_.MainWindowHandle -ne 0 })
  if($wanted -gt 0){ $hit = $withWin | Where-Object { $_.Id -eq $wanted }; if($hit){ return $hit } }
  return ($withWin | Sort-Object StartTime | Select-Object -Last 1)
}
if($Spawn){
  $pr = Start-Process -FilePath 'C:\Windows\System32\notepad.exe' -PassThru
  Write-Output ("STARTED:" + $pr.Id)
  $p=$null
  for($i=0;$i -lt 40 -and -not $p;$i++){ Start-Sleep -Milliseconds 250; $p = Find-Notepad 0 }
  if($p){ Write-Output ("PID:" + $p.Id) } else { Write-Output "NO_PROCESS" }
  exit
}
$p = Find-Notepad $ProcId
if(-not $p){ Write-Output "NO_PROCESS"; exit }
$root = [System.Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle)
if($NewTab){
  $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  $btn = $null
  foreach($e in $all){ if($e.Current.AutomationId -eq 'AddButton'){ $btn=$e; break } }
  if(-not $btn){ Write-Output "NEWTAB:0"; exit }
  try { $btn.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() } catch {}
  Start-Sleep -Milliseconds 700
  Write-Output "NEWTAB:1"
  exit
}
if($CloseTab){
  $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  $btn = $null
  foreach($e in $all){
    if($e.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $e.Current.IsOffscreen -eq $false -and $e.Current.Name -and ($e.Current.Name -match $closePat -or $e.Current.Name -match 'Close')){ $btn=$e; break }
  }
  if(-not $btn){ Write-Output "CLOSED:0"; exit }
  try { $btn.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() } catch {}
  Start-Sleep -Milliseconds 700
  Write-Output "CLOSED:1"
  exit
}
if($Menu){
  $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  $names = @()
  foreach($e in $all){
    if($e.Current.ControlType -eq [System.Windows.Automation.ControlType]::MenuItem -and $e.Current.IsOffscreen -eq $false -and $e.Current.Name){ $names += $e.Current.Name }
  }
  # Standard Notepad File-menu labels only (user data cannot appear in this whitelist output).
  $l1 = -join @([char]0x65B0,[char]0x898F)                                   # shinki (New)
  $l2 = -join @([char]0x958B,[char]0x304F)                                   # hiraku (Open)
  $l3 = -join @([char]0x4FDD,[char]0x5B58)                                   # hozon (Save)
  $l4 = -join @([char]0x540D,[char]0x524D,[char]0x3092,[char]0x4ED8,[char]0x3051,[char]0x3066,[char]0x4FDD,[char]0x5B58)  # save as
  $l5 = -join @([char]0x5370,[char]0x5237)                                   # insatsu (Print)
  $l6 = -join @([char]0x7D42,[char]0x4E86)                                   # shuryo (Exit)
  $std = @($l1,$l2,$l3,$l4,$l5,$l6)
  $hit = @()
  foreach($s in $std){
    foreach($n in $names){ if($n -match [regex]::Escape($s)){ $hit += $s; break } }
  }
  Write-Output ("MENU:n=" + $names.Count + "|hit=" + (($hit | Select-Object -Unique) -join ','))
  exit
}
if($Check){
  $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::IsTextPatternAvailableProperty, $true)
  $els = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
  $hit=$false; $hitLen=-1; $n=0; $withText=0
  foreach($el in $els){
    if($el.Current.ControlType.ProgrammaticName -notmatch 'Document|Edit'){ continue }
    $n++
    $t=''
    try { $t = $el.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern).DocumentRange.GetText(-1) } catch { $t='' }
    if($t.Length -gt 0){ $withText++ }
    if($Needle -and $t -match [regex]::Escape($Needle)){ $hit=$true; $hitLen=$t.Length }
  }
  $title = $p.MainWindowTitle
  $titleHit = if($Needle -and $title -match [regex]::Escape($Needle)){ 'Y' } else { 'N' }
  Write-Output ("CHECK:els=" + $n + "|withText=" + $withText + "|has=" + $(if($hit){'Y'}else{'N'}) + "|len=" + $hitLen + "|titleHas=" + $titleHit)
  exit
}
Write-Output "NO_MODE"
