// AionDX patch 0025-chatgpt: aiondx-codex.exe, the Codex launcher (0.28.10, December 14th, 2026).
// Installed as %LOCALAPPDATA%\AionDX\bin\codex.exe (only where Codex itself is installed). AionDX puts that folder first on PATH for
// everything AionCore starts, so AionCore's PATH lookup of "codex" finds this launcher (as agy.exe does for Antigravity).
//
// WHY. AionCore found Codex by looking "codex" up on PATH, which on a PC with Codex from npm is codex.cmd: AionCore then ran
// `cmd /d /c codex.cmd app-server ...` (seen on the owner's PC, December 14th), with cmd.exe and a node wrapper between it and Codex.
// And every chat ran on the PC's own ChatGPT sign-in (CODEX_HOME unset, so %USERPROFILE%\.codex).
//
// WHAT IT DOES. Finds Codex's own program (codex.exe on PATH, else the one npm unpacks beside codex.cmd) and starts it with its own
// command line exactly as received, line breaks included, through CreateProcessW (stdin, stdout and stderr inherited; no window). If
// the chat (AIONUI_CONVERSATION_ID) is on a ChatGPT account AionDX added, CODEX_HOME is set to that account's folder, read from
// <AionDX data>\aiondx-codex-accounts.json (aiondx-codex-accounts.js writes it). This launcher joins a job of its own before it
// starts Codex, and Windows ends everything in that job with the launcher: at whatever moment it's ended,
// no Codex stays behind. Any trouble with the accounts file: Codex starts on the PC's own sign-in, as before.
// With no codex.exe at all it runs codex.cmd through cmd.exe, as AionCore did.
//
// Build: csc /target:exe /platform:x64 /r:System.Web.Extensions.dll (tools\build-release.ps1). Tests: test-codex-launcher.js.

using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;

static class CodexLauncher
{
    const uint STARTF_USESTDHANDLES = 0x100;
    const int STD_INPUT_HANDLE = -10, STD_OUTPUT_HANDLE = -11, STD_ERROR_HANDLE = -12;
    const uint HANDLE_FLAG_INHERIT = 1;
    const uint CREATE_NO_WINDOW = 0x08000000, CREATE_SUSPENDED = 0x00000004;
    const uint INFINITE = 0xFFFFFFFF;
    const int JobObjectExtendedLimitInformation = 9;
    const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFO
    {
        public int cb; public string lpReserved; public string lpDesktop; public string lpTitle;
        public int dwX; public int dwY; public int dwXSize; public int dwYSize;
        public int dwXCountChars; public int dwYCountChars; public int dwFillAttribute;
        public uint dwFlags; public short wShowWindow; public short cbReserved2; public IntPtr lpReserved2;
        public IntPtr hStdInput; public IntPtr hStdOutput; public IntPtr hStdError;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct PROCESS_INFORMATION { public IntPtr hProcess; public IntPtr hThread; public int dwProcessId; public int dwThreadId; }
    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit; public long PerJobUserTimeLimit; public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize; public UIntPtr MaximumWorkingSetSize; public uint ActiveProcessLimit;
        public UIntPtr Affinity; public uint PriorityClass; public uint SchedulingClass;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct IO_COUNTERS { public ulong a, b, c, d, e, f; }
    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation; public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit; public UIntPtr JobMemoryLimit; public UIntPtr PeakProcessMemoryUsed; public UIntPtr PeakJobMemoryUsed;
    }

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcessW(string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit,
        uint flags, IntPtr env, string cwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
    [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int n);
    [DllImport("kernel32.dll")] static extern bool SetHandleInformation(IntPtr h, uint mask, uint flags);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
    [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h, out uint code);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll")] static extern IntPtr GetConsoleWindow();
    [DllImport("kernel32.dll")] static extern uint ResumeThread(IntPtr h);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObjectW(IntPtr a, string name);
    [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int cls, ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION info, int size);
    [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr proc);
    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();

    static int Main()
    {
        string tail = Tail(Environment.CommandLine);
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        string home = AccountHome();
        if (home != null) Environment.SetEnvironmentVariable("CODEX_HOME", home);
        string exe = FindCodex(dir);
        string cmd;
        if (exe == null)
        {
            string cmdFile = FindOnPath("codex.cmd", dir);
            if (cmdFile == null)
            {
                Console.Error.WriteLine("aiondx-codex.exe (AionDX): Codex is not installed. Install it with: npm install -g @openai/codex");
                return 1;
            }
            exe = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "cmd.exe");
            cmd = Quote(exe) + " /d /c " + Quote(cmdFile);
            // the Node.js that codex.cmd starts comes from the PATH, from a folder given in full
            Environment.SetEnvironmentVariable("PATH", FullPath(Environment.GetEnvironmentVariable("PATH")));
            Environment.SetEnvironmentVariable("NoDefaultCurrentDirectoryInExePath", "1");
        }
        else cmd = Quote(exe);
        if (tail.Length > 0) cmd += " " + tail;
        Log((home != null ? "account folder " + home : "this PC's own sign-in") + "; " + exe);
        return Run(exe, cmd);
    }

