#!/usr/bin/env node
/**
 * test-live-follow.js - a chat stays on its newest message until you scroll up (December 21st, 2026: the view was "pulled down a little, but
 * eventually it continues without them"). In the real built app, on a hidden desktop and a throwaway profile, on a made-up chat. A stand-in for
 * a streaming reply adds lines to the list while the window is kept busy, which is when AionUi's own follow gives up. First with the built
 * renderer (the fault), then with the edited aiondx-ui.js: it stays at the bottom through the stream; a real wheel up lets go and stays let go;
 * the arrow takes it back and it stays; a jump to an old message stays there; Page Up lets go. No agent is started; nothing is spent.
 *
 *   node tools\test-live-follow.js [--stage DIR]
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { launch, sleep } = require('./live-app');

const arg = (n) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : null; };
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + String(detail).slice(0, 600) + ']')); };
const profile = path.join(os.tmpdir(), 'aiondx-follow-profile');
const CHAT = 'follow0001';
const UI = path.join(__dirname, '..', 'patches', '0001-renderer-dx', 'aiondx-ui.js');
const WANT = (fs.readFileSync(UI, 'utf8').match(/var BUILD = '([^']+)'/) || [])[1];
const SEED = `
import json, os, sqlite3, sys, time
c = sqlite3.connect(sys.argv[1], timeout=60)
uid = c.execute("select id from users where id not like 'system%' order by created_at limit 1").fetchone()[0]
now = int(time.time() * 1000)
cols = [r[1] for r in c.execute("pragma table_info(conversations)")]
mcols = [r[1] for r in c.execute("pragma table_info(messages)")]
row = {k: None for k in cols}
row.update({"id": "${CHAT}", "user_id": uid, "name": "FOLLOW CHAT", "type": "acp", "extra": json.dumps({"backend": "claude", "workspace": sys.argv[2]}),
            "status": "finished", "source": "aionui", "pinned": 0, "created_at": now - 10**7, "updated_at": now - 1000, "name_source": "user"})
c.execute("insert into conversations (%s) values (%s)" % (",".join(row), ",".join("?" * len(row))), list(row.values()))
t = now - 10**6
for i in range(40):
    for pos, text in (("right", "question %d" % i), ("left", "ANSWER %d. " % i + "Checked and done. " * 6)):
        t += 1000
        r = {k: None for k in mcols}
        r.update({"id": "fl%s%03d" % (pos[0], i), "msg_id": "flm%s%03d" % (pos[0], i), "conversation_id": "${CHAT}", "type": "text", "position": pos,
                  "content": json.dumps({"content": text}), "status": "finish", "hidden": 0, "created_at": t})
        c.execute("insert into messages (%s) values (%s)" % (",".join(mcols), ",".join("?" * len(mcols))), tuple(r[k] for k in mcols))
c.commit()
print("seeded")
`;
// The list on screen, and a stand-in for a reply streaming in: a line every 40 ms. Right after every third time AionUi scrolls to the bottom, more
// text arrives and the window stays busy for 200 ms (as React drawing a long chat does), so AionUi's scroll event is delivered late and finds
// the list short of the bottom. AionUi reads that as you having scrolled away.
const LIST = `[...document.querySelectorAll('[data-testid="message-list-scroller"]')].find((x) => x.clientHeight > 80)`;
const STREAM = `window.__stream = (n) => new Promise((done) => { let i = 0, scrolls = 0; const s = ${LIST}; const c = s && s.firstElementChild;
  if (!c) { done(false); return; }
  const add = () => { const d = document.createElement('div'); d.textContent = 'streamed line'; d.style.height = '60px'; c.appendChild(d); };
  s.scrollTo = function () { Element.prototype.scrollTo.apply(this, arguments); if (++scrolls % 3 === 0) { add(); const e = Date.now() + 200; while (Date.now() < e); } };
  const tick = () => { add(); if (++i < n) setTimeout(tick, 40); else setTimeout(() => { delete s.scrollTo; done(true); }, 900); };
  tick(); }); 0`;

(async () => {
  const stage = arg('--stage') || undefined;
  fs.rmSync(profile, { recursive: true, force: true });
  const first = await launch({ port: 9653, deadlineMs: 150000, stage, profile });
  try {
    for (let i = 0; i < 120; i++) { const st = await first.js('({ port: window.__backendPort || null })'); if (st && st.port) break; await sleep(1000); }
    await first.firstRunDone(); await sleep(2000);
  } finally { await first.close(); }
  await sleep(2500);
  const seedFile = path.join(os.tmpdir(), 'aiondx-follow-seed.py');
  fs.writeFileSync(seedFile, SEED);
  const ws = path.join(profile, 'follow-workspace');
  fs.mkdirSync(ws, { recursive: true });
  const r = spawnSync('py', ['-I', seedFile, path.join(profile, 'aionui', 'aiondx-backend.db'), ws], { encoding: 'utf8', windowsHide: true, timeout: 120000 });
  check('(setup) the chat was put in the profile', /seeded/.test(r.stdout || ''), (r.stdout || '') + (r.stderr || ''));

  const app = await launch({ port: 9654, deadlineMs: 280000, stage, profile, keepProfile: true });
  const hush = () => app.js(`(() => { const s = document.createElement('style'); s.textContent = '.aiondx-welcome-backdrop,.aiondx-coach,.aiondx-whatsnew,.aiondx-toasts{display:none !important}'; document.head.appendChild(s); return 0; })()`);
  const gap = () => app.js(`(() => { const s = ${LIST}; return s ? Math.round(s.scrollHeight - s.clientHeight - s.scrollTop) : null; })()`);
  const open = async () => {
    await app.js(`location.hash = '#/guid'; 0`);
    await sleep(1200);
    await app.js(`location.hash = '#/conversation/${CHAT}'; 0`);
    for (let i = 0; i < 25; i++) { await sleep(800); if ((await app.js(`(() => { const s = ${LIST}; return !!(s && s.scrollHeight > s.clientHeight + 300); })()`)) === true) break; }
    await sleep(1500);
  };
  // a real mouse in the middle of the list
  const middle = () => app.js(`(() => { const r = ${LIST}.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
  const click = async (p) => {
    await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: 1 });
  };
  const wheel = async (p, dy) => { await app.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: p.x, y: p.y, deltaX: 0, deltaY: dy }); await sleep(600); };
  const stream = (n) => app.js(`window.__stream(${n})`);
  try {
    for (let i = 0; i < 120; i++) { if ((await app.js('!!window.__aionDx && !!window.__backendPort')) === true) break; await sleep(1000); }
    await app.firstRunDone();
    await hush();
    const built = await app.js('window.__aionDx && window.__aionDx.build');
    console.log('built renderer', built);
    await open();
    await app.js(STREAM);
    await click(await middle());
    await stream(60);
    let g = await gap();
    if (built !== WANT) check('(the fault) with the built renderer the chat carries on without you', g > 200, 'gap ' + g);
    else console.log('(the built renderer already has the fix: the fault is not shown) gap ' + g);

    await app.overrideScript('aiondx-ui.js', UI);
    for (let i = 0; i < 60; i++) { await sleep(1000); if ((await app.js('window.__aionDx && window.__aionDx.build')) === WANT && (await app.js('!!window.__backendPort'))) break; }
    console.log('edited renderer', await app.js('window.__aionDx && window.__aionDx.build'));
    await hush();
    await open();
    await app.js(STREAM);
    g = await gap();
    check('a chat opens at its newest message', g !== null && g <= 4, 'gap ' + g);
    await click(await middle());
    await stream(60);
    g = await gap();
    check('it stays at the bottom while a reply streams in a busy window, after a click in the chat', g <= 4, 'gap ' + g);

    await wheel(await middle(), -900);
    const up = await gap();
    check('a wheel up leaves the bottom', up > 300, 'gap ' + up);
    await stream(30);
    g = await gap();
    check('and it stays where you scrolled to while more arrives', g >= up + 1500, `gap ${up} then ${g}`);

    const arrow = await app.js(`(() => { const b = document.querySelector('.w-40px.h-40px.rd-full'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    check('the arrow to the bottom is there', !!arrow);
    if (arrow) {
      await click(arrow);
      await stream(60);
      g = await gap();
      check('the arrow takes you to the bottom and keeps you there through a stream', g <= 4, 'gap ' + g);
    }

    await wheel(await middle(), -300);
    await wheel(await middle(), 2000);
    await stream(30);
    g = await gap();
    check('scrolling back down to the bottom by hand keeps you there again', g <= 4, 'gap ' + g);

    await app.js(`(() => { const s = ${LIST}; const rows = s.querySelectorAll('[id^="message-"]'); rows[2].scrollIntoView({ behavior: 'smooth', block: 'center' }); return 0; })()`);
    await sleep(1800);
    const jumped = await gap();
    await stream(30);
    g = await gap();
    check('a jump to an old message stays on it while more arrives', jumped > 500 && g >= jumped + 1500, `gap ${jumped} then ${g}`);

    await wheel(await middle(), 20000);
    await wheel(await middle(), 20000);
    await click(await middle());
    await app.key('PageUp');
    await sleep(900);
    const paged = await gap();
    await stream(30);
    g = await gap();
    check('Page Up lets go too', paged > 100 && g >= paged + 1500, `gap ${paged} then ${g}`);
  } catch (e) {
    check('the test ran', false, e.stack || e.message);
  } finally {
    await app.close();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
