'use strict';
// node patches/0037-quiet-start/test-page.js <folder with the app's out/, unpacked>
// The app's own forms for a model provider, in headless Edge against a small stand-in for the core. The test types and clicks as a person does, and the
// stand-in writes down what the page asks the core to contact. It contacts nothing itself, and Edge finds no address but this PC's own.
// Every case runs with the patch and without it. All addresses and keys here are made up.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const { spawn } = require('node:child_process');
const { patchPage, PAGE_EDITS, PAGE, mark } = require('./apply.js');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const root = path.resolve(process.argv[2], 'out', 'renderer'), CHUNK = path.basename(PAGE);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const QUIET_MS = 1800;   // the protocol test waits one second after the last change

let plain = fs.readFileSync(path.join(root, 'assets', CHUNK), 'utf8');
if (plain.includes(mark)) for (const [from, to] of [...PAGE_EDITS].reverse()) plain = plain.replace(to, () => from);
// the two forms, handed to the test: they open as the page opens them
const HOOK = '}}),j=e.createElement(e.Fragment,null,';
if (plain.split(HOOK).length !== 2) throw Error('the page looks different');
const chunks = [plain, patchPage(plain)].map((s) => s.replace(HOOK, () => '}}),dxForms=(window.__forms={add:F,edit:T}),j=e.createElement(e.Fragment,null,'));
if (chunks[0].includes(mark) || !chunks[1].includes(mark)) throw Error('the two pages are not one without and one with the patch');

function startServer(chunk) {
  const asked = [];
  const answer = (route, body) => {
    if (route === '/api/auth/status' || route === '/auth/status') return { success: true, mode: 'password', authenticated: true, is_authenticated: true, user: { id: 'u1', username: 'tester' } };
    if (route === '/api/providers/fetch-models') {
      asked.push(['models', body.platform, body.base_url, body.api_key]);
      return { success: true, data: { models: ['model-one', 'model-two'], ...(/\/almost$/.test(body.base_url || '') ? { fixed_base_url: body.base_url.replace(/almost$/, 'right') } : {}) } };
    }
    if (route === '/api/providers/detect-protocol') {
      asked.push(['test', '', body.base_url, body.api_key]);
      const other = body.api_key === 'key-other';
      return { success: true, data: { success: true, protocol: other ? 'anthropic' : 'openai', ...(other ? { suggestion: { type: 'switch_platform', suggestedPlatform: 'Anthropic', message: 'other platform' } } : {}) } };
    }
    if (/^\/api\/settings|\/(ensure|active-lease)$/.test(route)) return { success: true, data: {} };
    if (route === '/api/conversations') return { success: true, data: { items: [], total: 0, has_more: false } };
    return { success: true, data: [] };
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (code, body, type) => { res.writeHead(code, { 'Content-Type': type ?? 'application/json', 'Cache-Control': 'no-store' }); res.end(body); };
    if (/^\/(api|auth)\//.test(url.pathname)) {
      const parts = [];
      req.on('data', (d) => parts.push(d)).on('end', () => { let body = {}; try { body = JSON.parse(Buffer.concat(parts).toString('utf8')) || {}; } catch { /* no body */ } send(200, JSON.stringify(answer(url.pathname, body))); });
      return;
    }
    const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname);
    if (url.pathname === '/sw.js' || !file.startsWith(root + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(404, '');
    let data = fs.readFileSync(file);
    if (path.basename(file) === CHUNK) data = chunk;
    if (file.endsWith('index.html')) {
      data = data.toString('utf8').replace(/<meta[^>]*Content-Security-Policy[^>]*>/i, '').replace(/<script src="\.\/aiondx-[^>]*><\/script>/g, '')
        .replace('<head>', "<head><script>localStorage.setItem('onboarding.openingGuideSeen_v1', 'true')</script>");
    }
    send(200, data, TYPES[path.extname(file)] ?? 'application/octet-stream');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ asked, port: server.address().port, close() { server.closeAllConnections(); server.close(); } })));
}

