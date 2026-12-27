'use strict';
// node patches/0038-office-question/test.js <folder with the app's out/, unpacked>
// What counts as an answer of the new core, the texts in all languages, and the script itself. Starts nothing. The page has its own test: test-page.js.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const { patchPage, EDITS, FILE, mark, pagePart } = require('./apply.js');
require('./office-page.js');
const { read, TEXTS } = globalThis.__dxOffice;
const root = process.argv[2];
if (!root || !fs.existsSync(path.join(root, FILE))) { console.error('give the folder with the app\'s out/, unpacked'); process.exit(2); }
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   ' + JSON.stringify(detail).slice(0, 400))); };

const D = { asks_first: true, state: 'ready', version: '1.0.0', bytes: 34000000, loaded: 0, can_install: true, error: null }, J = 'application/json';
const say = (d, more) => JSON.stringify({ success: true, data: { ...D, ...d }, ...more });
for (const state of ['ready', 'missing', 'too_old', 'no_answer', 'installing']) check('the exact answer with ' + state + ' is the new core', read(200, J, say({ state })).k === 'new' && read(200, J + '; charset=utf-8', say({ state })).state === state);
const without = (k) => { const d = { ...D }; delete d[k]; return JSON.stringify({ success: true, data: d }); };
const OLD = [['404', 404, J, '{"success":false}'], ['404 with the right text', 404, J, say()], ['a sign-in answer 401', 401, J, '{}'], ['403', 403, J, say()], ['a web page with 200', 200, 'text/html', '<!doctype html><p>hello'],
  ['the right text as a web page', 200, 'text/html', say()], ['no type', 200, null, say()], ['broken text', 200, J, '{"success":true'], ['an empty answer', 200, J, ''], ['null', 200, J, 'null'], ['201', 201, J, say()],
  ['success false', 200, J, say({}, { success: false })], ['success as a word', 200, J, say({}, { success: 'true' })], ['asks_first as a word', 200, J, say({ asks_first: 'true' })], ['asks_first 1', 200, J, say({ asks_first: 1 })],
  ['asks_first false', 200, J, say({ asks_first: false })], ['an unknown state', 200, J, say({ state: 'updating' })], ['a state from the prototype', 200, J, say({ state: 'constructor' })],
  ['a negative size', 200, J, say({ bytes: -1 })], ['the data without its wrapper', 200, J, JSON.stringify(D)], ...Object.keys(D).map((k) => ['no ' + k, 200, J, without(k)])];
for (const [name, ...a] of OLD) check('counts as the old core: ' + name, read(...a).k === 'old', read(...a));
for (const s of [429, 500, 502, 503, 504, 520]) check(s + ' means no answer for now', read(s, 'text/html', '').k === 'mute' && read(s, J, say()).k === 'mute');

const keys = Object.keys(TEXTS['en-US']), marks = (s) => (s.match(/\{\w\}/g) || []).sort().join();
check('thirteen languages', Object.keys(TEXTS).length === 13);
for (const [lang, table] of Object.entries(TEXTS)) check(lang + ': every text is there, with the same places to fill in', Object.keys(table).join() === keys.join() && keys.every((k) => table[k] && marks(table[k]) === marks(TEXTS['en-US'][k])));

const now = fs.readFileSync(path.join(root, FILE), 'utf8');
let stock = now;
if (now.includes(mark)) { stock = now.slice(now.indexOf('})();\n') + 6); for (const [a, b] of [...EDITS].reverse()) if (b) stock = stock.replace(b, () => a); }
if (stock.includes(EDITS[0][0]) && stock.includes(EDITS[2][0])) {
  const ours = patchPage(stock);
  check('the page\'s part stands at the head, and nothing else changes', ours === pagePart() + EDITS.reduce((s, [a, b]) => s.replace(a, () => b), stock));
  let refused = 0;
  for (const [a] of EDITS) for (const bad of [stock.replace(a, () => '(gone)'), stock + a]) { try { patchPage(bad); } catch { refused++; } }
  check('a place that is missing or there twice is refused', refused === 2 * EDITS.length, refused);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-0038-')), file = path.join(tmp, FILE);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, stock);
    const run = (...more) => { const r = spawnSync(process.execPath, [path.join(__dirname, 'apply.js'), tmp, ...more], { encoding: 'utf8', windowsHide: true }); return [r.status, r.stdout.trim(), fs.readFileSync(file, 'utf8')]; };
    const c = run('--check'), one = run(), two = run();
    check('--check writes nothing, the first run patches, a second changes nothing', c[0] === 0 && c[2] === stock && one[0] === 0 && one[2] === ours && two[0] === 0 && /already there$/.test(two[1]) && two[2] === ours, [c[1], one[1], two[1]]);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
} else check('the page before the patch could be made again (give a folder without the patch)', false);
console.log('\n' + pass + '/' + (pass + fail) + ' passed');
process.exitCode = fail ? 1 : 0;
