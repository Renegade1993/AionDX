'use strict';
/* test-live-files-panel.js - the Files panel opens only when the user opens it, in the real app.
 *   node tools\test-live-files-panel.js [--stage <folder>]
 * December 17th, 2026: the Files panel popped open again for some chats after every update.
 * AionUi opens the panel by itself for a chat whose folder has files, unless a choice is saved under the chat's project id; a chat with
 * no project (or one whose project record was made again) has none. The made-up chat here has a folder with files and no project.
 * The panel measured is the one on screen: AionUi's project explorer column (a chat in a project) or the chat's own workspace panel.
 * 1. The built renderer, if it is older than the source: the panel opens by itself (the fault).
 * 2. The source renderer: it does not; a real click on the titlebar's panel button opens it; it stays open on coming back; closed
 *    with the same button, it stays closed on coming back, also with AionUi's own saved choices removed.
 * Throwaway profile in %TEMP%; bounded by live-app's deadlines and a 10 s limit on every page call. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { launch, sleep } = require('./live-app');

const arg = (n) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : null; };
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + String(detail).slice(0, 400) + ']')); };
const profile = path.join(os.tmpdir(), 'aiondx-filespanel-profile');
const UI = path.join(__dirname, '..', 'patches', '0001-renderer-dx', 'aiondx-ui.js');
const WANT = (fs.readFileSync(UI, 'utf8').match(/var BUILD = '([^']+)'/) || [])[1];
const CHAT = 'filespanel01', OTHER = 'filespanel02';

const SEED = `
import json, sqlite3, sys, time
c = sqlite3.connect(sys.argv[1], timeout=60)
uid = c.execute("select id from users where id not like 'system%' order by created_at limit 1").fetchone()[0]
now = int(time.time() * 1000)
cols = [r[1] for r in c.execute("pragma table_info(conversations)")]
mcols = [r[1] for r in c.execute("pragma table_info(messages)")]
n = 0
for cid, name, ws in ((${JSON.stringify(CHAT)}, "FILES PANEL CHAT", sys.argv[2]), (${JSON.stringify(OTHER)}, "OTHER CHAT", sys.argv[3])):
    row = {k: None for k in cols}
    row.update({"id": cid, "user_id": uid, "name": name, "type": "acp", "extra": json.dumps({"backend": "claude", "workspace": ws}),
                "status": "finished", "source": "aionui", "pinned": 0, "created_at": now - 100000, "updated_at": now - 1000, "name_source": "user"})
    c.execute("insert into conversations (%s) values (%s)" % (",".join(row), ",".join("?" * len(row))), list(row.values()))
    for i, (pos, text) in enumerate((("right", "hello"), ("left", "A REPLY IN " + name))):
        n += 1
        r = {k: None for k in mcols}
        r.update({"id": "fp%04d" % n, "conversation_id": cid, "msg_id": "fpm%04d" % n, "type": "text", "position": pos, "content": json.dumps({"content": text}),
                  "status": "finish", "hidden": 0, "created_at": now - 50000 + i * 1000})
        c.execute("insert into messages (%s) values (%s)" % (",".join(mcols), ",".join("?" * len(mcols))), tuple(r[k] for k in mcols))
c.commit()
print("seeded", n)
`;

const T0 = Date.now();
const log = (x) => console.log(((Date.now() - T0) / 1000).toFixed(1) + 's ' + x);
const ask = (app, x) => { let t; return Promise.race([app.js(x).finally(() => clearTimeout(t)), new Promise((res) => { t = setTimeout(() => { log('(the page did not answer in 10 s)'); res(null); }, 10000); })]); };
async function ready(app) { for (let i = 0; i < 120; i++) { const st = await app.js('({ port: window.__backendPort || null })'); if (st && st.port) return true; await sleep(1000); } return false; }
// the panel's width (0 when closed) and whether the chat's own reply is on screen
const panel = (app) => ask(app, `(() => { let w = -1; const inp = [...document.querySelectorAll('input')].find((x) => /search files/i.test(x.placeholder || ''));
  for (let e = inp; e; e = e.parentElement) { const c = String(e.className || ''); if (/overflow-hidden/.test(c) && /flex-shrink-0/.test(c)) { w = Math.round(e.getBoundingClientRect().width); break; } }
  const legacy = document.querySelector('.chat-layout-right-sider'); if (legacy) w = Math.max(w, Math.round(legacy.getBoundingClientRect().width));
  let t = ''; document.querySelectorAll('*').forEach((e) => { if (e.shadowRoot) t += ' ' + e.shadowRoot.textContent; });
  const b = [...document.querySelectorAll('button.app-titlebar__button')].pop();
  return { w, chat: (document.body.textContent + t).includes('A REPLY IN FILES PANEL CHAT'), hash: location.hash, button: b && b.getAttribute('aria-label') }; })()`);
async function openChat(app, id) {
  await ask(app, `location.hash = '#/guid'; 0`);
  await sleep(1500);
  await ask(app, `location.hash = '#/conversation/${id}'; 0`);
  let p = null;
  for (let i = 0; i < 15; i++) { await sleep(1000); p = await panel(app); if (p && p.chat) break; }
  await sleep(5000);   // the file tree reports its files, and AionUi decides, within a few seconds
  return (await panel(app)) || p;
}
async function clickPanelButton(app) {
  const r = await ask(app, `(() => { const b = [...document.querySelectorAll('button.app-titlebar__button')].pop(); if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2, label: b.getAttribute('aria-label') }; })()`);
  if (!r) return null;
  await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y });
  await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'left', clickCount: 1 });
  await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'left', clickCount: 1 });
  await sleep(1500);
  return r.label;
}
const hideCards = (app) => app.js(`(() => { const s = document.createElement('style'); s.textContent = '.aiondx-welcome-backdrop,.aiondx-coach,.aiondx-whatsnew{display:none !important}'; document.head.appendChild(s); return 0; })()`);

(async () => {
  const stage = arg('--stage') || undefined;
  fs.rmSync(profile, { recursive: true, force: true });
  const first = await launch({ port: 9645, deadlineMs: 150000, stage, profile });
  try { await ready(first); await first.firstRunDone(); await sleep(2000); } finally { await first.close(); }
  await sleep(2500);
  const ws = path.join(profile, 'files-panel-workspace'), ws2 = path.join(profile, 'other-workspace');
  fs.mkdirSync(ws, { recursive: true }); fs.mkdirSync(ws2, { recursive: true });
  for (const f of ['notes.md', 'plan.txt', 'data.json']) fs.writeFileSync(path.join(ws, f), 'x');
  const seedFile = path.join(os.tmpdir(), 'aiondx-filespanel-seed.py');
  fs.writeFileSync(seedFile, SEED);
  const r = spawnSync('py', ['-I', seedFile, path.join(profile, 'aionui', 'aiondx-backend.db'), ws, ws2], { encoding: 'utf8', windowsHide: true, timeout: 120000 });
  check('(setup) two chats were put in the profile', /seeded 4/.test(r.stdout || ''), (r.stdout || '') + (r.stderr || ''));

  const app = await launch({ port: 9646, deadlineMs: 300000, stage, profile, keepProfile: true });
  try {
    await ready(app);
    for (let i = 0; i < 60; i++) { if ((await app.js('!!window.__aionDx && !!window.__backendPort')) === true) break; await sleep(1000); }
    await app.firstRunDone();
    await hideCards(app);
    const built = await app.js('window.__aionDx && window.__aionDx.build');
    log('built renderer ' + built);
    if (built !== WANT) {
      const a = await openChat(app, CHAT);
      log('built renderer: ' + JSON.stringify(a));
      check('(the fault) with the built renderer the Files panel opens by itself for a chat whose folder has files', a && a.chat && a.w > 0, JSON.stringify(a));
    } else console.log('(the built renderer already has the change: the fault is not shown)');

    await app.overrideScript('aiondx-ui.js', UI);
    for (let i = 0; i < 60; i++) { await sleep(1000); if ((await app.js('window.__aionDx && window.__aionDx.build')) === WANT && (await app.js('!!window.__backendPort'))) break; }
    log('source renderer ' + (await app.js('window.__aionDx && window.__aionDx.build')));
    await hideCards(app);
    const b = await openChat(app, CHAT);
    log('opened: ' + JSON.stringify(b));
    check('the chat opens with the Files panel closed', b && b.chat && b.w === 0, JSON.stringify(b));
    const label = await clickPanelButton(app);
    const c = await panel(app);
    check('a click on the titlebar\'s panel button opens it', label && c && c.w > 0, JSON.stringify([label, c]));
    const d = await openChat(app, OTHER);
    const e = await openChat(app, CHAT);
    check('it is still open on coming back to the chat, as it was left', e && e.chat && e.w > 0, JSON.stringify([d, e]));
    await clickPanelButton(app);
    const f = await panel(app);
    check('the same button closes it', f && f.w === 0, JSON.stringify(f));
    await openChat(app, OTHER);
    const g = await openChat(app, CHAT);
    check('and it stays closed on coming back', g && g.chat && g.w === 0, JSON.stringify(g));
    await ask(app, `(() => { Object.keys(localStorage).filter((k) => /^(workspace-preference-|project-panel-collapse:)/.test(k)).forEach((k) => localStorage.removeItem(k)); return 0; })()`);
    const h = await openChat(app, CHAT);
    check('also with AionUi\'s own saved choices gone (as after an update makes a project record again)', h && h.chat && h.w === 0, JSON.stringify(h));
  } catch (err) {
    check('the test ran', false, err.stack || err.message);
  } finally {
    await app.close();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
