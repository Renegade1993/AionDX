// aiondx-browser-main.js (patches/0026-browser-connector), AionDX's main process: the browser connector (a request of December 21st, 2026:
// agents in AionDX use the user's browser, starting with Opera GX, with access set per chat or team lane AND per account).
//
// An extension in the browser (./extension) pairs with a one-time code and then long-polls this server on 127.0.0.1 for commands. Agents send
// theirs with `aiondx browser ...` (patch 0007). A browser answers only for a (lane, account) pair the user granted in the AionDX window;
// the HTTP side can never grant. Another account in the same lane has no access until it is granted its own.
//
// <data>\aiondx-browser.json: { v: 1, port, secret, browsers: { <id>: { name, tokenHash, pairedAt, seenAt } },
//   grants: [ { lane: 'conv:<id>' | 'team:<team>:<slot>', account: 'claude:<agent>' | 'chatgpt:<id>' | '<backend>:<agent>', browser: <id>, at } ] }
// The file's secret lets the `aiondx` command talk to the server; any program running as the user can read it, as it can the rest of
// AionDX's data. The log (aiondx-browser.log beside it) has one line per agent action, without page contents or typed text.
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const PORTS = [47815, 47816, 47817, 47818, 47819];
const POLL_MS = 25000;
const ANSWER_MS = 30000;
const PAIR_MS = 5 * 60000;
const ONLINE_MS = 40000;
const MAX_BODY = 8 * 1024 * 1024;   // a screenshot
const ACTIONS = ['tabs', 'open', 'read', 'click', 'type', 'screenshot', 'close'];

