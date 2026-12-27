// node patches/0042-window-comes-back/test.js <folder with the app's out/, unpacked> : when the core may start, with a stand-in clock and engine, and the app's own
// start and stop of the core as the patch leaves them. Starts no program.
'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert'), vm = require('node:vm');
const E = require('./aiondx-engine.js'), { patchMain, MAIN, mark } = require('./apply.js');
let done = 0; const ok = async (name, fn) => { await fn(); done++; console.log('PASS  ' + name); };
/** plan: [[ms, 'GPU'], ...] = when each process is up. */
const run = async (plan, broken) => { let t = 0; const app = { getAppMetrics() { if (broken) throw Error('no'); return [{ type: 'Browser' }, ...plan.filter(([at]) => t >= at).map(([, type]) => ({ type }))]; } }; return E.settled(app, { now: () => t, wait: async (ms) => { t += ms; } }); };
(async () => {
  await ok('drawing, network and the early page process up: the core starts at once', async () => assert.deepEqual(await run([[100, 'GPU'], [110, 'Utility'], [160, 'Tab']]), { ms: 160, all: true, page: true }));
  await ok('a page process alone is not enough', async () => assert.deepEqual(await run([[10, 'Tab'], [100, 'GPU'], [150, 'Utility']]), { ms: 150, all: true, page: true }));
  await ok('no early page process: a short time longer, not the whole limit', async () => assert.deepEqual(await run([[100, 'GPU'], [100, 'Utility']]), { ms: 100 + E.EXTRA, all: true, page: false }));
  await ok('an engine that never gets ready holds the core up for the limit only', async () => assert.deepEqual(await run([[100, 'GPU']]), { ms: E.LIMIT, all: false, page: false }));
  await ok('everything up already, as when the core is started again: no wait', async () => assert.deepEqual(await run([[0, 'GPU'], [0, 'Utility'], [0, 'Tab']]), { ms: 0, all: true, page: true }));
  await ok('an engine that gives no answer: no wait', async () => assert.deepEqual(await run([], true), { ms: 0, all: false, page: false }));

  const raw = fs.readFileSync(path.join(process.argv[2], MAIN), 'utf8'), main = patchMain(raw) || raw, from = main.indexOf('class BackendLifecycleManager {');
  await ok('the patch goes in once, and a second time changes nothing', async () => { assert.equal(main.split(mark).length - 1, 2); assert.equal(patchMain(main), null); new vm.Script(main); });
  // the class as it is in the app, with stand-ins for what it calls
  const body = main.slice(from, main.indexOf('\n}', from) + 2); let engine, spawned; const names = ['getResolveDiagnostics', 'getErrorMessage', 'buildSpawnArgs', 'ensureBackendStartupDirectory', 'buildSpawnEnv'];
  class Cancelled extends Error { constructor(m) { super(m); this.name = 'BackendStartupCancelledError'; } }
  class Stop extends Error { constructor(m) { super(m); this.name = 'BackendStartupError'; this.details = {}; } }
  const box = { console: { log() {}, warn() {}, error() {} }, process: { pid: 1, platform: 'win32', on() {}, removeListener() {} }, crypto: require('node:crypto'), setTimeout, clearTimeout, Date, Promise, __dirname: 'x', path__namespace: path, require$$0$2: { app: {} },
    require: () => ({ settled: () => new Promise((r) => { engine = () => r({ ms: 5, all: true, page: true }); }) }), BackendStartupError: Stop, BackendStartupCancelledError: Cancelled, PEER_RETRY_MAX_ATTEMPTS: 1, PEER_RETRY_BACKOFF_MS: [0], PEER_ALREADY_RUNNING_BOUNDARY_CODE: 'x',
    parseBackendBoundaryError: () => null, node_child_process: { spawn() { spawned++; throw Error('stand-in'); } } };
  for (const n of names) box[n] = () => n === 'buildSpawnArgs' ? [] : {};
  const Manager = vm.runInNewContext('(' + body + ')', box), begin = () => { spawned = 0; engine = null; const m = new Manager({ version: '1', isPackaged: true }, () => 'core.exe'); const end = m.start('d', 'l', {}, {}).then(() => 'started', (e) => e.name); return { m, end }; };
  const turn = () => new Promise((r) => setImmediate(r));
  await ok('the core is not started before the engine is up, and then once', async () => { const { end } = begin(); await turn(); assert.equal(spawned, 0); assert.ok(engine, 'the wait began'); engine(); assert.equal(await end, 'BackendStartupError'); assert.equal(spawned, 1); });
  await ok('AionDX is closed during the wait: no core is started any more', async () => { const { m, end } = begin(); await turn(); await m.stop(); engine(); assert.equal(await end, 'BackendStartupCancelledError'); assert.equal(spawned, 0); });
  console.log(done + ' of 9 passed'); process.exit(done === 9 ? 0 : 1);
})().catch((e) => { console.error('FAIL  ' + (e.stack || e)); process.exit(1); });
