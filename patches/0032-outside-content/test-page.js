'use strict';
// node patches/0032-outside-content/test-page.js <stock asar extraction, or that of a finished build> [--stock] [--part 1|2] [--diagrams] [--shots <folder>]
// The real page in headless Edge, with a small stand-in for the core and a second server on this PC as the internet, which counts what it is
// asked. Part 1: as in the desktop app, where window.aiondxOutside loads a picture (aiondx-outside-net.js itself, in this script). Part 2: as in
// a browser or on a phone. What the page asks for by itself has to be nothing in both. That the desktop app cancels what the page forgets is
// tested in the app (tools/test-live-window-guard.js): Edge has no main process.
// --stock leaves the page as it was: the checks must fail. --diagrams draws diagrams with patch 0039's file, as a build does.
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process'), { pathToFileURL } = require('node:url');
const { FILES, pagePart } = require('./apply.js');
const { lookPage } = require('../0009-identity/aiondx-dxdocs-main.js');
const { patchCard, patchClock } = require('../0028-restored-card/apply.js');
const { patchSocket, patchLanes } = require('../0027-live-connection/apply.js');
const { patchAssets } = require('../0027-fast-streams/apply.js');
const net = require('../0009-identity/aiondx-outside-net.js');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const root = path.resolve(process.argv[2], 'out', 'renderer'), stock = process.argv.includes('--stock');
const arg = (n) => { const i = process.argv.indexOf(n); return i < 0 ? null : process.argv[i + 1]; };
const part = Number(arg('--part') || 0), shots = arg('--shots');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const built = fs.readFileSync(path.join(root, 'assets', 'index-S6lvnzMQ.js'), 'utf8').includes('AIONDX-0032');   // the page of a finished build: shown as it is
const batched = built ? {} : patchAssets(Object.fromEntries(fs.readdirSync(path.join(root, 'assets')).filter((n) => n.endsWith('.js')).map((n) => [n, fs.readFileSync(path.join(root, 'assets', n), 'utf8')]))).files;
const was = (file) => (batched[file] !== undefined ? batched[file] : fs.readFileSync(path.join(root, 'assets', file), 'utf8'));
// 0009 comes first in a build; of it only the line about links from the page viewer matters here
const before = { 'index-S6lvnzMQ.js': (s) => patchSocket(s).replace('we&&we[1]&&q(we[1]);return}', 'we&&/^https?:\\/\\//i.test(we[1])&&(o===void 0?window.open(we[1],"_blank","noopener,noreferrer"):q(we[1]));return}'), 'MessageList-CZ_dOsHL.js': (s) => patchCard(patchLanes(s)), 'index-CnpoPnoM.js': (s) => s };
const served = {};
if (!built) for (const [file, patch] of FILES) { const s = before[file](was(file)); served[file] = stock ? s : patch(s); }
if (process.argv.includes('--diagrams') && !built) served['index-S6lvnzMQ.js'] = require('../0039-diagrams/apply.js').patchPage(served['index-S6lvnzMQ.js']);

const LIBRARY = process.argv.includes('--diagrams') ? '/aiondx-mermaid.min.js' : '/test/mermaid.min.js';   // the file DX Docs draws with

let passed = 0, failed = 0;
const check = (name, test) => { try { test(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + String(e.message).slice(0, 700)); } };

