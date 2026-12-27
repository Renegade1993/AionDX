#!/usr/bin/env node
/**
 * test-live.js - patch 0033 in the built app: web access is switched on for 127.0.0.1, headless Edge pairs with the code, the page and its
 * live connection work, and the server keeps its limits. Through tools\live-app.js: a throwaway profile, on a desktop nobody sees.
 *
 *   STAGE=<folder holding AionDX.exe> node patches\0033-web-access-guards\test-live.js [--more <file>]
 *
 * The app asks on the desktop before it pairs a browser. Nobody could press that button here, so the test answers it through the main
 * process's own debugging port (127.0.0.1) and checks that the question came. --more: further addresses, as in test.js.
 */
'use strict';
const cp = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { launch, sleep } = require('../../tools/live-app.js');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const STAGE = process.env.STAGE;
if (!STAGE) { console.error('STAGE is not set'); process.exit(2); }
const at = process.argv.indexOf('--more');
const more = at < 0 ? [] : JSON.parse(fs.readFileSync(process.argv[at + 1], 'utf8'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-0033-live-'));

let pass = 0;
let fail = 0;
const check = (name, ok, seen) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '   ' + String(JSON.stringify(seen)).slice(0, 400))); return ok; };
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const until = async (what, ms, look) => { const end = Date.now() + ms; let seen; do { seen = await look(); if (seen) return seen; await sleep(250); } while (Date.now() < end); return null; };

/** A debugging connection (Edge's, or the main process's). */
async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('no debugging connection')); });
  let id = 0;
  const waiting = new Map();
  const events = [];
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (!m.id) { events.push(m); return; }
    const call = waiting.get(m.id);
    waiting.delete(m.id);
    if (call) { if (m.error) call.reject(new Error(m.error.message)); else call.resolve(m.result); }
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    waiting.set(++id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
  return { send, events, close: () => ws.close() };
}
const valueOf = (r) => { if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception || {}).description || r.exceptionDetails.text); return r.result.value; };

async function startEdge() {
  const profile = path.join(work, 'edge');
  const proc = cp.spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio',
    // Edge asks nobody but this test's own server
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-domain-reliability', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir=' + profile, '--remote-debugging-port=0', '--window-size=1200,800', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  const file = path.join(profile, 'DevToolsActivePort');
  if (!await until('Edge', 30000, () => fs.existsSync(file))) throw new Error('Edge did not start');
  await sleep(200);
  const [port, route] = fs.readFileSync(file, 'utf8').split('\n').map((l) => l.trim());
  const c = await connect('ws://127.0.0.1:' + port + route);
  return {
    c,
    async open(url) {
      const { targetId } = await c.send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await c.send('Target.attachToTarget', { targetId, flatten: true });
      const send = (method, params) => c.send(method, params, sessionId);
      await send('Network.enable');
      await send('Page.enable');
      let from = c.events.length;
      await send('Page.navigate', { url });
      return {
        send,
        /** Loads a page. Edge doesn't report the end of the page before it for every live connection, so events count from here on. */
        async load(method, params) { from = c.events.length; await send(method, params); },
        js: async (expression) => valueOf(await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })),
        events: () => c.events.slice(from).filter((e) => e.sessionId === sessionId),
      };
    },
    async close() {
      await Promise.race([c.send('Browser.close').catch(() => {}), sleep(3000)]);
      await Promise.race([new Promise((resolve) => { if (proc.exitCode !== null) resolve(); proc.once('exit', resolve); }), sleep(5000)]);
      if (proc.exitCode === null) proc.kill();
    },
  };
}

function ask(port, url, { method = 'GET', headers = {}, body, wait = 5000 } = {}) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path: url, method, headers, agent: false }, (res) => {
      const parts = [];
      res.on('data', (d) => parts.push(d));
      res.on('error', () => resolve({ status: 0, text: 'cut off' }));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(parts).toString() }));
    });
    req.on('error', (e) => resolve({ status: 0, text: e.code || e.message }));
    req.setTimeout(wait, () => { req.destroy(); resolve({ status: 0, text: 'no answer' }); });
    req.end(body);
  });
}
const short = (r) => r && [r.status, String(r.text).slice(0, 80)];
const isPage = (r) => r.status === 200 && /^text\/html/.test(r.headers['content-type']) && /<div id="root"/.test(r.text) && /no-store/.test(r.headers['cache-control'] || '');

