#!/usr/bin/env node
// test-browser.js (patch 0026): the connector's rules on a temporary data folder with a stand-in extension, then the real extension in a
// headless Edge with a throwaway profile, driving a page served here. Nothing of the user's browsers is touched.
//   node test-browser.js [--no-browser]
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const M = require('./aiondx-browser-main.js');

let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + String(detail).slice(0, 600) + ']')); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-browser-test-'));

function request(port, method, url, body, headers) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? '' : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port, method, path: url, headers: Object.assign({ 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }, headers || {}) }, (res) => {
      let out = ''; res.on('data', (d) => { out += d; });
      res.on('end', () => { let j = null; try { j = JSON.parse(out); } catch (e) { j = null; } resolve({ status: res.statusCode, body: j }); });
    });
    req.on('error', reject);
    req.end(data);
  });
}

async function unit() {
  const data = path.join(root, 'data');
  const svc = M.create({ dataDir: () => data, ports: [0], pollMs: 800, answerMs: 4000 });
  try {
    let r = await svc.ui({ op: 'status' });
    check('nothing paired: the server is not started', r.ok && !r.port && !r.browsers.length, JSON.stringify(r));
    const pair = await svc.ui({ op: 'pair' });
    check('pairing gives a six-digit code and a port', pair.ok && /^\d{6}$/.test(pair.code) && pair.port > 0, JSON.stringify(pair));
    const port = pair.port, ext = { Origin: 'chrome-extension://abc' };
    r = await request(port, 'POST', '/ext/pair', { code: '000000', name: 'x' }, ext);
    check('a wrong code is refused', r.status === 403, r.status);
    r = await request(port, 'POST', '/ext/pair', { code: pair.code, name: 'x' }, { Origin: 'https://example.com' });
    check('a web page is refused', r.status === 403, r.status);
    r = await request(port, 'POST', '/ext/pair', { code: pair.code, name: 'x' }, { Host: 'example.com:' + port });
    check('another host name is refused', r.status === 403, r.status);
    r = await request(port, 'POST', '/ext/pair', { code: pair.code, name: 'Opera GX' }, ext);
    check('the right code pairs the browser', r.status === 200 && r.body.token && r.body.name === 'Opera GX', JSON.stringify(r.body));
    const token = r.body.token, id = r.body.id;
    r = await request(port, 'POST', '/ext/pair', { code: pair.code, name: 'y' }, ext);
    check('a code works once', r.status === 403, r.status);
    // the stand-in extension answers every command with its action
    let stop = false;
    const pump = (async () => {
      while (!stop) {
        const p = await request(port, 'GET', '/ext/poll', undefined, Object.assign({ Authorization: 'Bearer ' + token }, ext)).catch(() => null);
        if (p && p.body && p.body.command) await request(port, 'POST', '/ext/result', { id: p.body.command.id, ok: true, value: { did: p.body.command.action } }, Object.assign({ Authorization: 'Bearer ' + token }, ext));
      }
    })();
    const secret = svc.load().secret;
    const agent = (b, s) => request(port, 'POST', '/agent', b, { 'x-aiondx-browser-secret': s === undefined ? secret : s });
    const me = { lane: 'team:t1:s1', account: 'claude:a1' };
    r = await agent(Object.assign({ action: 'tabs' }, me));
    check('without a grant the chat has no browser', r.body && r.body.ok === false && /no browser access/.test(r.body.error), JSON.stringify(r.body));
    r = await agent(Object.assign({ action: 'tabs' }, me), 'nope');
    check('a wrong secret is refused', r.status === 401, r.status);
    r = await request(port, 'POST', '/agent', Object.assign({ action: 'tabs' }, me), { 'x-aiondx-browser-secret': secret, Origin: 'chrome-extension://abc' });
    check('the extension cannot act as an agent', r.status === 403, r.status);
    r = await request(port, 'POST', '/agent', { action: 'grant', browser: id, lane: me.lane, account: me.account }, { 'x-aiondx-browser-secret': secret });
    check('an agent cannot grant access', r.body && r.body.ok === false && !svc.load().grants.length, JSON.stringify(r.body));
    r = await svc.ui({ op: 'grant', lane: me.lane, account: me.account, browser: id });
    check('the window grants it', r.ok && r.grants.length === 1, JSON.stringify(r));
    r = await agent(Object.assign({ action: 'tabs' }, me));
    check('and the granted chat uses it', r.body.ok && r.body.value.did === 'tabs' && r.body.browser === 'Opera GX', JSON.stringify(r.body));
    r = await agent({ action: 'tabs', lane: me.lane, account: 'claude:a2' });
    check('another account in the same lane has no access', r.body.ok === false, JSON.stringify(r.body));
    r = await agent({ action: 'tabs', lane: 'team:t1:s2', account: me.account });
    check('nor another lane on the same account', r.body.ok === false, JSON.stringify(r.body));
    r = await svc.ui({ op: 'revoke', lane: me.lane, account: me.account, browser: id });
    r = await agent(Object.assign({ action: 'tabs' }, me));
    check('revoking ends it', r.body.ok === false, JSON.stringify(r.body));
    stop = true;
    r = await svc.ui({ op: 'remove', browser: id });
    check('removing a browser forgets it', r.ok && !r.browsers.length && !r.grants.length, JSON.stringify(r));
    await pump;
  } finally { svc.stop(); }
}

