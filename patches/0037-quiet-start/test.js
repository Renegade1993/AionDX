#!/usr/bin/env node
/**
 * Test for patch 0037, main process and build check: node patches/0037-quiet-start/test.js <folder with the app's out/, unpacked>
 *
 * Takes the app's own functions out of the main script and runs them in a folder of their own, with the patch and, as a control, without it. The build
 * check gets the real scripts with addresses put in. No app starts, nothing is contacted. The page has its own test: test-page.js.
 */
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto'), zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { patchMain, patchPage, MAIN, PAGE, MAIN_EDITS, PAGE_EDITS, mark } = require('./apply.js');
const { look, scripts } = require('../../tools/check-crash-address.js');
const root = process.argv[2];
if (!root || !fs.existsSync(path.join(root, MAIN))) { console.error('give the folder with the app\'s out/, unpacked'); process.exit(2); }

let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   ' + JSON.stringify(detail).slice(0, 500))); };
// the file before this patch, also when the folder already has it
const before = (file, edits) => {
  let s = fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
  if (s.includes(mark)) for (const [from, to] of [...edits].reverse()) if (to !== '\n') s = s.replace(to, () => from);
  return s;
};
const mainRaw = before(MAIN, MAIN_EDITS), pageLf = before(PAGE, PAGE_EDITS);
// the one edit that only takes a line out has to be put back at its place
const CALL = '\n  scheduleStartupLogReport(mainWindow);\n', NEXT = '\n  if (showOnReady) {\n';
const mainLf = mainRaw.includes(CALL) ? mainRaw : mainRaw.replace(NEXT, () => CALL + NEXT.slice(1));

const cut = (source, from, to) => {
  const a = source.indexOf(from), b = source.indexOf(to, a);
  if (a < 0 || b < 0) throw Error('not found: ' + from);
  return source.slice(a, b);
};