(async () => {
  let app;
  let edge;
  let main;
  try {
    const [cdp, inspect, port] = [await freePort(), await freePort(), await freePort()];
    app = await launch({ stage: STAGE, port: cdp, profile: path.join(work, 'profile'), args: ['--inspect=127.0.0.1:' + inspect], deadlineMs: 300000 });
    if (!await until('the core', 120000, async () => (await app.js('!!(window.__coreCsrfToken && window.__backendPort)')) === true)) throw new Error('the core session never became ready');
    await app.firstRunDone();
    const [target] = await (await fetch('http://127.0.0.1:' + inspect + '/json')).json();
    main = await connect(target.webSocketDebuggerUrl);
    const inMain = async (expression) => valueOf(await main.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, includeCommandLineAPI: true }));
    // the desktop's question: answered with "Confirm", and counted
    await inMain(`(() => { const { dialog } = require('electron'); globalThis.__asked = []; dialog.showMessageBox = async (...a) => { globalThis.__asked.push(a[a.length - 1].message); return { response: 0 }; }; return 1; })()`);
    // the page's own way to the main process
    const bridge = (name, data) => app.js(`new Promise((resolve) => {
      const id = 't' + Math.random().toString(36).slice(2), name = ${JSON.stringify(name)};
      const off = window.electronAPI.on(({ value }) => { const m = typeof value === 'string' ? JSON.parse(value) : value;
        if (m && m.name === 'subscribe.callback-' + name + id) { off(); resolve(m.data); } else if (m && m.name === 'subscribe.error-' + name + id) { off(); resolve({ error: m.data }); } });
      setTimeout(() => { off(); resolve({ error: 'no answer' }); }, 20000);
      window.electronAPI.emit('subscribe-' + name, { id, data: ${JSON.stringify(data === undefined ? null : data)} }); })`);

    const on = await bridge('webui.start', { port, allowRemote: false });
    if (!check('web access starts on the port asked for, without remote access', on && on.port === port && on.allowRemote === false && !on.networkUrl, on)) throw new Error('web access did not start');
    const listening = cp.execFileSync('netstat.exe', ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true }).split(/\r?\n/).filter((l) => l.includes(':' + port + ' ') && /LISTENING/.test(l));
    check('it listens on 127.0.0.1 only', listening.length === 1 && listening[0].includes('127.0.0.1:' + port + ' '), listening);

    for (const url of ['/', '/chat/12', '/assets/gone.js']) { const r = await ask(port, url); check('the page for ' + url, isPage(r), short(r)); }
    const sw = await ask(port, '/sw.js');
    check('sw.js', sw.status === 200 && /javascript/.test(sw.headers['content-type']), short(sw));
    const script = (/src="\.?(\/assets\/[^"]+\.js)"/.exec((await ask(port, '/')).text) || [])[1];
    const file = script ? await ask(port, script) : { status: 0, text: 'no script in the page' };
    check('the page\'s own script', file.status === 200 && /javascript/.test(file.headers['content-type']) && file.text.length > 100000, short(file));
    const early = await ask(port, '/api/settings/client');
    check('nothing from the core before pairing', early.status === 401, short(early));

    // ---- pairing, the way a person does it
    edge = await startEdge();
    // behind a proxy that hands on another host: the page comes, and says why it can't pair
    const proxy = http.createServer((req, res) => {
      const on = http.request({ host: '127.0.0.1', port, path: req.url, method: req.method, headers: { ...req.headers, host: 'inside.example' }, agent: false }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
      on.on('error', () => res.destroy());
      req.pipe(on);
    });
    await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    const outside = await edge.open('http://127.0.0.1:' + proxy.address().port + '/');
    const ready = await until('the field behind the proxy', 60000, () => outside.js(`(() => { const e = [...document.querySelectorAll('input')].filter((i) => i.offsetParent !== null && !/checkbox|radio|password/.test(i.type)); if (e.length !== 1) return false; e[0].focus(); return true; })()`).catch(() => false));
    await outside.send('Input.insertText', { text: 'AAAAAA' });
    await outside.js(`(() => { const i = document.activeElement; const b = i.form && i.form.querySelector('button[type="submit"],button:not([type="button"])') || [...document.querySelectorAll('button')].filter((x) => x.offsetParent !== null && !x.disabled).pop(); if (b) b.click(); return !!b; })()`);
    check('behind a proxy that changes the host, the page says what to do', ready && await until('the reason', 10000, () => outside.js(`document.body.innerText.includes('X-Forwarded-Host')`).catch(() => false)), (await outside.js('document.body.innerText').catch(String)).slice(0, 300));
    proxy.close();
    proxy.closeAllConnections();
    const page = await edge.open('http://127.0.0.1:' + port + '/');
    const field = await until('the field for the code', 60000, () => page.js(`(() => { const e = [...document.querySelectorAll('input')].filter((i) => i.offsetParent !== null && !/checkbox|radio|password/.test(i.type)); if (e.length !== 1) return false; e[0].focus(); return true; })()`).catch(() => false));
    check('the browser asks for the pairing code', field, await page.js('document.body.innerText').catch(String));
    const { code } = await bridge('webui.get-pairing-code');
    check('the desktop shows a code', /^[A-Z0-9]{6}$/.test(code || ''), code ? 'another form' : code);
    await page.send('Input.insertText', { text: code || '' });
    await page.js(`(() => { const i = document.activeElement; const b = i.form && i.form.querySelector('button[type="submit"],button:not([type="button"])') || [...document.querySelectorAll('button')].filter((x) => x.offsetParent !== null && !x.disabled).pop(); if (b) b.click(); return !!b; })()`);
    const up = await until('the app in the browser', 60000, () => page.js(`!!document.querySelector('.layout-content')`).catch(() => false));
    check('paired: the app comes up in the browser', up, (await page.js('document.body.innerText').catch(String)).slice(0, 200));
    const asked = await inMain('globalThis.__asked');
    check('the desktop was asked once', asked.length === 1, asked);
    // only the live connections of the page that is shown: Edge doesn't always report the end of one that belonged to the page before a reload
    const liveOf = (p) => {
      const all = p.events();
      const shown = all.findLastIndex((e) => e.method === 'Page.frameNavigated' && !e.params.frame.parentId);
      const seen = shown < 0 ? [] : all.slice(shown);
      const made = seen.filter((e) => e.method === 'Network.webSocketCreated' && e.params.url.startsWith('ws://127.0.0.1:' + port + '/ws'));
      return made.some((m) => seen.some((e) => e.method === 'Network.webSocketHandshakeResponseReceived' && e.params.requestId === m.params.requestId && e.params.response.status === 101)
        && !seen.some((e) => e.method === 'Network.webSocketClosed' && e.params.requestId === m.params.requestId));
    };
    check('its live connection stands', await until('the live connection', 20000, () => liveOf(page)), page.events().filter((e) => /webSocket/.test(e.method)).map((e) => e.method));
    const inPage = (url, opts) => page.js(`fetch(${JSON.stringify(url)}, ${JSON.stringify(opts || {})}).then(async (r) => ({ status: r.status, text: (await r.text()).slice(0, 80) }), (e) => ({ status: 0, text: String(e) }))`);
    const settings = await inPage('/api/settings/client');
    check('the core answers the browser', settings.status === 200, settings);
    await page.load('Page.reload');
    await sleep(1000);
    check('after a reload it\'s still paired', await until('the app again', 60000, () => page.js(`!!document.querySelector('.layout-content')`).catch(() => false)));

    check('with a live connection again', await until('live', 20000, () => liveOf(page)), page.events().filter((e) => /webSocket/.test(e.method)).map((e) => e.method));

    // ---- a page from another address, in the browser that is paired, gets nothing; the server's own page gets the core's answers
    const other = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<title>another page</title><p>another page'); });
    await new Promise((resolve) => other.listen(0, '127.0.0.1', resolve));
    const from = await edge.open('http://127.0.0.1:' + other.address().port + '/');
    await until('the other page', 10000, () => from.js(`document.title === 'another page'`).catch(() => false));
    /** What the server answers this page, also where the page itself may not see it: the browser's own record. */
    const answered = async (p, method, url, more) => {
      const before = p.events().length;
      await p.js(`fetch(${JSON.stringify('http://127.0.0.1:' + port + url)}, ${JSON.stringify({ method, credentials: 'include', ...more })}).then(() => 1, () => 0)`);
      return until('the answer', 5000, () => {
        const seen = p.events().slice(before);
        const sent = seen.find((e) => e.method === 'Network.requestWillBeSent' && e.params.request.method === method && e.params.request.url.endsWith(url));
        const got = sent && seen.find((e) => /^Network.responseReceived/.test(e.method) && e.params.requestId === sent.params.requestId);
        return got && (got.params.statusCode || got.params.response.status);
      });
    };
    const live = (p) => p.js(`new Promise((resolve) => { const w = new WebSocket('ws://127.0.0.1:${port}/ws'); w.onopen = () => { w.close(); resolve('open'); }; w.onerror = () => resolve('refused'); setTimeout(() => resolve('no answer'), 5000); })`);
    const text = { mode: 'no-cors', headers: { 'content-type': 'text/plain' }, body: '{}' };
    for (const [name, method, url, more] of [['reads the settings', 'GET', '/api/settings/client', {}], ['sends something', 'POST', '/api/not-there', text], ['pairs', 'POST', '/auth/pair', text]]) {
      const status = await answered(from, method, url, more);
      check(`another page ${name}: 403`, status === 403, status);
    }
    const theirs = await live(from);
    check('another page gets no live connection', theirs === 'refused', theirs);
    const ours = [await answered(page, 'GET', '/api/settings/client', {}), await answered(page, 'POST', '/api/not-there', text), await live(page)];
    check('the server\'s own page reads, sends and gets a live connection', ours[0] === 200 && ours[1] > 0 && ours[1] !== 403 && ours[2] === 'open', ours);
    other.close();
    other.closeAllConnections();

    // ---- the limits
    for (let i = 0; i < 5; i++) await inPage('/api/settings/client');
    await sleep(500);
    const backend = await app.js('window.__backendPort');
    const kept = await inMain(`Object.entries(require('node:http').globalAgent.freeSockets).filter(([k]) => k.includes(':${Number(backend)}:')).reduce((n, [, s]) => n + s.length, 0)`);
    check('no connection to the core is kept for another request', kept === 0, kept);
    const post = (body, headers) => ask(port, '/auth/pair', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });
    const big = await post(JSON.stringify({ code: 'AAAAAA', more: 'x'.repeat(100000) }));
    check('a pairing request over 16 KB is refused', big.status === 413 || big.text === 'ECONNRESET', short(big)); // the answer can be lost while the rest is still being sent
    const announced = await new Promise((resolve) => {
      let got = '';
      const s = net.connect(port, '127.0.0.1', () => s.write('POST /auth/pair HTTP/1.1\r\nHost: x\r\nContent-Length: 100000\r\n\r\n'));
      const end = () => { s.destroy(); resolve(got); };
      s.on('data', (d) => { got += d; });
      s.on('close', end);
      s.on('error', end);
      setTimeout(end, 3000);
    });
    check('one that announces more than 16 KB gets 413 at once', announced.startsWith('HTTP/1.1 413'), announced.slice(0, 60));
    const no = await post('not JSON');
    check('400 for one that is no JSON', no.status === 400, short(no));
    const wrong = await post('{"code":"AAAAAA"}');
    check('a wrong code doesn\'t pair', wrong.status === 200 && /"(invalid|expired)"/.test(wrong.text), short(wrong));
    const get = await ask(port, '/login');
    check('/login takes only POST', get.status === 405, short(get));
    // ---- signing out in this browser ends its live connection; a connection without a browser behind it tells the server's side
    const cookie = (await page.send('Network.getCookies', { urls: ['http://127.0.0.1:' + port + '/'] })).cookies.map((c) => c.name + '=' + c.value).join('; ');
    const hold = () => new Promise((resolve) => {
      const h = { got: '', ended: false };
      const s = net.connect(port, '127.0.0.1', () => s.write('GET /ws HTTP/1.1\r\nHost: 127.0.0.1:' + port + '\r\nCookie: ' + cookie + '\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ' + Buffer.alloc(16).toString('base64') + '\r\n\r\n'));
      s.on('data', (d) => { h.got += d.toString('latin1'); resolve(h); });
      s.on('error', () => {});
      s.on('close', () => { h.ended = true; resolve(h); });
      setTimeout(() => resolve(h), 5000);
      h.end = () => s.destroy();
    });
    const own = await hold();
    check('a live connection of its session stands too', own.got.startsWith('HTTP/1.1 101') && !own.ended, own.got.slice(0, 40));
    const out = await inPage('/auth/logout', { method: 'POST' });
    const after = await inPage('/api/settings/client');
    check('signed out: the core no longer answers the browser', out.status === 200 && after.status === 401, [out, after]);
    check('and its live connections have ended', await until('the end', 3000, () => own.ended && !liveOf(page)), [own.ended, liveOf(page)]);
    own.end();

    // ---- switching web access off cuts a paired browser off
    await page.load('Page.navigate', { url: 'http://127.0.0.1:' + port + '/' });
    await until('the field again', 60000, () => page.js(`(() => { const e = [...document.querySelectorAll('input')].filter((i) => i.offsetParent !== null && !/checkbox|radio|password/.test(i.type)); return e.length === 1; })()`).catch(() => false));
    const second = await bridge('webui.get-pairing-code');
    const pairedAgain = await inPage('/auth/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: second.code || '' }) });
    await page.load('Page.reload');
    check('paired again, with its live connection', /approved/.test(pairedAgain.text) && await until('live', 60000, () => liveOf(page)), pairedAgain.status);
    const begunOff = Date.now();
    const offAnswer = await Promise.race([bridge('webui.stop'), sleep(8000).then(() => 'no answer')]);
    const took = Date.now() - begunOff;
    check('web access is off within two seconds', offAnswer !== 'no answer' && took < 2000, [offAnswer, took]);
    check('and the paired browser is cut off', await until('the end', 3000, () => !liveOf(page)), liveOf(page));
    const standing = cp.execFileSync('netstat.exe', ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true }).split(/\r?\n/).filter((l) => l.includes('127.0.0.1:' + port + ' ') && /ESTABLISHED/.test(l));
    check('Windows knows no open connection to it either', standing.length === 0, standing);
    const back = await bridge('webui.start', { port, allowRemote: false });
    check('and on again', back && back.port === port && isPage(await ask(port, '/')), back);

    // ---- last, because an app that hangs answers nothing afterwards
    for (const [name, url, status] of [['long', '/' + 'a'.repeat(3000), 200], ['with many parts', '/a'.repeat(1500), 200], ...more]) {
      const begun = Date.now();
      const r = await ask(port, url);
      const next = await ask(port, '/', { wait: 2000 });
      if (!check(`an address ${name}: ${status} in under two seconds, and the page for the next one`, r.status === status && isPage(next) && Date.now() - begun < 2000, [short(r), short(next)])) break;
    }
    const off = await Promise.race([bridge('webui.stop'), sleep(8000).then(() => 'no answer')]);
    const gone = await ask(port, '/', { wait: 2000 });
    check('switched off, nothing listens any more', gone.text === 'ECONNREFUSED', [off, short(gone)]);
  } catch (e) {
    check('the run itself', false, String((e && e.stack) || e));
  } finally {
    if (main) main.close();
    if (edge) await edge.close().catch((e) => console.log('Edge: ' + e.message));
    if (app) await app.close().catch((e) => check('the app was closed cleanly', false, e.message));
    // Windows can hold a file for a moment longer; that says nothing about the app
    try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch (e) { console.log(`left behind: ${work} (${e.code})`); }
  }
  console.log(`${pass} of ${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
