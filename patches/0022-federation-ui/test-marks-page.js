'use strict';
// node patches/0022-federation-ui/test-marks-page.js <folder with the patched app's out/, unpacked> [--released]
// Which rows of a team's chats get a mark about another PC, in AionUi's real page in headless Edge: messages do, the rows AionUi makes itself
// (grouped steps, changed files, artifacts) never do. The page gets this folder's aiondx-federation-team.js; --released keeps the one it
// came with. Four chats: one longer than a page of the store, and one each whose store answers, is slow, and is away. About a minute.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const root = path.resolve(process.argv[2], 'out', 'renderer'), RELEASED = process.argv.includes('--released');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0;
const check = (name, ok, detail) => { if (ok) passed++; else failed++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + '   ' + detail); };

const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2' };
const BUSY = { state: 'running', can_send_message: false, has_task: true, is_processing: true, pending_confirmations: 0, turn_id: 't1', processing_started_at: Date.now() - 5000 };
const CHATS = ['c1', 'c2', 'c3', 'c4'], T0 = Date.now() - 8.5e6;
const PEER = { instanceId: 'ibob', personId: 'pbob', personLabel: 'Bob', label: 'Bob laptop', samePerson: false };
const text = (chat, id, n, more) => ({ id, msg_id: 'm-' + id, conversation_id: chat, type: 'text', position: 'left', status: 'finish', hidden: false, created_at: T0 + n * 1000, content: { content: 'Line ' + id, ...more } });
const step = (chat, id, n) => ({ id, msg_id: 'm-' + id, conversation_id: chat, type: 'acp_tool_call', position: 'left', status: 'finish', hidden: false, created_at: T0 + n * 1000,
  content: { session_id: 's1', update: { session_update: 'tool_call', tool_call_id: 'tc-' + id, title: 'Read ' + id, kind: 'read', status: 'completed', raw_input: { path: id } } } });
const files = (chat, id, n) => ({ id, msg_id: 'm-' + id, conversation_id: chat, type: 'tool_group', position: 'left', status: 'finish', hidden: false, created_at: T0 + n * 1000,
  content: [{ call_id: 'w-' + id, name: 'WriteFile', description: 'a.txt', status: 'Success', render_output_as_markdown: false, result_display: { file_diff: '--- a.txt\n+++ a.txt\n@@ -1 +1 @@\n-old\n+new\n', file_name: 'a.txt' } }] });
const GONE = { teammateMessage: true, senderName: 'Somebody who left' };   // no sender chat, and no member has that name any more
const REMOTE = { teammateMessage: true, senderName: "Bob laptop (Bob's PC, remote)" };
const live = (chat, id, content) => ({ id, msg_id: 'm-' + id, conversation_id: chat, type: 'text', position: 'left', status: 'finish', hidden: false, created_at: Date.now(), content: { content: 'Line ' + id, ...content } });
// in each chat: what a member here wrote, one under a name nobody has any more, two from another PC (one the store knows, one it never has),
// one the page can't read (see inPage) that the store never has, grouped steps and changed files
const each = (c) => [text(c, 'own-' + c, 1), text(c, 'gone-' + c, 2, GONE), text(c, 'far-' + c, 3, REMOTE), text(c, 'never-' + c, 4, REMOTE), text(c, 'blank-' + c, 5, REMOTE), step(c, 'step-' + c, 6), files(c, 'files-' + c, 7)];
const STORED = {
  c1: [...each('c1'), ...Array.from({ length: 150 }, (_, i) => text('c1', 'fill' + i, 10 + i)), text('c1', 'gone2', 200, GONE), text('c1', 'blankknown', 201)],
  c2: [...each('c2'), text('c2', 'mate', 8, { teammateMessage: true, senderName: 'Lead', senderConversationId: 'c1' }), text('c2', 'unnamed', 9, REMOTE)],
  c3: each('c3'), c4: each('c4')
};
const SLOW = { c3: 7000 };
// the script's own reading (compact): it names the senders of the messages it knows
const read = (chat, anchor) => {
  const all = STORED[chat].filter((r) => !/^(never|blank-)/.test(r.id)).map((r) => /^far/.test(r.id) ? { ...r, federation: { msgId: 'f-' + r.id, peer: PEER } } : r), at = all.findIndex((r) => r.id === anchor || r.msg_id === anchor);
  return !anchor ? all.slice(-100) : at < 0 ? null : all.slice(Math.max(0, at - 50), at + 50);
};
const card = (chat) => [{ id: 'art-' + chat, conversation_id: chat, kind: 'cron_trigger', status: 'active', created_at: T0 + 5000, updated_at: T0 + 5000, payload: { cron_job_id: 'job1', cron_job_name: 'Morning', triggered_at: T0 + 5000 } }];
const conversation = (id) => ({ id, name: 'Chat ' + id, type: 'acp', created_at: Date.now() - 9e6, updated_at: Date.now() - 9e6, status: 'running', source: 'aionui',
  extra: { backend: 'claude', workspace: 'C:/work', agent_name: 'Claude', team_id: 'team1' }, model: null, runtime: BUSY });
