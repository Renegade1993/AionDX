'use strict';
// node patches/0027-live-connection/test-questions-page.js <folder with the patched app's out/, unpacked> [--lanes 12] [--rate 15] [--slow 4]
// How soon a question for the user shows, in the real page in headless Edge, on a team page where every other chat is writing. The page itself
// takes the times: from the moment its connection gets the question to the notice AionDX acts on, and to the card in the chat.
// Wanted: a chat in view has its card within a second; for a chat out of view the notice comes within two. The rest is printed. About half a minute.
// --slow 4 gives the page a quarter of the processor, as on a PC with much else to do.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const option = (name, or) => { const i = process.argv.indexOf(name); return i < 0 ? or : Number(process.argv[i + 1]); };
const root = path.resolve(process.argv[2], 'out', 'renderer'), LANES = option('--lanes', 12), RATE = option('--rate', 15), SLOW = option('--slow', 1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0;
const check = (name, ok, detail) => { if (ok) passed++; else failed++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + '   ' + detail); };

const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2' };
const BUSY = { state: 'running', can_send_message: false, has_task: true, is_processing: true, pending_confirmations: 0, turn_id: 't1', processing_started_at: Date.now() - 5000 };
const CHATS = Array.from({ length: LANES }, (_, i) => 'c' + (i + 1));
const rows = (chat) => Array.from({ length: 40 }, (_, i) => ({ id: chat + 'old' + i, msg_id: chat + 'old' + i, conversation_id: chat, type: 'text', position: i % 2 ? 'left' : 'right', status: 'finish', hidden: false, created_at: Date.now() - 8.5e6 + i * 1000, content: { content: 'Line ' + i } }));
const conversation = (id) => ({ id, name: 'Chat ' + id, type: 'acp', created_at: Date.now() - 9e6, updated_at: Date.now() - 9e6, status: 'running', source: 'aionui',
  extra: { backend: 'claude', workspace: 'C:/work', agent_name: 'Claude', team_id: 'team1' }, model: null, runtime: BUSY });
const members = CHATS.map((id, i) => ({ slot_id: 'slot' + (i + 1), assistant_name: 'Claude', name: i ? 'Member ' + i : 'Lead', role: i ? 'teammate' : 'lead', conversation_id: id, assistant_backend: 'claude', backend: 'claude',
  model: 'default', status: 'active', pending_confirmations: 0, context_reset: { supported: false, availability: 'unsupported' } }));
const team = { id: 'team1', name: 'Team', workspace: 'C:/work', workspace_mode: 'shared', leader_assistant_id: 'slot1', assistants: members, agents: members, created_at: Date.now() - 9e6, updated_at: Date.now() - 9e6 };
const answer = (route) => {
  const chat = /^\/api\/conversations\/(c\d+)(\/.*)?$/.exec(route);
  if (route === '/auth/status') return { mode: 'password', authenticated: true, user: { id: 'u1', username: 'tester' } };
  if (chat && chat[2] === '/messages') return { success: true, data: { items: rows(chat[1]), oldest_cursor: null, newest_cursor: null, has_more_before: false, has_more_after: false } };
  if (chat && chat[2] === '/confirmations') return { success: true, data: [] };
  if (chat && !chat[2]) return { success: true, data: conversation(chat[1]) };
  if (route === '/api/conversations') return { success: true, data: { items: CHATS.map(conversation), total: LANES, has_more: false } };
  if (route === '/api/teams') return { success: true, data: [team] };
  if (route === '/api/teams/team1') return { success: true, data: team };
  if (route === '/api/teams/team1/run-state') return { success: true, data: { session_generation: null, active_run: null, slot_work: [] } };
  if (/^\/api\/teams\/team1\/(session|active-lease|agents\/.*\/attach)$/.test(route)) return { success: true, data: null };
  if (/^\/api\/settings|\/ensure$/.test(route)) return { success: true, data: {} };
  if (/\/(jobs|assistants|management|artifacts|mailbox|tasks|activity)$/.test(route)) return { success: true, data: [] };
  return null;
};

