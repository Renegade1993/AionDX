'use strict';
// node patches/0001-renderer-dx/test-endless.js <folder with the PATCHED app's out/, unpacked> [--stock-style] [--shot <file.png>]
// On AionUi's unpatched page the script doesn't come to rest, so check 3 fails there.
// An endless animation that runs smoothly keeps the window's main thread at work for as long as it is on the page. Every one has to run in
// steps or be on the list below, with its reason. Two checks, neither depends on how fast the PC is:
// 1. every endless animation in the app's style sheets and in AionDX's scripts;
// 2. what really runs on a team page with running steps, in headless Edge against a small stand-in for the core.
// 3. AionDX's script comes to rest on that page: with nothing going on it doesn't repaint, and one change is followed by a few repaints.
// --stock-style leaves AionDX's rules for AionUi's animations out: the first two checks of the page have to fail then.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');

// Smooth, and why that is all right. Part of the selector, or of the animation's name.
const SMOOTH = {
  'aiondx-stop-fade': 'the stop button of an agent at work: only the opacity of a layer changes, which the graphics card draws without a repaint',
  'animate-bounce': 'nothing in the app uses it',
  'pill-marquee-track': 'a long name in the send box, only while the pointer is on it; text has to move smoothly to be read',
  '_flowRun_': 'a picture on a settings page, never beside a chat',
  '_skeleton_': 'the start page, until it is filled',
  '_skeletonPill_': 'the start page, until it is filled',
  'login-page__': 'the sign-in page, no chat is open yet',
  'arco-progress-line-inner-animate': 'a progress bar, while something is loaded or installed',
  'arco-skeleton-': 'a page, until it is filled',
  'arco-spin-dot': 'a page, until it is filled',
};
// AionUi's animations that AionDX's style puts into steps or stops. `probe` is drawn on the page to see that it does.
const CALMED = {
  'badge-breathing': '<span class="badge-breathing"><i class="arco-badge-status-dot"></i></span>',
  'arco-icon-loading': '<i class="arco-icon-loading"></i>',
  '.loading': '<i class="loading"></i>',
  'animate-spin': '<i class="animate-spin"></i>',
  'speech-loader-spinner': '<i class="speech-loader-spinner"></i>',
  'team-warmup-sweep': '<i class="team-warmup-sweep"></i>',
  'team-warmup-breathe': '<i class="team-warmup-breathe"></i>',
  '.bg-animate': '<i class="bg-animate"></i>',
  'animate-pulse': '<i class="animate-pulse"></i>',
  'animate-wiggle': '<i class="animate-wiggle"></i>',
};

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const root = path.resolve(process.argv[2], 'out', 'renderer'), patches = path.join(__dirname, '..');
const stockStyle = process.argv.includes('--stock-style');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0;
const check = (name, wrong) => { if (wrong.length) { failed++; console.log('FAIL  ' + name + wrong.map((w) => '\n      ' + w).join('')); } else { passed++; console.log('PASS  ' + name); } };

// The page's scripts as this repository has them, whatever the unpacked app holds.
const OURS = {};
for (const patch of fs.readdirSync(patches)) {
  const dir = path.join(patches, patch);
  if (!fs.statSync(dir).isDirectory()) continue;
  for (const name of fs.readdirSync(dir)) if (/^aiondx-.*\.js$/.test(name) && !name.endsWith('.min.js')) OURS[name] = path.join(dir, name);
}
const ours = (name) => {
  const text = fs.readFileSync(OURS[name], 'utf8');
  if (!stockStyle || name !== 'aiondx-ui.js') return text;
  const without = text.split('\n').filter((line) => !/^\s*'\.(badge-breathing|arco-icon-loading|team-warmup)[^']*!important\}',/.test(line)).join('\n');
  if (text.split('\n').length - without.split('\n').length !== 3) throw Error('the three rules for AionUi\'s animations were not found');
  return without;
};

