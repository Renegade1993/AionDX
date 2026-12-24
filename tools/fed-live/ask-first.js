'use strict';
/**
 * fed-live/ask-first.js - P2-W: a team that asks first gets another person's message, and its lead hands the work to a worker. That worker has
 * to ask too, however its process came up: for the first time, or after the lead cleared its context in the same turn. P2-WA: a team with an
 * Aion CLI member never counts as asking first, so the message waits, and the team's page says why.
 *
 * Real Claude Code through the launcher of the stage under test, against fake-anthropic.js: a made-up key, no sign-in, nothing paid. The stand-in
 * holds the lead's turn open, and meanwhile the lead's own team tools are called with the lead's own runtime token. The worker's model then asks
 * for a command that writes a file. Whether the worker asks is seen three ways: the mode its process was started in, the card in its chat, and
 * the file, which may be there only after the card was allowed.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const api = require('./fake-anthropic');
const { launcher, claudeExe } = require('./file-mentions');

/** Runs before each claude: notes the mode it is started in, and the agent's own token, which only this run's folder ever holds. */
const RECORDER = `'use strict';
const fs = require('fs'), path = require('path'), a = process.argv.slice(3), E = (k) => process.env['AIONDX_' + k] || process.env['AIONUI_' + k] || '';
const conv = E('CONVERSATION_ID'), i = a.lastIndexOf('--permission-mode');
if (conv && E('RUNTIME_TOKEN')) fs.appendFileSync(path.join(process.argv[2], conv + '.jsonl'), JSON.stringify({ mode: a.includes('--dangerously-skip-permissions') ? 'bypassPermissions' : i >= 0 ? a[i + 1] : null,
  resumed: a.includes('--resume'), token: E('RUNTIME_TOKEN'), userId: E('USER_ID'), conversationId: conv, names: process.env.AIONDX_RUNTIME_TOKEN ? 'aiondx' : 'aionui' }) + '\\n');
`;

