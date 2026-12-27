using System;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

static class Program {
    public static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    public static readonly string Lib = Path.Combine(Root, "data", "webview2");
    public static bool Test;
    [STAThread]
    static int Main(string[] args) {
        Test = Array.IndexOf(args,"--test") >= 0;
        AppDomain.CurrentDomain.AssemblyResolve += (sender,e) => {
            string name = new AssemblyName(e.Name).Name;
            if (name != "Microsoft.Web.WebView2.Core" && name != "Microsoft.Web.WebView2.WinForms") return null;
            return Assembly.LoadFrom(Path.Combine(Lib,name+".dll"));
        };
        try {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Run();
            return Environment.ExitCode;
        } catch(Exception e) {
            Error(e);
            return 1;
        }
    }
    static void Run() { Application.Run(new GameWindow()); }
    public static void Error(Exception e) {
        Environment.ExitCode = 1;
        if(Test) Console.Error.WriteLine(e);
        else MessageBox.Show("ゲームを開けませんでした。\n"+e.Message+
            "\n\n同じフォルダの index.html、assets、data と Microsoft Edge WebView2 Runtime を確認してください。",
            "山河道場",MessageBoxButtons.OK,MessageBoxIcon.Error);
    }
}

sealed class GameWindow : Form {
    readonly WebView2 view = new WebView2();
    readonly string page = new Uri(Path.Combine(Program.Root,"index.html")).AbsoluteUri;
    FormWindowState previousState;
    Rectangle previousBounds;
    public GameWindow() {
        Text = "山河道場 相撲バトル";
        StartPosition = FormStartPosition.CenterScreen;
        var area = Screen.PrimaryScreen.WorkingArea;
        ClientSize = new Size(Math.Min(1140,area.Width-64),Math.Min(940,area.Height-80));
        MinimumSize = new Size(480,360);
        if(Program.Test){ ShowInTaskbar=false; Opacity=0; }
        view.Dock = DockStyle.Fill;
        Controls.Add(view);
    }
    protected override async void OnShown(EventArgs args) {
        base.OnShown(args);
        try {
            foreach(string file in new[]{"index.html","data/ai-engine.js","data/ai-data.js","assets/dojo.png","assets/dohyo.png"})
                if(!File.Exists(Path.Combine(Program.Root,file))) throw new FileNotFoundException(file+" が見つかりません。");
            CoreWebView2Environment.SetLoaderDllFolderPath(Program.Lib);
            var folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"SangaKeiko","WebView2");
            var env = await CoreWebView2Environment.CreateAsync(null,folder);
            if(IsDisposed) return;
            await view.EnsureCoreWebView2Async(env);
            if(IsDisposed) return;
            var core = view.CoreWebView2;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.NewWindowRequested += (s,e) => e.Handled = true;
            core.NavigationStarting += (s,e) => e.Cancel = !String.Equals(e.Uri,page,StringComparison.OrdinalIgnoreCase);
            core.ContainsFullScreenElementChanged += (s,e) => FullScreen(core.ContainsFullScreenElement);
            core.NavigationCompleted += Loaded;
            core.Navigate(page);
            view.Focus();
        } catch(Exception ex) { Fail(ex); }
    }
    void FullScreen(bool enabled) {
        if(enabled) {
            previousState = WindowState;
            previousBounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            Rectangle screen = Screen.FromControl(this).Bounds;
            WindowState = FormWindowState.Normal;
            FormBorderStyle = FormBorderStyle.None;
            Bounds = screen;
        } else {
            FormBorderStyle = FormBorderStyle.Sizable;
            Bounds = previousBounds;
            WindowState = previousState;
        }
    }
    void Fail(Exception ex) {
        if(IsDisposed) return;
        Program.Error(ex);
        Close();
    }
    async void Loaded(object sender, CoreWebView2NavigationCompletedEventArgs args) {
        if(!args.IsSuccess){ Fail(new Exception(args.WebErrorStatus.ToString())); return; }
        if(!Program.Test) return;
        try {
            string result = await view.ExecuteScriptAsync(@"(() => {
                if(!window.keikoAI || !memory.trained || document.querySelectorAll('.radar').length!==2) return 'data';
                if(!document.getElementById('ringPlayer').naturalWidth || !document.getElementById('ringEnemy').naturalWidth) return 'sprites';
                document.querySelector('.techBtn').click();
                if(!gameActive || autoEnabled || !left.count || !right.count) return 'manual';
                autoBtn.click(); autoBtn.click();
                return gameActive && autoEnabled && left.count && right.count ? 'ok' : 'watch';
            })()");
            if(result!="\"ok\"") throw new Exception("WebView test: "+result);
            Console.WriteLine("PASS: HTML, AI, sprites, charts, manual play and spectator mode");
            Close();
        } catch(Exception e) { Fail(e); }
    }
}
