#!/usr/bin/env node
/**
 * test-phase6.js - a dry run of phase6.js without the app: node tools\fed-live\test-phase6.js [case]
 *
 * Two made-up PCs answer the routes the P6 steps use, the way ADMIN-API-ADDENDUM-1 has them, and start the real fake-agent.js for every agent. So this
 * checks the steps and the fake agent, and nothing about the core. First everything is right, and no step may fail; then one thing at a time is wrong,
 * and the step it belongs to must fail. Waits are twenty times shorter. No window, no port, no network; it ends only the processes it started.
 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const phases = require('./phases');
const { STEPS } = require('./phase6');
const admin = require('./admin.js');

const ADMIN = '/api/federation/admin', FAKE = 'qa-fed-fake';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let serial = 0;
const id = (p) => p + '-' + (++serial);

/** One run of an agent: the real fake agent, driven over ACP. */
class Run {
  constructor(tokens, env, onAsk) {
    const clean = Object.fromEntries(Object.entries(process.env).filter(([n]) => !/^AION|SECRET|TOKEN/i.test(n)));
    this.child = spawn(process.execPath, [path.join(__dirname, 'fake-agent.js'), tokens], { env: Object.assign(clean, env), stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
    this.wait = new Map(); this.n = 0; this.token = env.AIONUI_MEMBER_TOOLS_TOKEN; let buf = '';
    this.child.stdout.on('data', (d) => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
        const m = JSON.parse(buf.slice(0, i));
        if (m.method === 'session/request_permission') onAsk({ call_id: m.params.toolCall.toolCallId, id: m.params.toolCall.toolCallId, title: m.params.toolCall.title }, (optionId) => this.write({ jsonrpc: '2.0', id: m.id, result: { outcome: { outcome: 'selected', optionId } } }));
        else if (m.id !== undefined && this.wait.has(m.id)) { this.wait.get(m.id)(m.result); this.wait.delete(m.id); }
      }
    });
    this.child.stdin.on('error', () => {});
    this.ready = this.open();
  }
  write(o) { this.child.stdin.write(JSON.stringify(o) + '\n'); }
  ask(method, params) { const n = ++this.n; return new Promise((res) => { this.wait.set(n, res); this.write({ jsonrpc: '2.0', id: n, method, params }); }); }
  async open() {
    const i = await this.ask('initialize', { protocolVersion: 1 });
    if (!i.agentCapabilities.sessionCapabilities.fork) throw new Error('the fake agent can\'t copy a session');
    this.session = (await this.ask('session/new', {})).sessionId;
  }
  prompt(text) { return this.ready.then(() => this.ask('session/prompt', { sessionId: this.session, prompt: [{ type: 'text', text }] })); }
  end() { this.child.kill(); }
}

