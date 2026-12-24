/**
 * fed-live/update-back.js - an update from an earlier AionDX and the way back, on one throwaway profile U with chats, a team and a paired phone.
 *
 *   node tools\test-live-federation.js update --old DIR --stage DIR [--phone DIR]
 *
 * --old is the earlier version's app folder, --stage the new one's, --phone the folder with the test phone (pair.js; default ..\qa-k1-bridge).
 * 1 the old version makes the data; 2 the new one opens it; 3 there U pairs with B, and a message from B waits because U's team runs without
 * asking; U unpairs, as the release notes say; 4 back to the old version, whose lead must not get that message; 5 the new one again;
 * 6 the same without unpairing, to see whether the notes' warning is needed (reported, never a FAIL by itself).
 */
'use strict';
const fs = require('fs');
const net = require('net');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const admin = require('./admin.js');

const BYPASS = 'bypassPermissions', enc = encodeURIComponent;
const freePort = () => new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });

module.exports = async function updateBack({ rec: rec0, sleep, waitFor, ADMIN, okStatus, peerList, startError, open, close, pairOther, setupTeam, asAgent, listeners, fedPort, OLD, NEW, phoneDir, keepProfiles }) {
  let failed = false;
  const rec = (id, name, ok, d) => { if (!ok && !failed) { failed = true; keepProfiles(); } rec0(id, name, !!ok, d); };
  const pair = require(path.join(phoneDir, 'pair.js'));
  const t0 = Date.now(), say = (s) => console.log('\n--- ' + Math.round((Date.now() - t0) / 1000) + ' s: ' + s);

  // ---- what is in U's database, by id, with the text of each row
  const dbs = (dir, out = []) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) { if (!/^(node_modules|runtime|Cache|Code Cache)$/.test(e.name)) dbs(p, out); } else if (/^(aiondx|aionui)-backend\.db$/.test(e.name)) out.push(p); } return out; };
  const look = (x) => {
    const files = dbs(x.folders.base), db = new DatabaseSync(files[0], { readOnly: true });
    try {
      const all = (sql) => db.prepare(sql).all(), map = (sql) => new Map(all(sql).map((r) => [r.id, r.v]));
      return { files: files.length, chats: map('SELECT id, name AS v FROM conversations'), messages: map('SELECT id, content AS v FROM messages'), teams: map("SELECT id, name || ' ' || json_array_length(agents) || ' members' AS v FROM teams"),
        tasks: map("SELECT id, subject || ' ' || status AS v FROM team_tasks"), mailbox: map('SELECT id, content AS v FROM mailbox'),
        modes: new Map(all('SELECT conversation_id AS id, session_config AS c FROM acp_session').map((r) => [r.id, (JSON.parse(r.c || '{}').runtime || {}).current_mode_id || null]).concat(all('SELECT id, session_mode AS v FROM teams').map((r) => [r.id, r.v]))) };
    } finally { db.close(); }
  };
  const KINDS = ['chats', 'messages', 'teams', 'tasks', 'mailbox', 'modes'];
  const counts = (s) => KINDS.map((k) => k + ' ' + s[k].size).join(', ');
  /** Everything that was there is there, unchanged, and nothing new but messages the start itself may add. */
  const same = (id, name, before, after) => {
    const bad = [];
    for (const k of KINDS) {
      for (const [i, v] of before[k]) if (!after[k].has(i)) bad.push(k + ' ' + i + ' is gone'); else if (after[k].get(i) !== v) bad.push(k + ' ' + i + ' was ' + String(v).slice(0, 60) + ', is ' + String(after[k].get(i)).slice(0, 60));
      if (k !== 'messages' && k !== 'mailbox') for (const i of after[k].keys()) if (!before[k].has(i)) bad.push(k + ' ' + i + ' is new');
    }
    rec(id, name, !bad.length && after.files === 1, 'before: ' + counts(before) + ' | after: ' + counts(after) + (after.files === 1 ? '' : ' | ' + after.files + ' databases') + (bad.length ? ' | ' + bad.slice(0, 5).join('; ') : ''));
  };
  /** Waits until no agent is in a turn and the database rests. */
  const settle = async (x) => { let last = '', n = 0; await waitFor(() => { const s = look(x), c = counts(s); n = c === last ? n + 1 : 0; last = c; return n >= 4; }, 30000, 700); return look(x); };
  const logOf = (x, conv) => { const f = path.join(x.folders.tokens, conv + '.log'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''; };
  const prompts = (x, since) => fs.readdirSync(x.folders.tokens).filter((n) => n.endsWith('.log')).flatMap((n) => fs.readFileSync(path.join(x.folders.tokens, n), 'utf8').split('\n')).filter((l) => l.includes(' PROMPT_RAW ') && Date.parse(l.slice(0, 24)) >= since);

  let U, d = {}, B = null, tB = null;
  /** The user writes to the solo chat, the lead and the member: each agent gets it and ends its turn, the window shows both. */
  const works = async (id, name) => {
    const got = [];
    const ses = await U.S('POST', '/api/teams/' + d.team + '/session', {});
    for (const [who, conv, url] of [['chat', d.solo, '/api/conversations/' + d.solo + '/messages'], ['lead', d.lead.conv, '/api/teams/' + d.team + '/agents/' + d.lead.slot + '/messages'], ['member', d.mate.conv, '/api/teams/' + d.team + '/agents/' + d.mate.slot + '/messages']]) {
      const text = 'qa ' + id + ' ' + who + ' ' + Date.now(), r = await U.S('POST', url, { content: text });
      const ok = okStatus(r) && await waitFor(() => { const l = logOf(U, conv), i = l.lastIndexOf(text); return i >= 0 && l.indexOf('TURN_END', i) >= 0; }, 60000, 500);
      got.push([who, !!ok, r.status + (okStatus(r) ? '' : ' ' + r.text.slice(0, 120))]);
    }
    // the page's text nodes, not innerText: the team stands in a group of the sidebar that starts folded
    const shown = await waitFor(() => U.app.js(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), seen = { solo: false, team: false };
      while (w.nextNode()) { const n = w.currentNode; if (/^(SCRIPT|STYLE)$/.test(n.parentElement.tagName)) continue; if (n.data.includes('Update solo')) seen.solo = true; if (n.data.includes('Fed U')) seen.team = true; }
      return seen.solo && seen.team; })()`), 15000);
    rec(id, name, okStatus(ses) && got.every((g) => g[1]) && shown === true, JSON.stringify(got) + ' chat and team in the window=' + !!shown);
  };
  const phone = async (id, name) => {
    const hello = await waitFor(async () => { try { const r = await fetch('http://127.0.0.1:' + d.bport + '/api/mobile/v1/hello', { signal: AbortSignal.timeout(3000) }); return r.status === 200 && (await r.text()); } catch (e) { return null; } }, 20000);
    let c = {}, h = {}, err = '';
    try { c = await pair.reconnect({ bport: d.bport, Sc: d.ph.Sc, ShPub: d.ph.ShPub, hostId: d.ph.hostId, deviceId: d.ph.deviceId, ck: d.ph.getKey() }); if (c.session) h = await c.rpc('GET', '/v1/host'); } catch (e) { err = e.message; }
    const dv = await U.S('GET', '/api/mobile/admin/devices');
    rec(id, name, !!hello && !!c.session && h.status === 200 && h.body.hostId === d.ph.hostId && Array.isArray(dv.data) && dv.data.length === 1, 'hello ' + !!hello + ' session ' + !!c.session + ' host ' + h.status + ' devices ' + (dv.data && dv.data.length) + ' ' + err);
  };
  const version = (x) => x.app.js('String((window.__aionDx && (window.__aionDx.version || window.__aionDx.build)) || document.title)');
  const start = async (stage, what) => { const s = Date.now(); U = await open('U', true, stage); console.log(what + ': window ' + U.times.page + ' ms, core session ' + U.times.ready + ' ms, ' + await version(U)); return s; };

  // ---------------------------------------------------------------- 1
  say('1. the old version makes the data');
  U = await open('U', false, OLD);
  console.log('old: ' + await version(U));
  const team = await setupTeam(U, 'U');
  d.team = team.teamId; d.lead = { conv: team.conv, slot: team.slot };
  const am = await U.S('POST', '/api/teams/' + d.team + '/agents', { assistant_id: 'qa-fed-fake', name: 'Member U', role: 'teammate', model: '' });
  const mem = ((await U.S('GET', '/api/teams/' + d.team)).data.assistants || []).find((a) => a.name === 'Member U');
  if (!mem) throw new Error('no team member: ' + am.status + ' ' + am.text.slice(0, 200));
  d.mate = { conv: mem.conversation_id, slot: mem.slot_id };
  const so = await U.S('POST', '/api/conversations', { name: 'Update solo', assistant: { id: 'qa-fed-fake', locale: 'en-US' }, extra: { workspace: U.folders.work, custom_workspace: true } });
  if (!okStatus(so)) throw new Error('no solo chat: ' + so.status + ' ' + so.text.slice(0, 300));
  d.solo = so.data.id;
  await works('U1-1', 'old version: chat, lead and member answer');
  const tk = [];
  for (const s of ['first', 'second']) tk.push(await asAgent(U, team.tok, 'POST', '/api/runtime/team-tools/call', { tool: 'team_task_create', arguments: { subject: 'qa update ' + s } }));
  const m1 = await U.S('PUT', '/api/conversations/' + d.solo + '/config-options/mode', { value: BYPASS }), m2 = await U.S('POST', '/api/teams/' + d.team + '/session-mode', { mode: BYPASS });
  await waitFor(() => look(U).modes.get(d.solo) === BYPASS, 12000);
  d.bport = await freePort();
  const mb = await U.S('PUT', '/api/mobile/admin/settings', { enabled: true, port: d.bport });
  let hello = null; await waitFor(async () => { try { const r = await fetch('http://127.0.0.1:' + d.bport + '/api/mobile/v1/hello'); hello = { status: r.status, text: await r.text() }; return true; } catch (e) { return false; } }, 20000);
  const quietRec = (i, n, ok, x) => { if (!ok) rec(i, 'the test phone: ' + n, false, x); };
  d.ph = await pair({ S: U.S, bport: d.bport, rec: quietRec, sleep, hello });
  let snap = await settle(U);
  rec('U1-2', 'old version: a chat, a team of two, messages, two tasks, changed modes and a paired phone are stored', snap.chats.size >= 3 && snap.teams.size === 1 && snap.tasks.size === 2 && snap.messages.size >= 6 && snap.modes.get(d.solo) === BYPASS && snap.modes.get(d.team) === BYPASS && !!d.ph,
    counts(snap) + ' | tasks ' + tk.map((r) => r.status) + ' modes ' + m1.status + '/' + m2.status + ' ' + snap.modes.get(d.solo) + '/' + snap.modes.get(d.team) + ' phone ' + mb.status + ' ' + !!d.ph);
  if (!d.ph) return;
  await close(U);

  // ---------------------------------------------------------------- 2
  say('2. the update');
  await start(NEW, 'new version');
  same('U2-1', 'after the update everything is there, unchanged', snap, look(U));
  const st = await U.S('GET', ADMIN + '/status');
  rec('U2-2', 'working with other PCs is off, and nothing listens on its port', okStatus(st) && st.data.enabled === false && listeners(fedPort).length === 0, st.status + ' enabled=' + (st.data && st.data.enabled) + ' listeners ' + JSON.stringify(listeners(fedPort)) + ' ' + (startError(U) || ''));
  await works('U2-3', 'after the update: chat, lead and member answer');
  await phone('U2-4', 'after the update the phone connects without pairing again');

  // ---------------------------------------------------------------- 3
  const waiting = async (id) => {      // pairs U and B, and leaves a message from B waiting in U's team
    const on = await U.S('PUT', ADMIN + '/settings', { enabled: true, label: 'QA-U' }); if (okStatus(on)) U.status = on.data;
    if (!B) { B = await open('B', false, NEW); tB = await setupTeam(B, 'B'); }
    const paired = okStatus(on) && await pairOther(U, B);
    if (!paired) { rec(id, 'U pairs with B', false, 'enable ' + on.status); return null; }
    for (const x of [U, B]) { const r = await x.S('GET', ADMIN + '/status'); if (okStatus(r)) x.status = r.data; }   // a copy gets its person id with its first pairing
    const gU = await admin.putGrants(U, ADMIN, B.status.instance.personId, [{ capability: 'msg.in', scope: [d.team], askFirst: false }], true);
    const gB = await admin.putGrants(B, ADMIN, U.status.instance.personId, [{ capability: 'msg.out', scope: [tB.teamId], askFirst: false }], true);
    const text = 'qa from the other PC ' + id + ' ' + Date.now(), to = 'fed:' + U.status.instance.personId + '/' + U.status.instance.id + '/team/' + d.team;
    let s = null; await waitFor(async () => { s = await asAgent(B, tB.tok, 'POST', '/api/federation/v1/send', { to, text }); return okStatus(s); }, 40000, 2000);
    const row = await waitFor(async () => { const r = await U.S('GET', ADMIN + '/inbound?team=' + enc(d.team)); return (Array.isArray(r.data) ? r.data : (r.data && r.data.items) || []).find((m) => m.msgId === (s.data && s.data.msgId) && m.waiting) || null; }, 30000, 1000);
    await sleep(6000);
    const stored = [...look(U).mailbox.values()].some((v) => String(v).includes(text)), woke = prompts(U, 0).some((l) => l.includes(text));
    rec(id, 'a message from B is stored in U\'s team and waits, because the team runs without asking', okStatus(gU) && okStatus(gB) && okStatus(s) && !!row && row.waiting === 'bypass' && stored && !woke, 'grants ' + gU.status + '/' + gB.status + ' send ' + s.status + ' ' + s.text.slice(0, 100) + ' waiting=' + (row && row.waiting) + ' stored=' + stored + ' reached the lead=' + woke);
    return row && stored && !woke ? text : null;
  };
  const reached = async (text, since) => {      // the old version's lead: two turns of the user's, then its own look into the mailbox
    for (const n of [1, 2]) { const t = 'qa next turn ' + n + ' ' + Date.now(); await U.S('POST', '/api/teams/' + d.team + '/agents/' + d.lead.slot + '/messages', { content: t }); await waitFor(() => { const l = logOf(U, d.lead.conv), i = l.lastIndexOf(t); return i >= 0 && l.indexOf('TURN_END', i) >= 0; }, 60000, 500); }
    const inTurn = prompts(U, since).some((l) => l.includes(text));
    const tok = JSON.parse(fs.readFileSync(path.join(U.folders.tokens, d.lead.conv + '.json'), 'utf8'));
    const rd = await asAgent(U, tok, 'POST', '/api/runtime/team-tools/call', { tool: 'team_read_messages', arguments: {} });
    return { inTurn, byTool: rd.text.includes(text), tool: rd.status };
  };
  say('3. federation on, a message from B waits, then unpaired as the release notes say');
  const text = await waiting('U3-1');
  if (!text) return;
  const del = await U.S('DELETE', ADMIN + '/peers/' + enc(B.status.instance.id) + '?personId=' + enc(B.status.instance.personId));
  await sleep(60000);
  const left = await peerList(U);
  rec('U3-2', 'U unpairs and stays open for a minute: B is gone from its list', okStatus(del) && !!left && left.length === 0, del.status + ' left ' + (left && left.length));
  snap = await settle(U);
  await close(U);

  // ---------------------------------------------------------------- 4
  say('4. back to the old version');
  let since = await start(OLD, 'old version again');
  same('U4-1', 'back on the old version everything is there, unchanged', snap, look(U));
  await works('U4-2', 'back on the old version: chat, lead and member answer');
  const r1 = await reached(text, since);
  rec('U4-3', 'the lead never gets the withdrawn message, neither in a turn nor when it reads its mailbox', !r1.inTurn && !r1.byTool && r1.tool === 200, JSON.stringify(r1));
  await phone('U4-4', 'back on the old version the phone still connects');
  snap = await settle(U);
  await close(U);

  // ---------------------------------------------------------------- 5
  say('5. the update again');
  await start(NEW, 'new version again');
  same('U5-1', 'updated again, everything is there, unchanged', snap, look(U));
  await works('U5-2', 'updated again: chat, lead and member answer');
  await phone('U5-3', 'updated again, the phone still connects');
  const seen = prompts(U, since).some((l) => l.includes(text));
  rec('U5-4', 'the withdrawn message hasn\'t come back', !seen, 'reached=' + seen);

  // ---------------------------------------------------------------- 6
  say('6. the same without unpairing');
  const text2 = await waiting('U6-1');
  if (!text2) return;
  snap = await settle(U);
  await close(U);
  since = await start(OLD, 'old version, still paired');
  same('U6-2', 'back without unpairing, everything is there, unchanged', snap, look(U));
  const r2 = await reached(text2, since);
  console.log('NOTE    U6-3   without unpairing, the old version ' + (r2.inTurn || r2.byTool ? 'GIVES the waiting message to the lead: the warning in the release notes is needed' : 'does not give the waiting message to the lead') + '   [' + JSON.stringify(r2) + ']');
  console.log('took ' + Math.round((Date.now() - t0) / 1000) + ' s');
};
