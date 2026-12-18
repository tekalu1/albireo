# A private window that owns two popups (like dialogs). Show without activating and never focus another window.
#  - PopupDialog: a WinForms dialog. UIA lists it inside the owner's tree (a Win32 dialog).
#  - A WPF window: its own top-level UIA root in the same process, owned by the main window (like a WinUI popup).
Add-Type -AssemblyName System.Windows.Forms,System.Drawing,PresentationFramework,PresentationCore,WindowsBase
Add-Type -WarningAction SilentlyContinue -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @"
using System;
using System.Windows.Forms;
using System.Drawing;
public class PopupBase : Form {
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    public static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int w,int height,uint flags);
    protected override void WndProc(ref Message m) {
        if (m.Msg==33) { m.Result=(IntPtr)3; return; }
        base.WndProc(ref m);
    }
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams {
        get { var p = base.CreateParams; p.ExStyle |= 0x08000000; return p; }
    }
}
public class PopupMain : PopupBase {
    public PopupMain() {
        Text = "Albireo popup main";
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        Location = new Point(40,60);
        ClientSize = new Size(350,120);
        var button = new Button { Text = "MainButton", Top = 15, Left = 20, Width = 120 };
        Controls.Add(button);
        var timer = new Timer { Interval = 20000 };
        timer.Tick += (s,e) => Close();
        timer.Start();
    }
}
public class PopupDialog : PopupBase {
    public PopupDialog() {
        Text = "Albireo popup dialog";
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        Location = new Point(40,260);
        ClientSize = new Size(300,100);
        var field = new TextBox { AccessibleName = "PopupField", Width = 200, Top = 15, Left = 20 };
        var button = new Button { Text = "PopupOK", Top = 50, Left = 20 };
        button.Click += (s,e) => { Console.WriteLine("result:" + field.Text); };
        Controls.AddRange(new Control[]{field,button});
    }
}
"@
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$main = [PopupMain]::new()
$main.add_Shown({
  [PopupBase]::SetWindowPos($main.Handle,[IntPtr]1,0,0,0,0,0x13) | Out-Null
  $dialog = [PopupDialog]::new()
  $dialog.Owner = $main
  $dialog.Show($main)
  [PopupBase]::SetWindowPos($dialog.Handle,[IntPtr]1,0,0,0,0,0x13) | Out-Null
  $wpf = New-Object System.Windows.Window
  $wpf.Title = 'Albireo wpf popup'
  $wpf.WindowStartupLocation = 'Manual'
  $wpf.Left = 460; $wpf.Top = 60; $wpf.Width = 320; $wpf.Height = 160
  $wpf.ShowActivated = $false
  $wpf.ShowInTaskbar = $false
  $panel = New-Object System.Windows.Controls.StackPanel
  $field = New-Object System.Windows.Controls.TextBox
  [System.Windows.Automation.AutomationProperties]::SetName($field,'WpfField')
  $ok = New-Object System.Windows.Controls.Button
  $ok.Content = 'WpfOK'
  $ok.add_Click({ [Console]::WriteLine('wpf:' + $field.Text) }.GetNewClosure())
  $panel.Children.Add($field) | Out-Null
  $panel.Children.Add($ok) | Out-Null
  $wpf.Content = $panel
  (New-Object System.Windows.Interop.WindowInteropHelper($wpf)).Owner = $main.Handle
  $wpf.Show()
  [PopupBase]::SetWindowPos((New-Object System.Windows.Interop.WindowInteropHelper($wpf)).Handle,[IntPtr]1,0,0,0,0,0x13) | Out-Null
  [Console]::WriteLine($main.Handle.ToInt64())
}.GetNewClosure())
[Windows.Forms.Application]::Run($main)
