// node patches/0041-graphics-chip/test.js [folder with the app's out/, unpacked]
// When the bell speaks, with a stand-in clock and engine; with the folder, also the app's main process and bell as the patch leaves them.
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const file = process.env.GRAPHICS_MODULE || path.join(__dirname, 'aiondx-graphics.js');
const { create } = require(file);
const { patchMain, patchBell, MAIN, BELL } = require('./apply.js');
let bad = 0, n = 0;
const check = (name, ok, extra) => { n++; if (!ok) bad++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  ' + JSON.stringify(extra))); };
const MIN = 60e3;

function world(o) {
  const w = Object.assign({ t: 1000, chip: true, off: false, log: [], timers: [], status: null }, o);
  const settle = () => { w.status = { gpu_compositing: w.chip ? 'enabled' : 'disabled_software' }; };
  w.born = () => { settle(); w.g.info(); };
  w.g = create({ run: 1, status: () => w.status, off: () => w.off, log: (s) => w.log.push(s),
    after: (ms, fn) => { const x = { at: w.t + ms, fn }; w.timers.push(x); return { stop: () => { w.timers = w.timers.filter((y) => y !== x); } }; } });
  w.pass = (ms) => { const to = w.t + ms; for (;;) { const x = w.timers.filter((y) => y.at <= to).sort((a, b) => a.at - b.at)[0]; if (!x) break; w.timers = w.timers.filter((y) => y !== x); w.t = x.at; x.fn(); } w.t = to; };
  w.crash = () => { w.g.lost(); w.born(); };
  w.start = () => { w.born(); w.pass(MIN); return w; };
  w.line = () => w.g.notice();
  return w;
}

{ const w = world().start(); w.pass(60 * MIN); check('with the chip and no loss: no line', !w.line() && w.log.length === 1, w.log); }
{ const w = world().start(); w.crash(); w.pass(60 * MIN); check('a loss after which the chip is there again: no line', !w.line(), w.log); }
{ const w = world().start(); w.chip = false; w.crash(); w.pass(MIN - 1); const early = w.line(); w.pass(1); const a = w.line();
  check('software after a loss: the line comes after a minute, not before', early === null && !!a && /without your graphics chip/.test(a.title) && /Restart AionDX/.test(a.text) && a.action === null, [early, a]);
  w.crash(); w.pass(60 * MIN); check('further losses: the same line with the same id, so it is new only once', w.line().id === a.id, w.line());
  w.chip = true; w.born(); check('it goes at once when the chip is back', w.line() === null, w.log); }
{ const w = world().start(); w.chip = false; w.crash(); w.pass(MIN); const id = w.line().id; w.chip = true; w.crash(); w.pass(MIN); const gone = w.line(); w.chip = false; w.crash(); w.pass(MIN); check('gone and true again: still the same id', gone === null && w.line().id === id, w.log); }
{ const w = world().start(); w.chip = false; w.crash(); w.pass(30e3); w.crash(); w.pass(45e3); const early = w.line(); w.pass(15e3); check('two losses in a row: a minute after the second', early === null && !!w.line(), w.log); }
{ const w = world().start(); w.chip = false; w.born(); w.pass(MIN); check('software without a reported loss is noticed too', !!w.line(), w.log); }
{ const w = world().start(); w.chip = false; w.crash(); w.pass(MIN); w.chip = true; w.crash(); w.pass(MIN); w.chip = false; w.born(); const early = w.line(); w.pass(MIN); check('back and lost again while nobody looked at the bell: a minute later again, not before', early === null && !!w.line(), w.log); }
{ const w = world({ chip: false }).start(); w.crash(); w.pass(60 * MIN); check('software from the start: no line', !w.line(), w.log); }
{ const w = world(); w.status = { gpu_compositing: 'enabled' }; w.g.info(); w.pass(2000); w.chip = false; w.born(); w.pass(MIN); w.crash(); w.pass(60 * MIN); check('an early "enabled" that the engine takes back within seconds is not taken for a chip', !w.line(), w.log); }
{ const w = world(); w.born(); w.crash(); w.pass(MIN); w.chip = false; w.crash(); w.pass(MIN); check('lost before the first reading, but the next one has the chip: watched from then on', !!w.line(), w.log); }
{ const w = world({ off: true }).start(); w.chip = false; w.crash(); w.pass(60 * MIN); check('switched off: no line', !w.line(), w.log); }

const root = process.argv[2];
if (root) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-0041-'));
  const done = () => { fs.rmSync(dir, { recursive: true, force: true }); finish(); };
  (async () => {
    fs.mkdirSync(path.join(dir, 'out', 'main'), { recursive: true }); fs.mkdirSync(path.join(dir, 'out', 'aiondx'));
    fs.copyFileSync(file, path.join(dir, 'out', 'aiondx', 'aiondx-graphics.js'));
    const bell = fs.readFileSync(path.join(root, BELL), 'utf8');
    fs.writeFileSync(path.join(dir, 'out', 'aiondx', 'aiondx-notices.js'), patchBell(bell) || bell);
    // the app's own counter and the patch's start, as they stand in the patched file, with a stand-in Electron and quick timers
    const main = fs.readFileSync(path.join(root, MAIN), 'utf8'), src = patchMain(main) || main;
    const part = src.slice(src.indexOf('const GPU_CONFIG_FILE'), src.indexOf('\n}\n', src.indexOf('function installGpuCrashHandler()')) + 3);
    const at = src.indexOf('\ninstallGpuCrashHandler();'), start = src.slice(at, src.indexOf('\n})();', at) + 6);
    const on = {}, app = { getPath: () => dir, on: (name, fn) => { (on[name] = on[name] || []).push(fn); }, getGPUFeatureStatus: () => ({ gpu_compositing: app.is }), is: 'enabled' };
    const emit = (name, ...a) => on[name].forEach((fn) => fn(...a));
    const real = global.setTimeout; global.setTimeout = (fn, ms) => real(fn, ms / 1000);
    vm.runInNewContext(part + start, { fs__namespace: fs, path__namespace: path, console: { log() {}, warn() {}, error: (...a) => check('the start says no error', false, a.map(String)) }, Date, JSON, require, __dirname: path.join(dir, 'out', 'main'), require$$0$2: { app } });
    let ask = null;
    require(path.join(dir, 'out', 'aiondx', 'aiondx-notices.js')).install({ app, ipcMain: { handle: (_n, fn) => { ask = fn; } } });
    const lines = async () => { const r = await ask(null, { op: 'check', convIds: ['c1', 'c2'] }); return r.ok ? r.notices.map((x) => x.kind) : r; };
    const wait = (ms) => new Promise((r) => real(r, ms)), config = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'gpu.config.json'), 'utf8')); } catch { return null; } };
    emit('gpu-info-update'); await wait(60);
    const before = await lines(), none = config();
    emit('child-process-gone', null, { type: 'Utility' }); app.is = 'disabled_software'; emit('child-process-gone', null, { type: 'GPU', reason: 'crashed' }); await wait(120);
    const after = await lines();
    global.setTimeout = real;
    check('in the app: no line before the loss, one after it, however many chats are asked for', before.length === 0 && after.join() === 'graphics', [before, after]);
    check('gpu.config.json is only the counter\'s: nothing before, one loss after', none === null && config() && config().crashCount === 1, [none, config()]);
    check('applied twice, it is there once', patchMain(src) === null && patchBell(patchBell(bell) || bell) === null);
  })().catch((e) => check('the part with the app\'s files ran', false, String(e && e.stack || e))).then(done);
} else finish();
function finish() { console.log(n - bad + '/' + n + ' passed'); process.exit(bad ? 1 : 0); }