// Runs in the page before its own scripts: when a question reaches the connection, the notice and the message list.
function inPage() {
  try { localStorage.setItem('onboarding.openingGuideSeen_v1', 'true'); localStorage.setItem('aionui.dx.whatsnew.seen', '99.0.0'); } catch { /* no storage */ }
  window.times = {};
  const note = (id, what) => { const t = window.times[id] ??= {}; t[what] ??= performance.now(); };
  const Socket = window.WebSocket;
  window.WebSocket = class extends Socket {
    constructor(...a) { super(...a); this.addEventListener('message', (e) => { const id = /"tool_call_id":"(ask-[\w-]+)"/.exec(e.data)?.[1]; if (id) note(id, 'came'); }); }
  };
  let on;
  Object.defineProperty(window, '__aionDxOnAsk', { configurable: true, set(f) { on = f; }, get() { return (a) => { const id = a?.data?.tool_call?.tool_call_id; if (id) note(id, 'noticed'); return on?.(a); }; } });
  new MutationObserver(() => { for (const c of document.querySelectorAll('[data-testid="message-acp-permission-card"]')) { const id = /ask-c\d+-\d/.exec(c.textContent)?.[0]; if (id) note(id, 'drawn'); } }).observe(document, { subtree: true, childList: true, characterData: true });
}

