#!/usr/bin/env node
/**
 * check-node-runtime.js - the Node.js an app folder brings: exactly one, the version tools\build-release.ps1 names, and every place that names it agrees.
 * AionCore looks for it by its version number (MANAGED_NODE_VERSION in aionui-runtime), so a folder of another version is not found.
 *
 *   node tools\check-node-runtime.js <app folder> [--zip <node-v...-win-x64.zip>]     --zip: every file is compared with the official package too
 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), app = path.resolve(process.argv[2] || ''), zip = process.argv.includes('--zip') && path.resolve(process.argv[process.argv.indexOf('--zip') + 1]);
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const want = /^\$NODE_VER = '(\d+\.\d+\.\d+)'/m.exec(read(ROOT, 'tools', 'build-release.ps1'))[1], dir = 'node-v' + want + '-win-x64';
const res = path.join(app, 'resources', 'bundled-aioncore', 'win32-x64', 'managed-resources'), home = path.join(res, 'node');
let bad = 0;
const check = (name, ok, detail) => { if (!ok) bad++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '   ' + JSON.stringify(detail))); };
const list = (d) => fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(d, path.join(e.parentPath, e.name))).sort();

const found = fs.readdirSync(home);
check('one Node.js in the app, ' + want, found.length === 1 && found[0] === dir, found);
const run = spawnSync(path.join(home, dir, 'node.exe'), ['--version'], { encoding: 'utf8', windowsHide: true });
check('it runs and says so', String(run.stdout).trim() === 'v' + want, String(run.stdout || run.error));
check('its licence is there', fs.existsSync(path.join(home, dir, 'LICENSE')));
const m = JSON.parse(read(res, 'manifest.json')).node;
check('managed-resources\\manifest.json names it', m.version === want && m.root === 'node/' + dir && m.executable === 'node.exe', m);
check('aiondx-data-move.cmd uses it', read(app, 'resources', 'aiondx', 'bin', 'aiondx-data-move.cmd').includes('\\node\\' + dir + '\\node.exe'));
check('NOTICE names it', read(app, 'NOTICE.AionDX.txt').includes('Node.js ' + want + ' from'));
const iss = read(ROOT, 'installer', 'aiondx.iss'), old = iss.split(/\r?\n/).filter((l) => /node-v\d/.test(l) && !l.includes(dir));
check('the installer uses it, and names another one only to delete it', iss.includes('#define NodeDir "' + dir + '"') && old.every((l) => /^Type: filesandordirs; /.test(l)), old);
if (zip) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-node-')), a = path.join(tmp, dir), b = path.join(home, dir);
  try {
    spawnSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', zip, '-C', tmp], { windowsHide: true });
    const x = list(a), y = fs.existsSync(b) ? list(b) : [], differ = x.filter((f) => !y.includes(f) || !fs.readFileSync(path.join(a, f)).equals(fs.readFileSync(path.join(b, f))));
    check('its ' + x.length + ' files are those of the official package, and no others', x.length > 1000 && !differ.length && y.length === x.length, { differ: differ.slice(0, 5), more: y.filter((f) => !x.includes(f)).slice(0, 5) });
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
console.log(bad ? bad + ' FAILED' : 'all passed'); process.exit(bad ? 1 : 0);