/** The two PCs. `wrong`: the one thing that isn't as it should be, or null. */
class World {
  constructor(wrong) {
    this.wrong = wrong;
    this.root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-phase6-'));
    this.seats = []; this.runs = []; this.up = true; this.rev = 1;
    this.A = this.pc('A'); this.B = this.pc('B');
  }
  is(w) { return this.wrong === w; }
  pc(name) {
    const base = path.join(this.root, name), x = { name, folders: { base, tokens: path.join(base, 'tokens'), work: path.join(base, 'work') }, teams: new Map(), chats: new Map(), cards: [], assistants: [],
      status: { instance: { id: 'pc-' + name, personId: 'person-' + name } } };
    fs.mkdirSync(x.folders.tokens, { recursive: true }); fs.mkdirSync(x.folders.work, { recursive: true });
    x.S = (m, p, b) => this.route(x, m, p, b, null);
    x.call = (m, p, b, h) => this.route(x, m, p, b, h || {});
    return x;
  }
  label(x) { return { instanceId: x.status.instance.id, personId: x.status.instance.personId, label: 'QA-' + x.name, personLabel: 'QA ' + x.name, samePerson: false }; }
  /** Starts the agent of a chat, with what it's given. */
  start(x, chat) {
    const seat = chat.seat && !chat.seat.over, env = { };
    const helper = !chat.hosted || (this.is('after seat: helper') && !chat.seat && !chat.copy && !this.restarts2) || (this.is('copy: helper') && chat.copy) || (this.is('after restart: helper') && !chat.seat && this.restarts2) || (this.is('hosted: helper') && seat);
    if (helper) Object.assign(env, { AIONUI_USER_ID: 'u', AIONUI_CONVERSATION_ID: chat.id, AIONUI_HELPER_BIN: 'h', AIONUI_BASE_URL: 'b', AIONUI_RUNTIME_TOKEN: 'rt-' + chat.id });
    if (seat) Object.assign(env, { AIONUI_MEMBER_TOOLS_URL: 'u', AIONUI_MEMBER_TOOLS_TOKEN: id('aionmember_'), AIONUI_MEMBER_TOOLS_BIN: 'b' });
    if (this.is('secret') && seat) env.AIONCORE_BOOTSTRAP_SECRET = 'x';
    if (this.is('secret of an ordinary agent') && !chat.hosted) env.JWT_SECRET = 'x';
    chat.run = new Run(x.folders.tokens, env, (q, answer) => { chat.question = Object.assign(q, { answer }); });
    chat.run.seat = seat ? chat.seat : null;
    this.runs.push(chat.run);
    return chat.run;
  }
  send(x, chat, text) { chat.messages.push({ id: id('m'), created_at: ++serial, content: text }); (chat.run || this.start(x, chat)).prompt(text); }
  stop(chat, how) { if (chat.run && !this.is('process stays: ' + how)) chat.run.end(); if (chat.run && !this.is('access stays: ' + how)) chat.run.dead = true; chat.run = null; }
  team(x, name, member) {
    const t = { id: id('team'), name, members: [], mailbox: [] };
    x.teams.set(t.id, t);
    this.member(x, t, member);
    return t;
  }
  member(x, t, m) {
    const chat = { id: id('chat'), team: t, messages: [], hosted: false };
    if (!m.remote) x.chats.set(chat.id, chat);
    const row = Object.assign({ slot_id: id('slot'), conversation_id: chat.id }, m);
    t.members.push(row);
    return { row, chat };
  }
  async setup(x, label) {
    const t = this.team(x, 'Fed ' + label, { name: 'Lead ' + label }), row = t.members[0], chat = x.chats.get(row.conversation_id);
    this.send(x, chat, 'hello');
    const f = path.join(x.folders.tokens, chat.id + '.json');
    while (!fs.existsSync(f) || !fs.readFileSync(f, 'utf8').endsWith('}')) await sleep(10);
    return { teamId: t.id, slot: row.slot_id, conv: chat.id, tok: { team: t }, agentId: 'agent' };
  }
  /** B off, then on again: its processes and what it kept in memory are gone. */
  async restart(whileOff) {
    this.up = false;
    for (const c of this.B.chats.values()) this.stop(c, 'restart');
    await whileOff();
    this.restarts2 = !!this.restarted; this.restarted = true; this.up = true;
  }
  endSeat(s, how) {
    if (s.over) return;
    s.over = true; s.state = how === 'left' ? 'lost' : 'gone';
    if (s.chat) { this.stop(s.chat, how); s.chat.seatOver = true; }
  }
  answer(status, data) { const text = JSON.stringify(status < 300 ? { success: true, data } : data); const json = JSON.parse(text); return { status, text, json, data: status < 300 ? data : json }; }
  no(status, code) { return this.answer(status, { success: false, code, error: code }); }

