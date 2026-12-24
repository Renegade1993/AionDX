'use strict';
// starter-killed.js - ends a starter (AionDX's codex.exe, aiondx-guard.exe) at many different moments of its start and counts what it left
// running. Used by patches\0025-chatgpt\test-codex-launcher.js and patches\0002-claude-model-currency\test-guard.js.
//   leftBehind(exe, args, { env, dir, name, direct, kills }) -> { kills, left, early, late, ms, made }
// `name` is the file name of the program it starts, which lies in the test's own folder `dir`; only those are counted and then ended. `early`
// and `late` say how many starters were ended before, and after, the program they start had begun, so a run that hit one side only shows.
// `direct` is [file, args] of the program itself. It writes a file named after its process id into the folder STARTED_DIR names, then waits.
const cp = require('child_process');
const fs = require('fs');
const path = require('path');

const nap = (ms) => new Promise((r) => setTimeout(r, ms));

/** The process ids of the programs called `name` that were started from `dir`. Known by the command line: for a program that was started
 *  suspended and never ran, Windows names no file. */
function running(name, dir) {
  const ps = "$ErrorActionPreference='Stop'; Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId)|$($_.Name)|$(($_.CommandLine -split '\\r?\\n')[0])\" }";
  const r = cp.spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  const all = String(r.stdout || '').split(/\r?\n/).filter(Boolean).map((l) => l.split('|'));
  if (r.status !== 0 || !all.length) throw new Error('could not list the running programs: ' + r.stderr);
  return all.filter((p) => p[1].toLowerCase() === name && p.slice(2).join('|').toLowerCase().includes(dir.toLowerCase() + path.sep)).map((p) => Number(p[0]));
}

async function leftBehind(exe, args, o) {
  const kills = o.kills || 240, at = path.join(o.dir, 'started');
  fs.rmSync(at, { recursive: true, force: true });
  fs.mkdirSync(at, { recursive: true });
  const env = Object.assign({}, o.env, { STARTED_DIR: at });
  const start = (file, a) => cp.spawn(file, a, { env, windowsHide: true, stdio: 'ignore' });
  const ended = (c) => new Promise((r) => { if (c.exitCode !== null || c.signalCode !== null) r(); else c.once('exit', r); });
  // how long it takes until the program has begun (the middle of 18, six at a time as below), started directly and by the starter
  const begins = async (file, a) => {
    const took = [];
    for (let i = 0; i < 3; i++) {
      const before = fs.readdirSync(at).length, t = Date.now(), cs = Array.from({ length: 6 }, () => start(file, a));
      for (let n = 0; n < 6 && Date.now() - t < 20000; await nap(2)) for (const now = fs.readdirSync(at).length - before; n < now; n++) took.push(Date.now() - t);
      for (const c of cs) c.kill();
      await Promise.all(cs.map(ended));
    }
    if (took.length !== 18) throw new Error(file + ' began ' + took.length + ' of 18 times');
    return took.sort((x, y) => x - y)[9];
  };
  const ms = await begins(exe, args), made = Math.max(0, ms - await begins(o.direct[0], o.direct[1]));
  const first = fs.readdirSync(at).length;
  // every second one is ended close to the moment the starter creates the program, the others over the whole start
  const when = (n) => (n % 2 ? made + 80 * (n / kills - 0.5) : ms * 1.4 * n / kills);
  for (let b = 0; b < kills; b += 6) {
    await Promise.all(Array.from({ length: Math.min(6, kills - b) }, async (_, k) => {
      const c = start(exe, args);
      await nap(Math.max(1, Math.round(when(b + k))));
      c.kill();
      await ended(c);
    }));
  }
  await nap(1500);   // Windows ends a job's programs just after the starter
  const left = running(o.name, o.dir), late = fs.readdirSync(at).length - first;
  for (const pid of left) { try { process.kill(pid); } catch { /* gone by now */ } }
  return { kills, left: left.length, early: kills - late, late, ms, made };
}

module.exports = { leftBehind };