const EDGE = process.env.CONNECTOR_BROWSER || ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find((p) => fs.existsSync(p));

async function browser() {
  if (!EDGE) { console.log('SKIP  no Edge on this PC: the extension was not run'); return; }
  const data = path.join(root, 'data2');
  const svc = M.create({ dataDir: () => data, ports: [47870, 47871, 47872] });
  const site = http.createServer((q, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<title>Test page</title><h1>Orders</h1><input id="name" placeholder="Your name"><input type="password" placeholder="Password"><button onclick="document.getElementById(\'out\').textContent=\'Saved \'+document.getElementById(\'name\').value">Save</button><p id="out"></p>');
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + site.address().port + '/';
  const profile = path.join(root, 'edge');
  const dbg = 9451;
  const edge = spawn(EDGE, ['--headless=new', '--remote-debugging-port=' + dbg, '--user-data-dir=' + profile, '--no-first-run', '--disable-extensions-except=' + path.join(__dirname, 'extension'),
    '--load-extension=' + path.join(__dirname, 'extension'), '--window-size=1200,800', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  const kill = () => { try { edge.kill(); } catch (e) { /* gone */ } };
  const deadline = setTimeout(() => { console.log('FAIL  the browser test ran past 90 s'); kill(); process.exit(1); }, 90000);
  try {
    const connect = (wsUrl) => new Promise((resolve) => {
      const ws = new WebSocket(wsUrl);
      let n = 0; const waiting = new Map();
      ws.onmessage = (m) => { const j = JSON.parse(m.data); if (j.id && waiting.has(j.id)) { waiting.get(j.id)(j); waiting.delete(j.id); } };
      const call = (method, params) => new Promise((ok) => { const id = ++n; waiting.set(id, ok); ws.send(JSON.stringify({ id, method, params: params || {} })); });
      ws.onopen = () => resolve({ js: async (e) => { const r = await call('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); return r.result && r.result.result ? r.result.result.value : r; }, ws });
    });
    // Edge brings extensions of its own, and one of them has a background.js too: ours is told by its name.
    const ours = require('./extension/manifest.json').name;
    let targets = [], sw = null, w = null;
    for (let i = 0; i < 40 && !sw; i++) {
      await sleep(500);
      targets = await new Promise((r) => http.get('http://127.0.0.1:' + dbg + '/json/list', (res) => { let o = ''; res.on('data', (d) => { o += d; }); res.on('end', () => r(JSON.parse(o))); }).on('error', () => r([])));
      for (const t of targets.filter((x) => /^chrome-extension:\/\/.*background\.js$/.test(x.url))) {
        const at = await connect(t.webSocketDebuggerUrl);
        if (await at.js('chrome.runtime.getManifest().name') === ours) { sw = t; w = at; break; }
        at.ws.close();
      }
    }
    check('the extension loads', !!sw, JSON.stringify(targets.map((t) => t.url)));
    if (!sw) return;
    const pair = await svc.ui({ op: 'pair' });
    // the popup's message, sent the way the popup sends it, from a page of the extension
    const popupUrl = sw.url.replace('background.js', 'popup.html');
    const made = await new Promise((r) => { const q = http.request({ host: '127.0.0.1', port: dbg, method: 'PUT', path: '/json/new?' + encodeURIComponent(popupUrl) }, (res) => { let o = ''; res.on('data', (d) => { o += d; }); res.on('end', () => r(JSON.parse(o))); }); q.end(); });
    const popup = await connect(made.webSocketDebuggerUrl);
    await sleep(800);
    await popup.js(`document.getElementById('name').value = 'Test browser'; document.getElementById('code').value = '${pair.code}'; document.getElementById('port').value = '${pair.port}'; document.getElementById('pair').click(); 0`);
    let st = null;
    for (let i = 0; i < 20; i++) { await sleep(500); st = await svc.ui({ op: 'status' }); if (st.browsers.length && st.browsers[0].online) break; }
    check('the popup pairs it and it connects', st && st.browsers.length === 1 && st.browsers[0].name === 'Test browser' && st.browsers[0].online, JSON.stringify(st));
    const id = st.browsers[0].id, me = { lane: 'conv:c1', account: 'claude:a1' };
    await svc.ui({ op: 'grant', lane: me.lane, account: me.account, browser: id });
    const secret = svc.load().secret;
    const agent = async (action, args) => (await request(pair.port, 'POST', '/agent', Object.assign({ action, args }, me), { 'x-aiondx-browser-secret': secret })).body;
    let r = await agent('open', { url });
    check('open shows the page in a new tab', r.ok && r.value.title === 'Test page', JSON.stringify(r));
    const tab = r.value && r.value.id;
    r = await agent('read', { tab });
    const box = r.ok && r.value.items.find((i) => i.label === 'Your name'), save = r.ok && r.value.items.find((i) => i.label === 'Save'), pw = r.ok && r.value.items.find((i) => i.type === 'password');
    check('read gives the text and what can be pressed or typed into', r.ok && /Orders/.test(r.value.text) && box && save && pw, JSON.stringify(r).slice(0, 500));
    r = await agent('type', { tab, ref: box.ref, text: 'Ada' });
    r = await agent('click', { tab, ref: save.ref });
    r = await agent('read', { tab });
    check('typing and clicking change the page', r.ok && /Saved Ada/.test(r.value.text), r.ok ? r.value.text : JSON.stringify(r));
    r = await agent('type', { tab, ref: pw.ref, text: 'secret' });
    check('a password field is never typed into', r.ok === false && /password/.test(r.error), JSON.stringify(r));
    r = await agent('screenshot', { tab });
    check('a screenshot comes back as a PNG', r.ok && Buffer.from(r.value.png, 'base64').slice(1, 4).toString() === 'PNG', JSON.stringify(r).slice(0, 200));
    r = await agent('tabs');
    check('tabs lists them', r.ok && r.value.some((t) => t.id === tab), JSON.stringify(r).slice(0, 300));
    r = await agent('close', { tab });
    check('a tab the agent opened can be closed', r.ok, JSON.stringify(r));
    w.ws.close(); popup.ws.close();
  } finally {
    clearTimeout(deadline);
    kill();
    svc.stop();
    site.close();
  }
}

(async () => {
  try {
    await unit();
    if (!process.argv.includes('--no-browser')) await browser();
  } catch (e) { check('the test ran', false, e.stack || e.message); }
  await sleep(800);
  try { fs.rmSync(root, { recursive: true, force: true }); } catch (e) { /* the browser still has its profile open */ }
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})();