  async route(x, method, url, body, headers) {
    await sleep(1);
    if (x === this.B && !this.up) return { status: 0, text: 'off', json: null, data: null };
    const [p, query] = url.split('?'), at = method + ' ' + p, q = new URLSearchParams(query || ''), ok = (d) => this.answer(200, d);
    const token = headers && headers['x-aionui-member-token'];
    let m;
    if (token) {
      if (p !== '/api/runtime/member-tools/call') return this.is('another door') && p === '/api/teams' ? ok([]) : this.no(403, 'MEMBER_TOOLS_ONLY');
      const run = this.runs.find((r) => r.token === token && !r.dead);
      const refuse = (s, c) => this.answer(s, { ok: false, error: { code: c, message: c } });
      if (!run) return refuse(401, 'runtime_auth_failed');
      if (body.tool === 'team_task_list') return this.answer(200, { ok: true, data: { tasks: [] } });
      if (body.tool === 'team_send_message') {
        if (body.arguments.to !== 'lead') return refuse(400, 'schema_validation_failed');
        x.cards.push({ id: id('card'), operation: 'member.out', body: body.arguments.message, go: () => { if (!this.is('answer lost')) run.seat.team.mailbox.push({ content: body.arguments.message }); } });
        return this.answer(200, { ok: true, data: { status: 'queued' } });
      }
      if (body.tool === 'team_spawn_agent' && this.is('may spawn')) { this.member(this.A, run.seat.team, { name: 'QA Extra' }); return this.answer(200, { ok: true, data: {} }); }
      return refuse(403, 'permission_denied');
    }
    // ---------------------------------------------------------------- the owner's own page
    if (at === 'POST /api/runtime/team-tools/call') {   // A's lead writes to a member
      const { to, message } = body.arguments, row = headers.team.members.find((r) => r.slot_id === to);
      if (!row || !row.remote) return this.no(404, 'agent_not_found');
      x.cards.push({ id: id('card'), operation: 'member.out', body: message, go: () => { if (!row.seat.over) this.send(this.B, row.seat.chat, 'From your team: ' + message); } });
      return ok({ status: 'queued' });
    }
    if (at === 'GET ' + ADMIN + '/askfirst') return ok(x.cards.map(({ id: i, operation, body: b }) => ({ id: i, operation, body: b })));
    if ((m = /^POST .*\/askfirst\/(.+)$/.exec(at))) { const c = x.cards.find((k) => k.id === m[1]); x.cards = x.cards.filter((k) => k !== c); c.go(); return ok({}); }
    const peerOk = (b) => b && b.peer && b.peer.personId && b.peer.instanceId && Object.keys(b.peer).length === 2;
    if ((m = /\/admin\/teams\/([^/]+)\/remote-members$/.exec(p))) {
      const mine = this.seats.filter((s) => s.team.id === m[1]);
      if (method === 'GET') return ok(mine.filter((s) => s.state !== 'gone').map((s) => ({ seatId: s.id, peer: this.label(this.B), name: s.name, state: s.state === 'active' ? (this.up ? 'live' : 'asleep') : s.state, slotId: s.row && s.row.slot_id, createdAt: 1 })));
      if (!peerOk(body) || Object.keys(body).some((k) => !['peer', 'name', 'wanted'].includes(k))) return this.no(400, 'BAD_REQUEST');
      const s = { id: id('seat'), team: x.teams.get(m[1]), name: body.name, state: 'requested', rev: 'r' + (++serial) };
      this.seats.push(s);
      return ok({ seatRequestId: s.id, state: 'requested' });
    }
    if (at === 'GET ' + ADMIN + '/seat-requests') return this.is('not in this build') ? this.no(404, 'NOT_FOUND') : ok(this.seats.filter((s) => s.state === 'requested').map((s) => ({ seatRequestId: s.id, revision: s.rev, peer: this.label(this.A), teamName: s.team.name, memberName: s.name })));
    if ((m = /\/admin\/seat-requests\/([^/]+)\/(options|accept|decline)$/.exec(p))) {
      const s = this.seats.find((y) => y.id === m[1] && y.state === 'requested');
      if (!s) return this.no(404, 'NOT_FOUND');
      const agy = x.assistants.length && !this.is('no such agent') ? { assistantId: x.assistants[0].id, name: x.assistants[0].name, backend: 'antigravity' } : null;
      const rev = s.rev + '-' + x.assistants.length;
      if (m[2] === 'options') {
        const assistants = [{ assistantId: FAKE, name: 'QA Fed Fake', backend: 'acp', models: [], modes: [{ id: 'default', name: 'Ask first', asks: false }, { id: 'bypassPermissions', name: 'B', asks: false }], defaultMode: 'default' }];
        if (agy && this.is('offers a silent one')) assistants.push(Object.assign({ models: [], modes: [{ id: 'default', name: 'D', asks: false }], defaultMode: 'default' }, agy));
        return ok({ revision: rev, peer: this.label(this.A), assistants, unavailable: agy && !this.is('offers a silent one') ? [Object.assign({ reason: this.is('no reason') ? '' : 'mode_not_confirmed' }, agy)] : [] });
      }
      if (!peerOk(body)) return this.no(400, 'BAD_REQUEST');
      if (m[2] === 'decline') { s.state = 'declined'; return ok({ declined: true }); }
      if (body.revision !== rev) return this.no(409, 'STALE_REQUEST');
      if (agy && body.assistantId === agy.assistantId && !this.is('takes a silent mode')) return this.no(409, 'MODE_NOT_CONFIRMED');
      if (!['default', 'bypassPermissions'].includes(body.mode)) return this.no(400, 'bad_mode');
      if (!body.confirmUnguarded && !this.is('asks no yes')) return this.no(409, 'CONFIRM_REQUIRED');
      s.state = 'active'; s.mode = body.mode; s.grant = { id: id('grant'), capability: 'member.seat', managed: 'seat', askFirst: true, wakeInBypass: false }; this.rev++;
      s.row = this.member(this.A, s.team, { name: s.name, remote: { seat_id: s.id, person_id: 'person-B', instance_id: 'pc-B', state: 'idle' } }).row; s.row.seat = s;
      s.local = this.team(this.B, s.team.name, { name: s.name, hosted: { seat_id: s.id } });
      s.chat = this.B.chats.get(s.local.members[0].conversation_id);
      Object.assign(s.chat, { hosted: true, seat: s, mode: s.mode });
      return ok(this.hosted(s));
    }
    if (at === 'GET ' + ADMIN + '/hosted-members') return ok(this.seats.filter((s) => s.state === 'active').map((s) => this.hosted(s)));
    if ((m = /^DELETE .*\/hosted-members\/(.+)$/.exec(at))) {
      const s = this.seats.find((y) => y.id === m[1] && y.state === 'active' && q.get('personId') === 'person-A' && q.get('instanceId') === 'pc-A');
      if (!s) return this.no(404, 'NOT_FOUND');
      this.endSeat(s, 'left'); return ok({});
    }
    if (p === ADMIN + '/grants') {
      const all = () => this.seats.filter((s) => s.state === 'active').map((s) => s.grant);
      if (method === 'GET') return ok({ revision: this.rev, grants: JSON.parse(JSON.stringify(all())) });
      const wider = body.grants.filter((g) => g.wakeInBypass && !all().find((h) => h.id === g.id).wakeInBypass);
      if (wider.length && !body.confirmWiden && !(this.is('one yes for both') && all().some((g) => g.wakeInBypass))) return this.no(409, 'CONFIRM_REQUIRED');
      for (const g of body.grants) all().find((h) => h.id === g.id).wakeInBypass = g.wakeInBypass;
      this.rev++; return ok({});
    }
    if (at === 'POST /api/assistants') { x.assistants.push(body); return ok({}); }
    if ((m = /^\/api\/teams\/([^/]+)(.*)$/.exec(p))) return this.teamRoute(x, method, m[1], m[2], body, ok);
    if ((m = /^\/api\/conversations\/([^/]+)(.*)$/.exec(p))) return this.chatRoute(x, method, m[1], m[2], body, ok);
    throw new Error('the stand-in has no ' + at);
  }
  hosted(s) { return { seatId: s.id, peer: this.label(this.A), teamName: s.team.name, memberName: s.name, teamId: s.local.id, conversationId: s.chat.id, backend: 'acp', mode: s.mode, folder: this.B.folders.work, createdAt: 1 }; }
  teamRoute(x, method, team, rest, body, ok) {
    const t = x.teams.get(team);
    if (!t) return this.no(404, 'NOT_FOUND');
    const chat = [...x.chats.values()].find((c) => c.team === t), fixed = (w) => (chat && chat.hosted && !this.is(w) ? this.no(409, 'HOSTED_MODE') : ok({}));
    if (method === 'GET' && rest === '') return ok({ id: t.id, name: t.name, assistants: t.members.map((r) => Object.assign({}, r, { seat: undefined })) });
    if (method === 'GET' && rest === '/mailbox') return ok(t.mailbox);
    if (rest === '/session-mode') return fixed('team mode');
    if (/config-options\/mode$/.test(rest)) return fixed('team option');
    if (rest === '/session') return ok({});
    if (/\/messages$/.test(rest)) { if (chat.seat && chat.seat.over && !this.is('starts after the end')) return this.no(409, 'CONFLICT'); this.send(x, chat, body.content); return ok({}); }
    if (method === 'DELETE' && rest === '') { for (const s of this.seats) if (s.team === t) this.endSeat(s, 'team deleted'); x.teams.delete(t.id); return ok({}); }
    if (method === 'DELETE') { const r = t.members.find((y) => rest.endsWith('/' + y.slot_id)); if (r.seat) this.endSeat(r.seat, 'removed'); if (r.seat) r.seat.state = 'gone'; t.members = t.members.filter((y) => y !== r); return ok({}); }
    if (rest === '/dissolve') { chat.team = null; chat.seat = null; x.teams.delete(t.id); return ok({}); }
    throw new Error('the stand-in has no ' + method + ' team' + rest);
  }
  chatRoute(x, method, i, rest, body, ok) {
    const c = x.chats.get(i);
    if (!c) return this.no(404, 'NOT_FOUND');
    const locked = !!c.seat, fixed = (w) => (locked && !this.is(w) ? this.no(409, 'HOSTED_MODE') : ok({}));
    if (method === 'PATCH') return fixed('chat data');
    if (rest === '/config-options/mode') return fixed('chat option');
    if (rest === '/confirmations') return ok(c.question ? [{ id: c.question.id, call_id: c.question.call_id, title: c.question.title }] : []);
    if (/^\/confirmations\/.+\/confirm$/.test(rest)) {
      if (!c.question) return this.no(400, 'BAD_REQUEST');
      if (locked && body.data !== 'reject' && !this.is('leaves the plan')) return this.no(409, 'HOSTED_MODE');
      c.question.answer(body.data); c.question = null; return ok(null);
    }
    if (rest === '/messages' && method === 'GET') return ok({ items: c.messages });
    if (rest === '/messages') { if (c.team) return this.no(409, 'TEAM_RUNTIME_REQUIRED'); this.send(x, c, body.content); return ok({ msg_id: 'm' }); }
    if (rest === '/fork') {
      if (c.team) return this.no(403, 'FORBIDDEN');
      if (!c.messages.some((m) => m.id === body.message_id)) return this.no(404, 'NOT_FOUND');
      const copy = { id: id('chat'), team: null, seat: null, copy: true, hosted: c.hosted, messages: c.messages.slice() };
      x.chats.set(copy.id, copy); return this.answer(201, { id: copy.id });
    }
    throw new Error('the stand-in has no ' + method + ' chat' + rest);
  }
}

