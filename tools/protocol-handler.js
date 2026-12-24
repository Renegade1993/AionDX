/**
 * protocol-handler.js - keeps the user's aionui:// link handler intact around test runs of a built app (tools\live-app.js).
 *
 * The app registers itself as the handler every time it starts, so a test build takes the handler over and someone has to
 * put the user's value back. A plain "back up, then import the backup" is not enough: with one shared backup file, a second
 * launch (or the run after a crash) backs up the test build's own value and "restores" that (seen December 21st, 2026).
 *
 * So: the value is only ever remembered when it is not a test build ("the last good value", kept across runs in
 * %LOCALAPPDATA%\aiondx-live); each launch writes its own record file; a test build's value is never put back; the restore
 * is read back and a mismatch throws. A handler that can't be read stops the run before the app starts: "could not read"
 * must never be taken for "there is none", because end() removes the key when there was none.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT_KEY = 'HKCU\\Software\\Classes\\aionui';

/** The exe of a handler command such as "C:\...\AionDX.exe" "%1". */
const exeOf = (command) => { const m = /^\s*"([^"]+)"|^\s*(\S+)/.exec(command || ''); return m ? (m[1] || m[2]) : ''; };
const norm = (p) => path.win32.normalize(String(p || '')).toLowerCase();

/** Registry access through reg.exe. Reads go through `reg export` (UTF-16), so a non-ASCII user name survives. */
function windowsRegistry(rootKey) {
  const reg = (args) => spawnSync('reg.exe', args, { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  const cmdKey = rootKey + '\\shell\\open\\command';
  return {
    read() {
      const file = path.join(os.tmpdir(), 'aiondx-handler-' + process.pid + '-' + Math.random().toString(36).slice(2, 8) + '.reg');
      try {
        if (reg(['export', cmdKey, file, '/y']).status !== 0) {
          if (reg(['query', rootKey]).status === 1) return null;   // 1: no such key; a timeout or a refusal is something else
          throw new Error('aionui:// handler: could not read ' + cmdKey);
        }
        const m = /^@="((?:\\.|[^"\\])*)"\s*$/m.exec(fs.readFileSync(file, 'utf16le'));
        if (!m) throw new Error('aionui:// handler: ' + cmdKey + ' holds no plain text command');
        return m[1].replace(/\\(["\\])/g, '$1');
      } finally { try { fs.rmSync(file, { force: true }); } catch (e) { /* none */ } }
    },
    write(command) { return reg(['add', cmdKey, '/ve', '/t', 'REG_SZ', '/d', command, '/f']).status === 0; },
    remove() { return reg(['delete', rootKey, '/f']).status === 0; },
  };
}

function createGuard(o) {
  o = o || {};
  const registry = o.registry || windowsRegistry(o.rootKey || ROOT_KEY);
  const home = o.home || os.homedir();   // not %LOCALAPPDATA%: tests hand the app (and sometimes themselves) a made-up one
  const dir = o.dir || path.join(home, 'AppData', 'Local', 'aiondx-live');
  const tmp = o.tmp || os.tmpdir();
  const installed = o.installed || [path.join(home, 'AppData', 'Local', 'Programs', 'AionDX', 'AionDX.exe')];
  const storeFile = path.join(dir, 'aionui-handler.json');

  const load = () => {
    let j = {};
    try { j = JSON.parse(fs.readFileSync(storeFile, 'utf8')) || {}; }
    catch (e) { if (e.code !== 'ENOENT' && !(e instanceof SyntaxError)) throw e; }
    const s = { good: j.good || null, tests: Array.isArray(j.tests) ? j.tests : [] };
    if (s.good && isTestBuild(s.good, s)) s.good = null;   // saved before that build was known to be a test build
    return s;
  };
  const save = (s) => {
    fs.mkdirSync(dir, { recursive: true });
    const t = storeFile + '.' + process.pid + '.tmp';
    fs.writeFileSync(t, JSON.stringify({ good: s.good, tests: s.tests.slice(-50) }, null, 1));
    fs.renameSync(t, storeFile);
  };
  /** A place no user runs their own copy from: an install under Programs or Program Files. */
  const isInstall = (exe) => /\\(programs|program files( \(x86\))?)\\aion(dx|ui)\\/.test(norm(exe));

  function isTestBuild(command, store) {
    const exe = norm(exeOf(command));
    if (!exe) return false;
    if (exe.startsWith(norm(tmp) + '\\')) return true;   // before isInstall: a test's made-up home has a Programs\AionDX too
    if (isInstall(exe)) return false;
    if ((store || load()).tests.some((t) => norm(t) === exe)) return true;
    return /\\(vendor\\release|stage[^\\]*|qa-[^\\]*)\\/.test(exe);
  }
  const installedCommand = () => { const e = installed.find((p) => fs.existsSync(p)); return e ? '"' + e + '" "%1"' : null; };

  /** Before a test build starts. `exe` is the build about to be launched. */
  function begin(exe) {
    exe = exe && path.resolve(exe);   // the app registers its absolute path
    const now = registry.read();      // the slow part first, so the store is read and written close together
    const store = load();
    if (exe && !isInstall(exe) && !store.tests.some((t) => norm(t) === norm(exe))) store.tests.push(path.win32.normalize(exe));
    if (store.good && isTestBuild(store.good, store)) store.good = null;
    if (now !== null && !isTestBuild(now, store)) store.good = now;
    save(store);
    const session = { absent: now === null, good: now !== null && !isTestBuild(now, store) ? now : store.good };
    try {
      session.record = path.join(dir, 'launch-' + Date.now() + '-' + process.pid + '-' + Math.random().toString(36).slice(2, 6) + '.json');
      fs.writeFileSync(session.record, JSON.stringify({ exe, absent: session.absent, good: session.good }));
    } catch (e) { session.record = null; }
    return session;
  }

  /** After the test build is gone. Returns what it did; throws when the handler could not be left right. */
  function end(session) {
    const done = (what) => { if (session.record) { try { fs.rmSync(session.record, { force: true }); } catch (e) { /* none */ } } return what; };
    const now = registry.read();
    const store = load();
    if (now !== null && !isTestBuild(now, store)) {   // the user's own (perhaps re-registered by their app meanwhile)
      store.good = now; save(store);
      return done('unchanged');
    }
    if (now === null && session.absent) return done('unchanged (there is none, as before)');
    if (session.absent) {
      registry.remove();
      if (registry.read() !== null) throw new Error('aionui:// handler: could not remove the test build\'s registration');
      return done('removed (there was none before)');
    }
    const want = [store.good, session.good, installedCommand()].find((c) => c && !isTestBuild(c, store));   // the store first: another run may have seen a newer one
    if (!want) throw new Error('aionui:// handler points at a test build (' + now + ') and no earlier value of yours is known; set it by hand');
    for (let i = 0; i < 2; i++) {
      registry.write(want);
      if (registry.read() === want) return done('restored (it pointed at ' + (now || 'nothing') + ')');
    }
    throw new Error('aionui:// handler: could not restore it to ' + want + ' (now ' + registry.read() + ')');
  }

  return { begin, end, isTestBuild, read: () => registry.read(), installedCommand, storeFile };
}

module.exports = { createGuard, windowsRegistry, exeOf, ROOT_KEY };