async function startEdge() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-0037-page-'));
  const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-domain-reliability', '--disable-features=msImplicitSignin', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
    '--user-data-dir=' + profile, '--remote-debugging-port=0', '--window-size=1200,1000', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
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
      const on = (method, params) => send(method, params, sessionId);
      await on('Emulation.setFocusEmulationEnabled', { enabled: true });
      return {
        async js(expression) {
          const r = await on('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
          if (r.exceptionDetails) throw Error((r.exceptionDetails.exception || {}).description || r.exceptionDetails.text);
          return r.result.value;
        },
        async press(x, y) { for (const type of ['mousePressed', 'mouseReleased']) await on('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); },
        async type(text) { for (const c of text) { await on('Input.insertText', { text: c }); await sleep(40); } },
        async tab() { for (const type of ['rawKeyDown', 'keyUp']) await on('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }); },
      };
    },
    async close() {
      await send('Browser.close').catch(() => {});
      await Promise.race([new Promise((resolve) => proc.once('exit', resolve)), sleep(5000)]);
      try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { console.log('left behind: ' + profile); }
    },
  };
}

// Waits for something to be seen; the last look is returned either way.
async function until(look, good, ms = 20000) {
  const end = Date.now() + ms;
  let seen;
  do { seen = await Promise.resolve().then(look).catch(() => null); if (seen && good(seen)) return seen; await sleep(100); } while (Date.now() < end);
  return seen;
}

const SAVED = { id: 'p1', name: 'Saved one', platform: 'custom', base_url: 'https://saved.example/v1', api_key: 'key-saved', models: ['model-one'] };
const SEEN = '(e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }';

(async () => {
  let failed = 0, ran = 0;
  const check = (name, ok, seen) => { ran++; if (!ok) failed++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  ' + JSON.stringify(seen))); };
  const servers = [await startServer(chunks[0]), await startServer(chunks[1])], edge = await startEdge();

  async function cases(patched, server) {
    const w = patched ? 'with the patch, ' : 'without it, ', { asked } = server;
    const page = await edge.open('http://127.0.0.1:' + server.port + '/#/settings/model');
    const up = await until(() => page.js('({ ready: !!window.__forms })'), (s) => s.ready, 60000);
    if (!up || !up.ready) throw Error(w + 'the page did not start');
    const find = (css) => `[...document.querySelectorAll('.arco-modal ${css}')].filter(${SEEN})[0]`;
    const URLS = '#base_url_input', KEYS = '#api_key_input', MODELS = '#model_input';
    const click = async (css) => {
      const at = await until(() => page.js(`(() => { const e = ${find(css)}; if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`), (p) => p.x > 0);
      if (!at) throw Error(w + 'not found: ' + css + ' in ' + await page.js(`JSON.stringify([...document.querySelectorAll('.arco-modal input, .arco-modal textarea, .arco-modal .arco-select-view')].map((e) => [e.tagName, e.id, (${SEEN})(e), (e.value || e.innerText || '').slice(0, 30)]))`));
      await page.press(at.x, at.y);
      await sleep(150);
    };
    // a press on the form's empty edge: what a person does to leave a field
    const leave = async () => {
      const at = await page.js(`(() => { const r = ${find('.arco-modal-content')}.getBoundingClientRect(); return { x: r.x + 5, y: r.y + 5 }; })()`);
      await page.press(at.x, at.y);
      await sleep(150);
      if (await page.js(`/INPUT|TEXTAREA/.test(document.activeElement.tagName)`)) throw Error(w + 'the field was not left');
    };
    const pick = async (text) => {   // an entry of the open list
      const ok = await until(() => page.js(`(() => { const e = [...document.querySelectorAll('.arco-select-option')].filter(${SEEN}).find((x) => x.innerText.trim() === ${JSON.stringify(text)}); if (!e) return null; e.click(); return { ok: 1 }; })()`), (s) => s.ok);
      if (!ok) throw Error(w + 'not in the list: ' + text);
      await sleep(150);
    };
    const value = (css) => page.js(`(${find(css)} || {}).value`);
    const opened = () => page.js(`[...document.querySelectorAll('.arco-select-option')].filter(${SEEN}).map((x) => x.innerText.trim())`);
    const close = async () => {
      await page.js('window.__forms.add.close(); window.__forms.edit.close(); 0');
      await until(() => page.js(`({ n: [...document.querySelectorAll('.arco-modal')].filter(${SEEN}).length })`), (s) => s.n === 0);
      await sleep(300);
      asked.length = 0;
    };
    const add = async (link) => {
      asked.length = 0;
      // the form can be asked for a moment before the page has it in place; it's asked for again then
      for (let i = 0; i < 10; i++) {
        await page.js(`window.__forms.add.open(${JSON.stringify(link ? { deepLinkData: link } : { deepLinkData: null })}); 0`);
        if ((await until(() => page.js(`({ ok: !!${find(KEYS)} })`), (s) => s.ok, 3000) || {}).ok) break;
      }
      await sleep(500);
    };
    const all = (want) => asked.length > 0 && asked.every((a) => want.includes(a[2] + ' ' + a[3]));
    const has = (kind, url, key) => asked.some((a) => a[0] === kind && a[2] === url && a[3] === key);
    const settled = async (good) => { await until(() => ({ asked }), good); await sleep(QUIET_MS); };

    // 1. A new provider, typed in
    const A = 'https://models.example/v1';
    await add();
    await click(URLS); await page.type(A);
    await click(KEYS); await page.type('key-one'); await sleep(QUIET_MS);
    check(w + 'typing the address and the key' + (patched ? ' contacts nothing' : ' contacts the address with parts of the key (control)'), patched ? asked.length === 0 : asked.some((a) => a[3] && a[3] !== 'key-one'), asked);
    asked.length = 0; await page.tab();
    await settled(() => has('models', A, 'key-one') && (!patched || has('test', A, 'key-one')));
    check(w + 'leaving the field loads the list with what stands there', has('models', A, 'key-one') && all([A + ' key-one']), asked);
    if (patched) {
      check(w + 'and tests the protocol once', asked.filter((a) => a[0] === 'test').length === 1 && asked.filter((a) => a[0] === 'models').length === 1, asked);
      await click(MODELS);
      const list = await until(opened, (l) => l.includes('model-one'));
      check(w + 'the list shows the provider\'s models', list && list.includes('model-one') && list.includes('model-two'), list);
      await leave();
      asked.length = 0; await click(KEYS); await page.type('x'); await sleep(QUIET_MS);
      check(w + 'typing on contacts nothing', asked.length === 0 && /x/.test(await value(KEYS)), asked);
      const now = await value(KEYS);
      await leave(); await settled(() => has('models', A, now) && has('test', A, now));
      check(w + 'leaving it again uses the new key', has('models', A, now) && has('test', A, now) && all([A + ' ' + now]), asked);

      // the platform chosen last: its address is another one
      asked.length = 0; await click('.arco-select-view'); await pick('OpenAI'); await sleep(QUIET_MS);
      check(w + 'choosing another platform contacts nothing by itself', asked.length === 0, asked);
      await click(MODELS); await settled(() => has('models', 'https://api.openai.com/v1', now));
      check(w + 'opening the list of models loads it from the new platform', has('models', 'https://api.openai.com/v1', now) && all(['https://api.openai.com/v1 ' + now]), asked);
    }
    await close();

    // 2. A link that fills in the form
    const L = 'https://link.example/v1';
    await add({ platform: 'custom', base_url: L, api_key: 'key-link' }); await sleep(QUIET_MS);
    check(w + 'a link that fills in the form' + (patched ? ' contacts nothing by itself' : ' contacts the address at once (control)'), patched ? asked.length === 0 && await value(KEYS) === 'key-link' : has('models', L, 'key-link'), asked);
    if (patched) { await click(MODELS); await settled(() => has('models', L, 'key-link')); check(w + 'opening the list of models then loads it', has('models', L, 'key-link') && all([L + ' key-link']), asked); }
    await close();

    // 3. The core finds the right address. Without the patch that is after the first letter of the key, so the old address never meets the whole key
    const N = 'https://fix.example/almost', R = 'https://fix.example/right';
    await add(); await click(URLS); await page.type(N); await click(KEYS); await page.type('key-fix'); await page.tab();
    await settled(() => has('models', R, 'key-fix'));
    check(w + 'an address the core corrects stands in the form, and the list comes from there', await value(URLS) === R && (!patched || has('models', N, 'key-fix')) && has('models', R, 'key-fix'), [await value(URLS), asked]);
    await close();

    // 4. The button that changes the platform after the test
    await add(); await click(URLS); await page.type(A); await click(KEYS); await page.type('key-other'); await page.tab();
    await until(() => page.js(`({ ok: !!${find('form button.shrink-0')} })`), (s) => s.ok); await sleep(300);
    asked.length = 0; await click('form button.shrink-0'); await settled(() => has('models', A, 'key-other'));
    check(w + 'the button for the other platform loads the list for it', asked.some((a) => a[0] === 'models' && a[1] !== 'custom' && a[2] === A && a[3] === 'key-other'), asked);
    await close();

    // 5. A provider that is there
    const S = SAVED.base_url, K = SAVED.api_key;
    await page.js(`window.__forms.edit.open({ data: window.__saved = window.__saved || ${JSON.stringify(SAVED)} }); 0`); await settled(() => has('models', S, K));
    check(w + 'editing starts with the saved values', has('models', S, K) && all([S + ' ' + K]), asked);
    asked.length = 0; await click(KEYS); await page.type('yz'); await sleep(QUIET_MS);
    const typed = await value(KEYS);
    check(w + 'typing its key' + (patched ? ' contacts nothing' : ' contacts the address (control)'), typed !== K && (patched ? asked.length === 0 : asked.length > 0), asked);
    asked.length = 0; await leave(); await sleep(200);
    if (patched) { await settled(() => has('models', S, typed)); check(w + 'leaving the key loads the list with it', has('models', S, typed) && all([S + ' ' + typed]), asked); }
    asked.length = 0; await click(URLS); await page.type('q'); await sleep(QUIET_MS);
    const moved = await value(URLS);
    check(w + 'typing its address' + (patched ? ' contacts nothing' : ' contacts it (control)'), moved !== S && (patched ? asked.length === 0 : asked.length > 0), asked);
    asked.length = 0; await leave(); await settled(() => has('models', moved, typed));
    check(w + 'leaving the address loads the list from it', has('models', moved, typed) && all([moved + ' ' + typed]), asked);
    // cancelled and opened again: the saved values, not the ones left before
    await close();
    await page.js(`window.__forms.edit.open({ data: window.__saved = window.__saved || ${JSON.stringify(SAVED)} }); 0`); await settled(() => has('models', S, K));
    const shown = [await value(URLS), await value(KEYS)], same = shown[0] === S && shown[1] === K;
    if (patched) check(w + 'after Cancel the same provider starts with its saved values again, in the fields and for the list', same && has('models', S, K) && all([S + ' ' + K]), [shown, asked]);
    else console.log('NOTE  ' + w + 'after Cancel the fields ' + (same ? 'show the saved values' : 'still show what was typed'));
    await close();
  }

  try {
    // the two pages don't depend on each other
    for (const r of await Promise.allSettled([cases(false, servers[0]), cases(true, servers[1])])) if (r.status === 'rejected') check('the run went to its end', false, r.reason.message);
  } finally { await edge.close(); servers.forEach((s) => s.close()); }
  console.log(ran - failed + ' of ' + ran + ' passed');
  process.exit(failed ? 1 : 0);
})();
