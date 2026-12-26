#!/usr/bin/env node
/**
 * Test for patch 0036: node patches/0036-no-tool-at-start/test.js <folder with the app's out/, unpacked>
 *
 * Runs the app's own start-up steps (runBackendMigrations) with stand-ins for the core and for starting programs. They count what would be started;
 * no program, no npm and no browser runs. Each case runs with the patch and, as a control, without it.
 */
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const { patchMain, FILE, ANCHOR, mark } = require('./apply.js');
const root = process.argv[2];
if (!root || !fs.existsSync(path.join(root, FILE))) { console.error('give the folder with the app\'s out/, unpacked'); process.exit(2); }

let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   ' + JSON.stringify(detail).slice(0, 500))); };
// the file as AionUi ships it, also when the folder is already patched
const lf = fs.readFileSync(path.join(root, FILE), 'utf8').replace(mark + 'server.enabled !== true || ', '').replace(/\r\n/g, '\n');
const TOOL = (more) => ({ id: 'cd', name: 'chrome-devtools', enabled: false, builtin: true, original_json: '{"mcpServers":{"chrome-devtools":{}}}', transport: { type: 'stdio', command: 'npx', args: ['-y', 'chrome-devtools-mcp@latest'] }, ...more });

/** One start: what is in the settings, whether npx can be started directly. Returns what would be started, every request to the core, and the settings after it. */
async function start(source, servers, npx) {
  const db = structuredClone(servers), started = [], asked = [], errors = [];
  const says = (name, does) => ({ invoke: async (p) => { asked.push([name, p && structuredClone(p)]); return does ? does(p) : undefined; } });
  const core = {
    BUILTIN_IMAGE_GEN_NAME: 'image', BUILTIN_BROWSER_MCP_NAME: 'aionui-browser', getBuiltinMcpScriptPath: (n) => n,
    httpRequest: async (method, url, body) => { asked.push([method + ' ' + url, body]); return method === 'GET' && /providers/.test(url) ? [] : {}; },
    mcpService: {
      listServers: says('list', () => structuredClone(db)),
      batchImportServers: says('import', (p) => { for (const s of p.servers) db.push({ id: 'new-' + s.name, ...structuredClone(s) }); }),
      updateServer: says('update', (p) => { Object.assign(db.find((s) => s.id === p.id), p.data); }),
      deleteServer: says('delete', (p) => { db.splice(db.findIndex((s) => s.id === p.id), 1); }),
      testMcpConnection: says('test', (p) => { started.push('core: ' + [p.transport.command, ...p.transport.args].join(' ')); }),
    },
  };
  const programs = { execFile: (command, args, options, done) => { started.push([command, ...args].join(' ')); setImmediate(() => done(npx ? null : Object.assign(Error('not found'), { code: 'ENOENT' }))); } };
  const quiet = { info() {}, log() {}, warn() {}, error: (...a) => errors.push(a.map(String).join(' ')) };
  const module = { exports: {} };
  const load = (name) => (/child_process$/.test(name) ? programs : name === '../index.js' ? core : /^(node:)?(path|util|events|assert|buffer|stream)$/.test(name) ? require(name) : {});
  new Function('require', 'module', 'exports', 'console', source)(load, module, module.exports, quiet);
  await module.exports.runBackendMigrations({ get: async () => undefined, set: async () => undefined });
  return { started, asked, db, errors: errors.filter((e) => /ensureBootstrapMcpServersInDb/.test(e)) };
}

(async () => {
  const RUN = 'core: npx -y chrome-devtools-mcp@latest';
  for (const [ends, stock] of [['\\n', lf], ['\\r\\n', lf.replace(/\n/g, '\r\n')]]) {
    const say = (s) => s + ' (line ends ' + ends + ')';
    const ours = patchMain(stock);
    check(say('one place changes, by one condition'), ours.split(mark).length === 2 && ours.replace(mark + 'server.enabled !== true || ', '') === stock);

    const off = await start(ours, [TOOL()], false), offStock = await start(stock, [TOOL()], false);
    check(say('switched off: nothing is started'), off.started.length === 0 && !off.errors.length, off);
    check(say('control: without the patch npx is looked for and the tool is run'), JSON.stringify(offStock.started) === JSON.stringify(['npx --version', RUN]) && !offStock.errors.length, offStock.started);
    check(say('its entry stays in the settings as it was'), JSON.stringify(off.db.find((s) => s.id === 'cd')) === JSON.stringify(TOOL()) && JSON.stringify(off.db) === JSON.stringify(offStock.db), off.db);
    check(say('every other request to the core is the same'), off.asked.length > 3 && JSON.stringify(off.asked) === JSON.stringify(offStock.asked.filter((a) => a[0] !== 'test')), off.asked);

    const first = await start(ours, [], false), firstStock = await start(stock, [], false);
    const entry = first.db.find((s) => s.name === 'chrome-devtools');
    check(say('first start of all: the entry is made, switched off, and nothing is started'), !!entry && entry.enabled === false && first.started.length === 0 && !first.errors.length, first);
    check(say('control: without the patch it is run at the first start too'), firstStock.started.includes(RUN), firstStock.started);

    for (const npx of [false, true]) {
      const on = await start(ours, [TOOL({ enabled: true })], npx), onStock = await start(stock, [TOOL({ enabled: true })], npx);
      const want = npx ? ['npx --version'] : ['npx --version', RUN];
      check(say('switched on, npx ' + (npx ? 'there' : 'not there') + ': the same as without the patch'), JSON.stringify(on) === JSON.stringify(onStock) && JSON.stringify(on.started) === JSON.stringify(want), on.started);
    }

    let refused = 0;
    for (const bad of [stock.replace(ANCHOR, 'if (false) {'), stock + '\n// ' + ANCHOR]) { try { patchMain(bad); } catch { refused++; } }
    check(say('a place that is missing or there twice is refused'), refused === 2, refused);

    // the script itself, on a folder of its own
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-0036-')), file = path.join(tmp, FILE);
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, stock);
    const run = (...more) => { const r = spawnSync(process.execPath, [path.join(__dirname, 'apply.js'), tmp, ...more], { encoding: 'utf8', windowsHide: true }); return [r.status, r.stdout.trim(), fs.readFileSync(file, 'utf8')]; };
    const c = run('--check'), one = run(), two = run();
    check(say('--check writes nothing, the first run patches, a second changes nothing'), c[0] === 0 && /ready$/.test(c[1]) && c[2] === stock && one[0] === 0 && /patched$/.test(one[1]) && one[2] === ours && two[0] === 0 && /already there$/.test(two[1]) && two[2] === ours, [c[1], one[1], two[1]]);
    fs.writeFileSync(file, stock.replace(ANCHOR, 'if (false) {')); const no = run();
    check(say('on another bundle it ends with an error and writes nothing'), no[0] !== 0 && no[2] === stock.replace(ANCHOR, 'if (false) {'), no[0]);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log('\n' + pass + '/' + (pass + fail) + ' passed');
  process.exitCode = fail ? 1 : 0;
})();
