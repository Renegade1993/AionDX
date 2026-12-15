#!/usr/bin/env node
/**
 * test-live-swap.js - AionCore patch core-0006 in the real built app, on a hidden desktop and in a throwaway profile: a team is made through the app's own API, a
 * member and then the lead are swapped for another assistant, and the roster is read back. No agent is started (the team has no session until a message is sent), so
 * nothing is spent and no agent runs. The staged app must carry AionDX's AionCore (tools\build-release.ps1 -AionDxCore).
 * core-0030: messages written into the lead's conversation (straight into the profile's database) follow the lane to the other assistant, and swapping back
 * gives the lane its first conversation again, with every message, in time order.
 *   node tools\test-live-swap.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { launch, sleep } = require('./live-app');

// The profile's database, for core-0030: put messages in a conversation, and read a conversation's message ids in time order.
const DBTOOL = `
import json, sqlite3, sys, time
db, op, cid = sys.argv[1], sys.argv[2], sys.argv[3]
c = sqlite3.connect(db, timeout=60)
if op == "seed":
    tag = sys.argv[4]
    now = int(time.time() * 1000)
    cols = [r[1] for r in c.execute("pragma table_info(messages)")]
    for i in range(int(sys.argv[5])):
        r = {k: None for k in cols}
        r.update({"id": "%s-%d" % (tag, i), "conversation_id": cid, "msg_id": "%s-%d" % (tag, i), "type": "text", "content": json.dumps({"content": "%s %d" % (tag, i)}),
                  "position": "left", "status": "finish", "hidden": 0, "created_at": now + i})
        c.execute("insert into messages (%s) values (%s)" % (",".join(cols), ",".join("?" * len(cols))), [r[k] for k in cols])
    c.commit()
    print("seeded")
else:
    print(json.dumps([r[0] for r in c.execute("select id from messages where conversation_id=? order by created_at, id", (cid,))]))
`;
function dbTool(profile, args) {
  const file = path.join(os.tmpdir(), 'aiondx-swap-db.py');
  fs.writeFileSync(file, DBTOOL);
  const r = spawnSync('py', ['-I', file, path.join(profile, 'aionui', 'aiondx-backend.db')].concat(args), { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  return (r.stdout || '').trim() + ((r.stderr || '').trim() ? ' ' + r.stderr.trim() : '');
}
const idsIn = (profile, cid) => { try { return JSON.parse(dbTool(profile, ['ids', cid])); } catch (e) { return null; } };

let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + String(detail).slice(0, 500) + ']')); };

const WORK = path.join(os.tmpdir(), 'aiondx-swap-work');

(async () => {
  let app = null;
  try {
    fs.mkdirSync(WORK, { recursive: true });   // a team's folder has to exist
    app = await launch({ port: 9603, profile: path.join(os.tmpdir(), 'aiondx-swap-profile'), deadlineMs: 240000 });
    for (let i = 0; i < 60; i++) { if ((await app.js('!!window.__aionDx && !!window.__backendPort')) === true) break; await sleep(1000); }
    // The page's own fetch, with its session: [status, body].
    const call = (method, url, body) => app.js(`(async () => {
      const csrf = window.__coreCsrfToken || ((document.cookie.match(/(?:^|;\\s*)aiondx-csrf-token=([^;]+)/) || document.cookie.match(/(?:^|;\\s*)aionui-csrf-token=([^;]+)/) || [])[1] || '');
      const r = await fetch('http://127.0.0.1:' + window.__backendPort + ${JSON.stringify(url)}, { method: ${JSON.stringify(method)}, credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': decodeURIComponent(csrf) }, body: ${body === undefined ? 'undefined' : JSON.stringify(JSON.stringify(body))} });
      let j = null; try { j = await r.json(); } catch (e) { /* none */ }
      return [r.status, j]; })()`);
    const data = (r) => (r && r[1] && r[1].data !== undefined) ? r[1].data : (r && r[1]);

    // A fresh profile's first-run setup (aiondx.provisioned) reloads the page once, and a request made across that reload is cut off: on
    // December 14th, 2026 the team was provisioned and its answer never came back. Wait for the setup's record, then for the reload.
    let prov = null;
    for (let i = 0; i < 60; i++) {
      const st = await call('GET', '/api/settings/client');
      const d = st && st[1] ? (st[1].data !== undefined ? st[1].data : st[1]) : null;
      prov = d && d['aiondx.provisioned'];
      if (prov && Number(prov.v) >= 2) break;
      await sleep(1000);
    }
    await app.js('window.__swapMark = 1; 0');
    for (let i = 0; i < 20; i++) {
      const st = await app.js('[!!window.__swapMark, !!window.__aionDx && !!window.__backendPort, sessionStorage.getItem("aionui.dx.provision-reloaded")]');
      if (st && !st[0] && st[1]) break;          // reloaded and up again
      if (st && st[0] && st[2] && i >= 2) break; // this window already reloaded once, before the mark
      if (st && st[0] && i >= 8) break;          // no reload came
      await sleep(500);
    }
    check('the first-run setup has finished before anything is made', prov && Number(prov.v) >= 2, JSON.stringify(prov));

    // asked until the app has its session and its agents (2026-12-03: the first answer was an empty list in two release runs)
    let as = null, list = [];
    for (let i = 0; i < 40; i++) {
      as = await call('GET', '/api/assistants');
      list = (data(as) || []).filter((a) => a && a.id && a.enabled !== false && a.team_selectable !== false);   // AionCore refuses the rest for a team
      if (as && as[0] === 200 && list.length >= 2) break;
      await sleep(1000);
    }
    check('the app lists assistants to build a team from', as[0] === 200 && list.length >= 2, as[0] + ' ' + list.length);
    const ids = list.map((a) => a.id);
    // Prefer assistants of different kinds, so the swap changes the backend.
    const byBackend = {};
    list.forEach((a) => { const k = (a.agent && (a.agent.acp_backend || a.agent.type)) || '?'; if (!byBackend[k]) byBackend[k] = a; });
    // Claude to Codex and back is the swap a user reported losing a lane's history on (December 14th, 2026), so that pair comes first;
    // AionCore's own agent (aionrs) needs a model provider this fresh profile does not have, and a team led by it fails to start.
    const order = ['claude', 'codex'];
    const kinds = Object.keys(byBackend).sort((x, y) => ((order.indexOf(x) + 1) || 99) - ((order.indexOf(y) + 1) || 99));
    const a1 = byBackend[kinds[0]], a2 = byBackend[kinds[1]] || list[1];
    console.log('assistants:', list.map((a) => a.id + ':' + ((a.agent && (a.agent.acp_backend || a.agent.type)) || '?') + (a.team_selectable === undefined ? '' : ':team=' + a.team_selectable)).join(' '));
    console.log('using', a1.id, '(' + kinds[0] + ') and', a2.id, '(' + (kinds[1] || kinds[0]) + ')');

    const made = await call('POST', '/api/teams', { name: 'Swap test', workspace: WORK, agents: [
      { assistant_id: a1.id, name: 'Lead', role: 'lead', model: '' }, { assistant_id: a1.id, name: 'Worker', role: 'teammate', model: '' }] });
    const team = data(made);
    check('a team is created with a lead and a worker', made[0] >= 200 && made[0] < 300 && team && team.id && (team.assistants || team.agents || []).length === 2, made[0] + ' ' + String(JSON.stringify(made[1])).slice(0, 300));
    if (!team || !team.id) throw new Error('no team, nothing more to test');
    let lastTeam = null;
    const roster = async () => { const g = await call('GET', '/api/teams/' + team.id); lastTeam = g; const d = data(g) || {}; return d.assistants || d.agents || []; };
    let r0 = await roster();
    const worker = r0.find((m) => m.name === 'Worker'), lead = r0.find((m) => m.role === 'lead' || m.role === 'leader');
    check('the roster has both', worker && lead, JSON.stringify(lastTeam).slice(0, 500));
    if (!worker || !lead) throw new Error('no roster, nothing more to test');

    // 1. Swap the worker.
    const swapped = await call('POST', '/api/teams/' + team.id + '/agents/' + worker.slot_id + '/replace', { assistant_id: a2.id, name: 'Coder' });
    const sd = data(swapped);
    check('POST .../replace answers with the new member', swapped[0] === 200 && sd && sd.slot_id === worker.slot_id && sd.name === 'Coder' && sd.conversation_id && sd.conversation_id !== worker.conversation_id, swapped[0] + ' ' + JSON.stringify(swapped[1]).slice(0, 400));
    let r1 = await roster();
    const worker1 = r1.find((m) => m.slot_id === worker.slot_id);
    check('the slot keeps its id and role, with a new conversation and the new assistant, saved in the roster', worker1 && worker1.name === 'Coder' && worker1.role === worker.role && worker1.conversation_id !== worker.conversation_id &&
      (worker1.assistant_id === a2.id || worker1.assistant_id === undefined), JSON.stringify(worker1));
    check('the lead was not touched', (r1.find((m) => m.role === lead.role) || {}).conversation_id === lead.conversation_id);

    // 2. Swap the lead (a removal is refused, a replacement is not). Three messages in its conversation first (core-0030).
    check('(setup) three messages put in the lead\'s conversation', dbTool(app.profile, ['seed', lead.conversation_id, 'first', '3']) === 'seeded');
    const lswap = await call('POST', '/api/teams/' + team.id + '/agents/' + lead.slot_id + '/replace', { assistant_id: a2.id });
    let r2 = await roster();
    const lead2 = r2.find((m) => m.slot_id === lead.slot_id);
    check('the lead can be swapped: same slot and name, a new conversation', lswap[0] === 200 && lead2 && lead2.name === lead.name && lead2.conversation_id !== lead.conversation_id && (lead2.role === 'lead' || lead2.role === 'leader'), lswap[0] + ' ' + JSON.stringify(lead2));
    const moved = idsIn(app.profile, lead2.conversation_id), left = idsIn(app.profile, lead.conversation_id);
    check('core-0030: the lane\'s messages moved with it to the new agent\'s conversation', JSON.stringify(moved) === JSON.stringify(['first-0', 'first-1', 'first-2']) && left && left.length === 0, JSON.stringify([moved, left]));

    // 2b. The new agent works (two messages), then the lead goes back to the first assistant: its first conversation again, with all five.
    await sleep(20);
    check('(setup) two messages from the second agent', dbTool(app.profile, ['seed', lead2.conversation_id, 'second', '2']) === 'seeded');
    const back = await call('POST', '/api/teams/' + team.id + '/agents/' + lead.slot_id + '/replace', { assistant_id: a1.id });
    r2 = await roster();
    const lead3 = r2.find((m) => m.slot_id === lead.slot_id);
    check('core-0030: swapped back, the lead has its first conversation again', back[0] === 200 && lead3 && lead3.conversation_id === lead.conversation_id && (lead3.assistant_id === a1.id || lead3.assistant_id === undefined), back[0] + ' ' + JSON.stringify(lead3));
    const all = idsIn(app.profile, lead.conversation_id), gone = idsIn(app.profile, lead2.conversation_id);
    check('core-0030: and every message of both agents, in time order', JSON.stringify(all) === JSON.stringify(['first-0', 'first-1', 'first-2', 'second-0', 'second-1']) && gone && gone.length === 0, JSON.stringify([all, gone]));
    const showRead = await call('GET', '/api/conversations/' + lead.conversation_id + '/messages');
    check('core-0030: the app reads the lane\'s whole transcript', showRead[0] === 200 && JSON.stringify(showRead[1]).includes('second 1') && JSON.stringify(showRead[1]).includes('first 0'), showRead[0] + ' ' + JSON.stringify(showRead[1]).slice(0, 300));

    // 3. Refusals.
    const noAssistant = await call('POST', '/api/teams/' + team.id + '/agents/' + worker.slot_id + '/replace', { assistant_id: '' });
    check('an empty assistant id is refused', noAssistant[0] >= 400 && noAssistant[0] < 500, noAssistant[0]);
    const unknownSlot = await call('POST', '/api/teams/' + team.id + '/agents/not-a-slot/replace', { assistant_id: a2.id });
    check('an unknown slot is refused', unknownSlot[0] >= 400 && unknownSlot[0] < 500, unknownSlot[0] + ' ' + JSON.stringify(unknownSlot[1]).slice(0, 200));
    const unknownField = await call('POST', '/api/teams/' + team.id + '/agents/' + worker.slot_id + '/replace', { assistant_id: a2.id, role: 'lead' });
    check('a field the route does not take is refused', unknownField[0] >= 400 && unknownField[0] < 500, unknownField[0]);
    const unknownAssistant = await call('POST', '/api/teams/' + team.id + '/agents/' + worker.slot_id + '/replace', { assistant_id: 'bare:does-not-exist' });
    check('an assistant that does not exist is refused', unknownAssistant[0] >= 400, unknownAssistant[0] + ' ' + JSON.stringify(unknownAssistant[1]).slice(0, 200));
    const after = await roster();
    check('and the roster is unchanged by the refusals', JSON.stringify(after.map((m) => [m.slot_id, m.conversation_id])) === JSON.stringify(r2.map((m) => [m.slot_id, m.conversation_id])));
    await call('DELETE', '/api/teams/' + team.id);
  } catch (e) {
    check('the test ran', false, e && e.stack || e);
  } finally {
    if (app) await app.close();
    try { fs.rmSync(WORK, { recursive: true, force: true }); } catch (e) { /* leave it */ }
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