/** One start with the app's own functions: what is asked by the page, the user number for the crash reporter, the window's call for the report. */
function start(source, folder) {
  const s = source.replace(/\r\n/g, '\n'), lines = [], events = [], timers = [], sentry = [];
  const app = { getPath: (n) => (n === 'logs' ? path.join(folder, 'logs') : folder), getVersion: () => '0.0.0', isPackaged: true };
  const body = cut(s, 'const FILE_NAME = "analytics.json";', '/**') + cut(s, 'function initSentry() {', 'function getBackendStartupDetails')
    + cut(s, 'const REPORT_DAYS = 1;', '/**')
    + 'const mainWindow = { webContents: { isLoading: () => false } };\nfunction made() {' + (s.includes(CALL) ? CALL : '') + '}\n'
    + 'initSentry(); setSentryDeviceId(); made();\n'
    + 'return () => ({ id: getOrCreateAnalyticsId(), launch: getAnalyticsLaunchInfo() });';
  const args = {
    path$1: path, fs$2: fs, fs__namespace$1: fs, path__namespace$1: path, crypto, zlib, require$$0$2: { app },
    Sentry__namespace: { init: (o) => sentry.push(['init', o.dsn]), setTag: () => {}, setUser: (u) => sentry.push(['user', typeof u.id]) },
    analytics: { startupLogReport: { emit: (p) => events.push(p.status) } },
    console: { info: (...a) => lines.push(a.join(' ')), log() {}, warn() {}, error() {} }, setTimeout: (f) => timers.push(f),
    collectEventSearchText: () => [], GPU_CRASH_DROP_PATTERNS: [], isGpuProcessCrashEvent: () => false, isBackendStartupSecondaryEvent: () => false,
  };
  const ask = new Function(...Object.keys(args), '"use strict";' + body)(...Object.values(args));
  timers.forEach((f) => f());
  const one = ask(), two = ask();
  return { one, two, lines, events, sentry, files: fs.readdirSync(folder).filter((f) => f.endsWith('.json')).sort() };
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-0037-'));
let n = 0;
const folder = (more = {}) => {
  const f = path.join(tmp, 'f' + ++n);
  fs.mkdirSync(path.join(f, 'logs'), { recursive: true });
  fs.writeFileSync(path.join(f, 'logs', 'a.log'), 'one line\n');
  for (const [name, text] of Object.entries(more)) fs.writeFileSync(path.join(f, name), text);
  return f;
};

try {
  for (const [ends, stock] of [['\\n', mainLf], ['\\r\\n', mainLf.replace(/\n/g, '\r\n')]]) {
    const say = (s) => s + ' (line ends ' + ends + ')';
    const ours = patchMain(stock);
    check(say('the patched script is still a script'), (() => { try { new (require('node:vm').Script)('(function(){' + ours + '\n})'); return true; } catch (e) { return String(e); } })() === true);
    check(say('line ends stay of one kind'), ends === '\\n' ? !ours.includes('\r') : !/[^\r]\n/.test(ours));

    const quiet = start(ours, folder()), loud = start(stock, folder());
    check(say('a start writes neither file'), quiet.files.length === 0, quiet.files);
    check(say('control: without the patch both are written'), loud.files.join() === 'analytics.json,startup-log-report-state.json', loud.files);
    check(say('no line about a report, and no report is counted'), quiet.lines.length === 0 && quiet.events.length === 0, quiet);
    check(say('control: without the patch the log says one was sent'), loud.lines.some((l) => /startup log report sent/.test(l)) && loud.events.join() === 'sent', loud.lines);
    check(say('the page still gets its values, the same ones all through a run'), quiet.one.id.length === 36 && quiet.one.launch.sessionCount === 1 && JSON.stringify(quiet.one) === JSON.stringify(quiet.two), quiet);
    check(say('the crash reporter starts with an empty address'), JSON.stringify(quiet.sentry[0]) === '["init",""]', quiet.sentry);
    check(say('control: without the patch it starts with no value'), loud.sentry[0][1] === undefined, loud.sentry);

    const old = { 'analytics.json': '{"id":"from-before","session_count":7}', 'startup-log-report-state.json': '{"lastReportAt":1}' };
    const f = folder(old), later = start(ours, f);
    check(say('files from an earlier version stay as they are and are not read'), later.one.id !== 'from-before' && Object.entries(old).every(([k, v]) => fs.readFileSync(path.join(f, k), 'utf8') === v), later);
  }

  // other patches leave some lines with the other line end: only those stay so
  const mixed = '// one\r\n' + mainLf + '// two\r\n', both2 = patchMain(mixed);
  check('a script with both kinds of line ends is patched, and its other lines stay as they are', both2 === '// one\r\n' + patchMain(mainLf) + '// two\r\n');

  let refused = 0, tries = 0;
  for (const [make, source, edits] of [[patchMain, mainLf, MAIN_EDITS], [patchPage, pageLf, PAGE_EDITS]]) {
    for (const [from] of edits) for (const bad of [source.replace(from, () => '(gone)'), source + from]) { tries++; try { make(bad); } catch { refused++; } }
  }
  check('a place that is missing or there twice is refused, in both files', refused === tries && tries === 2 * (MAIN_EDITS.length + PAGE_EDITS.length), [refused, tries]);

  // the script itself, on a folder of its own
  const box = path.join(tmp, 'app');
  for (const [file, text] of [[MAIN, mainLf], [PAGE, pageLf]]) { fs.mkdirSync(path.dirname(path.join(box, file)), { recursive: true }); fs.writeFileSync(path.join(box, file), text); }
  const both = () => [MAIN, PAGE].map((x) => fs.readFileSync(path.join(box, x), 'utf8'));
  const run = (...more) => { const r = spawnSync(process.execPath, [path.join(__dirname, 'apply.js'), box, ...more], { encoding: 'utf8', windowsHide: true }); return [r.status, r.stdout.trim(), JSON.stringify(both())]; };
  const was = JSON.stringify([mainLf, pageLf]), now = JSON.stringify([patchMain(mainLf), patchPage(pageLf)]);
  const c = run('--check'), one = run(), two = run();
  check('--check writes nothing, the first run patches, a second changes nothing', c[0] === 0 && /ready$/.test(c[1]) && c[2] === was && one[0] === 0 && /patched$/.test(one[1]) && one[2] === now && two[0] === 0 && /already there$/.test(two[1]) && two[2] === now, [c[1], one[1], two[1]]);
  fs.writeFileSync(path.join(box, MAIN), mainLf); fs.writeFileSync(path.join(box, PAGE), pageLf.replace('dt,{isDetecting', 'dt,{is').replace(PAGE_EDITS[1][0], '(gone)'));
  const half = JSON.stringify(both()), no = run();
  check('if the page looks different, the main script isn\'t written either', no[0] !== 0 && no[2] === half, no[0]);

  // The build check. The key and the hosts are made up.
  const all = scripts(root).map(([f, t]) => [f, f === MAIN ? patchMain(mainLf) : t]);
  const swap = (file, make) => all.map(([f, t]) => [f, f === file ? make(t) : t]);
  const KEY = 'a'.repeat(32), OK = 'dsn: "", /* AIONDX-0010';
  check('build check: passes on the patched scripts', all.length > 8 && look(all).length === 0, look(all));
  check('build check: stops without this patch', look(swap(MAIN, () => mainLf)).length > 0);
  const CHUNK = all.map((x) => x[0]).find((x) => /chunks\/static-server/.test(x)), PRE = all.map((x) => x[0]).find((x) => /^out\/preload\//.test(x));
  const BAD = [
    ['the address back at its place', MAIN, (t) => t.replace(OK, 'dsn: "https://' + KEY + '@o1.ingest.us.example.com/1", /*')],
    ['the address in a name of its own', MAIN, (t) => t.replace(OK, 'dsn: ADDRESS, /*')],
    ['the address by short notation', MAIN, (t) => t.replace(OK, 'dsn, /*')],
    ['the address set afterwards', MAIN, (t) => t + '\noptions.dsn = make();\n'],
    ['the address set by a name in brackets', MAIN, (t) => t + '\noptions["dsn"] = make();\n'],
    ['the address from the environment', MAIN, (t) => t + '\nconst x = process.env.SENTRY_DSN;\n'],
    ['the start taken out of sight', MAIN, (t) => t.replace('Sentry__namespace.init({', 'Sentry__namespace.init(options, {')],
    ['a second start', CHUNK, (t) => t + '\nSentry__namespace.init({ release: "x" });\n'],
    ['an address in another script', CHUNK, (t) => t + '\nconst there = "https://' + KEY + '@crash.example.com/42";\n'],
    ['an address with a path and a second key', CHUNK, (t) => t + '\nconst there = "http://' + KEY + ':b1@crash.example.com:9000/a/42";\n'],
    ['an address in the preload', PRE, (t) => t + '\nconst there = "https://' + KEY + '@crash.example.com/42";\n'],
    ['the host alone', CHUNK, (t) => t + '\nconst host = "o1.ingest.sentry' + '.io";\n'],
  ];
  for (const [name, file, make] of BAD) {
    const src = all.find((x) => x[0] === file), changed = src && make(src[1]) !== src[1], found = look(swap(file, make));
    check('build check: stops at ' + name, !!changed && found.length > 0 && !found.join().includes(KEY), [file, changed, found]);
  }
  const GOOD = ['const page = "https://example.com/a@b/12";', 'const mail = "mailto:a@example.com";', 'if (x.dsnLength === 3) {}', 'const y = { dsn: "" };'];
  check('build check: other addresses don\'t stop it', look(swap(CHUNK, (t) => t + '\n' + GOOD.join('\n') + '\n')).length === 0, look(swap(CHUNK, (t) => t + '\n' + GOOD.join('\n') + '\n')));
  const cli = (dir) => { const r = spawnSync(process.execPath, [path.join(__dirname, '../../tools/check-crash-address.js'), dir], { encoding: 'utf8', windowsHide: true }); return r.status; };
  const real = path.join(tmp, 'real');
  for (const [f, t] of all) { fs.mkdirSync(path.dirname(path.join(real, f)), { recursive: true }); fs.writeFileSync(path.join(real, f), t); }
  const good = cli(real); fs.appendFileSync(path.join(real, CHUNK), '\nconst there = "https://' + KEY + '@crash.example.com/42";\n');
  check('build check: ends with 0, and with 1 once an address is there', good === 0 && cli(real) === 1, good);
  check('build check: a folder without the scripts is an error, not a pass', cli(path.join(tmp, 'nothing')) !== 0);
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
console.log('\n' + pass + '/' + (pass + fail) + ' passed');
process.exitCode = fail ? 1 : 0;
