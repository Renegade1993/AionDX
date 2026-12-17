#!/usr/bin/env node
/**
 * test-live-shortlist.js - a chat whose newest page is too short to scroll loads its older messages by itself (December 17th, 2026: a team
 * lead's lane showed four replies and nothing above them; its newest 200 rows were 162 tool calls, 16 notices and 22 texts). In the real built
 * app, on a hidden desktop and a throwaway profile. A chat of 400 rows is put in the profile's database: 300 old question-and-answer rows,
 * then 100 rows that are almost all tool calls (two pages). First the built renderer opens it (the fault: the list stays short, no older
 * answer ever shows), then the edited aiondx-ui.js (the list fills its box with older answers and stops). No agent is started; nothing is spent.
 * With DX_SHORTLIST_FROM=<chat id> the chat is instead a copy of that chat's newest 600 rows from this PC's own AionDX database (opened
 * read-only; the copy is in the throwaway profile and is deleted with it).
 *
 * AionUi's own fault, found while building this (December 17th, 2026, also with no AionDX renderer at all): with 200 rows of tool calls in
 * ten runs of 19, the fourth older page put the list back to its state two pages earlier, every time. Logged in ! LLM Files; this test's
 * chat stays clear of it.
 *
 *   node tools\test-live-shortlist.js [--stage DIR]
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
const profile = path.join(os.tmpdir(), 'aiondx-shortlist-profile');
const CHAT = 'shortfill01';
const UI = path.join(__dirname, '..', 'patches', '0001-renderer-dx', 'aiondx-ui.js');
const WANT = (fs.readFileSync(UI, 'utf8').match(/var BUILD = '([^']+)'/) || [])[1];

// The chat is a copy of a real one's newest rows when DX_SHORTLIST_FROM names it (the user's own database, opened read-only; the copy lives in
// the throwaway profile and goes with it), else made-up rows.
const FROM = process.env.DX_SHORTLIST_FROM || '';
const SEED = `
import json, os, sqlite3, sys, time
db = sys.argv[1]
c = sqlite3.connect(db, timeout=60)
uid = c.execute("select id from users where id not like 'system%' order by created_at limit 1").fetchone()[0]
now = int(time.time() * 1000)
cols = [r[1] for r in c.execute("pragma table_info(conversations)")]
mcols = [r[1] for r in c.execute("pragma table_info(messages)")]
src_conv = ${JSON.stringify(FROM)}
backend = "claude"
n = 0
rows = []
if src_conv:
    src = sqlite3.connect("file:" + os.path.join(os.environ["APPDATA"], "AionDX", "aionui", "aiondx-backend.db").replace("\\\\", "/") + "?mode=ro", uri=True, timeout=60)
    scols = [r[1] for r in src.execute("pragma table_info(messages)")]
    got = src.execute("select %s from messages where conversation_id = ? order by created_at desc limit 600" % ",".join(scols), (src_conv,)).fetchall()
    for g in reversed(got):
        d = dict(zip(scols, g))
        rows.append(d)
    src.close()
else:
    t = now - 10**7
    for i in range(150):
        for pos, text in (("right", "old question %d" % i), ("left", "OLD ANSWER %d. " % i + "Checked and done. " * 4)):
            t += 1000
            rows.append({"type": "text", "position": pos, "content": json.dumps({"content": text}), "status": "finish", "hidden": 0, "created_at": t})
    for g in range(5):
        for k in range(19):
            t += 1000
            cid = "call_%d_%d" % (g, k)
            args = {"type": "commandExecution", "id": cid, "command": "dir step %d" % k, "cwd": os.environ["TEMP"], "status": "completed", "commandActions": [{"type": "unknown", "command": "dir"}]}
            rows.append({"type": "tool_call", "position": "left", "content": json.dumps({"call_id": cid, "name": "exec_command", "args": args, "status": "completed", "input": args, "output": "ok"}), "status": "finish", "hidden": 0, "created_at": t})
        t += 1000
        rows.append({"type": "text", "position": "left", "content": json.dumps({"content": "RECENT REPLY %d." % g}), "status": "finish", "hidden": 0, "created_at": t})
row = {k: None for k in cols}
row.update({"id": ${JSON.stringify(CHAT)}, "user_id": uid, "name": "SHORT LIST CHAT", "type": "acp", "extra": json.dumps({"backend": backend, "workspace": sys.argv[2]}),
            "status": "finished", "source": "aionui", "pinned": 0, "created_at": now - 10**7, "updated_at": now - 1000, "name_source": "user"})
c.execute("insert into conversations (%s) values (%s)" % (",".join(row), ",".join("?" * len(row))), list(row.values()))
for d in rows:
    n += 1
    r = {k: None for k in mcols}
    r.update({k: d[k] for k in d if k in r})
    r.update({"id": "sf%06d" % n, "conversation_id": ${JSON.stringify(CHAT)}, "msg_id": d.get("msg_id") or "sfm%06d" % n})
    c.execute("insert into messages (%s) values (%s)" % (",".join(mcols), ",".join("?" * len(mcols))), tuple(r[k] for k in mcols))
c.commit()
print("seeded", n)
`;

async function ready(app) { for (let i = 0; i < 120; i++) { const st = await app.js('({ port: window.__backendPort || null })'); if (st && st.port) return true; await sleep(1000); } return false; }
const T0 = Date.now();
const log = (x) => console.log(((Date.now() - T0) / 1000).toFixed(1) + 's ' + x);
// every page call has 20 s to answer (a page that stops answering ends the test with a reason, not at the launch deadline)
const ask = (app, x) => { let t; return Promise.race([app.js(x).finally(() => clearTimeout(t)), new Promise((res) => { t = setTimeout(() => { log('(the page did not answer in 10 s)'); res(null); }, 10000); })]); };
// A reply's text is drawn inside a shadow root (the markdown view), so the text is gathered from those too. __lk marks this page load: a new
// value means the page reloaded.
const look = (app) => ask(app, `(() => { window.__lk = window.__lk || Date.now();
  const s = [...document.querySelectorAll('[data-testid="message-list-scroller"]')].find((x) => x.clientHeight > 80);
  if (!s) return { none: true, hash: location.hash, lk: window.__lk };
  let t = s.textContent || ''; s.querySelectorAll('*').forEach((e) => { if (e.shadowRoot) t += ' ' + e.shadowRoot.textContent; });
  return { sh: s.scrollHeight, ch: s.clientHeight, top: Math.round(s.scrollTop), rows: s.querySelectorAll('[id^="message-"]').length, old: (t.match(/OLD ANSWER \\d+/g) || []).length,
    recent: (t.match(/RECENT REPLY \\d+/g) || []).length, hash: location.hash, lk: window.__lk }; })()`);

(async () => {
  const stage = arg('--stage') || undefined;
  fs.rmSync(profile, { recursive: true, force: true });
  const first = await launch({ port: 9643, deadlineMs: 150000, stage, profile });
  try { await ready(first); await first.firstRunDone(); await sleep(2000); } finally { await first.close(); }
  await sleep(2500);
  const seedFile = path.join(os.tmpdir(), 'aiondx-shortlist-seed.py');
  fs.writeFileSync(seedFile, SEED);
  // the chat's workspace is an empty folder (a big one, such as TEMP, fills the file tree with thousands of rows and keeps the page busy for 30 s)
  const ws = path.join(profile, 'shortlist-workspace');
  fs.mkdirSync(ws, { recursive: true });
  const r = spawnSync('py', ['-I', seedFile, path.join(profile, 'aionui', 'aiondx-backend.db'), ws], { encoding: 'utf8', windowsHide: true, timeout: 120000 });
  check('(setup) the chat was put in the profile', /seeded (400|600)/.test(r.stdout || ''), (r.stdout || '') + (r.stderr || ''));

  const app = await launch({ port: 9644, deadlineMs: 300000, stage, profile, keepProfile: true });
  try {
    await ready(app);
    for (let i = 0; i < 60; i++) { if ((await app.js('!!window.__aionDx && !!window.__backendPort')) === true) break; await sleep(1000); }
    await app.firstRunDone();
    await app.js(`(() => { const s = document.createElement('style'); s.textContent = '.aiondx-welcome-backdrop,.aiondx-coach,.aiondx-whatsnew{display:none !important}'; document.head.appendChild(s); return 0; })()`);
    const built = await app.js('window.__aionDx && window.__aionDx.build');
    log('built renderer ' + built);
    // 1. The built renderer: the fault as it was.
    log('opening the chat (built renderer)');
    await ask(app, `location.hash = '#/conversation/${CHAT}'; 0`);
    let a = null;
    for (let i = 0; i < 20 && !(a && a.rows); i++) { await sleep(1000); a = await look(app); log('look ' + JSON.stringify(a)); }
    for (let i = 0; i < 8; i++) { await sleep(1000); a = await look(app) || a; }
    log('built renderer, after 8 s: ' + JSON.stringify(a));
    if (built !== WANT && !FROM) {
      check('(the fault) with the built renderer the newest page does not fill its box and no older answer shows', a && a.recent > 0 && a.sh <= a.ch + 8 && a.old === 0, JSON.stringify(a));
    } else console.log('(the built renderer already has the fix: the fault is not shown)');

    // 2. The edited renderer.
    await app.overrideScript('aiondx-ui.js', UI);
    for (let i = 0; i < 60; i++) { await sleep(1000); if ((await app.js('window.__aionDx && window.__aionDx.build')) === WANT && (await app.js('!!window.__backendPort'))) break; }
    console.log('edited renderer', await app.js('window.__aionDx && window.__aionDx.build'));
    await app.js(`(() => { const s = document.createElement('style'); s.textContent = '.aiondx-welcome-backdrop,.aiondx-coach,.aiondx-whatsnew{display:none !important}'; document.head.appendChild(s); return 0; })()`);
    await app.js(`location.hash = '#/guid'; 0`);
    await sleep(1500);
    await app.js(`location.hash = '#/conversation/${CHAT}'; 0`);
    let b = null;
    for (let i = 0; i < 30; i++) { await sleep(1000); b = await look(app) || b; log('look ' + JSON.stringify(b)); if (b && (b.old > 0 || FROM) && b.sh > b.ch + 8) break; }
    console.log('edited renderer:', JSON.stringify(b));
    if (!FROM) check('older answers load by themselves into a list that was too short to scroll', b && b.old > 0, JSON.stringify(b));
    else check('older rows load by themselves', b && a && b.rows > a.rows, JSON.stringify([a, b]));
    check('and the list now fills its box, so scrolling up works as usual', b && b.sh > b.ch + 8, JSON.stringify(b));
    if (!FROM) check('the newest replies are still there, at the bottom', b && b.recent === 5, JSON.stringify(b));
    await sleep(4000);
    const c = await look(app);
    check('once it fills its box it stops (no more pages asked for by itself)', c && b && c.rows === b.rows, JSON.stringify([b, c]));
    const st = await app.js(`(() => { const s = [...document.querySelectorAll('[data-testid="message-list-scroller"]')].find((x) => x.clientHeight > 80); return s ? s.scrollHeight - s.clientHeight - s.scrollTop : null; })()`);
    check('the view stays at the newest message', st !== null && st < 40, String(st));
  } catch (e) {
    check('the test ran', false, e.stack || e.message);
  } finally {
    await app.close();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
