#!/usr/bin/env node
'use strict';
/**
 * test-live-dead-line.js - the built app, with the real Claude Code behind it and a stand-in for the Claude API on 127.0.0.1 (nothing leaves the PC, no
 * sign-in, nothing paid; the app runs in a throwaway profile on a hidden desktop).
 *  1. An agent runs, and the page stands still while more updates arrive than the engine keeps for it. The engine drops the connection. The window
 *     has to be live again by itself (R-223). Up to 0.28.25 it wasn't: the agent's process kept the dropped connection open.
 *  2. A message from another chat waits in a working Claude, and the user interrupts with one of their own. Claude has to read the user's first,
 *     by itself, and then the other one, once (R-222).
 *   node tools\test-live-dead-line.js [--stage <folder of a built AionDX>] [--core-only]
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, sleep } = require('./live-app');
const api = require('./fed-live/fake-anthropic');
const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const STAGE = path.resolve(arg('--stage') || path.join(__dirname, '..', 'vendor', 'release', 'stage', 'AionDX'));
const BASE = path.join(os.tmpdir(), 'aiondx-dead-line');
const lines = [], OUT = path.join(__dirname, '..', '.tmp', 'test-live-dead-line.out');
let pass = 0, fail = 0;
const log = (s) => { lines.push(String(s)); fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, lines.join('\n') + '\n'); console.log(s); };
const check = (name, ok, detail) => { if (ok) pass++; else fail++; log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + String(detail).slice(0, 700) + ']')); };
const until = async (fn, ms, step) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return { v, ms: Date.now() - t }; if (Date.now() - t > ms) return null; await sleep(step || 200); } };

function find(dir, rx, depth) {
  let list; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return null; }
  for (const e of list) { const p = path.join(dir, e.name); if (e.isDirectory()) { const r = depth && find(p, rx, depth - 1); if (r) return r; } else if (rx.test(e.name)) return p; }
  return null;
}
/** The stage's own launcher behind a claude.cmd that names only made-up places and the stand-in API. */
function launcher(profile, port) {
  const dir = path.join(BASE, 'claude'), home = path.join(dir, 'home'), from = path.join(STAGE, 'resources', 'aiondx', 'bin');
  for (const d of ['AppData/Roaming', 'AppData/Local', 'config']) fs.mkdirSync(path.join(home, d), { recursive: true });
  for (const f of fs.readdirSync(from).filter((x) => /^(claude|aiondx)-.*\.js$/.test(x))) fs.copyFileSync(path.join(from, f), path.join(dir, f));
  const exe = path.join(os.homedir(), '.local', 'bin', 'claude.exe');
  fs.writeFileSync(path.join(dir, 'claude-account-router.config.json'), JSON.stringify({ claudeExe: exe, database: find(profile, /^(aiondx|aionui)-backend\.db$/, 4), usageMeter: false, modelCatalog: false }));
  const set = { USERPROFILE: home, HOME: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'), CLAUDE_CONFIG_DIR: path.join(home, 'config'),
    CLAUDE_SECURESTORAGE_CONFIG_DIR: path.join(home, 'config'), ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + port, ANTHROPIC_API_KEY: 'made-up-key', ANTHROPIC_AUTH_TOKEN: '', CLAUDE_CODE_OAUTH_TOKEN: '',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1' };
  const cmd = path.join(dir, 'claude.cmd');
  fs.writeFileSync(cmd, ['@ECHO off', 'SETLOCAL'].concat(Object.keys(set).map((k) => `SET "${k}=${set[k]}"`), [`"${process.execPath}" "${path.join(dir, 'claude-account-router.js')}" %*`, 'EXIT /B %ERRORLEVEL%', '']).join('\r\n'));
  return cmd;
}

(async () => {
  fs.rmSync(BASE, { recursive: true, force: true });
  const work = path.join(BASE, 'work'), profile = path.join(BASE, 'profile');
  fs.mkdirSync(work, { recursive: true });
  const model = await api.open();
  const app = await launch({ stage: STAGE, port: 9617, profile, deadlineMs: 270000 });
  try {
    await until(() => app.js('!!window.__aionDx && !!window.__backendPort'), 60000, 500);
    await app.firstRunDone();
    await app.send('Network.enable');         // seen only for a connection made after this
    await app.send('Page.reload');
    await sleep(3000);
    await until(() => app.js('!!window.__aionDx && !!window.__backendPort'), 60000, 500);
    log('build ' + await app.js('window.__aionDx && window.__aionDx.build') + ' from ' + path.basename(STAGE));
    await app.js(`(() => { const s = document.createElement('style'); s.textContent = '.aiondx-welcome-backdrop{display:none !important}'; document.head.appendChild(s); return 0; })()`);
    const port = await app.js('window.__backendPort');
    // the calls go from here and not from the page, which stands still in between
    const jar = (await app.send('Network.getAllCookies')).result.cookies.filter((c) => /127\.0\.0\.1|localhost/.test(c.domain));
    const csrf = await app.js(`window.__coreCsrfToken || ''`) || decodeURIComponent((jar.find((c) => /csrf/.test(c.name)) || {}).value || '');
    const call = async (method, url, body) => {
      const r = await fetch('http://127.0.0.1:' + port + url, { method, headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf, cookie: jar.map((c) => c.name + '=' + c.value).join('; ') }, body: body === undefined ? undefined : JSON.stringify(body) });
      let j = null; try { j = await r.json(); } catch (e) { /* none */ }
      return { status: r.status, data: j && j.data !== undefined ? j.data : j };
    };
    const agents = await call('GET', '/api/agents/management');
    const claude = (Array.isArray(agents.data) ? agents.data : []).find((a) => a.backend === 'claude');
    if (!claude) throw new Error('no Claude agent: ' + agents.status + ' ' + JSON.stringify(agents.data).slice(0, 200));
    const over = await call('PUT', '/api/agents/' + claude.id + '/overrides', { command_override: launcher(profile, model.port) });
    if (over.status >= 300) throw new Error('the launcher was refused: ' + over.status);          // else the user's own Claude would start
    await call('POST', '/api/assistants', { id: 'qa-dead-line', name: 'QA Dead line', agent_id: claude.id });
    const made = await call('POST', '/api/conversations', { type: 'acp', name: 'Dead line', assistant: { id: 'qa-dead-line' }, extra: { workspace: work } });
    const id = made.data && made.data.id;
    if (!id) throw new Error('no chat: ' + made.status + ' ' + JSON.stringify(made.data).slice(0, 300));
    const say = (content) => call('POST', '/api/conversations/' + id + '/messages', { content });
    const asked = (words, from) => model.bodies.findIndex((b, i) => i >= (from || 0) && b.includes(words));
    const shown = (name) => app.js(`document.body.innerText.includes(${JSON.stringify(name)})`);
    // what comes over the live connection itself, since the last rename: the page also reads names over HTTP now and then
    let mark = 0;
    const live = () => app.events.slice(mark).some((e) => e.method === 'Network.webSocketFrameReceived' && /listChanged/.test(String(((e.params || {}).response || {}).payloadData)) && String(e.params.response.payloadData).includes(id));
    const rename = (name) => (mark = app.events.length) >= 0 && call('PATCH', '/api/conversations/' + id, { name });
    await app.js(`location.hash = '#/conversation/${id}'; 0`);
    await say('first words');
    const first = await until(() => asked('first words') >= 0, 60000);
    check('the agent runs: the real Claude Code answered its first message', !!first, 'nothing reached the stand-in');

    // 1. the page stands still, and too much arrives for it
    const r1 = await rename('Before the stop');
    check('the window is live: a new name arrives and shows', !!(await until(async () => live() && shown('Before the stop'), 10000)), r1.status);
    const freeze = app.send('Runtime.evaluate', { expression: `(() => { const t = Date.now(); while (Date.now() - t < 26000) { /* stands still */ } return 1; })()`, returnByValue: true }).catch(() => null);
    await sleep(500);
    const pad = 'x'.repeat(1800), t0 = Date.now();
    let sent = 0;
    await Promise.all(Array.from({ length: 24 }, async () => { while (sent < 9000 && Date.now() - t0 < 22000) { const n = ++sent; await call('PATCH', '/api/conversations/' + id, { name: 'Flood ' + n + ' ' + pad }).catch(() => null); } }));
    log(sent + ' updates in ' + Math.round((Date.now() - t0) / 1000) + ' s while the page stood still');
    await freeze;
    const logs = find(profile, /aioncore\.log$/, 7) || find(BASE, /aioncore\.log$/, 9);
    const said = () => { try { return fs.readFileSync(logs, 'utf8'); } catch (e) { return ''; } };
    const dropped = await until(() => said().includes('outbound queue full'), 5000);
    check('the engine dropped the window that had fallen behind', !!dropped, 'log ' + logs);
    const back = await until(() => /websocket connection established/.test(said().split('outbound queue full').pop()), 60000);
    log(back ? 'connected again ' + Math.round(back.ms / 100) / 10 + ' s after the page went on' : 'not connected again within 60 s');
    log(said().split('\n').filter((l) => /aiondx_realtime/.test(l)).map((l) => '   ' + l.slice(14, 37) + ' ' + ((/"message":"([^"]*)"/.exec(l) || [])[1] || '') + ' ' + ((/"waiting[^}]*/.exec(l) || [])[0] || '')).join('\n'));
    check('the window opens a new connection by itself while the agent still runs', !!back && back.ms < 20000, back ? back.ms + ' ms' : 'never');
    await rename('Live again');
    // the page first works through the thousands of updates that had piled up: 20 s on a PC at 100 percent was measured
    const came = await until(async () => live(), 60000, 50), drawn = await until(() => shown('Live again'), 60000, 100);
    log('the new name came over the connection after ' + (came ? came.ms : 'never') + ' ms and was on screen ' + (drawn ? drawn.ms : 'never') + ' ms later');
    check('and it is live: a new name arrives and shows without leaving the chat', !!came && came.ms < 45000 && !!drawn, (came && came.ms) + ' ' + (drawn && drawn.ms));

    // 2. the user's message goes first
    if (!process.argv.includes('--core-only')) {
      const n = model.bodies.length;
      await say('QA_SLOW_TOOL');
      await until(() => asked('QA_SLOW_TOOL', n) >= 0, 30000);
      await say('[[AION_SESSION_MESSAGE]]\nfrom: another chat\t00000000\n[[/AION_SESSION_MESSAGE]]\n\nwaiting words');
      await until(() => app.js(`!!document.querySelector('[data-testid="sendbox-input"]')`), 10000);
      await app.js(`(() => { const b = document.querySelector('[data-testid="sendbox-input"]'); const t = /^(TEXTAREA|INPUT)$/.test(b.tagName) ? b : b.querySelector('textarea,input'); t.focus(); return 0; })()`);
      await app.type('lightning words');
      const bolt = await until(() => app.js(`!!document.querySelector('[data-testid="aiondx-solo-bolt"]')`), 4000, 100);
      check('the lightning button is there while the agent works', !!bolt);
      const m = model.bodies.length;
      if (bolt) await app.js(`(() => { const b = document.querySelector('[data-testid="aiondx-solo-bolt"]'); const r = b.getBoundingClientRect(); const o = { bubbles: true, cancelable: true, clientX: r.x + 5, clientY: r.y + 5, button: 0, pointerId: 1 }; b.dispatchEvent(new PointerEvent('pointerdown', o)); b.dispatchEvent(new MouseEvent('mousedown', o)); b.dispatchEvent(new PointerEvent('pointerup', o)); b.dispatchEvent(new MouseEvent('mouseup', o)); b.dispatchEvent(new MouseEvent('click', o)); return 0; })()`);
      await until(() => asked('waiting words', m) >= 0 && asked('lightning words', m) >= 0, 30000);
      await sleep(1500);
      // Claude's own turns have tools; a request without any is a side job of Claude Code, such as the chat's title
      const turns = model.bodies.slice(m).filter((b) => { try { return (JSON.parse(b).tools || []).length > 0; } catch (e) { return false; } });
      const order = turns.map((b) => (b.includes('lightning words') ? 'L' : '') + (b.includes('waiting words') ? 'W' : '')).filter(Boolean);
      const once = turns.length && turns[turns.length - 1].split('waiting words').length === 2 && turns[turns.length - 1].split('lightning words').length === 2;
      if (!(order[0] === 'L' && order.includes('LW') && once)) model.bodies.slice(m).forEach((b, i) => { let j = {}; try { j = JSON.parse(b); } catch (e) { /* cut */ } log('   request ' + (i + 1) + ': ' + (j.tools || []).length + ' tools, last messages ' + JSON.stringify((j.messages || []).slice(-3)).replace(/<system-reminder>.*?<\/system-reminder>/g, '(reminder)').slice(0, 900)); });
      check('Claude reads the lightning message first and by itself, then the one that waited, each once', order[0] === 'L' && order.includes('LW') && once, order.join());
    }

    // 3. a scheduled message with the real engine: out once, off the list, and one whose answer was lost isn't sent again (R-224)
    if (!process.argv.includes('--core-only')) {
      const store = async () => Object.keys((await call('GET', '/api/settings/client')).data || {}).filter((k) => k.startsWith('aiondx.sched.'));
      const rows = async (words) => { const g = await call('GET', '/api/conversations/' + id + '/messages?limit=100'); const l = Array.isArray(g.data) ? g.data : (g.data && (g.data.items || g.data.messages)) || []; return l.filter((x) => x.position === 'right' && JSON.stringify(x.content).includes(words)).length; };
      const put = (key, o) => call('PUT', '/api/settings/client', { ['aiondx.sched.' + key]: Object.assign({ v: 1, id: key, scope: 'conv.' + id, text: 'scheduled words', due: Date.now() - 500, at: Date.now() - 60000 }, o) });
      await put('live1', {});
      await until(async () => (await rows('scheduled words')) > 0, 30000, 500);
      await sleep(7000);
      check('a scheduled message goes out once and leaves the list', (await rows('scheduled words')) === 1 && !(await store()).length, (await rows('scheduled words')) + ' in the chat, on the list: ' + await store());
      await put('live2', { due: Date.now() - 300000, claim: { by: 'a window that is gone', at: Date.now() - 130000 } });
      await until(async () => !(await store()).length, 20000, 500);
      const said = await app.js(`[...document.querySelectorAll('.aiondx-toast')].map((t) => t.textContent).join(' | ')`);
      check('one that arrived though its answer was lost is not sent again, and not called failed', (await rows('scheduled words')) === 1 && !(await store()).length && !/could not be sent/.test(said), (await rows('scheduled words')) + ' in the chat; list ' + await store() + '; ' + said);
    }
  } catch (e) { check('no exception', false, e.stack); }
  finally { await app.close(); await model.close(); try { fs.rmSync(BASE, { recursive: true, force: true }); } catch (e) { /* temp */ } }
  log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})();
