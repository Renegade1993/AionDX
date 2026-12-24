'use strict';
// node patches/0027-live-connection/test-page.js <stock asar extraction> [--patch <folder>] [--only gap,tools]
// On an extraction with 0027-fast-streams applied, that patch's page is what gets tested.
// Runs the real patched page in headless Edge against a small stand-in for the core, one window per case.
// The stand-in saves and streams like AionCore: running text every 20 pieces, a new id for each finished text.
// --patch tests another copy of this patch, for example an older commit of it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const option = name => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : null; };
const root = path.resolve(process.argv[2], 'out', 'renderer');
const { patchSocket, patchLanes } = require(path.resolve(option('--patch') ?? __dirname, 'apply.js'));
const aiondx = path.join(__dirname, '..', '0001-renderer-dx', 'aiondx-ui.js');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2' };
const START = Date.now() - 7200000;
const IDLE = { state: 'idle', can_send_message: true, has_task: false, is_processing: false, pending_confirmations: 0, turn_id: null };
const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="260"><rect width="300" height="260" fill="teal"/></svg>';

// Runs in the page before AionUi.
function inPage() {
  try { localStorage.setItem('onboarding.openingGuideSeen_v1', 'true'); } catch {}
  const Socket = window.WebSocket;
  window.live = [];
  // The page opens a second socket of its own for settings. The patched one is opened by the function Si.
  window.WebSocket = class extends Socket {
    constructor(...a) { super(...a); this.chats = /at Si /.test(new Error().stack); live.push(this); }
  };
  window.list = () => document.querySelector('[data-testid=message-list-scroller]');
  window.blocks = () => [...list().querySelectorAll('.markdown-shadow')]
    .flatMap(host => [...(host.shadowRoot?.querySelectorAll('.markdown-shadow-body > *') ?? [])]);
  window.said = () => blocks().map(node => node.textContent).join(' ');
  window.lane = () => {
    const e = list();
    return { top: Math.round(e.scrollTop), gap: Math.round(e.scrollHeight - e.clientHeight - e.scrollTop), rows: e.querySelectorAll('[id^="message-"]').length };
  };
  const words = node => node.nodeType === 3 ? node.nodeValue : /^(STYLE|SCRIPT|SVG)$/i.test(node.nodeName) ? ''
    : [...(node.shadowRoot ?? node).childNodes].map(words).join(' ');
  window.shown = () => [...list().querySelectorAll('[id^="message-"]')].map(row =>
    ((row.dataset.messageType || row.className.split(' ').pop()) + ': ' + words(row).replace(/\s+/g, ' ').trim()).replace(/(View Steps · \d+).*/, '$1'));
  // No tip of AionDX over the list, every picture loaded, and the same height for half a second.
  window.calm = () => {
    for (const button of document.querySelectorAll('button')) if (button.textContent === 'Got it') button.click();
    const open = blocks().some(node => [...node.querySelectorAll('img')].some(img => !img.complete));
    if (open || list().scrollHeight !== window.calmHeight) {
      window.calmHeight = list().scrollHeight;
      window.calmAt = performance.now();
    }
    return performance.now() - window.calmAt > 500;
  };
  // Follow the first line in view. An intersection observer answers at the end of each frame, so this is what was drawn.
  window.watchLine = () => {
    window.drawn = [];
    const edge = list().getBoundingClientRect().top;
    const all = () => [...list().querySelectorAll('[data-testid="message-text-content"]')]
      .filter(node => !node.querySelector('.markdown-shadow')).concat(blocks());
    let node = all().filter(n => n.textContent && n.getBoundingClientRect().height && n.getBoundingClientRect().top > edge)
      .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0];
    const text = node.textContent;
    let watched;
    const observer = new IntersectionObserver(entries => drawn.push(Math.round(entries.at(-1).boundingClientRect.top - edge)));
    const frame = () => {
      if (watched) observer.unobserve(watched);
      if (!node?.isConnected || node.textContent !== text) node = all().find(n => n.textContent === text);
      watched = node;
      if (watched) observer.observe(watched);
      requestAnimationFrame(frame);
    };
    frame();
    return text;
  };
  // A hidden window runs its timers once a second.
  const timer = window.setTimeout;
  window.setTimeout = (fn, ms, ...a) => timer(fn, window.slow && !(ms > 5) ? 1000 : ms, ...a);
}

