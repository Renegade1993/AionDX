#!/usr/bin/env node
/**
 * node patches/0033-web-access-guards/test.js <folder with the app's out/ and node_modules/, unpacked> [--old] [--more <file>]
 * Runs the app's own server for phone and browser on 127.0.0.1, with a small stand-in for the core, in a process of its own.
 * --old: the same checks on the file as it is in that folder.
 */
'use strict';
const cp = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { patch, patchPage, find } = require('./apply.js');

// ---- the process with the server
if (process.argv[2] === '--serve') {
  const Module = require('node:module');
  const [root, chunk, page, pairing] = process.argv.slice(3);
  const load = Module._load;
  const own = Module.createRequire(path.join(root, 'package.json'));
  Module._load = function (name, ...rest) {
    // only what the server's file itself asks for is replaced; it lists the whole main process
    if (!rest[0] || rest[0].filename !== chunk) return load.call(this, name, ...rest);
    if (name === '../index.js') return { serveHandler: own('serve-handler') };
    if (name === 'cookie') return own('cookie');
    return Module.isBuiltin(name) ? load.call(this, name, ...rest) : {};
  };
  const { startStaticServer } = require(chunk);
  let connections = 0;
  let running = 0;
  let live = 0;
  let further = 0;
  let finished = 0;
  let half = 0;
  const core = http.createServer((req, res) => {
    let size = 0;
    if (req.url === '/api/half') { half += 1; req.on('error', () => {}); req.on('close', () => { half -= 1; }); }
    req.on('data', (d) => { size += d.length; });
    req.on('end', () => {
      if (req.url === '/api/cut' || /cut=1/.test(req.headers.cookie || '')) { // breaks off in the middle of its answer
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': 500 });
        res.write('{"user":');
        setTimeout(() => res.destroy(), 50);
        return;
      }
      if (req.url === '/api/auth/user') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"user":{"id":"u","username":"n"}}'); return; }
      if (req.url === '/api/webui/generate-qr-token') { res.end('{"data":{"token":"t"}}'); return; }
      if (req.url === '/api/auth/qr-login') { res.setHeader('set-cookie', 'aionui-session=core; Path=/'); res.end('{}'); return; }
      if (req.url === '/api/endless') { running += 1; res.on('close', () => { running -= 1; }); res.write('one'); return; }
      if (req.url === '/api/work') { // like the core: work stops when its connection closes
        const work = setTimeout(() => { finished += 1; res.end('x'.repeat(3000000)); }, 300);
        res.on('close', () => clearTimeout(work));
        return;
      }
      if (req.url === '/api/silent') { running += 1; res.on('close', () => { running -= 1; }); return; }
      if (req.url === '/api/stream') { res.write('one'); setTimeout(() => res.end('two'), 200); return; }
      res.writeHead(201, { 'x-core': 'yes' });
      res.end(JSON.stringify({ url: req.url, method: req.method, size, connections, origin: req.headers.origin }));
    });
  });
  core.on('connection', () => { connections += 1; });
  core.on('upgrade', (req, socket, head) => { // head: what came together with the request's head
    const answer = 'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\nhello, origin ' + req.headers.origin;
    if (req.url === '/ws?no') {
      further += head.length;
      socket.on('data', (d) => { further += d.length; });
      socket.on('error', () => {});
      socket.write('HTTP/1.1 400 Bad Request\r\nContent-Length: 2\r\n\r\nno');
      return;
    }
    if (req.url === '/ws?back') {
      socket.write(answer);
      socket.on('error', () => {});
      if (head.length) socket.end('|' + head);
      else socket.on('data', (d) => socket.end('|' + d));
      return;
    }
    if (req.url !== '/ws?stay') { socket.end(answer); return; }
    live += 1;
    socket.on('close', () => { live -= 1; });
    socket.on('error', () => {});
    socket.on('end', () => socket.end()); // the stand-in's side stays open otherwise
    socket.resume();
    socket.write(answer);
  });
  core.keepAliveTimeout = 60000;
  core.listen(0, '127.0.0.1', async () => {
    const adapter = {
      getDesktopStatus: async () => ({ authenticated: true, user: { id: 'u' } }),
      getPairInfo: async () => ({ hasActiveCode: true, expiresAt: Date.now() + 60000 }),
      redeemCode: async ({ code }) => ({ status: code === '123456' ? 'approved' : 'invalid' }),
    };
    const s = await startStaticServer({
      port: 0, staticDir: page, backendPort: core.address().port, auth: pairing === 'pairing' ? { mode: 'desktopPairing', adapter } : undefined,
    });
    process.send({ port: s.port });
    process.on('message', async (what) => {
      const begun = Date.now();
      if (what === 'stop') await s.stop();
      if (what === 'clear') s.clearAuthSessions();
      process.send({ did: what, ms: Date.now() - begun, running, live, finished, half, further });
    });
  });
  process.on('disconnect', () => process.exit(0));
  return;
}

