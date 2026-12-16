# A private memo window. Show without activating and never focus another window.
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type -WarningAction SilentlyContinue -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @"
using System;
using System.Windows.Forms;
using System.Drawing;
public class TestMemo : Form {
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams {
        get { var p = base.CreateParams; p.ExStyle |= 0x08000000; return p; }
    }
    public TestMemo() {
        Text = "Albireo test memo";
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        Location = new Point(40,60);
        ClientSize = new Size(350,160);
        var input = new TextBox { Multiline=true, AccessibleName="Memo", Width=300, Height=70, Top=15, Left=20 };
        var button = new Button { Text="Check", Top=95, Left=20 };
        var disabled = new Button { Text="Disabled", Enabled=false, Top=95, Left=120 };
        var secret = new TextBox { PasswordChar='*', AccessibleName="Password", Top=125, Left=120 };
        Controls.AddRange(new Control[]{input,button,disabled,secret});
        button.Click += (s,e) => { Console.WriteLine("result:" + input.Text); };
        Shown += (s,e) => { Console.WriteLine(Handle.ToInt64()); };
        var timer = new Timer { Interval = 20000 };
        timer.Tick += (s,e) => Close();
        timer.Start();
    }
}
"@
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
[Windows.Forms.Application]::Run([TestMemo]::new())