    static string Tail(string cl)
    {
        int i = 0;
        if (cl.Length > 0 && cl[0] == '"') { int close = cl.IndexOf('"', 1); i = close < 0 ? cl.Length : close + 1; }
        else { while (i < cl.Length && cl[i] != ' ' && cl[i] != '\t') i++; }
        while (i < cl.Length && (cl[i] == ' ' || cl[i] == '\t')) i++;
        return cl.Substring(i);
    }

    static string Quote(string path) { return "\"" + path + "\""; }

    /** AionDX's data folder: AIONDX_DATA_DIR when set (the tests); else the folder %APPDATA%\AionDX-location.json points to when the
     *  chats live on a drive (patch 0015 moves the app's data folder there) and it has AionDX's files; else %APPDATA%\AionDX. */
    static string DataDir()
    {
        string d = Environment.GetEnvironmentVariable("AIONDX_DATA_DIR");
        if (!string.IsNullOrEmpty(d)) return d;
        string appdata = Environment.GetEnvironmentVariable("APPDATA");
        if (string.IsNullOrEmpty(appdata)) return null;
        try
        {
            string ptr = Path.Combine(appdata, "AionDX-location.json");
            if (File.Exists(ptr))
            {
                var j = new JavaScriptSerializer().DeserializeObject(File.ReadAllText(ptr)) as Dictionary<string, object>;
                object p;
                if (j != null && j.TryGetValue("path", out p) && p is string && File.Exists(Path.Combine((string)p, "aiondx-portable.json"))) return (string)p;
            }
        }
        catch (Exception) { }
        return Path.Combine(appdata, "AionDX");
    }

    /** The chat's ChatGPT account folder, or null for the PC's own sign-in. */
    static string AccountHome()
    {
        try
        {
            string conv = Environment.GetEnvironmentVariable("AIONUI_CONVERSATION_ID");
            if (string.IsNullOrEmpty(conv)) conv = Environment.GetEnvironmentVariable("AIONDX_CONVERSATION_ID");
            string data = DataDir();
            if (string.IsNullOrEmpty(conv) || data == null) return null;
            string file = Path.Combine(data, "aiondx-codex-accounts.json");
            if (!File.Exists(file)) return null;
            var json = new JavaScriptSerializer().DeserializeObject(File.ReadAllText(file)) as Dictionary<string, object>;
            if (json == null) return null;
            var chats = json.ContainsKey("chats") ? json["chats"] as Dictionary<string, object> : null;
            var accounts = json.ContainsKey("accounts") ? json["accounts"] as Dictionary<string, object> : null;
            if (chats == null || accounts == null || !chats.ContainsKey(conv)) return null;
            string id = chats[conv] as string;
            if (string.IsNullOrEmpty(id) || !accounts.ContainsKey(id)) return null;
            var a = accounts[id] as Dictionary<string, object>;
            string home = a != null && a.ContainsKey("home") ? a["home"] as string : null;
            return !string.IsNullOrEmpty(home) && Directory.Exists(home) ? home : null;
        }
        catch (Exception) { return null; }
    }