// ---- the checks
const root = path.resolve(process.argv[2] || '');
const old = process.argv.includes('--old');
// --more <file>: further addresses, as JSON: [[name, address, status]]
const at = process.argv.indexOf('--more');
const more = at < 0 ? [] : JSON.parse(fs.readFileSync(process.argv[at + 1], 'utf8'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-web-guards-'));
const page = path.join(work, 'page');
fs.mkdirSync(path.join(page, 'assets'), { recursive: true });
fs.writeFileSync(path.join(page, 'index.html'), '<title>the page</title>');
fs.writeFileSync(path.join(page, 'assets', 'a b.js'), 'let a = 1;');
fs.writeFileSync(path.join(page, 'assets', 'c.css'), 'a{}');
const source = fs.readFileSync(find(root), 'utf8');
const chunk = path.join(work, 'chunk.js');
fs.writeFileSync(chunk, old ? source : patch(source));

function serve(pairing) {
  const child = cp.fork(__filename, ['--serve', root, chunk, page, pairing], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  return new Promise((resolve, reject) => {
    child.once('message', (m) => resolve({ child, port: m.port }));
    child.once('exit', () => reject(new Error('the server ended: ' + err)));
  });
}

function ask(port, url, { method = 'GET', headers = {}, body, wait = 3000 } = {}) {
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

/** Sends `text` as it is; what comes back until the end, or for two seconds. */
function raw(port, text) {
  return new Promise((resolve) => {
    let got = '';
    const s = net.connect(port, '127.0.0.1', () => s.write(text));
    const end = () => { clearTimeout(t); s.destroy(); resolve(got); };
    const t = setTimeout(end, 2000);
    s.on('data', (d) => { got += d; });
    s.on('close', end);
    s.on('error', end);
  });
}

let failed = 0;
let count = 0;
function check(name, ok, seen) {
  count += 1;
  if (!ok) failed += 1;
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : '  -> ' + JSON.stringify(seen)));
}
const short = (r) => [r.status, r.headers && r.headers.location, r.text.slice(0, 60)];
const isPage = (r) => r.status === 200 && r.text === '<title>the page</title>' && r.headers['cache-control'] === 'no-store, no-cache, must-revalidate'
  && /^text\/html/.test(r.headers['content-type']);

async function pages() {
  const { child, port } = await serve('password');
  for (const url of ['/', '/?a=1', '/chat/12', '/chat/', '/assets', '/assets/gone.js', '/a.b/c', '/%C3%A4%20b']) {
    const r = await ask(port, url);
    check('the page for ' + url, isPage(r), short(r));
  }
  for (const [url, text, type] of [['/assets/a%20b.js?v=2', 'let a = 1;', 'javascript'], ['/assets/c.css', 'a{}', 'css']]) {
    const r = await ask(port, url);
    check('the file ' + url, r.status === 200 && r.text === text && r.headers['content-type'].includes(type) && !r.headers['cache-control'], short(r));
  }
  const part = await ask(port, '/assets/a%20b.js', { headers: { range: 'bytes=0-2' } });
  check('a part of a file', part.status === 206 && part.text === 'let', short(part));
  for (const [url, to] of [['/index.html', '/index'], ['/index', '/'], ['/x/index', '/x'], ['/x.html', '/x']]) {
    const r = await ask(port, url);
    check(url + ' leads to ' + to, r.status === 301 && r.headers.location === to, short(r));
  }
  for (const url of ['/%', '/..%2f..%2fx.js', '/../x']) {
    const r = await ask(port, url);
    check('refused: ' + url, r.status === 400, short(r));
  }
  child.disconnect();
}

async function anyAddress() {
  const { child, port } = await serve('password');
  const long = '/' + 'a'.repeat(3000);
  for (const [name, url, status] of [['long', long, 200], ['with many parts', '/a'.repeat(1500), 200], ...more]) {
    const begun = Date.now();
    const r = await ask(port, url);
    const after = await ask(port, '/', { wait: 1000 });
    check(`an address ${name}: ${status} in under a second, and the page for the next one`,
      (status === 200 ? isPage(r) : r.status === status) && isPage(after) && Date.now() - begun < 1000, [short(r), short(after)]);
    if (!isPage(after)) break;
  }
  child.kill();
}

async function passedOn() {
  const { child, port } = await serve('password');
  const first = await ask(port, '/api/x?y=1', { method: 'POST', body: 'z'.repeat(300000) });
  const a = first.status ? JSON.parse(first.text) : {};
  check('a request with a long body reaches the core', first.status === 201 && first.headers['x-core'] === 'yes' && a.size === 300000 && a.url === '/api/x?y=1' && a.method === 'POST', short(first));
  await new Promise((r) => setTimeout(r, 100));
  const second = await ask(port, '/api/z');
  const b = second.status ? JSON.parse(second.text) : {};
  check('each request has a connection of its own', b.connections === a.connections + 1, [a.connections, b.connections]);
  const kept = await ask(port, '/api/z', { headers: { connection: 'keep-alive' } });
  await new Promise((r) => setTimeout(r, 100));
  const next = await ask(port, '/api/z', { headers: { connection: 'keep-alive' } });
  check('also when the browser keeps its own', JSON.parse(next.text).connections === JSON.parse(kept.text).connections + 1, [short(kept), short(next)]);
  for (const url of ['/login', '/logout']) {
    const post = await ask(port, url, { method: 'POST', body: '{}' });
    const get = await ask(port, url);
    check(url + ' takes only POST', post.status === 201 && get.status === 405 && get.headers.allow === 'POST', [short(post), short(get)]);
  }
  const both = await raw(port, 'POST /api/x HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n');
  check('a request with two kinds of length is refused', both.startsWith('HTTP/1.1 400'), both.slice(0, 60));
  const stream = await ask(port, '/api/stream');
  check('an answer in parts', stream.text === 'onetwo', short(stream));
  child.disconnect();
}

/** The core breaks off in the middle of an answer. */
async function coreBreaksOff() {
  const { child, port } = await serve('password');
  const passed = await ask(port, '/api/cut');
  check('an answer of the core that breaks off ends for the browser too', passed.text === 'cut off', short(passed));
  const status = await ask(port, '/auth/status', { headers: { cookie: 'cut=1' } });
  check('the page gets an answer whether it\'s signed in, also then', status.status === 500, short(status));
  const next = await ask(port, '/auth/status');
  check('and the right one the next time', next.status === 200 && JSON.parse(next.text).authenticated === true, short(next));
  child.kill();
}

/** Visitors whose connection breaks off, before and after the answer. */
async function brokenOff() {
  const { child, port } = await serve('pairing');
  let ends = false;
  child.once('exit', () => { ends = true; });
  for (const url of ['/ws', '/', '/api/x']) {
    for (let i = 0; i < 60 && !ends; i++) {
      await new Promise((resolve) => {
        const s = net.connect(port, '127.0.0.1', () => { s.write('GET ' + url + ' HTTP/1.1\r\nHost: x\r\n\r\n'); setTimeout(() => { s.resetAndDestroy(); resolve(); }, i % 4); });
        s.on('error', resolve);
      });
    }
  }
  await pause(200);
  const r = await ask(port, '/');
  check('connections that break off don\'t disturb the server', !ends && isPage(r), short(r));
  child.kill();
}

/** A browser that leaves right after sending something. */
async function leavesAfterSending() {
  const { child, port } = await serve('password');
  const leave = async (method, url, length, body) => {
    const h = await hold(port, '');
    h.send(`${method} ${url} HTTP/1.1\r\nHost: x\r\nContent-Length: ${length}\r\n\r\n${body}`);
    await pause(100);
    h.end();
  };
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) await leave(method, '/api/work', 2, '{}');
  await pause(500);
  const all = await tell(child, 'look');
  check('a change that was sent completely is finished by the core', all.finished === 4, all);
  await leave('GET', '/api/work', 0, '');
  await leave('POST', '/api/half', 9, '{}');
  await pause(500);
  const rest = await tell(child, 'look');
  check('a question, and a change that isn\'t complete, end', rest.finished === 4 && rest.half === 0, rest);
  const next = await ask(port, '/api/x');
  check('and the server goes on', next.status === 201, short(next));
  child.kill();
}

async function pairing() {
  const { child, port } = await serve('pairing');
  const pair = (body, headers) => ask(port, '/auth/pair', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });
  const info = await ask(port, '/auth/pair-info');
  check('the code\'s state', JSON.parse(info.text).has_active_code === true, short(info));
  const closed = await ask(port, '/api/x');
  check('nothing from the core before pairing', closed.status === 401, short(closed));
  // a refusal on its way while the pairing succeeds must not take back the new sign-in
  const asked = await ask(port, '/auth/status');
  check('a request without a sign-in gets none taken back', !closed.headers['set-cookie'] && !asked.headers['set-cookie'], [closed.headers['set-cookie'], asked.headers['set-cookie']]);
  for (const url of ['/api/x', '/auth/status']) {
    const r = await ask(port, url, { headers: { cookie: 'aiondx-webhost-session=gone' } });
    check(url + ' takes back one that is no longer valid', /^aiondx-webhost-session=;/.test((r.headers['set-cookie'] || [])[0] || ''), r.headers['set-cookie']);
  }
  const wrong = await pair('{"code":"000000"}');
  check('a wrong code', wrong.status === 200 && wrong.text === '{"status":"invalid"}', short(wrong));
  const none = await pair('');
  check('no code', none.status === 400, short(none));
  for (const body of ['not JSON', '{"code":5}', '[]']) {
    const r = await pair(body);
    check('400 for ' + body, r.status === 400, short(r));
  }
  const right = await pair('{"code":" 123456 "}');
  const cookies = right.headers['set-cookie'] || [];
  check('the right code pairs', right.text === '{"status":"approved"}' && cookies.length === 2, short(right));
  const cookie = cookies.map((c) => c.split(';')[0]).join('; ');
  const open = await ask(port, '/api/x', { headers: { cookie } });
  check('then the core answers', open.status === 201, short(open));
  const status = await ask(port, '/auth/status', { headers: { cookie } });
  check('and the page knows', JSON.parse(status.text).authenticated === true, short(status));
  const socket = await raw(port, 'GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nCookie: ' + cookie + '\r\n\r\n');
  check('the live connection', socket.startsWith('HTTP/1.1 101') && socket.endsWith('hello, origin undefined'), socket);
  const big = JSON.stringify({ code: '123456', more: 'x'.repeat(100000) });
  const large = await pair(big, { 'content-length': Buffer.byteLength(big) });
  check('a pairing request over 16 KB is refused', large.status === 413 || large.text === 'ECONNRESET' && !old, short(large));
  // without a length and without an end: the answer comes before the body is complete
  const endless = await new Promise((resolve) => {
    let sent = 0;
    let got = '';
    const s = net.connect(port, '127.0.0.1');
    const t = setInterval(() => { if (sent < 200) { sent += 1; s.write('400\r\n' + ' '.repeat(1024) + '\r\n'); } }, 5);
    s.on('connect', () => s.write('POST /auth/pair HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n'));
    s.on('data', (d) => { got += d; });
    const end = () => { clearInterval(t); s.destroy(); resolve({ got: got.slice(0, 40), sent }); };
    s.on('close', end);
    s.on('error', end);
    setTimeout(end, 2500);
  });
  check('also one that never ends', endless.got.startsWith('HTTP/1.1 413') && endless.sent < 60, endless);
  const begun = Date.now();
  const slow = await new Promise((resolve) => {
    let got = '';
    const s = net.connect(port, '127.0.0.1', () => s.write('POST /auth/pair HTTP/1.1\r\nHost: x\r\nContent-Length: 20\r\n\r\n{'));
    const end = () => { clearTimeout(t); s.destroy(); resolve(got); };
    const t = setTimeout(end, 13000);
    s.on('data', (d) => { got += d; });
    s.on('close', end);
    s.on('error', end);
  });
  check('one that never arrives ends after 10 seconds', slow.startsWith('HTTP/1.1 408') && Date.now() - begun < 12500, slow.slice(0, 40));
  const again = await pair('{"code":"123456"}');
  check('and pairing goes on working', again.text === '{"status":"approved"}', short(again));
  child.disconnect();
}

