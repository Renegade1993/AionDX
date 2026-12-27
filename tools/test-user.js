'use strict';
// test-user.js - a made-up user for a test. Its first line: require('../../tools/test-user.js');
// From then on the test, the code it loads and everything they start have a user folder, data folders and a temp folder of their own, a PATH with
// Windows' own programs only, and none of the variables of AionDX, Claude Code or Codex. A program outside Windows, Node.js, this repository and
// the made-up folders isn't started, and only this PC itself is reachable. What the test looks up and doesn't find is an error then, never the
// user's own. The folder goes when the test ends.
// Not covered: a file or, inside a command line for a shell, a program that a test names by a full path of the real user. So no test names one.
// A program that a test starts has the made-up variables, but isn't watched itself.
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const net = require('net');

if (process.platform !== 'win32') throw new Error('test-user.js: Windows only');
// Whatever fails up to the last line of this file ends the test before it has started anything.
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dxt-')));
const HOME = path.join(BASE, 'Users', 'tester'), ROAMING = path.join(HOME, 'AppData', 'Roaming'), LOCAL = path.join(HOME, 'AppData', 'Local'), TEMP = path.join(LOCAL, 'Temp');
for (const d of [ROAMING, TEMP]) fs.mkdirSync(d, { recursive: true });
const WIN = process.env.SystemRoot || 'C:\\Windows', REPO = path.join(__dirname, '..');
for (const k of Object.keys(process.env)) if (/^(path|home.*|temp|tmp|appdata|localappdata|userprofile|aiondx_.*|aionui_.*|.*claude.*|anthropic_.*|codex.*|openai_.*|npm_.*|node_options|node_path|onedrive.*)$/i.test(k)) delete process.env[k];
Object.assign(process.env, { PATH: [path.join(WIN, 'System32'), WIN, path.join(WIN, 'System32', 'WindowsPowerShell', 'v1.0')].join(path.delimiter), USERPROFILE: HOME, HOME, APPDATA: ROAMING, LOCALAPPDATA: LOCAL, TEMP, TMP: TEMP });

if (os.homedir() !== HOME || os.tmpdir() !== TEMP) throw new Error('test-user.js: the made-up user is not in place');

const under = (p, dir) => (path.resolve(p) + path.sep).toLowerCase().startsWith(path.resolve(dir).toLowerCase() + path.sep);
/** a bare name is looked up on the PATH above; a path has to lie in one of these */
function allowed(exe) {
  const f = String(exe);
  return !/[\\/]/.test(f) || [WIN, BASE, REPO].some((d) => under(f, d)) || path.resolve(f).toLowerCase() === process.execPath.toLowerCase();
}
for (const n of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'fork']) {
  const real = cp[n];
  cp[n] = function (exe) { if (n !== 'fork' && !allowed(exe)) throw new Error('test-user.js: a test may not start ' + exe); return real.apply(this, arguments); };
}
const connect = net.Socket.prototype.connect;
const dns = require('dns'), HERE = /^(localhost|127\.\d+\.\d+\.\d+|::1)$/i, away = (host) => new Error('test-user.js: a test may not connect to ' + host);
net.Socket.prototype.connect = function (...a) {
  const o = Array.isArray(a[0]) ? a[0][0] : a[0], host = o && typeof o === 'object' ? o.host : typeof a[1] === 'string' ? a[1] : undefined;
  if (!(o && o.path) && typeof host === 'string' && !HERE.test(host)) {
    // a name that the test itself looks up: what counts is the address its lookup gives
    if (net.isIP(host) || !o || typeof o !== 'object' || typeof o.lookup !== 'function' || o.lookup === dns.lookup) { process.nextTick(() => this.destroy(away(host))); return this; }
    const mine = Object.assign({}, o, { lookup: (name, w, done) => o.lookup(name, w, (e, found, family) => {
      const bad = e ? null : [].concat(found).map((f) => (f && typeof f === 'object' ? f.address : f)).find((f) => !HERE.test(String(f)));
      if (bad !== undefined && bad !== null) done(away(name + ' at ' + bad)); else done(e, found, family);
    }) });
    if (Array.isArray(a[0])) a[0][0] = mine; else a[0] = mine;
  }
  return connect.apply(this, a);
};
// the real lookup knows this PC only; a test's own one is the test's
const look = dns.lookup;
dns.lookup = function (name, ...rest) {
  const done = rest[rest.length - 1];
  if (typeof name === 'string' && name && !HERE.test(name) && !net.isIP(name) && typeof done === 'function') { process.nextTick(done, Object.assign(away(name), { code: 'ENOTFOUND' })); return {}; }
  return look.call(this, name, ...rest);
};
process.on('exit', () => { try { process.chdir(REPO); fs.rmSync(BASE, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (e) { /* a program of the test still ends */ } });
/** a folder with nothing but node.exe in it, for a PATH that needs Node.js */
function nodeDir() {
  const d = path.join(BASE, 'node'), f = path.join(d, 'node.exe');
  if (!fs.existsSync(f)) { fs.mkdirSync(d, { recursive: true }); try { fs.linkSync(process.execPath, f); } catch (e) { fs.copyFileSync(process.execPath, f); } }
  return d;
}
/** a stand-in program: <name>.exe with this C# as its Main(string[] a). Its full path. */
function program(name, main) {
  const d = path.join(BASE, 'programs', name), f = path.join(d, name + '.exe'), src = path.join(d, name + '.cs');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(src, 'using System; static class P { static int Main(string[] a) { ' + main + ' } }');
  cp.execFileSync(path.join(WIN, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/target:exe', '/out:' + f, src], { windowsHide: true, timeout: 60000 });
  return f;
}
module.exports = { BASE, HOME, ROAMING, LOCAL, TEMP, nodeDir, program };
