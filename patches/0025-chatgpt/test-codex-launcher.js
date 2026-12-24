'use strict';
// test-codex-launcher.js (patch 0025-chatgpt): builds aiondx-codex.exe and a stand-in codex.exe in a temporary folder and checks that the
// launcher starts Codex with its arguments whole, the chat's ChatGPT account folder (CODEX_HOME) from aiondx-codex-accounts.json, stdin
// and the exit code passed through, the npm layout found, and Codex ended when the launcher is ended,
// at any moment of its start. Nothing outside %TEMP% is touched.
//   node patches\0025-chatgpt\test-codex-launcher.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { leftBehind } = require('../../tools/starter-killed.js');

const HERE = __dirname;
const CSC = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-codex-launch-'));
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '   [' + String(detail).slice(0, 400) + ']')); };

const FAKE = `using System; using System.IO; using System.Text;
static class Fake { static int Main() {
  string cl = Environment.CommandLine; int i = 0;
  if (cl.Length > 0 && cl[0] == '"') { i = cl.IndexOf('"', 1) + 1; } else { while (i < cl.Length && cl[i] != ' ') i++; }
  while (i < cl.Length && cl[i] == ' ') i++;
  string tail = cl.Substring(i);
  string pidFile = Environment.GetEnvironmentVariable("FAKE_PID");
  if (!string.IsNullOrEmpty(pidFile)) File.WriteAllText(pidFile, System.Diagnostics.Process.GetCurrentProcess().Id.ToString());
  string started = Environment.GetEnvironmentVariable("STARTED_DIR");
  if (!string.IsNullOrEmpty(started)) File.WriteAllText(Path.Combine(started, System.Diagnostics.Process.GetCurrentProcess().Id + "-" + Guid.NewGuid().ToString("N")), "");
  if (tail.Contains("SLEEP")) { System.Threading.Thread.Sleep(30000); return 0; }
  string input = tail.Contains("READ") ? Console.In.ReadToEnd() : "";
  string home = Environment.GetEnvironmentVariable("CODEX_HOME") ?? "";
  Console.Out.Write("{\\"tail\\":" + J(tail) + ",\\"home\\":" + J(home) + ",\\"stdin\\":" + J(input) + ",\\"exe\\":" + J(System.Reflection.Assembly.GetExecutingAssembly().Location) + "}");
  string code = Environment.GetEnvironmentVariable("FAKE_EXIT"); return string.IsNullOrEmpty(code) ? 0 : int.Parse(code); }
  static string J(string s) { var b = new StringBuilder("\\""); foreach (char c in s) { if (c == '"' || c == '\\\\') b.Append('\\\\').Append(c); else if (c < 32) b.Append("\\\\u").Append(((int)c).ToString("x4")); else b.Append(c); } return b.Append('"').ToString(); } }`;