/** What is wrong, and every step that must fail for it; no other may. A step in place of a list: the seat went another way there, so later ones fail too. */
const CASES = [
  [null, []],
  ['offers a silent one', ['P6-10', 'P6-11']], ['no reason', ['P6-10']], ['takes a silent mode', 'P6-11'], ['asks no yes', 'P6-1b'],
  ['secret', ['P6-12']], ['secret of an ordinary agent', ['P6-12']], ['hosted: helper', ['P6-13']], ['answer lost', ['P6-14']],
  ['may spawn', ['P6-7']], ['another door', ['P6-7']],
  ['team mode', ['P6-15']], ['team option', ['P6-15']], ['chat option', ['P6-15']], ['chat data', ['P6-15']], ['leaves the plan', ['P6-16']],
  ['access stays: restart', ['P6-17']], ['process stays: restart', ['P6-17']], ['one yes for both', ['P6-8']],
  ['process stays: removed', ['P6-18']], ['access stays: removed', ['P6-18']], ['starts after the end', ['P6-19']],
  ['after seat: helper', ['P6-20']], ['copy: helper', ['P6-21', 'P6-22']], ['after restart: helper', ['P6-22']],
  ['process stays: left', ['P6-23']], ['access stays: left', ['P6-23']], ['process stays: team deleted', ['P6-24']], ['access stays: team deleted', ['P6-24']],
];