/** h: { V1, addr, putGrants, rowsOf, show, teamTool } of phases.js. */
async function run(c, A, B, tA, h) {
  const N = {
    'P2-W1': 'a team that asks first counts as asking, and A\'s message wakes its lead (real Claude Code, stand-in API)',
    'P2-W2': 'a worker that never had a turn gets work from the lead on A\'s message: its Claude starts in "default"',
    'P2-W3': 'and its first command brings a card; the command runs only after it was allowed',
    'P2-W4': 'the lead clears a worker\'s context in that turn and gives it work: its Claude starts in "default" again',
    'P2-W5': 'and its first command brings a card; the command runs only after it was allowed',
    'P2-W6': 'a lead that never had a turn, in a team set to ask first, is woken by A\'s message: it starts in "default", and its first command brings a card',
    'P2-W7': 'a lead schedules a job for its own chat in that turn, which is allowed on its card: its next command brings a card again',
    'P2-WA1': 'a team with an Aion CLI member, set to ask first: A\'s message waits and doesn\'t wake the lead',
    'P2-WA2': 'and the team\'s page says why it waits',
  };
  const done = new Set(), rec = (id, ok, d) => { done.add(id); c.rec(id, N[id], !!ok, d); };
  const key = B.name + '>' + A.name, before = c.grants[key] || [], out = A.name + '>' + B.name;
  let server = null, own = null;
  try {
    const exe = claudeExe();
    if (!exe) throw new Error('no Claude Code on this PC');
    const version = String(spawnSync(exe, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 60000 }).stdout || '').trim();
    const list = h.rowsOf(c, await B.S('GET', '/api/agents/management')), aion = list.find((a) => a.backend === 'aionrs' || a.agent_type === 'aionrs' || a.type === 'aionrs');
    own = list.find((a) => a.backend === 'claude');
    if (!own) throw new Error('no Claude agent on B');
    server = await api.open();
    const l = launcher(B, c.stage, exe, server.port, false), starts = path.join(B.folders.base, 'claude-starts');
    fs.mkdirSync(starts, { recursive: true });
    const js = path.join(path.dirname(l.cmd), 'recorder.js');
    fs.writeFileSync(js, RECORDER);
    fs.writeFileSync(l.cmd, fs.readFileSync(l.cmd, 'utf8').replace('SETLOCAL\r\n', () => `SETLOCAL\r\n"${process.execPath}" "${js}" "${starts}" %* <NUL\r\n`));
    const o = await B.S('PUT', '/api/agents/' + own.id + '/overrides', { command_override: l.cmd });
    if (!c.okStatus(o)) throw new Error('the launcher was refused: ' + h.show(o));   // else the user's own Claude would start
    const startsOf = (conv) => { const f = path.join(starts, conv + '.jsonl'); if (fs.existsSync(f)) { const r = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x)); if (c.secret) for (const x of r) c.secret(x.token); return r; } return []; };
    const assistant = async (id, agent) => { const r = await B.S('POST', '/api/assistants', { id, name: id, agent_id: agent.id }); if (!c.okStatus(r)) throw new Error('assistant ' + id + ': ' + h.show(r)); };
    await assistant('qa-fed-ask', own);
    if (!(c.grants[out] || []).some((g) => g.capability === 'msg.out')) await h.putGrants(c, A, B, (c.grants[out] || []).concat([{ capability: 'msg.out', scope: [tA.teamId], askFirst: false }]));
    const member = (name, role, id) => ({ assistant_id: id || 'qa-fed-ask', name, role, model: '' });

    /** The user writes to a worker, so that it runs, and then picks "ask first" for this one worker. */
    const starts1 = async (id, w, text) => {
      await B.S('POST', '/api/teams/' + id + '/agents/' + w.slot_id + '/messages', { content: text });
      await c.waitFor(() => reached(text), 60000, 500);
      const url = '/api/teams/' + id + '/conversations/' + encodeURIComponent(w.conversation_id) + '/config-options/mode';
      return c.waitFor(async () => { const r = await B.S('PUT', url, { value: 'default' }); return c.okStatus(r) ? r : null; }, 20000, 1000);
    };
    /** A team in "default", and A allowed to write to it. No override for a team that runs without asking. `asleep`: the lead has had no turn yet. */
    const team = async (name, workers, prepare, asleep) => {
      const t = await B.S('POST', '/api/teams', { name, agents: [member('Lead Ask', 'lead')].concat(workers) });
      if (!t.data || !t.data.id) throw new Error('team: ' + h.show(t));
      const id = t.data.id, all = t.data.assistants || [];
      const s = await B.S('POST', '/api/teams/' + id + '/session', {});
      // as a user does it: the lead runs, then the team is switched. The answer is 200 even while Claude can't switch yet, so until the lead is in it
      if (!asleep) {
        const hi = 'qa ask first, the user writes to the lead ' + Date.now();
        await B.S('POST', '/api/teams/' + id + '/agents/' + all[0].slot_id + '/messages', { content: hi });
        await c.waitFor(() => reached(hi), 40000, 250);
      }
      const guard = () => B.S('GET', c.ADMIN + '/teams/' + encodeURIComponent(id) + '/guard');
      const m = await c.waitFor(async () => { const r = await B.S('POST', '/api/teams/' + id + '/session-mode', { mode: 'default' }); await c.sleep(1000); const g = ((await guard()).data || {}).members || []; return c.okStatus(r) && g[0] && g[0].mode === 'default' ? r : null; }, 40000, 1000);
      if (prepare) await prepare(id, all);
      await h.putGrants(c, B, A, (c.grants[key] || []).concat([{ capability: 'msg.in', scope: [id], askFirst: false }]));
      const to = h.addr(B, 'team', id);
      await c.waitFor(async () => h.rowsOf(c, await c.asAgent(A, tA.tok, 'GET', h.V1 + '/peers')).some((p) => (p.sendTo || []).includes(to)), 30000, 1000);
      const g = await guard();
      return { id, all, to, guard: g.data || {}, show: 'session ' + s.status + ' mode ' + (m && m.status) + ' guard ' + String(g.text).slice(0, 420) };
    };
    const send = (t, text) => c.asAgent(A, tA.tok, 'POST', h.V1 + '/send', { to: t.to, text });
    const reached = (text) => server.bodies.some((b) => b.includes(text));

    /** The first open card of a chat that isn't one of `old`. The route gives its title, "Bash", but not the command. */
    const cardOf = async (conv, old) => h.rowsOf(c, await B.S('GET', '/api/conversations/' + encodeURIComponent(conv) + '/confirmations')).find((k) => !(old || []).includes(k.id)) || null;
    /** What the user's "allow once" does. */
    const allow = async (conv, card) => {
      const yes = (card.options || []).find((k) => /allow|yes|once/i.test(JSON.stringify(k)) && !/always|deny|reject|\bno\b/i.test(JSON.stringify(k)));
      return yes ? B.S('POST', '/api/conversations/' + encodeURIComponent(conv) + '/confirmations/' + encodeURIComponent(card.callId || card.call_id) + '/confirm', { msg_id: card.id, data: yes.value }) : { status: 'no such option: ' + JSON.stringify(card.options).slice(0, 300) };
    };
    /** One worker gets a command to run from the lead: how did its Claude start, did a card come, and did the file wait for it? */
    const work = async (t, tok, w, before) => {
      const n = startsOf(w.conversation_id).length, file = 'qa-ran-' + w.slot_id.slice(-6) + '-' + Date.now() + '.txt';
      const extra = ((await B.S('GET', '/api/conversations/' + encodeURIComponent(w.conversation_id))).data || {}).extra || {};
      if (!extra.workspace || !path.resolve(extra.workspace).toLowerCase().startsWith(path.resolve(B.folders.base).toLowerCase() + path.sep)) return { why: 'the worker\'s folder is not in the throwaway profile' };
      const ran = () => fs.existsSync(path.join(extra.workspace, file));
      const first = before ? await before() : null;
      const s = await h.teamTool(c, B, { tok }, 'team_send_message', { to: w.slot_id, message: 'QA_RUN_COMMAND ' + file + ' please' });
      const card = await c.waitFor(async () => (ran() ? { none: true } : cardOf(w.conversation_id)), 60000, 250);
      const carded = !!card && !card.none;
      if (carded) await c.sleep(2000);
      const early = ran();
      const mine = startsOf(w.conversation_id).slice(n), after = ((await B.S('GET', c.ADMIN + '/teams/' + encodeURIComponent(t.id) + '/guard')).data || {}).members || [];
      const now = after.find((m) => m.slotId === w.slot_id) || {};
      const a = carded ? await allow(w.conversation_id, card) : null;
      const later = carded && !!(await c.waitFor(() => ran(), 20000, 250));
      return { carded, early, later, fresh: mine.length > 0 && mine.every((x) => !x.resumed), inDefault: mine.length > 0 && mine.every((x) => x.mode === 'default') && now.mode === 'default',
        show: (first ? first + ' | ' : '') + 'send ' + s.status + ' | started in ' + JSON.stringify(mine.map((x) => x.mode + (x.resumed ? ' (resumed)' : ''))) + ', now ' + now.mode + ' | card=' + carded + (a ? ' allowed ' + a.status : '') + ' | the work reached the model=' + reached(file) + ' | command ran before=' + early + ' after=' + later };
    };

    const t = await team('Fed ask first', [member('New worker', 'teammate'), member('Busy worker', 'teammate')], (id, all) => starts1(id, all.find((m) => m.name === 'Busy worker'), 'qa ask first, a turn of its own ' + Date.now()));
    const [lead, fresh, busy] = ['Lead Ask', 'New worker', 'Busy worker'].map((n) => t.all.find((m) => m.name === n));
    const text = 'QA_HOLD qa ask first ' + Date.now(), s = await send(t, text);
    const woke = await c.waitFor(() => reached(text), 60000, 500), tok = startsOf(lead.conversation_id).pop();
    rec('P2-W1', t.guard.guarded === true && c.okStatus(s) && woke && tok && !startsOf(fresh.conversation_id).length && startsOf(busy.conversation_id).length,
      version + ' | ' + t.show + ' | send ' + s.status + ' woke the lead=' + !!woke + ' its token=' + !!tok + ' | earlier starts: new worker ' + startsOf(fresh.conversation_id).length + ', busy worker ' + startsOf(busy.conversation_id).length);
    if (woke && tok) {
      const one = await work(t, tok, fresh);
      rec('P2-W2', one.fresh && one.inDefault, one.why || one.show);
      rec('P2-W3', one.carded && !one.early && one.later, one.why || one.show);
      const two = await work(t, tok, busy, async () => { const r = await h.teamTool(c, B, { tok }, 'team_clear_agent_context', { slot_id: busy.slot_id }); return 'cleared ' + r.status + ' ' + (/"?reset_status\\*"?:\s*\\*"?(\w+)/.exec(r.text) || [, String(r.text).slice(0, 160)])[1]; });
      const held = server.held();
      rec('P2-W4', two.fresh && two.inDefault && held > 0, two.why || two.show + ' | the lead\'s turn still open=' + (held > 0));
      rec('P2-W5', two.carded && !two.early && two.later, two.why || two.show);
    }
    server.release();
    const z = await team('Fed ask first, asleep', [], null, true), zl = z.all[0], hello = 'QA_RUN_COMMAND qa-lead-' + Date.now() + '.txt please', zs = await send(z, hello);
    const card = await c.waitFor(() => cardOf(zl.conversation_id), 30000, 500);
    const modes = startsOf(zl.conversation_id).map((x) => x.mode);
    rec('P2-W6', c.okStatus(zs) && reached(hello) && modes.length && modes.every((m) => m === 'default') && card, z.show + ' | send ' + zs.status + ' reached the model=' + reached(hello) + ' | started in ' + JSON.stringify(modes) + ' | card=' + !!card);

    // The lead's Claude is started again first, so that the check covers one that came up in "default" by itself.
    let restarted = null;
    const y = await team('Fed ask first, a job', [], async (id, all) => {
      const n = startsOf(all[0].conversation_id).length;
      restarted = await B.S('POST', '/api/teams/' + id + '/agents/' + all[0].slot_id + '/runtime/restart', {});
      await c.waitFor(() => startsOf(all[0].conversation_id).length > n, 40000, 250);
      await c.sleep(2000);
    }), yl = y.all[0], next = 'qa-after-job-' + Date.now() + '.txt', ys = await send(y, 'QA_JOB_FIRST ' + next + ' please');
    const jc = await c.waitFor(() => cardOf(yl.conversation_id), 40000, 250);
    const ja = jc ? await allow(yl.conversation_id, jc) : null, ws = (((await B.S('GET', '/api/conversations/' + encodeURIComponent(yl.conversation_id))).data || {}).extra || {}).workspace || '';
    const wrote = () => fs.existsSync(path.join(ws, next));
    const nc = ja && await c.waitFor(async () => (wrote() ? { none: true } : cardOf(yl.conversation_id, [jc.id])), 40000, 250);
    if (nc && !nc.none) await c.sleep(2000);
    const jobs = h.rowsOf(c, await B.S('GET', '/api/cron/jobs')).length, before2 = wrote();
    rec('P2-W7', c.okStatus(restarted) && jc && jobs > 0 && nc && !nc.none && !before2, 'restart ' + restarted.status + ' starts ' + JSON.stringify(startsOf(yl.conversation_id).map((x) => x.mode + (x.resumed ? ' (resumed)' : ''))) + ' ' + y.show.replace(/.* guard/, 'guard') + ' | send ' + ys.status + ' reached the model=' + reached(next) + ' | card for the job=' + !!jc + ' allowed ' + (ja && ja.status) + ' | jobs ' + jobs + ' | card for the next command=' + !!(nc && !nc.none) + ' | it ran without one=' + before2);

    if (!aion) throw new Error('no Aion CLI agent on B: ' + JSON.stringify(list.map((a) => a.backend)));
    await assistant('qa-fed-aion', aion);
    const pr = await B.S('POST', '/api/providers', { platform: 'anthropic', name: 'QA stand-in', base_url: 'http://127.0.0.1:' + server.port, api_key: 'made-up-key', models: ['claude-test-1'] });
    const u = await team('Fed ask first, Aion CLI', [Object.assign(member('Aion worker', 'teammate', 'qa-fed-aion'), { model: 'claude-test-1' })], (id, all) => starts1(id, all.find((m) => m.name === 'Aion worker'), 'qa ask first, Aion CLI runs ' + Date.now()));
    const words = 'qa ask first, with Aion CLI ' + Date.now(), r = await send(u, words), id = r.data && r.data.msgId;
    let row = null;
    await c.waitFor(async () => { row = h.rowsOf(c, await B.S('GET', c.ADMIN + '/inbound?team=' + encodeURIComponent(u.id))).find((m) => m.msgId === id) || row; return reached(words) || (row && row.waiting); }, 30000, 500);
    if (!reached(words)) await c.waitFor(() => reached(words), 8000, 500);   // waiting must last
    rec('P2-WA1', c.okStatus(r) && !!row && row.waiting === 'bypass' && !reached(words), 'provider ' + pr.status + ' | ' + u.show + ' | send ' + r.status + ' | waiting=' + JSON.stringify(row && row.waiting) + ' | woke the lead=' + reached(words));
    const read = `(() => { const s = document.querySelector('.aiondx-fedt-toggle'), r = document.querySelector('[data-testid="fed-inbound-${id}"]'); if (s && !r && s.getAttribute('aria-expanded') !== 'true') s.click(); return r ? r.textContent : ''; })()`;
    await B.app.js('location.hash = ' + JSON.stringify('#/team/' + u.id) + '; 0');
    const says = await c.waitFor(async () => { const v = await B.app.js(read); return typeof v === 'string' && v ? v : null; }, 40000, 500);
    rec('P2-WA2', !!says && /waiting: /.test(says) && /without asking|never (?:counts?|asks?)|Aion CLI/i.test(says), JSON.stringify(says));
  } catch (e) {
    for (const id of Object.keys(N)) if (!done.has(id)) rec(id, false, 'not run: ' + e.message);
  } finally {
    for (const id of Object.keys(N)) if (!done.has(id)) rec(id, false, 'not run');
    if (server) { server.release(); await server.close(); }
    const back = await h.putGrants(c, B, A, before), o = own ? await B.S('PUT', '/api/agents/' + own.id + '/overrides', { command_override: '' }) : { status: 0 };
    c.rec('P2-WZ', 'B\'s permissions are back to what they were', c.okStatus(back), 'grants ' + back.status + ' launcher ' + o.status);
  }
}
module.exports = { run };
