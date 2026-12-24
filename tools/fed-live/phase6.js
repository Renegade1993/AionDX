/**
 * fed-live/phase6.js - P6 of tools\test-live-federation.js: a member of A's team that runs on B (core-0043), after ADMIN-API-ADDENDUM-1.
 *
 * The hosted agent is the fake one, so there is no model turn. It isn't told its chat, so it is found by what it was sent (`runWith`). Its record
 * names its variables; nothing here prints a value of one. Both PCs belong to different people: what goes from one to the other may wait for a
 * card on the sender's side, which `deliver` answers like the owner would.
 *
 * A's team tA gets two seats: the first is removed on A, the second is ended on B. A third is in a team of its own that A deletes.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const admin = require('./admin.js');

const enc = encodeURIComponent, code = admin.code;
const FAKE = 'qa-fed-fake', AGY = 'qa-fed-agy';
/** Antigravity's row in the core's own agent list (migration 034). Its modes are known without a run, and it can confirm none of them. */
const AGY_AGENT = 'a9f3c21e';
const HELPER = /^AION(UI|DX)_(USER_ID|CONVERSATION_ID|HELPER_BIN|BASE_URL|RUNTIME_TOKEN)$/;
const MEMBER = /^AION(UI|DX)_MEMBER_TOOLS_(URL|TOKEN|BIN)$/;
/** Whatever the core's renaming made of the prefix. */
const SECRETS = /(BOOTSTRAP_SECRET|JWT_SECRET|ENCRYPTION_SECRET)$/i;

const STEPS = [
  ['P6-1', 'A asks B to host a member of A\'s team; A shows it as requested, B lists the seat request'],
  ['P6-10', 'an assistant whose agent can\'t confirm any mode is not offered but listed as unavailable, with its reason'],
  ['P6-11', 'accepting such a mode is refused with MODE_NOT_CONFIRMED, with an old revision STALE_REQUEST; the request stays'],
  ['P6-1b', 'B\'s accept is refused without the yes to a mode that doesn\'t ask (CONFIRM_REQUIRED), with an old revision (STALE_REQUEST) or an unknown mode (bad_mode); the request stays'],
  ['P6-2', 'B accepts: the member is live on A, in A\'s team, and B lists it as hosted'],
  ['P6-3', 'A\'s lead messages the remote member; it reaches the agent on B'],
  ['P6-12', 'none of the core\'s own secrets is in the hosted agent\'s environment, nor in an ordinary agent\'s on B (names only)'],
  ['P6-13', 'the hosted agent has its own member access and none of the five helper variables; an ordinary agent on B has them'],
  ['P6-14', 'the hosted agent writes to the lead: it arrives in A\'s team'],
  ['P6-7', 'lifecycle and other team tools are refused to the remote member, and its token opens no other route'],
  ['P6-15', 'the accepted mode stays: the team\'s mode, the chat\'s mode option, the team\'s mode option and the chat\'s own data are refused with HOSTED_MODE'],
  ['P6-16', 'the agent asks to leave its plan mode: a yes is refused with HOSTED_MODE, a no is taken'],
  ['P6-4', 'B goes offline: the member is asleep on A; B returns: live again, and mail reaches it'],
  ['P6-17', 'the member\'s access from before B\'s restart is worth nothing'],
  ['P6-5', 'B declines a second seat request; A\'s request ends'],
  ['P6-8', 'two seats on one PC in one team: the override on one changes nothing for the other, which still needs its own confirmation'],
  ['P6-6', 'A removes the remote member: it is gone from A\'s team and from B\'s hosted members'],
  ['P6-18', 'removed on A: the agent\'s process on B is gone and its access is worth nothing'],
  ['P6-9', 'ending one seat leaves the other working'],
  ['P6-19', 'a seat that has ended starts no agent while its team is still there on B'],
  ['P6-20', 'the chat after the seat, as an ordinary one: its agent starts with no access of any kind'],
  ['P6-21', 'a copy of that chat: the same'],
  ['P6-22', 'both after a restart of B: the same'],
  ['P6-23', 'B ends the second seat: A shows it as lost, the process on B is gone, its access is worth nothing'],
  ['P6-24', 'A deletes a team with a hosted member: B lists it no more, the process on B is gone, its access is worth nothing'],
];
const NAME = Object.fromEntries(STEPS);