class Chat {
  constructor(server) { Object.assign(this, { id: 'c1', server, rows: [], reads: [], fail: 0, wait: 0, during: null }); }
  row(position, content) {
    const id = 'm' + (this.rows.length + 1);
    this.rows.push({ id, msg_id: id, conversation_id: this.id, type: 'text', position, status: 'finish', hidden: false,
      created_at: START + this.rows.length * 1000, content: { content } });
  }
  // The core's cursor format. Patch 0013 writes such cursors itself.
  cursor(row) { return row ? 'v1.' + Buffer.from(JSON.stringify({ created_at: row.created_at, id: row.id })).toString('base64url') : null; }
  page(query) {
    const limit = +(query.get('limit') || 50), before = query.get('before');
    const end = before ? this.rows.findIndex(row => row.id === JSON.parse(Buffer.from(before.slice(3), 'base64url')).id) : this.rows.length;
    assert.ok(end >= 0, 'a cursor for a row that does not exist');
    const items = this.rows.slice(Math.max(0, end - limit), end);
    this.reads.push(before ? 'older' : limit);
    return structuredClone({ items, oldest_cursor: this.cursor(items[0]), newest_cursor: this.cursor(items.at(-1)),
      has_more_before: end > limit, has_more_after: false });
  }
}

class Turn {
  constructor(chat, n = 1) { Object.assign(this, { chat, n, id: 'turn' + n, first: 'answer' + n, seq: 0, text: null, thought: null }); this.send('start', {}); }
  mint() { const id = this.first ?? 'part' + this.n + '-' + ++this.seq; this.first = null; return id; }
  send(type, data, msg_id = 'answer' + this.n) {
    this.chat.server.push('message.stream', { conversation_id: this.chat.id, msg_id, turn_id: this.id, type, data, hidden: false });
  }
  save(id, type, content, status, at = Date.now()) {
    let row = this.chat.rows.find(r => r.id === id);
    if (!row) this.chat.rows.push(row = { id, msg_id: id, conversation_id: this.chat.id, type, position: 'left', hidden: false, created_at: at });
    Object.assign(row, { content: structuredClone(content), status });
    return row;
  }
  say(piece) {
    this.closeThought();
    const g = this.text ??= { id: this.mint(), text: '', pieces: 0, at: Date.now() };
    this.send('content', { content: piece }, g.id);
    g.text += piece;
    if (++g.pieces % 20 === 0) this.save(g.id, 'text', { content: g.text }, 'work', g.at);
  }
  closeText() { const g = this.text; this.text = null; if (g) this.save(g.id, 'text', { content: g.text }, 'finish', g.at); }
  think(piece) {
    this.closeText();
    const g = this.thought ??= { id: this.mint(), text: '', at: Date.now() };
    g.text += piece;
    this.send('thinking', { content: piece }, g.id);
  }
  closeThought() {
    const g = this.thought;
    this.thought = null;
    if (!g) return;
    this.send('thinking', { content: '', duration: 1200, status: 'done' }, g.id);
    this.save(g.id, 'thinking', { content: g.text, status: 'done', duration_ms: 1200 }, 'finish', g.at);
  }
  // Live tool steps carry the turn's id, saved ones their call's.
  tool(type, call, data, done) { this.closeThought(); this.closeText(); this.send(type, data); this.save(call, type, data, done ? 'finish' : 'work'); }
  acp(call, done) {
    this.tool('acp_tool_call', call, { session_id: 's1', update: { session_update: 'tool_call', tool_call_id: call,
      status: done ? 'completed' : 'in_progress', title: 'Run a command', kind: 'execute', raw_input: { command: 'echo ' + call }, content: [] } }, done);
  }
  call(call, done) { this.tool('tool_call', call, { call_id: call, name: 'Bash', args: { command: 'echo ' + call }, status: done ? 'completed' : 'running' }, done); }
  group(calls, done) {
    this.tool('tool_group', calls[0], calls.map(call => ({ call_id: call, name: 'Shell', description: 'echo ' + call,
      status: done ? 'Success' : 'Executing', render_output_as_markdown: false })), done);
  }
  tip(content) {
    const data = { content, type: 'warning' };
    this.send('tips', data);
    delete this.save('tip' + this.chat.rows.length, 'tips', data, 'finish').msg_id;
  }
  ask() {
    this.closeThought(); this.closeText();
    this.send('permission', { call_id: 'p1', title: 'Allow this?', description: 'Never saved', options: [{ label: 'Yes', value: 'proceed_once' }] });
  }
  end(rewrite) {
    this.closeThought(); this.closeText();
    this.send('finish', {});
    rewrite?.(this.chat.rows);
    this.chat.server.push('turn.completed', { conversation_id: this.chat.id, session_id: this.chat.id, turn_id: this.id, status: 'finished', canSendMessage: true, runtime: IDLE });
  }
}

