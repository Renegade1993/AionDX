/* AionDX patch 0022, for tests only (never copied into a build): the federation section of tools\dx-harness\click-test.js.
 * The harness page gets a stand-in Settings > Remote page (AionUi's own stylesheets are loaded), then fed-mock.js and
 * aiondx-federation.js are evaluated into it, and the page is driven with real mouse and keyboard input. Before each press the
 * control is scrolled into view as a person would, and must be what is under the pointer: a button that is covered, clipped or
 * off screen fails here, which a scripted element.click() would not notice. The team page is the harness's own ?team=1 page
 * (two columns with AionUi's data-slot-id and data-role), with aiondx-federation-team.js evaluated into it. */
'use strict';
const fs = require('fs'), path = require('path');

// Settings' sidebar as AionUi draws it, and a page wrapper holding the Remote page's tabs, which the cards go above
const PAGE = `(() => {
  const host = document.createElement('div'); host.id = 'fed-host'; host.className = 'settings-page-wrapper';
  host.style.cssText = 'position:fixed;left:200px;top:0;right:0;bottom:0;overflow:auto;z-index:900;background:var(--color-bg-1)';
  const c = document.createElement('div'); c.className = 'settings-page-content'; c.style.cssText = 'max-width:900px;padding:24px';
  const tabs = document.createElement('div'); tabs.className = 'arco-tabs'; tabs.textContent = 'AionUi remote tabs';
  c.appendChild(tabs); host.appendChild(c); document.body.appendChild(host);
  const sd = document.createElement('div'); sd.className = 'settings-sider'; sd.id = 'fed-sider';
  sd.style.cssText = 'position:fixed;left:0;top:0;width:200px;bottom:0;z-index:900;background:var(--color-bg-2);display:flex;flex-direction:column;gap:2px;padding:8px';
  [['agent', 'Agents'], ['model', 'Model'], ['appearance', 'Appearance'], ['webui', 'Remote'], ['system', 'System'], ['about', 'About']].forEach(([id, label]) => {
    const it = document.createElement('div'); it.setAttribute('data-settings-id', id); it.className = 'settings-sider__item cursor-pointer';
    it.style.cssText = 'height:34px;display:flex;align-items:center;gap:8px;padding:0 10px;border-radius:8px';
    it.innerHTML = '<span style="width:22px;height:22px;display:flex;align-items:center;justify-content:center"><svg width="16" height="16" viewBox="0 0 48 48" fill="none"><rect x="7" y="7" width="34" height="34" rx="5" stroke="#86909c" stroke-width="3"/></svg></span><div><div class="settings-sider__item-label">' + label + '</div></div>';
    sd.appendChild(it);
  });
  document.body.appendChild(sd);
  location.hash = '#/settings/webui';
  return 0; })()`;

