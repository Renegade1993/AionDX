/**
 * fed-live/intro.js - one person's new PC is introduced to that person's other PC (DESIGN-new-pc-introduction.md, and the
 * acceptance check that goes with it). Loopback, at most three throwaway profiles at a time:
 *   A holds the person key, B is the person's second PC, C is the newcomer; D, at the end, is somebody else.
 * B and C never compare words with each other, so everything they know of each other came through A.
 */
'use strict';
const admin = require('./admin.js');

/** h: the harness's own helpers (tools\test-live-federation.js). */
module.exports = async function intro(h) {
  const { rec, waitFor, sleep, ADMIN, okStatus, peerList, peerRow, refusals, open, close, join, pairOther, setupTeam, asAgent } = h;
  const id = (x) => x.status.instance.id, person = (x) => x.status.instance.personId;
  const them = (y) => ({ instanceId: id(y), personId: person(y) });
  const activate = (x, y) => admin.activate(x, ADMIN, them(y));
  /** An agent's try, with the right revision, so only the human-only gate can refuse it. */
  const agentActivates = async (x, y, by) => { const p = await x.S('GET', admin.instancePath(ADMIN, them(y), 'activation')); return asAgent(x, by, 'POST', admin.instancePath(ADMIN, them(y), 'activate'), { revision: p.data && p.data.revision }); };
  const brief = (p) => (p ? p.label + ' ' + p.status + ' ' + p.presence + (p.samePerson ? ' own' : ' OTHER PERSON') : 'not listed');
  const rows = async (x, y) => [await peerRow(x, y), await peerRow(y, x)];
  /** Watches for ms: the last rows, and whether either ever showed the other online or stopped matching `ok`. */
  const holds = async (x, y, ok, ms) => { let r = null; for (let t = 0; t < ms; t += 2000) { r = await rows(x, y); if (!ok(r)) return { ok: false, r }; await sleep(2000); } return { ok: !!r, r }; };
  const show = (r) => (r || []).map(brief).join(' | ');
  const names = { 'I-3': 'B and C, introduced through A, each list the other as pending: same person, not online', 'I-4': 'pending survives a restart of B and never becomes a session by itself',
    'I-5': 'C is renamed (a new certificate): B shows the new name and C stays pending', 'I-6': 'an agent on B can\'t activate C (403); C stays pending',
    'I-7': 'B activates C, with the preview it was shown and not with an old one (STALE_PREVIEW): C still has B pending, refuses B\'s handshake, and neither is online', 'I-8': 'C activates B too: now both are online',
    'I-9': 'B unpairs C: C does not come back on B, not through A and not after a restart', 'I-10': 'somebody else who pairs with A is told of A only, not of the person\'s other PCs' };
  const skip = (from, why) => { for (const k of Object.keys(names).slice(from)) rec(k, names[k], false, 'not run: ' + why); };

  const A = await open('A');
  let B = await open('B');
  if (!(await join('I-1', A, B, true))) return skip(0, 'A and B did not pair as one person');
  const C = await open('C');
  if (!(await join('I-2', A, C, false))) return skip(0, 'A and C did not pair as one person');

  const pend = (r) => r.every((p) => p && p.status === 'pending' && p.samePerson === true && p.presence !== 'online' && p.personId === person(A));
  const first = await waitFor(async () => { const r = await rows(B, C); return pend(r) ? r : null; }, 90000, 2000);
  rec('I-3', names['I-3'], !!first, 'C on B, B on C: ' + show(first || (await rows(B, C))));
  if (!first) return skip(1, 'nobody was introduced');

  const st = B.status;
  await close(B); B = await open('B', true); B.status = st;
  const kept = await holds(B, C, pend, 20000);
  rec('I-4', names['I-4'], kept.ok, show(kept.r));

  const label = 'QA-C renamed';
  const rn = await C.S('PUT', ADMIN + '/settings', { label });
  const renamed = await waitFor(async () => { const r = await rows(B, C); return r[0] && r[0].label === label ? r : null; }, 90000, 2000);
  rec('I-5', names['I-5'], okStatus(rn) && !!renamed && pend(renamed), 'rename ' + rn.status + ' ' + show(renamed || (await rows(B, C))));

  const team = await setupTeam(B, 'B');
  const byAgent = await agentActivates(B, C, team.tok);
  const still = await holds(B, C, pend, 6000);
  rec('I-6', names['I-6'], byAgent.status === 403 && !!byAgent.json && byAgent.json.code === 'HUMAN_ONLY_ROUTE' && still.ok, byAgent.status + ' ' + ((byAgent.json && byAgent.json.code) || '') + ' ' + show(still.r));

  const before = refusals(C).length;
  const { r: a1, preview, stale } = await activate(B, C);
  const old = !!preview && stale.status === 409 && admin.code(stale) === 'STALE_PREVIEW';
  const half = (r) => r[0] && r[1] && r[0].status === 'active' && r[1].status === 'pending' && r.every((p) => p.presence !== 'online');
  const one = okStatus(a1) ? await holds(B, C, half, 30000) : { ok: false, r: await rows(B, C) };
  const refused = refusals(C).slice(before);
  rec('I-7', names['I-7'], old && okStatus(a1) && one.ok && refused.length > 0, 'activate ' + a1.status + ' an old preview ' + (stale ? stale.status + ' ' + admin.code(stale) : 'not tried') + ' ' + show(one.r) + ' | C log: ' + (refused.pop() || 'no refusal'));

  const { r: a2 } = await activate(C, B);
  const on = await waitFor(async () => { const r = await rows(B, C); return r.every((p) => p && p.status === 'active' && p.presence === 'online') ? r : null; }, 90000, 2000);
  rec('I-8', names['I-8'], one.ok && okStatus(a2) && !!on, 'activate ' + a2.status + ' ' + show(on || (await rows(B, C))));

  const del = await B.S('DELETE', ADMIN + '/peers/' + encodeURIComponent(id(C)) + '?personId=' + encodeURIComponent(person(C)));
  const absent = async (ms) => { for (let t = 0; t < ms; t += 2000) { const l = await peerList(B); if (!l || l.some((p) => p.instanceId === id(C))) return false; await sleep(2000); } return true; };
  const gone1 = okStatus(del) && (await absent(30000));
  await close(B); B = await open('B', true); B.status = st;
  // only once B talks to A again could A have told it anew
  const linked = await waitFor(async () => { const p = await peerRow(B, A); return p && p.presence === 'online' ? p : null; }, 60000, 1500);
  const gone2 = !!linked && (await absent(30000));
  rec('I-9', names['I-9'], !!on && gone1 && gone2, 'unpair ' + del.status + ' stayed away=' + gone1 + ' after the restart, with A online=' + !!linked + ': ' + gone2 + ' | B on C: ' + brief(await peerRow(C, B)));

  await close(B);
  const D = await open('D');
  const paired = await pairOther(A, D);
  let worst = [];
  if (paired) for (let t = 0; t < 30000; t += 2000) { const l = (await peerList(D)) || []; if (l.length > worst.length) worst = l; await sleep(2000); }
  rec('I-10', names['I-10'], paired && worst.length === 1 && worst[0].instanceId === id(A), 'paired=' + paired + ' D lists ' + JSON.stringify(worst.map((p) => p.label)));
};