function sheets() {
  const wrong = [], steps = /steps\(|step-(start|end)/;
  const dir = path.join(root, 'assets');
  let seen = 0;
  for (const file of fs.readdirSync(dir).filter((name) => name.endsWith('.css'))) {
    for (const [, selector, body] of fs.readFileSync(path.join(dir, file), 'utf8').matchAll(/([^{}]+)\{([^{}]*animation[^{}]*infinite[^{}]*)\}/g)) {
      seen++;
      if (steps.test(body) || [...Object.keys(SMOOTH), ...Object.keys(CALMED)].some((known) => selector.includes(known))) continue;
      wrong.push(file + ': ' + selector.trim().slice(-120));
    }
  }
  if (seen < 20) wrong.push('only ' + seen + ' endless animations were found: is this the app\'s out/ folder?');
  check('every endless animation in AionUi\'s style sheets is known here', wrong);
  const mine = [];
  for (const name of Object.keys(OURS)) {
    for (const [found] of fs.readFileSync(OURS[name], 'utf8').matchAll(/animation:[^;}'"]*infinite[^;}'"]*/g)) if (!steps.test(found) && !Object.keys(SMOOTH).some((known) => found.includes(known))) mine.push(name + ': ' + found);
  }
  check('every endless animation of AionDX\'s own runs in steps or is on the list', mine);
}

const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2' };
const IDLE = { state: 'idle', can_send_message: true, has_task: false, is_processing: false, pending_confirmations: 0, turn_id: null };
const BUSY = { state: 'running', can_send_message: false, has_task: true, is_processing: true, pending_confirmations: 0, turn_id: 't1', processing_started_at: Date.now() - 5000 };
const CHATS = ['c1', 'c2', 'c3'];
const step = (chat, n) => ({ call_id: 'call-' + chat + n, name: 'Bash', args: { command: 'sleep 600', description: 'Wait' }, status: 'running', description: 'Wait' });
// long enough together that AionDX spreads its sweeps over time ('lag.bigPage')
const rows = (chat) => [
  ...Array.from({ length: 150 }, (_, i) => ({ id: chat + 'old' + i, msg_id: chat + 'old' + i, conversation_id: chat, type: 'text', position: i % 2 ? 'left' : 'right', status: 'finish', hidden: false, created_at: Date.now() - 8.5e6 + i * 1000, content: { content: 'Line ' + i } })),
  { id: chat + 'm1', msg_id: chat + 'm1', conversation_id: chat, type: 'text', position: 'right', status: 'finish', hidden: false, created_at: Date.now() - 8e6, content: { content: 'Hello' } },
  { id: chat + 'm2', msg_id: chat + 'm2', conversation_id: chat, type: 'tool_call', position: 'left', status: 'work', hidden: false, created_at: Date.now() - 7e6, content: step(chat, 1) },
];
const conversation = (id) => ({ id, name: 'Chat ' + id, type: 'acp', created_at: Date.now() - 9e6, updated_at: Date.now() - 9e6, status: 'finished', source: 'aionui',
  extra: { backend: 'claude', workspace: 'C:/work', agent_name: 'Claude', team_id: 'team1' }, model: null, runtime: id === 'c1' ? BUSY : IDLE });
const members = CHATS.map((id, i) => ({ slot_id: 'slot' + (i + 1), assistant_name: 'Claude', name: i ? 'Member ' + i : 'Lead', role: i ? 'teammate' : 'lead', conversation_id: id, assistant_backend: 'claude', backend: 'claude',
  model: 'default', status: i === 1 ? 'active' : 'idle', pending_confirmations: i === 2 ? 1 : 0, context_reset: { supported: false, availability: 'unsupported' } }));
const team = { id: 'team1', name: 'Team', workspace: 'C:/work', workspace_mode: 'shared', leader_assistant_id: 'slot1', assistants: members, agents: members, created_at: Date.now() - 9e6, updated_at: Date.now() - 9e6 };
const answer = (route) => {
  const chat = /^\/api\/conversations\/(c\d)(\/.*)?$/.exec(route);
  if (route === '/auth/status') return { mode: 'password', authenticated: true, user: { id: 'u1', username: 'tester' } };
  if (chat && chat[2] === '/messages') return { success: true, data: { items: rows(chat[1]), oldest_cursor: null, newest_cursor: null, has_more_before: false, has_more_after: false } };
  if (chat && chat[2] === '/confirmations') return { success: true, data: [] };
  if (chat && !chat[2]) return { success: true, data: conversation(chat[1]) };
  if (route === '/api/conversations') return { success: true, data: { items: CHATS.map(conversation), total: 3, has_more: false } };
  if (route === '/api/teams') return { success: true, data: [team] };
  if (route === '/api/teams/team1') return { success: true, data: team };
  if (route === '/api/teams/team1/run-state') return { success: true, data: { session_generation: null, active_run: null, slot_work: [] } };
  if (/^\/api\/teams\/team1\/(session|active-lease|agents\/.*\/attach)$/.test(route)) return { success: true, data: null };
  if (/^\/api\/settings|\/ensure$/.test(route)) return { success: true, data: {} };
  if (/\/(jobs|assistants|management|artifacts|mailbox|tasks|activity)$/.test(route)) return { success: true, data: [] };
  return null;
};

// A change must never be the last thing a sweep misses. The script's own every(), on a clock of ours: changes and repaints at random times, and
// whatever the last change was, the sweep has to run after it.
function sweeps() {
  const text = ours('aiondx-ui.js').replace(/\r\n/g, '\n'), from = text.indexOf('  function every(name, ms) {'), to = text.indexOf('\n  }\n', from);
  if (from < 0) throw Error('every() was not found');
  let seed = 7;
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  let missed = 0;
  const RUNS = 20000;
  for (let run = 0; run < RUNS; run++) {
    let now = 1e6, timers = [], next = 0, settling = false, changed = false, booked = false, swept = 0, last = 0;
    const at = (f, ms) => { timers.push({ id: ++next, at: now + ms, f }); return next; };
    const wait = 1 + random(random(2) ? 120 : 12);
    const book = () => { if (booked) return; booked = true; at(() => { booked = false; settling = !changed; changed = false; if (every('sweep', 400)) swept = now; settling = false; }, wait); };
    const every = new Function('Date', 'setTimeout', 'clearTimeout', 'book', 'settled', 'const sweepAt = {}, sweepWait = {};' +
      text.slice(from, to + 4).replace('!settling', '!settled()') + '; return every;')({ now: () => now }, at, (id) => { timers = timers.filter((t) => t.id !== id); }, book, () => settling);
    for (let n = 1 + random(6), t = 0; n--;) { t += random(random(2) ? 700 : 30); at(() => { last = now; changed = true; book(); }, t); }
    while (timers.length) { timers.sort((a, b) => a.at - b.at || a.id - b.id); const t = timers.shift(); now = t.at; t.f(); }
    if (swept < last) missed++;
  }
  check('a sweep runs after the last change, whenever that comes: ' + RUNS + ' random runs', missed ? [missed + ' runs ended without it'] : []);
}

async function page() {
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };
    if (/^\/(api|auth)\//.test(url.pathname)) { const body = answer(url.pathname); return body ? send(200, JSON.stringify(body)) : send(404, '{"success":false}'); }
    const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname), name = path.basename(file);
    if (OURS[name]) return send(200, ours(name), 'text/javascript');
    if (url.pathname === '/sw.js' || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(404, '');
    let data = fs.readFileSync(file);
    if (name === 'index.html') {
      data = data.toString('utf8').replace('<head>', '<head><script>try{localStorage.setItem("onboarding.openingGuideSeen_v1","true")}catch(e){}</script>');
      if (!data.includes('aiondx-ui.js')) data = data.replace('</head>', '<script src="./aiondx-ui.js" defer></script></head>');
    }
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-0001-endless-'));
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio',
    '--user-data-dir=' + profile, '--remote-debugging-port=0', '--window-size=1600,900', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let ws, send = () => Promise.resolve();
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 200 && !fs.existsSync(portFile); i++) await sleep(100);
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
    const until = async (what, expression) => { for (const end = Date.now() + 30000; Date.now() < end; await sleep(100)) { try { if (await js(expression)) return; } catch { /* loading */ } }
      throw Error('Timed out waiting for ' + what + '; the page says: ' + await js('document.body.innerText.slice(0, 400)')); };
    await send('Page.enable', {}, sessionId);
    // a PC that is set to show no animations would hide the fault
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] }, sessionId);
    await send('Page.navigate', { url: base + '/#/team/team1' }, sessionId);
    await until('the three chats of the team', `document.querySelectorAll('[data-testid=message-list-scroller]').length === 3`);
    await until('the running steps', `document.querySelectorAll('.badge-breathing').length + document.querySelectorAll('.arco-icon-loading').length >= 3`);
    await until('AionDX\'s style', `!!document.getElementById('aiondx-style')`);
    await sleep(1500);
    const running = () => js(`(() => { const list = [];
      for (const a of document.getAnimations()) {
        const timing = a.effect?.getTiming(), frames = a.effect?.getKeyframes() ?? [], on = a.effect?.target;
        if (!timing || timing.iterations !== Infinity) continue;
        // the last picture's own easing is never used
        const smooth = !/^step/.test(timing.easing) && frames.slice(0, -1).some((frame) => !/^step/.test(frame.easing));
        list.push({ name: a.animationName ?? 'a script', on: (on?.closest('[data-probe]')?.dataset.probe ?? '') + ' ' + (on?.getAttribute('class') ?? on?.tagName), smooth, probe: !!on?.closest('[data-probe]') });
      }
      return list; })()`);
    const unknown = (list) => [...new Set(list.filter((a) => a.smooth && !Object.keys(SMOOTH).some((known) => a.on.includes(known) || a.name === known)).map((a) => a.name + ' on ' + a.on.trim()))];
    const shots = process.argv.includes('--shot') && process.argv[process.argv.indexOf('--shot') + 1];
    if (shots) fs.writeFileSync(shots, Buffer.from((await send('Page.captureScreenshot', {}, sessionId)).data, 'base64'));
    const list = await running();
    check('a team page with running steps: ' + list.length + ' endless animations (' + list.map((a) => a.name).join(', ') + '), each in steps or on the list', list.length ? unknown(list) : ['nothing at all is animated: the page is not what this test expects']);
    // The first tip closed, so that nothing of its own is on the page. Twelve seconds, as the page asks the core again every few.
    await js(`(() => { for (const b of document.querySelectorAll('button')) if (b.textContent === 'Got it') b.click(); return 0; })()`);
    await sleep(3000);
    const repaints = () => js('window.__aionDx.repaints?.() ?? -1');
    const long = await js(`[...document.querySelectorAll('[data-testid="message-list-content"]')].reduce((n, l) => n + l.childElementCount, 0)`);
    const before = await repaints();
    await sleep(9000);
    const quiet = await repaints() - before;
    await js(`(() => { const e = document.createElement('i'); document.querySelector('[data-testid="message-list-content"]').appendChild(e); setTimeout(() => e.remove(), 150); return 0; })()`);
    await sleep(6000);
    const after = await repaints() - before - quiet;
    check('AionDX\'s script comes to rest: ' + quiet + ' repaints in 9 quiet seconds, ' + after + ' after a change, ' + long + ' rows on the page',
      [...(before < 0 ? ['this script does not count its repaints'] : []), ...(long <= 400 ? ['too few rows for this check'] : []), ...(quiet > 6 ? ['it repaints although nothing changes'] : []), ...(quiet < 2 ? ['no repaint after its checks: what changes without a word shows only after 15 s'] : []), ...(after < 1 || after > 30 ? ['a change is followed by ' + after] : [])]);
    // The last change of a page arrives just after a sweep: the sweep still has to come. A notice about a newer version is hidden once a second.
    const hidden = [];
    for (const wait of [100, 250, 450, 700]) {
      hidden.push(await js(`(async () => { const list = document.querySelector('[data-testid="message-list-content"]'), pause = (ms) => new Promise((r) => setTimeout(r, ms));
        const row = (id) => { const e = document.createElement('div'); e.id = 'message-' + id; e.textContent = 'This agent is newer than the version AionUi verified'; list.appendChild(e); return e; };
        const first = row('sweep-' + ${wait}); while (!first.dataset.aiondxDrift) await pause(20);
        await pause(${wait}); const last = row('last-' + ${wait}), at = performance.now();
        while (!last.dataset.aiondxDrift && performance.now() - at < 5000) await pause(20);
        const took = Math.round(performance.now() - at), seen = last.dataset.aiondxDrift === '1'; first.remove(); last.remove(); await pause(1500); return seen ? took : -1; })()`));
    }
    check('a sweep that is due after the last change still comes: after ' + hidden.join(', ') + ' ms', hidden.filter((ms) => ms < 0 || ms > 1500).map((ms) => 'the notice was hidden after ' + ms + ' ms'));
    await js(`(() => { const box = document.createElement('div'); box.style.cssText = 'position:fixed;left:0;top:0;width:200px';
      box.innerHTML = ${JSON.stringify(Object.entries(CALMED).map(([known, html]) => `<div data-probe="${known}">${html}</div>`).join(''))};
      document.body.appendChild(box); return 0; })()`);
    await sleep(300);
    const probes = (await running()).filter((a) => a.probe);
    // the dots of running steps stand still, all others move
    const STILL = ['badge-breathing'];
    const still = Object.keys(CALMED).filter((known) => !probes.some((a) => a.on.startsWith(known + ' ')));
    check('AionUi\'s own endless animations are calmed: ' + probes.length + ' run, still: ' + still.join(', '), [...unknown(probes), ...still.filter((known) => !STILL.includes(known)).map((known) => known + ' is not animated any more'),
      ...STILL.filter((known) => !still.includes(known)).map((known) => known + ' still moves')]);
    // what moves on the stop button is the layer behind its icon, by opacity alone; the button's own colours stand still
    const pulse = await js(`(() => { const b = document.createElement('button'); b.className = 'arco-btn arco-btn-secondary sendbox-stop-button bg-animate'; document.body.appendChild(b);
      const list = b.getAnimations({ subtree: true }).map((a) => [a.effect.pseudoElement, a.animationName, [...new Set(a.effect.getKeyframes().flatMap((f) => Object.keys(f)))].filter((k) => !/^(offset|computedOffset|easing|composite)$/.test(k)).join(' ')].join(' | ')); b.remove(); return list; })()`);
    check('the stop button of an agent at work pulses by opacity alone', pulse.join() === '::before | aiondx-stop-fade | opacity' ? [] : ['it runs: ' + pulse.join(', ')]);
  } finally {
    await Promise.race([send('Browser.close').catch(() => {}), sleep(3000)]);
    ws?.close(); for (const s of sockets) s.destroy(); server.close(); server.closeAllConnections?.();
    if (edge.exitCode === null) await Promise.race([new Promise((r) => edge.once('exit', r)), sleep(5000)]);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* Edge lets go of it later */ }
  }
}

(async () => {
  sheets();
  sweeps();
  await page();
  console.log(passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
