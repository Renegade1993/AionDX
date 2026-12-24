#!/usr/bin/env node
/**
 * test-protocol-handler.js - tools\protocol-handler.js: a test build never keeps the user's aionui:// link handler.
 * The scenarios run on a registry in memory and a throwaway folder. The last checks use reg.exe on a scratch key
 * (HKCU\Software\Classes\aiondx-qa-scratch, removed at the end); the real aionui key is never written.
 *
 *   node tools\test-protocol-handler.js
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { createGuard, windowsRegistry, exeOf } = require('./protocol-handler');

const BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-handler-test-'));
const HOME = path.join(BASE, 'home');
const INSTALLED = path.join(HOME, 'AppData', 'Local', 'Programs', 'AionDX', 'AionDX.exe');
fs.mkdirSync(path.dirname(INSTALLED), { recursive: true });
fs.writeFileSync(INSTALLED, 'stand-in');
const cmd = (exe) => '"' + exe + '" "%1"';
const PROD = cmd('C:\\Users\\me\\AppData\\Local\\Programs\\AionDX\\AionDX.exe');
const STAGE_A = 'D:\\work\\AionDX\\vendor\\release\\stage\\AionDX\\AionDX.exe';
const STAGE_B = 'D:\\work\\qa-k1\\stage-p028\\AionDX\\AionDX.exe';

let n = 0, failed = 0;
function test(name, fn) {
  n++;
  try { fn(); console.log('PASS  ' + name); }
  catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message); }
}

/** A registry in memory; `value` is the command, null when there is no handler. */
function memory(value) {
  const r = { value, writeWorks: true, read: () => r.value, write: (c) => { if (r.writeWorks) r.value = c; return r.writeWorks; }, remove: () => { r.value = null; return true; } };
  return r;
}
let dirs = 0;
const guardFor = (registry, extra) => createGuard(Object.assign({ registry, home: HOME, dir: path.join(BASE, 'store' + (++dirs)), tmp: 'C:\\Temp' }, extra || {}));
const appStarts = (registry, exe) => { registry.value = cmd(exe); };   // what setAsDefaultProtocolClient does at every start

test('the user\'s handler comes back after a test run', () => {
  const r = memory(PROD), g = guardFor(r);
  const s = g.begin(STAGE_A); appStarts(r, STAGE_A);
  g.end(s);
  assert.strictEqual(r.value, PROD);
});

test('two overlapping runs: the second never remembers the first test build', () => {
  const r = memory(PROD), g = guardFor(r);
  const a = g.begin(STAGE_A); appStarts(r, STAGE_A);
  const b = g.begin(STAGE_B); appStarts(r, STAGE_B);
  g.end(a);
  assert.strictEqual(r.value, PROD);
  g.end(b);
  assert.strictEqual(r.value, PROD);
});

test('after a run that died (handler left on a test build), the next run restores the last good value', () => {
  const r = memory(PROD), g = guardFor(r);
  g.begin(STAGE_A); appStarts(r, STAGE_A);          // never ended
  const s = g.begin(STAGE_A);
  g.end(s);
  assert.strictEqual(r.value, PROD);
});

test('no earlier value known and the handler already on a test build: the installed app is used', () => {
  const r = memory(cmd(STAGE_B)), g = guardFor(r);
  const s = g.begin(STAGE_A); appStarts(r, STAGE_A);
  g.end(s);
  assert.strictEqual(r.value, cmd(INSTALLED));
});

test('no handler before the run: it is removed again', () => {
  const r = memory(null), g = guardFor(r);
  const s = g.begin(STAGE_A); appStarts(r, STAGE_A);
  g.end(s);
  assert.strictEqual(r.value, null);
});

test('the user\'s app registers itself during a run (another path): left alone and remembered', () => {
  const r = memory(PROD), g = guardFor(r);
  const s = g.begin(STAGE_A); appStarts(r, STAGE_A);
  const moved = cmd('E:\\AionDX Portable\\AionDX.exe');
  r.value = moved;
  g.end(s);
  assert.strictEqual(r.value, moved);
  const s2 = g.begin(STAGE_A); appStarts(r, STAGE_A); g.end(s2);
  assert.strictEqual(r.value, moved);
});

test('a restore that doesn\'t take throws', () => {
  const r = memory(PROD), g = guardFor(r);
  const s = g.begin(STAGE_A); appStarts(r, STAGE_A);
  r.writeWorks = false;
  assert.throws(() => g.end(s), /could not restore/);
});

test('a test build in an oddly named folder is never taken for the user\'s, even by another run', () => {
  const odd = 'D:\\out\\candidate\\AionDX.exe';
  const r = memory(PROD), g = guardFor(r, { dir: path.join(BASE, 'shared') });
  g.begin(odd); appStarts(r, odd);                  // never ended
  const s = g.begin(STAGE_A);
  g.end(s);
  assert.strictEqual(r.value, PROD);
});

test('a run of the installed app itself doesn\'t mark it as a test build', () => {
  const r = memory(PROD), g = guardFor(r);
  const s = g.begin(exeOf(PROD)); g.end(s);
  assert.strictEqual(g.isTestBuild(PROD), false);
  assert.strictEqual(r.value, PROD);
});