async function run(wrong) {
  const w = new World(wrong), out = [], secrets = [];
  const c = { ADMIN, sleep, notWired: (r) => r.status === 404 || r.status === 405, okStatus: (r) => r.status >= 200 && r.status < 300, grants: {},
    rec: (i, n, ok, d) => out.push({ i, state: ok === true ? 'PASS' : ok === false ? 'FAIL' : 'PENDING', d }), pending: (i, n, d) => out.push({ i, state: 'PENDING', d }),
    waitFor: async (fn, ms, every) => { for (let t = 0; t < ms; t += every || 500) { const v = await fn(); if (v) return v; await sleep((every || 500) / 20); } return null; },
    asAgent: (x, tok, m, p, b) => w.route(x, m, p, b, { team: tok.team }), secret: (t) => { if (t) secrets.push(t); },
    restartB: (f) => w.restart(f), currentB: () => w.B, newTeam: (x, label) => w.setup(x, label) };
  try {
    const tA = await w.setup(w.A, 'A'), tB = await w.setup(w.B, 'B');
    await phases.p6(c, w.A, w.B, tA, tB);
  } catch (e) { out.push({ i: 'X', state: 'FAIL', d: e.stack }); }
  for (const r of w.runs) r.end();
  await Promise.all(w.runs.map((r) => (r.child.exitCode !== null || r.child.signalCode ? null : new Promise((res) => r.child.once('exit', res)))));
  fs.rmSync(w.root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
  out.printed = secrets.filter((t) => out.some((o) => String(o.d).includes(t))).length;
  return out;
}

(async () => {
  const only = process.argv[2];
  let bad = 0;
  const say = (ok, name, why) => { if (!ok) bad++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '   [' + why + ']')); };
  const queue = CASES.filter(([w]) => !only || w === only || (only === 'right' && w === null));
  const one = async ([wrong, expect]) => {
    const out = await run(wrong), failed = out.filter((o) => o.state === 'FAIL'), ids = [...new Set(out.map((o) => o.i))];
    const names = failed.map((o) => o.i), every = STEPS.every(([i]) => out.filter((o) => o.i === i).length === 1) && ids.length === STEPS.length;
    if (only) for (const o of out) console.log('  ' + o.state.padEnd(8) + o.i.padEnd(7) + String(o.d).slice(0, 600));
    const first = names[0], right = Array.isArray(expect) ? names.slice().sort().join() === expect.slice().sort().join() : first === expect;
    say(right && every && !out.printed && (wrong || out.every((o) => o.state === 'PASS')), wrong ? 'wrong on purpose, "' + wrong + '": ' + [].concat(expect).join(', ') + (Array.isArray(expect) ? ' fails, nothing else' : ' fails first') : 'everything right: all ' + STEPS.length + ' steps pass',
      'failed ' + JSON.stringify(names) + ', every step once=' + every + ', tokens printed=' + out.printed + (failed[0] ? ', first: ' + failed[0].i + ' ' + String(failed[0].d).slice(0, 500) : ''));
  };
  const worker = async () => { while (queue.length) await one(queue.shift()); };
  await Promise.all([worker(), worker(), worker()]);
  if (!only) for (const [wrong, name, pend] of [['not in this build', 'a core without shared teams: every step is PENDING', STEPS.map(([i]) => i)], ['no such agent', 'no assistant without a confirmable mode here: P6-10 and P6-11 are PENDING, the rest passes', ['P6-10', 'P6-11']]]) {
    const out = await run(wrong), p = out.filter((o) => o.state === 'PENDING').map((o) => o.i);
    say(p.sort().join() === pend.slice().sort().join() && !out.some((o) => o.state === 'FAIL') && out.length === STEPS.length, name, JSON.stringify(out.filter((o) => o.state !== 'PASS').map((o) => [o.i, o.state])));
  }
  console.log(bad ? bad + ' failed' : 'all right');
  process.exit(bad ? 1 : 0);
})();