function create(o) {
  const dataDir = o.dataDir;
  const ports = o.ports || PORTS;
  const file = () => path.join(dataDir(), 'aiondx-browser.json');
  const logFile = () => path.join(dataDir(), 'aiondx-browser.log');
  const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
  const rand = (n) => crypto.randomBytes(n).toString('hex');
  const load = () => {
    let j = null;
    try { j = JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { j = null; }
    return Object.assign({ v: 1, port: 0, secret: '', browsers: {}, grants: [] }, j && typeof j === 'object' ? j : {});
  };
  const save = (rec) => {
    fs.mkdirSync(dataDir(), { recursive: true });
    const tmp = file() + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(rec, null, 1));
    fs.renameSync(tmp, file());
  };
  const log = (line) => {
    try {
      let old = '';
      try { old = fs.readFileSync(logFile(), 'utf8'); } catch { old = ''; }
      const keep = old.split('\n').slice(-400).join('\n');
      fs.writeFileSync(logFile(), keep + new Date().toISOString() + ' ' + line + '\n');
    } catch { /* a log is a nicety */ }
  };

  let server = null, starting = null;
  let pairing = null;                    // { code, until, tries }
  const queues = new Map();              // browser id -> [command]
  const polls = new Map();               // browser id -> { res, timer }
  const waiting = new Map();             // command id -> { browser, done }
  const seen = new Map();                // browser id -> time of its last request

  const online = (id) => Date.now() - (seen.get(id) || 0) < ONLINE_MS;
  const send = (res, status, body) => {
    if (res.writableEnded) return;
    const text = body === undefined ? '' : JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(text);
  };
  const readBody = (req) => new Promise((resolve, reject) => {
    let size = 0; const parts = [];
    req.on('data', (d) => { size += d.length; if (size > MAX_BODY) { reject(new Error('too large')); req.destroy(); } else parts.push(d); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });

  function deliver(id) {
    const poll = polls.get(id), q = queues.get(id);
    if (!poll || !q || !q.length) return;
    polls.delete(id);
    clearTimeout(poll.timer);
    send(poll.res, 200, { command: q.shift() });
  }

  /** One command to one browser; resolves with what the extension answered. */
  function command(id, action, args) {
    return new Promise((resolve) => {
      const cmd = { id: rand(8), action, args: args || {} };
      const timer = setTimeout(() => {
        waiting.delete(cmd.id);
        const q = queues.get(id); if (q) queues.set(id, q.filter((c) => c.id !== cmd.id));
        resolve({ ok: false, error: 'The browser did not answer in ' + Math.round(ANSWER_MS / 1000) + ' seconds. Is it open, with the AionDX extension on?' });
      }, o.answerMs || ANSWER_MS);
      waiting.set(cmd.id, { browser: id, done: (r) => { clearTimeout(timer); waiting.delete(cmd.id); resolve(r); } });
      if (!queues.has(id)) queues.set(id, []);
      queues.get(id).push(cmd);
      deliver(id);
    });
  }

  /** The browsers a lane and account were granted: [{ id, name, online }]. */
  function granted(rec, lane, account) {
    return rec.grants.filter((g) => g.lane === lane && g.account === account && rec.browsers[g.browser])
      .map((g) => ({ id: g.browser, name: rec.browsers[g.browser].name, online: online(g.browser) }));
  }

  async function agentRequest(req) {
    const rec = load();
    const lane = String(req.lane || ''), account = String(req.account || '');
    if (!lane || !account) return { ok: false, error: 'The request does not say which chat and account it is from.' };
    const mine = granted(rec, lane, account);
    if (req.action === 'list') return { ok: true, value: mine };
    if (ACTIONS.indexOf(req.action) < 0) return { ok: false, error: 'There is no browser action called "' + req.action + '".' };
    if (!mine.length) {
      return { ok: false, error: 'This chat has no browser access on this account. The user grants it: the agent button beside the model picker > Browser. ' +
        (Object.keys(rec.browsers).length ? '' : 'No browser is paired yet: Settings > Agents > Browser connector.') };
    }
    const wanted = String(req.browser || '').toLowerCase();
    const pick = wanted ? mine.filter((b) => b.name.toLowerCase() === wanted || b.id === wanted) : mine.filter((b) => b.online).concat(mine);
    if (!pick.length) return { ok: false, error: 'This chat may not use a browser called "' + req.browser + '". It may use: ' + mine.map((b) => b.name).join(', ') + '.' };
    const b = pick[0];
    if (!online(b.id)) return { ok: false, error: b.name + ' is not connected. Open it and check the AionDX extension is on.' };
    const args = req.args || {};
    log(lane + ' ' + account + ' ' + b.name + ' ' + req.action + (args.url ? ' ' + String(args.url).slice(0, 200) : '') + (args.tab ? ' tab ' + args.tab : ''));
    const r = await command(b.id, req.action, args);
    return r.ok ? { ok: true, value: r.value, browser: b.name } : { ok: false, error: r.error || 'The browser refused that.' };
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1');
    const port = server.address().port;
    // only this machine's own name (a web page could point a domain at 127.0.0.1), and never a web page's Origin
    const host = String(req.headers.host || '');
    const origin = req.headers.origin ? String(req.headers.origin) : '';
    if (host !== '127.0.0.1:' + port && host !== 'localhost:' + port) return send(res, 403, { error: 'wrong host' });
    if (origin && !/^(chrome|opera|moz|edge)-extension:\/\//.test(origin)) return send(res, 403, { error: 'not from a web page' });
    if (req.method !== 'POST' && !(req.method === 'GET' && url.pathname === '/ext/poll')) return send(res, 405, { error: 'no' });

    if (url.pathname === '/agent') {
      if (origin) return send(res, 403, { error: 'agents only' });
      const rec = load();
      const given = String(req.headers['x-aiondx-browser-secret'] || '');
      if (!rec.secret || given.length !== rec.secret.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(rec.secret))) return send(res, 401, { error: 'wrong secret' });
      return send(res, 200, await agentRequest(await readBody(req)));
    }
    if (url.pathname === '/ext/pair') {
      const body = await readBody(req);
      if (!pairing || Date.now() > pairing.until) return send(res, 403, { error: 'No pairing is waiting. Press Pair a browser in AionDX and use the new code.' });
      if (String(body.code || '').replace(/\D/g, '') !== pairing.code) {
        if (++pairing.tries >= 5) pairing = null;
        return send(res, 403, { error: 'That code is not the one AionDX shows.' });
      }
      pairing = null;
      const rec = load();
      const id = rand(6), token = rand(32);
      let name = String(body.name || 'Browser').replace(/[^\w .()-]/g, '').trim().slice(0, 40) || 'Browser';
      const taken = Object.values(rec.browsers).map((b) => b.name.toLowerCase());
      for (let n = 2, base = name; taken.indexOf(name.toLowerCase()) >= 0; n++) name = base + ' ' + n;
      rec.browsers[id] = { name, tokenHash: hash(token), pairedAt: Date.now() };
      save(rec);
      seen.set(id, Date.now());
      log('paired ' + name);
      return send(res, 200, { id, token, name });
    }
    // the rest is the paired extension's
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const rec = load();
    const id = Object.keys(rec.browsers).find((k) => token && rec.browsers[k].tokenHash === hash(token));
    if (!id) return send(res, 401, { error: 'This browser is not paired (or was removed in AionDX).' });
    seen.set(id, Date.now());
    if (url.pathname === '/ext/poll') {
      const old = polls.get(id);
      if (old) { clearTimeout(old.timer); send(old.res, 200, {}); }
      const timer = setTimeout(() => { polls.delete(id); send(res, 200, {}); }, o.pollMs || POLL_MS);
      polls.set(id, { res, timer });
      res.on('close', () => { const p = polls.get(id); if (p && p.res === res) { clearTimeout(p.timer); polls.delete(id); } });
      return deliver(id);
    }
    if (url.pathname === '/ext/result') {
      const body = await readBody(req);
      const w = waiting.get(String(body.id || ''));
      if (w && w.browser === id) w.done({ ok: body.ok === true, value: body.value, error: body.error });
      return send(res, 200, {});
    }
    return send(res, 404, { error: 'no such thing' });
  }

  function start() {
    if (server) return Promise.resolve(server.address().port);
    if (starting) return starting;
    starting = (async () => {
      const rec = load();
      const order = rec.port ? [rec.port].concat(ports.filter((p) => p !== rec.port)) : ports;
      for (const p of order) {
        const s = http.createServer((req, res) => { handle(req, res).catch((e) => send(res, 400, { error: e.message })); });
        const ok = await new Promise((resolve) => { s.once('error', () => resolve(false)); s.listen(p, '127.0.0.1', () => resolve(true)); });
        if (!ok) continue;
        server = s;
        server.unref && server.unref();
        const now = load();
        now.port = server.address().port;
        if (!now.secret) now.secret = rand(32);
        save(now);
        return now.port;
      }
      throw new Error('No port from ' + ports[0] + ' to ' + ports[ports.length - 1] + ' is free on this PC.');
    })().finally(() => { starting = null; });
    return starting;
  }
  function stop() {
    for (const p of polls.values()) { clearTimeout(p.timer); send(p.res, 200, {}); }
    polls.clear();
    if (server) { server.close(); server.closeAllConnections && server.closeAllConnections(); server = null; }
  }

  /** The AionDX window's requests: the only place access is given or taken. */
  async function ui(req) {
    const op = req && req.op;
    const rec = load();
    const status = async () => {
      const r = load();
      const port = Object.keys(r.browsers).length || pairing ? await start() : r.port;
      return { ok: true, port, browsers: Object.entries(r.browsers).map(([id, b]) => ({ id, name: b.name, online: online(id), pairedAt: b.pairedAt })), grants: r.grants,
        extension: o.extensionDir ? o.extensionDir() : '' };
    };
    if (op === 'status') return status();
    if (op === 'pair') {
      const port = await start();
      pairing = { code: String(100000 + crypto.randomInt(900000)), until: Date.now() + PAIR_MS, tries: 0 };
      return { ok: true, code: pairing.code, port, extension: o.extensionDir ? o.extensionDir() : '' };
    }
    if (op === 'grant' || op === 'revoke') {
      const g = { lane: String(req.lane || ''), account: String(req.account || ''), browser: String(req.browser || '') };
      if (!g.lane || !g.account || !rec.browsers[g.browser]) return { ok: false, error: 'Which chat, account and browser?' };
      rec.grants = rec.grants.filter((x) => !(x.lane === g.lane && x.account === g.account && x.browser === g.browser));
      if (op === 'grant') rec.grants.push(Object.assign(g, { at: Date.now() }));
      save(rec);
      log(op + ' ' + g.lane + ' ' + g.account + ' ' + rec.browsers[g.browser].name);
      return status();
    }
    if (op === 'remove') {
      const id = String(req.browser || '');
      if (rec.browsers[id]) log('removed ' + rec.browsers[id].name);
      delete rec.browsers[id];
      rec.grants = rec.grants.filter((g) => g.browser !== id);
      save(rec);
      const p = polls.get(id); if (p) { clearTimeout(p.timer); polls.delete(id); send(p.res, 401, { error: 'removed' }); }
      return status();
    }
    return { ok: false, error: 'unknown request' };
  }

  /** At AionDX's start: listen only when a browser is paired. */
  const startIfPaired = () => (Object.keys(load().browsers).length ? start() : Promise.resolve(0));

  return { ui, start, stop, startIfPaired, load };
}

function install(electron) {
  const { ipcMain, app } = electron;
  const svc = create({
    dataDir: () => app.getPath('userData'),
    extensionDir: () => path.join(process.resourcesPath, 'aiondx', 'browser-extension'),
  });
  ipcMain.handle('aiondx:browser', async (_e, req) => { try { return await svc.ui(req); } catch (e) { return { ok: false, error: e.message }; } });
  app.whenReady().then(() => svc.startIfPaired()).catch(() => {});
  app.on('will-quit', () => svc.stop());
}

module.exports = { create, install, PORTS, ACTIONS };
