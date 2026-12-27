#!/usr/bin/env node
/**
 * fetch-window-runtime.js - the files of the window's runtime that tools\window-runtime.json names: Electron for Windows x64 from its GitHub
 * release, and better-sqlite3 (which opens an old AionUi database) from the npm registry, ready-built. The downloads stay in
 * vendor\window-runtime; each run checks them against the recorded hashes before anything is unpacked, and unpacks them anew.
 *
 *   node tools\fetch-window-runtime.js <new folder>      makes <new folder>\electron and <new folder>\better-sqlite3
 *
 * No install script runs. Of better-sqlite3 only what the app loads is taken: its lib, package.json, LICENSE and the Windows x64 program file.
 */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { spawnSync } = require('child_process');

const want = JSON.parse(fs.readFileSync(path.join(__dirname, 'window-runtime.json'), 'utf8'));
const cache = path.join(__dirname, '..', 'vendor', 'window-runtime');
const BINDING = 'prebuilds/win32-x64.node';
const E = want.electron, B = want['better-sqlite3'];
const DOWNLOADS = {
  electron: { file: `electron-v${E.version}-win32-x64.zip`, from: `https://github.com/electron/electron/releases/download/v${E.version}/`, hash: 'sha256', enc: 'hex', value: E.sha256 },
  'better-sqlite3': { file: `better-sqlite3-${B.version}.tgz`, from: 'https://registry.npmjs.org/better-sqlite3/-/', hash: 'sha512', enc: 'base64', value: B.integrity.replace(/^sha512-/, '') },
};
const matches = (f, d) => fs.existsSync(f) && crypto.createHash(d.hash).update(fs.readFileSync(f)).digest(d.enc) === d.value;

async function fetched(d) {
  const f = path.join(cache, d.file);
  if (matches(f, d)) return f;
  console.log('downloading ' + d.file);
  const r = await fetch(d.from + d.file);
  if (!r.ok) throw new Error(d.file + ': HTTP ' + r.status);
  fs.mkdirSync(cache, { recursive: true });
  fs.writeFileSync(f + '.part', Buffer.from(await r.arrayBuffer()));
  if (!matches(f + '.part', d)) { fs.rmSync(f + '.part', { force: true }); throw new Error(d.file + ' does not match the hash in window-runtime.json; not kept'); }
  fs.renameSync(f + '.part', f);
  return f;
}
function unpack(file, to) {
  fs.mkdirSync(to, { recursive: true });
  const r = spawnSync(path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', file, '-C', to], { windowsHide: true, encoding: 'utf8' });
  if (r.status !== 0) throw new Error('tar could not unpack ' + path.basename(file) + ': ' + (r.stderr || r.error));
}

(async () => {
  const out = process.argv[2] && path.resolve(process.argv[2]);
  if (!out) throw new Error('give the folder to make');
  if (fs.existsSync(out)) throw new Error(out + ' exists already; give a new folder');
  const [zip, tgz] = await Promise.all([fetched(DOWNLOADS.electron), fetched(DOWNLOADS['better-sqlite3'])]);
  const electron = path.join(out, 'electron'), raw = path.join(out, 'npm'), sqlite = path.join(out, 'better-sqlite3');
  unpack(zip, electron);
  const says = fs.readFileSync(path.join(electron, 'version'), 'utf8').trim();
  if (says !== E.version || !fs.existsSync(path.join(electron, 'electron.exe'))) throw new Error('the zip holds Electron ' + says + ', not ' + E.version);
  // Electron's own start page, its version note and its licence's short name don't ship
  fs.rmSync(path.join(electron, 'resources'), { recursive: true });
  fs.rmSync(path.join(electron, 'version'));
  fs.renameSync(path.join(electron, 'LICENSE'), path.join(electron, 'LICENSE.electron.txt'));
  unpack(tgz, raw);
  for (const n of ['package.json', 'LICENSE', 'lib', BINDING]) fs.cpSync(path.join(raw, 'package', n), path.join(sqlite, n), { recursive: true });
  fs.rmSync(raw, { recursive: true });
  const got = JSON.parse(fs.readFileSync(path.join(sqlite, 'package.json'), 'utf8')).version;
  if (got !== B.version) throw new Error('the package holds better-sqlite3 ' + got + ', not ' + B.version);
  console.log(`window runtime: Electron ${E.version} (zip sha256 ${E.sha256}), better-sqlite3 ${B.version}, both checked, in ${out}`);
})().catch((e) => { console.error('fetch-window-runtime: ' + e.message); process.exit(1); });
