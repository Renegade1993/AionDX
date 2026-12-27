'use strict';
/**
 * fed-live/refuse.js - R1 to R9: mail that waits on B, because its team runs without asking, is refused on B's team page with the pointer. The
 * sender is told, B's agent never gets it, and the message beside it goes on waiting. Needs a core that says which mail can be refused
 * (`refusable`); with any other the steps are PENDING. No model: tools\fed-live\fake-agent.js.
 */
async function run(c, A, B, tA, tB, h) {
  const N = {
    R1: 'two messages from A wait on B, whose team runs without asking, and the core says that both can be refused',
    R2: 'the team page lists both, each with a Refuse button',
    R3: '"Refuse" asks once more, and "Keep it" leaves the message where it was',
    R4: 'an agent can\'t refuse a message (403), and it still waits',
    R5: '"Refuse it" says that it was refused, and only that row goes, on the page and in the core',
    R6: 'the agent that sent them is told: its outbox says declined for that message, and not for the other',
    R7: 'the same message refused again: it is gone, and nothing changes',
    R8: 'allowed in the permissions although the team runs without asking: the other message reaches the agent, the refused one never does',
    R9: 'a message the agent already has can\'t be refused any more',
  };
  const done = new Set(), rec = (id, ok, d) => { done.add(id); c.rec(id, N[id], !!ok, d); };
  const inbound = async () => h.rowsOf(c, await B.S('GET', c.ADMIN + '/inbound?team=' + encodeURIComponent(tB.teamId)));
  const mode = (m) => B.S('POST', '/api/teams/' + tB.teamId + '/session-mode', { mode: m });
  const from = { personId: A.status.instance.personId, instanceId: A.status.instance.id }, body = (id) => Object.assign({ teamId: tB.teamId, msgId: id }, from);
  const row = (id) => `document.querySelector('[data-testid="fed-inbound-${id}"]')`, text = (id) => B.app.js(`(${row(id)} || {}).textContent || ''`);
  const note = () => B.app.js(`(document.querySelector('.aiondx-fedt-note') || {}).textContent || ''`);
  /** A press with the pointer on what lies there: false if something else covers it. */
  const press = async (id, end = '') => {
    const find = `${row(id)}?.querySelector('[data-testid="fed-inbound-refuse${end}"]')`;
    if (!(await c.waitFor(() => B.app.js(`!!(${find})`), 10000, 200))) return false;
    const p = await B.app.js(`(() => { const e = ${find}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, at = document.elementFromPoint(x, y); return at && e.contains(at) ? { x, y } : { under: at ? String(at.className).slice(0, 80) : 'outside the window', x, y }; })()`);
    if (p.under !== undefined) { console.log('        a press on refuse' + end + ' was not made, on top lies: ' + JSON.stringify(p)); return false; }
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await B.app.send('Input.dispatchMouseEvent', Object.assign({ type }, p, type === 'mouseMoved' ? {} : { button: 'left', clickCount: 1 }));
    return true;
  };
  try {
    const g = [await h.putGrants(c, A, B, [{ capability: 'msg.out', scope: [tA.teamId], askFirst: false }]), await h.putGrants(c, B, A, [{ capability: 'msg.in', scope: [tB.teamId], askFirst: false }]), await mode('bypassPermissions')];
    const words = ['qa refuse this one ' + Date.now(), 'qa keep this one ' + Date.now()], sent = [];
    for (const t of words) sent.push(await c.asAgent(A, tA.tok, 'POST', h.V1 + '/send', { to: h.addr(B, 'team', tB.teamId), text: t }));
    const [no, yes] = sent.map((s) => s.data && s.data.msgId), of = (l, id) => l.find((r) => r.msgId === id);
    let l = [];
    await c.waitFor(async () => { l = await inbound(); return [no, yes].every((id) => (of(l, id) || {}).waiting); }, 40000, 1000);
    const show = 'set ' + g.map((r) => r.status).join(' ') + ' | sent ' + sent.map(h.show).join(' ; ') + ' | rows ' + JSON.stringify(l);
    if (l.length && l.every((r) => r.refusable === undefined)) { for (const id of Object.keys(N)) { done.add(id); c.pending(id, N[id], 'this core doesn\'t say which mail can be refused'); } return; }
    rec('R1', no && yes && [no, yes].every((id) => { const r = of(l, id); return r && r.waiting === 'bypass' && r.kind === 'message' && r.refusable === true; }), show);
    if (!no || !yes) throw new Error('nothing to refuse');

    await B.app.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
    // the tips and What's new of a first start lie over the page, one of them over this strip
    await B.app.js(`(() => { const s = document.createElement('style'); s.textContent = '.aiondx-welcome-backdrop,.aiondx-coach,.aiondx-whatsnew,.aiondx-toasts{display:none !important}'; document.head.appendChild(s); return 0; })()`);
    await B.app.js('location.hash = ' + JSON.stringify('#/team/' + tB.teamId) + '; 0');
    await c.waitFor(() => B.app.js(`(() => { const s = document.querySelector('.aiondx-fedt-toggle'); if (s && s.getAttribute('aria-expanded') !== 'true') s.click(); return !!(${row(no)} && ${row(yes)}); })()`), 40000, 500);
    const both = [await text(no), await text(yes)];
    rec('R2', both.every((t) => /team runs without asking/.test(t) && /Refuse/.test(t)), JSON.stringify(both));

    const p1 = await press(no), asked = await c.waitFor(async () => { const t = await text(no); return /Refuse this message\?/.test(t) && t; }, 5000, 200), p2 = await press(no, '-no');
    const kept = await c.waitFor(async () => { const t = await text(no); return !/Refuse this message\?/.test(t) && /Refuse/.test(t) && t; }, 5000, 200);
    rec('R3', p1 && asked && p2 && kept && of(await inbound(), no), JSON.stringify([p1, asked, p2, kept]));

    const byAgent = await c.asAgent(B, tB.tok, 'POST', c.ADMIN + '/inbound/refuse', body(no));
    rec('R4', byAgent.status === 403 && of(await inbound(), no), h.show(byAgent));

    const mine = async () => h.rowsOf(c, await c.asAgent(A, tA.tok, 'GET', h.V1 + '/outbox')), first = [no, yes].map(((o) => (id) => (of(o, id) || {}).state)(await mine()));
    const p3 = await press(no); await new Promise((r) => setTimeout(r, 900));   // the answer isn't taken just after the question is there
    const p4 = await press(no, '-yes'), said = await c.waitFor(async () => { const t = await note(); return /refused/i.test(t) && t; }, 15000, 200);
    const gone = await c.waitFor(() => B.app.js(`!(${row(no)}) && !!(${row(yes)})`), 15000, 250); l = await inbound();
    rec('R5', p3 && p4 && said === 'The message was refused.' && gone && !of(l, no) && of(l, yes), JSON.stringify([p3, p4, said || await note(), !!gone]) + ' | rows ' + JSON.stringify(l));

    // the user's list (/admin/outbox) tells only whether an envelope arrived; what became of a message is in the outbox of the agent that sent it
    let out = [];
    await c.waitFor(async () => { out = await mine(); return (of(out, no) || {}).state === 'failed'; }, 40000, 1000);
    const a = of(out, no), b = of(out, yes);
    rec('R6', first.every((x) => x && x !== 'failed') && a && a.state === 'failed' && a.code === 'declined' && b && b.state !== 'failed', 'before ' + JSON.stringify(first) + ' | after ' + JSON.stringify([a, b].map((r) => r && { state: r.state, code: r.code })));

    const twice = await B.S('POST', c.ADMIN + '/inbound/refuse', body(no)); l = await inbound();
    rec('R7', c.okStatus(twice) && twice.data && twice.data.state === 'gone' && of(l, yes), h.show(twice));

    const before = words.map((t) => !!c.promptWith(B, tB, t)), start = Date.now(), seen = [];
    const guard = async () => { const g = (await B.S('GET', c.ADMIN + '/teams/' + encodeURIComponent(tB.teamId) + '/guard')).data || {}, m = (of(await inbound(), yes) || {}).waiting, t = JSON.stringify([g.mode, g.guarded, m]); if (!seen.length || seen[seen.length - 1][1] !== t) seen.push([Date.now() - start, t]); return g; };
    await guard();
    // switching the mode wouldn't do here: the core knows of no agent of this kind (fake-agent.js) that it asks, so its team never counts as asking
    const back = await h.putGrants(c, B, A, [{ capability: 'msg.in', scope: [tB.teamId], askFirst: false, wakeInBypass: true }], true);
    let got = null;
    for (let i = 0; i < 60 && !got; i++) { got = c.promptWith(B, tB, words[1]); if (!got) { await guard(); await c.sleep(1000); } }
    await guard();
    await c.sleep(5000);   // the refused one could come after it
    rec('R8', !before[0] && !before[1] && c.okStatus(back) && got && !c.promptWith(B, tB, words[0]), 'before ' + JSON.stringify(before) + ' | permission ' + back.status + ' | mode, asks first, why it waits, by time: ' + JSON.stringify(seen) + ' | the other one reached the agent=' + !!got + ', the refused one=' + !!c.promptWith(B, tB, words[0]));

    const late = await B.S('POST', c.ADMIN + '/inbound/refuse', body(yes));
    rec('R9', got && c.okStatus(late) && late.data && late.data.state === 'gone', h.show(late));
  } catch (e) {
    for (const id of Object.keys(N)) if (!done.has(id)) rec(id, false, 'not run: ' + e.message);
  }
}
module.exports = { run };
