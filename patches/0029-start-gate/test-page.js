'use strict';
// node patches/0029-start-gate/test-page.js <folder with the app's out/, unpacked>
// The app's own preload and page in headless Edge, with a small stand-in for Electron and the core. "Ready" comes at a chosen moment.
// Every case runs with the patch and without it, so the fault has to show up each time.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { patchPreload, patchPage } = require('./apply.js');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const out = path.resolve(process.argv[2], 'out');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2' };

// Runs before the preload. Of the values the preload hands over, only the core's are kept: the page then signs in like a browser.
function electronStandIn() {
  const when = new URLSearchParams(location.search).get('ready'), handlers = {};
  let state = { status: when === 'before' ? 'ready' : 'provisioning' };
  const ready = () => {
    state = { status: 'ready', coreUserId: 'u1' };
    for (const f of handlers['core-user-state-changed'] ?? []) f({}, structuredClone(state));
  };
  const ipcRenderer = {
    sendSync: name => name === 'get-core-user-state' ? structuredClone(state) : null,
    on: (name, f) => (handlers[name] ??= []).push(f),
    off() {}, removeListener() {}, send() {}, invoke: async () => null, postMessage() {}, sendToHost() {},
  };
  const contextBridge = { exposeInMainWorld: (name, value) => { if (name.startsWith('__core')) window[name] = value; } };
  window.require = () => ({ ipcRenderer, contextBridge, webUtils: {}, webFrame: {} });
  window.heard = 0;
  localStorage.setItem('onboarding.openingGuideSeen_v1', 'true');   // else the first-run guide of the stock app covers the page
  const listen = window.addEventListener;
  window.addEventListener = function (name, ...rest) {
    if (name === 'core-user-state-changed' && !window.heard++) {
      if (when === 'between') ready();          // the page has its first value and doesn't listen yet
      if (when === 'after') setTimeout(ready, 500);
    }
    return listen.call(this, name, ...rest);
  };
}

function startServer(patched) {
  const answer = route => {
    if (route === '/api/auth/status' || route === '/auth/status') return { success: true, mode: 'password', authenticated: true, is_authenticated: true, user: { id: 'u1', username: 'tester' } };
    if (/^\/api\/settings|\/(ensure|active-lease)$/.test(route)) return { success: true, data: {} };
    if (route === '/api/conversations') return { success: true, data: { items: [], total: 0, has_more: false } };
    return { success: true, data: [] };
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (code, body, type) => { res.writeHead(code, { 'Content-Type': type ?? 'application/json', 'Cache-Control': 'no-store' }); res.end(body); };
    if (/^\/(api|auth)\//.test(url.pathname)) return send(200, JSON.stringify(answer(url.pathname)));
    if (url.pathname === '/preload.js') {
      const preload = fs.readFileSync(path.join(out, 'preload', 'index.js'), 'utf8');
      return send(200, '(' + electronStandIn + ')();(() => {const process={env:{}};' + (patched ? patchPreload(preload) : preload) + '\n})()', 'text/javascript');
    }
    const file = path.join(out, 'renderer', url.pathname === '/' ? 'index.html' : url.pathname);
    if (url.pathname === '/sw.js' || !file.startsWith(out) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(404, '');
    let data = fs.readFileSync(file);
    if (patched && file.endsWith('index-S6lvnzMQ.js')) data = patchPage(data.toString('utf8'));
    if (file.endsWith('index.html')) {
      data = data.toString('utf8').replace(/<meta[^>]*Content-Security-Policy[^>]*>/i, '').replace(/<script src="\.\/aiondx-[^>]*><\/script>/g, '')
        .replace('<head>', '<head><script src="/preload.js"></script>');
    }
    send(200, data, TYPES[path.extname(file)] ?? 'application/octet-stream');
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function startEdge() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-0029-page-'));
  const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio',
    '--user-data-dir=' + profile, '--remote-debugging-port=0', '--window-size=1200,800', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 300 && !fs.existsSync(portFile); i++) await sleep(100);
  await sleep(100);
  const [port, route] = fs.readFileSync(portFile, 'utf8').split('\n').map(line => line.trim());
  const ws = new WebSocket('ws://127.0.0.1:' + port + route);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(Error('Edge does not answer')); });
  let id = 0;
  const waiting = new Map();
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data), call = waiting.get(m.id);
    waiting.delete(m.id);
    if (call) m.error ? call.reject(Error(m.error.message)) : call.resolve(m.result);
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    waiting.set(++id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
  return {
    async open(url) {
      const { targetId } = await send('Target.createTarget', { url, newWindow: true });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      return {
        js: async expression => (await send('Runtime.evaluate', { expression, returnByValue: true }, sessionId)).result.value,
        close: () => send('Target.closeTarget', { targetId }),
      };
    },
    async close() {
      await send('Browser.close').catch(() => {});
      await Promise.race([new Promise(resolve => proc.once('exit', resolve)), sleep(5000)]);
      try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch (e) { console.log('left behind: ' + profile); }
    },
  };
}

const LOOK = `({ heard: window.heard, app: !!document.querySelector('.layout-content'), spinner: !!document.querySelector('#root .arco-spin'),
  first: (window.__coreUserState || {}).status, now: window.__coreUserStateNow ? window.__coreUserStateNow().status : null })`;

(async () => {
  let failed = 0;
  const check = (name, ok, seen) => { if (!ok) failed++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  ' + JSON.stringify(seen))); };
  const edge = await startEdge(), servers = [await startServer(false), await startServer(true)];
  // [when "ready" comes, whether the app has to come up without the patch and with it]
  const cases = [['before', true, true], ['after', true, true], ['between', false, true], ['never', false, false]];
  try {
    await Promise.all(cases.flatMap(([when, ...up]) => servers.map(async (server, patched) => {
      const page = await edge.open('http://127.0.0.1:' + server.address().port + '/?ready=' + when);
      let seen, gate = 0;
      for (let i = 0; i < 300; i++) {
        seen = await page.js(LOOK).catch(() => null);
        // stuck: the gate listens and has shown its circle for five seconds
        if (seen?.app || (seen?.heard && seen.spinner && ++gate > 50)) break;
        await sleep(100);
      }
      const name = (patched ? 'with the patch, ' : 'without it, ') + '"ready" ' + when + (when === 'between' ? ' the first value and the listener' : '');
      check(name + ': ' + (up[patched] ? 'the app comes up' : 'the circle stays'), up[patched] ? seen?.app : seen?.spinner && !seen.app, seen);
      if (patched && when === 'between') check('the page can ask for the newest state later', seen?.first === 'provisioning' && seen.now === 'ready', seen);
      await page.close();
    })));
  } finally { await edge.close(); servers.forEach(server => { server.closeAllConnections(); server.close(); }); }
  console.log(failed ? failed + ' failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})();
