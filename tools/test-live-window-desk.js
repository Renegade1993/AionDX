#!/usr/bin/env node
/**
 * test-live-window-desk.js - what AionDX asks of the desktop, in the built app: a file dialog opens where the last one was used, Copy link hands the
 * link to the clipboard, and the Docs pane shows a page with its own sign-in and sends other links to the browser. Windows' own dialogs, clipboard and
 * browser aren't used: the helper in the copy (window-test-helper.js) stands in for them, and for claude.ai.
 *
 *   node tools\window-test-helper.js <stage> <new folder>
 *   node tools\test-live-window-desk.js --stage <that folder, absolute> [--only-look] [--page-tries <n>]
 *     --only-look: just the doc drawn for an agent. --page-tries: a build whose page still asks for the addresses (without 0039): at least so many must
 *     have been tried and stopped by the app itself, or "nothing arrived" says nothing. The page alone: node tools\window-look.js
 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const stage = process.argv[process.argv.indexOf('--stage') + 1];
if (!process.argv.includes('--stage') || !path.isAbsolute(stage || '')) { console.log('give --stage <absolute path>'); process.exit(2); }
for (const k of Object.keys(process.env)) if (/^(CLAUDE|ANTHROPIC|CODEX|OPENAI|AION)/i.test(k)) delete process.env[k];
const { launch, sleep } = require('./live-app'), { asker } = require('./window-test-helper'), look = require('./window-look');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-window-desk-'));
const dir = (n) => { const d = path.join(root, n); fs.mkdirSync(d, { recursive: true }); return d; };
const D = { home: dir('home'), roaming: dir('home/AppData/Roaming'), local: dir('home/AppData/Local'), codex: dir('home/.codex'), asks: dir('asks'), skills: dir('some skills') };
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + JSON.stringify(detail).slice(0, 600) + ']')); };

(async () => {
  const DONE = {};
  let app = null;
  const net = await look.internet();
  try {
    app = await launch({ stage, port: 9650, profile: path.join(root, 'profile'), deadlineMs: 260000, args: [net.rule], env: { USERPROFILE: D.home, HOME: D.home, APPDATA: D.roaming, LOCALAPPDATA: D.local, CODEX_HOME: D.codex, CLAUDE_CONFIG_DIR: path.join(D.home, '.claude'), AIONDX_WINDOW_TEST_DIR: D.asks } });
    let up = false;
    for (let i = 0; i < 120 && !up; i++) { up = (await app.js('!!(window.__aionDx && window.__coreCsrfToken && window.__backendPort)').catch(() => false)) === true; if (!up) await sleep(500); }
    check('the app is up', up);
    await app.firstRunDone();
    const helper = asker(D.asks), of = (notes, what) => notes.filter((n) => n[0] === what).map((n) => n[1]);
    await helper({ op: 'notes' });

    // a doc drawn for an agent, in the hidden window: its page alone would ask for the addresses in it (node tools\window-look.js)
    const seen = await look.inApp(path.join(root, 'profile'), root, net), said = await helper({ op: 'notes' }), refused = [...new Set(of(said, 'refused'))].sort();
    check('a doc with diagrams and pictures from the internet is drawn for an agent', !!seen.answer && seen.answer.ok === true && seen.answer.height > 1000, seen.answer);
    check('and it asks no other computer for anything', !seen.asked.length && !seen.lines && !of(said, 'sent').length, [seen.asked, seen.lines, of(said, 'sent')]);
    if (seen.answer && seen.answer.png) console.log('      picture: ' + seen.answer.png + ', ' + seen.answer.width + ' x ' + seen.answer.height);
    console.log('      stopped by the app, ' + refused.length + ': ' + (refused.join(' ') || 'nothing, so the page itself no longer asks'));
    const tries = Number(process.argv[process.argv.indexOf('--page-tries') + 1]) || 0, other = said.filter((n) => n[0] === 'refused' && n[2] !== 'net::ERR_BLOCKED_BY_CLIENT');
    check('whatever the page tried was stopped by the app, not by the network', !other.length, other);
    if (process.argv.includes('--page-tries')) check('the page did try: at least ' + tries + ' addresses', tries > 0 && refused.length >= tries, refused.length);
    if (process.argv.includes('--only-look')) throw DONE;

    // file dialogs, asked for by the page as its buttons do
    const file = path.join(D.skills, 'not a skill.zip'); fs.writeFileSync(file, 'x');
    const pick = async (answers) => { await helper({ op: 'answers', files: answers }); const r = await app.js(`window.aiondxSkills.call('import', { pick: 'file' }).then((x) => x, (e) => ({ error: String(e) }))`); return { r, asked: of(await helper({ op: 'notes' }), 'showOpenDialog') }; };
    const one = await pick([file]), two = await pick([]);
    check('the first dialog of a new profile names no folder', one.asked.length === 1 && !one.asked[0].defaultPath, one);
    check('the next one opens where the last file was picked, and closing it is no error', two.asked.length === 1 && two.asked[0].defaultPath === D.skills && !!two.r && two.r.canceled === true, two);

    // Copy link in the right-click menu
    await app.js(`(() => { const a = document.createElement('a'); a.id = 'tl'; a.href = 'https://example.com/page?a=1#b'; a.textContent = 'example link'; a.style.cssText = 'position:fixed;left:40px;top:120px;z-index:99999;background:#fff;color:#00f;padding:6px'; document.body.append(a); return 0; })()`);
    let menu = [];
    for (let i = 0; i < 12 && !of(menu, 'writeText').length; i++) {
      await sleep(i ? 1700 : 500);
      for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, x: 60, y: 135, button: 'right', buttons: 2, clickCount: 1 });
      await sleep(900); menu = await helper({ op: 'notes' });
    }
    check('Copy link hands the whole link to the clipboard, once', JSON.stringify(of(menu, 'writeText')) === '["https://example.com/page?a=1#b"]', menu);
    await app.js(`document.getElementById('tl').remove(); 0`);

    // the Docs pane
    await helper({ op: 'set', cookies: [{ where: 'persist:aiondx-claude', cookie: { url: 'https://claude.ai/', name: 'made-up', value: 'sign-in', secure: true, expirationDate: Math.round(Date.now() / 1000) + 86400 } }] });
    const opened = await app.js(`window.aiondxDocs.open('https://claude.ai/artifact/made-up', { x: 500, y: 100, width: 400, height: 300 })`);
    await sleep(2500);
    const doc = await helper({ op: 'docs' });
    check('the Docs pane opens a doc, and its page is drawn', !!opened && opened.ok === true && !!doc && doc.url === 'https://claude.ai/artifact/made-up' && !!doc.colour && [250, 150, 10].every((n, i) => Math.abs(doc.colour[i] - n) < 12), [opened, doc]);
    check('its script runs, and it names itself as the Chrome it is', !!doc && /script ran/.test(doc.title) && /Chrome\//.test(doc.agent) && !/Electron|AionDX|AionUi/i.test(doc.agent), doc);
    const signIn = await helper({ op: 'docsRun', code: 'document.cookie' });
    check('it has its own sign-in, which AionDX\'s window doesn\'t', /made-up=sign-in/.test(signIn || '') && !(await helper({ op: 'get', where: [''] }))[''].some((c) => c[0] === 'made-up'), signIn);
    const may = await helper({ op: 'docsRun', code: `Promise.all(['microphone', 'camera', 'geolocation', 'notifications', 'clipboard-read'].map((name) => navigator.permissions.query({ name }).then((p) => name + ' ' + p.state))).then(async (a) => [...a, 'asked ' + await Notification.requestPermission(), await navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => { s.getTracks().forEach((t) => t.stop()); return 'sound on'; }, (e) => e.name)])` });
    check('its page gets no microphone, camera, place, notifications or clipboard', !!may && may.length === 7 && !may.some((x) => /granted|sound on/.test(x)), may);
    await helper({ op: 'notes' });
    await helper({ op: 'docsRun', code: `location.href = 'https://example.com/elsewhere'; 1` }); await sleep(1200);
    await helper({ op: 'docsRun', code: `window.open('https://example.com/window'); 1` }); await sleep(1200);
    const out = await helper({ op: 'notes' }), still = await helper({ op: 'docs' });
    check('links to other sites go to the browser, and the pane stays on its doc', JSON.stringify(of(out, 'openExternal')) === '["https://example.com/elsewhere","https://example.com/window"]' && !!still && still.url === 'https://claude.ai/artifact/made-up', [out, still && still.url]);
    const wrong = await app.js(`window.aiondxDocs.open('https://example.com/', { x: 500, y: 100, width: 400, height: 300 })`), closed = await app.js(`window.aiondxDocs.close().then(() => window.aiondxDocs.state())`);
    check('no other address opens in it, and it closes', !!wrong && wrong.ok === false && !!closed && closed.open === false, [wrong, closed]);
  } catch (e) { if (e !== DONE) check('the run went through', false, e.stack); }
  finally { net.close(); if (app) { try { await app.close(); } catch (e) { check('the link handler is the user\'s own again', false, e.message); } } }
  console.log(pass + '/' + (pass + fail) + ' passed; throwaway folder ' + root);
  process.exitCode = fail ? 1 : (process.exitCode || 0);
})();
