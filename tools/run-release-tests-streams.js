#!/usr/bin/env node
'use strict';
// run-release-tests-streams.js - the release test set of run-release-tests.cmd, in three streams side by side, then the click suite in four
// parts (each on a port of its own). Tests that share a port, a drive or a sign-in are in one stream, one after another. Start it hidden:
//   tools\hidden-run.exe node "<this folder>\run-release-tests-streams.js"
// Output: .tmp\release\<test>.out, and .tmp\release\SUMMARY.txt (one line per test; the last line is DONE). A test that fails here is run again
// alone before it counts: three apps at once load the PC. Every test has a deadline; the file .tmp\release\STOP ends the run.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, '.tmp', 'release');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const SUM = path.join(OUT, 'SUMMARY.txt');
const say = (l) => fs.appendFileSync(SUM, l + '\n');
// the test apps look for chats on drives only in this empty folder (as in run-release-tests.cmd)
const roots = path.join(os.tmpdir(), 'dx-test-roots');
fs.mkdirSync(roots, { recursive: true });
const live = (n) => 'tools/test-live-' + n + '.js';
const STREAMS = [
  // the default debugging port or the default test profile
  ['tools/check-renderer-names.js', 'patches/0027-fast-streams/test.js', 'patches/0028-upstream-fixes/test.js', 'patches/0009-identity/test-wake.js', 'tools/test-planted-programs.js', live('anchors'), live('nobrowser'),
    live('menu'), 'tools/smoke-standalone.js', live('oct9'), live('files-panel'), live('shortlist'), live('look'), live('undo'), live('biglinks'), live('theme')],
  // the second drive and its list of chats
  ['patches/0016-data-move/test-place-move.js', 'patches/0016-data-move/test-place-move-second-pc.js', 'patches/0016-data-move/test-place-projects.js', 'patches/0009-identity/test-places-main.js',
    'patches/0009-identity/test-places-merge.js', live('drive'), live('places'), live('second-pc'), 'tools/profile-move/test-profile-move.js', live('follow')],
  // chats and teams with agents
  [live('stopped-effort'), live('chatteam'), live('swap'), live('codex-resume'), live('lane-model'), live('maketeam'), live('attach'), live('model-pick'), live('lane-bolt'), live('dead-stop'), live('dead-line'), 'patches/0002-claude-model-currency/test-stop-first.js', 'patches/0002-claude-model-currency/test-stream-proxy.js'],
];
const stopped = () => fs.existsSync(path.join(OUT, 'STOP'));
function run(name, args, env, minutes) {
  return new Promise((resolve) => {
    const file = path.join(OUT, name + '.out'), fd = fs.openSync(file, 'w'), t0 = Date.now();
    const p = spawn(process.execPath, args, { cwd: ROOT, windowsHide: true, stdio: ['ignore', fd, fd], env: Object.assign({}, process.env, { AIONDX_PORTABLE_ROOTS: roots + path.sep }, env) });
    const kill = setTimeout(() => { spawnSync('taskkill.exe', ['/pid', String(p.pid), '/t', '/f'], { windowsHide: true, timeout: 20000 }); }, minutes * 60000);
    p.on('close', (code) => {
      clearTimeout(kill); fs.closeSync(fd);
      let text = fs.readFileSync(file, 'utf8');
      const own = path.join(ROOT, '.tmp', name + '.out');   // some tests write their lines to a file of their own
      if (!/PASS|FAIL|passed|ok\b/i.test(text) && fs.existsSync(own) && fs.statSync(own).mtimeMs > t0) text = fs.readFileSync(own, 'utf8');
      const count = (text.match(/\d+\/\d+ passed|\d+ passed, \d+ failed/g) || []).pop() || '';
      say((code === 0 ? 'ok    ' : 'FAIL  ') + name + '  ' + count + '  ' + Math.round((Date.now() - t0) / 1000) + ' s' + (code === 0 ? '' : '  exit ' + code));
      for (const l of text.split(/\r?\n/)) if (/^(FAIL|ERROR|DEADLINE)/.test(l)) say('        ' + l.slice(0, 260));
      resolve();
    });
  });
}
(async () => {
  await Promise.all(STREAMS.map(async (list) => { for (const f of list) { if (stopped()) return; await run(path.basename(f, '.js') + (/fast-streams|upstream-fixes/.test(f) ? '-' + path.basename(path.dirname(f)) : ''), [f], {}, 8); } }));
  const sections = String(spawnSync(process.execPath, ['tools/dx-harness/run-sections.js', '--list'], { cwd: ROOT, windowsHide: true, encoding: 'utf8' }).stdout).split(/\r?\n/).filter(Boolean);
  // four parts of about the same length; no part starts between "accent" and "backgrounds", which works on the page "accent" makes
  const N = 4, cut = [0];
  for (let g = 1; g < N; g++) {
    let i = Math.floor(sections.length * g / N);
    const from = sections.indexOf('accent'), to = sections.indexOf('backgrounds');
    if (from >= 0 && i > from && i <= to) i = to + 1;
    cut.push(i);
  }
  cut.push(sections.length);
  await Promise.all(cut.slice(0, N).map((c, g) => run('click-' + (g + 1), ['tools/dx-harness/run-sections.js'].concat(sections.slice(c, cut[g + 1])), { AIONDX_CLICK_PORT: String(9370 + g) }, 25)));
  spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'tools\\clean-test-leftovers.ps1', '-OlderThanMinutes', '0'], { cwd: ROOT, windowsHide: true, timeout: 120000 });
  say('DONE');
})();
