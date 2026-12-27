#!/usr/bin/env node
/**
 * test-plugins.js: the main process's aiondx:plugins handler (the helper block in apply.js), run outside Electron with
 * a stand-in ipcMain. It checks what the handler refuses, and lists from a stand-in Claude Code. 60 s deadline.
 * With --live it also runs the real "claude plugin list --json --available" and "claude plugin marketplace list", which only
 * read, but start this PC's own Claude Code and ask the internet. Without it nothing real can be found.
 *
 *   node patches\0009-identity\test-plugins.js [--live]
 */
'use strict';
if (!process.argv.includes('--live')) require('../../tools/test-user.js');   // a made-up user: nothing real is found
const fs = require('fs');
const path = require('path');
const LIVE = process.argv.includes('--live');
if (!LIVE) {
  for (const k of Object.keys(process.env)) if (/^path$/i.test(k)) delete process.env[k];
  process.env.PATH = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
}

const deadline = setTimeout(() => { console.log('DEADLINE'); process.exit(2); }, 60000);
const src = fs.readFileSync(path.join(__dirname, 'apply.js'), 'utf8').replace(/\r\n/g, '\n');
const a = src.indexOf('const HELPER = `');
const b = src.indexOf('${HELPER_END}\n`;', a);
// eslint-disable-next-line no-unused-vars
const HELPER_BEGIN = '/* AIONDX-0009 BEGIN', HELPER_END = '/* AIONDX-0009 END */';
// eslint-disable-next-line no-eval
const helper = eval(src.slice(a + 'const HELPER = '.length, b + '${HELPER_END}\n`'.length));
// Only the plugins block: the rest of the helper starts programs and reads the asar.
const start = helper.indexOf('(function __aiondxPlugins() {');
const end = helper.indexOf('})();', start) + '})();'.length;
const block = helper.slice(start, end);

const handlerFor = (proc) => {
  const handlers = {};
  const electron = { ipcMain: { handle: (name, fn) => { handlers[name] = fn; } } };
  // eslint-disable-next-line no-new-func
  new Function('require$$0$2', 'path__namespace', 'fs__namespace', 'require', 'process', block)(electron, path, fs, require, proc);
  return handlers['aiondx:plugins'];
};

const results = [];
const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail: detail === undefined ? '' : String(detail) });
(async () => {
  const run = handlerFor(process);
  check('the handler is registered', typeof run === 'function');
  const refused = async (args, re) => { const r = await run(null, { args }); return r.ok === false && re.test(r.error || ''); };
  check('no arguments is refused', await refused([], /bad arguments/));
  check('a command other than the plugin ones is refused', await refused(['eval', 'x'], /not a plugin command: eval/));
  check('a marketplace command other than add, list, remove, update is refused', await refused(['marketplace', 'nuke'], /not a marketplace command/));
  check('an option outside the list is refused (-y would accept a marketplace command unseen)', await refused(['install', 'x@y', '-y'], /option not allowed here: -y/));
  check('a quote or a control character is refused', await refused(['install', 'x"y'], /bad arguments/) && await refused(['install', 'a\nb'], /bad arguments/));
  check('more than 12 arguments is refused', await refused(new Array(13).fill('x').map((x, i) => (i ? x : 'list')), /bad arguments/));
  check('an option value is skipped, not read as an option', (await run(null, { args: ['list', '--scope', '-weird'] })).error !== 'option not allowed here: -weird');

  // a stand-in for claude with a list as long as wanted
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'aiondx-plugins-'));
  try {
    fs.writeFileSync(path.join(dir, 'claude.cmd'), `@"${process.execPath}" "%~dp0list.js"\r\n`);
    fs.writeFileSync(path.join(dir, 'list.js'), `
      const size = Number(process.env.LIST_BYTES), one = JSON.stringify({ pluginId: 'p@m', description: '\u00e4\u20ac'.repeat(100) });
      const available = new Array(Math.ceil(size / Buffer.byteLength(one))).fill(one);
      process.stdout.write('{"installed":[],"available":[' + available.join(',') + ']}');`);
    const list = (bytes) => handlerFor({ env: { ...process.env, PATH: dir, Path: dir, ComSpec: process.env.ComSpec, LIST_BYTES: String(bytes) } })(null, { args: ['list', '--json', '--available'] });
    const long = await list(9e6);
    let j = null;
    try { j = JSON.parse(long.out); } catch { /* reported below */ }
    check('a list over 4 MB comes through whole, every character of it', long.ok && j && j.available.length > 9000 && j.available.every((p) => p.description === '\u00e4\u20ac'.repeat(100)),
      JSON.stringify({ ok: long.ok, error: long.error, length: (long.out || '').length }));
    const endless = await list(170e6);
    check('one that is too long gives a sentence and nothing of the text', endless.ok === false && endless.error === "Claude Code's answer is too long to show here." && !endless.out,
      JSON.stringify({ ok: endless.ok, error: endless.error, length: (endless.out || '').length }));
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); }

  const pathDirs = String(process.env.PATH || '').split(path.delimiter);
  const hasClaude = LIVE && pathDirs.some((d) => ['claude.exe', 'claude.cmd'].some((n) => { try { return fs.statSync(path.join(d, n)).isFile(); } catch { return false; } }));
  if (hasClaude) {
    const r = await run(null, { args: ['list', '--json', '--available'] });
    let j = null;
    try { j = JSON.parse(r.out); } catch { /* reported below */ }
    check('claude plugin list --json --available runs through it and answers JSON', r.ok && j && Array.isArray(j.installed) && Array.isArray(j.available),
      (r.error || r.err || r.out || '').slice(0, 300));
    const m = await run(null, { args: ['marketplace', 'list'] });
    check('claude plugin marketplace list runs through it', m.ok && /marketplace/i.test(m.out), (m.error || m.err || '').slice(0, 300));
  } else {
    console.log(LIVE ? 'SKIP  claude is not on PATH here: the live runs were not made' : 'SKIP  the two live runs: only with --live');
  }

  const failed = results.filter((x) => !x.ok);
  for (const x of results) console.log(`${x.ok ? 'PASS' : 'FAIL'}  ${x.name}${x.ok ? '' : `\n      ${x.detail}`}`);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  clearTimeout(deadline);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.log('SUITE ERROR: ' + (e && e.stack || e)); process.exit(1); });