const members = CHATS.map((id, i) => ({ slot_id: 'slot' + (i + 1), assistant_name: 'Claude', name: i ? 'Member ' + i : 'Lead', role: i ? 'teammate' : 'lead', conversation_id: id, assistant_backend: 'claude', backend: 'claude',
  model: 'default', status: 'active', pending_confirmations: 0, context_reset: { supported: false, availability: 'unsupported' } }));
const team = { id: 'team1', name: 'Team', workspace: 'C:/work', workspace_mode: 'shared', leader_assistant_id: 'slot1', assistants: members, agents: members, created_at: Date.now() - 9e6, updated_at: Date.now() - 9e6 };
const answer = (route, query) => {
  const chat = /^\/api\/conversations\/(c\d+)(\/.*)?$/.exec(route);
  if (route === '/api/federation/admin/status') return { success: true, data: { enabled: true, runId: 'run1', sharedTeams: true, instance: { id: 'ime', personId: null, label: 'Desk PC', isPersonKeyHolder: true, keyEpoch: 1 }, listener: { port: 47840, bound: true, addresses: [] }, peers: 1, extraBinds: [], availableAddresses: [] } };
  if (/^\/api\/federation\/admin\//.test(route)) return { success: true, data: [] };
  const cards = /^\/api\/conversations\/(c\d)\/artifacts$/.exec(route);
  if (cards) return { success: true, data: card(cards[1]) };
  const script = query.get('content_mode') === 'compact' && query.get('limit') === '100';
  if (script && chat && chat[2] === '/messages' && !read(chat[1], query.get('anchor_message_id'))) return null;
  if (route === '/auth/status') return { mode: 'password', authenticated: true, user: { id: 'u1', username: 'tester' } };
  if (chat && chat[2] === '/messages') return { success: true, data: { items: script ? read(chat[1], query.get('anchor_message_id')) : STORED[chat[1]], oldest_cursor: null, newest_cursor: null, has_more_before: false, has_more_after: false } };
  if (chat && chat[2] === '/confirmations') return { success: true, data: [] };
  if (chat && !chat[2]) return { success: true, data: conversation(chat[1]) };
  if (route === '/api/conversations') return { success: true, data: { items: CHATS.map(conversation), total: CHATS.length, has_more: false } };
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
  // when each row came, when it was marked, and whether that mark ever went
  window.seen = {};
  const look = () => { for (const e of document.querySelectorAll('[data-slot-id] [id^="message-"]')) {
    if (/^message-(blank|liveblank)/.test(e.id)) for (const k of Object.keys(e)) if (k.startsWith('__reactFiber$')) delete e[k];
    const s = window.seen[e.id.slice(8)] ??= { came: performance.now(), marked: null, lost: false }, on = !!e.querySelector('.aiondx-fedt-badge');
    if (on && s.marked === null) s.marked = Math.round(performance.now() - s.came);
    if (!on && s.marked !== null) s.lost = true;
  } };
  new MutationObserver(look).observe(document, { childList: true, subtree: true });
}

(async () => {
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };
    if (/^\/(api|auth)\//.test(url.pathname)) {
      const body = answer(url.pathname, url.searchParams), chat = /^\/api\/conversations\/(c\d)\/messages$/.exec(url.pathname), script = chat && url.searchParams.get('content_mode') === 'compact' && url.searchParams.get('limit') === '100';
      if (script && chat[1] === 'c4') return send(500, '{"success":false}');
      const give = () => body ? send(200, JSON.stringify(body)) : send(404, '{"success":false}');
      return script && SLOW[chat[1]] ? void setTimeout(give, SLOW[chat[1]]) : give();
    }
    const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname);
    if (url.pathname === '/sw.js' || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(404, '');
    let data = fs.readFileSync(file.endsWith('aiondx-federation-team.js') && !RELEASED ? path.join(__dirname, 'aiondx-federation-team.js') : file);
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-0022-marks-'));
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio',
    '--user-data-dir=' + profile, '--remote-debugging-port=0', '--window-size=1600,900', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let ws, send = () => Promise.resolve();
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
    await until('the chats of the team', `document.querySelectorAll('[data-slot-id] [data-testid=message-list-scroller]').length === ${CHATS.length}`);
    // live rows: AionUi makes up the ids of steps, and the store never has them
    for (const chat of CHATS) {
      for (let n = 0; n < 2; n++) push('message.stream', { conversation_id: chat, msg_id: 'live-' + chat + n, turn_id: 't1', type: 'acp_tool_call', hidden: false,
        data: { session_id: 's1', update: { session_update: 'tool_call', tool_call_id: 'live-' + chat + n, title: 'Bash live ' + n, kind: 'execute', status: 'completed', raw_input: { command: 'echo ' + n } } } });
      push('message.stream', { conversation_id: chat, msg_id: 'livefiles-' + chat, turn_id: 't1', type: 'tool_group', hidden: false, data: files(chat, 'x', 0).content });
      push('message.stream', { conversation_id: chat, msg_id: 'reply-' + chat, turn_id: 't1', type: 'content', hidden: false, data: { content: 'A reply that streams in.' } });
      for (const [id, content] of [['livefar-', REMOTE], ['livegone-', GONE], ['liveblank-', REMOTE]]) push('message.stream', { conversation_id: chat, msg_id: 'm-' + id + chat, turn_id: 't1', type: 'teammate_message', hidden: false, data: live(chat, id + chat, content) });
    }
    await sleep(45000);   // well past the 15 seconds, and past the reading of the long chat back to its beginning
    const all = await js(`[...document.querySelectorAll('[data-slot-id] [id^="message-"]')].map((e) => { const b = e.querySelector('.aiondx-fedt-badge'), id = e.id.slice(8); return { id, chat: 'c' + e.closest('[data-slot-id]').getAttribute('data-slot-id').slice(4), is: e.getAttribute('data-message-type') || (/tool_summary|file_summary/.exec(e.className) || [e.getAttribute('data-conversation-artifact-kind')])[0], mark: b ? b.textContent : '', ...window.seen[id] }; })`);
    const ASKS = 'Remote? \u00b7 checking who sent this', FROM = 'Remote \u00b7 from Bob\u2019s Bob laptop', NOBODY = 'Remote \u00b7 from a PC that could not be named';
    const row = (id) => all.find((r) => r.id === id) || { mark: 'no such row' }, brief = (list) => JSON.stringify(list.map((r) => [r.id, r.is, r.mark, r.marked, r.lost]));
    if (process.argv.includes('--rows')) console.log(all.filter((r) => !/^fill/.test(r.id)).map((r) => [r.chat, r.is, r.id.slice(0, 14), r.mark || '-', 'after ' + r.marked, r.lost ? 'went' : ''].join(' | ')).join('\n'));
    for (const [chat, store] of [['c1', 'the store answers, a long chat'], ['c2', 'the store answers'], ['c3', 'the store is slow'], ['c4', 'the store is away']]) {
      const made = all.filter((r) => r.chat === chat && /summary|cron/.test(r.is)), kinds = new Set(made.map((r) => r.is)), liveOnes = made.filter((r) => !/^(step|files|art)/.test(r.id));
      check(store + ': rows AionUi makes itself never get a mark', kinds.has('tool_summary') && kinds.has('file_summary') && kinds.has('cron_trigger') && liveOnes.length > 1 && made.every((r) => r.marked === null), brief(made.filter((r) => r.marked !== null)));
      const gone = [row('gone-' + chat), row('livegone-' + chat), ...(chat === 'c1' ? [row('gone2')] : [])], own = [row('own-' + chat), ...(chat === 'c2' ? [row('mate')] : [])];
      check(store + ': a message the core didn\'t name as remote is not in question any more', gone.every((r) => r.mark === '') && own.every((r) => r.marked === null && r.mark === ''), brief([...gone, ...own]));
      const blank = [row('blank-' + chat), row('liveblank-' + chat)];
      check(store + ': a message nobody can read stays marked until the store has it', blank.every((r) => r.mark === ASKS && r.marked < 4000 && !r.lost) && (chat !== 'c1' || row('blankknown').mark === ''), brief(blank));
      const far = [row('far-' + chat), row('never-' + chat), row('livefar-' + chat)];
      check(store + ': a message from another PC is marked at once, and never cleared', far.every((r) => r.mark && r.marked !== null && r.marked < 1500 && !r.lost) && row('far-' + chat).mark === (chat === 'c4' ? ASKS : FROM), brief(far));
    }
    check('one the store has without a sender says so', row('unnamed').mark === NOBODY, row('unnamed').mark);
  } finally {
    await Promise.race([send('Browser.close').catch(() => {}), sleep(3000)]);
    ws?.close(); for (const s of sockets) s.destroy(); server.close(); server.closeAllConnections?.();
    if (edge.exitCode === null) await Promise.race([new Promise((r) => edge.once('exit', r)), sleep(5000)]);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* Edge lets go of it later */ }
  }
  console.log(passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