async function startCore() {
  const sockets = new Set();
  let held = null;   // connections that wait for back()
  const conversation = { id: 'c1', name: 'Test chat', type: 'acp', created_at: START, updated_at: START, status: 'finished', source: 'aionui',
    extra: { backend: 'claude', workspace: 'C:/work', agent_name: 'Claude' }, model: null, runtime: IDLE };
  const answer = (route, query) => {
    if (route === '/auth/status') return { mode: 'password', authenticated: true, user: { id: 'u1', username: 'tester' } };
    if (route === '/api/conversations/c1/messages') return { success: true, data: chat.page(query) };
    if (route === '/api/conversations/c1') return { success: true, data: conversation };
    if (route === '/api/conversations') return { success: true, data: { items: [conversation], total: 1, has_more: false } };
    if (/^\/api\/settings|\/(ensure|active-lease)$/.test(route)) return { success: true, data: {} };
    if (/\/(jobs|assistants|teams|management|artifacts|confirmations)$/.test(route)) return { success: true, data: [] };
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };
    if (url.pathname.startsWith('/picture/')) { if (url.pathname.startsWith('/picture/late/')) await core.pictures; else await sleep(20); return send(200, PICTURE, 'image/svg+xml'); }
    if (/^\/(api|auth)\//.test(url.pathname)) {
      if (url.searchParams.get('limit') === '200' && chat.fail > 0) { chat.fail--; return send(500, '{"success":false}'); }
      if (url.searchParams.get('limit') === '200' && !url.searchParams.get('before') && chat.during) { chat.during(); chat.during = null; await sleep(300); }
      const body = answer(url.pathname, url.searchParams);
      if (url.searchParams.get('before')) await sleep(chat.wait);
      return body ? send(200, JSON.stringify(body)) : send(404, '{"success":false}');
    }
    if (url.pathname === '/aiondx-ui.js') return send(200, fs.readFileSync(aiondx), 'text/javascript');
    const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname);
    if (url.pathname === '/sw.js' || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(404, '');
    let data = fs.readFileSync(file);
    if (file.endsWith('index-S6lvnzMQ.js')) data = patchSocket(data.toString('utf8'));
    if (file.endsWith('MessageList-CZ_dOsHL.js')) data = patchLanes(data.toString('utf8'));
    // tools/build-release.ps1 also puts AionDX's script right after AionUi's.
    if (file.endsWith('index.html')) data = data.toString('utf8').replace('<head>', '<head><script>(' + inPage + ')()</script>')
      .replace(/<script type="module" crossorigin src="\.\/assets\/index-[^"]+\.js"><\/script>/, tag => tag + '<script src="./aiondx-ui.js" defer></script>');
    send(200, data, TYPES[path.extname(file)] ?? 'application/octet-stream');
  });
  server.on('upgrade', (req, stream) => {
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    const open = () => {
      stream.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
      sockets.add(stream);
    };
    stream.on('data', () => {}).on('error', () => {}).on('close', () => sockets.delete(stream));
    if (held) held.push({ stream, open }); else open();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const core = {
    url: 'http://127.0.0.1:' + server.address().port,
    push(name, data) {
      const text = Buffer.from(JSON.stringify({ name, data }));
      const head = text.length < 126 ? Buffer.from([0x81, text.length]) : Buffer.from([0x81, 126, text.length >> 8, text.length & 255]);
      for (const stream of sockets) stream.write(Buffer.concat([head, text]));
    },
    // The page may try again before the test has written what was missed. It gets its connection only with back().
    cut() { held ??= []; for (const stream of sockets) stream.destroy(); sockets.clear(); },
    back() { const all = held ?? []; held = null; for (const { stream, open } of all) if (!stream.destroyed) open(); },
    close() { core.cut(); for (const { stream } of held) stream.destroy(); server.closeAllConnections(); server.close(); },
  };
  const chat = core.chat = new Chat(core);
  return core;
}

async function startEdge() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-0027-page-'));
  const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio',
    '--user-data-dir=' + profile, '--remote-debugging-port=0', '--window-size=1200,800', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  const remove = async () => {
    await sleep(500);
    console.log('Removing the test profile ' + profile);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch (e) { console.log('Not removed: ' + e.code); }
  };
  const portFile = path.join(profile, 'DevToolsActivePort');
  let ws;
  try {
    for (let i = 0; i < 200 && !fs.existsSync(portFile); i++) await sleep(100);
    await sleep(100);
    const [port, route] = fs.readFileSync(portFile, 'utf8').split('\n').map(line => line.trim());
    ws = new WebSocket('ws://127.0.0.1:' + port + route);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(Error('Edge does not answer')); });
  } catch (e) { proc.kill(); await remove(); throw e; }
  let id = 0;
  const waiting = new Map(), faults = new Map();
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) {
      const call = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.error) call.reject(Error(m.error.message)); else call.resolve(m.result);
    } else if (m.method === 'Runtime.exceptionThrown') {
      const { exceptionDetails: d } = m.params;
      faults.get(m.sessionId)?.push(d.exception?.description ?? d.text);
    }
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    waiting.set(++id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
  return {
    async window(url) {
      const { targetId } = await send('Target.createTarget', { url: 'about:blank', newWindow: true, width: 1200, height: 800 });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      const cmd = (method, params) => send(method, params, sessionId);
      faults.set(sessionId, []);
      await cmd('Runtime.enable');
      await cmd('Page.enable');
      await cmd('Page.navigate', { url });
      return { cmd, faults: faults.get(sessionId), async js(expression) {
        const { result, exceptionDetails: d } = await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (d) throw Error(d.exception?.description ?? d.text);
        return result.value;
      } };
    },
    async close() {
      await Promise.race([send('Browser.close').catch(() => {}), sleep(2000)]);
      if (proc.exitCode === null) await new Promise(resolve => { proc.once('exit', resolve); setTimeout(() => { proc.kill(); resolve(); }, 4000); });
      await remove();
    },
  };
}

