using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using System.Reflection;

[assembly:AssemblyTitle("Code2Api DSH")]
[assembly:AssemblyProduct("Code2Api DSH")]

internal sealed class Workbench : Form
{
    private readonly Label status = new Label();
    private readonly Button open = new Button();
    private readonly Process server = new Process();
    private readonly System.Windows.Forms.Timer deadline = new System.Windows.Forms.Timer();
    private string entry;
    private bool started, stopping;

    [STAThread]
    private static void Main()
    {
        bool first;
        using (var mutex = new Mutex(true, @"Local\Code2ApiDSH.Workbench", out first))
        {
            if (!first)
            {
                MessageBox.Show("工作台已经运行。请从任务栏打开 Code2Api DSH。", "Code2Api DSH");
                return;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new Workbench());
        }
    }

    private Workbench()
    {
        Text = "Code2Api DSH";
        StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        AutoScaleDimensions = new SizeF(96f, 96f);
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(464, 210);
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor = SystemColors.Window;
        ForeColor = SystemColors.WindowText;
        Font = new Font("Microsoft YaHei UI", 10);
        var mark = new PictureBox { SizeMode = PictureBoxSizeMode.Zoom };
        using (var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("Code2Api.Mark"))
        using (var image = Image.FromStream(resource))
            mark.Image = new Bitmap(image);
        mark.SetBounds(26, 32, 60, 60);
        var heading = new Label { Text = Text, Font = new Font(Font.FontFamily, 16, FontStyle.Bold) };
        heading.SetBounds(106, 26, 332, 34);
        status.SetBounds(108, 68, 330, 75);
        status.Text = "正在启动本机服务，稍后将在浏览器中打开工作台。";
        var quit = new Button { Text = "退出", UseVisualStyleBackColor = true };
        quit.SetBounds(231, 154, 85, 34);
        quit.Click += delegate { Close(); };
        open.SetBounds(326, 154, 112, 34);
        open.Text = "打开工作台";
        open.Enabled = false;
        open.UseVisualStyleBackColor = true;
        if (!SystemInformation.HighContrast) {
            open.FlatStyle = FlatStyle.Flat;
            open.FlatAppearance.BorderSize = 0;
            open.BackColor = Color.FromArgb(35, 85, 205);
            open.ForeColor = Color.White;
            status.ForeColor = Color.FromArgb(77, 90, 108);
        }
        open.Click += delegate { ShowBrowser(); };
        Controls.AddRange(new Control[] { mark, heading, status, quit, open });
        AcceptButton = open;
        Shown += delegate { Launch(); };
        FormClosing += ClosingWorkbench;
        FormClosed += delegate { server.Dispose(); deadline.Dispose(); };
    }

    private void Launch()
    {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        server.StartInfo = new ProcessStartInfo {
            FileName = Path.Combine(root, "node", "node.exe"),
            Arguments = "\"" + Path.Combine(root, "app", "desktop.mjs") + "\" --managed",
            WorkingDirectory = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
            UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardOutput = true, RedirectStandardError = true, RedirectStandardInput = true
        };
        server.SynchronizingObject = this;
        server.EnableRaisingEvents = true;
        server.Exited += delegate { Finished(); };
        // Never display the process log or persist the private login URL.
        server.OutputDataReceived += delegate(object sender, DataReceivedEventArgs args) {
            if (args.Data == null || stopping || entry != null) return;
            var match = Regex.Match(args.Data, @"^dsh web: (http://127\.0\.0\.1:[0-9]{1,5}/\?token=[A-Za-z0-9_-]+)$");
            Uri address;
            if (!match.Success || !Uri.TryCreate(match.Groups[1].Value, UriKind.Absolute, out address) || address.Port < 1) return;
            entry = address.AbsoluteUri;
            open.Enabled = true;
            ShowBrowser();
        };
        server.ErrorDataReceived += delegate { };
        try {
            started = server.Start();
            server.StandardInput.AutoFlush = true;
            server.BeginOutputReadLine();
            server.BeginErrorReadLine();
        } catch {
            if (started && !server.HasExited) server.Kill();
            Finished();
        }
    }

    private void ShowBrowser()
    {
        if (stopping || entry == null || !started || server.HasExited) return;
        try {
            Process.Start(new ProcessStartInfo(entry) { UseShellExecute = true });
            status.Text = "工作台已在默认浏览器中打开。可最小化此窗口，退出应用会停止本机服务。";
        } catch {
            status.Text = "请先在系统设置中选择默认浏览器，然后重新打开工作台。";
        }
    }

    private void ClosingWorkbench(object sender, FormClosingEventArgs args)
    {
        if (!started || server.HasExited) return;
        args.Cancel = true;
        if (stopping) return;
        stopping = true;
        status.Text = "正在停止本机服务…";
        open.Enabled = false;
        try { server.StandardInput.Close(); } catch (IOException) { }
        deadline.Interval = 7500;
        deadline.Tick += delegate {
            deadline.Stop();
            try { if (!server.HasExited) server.Kill(); } catch (InvalidOperationException) { }
        };
        deadline.Start();
    }

    private void Finished()
    {
        int code = started && server.HasExited ? server.ExitCode : -1;
        started = false;
        if (stopping) { Close(); return; }
        entry = null;
        open.Enabled = false;
        switch (code) {
            case 72: status.Text = "应用文件不完整。请退出并重新安装 Code2Api DSH。"; break;
            case 73: status.Text = "无法写入用户目录。请检查目录权限和可用磁盘空间，然后重启应用。"; break;
            case 77: status.Text = "无法打开安全存储。请检查 Windows 凭据管理器和本机配置文件，保留加密数据后重试。"; break;
            case 78: status.Text = "本机端口无效或被占用。请退出其他工作台实例，检查端口后重试。"; break;
            default: status.Text = "本机服务已停止。请检查 Windows 凭据管理器、磁盘空间和端口，然后重启应用。"; break;
        }
        WindowState = FormWindowState.Normal;
    }
}
