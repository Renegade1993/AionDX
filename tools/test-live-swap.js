#!/usr/bin/env node
/**
 * test-live-swap.js - AionCore patch core-0006 in the real built app, on a hidden desktop and in a throwaway profile: a team is made through the app's own API, a
 * member and then the lead are swapped for another assistant, and the roster is read back. No agent is started (the team has no session until a message is sent), so
 * nothing is spent and no agent runs. The staged app must carry AionDX's AionCore (tools\build-release.ps1 -AionDxCore).
 * core-0030: messages written into the lead's conversation (straight into the profile's database) follow the lane to the other assistant, and swapping back
 * gives the lane its first conversation again, with every message, in time order.
 * core-0031: each swap marks a lane handover on the incoming conversation and a line in the lane, the search route finds the lane's words, and the first
 * message to the lead after a swap delivers the handover (an agent coming back gets only what was said while it was away). That message starts the lead's agent
 * for one turn on this PC's own sign-in; the session is stopped as soon as the handover is marked delivered. With --agent-turn the test waits for the agent's
 * reply instead and checks that it names a code word that only the handed-over history contains.
 * With --agent-turn=search the handover's budget is 0, so the agent has to search the lane for the word.
 *   node tools\test-live-swap.js [--agent-turn | --agent-turn=search]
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
elif op == "extra":
    r = c.execute("select extra from conversations where id=?", (cid,)).fetchone()
    print(r[0] if r else "null")
elif op == "notices":
    out = []
    for (content,) in c.execute("select content from messages where conversation_id=? and type='tips' order by created_at, id", (cid,)):
        try:
            j = json.loads(content)
        except Exception:
            continue
        if j.get("code") == "AIONDX_LANE_HANDOVER":
            out.append(j.get("content"))
    print(json.dumps(out))
elif op == "replies":
    since, skip = int(sys.argv[4]), sys.argv[5]
    print(json.dumps([r[1] for r in c.execute("select id, content from messages where conversation_id=? and type='text' and position='left' and created_at>? order by created_at, id", (cid, since))
                      if not r[0].startswith(skip)]))
else:
    print(json.dumps([r[0] for r in c.execute("select id from messages where conversation_id=? and type='text' order by created_at, id", (cid,))]))
`;
function dbTool(profile, args) {
  const file = path.join(os.tmpdir(), 'aiondx-swap-db.py');
  fs.writeFileSync(file, DBTOOL);
  const r = spawnSync('py', ['-I', file, path.join(profile, 'aionui', 'aiondx-backend.db')].concat(args), { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  return (r.stdout || '').trim() + ((r.stderr || '').trim() ? ' ' + r.stderr.trim() : '');
}
const idsIn = (profile, cid) => { try { return JSON.parse(dbTool(profile, ['ids', cid])); } catch (e) { return null; } };
const jsonOf = (profile, args) => { try { return JSON.parse(dbTool(profile, args)); } catch (e) { return null; } };
const handoverOf = (profile, cid) => ((jsonOf(profile, ['extra', cid]) || {}).aiondx_lane_handover) || null;
const leftAtOf = (profile, cid) => ((jsonOf(profile, ['extra', cid]) || {}).aiondx_lane_left_at) || null;
// --agent-turn: the agent that comes back is asked for a code word that only the handed-over history contains. --agent-turn=search: the handover's
// budget is set to 0 first, so it carries only how to search, and the agent has to search the lane to find the word.
const AGENT_ARG = process.argv.find((a) => a === '--agent-turn' || a.startsWith('--agent-turn='));
const AGENT_TURN = !!AGENT_ARG, AGENT_SEARCH = AGENT_ARG === '--agent-turn=search';

let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + String(detail).slice(0, 500) + ']')); };

const WORK = path.join(os.tmpdir(), 'aiondx-swap-work');

(async () => {
  let app = null;
  try {
    fs.mkdirSync(WORK, { recursive: true });   // a team's folder has to exist
    app = await launch({ port: 9603, profile: path.join(os.tmpdir(), 'aiondx-swap-profile'), deadlineMs: AGENT_TURN ? 720000 : 300000 });   // an agent turn needs minutes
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

    // 1b. core-0034: with the team's session running, swapping a teammate's lane does not stop the session. The log is the profile's own AionCore log.
    const coreLog = () => {
      let text = '';
      const walk = (d, depth) => { if (depth > 6) return; let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
        for (const e of ents) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f, depth + 1); else if (/\.aioncore\.log$/.test(e.name)) { try { text += fs.readFileSync(f, 'utf8'); } catch (e2) { /* in use */ } } } };
      walk(app.profile, 0);
      return text;
    };
    const count = (text, needle) => text.split(needle).length - 1;
    // A message to the lead starts the team's session (POST .../session alone starts nothing); the lead's agent runs for one turn.
    const startsBefore = count(coreLog(), 'TeamSession started');
    const kick = await call('POST', '/api/teams/' + team.id + '/messages', { content: 'Live swap test. No reply is needed.' });
    let sessionUp = false;
    for (let i = 0; i < 90 && kick[0] === 200; i++) { if (count(coreLog(), 'TeamSession started') > startsBefore) { sessionUp = true; break; } await sleep(1000); }
    check('core-0034: a message to the lead starts the team session', kick[0] === 200 && sessionUp, kick[0] + ' ' + JSON.stringify(kick[1]).slice(0, 200));
    await sleep(1500);
    const stopsBefore = count(coreLog(), 'TeamSession stopping');
    const swap2 = await call('POST', '/api/teams/' + team.id + '/agents/' + worker.slot_id + '/replace', { assistant_id: a1.id, name: 'Worker again' });
    const sd2 = data(swap2);
    check('core-0034: a teammate swapped in a running team is answered with the new member', swap2[0] === 200 && sd2 && sd2.name === 'Worker again' && sd2.conversation_id, swap2[0] + ' ' + JSON.stringify(swap2[1]).slice(0, 300));
    await sleep(2500);
    const logAfter = coreLog();
    check('core-0034: the swap did not stop the team session', count(logAfter, 'TeamSession stopping') === stopsBefore, 'stops before ' + stopsBefore + ', after ' + count(logAfter, 'TeamSession stopping'));
    const lastReplaced = logAfter.split('\n').filter((l) => /team agent replaced/.test(l)).pop() || '';
    check('core-0034: the log says the swap was live', /"live":true|live=true/.test(lastReplaced) && lastReplaced.indexOf(swap2[1] && sd2 ? sd2.slot_id : '#') >= 0, lastReplaced.slice(0, 400));
    const r1b = await roster();
    check('core-0034: the lead kept its conversation through the live swap', (r1b.find((m) => m.role === lead.role) || {}).conversation_id === lead.conversation_id);
    await call('DELETE', '/api/teams/' + team.id + '/session');   // the old behavior from here on: no session until the handover section's message
    await sleep(1500);

    // 2. Swap the lead (a removal is refused, a replacement is not). Three messages in its conversation first (core-0030).
    check('(setup) three messages put in the lead\'s conversation', dbTool(app.profile, ['seed', lead.conversation_id, 'first', '3']) === 'seeded');
    const lswap = await call('POST', '/api/teams/' + team.id + '/agents/' + lead.slot_id + '/replace', { assistant_id: a2.id });
    let r2 = await roster();
    const lead2 = r2.find((m) => m.slot_id === lead.slot_id);
    check('the lead can be swapped: same slot and name, a new conversation', lswap[0] === 200 && lead2 && lead2.name === lead.name && lead2.conversation_id !== lead.conversation_id && (lead2.role === 'lead' || lead2.role === 'leader'), lswap[0] + ' ' + JSON.stringify(lead2));
    // the 1b section's message to the lead put a few messages of its own in that conversation: the seeded ones are what this checks
    const seededOnly = (ids) => ids && ids.filter((id) => /^(first|second)-\d+$/.test(id));
    const moved = seededOnly(idsIn(app.profile, lead2.conversation_id)), left = idsIn(app.profile, lead.conversation_id);
    check('core-0030: the lane\'s messages moved with it to the new agent\'s conversation', JSON.stringify(moved) === JSON.stringify(['first-0', 'first-1', 'first-2']) && left && left.length === 0, JSON.stringify([moved, left]));
    const ho1 = handoverOf(app.profile, lead2.conversation_id), left1 = leftAtOf(app.profile, lead.conversation_id);
    check('core-0031: the incoming agent\'s conversation has a lane handover waiting, from one agent to the other, with nothing to start from', ho1 && ho1.pending === true && !ho1.since &&
      typeof ho1.from === 'string' && typeof ho1.to === 'string' && ho1.from !== '' && ho1.to !== '', JSON.stringify(ho1));
    check('core-0031: the outgoing conversation records when its agent left the lane', typeof left1 === 'number' && left1 > 0, JSON.stringify(left1));
    const n1 = jsonOf(app.profile, ['notices', lead2.conversation_id]);
    check('core-0031: a line in the lane says who took it over', n1 && n1.length === 1 && /took over this lane from/.test(n1[0]), JSON.stringify(n1));
    const found = await call('GET', '/api/conversations/' + lead2.conversation_id + '/messages/search?q=first%202');
    const fd = data(found) || {};
    check('core-0031: the lane\'s history can be searched', found[0] === 200 && Array.isArray(fd.items) && fd.items.length >= 1 && JSON.stringify(fd.items).includes('first 2') && Array.isArray(fd.words),
      found[0] + ' ' + JSON.stringify(found[1]).slice(0, 300));
    const noWords = await call('GET', '/api/conversations/' + lead2.conversation_id + '/messages/search?q=%20%20');
    check('core-0031: a search with no words is refused', noWords[0] === 400, noWords[0] + ' ' + JSON.stringify(noWords[1]).slice(0, 200));
    const notMine = await call('GET', '/api/conversations/not-a-conversation/messages/search?q=first');
    check('core-0031: a search of a conversation that does not exist is refused', notMine[0] >= 400 && notMine[0] < 500, notMine[0]);

    // 2b. The new agent works (two messages), then the lead goes back to the first assistant: its first conversation again, with all five.
    await sleep(20);
    check('(setup) two messages from the second agent', dbTool(app.profile, ['seed', lead2.conversation_id, 'second', '2']) === 'seeded');
    const back = await call('POST', '/api/teams/' + team.id + '/agents/' + lead.slot_id + '/replace', { assistant_id: a1.id });
    r2 = await roster();
    const lead3 = r2.find((m) => m.slot_id === lead.slot_id);
    check('core-0030: swapped back, the lead has its first conversation again', back[0] === 200 && lead3 && lead3.conversation_id === lead.conversation_id && (lead3.assistant_id === a1.id || lead3.assistant_id === undefined), back[0] + ' ' + JSON.stringify(lead3));
    const all = seededOnly(idsIn(app.profile, lead.conversation_id)), gone = idsIn(app.profile, lead2.conversation_id);
    check('core-0030: and every message of both agents, in time order', JSON.stringify(all) === JSON.stringify(['first-0', 'first-1', 'first-2', 'second-0', 'second-1']) && gone && gone.length === 0, JSON.stringify([all, gone]));
    const ho2 = handoverOf(app.profile, lead.conversation_id);
    check('core-0031: swapped back, the first agent has a handover of what was said since it left', ho2 && ho2.pending === true && ho2.since === left1, JSON.stringify([ho2, left1]));
    const n2 = jsonOf(app.profile, ['notices', lead.conversation_id]);
    check('core-0031: the lane keeps a line for each change of hands', n2 && n2.length === 2, JSON.stringify(n2));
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

    // 4. The handover reaches the agent. A code word is said in the lane while the first agent has it, the second comes back, and the lead gets a message.
    const CODE = 'heron7731';
    check('(setup) a code word said in the lane', dbTool(app.profile, ['seed', lead.conversation_id, CODE, '1']) === 'seeded');
    if (AGENT_SEARCH) {
      const put = await call('PUT', '/api/settings/client', { 'aiondx.options': { values: { 'lanes.handover': 0 }, at: Date.now(), by: 'test' } });
      check('(setup) the handover budget set to 0, so the agent has to search', put[0] === 200, put[0] + ' ' + JSON.stringify(put[1]).slice(0, 200));
    }
    const again = await call('POST', '/api/teams/' + team.id + '/agents/' + lead.slot_id + '/replace', { assistant_id: a2.id });
    const lead4 = (await roster()).find((m) => m.slot_id === lead.slot_id);
    const ho3 = handoverOf(app.profile, lead2.conversation_id), left2 = leftAtOf(app.profile, lead2.conversation_id);
    check('core-0031: the second agent comes back to its own conversation with a handover since it left', again[0] === 200 && lead4 && lead4.conversation_id === lead2.conversation_id &&
      ho3 && ho3.pending === true && ho3.since === left2 && !!left2, JSON.stringify([again[0], lead4 && lead4.conversation_id, ho3, left2]));
    const sentAt = Date.now();
    const ask = AGENT_SEARCH ? 'Somewhere in this lane\'s earlier history is a code word: a lowercase word followed by four digits. Find it the way the lane handover tells you to, and reply with only that word.'
      : AGENT_TURN ? 'Reply with only the code word that appears in the lane history you were handed (a lowercase word followed by four digits), and nothing else.'
      : 'Lane handover test. No reply is needed.';
    const sent = await call('POST', '/api/teams/' + team.id + '/messages', { content: ask });
    check('a message to the lead is taken', sent[0] === 200, sent[0] + ' ' + JSON.stringify(sent[1]).slice(0, 200));
    let ho4 = null;
    for (let i = 0; i < 120; i++) { ho4 = handoverOf(app.profile, lead2.conversation_id); if (ho4 && ho4.pending === false) break; await sleep(1000); }
    check('core-0031: the lead\'s next wake takes the handover and marks it delivered', ho4 && ho4.pending === false && !!ho4.delivered_at, JSON.stringify(ho4));
    if (AGENT_TURN) {
      let replies = [];
      for (let i = 0; i < 240; i++) {
        replies = jsonOf(app.profile, ['replies', lead2.conversation_id, String(sentAt), CODE + '-']) || [];
        if (replies.some((c) => c.toLowerCase().includes(CODE))) break;
        await sleep(1000);
      }
      check(AGENT_SEARCH ? 'core-0031: handed only how to search, the agent searched the lane and found the code word' : 'core-0031: the agent that came back names the code word from the history it was handed', replies.some((c) => c.toLowerCase().includes(CODE)), JSON.stringify(replies).slice(0, 400));
    }
    // The line on the real page, light and dark (pictures in .tmp\live-swap-shots, read before calling it done).
    await app.js('location.hash = "#/team/' + team.id + '"; 0');
    await app.js(`(() => { const st = document.createElement('style'); st.textContent = '.aiondx-welcome-backdrop,.aiondx-coach,.aiondx-whatsnew{display:none !important}'; document.head.appendChild(st); return 0; })()`);
    const findNotice = () => app.js(`(() => {
      const tab = [...document.querySelectorAll('[data-team-tab-role]')].find((el) => /lead/i.test(el.getAttribute('data-team-tab-role') || ''));
      const hit = [...document.querySelectorAll('div')].filter((el) => !el.children.length && /took over this lane from/.test(el.textContent || ''));
      const el = hit.find((e) => e.getBoundingClientRect().height > 0);
      if (!el) { if (tab && !window.__swapTabClicked) { tab.click(); window.__swapTabClicked = 1; } return null; }
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return { text: el.textContent, h: Math.round(r.height), w: Math.round(r.width), color: getComputedStyle(el).color, theme: document.documentElement.getAttribute('data-theme') };
    })()`);
    let seen = null;
    for (let i = 0; i < 40 && !seen; i++) { seen = await findNotice(); if (!seen) await sleep(500); }
    check('core-0031: the line shows in the lead\'s lane on the page', !!seen && seen.h > 0 && /took over this lane from/.test(seen.text), JSON.stringify(seen));
    const shotDir = path.join(__dirname, '..', '.tmp', 'live-swap-shots');
    fs.mkdirSync(shotDir, { recursive: true });
    for (let k = 0; k < 2 && seen; k++) {
      await sleep(600);
      const mode = await app.js(`document.documentElement.getAttribute('data-theme') || 'unknown'`);
      const pic = await app.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(shotDir, 'lane-notice-' + mode + '.png'), Buffer.from(pic.result.data, 'base64'));
      console.log('picture:', path.join(shotDir, 'lane-notice-' + mode + '.png'), JSON.stringify(seen));
      if (k === 0) {
        const other = mode === 'dark' ? 'light' : 'dark';   // the page's own theme attributes, as the click suite's pictures switch them
        await app.js(`(() => { document.documentElement.setAttribute('data-theme', '${other}'); document.body.setAttribute('arco-theme', '${other}'); return 0; })()`);
        await sleep(400);
        seen = await findNotice();
      }
    }
    await call('DELETE', '/api/teams/' + team.id + '/session');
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
