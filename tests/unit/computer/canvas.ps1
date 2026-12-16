# No activation, no child controls, all test input stays within this window.
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type -WarningAction SilentlyContinue -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @"
using System;
using System.Windows.Forms;
using System.Drawing;
using System.Runtime.InteropServices;
public class TestCanvas : Form {
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
    public static void Run() {
        SetThreadDpiAwarenessContext((IntPtr)(-4));
        Application.Run(new TestCanvas());
    }
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams {
        get { var p=base.CreateParams; p.ExStyle |= 0x08000000; return p; }
    }
    protected override void WndProc(ref Message m) {
        if (m.Msg==33) { m.Result=(IntPtr)3; return; }
        base.WndProc(ref m);
    }
    public TestCanvas() {
        Text="Albireo test canvas";
        ShowInTaskbar=false;
        TopMost=true;
        FormBorderStyle=FormBorderStyle.None;
        StartPosition=FormStartPosition.Manual;
        var p=Cursor.Position;
        var b=Screen.FromPoint(p).Bounds;
        ClientSize=new Size(320,160);
        Location=new Point(Math.Min(Math.Max(b.Left,p.X-100),b.Right-320),Math.Min(Math.Max(b.Top,p.Y-80),b.Bottom-160));
        BackColor=Color.FromArgb(38,38,45);
        Paint += (s,e) => {
            e.Graphics.FillRectangle(Brushes.CornflowerBlue,190,55,100,50);
            e.Graphics.DrawString("Albireo test",SystemFonts.CaptionFont,Brushes.White,20,15);
        };
        MouseClick += (s,e) => Console.WriteLine(e.X>=190 && e.X<290 && e.Y>=55 && e.Y<105 ? "blue":"miss");
        Shown += (s,e) => Console.WriteLine(Handle.ToInt64());
        var timer = new Timer { Interval = 18000 };
        timer.Tick += (s,e) => Close();
        timer.Start();
    }
}
"@
[TestCanvas]::Run()
