'use strict';
// node patches/0038-office-question/test-page.js <folder with the app's out/, unpacked> [--shots <folder>]
// The app's own Office preview in headless Edge against a stand-in for the core. Counted is what the page asks the core to do: nothing may be started or
// installed before the core gave the exact answer, and nothing installed before a person's press. No OfficeCLI is needed, and nothing is loaded.
// Each case has its own stand-in and its own page. The page's 20 seconds of patience are 2 here; that they are 20 is looked at first.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const { spawn } = require('node:child_process');
const { patchPage, FILE, mark } = require('./apply.js');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const root = path.resolve(process.argv[2], 'out', 'renderer'), BUNDLE = path.basename(FILE), shots = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
let failed = 0, ran = 0;
const check = (name, ok, seen) => { ran++; if (!ok) failed++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  ' + JSON.stringify(seen).slice(0, 600))); };

const read = fs.readFileSync(path.join(root, BUNDLE.includes('/') ? BUNDLE : 'assets/' + BUNDLE), 'utf8');
if (read.includes(mark)) { console.error('give a folder without patch 0038: the test puts it in itself'); process.exit(2); }
const PATIENCE = 'ANSWER_MS = 20000', START = 'const FTa=Jw.createRoot(';
const ours = patchPage(read);
check('the page waits 20 seconds for an answer', ours.split(PATIENCE).length === 2);
const ready = (s) => { if (s.split(START).length !== 2) throw Error('the page starts differently'); return s.replace(START, () => 'window.__t={oy,dom:Jw,h};' + START); };
const pages = { ours: ready(ours.replace(PATIENCE, 'ANSWER_MS = 2000')), stock: ready(read) };

const D = { asks_first: true, state: 'missing', version: '9.8.7', bytes: 34000000, loaded: 0, can_install: true, error: null };
const exact = (d) => ({ status: 200, body: JSON.stringify({ success: true, data: { ...D, ...d } }) });

/** core: { flag(n): the n-th answer to the read route, install(): called at the POST, start(): what a start says } */
function startServer(core, source) {
  const log = [];
  const count = (k) => log.filter((x) => x[0] === k).length;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x'), p = url.pathname;
    const send = (code, body, type) => { if (res.destroyed) return; res.writeHead(code, { 'Content-Type': type ?? 'application/json', 'Cache-Control': 'no-store' }); res.end(body); };
    if (/^\/(api|auth)\//.test(p)) {
      const parts = [];
      req.on('data', (d) => parts.push(d)).on('end', () => {
        const text = Buffer.concat(parts).toString('utf8');
        if (p === '/api/officecli') {
          log.push(['flag', req.method]);
          const a = core.flag(count('flag'), log);
          if (a === 'silent') return; if (a === 'cut') { req.socket.destroy(); return; }
          send(a.status, a.body, a.type); return;
        }
        if (p === '/api/officecli/install') { log.push(['install', req.method, text]); const a = core.install ? core.install(count('install')) : exact({ state: 'installing' }); if (a === 'silent') return; send(a.status, a.body); return; }
        if (/^\/api\/(word|excel|ppt)-preview\/start$/.test(p)) { log.push(['start', p.split('/')[2]]); const a = (core.start && core.start(count('start'))) || { url: '/api/office-watch-proxy/9' }; if (a.status) send(a.status, a.body); else send(200, JSON.stringify({ success: true, data: a })); return; }
        if (/office-watch-proxy|ppt-proxy/.test(p)) { send(200, '<p>the document', 'text/html'); return; }
        if (/^\/api\/shell\/|open-system/.test(p)) { log.push(['open', p, text]); send(200, '{"success":true,"data":null}'); return; }
        if (/refresh/.test(p) && !/preview/.test(p)) { log.push(['session']); send(core.session ? 200 : 401, '{"success":true}'); return; }
        if (/\/auth\/status$/.test(p)) return send(200, JSON.stringify({ success: true, mode: 'password', authenticated: true, is_authenticated: true, user: { id: 'u1', username: 'tester' } }));
        if (/^\/api\/settings|\/(ensure|active-lease)$/.test(p)) return send(200, JSON.stringify({ success: true, data: /settings/.test(p) && core.lang ? { language: core.lang } : {} }));
        if (p === '/api/conversations') return send(200, '{"success":true,"data":{"items":[],"total":0,"has_more":false}}');
        send(200, '{"success":true,"data":[]}');
      });
      return;
    }
    const file = path.join(root, p === '/' ? 'index.html' : p);
    if (p === '/sw.js' || !file.startsWith(root + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(404, '');
    let data = fs.readFileSync(file);
    if (path.basename(file) === BUNDLE) data = source;
    if (file.endsWith('index.html')) data = data.toString('utf8').replace(/<meta[^>]*Content-Security-Policy[^>]*>/i, '').replace(/<script src="\.\/aiondx-[^>]*><\/script>/g, '')
      .replace('<head>', "<head><script>localStorage.setItem('onboarding.openingGuideSeen_v1', 'true')</script>");
    send(200, data, TYPES[path.extname(file)] ?? 'application/octet-stream');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ log, count, port: server.address().port, close() { server.closeAllConnections(); server.close(); } })));
}

