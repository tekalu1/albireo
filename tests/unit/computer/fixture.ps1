# A private memo window. Show without activating and never focus another window.
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type -WarningAction SilentlyContinue -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @"
using System;
using System.Windows.Forms;
using System.Drawing;
public class TestMemo : Form {
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int w,int height,uint flags);
    protected override void WndProc(ref Message m) {
        if (m.Msg==33) { m.Result=(IntPtr)3; return; }
        base.WndProc(ref m);
    }
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams {
        get { var p = base.CreateParams; p.ExStyle |= 0x08000000; return p; }
    }
    public TestMemo() {
        Text = "Albireo test memo";
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        Location = new Point(40,60);
        ClientSize = new Size(350,210);
        Menu = new MainMenu(new MenuItem[]{new MenuItem("&Help",new MenuItem[]{new MenuItem("About")})});
        var input = new TextBox { Multiline=true, AccessibleName="Memo", Width=300, Height=70, Top=15, Left=20 };
        var button = new Button { Text="Check", Top=95, Left=20 };
        var disabled = new Button { Text="Disabled", Enabled=false, Top=95, Left=120 };
        var secret = new TextBox { PasswordChar='*', AccessibleName="Password", Top=125, Left=120 };
        var title = new TextBox { AccessibleName="Subject", Width=300, Top=160, Left=20 };
        Controls.AddRange(new Control[]{input,button,disabled,secret,title});
        button.Click += (s,e) => { Console.WriteLine("result:" + title.Text + "|" + input.Text); };
        Shown += (s,e) => { SetWindowPos(Handle,(IntPtr)1,0,0,0,0,0x13); Console.WriteLine(Handle.ToInt64()); };
        var timer = new Timer { Interval = 20000 };
        timer.Tick += (s,e) => Close();
        timer.Start();
    }
}
"@
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
[Windows.Forms.Application]::Run([TestMemo]::new())
