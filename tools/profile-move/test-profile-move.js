'use strict';
/* test-profile-move.js - the profile package carries AionDX's data from the folder AionDX really uses, and puts it back there.
 *   node tools\profile-move\test-profile-move.js
 * Builds made-up user folders in %TEMP% (nothing of this PC's own data is read or written), runs tools\export.js on them, then
 * install.ps1 -TestRoot into a second folder standing in for another account, and checks the database arrived where AionDX reads it,
 * with its paths pointing at the new account. Two layouts: AionDX's own (%APPDATA%\AionDX, aiondx-backend.db, since 0.26.0) and the
 * one before it (%APPDATA%\AionUi, aionui-backend.db). Added December 17th, 2026: the exporter still read %APPDATA%\AionUi, so a
 * package made on a current AionDX would have carried no database at all. Bounded: every child process has a timeout. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');

const HERE = __dirname;
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-pm-test-'));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('PASS  ' + m); } else { fail++; console.log('FAIL  ' + m); } };

function copyDir(s, d) { fs.mkdirSync(d, { recursive: true }); for (const e of fs.readdirSync(s, { withFileTypes: true })) { const a = path.join(s, e.name), b = path.join(d, e.name); if (e.isDirectory()) copyDir(a, b); else fs.copyFileSync(a, b); } }

function makeDb(file, home) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const d = new DatabaseSync(file);
  d.exec('create table teams (id text); create table conversations (id text, extra text); create table messages (id text, conversation_id text, content text)');
  d.prepare('insert into conversations values (?, ?)').run('c1', JSON.stringify({ workspace: path.join(home, 'work', 'chat-one') }));
  d.prepare('insert into messages values (?, ?, ?)').run('m1', 'c1', 'hello');
  d.close();
}

function run(layout) {
  const src = path.join(T, layout, 'src', 'Old Person'), pkg = path.join(T, layout, 'pkg'), dst = path.join(T, layout, 'dst');
  const APPDATA = path.join(src, 'AppData', 'Roaming'), LOCAL = path.join(src, 'AppData', 'Local');
  const folder = layout === 'current' ? 'AionDX' : 'AionUi', dbName = layout === 'current' ? 'aiondx-backend.db' : 'aionui-backend.db';
  makeDb(path.join(APPDATA, folder, 'aionui', dbName), src);
  if (layout === 'current') makeDb(path.join(APPDATA, folder, 'aionui', 'aiondx-bridge.db'), src);
  fs.writeFileSync(path.join(APPDATA, folder, 'aiondx-places.json'), JSON.stringify({ root: path.join(src, 'Drive', 'chats') }));
  fs.mkdirSync(path.join(LOCAL, 'AionDX'), { recursive: true });
  fs.mkdirSync(path.join(src, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(src, '.claude', 'settings.json'), '{}');
  // the package folder: install.ps1 and tools\ beside data\, as make-package.ps1 lays it out
  fs.mkdirSync(pkg, { recursive: true });
  fs.copyFileSync(path.join(HERE, 'install.ps1'), path.join(pkg, 'install.ps1'));
  copyDir(path.join(HERE, 'tools'), path.join(pkg, 'tools'));

  const env = { ...process.env, USERPROFILE: src, HOME: src, APPDATA, LOCALAPPDATA: LOCAL, AIONDX_PACKAGE_DIR: pkg, AIONDX_EXPORT_NO_ENV: '1' };
  const ex = spawnSync(process.execPath, [path.join(pkg, 'tools', 'export.js')], { env, encoding: 'utf8', windowsHide: true, timeout: 120000 });
  ok(ex.status === 0, layout + ': export.js finished (code ' + ex.status + ')' + (ex.status ? ' ' + (ex.stdout + ex.stderr).slice(-400) : ''));
  let m = {}; try { m = JSON.parse(fs.readFileSync(path.join(pkg, 'MANIFEST.json'), 'utf8')); } catch (e) { /* checked below */ }
  const dbs = (m.components || []).filter((c) => c.database);
  const main = dbs.find((c) => !/bridge/.test(c.file || ''));
  ok(!!main && main.file === 'roaming-' + folder + '\\aionui\\' + dbName && main.restoreTo === '{APPDATA}\\' + folder + '\\aionui\\' + dbName,
    layout + ': the package carries ' + folder + '\\aionui\\' + dbName + ' and will put it back there' + (main ? '' : ' (no database in the manifest)'));
  ok(fs.existsSync(path.join(pkg, 'data', 'roaming-' + folder, 'aionui', dbName)), layout + ': the database snapshot is in data\\roaming-' + folder);
  ok((m.components || []).some((c) => c.id === 'roaming-' + folder && !c.database), layout + ': the rest of the ' + folder + ' folder is in the package');
  if (layout === 'current') ok(dbs.some((c) => /aiondx-bridge\.db$/.test(c.file || '')), 'current: the phone-link database (aiondx-bridge.db) goes as a snapshot too');
  ok(!(m.failures || []).length, layout + ': no failures in the manifest' + ((m.failures || []).length ? ' (' + m.failures.join('; ') + ')' : ''));

  const inst = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(pkg, 'install.ps1'), '-TestRoot', dst, '-Yes'],
    { encoding: 'utf8', windowsHide: true, timeout: 180000 });
  ok(inst.status === 0, layout + ': install.ps1 -TestRoot finished (code ' + inst.status + ')' + (inst.status ? ' ' + (inst.stdout || '').slice(-600) : ''));
  const home2 = path.join(dst, 'home');
  const db2 = path.join(home2, 'AppData', 'Roaming', folder, 'aionui', dbName);
  ok(fs.existsSync(db2), layout + ': the database was restored to ' + folder + '\\aionui\\' + dbName);
  if (fs.existsSync(db2)) {
    const d = new DatabaseSync(db2, { readOnly: true });
    const extra = d.prepare("select extra from conversations where id = 'c1'").get().extra;
    const n = d.prepare('select count(*) n from messages').get().n;
    d.close();
    ok(extra.includes(JSON.stringify(path.join(home2, 'work')).slice(1, -1)) && !extra.includes('Old Person'), layout + ': the chat\'s folder in the database points into the new account');
    ok(n === 1, layout + ': the messages came along');
  }
  const places = path.join(home2, 'AppData', 'Roaming', folder, 'aiondx-places.json');
  ok(fs.existsSync(places) && !fs.readFileSync(places, 'utf8').includes('Old Person'), layout + ': a settings file in the data folder came along, rewritten');
  return m;
}

try {
  const m = run('current');
  run('before-0.26');
  // a package made by the older exporter names no file for its database: install.ps1 must still find it
  const pkgOld = path.join(T, 'before-0.26', 'pkg');
  const mf = path.join(pkgOld, 'MANIFEST.json');
  const mo = JSON.parse(fs.readFileSync(mf, 'utf8'));
  mo.components.forEach((c) => { delete c.file; });
  fs.writeFileSync(mf, JSON.stringify(mo, null, 2));
  const dst = path.join(T, 'old-manifest-dst');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(pkgOld, 'install.ps1'), '-TestRoot', dst, '-Yes'], { encoding: 'utf8', windowsHide: true, timeout: 180000 });
  ok(r.status === 0 && fs.existsSync(path.join(dst, 'home', 'AppData', 'Roaming', 'AionUi', 'aionui', 'aionui-backend.db')), 'a package from the older exporter (no file named) still restores its database');
  ok(!JSON.stringify(m).includes('roaming-AionUi'), 'current: nothing in the package names the old AionUi folder');
} finally {
  try { fs.rmSync(T, { recursive: true, force: true }); } catch (e) { console.log('(could not remove ' + T + ')'); }
}
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