async function startEdge() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-0038-page-'));
  const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-domain-reliability', '--disable-features=msImplicitSignin', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
    '--user-data-dir=' + profile, '--remote-debugging-port=0', '--window-size=1200,900', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 300 && !fs.existsSync(portFile); i++) await sleep(100);
  await sleep(100);
  const [port, route] = fs.readFileSync(portFile, 'utf8').split('\n').map((line) => line.trim());
  const ws = new WebSocket('ws://127.0.0.1:' + port + route);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(Error('Edge does not answer')); });
  let id = 0;
  const waiting = new Map();
  ws.onmessage = ({ data }) => { const m = JSON.parse(data), call = waiting.get(m.id); waiting.delete(m.id); if (call) m.error ? call.reject(Error(m.error.message)) : call.resolve(m.result); };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { waiting.set(++id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params, sessionId })); });
  return {
    async open(url) {
      const { targetId } = await send('Target.createTarget', { url, newWindow: true });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      const on = (method, params = {}) => send(method, params, sessionId);
      await on('Emulation.setFocusEmulationEnabled', { enabled: true });
      return {
        async js(expression) {
          const r = await on('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
          if (r.exceptionDetails) throw Error((r.exceptionDetails.exception || {}).description || r.exceptionDetails.text);
          return r.result.value;
        },
        async press(x, y) { for (const type of ['mousePressed', 'mouseReleased']) await on('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); },
        reload: () => on('Page.reload'),
        shot: async (name) => fs.writeFileSync(path.join(shots, name), Buffer.from((await on('Page.captureScreenshot', { format: 'png' })).data, 'base64')),
        close: () => send('Target.closeTarget', { targetId }),
      };
    },
    async close() {
      await send('Browser.close').catch(() => {});
      await Promise.race([new Promise((resolve) => proc.once('exit', resolve)), sleep(5000)]);
      try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { console.log('left behind: ' + profile); }
    },
  };
}

async function until(look, good, ms = 15000) {
  const end = Date.now() + ms;
  let seen;
  do { seen = await Promise.resolve().then(look).catch(() => null); if (seen && good(seen)) return seen; await sleep(80); } while (Date.now() < end);
  return seen;
}

let edge;
/** One case: a stand-in, a page, and the previews drawn in it. run(c) gets the hands and eyes. */
async function scene(core, run, { source = pages.ours, docs = ['word'], desktop = false } = {}) {
  const server = await startServer(core, source), page = await edge.open('http://127.0.0.1:' + server.port + '/');
  const draw = async () => {
    const up = await until(() => page.js('({ ok: !!window.__t })'), (s) => s.ok, 60000);
    if (!up || !up.ok) throw Error('the page did not start');
    await page.js(`(() => { const T = window.__t; ${desktop ? 'window.__backendPort = Number(location.port); window.electronAPI = window.electronAPI || {};' : ''}
      const box = document.body.appendChild(document.createElement('div')); box.id = 'test'; box.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#fff;display:flex';
      T.dom.createRoot(box).render(T.h.createElement(T.h.Suspense, { fallback: null }, ${JSON.stringify(docs)}.map((d, i) => T.h.createElement('div', { key: i, style: { flex: 1, height: '100%' } },
        T.h.createElement(T.oy, { docType: d, file_path: 'C:/made/up' + i + '.x', workspace: 'C:/made' }))))); return 0; })()`);
  };
  const look = () => page.js(`({ boxes: [...document.querySelectorAll('#test [data-testid="aiondx-office"]')].map((b) => ({ kind: b.dataset.kind, text: b.innerText, buttons: [...b.querySelectorAll('button')].map((x) => x.dataset.testid.replace('aiondx-office-', '')) })),
    frames: document.querySelectorAll('#test iframe').length, all: (document.querySelector('#test') || {}).innerText })`);
  const kind = (k, ms) => until(look, (s) => s.boxes.length > 0 && s.boxes.every((b) => b.kind === k), ms);
  const press = async (id) => {
    const at = await until(() => page.js(`(() => { const e = document.querySelector('#test [data-testid="aiondx-office-${id}"]'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`), (p) => p.x > 0);
    if (!at) throw Error('no button ' + id);
    await page.press(at.x, at.y);
  };
  try { await draw(); await run({ ...server, page, look, kind, press, draw }); } finally { await page.close().catch(() => {}); server.close(); }
}

const isKind = (s, k) => !!s && s.boxes.length > 0 && s.boxes.every((b) => b.kind === k);
const CASES = [
  ['control: without the patch a preview starts at once', (n) => scene({ flag: () => exact({}) }, async (c) => {
    await until(() => ({ n: c.count('start') }), (s) => s.n > 0); check(n, c.count('start') >= 1 && c.count('flag') === 0, c.log);
  }, { source: pages.stock })],
  ['the program is there: the preview starts and is shown', (n) => scene({ flag: () => exact({ state: 'ready' }) }, async (c) => {
    const s = await until(c.look, (x) => x.frames === 1); check(n, s && s.frames === 1 && c.count('start') === 1 && c.log[0][0] === 'flag' && c.log[0][1] === 'GET' && c.count('install') === 0, [s, c.log]);
  })],
  ...[['404', { status: 404, body: '{"success":false}' }], ['a sign-in answer', { status: 401, body: '{"success":false}' }], ['403', { status: 403, body: '{"success":false}' }],
    ['a web page with status 200', { status: 200, type: 'text/html', body: '<!doctype html><title>AionDX</title>' }], ['an unknown state', exact({ state: 'updating' })], ['asks_first as a word', exact({ asks_first: 'true' })],
  ].map(([what, answer]) => ['old core (' + what + '): says so, nothing starts', (n) => scene({ flag: () => answer }, async (c) => {
    const s = await c.kind('old'); await sleep(1500);
    check(n, isKind(s, 'old') && s.boxes[0].buttons.length === 0 && c.count('start') === 0 && c.count('install') === 0, [s, c.log]);
  })]),
  ['an old core on the desktop: the file can be opened in its own app', (n) => scene({ flag: () => ({ status: 404, body: '' }) }, async (c) => {
    const s = await c.kind('old'); await c.press('open'); await until(() => ({ n: c.count('open') }), (x) => x.n > 0);
    check(n, isKind(s, 'old') && s.boxes[0].buttons.join() === 'open' && c.count('open') === 1 && c.count('start') === 0, [s, c.log]);
  }, { desktop: true })],
  ...[['a time-out', 'silent'], ['a connection that is cut', 'cut'], ['503', { status: 503, body: '' }], ['500', { status: 500, body: '{"success":false}' }], ['429', { status: 429, body: '{"success":false}' }]].map(([what, answer]) => [what + ': not known yet, nothing starts; "Try again" goes on', (n) => {
    let good = false;
    return scene({ flag: () => (good ? exact({ state: 'ready' }) : answer) }, async (c) => {
      const s = await c.kind('mute'); await sleep(1500); const before = c.count('start');
      good = true; await c.press('again'); const after = await until(c.look, (x) => x.frames === 1);
      check(n, isKind(s, 'mute') && s.boxes[0].buttons.join() === 'again' && before === 0 && after.frames === 1 && c.count('start') === 1 && c.count('install') === 0, [s, before, c.log]);
    });
  }]),
  ['a session that has run out is renewed, then the preview starts', (n) => scene({ session: true, flag: (i) => (i === 1 ? { status: 401, body: '{}' } : exact({ state: 'ready' })) }, async (c) => {
    const s = await until(c.look, (x) => x.frames === 1); check(n, s && s.frames === 1 && c.count('session') >= 1 && c.count('start') === 1, [s, c.log]);
  })],
  ['three previews, one install', (n) => {
    let state = 'missing', loaded = 0;
    return scene({ flag: () => { if (state === 'installing') { loaded += 17000000; if (loaded > 34000000) state = 'ready'; } return exact({ state, loaded: Math.min(loaded, 34000000) }); }, install: () => { state = 'installing'; return exact({ state }); } }, async (c) => {
      const s = await c.kind('ask'); await sleep(1500);
      check(n + ': all ask, with the version and the size, and nothing is started or installed', isKind(s, 'ask') && s.boxes.length === 3 && s.boxes.every((b) => /9\.8\.7/.test(b.text) && /34 MB/.test(b.text) && b.buttons.join() === 'put') && c.count('start') + c.count('install') === 0, [s, c.log]);
      if (shots) await c.page.shot('office-question.png');
      await c.page.js(`document.querySelectorAll('#test button').forEach((b) => b.click()); 0`); await sleep(700);
      check(n + ': a click made by a script does nothing', c.count('install') === 0, c.log);
      await c.press('put'); const busy = await c.kind('installing'); const done = await until(c.look, (x) => x.frames === 3);
      check(n + ': the press installs once, the progress is shown', isKind(busy, 'installing') && /50 %|100 %/.test(busy.boxes[0].text) && c.count('install') === 1 && c.log.find((x) => x[0] === 'install')[2] === '', [busy, c.log]);
      check(n + ': then all three are shown', done && done.frames === 3 && c.log.filter((x) => x[0] === 'start').map((x) => x[1]).sort().join() === 'excel-preview,ppt-preview,word-preview', [done, c.log]);
    }, { docs: ['word', 'excel', 'ppt'] });
  }],
  ...[['OFFICECLI_DOWNLOAD_FAILED', /didn't finish/], ['OFFICECLI_CHECK_FAILED', /wasn't what AionDX expected/], ['OFFICECLI_WRITE_FAILED', /couldn't be saved/], ['OFFICECLI_NOT_RUNNING', /doesn't run on this PC/]].map(([word, text]) => [word + ': says what happened, starts nothing, and can be tried again', (n) => {
    let error = null;
    return scene({ flag: () => exact({ error }), install: (i) => { error = i === 1 ? word : null; return exact({ state: 'installing' }); } }, async (c) => {
      await c.kind('ask'); await c.press('put'); const s = await c.kind('bad'); const one = c.count('install');
      await c.press('put'); const two = await c.kind('ask');
      check(n, isKind(s, 'bad') && text.test(s.boxes[0].text) && /Nothing was installed/.test(s.boxes[0].text) && one === 1 && c.count('install') === 2 && c.count('start') === 0 && isKind(two, 'ask'), [s, two, c.log]);
    });
  }]),
  ['the core refuses the install: says so, starts nothing', (n) => scene({ flag: () => exact({}), install: () => ({ status: 500, body: '{"success":false}' }) }, async (c) => {
    await c.kind('ask'); await c.press('put'); const s = await c.kind('bad'); check(n, isKind(s, 'bad') && /couldn't be started/.test(s.boxes[0].text) && c.count('start') === 0, [s, c.log]);
  })],
  ['an older program: asks for a newer one, starts nothing', (n) => scene({ flag: () => exact({ state: 'too_old' }) }, async (c) => {
    const s = await c.kind('ask'); await sleep(1000); check(n, isKind(s, 'ask') && /newer OfficeCLI/.test(s.boxes[0].text) && c.count('start') + c.count('install') === 0, [s, c.log]);
  })],
  ['another account than the owner\'s is told who installs it', (n) => scene({ flag: () => exact({ can_install: false }) }, async (c) => {
    const s = await c.kind('owner'); await sleep(1000); check(n, isKind(s, 'owner') && /person whose AionDX this is/.test(s.boxes[0].text) && !s.boxes[0].buttons.includes('put') && !s.boxes[0].buttons.includes('guide') && c.count('start') + c.count('install') === 0, [s, c.log]);
  })],
  ['the same when the core refuses the press, because that changed meanwhile', (n) => scene({ flag: (i, log) => exact({ can_install: !log.some((x) => x[0] === 'install') }), install: () => ({ status: 403, body: '{"success":false,"error":"not you","code":"OFFICECLI_NOT_OWNER"}' }) }, async (c) => {
    await c.kind('ask'); await c.press('put'); const s = await c.kind('owner'); await sleep(1000);
    check(n, isKind(s, 'owner') && /person whose AionDX this is/.test(s.boxes[0].text) && !s.boxes[0].buttons.includes('put') && c.count('install') === 1 && c.count('start') === 0, [s, c.log]);
  })],
  ['one that didn\'t answer in time: says so, "Try again" asks once more, and nothing is installed', (n) => scene({ flag: (i) => exact(i === 1 ? { state: 'no_answer', can_install: false } : { state: 'ready' }) }, async (c) => {
    const s = await c.kind('silent'); await sleep(1500); const before = c.count('flag') + c.count('start');
    await c.press('again'); const done = await until(c.look, (x) => x.frames === 1);
    check(n, isKind(s, 'silent') && /didn't answer in time/.test(s.boxes[0].text) && /delete this file on the PC that AionDX runs on/.test(s.boxes[0].text) && s.boxes[0].text.includes('%LOCALAPPDATA%\\OfficeCLI\\officecli.exe') && s.boxes[0].text.includes('~/.local/bin/officecli') && !/has to install/.test(s.boxes[0].text) && s.boxes[0].buttons.includes('again') && !s.boxes[0].buttons.includes('put') && before === 1 && done && c.count('flag') === 2 && c.count('install') === 0, [s, done, c.log]);
  })],
  ['the same with a version that can be installed beside it: both buttons, and the press installs', (n) => scene({ flag: (i, log) => exact({ state: log.some((x) => x[0] === 'install') ? 'ready' : 'no_answer' }) }, async (c) => {
    const s = await c.kind('silent'); await sleep(500); const before = c.count('install'); await c.press('put'); const done = await until(c.look, (x) => x.frames === 1);
    check(n, isKind(s, 'silent') && !/delete this file/.test(s.boxes[0].text) && /9\.8\.7/.test(s.boxes[0].text) && ['again', 'put'].every((b) => s.boxes[0].buttons.includes(b)) && before === 0 && done && c.count('install') === 1, [s, done, c.log]);
  })],
  ['a press that gets no answer, then a silent one that is deleted: "Try again" asks afresh, without an old failure', (n) => scene({ flag: (i, log) => exact(!log.some((x) => x[0] === 'install') || i > 2 ? {} : { state: 'no_answer', can_install: false }), install: () => 'silent' }, async (c) => {
    await c.kind('ask'); await c.press('put'); const one = await c.kind('silent'); await c.press('again'); const s = await until(c.look, (x) => x.boxes.length === 1 && ['ask', 'bad'].includes(x.boxes[0].kind));
    check(n, isKind(one, 'silent') && isKind(s, 'ask') && !/couldn't be started/.test(s.boxes[0].text) && s.boxes[0].buttons.includes('put') && c.count('install') === 1, [one, s, c.log]);
  })],
  ['a state this page doesn\'t know: says something, starts nothing', (n) => scene({ flag: () => exact({ state: 'of tomorrow' }) }, async (c) => {
    const s = await c.kind('old'); await sleep(1000); check(n, isKind(s, 'old') && !s.boxes[0].buttons.includes('put') && c.count('start') + c.count('install') === 0, [s, c.log]);
  })],
  ['a PC without a version for it: no install button, but the guide', (n) => scene({ flag: () => exact({ can_install: false, bytes: 0 }) }, async (c) => {
    const s = await c.kind('cannot'); check(n, isKind(s, 'cannot') && s.boxes[0].buttons.includes('guide') && !s.boxes[0].buttons.includes('put') && c.count('start') + c.count('install') === 0, [s, c.log]);
  })],
  ['the program is gone at the start: the question comes back', (n) => scene({ flag: (i) => exact({ state: i === 1 ? 'ready' : 'missing' }), start: () => ({ url: '', error: 'OFFICECLI_NOT_FOUND' }) }, async (c) => {
    const s = await c.kind('ask'); await sleep(1500); check(n, isKind(s, 'ask') && c.count('start') === 1 && c.count('install') === 0 && c.count('flag') === 2, [s, c.log]);
  })],
  ['the same when the core says it as an HTTP error', (n) => scene({ flag: (i) => exact({ state: i === 1 ? 'ready' : 'missing' }), start: () => ({ status: 404, body: '{"success":false,"error":"not there","code":"OFFICECLI_NOT_FOUND"}' }) }, async (c) => {
    const s = await c.kind('ask'); await sleep(1500); check(n, isKind(s, 'ask') && c.count('start') === 1 && c.count('install') === 0 && c.count('flag') === 2, [s, c.log]);
  })],
  ...[429, 500].map((status) => [status + ' in the middle of an install: the progress stays, and the preview comes at the end', (n) => {
    let asked = 0;   // since the press: under way, three times no answer, there
    return scene({ flag: (i, log) => (!log.some((x) => x[0] === 'install') ? exact({}) : ++asked === 1 ? exact({ state: 'installing', loaded: 1000 }) : asked < 5 ? { status, body: '{"success":false}' } : exact({ state: 'ready' })) }, async (c) => {
      await c.kind('ask'); await c.press('put'); const seen = new Set();
      const s = await until(async () => { const x = await c.look(); x.boxes.forEach((b) => seen.add(b.kind)); return x; }, (x) => x.frames === 1);
      check(n, s && s.frames === 1 && !seen.has('old') && !seen.has('mute') && seen.has('installing') && c.count('install') === 1, [s, [...seen], c.log]);
    });
  }]),
  ['if the core says both "there" and "not there", nothing goes round in circles', (n) => scene({ flag: () => exact({ state: 'ready' }), start: () => ({ url: '', error: 'OFFICECLI_NOT_FOUND' }) }, async (c) => {
    await until(() => ({ n: c.count('flag') }), (x) => x.n >= 2); await sleep(2000); const s = await c.look();
    check(n, c.count('start') === 1 && c.count('flag') === 2 && !/curl/.test(s.all) && !/automatically/.test(s.all), [s, c.log]);
  })],
  ['the core starts again in the middle of an install: the question comes back', (n) => scene({ flag: (i, log) => (!log.some((x) => x[0] === 'install') ? exact({}) : i < 5 ? exact({ state: 'installing', loaded: 1000 }) : i < 8 ? 'cut' : exact({})) }, async (c) => {
    await c.kind('ask'); await c.press('put'); const busy = await c.kind('installing'); const s = await c.kind('ask', 20000);
    check(n, isKind(busy, 'installing') && isKind(s, 'ask') && c.count('install') === 1 && c.count('start') === 0, [busy, s, c.log]);
  })],
  ['after a reload it asks again and installs nothing', (n) => scene({ flag: () => exact({}) }, async (c) => {
    await c.kind('ask'); await c.page.reload(); await sleep(500); await c.draw(); const s = await c.kind('ask'); await sleep(1000);
    check(n, isKind(s, 'ask') && c.count('flag') === 2 && c.count('start') + c.count('install') === 0, [s, c.log]);
  })],
  ['on the desktop: both buttons, and no line about the other PC', (n) => scene({ flag: () => exact({}) }, async (c) => {
    const s = await c.kind('ask'); if (shots) await c.page.shot('office-question-desktop.png'); check(n, isKind(s, 'ask') && s.boxes[0].buttons.join() === 'put,open' && !/It is installed on the PC/.test(s.boxes[0].text), s);
  }, { desktop: true })],
  ['in a browser: where it is installed', (n) => scene({ flag: () => exact({}) }, async (c) => { const s = await c.kind('ask'); check(n, isKind(s, 'ask') && /It is installed on the PC that AionDX runs on/.test(s.boxes[0].text), s); })],
  // the language comes from the app's own settings; until they are there, the page may be in English
  ['in another language', (n) => scene({ flag: () => exact({}), lang: 'de-DE' }, async (c) => { const s = await until(c.look, (x) => isKind(x, 'ask') && !/This preview/.test(x.all)); check(n, isKind(s, 'ask') && /Diese Vorschau braucht OfficeCLI/.test(s.boxes[0].text), s); })],
];

(async () => {
  edge = await startEdge();
  try {
    const todo = CASES.slice();   // the cases don't depend on each other: four at a time in one browser
    const next = async () => { for (let c = todo.shift(); c; c = todo.shift()) { try { await c[1](c[0]); } catch (e) { check(c[0], false, e.message); } } };
    await Promise.all([next(), next(), next(), next()]);
  } finally { await edge.close(); }
  console.log(ran - failed + ' of ' + ran + ' passed');
  process.exit(failed ? 1 : 0);
})();