(async () => {
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };
    if (/^\/(api|auth)\//.test(url.pathname)) { const body = answer(url.pathname); return body ? send(200, JSON.stringify(body)) : send(404, '{"success":false}'); }
    const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname);
    if (url.pathname === '/sw.js' || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(404, '');
    let data = fs.readFileSync(file);
    // the page's script rule belongs to the app's own window
    if (file.endsWith('index.html')) data = data.toString('utf8').replace(/<meta[^>]+http-equiv="Content-Security-Policy"[^>]*>/i, '');
    return send(200, data, TYPES[path.extname(file)] ?? 'application/octet-stream');
  });
  server.on('upgrade', (req, stream) => {
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    stream.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    sockets.add(stream);
    stream.on('data', () => {}).on('error', () => {}).on('close', () => sockets.delete(stream));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const push = (name, data) => {
    const text = Buffer.from(JSON.stringify({ name, data })), head = text.length < 126 ? Buffer.from([0x81, text.length]) : Buffer.from([0x81, 126, text.length >> 8, text.length & 255]);
    for (const s of sockets) s.write(Buffer.concat([head, text]));
  };
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-0027-asks-'));
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio',
    '--user-data-dir=' + profile, '--remote-debugging-port=0', '--window-size=1600,900', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let ws, writing, send = () => Promise.resolve();
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 300 && !fs.existsSync(portFile); i++) await sleep(100);
    await sleep(100);
    const [port, route] = fs.readFileSync(portFile, 'utf8').split('\n').map((l) => l.trim());
    ws = new WebSocket('ws://127.0.0.1:' + port + route);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(Error('Edge does not answer')); });
    let id = 0;
    const calls = new Map();
    ws.onmessage = ({ data }) => { const m = JSON.parse(data), c = calls.get(m.id); if (!c) return; calls.delete(m.id); if (m.error) c.reject(Error(m.error.message)); else c.resolve(m.result); };
    send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { calls.set(++id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params, sessionId })); });
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const js = async (expression) => { const { result, exceptionDetails: d } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId); if (d) throw Error(d.exception?.description ?? d.text); return result.value; };
    const until = async (what, expression, ms = 40000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) { try { if (await js(expression)) return; } catch { /* loading */ } }
      throw Error('Timed out waiting for ' + what + '; the page says: ' + await js('document.body.innerText.slice(0, 400)')); };
    await send('Page.enable', {}, sessionId);
    await send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + inPage + ')()' }, sessionId);
    await send('Page.navigate', { url: base + '/#/team/team1' }, sessionId);
    await until('the chats of the team', `document.querySelectorAll('[data-slot-id] [data-testid=message-list-scroller]').length === ${LANES}`);
    await until('the chats out of view', `window.__aiondxOffscreen && window.__aiondxOffscreen.size > 0`);
    await sleep(1500);
    const hidden = await js('[...window.__aiondxOffscreen]'), seen = CHATS.filter((c) => !hidden.includes(c));
    if (hidden.length < 4 || seen.length < 2) throw Error('in view: ' + seen + '; out of view: ' + hidden);

    if (SLOW > 1) await send('Emulation.setCPUThrottlingRate', { rate: SLOW }, sessionId);
    const quiet = new Set();   // the chat that asks doesn't write on
    let n = 0;
    writing = setInterval(() => { n++; for (const c of CHATS) if (!quiet.has(c)) push('message.stream', { conversation_id: c, msg_id: c + 'r' + Math.floor(n / 60), turn_id: 't1', type: 'content', hidden: false, data: { content: 'Reading file ' + n + ' before changing anything. ' } }); }, 1000 / RATE);
    await sleep(4000);
    const ask = async (chat, k) => {
      const call = 'ask-' + chat + '-' + k;
      quiet.add(chat);
      push('message.stream', { conversation_id: chat, msg_id: 'q' + call, turn_id: 't1', type: 'acp_permission', hidden: false, data: { session_id: 's1',
        tool_call: { tool_call_id: call, title: 'Bash ' + call, kind: 'execute', raw_input: { command: 'echo ' + call } }, options: [{ option_id: 'allow', name: 'Allow', kind: 'allow_once' }, { option_id: 'reject', name: 'Reject', kind: 'reject_once' }] } });
      for (const end = Date.now() + 10000; Date.now() < end; await sleep(100)) if (await js(`!!window.times['${call}']?.drawn`)) break;
      const t = await js(`window.times['${call}'] ?? {}`);
      if (t.drawn === undefined) {
        console.log('no card for ' + call + ' ' + JSON.stringify(t) + '; its chat: ' + await js(`(() => { const c = document.querySelectorAll('[data-slot-id]')[${CHATS.indexOf(chat)}], l = c.querySelector('[data-testid=message-list-scroller]');
        return JSON.stringify({ cards: [...document.querySelectorAll('[data-testid="message-acp-permission-card"]')].map((x) => x.textContent.slice(0, 80)), rows: l.querySelectorAll('[id^="message-"]').length, below: Math.round(l.scrollHeight - l.scrollTop - l.clientHeight), end: l.innerText.slice(-300) }); })()`));
        // late, or never?
        for (const end = Date.now() + 50000; Date.now() < end; await sleep(200)) if (await js(`!!window.times['${call}']?.drawn`)) break;
        const after = await js(`(() => { const x = window.times['${call}'] ?? {}; return x.drawn === undefined ? null : Math.round(x.drawn - x.came); })()`);
        console.log('no card for ' + call + ' within ten seconds: ' + (after === null ? 'none within a minute either' : 'it came after ' + after + ' ms'));
      }
      push('confirmation.remove', { conversation_id: chat, id: call });
      quiet.delete(chat);
      await sleep(700);
      return { notice: t.noticed === undefined ? -1 : Math.round(t.noticed - t.came), card: t.drawn === undefined ? -1 : Math.round(t.drawn - t.came) };
    };
    const late = (list, ms) => list.filter((x) => x < 0 || x > ms).length;
    const inView = [], outOfView = [];
    for (let k = 0; k < 6; k++) { inView.push(await ask(seen[k % seen.length], k)); outOfView.push(await ask(hidden[k % hidden.length], k)); }
    const say = (list, what) => what + ' after ' + list.map((x) => x[what]).join(', ') + ' ms';
    console.log(LANES + ' chats, ' + seen.length + ' in view, ' + RATE + ' updates a second for each' + (SLOW > 1 ? ', the page slowed down ' + SLOW + ' times' : '') + ' (-1: not within ten seconds)');
    check('a chat in view shows its card within a second', !late(inView.map((x) => x.card), 1000), say(inView, 'card') + '; ' + say(inView, 'notice'));
    check('for a chat out of view the notice comes within two seconds', !late(outOfView.map((x) => x.notice), 2000), say(outOfView, 'notice') + '; ' + say(outOfView, 'card'));
  } finally {
    clearInterval(writing);
    await Promise.race([send('Browser.close').catch(() => {}), sleep(3000)]);
    ws?.close(); for (const s of sockets) s.destroy(); server.close(); server.closeAllConnections?.();
    if (edge.exitCode === null) await Promise.race([new Promise((r) => edge.once('exit', r)), sleep(5000)]);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* Edge lets go of it later */ }
  }
  console.log(passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