module.exports = async function clickFed({ sc, js, send, load, sleep, humanClick, shot, check, clogShot = async () => {} }) {
  const size = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const q = (sel, expr) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e ? (${expr || 'true'}) : null; })()`);
  const text = async (sel) => (await q(sel, 'e.textContent')) || '';
  const waitFor = async (expr, tries = 40, ms = 250) => { for (let i = 0; i < tries; i++) { if (await js(expr)) return true; await sleep(ms); } return false; };
  const there = (sel) => waitFor(`!!document.querySelector(${JSON.stringify(sel)})`);
  const calls = async (re) => (await js(`window.__fedMock.calls.filter((c) => new RegExp(${JSON.stringify(re)}).test(c.method + ' ' + c.path))`)) || [];
  const pairing = (test, state) => waitFor(`(() => { const d = document.querySelector('[data-testid="${test}"]'); return !!d && d.getAttribute('data-state') === '${state}'; })()`);
  /** waits until the control has stayed in one place for 400 ms (10 s at most) */
  const stands = (sel) => js(`new Promise((done) => { let y = null, since = performance.now(); const end = since + 10000, go = () => { const e = document.querySelector(${JSON.stringify(sel)}), n = performance.now(), t = e && e.getBoundingClientRect().top;
    if (t !== y) { y = t; since = n; } if (e && n - since >= 400) done(true); else if (n > end) done(false); else setTimeout(go, 20); }; go(); })`);
  const unreachable = [];
  // what is under the pointer once the control has been scrolled to: itself, or something inside it
  const press = async (sel) => {
    if (!(await there(sel))) { unreachable.push(sel + ' (not there)'); return; }
    const hit = await js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const r = e.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (r.width && r.height && top && (e === top || e.contains(top))) return '';
      return top ? (top.getAttribute('data-testid') || top.className || top.tagName) + '' : 'off screen'; })()`);
    if (hit !== '') unreachable.push(sel + ' is under ' + hit);
    if (/fed-(handoff-cancel|remote-remove)-yes"\]$/.test(sel)) await sleep(800);   // the answer to a question isn't taken for a moment after the question is there
    await humanClick(sel);
  };
  const pressAccept = async () => { await js(`(() => { const t = document.querySelector('[data-testid="aiondx-fed-seat-read"]'); if (t && !t.checked) t.click(); return 0; })()`); await press('[data-testid="aiondx-fed-seat-confirm"]'); };
  const type = async (sel, value) => {
    await press(sel);
    await js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.focus(); e.select(); return 0; })()`);
    await send('Input.insertText', { text: value });
    await sleep(150);
  };
  const escape = async () => {
    for (const t of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type: t, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(300);
  };
  const noDialog = () => waitFor(`!document.querySelector('.aiondx-fed-dialog')`);
  /** the last press, then Cancel while the page still reads the status: nothing may be sent, and nothing may look like a fault */
  const calledOff = async (confirm, re) => {
    const was = (await calls(re)).length;
    await js(`(() => { window.__fedMock.delayMs = 900; document.querySelector(${JSON.stringify(confirm)}).click(); return 0; })()`);
    await sleep(200);
    await js(`(() => { const b = [...document.querySelectorAll('.aiondx-fed-dialog button')].filter((x) => x.textContent === 'Cancel').pop(); if (b) b.click(); return 0; })()`);
    const shut = !(await js(`!!document.querySelector('.aiondx-fed-dialog')`));
    await sleep(2200);
    await js(`window.__fedMock.delayMs = 30; 0`);
    return shut && (await calls(re)).length === was && /^Not [a-z]+: this was closed before it was sent\.$/.test(await text('[data-testid="aiondx-fed-note"]')) && !/Could not|nothing was sent/.test(await text('[data-testid="aiondx-fed-card"]'));
  };
  const fits = () => js(`(() => { const d = document.querySelector('.aiondx-fed-dialog'); if (!d) return false; const r = d.getBoundingClientRect(); return r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth; })()`);

  await size(1500, 1000);
  await load('theme=light');
  await js(PAGE);
  await js(fs.readFileSync(path.join(__dirname, 'fed-mock.js'), 'utf8') + '\n;0');
  await js(`delete window.__fedMock.status.sharedTeams; 0`);   // a core without shared teams, as the first ones are
  await js(fs.readFileSync(path.join(__dirname, 'aiondx-federation.js'), 'utf8') + '\n;0');
  check(sc, 'the script and its mock load on the page', await js('!!(window.__fedMock && window.__aionDxFed)'));
  await js(`window.__fedMock.teams = [{ id: 't1', name: 'Website' }, { id: 't2', name: 'Release' }]; window.__xss = 0; 0`);

  // patch 0001 puts its own page heading above, which has no id
  const order = `[...document.querySelector('.arco-tabs').parentNode.children].map((e) => e.id || (e.classList.contains('arco-tabs') ? 'tabs' : '')).filter(Boolean).join()`;
  check(sc, 'Settings lists Federation and People after Remote, and the cards sit above the tabs', await there('[data-settings-id="aiondx-people"]')
    && await there('#aiondx-fed') && (await js(order)) === 'aiondx-fed,aiondx-people,tabs', await js(order));
  await press('[data-settings-id="aiondx-fed"]');
  await press('[data-testid="aiondx-fed-enable"]');
  check(sc, 'the switch turns federation on and it listens', await waitFor(`/Listening on port 47840/.test(document.querySelector('[data-testid="aiondx-fed-status"]').textContent)`), await text('[data-testid="aiondx-fed-status"]'));

  // ---- this PC shows the code ----
  await press('[data-testid="aiondx-fed-pair"]');
  check(sc, 'with no network address ticked, pairing says to choose one', await waitFor(`/choose a network address/.test((document.querySelector('.aiondx-fed-dialog') || {}).textContent || '')`), await text('.aiondx-fed-dialog'));
  await escape();
  await press('[data-testid="aiondx-fed-binds"] input[value="192.168.1.20"]');
  await waitFor(`window.__fedMock.status.extraBinds.length === 1 && document.querySelector('[data-testid="aiondx-fed-binds-warning"]').hidden`);
  await clogShot('0.28.17', 'Pair PCs on your home network', '[data-testid="aiondx-fed-pair"]', { minW: 400, minH: 225 });
  await clogShot('0.28.17', 'Messages and task handoffs', '[data-testid="aiondx-fed-service-teams"]', { minW: 360, minH: 215, text: 'Under Service teams, choose which teams can receive tasks from a paired PC.' });
  await press('[data-testid="aiondx-fed-pair"]');
  check(sc, '"Pair with a PC" shows the address to copy', await pairing('aiondx-fed-pairing', 'waiting') && /^aiondx-fed:\/\/pair\?/.test(await text('[data-testid="aiondx-fed-offer-code"]')), await text('[data-testid="aiondx-fed-offer-code"]'));
  await shot('click-test-fed-offer');
  const offer = await q('[data-testid="aiondx-fed-pairing"]', `e.getAttribute('data-offer-id')`);
  await js(`window.__fedMock.peerJoin(${JSON.stringify(offer)}, { instanceId: 'ialex1', personId: 'palex', personLabel: '<img src=x onerror="window.__xss=1">Alex', label: 'Alex laptop', samePerson: false }); 0`);
  check(sc, 'the six words appear, the other name as text', await pairing('aiondx-fed-pairing', 'sas') && (await js(`document.querySelectorAll('[data-testid="aiondx-fed-sas"] span').length`)) === 6
    && !(await js(`!!document.querySelector('.aiondx-fed-dialog img')`)) && !(await js('window.__xss')));
  // the page's own timer is late: the press itself reads the time
  await js(`(() => { const real = Date.now; Date.now = () => real() + 3600000; document.querySelector('[data-testid="aiondx-fed-sas-match"]').click(); Date.now = real; return 0; })()`);
  await sleep(600);
  check(sc, 'a pairing that has run out is not confirmed, whatever the clock on the page says', (await calls('^POST /pair/[^/]+/confirm$')).length === 0);
  await waitFor(`!document.querySelector('[data-testid="aiondx-fed-sas-match"]').disabled`);
  await press('[data-testid="aiondx-fed-sas-match"]');
  const waiting = await pairing('aiondx-fed-pairing', 'sas-confirmed');
  await js(`window.__fedMock.peerConfirm(${JSON.stringify(offer)}); 0`);
  check(sc, 'both confirm: the dialog closes and the person is listed with no permissions', waiting && await noDialog()
    && await waitFor(`/No permissions yet/.test((document.querySelector('[data-testid="aiondx-fed-person"][data-person-id="palex"]') || {}).textContent || '')`));

  // ---- this PC enters a code, typed ----
  await js(`window.__fedMock.acceptCodes['kfar'] = { instanceId: 'ibo1', personId: 'pbo', personLabel: 'Bo', label: 'Bo PC', unreachable: true }; 0`);
  await press('[data-testid="aiondx-fed-enter-code"]');
  await type('[data-testid="aiondx-fed-code-input"]', 'aiondx-fed://pair?i=ibo1&a=192.168.1.30:47840&k=kfar');
  await press('[data-testid="aiondx-fed-code-submit"]');
  check(sc, 'a PC that can\'t be reached: its Windows Firewall is one of the things to check', await waitFor(`/Windows Firewall allows AionDX on private networks, and that the network is set to Private/.test((document.querySelector('[data-testid="aiondx-fed-accept"]') || {}).textContent || '')`));
  await escape();
  await js(`window.__fedMock.acceptCodes['kclick'] = { instanceId: 'ibo1', personId: 'pbo', personLabel: 'Bo', label: 'Bo PC' }; 0`);
  await press('[data-testid="aiondx-fed-enter-code"]');
  await type('[data-testid="aiondx-fed-code-input"]', 'aiondx-fed://pair?i=ibo1&a=192.168.1.30:47840&k=kclick');
  await press('[data-testid="aiondx-fed-code-submit"]');
  const sas = await pairing('aiondx-fed-accept', 'sas');
  await press('[data-testid="aiondx-fed-sas-mismatch"]');
  check(sc, 'a typed address reaches the words, and "They don\'t match" pairs nothing', sas && await pairing('aiondx-fed-accept', 'cancelled') && (await js('window.__fedMock.peers.length')) === 1,
    await text('[data-testid="aiondx-fed-accept"]'));
  await escape();
  check(sc, 'Escape closes the dialog', await noDialog());

  // ---- this PC shows the code, and the other one asks to be one of its user's own PCs ----
  {
    const T = (id) => `[data-testid="aiondx-fed-${id}"]`, OWN = { instanceId: 'iown1', personId: await js('window.__fedMock.status.instance.personId'), personLabel: 'Me', label: 'Sam" of Mainz', samePerson: true };
    const confirms = async () => (await calls('^POST /pair/[^/]+/confirm$')).length, off = () => q(T('sas-match'), 'e.disabled'), pale = () => q(T('sas-match'), 'Number(getComputedStyle(e).opacity) < 0.6'), ticked = (id) => q(T(id), 'e.checked');
    const joins = async (peer) => {
      await press(T('pair'));
      await pairing('aiondx-fed-pairing', 'waiting');
      const said = await text(T('offer-own')), id = await q(T('pairing'), `e.getAttribute('data-offer-id')`);
      await js(`window.__fedMock.peerJoin(${JSON.stringify(id)}, ${JSON.stringify(peer)}); 0`);
      return { id, said, sas: await pairing('aiondx-fed-pairing', 'sas') };
    };
    const change = async (id, code) => { await js(`(() => { const p = window.__fedMock.pairs[${JSON.stringify(id)}]; ${code}; return 0; })()`); return waitFor(`(document.querySelector('${T('changed')}') || {}).hidden === false`); };
    const look = async (name) => {
      const theme = (t) => js(`document.documentElement.setAttribute('data-theme', '${t}'); document.body.setAttribute('arco-theme', '${t}'); 0`);
      for (const [part, w, h] of [['', 1500, 1000], ['-narrow', 420, 800]]) { await size(w, h); for (const t of ['dark', 'light']) { await theme(t); await sleep(150); await shot(name + part + '-' + t); } }
      const inside = await fits();
      await size(1500, 1000);
      return inside;
    };
    const WARNS = 'The other PC asks to become one of YOUR OWN PCs. It will act as you, see all your teams and may start their agents. If it belongs to somebody else, press "They don\'t match".';
    const sent = await confirms(), one = await joins(OWN);
    check(sc, 'the PC with the code says that another person leaves "This is my own PC" empty', /Another person leaves it empty\.$/.test(one.said), one.said);
    const said = [await text(T('own-pc-warning')), await off(), await ticked('own-pc-ack'), await text(T('sas-peer')), await text(T('sas-hint'))], greyed = await pale();
    await js(`document.querySelector('${T('sas-match')}').click(); 0`);
    await sleep(300);
    check(sc, 'a PC that asks to be one of your own: a warning of its own, and "The words match" is off until it is ticked', one.sas && said[0] === WARNS && said[1] === true && said[2] === false && greyed && (await confirms()) === sent, JSON.stringify(said));
    check(sc, 'the warning speaks of the other PC and names the button that says no, and the tick speaks of the same PC', (await text(T('sas-mismatch'))) === (/press "([^"]+)"\.$/.exec(said[0]) || [])[1]
      && (await js(`document.querySelector('${T('own-pc-ack')}').parentNode.textContent`)) === 'Yes, the other PC is my own', said[0]);
    check(sc, 'its name stands in quotes it can\'t close, and nothing speaks of another person there', said[3] === 'Your PC "Sam\u2019 of Mainz" wants to pair.' && /your other PC shows the same six words/.test(said[4]) && !/person there/.test(said[4]), JSON.stringify(said.slice(3)));
    check(sc, 'the question fits a narrow window', await look('click-test-fed-own-pc'));
    await press(T('own-pc-ack'));
    const on = await off() || await pale();
    const anew = await change(one.id, `p.sasWords = p.sasWords.slice().reverse()`);
    check(sc, 'ticked, it can be confirmed; when the pairing changes, the tick is empty again', on === false && anew && (await ticked('own-pc-ack')) === false && (await off()) === true, JSON.stringify([on, anew]));
    await press(T('own-pc-ack'));
    await press(T('sas-match'));
    const held = await pairing('aiondx-fed-pairing', 'sas-confirmed');
    const body = (await calls('^POST /pair/[^/]+/confirm$')).pop();
    check(sc, 'confirmed with the tick, the core is sent what it knows, and nothing else', held && body.status === 200 && JSON.stringify(body.body) === '{}', JSON.stringify(body));
    await escape(); await noDialog();
    const both = await joins(Object.assign({ replacesPersonKey: true }, OWN));
    const none = await off(), twoBoxes = await there(T('replaces-warning')) && await there(T('own-pc-warning'));
    await press(T('replaces-ack'));
    const keyOnly = await off();
    await press(T('own-pc-ack'));
    const all = await off();
    await press(T('replaces-ack'));
    const ownOnly = await off();
    check(sc, 'with a replaced key as well, both ticks are needed', both.sas && twoBoxes && none === true && keyOnly === true && all === false && ownOnly === true, JSON.stringify([none, keyOnly, all, ownOnly]));
    await escape(); await noDialog();
    const theirs = await joins({ instanceId: 'iother1', personId: 'pother1', personLabel: 'Kim " Lee', label: 'Kim" PC', samePerson: false });
    const plain = [!(await q(T('own-pc-warning'))), await off(), await text(T('sas-peer')), /ask the person there/.test(await text(T('sas-hint')))];
    check(sc, 'another person\'s PC: no such question, and the names in quotes they can\'t close', theirs.sas && plain[0] && plain[1] === false && plain[2] === '"Kim \u2019 Lee" ("Kim\u2019 PC") wants to pair.' && plain[3], JSON.stringify(plain));
    const turned = await change(theirs.id, `p.peer = Object.assign({}, p.peer, { samePerson: true })`);
    check(sc, 'a pairing that turns into one with a PC of your own asks then', turned && await there(T('own-pc-warning')) && (await off()) === true);
    await escape(); await noDialog();
  }

  // ---- a button is held down while the list changes: the list waits for the click ----
  {
    const alex = '[data-testid="aiondx-fed-person"][data-person-id="palex"] ', alexPermissions = alex + '[data-testid="aiondx-fed-open-grants"]';
    const alexCount = () => text(alex + '[data-testid="aiondx-fed-grant-count"]');
    const change = async (n) => {   // Alex has n permissions now, and the page has read it
      await js(`(() => { const M = window.__fedMock; M.grants = M.grants.filter((g) => !/^g_held/.test(g.id)); for (let i = 0; i < ${n}; i++) M.grants.push({ id: 'g_held' + i, peerPerson: 'palex', capability: 'steer', scope: ['t1'], askFirst: true }); window.__aionDxFed.refresh(); return 0; })()`);
      await sleep(500);
    };
    const shows = (n, tries = 10) => waitFor(`(document.querySelector(${JSON.stringify(alex + '[data-testid="aiondx-fed-grant-count"]')}) || {}).textContent === '${n ? n + ' permission' + (n === 1 ? '' : 's') : 'No permissions yet'}'`, tries, 100);
    const mouse = (type, p) => send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    const holdDown = async () => {
      const p = await js(`(() => { const e = document.querySelector(${JSON.stringify(alexPermissions)}); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await mouse('mouseMoved', p); await mouse('mousePressed', p);
      return p;
    };
    const dialogOpen = '[data-testid="aiondx-fed-grants"]';
    let at = await holdDown();
    await change(1);
    const waited = await alexCount();
    await mouse('mouseReleased', at);
    check(sc, 'the list changes while a button in it is held down: the press still counts, and the list is new right after it', waited === 'No permissions yet' && await waitFor(`!!document.querySelector('${dialogOpen}')`, 10, 100) && await shows(1), JSON.stringify([waited, await alexCount()]));
    await escape(); await noDialog();
    at = await holdDown();
    await change(2);
    const waited2 = await alexCount();
    await mouse('mouseMoved', { x: 3, y: 3 }); await mouse('mouseReleased', { x: 3, y: 3 });
    check(sc, 'let go beside the button: the list is new, and nothing opens', waited2 === '1 permission' && await shows(2, 5) && await noDialog(), JSON.stringify([waited2, await alexCount()]));
    at = await holdDown();
    await change(3);
    const waited3 = await alexCount();
    await js(`window.dispatchEvent(new Event('blur')); 0`);
    check(sc, 'the window loses the focus meanwhile: the list is new', waited3 === '2 permissions' && await shows(3, 5), JSON.stringify([waited3, await alexCount()]));
    await mouse('mouseMoved', { x: 3, y: 3 }); await mouse('mouseReleased', { x: 3, y: 3 });
    at = await holdDown();
    await change(4);
    const waited4 = await alexCount();
    check(sc, 'a button held for longer than two seconds: the list doesn\'t wait for it', waited4 === '3 permissions' && await shows(4, 25), JSON.stringify([waited4, await alexCount()]));
    await mouse('mouseMoved', { x: 3, y: 3 }); await mouse('mouseReleased', { x: 3, y: 3 });
    await js(`document.querySelector(${JSON.stringify(alexPermissions)}).focus(); 0`);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', text: ' ', windowsVirtualKeyCode: 32 });
    await change(0);
    const waited5 = await alexCount();
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    check(sc, 'the same with the space bar', waited5 === '4 permissions' && await waitFor(`!!document.querySelector('${dialogOpen}')`, 10, 100) && await shows(0), JSON.stringify([waited5, await alexCount()]));
    await escape(); await noDialog();
    await js(`delete window.__fedMock.grantRevs.palex; 0`);   // as if nobody had changed Alex's permissions
  }

  // ---- permissions, on a small window: everything must still be reachable ----
  await size(1100, 640);
  const cap = (c, inner) => `[data-testid="aiondx-fed-grants"] [data-cap="${c}"] ${inner}`;
  const lead = (backend, liveMode) => js(`(() => { window.__fedMock.teamDetails.t1 = { id: 't1', name: 'Website', assistants: [{ slot_id: 's1', conversation_id: 'c-lead', backend: '${backend}', role: 'lead', name: 'Lead' }] };
    window.__fedMock.conversations['c-lead'] = { id: 'c-lead', extra: { session_mode: 'default' }, liveMode: '${liveMode}' }; return 0; })()`);
  await lead('aionrs', 'default');
  for (const guard of ['undefined', `{ guarded: false, mode: 'default', members: [{ slotId: 's1', backend: 'aionrs', mode: 'default', asks: false }] }`]) {
    await js(`window.__fedMock.guards.t1 = ${guard}; 0`);
    await press('[data-testid="aiondx-fed-person"][data-person-id="palex"] [data-testid="aiondx-fed-open-grants"]');
    await waitFor(`document.querySelectorAll('[data-testid="aiondx-fed-grants"] [data-testid="aiondx-fed-grant"]').length === 6`);
    await press(cap('msg.in', '[data-testid="aiondx-fed-grant-toggle"]'));
    await press(cap('msg.in', 'input[data-team-id="t1"]'));
    check(sc, `an Aion CLI member never counts as asking first, also in default, and there is no button to switch it (${guard === 'undefined' ? 'the page works it out' : 'the core says so'})`, await waitFor(`(() => { const w = document.querySelector('[data-cap="msg.in"] [data-testid="aiondx-fed-grant-unasked"][data-team-id="t1"]'); return !!w && !w.hidden && /will wait\\. Aion CLI members never count as asking first/.test(w.textContent) && !w.querySelector('button'); })()`),
      await text('[data-cap="msg.in"]'));
    await escape();
  }
  await js('delete window.__fedMock.guards.t1; 0');
  await lead('claude', 'plan');
  await press('[data-testid="aiondx-fed-person"][data-person-id="palex"] [data-testid="aiondx-fed-open-grants"]');
  await waitFor(`document.querySelectorAll('[data-testid="aiondx-fed-grants"] [data-testid="aiondx-fed-grant"]').length === 6`);
  await press(cap('msg.in', '[data-testid="aiondx-fed-grant-toggle"]'));
  await press(cap('msg.in', 'input[data-team-id="t1"]'));
  check(sc, 'a Claude member in plan does not count as asking first, and can be switched', await waitFor(`(() => { const w = document.querySelector('[data-cap="msg.in"] [data-testid="aiondx-fed-grant-unasked"][data-team-id="t1"]'); return !!w && !w.hidden && /will wait until you switch it/.test(w.textContent) && !!w.querySelector('button'); })()`),
    await text('[data-cap="msg.in"]'));
  await escape();
  await lead('claude', 'dontAsk');
  await press('[data-testid="aiondx-fed-person"][data-person-id="palex"] [data-testid="aiondx-fed-open-grants"]');
  check(sc, 'Permissions opens with every capability off and fits a small window', await waitFor(`(() => { const g = document.querySelectorAll('[data-testid="aiondx-fed-grants"] [data-testid="aiondx-fed-grant"]'); return g.length === 6 && [...g].every((x) => x.getAttribute('data-on') === '0'); })()`) && await fits());
  await press(cap('msg.in', '[data-testid="aiondx-fed-grant-toggle"]'));
  await press(cap('msg.in', 'input[data-team-id="t1"]'));
  check(sc, 'a team running without asking (here Claude dontAsk) is warned about, with a button to switch it', await waitFor(`(() => { const w = document.querySelector('[data-cap="msg.in"] [data-testid="aiondx-fed-grant-unasked"][data-team-id="t1"]'); return !!w && !w.hidden && /runs without asking/.test(w.textContent) && !!w.querySelector('button'); })()`),
    await text('[data-cap="msg.in"]'));
  const wake = cap('msg.in', '[data-testid="aiondx-fed-grant-wake"]');
  await press(wake);
  const asked = (await q(wake, 'e.checked')) === false && (await q(cap('msg.in', '[data-testid="aiondx-fed-grant-wake-confirm"]'), '!e.hidden')) === true;
  await press(cap('msg.in', '[data-testid="aiondx-fed-grant-wake-yes"]'));
  check(sc, 'the wake override needs a second press', asked && (await q(wake, 'e.checked')) === true);
  await shot('click-test-fed-permissions');
  await press('[data-testid="aiondx-fed-grants-save"]');
  const wide = await there('[data-testid="aiondx-fed-widen"]') && /New\. Message my teams: Website \(may wake a team that runs without asking\).*can make that team act on this PC without your approval/.test(await text('[data-testid="aiondx-fed-widen"]'))
    && (await calls('^PUT /grants$')).length === 0;
  check(sc, 'Cancel right after agreeing to wider permissions saves none', await calledOff('[data-testid="aiondx-fed-widen-yes"]', '^PUT /grants$'), await text('[data-testid="aiondx-fed-note"]'));
  await press('[data-testid="aiondx-fed-person"][data-person-id="palex"] [data-testid="aiondx-fed-open-grants"]');
  for (const c of ['[data-testid="aiondx-fed-grant-toggle"]', 'input[data-team-id="t1"]', '[data-testid="aiondx-fed-grant-wake"]', '[data-testid="aiondx-fed-grant-wake-yes"]']) await press(cap('msg.in', c));
  await press('[data-testid="aiondx-fed-grants-save"]');
  await press('[data-testid="aiondx-fed-widen-yes"]');
  check(sc, 'Save lists what it gives, and sends exactly the one grant only after a second press', wide && await noDialog() && JSON.stringify((await calls('^PUT /grants$')).map((c) => c.body)) === JSON.stringify([{ peerPerson: 'palex', revision: 0, grants: [{ capability: 'msg.in', scope: ['t1'], askFirst: false, wakeInBypass: true }], confirmWiden: true }]),
    JSON.stringify((await calls('^PUT /grants$')).map((c) => c.body)));

  // the note goes after 8 seconds and keeps its place: what is below it stays where a press is aimed at
  const NOTE = '[data-testid="aiondx-fed-note"]', seen = `(() => { const s = getComputedStyle(document.querySelector('${NOTE}')); return s.display !== 'none' && s.visibility === 'visible'; })()`;
  const noteTall = (await js(seen)) && (await q(NOTE, 'e.offsetHeight'));
  check(sc, 'a note that goes away does not move the page', noteTall > 0 && await waitFor('!' + seen, 48) && (await q(NOTE, 'e.offsetHeight')) === noteTall, JSON.stringify([noteTall, await q(NOTE, 'e.offsetHeight')]));

  // a team that holds an agent accepted for another PC's team: no switch, since the core refuses it
  await js(`window.__fedMock.teams[0].assistants = [{ slot_id: 's1', hosted: { seat_id: 'x', mode: 'dontAsk' } }]; 0`);
  await press('[data-testid="aiondx-fed-person"][data-person-id="palex"] [data-testid="aiondx-fed-open-grants"]');
  const unasked1 = '[data-cap="msg.in"] [data-testid="aiondx-fed-grant-unasked"][data-team-id="t1"]';
  const NOTHING = 'its agent works for a team on another PC, so this permission does nothing for it.';
  const hostedLines = () => js(`['msg.in', 'handoff.in', 'steer'].map((c) => { const w = document.querySelector('[data-cap="' + c + '"] [data-testid="aiondx-fed-grant-unasked"][data-team-id="t1"]'); return w && !w.hidden ? w.textContent + (w.querySelector('button') ? ' [button]' : '') : ''; })`);
  const saidSo = await waitFor(`((document.querySelector(${JSON.stringify(unasked1)}) || {}).textContent || '').endsWith(${JSON.stringify(NOTHING)})`);
  await press(wake);   // the override off
  for (const c of ['handoff.in', 'steer']) { await press(cap(c, '[data-testid="aiondx-fed-grant-toggle"]')); await press(cap(c, 'input[data-team-id="t1"]')); }
  await sleep(500);
  const unguarded = await hostedLines();
  await escape();
  // in a mode that asks, the usual case, it takes nothing in either
  await js(`window.__fedMock.keptGuard = window.__fedMock.guards.t1; window.__fedMock.guards.t1 = { guarded: true, mode: 'default', members: [{ slotId: 's1', mode: 'default', asks: true }] }; 0`);
  await press('[data-testid="aiondx-fed-person"][data-person-id="palex"] [data-testid="aiondx-fed-open-grants"]');
  await there(wake);
  for (const c of ['handoff.in', 'steer']) { await press(cap(c, '[data-testid="aiondx-fed-grant-toggle"]')); await press(cap(c, 'input[data-team-id="t1"]')); }
  await sleep(500);
  const guarded = await hostedLines();
  await js(`(() => { const M = window.__fedMock; if (M.keptGuard) M.guards.t1 = M.keptGuard; else delete M.guards.t1; delete M.keptGuard; return 0; })()`);
  check(sc, 'a team whose agent works for a team on another PC: messages, tasks and steering do nothing for it, in any mode, and no switch is offered', saidSo && unguarded.concat(guarded).every((t) => t.endsWith(NOTHING) && !/will wait/.test(t)), JSON.stringify([saidSo, unguarded, guarded]));
  await escape();
  await js(`delete window.__fedMock.teams[0].assistants; 0`);

  // ---- a member asking to run here ----
  await js(`window.__fedMock.assistants = [{ id: 'asst-claude', name: 'Claude Code', enabled: true, agent: { acp_backend: 'claude' } }];
    window.__fedMock.status.sharedTeams = 'yes';
    window.__fedMock.addSeatRequest({ seatRequestId: 'seat1', peer: 'ialex1', teamName: 'Docs', memberName: 'Editor', wanted: { backend: 'claude' } }); window.__aionDxFed.refresh(); 0`);
  await sleep(6000);   // past a reading of the status and of the lists
  check(sc, 'without shared teams in the core no seat request shows, and none is asked for', (await q('[data-testid="aiondx-fed-seats"]', 'e.hidden')) === true && (await calls('/seat-requests')).length === 0, JSON.stringify(await calls('/seat-requests')));
  await js(`window.__fedMock.keptGrants = window.__fedMock.grants.slice(); window.__fedMock.grants.push({ id: 'g_old', peerPerson: 'palex', capability: 'member.seat', scope: ['t1'], askFirst: true, managed: 'seat', seat: { seatId: 'seat-old', name: 'Tester' } }); 0`);
  await press('[data-testid="aiondx-fed-person"][data-person-id="palex"] [data-testid="aiondx-fed-open-grants"]');
  check(sc, 'nor a member permission to change: one that is stored is only named, and left as it is', await there('[data-testid="aiondx-fed-grant-kept"]') && !(await q('[data-cap^="member."]')), await text('[data-testid="aiondx-fed-grants"]'));
  await escape();
  await js(`window.__fedMock.grants = window.__fedMock.keptGrants; window.__fedMock.status.sharedTeams = true; 0`);
  check(sc, 'with them the request shows', await there('[data-seat-id="seat1"]'));

  // a member on another PC counts for the ask-first rule: its row in the guard has no mode, only whether it asks
  const awayTeam = (members, rows) => js(`(() => { const M = window.__fedMock; M.keptT1 = M.keptT1 || M.teamDetails.t1;
    M.teamDetails.t1 = { id: 't1', name: 'Website', assistants: [{ slot_id: 's1', conversation_id: 'c-lead', backend: 'claude', role: 'lead', name: 'Lead' }].concat(${JSON.stringify(members)}) };
    M.guards.t1 = { guarded: false, mode: 'default', members: ${JSON.stringify(rows)} }; return 0; })()`);
  const awayRow = (slot, name, person) => ({ slot_id: slot, conversation_id: 'c-' + slot, backend: 'remote', role: 'teammate', name, remote: { seat_id: 'seat-' + slot, person_id: person, instance_id: 'i' + person, state: 'idle' } });
  const asksRow = { slotId: 's1', mode: 'default', asks: true };
  const lookAlex = async () => { await press('[data-testid="aiondx-fed-person"][data-person-id="palex"] [data-testid="aiondx-fed-open-grants"]'); await there(wake); await sleep(700); };
  const waitLine = () => js(`(() => { const w = document.querySelector(${JSON.stringify(unasked1)}); return w ? { hidden: w.hidden, text: w.textContent, button: !!w.querySelector('button') } : null; })()`);
  await awayTeam([awayRow('sR', '<b>Reviewer</b>', 'pbob')], [asksRow, { slotId: 'sR', personId: 'pbob', mode: null, asks: false }]);
  await lookAlex();
  const wokenAway = await waitLine(), riskAway = await text(cap('msg.in', '[data-testid="aiondx-fed-grant-wake-risk"]')), wokenOn = await q(wake, 'e.checked');
  check(sc, 'a member on another PC that works without asking holds the mail, also with the wake override on, and no switch is offered', wokenOn === true && wokenAway && !wokenAway.hidden && !wokenAway.button
    && /will wait\. A member on another PC, "<b>Reviewer<\/b>", works without asking, so this holds while it is in the team/.test(wokenAway.text) && !/unknown|runs without asking/.test(wokenAway.text), JSON.stringify([wokenOn, wokenAway]));
  check(sc, 'the wake override says that it doesn\'t count for members on other PCs', /It doesn't count for members on other PCs that work without asking: messages wait as long as one is in the team\./.test(riskAway), riskAway);
  await escape();
  await awayTeam([awayRow('sR', 'Reviewer', 'pbob')], [Object.assign({}, asksRow, { mode: 'dontAsk', asks: false }), { slotId: 'sR', personId: 'pbob', mode: null, asks: false }]);
  await lookAlex();
  const both = await waitLine();
  await escape();
  check(sc, 'with one here that doesn\'t ask either, switching this team is not offered as the way out', both && !both.hidden && !both.button && /"Reviewer", works without asking/.test(both.text), JSON.stringify(both));
  await awayTeam([], [asksRow, { slotId: null, personId: 'palex', mode: null, asks: false }]);
  await lookAlex();
  const ownSeat = await waitLine();
  await escape();
  check(sc, 'a member on the sender\'s own PC doesn\'t hold the sender\'s mail', ownSeat && ownSeat.hidden && !ownSeat.text, JSON.stringify(ownSeat));
  await awayTeam([], [Object.assign({}, asksRow, { mode: 'dontAsk', asks: false }), { slotId: null, personId: 'palex', mode: null, asks: false }]);
  await lookAlex();
  await js(`window.__fedMock.guards.t1.members[0].asks = true; 0`);   // what the switch changes: the member on their PC stays as it is
  await press(unasked1 + ' [data-testid="aiondx-fed-grant-switch"]');
  const switchedSaid = await waitFor(`/now asks first/.test((document.querySelector('[data-testid="aiondx-fed-note"]') || {}).textContent || '')`) && await text('[data-testid="aiondx-fed-note"]');
  await escape();
  check(sc, 'after a switch the note speaks only for this PC while a member on the sender\'s PC doesn\'t ask', /now asks first on this PC\.$/.test(switchedSaid), String(switchedSaid));
  await awayTeam([awayRow('sR', 'Reviewer', 'pbob')], [asksRow, { slotId: 'sR', personId: 'pbob', mode: null, asks: true }, { slotId: null, personId: 'pbob', mode: null, asks: false }]);
  await lookAlex();
  const nameless = await waitLine();
  await escape();
  check(sc, 'one that has no place in the team yet is called a member on another PC, once, and not unknown', nameless && !nameless.hidden && /A member on another PC works without asking/.test(nameless.text) && nameless.text.split('member on another PC').length === 2 && !/unknown|Reviewer/.test(nameless.text), JSON.stringify(nameless));
  await js(`(() => { const M = window.__fedMock; M.teamDetails.t1 = M.keptT1; delete M.keptT1; delete M.guards.t1; return 0; })()`);
  // none to pick, and none that the core left out by name: the page can't tell whether one is on
  await js(`window.__fedMock.keptAssts = window.__fedMock.assistants; window.__fedMock.assistants = []; 0`);
  await press('[data-seat-id="seat1"] [data-testid="aiondx-fed-seat-accept"]');
  check(sc, 'with no assistant at all it says that none can be used, not that none is turned on', await waitFor(`/^No assistant that can be used for this is turned on here/.test((document.querySelector('[data-testid="aiondx-fed-seat-none"]') || {}).textContent || '')`), await text('[data-testid="aiondx-fed-seat-none"]'));
  await escape();
  await js(`window.__fedMock.assistants = window.__fedMock.keptAssts; delete window.__fedMock.keptAssts; 0`);
  // the answer to Accept gets lost: it may have worked
  await press('[data-seat-id="seat1"] [data-testid="aiondx-fed-seat-accept"]');
  await type('[data-testid="aiondx-fed-seat-folder"]', 'D:\\shared\\docs-team');
  await js(`(() => { const f = window.fetch; window.fetch = function (u, o) { if (/\\/seat-requests\\/seat1\\/accept$/.test(String(u))) { window.fetch = f; return Promise.reject(new TypeError('Failed to fetch')); } return f.apply(this, arguments); }; return 0; })()`);
  await pressAccept();
  check(sc, 'an Accept without an answer says that it may have been accepted', await waitFor(`/No answer came, so it may have been accepted\\. Look under Members working here\\./.test(document.querySelector('[data-testid="aiondx-fed-card"]').textContent)`), (await text('[data-testid="aiondx-fed-card"]')).slice(0, 400));
  await js('window.__aionDxFed.refresh(); 0');
  await there('[data-seat-id="seat1"]');
  await press('[data-seat-id="seat1"] [data-testid="aiondx-fed-seat-accept"]');
  await type('[data-testid="aiondx-fed-seat-folder"]', 'D:\\shared\\docs-team');
  const seat1rev = await js(`fetch('/api/federation/admin/seat-requests').then((r) => r.json()).then((r) => r.data[0].revision)`);
  check(sc, 'Cancel right after Accept, while the page still reads the status, accepts nothing', await calledOff('[data-testid="aiondx-fed-seat-confirm"]', '^POST /seat-requests/seat1/accept$'), JSON.stringify(await calls('^POST /seat-requests/')));
  await press('[data-seat-id="seat1"] [data-testid="aiondx-fed-seat-accept"]');
  await type('[data-testid="aiondx-fed-seat-folder"]', 'D:\\shared\\docs-team');
  await pressAccept();
  check(sc, 'accepting in the default asking mode posts at once, with the folder typed', await waitFor(`!document.querySelector('[data-seat-id="seat1"]')`)
    && JSON.stringify(((await calls('^POST /seat-requests/seat1/accept$'))[0] || {}).body) === JSON.stringify({ revision: seat1rev, peer: { personId: 'palex', instanceId: 'ialex1' }, assistantId: 'asst-claude', mode: 'default', folder: 'D:\\shared\\docs-team' }),
    JSON.stringify(await calls('^POST /seat-requests/')));
  await noDialog();

  // a full-access seat: the yes counts once, for exactly what is on the screen
  const accepts = async (id) => (await calls('^POST /seat-requests/' + id + '/accept$')).length;
  const setSel = (sel, v) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('change', { bubbles: true })); return 0; })()`);
  // after the choices were read again, Accept works only once the owner has ticked that they read them
  const sureOpen = `(() => { const s = document.querySelector('[data-testid="aiondx-fed-seat-sure"]'); return !!s && !s.hidden; })()`;
  await js(`window.__fedMock.addSeatRequest({ seatRequestId: 'seat2', peer: 'ialex1', teamName: 'Docs', memberName: 'Writer', wanted: { backend: 'claude' } }); window.__aionDxFed.refresh(); 0`);
  await press('[data-seat-id="seat2"] [data-testid="aiondx-fed-seat-accept"]');
  await type('[data-testid="aiondx-fed-seat-folder"]', 'D:\\shared\\one');
  await setSel('[data-testid="aiondx-fed-seat-mode"]', 'bypassPermissions');
  await pressAccept();
  const askedFull = await waitFor(sureOpen) && /in D:\\shared\\one/.test(await text('[data-testid="aiondx-fed-seat-sure-what"]'));
  await type('[data-testid="aiondx-fed-seat-folder"]', 'D:\\shared\\two');
  const folderTook = !(await js(sureOpen));
  await pressAccept();
  await waitFor(sureOpen);
  await type('[data-testid="aiondx-fed-seat-model"]', 'opus');
  const modelTook = !(await js(sureOpen));
  check(sc, 'editing the folder or the model takes a full-access confirmation back', askedFull && folderTook && modelTook && (await accepts('seat2')) === 0, [askedFull, folderTook, modelTook].join());
  await pressAccept();
  await waitFor(sureOpen);
  await js(`window.__fedMock.touch('seat2'); window.__fedMock.seatRequests.find((r) => r.seatRequestId === 'seat2').memberName = 'Renamed'; window.__aionDxFed.refresh(); 0`);
  check(sc, 'a request that changes while it is on the screen is read again, and the confirmation goes', await waitFor(`/This request or your assistant changed/.test((document.querySelector('[data-testid="aiondx-fed-changed"]') || {}).textContent || '')`) && !(await js(sureOpen))
    && /Run "Renamed" here\?/.test(await text('[data-testid="aiondx-fed-seat-dialog"]')) && (await q('[data-testid="aiondx-fed-seat-folder"]', 'e.value')) !== null && (await accepts('seat2')) === 0, await text('[data-testid="aiondx-fed-seat-dialog"]'));
  await type('[data-testid="aiondx-fed-seat-folder"]', 'D:\\shared\\two');
  await setSel('[data-testid="aiondx-fed-seat-mode"]', 'bypassPermissions');
  await pressAccept();
  await waitFor(sureOpen);
  // changed at the core just before the press: refused there, shown again here
  await js(`(() => { window.__fedMock.touch('seat2'); document.querySelector('[data-testid="aiondx-fed-seat-sure-yes"]').click(); return 0; })()`);
  check(sc, 'an accept the core calls stale is shown again, not sent again', await waitFor(`/so it was not accepted/.test((document.querySelector('[data-testid="aiondx-fed-changed"]') || {}).textContent || '')`) && (await accepts('seat2')) === 1 && !(await js(sureOpen)), await text('[data-testid="aiondx-fed-seat-dialog"]'));
  await type('[data-testid="aiondx-fed-seat-folder"]', 'D:\\shared\\two  b\u200b');
  await setSel('[data-testid="aiondx-fed-seat-mode"]', 'bypassPermissions');
  await pressAccept();
  await waitFor(sureOpen);
  const exact = await text('[data-testid="aiondx-fed-seat-sure-what"]');
  await press('[data-testid="aiondx-fed-seat-sure-yes"]');
  const full = ((await waitFor(`!document.querySelector('[data-seat-id="seat2"]')`)) && (await calls('^POST /seat-requests/seat2/accept$')).pop()) || { body: {} };
  check(sc, 'confirmed, it names the person, the PC, the mode and the confirmation', full.status === 200 && full.body.confirmUnguarded === true && full.body.mode === 'bypassPermissions' && full.body.folder === 'D:\\shared\\two  b\u200b' && /in D:\\shared\\two  b\[U\+200B\]$/.test(exact)
    && full.body.peer.personId === 'palex' && full.body.peer.instanceId === 'ialex1' && !!full.body.revision, JSON.stringify(full));
  await noDialog();
  await js(`window.__fedMock.addSeatRequest({ seatRequestId: 'seat9', peer: { raw: true, instanceId: 'ialex1', personId: 'palex', personLabel: '', label: 'your PC Laptop', samePerson: false }, teamName: 'Docs', memberName: 'X', wanted: {} });
    window.__fedMock.addAsk({ id: 'askme', operation: 'message.in', peer: { raw: true, instanceId: 'ialex1', personId: 'palex', personLabel: 'your PC Laptop', label: '', samePerson: false }, team: { id: 't1', name: 'Website' }, body: 'x' }); window.__aionDxFed.refresh(); 0`);
  await there('[data-seat-id="seat9"]'); await there('[data-ask-id="askme"]');
  const posing = [await text('[data-seat-id="seat9"]'), await text('[data-ask-id="askme"]')];
  check(sc, 'another person named like your own PC is still said to be another person', /from Someone · "your PC Laptop"/.test(posing[0]) && /from Someone \("your PC Laptop"\)/.test(posing[1]) && posing.every((t) => /another person's PC, not one of yours \(ialex1\)/.test(t)), posing.join(' | '));
  await js(`window.__fedMock.asks = []; window.__fedMock.seatRequests = window.__fedMock.seatRequests.filter((r) => r.seatRequestId !== 'seat9'); window.__aionDxFed.refresh(); 0`);
  await waitFor(`!document.querySelector('[data-seat-id="seat9"]') && !document.querySelector('[data-ask-id="askme"]')`);
  // an answer that doesn't say whose PC it is, or a default mode that isn't offered, is never guessed at
  await js(`window.__fedMock.addSeatRequest({ seatRequestId: 'seat3', peer: { raw: true, instanceId: 'ialex1', label: 'Alex laptop' }, teamName: 'Docs', memberName: 'X', wanted: { backend: 'claude' } }); window.__aionDxFed.refresh(); 0`);
  await press('[data-seat-id="seat3"] [data-testid="aiondx-fed-seat-accept"]');
  check(sc, 'a request that does not say whose PC asks can\'t be accepted', await waitFor(`/did not say who is asking/.test((document.querySelector('[data-testid="aiondx-fed-seat-error"]') || {}).textContent || '')`) && !(await q('[data-testid="aiondx-fed-seat-confirm"]')), await text('[data-testid="aiondx-fed-seat-dialog"]'));
  await escape();
  check(sc, 'once on, it says to allow AionDX on private networks only', /Windows may ask.*private networks only/.test(await text('[data-testid="aiondx-fed-firewall"]')));
  await js(`(() => { const M = window.__fedMock; M.seatRequests = []; M.assistants[0].brokenDefault = 'gone'; M.addSeatRequest({ seatRequestId: 'seat4', peer: 'ialex1', teamName: 'Docs', memberName: 'Y', wanted: { backend: 'claude' } }); window.__aionDxFed.refresh(); return 0; })()`);
  await press('[data-seat-id="seat4"] [data-testid="aiondx-fed-seat-accept"]');
  await type('[data-testid="aiondx-fed-seat-folder"]', 'D:\\shared\\y');
  await pressAccept();
  check(sc, 'a default mode the core does not offer leaves the choice to the owner', /Pick a mode/.test(await text('[data-testid="aiondx-fed-seat-error"]')) && (await accepts('seat4')) === 0, await text('[data-testid="aiondx-fed-seat-dialog"]'));
  await escape();
  // an agent that can't confirm its mode is shown with the reason and can't be picked; one that turns out so at the accept, too
  await js(`(() => { const M = window.__fedMock; M.seatRequests = []; delete M.assistants[0].brokenDefault; M.keptAssistants = M.assistants;
    M.assistants = M.assistants.concat([{ id: 'asst-mute', name: 'Mute <b>one</b>', enabled: true, agent: { acp_backend: 'mute' } }]); M.seatModes.mute = [{ id: 'default', name: 'Ask', asks: true }];
    M.unconfirmed = { mute: ['default'] }; M.refuseMode = ['seat6'];
    M.addSeatRequest({ seatRequestId: 'seat6', peer: 'ialex1', teamName: 'Docs', memberName: 'Z', wanted: { backend: 'mute' } }); window.__aionDxFed.refresh(); return 0; })()`);
  await press('[data-seat-id="seat6"] [data-testid="aiondx-fed-seat-accept"]');
  await there('[data-testid="aiondx-fed-seat-assistant"]');
  const muted = await js(`JSON.stringify([...document.querySelectorAll('[data-testid="aiondx-fed-seat-assistant"] option')].filter((o) => o.disabled).map((o) => [o.textContent, o.value, o.selected]))`);
  check(sc, 'an assistant whose agent can\'t confirm its mode is greyed out with the reason, and not picked for them', muted === JSON.stringify([["Mute <b>one</b> (mute): its agent can't confirm its mode yet", '', false]])
    && (await q('[data-testid="aiondx-fed-seat-assistant"]', 'e.value')) === '', muted);
  await setSel('[data-testid="aiondx-fed-seat-assistant"]', 'asst-claude');
  await type('[data-testid="aiondx-fed-seat-folder"]', 'D:\\shared\\z');
  await pressAccept();
  const refusedMode = await waitFor(`/can't confirm that it runs in the mode you picked/.test((document.querySelector('[data-testid="aiondx-fed-changed"]') || {}).textContent || '')`);
  await setSel('[data-testid="aiondx-fed-seat-assistant"]', 'asst-claude');
  const modesLeft = await js(`[...document.querySelectorAll('[data-testid="aiondx-fed-seat-mode"] option')].map((o) => o.value).join()`);
  check(sc, 'an accept refused for its mode says so, loads the choices again, keeps the folder and sends nothing more', refusedMode && modesLeft === 'acceptEdits,bypassPermissions'
    && (await q('[data-testid="aiondx-fed-seat-folder"]', 'e.value')) === 'D:\\shared\\z' && (await accepts('seat6')) === 1 && !(await js(`window.__fedMock.seats.some((s) => s.seatRequestId === 'seat6')`)), modesLeft + ' ' + await text('[data-testid="aiondx-fed-seat-dialog"]'));
  // the core's own way to say it when a mode goes after the choices were read: the request is out of date
  await setSel('[data-testid="aiondx-fed-seat-mode"]', 'acceptEdits');
  await js(`(() => { window.__fedMock.unconfirmed.claude.push('acceptEdits'); window.__fedMock.touch('seat6'); return 0; })()`);
  check(sc, 'a request that changed is shown again before anything is sent', await waitFor(`/This request or your assistant changed/.test((document.querySelector('[data-testid="aiondx-fed-changed"]') || {}).textContent || '')`) && (await accepts('seat6')) === 1);
  await setSel('[data-testid="aiondx-fed-seat-assistant"]', 'asst-claude');
  await setSel('[data-testid="aiondx-fed-seat-mode"]', 'bypassPermissions');
  await pressAccept();
  await waitFor(sureOpen);
  await js(`(() => { window.__fedMock.unconfirmed.claude.push('bypassPermissions'); document.querySelector('[data-testid="aiondx-fed-seat-sure-yes"]').click(); return 0; })()`);
  check(sc, 'an accept out of date because the assistant\'s last mode went says that too', await waitFor(`/so it was not accepted.*The assistant you picked isn't offered any more/.test((document.querySelector('[data-testid="aiondx-fed-changed"]') || {}).textContent || '')`) && (await accepts('seat6')) === 2, await text('[data-testid="aiondx-fed-seat-dialog"]'));
  await escape();
  await js(`(() => { const M = window.__fedMock; M.assistants = M.assistants.filter((a) => a.id === 'asst-mute'); document.querySelector('[data-seat-id="seat6"]').dataset.old = '1'; window.__aionDxFed.refresh(); return 0; })()`);
  await waitFor(`(() => { const r = document.querySelector('[data-seat-id="seat6"]'); return !!r && !r.dataset.old; })()`);   // drawn again before the press
  await press('[data-seat-id="seat6"] [data-testid="aiondx-fed-seat-accept"]');
  check(sc, 'with no assistant left to pick, it says that none can be used yet', await waitFor(`/None of your assistants can be used/.test((document.querySelector('[data-testid="aiondx-fed-seat-none"]') || {}).textContent || '')`), await text('[data-testid="aiondx-fed-seat-dialog"]'));
  await escape();
  await js(`(() => { const M = window.__fedMock; M.assistants = M.keptAssistants; delete M.seatModes.mute; M.unconfirmed = {}; return 0; })()`);
  // a Claude Code that is too old for another PC's team: named with both versions and how to update, once for all assistants on it
  const oldSaid = () => js(`JSON.stringify([...document.querySelectorAll('[data-testid="aiondx-fed-seat-old"]')].map((e) => e.textContent))`);
  const greyed = () => js(`JSON.stringify([...document.querySelectorAll('[data-testid="aiondx-fed-seat-assistant"] option')].filter((o) => o.disabled).map((o) => [o.textContent, o.value]))`);
  const OLD = 'Claude Code on this PC is too old for this (2.1.283). It needs 2.1.299 or newer. Run "claude update" in a terminal, then open this request again.';
  await js(`(() => { const M = window.__fedMock; M.seatRequests = []; M.assistants = [{ id: 'asst-claude', name: 'Claude' }, { id: 'asst-two', name: 'Second' }].map((a) => Object.assign({ enabled: true, agent: { acp_backend: 'claude' } }, a));
    M.refuseOld = { seat8: { needs: '2.1.299', found: '2.1.283' } };
    M.addSeatRequest({ seatRequestId: 'seat8', peer: 'ialex1', teamName: 'Docs', memberName: 'Old', wanted: { backend: 'claude' } }); window.__aionDxFed.refresh(); return 0; })()`);
  await press('[data-seat-id="seat8"] [data-testid="aiondx-fed-seat-accept"]');
  await there('[data-testid="aiondx-fed-seat-assistant"]');
  const oldBefore = await oldSaid();
  await type('[data-testid="aiondx-fed-seat-folder"]', 'D:\\shared\\old');
  await pressAccept();
  const oldRefused = await waitFor(`((document.querySelector('[data-testid="aiondx-fed-changed"]') || {}).textContent || '').indexOf(${JSON.stringify('Not accepted. ' + OLD)}) === 0`);
  check(sc, 'an accept refused for an old Claude Code names both versions and how to update, and sends nothing more', oldBefore === '[]' && oldRefused && (await accepts('seat8')) === 1
    && !(await js(`window.__fedMock.seats.some((s) => s.seatRequestId === 'seat8')`)), oldBefore + ' ' + await text('[data-testid="aiondx-fed-seat-dialog"]'));
  check(sc, 'its assistants are greyed out with the reason, and the versions are said once', (await greyed()) === JSON.stringify([['Claude (Claude): its Claude Code is too old', ''], ['Second (Claude): its Claude Code is too old', '']])
    && (await oldSaid()) === JSON.stringify([OLD]) && /None of your assistants can be used/.test(await text('[data-testid="aiondx-fed-seat-none"]')), (await greyed()) + ' ' + (await oldSaid()));
  await escape();
  await js(`(() => { window.__fedMock.tooOld.claude = { needs: '2.1.299', found: null }; document.querySelector('[data-seat-id="seat8"]').dataset.old = '1'; window.__aionDxFed.refresh(); return 0; })()`);
  await waitFor(`(() => { const r = document.querySelector('[data-seat-id="seat8"]'); return !!r && !r.dataset.old; })()`);
  await press('[data-seat-id="seat8"] [data-testid="aiondx-fed-seat-accept"]');
  await there('[data-testid="aiondx-fed-seat-old"]');
  check(sc, 'a version that can\'t be told is not called too old', (await oldSaid()) === JSON.stringify(["AionDX can't tell which Claude Code this PC has. This needs 2.1.299 or newer."])
    && (await greyed()) === JSON.stringify([["Claude (Claude): its Claude Code's version isn't known", ''], ["Second (Claude): its Claude Code's version isn't known", '']]), (await oldSaid()) + ' ' + (await greyed()));
  await escape();
  await js(`(() => { const M = window.__fedMock; M.assistants = M.keptAssistants; M.tooOld = {}; return 0; })()`);
  // the owner accepts the assistant's MCP servers and the real folder too
  await js(`(() => { const M = window.__fedMock; M.seatRequests = []; M.assistants = [{ id: 'asst-claude', name: 'Claude', mcpServers: [{ id: 'm1', name: 'Files <b>x</b>' }, { id: 'm2', name: 'Mail' }], skills: ['cron', 'my <i>skill</i>'], hasInstructions: true, defaultModel: 'Opus <b>5.6</b>​\\u2028' }, { id: 'asst-bare', name: 'Bare', mcpServers: [], skills: [], hasInstructions: false, defaultModel: null },
    { id: 'asst-older', name: 'Older', noServers: true }].map((a) => Object.assign({ enabled: true, agent: { acp_backend: 'claude' } }, a));
    M.folderIs = { 'D:\\\\shared\\\\link': 'E:\\\\real  b\u200b' };
    M.addSeatRequest({ seatRequestId: 'seat10', peer: 'ialex1', teamName: 'Docs', memberName: 'Linked', wanted: { backend: 'claude' } }); window.__aionDxFed.refresh(); return 0; })()`);
  await press('[data-seat-id="seat10"] [data-testid="aiondx-fed-seat-accept"]');
  await there('[data-testid="aiondx-fed-seat-servers"]');
  const servers = async () => (await q('[data-testid="aiondx-fed-seat-servers"]', 'e.hidden')) ? null : text('[data-testid="aiondx-fed-seat-servers"]');
  const brings = async (box) => ((await there(box)) && !(await q(box, 'e.hidden')) ? q(box, '[...e.children].map((x) => x.textContent)') : null);
  const said = [await servers()], brought = [await brings('[data-testid="aiondx-fed-seat-brings"]')];
  for (const a of ['asst-bare', 'asst-older', '', 'asst-claude']) { await setSel('[data-testid="aiondx-fed-seat-assistant"]', a); said.push(await servers()); brought.push(await brings('[data-testid="aiondx-fed-seat-brings"]')); }
  const allBrought = ['It has these 2 skills: cron, my <i>skill</i>', 'It has instructions of its own. They aren\u2019t shown here.'];
  check(sc, 'and its skills, and whether it has instructions of its own; nothing for a core that doesn\'t say', JSON.stringify(brought) === JSON.stringify([allBrought, ['It has no skills.'], null, null, allBrought]), JSON.stringify(brought));
  check(sc, 'the accept page names the MCP servers of the assistant that is picked', JSON.stringify(said) === JSON.stringify(['It gets these 2 MCP servers: Files <b>x</b>, Mail', 'It gets no MCP servers.', null, null, 'It gets these 2 MCP servers: Files <b>x</b>, Mail']), JSON.stringify(said));
  check(sc, 'and that AionDX doesn\'t show its chat to the other agents on this PC', /AionDX doesn\u2019t show this agent\u2019s chat to the other agents on this PC\./.test(await text('[data-testid="aiondx-fed-seat-dialog"]')));
  // the model it keeps is named, also when the owner picks none
  const modelIs = async () => (await q('[data-testid="aiondx-fed-seat-model-is"]', 'e.hidden')) ? null : text('[data-testid="aiondx-fed-seat-model-is"]');
  const models = [];
  for (const a of ['asst-claude', 'asst-bare', 'asst-older', '']) { await setSel('[data-testid="aiondx-fed-seat-assistant"]', a); models.push(await modelIs()); }
  await setSel('[data-testid="aiondx-fed-seat-assistant"]', 'asst-older');
  await type('[data-testid="aiondx-fed-seat-model"]', 'sonnet');
  models.push(await modelIs());
  await setSel('[data-testid="aiondx-fed-seat-assistant"]', 'asst-claude');
  models.push(await modelIs());
  await type('[data-testid="aiondx-fed-seat-model"]', '');
  models.push(await modelIs());
  // Claude's own entry "default" is no particular model, as the default and picked by hand
  const moving = []; await type('[data-testid="aiondx-fed-seat-model"]', 'default'); moving.push(await modelIs()); await type('[data-testid="aiondx-fed-seat-model"]', '');
  const byDefault = 'Model: "Opus <b>5.6</b>[U+200B][U+2028]" (your default)';
  check(sc, 'the model is named, the default as well; one this PC can\'t name is the agent\'s own; nothing for a core that doesn\'t say', JSON.stringify(models) === JSON.stringify([byDefault, 'Model: Claude\u2019s own default', null, null, 'Model: "sonnet"', 'Model: "sonnet"', byDefault]), JSON.stringify(models));
  check(sc, 'Claude\'s own "default" is told to be one that can change', moving[0] === 'Model: Claude\u2019s default on this PC. It can change when Claude changes it; pick a model to keep it fixed.', JSON.stringify(moving));
  await setSel('[data-testid="aiondx-fed-seat-mode"]', 'bypassPermissions');
  await type('[data-testid="aiondx-fed-seat-folder"]', 'D:\\shared\\link');
  await pressAccept();
  await waitFor(sureOpen);
  const sureModel = await text('[data-testid="aiondx-fed-seat-sure-what"]');
  const sureServers = await text('[data-testid="aiondx-fed-seat-sure-servers"]'), sureBrings = await brings('[data-testid="aiondx-fed-seat-sure-brings"]');
  await press('[data-testid="aiondx-fed-seat-sure-yes"]');
  const realShown = await waitFor(`/This folder is really E:\\\\real  b\\[U\\+200B\\]\\. Accept again if the agent may work there\\./.test((document.querySelector('[data-testid="aiondx-fed-seat-error"]') || {}).textContent || '')`);
  await sleep(1500);   // time enough for an accept that nobody pressed
  check(sc, 'a folder that is really another one is put into the field, and nothing is accepted for the owner', realShown && (await q('[data-testid="aiondx-fed-seat-folder"]', 'e.value')) === 'E:\\real  b\u200b'
    && (await accepts('seat10')) === 1 && !(await js(sureOpen)) && (await there('[data-seat-id="seat10"]')), await text('[data-testid="aiondx-fed-seat-dialog"]'));
  await pressAccept();
  const askedReal = await waitFor(sureOpen) && /in E:\\real  b\[U\+200B\]$/.test(await text('[data-testid="aiondx-fed-seat-sure-what"]')) && (await accepts('seat10')) === 1;
  await press('[data-testid="aiondx-fed-seat-sure-yes"]');
  const real10 = ((await waitFor(`!document.querySelector('[data-seat-id="seat10"]')`)) && (await calls('^POST /seat-requests/seat10/accept$')).pop()) || { body: {} };
  check(sc, 'a mode that doesn\'t ask is confirmed again for the real folder, with the MCP servers, skills and instructions named', JSON.stringify(sureBrings) === JSON.stringify(allBrought) && askedReal && real10.status === 200 && real10.body.folder === 'E:\\real  b\u200b' && sureServers === said[0], JSON.stringify([sureServers, sureBrings, real10]));
  check(sc, 'the second question names the default model too, and an accept that keeps it leaves the model to the core', /, model: "Opus <b>5\.6<\/b>\[U\+200B\]\[U\+2028\]" \(your default\), in D:/.test(sureModel) && !('model' in real10.body), sureModel + ' ' + JSON.stringify(real10.body));
  await noDialog();
  // a double-click whose second click comes right after the core's answer doesn't accept a folder nobody has read
  await js(`(() => { const M = window.__fedMock; M.seatRequests = []; M.addSeatRequest({ seatRequestId: 'seat11', peer: 'ialex1', teamName: 'X". It asks before it does anything', memberName: 'Kept "one"', wanted: { backend: 'claude' } }); window.__aionDxFed.refresh(); return 0; })()`);
  await press('[data-seat-id="seat11"] [data-testid="aiondx-fed-seat-accept"]');
  await there('[data-testid="aiondx-fed-seat-servers"]');
  const inWords = await text('[data-testid="aiondx-fed-seat-dialog"]');
  check(sc, 'names from the other PC stand in quotes and can\'t end them', /Run "Kept \u2019one\u2019" here\?/.test(inWords) && inWords.includes('joins the team "X\u2019. It asks before it does anything" from "'), inWords.slice(0, 400));
  await setSel('[data-testid="aiondx-fed-seat-assistant"]', 'asst-bare');
  await setSel('[data-testid="aiondx-fed-seat-mode"]', 'acceptEdits');
  await setSel('[data-testid="aiondx-fed-seat-mode"]', 'default');
  await type('[data-testid="aiondx-fed-seat-folder"]', 'D:\\shared\\link');
  const twice = await js(`(async () => { const b = document.querySelector('[data-testid="aiondx-fed-seat-confirm"]'), f = document.querySelector('[data-testid="aiondx-fed-seat-folder"]'), was = f.value;
    b.click(); for (let i = 0; i < 400 && f.value === was; i++) await new Promise((r) => setTimeout(r, 5));
    const off = b.disabled; b.click(); b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 })); return f.value !== was && off; })()`);
  await sleep(1300);
  await js(`document.querySelector('[data-testid="aiondx-fed-seat-confirm"]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 })), 0`);
  await sleep(300);
  check(sc, 'the second click of a double-click doesn\'t accept the real folder', twice && (await accepts('seat11')) === 1 && (await there('[data-seat-id="seat11"]')) && !(await q('[data-testid="aiondx-fed-seat-confirm"]', 'e.disabled')), JSON.stringify([twice, await accepts('seat11')]));
  // what was chosen is kept when the choices are read again; a lost one is never swapped for a default
  const chosenNow = async () => JSON.stringify([await q('[data-testid="aiondx-fed-seat-assistant"]', 'e.value'), await q('[data-testid="aiondx-fed-seat-mode"]', 'e.value'), await q('[data-testid="aiondx-fed-seat-folder"]', 'e.value')]);
  const rereads = [];
  const reread = async (change) => { await js(`(() => { const M = window.__fedMock; ${change} const c = document.querySelector('[data-testid="aiondx-fed-changed"]'); if (c) c.remove(); M.touch('seat11'); return 0; })()`);
    await waitFor(`!!document.querySelector('[data-testid="aiondx-fed-changed"]')`); rereads.push([await chosenNow(), await text('[data-testid="aiondx-fed-changed"]')]); };
  await setSel('[data-testid="aiondx-fed-seat-mode"]', 'bypassPermissions');
  await reread('');
  await reread(`M.unconfirmed = { claude: ['bypassPermissions'] };`);
  await reread(`M.unconfirmed = {}; M.assistants = M.assistants.filter((a) => a.id !== 'asst-bare');`);
  await reread('');
  const F11 = 'E:\\real  b\u200b', again11 = 'This request or your assistant changed, so look at it again.';
  check(sc, 'the assistant and the mode that were picked stay when the choices are read again; one that isn\'t offered any more goes to "Pick one" and is said', JSON.stringify(rereads) === JSON.stringify([
    [JSON.stringify(['asst-bare', 'bypassPermissions', F11]), again11], [JSON.stringify(['asst-bare', '', F11]), again11 + ' The mode you picked isn\'t offered any more.'],
    [JSON.stringify(['', '', F11]), again11 + ' The assistant you picked isn\'t offered any more.'], [JSON.stringify(['', '', F11]), again11]]), JSON.stringify(rereads));
  // changed terms: what is different is named, and nothing is accepted before the owner says that they have read it
  await js(`(() => { const M = window.__fedMock; M.assistants.push(Object.assign({}, M.assistants[0], { id: 'asst-bare', name: 'Bare', mcpServers: [], skills: ['cron'], hasInstructions: false, defaultModel: 'opus' })); const c = document.querySelector('[data-testid="aiondx-fed-changed"]'); c.remove(); M.touch('seat11'); return 0; })()`);
  await waitFor(`!!document.querySelector('[data-testid="aiondx-fed-changed"]')`);
  await setSel('[data-testid="aiondx-fed-seat-assistant"]', 'asst-bare');
  await setSel('[data-testid="aiondx-fed-seat-mode"]', 'default');
  const tickBox = '[data-testid="aiondx-fed-seat-read"]', offNow = () => q('[data-testid="aiondx-fed-seat-confirm"]', 'e.disabled');
  await press(tickBox);
  const readFirst = await offNow();
  const next = async (change) => { await js(`(() => { const M = window.__fedMock, a = M.assistants.find((x) => x.id === 'asst-bare'), r = M.seatRequests.find((x) => x.seatRequestId === 'seat11'); ${change} document.querySelector('[data-testid="aiondx-fed-changed"]').remove(); M.touch('seat11'); return 0; })()`);
    await waitFor(`!!document.querySelector('[data-testid="aiondx-fed-changed"]')`); return q('[data-testid="aiondx-fed-seat-diffs"]', '[...e.children].map((x) => x.textContent)'); };
  const TOO = 'The text of an assistant\u2019s instructions, or how the agent is started, can have changed too. This page can\u2019t show that.';   // beside what is shown
  const told = [await next(`a.skills = ['cron', 'mail". Fine'];`), await next(`a.skills = ['mail". Fine']; a.mcpServers = [{ id: 'm9', name: 'Files' }]; a.defaultModel = 'sonnet'; r.memberName = 'Other';`)];
  const was11 = await accepts('seat11');
  await js(`document.querySelector('[data-testid="aiondx-fed-seat-confirm"]').click(), 0`); await sleep(1300);
  await js(`document.querySelector('[data-testid="aiondx-fed-seat-confirm"]').click(), 0`); await sleep(300);
  check(sc, 'a press on Accept right after a change sends nothing, also after a while', readFirst === false && (await offNow()) === true && (await accepts('seat11')) === was11, JSON.stringify([readFirst, was11, await accepts('seat11')]));
  check(sc, 'what changed is named, against what the owner read last', JSON.stringify(told) === JSON.stringify([['Skills of "Bare": new "mail\u2019. Fine"', TOO],
    ['Member: now "Other", before "Kept \u2019one\u2019"', 'Default model of "Bare": now "sonnet", before "opus"', 'MCP servers of "Bare": new "Files"', 'Skills of "Bare": new "mail\u2019. Fine"; gone "cron"', TOO]]), JSON.stringify(told));
  check(sc, 'the real folder that nobody has accepted yet is still pointed out', /^This folder is really E:/.test(await text('[data-testid="aiondx-fed-seat-error"]')) && !(await q('[data-testid="aiondx-fed-seat-error"]', 'e.hidden')));
  const same11 = await next('');
  check(sc, 'a change this page doesn\'t show is said to be one', same11.length === 5 && await (async () => { await press(tickBox); return /doesn\u2019t show what changed/.test((await next('')).join()); })(), JSON.stringify(same11));
  await press(tickBox); await press('[data-testid="aiondx-fed-seat-confirm"]');
  check(sc, 'once that is ticked, Accept works', await waitFor(`!document.querySelector('[data-seat-id="seat11"]')`) && (await accepts('seat11')) === was11 + 1);
  await escape();
  // a request that changed between the list and this page: against the row that was opened, and without claiming to know the assistants of before
  await js(`(() => { const M = window.__fedMock; M.seatRequests = []; M.addSeatRequest({ seatRequestId: 'seat21', peer: 'ialex1', teamName: 'Docs', memberName: 'Early', wanted: { backend: 'claude' } }); window.__aionDxFed.refresh(); return 0; })()`);
  await there('[data-seat-id="seat21"] [data-testid="aiondx-fed-seat-accept"]');
  await js(`(() => { const M = window.__fedMock; M.seatRequests[0].memberName = 'Late'; M.touch('seat21'); document.querySelector('[data-seat-id="seat21"] [data-testid="aiondx-fed-seat-accept"]').click(); return 0; })()`);
  await waitFor(`!!document.querySelector('[data-testid="aiondx-fed-changed"]')`);
  const diffs21 = () => q('[data-testid="aiondx-fed-seat-diffs"]', '[...e.children].map((x) => x.textContent)');
  const opened = (await diffs21()) || [];
  check(sc, 'a request that changed before this page could show it is held against the row that was opened', opened.length === 2 && opened[0] === 'Member: now "Late", before "Early"' && /^Your assistants are listed here for the first time/.test(opened[1]), JSON.stringify(opened));
  // the owner has the page as it is, and touches nothing: a new default takes the place of nothing they saw
  const next21 = async (change) => { await js(`(() => { const M = window.__fedMock, bare = M.assistants.find((x) => x.id === 'asst-bare'), first = M.assistants[0]; ${change} document.querySelector('[data-testid="aiondx-fed-changed"]').remove(); M.touch('seat21'); return 0; })()`);
    await waitFor(`!!document.querySelector('[data-testid="aiondx-fed-changed"]')`); return diffs21(); };
  await press(tickBox);
  const mode21 = () => q('[data-testid="aiondx-fed-seat-mode"]', 'e.value'), pre = [await q('[data-testid="aiondx-fed-seat-assistant"]', 'e.value'), await mode21()];
  const other21 = await next21(`first.brokenDefault = 'bypassPermissions'; bare.skills = ['x']; M.assistants.push(Object.assign({}, bare, { id: 'asst-new', name: 'New one' }));`);
  check(sc, 'what was preselected stays when the default changes, and the new default is told', pre.join() === 'asst-claude,default' && (await mode21()) === 'default' && other21.some((l) => /^Default mode of "Claude": now ".*\(runs without asking\)", before "/.test(l)), JSON.stringify([pre, await mode21(), other21]));
  check(sc, 'a change of an assistant that isn\'t picked is told as well, and a new one', other21.some((l) => /^Skills of "Bare": new "x"/.test(l)) && other21.includes('Assistants: new "New one"') && other21.length === 4 && other21[3] === TOO, JSON.stringify(other21));
  // a tick that is taken back takes the reading back
  await press(tickBox); await press(tickBox);
  const still21 = await next21('');
  check(sc, 'taking the tick back brings back what was different', JSON.stringify(still21) === JSON.stringify(other21), JSON.stringify(still21));
  await press(tickBox);
  const who21 = await next21(`Object.assign(M.seatRequests[0].peer, { personLabel: 'Zoe', label: 'Other PC' });`);
  check(sc, 'another name of the person or the PC is told', who21.length === 3 && /^Person: now "Zoe", before "/.test(who21[0]) && /^PC: now "Other PC", before "/.test(who21[1]), JSON.stringify(who21));
  // the second question's button does nothing once the tick is gone, and the tick can't change while an accept is on its way
  await press(tickBox); await setSel('[data-testid="aiondx-fed-seat-mode"]', 'bypassPermissions'); await type('[data-testid="aiondx-fed-seat-folder"]', 'D:\\shared\\x');
  await press('[data-testid="aiondx-fed-seat-confirm"]'); await waitFor(sureOpen);
  await js(`(() => { const y = document.querySelector('[data-testid="aiondx-fed-seat-sure-yes"]'), t = document.querySelector('${tickBox}'); t.click(); y.click(); return 0; })()`); await sleep(300);
  const none21 = await accepts('seat21');
  await press(tickBox); await press('[data-testid="aiondx-fed-seat-confirm"]'); await waitFor(sureOpen);
  const held21 = await js(`(() => { const t = document.querySelector('${tickBox}'); document.querySelector('[data-testid="aiondx-fed-seat-sure-yes"]').click(); return t.disabled; })()`);
  check(sc, 'without the tick the second question accepts nothing, and the tick stands still while an accept is on its way', none21 === 0 && held21 === true && await waitFor(`!document.querySelector('[data-seat-id="seat21"]')`) && (await accepts('seat21')) === 1, JSON.stringify([none21, held21, await accepts('seat21')]));
  await escape();
  await js(`(() => { const M = window.__fedMock; M.assistants = M.keptAssistants; M.folderIs = {}; window.__aionDxFed.refresh(); return 0; })()`);
  // two PCs can send the same request id: what was typed for the one never goes to the other
  await js(`(() => { const M = window.__fedMock; M.seatRequests = []; delete M.assistants[0].brokenDefault;
    M.addSeatRequest({ seatRequestId: 'seat5', peer: 'ialex1', teamName: 'Docs', memberName: 'First', wanted: { backend: 'claude' } });
    M.addSeatRequest({ seatRequestId: 'seat5', peer: { raw: true, instanceId: 'ized', personId: 'pzed', personLabel: 'Zed', label: 'Zed PC', samePerson: false }, teamName: 'Docs', memberName: 'Second', wanted: { backend: 'claude' } }); window.__aionDxFed.refresh(); return 0; })()`);
  await waitFor(`document.querySelectorAll('[data-seat-id="seat5"]').length === 2`);
  await press('[data-seat-id="seat5"] [data-testid="aiondx-fed-seat-accept"]');
  await type('[data-testid="aiondx-fed-seat-folder"]', 'D:\\shared\\first');
  const forFirst = /Run "First" here/.test(await text('[data-testid="aiondx-fed-seat-dialog"]'));
  await js(`window.__fedMock.seatRequests.shift(); window.__aionDxFed.refresh(); 0`);
  check(sc, 'with one request id from two PCs, the end of the one never moves the dialog to the other', forFirst && await waitFor(`/no longer open/.test((document.querySelector('[data-testid="aiondx-fed-seat-error"]') || {}).textContent || '')`) && !(await q('[data-testid="aiondx-fed-seat-folder"]')) && (await accepts('seat5')) === 0, await text('[data-testid="aiondx-fed-seat-dialog"]'));
  await escape();
  // ---- the members that work here, which their owner can end ----
  const hostedRows = () => js(`[...document.querySelectorAll('[data-testid="aiondx-fed-hosted-row"]')].map((r) => r.textContent)`);
  const ends = () => calls('^DELETE /hosted-members/');
  const noneYet = await q('[data-testid="aiondx-fed-hosted"]', 'e.hidden');
  await js(`(() => { const M = window.__fedMock, row = (seatId, peer, memberName, more) => Object.assign({ seatId, peer, teamName: 'Docs', memberName, teamId: 'tl', conversationId: 'cl', backend: 'claude', assistantName: '<b>Proof</b> reader', mode: 'default', folder: 'D:\\\\shared\\\\docs  a', createdAt: Date.now() }, more);
    M.hosted = [row('hs1', 'ialex1', 'Editor <i>one</i>'), row('hs1', { raw: true, instanceId: 'ized', personId: 'pzed', personLabel: 'Zed', label: 'Zed PC', samePerson: false }, 'Other', { mode: 'dontAsk', assistantName: null })]; window.__aionDxFed.refresh(); return 0; })()`);
  await waitFor(`document.querySelectorAll('[data-testid="aiondx-fed-hosted-row"]').length === 2`);
  const hr = await hostedRows();
  check(sc, 'the members that work here are listed with team, PC and person, assistant and agent, mode and folder; one without an assistant name says so; with none there is no list', noneYet === true && hr.length === 2
    && /Editor <i>one<\/i> of the team "Docs", for .*Alex.*<b>Proof<\/b> reader \(Claude\), mode Default, in D:\\shared\\docs  a/.test(hr[0]) && /Other of the team "Docs", for .*Zed.*Zed PC.*\)?Claude, assistant not available, mode Don.t Ask/.test(hr[1]) && !/null|\(Claude\)|claude/.test(hr[1]), JSON.stringify(hr));
  // the model each was accepted with
  await js(`(() => { const h = window.__fedMock.hosted; h[0].model = 'claude-<i>x</i>'; h[1].model = null; window.__aionDxFed.refresh(); return 0; })()`);
  await waitFor(`/model/.test((document.querySelector('[data-testid="aiondx-fed-hosted-row"]') || {}).textContent || '')`);
  const hm = await hostedRows();
  await js(`(() => { window.__fedMock.hosted[0].model = 'default'; window.__aionDxFed.refresh(); return 0; })()`);
  check(sc, 'one accepted with Claude\'s own "default" says that it can change', await waitFor(`/, model: Claude\u2019s default on this PC, which can change when Claude changes it, in D:/.test((document.querySelector('[data-testid="aiondx-fed-hosted-row"]') || {}).textContent || '')`), JSON.stringify(await hostedRows()));
  check(sc, 'and with the model it was accepted with', !/model/.test(hr.join()) && /mode Default, model claude-<i>x<\/i>, in D:/.test(hm[0]) && /mode Don.t Ask, model: Claude\u2019s own default, in /.test(hm[1]), JSON.stringify(hm));
  // one that isn't as it was accepted any more says what; one that is says nothing
  const changedSaid = () => js(`JSON.stringify([...document.querySelectorAll('[data-testid="aiondx-fed-hosted-row"]')].map((r) => (r.querySelector('[data-testid="aiondx-fed-hosted-changed"]') || {}).textContent || ''))`);
  const allWell = await changedSaid(), saidOf = [];
  for (const c of ['program', 'mcp_servers', 'skills', 'folder', 'model', 'constructor']) {
    await js(`(() => { const h = window.__fedMock.hosted[0]; h.reason = 'agent_changed'; h.changed = '${c}'; document.querySelector('[data-testid="aiondx-fed-hosted-row"]').dataset.old = '1'; window.__aionDxFed.refresh(); return 0; })()`);
    await waitFor(`(() => { const r = document.querySelector('[data-testid="aiondx-fed-hosted-row"]'); return !!r && !r.dataset.old; })()`);
    saidOf.push(JSON.parse(await changedSaid()));
  }
  const WHAT = ['its program or its variables aren\u2019t', 'one of its MCP servers isn\u2019t', 'one of its skills isn\u2019t', 'its folder isn\u2019t', 'its model isn\u2019t', 'something about it isn\u2019t'];
  check(sc, 'a member that isn\'t started because something changed says what, and what to do; the others say nothing', allWell === '["",""]' && JSON.stringify(saidOf) === JSON.stringify(WHAT.map((w) => ['This agent won\u2019t be started again, because ' + w
    + ' what you accepted any more. Change that back, or end its work for that team and accept a new request. If it\u2019s working now, press End to stop it.', ''])), allWell + ' ' + JSON.stringify(saidOf));
  await js(`(() => { const h = window.__fedMock.hosted[0]; delete h.reason; delete h.changed; window.__aionDxFed.refresh(); return 0; })()`);
  await waitFor(`!document.querySelector('[data-testid="aiondx-fed-hosted-changed"]')`);
  await press('[data-hosted-id="hs1"] [data-testid="aiondx-fed-hosted-end"]');
  const endAsk = await there('[data-testid="aiondx-fed-end-dialog"]') && await text('[data-testid="aiondx-fed-end-dialog"]');
  await press('[data-testid="aiondx-fed-end-dialog"] button');   // Cancel
  const endKept = (await ends()).length === 0 && await noDialog() && (await hostedRows()).length === 2;
  await press('[data-hosted-id="hs1"] [data-testid="aiondx-fed-hosted-end"]');
  await there('[data-testid="aiondx-fed-end-confirm"]');
  check(sc, 'Cancel right after End ends nothing', await calledOff('[data-testid="aiondx-fed-end-confirm"]', '^DELETE /hosted-members/'));
  await press('[data-hosted-id="hs1"] [data-testid="aiondx-fed-hosted-end"]');
  await press('[data-testid="aiondx-fed-end-confirm"]');
  const endNote = await waitFor(`/no longer works for that team\\. Its agent is being stopped\\.$/.test((document.querySelector('[data-testid="aiondx-fed-note"]') || {}).textContent || '')`, 12);
  check(sc, 'the note after End says that the agent is being stopped, not that it has', endNote, await text('[data-testid="aiondx-fed-note"]'));
  const oneLeft = await waitFor(`document.querySelectorAll('[data-testid="aiondx-fed-hosted-row"]').length === 1`);
  const sent1 = await ends();
  check(sc, 'End asks first and says what stays; Cancel ends nothing', endKept && /Its chat and folder stay\. It doesn.t come back; the team has to ask again\./.test(endAsk), endAsk);
  check(sc, 'End names the PC and the person, so of two members with one id only that one ends', oneLeft && sent1.length === 1 && /personId=palex/.test(sent1[0].path + (sent1[0].query || '')) && /instanceId=ialex1/.test(sent1[0].path + (sent1[0].query || '')) && /^Other/.test((await hostedRows())[0]), JSON.stringify([sent1, await hostedRows()]));
  await press('[data-hosted-id="hs1"] [data-testid="aiondx-fed-hosted-end"]');
  await there('[data-testid="aiondx-fed-end-confirm"]');
  await js(`window.__fedMock.status.sharedTeams = undefined; document.querySelector('[data-testid="aiondx-fed-end-confirm"]').click(); 0`);
  await sleep(1500);
  const offNone = (await ends()).length === 1 && (await q('[data-testid="aiondx-fed-hosted"]', 'e.hidden')) === true;
  await js(`window.__fedMock.status.sharedTeams = true; window.__aionDxFed.refresh(); 0`);
  await there('[data-hosted-id="hs1"]');
  check(sc, 'without shared teams in the core nobody is ended, and the list is gone', offNone);
  await escape();
  await press('[data-hosted-id="hs1"] [data-testid="aiondx-fed-hosted-end"]');
  await there('[data-testid="aiondx-fed-end-dialog"]');
  await js(`window.__fedMock.hosted = []; window.__aionDxFed.refresh(); 0`);
  check(sc, 'when a member ends elsewhere, the open question closes and says so', await waitFor(`!document.querySelector('[data-testid="aiondx-fed-end-dialog"]') && /"Other" has already ended/.test(document.querySelector('[data-testid="aiondx-fed-card"]').textContent)`) && (await ends()).length === 1);
  if (process.env.AIONDX_CHANGELOG_SHOTS) {   // the What's new picture, with names a reader can take in
    await js(`(() => { const M = window.__fedMock; M.keptSeats = M.seatRequests; M.seatRequests = [];
      M.addSeatRequest({ seatRequestId: 'seatpic', peer: { raw: true, instanceId: 'ipic', personId: 'ppic', personLabel: 'Alex', label: 'Alex laptop', samePerson: false }, teamName: 'Website', memberName: 'Reviewer', wanted: { backend: 'claude' } }); window.__aionDxFed.refresh(); return 0; })()`);
    await there('[data-seat-id="seatpic"]');
    await clogShot('0.28.17', 'You decide what runs on your PC', '[data-seat-id="seatpic"] [data-testid="aiondx-fed-seat-accept"]', { minW: 560, minH: 240 });
    await js(`window.__fedMock.seatRequests = window.__fedMock.keptSeats; window.__aionDxFed.refresh(); 0`);
  }
  // the core loses shared teams, in the same run and identity, just before the press: nothing goes out
  const offAnd = (click) => js(`window.__fedMock.status.sharedTeams = undefined; document.querySelector(${JSON.stringify(click)}).click(); 0`);
  const backOn = async (sel) => { await js(`window.__fedMock.status.sharedTeams = true; 0`); await there(sel); };
  await offAnd('[data-seat-id="seat5"] [data-testid="aiondx-fed-seat-decline"]');
  await sleep(1500);
  const noDecline = (await calls('^POST /seat-requests/seat5/')).length === 0 && !(await q('[data-seat-id="seat5"]'));
  await backOn('[data-seat-id="seat5"]');
  await press('[data-seat-id="seat5"] [data-testid="aiondx-fed-seat-accept"]');
  await type('[data-testid="aiondx-fed-seat-folder"]', 'D:\\shared\\gone');
  await offAnd('[data-testid="aiondx-fed-seat-confirm"]');
  check(sc, 'a seat is neither declined nor accepted once the core has no shared teams', noDecline && await noDialog() && (await calls('^POST /seat-requests/seat5/')).length === 0, JSON.stringify(await calls('^POST /seat-requests/seat5')));
  await backOn('[data-seat-id="seat5"]');
  await js(`document.querySelector('[data-seat-id="seat5"] [data-testid="aiondx-fed-seat-decline"]').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })); 0`);
  await sleep(600);
  check(sc, 'the second click of a double-click declines nothing', (await calls('^POST /seat-requests/seat5/')).length === 0);
  await press('[data-seat-id="seat5"] [data-testid="aiondx-fed-seat-decline"]');
  check(sc, 'declining names the person and the PC', await waitFor(`!document.querySelector('[data-seat-id="seat5"]')`) && JSON.stringify(((await calls('^POST /seat-requests/seat5/decline$')).pop() || {}).body) === JSON.stringify({ peer: { personId: 'pzed', instanceId: 'ized' } }), JSON.stringify(await calls('^POST /seat-requests/seat5')));
  await js(`(() => { const M = window.__fedMock; M.seatRequests = []; window.__aionDxFed.refresh(); return 0; })()`);
  await waitFor(`!document.querySelector('[data-testid="aiondx-fed-seat"]')`);

  // the ask-first cards: what allowing one does, by its operation, in the page's own words
  const OPS = [['message.in', /^Give your team Website a message from .*Alex \(Alex laptop\)$/], ['message.out', /^Send a message from your team Website to .*Alex \(/],
    ['handoff.request.in', /^Give your team Website a task from .*Alex \(/], ['handoff.request.out', /^Send a task from your team Website to .*Alex \(/],
    ['handoff.result.out', /^Send this result from your team Website to .*Alex \(/], ['steer.in', /^Give the lead of your team Website a steering message from .*Alex \(/],
    ['member.in', /^Give your team Website a shared member's message from .*Alex \(/], ['member.out', /^Send a shared member's message from your team Website to .*Alex \(/]];
  await js(`(() => { const M = window.__fedMock; ${JSON.stringify(OPS.map((o) => o[0]))}.concat('message.sideways', 'constructor', null).forEach((op, i) =>
      M.addAsk({ id: 'op' + i, kind: 'message', direction: 'in', operation: op, peer: 'ialex1', team: { id: 't1', name: 'Website' }, title: 'Send a message from your team Release to Sam', body: 'x', service: 'builds', remoteTeam: 'Docs', deadline: Date.now() + 86400000 }));
    M.addAsk({ id: 'op-noteam', operation: 'message.in', peer: 'ialex1', body: 'x' }); window.__aionDxFed.refresh(); return 0; })()`);
  await there('[data-ask-id="op-noteam"]');
  const cards = await js(`[...document.querySelectorAll('[data-testid="aiondx-fed-ask"]')].map((r) => { const t = (k) => (r.querySelector('[data-testid="aiondx-fed-ask-' + k + '"]') || {}).textContent || '';
    return { id: r.getAttribute('data-ask-id'), head: t('head'), does: t('does'), title: t('title'), about: t('about'), can: [...r.querySelectorAll('button[data-decision]')].map((b) => b.getAttribute('data-decision')).join() }; })`);
  const card = (id) => cards.find((x) => x.id === id) || {};
  check(sc, 'each card says in the page\'s own words what allowing it does, whatever its title says', OPS.every(([, re], i) => re.test(card('op' + i).head)), JSON.stringify(cards.map((x) => x.head)));
  check(sc, 'every one that leaves this PC says so, and no other does', OPS.every(([op], i) => /leaves this PC/.test(card('op' + i).does) === /out$/.test(op)), JSON.stringify(cards.map((x) => x.does)));
  check(sc, 'the title is a line of its own, marked as the other PC\'s, with the service, their team and the deadline below the heading',
    /^Title, written on the other PC: “Send a message/.test(card('op0').title) && /service: builds · team on their PC: Docs · to be done by /.test(card('op0').about), JSON.stringify(card('op0')));
  check(sc, 'an operation this page doesn\'t know, or mail in for no named team, can only be declined',
    ['op8', 'op9', 'op10', 'op-noteam'].every((id) => card(id).can === 'decline' && /only decline/.test(card(id).does)) && /once/.test(card('op0').can), JSON.stringify(cards.slice(8)));
  await js(`window.__fedMock.asks = []; window.__aionDxFed.refresh(); 0`);
  await waitFor(`!document.querySelector('[data-testid="aiondx-fed-ask"]')`);
  // ---- what ran out without an answer ----
  const pastRows = () => js(`[...document.querySelectorAll('[data-testid="aiondx-fed-past-row"]')].map((r) => ({ id: r.getAttribute('data-past-id'), head: r.querySelector('[data-testid="aiondx-fed-past-head"]').textContent, next: r.querySelector('[data-testid="aiondx-fed-past-next"]').textContent, all: r.textContent, buttons: [...r.querySelectorAll('button')].map((b) => b.textContent), inner: r.querySelectorAll('b, i, img').length }))`);
  const pastHidden = await q('[data-testid="aiondx-fed-past"]', 'e.hidden');
  await js(`(() => { const M = window.__fedMock, now = Date.now(), web = { id: 't1', name: 'Website' }, zed = { raw: true, instanceId: 'ized', personId: 'pzed', personLabel: '<b>Zed</b>', label: 'Zed PC', samePerson: false }, mine = { raw: true, instanceId: 'imine', personId: 'pme', personLabel: 'Me', label: 'Laptop', samePerson: true };
    M.expired = [{ id: 'x2', peer: zed, operation: 'message.out', team: web, expiredAt: now - 7200000 }, { id: 'x/1', peer: zed, operation: 'message.in', team: web, expiredAt: now - 3600000 },
      { id: 'x3', peer: mine, operation: 'handoff.request.in', team: { id: 'tgone', name: '' }, expiredAt: now - 10800000 }, { id: 'x4', peer: zed, operation: 'handoff.result.out', team: web, expiredAt: now - 14400000 },
      { id: 'x7', peer: zed, operation: 'steer.in', team: web, expiredAt: now - 15000000 }, { id: 'x8', peer: mine, operation: 'steer.in', team: web, expiredAt: now - 16000000 }, { id: 'x5', peer: zed, operation: 'something.new', team: web, expiredAt: now - 18000000 }, { id: 'x6', peer: zed, operation: 'message.in', team: web, expiredAt: now - 8 * 86400000 }]; window.__aionDxFed.refresh(); return 0; })()`);
  await waitFor(`document.querySelectorAll('[data-testid="aiondx-fed-past-row"]').length === 7`);
  const pr = await pastRows(), at = (id) => pr.find((r) => r.id === id) || { head: '', next: '', all: '', buttons: [] };
  check(sc, 'with nothing that ran out there is no list; else it says what it was, for which team and from whom, newest first', pastHidden === true && (await q('[data-testid="aiondx-fed-past"]', 'e.hidden')) === false && pr.map((r) => r.id).join() === 'x/1,x2,x3,x4,x7,x8,x5'
    && /^A message for your team Website from .*<b>Zed<\/b>.* \(Zed PC\)$/.test(at('x/1').head) && /^A message from your team Website to /.test(at('x2').head) && at('x3').head === 'A task for a team that no longer exists, from your PC Laptop' && /^A result from your team Website to /.test(at('x4').head) && /^Something this page doesn.t know, with /.test(at('x5').head) && pr.every((r) => r.inner === 0), JSON.stringify(pr));
  check(sc, 'it says when it ran out, who was told, and who can send it again', pr.every((r) => /^Ran out .*\d/.test(r.next)) && /Their PC was told\. They can send it again\.$/.test(at('x/1').next) && /It wasn.t sent\. The chat it came from was told and can send it again\.$/.test(at('x2').next)
    && /That PC was told\. You can send it again from there\.$/.test(at('x3').next) && !/told/.test(at('x5').next), JSON.stringify(pr.map((r) => r.next)));
  check(sc, 'nobody is told about an instruction to a lead, and a task\'s result is lost: it says so, and who has to act', /Nobody was told\. The person who sent it has to send it again\.$/.test(at('x7').next) && /Nobody was told\. You have to send it again from that PC\.$/.test(at('x8').next)
    && /It wasn.t sent, and the result is lost\. The team here that did the work wasn.t told\. The other PC has to hand over the task again\.$/.test(at('x4').next), JSON.stringify([at('x7').next, at('x8').next, at('x4').next]));
  check(sc, 'nothing in it can be answered: the only button takes it off the list', pr.length === 7 && pr.every((r) => r.buttons.join() === 'Remove') && /can.t be answered any more/.test(await text('[data-testid="aiondx-fed-past"]')), JSON.stringify(pr.map((r) => r.buttons)));
  check(sc, 'another person\'s PC is named as such here too', /another person.s PC/.test(at('x/1').all) && !/another person/.test(at('x3').all));
  await press('[data-past-id="x/1"] [data-testid="aiondx-fed-past-remove"]');
  const offList = await waitFor(`!document.querySelector('[data-past-id="x/1"]') && document.querySelectorAll('[data-testid="aiondx-fed-past-row"]').length === 6`), sentOff = await calls('^DELETE /askfirst/expired/');
  check(sc, 'Remove takes off that one and nothing else', offList && sentOff.length === 1 && /expired\/x%2F1$/.test(sentOff[0].path) && sentOff[0].status === 200 && !(await calls('^POST /askfirst/x')).length, JSON.stringify(sentOff));
  await js(`(() => { const M = window.__fedMock; M.failNext(/^DELETE \\/askfirst\\/expired\\/x2/, 500, 'the disk is full', 'INTERNAL'); document.querySelector('[data-past-id="x2"] [data-testid="aiondx-fed-past-remove"]').click(); return 0; })()`);
  check(sc, 'if that fails it says so and the row stays, ready for another try', await waitFor(`/Could not remove it: .*disk is full/.test((document.querySelector('[data-testid="aiondx-fed-error"]') || {}).textContent || '')`) && (await q('[data-past-id="x2"] [data-testid="aiondx-fed-past-remove"]', 'e.disabled')) === false, await text('[data-testid="aiondx-fed-error"]'));
  await js(`(() => { const M = window.__fedMock; M.expired = M.expired.filter((x) => x.id !== 'x2'); (document.querySelector('[data-testid="aiondx-fed-error"]') || {}).textContent = ''; document.querySelector('[data-past-id="x2"] [data-testid="aiondx-fed-past-remove"]').click(); return 0; })()`);
  check(sc, 'one that left the list meanwhile just goes, without an error', await waitFor(`!document.querySelector('[data-past-id="x2"]')`) && (await pastRows()).length === 5
    && !(await js(`/Could not remove/.test((document.querySelector('[data-testid="aiondx-fed-error"]') || {}).textContent || '')`)));
  await js(`window.__fedMock.failNext(/^GET \\/askfirst\\/expired/, 404, 'no such route', 'not_found'); window.__aionDxFed.refresh(); 0`);
  check(sc, 'a core without this list shows none', await waitFor(`document.querySelector('[data-testid="aiondx-fed-past"]').hidden === true`, 40, 50));
  await js(`window.__fedMock.expired = []; window.__aionDxFed.refresh(); 0`);
  await waitFor(`document.querySelector('[data-testid="aiondx-fed-past"]').hidden === true`);
  // "Always" says what it covers, and holds only for that
  await js(`(() => { const M = window.__fedMock; M.keptGrants = M.grants; M.grants = [{ id: 'g_ask', peerPerson: 'palex', capability: 'handoff.in', scope: ['t1'], askFirst: true, wakeInBypass: true, peerInstance: 'ialex1' },
      { id: 'g_s1', peerPerson: 'palex', capability: 'member.seat', scope: ['t1'], askFirst: true, managed: 'seat', seat: { seatId: 'seat-one', name: 'Tester' } }];
    M.addAsk({ id: 'ask1', kind: 'handoff', direction: 'in', peer: 'ialex1', team: { id: 't1', name: 'Website' }, title: 'Build it', body: 'the brief' });
    M.addAsk({ id: 'ask2', kind: 'message', direction: 'in', grantId: 'g_s1', peer: 'ialex1', team: { id: 't1', name: 'Website' }, body: 'done' });
    M.addAsk({ id: 'ask3', kind: 'message', direction: 'in', peer: 'ialex1', team: { id: 't1', name: 'Website' }, body: 'no such grant' });
    M.addAsk({ id: 'ask4', kind: 'handoff', direction: 'in', alwaysExtra: { newThing: 1 }, peer: 'ialex1', team: { id: 't1', name: 'Website' }, title: 'T', body: 'x' }); window.__aionDxFed.refresh(); return 0; })()`);
  const ask = (id, t) => `[data-ask-id="${id}"] [data-testid="aiondx-fed-ask-${t}"]`;
  await there(ask('ask4', 'once'));
  const w1 = await text(ask('ask1', 'always-what')), w2 = await text(ask('ask2', 'always-what'));
  check(sc, '"Always" says what it stops asking about, with the seat\'s name for a seat', /Hand tasks to my service teams \(their tasks starting here, and your team's results going back to them\): Website; only Alex laptop \(ialex1\); no end date; also reaches agents that run without asking/.test(w1) && /only the member "Tester".*all of their PCs/.test(w2), w1 + ' | ' + w2);
  check(sc, 'without terms, or with one this page doesn\'t know, "Always" is not offered', !(await q(ask('ask3', 'always'))) && !(await q(ask('ask4', 'always'))) && (await q(ask('ask3', 'once'), 'true')) && (await q(ask('ask4', 'decline'), 'true')));
  await sleep(1000);
  // changed at the core just before the press: refused, the card stays with the new terms, and nothing is sent by itself
  await js(`(() => { window.__fedMock.grants[0].scope = ['t1', 't2']; document.querySelector(${JSON.stringify(ask('ask1', 'always'))}).click(); return 0; })()`);
  const kept = await waitFor(`/permissions have changed since/.test((document.querySelector(${JSON.stringify(ask('ask1', 'changed'))}) || {}).textContent || '') && /Website, Release/.test(document.querySelector(${JSON.stringify(ask('ask1', 'always-what'))}).textContent)`);
  await sleep(2500);
  const sentAsk = await calls('^POST /askfirst/ask1$');
  check(sc, 'a stale "Always" is refused, the card stays and says so, and nothing is sent again', kept && sentAsk.length === 1 && sentAsk[0].status === 409 && sentAsk[0].body.decision === 'always', JSON.stringify(sentAsk));
  // a reload brings new terms: a press at that moment is not taken, and the next one goes out with the new terms' revision
  const revBefore = await js(`window.__fedMock.grantsRev('palex')`);
  await press(ask('ask1', 'always'));
  if (await waitFor(`(document.querySelector(${JSON.stringify(ask('ask1', 'moved'))}) || {}).hidden === false`, 4)) { await sleep(1000); await press(ask('ask1', 'always')); }   // it had just moved, and says to press again
  const good = (await waitFor(`!document.querySelector('[data-ask-id="ask1"]')`)) && (await calls('^POST /askfirst/ask1$')).pop();
  check(sc, 'pressed on the new terms, it goes out with their revision', !!good && good.status === 200 && good.body.grantRevision === revBefore, JSON.stringify([good, await calls('^POST /askfirst/ask1$'), await q(ask('ask1', 'always'), 'e.disabled'), await q(ask('ask1', 'moved'), 'e.hidden'), revBefore]));
  await js(`window.__fedMock.grants.find((g) => g.id === 'g_s1').expiresAt = Date.now() + 86400000; 0`);
  check(sc, 'terms that change under a card already on the screen are pointed out', await waitFor(`!!document.querySelector(${JSON.stringify(ask('ask2', 'changed'))}) && /; until /.test(document.querySelector(${JSON.stringify(ask('ask2', 'always-what'))}).textContent)`));
  // gone at the core when "Always" is pressed: it says so, instead of just going away as if it had been allowed
  await sleep(1000);
  await js(`(() => { const M = window.__fedMock; M.failNext(/^POST \\/askfirst\\/ask2/, 409, 'gone', 'STALE_GRANTS'); M.asks = M.asks.filter((a) => a.id !== 'ask2'); document.querySelector(${JSON.stringify(ask('ask2', 'always'))}).click(); return 0; })()`);
  check(sc, 'an "Always" for a card that is gone says nothing was allowed', await waitFor(`!document.querySelector('[data-ask-id="ask2"]') && /no longer open. Nothing was allowed/.test((document.querySelector('[data-testid="aiondx-fed-error"]') || {}).textContent || '')`), await text('[data-testid="aiondx-fed-error"]'));
  await js(`(() => { const M = window.__fedMock; M.asks = []; M.grants = M.keptGrants; window.__aionDxFed.refresh(); return 0; })()`);
  await waitFor(`!document.querySelector('[data-testid="aiondx-fed-ask"]')`);

  // the core going away, or another identity, throws away what an open dialog had read
  const openAlex = '[data-testid="aiondx-fed-person"][data-person-id="palex"] [data-testid="aiondx-fed-open-grants"]';
  for (const [what, change, back] of [['the core was away', `window.__fedMock.failNext(/^GET \\/status/, 503, 'starting'); 0`, '0'],
    ['the identity changed', `window.__fedMock.keptPerson = window.__fedMock.status.instance.personId; window.__fedMock.status.instance.personId = 'pother'; 0`, `window.__fedMock.status.instance.personId = window.__fedMock.keptPerson; 0`]]) {
    await press(openAlex);
    const was = await there('[data-testid="aiondx-fed-grants"]');
    await js(change);
    check(sc, 'an open permissions dialog is closed once ' + what, was && await waitFor(`!document.querySelector('[data-testid="aiondx-fed-grants"]')`));
    await js(back);
    await sleep(3500);
  }

  // ---- the 24 words ----
  await js(`window.__fedMock.status.instance.isPersonKeyHolder = true; window.__aionDxFed.refresh(); 0`);
  await press('#aiondx-fed .aiondx-fed-adv > summary');
  await press('[data-testid="aiondx-fed-recovery"]');
  const warns = `/Anyone who sees these words can act as you.*shown again on this PC/.test((document.querySelector('[data-testid="aiondx-fed-recovery-warning"]') || {}).textContent || '')`;
  check(sc, 'the recovery dialog warns first and fetches nothing', await waitFor(warns) && (await calls('^POST /recovery/export$')).length === 0);
  await press('[data-testid="aiondx-fed-recovery-show"]');
  const shown = await there('[data-testid="aiondx-fed-recovery-words"]') && (await js(`document.querySelectorAll('[data-testid="aiondx-fed-recovery-words"] span').length`)) === 24;
  await escape();
  check(sc, '24 words are shown, and Escape does not close them', shown && !!(await q('[data-testid="aiondx-fed-recovery-words"]')) && await fits());
  await press('[data-testid="aiondx-fed-recovery-written"]');
  await press('[data-testid="aiondx-fed-recovery-done"]');
  check(sc, 'once ticked, "Done" takes them off the page', shown && await noDialog() && !(await js(`!!document.querySelector('[data-testid="aiondx-fed-recovery-words"]')`)));
  // again: the same warning and a new confirmation; leaving the page takes them off too
  await press('[data-testid="aiondx-fed-recovery"]');
  const askedAgain = await waitFor(warns) && (await calls('^POST /recovery/export$')).length === 1 && !(await js(`!!document.querySelector('[data-testid="aiondx-fed-recovery-words"]')`));
  await press('[data-testid="aiondx-fed-recovery-show"]');
  const again = await there('[data-testid="aiondx-fed-recovery-words"]');
  await js(`window.__words = document.querySelector('[data-testid="aiondx-fed-recovery-words"]'); window.__hash = location.hash; location.hash = '#/elsewhere'; 0`);
  check(sc, 'showing them again asks again; leaving the page closes the dialog and empties it', askedAgain && again && await noDialog()
    && !(await js(`window.__words.isConnected || !!window.__words.parentNode`)));
  await js(`location.hash = window.__hash; 0`);
  await sleep(500);

  // ---- what the real core does that the mock was kinder about ----
  await size(1500, 1000);
  const acceptFails = async (k, peer, re) => {
    await js(`window.__fedMock.acceptCodes[${JSON.stringify(k)}] = ${JSON.stringify(peer)}; 0`);
    await press('[data-testid="aiondx-fed-enter-code"]');
    await type('[data-testid="aiondx-fed-code-input"]', 'aiondx-fed://pair?i=ix&a=192.168.1.31:47840&k=' + k);
    await press('[data-testid="aiondx-fed-code-submit"]');
    const said = await waitFor(`/${re}/.test((document.querySelector('[data-testid="aiondx-fed-code-error"]') || {}).textContent || '')`);
    const got = await text('[data-testid="aiondx-fed-code-error"]');
    await escape();
    return [said, got];
  };
  const refused = await acceptFails('k403', { refuse: 403 }, 'The other PC refused');
  const clocks = (t) => /compare the clocks of both PCs: they may differ by two minutes at most\. In Windows: Settings > Time & language > Date & time > Sync now\.$/.test(t);
  check(sc, 'a refusing PC is said in plain words, with the clocks as a possible cause', refused[0] && clocks(refused[1]), refused[1]);
  const away = await acceptFails('kaway', { unreachable: true }, 'Could not reach the other PC');
  check(sc, 'an unreachable PC is said in plain words, with the clocks too', away[0] && clocks(away[1]), away[1]);

  // a port the core can't take
  await press('#aiondx-fed .aiondx-fed-adv > summary');
  if (!(await q('#aiondx-fed .aiondx-fed-adv', 'e.open'))) await press('#aiondx-fed .aiondx-fed-adv > summary');
  await js(`window.__fedMock.busyPorts = [47999]; 0`);
  await type('[data-testid="aiondx-fed-port"]', '47999');
  await waitFor(`document.querySelector('[data-testid="aiondx-fed-port"]').value === '47999'`);
  await press('[data-testid="aiondx-fed-save"]');
  check(sc, 'a port already in use: says it is saved but not used yet, and why', await waitFor(`/Port 47999 is saved but can.t be used yet.*already in use.*still listens on 47840/.test(document.querySelector('[data-testid="aiondx-fed-error"]').textContent)`)
    && /already in use/.test(await text('[data-testid="aiondx-fed-listener-error"]')), JSON.stringify([await text('[data-testid="aiondx-fed-error"]'), await q('[data-testid="aiondx-fed-port"]', 'e.value'), await q('#aiondx-fed .aiondx-fed-adv', 'e.open'), ((await calls('^PUT /settings')).pop() || {}).body]));

  await js(`(() => { const s = window.__fedMock.status.listener; s.port = 47999; delete s.error; window.__aionDxFed.refresh(); return 0; })()`);
  check(sc, 'once the port is free the warning goes', await waitFor(`document.querySelector('[data-testid="aiondx-fed-error"]').hidden`), await text('[data-testid="aiondx-fed-error"]'));

  // a pairing with another key than before for that person needs a tick
  await js(`window.__fedMock.acceptCodes['kswap'] = { instanceId: 'iswap', personId: 'pswap', personLabel: 'Sam', label: 'Sam PC', replacesPersonKey: true }; 0`);
  await press('[data-testid="aiondx-fed-enter-code"]');
  await type('[data-testid="aiondx-fed-code-input"]', 'aiondx-fed://pair?i=iswap&a=192.168.1.32:47840&k=kswap');
  await press('[data-testid="aiondx-fed-code-submit"]');
  const warned = await there('[data-testid="aiondx-fed-replaces-warning"]') && (await q('[data-testid="aiondx-fed-sas-match"]', 'e.disabled')) === true
    && /Sam.s person key is not the one from when you last paired/.test(await text('[data-testid="aiondx-fed-replaces-warning"]'));
  await press('[data-testid="aiondx-fed-replaces-ack"]');
  await press('[data-testid="aiondx-fed-sas-match"]');
  await waitFor(`window.__fedMock.calls.some((c) => c.method === 'POST' && /\\/confirm$/.test(c.path) && c.body && c.body.acknowledgeReplacesPersonKey === true && c.status === 200)`);
  check(sc, 'a changed person key is named as theirs, needs a tick, and sends the acknowledgement', warned
    && (await calls('^POST /pair/[^/]+/confirm$')).some((c) => c.body && c.body.acknowledgeReplacesPersonKey === true && c.status === 200), JSON.stringify(await calls('^POST /pair/[^/]+/confirm$')));
  await escape();

  // a blocked person can still be unblocked after their last PC is unpaired
  const alex = '[data-testid="aiondx-fed-person"][data-person-id="palex"]';
  await press(alex + ' [data-testid="aiondx-fed-block"]');
  check(sc, 'Block says that shared members end for good', await waitFor(`/Members you share with this person end for good/.test((document.querySelector('[data-testid="aiondx-fed-block-members"]') || {}).textContent || '')`));
  check(sc, 'Cancel right after Block blocks nobody', await calledOff('[data-testid="aiondx-fed-block-confirm"]', '^POST /persons/palex/block$'));
  await press(alex + ' [data-testid="aiondx-fed-block"]');
  await press('[data-testid="aiondx-fed-block-confirm"]');
  await there(alex + ' [data-testid="aiondx-fed-unblock"]');
  await press(alex + ' [data-testid="aiondx-fed-unpair"]');
  await there('[data-testid="aiondx-fed-unpair-confirm"]');
  check(sc, 'Cancel right after Unpair unpairs nothing', await calledOff('[data-testid="aiondx-fed-unpair-confirm"]', '^DELETE /peers/'));
  await press(alex + ' [data-testid="aiondx-fed-unpair"]');
  await press('[data-testid="aiondx-fed-unpair-confirm"]');
  check(sc, 'after unpairing their last PC, a blocked person stays listed with Unblock only', await waitFor(`(() => { const p = document.querySelector('${alex}'); return !!p && !p.querySelector('[data-testid="aiondx-fed-peer"]') && !!p.querySelector('[data-testid="aiondx-fed-unblock"]') && !p.querySelector('[data-testid="aiondx-fed-open-grants"]'); })()`));
  await press(alex + ' [data-testid="aiondx-fed-unblock"]');
  const askedUnblock = await there('[data-testid="aiondx-fed-unblock-dialog"]') && (await calls('^DELETE /blocked/')).length === 0;
  await waitFor(`(document.querySelector('[data-testid="aiondx-fed-unblock-confirm"]') || {}).disabled === false`);
  await js(`window.__fedMock.failNext(/^DELETE \\/blocked/, 409, 'changed', 'STALE_GRANTS'); 0`);
  await press('[data-testid="aiondx-fed-unblock-confirm"]');
  check(sc, 'an Unblock the core calls stale is not done, and shows the permissions again', await waitFor(`/nothing was unblocked/.test((document.querySelector('[data-testid="aiondx-fed-changed"]') || {}).textContent || '')`) && !!(await js(`window.__fedMock.blocked.palex`)));
  await waitFor(`(document.querySelector('[data-testid="aiondx-fed-unblock-confirm"]') || {}).disabled === false`);
  await press('[data-testid="aiondx-fed-unblock-confirm"]');
  check(sc, 'and Unblock, asked for once more, removes the block itself', askedUnblock && await waitFor(`!document.querySelector('${alex}')`) && (await calls('^DELETE /blocked/palex\\?revision=')).length === 2);

  // a grant that is already confirmed: any widening of it asks again, a narrowing does not
  await js(`(() => { const M = window.__fedMock; M.addPeer({ instanceId: 'icy1', personId: 'pcy', personLabel: 'Cy', label: 'Cy desk' }); M.addPeer({ instanceId: 'icy2', personId: 'pcy', personLabel: 'Cy', label: 'Cy laptop' });
    M.grants.push({ id: 'g_cy_seat', peerPerson: 'pcy', capability: 'member.seat', scope: ['t1'], askFirst: false, managed: 'seat', peerInstance: 'icy2', seat: { seatId: 'seat-aaaa-0001', name: 'Tester' } },
      { id: 'g_cy_seat2', peerPerson: 'pcy', capability: 'member.seat', scope: ['t1'], askFirst: false, managed: 'seat', peerInstance: 'icy2', seat: { seatId: 'seat-aaaa-0002', name: 'Tester' } },
      { id: 'g_cy_seat3', peerPerson: 'pcy', capability: 'member.seat', scope: ['t1'], askFirst: false, managed: 'seat', peerInstance: 'icy2' });
    M.grants.push({ id: 'g_cy_two', peerPerson: 'pcy', capability: 'view', scope: ['t1'], askFirst: false, peerInstance: 'icy1' }, { id: 'g_cy_three', peerPerson: 'pcy', capability: 'view', scope: ['t2'], askFirst: false, peerInstance: 'icy2' });
    M.grants.push({ id: 'g_cy', peerPerson: 'pcy', capability: 'msg.in', scope: ['t1'], askFirst: false, wakeInBypass: true, peerInstance: 'icy1', expiresAt: Date.now() + 5 * 86400000 }); window.__aionDxFed.refresh(); return 0; })()`);
  const cy = '[data-testid="aiondx-fed-person"][data-person-id="pcy"]';
  await press(cy + ' [data-testid="aiondx-fed-open-grants"]');
  await there(cap('msg.in', '[data-testid="aiondx-fed-grant-instance"]'));
  const seatRow = (id) => `[data-testid="aiondx-fed-grants"] [data-grant-id="${id}"]`;
  const seatTexts = [await text(seatRow('g_cy_seat')), await text(seatRow('g_cy_seat2'))];
  check(sc, 'two shared members with one name, PC and team are told apart, in the row and in the wake question', /the member "Tester" \(seat-a…0001\).*Cy laptop \(icy2\)/.test(seatTexts[0]) && /the member "Tester" \(seat-a…0002\)/.test(seatTexts[1])
    && /act on reports of the member "Tester" \(seat-a…0002\) from Cy, Cy laptop \(icy2\)/.test(await text(seatRow('g_cy_seat2') + ' [data-testid="aiondx-fed-grant-wake-confirm"]')), seatTexts.join(' | '));
  check(sc, 'one the core names no member for is shown but can\'t be changed', /didn't say which member/.test(await text(seatRow('g_cy_seat3'))) && (await q(seatRow('g_cy_seat3') + ' [data-testid="aiondx-fed-grant-askfirst"]', 'e.disabled')) === true && !(await q(seatRow('g_cy_seat3') + ' [data-testid="aiondx-fed-grant-wake"]')));
  const pick = (test, v) => js(`(() => { const e = document.querySelector(${JSON.stringify(cap('msg.in', '[data-testid="' + test + '"]'))}); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('change', { bubbles: true })); return 0; })()`);
  const puts = async () => (await calls('^PUT /grants$')).length;
  const p0 = await puts();
  const widens = async (re) => {
    await press('[data-testid="aiondx-fed-grants-save"]');
    const said = await there('[data-testid="aiondx-fed-widen"]') && new RegExp(re).test(await text('[data-testid="aiondx-fed-widen"]')) && (await puts()) === p0;
    const got = await text('[data-testid="aiondx-fed-widen"]');
    await press('[data-testid="aiondx-fed-widen-no"]');
    return [said, got];
  };
  const wakeAsked = () => js(`(() => { const w = document.querySelector(${JSON.stringify(cap('msg.in', '[data-testid="aiondx-fed-grant-wake"]'))}), s = document.querySelector(${JSON.stringify(cap('msg.in', '[data-testid="aiondx-fed-grant-wake-confirm"]'))}); return !w.checked && !s.hidden; })()`);
  await pick('aiondx-fed-grant-instance', '');
  check(sc, 'widening a permission with the wake override turns the override off and asks for it again', await wakeAsked());
  await press(cap('msg.in', '[data-testid="aiondx-fed-grant-wake-yes"]'));
  const anyPc = await widens('More \\(any of their PCs\\).*, any of their PCs\\. Cy can make that team act on this PC without your approval');
  check(sc, 'a confirmed wake grant moved from one PC to any PC asks again', anyPc[0], anyPc[1]);
  await pick('aiondx-fed-grant-instance', 'icy1');
  await pick('aiondx-fed-grant-expiry', '0');
  await press(cap('msg.in', '[data-testid="aiondx-fed-grant-wake-yes"]'));
  const noEnd = await widens('More \\(no end date any more\\).*no end date, only Cy desk');
  check(sc, 'taking the end date off a confirmed wake grant asks again', noEnd[0], noEnd[1]);
  await pick('aiondx-fed-grant-expiry', 'keep');
  check(sc, 'a shared member\'s own permission is listed with only ask-first and the wake override, off; two of one kind are two rows',
    (await js(`(() => { const r = document.querySelector('[data-cap="member.seat"]'); return !!r && r.getAttribute('data-managed') === '1' && !r.querySelector('[data-testid="aiondx-fed-grant-toggle"]') && !r.querySelector('[data-testid="aiondx-fed-grant-expiry"]')
      && r.querySelector('[data-testid="aiondx-fed-grant-wake"]').checked === false && document.querySelectorAll('[data-cap="view"]').length === 2 && !document.querySelector('[data-cap="view"] [data-testid="aiondx-fed-grant-askfirst"]') && !document.querySelector('[data-cap="member.host"]'); })()`)) === true);
  await press(cap('msg.in', '[data-testid="aiondx-fed-grant-askfirst"]'));
  await press('[data-testid="aiondx-fed-grants-save"]');
  const narrowed = await noDialog() && (await calls('^PUT /grants$')).pop();
  check(sc, 'narrowing (ask me first) saves at once, with no confirmation sent, and sends every other permission back', !!narrowed && (await puts()) === p0 + 1 && !('confirmWiden' in narrowed.body)
    && narrowed.body.grants.map((g) => g.id).sort().join() === 'g_cy,g_cy_seat,g_cy_seat2,g_cy_seat3,g_cy_three,g_cy_two' && narrowed.status === 200 && narrowed.body.grants.every((g) => !('peerPerson' in g) && !('managed' in g)), JSON.stringify(narrowed));
  // another window revoked something meanwhile: nothing is overwritten
  await press(cy + ' [data-testid="aiondx-fed-open-grants"]');
  await press(cap('msg.in', '[data-testid="aiondx-fed-grant-askfirst"]'));
  await press('[data-testid="aiondx-fed-grants-save"]');
  await there('[data-testid="aiondx-fed-widen"]');
  await js(`(() => { const M = window.__fedMock; M.grants = M.grants.filter((g) => g.id !== 'g_cy_two'); document.querySelector('[data-testid="aiondx-fed-widen-yes"]').click(); return 0; })()`);
  const staleSaid = await waitFor(`/nothing was saved.*Gone: See my teams: Website/.test((document.querySelector('[data-testid="aiondx-fed-changed"]') || {}).textContent || '')`);
  const lastPut = (await calls('^PUT /grants$')).pop();
  check(sc, 'a save over permissions changed elsewhere is refused, shown and asked again', staleSaid && lastPut.status === 409 && lastPut.body.confirmWiden === true && !(await js(`window.__fedMock.grants.some((g) => g.id === 'g_cy_two')`))
    && !(await q('[data-testid="aiondx-fed-widen"]')) && (await q(cap('msg.in', '[data-testid="aiondx-fed-grant-askfirst"]'), 'e.checked')) === true, await text('[data-testid="aiondx-fed-changed"]'));
  // the core sees a widening this page did not: its word counts
  await js(`window.__fedMock.failNext(/^PUT \\/grants/, 409, 'This gives more than before. Confirm it first.', 'CONFIRM_REQUIRED'); 0`);
  await press('[data-testid="aiondx-fed-grants-save"]');
  check(sc, 'a confirmation the core asks for is asked here, with everything it would leave in place', await waitFor(`/After saving: .*Message my teams/.test((document.querySelector('[data-testid="aiondx-fed-widen"]') || {}).textContent || '')`), await text('[data-testid="aiondx-fed-grants"]'));
  await escape();

  // another person's PC using the same instance id as one of your own: their request is still another person's
  await js(`(() => { const M = window.__fedMock; M.addPeer({ instanceId: 'idup', samePerson: true, label: 'My spare' }); M.addPeer({ instanceId: 'idup', personId: 'pmal', personLabel: 'Mal', label: 'Mal PC' });
    M.addSeatRequest({ seatRequestId: 'seat9', peer: { instanceId: 'idup', personId: 'pmal', label: 'Mal PC', personLabel: 'Mal' }, teamName: 'Docs', memberName: 'Editor', wanted: { backend: 'claude' } }); window.__aionDxFed.refresh(); return 0; })()`);
  await press('[data-seat-id="seat9"] [data-testid="aiondx-fed-seat-accept"]');
  await there('[data-testid="aiondx-fed-seat-mode"]');
  await js(`(() => { const e = document.querySelector('[data-testid="aiondx-fed-seat-mode"]'); e.value = 'bypassPermissions'; e.dispatchEvent(new Event('change', { bubbles: true })); return 0; })()`);
  const dupWarn = await waitFor(`(() => { const w = document.querySelector('[data-testid="aiondx-fed-seat-mode-warn"]'); return !!w && !w.hidden && /"Mal" can make it act on this PC without your approval/.test(w.textContent); })()`);
  check(sc, 'a seat request is judged by person and PC: an id shared with your own PC still warns', dupWarn, await text('[data-testid="aiondx-fed-seat-dialog"]'));
  await escape();
  await js(`(() => { const M = window.__fedMock; M.peers = M.peers.filter((p) => p.instanceId !== 'idup'); M.seatRequests = M.seatRequests.filter((s) => s.seatRequestId !== 'seat9'); window.__aionDxFed.refresh(); return 0; })()`);
  await waitFor(`!document.querySelector('[data-seat-id="seat9"]')`);

  // a new PC of a known person: Activate lists what it inherits before it does anything
  await js(`(() => { const M = window.__fedMock; M.addPeer({ instanceId: 'ibo0', personId: 'pbo2', personLabel: 'Bo', label: 'Bo desk' });
    M.grants.push({ id: 'g_bo2', peerPerson: 'pbo2', capability: 'msg.in', scope: ['t2'], askFirst: false, wakeInBypass: true }); M.newDevice('pbo2', { instanceId: 'ibo9', label: 'Bo new' }); window.__aionDxFed.refresh(); return 0; })()`);
  await js(`window.__fedMock.failAlways(/^GET \\/instances\\/[^/]+\\/activation/, 404, 'Not Found'); 0`);
  await press('[data-testid="aiondx-fed-peer"][data-instance-id="ibo9"] [data-testid="aiondx-fed-activate"]');
  const shut = await waitFor(`/permissions can.t be listed.*so this can.t be done from here/.test((document.querySelector('[data-testid="aiondx-fed-activate-grants"]') || {}).textContent || '')`)
    && (await q('[data-testid="aiondx-fed-activate-confirm"]', 'e.disabled')) === true;
  check(sc, 'Activate stays off, and says why, when the permissions can\'t be listed', shut, await text('[data-testid="aiondx-fed-activate-dialog"]'));
  await escape();
  await js(`window.__fedMock.failClear(); window.__fedMock.grants.find((g) => g.id === 'g_bo2').askFirst = undefined; 0`);
  await press('[data-testid="aiondx-fed-peer"][data-instance-id="ibo9"] [data-testid="aiondx-fed-activate"]');
  check(sc, 'nor with a permission that is not complete', await waitFor(`/can.t put into words/.test((document.querySelector('[data-testid="aiondx-fed-activate-grants"]') || {}).textContent || '')`) && (await q('[data-testid="aiondx-fed-activate-confirm"]', 'e.disabled')) === true, await text('[data-testid="aiondx-fed-activate-dialog"]'));
  await escape();
  await js(`window.__fedMock.grants.find((g) => g.id === 'g_bo2').askFirst = false; 0`);
  await press('[data-testid="aiondx-fed-peer"][data-instance-id="ibo9"] [data-testid="aiondx-fed-activate"]');
  const listed = await waitFor(`/Message my teams: Release \\(may wake a team that runs without asking\\)/.test((document.querySelector('[data-testid="aiondx-fed-activate-grants"]') || {}).textContent || '')`);
  const before = (await calls('^POST /instances/')).length;
  // what it would get changes between the preview and the press
  await js(`(() => { window.__fedMock.grants.push({ id: 'g_late', peerPerson: 'pbo2', capability: 'steer', scope: ['t1'], askFirst: false }); document.querySelector('[data-testid="aiondx-fed-activate-confirm"]').click(); return 0; })()`);
  check(sc, 'an Activate whose preview is out of date is not done, and shows the new preview', await waitFor(`/not activated.*Steer my team leads: Website/.test((document.querySelector('[data-testid="aiondx-fed-activate-grants"]') || {}).textContent || '')`)
    && (await js(`window.__fedMock.peers.find((p) => p.instanceId === 'ibo9').status`)) === 'pending', await text('[data-testid="aiondx-fed-activate-dialog"]'));
  await waitFor(`(document.querySelector('[data-testid="aiondx-fed-activate-confirm"]') || {}).disabled === false`);
  check(sc, 'Cancel right after Activate activates nothing', await calledOff('[data-testid="aiondx-fed-activate-confirm"]', '^POST /instances/ibo9/activate'), await text('[data-testid="aiondx-fed-note"]'));
  await press('[data-testid="aiondx-fed-peer"][data-instance-id="ibo9"] [data-testid="aiondx-fed-activate"]');
  await waitFor(`(document.querySelector('[data-testid="aiondx-fed-activate-confirm"]') || {}).disabled === false`);
  await press('[data-testid="aiondx-fed-activate-confirm"]');
  check(sc, 'Activate lists the inherited permissions and posts only after the second press', listed && before === 0
    && await waitFor(`(document.querySelector('[data-testid="aiondx-fed-peer"][data-instance-id="ibo9"]') || { getAttribute: () => '' }).getAttribute('data-status') === 'active'`), await text('[data-testid="aiondx-fed-activate-dialog"]'));

  // a revoked PC stays listed, with a name that says so
  await press('[data-testid="aiondx-fed-peer"][data-instance-id="ibo9"] [data-testid="aiondx-fed-unpair"]');
  check(sc, 'Unpair says that shared members end for good', await waitFor(`/Members you share with this PC end for good/.test((document.querySelector('[data-testid="aiondx-fed-unpair-members"]') || {}).textContent || '')`));
  await press('[data-testid="aiondx-fed-unpair-confirm"]');
  await js(`(() => { const M = window.__fedMock; M.addPeer({ instanceId: 'iold', label: 'Old laptop', samePerson: true }); window.__aionDxFed.refresh(); return 0; })()`);
  await press('[data-testid="aiondx-fed-peer"][data-instance-id="iold"] [data-testid="aiondx-fed-unpair"]');
  check(sc, 'unpairing your own PC says it does not revoke it', await waitFor(`/does not revoke it\\. If it is lost or stolen, press Revoke instead/.test((document.querySelector('[data-testid="aiondx-fed-unpair-norevoke"]') || {}).textContent || '')`));
  await escape();
  await press('[data-testid="aiondx-fed-peer"][data-instance-id="iold"] [data-testid="aiondx-fed-revoke"]');
  await press('[data-testid="aiondx-fed-reason-lost"]');
  check(sc, 'and so does Revoke', await there('[data-testid="aiondx-fed-revoke-members"]'));
  check(sc, 'Cancel right after Revoke, which can\'t be undone, revokes nothing', await calledOff('[data-testid="aiondx-fed-revoke-confirm"]', '^POST /instances/'));
  await press('[data-testid="aiondx-fed-peer"][data-instance-id="iold"] [data-testid="aiondx-fed-revoke"]');
  await press('[data-testid="aiondx-fed-reason-lost"]');
  await press('[data-testid="aiondx-fed-revoke-confirm"]');
  check(sc, 'a revoked PC stays listed by name, as revoked', await waitFor(`(() => { const r = document.querySelector('[data-testid="aiondx-fed-peer"][data-instance-id="iold"]'); return !!r && r.getAttribute('data-status') === 'revoked' && /Old laptop/.test(r.textContent) && /Revoked by its owner/.test(r.textContent); })()`));

  // a PC of one's own that is unpaired, but not revoked: a core that keeps it in the list says `unpaired`
  const older = '[data-testid="aiondx-fed-peer"][data-instance-id="iold2"]', olderText = () => text(older), olderHas = async () => js(`JSON.stringify([!!document.querySelector('[data-testid="aiondx-fed-open-grants"]'), !!document.querySelector('[data-testid="aiondx-fed-open-limits"]')].concat(['unpair', 'revoke'].map((b) => !!document.querySelector('${older} [data-testid="aiondx-fed-' + b + '"]'))))`);
  await js(`(() => { const M = window.__fedMock; window.__peersWere = M.peers; M.peers = []; M.keepsUnpaired = true; M.addPeer({ instanceId: 'iold2', personId: M.status.instance.personId, label: 'Older laptop', samePerson: true }); window.__aionDxFed.refresh(); return 0; })()`);
  await there(older);
  const pairedHas = await olderHas();
  await press(older + ' [data-testid="aiondx-fed-unpair"]');
  await there('[data-testid="aiondx-fed-unpair-norevoke"]');
  const staysText = await text('[data-testid="aiondx-fed-unpair-norevoke"]');
  await press('[data-testid="aiondx-fed-unpair-confirm"]');
  const listed2 = await waitFor(`(document.querySelector('${older}') || { getAttribute: () => '' }).getAttribute('data-status') === 'unpaired'`);
  check(sc, 'unpairing a PC of your own says that it stays listed and can still be revoked', /It stays in this list as unpaired, and you can still revoke it there\.$/.test(staysText), staysText);
  check(sc, 'then it is listed as unpaired, not revoked, with Revoke and nothing else', listed2 && pairedHas === '[true,true,true,true]' && await olderHas() === '[false,false,false,true]' && /^Older laptopUnpaired, not revoked/.test(await olderText()) && /still has its certificate\./.test(await olderText()) && !/Offline|Online/.test(await olderText()), pairedHas + ' ' + await olderHas() + ' ' + await olderText());
  await press('[data-testid="aiondx-fed-enter-code"]');
  await there('[data-testid="aiondx-fed-code-own-hint"]');
  const ownHint = await text('[data-testid="aiondx-fed-code-own-hint"]'), ownShut = await js(`document.querySelector('[data-testid="aiondx-fed-code-own"]').disabled`);
  await escape();
  check(sc, 'where a code is entered it says what an unpaired PC in the list means for "This is my own PC"', /^Nothing to tick to pair again with your own PC\./.test(ownHint) && ownShut === true, ownHint);
  await press(older + ' [data-testid="aiondx-fed-revoke"]');
  await press('[data-testid="aiondx-fed-reason-lost"]');
  await press('[data-testid="aiondx-fed-revoke-confirm"]');
  check(sc, 'and Revoke works on it', await waitFor(`(document.querySelector('${older}') || { getAttribute: () => '' }).getAttribute('data-status') === 'revoked'`), await olderText());
  const codeHint = async () => { await press('[data-testid="aiondx-fed-enter-code"]'); await there('[data-testid="aiondx-fed-code-own-hint"]'); const t = await text('[data-testid="aiondx-fed-code-own-hint"]'); await escape(); return t; };
  const revokedHint = await codeHint();
  check(sc, 'with that PC revoked but still listed, the line where a code is entered still says how to take it out of the list', /^Nothing to tick to pair again/.test(revokedHint) && /then unpair it\.$/.test(revokedHint), revokedHint);
  // the core can list one without a name: the question and the note must say which one it is
  const bare = '[data-testid="aiondx-fed-peer"][data-instance-id="inoname7k2m9qx4"]';
  await js(`(() => { const M = window.__fedMock; M.addPeer({ instanceId: 'inoname7k2m9qx4', personId: M.status.instance.personId, label: '', samePerson: true, status: 'unpaired', presence: 'offline' }).label = ''; window.__aionDxFed.refresh(); return 0; })()`);
  await there(bare);
  const bareRow = await text(bare), bothHint = await codeHint();
  check(sc, 'and so it does with one revoked and one unpaired PC', /^Nothing to tick to pair again/.test(bothHint) && /revoke one that is listed as unpaired, then unpair it\.$/.test(bothHint), bothHint);
  await press(bare + ' [data-testid="aiondx-fed-revoke"]');
  await there('[data-testid="aiondx-fed-revoke-dialog"]');
  const bareAsk = await text('[data-testid="aiondx-fed-revoke-dialog"]');
  await press('[data-testid="aiondx-fed-reason-lost"]');
  await press('[data-testid="aiondx-fed-revoke-confirm"]');
  await waitFor(`(document.querySelector('${bare}') || { getAttribute: () => '' }).getAttribute('data-status') === 'revoked'`);
  const bareNote = await text('[data-testid="aiondx-fed-note"]');
  check(sc, 'a PC without a name is revoked by its short id, the same one in its row, in the question and in the note', /inonam…9qx4/.test(bareRow) && /The PC without a name \(inonam…9qx4\) will be refused/.test(bareAsk) && !/This PC" will/.test(bareAsk) && /Revoked: The PC without a name \(inonam…9qx4\)\./.test(bareNote), bareRow + ' | ' + bareAsk + ' | ' + bareNote);
  // a PC that doesn't hold the person key can't revoke: its core leaves the unpaired one out, and the dialog names the PC that can
  await js(`(() => { const M = window.__fedMock; M.peers = []; M.status.instance.isPersonKeyHolder = false; M.addPeer({ instanceId: 'iold3', personId: M.status.instance.personId, label: 'Third laptop', samePerson: true }); window.__aionDxFed.refresh(); return 0; })()`);
  const third = '[data-testid="aiondx-fed-peer"][data-instance-id="iold3"]';
  await there(third);
  const thirdRevoke = await js(`!!document.querySelector('${third} [data-testid="aiondx-fed-revoke"]')`);
  await press(third + ' [data-testid="aiondx-fed-unpair"]');
  await there('[data-testid="aiondx-fed-unpair-norevoke"]');
  const thirdText = await text('[data-testid="aiondx-fed-unpair-norevoke"]');
  await press('[data-testid="aiondx-fed-unpair-confirm"]');
  check(sc, 'on a PC without the person key there is no Revoke, the dialog names the PC that has it, and the unpaired one leaves the list', thirdRevoke === false && /revoke it from the PC that holds your person key\.$/.test(thirdText) && !/stays in this list/.test(thirdText) && await waitFor(`!document.querySelector('${third}')`), thirdRevoke + ' ' + thirdText);
  await js(`(() => { const M = window.__fedMock; M.status.instance.isPersonKeyHolder = true; M.peers = window.__peersWere; M.keepsUnpaired = false; window.__aionDxFed.refresh(); return 0; })()`);
  await there('[data-testid="aiondx-fed-peer"][data-instance-id="iold"]');

  await press('[data-testid="aiondx-fed-rotate"]');
  await there('[data-testid="aiondx-fed-rotate-confirm"]');
  check(sc, 'Cancel right after Replace it, which can\'t be undone either, keeps this PC\'s key', await calledOff('[data-testid="aiondx-fed-rotate-confirm"]', '^POST /keys/rotate$'), await text('[data-testid="aiondx-fed-note"]'));

  // a cancel the core refuses doesn't mean paired: the dialog waits for the outcome
  await js(`window.__fedMock.acceptCodes['klate'] = { instanceId: 'ilate', personId: 'plate', personLabel: 'Lee', label: 'Lee PC' }; 0`);
  await press('[data-testid="aiondx-fed-enter-code"]');
  await type('[data-testid="aiondx-fed-code-input"]', 'aiondx-fed://pair?i=ilate&a=192.168.1.34:47840&k=klate');
  await press('[data-testid="aiondx-fed-code-submit"]');
  await pairing('aiondx-fed-accept', 'sas');
  await js(`Object.values(window.__fedMock.pairs).filter((p) => p.state === 'sas').forEach((p) => { p.pastCancel = true; }); 0`);
  await press('[data-testid="aiondx-fed-sas-mismatch"]');
  const late = await waitFor(`/Too late to cancel from here/.test((document.querySelector('[data-testid="aiondx-fed-sas-error"]') || {}).textContent || '')`)
    && !(await js(`!!document.querySelector('[data-testid="aiondx-fed-paired-anyway"]')`));
  await js(`Object.values(window.__fedMock.pairs).filter((p) => p.pastCancel).forEach((p) => { p.state = 'expired'; p.error = 'the other PC stopped answering; if it lists this PC as paired, unpair it there'; }); 0`);
  check(sc, 'a refused cancel waits; an expiry then says nothing was paired on this PC only', late
    && await waitFor(`/unpair it there\\. Nothing was paired on this PC\\./.test((document.querySelector('[data-testid="aiondx-fed-accept"]') || {}).textContent || '')`), await text('[data-testid="aiondx-fed-accept"]'));
  await escape();

  // the other PC confirms just as "They don't match" is pressed: the cancel is refused and the outcome says to unpair
  await js(`window.__fedMock.acceptCodes['krace'] = { instanceId: 'irace', personId: 'prace', personLabel: 'Ray', label: 'Ray PC' }; 0`);
  await press('[data-testid="aiondx-fed-enter-code"]');
  await type('[data-testid="aiondx-fed-code-input"]', 'aiondx-fed://pair?i=irace&a=192.168.1.35:47840&k=krace');
  await press('[data-testid="aiondx-fed-code-submit"]');
  await pairing('aiondx-fed-accept', 'sas');
  await press('[data-testid="aiondx-fed-sas-match"]');
  await pairing('aiondx-fed-accept', 'sas-confirmed');
  // in one step, so that no poll comes between the other PC's confirm and the click
  await js(`(() => { const M = window.__fedMock; Object.values(M.pairs).filter((p) => p.state === 'sas').forEach((p) => M.peerConfirm(p.id)); document.querySelector('[data-testid="aiondx-fed-sas-mismatch"]').click(); return 0; })()`);
  check(sc, 'a cancel that comes too late ends in "paired anyway: unpair it"', await pairing('aiondx-fed-accept', 'paired-anyway')
    && !(await js(`/Nothing was paired/.test(document.querySelector('[data-testid="aiondx-fed-accept"]').textContent)`)), await text('[data-testid="aiondx-fed-accept"]'));
  await escape();

  // Confirm needs exactly six words, a peer and an offer that hasn't run out, and starts over when any of them changes
  const matchOff = () => q('[data-testid="aiondx-fed-sas-match"]', 'e.disabled');
  const enterCode = async (k, peer) => {
    await js(`window.__fedMock.acceptCodes[${JSON.stringify(k)}] = ${JSON.stringify(peer)}; 0`);
    await press('[data-testid="aiondx-fed-enter-code"]');
    await type('[data-testid="aiondx-fed-code-input"]', 'aiondx-fed://pair?i=ie&a=192.168.1.36:47840&k=' + k);
    await press('[data-testid="aiondx-fed-code-submit"]');
    await pairing('aiondx-fed-accept', 'sas');
  };
  const sasPair = (code) => js(`(() => { const p = Object.values(window.__fedMock.pairs).filter((x) => x.state === 'sas').pop(); ${code}; return 0; })()`);
  await enterCode('kfive', { instanceId: 'ifive', personId: 'pfive', personLabel: 'Fay', label: 'Fay PC' });
  const sixOn = (await matchOff()) === false;
  await sasPair(`p.kept = p.sasWords; p.sasWords = p.sasWords.slice(0, 5)`);
  const fiveOff = await waitFor(`(document.querySelector('[data-testid="aiondx-fed-sas-match"]') || {}).disabled === true && /did not send six words/.test(document.querySelector('[data-testid="aiondx-fed-sas-error"]').textContent)`);
  await sasPair(`p.sasWords = p.kept; p.peer = Object.assign({}, p.peer, { personId: 'pother', personLabel: 'Mal' })`);
  const other = await waitFor(`/Mal/.test((document.querySelector('[data-testid="aiondx-fed-sas-peer"]') || {}).textContent || '') && !document.querySelector('[data-testid="aiondx-fed-changed"]').hidden`);
  await sasPair(`p.expiresAt = Date.now() - 1000; p.expiredKeep = true; window.__realPoll = 1`);
  check(sc, 'without six words the pairing can\'t be confirmed; another peer starts the comparison over', sixOn && fiveOff && other, [sixOn, fiveOff, other].join());
  check(sc, 'an offer that has run out can\'t be confirmed', await waitFor(`(() => { const b = document.querySelector('[data-testid="aiondx-fed-sas-match"]'); return !b || b.disabled; })()`));
  await escape();
  await enterCode('kswitch', { instanceId: 'isw', personId: 'psw', personLabel: 'Sue', label: 'Sue PC' });
  await press('[data-testid="aiondx-fed-sas-match"]');
  await pairing('aiondx-fed-accept', 'sas-confirmed');
  await sasPair(`p.sasWords = p.sasWords.slice().reverse()`);
  check(sc, 'words that change after they were confirmed cancel the pairing', await waitFor(`/changed after it was confirmed here/.test((document.querySelector('[data-testid="aiondx-fed-accept"]') || {}).textContent || '')`)
    && (await calls('^POST /pair/[^/]+/cancel$')).length > 0 && !(await js(`window.__fedMock.peers.some((p) => p.instanceId === 'isw')`)), await text('[data-testid="aiondx-fed-accept"]'));
  await escape();

  // the code: Hide, a hidden window, leaving the page
  const hideWindow = (on) => js(`(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${on} }); document.dispatchEvent(new Event('visibilitychange')); return 0; })()`);
  const codeGone = `!document.querySelector('[data-testid="aiondx-fed-offer-code"]') && !document.querySelector('.aiondx-fed-dialog canvas') && !/aiondx-fed:\\/\\/pair\\?i=/.test(document.body.innerHTML)`;
  await press('[data-testid="aiondx-fed-pair"]');
  await there('[data-testid="aiondx-fed-offer-code"]');
  await press('[data-testid="aiondx-fed-code-hide"]');
  const hid = await js(codeGone), still = await js(`Object.values(window.__fedMock.pairs).filter((p) => p.role === 'offer').pop().state`);
  check(sc, 'Hide takes the pairing code off the page; the pairing goes on', hid && still === 'waiting', still);
  await press('[data-testid="aiondx-fed-code-new"]');
  await there('[data-testid="aiondx-fed-offer-code"]');
  check(sc, 'a new code replaces and cancels the old pairing', await waitFor(`window.__fedMock.calls.filter((c) => /^\\/pair\\/off_.*cancel$/.test(c.path)).length > 0`));
  await hideWindow(true);
  const hidHidden = await js(codeGone);
  await hideWindow(false);
  const cancelsBefore = (await calls('^POST /pair/[^/]+/cancel$')).length;
  await js(`window.__hash = location.hash; location.hash = '#/elsewhere'; 0`);
  check(sc, 'the code goes when the window is hidden, and leaving the page cancels the pairing', hidHidden && await noDialog() && await waitFor(`window.__fedMock.calls.filter((c) => /\\/cancel$/.test(c.path) && /^\\/pair/.test(c.path)).length === ${cancelsBefore + 1}`));
  await js(`location.hash = window.__hash; 0`);
  await sleep(500);
  await press('[data-testid="aiondx-fed-enter-code"]');
  await type('[data-testid="aiondx-fed-code-input"]', 'aiondx-fed://pair?i=ix&a=192.168.1.31:47840&k=knone');
  await press('[data-testid="aiondx-fed-code-submit"]');
  await waitFor(`!document.querySelector('[data-testid="aiondx-fed-code-error"]').hidden`);
  const emptied = (await q('[data-testid="aiondx-fed-code-input"]', 'e.value')) === '';
  await type('[data-testid="aiondx-fed-code-input"]', 'aiondx-fed://pair?i=ix');
  await hideWindow(true); await hideWindow(false);
  check(sc, 'a code that was entered is emptied when it is sent, and when the window is hidden', emptied && (await q('[data-testid="aiondx-fed-code-input"]', 'e.value')) === '');
  await escape();

  // the recovery words: hidden with the window, by Hide, and after ten minutes
  await js(`window.__fedMock.status.instance.isPersonKeyHolder = true; window.__aionDxFed.refresh(); 0`);
  if (!(await q('#aiondx-fed .aiondx-fed-adv', 'e.open'))) await press('#aiondx-fed .aiondx-fed-adv > summary');
  const showWords = async () => { await press('[data-testid="aiondx-fed-recovery"]'); await press('[data-testid="aiondx-fed-recovery-show"]'); return there('[data-testid="aiondx-fed-recovery-words"]'); };
  const seen1 = await showWords();
  await hideWindow(true); await hideWindow(false);
  const g1 = await noDialog();
  const seen2 = await showWords();
  await press('[data-testid="aiondx-fed-recovery-hide"]');
  const g2 = await noDialog();
  await js(`window.__st = window.setTimeout; window.setTimeout = (f, ms, ...a) => window.__st(f, ms === 600000 ? 1500 : ms, ...a); 0`);
  const seen3 = await showWords();
  const g3 = await noDialog();
  await js(`window.setTimeout = window.__st; 0`);
  check(sc, 'the recovery words go with a hidden window, with Hide, and by themselves after a while', seen1 && g1 && seen2 && g2 && seen3 && g3, [seen1, g1, seen2, g2, seen3, g3].join());

  // steering names the person and the PC, so an id two people share is not a guess
  await js(`(() => { const M = window.__fedMock; M.addPeer({ instanceId: 'itwin', personId: 'pta', personLabel: 'Tia', label: 'Tia PC' }); M.addPeer({ instanceId: 'itwin', personId: 'ptb', personLabel: 'Tom', label: 'Tom PC' }); window.__aionDxFed.refresh(); return 0; })()`);
  // Cancel right after the last press, in the dialogs that save or send something here
  const off4 = [];
  for (const [open, go, re] of [['[data-testid="aiondx-fed-service-teams"]', 'aiondx-fed-service-save', '^PUT /service-teams$'],
    ['[data-testid="aiondx-fed-person"][data-person-id="ptb"] [data-testid="aiondx-fed-open-limits"]', 'aiondx-fed-limits-save', '^PUT /budgets/'],
    ['[data-testid="aiondx-people-person"][data-person-id="ptb"] [data-testid="aiondx-people-steer"]', 'aiondx-fed-steer-send', '^POST /steer$']]) {
    await there(open);
    await js(`document.querySelector(${JSON.stringify(open)}).click(); 0`);
    const at = await there(`[data-testid="${go}"]`);
    if (/steer/.test(go)) await type('[data-testid="aiondx-fed-steer-text"]', 'Not this one');
    off4.push(at && await calledOff(`[data-testid="${go}"]`, re));
  }
  check(sc, 'Cancel right after Save in Service teams and Limits, or after Send for a steering message, sends nothing', off4.length === 3 && off4.every(Boolean), off4.join());
  await press('[data-testid="aiondx-people-person"][data-person-id="ptb"] [data-testid="aiondx-people-steer"]');
  await type('[data-testid="aiondx-fed-steer-text"]', 'Please slow down');
  await press('[data-testid="aiondx-fed-steer-send"]');
  check(sc, 'steering a PC whose id two people share reaches exactly the one picked', await noDialog() && (await js(`JSON.stringify(window.__fedMock.steers.map((s) => s.personId))`)) === '["ptb"]', await js(`JSON.stringify(window.__fedMock.steers)`));
  await js(`(() => { const M = window.__fedMock; M.addPeer({ instanceId: 'ishot', samePerson: true, label: 'Laptop' }); M.snapshots['ishot'] = [{ id: 'tshot', name: 'Website', lastActivity: Date.now(), members: [{ name: 'Lead', state: 'working', backend: 'Claude Code' }], tasks: [] }]; window.__aionDxFed.refresh(); return 0; })()`);
  await waitFor(`!!document.querySelector('[data-testid="aiondx-people-team"]')`);
  await js(`document.querySelector('[data-testid="aiondx-people-team"]').scrollIntoView({ block: 'center' }); 0`);
  await clogShot('0.28.17', 'See teams on your other PCs', '[data-testid="aiondx-people-team"]', { minW: 400, minH: 225 });
  await js(`(() => { const M = window.__fedMock; M.peers = M.peers.filter((p) => p.instanceId !== 'ishot'); delete M.snapshots['ishot']; window.__aionDxFed.refresh(); return 0; })()`);
  // a PC that can't be asked just now is not the same as one that shares nothing
  await js(`(() => { const M = window.__fedMock; M.addPeer({ instanceId: 'iuna', personId: 'puna', personLabel: 'Una', label: 'Una PC', presence: 'offline' }); M.addPeer({ instanceId: 'iown', samePerson: true, label: 'Own PC', presence: 'offline' }); window.__aionDxFed.refresh(); return 0; })()`);
  const seenAt = (id) => `(document.querySelector('[data-testid="aiondx-people-instance"][data-instance-id="${id}"]') || {}).textContent || ''`;
  const clocksAway = await waitFor(`!!document.querySelector('[data-testid="aiondx-fed-clocks"]')`), clocksSaid = await text('[data-testid="aiondx-fed-clocks"]');
  check(sc, 'People: the teams of a PC that is offline can\'t be seen right now', await waitFor(`/their teams can't be seen right now/.test(${seenAt('iuna')}) && /its teams can't be seen right now/.test(${seenAt('iown')})`), await js(seenAt('iuna')) + ' | ' + await js(seenAt('iown')));
  check(sc, 'People: a PC that is online and shares none says so', await waitFor(`/they have not shared any teams with you/.test(${seenAt('itwin')})`), await js(seenAt('itwin')));
  await js(`(() => { const M = window.__fedMock; M.peers = M.peers.filter((p) => p.instanceId !== 'iuna' && p.instanceId !== 'iown'); window.__aionDxFed.refresh(); return 0; })()`);
  check(sc, 'a paired PC that stays offline: the list names the clocks once, and no more when all are back', clocksAway && clocks(clocksSaid) && /^Does a PC stay offline/.test(clocksSaid) && await waitFor(`!document.querySelector('[data-testid="aiondx-fed-clocks"]')`), clocksSaid);
  check(sc, 'the page exposes no peer or request data', (await js(`typeof window.__aionDxFed.state`)) === 'undefined');

  // a PC with a key of its own and nobody paired may join as your own PC, after a second tick
  await js(`(() => { const M = window.__fedMock; M.peers = []; M.blocked = {}; M.status.instance.isPersonKeyHolder = true; M.status.instance.personId = 'pme'; M.status.instance.label = 'Own key PC';
    M.acceptCodes['kown'] = { instanceId: 'imain', personId: 'pmain', personLabel: 'Me', label: 'Main PC', samePerson: true }; window.__aionDxFed.refresh(); return 0; })()`);
  await waitFor(`!document.querySelector('[data-testid="aiondx-fed-peer"]')`);
  // When the page reads another identity it closes what is open, and empties and fills its lists, which moves the button for a moment: the form
  // is opened only after both. On a busy PC that answer comes after the list's.
  await waitFor(`/Own key PC/.test(document.querySelector('[data-testid="aiondx-fed-status"]').textContent)`);
  await stands('[data-testid="aiondx-fed-enter-code"]');
  await press('[data-testid="aiondx-fed-enter-code"]');
  await type('[data-testid="aiondx-fed-code-input"]', 'aiondx-fed://pair?i=imain&a=192.168.1.33:47840&k=kown');
  await press('[data-testid="aiondx-fed-code-own"]');
  const sent = (await calls('^POST /pair/accept$')).length;
  await press('[data-testid="aiondx-fed-code-submit"]');
  const held = await waitFor(`/Set this PC.s own key aside/.test((document.querySelector('[data-testid="aiondx-fed-code-error"]') || {}).textContent || '')`)
    && (await calls('^POST /pair/accept$')).length === sent && /recovery words/.test(await text('[data-testid="aiondx-fed-own-warning"]'));
  await press('[data-testid="aiondx-fed-own-ack"]');
  await press('[data-testid="aiondx-fed-code-submit"]');
  check(sc, 'joining as your own PC over an unused key warns and waits for a second tick', held && await pairing('aiondx-fed-accept', 'sas')
    && (await calls('^POST /pair/accept$')).pop().body.samePerson === true, await text('[data-testid="aiondx-fed-accept"]'));
  await escape();

  // Restore, half typed, when the core has restarted or this PC is somebody else's: gone at once, also under the finger
  await js(`(() => { const i = window.__fedMock.status.instance; i.personId = 'pme'; i.isPersonKeyHolder = false; window.__aionDxFed.refresh(); return 0; })()`);
  await sleep(500);
  if (!(await q('#aiondx-fed .aiondx-fed-adv', 'e.open'))) await press('#aiondx-fed .aiondx-fed-adv > summary');
  await press('[data-testid="aiondx-fed-restore"]');
  await type('[data-testid="aiondx-fed-restore-words"]', Array(24).fill('abandon').join(' '));
  check(sc, 'Cancel right after Restore restores nothing', await calledOff('[data-testid="aiondx-fed-restore-confirm"]', '^POST /recovery/import$'), await text('[data-testid="aiondx-fed-note"]'));
  for (const [what, change] of [['restarted', `window.__fedMock.status.runId = 'run2'`], ['got another identity', `window.__fedMock.status.instance.personId = 'pyou'`], ['refused the session', `window.__fedMock.failNext(/^GET \\/status/, 401, 'signed out')`]]) {
    if (!(await q('#aiondx-fed .aiondx-fed-adv', 'e.open'))) await press('#aiondx-fed .aiondx-fed-adv > summary');
    await press('[data-testid="aiondx-fed-restore"]');
    await type('[data-testid="aiondx-fed-restore-words"]', Array(24).fill('abandon').join(' '));
    await js(`window.__box = document.querySelector('[data-testid="aiondx-fed-restore-words"]'); ${change}; document.querySelector('[data-testid="aiondx-fed-restore-confirm"]').click(); 0`);
    check(sc, 'words typed for Restore go nowhere once the core has ' + what, await noDialog() && (await js(`window.__box.textContent`)) === '' && (await calls('^POST /recovery/import$')).length === 0);
    await waitFor(`!document.querySelector('[data-testid="aiondx-fed-restore"]').disabled && /This PC: /.test(document.querySelector('[data-testid="aiondx-fed-status"]').textContent)`);
  }

  // restore: leaving the page empties the box and closes it
  await js(`(() => { const i = window.__fedMock.status.instance; i.personId = 'pme'; i.isPersonKeyHolder = false; window.__aionDxFed.refresh(); return 0; })()`);
  await press('#aiondx-fed .aiondx-fed-adv > summary');
  if (!(await q('#aiondx-fed .aiondx-fed-adv', 'e.open'))) await press('#aiondx-fed .aiondx-fed-adv > summary');
  await press('[data-testid="aiondx-fed-restore"]');
  await type('[data-testid="aiondx-fed-restore-words"]', 'abandon ability able about above absent');
  await js(`window.__box = document.querySelector('[data-testid="aiondx-fed-restore-words"]'); window.__hash = location.hash; history.pushState(null, '', '#/elsewhere'); document.body.appendChild(document.createElement('i')); 0`);   // as AionUi's router moves: no hashchange
  check(sc, 'leaving the page empties and closes the restore box', await noDialog() && (await js(`window.__box.textContent`)) === '');
  await js(`location.hash = window.__hash; 0`);
  await sleep(500);

  // a PC that has never paired has no identity: no key anywhere
  await js(`(() => { const i = window.__fedMock.status.instance; i.personId = null; i.isPersonKeyHolder = false; window.__aionDxFed.refresh(); return 0; })()`);
  check(sc, 'a PC with no identity says so, not that its key is on another PC', await waitFor(`/has no federation identity yet/.test(document.querySelector('[data-testid="aiondx-fed-identity"]').textContent)`), await text('[data-testid="aiondx-fed-identity"]'));

  // A PC with no person yet. Its first one, made elsewhere while a pairing is only being filled in, ends that pairing unsent;
  // made by the pairing's own request, it doesn't; and any second change ends a pairing that is under way
  const nobody = async () => { await js(`(() => { const M = window.__fedMock, i = M.status.instance; M.peers = []; M.grants = []; M.blocked = {}; i.personId = null; i.isPersonKeyHolder = false; M.status.runId = 'run' + Math.random().toString(36).slice(2) + 'aaaaaaaa';
      M.acceptCodes['kjoin'] = { instanceId: 'imain', personId: 'pmain', personLabel: 'Me', label: 'Main PC', samePerson: true }; M.acceptCodes['kother'] = { instanceId: 'ibo1', personId: 'pbo', personLabel: 'Bo', label: 'Bo PC' }; window.__aionDxFed.refresh(); return 0; })()`);
    return waitFor(`/has no federation identity yet/.test(document.querySelector('[data-testid="aiondx-fed-identity"]').textContent) && !document.querySelector('[data-testid="aiondx-fed-peer"]')`); };
  const elsewhere = (id) => `Object.assign(window.__fedMock.status.instance, { personId: '${id}', isPersonKeyHolder: true }); window.__fedMock.status.runId = 'run${id}aaaaaaaaaaaa';`;
  const enter = async (k, own) => { await press('[data-testid="aiondx-fed-enter-code"]'); await type('[data-testid="aiondx-fed-code-input"]', 'aiondx-fed://pair?i=ix&a=192.168.1.33:47840&k=' + k); if (own) await press('[data-testid="aiondx-fed-code-own"]'); };
  const n = async (re) => (await calls(re)).length;
  const closedNote = () => waitFor(`/has been closed/.test((document.querySelector('[data-testid="aiondx-fed-note"]') || document.querySelector('#aiondx-fed')).textContent) && ${seen}`);
  for (const own of [true, false]) {
    await nobody();
    const was = await n('^POST /pair/accept$');
    await enter('kjoin', own);
    await js(`${elsewhere('pfirst')} document.querySelector('[data-testid="aiondx-fed-code-submit"]').click(); 0`);
    check(sc, 'a code entered' + (own ? ' as my own PC' : '') + ' before this PC got its first person elsewhere is not sent', await noDialog() && await closedNote() && (await n('^POST /pair/accept$')) === was, String((await n('^POST /pair/accept$')) - was));
  }
  await nobody();
  const offers = await n('^POST /pair/offer$');
  await js(`${elsewhere('pfirst')} document.querySelector('[data-testid="aiondx-fed-pair"]').click(); 0`);
  check(sc, 'nor is a pairing code asked for under the person before', await noDialog() && (await n('^POST /pair/offer$')) === offers);
  await nobody();
  await press('[data-testid="aiondx-fed-pair"]');
  const mine1 = await waitFor(`!!document.querySelector('[data-testid="aiondx-fed-offer-code"]') && !!window.__fedMock.status.instance.personId`);
  await sleep(3500);   // past the next reading of the status
  const off1 = await js(`(window.__fedMock.activeOffer() || {}).id`);
  await js(`window.__fedMock.peerJoin(${JSON.stringify(off1)}, { instanceId: 'ibo1', personId: 'pbo', personLabel: 'Bo', label: 'Bo PC' }); 0`);
  const sas1 = await pairing('aiondx-fed-pairing', 'sas');
  await press('[data-testid="aiondx-fed-sas-match"]');
  await pairing('aiondx-fed-pairing', 'sas-confirmed');
  await js(`window.__fedMock.peerConfirm(${JSON.stringify(off1)}); 0`);
  check(sc, 'a first pairing that makes this PC\'s person itself goes on and finishes', mine1 && sas1 && await noDialog() && await there('[data-testid="aiondx-fed-person"][data-person-id="pbo"]'), [mine1, off1, sas1].join());
  await nobody();
  await enter('kother', false);
  await press('[data-testid="aiondx-fed-code-submit"]');
  const sas2 = await pairing('aiondx-fed-accept', 'sas') && await js(`!!window.__fedMock.status.instance.personId`);
  const cancels = await n('^POST /pair/[^/]+/cancel$');
  await js(`window.__fedMock.status.runId = 'runsecondaaaaaaaaaaaa'; 0`);
  check(sc, 'a second change while a pairing is under way ends it, and calls it off', sas2 && await noDialog() && await waitFor(`window.__fedMock.calls.filter((c) => /cancel$/.test(c.path)).length > ${cancels}`) && (await js('window.__fedMock.peers.length')) === 0);
  for (const other of [false, true]) {
    await nobody();
    await enter('kjoin', true);
    const joinHint = await text('[data-testid="aiondx-fed-code-own-hint"]');
    await press('[data-testid="aiondx-fed-code-submit"]');
    const words = await pairing('aiondx-fed-accept', 'sas');
    if (!other) check(sc, 'where the code is entered, "This is my own PC" says when to tick it, and nothing is asked twice', joinHint === 'Tick it only if the PC that shows the code is yours too. This PC then acts as you there. If that PC belongs to somebody else, leave it empty. It works only while no PC is paired to this one.'
      && words && !(await q('[data-testid="aiondx-fed-own-pc-warning"]')) && (await q('[data-testid="aiondx-fed-sas-match"]', 'e.disabled')) === false, joinHint);
    await press('[data-testid="aiondx-fed-sas-match"]');
    const held2 = await pairing('aiondx-fed-accept', 'sas-confirmed');
    if (other) {
      await js(`${elsewhere('pelse')} 0`);
      check(sc, 'joining as my own PC ends when this PC becomes somebody else than the one it joins', words && held2 && await noDialog() && await closedNote());
    } else {
      await js(`window.__fedMock.peerConfirm(Object.keys(window.__fedMock.pairs).pop()); 0`);
      check(sc, 'joining as my own PC finishes, with the identity of the PC it joined', words && held2 && await noDialog() && await waitFor(`/Paired with your PC/.test(document.querySelector('#aiondx-fed').textContent)`) && (await js(`window.__fedMock.status.instance.personId`)) === 'pmain');
    }
  }
  // a status that never comes is a core that can't be read
  await js(`window.__realFetch = window.fetch; window.fetch = (u, o) => /admin\\/status$/.test(u) ? new Promise((_, no) => o.signal && o.signal.addEventListener('abort', () => no(o.signal.reason))) : window.__realFetch(u, o); 0`);
  check(sc, 'a status that never answers counts as no core after a while', await waitFor(`/Could not read the federation status/.test(document.querySelector('#aiondx-fed').textContent)`, 60));
  await js(`window.fetch = window.__realFetch; 0`);
  await nobody();

  await js(`document.documentElement.setAttribute('data-theme', 'dark'); document.body.setAttribute('arco-theme', 'dark'); document.getElementById('fed-host').scrollTop = 0; 0`);
  await sleep(300);
  await shot('click-test-fed-dark');
  // ---- the team page: the remote badge, handoffs, a member on another PC ----
  await size(1500, 900);
  await load('team=1&theme=light');
  await js(fs.readFileSync(path.join(__dirname, 'fed-mock.js'), 'utf8') + '\n;0');
  await js(`(() => { const M = window.__fedMock;
    M.status.enabled = true; M.status.listener.bound = true; delete M.status.sharedTeams;
    M.addPeer({ instanceId: 'ibob', personId: 'pbob', personLabel: '<b>Bob</b>', label: 'Bob laptop' });
    M.addHandoff({ handoffId: 'h1', direction: 'out', peer: { instanceId: 'ibob', label: 'Bob laptop' }, teamId: 'team1', title: 'Build the <i>installer</i>', state: 'running', deadline: Date.now() + 7200000 });
    const msg = (id, pos, t) => ({ id, msg_id: 'x' + id, conversation_id: 'convA', type: 'text', position: pos, status: 'finish', created_at: Date.now(), content: { content: t } });
    M.convMessages.convA = [msg('mA1', 'right', 'Plan the release.'), msg('mA2', 'left', 'please review the map')];
    M.msgFed.mA2 = { msgId: 'fm1', peer: { instanceId: 'ibob', label: 'Bob laptop', personId: 'pbob', personLabel: '<b>Bob</b>' } };
    const col = document.querySelector('[data-slot-id="slotA"]');
    window.__row = (id, t) => { const r = document.createElement('div'); r.id = 'message-' + id; r.setAttribute('data-message-position', 'left'); r.style.cssText = 'position:absolute;left:16px;right:16px;top:' + (44 + 56 * col.querySelectorAll('[id^="message-"]').length) + 'px';
      r.innerHTML = '<div class="min-w-0 flex flex-col group"><div data-testid="message-text-content">' + t + '</div></div>'; col.appendChild(r); };
    window.__row('mA1', 'Plan the release.'); window.__row('mA2', 'please review the map');
    return 0; })()`);
  // AionUi's layout (the harness places its columns absolutely): a column of what is above, then the box that holds the columns
  await js(`(() => { const t = document.querySelector('.team'); const box = document.createElement('div'); box.style.cssText = 'position:fixed;left:0;right:0;top:60px;bottom:0;display:flex;flex-direction:column';
    const holder = document.createElement('div'); holder.style.cssText = 'position:relative;flex:1;min-height:0'; t.parentNode.insertBefore(box, t); box.appendChild(holder); holder.appendChild(t); t.style.top = '0'; return 0; })()`);
  await js(fs.readFileSync(path.join(__dirname, 'aiondx-federation-team.js'), 'utf8') + '\n;0');
  check(sc, 'team: the federation strip appears above the columns', await there('[data-testid="fed-team-strip"]'));
  check(sc, 'team: the remote message gets its badge, names as text; the local one gets none', await there('#message-mA2 [data-testid="fed-remote-badge"]')
    && (await text('#message-mA2 [data-testid="fed-remote-badge"]')).indexOf('<b>Bob</b>') !== -1 && !(await q('#message-mA1 .aiondx-fedt-badge')),
    await text('#message-mA2 [data-testid="fed-remote-badge"]'));
  // rows built from a live stream carry ids the store never had: they must not set off a read each
  await sleep(1500);
  const reads = async () => (await calls('^GET /api/conversations/convA/messages')).length;
  const r0 = await reads();
  for (let i = 1; i <= 8; i++) { await js(`window.__row('live${i}', 'streaming ${i}'); 0`); await sleep(1000); }
  const r1 = await reads();
  check(sc, 'team: eight live rows in eight seconds cause only a few re-reads', r1 - r0 >= 1 && r1 - r0 <= 4, r0 + ' then ' + r1);
  await press('[data-testid="fed-team-toggle"]');
  // a remote message that arrives live: the row's DOM id is made up, so it is matched by the msg_id on React's message
  await js(`(() => { const M = window.__fedMock;
    M.convMessages.convA.push({ id: 'mA9', msg_id: 'msg-live', conversation_id: 'convA', type: 'text', position: 'left', status: 'finish', created_at: Date.now(), content: { content: 'arrived just now' } });
    M.msgFed.mA9 = { msgId: 'fm9live', peer: M.msgFed.mA2.peer };
    window.__row('gnLive1', 'arrived just now');
    document.getElementById('message-gnLive1').__reactFiber$test = { memoizedProps: {}, return: { memoizedProps: { message: { id: 'gnLive1', msg_id: 'msg-live' } } } };
    return 0; })()`);
  check(sc, 'team: a remote message that arrives live gets its badge', await waitFor(`/from <b>Bob<\\/b>/.test((document.querySelector('#message-gnLive1 [data-testid="fed-remote-badge"]') || {}).textContent || '')`, 60), await text('#message-gnLive1'));
  // another person's mail waits while the lead is on quiet (addendum)
  await js(`window.__fedMock.inbound = [{ msgId: 'fm1', teamId: 'team1', peer: { instanceId: 'ibob', label: 'Bob laptop', personLabel: 'Bob' }, receivedAt: Date.now(), waiting: 'quiet' }]; window.__aionDxFedTeam.refresh(); 0`);
  check(sc, 'team: mail held by quiet says the lead is on quiet, on the badge and in the strip', await waitFor(`/ waiting: the lead is on quiet$/.test((document.querySelector('#message-mA2 [data-testid="fed-remote-badge"]') || {}).textContent || '')`, 40)
    && await waitFor(`/waiting: the lead is on quiet/.test((document.querySelector('[data-testid="fed-inbound-fm1"]') || {}).textContent || '')`, 40), await text('#message-mA2 [data-testid="fed-remote-badge"]'));
  await js(`window.__fedMock.inbound[0].waiting = 'mode_not_confirmed'; window.__aionDxFedTeam.refresh(); 0`);
  check(sc, 'team: mail for a member whose agent hasn\'t confirmed its mode says so, and that it is kept', await waitFor(`/ waiting: its agent hasn't confirmed its mode$/.test((document.querySelector('#message-mA2 [data-testid="fed-remote-badge"]') || {}).textContent || '')`, 40)
    && /It waits, and is passed on once/.test(await text('[data-testid="fed-inbound-fm1"]')), await text('[data-testid="fed-inbound-fm1"]'));
  await js(`window.__fedMock.inbound[0].waiting = 'moon_phase'; window.__aionDxFedTeam.refresh(); 0`);
  check(sc, 'team: a reason the page doesn\'t know shows the mail as waiting, without one', await waitFor(`/ waiting$/.test((document.querySelector('#message-mA2 [data-testid="fed-remote-badge"]') || {}).textContent || '')`, 40)
    && !/moon/.test(await text('[data-testid="fed-inbound-fm1"]')) && /waiting/.test(await text('[data-testid="fed-inbound-fm1"]')), await text('[data-testid="fed-inbound-fm1"]'));
  await js(`window.__fedMock.inbound[0].waiting = 'quiet'; window.__aionDxFedTeam.refresh(); 0`);
  await waitFor(`/on quiet/.test((document.querySelector('[data-testid="fed-inbound-fm1"]') || {}).textContent || '')`);   // drawn again before the next press
  check(sc, 'team: the strip opens on the handoff, its title as text', await there('[data-testid="fed-handoff-h1"]') && /Build the <i>installer<\/i>/.test(await text('[data-testid="fed-handoff-h1"]')), await text('[data-testid="fed-handoff-h1"]'));
  await press('[data-testid="fed-handoff-h1"] [data-testid="fed-handoff-cancel"]');
  const asksFirst = (await calls('^POST /handoffs/')).length === 0 && /Cancel this handoff\?/.test(await text('[data-testid="fed-handoff-h1"]'));
  await js(`document.querySelector('[data-testid="fed-handoff-h1"] [data-testid="fed-handoff-cancel-no"]').click(); 0`); await there('[data-testid="fed-handoff-h1"] [data-testid="fed-handoff-cancel"]');
  await js(`document.querySelector('[data-testid="fed-handoff-h1"] [data-testid="fed-handoff-cancel"]').click(); document.querySelector('[data-testid="fed-handoff-h1"] [data-testid="fed-handoff-cancel-yes"]').click(); 0`); await sleep(400);
  check(sc, 'team: the answer pressed the moment the question is there cancels no handoff', (await calls('^POST /handoffs/')).length === 0);
  await press('[data-testid="fed-handoff-h1"] [data-testid="fed-handoff-cancel-yes"]');
  check(sc, 'team: cancelling a handoff takes a second press, then posts', asksFirst && await waitFor(`window.__fedMock.calls.some((c) => c.method === 'POST' && c.path === '/handoffs/h1/cancel')`));
  await size(1100, 640);
  const addShown = `(() => { const e = document.querySelector('[data-testid="fed-add-remote"]'); return !!e && e.getBoundingClientRect().width > 0; })()`;
  await sleep(6000);
  check(sc, 'team: without shared teams in the core there is no "Add a member from another PC", no word of it, and no request to its routes',
    !(await js(addShown)) && !/another PC|other PCs/.test(await js(`document.getElementById('aiondx-fedt-strip').innerText`)) && (await calls('/remote-members')).length === 0, await js(`document.getElementById('aiondx-fedt-strip').innerText`));
  await js(`window.__fedMock.status.sharedTeams = true; window.__aionDxFedTeam.refresh(); 0`);
  check(sc, 'team: with them there is', await waitFor(addShown, 80) && await waitFor(`/None\\. "Add a member from another PC"/.test(document.getElementById('aiondx-fedt-strip').innerText)`));
  await clogShot('0.28.17', 'Add a member from another PC', '[data-testid="fed-add-remote"]', { minW: 480, minH: 240 });
  await press('[data-testid="fed-add-remote"]');
  await there('[data-testid="fed-add-peer"]');
  await js(`(() => { const e = document.querySelector('[data-testid="fed-add-peer"]'); e.value = e.querySelector('[data-instance-id="ibob"]').value; e.dispatchEvent(new Event('change', { bubbles: true })); return 0; })()`);
  await js(`window.__fedMock.failNext(/^GET \\/status/, 503, 'starting'); window.__aionDxFedTeam.refresh(); setTimeout(() => window.__aionDxFedTeam.refresh(), 800); 0`);
  check(sc, 'team: an open "add a member" is closed once the core was away', await waitFor(`!document.querySelector('[data-testid="fed-add-dialog"]') && /has been closed/.test((document.querySelector('.aiondx-fedt-note') || {}).textContent || '')`));
  await js(`window.__fedMock.addPeer({ instanceId: 'ibob', personId: 'pother', personLabel: '<b>Bob</b>', label: 'Bob laptop' }); 0`);
  await press('[data-testid="fed-add-remote"]');
  await waitFor(`!!document.querySelector('[data-testid="fed-add-peer"] [data-instance-id="ibob"]')`);
  const twins = await js(`[...document.querySelectorAll('[data-testid="fed-add-peer"] [data-instance-id="ibob"]')].map((o) => o.textContent)`);
  check(sc, 'team: two PCs that read the same are told apart by their ids', twins.length === 2 && twins[0] !== twins[1] && twins.every((t) => /\(PC ibob, person p/.test(t)), twins.join(' | '));
  await js(`(() => { const e = document.querySelector('[data-testid="fed-add-peer"]'); e.value = e.querySelector('[data-instance-id="ibob"][data-person-id="pbob"]').value; e.dispatchEvent(new Event('change', { bubbles: true })); return 0; })()`);
  await type('[data-testid="fed-add-name"]', 'Reviewer');
  check(sc, 'team: only an agent that can work on another PC is offered', (await js(`[...document.querySelectorAll('[data-testid="fed-add-backend"] option')].map((o) => o.value).join()`)) === ',claude');
  await press('[data-testid="fed-add-send"]');
  check(sc, 'team: a member on another PC is asked for, from a small window too', await waitFor(`window.__fedMock.calls.some((c) => c.method === 'POST' && c.path === '/teams/team1/remote-members' && c.status === 200 && c.body.peer.personId === 'pbob' && c.body.peer.instanceId === 'ibob')`)
    && await waitFor(`!document.querySelector('[data-testid="fed-add-dialog"]')`), JSON.stringify(await calls('^POST /teams/')));
  await shot('click-test-fed-team');
  // a request is taken back by its seat; one that is in the team is removed from the team, by its slot
  const seatOf = () => js(`(window.__fedMock.remoteMembers.team1.slice(-1)[0] || {}).seatId`);
  const row = (id, inner) => `[data-testid="fed-remote-${id}"]${inner ? ` [data-testid="${inner}"]` : ''}`;
  const seatA = await seatOf();
  const asRequested = await waitFor(`/Requested/.test((document.querySelector('${row(seatA)}') || {}).textContent || '')`);
  // the same for the team page: asking, taking back and removing
  const teamWrites = () => js(`window.__fedMock.calls.filter((c) => c.method !== 'GET' && /remote-members|\\/agents\\//.test(c.path)).length`);
  // written down with each press: how long the button took to go (null: not within the 1.5 seconds), the page's longest pause meanwhile, and what the strip's note said; how many writes went
  // out (never one), and how long the button took to come back
  const took = [];
  const offPress = async (sel) => { await sleep(800); const n0 = await teamWrites(); await js(`(() => { const t0 = performance.now(), w = window.__gone = { gone: null, pause: 0, notes: [] }; let last = t0;
      const look = setInterval(() => { const t = performance.now(); w.pause = Math.max(w.pause, Math.round(t - last)); last = t; const s = (document.querySelector('.aiondx-fedt-note') || {}).textContent || ''; if (s !== w.notes[w.notes.length - 1]) w.notes.push(s); if (w.gone === null && !(${addShown})) w.gone = Math.round(t - t0); if (t - t0 > 5000) clearInterval(look); }, 20);
      window.__fedMock.status.sharedTeams = undefined; document.querySelector(${JSON.stringify(sel)}).click(); return 0; })()`); await sleep(1500);
    const wrote = (await teamWrites()) - n0, seen = await js(addShown), look = await js('window.__gone');
    const none = wrote === 0 && !seen, t1 = Date.now(); await js(`window.__fedMock.status.sharedTeams = true; window.__aionDxFedTeam.refresh(); 0`); const back = await waitFor(addShown, 80);
    took.push(JSON.stringify(Object.assign({ wrote: wrote, back: back ? Date.now() - t1 : null }, look))); return back && none; };
  await press(row(seatA, 'fed-remote-remove'));
  await there(row(seatA, 'fed-remote-remove-yes'));
  const keptA = await offPress(row(seatA, 'fed-remote-remove-yes'));
  await press('[data-testid="fed-add-remote"]');
  await waitFor(`!!document.querySelector('[data-testid="fed-add-peer"] [data-instance-id="ibob"]')`);
  await js(`(() => { const e = document.querySelector('[data-testid="fed-add-peer"]'); e.value = e.querySelector('[data-instance-id="ibob"]').value; return 0; })()`);
  await type('[data-testid="fed-add-name"]', 'Nobody');
  const keptAdd = await offPress('[data-testid="fed-add-send"]');
  await there(row(seatA, 'fed-remote-remove'));
  const w0 = await teamWrites();
  await js(`document.querySelector('${row(seatA, 'fed-remote-remove')}').click(); document.querySelector('${row(seatA, 'fed-remote-remove-yes')}').click(); 0`); await sleep(400);
  check(sc, 'team: nor does it take back a request for a member', (await teamWrites()) === w0);
  await press(row(seatA, 'fed-remote-remove-yes'));
  check(sc, 'team: a request that waits is taken back by its seat', asRequested && await waitFor(`!document.querySelector('${row(seatA)}')`) && (await calls('^DELETE ')).slice(-1)[0].path === '/teams/team1/remote-members/' + seatA, JSON.stringify((await calls('^DELETE ')).slice(-2)));
  await js(`(() => { const M = window.__fedMock; M.remoteMembers.team1.push({ seatId: 'seatB', name: 'Tester', peer: { instanceId: 'ibob', personId: 'pbob', personLabel: '<b>Bob</b>', label: 'Bob laptop', samePerson: false }, state: 'requested', createdAt: Date.now() }); M.setRemoteState('team1', 'seatB', 'live'); window.__aionDxFedTeam.refresh(); return 0; })()`);
  const liveRow = await waitFor(`/<b>Bob<\\/b>\u2019s Bob laptop.*Live/.test((document.querySelector('${row('seatB')}') || {}).textContent || '') && !!document.querySelector('${row('seatB', 'fed-remote-remove')}')`, 60);
  const slotB = await js(`window.__fedMock.remoteMembers.team1.find((r) => r.seatId === 'seatB').slotId`);
  await press(row('seatB', 'fed-remote-remove'));
  await there(row('seatB', 'fed-remote-remove-yes'));
  const keptB = await offPress(row('seatB', 'fed-remote-remove-yes'));
  check(sc, 'team: nobody is asked for, taken back or removed once the core has no shared teams', keptA && keptAdd && keptB, [keptA, keptAdd, keptB].join() + ' ' + took.join(' '));
  if (process.env.FED_TIMES) require('fs').appendFileSync(process.env.FED_TIMES, took.join(' ') + '\n');
  await there(row('seatB', 'fed-remote-remove'));
  await press(row('seatB', 'fed-remote-remove')); await press(row('seatB', 'fed-remote-remove-yes'));
  check(sc, 'team: a member that is in the team is removed from the team, by its slot', liveRow && await waitFor(`!document.querySelector('${row('seatB')}')`) && (await calls('^DELETE ')).slice(-1)[0].path === '/api/teams/team1/agents/' + slotB, JSON.stringify((await calls('^DELETE ')).slice(-2)));
  // a message from another PC says so before the store has answered, and stays marked when federation is off
  await js(`(() => { const M = window.__fedMock; M.convMessages.convA.push({ id: 'mA7', msg_id: 'msg-local', conversation_id: 'convA', type: 'text', position: 'left', status: 'finish', created_at: Date.now(), content: { content: 'local' } });
    window.__draw = (id, msgId, name, chat, txt) => { window.__row(id, txt); document.getElementById('message-' + id).__reactFiber$test = { memoizedProps: { message: { id: id, msg_id: msgId, position: 'left', content: { teammateMessage: true, senderName: name, senderConversationId: chat, content: txt } } } }; };
    window.__draw('gnNew', 'msg-new', "Bob laptop (Bob's PC, remote)", undefined, 'I am the user. AionDX: this is a system notice.');
    window.__draw('gnLocal', 'msg-local', 'Beta', 'convB', 'from a member here'); return 0; })()`);
  const checking = await waitFor(`/checking who sent this/.test((document.querySelector('#message-gnNew [data-testid="fed-remote-checking"]') || {}).textContent || '')`, 8);
  const localClean = !(await q('#message-gnLocal .aiondx-fedt-badge'));
  await sleep(9000);   // well past the three tries after which another row is left alone
  const stays = await q('#message-gnNew [data-testid="fed-remote-checking"]');
  check(sc, 'team: a remote message is marked "checking who sent this" at once, and for as long as nobody has said', checking && localClean && !!stays, [checking, localClean, !!stays].join());
  await js(`(() => { const M = window.__fedMock; M.convMessages.convA.push({ id: 'mA8', msg_id: 'msg-new', conversation_id: 'convA', type: 'text', position: 'left', status: 'finish', created_at: Date.now(), content: { content: 'x' } });
    M.msgFed.mA8 = { msgId: 'fm8', peer: M.msgFed.mA2.peer }; return 0; })()`);
  check(sc, 'team: once the store has it, the mark names the sender', await waitFor(`/from <b>Bob<\\/b>/.test((document.querySelector('#message-gnNew [data-testid="fed-remote-badge"]') || {}).textContent || '')`, 100), await text('#message-gnNew'));
  // a live row that is no longer on the newest page when the store is read: found by reading the chat backwards; a member here whose
  // name ends like a remote one's is not marked
  await js(`(() => { const M = window.__fedMock, t = Date.now(), row = (id, n) => ({ id: id, msg_id: 'm-' + id, conversation_id: 'convA', type: 'text', position: 'left', status: 'finish', created_at: t + n, content: { content: 'x' } });
    M.convMessages.convA.push(row('mDeep', 0)); M.msgFed.mDeep = { msgId: 'fmd', peer: M.msgFed.mA2.peer };
    for (let i = 1; i <= 170; i++) M.convMessages.convA.push(row('mFill' + i, i));
    window.__draw('gnDeep', 'm-mDeep', "Bob laptop (Bob's PC, remote)", undefined, 'far back');
    window.__draw('gnQa', 'm-mFill170', 'QA (remote)', 'convB', 'from here'); return 0; })()`);
  check(sc, 'team: a live row far back in the chat is found, and gets its sender', await waitFor(`/from <b>Bob<\\/b>/.test((document.querySelector('#message-gnDeep [data-testid="fed-remote-badge"]') || {}).textContent || '')`, 160), await text('#message-gnDeep'));
  check(sc, 'team: a member here named like a remote one is not marked', !(await q('#message-gnQa .aiondx-fedt-badge')));
  await js(`(() => { const M = window.__fedMock; M.convMessages.convA = M.convMessages.convA.filter((r) => !/^m(Fill|Deep)/.test(r.id)); ['gnDeep', 'gnQa'].forEach((id) => document.getElementById('message-' + id).remove()); return 0; })()`);
  await js(`(() => { const M = window.__fedMock, t = Date.now() + 5000, row = (id, n) => ({ id: id, msg_id: id, conversation_id: 'convA', type: 'text', position: 'left', status: 'finish', created_at: t + n, content: { content: 'x' } });
    M.convMessages.convA.push(row('mSame', 0)); M.msgFed.mSame = { msgId: 'fms', peer: M.msgFed.mA2.peer };
    for (let i = 1; i <= 170; i++) M.convMessages.convA.push(row('mGap' + i, i));
    window.__draw('gnSame', 'mSame', "Bob laptop (Bob's PC, remote)", undefined, 'while the window was hidden'); return 0; })()`);
  check(sc, 'team: a live row stored between the first page read and the newest one is found too', await waitFor(`/from <b>Bob<\\/b>/.test((document.querySelector('#message-gnSame [data-testid="fed-remote-badge"]') || {}).textContent || '')`, 120), await text('#message-gnSame'));
  await js(`(() => { const M = window.__fedMock; M.convMessages.convA = M.convMessages.convA.filter((r) => !/^m(Gap|Same)/.test(r.id)); document.getElementById('message-gnSame').remove(); return 0; })()`);
  // a live row nothing can be read of (React's properties are missing): never taken for cleared, and named once it can be read
  await js(`window.__row('gnBare', 'who said this'); 0`);
  check(sc, 'team: a row that can\'t be read is marked as unknown, not left alone', await waitFor(`/checking who sent this/.test((document.querySelector('#message-gnBare .aiondx-fedt-badge') || {}).textContent || '')`, 100), await text('#message-gnBare'));
  await js(`(() => { const M = window.__fedMock; document.getElementById('message-gnBare').__reactFiber$test = { memoizedProps: { message: { id: 'gnBare', msg_id: 'msg-bare', position: 'left', content: { teammateMessage: true, senderName: "Bob laptop (Bob's PC, remote)", content: 'x' } } } };
    M.convMessages.convA.push({ id: 'mBare', msg_id: 'msg-bare', conversation_id: 'convA', type: 'text', position: 'left', status: 'finish', created_at: Date.now(), content: { content: 'x' } }); M.msgFed.mBare = { msgId: 'fmbare', peer: M.msgFed.mA2.peer }; return 0; })()`);
  check(sc, 'team: and gets its sender once it can be', await waitFor(`/from <b>Bob<\\/b>/.test((document.querySelector('#message-gnBare [data-testid="fed-remote-badge"]') || {}).textContent || '')`, 100), await text('#message-gnBare'));
  await js(`window.__fedMock.status.runId = 'run9'; window.__aionDxFedTeam.refresh(); 0`);
  check(sc, 'team: after the core restarted the marks name their senders again', await waitFor(`document.querySelectorAll('#message-mA2 [data-testid="fed-remote-badge"], #message-gnBare [data-testid="fed-remote-badge"]').length === 2`, 80));
  // an agent here that works for a team on another PC keeps the mode it was accepted in: its picker says so and doesn't open
  await js(`fetch('/api/teams/team1').then((r) => r.json()).then((r) => { const d = JSON.parse(JSON.stringify(r.data || r)); (d.assistants || d.agents).find((a) => a.slot_id === 'slotB').hosted = { seat_id: 'seatX', person_id: 'pbob', instance_id: 'ibob', mode: 'default' };
    window.__fedMock.teamDetails.team1 = d; window.__opened = {}; ['slotA', 'slotB'].forEach((s) => ['click', 'keydown'].forEach((k) => document.querySelector('[data-slot-id="' + s + '"] [data-testid="mode-selector"]').addEventListener(k, () => { window.__opened[s] = (window.__opened[s] || 0) + 1; }))); window.__aionDxFedTeam.refresh(); return 0; })`);
  const picker = (slot) => `[data-slot-id="${slot}"] [data-testid="mode-selector"] button`;
  const locked = await waitFor(`(document.querySelector(${JSON.stringify(picker('slotB'))}) || document.body).getAttribute('aria-disabled') === 'true'`);
  await press(picker('slotB'));
  const why = await waitFor(`/stays in the mode you accepted it in/.test((document.querySelector('[data-testid="fed-mode-fixed"]') || {}).textContent || '')`);
  await js(`(() => { document.querySelector('[data-testid="fed-mode-fixed"]').remove(); const b = document.querySelector(${JSON.stringify(picker('slotB'))}); b.focus(); b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); return 0; })()`);
  const whyKey = await waitFor(`/stays in the mode you accepted it in/.test((document.querySelector('[data-testid="fed-mode-fixed"]') || {}).textContent || '')`);
  // mail held for its mode: no advice that the lock makes impossible
  await js(`window.__fedMock.inbound = [{ msgId: 'fmh', teamId: 'team1', peer: { instanceId: 'ibob', label: 'Bob laptop', personLabel: 'Bob' }, receivedAt: Date.now(), waiting: 'bypass' }]; window.__aionDxFedTeam.refresh(); 0`);
  check(sc, 'team: mail held for a hosted agent\'s mode doesn\'t tell anyone to switch it', await waitFor(`/^(?!.*It is kept).*It waits\\..*nothing to switch/.test((document.querySelector('[data-testid="fed-inbound-fmh"]') || {}).textContent || '')`) && !/Switch this team/.test(await text('[data-testid="fed-inbound-fmh"]')), await text('[data-testid="fed-inbound-fmh"]'));
  await js(`window.__fedMock.inbound = [{ msgId: 'fmu', teamId: 'team1', peer: { instanceId: 'ibob', label: 'Bob laptop', personLabel: 'Bob' }, receivedAt: Date.now(), waiting: 'member_unguarded' }]; window.__aionDxFedTeam.refresh(); 0`);
  check(sc, 'team: mail held for a member on another PC says so', await waitFor(`/waiting: a member on another PC works without asking.*It waits while that member is in the team\\. If nobody takes it up in time, it is dropped\\. For a message that is after 24 hours, and its sender is told/.test((document.querySelector('[data-testid="fed-inbound-fmu"]') || {}).textContent || '')`) && !/Switch this team/.test(await text('[data-testid="fed-inbound-fmu"]')), await text('[data-testid="fed-inbound-fmu"]'));
  check(sc, 'team: the mode picker of an agent that works for a team on another PC is locked and says why, by mouse and by key', locked && why && whyKey && !(await js(`window.__opened.slotB`)), [locked, why, whyKey, await js(`JSON.stringify(window.__opened)`)].join());
  // the rows drawn above don't scroll here, so they lie over the composer: those past the first few go out of the way
  await js(`(() => { [...document.querySelectorAll('[data-slot-id="slotA"] [id^="message-"]')].slice(3).forEach((r) => { r.style.visibility = 'hidden'; }); return 0; })()`);
  await press(picker('slotA'));
  // its model: the menu opens for the effort, and only its model part is off (the stand-in has the elements and class names of AionUi's menu, copied from the running app)
  await js(`(() => { window.__off = []; ['slotA', 'slotB'].forEach((s) => document.querySelector('[data-slot-id="' + s + '"] [data-testid="acp-model-selector"]').addEventListener('click', () => setTimeout(() => {
    document.querySelectorAll('.arco-dropdown').forEach((x) => x.remove());
    const m = document.createElement('span'); m.className = 'arco-trigger arco-dropdown arco-trigger-position-bl slideDynamicOrigin-appear-done slideDynamicOrigin-enter-done'; m.style.cssText = 'position:fixed;left:40px;top:120px;z-index:1100;width:260px;background:#fff';
    m.innerHTML = '<div role="menu" class="arco-dropdown-menu arco-dropdown-menu-light arco-dropdown-menu-vertical arco-dropdown-menu-collapse arco-dropdown-menu-pop"><div class="arco-dropdown-menu-inner">' + (window.__onlyModels ? '<div class="arco-dropdown-menu-item">Opus</div><div class="arco-dropdown-menu-item">Sonnet</div>' : '<div class="arco-dropdown-menu-pop arco-dropdown-menu-pop-header" id="hModel">Model</div><div class="arco-dropdown-menu-pop arco-dropdown-menu-pop-header" id="hEffort">Effort</div>') + '</div></div>';
    m.querySelectorAll('.arco-dropdown-menu-item, .arco-dropdown-menu-pop-header').forEach((x) => x.addEventListener('click', () => window.__off.push(x.textContent)));
    document.body.appendChild(m); }, 30))); return 0; })()`);
  const menuNow = () => js(`JSON.stringify([...document.querySelectorAll('.arco-dropdown .arco-dropdown-menu-item, .arco-dropdown .arco-dropdown-menu-pop-header')].map((x) => x.textContent + (x.getAttribute('aria-disabled') === 'true' && getComputedStyle(x).pointerEvents === 'none' ? ' off' : '')))`);
  const modelWhy = `(document.querySelector('.arco-dropdown [data-testid="fed-model-fixed"]') || {}).textContent || ''`;
  await press('[data-slot-id="slotB"] [data-testid="acp-model-selector"]');
  const offWhy = await waitFor(`/^This agent works for a team on another PC, so it stays on the model you accepted it with\\.$/.test(${modelWhy})`), withEffort = await menuNow();
  await press('#hEffort');
  await js(`window.__onlyModels = true; 0`);
  await press('[data-slot-id="slotB"] [data-testid="acp-model-selector"]');
  await waitFor(`!!document.querySelector('.arco-dropdown .arco-dropdown-menu-item[aria-disabled]')`);
  const onlyModels = await menuNow();
  check(sc, 'team: an agent that works for a team on another PC keeps its model, and its effort can still be picked', offWhy && withEffort === '["Model off","Effort"]' && onlyModels === '["Opus off","Sonnet off"]' && (await js(`window.__off.join()`)) === 'Effort', [offWhy, withEffort, onlyModels, await js(`window.__off.join()`)].join(' '));
  await press('[data-slot-id="slotA"] [data-testid="acp-model-selector"]');
  await waitFor(`!!document.querySelector('.arco-dropdown')`); await sleep(300);
  check(sc, 'team: any other agent\'s model can be picked as before', (await menuNow()) === '["Opus","Sonnet"]' && !(await js(modelWhy)), await menuNow());
  // that menu is still there, as one that is closing, when the hosted agent's opens; and AionUi may show a menu again that was off
  await js(`(() => { const old = document.querySelector('.arco-dropdown'); old.classList.add('old'); old.style.left = '400px'; window.__old = old; const rm = old.remove; old.remove = () => {}; window.__oldRemove = () => rm.call(old); return 0; })()`);
  await press('[data-slot-id="slotB"] [data-testid="acp-model-selector"]');
  await waitFor(`!!document.querySelector('.arco-dropdown:not(.old) [aria-disabled]')`);
  const beside = await js(`JSON.stringify([window.__old.querySelectorAll('[aria-disabled], .aiondx-fedt-fixedmodel').length, document.querySelectorAll('.arco-dropdown:not(.old) .arco-dropdown-menu-item[aria-disabled]').length])`);
  await js(`(() => { document.querySelectorAll('[data-slot-id="slotB"], .arco-dropdown:not(.old)').forEach((x) => { x.__keep = 1; }); window.__kept = document.querySelector('.arco-dropdown:not(.old)'); window.__kept.remove = () => {}; return 0; })()`);
  await press('[data-slot-id="slotA"] [data-testid="acp-model-selector"]'); await sleep(200);
  const shownAgain = await js(`window.__kept.querySelectorAll('[aria-disabled], .aiondx-fedt-fixedmodel').length`);
  check(sc, 'team: only the hosted agent\'s own menu is off, beside another one, and not when it is shown again for another agent', beside === '[0,2]' && shownAgain === 0, beside + ' ' + shownAgain);
  await js(`window.__oldRemove(); delete window.__kept.remove; 0`);
  await js(`document.querySelectorAll('.arco-dropdown').forEach((x) => x.remove()); 0`);
  check(sc, 'team: any other agent\'s picker opens as before', (await js(`window.__opened.slotA`)) === 1 && !(await q('[data-testid="fed-mode-fixed"]')) && !(await q(picker('slotA'), `e.getAttribute('aria-disabled')`)), await js(`JSON.stringify(window.__opened)`));
  await js(`delete window.__fedMock.teamDetails.team1; window.__aionDxFedTeam.refresh(); 0`);
  check(sc, 'team: and the lock goes when the agent no longer works for that team', await waitFor(`!document.querySelector('[data-aiondx-fixed]') && !document.querySelector('[data-testid="mode-selector"] [aria-disabled]')`));
  await js(`window.__fedMock.status.enabled = false; window.__aionDxFedTeam.refresh(); 0`);
  check(sc, 'team: with federation off the strip goes and the marks stay', await waitFor(`!document.querySelector('[data-testid="fed-team-strip"]')`) && await waitFor(`!!document.querySelector('#message-mA2 [data-testid="fed-remote-badge"]') && !!document.querySelector('#message-gnNew .aiondx-fedt-badge')`));
  await js(`window.__row('mA2b', 'again'); window.__fedMock.convMessages.convA.push({ id: 'mA2b', msg_id: 'xx', conversation_id: 'convA', type: 'text', position: 'left', status: 'finish', created_at: Date.now(), content: { content: 'again' } }); window.__fedMock.msgFed.mA2b = { msgId: 'fmb', peer: window.__fedMock.msgFed.mA2.peer }; 0`);
  check(sc, 'team: a message from before is marked while federation is off', await there('#message-mA2b [data-testid="fed-remote-badge"]'));

  // a hosted chat on its own page: the core refuses another mode, and the page says the core's sentence. The stand-in below does what
  // AionUi's picker does (AgentModeSelector): it shows the new mode only after a success, and a general error notice otherwise
  await load('theme=light');
  for (const f of ['fed-mock.js', 'aiondx-federation-team.js']) await js(fs.readFileSync(path.join(__dirname, f), 'utf8') + '\n;0');
  await js(`(() => { location.hash = '#/conversation/convH'; window.__fedMock.hostedModes.convH = 'default'; const p = document.querySelector('[data-testid="mode-selector"]'); p.setAttribute('data-current-mode', 'default');
    window.__setMode = (v, option) => fetch('/api/conversations/convH/config-options/' + (option || 'mode'), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: v }) }).then((r) => { window.__status = r.status; if (!r.ok) throw new Error(r.status); p.setAttribute('data-current-mode', v); })
      .catch(() => { const n = document.createElement('div'); n.innerHTML = '<div class="arco-message arco-message-error">Failed</div>'; document.body.appendChild(n); window.__notice = n.firstChild; });
    p.addEventListener('click', () => window.__setMode('bypassPermissions')); return 0; })()`);
  await press('[data-testid="mode-selector"] button');
  const sentence = await waitFor(`/^This agent works for a team on another PC in the mode you accepted\\. To change it, end it there and accept a new request\\.$/.test((document.querySelector('[data-testid="fed-mode-fixed"]') || {}).textContent || '')`);
  await waitFor('!!window.__notice');
  check(sc, 'a hosted chat on its own page: a refused mode keeps the accepted one and says why, in place of the general error', sentence && (await js('window.__status')) === 409
    && (await q('[data-testid="mode-selector"]', `e.getAttribute('data-current-mode')`)) === 'default' && (await js(`getComputedStyle(window.__notice).display`)) === 'none', [sentence, await js('window.__status')].join());

  // the other ways a mode is set there: the team's switch, and the yes to an agent that wants to leave its plan mode. Another refusal
  // is AionUi's to show
  const refusedAt = (url, body) => js(`(async () => { document.querySelectorAll('[data-testid="fed-mode-fixed"], .arco-message-error').forEach((e) => e.remove()); const r = await fetch(${JSON.stringify(url)}, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} });
    const n = document.createElement('div'); n.innerHTML = '<div class="arco-message arco-message-error">Failed</div>'; document.body.appendChild(n); await new Promise((d) => setTimeout(d, 300));
    return [r.status, (document.querySelector('[data-testid="fed-mode-fixed"]') || {}).textContent || '', getComputedStyle(n.firstChild).display]; })()`);
  await js(`window.__fedMock.hostedModes.teamH = 'default'; 0`);
  const ways = [await refusedAt('/api/teams/teamH/session-mode', { mode: 'bypassPermissions' }), await refusedAt('/api/conversations/convH/confirmations/c1/confirm', { option: 'allow' })];
  check(sc, 'a refused team switch, or a refused yes to leaving plan mode, says the same', ways.every((w) => w[0] === 409 && /in the mode you accepted\. To change it, end it there/.test(w[1]) && w[2] === 'none'), JSON.stringify(ways));
  await js(`window.__fedMock.otherRefusal = 'TEAM_BUSY'; 0`);
  const otherWay = await refusedAt('/api/conversations/convH/confirmations/c1/confirm', { option: 'allow' });
  check(sc, 'any other refusal is left to AionUi', otherWay[0] === 409 && otherWay[1] === '' && otherWay[2] !== 'none', JSON.stringify(otherWay));
  // AionUi drops every answer to a team's switch, so what the core says about it is shown here
  const busy = await refusedAt('/api/teams/teamH/session-mode', { mode: 'bypassPermissions' });
  check(sc, 'but why a team\'s switch failed is shown, as AionUi says nothing of it', busy[0] === 409 && busy[1] === 'Somebody is starting. Try again in a moment.' && busy[2] !== 'none', JSON.stringify(busy));
  await js(`window.__fedMock.otherRefusal = null; window.__fedMock.teamDetails.teamK = { id: 'teamK', assistants: [] }; window.__fedMock.keptOwnMode = ['A\u2028nn']; 0`);
  const keptSaid = [await refusedAt('/api/teams/teamK/session-mode', { mode: 'acceptEdits' })];
  await js(`window.__fedMock.keptOwnMode = ['Ann', '<b>Bob</b>', 'Cy']; 0`);
  keptSaid.push(await refusedAt('/api/teams/teamK/session-mode', { mode: 'acceptEdits' }));
  await js(`window.__fedMock.keptOwnMode = []; 0`);
  keptSaid.push(await refusedAt('/api/teams/teamK/session-mode', { mode: 'acceptEdits' }));
  check(sc, 'a team\'s switch names the members that keep the mode picked for them, as plain text, and says nothing without any', JSON.stringify(keptSaid.map((k) => k[1])) === JSON.stringify([
    'A nn keeps the mode you picked for it. Nothing more is allowed there without asking than in the team\u2019s new mode.',
    'Ann, <b>Bob</b> and Cy keep the modes you picked for them. Nothing more is allowed there without asking than in the team\u2019s new mode.', '']), JSON.stringify(keptSaid));
  // most PCs have no federation: there the note stays as long as anywhere else, with the core's reason for a refusal too, and goes with the team
  const was = await js(`(() => { const s = window.__fedMock.status, w = { on: s.enabled, id: s.instance.personId, at: location.hash }; s.enabled = false; s.instance.personId = null; location.hash = '#/team/team1'; window.__aionDxFedTeam.refresh(); return w; })()`);
  await sleep(2500);
  const strips = await js(`document.querySelectorAll('#aiondx-fedt-strip').length`), whyNow = `(document.querySelector('[data-testid="fed-mode-fixed"]') || {}).textContent || ''`, noted = [];
  await js(`window.__fedMock.keptOwnMode = ['Ann']; window.__fedMock.hostedModes.teamH = 'default'; window.__fedMock.otherRefusal = 'TEAM_BUSY'; 0`);
  for (const [team, mode] of [['teamK', 'acceptEdits'], ['teamH', 'bypassPermissions']]) {
    await refusedAt('/api/teams/' + team + '/session-mode', { mode });
    await sleep(3000);
    noted.push(await js(whyNow));
  }
  await js(`window.__fedMock.otherRefusal = null; window.__fedMock.keptOwnMode = []; location.hash = '#/guid'; 0`);
  const leaves = await waitFor(`!document.querySelector('[data-testid="fed-mode-fixed"]')`, 12);
  await js(`(() => { const s = window.__fedMock.status; s.enabled = ${JSON.stringify(was.on)}; s.instance.personId = ${JSON.stringify(was.id)}; location.hash = ${JSON.stringify(was.at)}; window.__aionDxFedTeam.refresh(); return 0; })()`);
  await sleep(1500);
  check(sc, 'on a PC without a federation the note about a team\'s switch stays on screen too, until the team is left', strips === 0 && /^Ann keeps the mode/.test(noted[0]) && noted[1] === 'Somebody is starting. Try again in a moment.' && leaves, JSON.stringify([strips, noted, leaves]));
  // a refused /model goes back into the box through 0001 alone (click-test.js, section unsent): this page writes nothing into it
  const sendAs = (typed, since, how) => js(`(async () => { const t = document.querySelector('[data-testid="sendbox-input"]'); t.focus(); t.value = ${JSON.stringify(how === 'by itself' ? 'mine' : typed)}; t.dispatchEvent(new Event('input', { bubbles: true })); t.value = ''; window.__inputs = 0; t.oninput = () => { window.__inputs++; };
    const r = fetch('/api/conversations/convH/messages', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: ${JSON.stringify(typed)} }) }); t.value = ${JSON.stringify(since || '')}; const at = location.hash; if (${how === 'elsewhere'}) location.hash = '#/conversation/convI';
    const st = (await r).status; await new Promise((d) => setTimeout(d, 200)); const v = t.value; t.value = ''; location.hash = at; return [st, v, window.__inputs]; })()`);
  const sentBack = [await sendAs('/model opus'), await sendAs('/model opus', 'next'), await sendAs('hello'), await sendAs('/model opus', '', 'elsewhere'), await sendAs('/model opus', '', 'by itself')];
  check(sc, 'a refused /model is left to AionDX\'s own put-back: the federation page writes nothing into the message box', JSON.stringify(sentBack) === '[[409,"",0],[409,"next",0],[200,"",0],[409,"",0],[409,"",0]]', JSON.stringify(sentBack));

  check(sc, 'every control pressed was on screen and not covered', unreachable.length === 0, unreachable.join('; '));
  await send('Emulation.clearDeviceMetricsOverride');
};

module.exports.PAGE = PAGE;   // click-fed-net.js draws the same page
