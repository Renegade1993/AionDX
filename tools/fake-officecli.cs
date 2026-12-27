// fake-officecli.cs - a stand-in for OfficeCLI in live tests: it answers the calls AionCore and the tests make, and its "watch" serves a page on
// 127.0.0.1 with the words of the file. The file is plain text under an Office name. It never goes online and installs nothing. Compiled on demand
// by the test, into a throwaway folder, with the .NET Framework compiler that ships with Windows.
using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;

static class FakeOfficeCli
{
    static int Main(string[] a)
    {
        string log = Environment.GetEnvironmentVariable("FAKE_OFFICECLI_LOG");
        if (!string.IsNullOrEmpty(log)) { try { File.AppendAllText(log, string.Join(" ", a) + "\n"); } catch (IOException) { } }
        string op = a.Length > 0 ? a[0] : "";
        if (op == "--version") { Console.WriteLine("officecli 0.0.0-stand-in"); return 0; }
        if (op == "watch" && a.Length > 1 && a[1] == "--help") { Console.WriteLine("watch <file> --port <port>"); return 0; }
        if (op == "create") { File.WriteAllText(a[1], ""); return 0; }
        if (op == "add") { foreach (string x in a) if (x.StartsWith("text=")) File.AppendAllText(a[1], x.Substring(5) + "\n"); return 0; }
        if (op == "close" || op == "unwatch") return 0;
        if (op == "watch" && a.Length > 3 && a[2] == "--port") return Watch(a[1], int.Parse(a[3]));
        Console.Error.WriteLine("the stand-in has no answer for: " + string.Join(" ", a));
        return 2;
    }

    static int Watch(string file, int port)
    {
        if (file.StartsWith(@"\\?\")) file = file.Substring(4);   // AionCore names the file this way; the .NET Framework can't read it so
        var server = new TcpListener(IPAddress.Loopback, port);
        server.Start();
        for (;;) { TcpClient c = server.AcceptTcpClient(); ThreadPool.QueueUserWorkItem(_ => Answer(c, file)); }
    }

    static void Answer(TcpClient c, string file)
    {
        try
        {
            using (c)
            {
                c.ReceiveTimeout = 5000;
                NetworkStream s = c.GetStream();
                var got = new StringBuilder(); var b = new byte[4096]; int n;
                while (got.ToString().IndexOf("\r\n\r\n") < 0 && (n = s.Read(b, 0, b.Length)) > 0) got.Append(Encoding.ASCII.GetString(b, 0, n));
                if (got.Length == 0) return;   // somebody only looked whether the port is open
                string body = "<!doctype html><meta charset=utf-8><title>stand-in</title><body>";
                foreach (string line in File.ReadAllLines(file)) body += "<p>" + WebUtility.HtmlEncode(line) + "</p>";
                byte[] page = Encoding.UTF8.GetBytes(body);
                byte[] head = Encoding.ASCII.GetBytes("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: " + page.Length + "\r\nConnection: close\r\n\r\n");
                s.Write(head, 0, head.Length); s.Write(page, 0, page.Length);
            }
        }
        catch (IOException) { }
        catch (SocketException) { }
    }
}
