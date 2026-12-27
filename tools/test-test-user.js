#!/usr/bin/env node
'use strict';
// test-test-user.js - the made-up user of the tests (test-user.js): it's in place or the test stops, nothing of a "real" user is reached, and every
// test of the patches 0002 and 0009 loads it before anything else. The "real" user here is made up too.
//   node tools\test-test-user.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + JSON.stringify(detail).slice(0, 600) + ']')); };
const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dx-real-'))), WIN = process.env.SystemRoot || 'C:\\Windows', LOCK = path.join(__dirname, 'test-user.js');
const real = path.join(T, 'real'), local = path.join(real, 'AppData', 'Local'), roaming = path.join(real, 'AppData', 'Roaming'), bin = path.join(real, '.local', 'bin'), temp = path.join(local, 'Temp'), reached = path.join(T, 'reached.txt');
for (const d of [bin, temp, roaming, path.join(roaming, 'npm')]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(T, 'c.cs'), 'using System.IO; static class P { static int Main(string[] a) { File.AppendAllText(' + JSON.stringify(reached) + ', "reached\\n"); return 0; } }');
execFileSync(path.join(WIN, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/target:exe', '/out:' + path.join(bin, 'claude.exe'), path.join(T, 'c.cs')], { windowsHide: true });
fs.copyFileSync(path.join(bin, 'claude.exe'), path.join(roaming, 'npm', 'claude.exe'));
const REAL = { SystemRoot: WIN, ComSpec: process.env.ComSpec, PATHEXT: process.env.PATHEXT, Path: [bin, path.join(roaming, 'npm'), path.join(WIN, 'System32')].join(';'), USERPROFILE: real, HOME: real, APPDATA: roaming, LOCALAPPDATA: local, TEMP: temp, TMP: temp,
  AIONDX_DATA_DIR: real, AIONDX_RUNTIME_TOKEN: 'x', AIONUI_BASE_URL: 'x', CLAUDE_CONFIG_DIR: real, CLAUDE_CODE_OAUTH_TOKEN: 'x', CODEX_HOME: real, ANTHROPIC_BASE_URL: 'x', NODE_PATH: real };
const run = (code, lock, env) => { fs.rmSync(reached, { force: true }); const r = spawnSync(process.execPath, ['-e', (lock ? 'const U = require(' + JSON.stringify(LOCK) + ');' : '') + code], { env: Object.assign({}, REAL, env), cwd: T, encoding: 'utf8', windowsHide: true, timeout: 60000 }); return { code: r.status, out: r.stdout.trim(), err: r.stderr, reached: fs.existsSync(reached) }; };
try {
  const HOMECLAUDE = "require('path').join(require('os').homedir(), '.local', 'bin', 'claude.exe')", CP = "const cp = require('child_process');";
  let r = run(CP + `cp.spawnSync('claude'); cp.spawnSync(${HOMECLAUDE});`);
  check('without the lock, the stand-in Claude Code of the "real" user is reached (so this test can see it)', r.reached, r);
  for (const [what, code] of [['by its name', "cp.spawnSync('claude')"], ['in the home folder', `cp.spawnSync(${HOMECLAUDE})`], ['through cmd.exe', "cp.execSync('claude || exit 0')"], ['from a program that the test starts', `cp.spawnSync(process.execPath, ['-e', ${JSON.stringify(`const cp = require('child_process'); cp.spawnSync('claude'); cp.spawnSync(${HOMECLAUDE});`)}])`]]) {
    r = run(CP + `try { ${code}; } catch (e) { console.log(e.message); } console.log('end');`, true);
    check('with it, ' + what + ': never', !r.reached && r.code === 0 && /end$/.test(r.out), r);
  }
  const full = JSON.stringify(path.join(bin, 'claude.exe'));
  for (const f of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) {
    r = run(CP + `try { cp.${f}(${full}, []); console.log('started'); } catch (e) { console.log(e.message); }`, true);
    check(`by its full path, ${f}: refused`, !r.reached && /a test may not start/.test(r.out), r);
  }
  r = run("console.log(JSON.stringify([process.env, require('os').homedir(), require('os').tmpdir()]))", true);
  const seen = JSON.parse(r.out), left = Object.keys(seen[0]).filter((k) => String(seen[0][k]).toLowerCase().includes(real.toLowerCase() + path.sep) && !String(seen[0][k]).toLowerCase().includes('\\dxt-') || /^(aiondx|aionui|claude|codex|anthropic)_|^node_path$/i.test(k));
  check('no variable of the real user or of a chat is left, and home and temp are made up', !left.length && seen.slice(1).every((d) => /\\dxt-[^\\]+\\Users\\tester/.test(d)), left);
  check('the made-up folder is gone afterwards', !fs.readdirSync(temp).length, fs.readdirSync(temp));
  r = run(CP + `cp.spawnSync(${full}); console.log('went on');`, true, { TEMP: path.join(T, 'nowhere'), TMP: path.join(T, 'nowhere') });
  check('when its folder can\'t be made, the test stops before it starts anything', r.code !== 0 && !r.reached && !/went on/.test(r.out), r);
  r = run("fetch('http://192.0.2.1/').then(() => console.log('BAD'), (e) => console.log(e.cause && e.cause.message));", true);
  check('another computer: refused', /may not connect to 192\.0\.2\.1/.test(r.out), r);
  const ask = (found, all) => run(`const http = require('http'); const s = http.createServer((q, a) => a.end('here')).listen(0, '127.0.0.1', () => http.get({ host: 'site.example', port: s.address().port, agent: false, autoSelectFamily: ${all}, lookup: (n, w, done) => w.all ? done(null, ${JSON.stringify(found)}.map((address) => ({ address, family: 4 }))) : done(null, ${JSON.stringify(found)}[0], 4) }, (a) => { a.on('data', (d) => console.log(String(d))); a.on('end', () => process.exit()); }).on('error', (e) => { console.log(e.message); process.exit(); }));`, true);
  for (const all of [true, false]) {
    r = ask(['127.0.0.1'], all); check('a name the test looks up itself, on this PC: reached' + (all ? '' : ', one address'), r.out.trim() === 'here', r);
    r = ask(['192.0.2.1', '127.0.0.1'], all); check('and one elsewhere: refused' + (all ? '' : ', one address'), /may not connect to site\.example at 192\.0\.2\.1/.test(r.out), r);
  }
  r = run("require('http').get('http://site.example/').on('error', (e) => { console.log(e.message); require('dns').lookup('site.example', { all: true }, (e2) => console.log(e2.message)); });", true);
  check('without a lookup of its own a name is refused, and the real lookup isn\'t asked', (r.out.match(/may not connect to site\.example$/gm) || []).length === 2, r);

  const tests = ['0002-claude-model-currency', '0009-identity'].flatMap((p) => { const d = path.join(__dirname, '..', 'patches', p); return fs.readdirSync(d).filter((n) => /^test-.*\.js$/.test(n)).map((n) => path.join(d, n)); });
  const late = tests.filter((f) => { const s = fs.readFileSync(f, 'utf8').replace(/^\s*(\/\/.*|\/\*[\s\S]*?\*\/|#!.*)$/gm, ''), a = s.search(/require\(/); return !/^require\('\.\.\/\.\.\/tools\/test-user\.js'\)/.test(s.slice(a)); });
  check(`all ${tests.length} tests of 0002 and 0009 load it before anything else`, tests.length >= 40 && !late.length, late.map((f) => path.basename(f)));
  const opt = tests.filter((f) => /if \(.*\) require\('\.\.\/\.\.\/tools\/test-user/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.basename(f));
  check('only the plugins\' test can leave it out, with --live', opt.join() === 'test-plugins.js', opt);
} catch (e) { check('no exception', false, e.stack); } finally { try { fs.rmSync(T, { recursive: true, force: true }); } catch (e) { /* temp */ } }
console.log('\n' + pass + '/' + (pass + fail) + ' passed');
process.exit(fail ? 1 : 0);
