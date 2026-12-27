/* AionDX patch 0022, for tests only (never copied into a build): refusing mail that waits, and dropping an order that failed, in the
 * strip of the team page, against fed-mock.js. The section "federation-refuse" of tools\dx-harness\click-test.js. */
'use strict';
const fs = require('fs'), path = require('path');
const { PAGE } = require('./click-fed.js');

module.exports = async function clickFedRefuse({ sc, js, send, load, sleep, humanClick, shot, check }) {
  const size = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const waitFor = async (expr, tries = 50, ms = 100) => { for (let i = 0; i < tries; i++) { if (await js(expr)) return true; await sleep(ms); } return false; };
  const row = (id) => `[data-testid="fed-inbound-${id}"]`;
  const B = (id, end = '') => `${row(id)} [data-testid="fed-inbound-refuse${end}"]`;
  const text = (sel) => js(`(document.querySelector(${JSON.stringify(sel)}) || {}).textContent || ''`);
  const has = (sel) => js(`!!document.querySelector(${JSON.stringify(sel)})`);
  const shows = (sel) => waitFor(`!!document.querySelector(${JSON.stringify(sel)})`);
  const gone = (sel) => waitFor(`!document.querySelector(${JSON.stringify(sel)})`);
  const note = () => text('.aiondx-fedt-note');
  const noted = (re) => waitFor(`${re}.test((document.querySelector('.aiondx-fedt-note') || {}).textContent || '')`);
  const calls = (re) => js(`window.__fedMock.calls.filter((c) => ${re}.test(c.method + ' ' + c.path))`);
  const posts = () => calls('/^POST \\/inbound\\/refuse$/');
  const lists = async () => (await calls('/^GET \\/inbound/')).length;
  const covered = [];
  const press = async (sel) => {
    if (!(await shows(sel))) { covered.push(sel + ' (not there)'); return; }
    const hit = await js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({ block: 'nearest' });
      const r = e.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return top && (e === top || e.contains(top)) ? '' : String(top && (top.getAttribute('data-testid') || top.className || top.tagName)); })()`);
    if (hit) covered.push(sel + ' is under ' + hit);
    if (/-yes"\]$/.test(sel)) await sleep(800);   // the answer to a question isn't taken for a moment after the question is there
    await humanClick(sel);
  };
  const put = async (rows) => { await js(`(() => { const now = Date.now(), M = window.__fedMock; M.inbound = (${rows}); window.__aionDxFedTeam.refresh(); return 0; })()`); };
  const BOB = `peer: { instanceId: 'ibob', personId: 'pbob' }, teamId: 'team1', receivedAt: now`;
  const ANN = `peer: { instanceId: 'iann', personId: 'pann' }, teamId: 'team1', receivedAt: now`;

  // the harness's team page is a fixed box: the strip gets its room above the columns, as in the app
  const ROOM = `const t = document.querySelector('.team'), box = document.createElement('div'); box.style.cssText = 'position:fixed;left:0;right:0;top:60px;bottom:0;display:flex;flex-direction:column';
    const holder = document.createElement('div'); holder.style.cssText = 'position:relative;flex:1;min-height:0'; t.parentNode.insertBefore(box, t); box.appendChild(holder); holder.appendChild(t); t.style.top = '0';`;
  await size(1500, 900);
  await load('team=1&theme=light');
  await js(fs.readFileSync(path.join(__dirname, 'fed-mock.js'), 'utf8') + '\n;0');
  await js(`(() => { const M = window.__fedMock; M.status.enabled = true; M.status.listener.bound = true;
    M.addPeer({ instanceId: 'ibob', personId: 'pbob', personLabel: 'Bob', label: 'Bob laptop' });
    M.addPeer({ instanceId: 'iann', personId: 'pann', personLabel: 'Ann', label: 'Ann desk' });
    ${ROOM}
    return 0; })()`);
  await js(fs.readFileSync(path.join(__dirname, 'aiondx-federation-team.js'), 'utf8') + '\n;0');
  await press('[data-testid="fed-team-toggle"]');

  // who gets a button
  await put(`[
    { msgId: 'old', ${BOB}, waiting: 'quiet' },
    { msgId: 'm1', ${BOB}, waiting: 'quiet', kind: 'message', refusable: true },
    { msgId: 'm2', ${BOB}, waiting: 'paused', kind: 'message', refusable: false },
    { msgId: 'm3', ${BOB}, waiting: 'paused', kind: 'something', refusable: true },
    { msgId: 'm4', peer: { instanceId: 'inew', label: 'New PC', raw: true }, teamId: 'team1', receivedAt: now, waiting: 'paused', kind: 'message', refusable: true },
    { msgId: 'm5', ${BOB}, waiting: null, kind: 'message', refusable: true }]`);
  await shows(row('m4'));
  check(sc, 'a message that waits can be refused', /^Refuse$/.test(await text(B('m1'))), await text(row('m1')));
  check(sc, 'no button where the core names no kind, says no, names a kind the page doesn\'t know, or names no person', (await has(row('old'))) && !(await has(B('old'))) && !(await has(B('m2'))) && !(await has(B('m3'))) && !(await has(B('m4'))),
    await text('.aiondx-fedt-body'));
  check(sc, 'a message that nothing holds isn\'t listed', !(await has(row('m5'))));

  // asked once more, then sent with exactly the ids of its row
  await press(B('m1'));
  check(sc, 'it asks once more before anything is sent', await shows(B('m1', '-yes')) && /Refuse this message\? No agent here gets it, and its sender is told\./.test(await text(row('m1'))) && (await posts()).length === 0, await text(row('m1')));
  await press(B('m1', '-no'));
  check(sc, 'Keep it sends nothing and brings the button back', await shows(B('m1')) && (await posts()).length === 0);
  await press(B('m1'));
  const before = await lists();
  await press(B('m1', '-yes'));
  check(sc, 'a refused message goes from the list, and the page says so', await gone(row('m1')) && await noted('/^The message was refused\\.$/'), await note());
  const sent = await posts();
  check(sc, 'the core gets exactly the team, the person, the PC and the message', sent.length === 1 && JSON.stringify(sent[0].body) === JSON.stringify({ teamId: 'team1', personId: 'pbob', instanceId: 'ibob', msgId: 'm1' }), JSON.stringify(sent));
  check(sc, 'the list is read again at once', (await lists()) > before);

  // two PCs can use the same message id
  await put(`[{ msgId: 'same', ${BOB}, waiting: 'quiet', kind: 'message', refusable: true }, { msgId: 'same', ${ANN}, waiting: 'paused', kind: 'message', refusable: true }]`);
  const annRow = `[...document.querySelectorAll('${row('same')}')].filter((r) => /Ann/.test(r.textContent))[0]`;
  await waitFor(`!!(${annRow})`);
  await js(`(() => { const b = (${annRow}).querySelector('[data-testid="fed-inbound-refuse"]'); if (b) b.setAttribute('id', 'annsRefuse'); return 0; })()`);
  await press('#annsRefuse');
  await shows(B('same', '-yes'));
  check(sc, 'with one id from two PCs only the pressed row asks', (await js(`document.querySelectorAll('[data-testid="fed-inbound-refuse-yes"]').length`)) === 1 && await js(`!!((${annRow}) || document.body).querySelector('[data-testid="fed-inbound-refuse-yes"]')`));
  check(sc, 'and each says what it waits for itself', /waiting: paused/.test(await js(`(${annRow}).textContent`)) && /waiting: the lead is on quiet/.test(await text(row('same'))));
  await press(B('same', '-yes'));
  await waitFor(`!(${annRow})`);
  const second = (await posts()).pop() || {};
  check(sc, 'and only that PC\'s message is refused', (second.body || {}).personId === 'pann' && (await text(row('same'))).indexOf('Bob') !== -1, JSON.stringify(second));

  // too late, or being worked on
  await put(`[{ msgId: 'g1', ${BOB}, waiting: 'quiet', kind: 'message', refusable: true }]`);
  await press(B('g1')); await shows(B('g1', '-yes'));
  await js('window.__fedMock.inbound = []; 0');
  await press(B('g1', '-yes'));
  check(sc, 'one that no longer waits says so and goes', await noted('/^Not refused: it no longer waits, or an agent here already has it\\.$/') && await gone(row('g1')), await note());
  await put(`[{ msgId: 'b1', ${BOB}, waiting: 'quiet', kind: 'message', refusable: true, busy: true }]`);
  await press(B('b1')); await press(B('b1', '-yes'));
  check(sc, 'one that an agent is just getting says so and stays', await noted('/^Not refused: an agent here is just getting it\\.$/') && await shows(row('b1')), await note());
  await put(`[{ msgId: 'e1', ${BOB}, waiting: 'quiet', kind: 'message', refusable: true }]`);
  await press(B('e1')); await shows(B('e1', '-yes'));
  await js(`window.__fedMock.inbound[0].kind = 'steer'; 0`);
  const l2 = await lists();
  await press(B('e1', '-yes'));
  check(sc, 'an error of the core is shown, and the list is read again', await noted('/^Not refused: This can\'t be refused here$/') && await waitFor(`window.__fedMock.calls.filter((c) => /^GET \\/inbound/.test(c.method + ' ' + c.path)).length > ${l2}`), await note());

  // no answer, or one the page doesn't know: the core may have done it, so the page doesn't say it wasn't
  const UNSURE = '/^No clear answer came, so it may or may not have been done\\. The list is read again\\.$/';
  await put(`[{ msgId: 'n1', ${BOB}, waiting: 'quiet', kind: 'message', refusable: true }, { msgId: 'n2', ${BOB}, waiting: 'quiet', kind: 'message', refusable: true }, { msgId: 'n3', ${BOB}, waiting: 'quiet', kind: 'message', refusable: true, busy: 'later' }]`);
  await press(B('n1')); await shows(B('n1', '-yes'));
  await js(`window.__fedMock.lose = { re: /^POST \\/inbound\\/refuse/, done: true }; 0`);
  await press(B('n1', '-yes'));
  check(sc, 'when the answer is lost the page says that it isn\'t known', await noted(UNSURE), await note());
  check(sc, 'and reads the list again by itself: one that was refused is gone', await waitFor(`!!document.querySelector('${row('n2')}') && !document.querySelector('${row('n1')}')`, 200), await text('.aiondx-fedt-body'));
  await press(B('n2')); await shows(B('n2', '-yes'));
  await js(`window.__fedMock.lose = { re: /^POST \\/inbound\\/refuse/, done: false }; 0`);
  await press(B('n2', '-yes'));
  check(sc, 'and one that wasn\'t is there again, with its button', await noted(UNSURE) && await waitFor(`!!document.querySelector('${B('n2').replace(/'/g, '')}')`, 200), await note());
  await press(B('n3')); await shows(B('n3', '-yes')); await press(B('n3', '-yes'));
  check(sc, 'an answer the page doesn\'t know isn\'t taken for a no', await waitFor(`!document.querySelector('[data-testid="fed-inbound-refuse-yes"]')`) && await noted(UNSURE), await note());

  // orders that failed
  const ORDER = (id, failing, more = '') => `{ msgId: '${id}', ${BOB}, waiting: null, kind: 'order', refusable: true, failing: ${failing}${more} }`;
  const O1 = ORDER('o1', `{ why: 'limit', nextTryAt: now + 12 * 60000 + 5000, endsAt: now + 23 * 3600000 }`);
  await put(`[${O1}, ${ORDER('o2', `{ why: 'sign_in', endsAt: now + 5 * 3600000 }`)},
    ${ORDER('o3', `{ why: 'not_started', nextTryAt: now + 3600000, endsAt: now + 7200000 }`)}, ${ORDER('o4', `{ why: 'other', nextTryAt: now - 5000, endsAt: now - 1000 }`)}, ${ORDER('o5', `{ why: 'moon', endsAt: now + 7200000 }`)}]`);
  await shows(row('o5'));
  const o = []; for (const i of [1, 2, 3, 4, 5]) o.push(await text(row('o' + i)));
  check(sc, 'an order that failed is listed with its reason', /An order.*failed: usage limit/.test(o[0]) && /failed: not signed in/.test(o[1]) && /failed: couldn't start/.test(o[2]) && /failed: other error/.test(o[3]), o.join(' | '));
  check(sc, 'a reason the page doesn\'t know is left out', /failed/.test(o[4]) && !/moon|failed:/.test(o[4]), o[4]);
  check(sc, 'it says how long it is tried, and no time for the next try: a queued one can start earlier', /Given up in 23 h if it hasn't worked by then\./.test(o[0]) && !/Next try|12 min/.test(o[0]), o[0]);
  check(sc, 'without one it says the same, and times that have passed are left out', /Given up in 5 h if it hasn't worked by then\./.test(o[1]) && !/Next try|Given up/.test(o[3]), o[1] + ' | ' + o[3]);
  check(sc, 'the strip counts them as waiting', /5 waiting/.test(await text('.aiondx-fedt-sum')), await text('.aiondx-fedt-sum'));
  await shot('click-test-fed-refuse');
  await press(B('o1'));
  check(sc, 'its button says Drop this order, and asks once more', await shows(B('o1', '-yes')) && /Drop this order\? It isn't tried again, and the other team is told\./.test(await text(row('o1'))) && /^Drop this order$/.test(await text(B('o2'))), await text(row('o1')));
  await press(B('o1', '-no'));
  // The answer isn't taken just after the question is there: "Drop this order" is wide, and "Drop it" comes to lie where it was. A real
  // double-click on the part both share, in a wide and a narrow window; then a single early press, the keyboard, and a slow double-click.
  const place = (sel) => js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.left, r.right, r.top, r.bottom].map(Math.round); })()`);
  let wasPosts = 0; const nothing = async () => (await posts()).length === wasPosts && await has(B('o1', '-yes')), told = async (x) => JSON.stringify([(await posts()).length - wasPosts, x, await text(row('o1'))]);
  // each check starts with the order there and nothing asked, also when the one before it dropped the order
  const reset = async () => {
    if (await has(B('o1', '-no'))) await press(B('o1', '-no'));
    if (!(await has(row('o1')))) await js(`(() => { const now = Date.now(); window.__fedMock.inbound.unshift(${O1}); window.__aionDxFedTeam.refresh(); return 0; })()`);
    const there = await shows(B('o1')); await sleep(200); wasPosts = (await posts()).length; return there;
  };
  for (const [w, h, name] of [[1500, 900, 'wide'], [900, 700, 'narrow']]) {
    await size(w, h); await sleep(400);
    await reset(); await js(`document.querySelector('${row('o1')}').scrollIntoView({ block: 'nearest' }); 0`);
    const asks = await place(B('o1')); await press(B('o1')); const answers = await place(B('o1', '-yes')); await press(B('o1', '-no'));
    const both = [Math.max(asks[0], answers[0]), Math.min(asks[1], answers[1]), Math.max(asks[2], answers[2]), Math.min(asks[3], answers[3])], over = both[1] - both[0] > 2 && both[3] - both[2] > 2;
    console.log('note: ' + name + ': "Drop this order" at ' + asks + ', "Drop it" at ' + answers + (over ? ', shared ' + (both[1] - both[0]) + ' px wide' : ', nothing shared'));
    await reset();
    const at = over ? [(both[0] + both[1]) / 2, (both[2] + both[3]) / 2] : [(asks[0] + asks[1]) / 2, (asks[2] + asks[3]) / 2];
    for (const n of [1, 2]) for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', clickCount: n });
    await sleep(300);
    check(sc, 'a double-click on it drops nothing, and the question stays: ' + name, await nothing(), await told(over));
  }
  await size(1500, 900);
  await reset();
  await js(`document.querySelector(${JSON.stringify(B('o1'))}).click(); document.querySelector(${JSON.stringify(B('o1', '-yes'))}).click(); 0`); await sleep(300);
  check(sc, 'nor does a single press on the answer the moment it is there', await nothing(), await told());
  for (const [key, code, vk, chars] of [['Enter', 'Enter', 13, '\r'], [' ', 'Space', 32, ' ']]) {
    let hit = null;
    for (let i = 0; i < 4 && !(hit !== null && hit < 600) && await reset(); i++) {   // a key that came too late to tell is tried again
      await js(`window.__hit = null; document.querySelector(${JSON.stringify(B('o1'))}).click();
        document.addEventListener('click', (e) => { if (e.isTrusted) window.__hit = Math.round(performance.now() - window.__asked); }, { capture: true, once: true }); window.__asked = performance.now(); document.querySelector(${JSON.stringify(B('o1', '-yes'))}).focus(); 0`);
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, text: chars }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk }); await sleep(200);
      hit = await js('window.__hit');
      if (hit === null) break;
    }
    check(sc, 'nor does ' + code + ' on it', hit !== null && hit < 600 && await nothing(), await told(hit));
  }
  await reset(); await press(B('o1')); await sleep(800); await js(`(() => { const e = document.querySelector(${JSON.stringify(B('o1', '-yes'))}); if (e) e.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 })); return 0; })()`); await sleep(300);
  check(sc, 'nor the second click of a slow double-click', await nothing(), await told());
  await reset(); await press(B('o1')); await press(B('o1', '-yes'));
  check(sc, 'a dropped order goes, and the page says so', await gone(row('o1')) && await noted('/^The order was dropped\\.$/'), await note());
  await js(`window.__fedMock.inbound[0].busy = true; 0`);
  await press(B('o2')); await press(B('o2', '-yes'));
  check(sc, 'one that is being worked on names Stop', await noted('/^Not dropped: an agent has it right now, or is just getting it\\. If it\'s working on it, Stop in its chat ends that\\.$/') && await shows(row('o2')), await note());

  // one that can't be dropped just now, whatever the reason, and one held meanwhile
  await put(`[${ORDER('t1', `{ why: 'limit', nextTryAt: now + 600000, endsAt: now + 7200000 }`)}, ${ORDER('t2', `{ why: 'limit', nextTryAt: now + 10000, endsAt: now + 7200000 }`)}, ${ORDER('o3', `{ why: 'not_started', nextTryAt: now + 3600000, endsAt: now + 7200000 }`)}]`);
  await js(`window.__fedMock.inbound[0].refusable = false; window.__fedMock.inbound[1].waiting = 'paused'; window.__aionDxFedTeam.refresh(); 0`);
  check(sc, 'an order that can\'t be dropped just now says only that, and has no button', await waitFor(`/failed before: usage limit.*It can't be dropped right now\\.$/.test((document.querySelector('${row('t1')}') || {}).textContent || '')`) && !/tried again|Next try|Given up/.test(await text(row('t1'))) && !(await has(B('t1'))), await text(row('t1')));
  check(sc, 'one that is held says by what, and no time for a next try', await waitFor(`/waiting: paused.*failed: usage limit/.test((document.querySelector('${row('t2')}') || {}).textContent || '')`) && !/Next try/.test(await text(row('t2'))) && /Given up in 2 h if it hasn't worked by then\./.test(await text(row('t2'))) && await has(B('t2')), await text(row('t2')));
  // the page looks by itself here: refresh() draws everything anew, and so does a new minute, for the times in the rows
  await sleep(800); const left = 60000 - (await js('Date.now() % 60000')); if (left < 15000) { await sleep(left + 500); await js('window.__aionDxFedTeam.refresh(); 0'); await sleep(800); }
  await js(`window.__kept = document.querySelector('${row('t2')}'); window.__fedMock.inbound[1].failing.nextTryAt += 10000; 0`);
  const looked = await lists(); for (let i = 0; i < 120 && (await lists()) === looked; i++) await sleep(100); await sleep(300);
  check(sc, 'and isn\'t drawn anew each time the core looks', (await lists()) > looked && (await js(`document.contains(window.__kept)`)) === true, (await lists()) - looked);

  await size(700, 800); await sleep(300);
  await press(B('o3')); await shows(B('o3', '-yes'));
  const out = await js(`(() => { const s = document.querySelector('.aiondx-fedt-body').getBoundingClientRect(); return [...document.querySelectorAll('.aiondx-fedt-row button, .aiondx-fedt-row span')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > s.right + 1 || r.left < s.left - 1); }).length; })()`);
  check(sc, 'in a narrow window nothing of a row is cut off', out === 0 && await has(B('o3', '-yes')), out);
  await shot('click-test-fed-refuse-narrow');
  await size(1500, 900);

  // two messages need an OK, and Settings > Federation was never opened in this window: refusing one here leaves the other one's question there
  await load('team=1&theme=light');
  await js(fs.readFileSync(path.join(__dirname, 'fed-mock.js'), 'utf8') + '\n;0');
  await js(`(() => { const M = window.__fedMock, now = Date.now(), peer = { instanceId: 'ibob', personId: 'pbob' }; M.status.enabled = true; M.status.listener.bound = true;
    M.addPeer({ instanceId: 'ibob', personId: 'pbob', personLabel: 'Bob', label: 'Bob laptop' });
    for (const n of [1, 2]) { M.addAsk({ id: 'q' + n, kind: 'message', direction: 'in', peer, team: { id: 'team1', name: 'Release' }, body: 'Message ' + n }); M.inbound.push({ msgId: 'w' + n, teamId: 'team1', peer, receivedAt: now, waiting: 'askfirst', kind: 'message', refusable: true, ask: 'q' + n }); }
    ${ROOM}
    return 0; })()`);
  for (const f of ['aiondx-federation.js', 'aiondx-federation-team.js']) await js(fs.readFileSync(path.join(__dirname, f), 'utf8') + '\n;0');
  await sleep(500);
  await press('[data-testid="fed-team-toggle"]');
  await press(B('w1')); await press(B('w1', '-yes'));
  const wentHere = await gone(row('w1')); await sleep(500);
  await js(PAGE);
  check(sc, 'refusing one that needs an OK leaves the other question to be answered in Settings, though that page was never opened', wentHere && await waitFor(`(() => { const e = document.querySelector('[data-ask-id="q2"]'); return !!e && e.getClientRects().length > 0; })()`, 80)
    && !(await has('[data-ask-id="q1"]')), await text('[data-testid="aiondx-fed-askfirst"]'));
  check(sc, 'every button could be pressed where it is', covered.length === 0, covered.join('; '));
  await size(1500, 900);
};