test('which paths are test builds', () => {
  const g = guardFor(memory(null));
  for (const exe of ['C:\\Temp\\aiondx-x\\AionDX.exe', STAGE_A, STAGE_B, 'D:\\w\\qa-k1-bridge\\x\\AionDX.exe', 'D:\\w\\stage\\AionDX\\AionDX.exe']) assert.strictEqual(g.isTestBuild(cmd(exe)), true, exe);
  for (const exe of [exeOf(PROD), 'C:\\Program Files\\AionDX\\AionDX.exe', 'E:\\AionDX Portable\\AionDX.exe', 'C:\\Users\\me\\AppData\\Local\\Programs\\AionUi\\AionUi.exe']) assert.strictEqual(g.isTestBuild(cmd(exe)), false, exe);
});

test('a relative stage path is recorded as the absolute path the app registers', () => {
  const r = memory(PROD), g = guardFor(r);
  const rel = path.join('..', 'candidate', 'AionDX', 'AionDX.exe');
  const s = g.begin(rel); appStarts(r, path.resolve(rel));
  g.end(s);
  assert.strictEqual(r.value, PROD);
});

test('a test build under a made-up home in the temp folder is not taken for an install', () => {
  const fake = 'C:\\Temp\\home1\\AppData\\Local\\Programs\\AionDX\\AionDX.exe';
  const r = memory(PROD), g = guardFor(r);
  const s = g.begin(fake); appStarts(r, fake);
  g.end(s);
  assert.strictEqual(r.value, PROD);
});

test('a handler that can\'t be read stops the run at the start, and at the end changes nothing', () => {
  const r = memory(PROD), g = guardFor(r), read = r.read;
  const broken = () => { throw new Error('could not read'); };
  r.read = broken;
  assert.throws(() => g.begin(STAGE_A), /could not read/);
  r.read = read;
  const s = g.begin(STAGE_A); appStarts(r, STAGE_A);
  r.read = broken;
  assert.throws(() => g.end(s), /could not read/);
  assert.strictEqual(r.value, cmd(STAGE_A));
  r.read = read;
  g.end(s);                                          // the second try, as live-app makes on exit
  assert.strictEqual(r.value, PROD);
});

test('a remembered value that turns out to be a test build is dropped', () => {
  const odd = 'D:\\out\\candidate\\AionDX.exe';
  const r = memory(cmd(odd)), g = guardFor(r);
  g.end(g.begin(STAGE_A));                           // nobody has launched the odd build through the guard yet: remembered
  const s = g.begin(odd); g.end(s);
  assert.strictEqual(r.value, cmd(INSTALLED));
});

test('a newer handler another run has seen wins over the one from this run\'s start', () => {
  const dir = path.join(BASE, 'newer'), r = memory(PROD), g = guardFor(r, { dir });
  const long = g.begin(STAGE_A);
  const moved = cmd('E:\\AionDX Portable\\AionDX.exe'); r.value = moved;
  const other = guardFor(r, { dir }); const s = other.begin(STAGE_B); appStarts(r, STAGE_B); other.end(s);
  appStarts(r, STAGE_A); g.end(long);
  assert.strictEqual(r.value, moved);
});

test('each launch leaves a record until it is restored', () => {
  const r = memory(PROD), dir = path.join(BASE, 'records'), g = guardFor(r, { dir });
  const launches = () => fs.readdirSync(dir).filter((f) => f.startsWith('launch-'));
  const a = g.begin(STAGE_A), b = g.begin(STAGE_B);
  assert.strictEqual(launches().length, 2);
  g.end(a); g.end(b);
  assert.strictEqual(launches().length, 0);
});

// ---- reg.exe on a scratch key (never the aionui key)
const SCRATCH = 'HKCU\\Software\\Classes\\aiondx-qa-scratch';
const real = windowsRegistry(SCRATCH);
try {
  real.remove();
  test('reg.exe: no key reads as null', () => assert.strictEqual(real.read(), null));
  for (const value of [PROD, cmd('C:\\Users\\nameé Ångström\\AppData\\Local\\Programs\\Aion DX & Co\\AionDX.exe')]) {
    test('reg.exe: a command round-trips exactly (' + (/[^\x00-\x7f]/.test(value) ? 'non-ASCII path, spaces, &' : 'plain') + ')', () => {
      assert.strictEqual(real.write(value), true);
      assert.strictEqual(real.read(), value);
    });
  }
  test('reg.exe: a value that is no plain text throws instead of reading as "none"', () => {
    const r = spawnSync('reg.exe', ['add', SCRATCH + '\\shell\\open\\command', '/ve', '/t', 'REG_EXPAND_SZ', '/d', '"%LOCALAPPDATA%\\x.exe" "%1"', '/f'], { windowsHide: true });
    assert.strictEqual(r.status, 0);
    assert.throws(() => real.read(), /no plain text command/);
  });
  test('reg.exe: a whole run on the scratch key', () => {
    real.write(PROD);
    const g = createGuard({ registry: real, home: HOME, dir: path.join(BASE, 'real'), tmp: 'C:\\Temp' });
    const s = g.begin(STAGE_A); real.write(cmd(STAGE_A));
    g.end(s);
    assert.strictEqual(real.read(), PROD);
  });
} finally {
  real.remove();
  fs.rmSync(BASE, { recursive: true, force: true });
}

console.log('\n' + (n - failed) + '/' + n + ' passed');
process.exit(failed ? 1 : 0);