async function run(desktop) {
  const mode = desktop ? 'desktop' : 'browser', asked = [], sockets = new Set();
  const outside = http.createServer((q, a) => {
    asked.push(q.url + (/AionDX/.test(q.headers['user-agent']) ? ' by the main process' : ''));
    if (q.url === '/gone.png') { a.writeHead(404); return a.end(); }
    if (q.url === '/hang.png') return undefined;
    a.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }); return setTimeout(() => a.end(PNG), 150);
  });
  await new Promise((r) => outside.listen(0, '127.0.0.1', r));
  // a name on the internet: Edge and the loader are both told that it is the server here
  const OUT = 'http://pictures.example:' + outside.address().port, host = OUT.slice(7), LOCAL = 'http://127.0.0.1:' + outside.address().port;
  const D = require('./test-diagrams.js')(OUT);
  const text = (id, content, position) => ({ id, msg_id: id, conversation_id: 'c1', type: 'text', position: position || 'left', status: 'finish', hidden: false, created_at: Date.now() - 8e6 + Number(id.slice(1)) * 1000, content: { content } });
  const messages = [text('m1', 'Hello ![mine](' + OUT + '/user.png)', 'right'),
    text('m2', '![one](' + OUT + '/one.png "a title") and [![two](' + OUT + '/two.png)](' + OUT + '/link)\n\n![three](HTTP' + OUT.slice(4) + '/three.png)\n\n<img src="' + OUT + '/html.png"> <video src="' + OUT + '/html.mp4"></video>'),
    text('m3', '![four](' + OUT + '/four.png)'), text('m4', '![gone](' + OUT + '/gone.png)'),
    text('m5', '```mermaid\nflowchart TD\n  A@{ img: "' + OUT + '/diagram.png", label: "In a diagram", pos: "t", w: 60, h: 60 } --> B[end]\n```'),
    { ...text('m6', ''), type: 'tool_group', content: [{ call_id: 'g1', name: 'ImageGeneration', description: 'a picture', status: 'Success', render_output_as_markdown: false, result_display: { img_url: OUT + '/older.png', relative_path: 'older.png' } }] },
    { ...text('m6', ''), id: 'm6b', msg_id: 'm6b', type: 'acp_tool_call', content: { update: { tool_call_id: 'g2', status: 'completed', title: 'Generate an image', kind: 'other', raw_input: { prompt: 'a picture' }, raw_output: { image: { path: OUT + '/made.png' } } } } },
    text('m7', '![slashes](//' + host + '/slashes.png)'), text('m8', '![hang](' + OUT + '/hang.png) ![quick](' + OUT + '/quick.png)\n\n![near](' + LOCAL + '/near.png)'),
    text('m9', '```mermaid\nflowchart TD\n  L["<img src=\'' + OUT + '/label.png\' srcset=\'' + OUT + '/label2.png 2x\'/> words"] --> M[end]\n```\n\n```mermaid\n' + D.BAD.theme + '\n```\n\n```mermaid\n' + D.BAD.person + '\n```\n\n```mermaid\nflowchart LR\n  X["still filling little tiles"] -->|filling it| Y["a list of little titles"]\n```')];
  const conversation = { id: 'c1', name: 'Test chat', type: 'acp', created_at: Date.now() - 9e6, updated_at: Date.now() - 9e6, status: 'finished', source: 'aionui', extra: { backend: 'claude', workspace: 'C:/work', agent_name: 'Claude' }, model: null, runtime: { state: 'idle', can_send_message: true, has_task: false, is_processing: false, pending_confirmations: 0, turn_id: null } };
  const fetched = [], paths = [];
  const answer = (route) => {
    if (route === '/auth/status') return { mode: 'password', authenticated: true, user: { id: 'u1', username: 'tester' } };
    if (route === '/api/conversations/c1/messages') return { success: true, data: { items: messages, oldest_cursor: null, newest_cursor: null, has_more_before: false, has_more_after: false } };
    if (route === '/api/conversations/c1/confirmations') return { success: true, data: [] };
    if (route === '/api/conversations/c1') return { success: true, data: conversation };
    if (route === '/api/conversations') return { success: true, data: { items: [conversation], total: 1, has_more: false } };
    if (route === '/api/fs/fetch-remote-image') { fetched.push(route); return { success: true, data: 'data:image/png;base64,' + PNG.toString('base64') }; }
    if (/^\/api\/settings|\/(ensure|active-lease)$/.test(route)) return { success: true, data: {} };
    if (/\/(jobs|assistants|teams|management|artifacts)$/.test(route)) return { success: true, data: [] };
    return null;
  };
  const kept = net.pictures({ said: () => {}, net: { request: (u, o, cb) => http.get(new URL(u.href.replace(/^http:\/\/pictures\.example/i, 'http://127.0.0.1')), { ...o, lookup: undefined }, cb) } });
  // the desktop app as far as the page sees it: its objects are there, and the bridge asks this script
  const app = () => `window.__backendPort = Number(location.port); window.__stock = {};
    { let hear = () => {};
      const reply = (name, id, data) => setTimeout(() => hear({ value: JSON.stringify({ name: 'subscribe.callback-' + name + id, data }) }), 0);
      window.__calls = [];
      window.electronAPI = { on: (f) => { hear = f; return () => {}; }, emit: (n, d) => { const m = /^subscribe-(.*)$/.exec(n); if (m && d) { __calls.push(m[1]); reply(m[1], d.id, /session|refresh/i.test(m[1]) ? { status: 'authenticated', user: { id: 'u1', username: 'tester' } } : null); } return Promise.resolve(); } }; }
    window.aiondxOutside = { load: (urls) => fetch('/test/load', { method: 'POST', body: JSON.stringify(urls) }).then((r) => r.json()), have: (urls) => fetch('/test/have', { method: 'POST', body: JSON.stringify(urls) }).then((r) => r.json()), missed: async () => window.__missed || {}, onEvent: (f) => { window.__event = f; return () => {}; } };
    HTMLElement.prototype.getWebContentsId = function () { if (this.tagName !== 'WEBVIEW') throw Error('no'); return this.__id || (this.__id = window.__ids = (window.__ids || 40) + 1); };`;
  let tabs = null;
  const server = http.createServer((req, res) => {
    if (/image-base64/.test(req.url)) { let b = ''; req.on('data', (d) => { b += d; }).on('end', () => paths.push(b)); }
    const url = new URL(req.url, 'http://x');
    const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };
    if (/^\/test\/(load|have)$/.test(url.pathname)) { let b = ''; req.on('data', (d) => { b += d; }).on('end', async () => send(200, JSON.stringify(await kept[url.pathname.slice(6)](JSON.parse(b))))); return undefined; }
    if (/^\/(api|auth)\//.test(url.pathname)) { const body = answer(url.pathname); return body ? send(200, JSON.stringify(body)) : send(404, '{"success":false}'); }
    const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname), name = path.basename(file);
    if (name === 'aiondx-mermaid.min.js' && !built) return send(200, fs.readFileSync(path.join(__dirname, '..', '0039-diagrams', name)), 'text/javascript');
    if (name === 'mermaid.min.js') return send(200, fs.readFileSync(path.join(root, '..', '..', 'node_modules', 'mermaid', 'dist', name)), 'text/javascript');
    if (url.pathname === '/sw.js' || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(404, '');
    let data = path.basename(path.dirname(file)) === 'assets' && (served[name] ?? batched[name]) !== undefined ? served[name] ?? batched[name] : fs.readFileSync(file);
    if (/^conversationTurnClock-.*\.js$/.test(name) && !built) data = patchClock(data.toString('utf8'));
    if (name === 'index.html') data = data.toString('utf8').replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '').replace(/<script[^>]*src="\.\/aiondx-[^>]*><\/script>/g, '').replace('<head>', '<head><script>try{localStorage.setItem("onboarding.openingGuideSeen_v1","true");const get=Storage.prototype.getItem,tabs=' + JSON.stringify(tabs && JSON.stringify(tabs)).replace(/</g, '\\u003c') + ';Storage.prototype.getItem=function(k){return tabs&&/^preview-ui:/.test(k)?tabs:get.call(this,k)};}catch(e){}' + (desktop ? app() : '') + '</script>');
    return send(200, data, TYPES[path.extname(file)] ?? 'application/octet-stream');
  });
  server.on('upgrade', (req, stream) => {
    stream.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64') + '\r\n\r\n');
    sockets.add(stream); stream.on('data', () => {}).on('error', () => {}).on('close', () => sockets.delete(stream));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-0032-page-'));
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio', '--host-resolver-rules=MAP pictures.example 127.0.0.1', '--user-data-dir=' + profile, '--remote-debugging-port=0', '--window-size=1400,900', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let ws, send = () => Promise.resolve();
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 200 && !fs.existsSync(portFile); i++) await sleep(100);
    await sleep(100);
    const [port, route] = fs.readFileSync(portFile, 'utf8').split('\n').map((l) => l.trim());
    ws = new WebSocket('ws://127.0.0.1:' + port + route);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(Error('Edge does not answer')); });
    let id = 0; const calls = new Map(), faults = [];
    ws.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.id) { const c = calls.get(m.id); if (!calls.delete(m.id)) return; if (m.error) c.reject(Error(m.error.message)); else c.resolve(m.result); } else if (m.method === 'Runtime.exceptionThrown') faults.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text); };
    send = (method, params = {}, sessionId, wait = 60000) => new Promise((resolve, reject) => { calls.set(++id, { resolve, reject }); const mine = id; setTimeout(() => { if (calls.delete(mine)) reject(Error('Edge gave no answer to ' + method)); }, wait).unref(); ws.send(JSON.stringify({ id, method, params, sessionId })); });
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' }), { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const cmd = (m, p, wait) => send(m, p, sessionId, wait);
    const js = async (expression, wait) => { const { result, exceptionDetails: d } = await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, wait); if (d) throw Error(d.exception?.description ?? d.text); return result.value; };
    const until = async (what, expression, ms = 15000) => { let last = ''; for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) { try { if (await js(expression, 3000)) return true; last = 'no'; } catch (e) { last = e.message; } } console.log('      (waited in vain for ' + what + '; last answer: ' + last + '; ' + (await js('location.href.slice(-60) + " " + document.readyState + " " + document.body.innerText.slice(0, 300)').catch((e) => e.message)) + ' ' + faults.slice(0, 3).join(' | ') + ')'); return false; };
    await cmd('Runtime.enable'); await cmd('Page.enable');
    // everything on the page, in shadow roots as well
    const HELP = `window.T = { all(sel, root = document) { const out = [...root.querySelectorAll(sel)]; for (const e of root.querySelectorAll('*')) if (e.shadowRoot) out.push(...T.all(sel, e.shadowRoot)); return out; },
      boxes() { return T.all('[data-testid=aiondx-outside-picture]').map((b) => { const r = b.getBoundingClientRect(); return { text: b.innerText.replace(/\\s+/g, ' ').trim(), state: b.dataset.state, wide: r.width > 0 && r.right <= innerWidth + 1 }; }); },
      pics() { return T.all('img').map((i) => i.alt + (i.naturalWidth ? '' : ' (nothing)') + (i.src.startsWith('data:') ? ' data' : [${JSON.stringify(OUT)}, ${JSON.stringify(LOCAL)}].some((x) => i.src.startsWith(x)) ? ' address' : ' own')).filter((t) => !/ own$/.test(t)); },
      button(text, which = 'load') { return T.all('[data-testid=aiondx-outside-' + which + ']').find((b) => { const host = b.closest('[data-testid=aiondx-outside-picture], .dx-netpic, [data-testid=aiondx-outside-bar]'); return host.innerText.includes(text); }); },
      // as the page and as DX Docs hand a diagram's text to Mermaid; the file is the one DX Docs uses
      async draw(all, bare) { if (!document.getElementById('own-details')) { const e = document.createElement('div'); e.id = 'own-details'; e.hidden = true; e.textContent = ${JSON.stringify(D.DETAILS)}; document.body.append(e); }
        if (!window.mermaid) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = '${LIBRARY}'; s.onload = ok; s.onerror = no; document.head.append(s); });
        mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'dark', fontFamily: 'inherit', suppressErrorRendering: true, ...(bare ? { flowchart: { htmlLabels: false } } : {}) }); const out = {};
        for (const [k, src] of Object.entries(all)) { let said; try { said = (globalThis.__dxOutside?.drawing ?? ((x) => x))(src, bare); } catch { out[k] = 'text'; continue; }
          const b = document.createElement('div'); document.body.append(b); try { b.innerHTML = (await mermaid.render('own' + (T.n = (T.n || 0) + 1), said)).svg; out[k] = said !== src ? 'changed' : b.querySelector('style')?.sheet?.cssRules.length > 9 ? 'drawn' : 'without its own style sheet'; await new Promise((r) => setTimeout(r, 60)); } catch (e) { out[k] = 'broken ' + String(e).slice(0, 80); } b.remove(); }
        return out; } }; 0`;
    // Edge sometimes gives no answer to an address and doesn't ask the server either (seen on a busy PC): that is asked for again, and said
    let pages = 0; server.on('request', (q) => { if (q.url === '/') pages++; });
    const open = async (what) => {
      for (let go = 1; go <= 3; go++) {
        await cmd('Page.navigate', { url: 'about:blank' }, 8000).catch(() => {}); const had = pages;
        const said = await cmd('Page.navigate', { url: url + '/#/conversation/c1' }, 8000).catch((e) => ({ errorText: e.message }));
        if (pages > had) break;
        console.log('      (' + what + ': Edge didn\'t ask the server for the page, try ' + go + '; ' + (said.errorText || 'no error') + ')');
      }
      const t0 = Date.now(), ok = await until(what, `!!document.querySelector('[data-testid=message-list-scroller]')`, 30000); if (Date.now() - t0 > 5000) console.log('      (' + what + ' showed after ' + Math.round((Date.now() - t0) / 1000) + ' s)');
      await js(HELP); await sleep(1500); return ok;
    };
    const click = async (what, which) => { const p = await js(`(() => { const b = T.button(${JSON.stringify(what)}, ${JSON.stringify(which || 'load')}); if (!b) return null; b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`); if (!p) return false; for (const type of ['mousePressed', 'mouseReleased']) await cmd('Input.dispatchMouseEvent', { type, x: p[0], y: p[1], button: 'left', clickCount: 1 }); await sleep(900); return true; };
    const picture = async (name) => { if (shots) fs.writeFileSync(path.join(shots, mode + '-' + name + '.png'), Buffer.from((await cmd('Page.captureScreenshot', {})).data, 'base64')); };
    const says = mode + ': ', by = desktop ? ' by the main process' : '', how = desktop ? ' data' : ' address';

    // ---- a chat; the generated picture is one of its steps, which are closed at first (the older kind, a tool group, shows its address as text there)
    const steps = async () => { const p = await js(`(() => { const e = [...document.querySelectorAll('*')].filter((x) => /^View Steps/.test(x.textContent.trim())).pop(); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`); if (p) for (const type of ['mousePressed', 'mouseReleased']) await cmd('Input.dispatchMouseEvent', { type, x: p[0], y: p[1], button: 'left', clickCount: 1 }); await sleep(600); return !!p; };
    await open('the chat'); await steps(); await until('the boxes', `T.boxes().length >= 10`, stock ? 3000 : 15000); await sleep(1500);
    await picture('chat');
    const boxes = await js('T.boxes()');
    check(says + 'a chat with pictures from the internet asks for none of them', () => assert.deepEqual(asked, []));
    check(says + 'each has a box with its site, its words and a button, the generated one too', () => { assert.equal(boxes.length, 10, JSON.stringify(boxes)); for (const w of ['one', 'two', 'three', 'four', 'gone', 'slashes', 'hang', 'quick']) assert.ok(boxes.some((b) => b.text.startsWith('Picture from ' + host + ': ' + w + ' ')), w + ' ' + JSON.stringify(boxes)); assert.ok(boxes.every((b) => b.wide && b.state === 'wait')); });
    check(says + 'the button says how many it loads', () => { const of = (w) => boxes.find((b) => b.text.includes(': ' + w + ' '))?.text ?? ''; for (const w of ['one', 'two', 'three']) assert.match(of(w), /Load 3 pictures$/); assert.match(of('four'), /Load picture$/); });
    check(says + 'an address that begins with two slashes isn\'t handed to the core as a path', () => assert.deepEqual(paths.filter((p) => /slashes/.test(p)), []));
    await js(`(() => { const b = T.button(': one'); if (b) b.click(); return 0; })()`); await sleep(400);
    check(says + 'a press that nobody made does nothing', () => assert.deepEqual(asked, []));
    await js('window.__opened = []; window.open = (u) => { __opened.push(u); return null; }; 0');
    await click(': two');
    const after = await js('({ boxes: T.boxes().map((b) => b.text), pics: T.pics(), opened: __opened, at: location.href })');
    await picture('chat-one-message');
    check(says + 'one press loads all pictures of that message, each once, and no other', () => assert.deepEqual([...asked].sort(), ['/one.png', '/three.png', '/two.png'].map((p) => p + by)));
    check(says + 'they show, the others still wait, and the link around one wasn\'t followed', () => { for (const w of ['one', 'two', 'three']) assert.ok(after.pics.includes(w + how), JSON.stringify(after)); assert.equal(after.boxes.length, 7); assert.deepEqual(after.opened, []); assert.ok(after.at.endsWith('/c1')); });
    asked.length = 0; await click(': gone');
    if (desktop) {
      const bad = await js('T.boxes().find((b) => b.text.includes("gone"))');
      check(says + 'one that can\'t be had says so, with a way to the browser', () => { assert.deepEqual(asked, ['/gone.png' + by]); assert.equal(bad.state, 'bad'); assert.match(bad.text, /This picture can't be shown here\. Open in browser Load picture$/); });
      asked.length = 0; await click(': gone'); check(says + 'and can be asked for again', () => assert.deepEqual(asked, ['/gone.png' + by]));
      await click(': gone', 'open'); const opened = await js('__opened');
      check(says + 'the browser gets its exact address', () => assert.deepEqual(opened, [OUT + '/gone.png']));
    }
    asked.length = 0; const boxFor = await js(`(() => { const b = T.all('[data-testid=aiondx-outside-picture]').find((x) => !/four|gone|slashes|hang|quick|near/.test(x.innerText)); if (!b) return null; const r = b.querySelector('button'); r.scrollIntoView({ block: 'center' }); const q = r.getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; })()`);
    if (boxFor) { for (const type of ['mousePressed', 'mouseReleased']) await cmd('Input.dispatchMouseEvent', { type, x: boxFor[0], y: boxFor[1], button: 'left', clickCount: 1 }); await sleep(900); }
    check(says + 'a generated picture given as an address loads after its own press', () => assert.ok(asked.includes('/made.png' + by), JSON.stringify([boxFor, asked])));
    asked.length = 0; await click(': quick'); const mixed = await js('({ pics: T.pics(), hang: T.boxes().find((b) => /hang/.test(b.text)) })');
    check(says + 'a site that doesn\'t answer holds up only its own picture', () => { assert.deepEqual([...asked].sort(), ['/hang.png' + by, '/quick.png' + by]); assert.ok(mixed.pics.includes('quick' + how), JSON.stringify(mixed)); if (desktop) assert.equal(mixed.hang?.state, 'load'); });
    asked.length = 0; const inChat = await js('T.draw(' + JSON.stringify(D.BAD) + ')'), inDocs = await js('T.draw(' + JSON.stringify({ ...D.BAD, ...D.LABEL }) + ', true)'); await sleep(500);
    check(says + 'a diagram whose styles or person name an address asks nobody and shows as text, in a chat and in DX Docs', () => { assert.deepEqual([...new Set(asked)].sort(), []); for (const o of [inChat, inDocs]) assert.deepEqual(Object.entries(o).filter(([, v]) => v !== 'text'), []); });
    const good = [await js('T.draw(' + JSON.stringify(D.GOOD) + ')'), await js('T.draw(' + JSON.stringify(D.GOOD) + ', true)')];
    check(says + 'ordinary diagrams with colours, links and addresses in their words are drawn with their own style sheet, their text unchanged', () => { for (const o of good) assert.deepEqual(Object.values(o), D.GOOD.map(() => 'drawn')); });
    // the page that draws a doc for an agent: a file of its own, in a window of its own
    if (desktop) {
      const folder = path.join(profile, 'look'); fs.mkdirSync(folder);
      if (!stock) fs.writeFileSync(path.join(folder, 'aiondx-outside-page.js'), pagePart());
      fs.copyFileSync(path.join(root, '..', '..', 'node_modules', 'mermaid', 'dist', 'mermaid.min.js'), path.join(folder, 'aiondx-mermaid.min.js'));
      const bad = Object.values({ ...D.BAD, ...D.LABEL }), doc = [...bad, ...D.GOOD].map((s) => '```mermaid\n' + s + '\n```').join('\n\n');
      fs.writeFileSync(path.join(folder, 'look.html'), lookPage(doc, {}, folder, folder)); asked.length = 0;
      const other = await send('Target.createTarget', { url: pathToFileURL(path.join(folder, 'look.html')).href }), on = (await send('Target.attachToTarget', { targetId: other.targetId, flatten: true })).sessionId;
      const see = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true }, on)).result.value;
      for (let i = 0; i < 300 && !(await see('/^ready:/.test(document.title)')); i++) await sleep(100);
      await sleep(500);
      const looked = await see(`[...document.querySelectorAll('.dx-mermaid')].map((e) => [e.dataset.drawn, !!e.querySelector('svg'), !!e.querySelector('pre'), e.querySelector('.dx-chart--bad')?.textContent ?? ''])`);
      if (shots) fs.writeFileSync(path.join(shots, 'look.png'), Buffer.from((await send('Page.captureScreenshot', {}, on)).data, 'base64'));
      await send('Target.closeTarget', { targetId: other.targetId });
      check('an agent\'s look at a doc: a diagram that names an address asks nobody and shows as text, as in DX Docs', () => { assert.deepEqual([...new Set(asked)], []); assert.equal(looked.length, bad.length + D.GOOD.length); assert.deepEqual(looked.slice(0, bad.length).filter((l) => l[0] !== 'bad' || l[1] || !l[2] || l[3] !== 'This diagram could not be drawn: it would load something from the internet.'), []); });
      check('and ordinary diagrams are drawn there', () => assert.deepEqual(looked.slice(bad.length), D.GOOD.map(() => ['1', true, false, ''])));
    }
    asked.length = 0; await click(': near'); const nearby = await js('T.pics()');
    check(says + 'a picture on this PC\'s network is loaded by its own button only', () => { assert.ok(!mixed.pics.some((p) => /near/.test(p)), JSON.stringify(mixed)); assert.deepEqual(asked, ['/near.png' + by]); assert.ok(nearby.includes('near' + how), JSON.stringify(nearby)); });
    const cut = await js(`T.all('svg foreignObject').filter((f) => f.textContent.trim()).map((f) => { const r = document.createRange(); r.selectNodeContents(f); return [f.textContent.trim(), Math.round(r.getBoundingClientRect().width), Math.round(f.getBoundingClientRect().width)]; })`);
    check(says + 'the words of a diagram have the room they need', () => { assert.ok(['still filling little tiles', 'filling it', 'a list of little titles'].every((w) => cut.some((c) => c[0] === w)), JSON.stringify(cut)); assert.deepEqual(cut.filter(([, words, room]) => words > room + 1), []); });
    const sheets = await js(`T.all('svg[id^="mermaid"]').map((s) => s.querySelector('style')?.sheet?.cssRules.length ?? 0)`);
    check(says + 'each diagram in the chat keeps its own style sheet', () => { assert.equal(sheets.length, 3, JSON.stringify(sheets)); assert.deepEqual(sheets.filter((n) => n < 10), []); });
    const label = await js(`T.all('svg foreignObject img').map((i) => i.src.slice(0, 30) + (i.srcset ? ' srcset' : ''))`);
    check(says + 'a picture in a diagram\'s label is a stand-in too', () => { assert.deepEqual(label, ['data:image/svg+xml,%3Csvg%20xmln'.slice(0, 30)]); assert.ok(!asked.some((a) => /label|style/.test(a))); });
    const diagram = await js(`T.all('svg image').map((i) => (i.getAttribute('href') || i.getAttribute('xlink:href') || '').slice(0, 60))`);
    check(says + 'a diagram with such a picture is drawn, with a stand-in for it', () => { assert.equal(diagram.length, 1, JSON.stringify(diagram)); assert.ok(diagram[0].startsWith('data:image/svg+xml'), diagram[0]); assert.ok(!asked.includes('/diagram.png')); });

    // ---- the page once more: what was loaded is here, and nobody is asked
    if (desktop) {
      asked.length = 0; await open('the chat again'); await sleep(800);
      const again = await js('({ boxes: T.boxes().length, pics: T.pics() })');
      check(says + 'after a reload of the page the loaded ones show at once, without a request', () => { assert.deepEqual(asked, []); for (const w of ['one', 'two', 'three']) assert.ok(again.pics.includes(w + ' data'), JSON.stringify(again)); });
    }

    // ---- other languages
    for (const [lang, want] of [['de-DE', /^Bild von .* Bild laden$/], ['fa-IR', /تصویر/]]) {
      const got = await js(`(() => { const was = document.documentElement.lang; document.documentElement.lang = ${JSON.stringify(lang)}; const o = window.__dxOutside; const r = o ? o.t('from', { h: 'x' }) + ' ' + o.t('one') : ''; document.documentElement.lang = was; return r; })()`);
      check(says + 'the words in ' + lang, () => assert.match(got, want));
    }
    const table = await js(`(() => { const o = window.__dxOutside; if (!o) return []; const was = document.documentElement.lang, out = []; for (const l of ['zh-CN','en-US','ja-JP','zh-TW','ko-KR','tr-TR','ru-RU','uk-UA','pt-BR','de-DE','es-ES','fr-FR','fa-IR']) { document.documentElement.lang = l; out.push(['from','one','many','wait','bad','open','page','more'].map((k) => o.t(k, { h: 'HOST', n: 7 }))); } document.documentElement.lang = was; return out; })()`);
    check(says + 'every language of the page has every text, with its site and number', () => { assert.equal(table.length, 13); for (const t of table) { assert.equal(t.length, 8); assert.ok([0, 6, 7].every((i) => t[i].includes('HOST')) && [2, 7].every((i) => t[i].includes('7')) && t.every((x) => x && !/[{}]/.test(x)), JSON.stringify(t)); } assert.equal(new Set(table.map((t) => t[6])).size, 13); });

    // ---- a Markdown file in the preview
    asked.length = 0; fetched.length = 0;
    const tab = (kind, name, content, more) => ({ id: 't-' + name, title: name, content, content_type: kind, originalContent: content, isDirty: false, metadata: { title: name, file_name: name, file_path: 'C:\\work\\' + name, workspace: 'C:\\work', ...more } });
    tabs = { isOpen: true, activeTabId: 't-a.md', savedAt: Date.now(), tabs: [tab('markdown', 'a.md', '# File\n\n![five](' + OUT + '/five.png)\n\n<picture><source srcset="' + OUT + '/source.png"><img src="' + OUT + '/six.png" alt="six"></picture>\n')] };
    await open('the Markdown file'); await until('its boxes', `T.boxes().some((b) => /five/.test(b.text))`, stock ? 3000 : 15000); await sleep(800);
    await picture('markdown-file');
    const md = await js('T.boxes().filter((b) => /five|six/.test(b.text))');
    check(says + 'a Markdown file in the preview asks for nothing, not by way of the core either', () => { assert.deepEqual(asked, []); assert.deepEqual(fetched, []); assert.equal(md.length, 2, JSON.stringify(md)); });
    await click(': five');
    check(says + 'one press loads the file\'s pictures', () => { assert.deepEqual([...asked].sort(), ['/five.png' + by, '/six.png' + by]); assert.deepEqual(fetched, []); });

    // ---- the line above a preview
    if (desktop) {
      const page = '<!doctype html><title>x</title><p>page</p>';
      const bar = () => js(`(() => { const b = document.querySelector('[data-testid=aiondx-outside-bar]'); if (!b) return null; const r = b.getBoundingClientRect(), v = document.querySelector('webview'), w = v && v.getBoundingClientRect(); return { text: b.innerText.replace(/\\s+/g, ' ').trim(), high: r.height, over: !!w && r.height > 0 && r.bottom > w.top + 1, view: v ? v.getWebContentsId() : 0, close: !!document.elementFromPoint(r.right - 20, r.top - 20), wide: r.right <= innerWidth + 1 }; })()`);
      const says2 = (idOf, hosts) => js(`(() => { const v = document.querySelector('webview'); if (window.__event && v) window.__event({ id: v.getWebContentsId() + ${idOf}, hosts: ${JSON.stringify(hosts)} }); return 0; })()`).then(() => sleep(1300));
      const show = async (t) => { tabs = { isOpen: true, activeTabId: t.id, savedAt: Date.now(), tabs: [t] }; await open(t.title); await until('its view', `!!document.querySelector('webview')`, 8000); };
      await show(tab('html', 'a.html', page));
      let b = await bar();
      check('a page that needs nothing from outside has no line', () => { assert.ok(b, 'no bar in the page'); assert.equal(b.high, 0); assert.equal(b.text, ''); });
      await says2(1, ['other.example']); b = await bar();
      check('what another preview went without isn\'t said here', () => assert.equal(b?.high, 0));
      await says2(0, ['cdn.example.com', 'fonts.example.com']); b = await bar(); await picture('html-line');
      check('the line names the sites, has the button, and covers neither the page nor the row above', () => { assert.equal(b?.text, 'This page loads content from cdn.example.com, fonts.example.com. AionDX doesn\'t load it here. Open in browser'); assert.ok(b.high > 20 && !b.over && b.wide && b.close, JSON.stringify(b)); });
      await says2(0, ['a.example', 'b.example', 'c.example', 'd.example', 'e.example']); b = await bar();
      check('many sites are counted', () => assert.match(b?.text ?? '', /from a\.example, b\.example, c\.example and 2 more\./));
      await says2(0, []); await sleep(1500); b = await bar();
      check('it goes when the page no longer asks', () => assert.equal(b?.high, 0));
      await says2(0, ['x.example']);
      const calls0 = []; server.on('request', (q) => { if (/open/.test(q.url)) calls0.push(q.url); });
      await js(`(() => { const b = T.button('x.example', 'open-page'); if (b) b.click(); return 0; })()`); await sleep(300); const none = calls0.length;
      await click('x.example', 'open-page'); await sleep(300);
      check('"Open in browser" opens the shown file on a real press only', () => { assert.equal(none, 0); assert.deepEqual(calls0, ['/api/shell/open-file']); });
      for (const [what, t] of [['text that isn\'t saved', { ...tab('html', 'b.html', page), isDirty: true, originalContent: '' }], ['a page without a file', { ...tab('html', 'c.html', page), metadata: { title: 'c.html', file_name: 'c.html' } }], ['a file that isn\'t .html or .htm', tab('html', 'd.svg', page)]]) {
        await show(t); await says2(0, ['x.example']); b = await bar();
        check(what + ': the line, without the button', () => { assert.match(b?.text ?? '', /from x\.example\. AionDX doesn't load it here\.$/); });
      }
      check('nothing of all this asked the internet', () => assert.deepEqual(asked.filter((a) => !/five|six/.test(a)), []));
    }
    check(says + 'no fault in the page from this patch', () => assert.deepEqual(faults.filter((f) => /dxOutside|aiondx-outside/i.test(f)), []));
  } catch (e) { failed++; console.log('FAIL  ' + mode + ': the test ended early\n      ' + e.stack); } finally {
    await send('Browser.close').catch(() => {}); try { ws.close(); } catch { /* gone */ }
    await Promise.race([new Promise((r) => edge.once('exit', r)), sleep(5000)]); edge.kill();
    server.closeAllConnections(); server.close(); outside.closeAllConnections(); outside.close();
    for (let i = 0; i < 10; i++) { try { fs.rmSync(profile, { recursive: true, force: true }); break; } catch { await sleep(300); } }
  }
}
(async () => {
  if (!part || part === 1) await run(true);
  if (!part || part === 2) await run(false);
  console.log('\n' + passed + '/' + (passed + failed) + ' passed'); process.exit(failed ? 1 : 0);
})();