/** A connection that stays open: what it got, and whether it was ended. */
function hold(port, text) {
  return new Promise((resolve) => {
    const h = { got: '', ended: false, end: () => s.destroy(), send: (t) => s.write(t) };
    const s = net.connect(port, '127.0.0.1', () => { if (text) s.write(text); else resolve(h); });
    s.on('data', (d) => { h.got += d; resolve(h); });
    s.on('error', () => {});
    s.on('close', () => { h.ended = true; resolve(h); });
    if (/silent/.test(text)) setTimeout(() => resolve(h), 200);
  });
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
function tell(child, what) {
  return Promise.race([new Promise((resolve) => child.once('message', resolve)), pause(1500).then(() => ({ did: 'no answer' })), new Promise(() => child.send(what))]);
}
async function paired(port) {
  const r = await ask(port, '/auth/pair', { method: 'POST', body: '{"code":"123456"}' });
  return r.headers['set-cookie'].map((c) => c.split(';')[0]).join('; ');
}
const request = (url, cookie, more = '') => 'GET ' + url + ' HTTP/1.1\r\nHost: x\r\nCookie: ' + cookie + '\r\n' + more + '\r\n';
/** One browser: a live connection, an answer that goes on, one that hasn't begun, and a kept connection. */
async function visit(port, cookie) {
  return {
    live: await hold(port, request('/ws?stay', cookie, 'Upgrade: websocket\r\nConnection: Upgrade\r\n')),
    answer: await hold(port, request('/api/endless', cookie)),
    silent: await hold(port, request('/api/silent', cookie)),
    kept: await hold(port, request('/assets/c.css', cookie)),
  };
}
const ended = (v) => Object.entries(v).filter(([, h]) => h.ended).map(([k]) => k).join(' ');
const close = (...all) => all.forEach((v) => Object.values(v).forEach((h) => h.end()));

async function switchedOff() {
  const { child, port } = await serve('pairing');
  const v = await visit(port, await paired(port));
  v.begun = await hold(port, '');
  v.half = await hold(port, '');
  v.half.send('GET / HT');
  await pause(100);
  check('before switching off, everything is open', ended(v) === '' && v.live.got.endsWith('hello, origin undefined') && v.answer.got.includes('one') && v.kept.got.includes('200 OK'), [ended(v), v.live.got]);
  const r = await tell(child, 'stop');
  await pause(200);
  check('switching off is done within a second', r.did === 'stop' && r.ms < 1000, r);
  check('and every connection has ended', ended(v) === 'live answer silent kept begun half', ended(v));
  const next = await ask(port, '/', { wait: 1000 });
  check('and nobody gets a new one', next.text === 'ECONNREFUSED', short(next));
  const now = await tell(child, 'look');
  check('the core has no connection left from them', now.running === 0 && now.live === 0, now);
  close(v);
  child.kill();
}

async function signedOutOnTheDesktop() {
  const { child, port } = await serve('pairing');
  const cookie = await paired(port);
  const [a, b] = [await visit(port, cookie), await visit(port, await paired(port))];
  await tell(child, 'clear');
  await pause(200);
  check('signed out on the desktop: every browser\'s connections have ended', [a, b].every((v) => ended(v) === 'live answer silent kept'), [ended(a), ended(b)]);
  const now = await tell(child, 'look');
  check('the core has none left from them either', now.running === 0 && now.live === 0, now);
  const api = await ask(port, '/api/x', { headers: { cookie } });
  const socket = await raw(port, request('/ws', cookie, 'Upgrade: websocket\r\nConnection: Upgrade\r\n'));
  check('and the old session opens nothing', api.status === 401 && socket.startsWith('HTTP/1.1 401'), [short(api), socket.slice(0, 40)]);
  const again = await ask(port, '/api/x', { headers: { cookie: await paired(port) } });
  check('pairing again works', again.status === 201, short(again));
  close(a, b);
  child.kill();
}

async function signedOutInTheBrowser() {
  const { child, port } = await serve('pairing');
  const cookie = await paired(port);
  const [a, b] = [await visit(port, cookie), await visit(port, await paired(port))];
  const none = await ask(port, '/auth/logout', { method: 'POST' });
  const unknown = await ask(port, '/auth/logout', { method: 'POST', headers: { cookie: 'aiondx-webhost-session=x' } });
  await pause(200);
  check('signing out without a session ends nobody\'s connections', none.status === 200 && unknown.status === 200 && ended(a) === '' && ended(b) === '', [ended(a), ended(b)]);
  const out = await ask(port, '/auth/logout', { method: 'POST', headers: { cookie } });
  await pause(200);
  check('signed out in the browser: it gets its answer', out.status === 200 && out.text === '{"success":true}', short(out));
  check('its live connection and its answers have ended', /^live answer silent/.test(ended(a)), ended(a));
  check('another browser\'s stay', ended(b) === '', ended(b));
  const now = await tell(child, 'look');
  check('the core has only the other browser\'s', now.running === 2 && now.live === 1, now);
  b.answer.end();
  b.silent.end();
  await pause(200);
  const left = await tell(child, 'look');
  check('a browser that goes away takes its requests to the core with it', left.running === 0 && left.live === 1, left);
  close(a, b);
  child.kill();
}

async function origins() {
  const { child, port } = await serve('password');
  const here = '127.0.0.1:' + port;
  const cases = [
    ['no origin', {}, true],
    ['the server\'s own page', { origin: 'http://' + here }, true],
    ['its page under a name', { host: 'my-pc:' + port, origin: 'http://my-pc:' + port }, true],
    ['its page on the usual port', { host: 'my-pc', origin: 'http://my-pc' }, true],
    ['the same with the port written out', { host: 'my-pc:80', origin: 'http://my-pc' }, true],
    ['its page behind a proxy with https', { host: here, 'x-forwarded-host': 'pc.example.org', origin: 'https://pc.example.org' }, true],
    ['a proxy that keeps the host', { host: 'pc.example.org', origin: 'https://pc.example.org' }, true],
    ['another host', { origin: 'http://example.org' }, false],
    ['another port of the same host', { origin: 'http://127.0.0.1:' + (port === 80 ? 81 : 80) }, false],
    ['null', { origin: 'null' }, false],
    ['a file', { origin: 'file://' }, false],
    ['an empty one', { origin: '' }, false],
  ];
  for (const [name, headers, may] of cases) {
    const post = await ask(port, '/api/x', { method: 'POST', headers, body: '{}' });
    const none = post.status === 201 && JSON.parse(post.text).origin === undefined;
    check(`a request, ${name}: ${may ? 'goes on without the header' : '403'}`, may ? none : post.status === 403 && !post.headers['access-control-allow-origin'], short(post));
    const lines = Object.entries({ host: here, ...headers }).map(([k, v]) => k + ': ' + v + '\r\n').join('');
    for (const route of ['/ws', '/api/stt/stream?a=1']) {
      const live = await raw(port, 'GET ' + route + ' HTTP/1.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' + lines + '\r\n');
      check(`a live connection to ${route}, ${name}: ${may ? 'goes on without the header' : '403'}`,
        may ? live.startsWith('HTTP/1.1 101') && live.endsWith('hello, origin undefined') : live.startsWith('HTTP/1.1 403'), live.slice(0, 60));
    }
  }
  const other = { origin: 'http://example.org' };
  for (const [method, url] of [['OPTIONS', '/api/x'], ['GET', '/api/x'], ['POST', '/login'], ['POST', '/logout'], ['POST', '/auth/pair'], ['GET', '/auth/status']]) {
    const r = await ask(port, url, { method, headers: other });
    check(`${method} ${url} from another page: 403`, r.status === 403 && !Object.keys(r.headers).some((h) => h.startsWith('access-control')), short(r));
  }
  const file = await ask(port, '/assets/c.css', { headers: other });
  check('a file is a file for everybody', file.status === 200, short(file));
  const twice = await raw(port, `GET /ws HTTP/1.1\r\nHost: ${here}\r\nOrigin: http://example.org\r\nOrigin: http://${here}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n`);
  check('two origins: 403', twice.startsWith('HTTP/1.1 403'), twice.slice(0, 60));
  const reason = await ask(port, '/auth/pair', { method: 'POST', headers: other, body: '{}' });
  check('a refusal says what to do', /proxy.*Host.*X-Forwarded-Host/.test(JSON.parse(reason.text).message || ''), short(reason));
  const live = (url, more) => `GET ${url} HTTP/1.1\r\nHost: ${here}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n${more}`;
  const no = await raw(port, live('/ws?no', 'GET /api/x HTTP/1.1\r\nHost: x\r\n\r\n'));
  const seen = await tell(child, 'look');
  check('a live connection the core refuses: its answer comes, and nothing further goes to the core', no.startsWith('HTTP/1.1 400') && no.endsWith('no') && seen.further === 0, [no.slice(0, 40), seen.further]);
  const back = await raw(port, live('/ws?back', 'first words'));
  check('what comes right after the head goes on once the core has answered', back.startsWith('HTTP/1.1 101') && back.endsWith('|first words'), back.slice(-40));
  for (const [name, end] of [['LF', '\n'], ['CR', '\r']]) {
    const r = await raw(port, `GET /ws HTTP/1.1\r\nHost: ${here}\r\nX-A: b${end}X-B: c\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n`);
    check(`a live connection with a bare ${name} in its head: 400 from the server itself`, r === 'HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n', r.slice(0, 60));
  }
  const plain = await ask(port, '/ws');
  check('/ws without a live connection is an address like any other', isPage(plain), short(plain));
  child.disconnect();
}

(async () => {
  try {
    check('applied twice is applied once', patch(patch(source)) === patch(source));
    const assets = path.join(work, 'copy', 'out', 'renderer', 'assets');
    fs.mkdirSync(assets, { recursive: true });
    const changed = patchPage(root);
    for (const [file, text] of changed) fs.writeFileSync(path.join(assets, path.basename(file)), text);
    check('the page shows the reason: two places, once', changed.length === 2 && patchPage(path.join(work, 'copy')).length === 0, changed.map(([f]) => path.basename(f)));
    await Promise.all([pages(), anyAddress(), passedOn(), pairing(), leavesAfterSending(), origins(), brokenOff(), coreBreaksOff(), switchedOff(), signedOutOnTheDesktop(), signedOutInTheBrowser()]);
  } catch (e) {
    check('the run itself', false, String(e && e.stack));
  }
  fs.rmSync(work, { recursive: true, force: true });
  console.log(`${count - failed} of ${count}${old ? ' (file as it is)' : ''}`);
  process.exit(failed ? 1 : 0);
})();
