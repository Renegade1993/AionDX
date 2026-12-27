#!/usr/bin/env node
// node patches/0011-voice/test-dictation-cursor.js [--script <another aiondx-voice-ui.js>]
// Two chats beside each other, a stand-in microphone and real mouse input. Dictated text goes into the chat it was spoken in; the cursor goes
// along only when the user hasn't gone on somewhere else. The cases marked * fail without that rule. Uses its own browser profile.
'use strict';
const { spawn, spawnSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', at = process.argv.indexOf('--script');
const ui = path.resolve(at > 0 ? process.argv[at + 1] : path.join(__dirname, 'aiondx-voice-ui.js')), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-dictation-'));
const page = fs.readFileSync(path.join(__dirname, 'dev-harness.html'), 'utf8'), from = page.indexOf('  <div class="sendbox-panel">'), to = page.indexOf('  <div id="message-a1"');
if (from < 0 || to < from) throw Error('dev-harness.html has another form');
const box = page.slice(from, to), file = (f) => 'file:///' + f.replace(/\\/g, '/');
fs.writeFileSync(path.join(dir, 'page.html'), (page.slice(0, from) + '<div id="chatA">' + box + '</div><div id="chatB">' + box + '</div>' + page.slice(to))
  .replace('voice-provider.stub.js', file(path.join(__dirname, 'voice-provider.stub.js'))).replace('<script src="aiondx-voice-ui.js">', "<script>window.__aionDxVoice.transcribe = () => new Promise((r) => { window.say = r; });</script><script src=\"" + file(ui) + '">'));
const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions', '--disable-sync', '--disable-background-networking', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
  '--user-data-dir=' + path.join(dir, 'profile'), '--remote-debugging-port=0', '--window-size=900,900', file(path.join(dir, 'page.html'))], { windowsHide: true, stdio: 'ignore' });
let bad = 0, count = 0;
const check = (name, ok, detail) => { count++; if (!ok) bad++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '   [' + detail + ']')); };
const finish = (code) => { spawnSync('taskkill.exe', ['/PID', String(edge.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }); } catch { /* still held */ } process.exit(code); };
setTimeout(() => { console.log('DEADLINE: not finished within 90 s'); finish(2); }, 90000);
(async () => {
  let target; for (const end = Date.now() + 60000; !target && Date.now() < end; await sleep(200)) try { const port = fs.readFileSync(path.join(dir, 'profile', 'DevToolsActivePort'), 'utf8').split('\n')[0].trim(); target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page' && t.url.includes('page.html')); } catch { /* not up yet */ }
  if (!target) throw Error('no page from the test browser');
  const ws = new WebSocket(target.webSocketDebuggerUrl), waits = new Map(); let seq = 0; await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); waits.get(m.id)?.(m); waits.delete(m.id); };
  const send = (method, params = {}) => new Promise((r) => { waits.set(++seq, r); ws.send(JSON.stringify({ id: seq, method, params })); });
  const js = async (expression) => { const { result: r } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails)); return r.result.value; };
  const until = async (e) => { for (const end = Date.now() + 8000; Date.now() < end; await sleep(50)) if (await js(e)) return; throw Error('waited in vain for ' + e); };
  const click = async (sel) => { const p = await js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({ block: 'nearest', behavior: 'instant' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`); for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...p, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 }); };
  const mic = (c) => `#chat${c} .aiondx-voice-mic-btn`, input = (c) => `#chat${c} textarea`, state = (c, s) => until(`document.querySelector('${mic(c)}')?.dataset.state === '${s}'`);
  const now = () => js(`({ a: document.querySelector('${input('A')}').value, b: document.querySelector('${input('B')}').value, cursor: document.activeElement.closest('#chatA') ? 'A' : document.activeElement.closest('#chatB') ? 'B' : 'none', end: document.activeElement.selectionStart })`);
  const talk = async ({ first, during, working }) => {
    await js(`window.say = null; for (const t of document.querySelectorAll('textarea')) { t.value = ''; t.blur(); } 0`); await state('A', 'idle'); if (first) await first();
    await click(mic('A')); await state('A', 'recording'); await sleep(400); if (during) await during(); await click(mic('A')); await until('!!window.say'); if (working) await working();
    await js(`window.say('spoken words'); 0`); await state('A', 'idle'); await sleep(100); return now();
  };
  const type = (text) => send('Input.insertText', { text });
  await state('A', 'idle'); await state('B', 'idle'); let r;
  const is = (name, a, b, cursor) => check(name, r.a === a && r.b === b && r.cursor === cursor, JSON.stringify(r));
  r = await talk({}); is('nothing else clicked: the text and the cursor are in the message box', 'spoken words', '', 'A'); check('and the cursor is behind the text', r.end === 12, r.end);
  r = await talk({ first: async () => { await click(input('A')); await type('Before'); } }); is('text that was there stays in front of it', 'Before spoken words', '', 'A');
  r = await talk({ working: async () => { await click(input('B')); await type('typed '); } }); is('* the cursor put into another chat meanwhile stays there', 'spoken words', 'typed ', 'B');
  await type('here'); r = await now(); is('* and what is typed next lands in that chat', 'spoken words', 'typed here', 'B');
  r = await talk({ working: () => click('#message-a2') }); is('* after a click on something else the cursor doesn\'t jump back', 'spoken words', '', 'none');
  r = await talk({ working: async () => { await click(input('B')); await click(input('A')); } }); is('back in the own message box, the cursor stays in it', 'spoken words', '', 'A');
  r = await talk({ first: () => click(input('B')) }); is('a click into another chat before the dictation doesn\'t count', 'spoken words', '', 'A');
  r = await talk({ during: () => click(input('B')) }); is('pressing Stop brings the user back to the chat of the dictation', 'spoken words', '', 'A');
  r = await talk({ first: () => js(`(() => { const box = document.createElement('input'); box.type = 'checkbox'; box.id = 'box'; document.body.append(box); })()`), working: () => js(`document.querySelector('#box').focus(); 0`) }); is('* after moving on to a switch meanwhile the cursor doesn\'t jump back either', 'spoken words', '', 'none');
  const add = (html) => js(`document.body.insertAdjacentHTML('beforeend', ${JSON.stringify(html)}); 0`), corner = 'position:fixed;left:0;bottom:0;width:160px;height:60px;z-index:9999';
  await add(`<iframe id="frame" style="${corner}" srcdoc="<textarea style='position:fixed;inset:0'></textarea>"></iframe>`); await until(`!!document.querySelector('#frame').contentDocument?.querySelector('textarea')`);
  r = await talk({ working: async () => { await click('#frame'); await type('typed '); } }); is('* the cursor put into a page in a frame meanwhile stays there', 'spoken words', '', 'none');
  await type('here'); check('* and what is typed next lands in that page', (r = await js(`document.querySelector('#frame').contentDocument.querySelector('textarea').value`)) === 'typed here', r);
  await js(`document.querySelector('#frame').remove(); 0`); await add(`<button id="entry" style="${corner}" onclick="this.remove()">entry</button>`);
  r = await talk({ working: () => click('#entry') }); is('* a click on something that disappears with it counts too', 'spoken words', '', 'none'); check('and it had disappeared', await js(`!document.querySelector('#entry')`));
  console.log(`${count - bad}/${count} passed`); finish(bad ? 1 : 0);
})().catch((e) => { console.log('ERROR: ' + e.stack); finish(2); });
