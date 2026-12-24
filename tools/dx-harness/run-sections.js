#!/usr/bin/env node
// run-sections.js - runs only the named sections of click-test.js: its set-up, the sections whose `const sc = '<name>'` you list, and its
// ending (the PASS/FAIL list and the count). A quick check of new work before the full suite (about 15 minutes) runs.
//   node tools\dx-harness\run-sections.js bell docs whatsnew tips
//   node tools\dx-harness\run-sections.js --list          the section names, in order
//   node tools\dx-harness\run-sections.js --upto why      every section from the first through "why" (brings earlier sections' helpers along)
// A section is the block `    try {\n      const sc = '<name>';` ... to its own `    } catch (e) { broke(...); }` (a plain `    {` ... `    }` works too). Writes the runner to
// a new folder in %TEMP% and runs it with node (headless Edge, as the suite; its own 2400 s deadline). Exit code: the suite's.
// Do not edit patches\0001-renderer-dx\aiondx-ui.js while it runs: every page load reads the file again.
// Some sections use a helper an earlier section defines (2026-11-13: the context ring's checks stop with "store is not defined"). When a run
// ends in "ERROR: <name> is not defined", add the section that defines it (grep click-test.js for "const <name> =") or run the full suite.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const SUITE = path.join(__dirname, 'click-test.js');
const s = fs.readFileSync(SUITE, 'utf8').replace(/\r\n/g, '\n');
const lines = s.split('\n');
const first = lines.findIndex((l) => /^ {4}\/\/ ---- /.test(l));
const tail = lines.findIndex((l) => l === '    clearTimeout(deadline);');
if (first < 0 || tail < 0) { console.error('run-sections: click-test.js does not have the expected shape (a "    // ---- " heading, "    clearTimeout(deadline);")'); process.exit(2); }
// split the body into blocks, each starting at a "    {" line that is followed by "      const sc = '...'"
const body = lines.slice(first, tail);
const blocks = [];
let cur = null;
// Lines between sections (a block ends at its own "    }") are kept when they define a helper (const, let, var, function) that later
// sections use; November 29th, 2026: the agent section stopped on "putStore is not defined", defined between two earlier sections.
const glue = [];
let stmt = null;
for (let i = 0; i < body.length; i++) {
  // the look checks run once per theme (toggle, look), and are named without it here
  const m = (/^ {4}(try )?\{$/.test(body[i]) && /^ {6}const sc = '([^']+)';/.exec(body[i + 1] || '')) || (/^ {4}for \(.*\{$/.test(body[i]) && /^ {6}const sc = `(\w+)-\$\{theme\}`;/.exec(body[i + 1] || ''));
  if (m) { cur = { name: m[1], lines: [] }; blocks.push(cur); stmt = null; }
  if (cur) { cur.lines.push(body[i]); if (/^ {4}\}( catch \(e\) \{ broke\(.*\})?$/.test(body[i])) cur = null; continue; }
  const l = body[i];
  if (/^ {4}[^ )\]}]/.test(l)) { stmt = /^ {4}(const|let|var|function|async function) /.test(l) ? [] : null; if (stmt) glue.push(stmt); }
  if (stmt) stmt.push(l);
}
const names = [...new Set(blocks.map((b) => b.name))];
let want = process.argv.slice(2);
if (!want.length || want[0] === '--list') { console.log(names.join('\n')); process.exit(want.length ? 0 : 2); }
// --upto NAME: every section from the first through NAME, so the helpers earlier sections define come along
if (want[0] === '--upto') {
  const at = names.indexOf(want[1]);
  if (at < 0) { console.error('run-sections: no section named ' + want[1] + '. Sections: ' + names.join(' ')); process.exit(2); }
  want = names.slice(0, at + 1);
}
const unknown = want.filter((w) => !names.includes(w));
if (unknown.length) { console.error('run-sections: no section named ' + unknown.join(', ') + '. Sections: ' + names.join(' ')); process.exit(2); }
const picked = blocks.filter((b) => want.includes(b.name)).map((b) => b.lines.join('\n')).join('\n');
let out = lines.slice(0, first).join('\n') + '\n' + glue.map((g) => g.join('\n')).join('\n') + '\n' + picked + '\n' + lines.slice(tail).join('\n');
// the runner lives in %TEMP%: point its own folder references back at the harness
out = out.split('__dirname').join(JSON.stringify(__dirname));
const runner = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-click-sections-')), 'run.js');   // its own: two runs may overlap
fs.writeFileSync(runner, out);
const r = spawnSync(process.execPath, [runner], { stdio: 'inherit', windowsHide: true, cwd: __dirname, timeout: 2460000 });   // after the suite's own deadline, which prints what it has
if (r.status === null) console.log('STOPPED by this script before the suite ended (' + (r.error ? r.error.message : r.signal) + '); no results were printed');
fs.rmSync(path.dirname(runner), { recursive: true, force: true });
process.exit(r.status === null ? 2 : r.status);