async function until(what, test, ms = 20000) {
  for (const end = Date.now() + ms; ;) {
    const result = await Promise.resolve().then(test).catch(() => null);
    if (result) return result;
    if (Date.now() > end) throw Error('Timed out waiting for ' + what);
    await sleep(30);
  }
}

// What a case works with: one chat, its window and its core.
async function openCase(edge) {
  const core = await startCore(), { chat } = core;
  const open = async () => {
    const w = await edge.window(core.url + '/#/conversation/c1');
    await until('the chat', () => w.js('!!list() && live.some(s => s.chats && s.readyState === 1)'), 40000);
    await until('a calm page', () => w.js('calm()'), 40000);
    return w;
  };
  let w;
  const p = {
    chat, core, open, faults: () => w?.faults ?? [],
    async show() { w = await open(); },
    js: code => w.js(code),
    turn: n => new Turn(chat, n),
    calm: () => until('a calm page', () => w.js('calm()')),
    reads: () => chat.reads.filter(read => read === 200).length,
    // Every load of the list, of any size. AionDX's script also looks at the newest row alone every few seconds.
    loads: () => chat.reads.filter(read => read !== 1),
    async cut() { await w.js('window.before = live.length'); core.cut(); await until('the close', () => w.js('live.slice(0, before).every(s => s.readyState === 3)')); },
    async back() { core.back(); await until('the reconnect', () => w.js('live.slice(before).some(s => s.chats && s.readyState === 1)')); },
    async reloaded(count) { await until('the read', () => p.reads() >= count); await sleep(300); },
    async at() { const { x, y, width, height } = await w.js('list().getBoundingClientRect().toJSON()'); return { x: x + width / 2, y: y + height / 2 }; },
    async wheel(deltaY, times) {
      const at = await p.at();
      for (let i = 0; i < times; i++) { await w.cmd('Input.dispatchMouseEvent', { type: 'mouseWheel', ...at, deltaX: 0, deltaY }); await sleep(50); }
      await sleep(400);
    },
    // The wheel first, because AionDX puts a list back to its end unless the reader has scrolled up.
    async up(top) { await p.wheel(-200, 1); await w.js('list().scrollTop = ' + top); await sleep(300); },
    async click() { const at = await p.at(); for (const type of ['mousePressed', 'mouseReleased']) await w.cmd('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 }); },
    // Pieces of an answer, numbered so that a gap or a double shows.
    count(turn, from, to) { for (let i = from; i <= to; i++) turn.say('X' + String(i).padStart(3, '0') + ' '); },
    lines(turn, from, to) { for (let i = from; i <= to; i++) turn.say('Line ' + i + ' of the answer.\n\n'); },
    numbers: async () => [...(await w.js('said()')).matchAll(/X(\d{3})/g)].map(m => +m[1]),
    async whole(to) {
      const want = Array.from({ length: to }, (_, i) => i + 1);
      await until('the text', async () => (await p.numbers()).join() === want.join(), 5000).catch(() => {});
      assert.deepEqual(await p.numbers(), want);
    },
    // Out of sight for 0027-fast-streams, as aiondx-ui.js marks the columns of a team. That script would write its own set here.
    far: () => w.js("{ const far = new Set(['c1']); far.forEach = () => {}; Object.defineProperty(window, '__aiondxOffscreen', { get: () => far, set() {} }); } 0"),
    async lineStayed(text) {
      const drawn = await w.js('drawn');
      assert.ok(drawn.length > 5, 'frames were drawn');
      assert.deepEqual([...new Set(drawn)], [drawn[0]], '"' + text + '" moved');
    },
    history(count, more = () => '') { for (let n = 0; n < count; n++) { const i = chat.rows.length + 1; chat.row(i % 2 ? 'right' : 'left', 'Row ' + i + ' of the history' + (i % 2 ? '' : more(i))); } },
  };
  return p;
}

const CASES = {
  async gap(p) {
    p.history(1); await p.show();
    const turn = p.turn(); p.count(turn, 1, 25); await p.whole(25);
    const reads = p.reads();
    await p.cut(); p.count(turn, 26, 36); await p.back(); await p.reloaded(reads + 1);
    p.count(turn, 37, 54); turn.end();
    await p.whole(54);
    assert.equal(p.reads(), reads + 2, 'one read at the reconnect and one when the turn ends');
    const next = p.turn(2); next.say('Next.'); next.end(); await sleep(600);
    assert.equal(p.reads(), reads + 2, 'no more reads after that');
  },
  // Pieces that wait in the window when the chat is read, and that the saved copy already has.
  async waitingPieces(p) { await waitingPieces(p, false); },
  async waitingPiecesFar(p) { await waitingPieces(p, true); },
  // A chat out of sight gets its pieces about once a second. All of them have to come, once.
  async farChat(p) {
    p.history(1); await p.show();
    const turn = p.turn(); p.count(turn, 1, 25); await p.whole(25); await p.far();
    const loads = p.loads().length, reads = p.reads();
    await p.cut(); p.count(turn, 26, 36); await p.back(); await p.reloaded(reads + 1);
    p.count(turn, 37, 54); await sleep(200); p.count(turn, 55, 61); turn.end();
    await p.whole(61); await sleep(1500); await p.whole(61);
    assert.deepEqual(p.loads().slice(loads), [200, 200], 'one read at the reconnect and one when the turn ends, of any size');
  },
  async twoCuts(p) {
    p.history(1); await p.show();
    const turn = p.turn(); p.count(turn, 1, 25); await p.whole(25);
    const reads = p.reads();
    await p.cut(); p.count(turn, 26, 33); await p.back(); await p.reloaded(reads + 1); p.count(turn, 34, 50); await sleep(300);
    await p.cut(); p.count(turn, 51, 57); await p.back(); await p.reloaded(reads + 2); p.count(turn, 58, 70); turn.end();
    await p.whole(70);
  },
  // Pieces that waited in the window until after the read must not be added to the complete text.
  async hiddenWindow(p) {
    p.history(1); await p.show();
    const turn = p.turn(); p.count(turn, 1, 25); await p.whole(25);
    const reads = p.reads();
    await p.cut(); p.count(turn, 26, 36); await p.back(); await p.reloaded(reads + 1);
    await p.js('window.slow = true'); p.count(turn, 37, 54); turn.end(); await sleep(2600);
    await p.whole(54);
  },
  async failedReads(p) {
    p.history(1); await p.show();
    const turn = p.turn(); p.count(turn, 1, 25); await p.whole(25);
    const reads = p.reads();
    await p.cut(); p.count(turn, 26, 36); await p.back(); await p.reloaded(reads + 1);
    p.count(turn, 37, 54); p.chat.fail = 2; turn.end();
    await until('two failed reads', () => p.chat.fail === 0); await sleep(300);
    const next = p.turn(2); next.say('Next.'); next.end();
    await p.whole(54);
  },
  // The page opens with 50 rows and the reload reads 200, so rows are added above the reader.
  async rowsAbove(p) {
    p.history(260); await p.show();
    const turn = p.turn(); p.lines(turn, 1, 12); await sleep(500); await p.wheel(-200, 5);
    const text = await p.js('watchLine()'), { rows } = await p.js('lane()'), reads = p.reads();
    await p.cut(); p.lines(turn, 13, 20); await p.back(); await p.reloaded(reads + 1);
    assert.ok((await p.js('lane()')).rows > rows, 'rows were added');
    p.lines(turn, 21, 60); turn.end(); await sleep(900);
    await p.lineStayed(text);
  },
  async gapAbove(p) {
    p.history(1); await p.show();
    const turn = p.turn(); p.lines(turn, 1, 30); await sleep(300);
    const reads = p.reads();
    await p.cut(); p.lines(turn, 31, 45); await p.back(); await p.reloaded(reads + 1);
    p.lines(turn, 46, 90); await sleep(500); await p.wheel(-200, 3);
    const text = await p.js('watchLine()');
    turn.end(); await until('the missing lines', () => p.js('/Line 43 /.test(said())'), 5000); await sleep(500);
    await p.lineStayed(text);
  },
  // Patch 0013 cuts a list at its end to 100 rows once it has 200.
  async atTheEnd(p) {
    p.history(260); await p.show();
    const turn = p.turn(); p.lines(turn, 1, 12); await sleep(500);
    const reads = p.reads();
    await p.cut(); p.lines(turn, 13, 20); await p.back(); await p.reloaded(reads + 1); await sleep(300);
    assert.ok((await p.js('lane()')).gap <= 4, 'at the end after the reload');
    p.lines(turn, 21, 60); turn.end(); await sleep(900);
    assert.ok((await p.js('lane()')).gap <= 4, 'at the end after the turn');
  },
  async latePictures(p) { await latePictures(p, false); },
  async clickBeforePictures(p) { await latePictures(p, true); },
  // The core can take a command out of the answer and hide the parts after it when the turn ends.
  async rewritten(p) {
    p.history(1); await p.show();
    const turn = p.turn(); turn.say('First part, with a long command that the core takes out.'); turn.acp('k1', true); turn.say('Second part.'); await sleep(300);
    const reads = p.reads();
    await p.cut();
    turn.end(rows => { rows.find(row => row.id === 'answer1').content.content = 'The final text.'; rows.find(row => row.id === 'part1-1').hidden = true; });
    await p.back(); await p.reloaded(reads + 1);
    assert.match(await p.js('said()'), /The final text\./);
    assert.doesNotMatch(await p.js('said()'), /First part/);
  },
  async olderPages(p) {
    p.history(420); await p.show();
    const reads = p.reads();
    await p.cut(); await p.back(); await p.reloaded(reads + 1);
    // Stock loads a page on a scroll event, and a list that is already at its top sends none.
    await p.up(600);
    const { rows } = await p.js('lane()');
    await p.wheel(-300, 3);
    await until('older messages after the first trip to the top', async () => (await p.js('lane()')).rows > rows, 5000);
    for (let i = 0; i < 20 && (await p.js('lane()')).rows < 420; i++) { await p.up(600); await p.wheel(-300, 3); }
    assert.equal((await p.js('lane()')).rows, 420);
  },
  // The page asks for an older page, and the reload brings those rows first.
  async olderPageLate(p) {
    p.history(420); await p.show();
    p.chat.wait = 3000; await p.up(600); await p.wheel(-300, 3);
    await until('the older page', () => p.chat.reads.includes('older'));
    const text = await p.js('watchLine()'), reads = p.reads();
    await p.cut(); await p.back(); await p.reloaded(reads + 1); await sleep(3200);
    await p.lineStayed(text);
  },
  // More was written during the disconnect than one read returns.
  async longAbsence(p) { await longAbsence(p); },
  async longAbsenceTwice(p) { await longAbsence(p, true); },
  // The page starts in the middle of a long group of steps, and the reload adds the earlier ones to it.
  async stepsAbove(p) {
    p.history(1);
    const turn = p.turn(); for (let i = 1; i <= 120; i++) turn.acp('step' + i, i < 120);
    await p.show(); await p.wheel(-200, 3);
    await p.js(`window.step = [...list().querySelectorAll('.tool-group-summary__body > *')].find(e => e.getBoundingClientRect().top > list().getBoundingClientRect().top),
      window.stepText = step.textContent, window.stepAt = step.getBoundingClientRect().top, 0`);
    const steps = () => p.js("list().querySelectorAll('.tool-group-summary__body > *').length"), before = await steps(), reads = p.reads();
    await p.cut(); await p.back(); await p.reloaded(reads + 1); await sleep(500);
    assert.ok(await steps() > before, 'steps were added');
    assert.ok(Math.abs(await p.js("[...list().querySelectorAll('.tool-group-summary__body > *')].find(e => e.textContent === stepText).getBoundingClientRect().top - stepAt")) <= 1, 'the step stayed');
  },
  // The window can already show a step that the saved group does not have yet.
  async newerStep(p) {
    p.history(1); await p.show();
    const turn = p.turn(); turn.group(['g1', 'g2']); p.chat.rows.at(-1).content.pop(); await sleep(300);
    const steps = () => p.js("(list().textContent.match(/echo g\\d/g) ?? []).sort().join()");
    assert.equal(await steps(), 'echo g1,echo g2');
    const reads = p.reads();
    await p.cut(); await p.back(); await p.reloaded(reads + 1);
    assert.equal(await steps(), 'echo g1,echo g2');
    turn.group(['g1', 'g2'], true); turn.end(); await sleep(900);
    assert.equal(await steps(), 'echo g1,echo g2');
  },
  async tools(p) {
    p.history(1); await p.show();
    const turn = p.turn();
    const steps = [() => turn.think('Let me see.'), () => turn.say('I start with a command.'), () => turn.acp('a1'), () => turn.acp('a1', true),
      () => turn.call('b1'), () => turn.call('b1', true), () => turn.group(['g1', 'g2']), () => turn.group(['g1', 'g2'], true),
      () => turn.tip('A tip from the agent'), () => turn.say('Halfway.'), () => turn.acp('a2')];
    for (const step of steps) { step(); await sleep(40); }
    await sleep(300);
    const reads = p.reads();
    await p.cut(); turn.acp('a2', true); turn.say('Missed text.'); turn.acp('a3', true); await p.back(); await p.reloaded(reads + 1);
    turn.tip('A tip from the agent'); await sleep(40); turn.say('The end.'); turn.end(); await sleep(900);
    // A slow window takes longer than that to draw the last rows.
    const fresh = await (await p.open()).js('shown()');
    await until('the same rows', async () => JSON.stringify(await p.js('shown()')) === JSON.stringify(fresh), 5000).catch(() => {});
    assert.deepEqual(await p.js('shown()'), fresh, 'the same rows as in a new window');
  },
  async question(p) {
    p.history(1); await p.show();
    const turn = p.turn(); turn.say('Before the question.'); await sleep(60); turn.ask(); await sleep(60); p.count(turn, 1, 25); await p.whole(25);
    const { rows } = await p.js('lane()'), reads = p.reads();
    await p.cut(); await p.back(); await p.reloaded(reads + 1); p.count(turn, 26, 40);
    await p.whole(40);
    assert.equal((await p.js('lane()')).rows, rows, 'the running text was not split');
  },
};

async function waitingPieces(p, far) {
  p.history(1); await p.show();
  const turn = p.turn(); p.count(turn, 1, 25); await p.whole(25);
  if (far) await p.far();
  const loads = p.loads().length, reads = p.reads();
  await p.cut();
  // The first pieces are handed over at once, the others wait. The core answers after both, with 40 pieces saved.
  p.chat.during = () => { p.count(turn, 26, 28); setTimeout(() => p.count(turn, 29, 40), 200); };
  await p.back(); await p.reloaded(reads + 1); await p.whole(40);
  await sleep(1500); await p.whole(40);
  p.count(turn, 41, 47); await p.whole(47);
  assert.deepEqual(p.loads().slice(loads), [200], 'the chat was read once');
  turn.end(); await p.whole(47);
}

async function longAbsence(p, twice) {
  p.history(60); await p.show(); await p.wheel(-200, 3);
  const text = await p.js('watchLine()');
  // Another row from the middle comes in live after the reconnect. It must not pass for one from before.
  const live = () => {
    const { id, created_at, content } = p.chat.rows[360];
    p.core.push('message.userCreated', { conversation_id: 'c1', msg_id: id, content: content.content, position: 'left', status: 'finish', hidden: false, created_at });
  };
  await p.cut(); p.history(500);
  if (twice) {
    p.chat.fail = 2; await p.back();
    await until('two failed reads', () => p.chat.fail === 0); live(); await sleep(400);
    await p.cut();
  } else p.chat.during = live;
  await p.back();
  await until('the missed rows', async () => (await p.js('lane()')).rows > 200, 8000); await sleep(600);
  const rows = await p.js('shown().map(row => +row.match(/Row (\\d+)/)[1])');
  assert.equal(rows.at(-1), 560);
  assert.deepEqual(rows, rows.map((_, i) => rows[0] + i), 'no row is missing in between');
  await p.lineStayed(text);
}

async function latePictures(p, click) {
  p.history(60, i => '\n\n![p](' + p.core.url + '/picture/' + (i <= 10 ? 'late' : 'soon') + '/' + i + '.svg)'); await p.show();
  const turn = p.turn(); p.lines(turn, 1, 12); await sleep(500); await p.calm(); await p.wheel(-200, 6);
  const text = await p.js('watchLine()'), reads = p.reads();
  let arrive; p.core.pictures = new Promise(resolve => { arrive = resolve; });
  await p.cut(); turn.end(); await p.back(); await p.reloaded(reads + 1);
  assert.ok(await p.js('blocks().some(node => [...node.querySelectorAll("img")].some(img => !img.complete))'), 'the pictures are still on their way');
  const { top } = await p.js('lane()');
  if (click) await p.click();
  arrive();
  await until('the pictures', () => p.js('blocks().every(node => [...node.querySelectorAll("img")].every(img => img.complete))')); await sleep(500);
  if (click) assert.equal((await p.js('lane()')).top, top, 'the list is left alone after a click');
  else await p.lineStayed(text);
}

(async () => {
  const only = option('--only')?.split(',');
  const queue = Object.keys(CASES).filter(name => !only || only.includes(name));
  assert.ok(queue.length && (!only || queue.length === only.length), 'unknown case');
  const total = queue.length;
  let failed = 0;
  const edge = await startEdge();
  try {
    // More windows at once would slow the page down and blur the timing.
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let name; (name = queue.shift());) {
        let p;
        try {
          p = await openCase(edge);
          await CASES[name](p);
          assert.deepEqual(p.faults(), [], 'exceptions in the page');
          console.log('PASS ' + name);
        } catch (e) {
          failed++;
          console.log('FAIL ' + name + ': ' + e.message.split('\n').slice(0, 12).join('\n     '));
        } finally { p?.core.close(); }
      }
    }));
  } finally { await edge.close(); }
  console.log((total - failed) + ' of ' + total + ' passed');
  process.exitCode = failed ? 1 : 0;
})().catch(error => { console.error(error); process.exitCode = 1; });