    /** A PATH folder counts only when it is given in full: an empty entry, "." or "tools" would mean the folder this was started in. */
    static bool InFull(string dir)
    {
        return dir.StartsWith(@"\\") || (dir.Length > 2 && char.IsLetter(dir[0]) && dir[1] == ':' && (dir[2] == '\\' || dir[2] == '/'));
    }
    /** A PATH with only the folders given in full. */
    static string FullPath(string path)
    {
        var full = new System.Collections.Generic.List<string>();
        foreach (string d in (path ?? "").Split(';')) if (InFull(d.Trim().Trim('"'))) full.Add(d.Trim().Trim('"'));
        return string.Join(";", full.ToArray());
    }
    static string FindOnPath(string name, string skipDir)
    {
        foreach (string d in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
        {
            try
            {
                string t = d.Trim().Trim('"');
                if (!InFull(t)) continue;
                if (string.Equals(Path.GetFullPath(t).TrimEnd('\\'), Path.GetFullPath(skipDir).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase)) continue;
                if (File.Exists(Path.Combine(t, "aiondx.exe"))) continue;   // an AionDX bin folder, where this launcher is codex.exe
                string p = Path.Combine(t, name);
                if (File.Exists(p)) return p;
            }
            catch (Exception) { }
        }
        return null;
    }

    /** Codex's own program: codex.exe on PATH (not this launcher's folder), else the native build npm unpacks beside codex.cmd. */
    static string FindCodex(string dir)
    {
        string exe = FindOnPath("codex.exe", dir);
        if (exe != null) return exe;
        var dirs = new List<string>();
        string cmd = FindOnPath("codex.cmd", dir);
        if (cmd != null) dirs.Add(Path.GetDirectoryName(cmd));
        string appdata = Environment.GetEnvironmentVariable("APPDATA");
        if (!string.IsNullOrEmpty(appdata)) dirs.Add(Path.Combine(appdata, "npm"));
        foreach (string d in dirs)
        {
            string v = Path.Combine(d, @"node_modules\@openai\codex\node_modules\@openai\codex-win32-x64\vendor\x86_64-pc-windows-msvc\bin\codex.exe");
            if (File.Exists(v)) return v;
        }
        return null;
    }

    /** One line per start in <data>\aiondx-codex.log, kept under 200 KB. Never fails the start. */
    static void Log(string what)
    {
        try
        {
            string data = DataDir();
            if (data == null || !Directory.Exists(data)) return;
            string f = Path.Combine(data, "aiondx-codex.log");
            if (File.Exists(f) && new FileInfo(f).Length > 200000) File.Delete(f);
            string conv = Environment.GetEnvironmentVariable("AIONUI_CONVERSATION_ID") ?? "";
            File.AppendAllText(f, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " conv=" + conv + " " + what + Environment.NewLine);
        }
        catch (Exception) { }
    }

    /** A job that Windows ends, with all in it, when its last handle closes (this launcher holds the only one). Zero if there is none. */
    static IntPtr NewJob()
    {
        IntPtr job = CreateJobObjectW(IntPtr.Zero, null);
        if (job == IntPtr.Zero) return job;
        var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if (SetInformationJobObject(job, JobObjectExtendedLimitInformation, ref info, Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION)))) return job;
        CloseHandle(job);
        return IntPtr.Zero;
    }

    static int Run(string exe, string cmd)
    {
        // This launcher joins the job first, so Codex is in it from its first moment. (Started suspended and put into the job afterwards, a
        // Codex whose launcher was ended in between stayed behind, frozen, and held the pipes it had inherited.)
        IntPtr job = NewJob();
        bool joined = job != IntPtr.Zero && AssignProcessToJobObject(job, GetCurrentProcess());
        STARTUPINFO si = new STARTUPINFO();
        si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
        si.dwFlags = STARTF_USESTDHANDLES;
        si.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
        si.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
        si.hStdError = GetStdHandle(STD_ERROR_HANDLE);
        foreach (IntPtr h in new IntPtr[] { si.hStdInput, si.hStdOutput, si.hStdError })
        {
            if (h != IntPtr.Zero && h != new IntPtr(-1)) SetHandleInformation(h, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT);
        }
        uint flags = (GetConsoleWindow() == IntPtr.Zero ? CREATE_NO_WINDOW : 0) | (joined ? 0 : CREATE_SUSPENDED);
        PROCESS_INFORMATION pi;
        if (!CreateProcessW(exe, new StringBuilder(cmd, cmd.Length + 1), IntPtr.Zero, IntPtr.Zero, true, flags, IntPtr.Zero, null, ref si, out pi))
        {
            Console.Error.WriteLine("aiondx-codex.exe (AionDX): could not start " + exe + " (Windows error " + Marshal.GetLastWin32Error() + ")");
            return 1;
        }
        if (!joined)   // Windows didn't let this launcher join: Codex alone goes into the job, before it runs
        {
            if (job != IntPtr.Zero) AssignProcessToJobObject(job, pi.hProcess);
            ResumeThread(pi.hThread);
        }
        CloseHandle(pi.hThread);
        WaitForSingleObject(pi.hProcess, INFINITE);
        uint code;
        GetExitCodeProcess(pi.hProcess, out code);
        CloseHandle(pi.hProcess);
        GC.KeepAlive(job);
        return unchecked((int)code);
    }
}