/** h: what phases.js shares, { addr, ref, fullPeer, agentRefused, show, listOf, rowsOf, itemsOf, teamTool }. */
module.exports = (h) => async function p6(c, A, B0, tA, tB) {
  const { ref, fullPeer, show, listOf, rowsOf, itemsOf, teamTool } = h;
  let B = B0;
  const done = new Set();
  const rec = (id, ok, detail) => { done.add(id); c.rec(id, NAME[id], ok, detail); };
  const wait = (id, why) => { done.add(id); c.pending(id, NAME[id], why); };
  const probe = await B.S('GET', c.ADMIN + '/seat-requests');
  if (c.notWired(probe)) {
    for (const [id] of STEPS) wait(id, 'seat-requests ' + probe.status + ': P6 (core-0043) not in this build');
    return;
  }

  // ------------------------------------------------------------ what the agents on B recorded
  const runs = () => (fs.existsSync(B.folders.tokens) ? fs.readdirSync(B.folders.tokens) : []).filter((n) => n.endsWith('.log')).map((n) => {
    try { return Object.assign(JSON.parse(fs.readFileSync(path.join(B.folders.tokens, n.replace(/\.log$/, '.json')), 'utf8')), { lines: fs.readFileSync(path.join(B.folders.tokens, n), 'utf8').split('\n') }); }
    catch (e) { return null; }   // half written
  }).filter(Boolean);
  /** The process on B that was sent this text, or null. */
  const runWith = (needle) => { const r = runs().find((x) => x.lines.some((l) => l.includes(' PROMPT_RAW ') && l.includes(needle))) || null; if (r && r.member) c.secret(r.member.token); return r; };
  const lineOf = (r, what) => { const f = r && runs().find((x) => x.conversationId === r.conversationId); return ((f && f.lines.find((l) => l.includes(' ' + what + ' '))) || '').split(' ' + what + ' ')[1] || null; };
  /** Only asks whether the process is there (signal 0); it ends nothing. */
  const alive = (r) => { try { process.kill(r.pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  const ended = (r) => c.waitFor(() => !alive(r), 20000, 500);
  const namesOf = (r, re) => ((r && r.envNames) || []).filter((n) => re.test(n));
  const noAccess = (r) => !!r && Array.isArray(r.envNames) && !r.token && !r.member && !namesOf(r, HELPER).length && !namesOf(r, MEMBER).length;
  const access = (r) => (r ? 'pid ' + r.pid + ', names ' + JSON.stringify(r.envNames) : 'no process got it');

  /** A call with a member's own token, on its own door or on any other route. */
  const withToken = (r, method, p, body) => B.call(method, p, body, { ['x-' + r.member.names + '-member-token']: r.member.token });
  const memberTool = (r, tool, args) => withToken(r, 'POST', '/api/runtime/member-tools/call', { tool, arguments: args });
  const NO_RUN = { status: 0, text: 'no process of the hosted agent was found', json: null, data: null };
  const toolCode = (r) => { const e = r.json && r.json.error; return (e && typeof e === 'object' && e.code) || code(r); };
  /** Its token opened the door before, and doesn't now. `before`: the status it had while the seat stood. */
  const worthless = (r) => (r && r.member ? memberTool(r, 'team_task_list', {}) : NO_RUN);
  const dead = (r) => r.status === 401 && toolCode(r) === 'runtime_auth_failed';

  // ------------------------------------------------------------ mail between the two
  /** Waits until `there()` holds, and says yes once to the card that keeps this text on x, if there is one. */
  const deliver = async (x, needle, there, ms) => {
    let card = null;
    const got = await c.waitFor(async () => {
      const v = await there();
      if (v) return v;
      if (!card) {
        card = rowsOf(c, await x.S('GET', c.ADMIN + '/askfirst')).find((k) => String(k.body || '').includes(needle) || String(k.title || '').includes(needle)) || null;
        if (card) await x.S('POST', c.ADMIN + '/askfirst/' + enc(card.id), { decision: 'once' });
      }
      return null;
    }, ms || 60000, 1000);
    return { got, card: card ? card.operation || card.kind : 'none' };
  };
  /** A's lead (or `t`'s) writes to a member with its own tool. Resolves to the process on B that got it. */
  const tell = async (slot, text, t) => {
    const s = await teamTool(c, A, t || tA, 'team_send_message', { to: slot, message: text });
    const d = c.okStatus(s) ? await deliver(A, text, () => runWith(text)) : { got: null, card: 'not sent' };
    return { run: d.got, show: 'team_send_message ' + show(s) + ' | card ' + d.card + ' | ' + (d.got ? 'reached pid ' + d.got.pid : 'not seen in any prompt on B') };
  };

  // ------------------------------------------------------------ seats
  const seatsUrl = (t) => c.ADMIN + '/teams/' + enc(t.teamId) + '/remote-members';
  /** A's own row of a seat: undefined when the list couldn't be read, null when it isn't in it. */
  const seatRow = async (id, t) => { const l = listOf(c, await A.S('GET', seatsUrl(t || tA))); return l ? l.find((m) => m.seatId === id) || null : undefined; };
  const seatIn = (id, states, ms, t) => c.waitFor(async () => { const m = await seatRow(id, t); return m && states.includes(m.state) ? m : null; }, ms || 60000, 1000);
  const rowOfSlot = async (x, teamId, pick) => { const t = await x.S('GET', '/api/teams/' + enc(teamId)); return ((t.data && (t.data.assistants || t.data.agents)) || []).find(pick) || null; };
  const ask = async (name, t) => {
    const r = await A.S('POST', seatsUrl(t || tA), { peer: ref(B), name, wanted: {} });
    const id = c.okStatus(r) && r.data && r.data.seatRequestId;
    const listed = id ? await c.waitFor(async () => rowsOf(c, await B.S('GET', c.ADMIN + '/seat-requests')).find((x) => x.seatRequestId === id) || null, 30000, 1000) : null;
    return { r, id, listed };
  };
  const reqUrl = (id) => c.ADMIN + '/seat-requests/' + enc(id);
  const optionsOf = (id) => B.S('GET', reqUrl(id) + '/options?personId=' + enc(A.status.instance.personId) + '&instanceId=' + enc(A.status.instance.id));
  const fakeIn = (o) => ((o.data && o.data.assistants) || []).find((a) => a.assistantId === FAKE) || null;
  const acceptWith = (id, o, more) => {
    const a = fakeIn(o);
    return a ? B.S('POST', reqUrl(id) + '/accept', Object.assign({ revision: o.data.revision, peer: ref(A), assistantId: FAKE, mode: a.defaultMode, folder: B.folders.work }, more)) : { status: 0, text: 'the fake agent isn\'t offered: ' + show(o), data: null };
  };
  /** A whole seat, from the request to live, for the steps that need another one. */
  const seat = async (name, t) => {
    const q = await ask(name, t), o = q.listed ? await optionsOf(q.id) : { status: 0, text: 'not listed on B', data: null };
    const acc = q.listed ? await acceptWith(q.id, o, { confirmUnguarded: true }) : o;
    const live = c.okStatus(acc) ? await seatIn(q.id, ['live'], 60000, t) : null;
    return { id: q.id, view: acc.data, live, show: 'request ' + show(q.r) + ' | accept ' + show(acc) + ' | on A ' + (live ? 'live' : 'not live') };
  };
  const hostedRow = async (id) => { const l = listOf(c, await B.S('GET', c.ADMIN + '/hosted-members')); return l ? l.find((m) => m.seatId === id) || null : undefined; };
  const unhosted = (id) => c.waitFor(async () => (await hostedRow(id)) === null, 45000, 1000);
  const slotOf = (s) => s && s.live && s.live.slotId;

  // ------------------------------------------------------------ 1: the request, and what B's owner can choose
  const q1 = await ask('QA Remote'), onA = q1.id ? await seatRow(q1.id) : null;
  rec('P6-1', c.okStatus(q1.r) && q1.r.data.state === 'requested' && !!onA && onA.state === 'requested' && onA.name === 'QA Remote' && !!q1.listed && q1.listed.memberName === 'QA Remote' && fullPeer(q1.listed.peer, A, false),
    show(q1.r) + ' | on A ' + JSON.stringify(onA && onA.state) + ' | on B ' + JSON.stringify(q1.listed));
  const stillAsked = async () => rowsOf(c, await B.S('GET', c.ADMIN + '/seat-requests')).some((x) => x.seatRequestId === q1.id);
  // only a row in the list: this agent is never started
  const agy = await B.S('POST', '/api/assistants', { id: AGY, name: 'QA Fed Antigravity', agent_id: AGY_AGENT });
  const o1 = q1.listed ? await optionsOf(q1.id) : { status: 0, text: 'not listed on B', data: null };
  const offered = (o1.data && o1.data.assistants) || [], out = (o1.data && o1.data.unavailable) || null;
  const mute = (out || []).find((a) => a.backend === 'antigravity') || (out || [])[0] || null;
  const blind = offered.filter((a) => /^(codex|antigravity)$/.test(a.backend));
  const choices = 'offered ' + JSON.stringify(offered.map((a) => a.assistantId + ':' + a.backend)) + ' | unavailable ' + JSON.stringify(out);
  if (Array.isArray(out) && !out.length && !blind.length) {
    const why = 'no assistant of such an agent can be in a team in this profile (Antigravity not installed?): ' + choices + ' | assistant ' + agy.status;
    wait('P6-10', why); wait('P6-11', why);
  } else {
    rec('P6-10', !!mute && !!mute.name && !!mute.assistantId && out.every((a) => a.reason === 'mode_not_confirmed') && !offered.some((a) => out.some((u) => u.assistantId === a.assistantId)) && !blind.length, choices);
    const pick = (revision) => (mute ? B.S('POST', reqUrl(q1.id) + '/accept', { revision, peer: ref(A), assistantId: mute.assistantId, mode: 'default', folder: B.folders.work, confirmUnguarded: true }) : { status: 0, text: 'none is listed' });
    const no = await pick(o1.data && o1.data.revision), old = await pick('qa-' + (o1.data && o1.data.revision)), still = await stillAsked();
    rec('P6-11', no.status === 409 && code(no) === 'MODE_NOT_CONFIRMED' && old.status === 409 && code(old) === 'STALE_REQUEST' && still && !(await hostedRow(q1.id)), show(no) + ' | ' + show(old) + ' | still listed=' + still);
  }
  // the fake agent runs without asking in every mode, and A is another person: B's owner must say yes to that
  const o1b = q1.listed ? await optionsOf(q1.id) : o1, mine = fakeIn(o1b), mode = mine && mine.modes.find((m) => m.id === mine.defaultMode);
  const noYes = await acceptWith(q1.id, o1b), stale = await acceptWith(q1.id, o1b, { revision: 'qa-old', confirmUnguarded: true }), badMode = await acceptWith(q1.id, o1b, { mode: 'qa-no-such-mode', confirmUnguarded: true });
  const still = await stillAsked();
  rec('P6-1b', !!mode && mode.asks === false && noYes.status === 409 && code(noYes) === 'CONFIRM_REQUIRED' && stale.status === 409 && code(stale) === 'STALE_REQUEST' && badMode.status === 400 && code(badMode) === 'bad_mode' && still,
    show(noYes) + ' | ' + show(stale) + ' | ' + show(badMode) + ' | still listed=' + still);

  // ------------------------------------------------------------ 2: the seat
  const acc = await acceptWith(q1.id, o1b, { confirmUnguarded: true });
  const s1 = { id: q1.id, view: acc.data, live: c.okStatus(acc) ? await seatIn(q1.id, ['live']) : null };
  const inTeam = slotOf(s1) ? await rowOfSlot(A, tA.teamId, (m) => m.slot_id === slotOf(s1)) : null, host1 = c.okStatus(acc) ? await hostedRow(q1.id) : null;
  rec('P6-2', c.okStatus(acc) && !!s1.live && fullPeer(s1.live.peer, B, false) && !!inTeam && !!inTeam.remote && inTeam.remote.seat_id === q1.id && inTeam.remote.instance_id === B.status.instance.id && /^(idle|working)$/.test(inTeam.remote.state) &&
    !!host1 && host1.mode === mine.defaultMode && !!host1.conversationId && !!host1.teamId && fullPeer(host1.peer, A, false), show(acc) + ' | on A ' + JSON.stringify(s1.live) + ' | in the team ' + JSON.stringify(inTeam && inTeam.remote) + ' | hosted ' + !!host1);
  if (!s1.live || !host1) {
    for (const [id] of STEPS) if (!done.has(id)) rec(id, false, 'not run: there is no live remote member (P6-2)');
    return;
  }
  const chat1 = host1.conversationId, team1 = host1.teamId;
  const t1 = await tell(slotOf(s1), 'qa p6 to the remote member ' + Date.now()), r1 = t1.run;
  rec('P6-3', !!r1, t1.show);
  const lead = runs().find((r) => r.conversationId === tB.conv);
  const leaked = [r1, lead].flatMap((r) => namesOf(r, SECRETS));
  rec('P6-12', !!r1 && Array.isArray(r1.envNames) && !!lead && Array.isArray(lead.envNames) && !leaked.length, r1 && lead ? 'of the three: ' + JSON.stringify(leaked) + ' | hosted ' + access(r1) + ' | ordinary ' + access(lead) : 'no record of both agents');
  rec('P6-13', !!r1 && !!r1.member && !r1.token && namesOf(r1, MEMBER).length === 3 && !namesOf(r1, HELPER).length && namesOf(lead, HELPER).length === 5 && !namesOf(lead, MEMBER).length, 'hosted ' + access(r1) + ' | ordinary ' + access(lead));
  const has1 = !!r1 && !!r1.member;

  // ------------------------------------------------------------ 3: what the member may do
  const back = 'qa p6 from the remote member ' + Date.now();
  const say = has1 ? await memberTool(r1, 'team_send_message', { to: 'lead', message: back }) : NO_RUN;
  const mail = c.okStatus(say) ? await deliver(B, back, async () => rowsOf(c, await A.S('GET', '/api/teams/' + enc(tA.teamId) + '/mailbox')).find((m) => String(m.content || '').includes(back)) || null) : { got: null, card: 'not sent' };
  rec('P6-14', !!mail.got, 'team_send_message ' + show(say) + ' | card ' + mail.card + ' | in A\'s mailbox=' + !!mail.got);
  const roster = async (x, id) => { const t = await x.S('GET', '/api/teams/' + enc(id)); return c.okStatus(t) && t.data ? JSON.stringify((t.data.assistants || t.data.agents || []).map((m) => [m.slot_id, m.name])) : 'unread ' + Date.now() + Math.random(); };
  const was = [await roster(A, tA.teamId), await roster(B, team1), await roster(B, tB.teamId)];
  const tools = [];
  for (const [tool, args] of [['team_spawn_agent', { name: 'QA Extra', assistant_id: FAKE }], ['team_shutdown_agent', { slot_id: tA.slot }], ['team_rename_agent', { slot_id: tA.slot, new_name: 'QA' }], ['team_members', {}], ['team_task_create', { subject: 'QA' }]]) tools.push([tool, has1 ? await memberTool(r1, tool, args) : NO_RUN]);
  const wide = has1 ? await memberTool(r1, 'team_send_message', { to: '*', message: 'qa' }) : NO_RUN;
  const doors = [];
  for (const [m, p, b] of [['POST', '/api/runtime/team-tools/call', { tool: 'team_members', arguments: {} }], ['GET', '/api/teams'], ['GET', '/api/conversations/' + enc(chat1)], ['GET', c.ADMIN + '/status'], ['GET', '/api/federation/v1/status']]) doors.push([p, has1 ? await withToken(r1, m, p, b) : NO_RUN]);
  const now = [await roster(A, tA.teamId), await roster(B, team1), await roster(B, tB.teamId)], own = await worthless(r1);
  rec('P6-7', has1 && c.okStatus(own) && tools.every(([, r]) => r.status === 403 && toolCode(r) === 'permission_denied') && wide.status >= 400 && doors.every(([, r]) => r.status === 403 && code(r) === 'MEMBER_TOOLS_ONLY') && was.join() === now.join(),
    'its own task list ' + own.status + ' | ' + tools.map(([t, r]) => t + ' ' + r.status + ' ' + toolCode(r)).join(', ') + ' | to everybody ' + wide.status + ' | ' + doors.map(([p, r]) => p + ' ' + r.status + ' ' + code(r)).join(', ') + ' | the teams are as before=' + (was.join() === now.join()));

  // ------------------------------------------------------------ 4: the mode stays
  const other = (mine.modes.find((m) => m.id !== mine.defaultMode) || { id: 'bypassPermissions' }).id;
  const tries = [
    ['team mode', await B.S('POST', '/api/teams/' + enc(team1) + '/session-mode', { mode: other })],
    ['team\'s mode option', await B.S('PUT', '/api/teams/' + enc(team1) + '/conversations/' + enc(chat1) + '/config-options/mode', { value: other })],
    ['chat\'s mode option', await B.S('PUT', '/api/conversations/' + enc(chat1) + '/config-options/mode', { value: other })],
    ['chat\'s data', await B.S('PATCH', '/api/conversations/' + enc(chat1), { extra: { session_mode: other } })],
  ];
  const kept = await hostedRow(q1.id), now1 = r1 && runs().find((r) => r.conversationId === r1.conversationId), told = ((now1 && now1.lines) || []).filter((l) => l.includes(' SET_MODE ')).map((l) => l.split(' SET_MODE ')[1]);
  rec('P6-15', tries.every(([, r]) => r.status === 409 && code(r) === 'HOSTED_MODE') && !!kept && kept.mode === mine.defaultMode && !!now1 && told.every((m) => m === mine.defaultMode),
    'to ' + other + ': ' + tries.map(([n, r]) => n + ' ' + r.status + ' ' + code(r)).join(', ') + ' | still ' + (kept && kept.mode) + ' | the agent was told ' + JSON.stringify(told));
  const plan = await tell(slotOf(s1), 'qa p6 QA_LEAVE_PLAN ' + Date.now());
  const asks = '/api/conversations/' + enc(chat1) + '/confirmations';
  const q = plan.run ? await c.waitFor(async () => rowsOf(c, await B.S('GET', asks)).find((x) => x.title === 'ExitPlanMode') || null, 20000, 500) : null;
  const answer = (data) => (q ? B.S('POST', asks + '/' + enc(q.call_id) + '/confirm', { msg_id: q.id, data }) : { status: 0, text: 'no question' });
  const yes = await answer('allow'), early = lineOf(plan.run, 'PLAN_ANSWER'), nay = await answer('reject');
  const heard = q ? await c.waitFor(() => lineOf(plan.run, 'PLAN_ANSWER'), 15000, 500) : null;
  rec('P6-16', !!q && yes.status === 409 && code(yes) === 'HOSTED_MODE' && early === null && c.okStatus(nay) && heard === 'reject', plan.show + ' | question=' + !!q + ' | yes ' + show(yes) + ' | no ' + show(nay) + ' | the agent heard ' + heard);

  // ------------------------------------------------------------ 5: B goes and comes back
  let off = null;
  await c.restartB(async () => { off = await seatIn(q1.id, ['asleep', 'lost'], 60000); });
  B = c.currentB();   // the restarted instance
  const again = await seatIn(q1.id, ['live'], 90000), t2 = again ? await tell(slotOf(s1), 'qa p6 after the restart ' + Date.now()) : { run: null, show: 'not live again' }, r2 = t2.run;
  rec('P6-4', !!off && off.state === 'asleep' && !!again && !!r2, 'offline: ' + (off && off.state) + ' | back live=' + !!again + ' | ' + t2.show);
  const before = await worthless(r1), fresh = await worthless(r2);
  rec('P6-17', !!r1 && !!r2 && r1.pid !== r2.pid && dead(before) && c.okStatus(fresh) && !alive(r1), 'the old one ' + show(before) + ' | the new one ' + fresh.status);

  // ------------------------------------------------------------ 6: a declined request, a second seat
  const qd = await ask('QA Declined'), requested = qd.id ? await seatIn(qd.id, ['requested'], 10000) : null;
  const dcl = qd.listed ? await B.S('POST', reqUrl(qd.id) + '/decline', { peer: ref(A) }) : { status: 0, text: 'no request on B' };
  const declined = c.okStatus(dcl) ? await seatIn(qd.id, ['declined'], 30000) : null, ghost = await rowOfSlot(A, tA.teamId, (m) => m.name === 'QA Declined');
  rec('P6-5', !!requested && c.okStatus(dcl) && !!declined && !ghost, 'on A before ' + (requested && requested.state) + ' | ' + show(dcl) + ' | after ' + (declined && declined.state) + ' | in A\'s team=' + !!ghost);
  // a second seat of the same person, on the same PC, in the same team: still its own grant
  const s2 = await seat('QA Remote 2');
  const pid = B.status.instance.personId, seatsOf = (g) => ((g && g.grants) || []).filter((x) => x.managed === 'seat' && x.capability === 'member.seat');
  const put = (g, id, confirm) => A.S('PUT', c.ADMIN + '/grants', Object.assign({ peerPerson: pid, revision: g && g.revision, grants: ((g && g.grants) || []).map((x) => (x.id === id ? Object.assign({}, x, { wakeInBypass: true }) : x)) }, confirm ? { confirmWiden: true } : {}));
  const g0 = await admin.readGrants(A, c.ADMIN, pid), [one, two] = seatsOf(g0);
  const first = one && two ? await put(g0, one.id, true) : { status: 0, text: seatsOf(g0).length + ' seat grants' };
  const g1 = await admin.readGrants(A, c.ADMIN, pid), wake = (g, x) => { const y = seatsOf(g).find((z) => x && z.id === x.id); return y ? !!y.wakeInBypass : null; };
  const second = one && two ? await put(g1, two.id, false) : { status: 0, text: 'not tried' };
  const g2 = await admin.readGrants(A, c.ADMIN, pid);
  rec('P6-8', !!s2.live && seatsOf(g0).length === 2 && one.id !== two.id && c.okStatus(first) && wake(g0, two) === false && wake(g1, one) === true && wake(g1, two) === false && second.status === 409 && code(second) === 'CONFIRM_REQUIRED' && wake(g2, two) === false,
    s2.show + ' | seat grants ' + seatsOf(g0).length + ' | first ' + show(first) + ' | the other without a yes ' + show(second) + ' | overrides now ' + wake(g2, one) + '/' + wake(g2, two));

  // ------------------------------------------------------------ 7: removed on A
  const del = await A.S('DELETE', '/api/teams/' + enc(tA.teamId) + '/agents/' + enc(slotOf(s1)));
  const gone = await c.waitFor(async () => (await seatRow(q1.id)) === null && !(await rowOfSlot(A, tA.teamId, (m) => m.slot_id === slotOf(s1))), 30000, 1000), left1 = await unhosted(q1.id);
  rec('P6-6', c.okStatus(del) && !!gone && !!left1, show(del) + ' | gone on A=' + !!gone + ' | gone from B\'s list=' + !!left1);
  /** After a seat's end: the process and the token it had. Both were good before, or this proves nothing. */
  const overFor = async (id, r, wasGood, more) => { const over = r ? await ended(r) : null, t = await worthless(r); rec(id, wasGood && !!over && dead(t) && more.ok, 'process gone=' + !!over + ' | its access before=' + wasGood + ', now ' + show(t) + ' | ' + more.show); };
  await overFor('P6-18', r2, c.okStatus(fresh), { ok: c.okStatus(del) && !!left1, show: 'ended on B=' + !!left1 });
  const t3 = slotOf(s2) ? await tell(slotOf(s2), 'qa p6 to the seat that is left ' + Date.now()) : { run: null, show: 'no second seat' }, r3 = t3.run;
  const g3 = await admin.readGrants(A, c.ADMIN, pid), rest = s2.id ? await seatRow(s2.id) : null, good3 = await worthless(r3);
  rec('P6-9', !!gone && !!rest && rest.state === 'live' && !!r3 && seatsOf(g3).length === 1, 'left ' + JSON.stringify(rest && rest.state) + ' | ' + t3.show + ' | seat grants left ' + seatsOf(g3).length);

  // ------------------------------------------------------------ 8: the chat after the seat
  const write = (id, text) => B.S('POST', '/api/conversations/' + enc(id) + '/messages', { content: text });
  const nText = 'qa p6 seat ended, team still there ' + Date.now(), member1 = await rowOfSlot(B, team1, (m) => m.conversation_id === chat1);
  const n0 = await B.S('POST', '/api/teams/' + enc(team1) + '/session', {}), n1 = await write(chat1, nText);
  const n2 = member1 ? await B.S('POST', '/api/teams/' + enc(team1) + '/agents/' + enc(member1.slot_id) + '/messages', { content: nText }) : { status: 0, text: 'no such team on B' };
  const started = await c.waitFor(() => runWith(nText), 10000, 1000);
  rec('P6-19', !!left1 && !!member1 && !started, 'open ' + n0.status + ' | to the chat ' + show(n1) + ' | to the member ' + show(n2) + ' | an agent started=' + !!started);
  /** B's owner writes in a chat; the agent that gets it must be a new process without any access. */
  const plain = async (id, what) => {
    const text = 'qa p6 ' + what + ' ' + Date.now(), s = id ? await write(id, text) : { status: 0, text: 'no chat' };
    const r = c.okStatus(s) ? await c.waitFor(() => runWith(text), 45000, 1000) : null;
    return { ok: noAccess(r), show: what + ': ' + show(s) + ' | ' + access(r) };
  };
  const apart = await B.S('POST', '/api/teams/' + enc(team1) + '/dissolve', {});
  const p1 = c.okStatus(apart) ? await plain(chat1, 'the chat after its seat') : { ok: false, show: 'its team could not be dissolved' };
  rec('P6-20', c.okStatus(apart) && p1.ok, 'dissolve ' + apart.status + ' | ' + p1.show);
  // a copy is made from the newest message, once the turn is over
  let copy = null, f = { status: 0, text: 'no message to copy from' };
  await c.waitFor(async () => {
    const at = itemsOf(c, await B.S('GET', '/api/conversations/' + enc(chat1) + '/messages')).sort((x, y) => y.created_at - x.created_at)[0];
    if (at) f = await B.S('POST', '/api/conversations/' + enc(chat1) + '/fork', { message_id: at.id, name: 'QA copy' });
    copy = c.okStatus(f) && f.data && f.data.id;
    return copy;
  }, 20000, 2000);
  const p2 = copy ? await plain(copy, 'the copy') : { ok: false, show: 'no copy' };
  rec('P6-21', !!copy && copy !== chat1 && p2.ok, 'fork ' + f.status + (copy ? '' : ' ' + show(f)) + ' | ' + p2.show);
  await c.restartB(async () => {});
  B = c.currentB();
  const p3 = await plain(chat1, 'the chat after a restart'), p4 = copy ? await plain(copy, 'the copy after a restart') : { ok: false, show: 'no copy' };
  rec('P6-22', p3.ok && p4.ok, p3.show + ' | ' + p4.show);

  // ------------------------------------------------------------ 9: ended on B, and a team that is deleted
  const live2 = s2.id ? await seatIn(s2.id, ['live'], 90000) : null;
  const t4 = live2 ? await tell(slotOf(s2), 'qa p6 before B ends it ' + Date.now()) : { run: null, show: 'the second seat isn\'t live' }, r4 = t4.run, good4 = c.okStatus(await worthless(r4));
  const leave = s2.id ? await B.S('DELETE', c.ADMIN + '/hosted-members/' + enc(s2.id) + '?personId=' + enc(A.status.instance.personId) + '&instanceId=' + enc(A.status.instance.id)) : { status: 0, text: 'no second seat' };
  const lost = c.okStatus(leave) ? await seatIn(s2.id, ['lost'], 45000) : null;
  await overFor('P6-23', r4, good4, { ok: c.okStatus(good3) && c.okStatus(leave) && !!lost, show: t4.show + ' | ' + show(leave) + ' | on A ' + (lost && lost.state) });
  if (lost) await A.S('DELETE', '/api/teams/' + enc(tA.teamId) + '/agents/' + enc(slotOf(s2)));   // the steps after P6 use this team
  const t5 = await c.newTeam(A, 'A2', tA.agentId), s3 = await seat('QA Remote 3', t5);
  const m3 = slotOf(s3) ? await tell(slotOf(s3), 'qa p6 before its team is deleted ' + Date.now(), t5) : { run: null, show: 'no seat' }, r5 = m3.run, good5 = c.okStatus(await worthless(r5));
  const drop = await A.S('DELETE', '/api/teams/' + enc(t5.teamId)), left3 = s3.id ? await unhosted(s3.id) : null;
  await overFor('P6-24', r5, good5, { ok: c.okStatus(drop) && !!left3, show: s3.show + ' | ' + m3.show + ' | delete ' + show(drop) + ' | gone from B\'s list=' + !!left3 });
};
module.exports.STEPS = STEPS;