function build(src, out, refs) {
  const r = cp.spawnSync(CSC, ['/nologo', '/optimize+', '/target:exe', '/platform:x64'].concat(refs || []).concat(['/out:' + out, src]), { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error('csc failed: ' + r.stdout + r.stderr);
}

const bin = path.join(T, 'bin'), fakeDir = path.join(T, 'fake'), data = path.join(T, 'data'), acct = path.join(T, 'home-b');
for (const d of [bin, fakeDir, data, acct]) fs.mkdirSync(d, { recursive: true });
build(path.join(HERE, 'aiondx-codex.cs'), path.join(bin, 'aiondx-codex.exe'), ['/r:System.Web.Extensions.dll']);
fs.writeFileSync(path.join(T, 'fake.cs'), FAKE);
build(path.join(T, 'fake.cs'), path.join(fakeDir, 'codex.exe'));
const launcher = path.join(bin, 'aiondx-codex.exe');
const sysPath = [path.join(process.env.WINDIR || 'C:\\Windows', 'System32'), process.env.WINDIR || 'C:\\Windows'].join(';');

function run(args, extra, input) {
  const env = Object.assign({}, process.env, { PATH: fakeDir + ';' + bin + ';' + sysPath, AIONDX_DATA_DIR: data, AIONUI_CONVERSATION_ID: 'conv1', APPDATA: path.join(T, 'appdata') }, extra || {});
  delete env.CODEX_HOME;
  for (const k of Object.keys(extra || {})) if (extra[k] === null) delete env[k];
  const r = cp.spawnSync(launcher, args, { env, input: input || '', encoding: 'utf8', windowsHide: true, timeout: 20000, windowsVerbatimArguments: true });
  let j = null; try { j = JSON.parse(r.stdout); } catch { /* not JSON */ }
  return { code: r.status, out: r.stdout, err: r.stderr, j };
}
const writeAccounts = (rec) => fs.writeFileSync(path.join(data, 'aiondx-codex-accounts.json'), JSON.stringify(rec));

(async () => { try {
  let r = run(['app-server', '-c', '"x=1\nsecond line"']);
  check('no accounts file: Codex starts on the PC\'s own sign-in (CODEX_HOME left unset)', r.code === 0 && r.j && r.j.home === '', r.out + r.err);
  check('its arguments arrive whole, a line break inside one included', r.j && r.j.tail === 'app-server -c "x=1\nsecond line"', r.j && JSON.stringify(r.j.tail));
  check('it starts codex.exe directly, no cmd.exe between', r.j && path.resolve(r.j.exe).toLowerCase() === path.join(fakeDir, 'codex.exe').toLowerCase(), r.j && r.j.exe);
  // another AionDX bin folder (it holds aiondx.exe, and there codex.exe is a launcher) ahead on PATH is passed over
  const other = path.join(T, 'otherbin');
  fs.mkdirSync(other, { recursive: true });
  fs.writeFileSync(path.join(other, 'aiondx.exe'), '');
  fs.copyFileSync(path.join(fakeDir, 'codex.exe'), path.join(other, 'codex.exe'));
  r = run(['app-server'], { PATH: other + ';' + bin + ';' + fakeDir + ';' + sysPath });
  check('an AionDX bin folder ahead on PATH (and its own) is passed over: Codex\'s own program is started', r.j && path.resolve(r.j.exe).toLowerCase() === path.join(fakeDir, 'codex.exe').toLowerCase(), r.j && r.j.exe);

  writeAccounts({ v: 1, accounts: { b: { label: 'Second', home: acct, addedBy: 'aiondx' }, gone: { label: 'Gone', home: path.join(T, 'missing'), addedBy: 'aiondx' } }, chats: { conv1: 'b', conv2: 'gone' } });
  r = run(['app-server']);
  check('a chat on an added ChatGPT account gets that account\'s folder as CODEX_HOME', r.j && path.resolve(r.j.home).toLowerCase() === acct.toLowerCase(), r.out);
  r = run(['app-server'], { AIONUI_CONVERSATION_ID: 'conv3' });
  check('a chat on no account stays on the PC\'s own sign-in', r.j && r.j.home === '', r.out);
  r = run(['app-server'], { AIONUI_CONVERSATION_ID: 'conv2' });
  check('an account whose folder is gone is not used', r.j && r.j.home === '', r.out);
  r = run(['app-server'], { AIONUI_CONVERSATION_ID: null, AIONDX_CONVERSATION_ID: 'conv1' });
  check('AIONDX_CONVERSATION_ID is read too', r.j && path.resolve(r.j.home).toLowerCase() === acct.toLowerCase(), r.out);
  // chats on a drive (patch 0015): %APPDATA%\\AionDX-location.json points to the data folder, and the launcher reads the accounts there
  const moved = path.join(T, 'drive-data'), appd = path.join(T, 'appdata');
  fs.mkdirSync(moved, { recursive: true }); fs.mkdirSync(appd, { recursive: true });
  fs.writeFileSync(path.join(moved, 'aiondx-portable.json'), JSON.stringify({ id: 'x' }));
  fs.copyFileSync(path.join(data, 'aiondx-codex-accounts.json'), path.join(moved, 'aiondx-codex-accounts.json'));
  fs.writeFileSync(path.join(appd, 'AionDX-location.json'), JSON.stringify({ path: moved, id: 'x' }));
  r = run(['app-server'], { AIONDX_DATA_DIR: null, APPDATA: appd });
  check('with the chats on a drive, the accounts are read from the data folder the pointer names', r.j && path.resolve(r.j.home).toLowerCase() === acct.toLowerCase(), r.out + r.err);
  fs.rmSync(path.join(appd, 'AionDX-location.json'));
  fs.writeFileSync(path.join(data, 'aiondx-codex-accounts.json'), '{ not json');
  r = run(['app-server']);
  check('an unreadable accounts file: Codex still starts, on the PC\'s own sign-in', r.code === 0 && r.j && r.j.home === '', r.out + r.err);

  r = run(['READ'], { FAKE_EXIT: '7' }, 'hello from stdin\n');
  check('stdin reaches Codex and its exit code comes back', r.code === 7 && r.j && r.j.stdin === 'hello from stdin\n', JSON.stringify(r));

  const log = fs.readFileSync(path.join(data, 'aiondx-codex.log'), 'utf8');
  check('each start leaves one line in aiondx-codex.log, naming the folder', /conv=conv1 account folder /.test(log) && /this PC's own sign-in/.test(log), log.slice(-300));

  // npm's layout: only codex.cmd on PATH, the native program under its node_modules
  const npm = path.join(T, 'npm');
  const vend = path.join(npm, 'node_modules', '@openai', 'codex', 'node_modules', '@openai', 'codex-win32-x64', 'vendor', 'x86_64-pc-windows-msvc', 'bin');
  fs.mkdirSync(vend, { recursive: true });
  fs.copyFileSync(path.join(fakeDir, 'codex.exe'), path.join(vend, 'codex.exe'));
  fs.writeFileSync(path.join(npm, 'codex.cmd'), '@echo off\r\necho via-cmd\r\n');
  r = run(['app-server'], { PATH: npm + ';' + bin + ';' + sysPath });
  check('with npm\'s codex.cmd on PATH, the native codex.exe beside it is started (no cmd.exe)', r.j && path.resolve(r.j.exe).toLowerCase() === path.join(vend, 'codex.exe').toLowerCase(), r.out + r.err);
  fs.rmSync(path.join(npm, 'node_modules'), { recursive: true, force: true });
  r = run(['app-server'], { PATH: npm + ';' + bin + ';' + sysPath });
  check('with only codex.cmd, it falls back to cmd.exe as before', /via-cmd/.test(r.out), r.out + r.err);
  r = run(['app-server'], { PATH: bin + ';' + sysPath });
  check('with no Codex at all, it says so and fails', r.code === 1 && /Codex is not installed/.test(r.err), r.err);

  // Codex ends with the launcher
  const pidFile = path.join(T, 'fake.pid');
  const env = Object.assign({}, process.env, { PATH: fakeDir + ';' + bin + ';' + sysPath, AIONDX_DATA_DIR: data, FAKE_PID: pidFile });
  const child = cp.spawn(launcher, ['SLEEP'], { env, windowsHide: true, stdio: 'ignore' });
  const t0 = Date.now();
  while (!fs.existsSync(pidFile) && Date.now() - t0 < 10000) cp.spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},200)']);
  const pid = fs.existsSync(pidFile) ? fs.readFileSync(pidFile, 'utf8').trim() : '';
  cp.spawnSync('taskkill', ['/PID', String(child.pid), '/F'], { windowsHide: true });
  let alive = true;
  for (let i = 0; i < 20 && alive; i++) {
    cp.spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},200)']);
    const q = cp.spawnSync('tasklist', ['/FI', 'PID eq ' + pid, '/NH'], { encoding: 'utf8', windowsHide: true });
    alive = new RegExp('\\b' + pid + '\\b').test(q.stdout || '');
  }
  check('when the launcher is ended, Codex ends with it', !!pid && !alive, 'pid ' + pid);
  const k = await leftBehind(launcher, ['SLEEP'], { env: Object.assign({}, env, { FAKE_PID: '' }), dir: T, name: 'codex.exe', direct: [path.join(fakeDir, 'codex.exe'), ['SLEEP']] });
  check('the launcher ended at ' + k.kills + ' moments of its start: no Codex is left, running or frozen', k.left === 0 && k.early > 0 && k.late > 0, JSON.stringify(k));
} catch (e) {
  check('no exception', false, e.stack);
} finally {
  try { fs.rmSync(T, { recursive: true, force: true }); } catch { /* left in %TEMP% */ }
}
console.log(`${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0); })();
