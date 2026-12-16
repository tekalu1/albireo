# Small WinForms target for the e2e desktop flow (keep this file ASCII only: PowerShell 5.1 reads BOM-less UTF-8 as cp932).
# No focus steal (ShowWithoutActivation + NoActivate), nearly transparent (UIA drops offscreen elements), no taskbar entry.
# Button click writes CLICKED to <StateFile>; the text box content goes to <StateFile>.text as TEXT=...
param([Parameter(Mandatory = $true)][string]$StateFile)
$ErrorActionPreference = 'Stop'
trap { Set-Content -Path ($StateFile + '.err') -Value ($_ | Out-String) -Encoding UTF8; exit 1 }
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @"
using System.Windows.Forms;
public class QuietForm : Form {
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override CreateParams CreateParams { get { var p = base.CreateParams; p.ExStyle |= 0x08000000; return p; } }
}
"@ -ReferencedAssemblies System.Windows.Forms
$form = New-Object QuietForm
$form.Text = 'AlbireoE2ETarget'
$form.Size = New-Object System.Drawing.Size(360, 200)
$form.StartPosition = 'Manual'
$form.Location = New-Object System.Drawing.Point(24, 24)
$form.Opacity = 0.02
$form.ShowInTaskbar = $false
$btn = New-Object System.Windows.Forms.Button
$btn.Text = 'Press me'
$btn.Name = 'pressMe'
$btn.AccessibleName = 'Press me'
$btn.Location = New-Object System.Drawing.Point(20, 20)
$btn.Size = New-Object System.Drawing.Size(120, 40)
$txt = New-Object System.Windows.Forms.TextBox
$txt.Name = 'inputBox'
$txt.AccessibleName = 'Input box'
$txt.Location = New-Object System.Drawing.Point(20, 80)
$txt.Size = New-Object System.Drawing.Size(300, 28)
$btn.Add_Click({ Set-Content -Path $StateFile -Value 'CLICKED' -Encoding ASCII })
$txt.Add_TextChanged({ Set-Content -Path ($StateFile + '.text') -Value ('TEXT=' + $txt.Text) -Encoding ASCII })
$form.Controls.Add($btn)
$form.Controls.Add($txt)
Set-Content -Path ($StateFile + '.ready') -Value 'READY' -Encoding ASCII
[void]$form.ShowDialog()
