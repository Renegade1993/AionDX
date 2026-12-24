#!/usr/bin/env node
/**
 * test-live-fed-ui.js - patch 0022 (Settings > Federation and People) in a real app, against the mock admin API (fed-mock.js):
 * the core's federation routes do not exist yet. Through tools\live-app.js: a throwaway profile, made-up APPDATA/LOCALAPPDATA/
 * cache/work/log folders, AIONUI_E2E_TEST=1, AIONDX_NO_ACTIVATE=1. fed-mock.js and aiondx-federation.js are evaluated into the
 * page (the stage need not be rebuilt; a stage with patch 0020 also shows the two cards living next to its Mobile card). The
 * other PC is played by the mock (peerJoin, peerConfirm); this PC is driven only through the UI. Nothing leaves the PC: the mock
 * answers every federation route in the page.
 *
 *   STAGE=<folder holding AionDX.exe> SHOTS=<folder> [UI028=0] node test-live-fed-ui.js
 */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const HERE = __dirname;
const REPO = path.join(HERE, '..', '..');
const BASE = process.env.AIONDX_BASE || path.join(REPO, '..');
// live-app must only ever see an absolute stage path (the lead, 2026-12-21: a relative one can end up as the saved link handler)
const STAGE = path.resolve(process.env.STAGE || path.join(REPO, 'vendor', 'release', 'stage', 'AionDX'));
const SHOTS = process.env.SHOTS || path.join(BASE, 'fed-ui-shots');
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-fed-ui-'));
const { launch, sleep } = require(path.join(REPO, 'tools', 'live-app.js'));

let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + String(detail).slice(0, 400) + ']')); };

(async () => {
  if (!fs.existsSync(path.join(STAGE, 'AionDX.exe'))) { console.log('no AionDX.exe in ' + STAGE); process.exit(2); }
  fs.mkdirSync(SHOTS, { recursive: true });
  const FAKE = path.join(WORK, 'fake');
  for (const d of ['Roaming', 'Local', 'cache', 'work', 'logs']) fs.mkdirSync(path.join(FAKE, d), { recursive: true });
  const env = { APPDATA: path.join(FAKE, 'Roaming'), LOCALAPPDATA: path.join(FAKE, 'Local'), AIONUI_E2E_TEST: '1', AIONDX_NO_ACTIVATE: '1',
    AIONDX_CACHE_DIR: path.join(FAKE, 'cache'), AIONDX_WORK_DIR: path.join(FAKE, 'work'), AIONDX_LOG_DIR: path.join(FAKE, 'logs'),
    AIONDX_MOBILE_BIND: '127.0.0.1' };
  const app = await launch({ stage: STAGE, port: 9573, profile: path.join(WORK, 'profile'), env, deadlineMs: 600000 });
  const shot = async (name, sel) => {
    if (sel) { await app.js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (e) e.scrollIntoView({ block: 'start' }); return 0; })()`); await sleep(300); }
    const r = await app.send('Page.captureScreenshot', { format: 'png' });
    const data = (r.result || r).data;
    if (data) fs.writeFileSync(path.join(SHOTS, name + '.png'), Buffer.from(data, 'base64'));
  };
  // an expression that throws comes back from live-app as {__error}, which is truthy: here it is a failed (undefined) answer
  const js = async (s) => { const r = await app.js(s); if (r && typeof r === 'object' && r.__error) { console.log('      page error: ' + String(r.__error).slice(0, 200)); return undefined; } return r; };
  const q = (sel, expr) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e ? (${expr || 'true'}) : null; })()`);
  const click = (sel) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.scrollIntoView({ block: 'center' }); e.click(); return true; })()`);
  const waitFor = async (expr, tries = 60, ms = 250) => { for (let i = 0; i < tries; i++) { if (await js(expr)) return true; await sleep(ms); } return false; };
  const text = (sel) => q(sel, 'e.textContent');
  const calls = (re) => js(`window.__fedMock.calls.filter((c) => new RegExp(${JSON.stringify(re)}).test(c.method + ' ' + c.path))`);
  const setValue = (sel, v) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('input', { bubbles: true })); return 0; })()`);
  const dialogState = () => js(`(() => { const d = document.querySelector('.aiondx-fed-dialog'); return d ? d.getAttribute('data-state') : null; })()`);
  try {
    if (!(await waitFor('!!(window.__coreCsrfToken && window.__backendPort)', 240, 500))) throw new Error('the core session never became ready');
    // 0.28: a fresh profile's first-run setup reloads the page once; wait it out before injecting
    if (app.firstRunDone) await app.firstRunDone();
    await sleep(1500);
    // A stage that has the federation page already keeps it: the script loads only once. So this tree's scripts, with the mock before them,
    // are served in place of the stage's own.
    const built = await js('!!window.__aionDxFed');
    if (built) {
      const served = path.join(WORK, 'aiondx-federation.js');
      fs.writeFileSync(served, ['fed-mock.js', 'aiondx-federation.js'].map((f) => fs.readFileSync(path.join(HERE, f), 'utf8')).join('\n;\n') + '\n;window.__fedFromTree = true;\n');
      await app.overrideScript('/aiondx-federation.js', served);
      await app.overrideScript('/aiondx-federation-team.js', path.join(HERE, 'aiondx-federation-team.js'));
      await sleep(1500);
      if (!(await waitFor('!!(window.__fedFromTree && window.__fedMock && window.__aionDxFed && window.__coreCsrfToken && window.__backendPort)', 120, 500))) throw new Error('this tree\'s federation page did not load');
    }
    // 0.28.14's renderer (patch 0001 from this tree) served over the stage's own copy, so the 0.28 Settings list is the one these cards
    // live in even on an older stage. UI028=0 keeps the stage's.
    if (process.env.UI028 !== '0') {
      await app.overrideScript('/aiondx-ui.js', path.join(REPO, 'patches', '0001-renderer-dx', 'aiondx-ui.js'));
      await sleep(1500);
      if (!(await waitFor('!!(window.__aionDx && window.__coreCsrfToken && window.__backendPort)', 120, 500))) throw new Error('the page did not come back after loading the 0.28 renderer');
      await sleep(2000);
    }
    await js(`(() => { const b = [...document.querySelectorAll('button,a,span')].find((e) => e.textContent.trim() === 'Not now'); if (b) b.click(); return 0; })()`);   // the welcome dialog
    if (!built) for (const f of ['fed-mock.js', 'aiondx-federation.js']) await js(fs.readFileSync(path.join(HERE, f), 'utf8') + '\n;0');
    check('the page and the mock are this tree\'s, not the stage\'s', (await js(`!!(window.__fedMock && window.__aionDxFed) && (${built ? '!!window.__fedFromTree' : 'true'})`)) === true);
    await js(`window.__fedMock.teams = [{ id: 't1', name: 'Website' }, { id: 't2', name: 'Release' }, { id: 't3', name: '<i>Research</i>' }]; 0`);

    // ---- the sidebar items and the cards ----
    await js(`location.hash = '#/settings/agent'; 0`);
    check('Settings has "Federation" and "People" items, after Mobile (or Remote)', await waitFor(`(() => {
      const f = document.querySelector('[data-settings-id="aiondx-fed"]'), p = document.querySelector('[data-settings-id="aiondx-people"]');
      if (!f || !p || f.nextElementSibling !== p) return false;
      const prev = f.previousElementSibling && f.previousElementSibling.getAttribute('data-settings-id');
      return (prev === 'aiondx-mobile' || prev === 'webui') && /Federation/.test(f.textContent) && /People/.test(p.textContent); })()`, 40),
      await js(`[...document.querySelectorAll('[data-settings-id]')].map((e) => e.getAttribute('data-settings-id')).join(',')`));
    await click('[data-settings-id="aiondx-fed"]');
    check('it opens the Federation card on Settings > Remote', await waitFor(`location.hash.indexOf('#/settings/webui') === 0 && !!document.getElementById('aiondx-fed')`, 40));
    check('the sidebar marks Federation as the open page', await waitFor(`!!document.querySelector('.settings-sider.aiondx-on-fed')`, 20));
    await sleep(1500);
    const order = `(() => { const t = document.querySelector('.arco-tabs'); return [...t.parentNode.children].map((e) => e.id || (e === t ? 'tabs' : '')).filter(Boolean).join(','); })()`;
    const o1 = await js(order);
    check('cards above the tabs: Federation, People, then Mobile when it is there', /^aiondx-fed,aiondx-people,(aiondx-mobile,)?tabs$/.test(o1), o1);
    const moves = await js(`new Promise((res) => { const t = document.querySelector('.arco-tabs'); let n = 0; const mo = new MutationObserver((l) => { n += l.length; }); mo.observe(t.parentNode, { childList: true }); setTimeout(() => { mo.disconnect(); res(n); }, 2500); })`);
    check('and they stay put (no reordering fight with patch 0020)', moves === 0 && (await js(order)) === o1, moves + ' moves');
    check('federation starts off; this PC and the person key are shown', await waitFor(`/This PC: Desk PC/.test(document.querySelector('[data-testid="aiondx-fed-status"]').textContent)`, 40)
      && (await q('[data-testid="aiondx-fed-enable"]', `e.getAttribute('aria-checked')`)) === 'false'
      && (await q('[data-testid="aiondx-fed-pair"]', 'e.disabled')) === true
      && /person key is on this PC/.test(await text('[data-testid="aiondx-fed-status"]')), await text('[data-testid="aiondx-fed-status"]'));
    check('with no PCs paired yet', /No PCs paired yet/.test(await text('[data-testid="aiondx-fed-peers"]')));
    await shot('01-off', '#aiondx-fed');

    // ---- on ----
    await click('[data-testid="aiondx-fed-enable"]');
    check('the switch turns it on, and it listens', await waitFor(`/Listening on port 47840/.test(document.querySelector('[data-testid="aiondx-fed-status"]').textContent)`, 40),
      await text('[data-testid="aiondx-fed-status"]'));
    const put1 = await calls('^PUT /settings$');
    check('through PUT settings {enabled: true}, with the CSRF header', put1.length === 1 && JSON.stringify(put1[0].body) === '{"enabled":true}' && put1[0].csrf, JSON.stringify(put1));
    check('"Pair with a PC" and "Enter a code" are enabled', (await q('[data-testid="aiondx-fed-pair"]', 'e.disabled')) === false && (await q('[data-testid="aiondx-fed-enter-code"]', 'e.disabled')) === false);
    await shot('02-on', '#aiondx-fed');

    // ---- advanced ----
    await js(`document.querySelector('#aiondx-fed .aiondx-fed-adv').open = true; 0`);
    await setValue('[data-testid="aiondx-fed-port"]', '80');
    await click('[data-testid="aiondx-fed-save"]');
    check('a port below 1024 is refused before anything is sent', /1024 to 65535/.test(await text('[data-testid="aiondx-fed-error"]')) && (await calls('^PUT /settings$')).length === 1);
    await setValue('[data-testid="aiondx-fed-port"]', '47841');
    const ticks = () => js(`[...document.querySelectorAll('[data-testid="aiondx-fed-binds"] input[type=checkbox]')].map((c) => c.value + (c.checked ? '*' : '')).join(',')`);
    check('the LAN addresses on offer are ticks, none ticked, no fe80::, and it says only this PC can reach it', (await ticks()) === '192.168.1.20,100.101.2.3'
      && /only this PC can reach it/.test(await text('[data-testid="aiondx-fed-binds-warning"]')) && (await q('[data-testid="aiondx-fed-extrabinds"]', `!!e.closest('.aiondx-fed-row').hidden`)) === true, await ticks());
    await setValue('[data-testid="aiondx-fed-label"]', 'Studio PC');
    await click('[data-testid="aiondx-fed-save"]');
    check('advanced settings save (name, port)', await waitFor(`/This PC: Studio PC/.test(document.querySelector('[data-testid="aiondx-fed-status"]').textContent) && /Listening on port 47841/.test(document.querySelector('[data-testid="aiondx-fed-status"]').textContent)`, 40)
      && JSON.stringify((await calls('^PUT /settings$')).pop().body) === JSON.stringify({ label: 'Studio PC', port: 47841 }), JSON.stringify((await calls('^PUT /settings$')).pop()));
    check('and the error line clears', (await q('[data-testid="aiondx-fed-error"]', 'e.hidden')) === true);
    await js(`document.querySelector('#aiondx-fed .aiondx-fed-adv').open = false; 0`);
    await click('[data-testid="aiondx-fed-binds"] input[value="100.101.2.3"]');
    check('ticking an address saves {extraBinds}, it is listened on, and the warning goes', await waitFor(`/100\\.101\\.2\\.3:47841/.test(document.querySelector('[data-testid="aiondx-fed-status"]').textContent) && document.querySelector('[data-testid="aiondx-fed-binds-warning"]').hidden`, 40)
      && JSON.stringify((await calls('^PUT /settings$')).pop().body) === JSON.stringify({ extraBinds: ['100.101.2.3'] }) && (await ticks()) === '192.168.1.20,100.101.2.3*', await ticks());
    await shot('02b-binds', '#aiondx-fed');

    // ---- pairing, this PC shows the code ----
    await click('[data-testid="aiondx-fed-pair"]');
    check('"Pair with a PC" shows a code, its QR and a countdown', await waitFor(`(() => { const d = document.querySelector('[data-testid="aiondx-fed-pairing"]'); return d && d.getAttribute('data-state') === 'waiting'; })()`, 40)
      && /^aiondx-fed:\/\/pair\?i=[a-z0-9]+&a=[0-9.]+:47841&k=[a-z2-7]{103}$/.test(await text('[data-testid="aiondx-fed-offer-code"]'))
      && /^aiondx-fed:\/\/pair\?/.test(await q('.aiondx-fed-qr', `e.getAttribute('data-payload')`) || '')
      && /Expires in [45]:\d\d/.test(await text('.aiondx-fed-countdown')), [await text('[data-testid="aiondx-fed-offer-code"]'), await q('.aiondx-fed-qr', `e.getAttribute('data-payload')`), await text('.aiondx-fed-countdown')].join(' | '));
    await shot('03-offer');
    const offerId = await q('[data-testid="aiondx-fed-pairing"]', `e.getAttribute('data-offer-id')`);
    await js(`window.__fedMock.peerJoin(${JSON.stringify(offerId)}, { instanceId: 'ialex1', personId: 'palex', personLabel: '<img src=x onerror="window.__xss=1">Alex', label: 'Alex\\u202eCP', samePerson: false }); 0`);
    check('the dialog moves to the six words when the other PC joins', await waitFor(`(() => { const d = document.querySelector('[data-testid="aiondx-fed-pairing"]'); return d && d.getAttribute('data-state') === 'sas'; })()`, 40));
    const words = await js(`window.__fedMock.pairs[${JSON.stringify(offerId)}].sasWords.join(' ')`);
    check('the six words shown are the pairing\'s, in order', (await q('[data-testid="aiondx-fed-sas"]', `e.getAttribute('data-words')`)) === words && (await js(`document.querySelectorAll('[data-testid="aiondx-fed-sas"] span').length`)) === 6, words);
    check("the other person's name is text, not markup, and a bidi override is taken out",
      (await js(`(() => { const p = document.querySelector('[data-testid="aiondx-fed-sas-peer"]'); return /<img src=x onerror=/.test(p.textContent) && /\\("AlexCP"\\) wants to pair/.test(p.textContent) && !document.querySelector('.aiondx-fed-dialog img') && !window.__xss && p.textContent.indexOf('\\u202e') === -1; })()`)) === true,
      await text('[data-testid="aiondx-fed-sas-peer"]'));
    await shot('04-sas');
    await click('[data-testid="aiondx-fed-sas-match"]');
    check('"The words match" confirms here and waits for the other PC', await waitFor(`(() => { const d = document.querySelector('[data-testid="aiondx-fed-pairing"]'); return d && d.getAttribute('data-state') === 'sas-confirmed' && !document.querySelector('[data-testid="aiondx-fed-sas-waiting"]').hidden; })()`, 40)
      && (await calls('^POST /pair/[^/]+/confirm$')).length === 1);
    await shot('05-sas-waiting');
    await js(`window.__fedMock.peerConfirm(${JSON.stringify(offerId)}); 0`);
    check('when the other PC confirms, the dialog closes with a note: no permissions yet', await waitFor(`!document.querySelector('.aiondx-fed-dialog') && /no permissions yet/.test(document.querySelector('[data-testid="aiondx-fed-note"]').textContent)`, 40),
      await text('[data-testid="aiondx-fed-note"]'));
    check('the new peer is listed under its person, with no permissions', await waitFor(`(() => { const p = document.querySelector('[data-testid="aiondx-fed-person"][data-person-id="palex"]'); return !!p && /No permissions yet/.test(p.textContent) && !!p.querySelector('[data-instance-id="ialex1"] [data-presence="online"]'); })()`, 40));
    check('and no cancel was sent for a finished pairing', (await calls('^POST /pair/[^/]+/cancel$')).length === 0);

    // ---- pairing, this PC enters a code: a bad code, a mismatch, then my own laptop ----
    const addr = (k) => 'aiondx-fed://pair?i=ilap1&a=192.168.1.30:47840&k=' + k;
    const acceptErr = () => text('[data-testid="aiondx-fed-code-error"]');
    await click('[data-testid="aiondx-fed-enter-code"]');
    await waitFor(`!!document.querySelector('[data-testid="aiondx-fed-code-input"]')`, 20);
    check('"This is my own PC" is off, and not offered to a PC that already has an identity', (await q('[data-testid="aiondx-fed-code-own"]', 'e.checked === false && e.disabled === true')) === true
      && /already has a federation identity, so there is nothing to tick/.test(await text('[data-testid="aiondx-fed-code-own-hint"]')));
    await setValue('[data-testid="aiondx-fed-code-input"]', 'NOPE-NOPE');
    await click('[data-testid="aiondx-fed-code-submit"]');
    check('anything that is not the whole address is refused with nothing sent', /isn't a pairing address/.test(await acceptErr()) && (await calls('^POST /pair/accept$')).length === 0, await acceptErr());
    await setValue('[data-testid="aiondx-fed-code-input"]', addr('kwrong'));
    await click('[data-testid="aiondx-fed-code-submit"]');
    check('a code that is not open says so and keeps the dialog open', await waitFor(`/not valid, or it has expired/.test((document.querySelector('[data-testid="aiondx-fed-code-error"]') || {}).textContent || '')`, 20));
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); 0`);
    // a fresh PC: no identity yet, so it can join as one of my PCs
    const myId = await js(`window.__fedMock.status.instance.personId`);
    await js(`(() => { window.__fedMock.status.instance.personId = null; const me = { instanceId: 'ilap1', label: 'Laptop', personId: ${JSON.stringify(myId)}, personLabel: 'Sam' };
      window.__fedMock.acceptCodes['klaptop1'] = me; window.__fedMock.acceptCodes['klaptop2'] = me; window.__aionDxFed.refresh(); return 0; })()`);
    await sleep(600);
    await click('[data-testid="aiondx-fed-enter-code"]');
    await waitFor(`!!document.querySelector('[data-testid="aiondx-fed-code-input"]')`, 20);
    await click('[data-testid="aiondx-fed-code-own"]');
    // pasted through a chat: spaces and a line break inside; a long one is not cut off
    await setValue('[data-testid="aiondx-fed-code-input"]', '  aiondx-fed://pair?i=ilap1 &a=192.168.1.30:47840&k= klaptop1  ');
    await click('[data-testid="aiondx-fed-code-submit"]');
    check('a right address reaches the six words', await waitFor(`(() => { const d = document.querySelector('[data-testid="aiondx-fed-accept"]'); return d && d.getAttribute('data-state') === 'sas' && /Your PC "Laptop" wants to pair/.test(d.textContent); })()`, 40),
      await text('[data-testid="aiondx-fed-accept"]'));
    check('accept sends {code, samePerson: true}, the code with no spaces', JSON.stringify((await calls('^POST /pair/accept$')).pop().body) === JSON.stringify({ code: addr('klaptop1'), samePerson: true }), JSON.stringify((await calls('^POST /pair/accept$')).pop()));
    await click('[data-testid="aiondx-fed-sas-mismatch"]');
    check('"They don\'t match" cancels it and nothing is paired', await waitFor(`(() => { const d = document.querySelector('[data-testid="aiondx-fed-accept"]'); return d && d.getAttribute('data-state') === 'cancelled' && /Nothing was paired/.test(d.textContent); })()`, 40)
      && (await calls('^POST /pair/[^/]+/cancel$')).length === 1 && (await js(`window.__fedMock.peers.length`)) === 1);
    await click('[data-testid="aiondx-fed-pair-again"]');
    await waitFor(`!!document.querySelector('[data-testid="aiondx-fed-code-input"]')`, 20);
    check('the code field takes 4096 characters', (await q('[data-testid="aiondx-fed-code-input"]', 'e.maxLength')) === 4096);
    await click('[data-testid="aiondx-fed-code-own"]');
    await setValue('[data-testid="aiondx-fed-code-input"]', addr('klaptop2'));
    await js(`window.__fedMock.autoPeerConfirmMs = 400; 0`);
    await click('[data-testid="aiondx-fed-code-submit"]');
    await waitFor(`(() => { const d = document.querySelector('[data-testid="aiondx-fed-accept"]'); return d && d.getAttribute('data-state') === 'sas'; })()`, 40);
    await click('[data-testid="aiondx-fed-sas-match"]');
    check('"Try again" with a new code, both confirm: paired with my laptop', await waitFor(`!document.querySelector('.aiondx-fed-dialog') && /Paired with your PC "Laptop"/.test(document.querySelector('[data-testid="aiondx-fed-note"]').textContent)`, 40),
      await text('[data-testid="aiondx-fed-note"]'));
    // the rest of this run plays the PC that holds the person key
    await js(`window.__fedMock.status.instance.isPersonKeyHolder = true; window.__aionDxFed.refresh(); 0`);
    check('my own PCs are listed first, as "You", with the FED-4 defaults (5 permissions)', await waitFor(`(() => { const p = document.querySelectorAll('[data-testid="aiondx-fed-person"]'); return p.length === 2 && p[0].getAttribute('data-person-id') === window.__fedMock.status.instance.personId && /^You/.test(p[0].querySelector('[data-testid="aiondx-fed-person-name"]').textContent) && /5 permissions/.test(p[0].textContent); })()`, 40));
    await shot('06-peers', '#aiondx-fed');

    // ---- an offer closed while waiting is cancelled ----
    await click('[data-testid="aiondx-fed-pair"]');
    await waitFor(`(() => { const d = document.querySelector('[data-testid="aiondx-fed-pairing"]'); return d && d.getAttribute('data-state') === 'waiting'; })()`, 40);
    const off2 = await q('[data-testid="aiondx-fed-pairing"]', `e.getAttribute('data-offer-id')`);
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); 0`);
    check('Escape on a waiting offer closes it and cancels the offer', await waitFor(`!document.querySelector('.aiondx-fed-dialog') && window.__fedMock.pairs[${JSON.stringify(off2)}].state === 'cancelled'`, 20));

    // ---- a cancel that lost the race: the core answers 409 ----
    await js(`window.__fedMock.autoPeerConfirmMs = null; 0`);   // the other PC confirms only when told to here
    await click('[data-testid="aiondx-fed-pair"]');
    await waitFor(`(() => { const d = document.querySelector('[data-testid="aiondx-fed-pairing"]'); return d && d.getAttribute('data-state') === 'waiting'; })()`, 40);
    const off3 = await q('[data-testid="aiondx-fed-pairing"]', `e.getAttribute('data-offer-id')`);
    await js(`window.__fedMock.peerJoin(${JSON.stringify(off3)}, { instanceId: 'ilate', personId: 'plate', personLabel: 'Late', label: 'Late PC', samePerson: false }); 0`);
    await waitFor(`(() => { const d = document.querySelector('[data-testid="aiondx-fed-pairing"]'); return d && d.getAttribute('data-state') === 'sas'; })()`, 40);
    await click('[data-testid="aiondx-fed-sas-match"]');
    await waitFor(`(() => { const d = document.querySelector('[data-testid="aiondx-fed-pairing"]'); return d && d.getAttribute('data-state') === 'sas-confirmed'; })()`, 40);
    // in one step, so that no poll comes between the other PC's confirm and the click
    await js(`(() => { window.__fedMock.peerConfirm(${JSON.stringify(off3)}); document.querySelector('[data-testid="aiondx-fed-sas-mismatch"]').click(); return 0; })()`);
    check('"They don\'t match" after the pairing finished says they are paired and to unpair, not that nothing was', await waitFor(`(() => { const d = document.querySelector('[data-testid="aiondx-fed-pairing"]'); return !!d && d.getAttribute('data-state') === 'paired-anyway' && !!d.querySelector('[data-testid="aiondx-fed-paired-anyway"]') && !/Nothing was paired/.test(d.textContent); })()`, 40),
      await text('[data-testid="aiondx-fed-pairing"]'));
    await js(`(() => { const M = window.__fedMock; document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); M.peers = M.peers.filter((p) => p.instanceId !== 'ilate'); M.status.peers = M.peers.length; window.__aionDxFed.refresh(); return 0; })()`);
    await waitFor(`document.querySelectorAll('[data-testid="aiondx-fed-person"]').length === 2`, 40);

    const offers = () => js(`Object.values(window.__fedMock.pairs).filter((p) => p.role === 'offer').map((p) => p.state)`);
    const asked = async () => (await calls('^POST /pair/offer$')).length;
    const before = await asked();
    await js(`window.__fedMock.delayMs = 1500; 0`);
    await click('[data-testid="aiondx-fed-pair"]');
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); 0`);
    await sleep(4500);   // longer than the status and the offer would take
    check('an offer closed before it went out is never sent', (await asked()) === before && (await offers()).length === 3, JSON.stringify([before, await asked(), await offers()]));
    await click('[data-testid="aiondx-fed-pair"]');
    const out = await waitFor(`window.__fedMock.calls.filter((c) => c.method === 'POST' && c.path === '/pair/offer').length === ${before + 1}`, 60, 100);
    const early = !(await q('[data-testid="aiondx-fed-pairing"]', `e.getAttribute('data-offer-id')`));
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); 0`);
    check('one closed before the core answered is cancelled when the answer comes', out && early && await waitFor(`(() => { const o = Object.values(window.__fedMock.pairs).filter((p) => p.role === 'offer'); return o.length === 4 && o[3].state === 'cancelled'; })()`, 40),
      JSON.stringify([out, early, await offers()]));
    await js(`window.__fedMock.delayMs = 30; 0`);

    // ---- permissions for another person: nothing on, least privilege ----
    await click('[data-testid="aiondx-fed-person"][data-person-id="palex"] [data-testid="aiondx-fed-open-grants"]');
    check('Permissions for Alex: every capability off', await waitFor(`(() => { const g = document.querySelectorAll('[data-testid="aiondx-fed-grants"] [data-testid="aiondx-fed-grant"]'); return g.length === 6 && [...g].every((x) => x.getAttribute('data-on') === '0'); })()`, 40));
    check('the six capabilities a person can give; the two of a shared member come with one', (await js(`[...document.querySelectorAll('[data-testid="aiondx-fed-grants"] [data-testid="aiondx-fed-grant"]')].map((g) => g.getAttribute('data-cap')).join(',') === 'msg.in,msg.out,handoff.in,handoff.out,view,steer'`)) === true);
    const capSel = (c, inner) => `[data-testid="aiondx-fed-grants"] [data-cap="${c}"] ${inner}`;
    await click(capSel('msg.in', '[data-testid="aiondx-fed-grant-toggle"]'));
    check('turning one on shows the teams, none picked, ask-first off for messages in', await waitFor(`(() => { const b = document.querySelector('[data-cap="msg.in"]'); return b.getAttribute('data-on') === '1' && b.querySelectorAll('input[data-team-id]').length === 3 && ![...b.querySelectorAll('input[data-team-id]')].some((x) => x.checked) && !b.querySelector('[data-testid="aiondx-fed-grant-askfirst"]').checked; })()`, 20));
    check('team names are text', (await js(`/<i>Research<\\/i>/.test(document.querySelector('[data-cap="msg.in"]').textContent) && !document.querySelector('[data-cap="msg.in"] i')`)) === true);
    check('an inbound grant from another person says it pauses for a team in bypass (H4, R3-3)', /Paused for any team with a member that doesn't ask you/.test((await text(capSel('msg.in', '[data-testid="aiondx-fed-grant-guarded"]'))) || ''));
    // R3-3: a team that runs without asking holds another person's mail; the editor says so and can switch it
    await js(`(() => { window.__fedMock.teamDetails.t1 = { id: 't1', name: 'Website', assistants: [{ slot_id: 's1', conversation_id: 'c-lead', backend: 'claude', role: 'lead', name: 'Lead' }] };
      window.__fedMock.conversations['c-lead'] = { id: 'c-lead', extra: { session_mode: 'default' }, liveMode: 'acceptEdits' }; return 0; })()`);
    await click(capSel('msg.in', 'input[data-team-id="t1"]'));
    check('ticking a team whose agent edits without asking warns that messages from Alex will wait', await waitFor(`(() => { const w = document.querySelector('[data-cap="msg.in"] [data-testid="aiondx-fed-grant-unasked"][data-team-id="t1"]'); return !!w && !w.hidden && /Website.*this team runs without asking, so messages from .*Alex will wait until you switch it to a mode that asks first/.test(w.textContent); })()`, 30),
      await text('[data-cap="msg.in"]'));
    await shot('07b-bypass');
    await click(capSel('msg.in', '[data-testid="aiondx-fed-grant-switch"]'));
    check('its button switches the team through the mode route, and the warning goes', await waitFor(`(() => { const w = document.querySelector('[data-cap="msg.in"] [data-testid="aiondx-fed-grant-unasked"][data-team-id="t1"]'); return !!w && w.hidden; })()`, 30)
      && JSON.stringify(await js(`window.__fedMock.modeSwitches`)) === JSON.stringify([{ teamId: 't1', mode: 'default' }]), JSON.stringify(await js(`window.__fedMock.modeSwitches`)));
    // the running agent's mode wins over the stored one; an agent with no ask-first mode gets no button
    const unaskedLine = `document.querySelector('[data-cap="msg.in"] [data-testid="aiondx-fed-grant-unasked"][data-team-id="t2"]')`;
    await js(`(() => { const M = window.__fedMock; M.teamDetails.t2 = { id: 't2', name: 'Docs', assistants: [{ slot_id: 's2', conversation_id: 'c-docs', backend: 'codex', role: 'lead', name: 'Lead' }] };
      M.conversations['c-docs'] = { id: 'c-docs', extra: { session_mode: 'default' } }; return 0; })()`);
    await click(capSel('msg.in', 'input[data-team-id="t2"]'));
    check('a team with a codex member is said to hold mail whatever its mode, with no switch', await waitFor(`(() => { const w = ${unaskedLine}; return !!w && !w.hidden && /codex members never count as asking first/.test(w.textContent) && !w.querySelector('button'); })()`, 30),
      await text('[data-cap="msg.in"]'));
    await click(capSel('msg.in', 'input[data-team-id="t2"]'));
    // the guard route, when the core has it, decides over the copied list (the stored mode here says the member asks)
    const line3 = `document.querySelector('[data-cap="msg.in"] [data-testid="aiondx-fed-grant-unasked"][data-team-id="t3"]')`;
    await js(`(() => { const M = window.__fedMock; M.teamDetails.t3 = { id: 't3', name: 'Research', assistants: [{ slot_id: 's3', conversation_id: 'c-res', backend: 'claude', role: 'lead', name: 'Lead' }] };
      M.conversations['c-res'] = { id: 'c-res', extra: { session_mode: 'default' } };
      M.guards.t3 = { guarded: false, mode: 'bypassPermissions', members: [{ slotId: 's3', mode: 'bypassPermissions', asks: false }] }; return 0; })()`);
    await click(capSel('msg.in', 'input[data-team-id="t3"]'));
    check('the guard route says this team runs without asking, and it is believed', await waitFor(`(() => { const w = ${line3}; return !!w && !w.hidden && /this team runs without asking/.test(w.textContent) && !!w.querySelector('button'); })()`, 30)
      && (await calls('^GET /teams/t3/guard$')).length === 1, await text('[data-cap="msg.in"]'));
    await click(capSel('msg.in', 'input[data-team-id="t3"]'));
    // R3-3's override for this one grant: off, the risk in words, and a second press to turn it on
    const wake = capSel('msg.in', '[data-testid="aiondx-fed-grant-wake"]');
    const sure = `document.querySelector('[data-cap="msg.in"] [data-testid="aiondx-fed-grant-wake-confirm"]')`;
    check('"wake a team that runs without asking" is unticked, with its risk said', (await q(wake, 'e.checked')) === false
      && /can make its agents act on this PC without your approval/.test(await text(capSel('msg.in', '[data-testid="aiondx-fed-grant-wake-risk"]'))) && (await js(`${sure}.hidden`)) === true);
    await click(wake);
    check('ticking it only asks first', (await q(wake, 'e.checked')) === false && (await js(`${sure}.hidden`)) === false);
    await click(capSel('msg.in', '[data-testid="aiondx-fed-grant-wake-no"]'));
    check('"Keep it off" leaves it off', (await q(wake, 'e.checked')) === false && (await js(`${sure}.hidden`)) === true);
    await click(wake);
    await click(capSel('msg.in', '[data-testid="aiondx-fed-grant-wake-yes"]'));
    check('"Turn it on" ticks it, and the "paused" hint goes', (await q(wake, 'e.checked')) === true && (await q(capSel('msg.in', '[data-testid="aiondx-fed-grant-guarded"]'), 'e.hidden')) === true);
    await click(capSel('msg.in', 'input[data-team-id="t2"]'));
    check('ticking another team turns it off and asks again', (await q(wake, 'e.checked')) === false && (await js(`${sure}.hidden`)) === false);
    await click(capSel('msg.in', '[data-testid="aiondx-fed-grant-wake-yes"]'));
    check('with it on, a team that runs without asking is said to be woken anyway', await waitFor(`(() => { const w = ${unaskedLine}; return !!w && !w.hidden && /you let messages from .*Alex wake it/.test(w.textContent); })()`, 30),
      await text('[data-cap="msg.in"]'));
    await click(capSel('msg.in', 'input[data-team-id="t2"]'));
    await click(capSel('msg.in', 'input[data-team-id="t1"]'));   // untick again
    await click('[data-testid="aiondx-fed-grants-save"]');
    check('saving with no team picked is refused before anything is sent', /pick at least one team/.test(await text('[data-testid="aiondx-fed-grants-error"]')) && (await calls('^PUT /grants$')).length === 0,
      await text('[data-testid="aiondx-fed-grants-error"]'));
    await click(capSel('msg.in', 'input[data-team-id="t1"]'));
    await click(capSel('msg.out', '[data-testid="aiondx-fed-grant-toggle"]'));
    check('the override is not offered for messages out', (await js(`!document.querySelector('[data-cap="msg.out"] [data-testid="aiondx-fed-grant-wake"]')`)) === true);
    check('messages out to another person ask first by default (FED-5)', (await q(capSel('msg.out', '[data-testid="aiondx-fed-grant-askfirst"]'), 'e.checked')) === true);
    await click(capSel('msg.out', 'input[data-team-id="t2"]'));
    await click(capSel('handoff.in', '[data-testid="aiondx-fed-grant-toggle"]'));
    check('handoffs ask first by default (FED-5)', (await q(capSel('handoff.in', '[data-testid="aiondx-fed-grant-askfirst"]'), 'e.checked')) === true);
    await click(capSel('handoff.in', '[data-testid="aiondx-fed-grant-toggle"]'));   // and off again
    await click(capSel('steer', '[data-testid="aiondx-fed-grant-toggle"]'));
    check('steering has the same override, off', (await q(capSel('steer', '[data-testid="aiondx-fed-grant-wake"]'), 'e.checked === false && /Let steering messages from .*Alex wake/.test(e.parentNode.textContent)')) === true);
    await click(capSel('steer', '[data-testid="aiondx-fed-grant-toggle"]'));
    await click(capSel('handoff.out', '[data-testid="aiondx-fed-grant-toggle"]'));
    check('on tasks out, the override is about the results that come back, and off', (await q(capSel('handoff.out', '[data-testid="aiondx-fed-grant-wake"]'), 'e.checked === false && /Let results of handoffs to .*Alex wake this full-auto team/.test(e.parentNode.textContent)')) === true);
    await click(capSel('handoff.out', '[data-testid="aiondx-fed-grant-toggle"]'));
    await shot('07-permissions');
    await click('[data-testid="aiondx-fed-grants-save"]');
    check('Save lists what it gives and sends nothing yet', await waitFor(`!!document.querySelector('[data-testid="aiondx-fed-widen-yes"]')`, 20) && (await calls('^PUT /grants$')).length === 0, await text('[data-testid="aiondx-fed-widen"]'));
    await click('[data-testid="aiondx-fed-widen-yes"]');
    check('confirmed, it sends exactly what was picked, with the revision it was read with', await waitFor(`!document.querySelector('[data-testid="aiondx-fed-grants"]')`, 20) && await (async () => {
      const c = (await calls('^PUT /grants$'))[0];
      const b = (c && c.body) || {};
      const want = JSON.stringify([{ capability: 'msg.in', scope: ['t1'], askFirst: false, wakeInBypass: true }, { capability: 'msg.out', scope: ['t2'], askFirst: true }]);
      if (b.peerPerson !== 'palex' || b.revision == null || b.confirmWiden !== true || JSON.stringify(b.grants) !== want) { console.log('      got ' + JSON.stringify(c && c.body)); return false; }
      return true;
    })());
    check('the person now shows 2 permissions', await waitFor(`/2 permissions/.test(document.querySelector('[data-testid="aiondx-fed-person"][data-person-id="palex"]').textContent)`, 30));
    // my own PCs: FED-4 shown as it is
    await click('[data-testid="aiondx-fed-person"] [data-testid="aiondx-fed-open-grants"]');
    check('my own PCs: messages both ways and view on every team there was, handoffs asking first', await waitFor(`(() => { const on = (c) => document.querySelector('[data-testid="aiondx-fed-grants"] [data-cap="' + c + '"]'); if (!on('msg.in')) return false;
      return ['msg.in', 'msg.out', 'view', 'handoff.in', 'handoff.out'].every((c) => on(c).getAttribute('data-on') === '1')
        && [...on('msg.in').querySelectorAll('input[data-team-id]')].map((x) => x.checked).join() === 'true,true,true' && on('handoff.in').querySelector('[data-testid="aiondx-fed-grant-askfirst"]').checked && !on('msg.out').querySelector('[data-testid="aiondx-fed-grant-askfirst"]').checked; })()`, 40));
    check('my own PCs get no override box', (await js(`document.querySelectorAll('[data-testid="aiondx-fed-grant-wake"]').length`)) === 0);
    check('my own PCs get no bypass warning', (await js(`document.querySelectorAll('[data-testid="aiondx-fed-grant-unasked"]').length`)) === 0);
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); delete window.__fedMock.teamDetails.t1; 0`);
    check('Escape closes it with nothing saved', await waitFor(`!document.querySelector('.aiondx-fed-dialog')`, 20) && (await calls('^PUT /grants$')).length === 1);

    // ---- limits ----
    await click('[data-testid="aiondx-fed-person"][data-person-id="palex"] [data-testid="aiondx-fed-open-limits"]');
    check('Limits show the FED-7 defaults', await waitFor(`(() => { const v = (k) => (document.querySelector('[data-testid="aiondx-fed-limit-' + k + '"]') || {}).value; return v('msgPerMin') === '20' && v('msgPerDay') === '300' && v('wakesPerHour') === '30' && v('bodyKiB') === '64' && v('openHandoffsPerService') === '2'; })()`, 40));
    await setValue('[data-testid="aiondx-fed-limit-msgPerMin"]', '10');
    await setValue('[data-testid="aiondx-fed-limit-bodyKiB"]', '65');
    await click('[data-testid="aiondx-fed-limits-save"]');
    check('a message size over 64 KiB is refused', /Largest message/.test(await text('[data-testid="aiondx-fed-limits-error"]')) && (await calls('^PUT /budgets/')).length === 0);
    await setValue('[data-testid="aiondx-fed-limit-bodyKiB"]', '32');
    await shot('08-limits');
    await click('[data-testid="aiondx-fed-limits-save"]');
    check('saved limits go to PUT budgets/{person}', await waitFor(`!document.querySelector('[data-testid="aiondx-fed-limits"]')`, 20)
      && JSON.stringify(((await calls('^PUT /budgets/palex$'))[0] || {}).body) === JSON.stringify({ limits: { msgPerMin: 10, msgPerDay: 300, wakesPerHour: 30, bodyKiB: 32, openHandoffsPerService: 2 } }),
      JSON.stringify(await calls('^PUT /budgets/')));

    // ---- ask-first ----
    await js(`window.__fedMock.delayMs = 30; 0`);
    await js(`(() => { window.__longBody = 'Here is the release plan <script>window.__xss2=1</script>\\n' + Array.from({ length: 400 }, (_, n) => 'Step ' + (n + 1) + ': check the build output and the changelog.').join('\\n') + '\\nEND-OF-BODY-MARKER';
      const peer = { personId: 'palex', personLabel: 'Alex', instanceId: 'ialex1', label: 'Alex laptop' };
      window.__fedMock.addAsk({ id: 'a1', kind: 'message', direction: 'out', peer, team: { id: 't1', name: 'Website' }, body: window.__longBody, bytes: window.__longBody.length });
      window.__fedMock.addAsk({ id: 'a2', kind: 'handoff', direction: 'in', peer, team: { id: 't2', name: 'Release' }, title: 'Build the installer', body: 'Please build 0.29 and send the hash.' });
      window.__fedMock.addAsk({ id: 'a3', kind: 'message', direction: 'out', peer, team: { id: 't2', name: 'Release' }, body: 'Done.' }); window.__aionDxFed.refresh(); return 0; })()`);
    await js(`new Promise((res) => { const iv = setInterval(() => { const b = document.querySelector('[data-ask-id="a1"] [data-testid="aiondx-fed-ask-once"]'); if (b) { clearInterval(iv); b.click(); res(true); } }, 20); setTimeout(() => { clearInterval(iv); res(false); }, 9000); })`);
    check('an Allow pressed as the row appears is not taken, and says why', (await q('[data-ask-id="a1"] [data-testid="aiondx-fed-ask-moved"]', 'e.hidden')) === false && (await calls('^POST /askfirst/')).length === 0);
    check('"Waiting for you" appears with three items and their count', await waitFor(`!document.querySelector('[data-testid="aiondx-fed-askfirst"]').hidden && document.querySelectorAll('[data-testid="aiondx-fed-ask"]').length === 3 && document.querySelector('.aiondx-fed-count').textContent === '3'`, 30));
    check('an outgoing message says which team and to whom; its text is text', (await js(`(() => { const a = document.querySelector('[data-ask-id="a1"]'); return /Send a message from your team Website to Alex \\(Alex laptop\\)/.test(a.textContent) && /<script>/.test(a.textContent) && !a.querySelector('script') && !window.__xss2; })()`)) === true,
      await text('[data-ask-id="a1"]'));
    check('the owner sees the whole outgoing text, scrollable, not cut', (await js(`(() => { const b = document.querySelector('[data-ask-id="a1"] [data-testid="aiondx-fed-ask-body"]'); return !!b && b.textContent === window.__longBody && /END-OF-BODY-MARKER$/.test(b.textContent) && b.scrollHeight > b.clientHeight + 100 && getComputedStyle(b).overflowY === 'auto'; })()`)) === true,
      await js(`(() => { const b = document.querySelector('[data-ask-id="a1"] [data-testid="aiondx-fed-ask-body"]'); return b ? [b.textContent.length, window.__longBody.length, b.scrollHeight, b.clientHeight].join(' ') : 'no body box'; })()`));
    check('an incoming task shows its title', /Give your team Release a task from Alex \(Alex laptop\).*Title, written on the other PC: “Build the installer”/.test(await text('[data-ask-id="a2"]')), await text('[data-ask-id="a2"]'));
    await shot('09-askfirst', '[data-testid="aiondx-fed-askfirst"]');
    await sleep(900);
    await click('[data-ask-id="a1"] [data-testid="aiondx-fed-ask-once"]');
    await waitFor(`!document.querySelector('[data-ask-id="a1"]')`, 20);
    await click('[data-ask-id="a2"] [data-testid="aiondx-fed-ask-decline"]');
    await waitFor(`!document.querySelector('[data-ask-id="a2"]')`, 20);
    await sleep(900);
    await click('[data-ask-id="a3"] [data-testid="aiondx-fed-ask-always"]');
    check('Allow once, Decline and Always allow each answer their item', await waitFor(`document.querySelector('[data-testid="aiondx-fed-askfirst"]').hidden`, 20)
      && JSON.stringify((await calls('^POST /askfirst/')).slice(0, 3).map((c) => [c.path, c.body.decision])) === JSON.stringify([['/askfirst/a1', 'once'], ['/askfirst/a2', 'decline'], ['/askfirst/a3', 'always']]),
      JSON.stringify(await calls('^POST /askfirst/')));
    check('"Always allow" turned ask-first off for that permission', (await js(`window.__fedMock.grants.filter((g) => g.peerPerson === 'palex' && g.capability === 'msg.out')[0].askFirst`)) === false);
    // the caps: 64 KiB for a message, 256 KiB for a handoff result, counted in UTF-8 bytes
    await js(`(() => { const peer = { personId: 'palex', personLabel: 'Alex', instanceId: 'ialex1', label: 'Alex laptop' };
      window.__resBody = 'R'.repeat(200 * 1024) + 'RESULT-END'; window.__bigMsg = '\u00e9'.repeat(40 * 1024);
      window.__fedMock.addAsk({ id: 'a4', kind: 'handoff.result', peer, team: { id: 't2', name: 'Release' }, title: 'Build the installer', body: window.__resBody });
      window.__fedMock.addAsk({ id: 'a5', kind: 'message', direction: 'out', peer, team: { id: 't1', name: 'Website' }, body: window.__bigMsg }); return 0; })()`);
    check('a 200 KiB result is shown whole (its cap is 256 KiB)', await waitFor(`(() => { const b = document.querySelector('[data-ask-id="a4"] [data-testid="aiondx-fed-ask-body"]'); return !!b && b.textContent === window.__resBody && !document.querySelector('[data-ask-id="a4"] [data-testid="aiondx-fed-ask-over"]') && /Send this result from your team Release to/.test(document.querySelector('[data-ask-id="a4"]').textContent); })()`, 30));
    check('an 80 KiB (UTF-8) message shows its first 64 KiB and says so', (await js(`(() => { const b = document.querySelector('[data-ask-id="a5"] [data-testid="aiondx-fed-ask-body"]'); const w = document.querySelector('[data-ask-id="a5"] [data-testid="aiondx-fed-ask-over"]'); return !!b && b.textContent.length === 32 * 1024 && !!w && /Longer than 64 KiB/.test(w.textContent) && document.querySelector('[data-ask-id="a5"] [data-testid="aiondx-fed-ask-once"]').disabled && document.querySelector('[data-ask-id="a5"] [data-testid="aiondx-fed-ask-always"]').disabled && !document.querySelector('[data-ask-id="a5"] [data-testid="aiondx-fed-ask-decline"]').disabled; })()`)) === true);
    await js(`window.__fedMock.addAsk({ id: 'a7', kind: 'message', direction: 'out', peer: { personId: 'palex', personLabel: 'Alex', instanceId: 'ialex1', label: 'Alex laptop' }, team: { id: 't2', name: 'Release' }, title: 'T\u2066x', body: 'run pay\u202Eexe.txt\u200B now \ud83d\udc69\u200d\ud83d\udcbb' }); 0`);
    check('hidden and reordering characters show as marks where they sit, are counted, and an emoji is left whole', await waitFor(`(() => { const a = document.querySelector('[data-ask-id="a7"]'); if (!a) return false; const b = a.querySelector('[data-testid="aiondx-fed-ask-body"]'); const w = a.querySelector('[data-testid="aiondx-fed-ask-hidden"]');
      return b.textContent === 'run pay[U+202E]exe.txt[U+200B] now \ud83d\udc69\u200d\ud83d\udcbb' && /T\\[U\\+2066\\]x/.test(a.querySelector('[data-testid="aiondx-fed-ask-title"]').textContent) && !w.hidden && /^3 hidden/.test(w.textContent) && !/[\u202e\u2066\u200b]/.test(a.textContent); })()`, 30), await text('[data-ask-id="a7"]'));
    await shot('09b-hidden', '[data-ask-id="a7"]');
    await click('[data-ask-id="a7"] [data-testid="aiondx-fed-ask-decline"]');
    await waitFor(`!document.querySelector('[data-ask-id="a7"]')`, 20);
    await js(`window.__fedMock.addAsk({ id: 'a6', kind: 'handoff', operation: 'handoff.sideways', peer: { personId: 'palex', personLabel: 'Alex', instanceId: 'ialex1', label: 'Alex laptop' }, team: { id: 't2', name: 'Release' }, title: 'Tidy up', body: 'x' }); 0`);
    check('an operation this page does not know can only be declined', await waitFor(`(() => { const a = document.querySelector('[data-ask-id="a6"]'); return !!a && /only decline it/.test(a.textContent) && [...a.querySelectorAll('button[data-decision]')].map((b) => b.getAttribute('data-decision')).join() === 'decline'; })()`, 30),
      await text('[data-ask-id="a6"]'));
    await click('[data-ask-id="a6"] [data-testid="aiondx-fed-ask-decline"]');
    await waitFor(`!document.querySelector('[data-ask-id="a6"]')`, 20);
    await click('[data-ask-id="a4"] [data-testid="aiondx-fed-ask-decline"]');
    await waitFor(`!document.querySelector('[data-ask-id="a4"]')`, 20);
    await click('[data-ask-id="a5"] [data-testid="aiondx-fed-ask-decline"]');
    await waitFor(`document.querySelector('[data-testid="aiondx-fed-askfirst"]').hidden`, 20);

    // ---- People: the one view ----
    await js(`window.__fedMock.snapshots['ialex1'] = [{ name: 'Website', lastActivity: Date.now() - 120000, path: 'C:\\\\secret\\\\path', usage: { tokens: 987654 },
      members: [{ name: 'Lead', state: 'working', backend: 'Claude Code', model: 'secret-model-x', account: 'someone@example.invalid' }, { name: '<b>Writer</b>', state: 'idle', backend: 'Codex' }],
      tasks: [{ subject: 'Ship the landing page', state: 'in_progress', owner: 'Writer', body: 'SECRET BODY TEXT' }, { subject: 'Fix the footer', state: 'completed', owner: 'Lead' }] }];
      window.__aionDxFed.refresh(); 0`);
    await click('[data-settings-id="aiondx-people"]');
    check('People lists my PCs first, then Alex with the shared team', await waitFor(`(() => { const p = document.querySelectorAll('[data-testid="aiondx-people-person"]'); return p.length === 2 && /^You/.test(p[0].textContent) && /Laptop/.test(p[0].textContent) && /it shares no teams with this PC/.test(p[0].textContent) && !!p[1].querySelector('[data-testid="aiondx-people-team"]'); })()`, 40),
      await text('[data-testid="aiondx-people-list"]'));
    check("another person's snapshot: two members with state and agent, and task counts only (R3-6)", (await js(`(() => { const t = document.querySelector('[data-testid="aiondx-people-team"]'); const c = t.querySelector('[data-testid="aiondx-people-taskcounts"]'); return t.querySelectorAll('[data-testid="aiondx-people-member"]').length === 2 && /Lead\\s*Working\\s*Claude Code/.test(t.textContent) && !t.querySelector('[data-testid="aiondx-people-task"]') && !!c && /To do: 0/.test(c.textContent) && /In progress: 1/.test(c.textContent) && /Done: 1/.test(c.textContent) && !/Ship the landing page|Fix the footer/.test(t.textContent); })()`)) === true,
      await text('[data-testid="aiondx-people-team"]'));
    check('nothing beyond the snapshot is shown: no body, path, usage, model or account', (await js(`(() => { const t = document.getElementById('aiondx-people').textContent; return !/SECRET BODY|secret|987654|secret-model|example\\.invalid/.test(t); })()`)) === true);
    check("a member's name is text", (await js(`/<b>Writer<\\/b>/.test(document.querySelector('[data-testid="aiondx-people-team"]').textContent) && !document.querySelector('[data-testid="aiondx-people-team"] b')`)) === true);
    check('the sidebar marks People as the open page', await waitFor(`!!document.querySelector('.settings-sider.aiondx-on-people') && !document.querySelector('.settings-sider.aiondx-on-fed')`, 20));
    await shot('10-people', '#aiondx-people');
    const t0 = await js('Date.now()');
    await sleep(22000);
    const reads = await js(`window.__fedMock.calls.filter((c) => c.path === '/people' && c.at > ${t0}).map((c) => c.at)`);
    check('People is read at most once every 10 seconds (FED-7)', reads.length >= 2 && reads.every((t, n) => !n || t - reads[n - 1] >= 9500), JSON.stringify(reads.map((t) => t - t0)));

    // ---- presence ----
    await js(`window.__fedMock.peers.filter((p) => p.instanceId === 'ialex1')[0].presence = 'asleep'; window.__fedMock.peers.filter((p) => p.instanceId === 'ialex1')[0].lastSeen = Date.now() - 600000; 0`);
    check('a peer that went to sleep shows "Asleep" and when it was last seen', await waitFor(`(() => { const r = document.querySelector('[data-testid="aiondx-fed-peer"][data-instance-id="ialex1"]'); return r && !!r.querySelector('[data-presence="asleep"]') && /Asleep · last seen 10 min ago/.test(r.textContent); })()`, 40),
      await text('[data-testid="aiondx-fed-peer"][data-instance-id="ialex1"]'));

    // my own PC's snapshot keeps the task subjects
    await js(`window.__fedMock.snapshots['ilap1'] = [{ id: 'rt9', name: 'Home', lastActivity: Date.now(), members: [{ name: 'Lead', state: 'idle', backend: 'Claude Code' }], tasks: [{ subject: 'Sort the photos', state: 'pending', owner: 'Lead', body: 'OWN SECRET BODY' }] }]; window.__aionDxFed.refresh(); 0`);
    check('my own PC\'s snapshot shows task subjects, and no bodies', await waitFor(`/Sort the photos\\s*To do\\s*Lead/.test(document.getElementById('aiondx-people').textContent)`, 30)
      && (await js(`!/OWN SECRET/.test(document.getElementById('aiondx-people').textContent)`)) === true);

    // ---- steer (addendum 1 §6), human-only, from People ----
    await js(`window.__fedMock.snapshots['ialex1'][0].id = 'rt1'; window.__aionDxFed.refresh(); 0`);
    await waitFor(`!!document.querySelector('[data-testid="aiondx-people-person"][data-person-id="palex"] [data-testid="aiondx-people-team-steer"]')`, 30);
    await click('[data-testid="aiondx-people-instance"][data-instance-id="ialex1"] [data-testid="aiondx-people-steer"]');
    check('Steer opens a dialog that says it arrives as stated by your PC', await waitFor(`!!document.querySelector('[data-testid="aiondx-fed-steer-dialog"]') && /stated by your PC, not as you/.test(document.querySelector('[data-testid="aiondx-fed-steer-dialog"]').textContent)`, 20));
    await setValue('[data-testid="aiondx-fed-steer-text"]', 'x'.repeat(64 * 1024 + 1));
    await click('[data-testid="aiondx-fed-steer-send"]');
    check('over 64 KiB is refused before anything is sent', /At most 64 KiB/.test(await text('[data-testid="aiondx-fed-steer-error"]')) && (await calls('^POST /steer$')).length === 0);
    await setValue('[data-testid="aiondx-fed-steer-text"]', 'Please ship the footer fix first.');
    await click('[data-testid="aiondx-fed-steer-send"]');
    check('Send posts {peer, text} to steer', await waitFor(`!document.querySelector('.aiondx-fed-dialog')`, 20) && JSON.stringify(((await calls('^POST /steer$'))[0] || {}).body) === JSON.stringify({ peer: { personId: 'palex', instanceId: 'ialex1' }, text: 'Please ship the footer fix first.' }),
      JSON.stringify(await calls('^POST /steer$')));
    await click('[data-testid="aiondx-people-person"][data-person-id="palex"] [data-testid="aiondx-people-team-steer"]');
    await waitFor(`!!document.querySelector('[data-testid="aiondx-fed-steer-dialog"]')`, 20);
    await setValue('[data-testid="aiondx-fed-steer-text"]', 'Pause the release.');
    await shot('14-steer');
    await click('[data-testid="aiondx-fed-steer-send"]');
    check("a team's Steer adds its teamId", await waitFor(`!document.querySelector('.aiondx-fed-dialog')`, 20) && JSON.stringify(((await calls('^POST /steer$'))[1] || {}).body) === JSON.stringify({ peer: { personId: 'palex', instanceId: 'ialex1' }, text: 'Pause the release.', teamId: 'rt1' }),
      JSON.stringify(await calls('^POST /steer$')));

    // ---- the outbox (addendum 1 §4) ----
    await click('[data-settings-id="aiondx-fed"]');
    await js(`window.__fedMock.addOutbox({ msgId: 'mfail', kind: 'message', peer: { instanceId: 'ialex1', label: 'Alex laptop' }, teamId: 't1', state: 'failed' }); window.__aionDxFed.refresh(); 0`);
    check('"Waiting to send" lists the two steering messages and a failed message', await waitFor(`!document.querySelector('[data-testid="aiondx-fed-outbox"]').hidden && document.querySelectorAll('[data-testid="aiondx-fed-outbox-row"]').length === 3`, 30),
      await text('[data-testid="aiondx-fed-outbox"]'));
    check('each says what, from which team, to which PC, and its state', /Message from Website to Alex laptop\s*Failed/.test(await text('[data-msg-id="mfail"]')) && !(await q('[data-msg-id="mfail"] [data-testid="aiondx-fed-outbox-cancel"]')),
      await text('[data-msg-id="mfail"]'));
    await shot('15-outbox', '[data-testid="aiondx-fed-outbox"]');
    const steerId = await js(`window.__fedMock.outbox.filter((o) => o.kind === 'steer')[0].msgId`);
    await click(`[data-msg-id="${steerId}"] [data-testid="aiondx-fed-outbox-cancel"]`);
    check('Cancel on a waiting one posts outbox/{id}/cancel and it goes', await waitFor(`!document.querySelector('[data-msg-id="${steerId}"]')`, 30) && (await calls('^POST /outbox/' + steerId + '/cancel$')).length === 1);

    // ---- service teams (addendum 1 §5) ----
    check('Service teams: none yet', await waitFor(`!document.querySelector('[data-testid="aiondx-fed-service-hint"]').closest('.aiondx-fed-row').hidden && /None yet/.test(document.querySelector('[data-testid="aiondx-fed-service-hint"]').textContent)`, 30));
    await click('[data-testid="aiondx-fed-service-teams"]');
    await waitFor(`!!document.querySelector('[data-testid="aiondx-fed-service-dialog"] input[data-team-id="t3"]')`, 20);
    await click('[data-testid="aiondx-fed-service-dialog"] input[data-team-id="t1"]');
    await click('[data-testid="aiondx-fed-service-dialog"] input[data-team-id="t3"]');
    await click('[data-testid="aiondx-fed-service-save"]');
    await waitFor(`!!document.querySelector('[data-testid="aiondx-fed-widen-yes"]')`, 20);
    check('adding service teams asks once more', (await calls('^PUT /service-teams$')).length === 0, await text('[data-testid="aiondx-fed-service-dialog"]'));
    await click('[data-testid="aiondx-fed-widen-yes"]');
    check('saved as PUT service-teams {teamIds}, and the names show as text', await waitFor(`/Website, <i>Research<\\/i>\\./.test(document.querySelector('[data-testid="aiondx-fed-service-hint"]').textContent)`, 30)
      && JSON.stringify(((await calls('^PUT /service-teams$'))[0] || {}).body) === JSON.stringify({ teamIds: ['t1', 't3'] }), await text('[data-testid="aiondx-fed-service-hint"]'));

    // ---- seat requests, the host's side (addendum 1 §7, draft) ----
    await js(`window.__fedMock.assistants = [{ id: 'asst-claude', name: 'Claude Code', enabled: true, agent: { acp_backend: 'claude' } }, { id: 'asst-codex', name: 'Codex <i>x</i>', enabled: true, agent: { acp_backend: 'codex' } }, { id: 'asst-off', name: 'Turned off', enabled: false, agent: { acp_backend: 'gemini' } }, { id: 'asst-solo', name: 'Solo only', enabled: true, team_selectable: false, agent: { acp_backend: 'claude' } }]; 0`);
    await js(`window.__fedMock.addSeatRequest({ seatRequestId: 'seat1', peer: { instanceId: 'ialex1', label: 'Alex laptop' }, teamName: 'Docs', memberName: 'Editor <img src=x onerror="window.__xss3=1">', wanted: { backend: 'claude', model: 'opus' } });
      window.__fedMock.addSeatRequest({ seatRequestId: 'seat2', peer: 'ialex1', teamName: 'Docs', memberName: 'Checker' }); window.__aionDxFed.refresh(); 0`);
    check('"Asking to run a member here" lists both, names as text', await waitFor(`document.querySelectorAll('[data-testid="aiondx-fed-seat"]').length === 2`, 30)
      && (await js(`/Editor <img/.test(document.querySelector('[data-seat-id="seat1"]').textContent) && !document.querySelector('[data-seat-id="seat1"] img') && !window.__xss3 && /Checker of the team "Docs", from .*Alex" · "AlexCP/.test(document.querySelector('[data-seat-id="seat2"]').textContent) && !document.querySelector('[data-seat-id="seat2"] img')`)) === true,
      await text('[data-testid="aiondx-fed-seats"]'));
    await click('[data-seat-id="seat1"] [data-testid="aiondx-fed-seat-accept"]');
    check('Accept offers the enabled assistants, the one on the backend they asked for picked, their model filled', await waitFor(`(() => { const d = document.querySelector('[data-testid="aiondx-fed-seat-dialog"]'); const sel = d && d.querySelector('[data-testid="aiondx-fed-seat-assistant"]'); if (!sel) return false;
      return [...sel.options].map((o) => o.value).join(',') === ',asst-claude,asst-codex' && sel.value === 'asst-claude' && /Codex <i>x<\\/i>/.test(sel.textContent) && !sel.querySelector('i') && d.querySelector('[data-testid="aiondx-fed-seat-model"]').value === 'opus' && d.querySelector('[data-testid="aiondx-fed-seat-folder"]').value === '' && !d.querySelector('[data-testid="aiondx-fed-seat-backend"]'); })()`, 30));
    const mode = '[data-testid="aiondx-fed-seat-dialog"] [data-testid="aiondx-fed-seat-mode"]';
    const pick = (sel, v) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('change', { bubbles: true })); return 0; })()`);
    const riskText = () => js(`(() => { const e = document.querySelector('[data-testid="aiondx-fed-seat-mode-warn"]'); return e && !e.hidden ? e.textContent : ''; })()`);
    const sureShown = () => js(`(() => { const e = document.querySelector('[data-testid="aiondx-fed-seat-sure"]'); return !!e && !e.hidden; })()`);
    const assistantSel = '[data-testid="aiondx-fed-seat-dialog"] [data-testid="aiondx-fed-seat-assistant"]';
    check("another person's member starts in a mode that asks, with no warning", (await q(mode, 'e.value')) === 'default' && (await riskText()) === '');
    await pick(mode, 'bypassPermissions');
    check('picking full access warns', /In this mode the agent acts without asking.*Alex" can make it act on this PC without your approval/.test(await riskText()), await riskText());
    await setValue('[data-testid="aiondx-fed-seat-folder"]', 'D:\\shared\\docs-team');
    await click('[data-testid="aiondx-fed-seat-confirm"]');
    check('and Accept asks once more before anything is sent', (await sureShown()) && (await calls('^POST /seat-requests/')).length === 0);
    await click('[data-testid="aiondx-fed-seat-sure-no"]');
    await pick(assistantSel, 'asst-codex');
    check('an agent with no asking mode is said to always run without asking', /This agent always runs without asking/.test(await riskText()) && (await q(mode, 'e.value')) === 'agent-full-access', await riskText());
    await pick(assistantSel, 'asst-claude');
    await setValue('[data-testid="aiondx-fed-seat-folder"]', '');
    await click('[data-testid="aiondx-fed-seat-confirm"]');
    check('no folder: refused before anything is sent', /Pick an assistant and a folder/.test(await text('[data-testid="aiondx-fed-seat-error"]')) && (await calls('^POST /seat-requests/')).length === 0);
    await setValue('[data-testid="aiondx-fed-seat-folder"]', 'D:\\shared\\docs-team');
    await shot('16-seat', '[data-testid="aiondx-fed-seat-dialog"]');
    await click('[data-testid="aiondx-fed-seat-confirm"]');
    await waitFor(`!document.querySelector('[data-seat-id="seat1"]')`, 30);
    const acc1 = (await calls('^POST /seat-requests/seat1/accept$'))[0] || {};
    check('Accept posts the revision, whose PC it is, assistant, folder, model and mode', await waitFor(`!document.querySelector('[data-seat-id="seat1"]')`, 30)
      && (() => { const b = acc1.body || {}; return b.revision != null && b.peer.personId === 'palex' && b.peer.instanceId === 'ialex1' && b.assistantId === 'asst-claude' && b.folder === 'D:\\shared\\docs-team' && b.model === 'opus' && b.mode === 'default' && !('confirmUnguarded' in b); })(), JSON.stringify(await calls('^POST /seat-requests/')));
    await click('[data-seat-id="seat2"] [data-testid="aiondx-fed-seat-decline"]');
    check('Decline posts decline and the section goes', await waitFor(`document.querySelector('[data-testid="aiondx-fed-seats"]').hidden`, 30) && (await calls('^POST /seat-requests/seat2/decline$')).length === 1);
    // confirmed, an agent that runs without asking is accepted; my own PC's request gets no warning at all
    await js(`window.__fedMock.addSeatRequest({ seatRequestId: 'seat3', peer: 'ialex1', teamName: 'Docs', memberName: 'Third' }); window.__aionDxFed.refresh(); 0`);
    await waitFor(`!!document.querySelector('[data-seat-id="seat3"]')`, 30);
    await click('[data-seat-id="seat3"] [data-testid="aiondx-fed-seat-accept"]');
    await waitFor(`!!document.querySelector('[data-testid="aiondx-fed-seat-assistant"]')`, 30);
    await pick(assistantSel, 'asst-codex');
    await setValue('[data-testid="aiondx-fed-seat-folder"]', 'D:\\shared\\third');
    await click('[data-testid="aiondx-fed-seat-confirm"]');
    await click('[data-testid="aiondx-fed-seat-sure-yes"]');
    check('"Accept anyway" sends the mode that was warned about', await waitFor(`window.__fedMock.seats.some((x) => x.seatRequestId === 'seat3' && x.mode === 'agent-full-access')`, 30));
    await js(`window.__fedMock.addSeatRequest({ seatRequestId: 'seat4', peer: 'ilap1', teamName: 'Home', memberName: 'Mine' }); window.__aionDxFed.refresh(); 0`);
    await waitFor(`!!document.querySelector('[data-seat-id="seat4"]')`, 30);
    await click('[data-seat-id="seat4"] [data-testid="aiondx-fed-seat-accept"]');
    await waitFor(`!!document.querySelector('[data-testid="aiondx-fed-seat-assistant"]')`, 30);
    await pick(assistantSel, 'asst-claude');
    const own = (await q(mode, 'e.value')) === 'bypassPermissions' && (await riskText()) === '';
    await setValue('[data-testid="aiondx-fed-seat-folder"]', 'D:\\shared\\mine');
    await click('[data-testid="aiondx-fed-seat-confirm"]');
    check('my own PC: the usual default, no warning, one press', own && await waitFor(`window.__fedMock.seats.some((x) => x.seatRequestId === 'seat4' && x.mode === 'bypassPermissions')`, 30));

    // ---- a new PC of a known person arrives pending (R3-1) ----
    await js(`window.__fedMock.newDevice('palex', { instanceId: 'ialex2', label: 'Alex <b>new</b> PC\u202Eevil' }); 0`);
    check('it shows as waiting for you, with a count, and its name is text', await waitFor(`(() => { const r = document.querySelector('[data-testid="aiondx-fed-peer"][data-instance-id="ialex2"]'); const c = document.querySelector('[data-testid="aiondx-fed-pending-count"]'); return !!r && r.getAttribute('data-status') === 'pending' && /New PC, waiting for you/.test(r.textContent) && /It gets nothing until you activate it/.test(r.textContent) && !r.querySelector('b') && !/\u202E/.test(r.textContent) && !c.hidden && c.textContent === '1'; })()`, 30),
      await text('[data-testid="aiondx-fed-peer"][data-instance-id="ialex2"]'));
    await shot('17-pending', '[data-testid="aiondx-fed-peers"]');
    await click('[data-testid="aiondx-fed-peer"][data-instance-id="ialex2"] [data-testid="aiondx-fed-activate"]');
    check('Activate asks first, listing what the new PC inherits', await waitFor(`(() => { const b = document.querySelector('[data-testid="aiondx-fed-activate-confirm"]'); return !!b && !b.disabled && /Message my teams: Website/.test(document.querySelector('[data-testid="aiondx-fed-activate-grants"]').textContent); })()`, 30)
      && (await calls('^POST /instances/')).length === 0, await text('[data-testid="aiondx-fed-activate-dialog"]'));
    await click('[data-testid="aiondx-fed-activate-confirm"]');
    check('Activate posts instances/{id}/activate and it becomes active', await waitFor(`(() => { const r = document.querySelector('[data-testid="aiondx-fed-peer"][data-instance-id="ialex2"]'); return !!r && r.getAttribute('data-status') === 'active' && !r.querySelector('[data-testid="aiondx-fed-activate"]') && document.querySelector('[data-testid="aiondx-fed-pending-count"]').hidden; })()`, 30)
      && (await calls('^POST /instances/ialex2/activate\\?personId=palex$')).length === 1);
    await js(`window.__fedMock.setPeer('ialex2', { status: 'suspended' }); 0`);
    check('a suspended PC says so', await waitFor(`/Suspended/.test((document.querySelector('[data-testid="aiondx-fed-peer"][data-instance-id="ialex2"] [data-testid="aiondx-fed-peer-status"]') || {}).textContent || '')`, 30));

    // ---- a person-wide block (H1b) ----
    check('Block is offered for another person only, never for my own PCs', (await q('[data-person-id="palex"] [data-testid="aiondx-fed-block"]')) === true
      && (await js(`[...document.querySelectorAll('[data-testid="aiondx-fed-person"]')].filter((p) => /^You/.test(p.textContent)).every((p) => !p.querySelector('[data-testid="aiondx-fed-block"]'))`)) === true);
    await click('[data-person-id="palex"] [data-testid="aiondx-fed-block"]');
    check('Block asks first, saying what stops', await waitFor(`/anything new from any of their PCs is refused/.test((document.querySelector('[data-testid="aiondx-fed-block-dialog"]') || {}).textContent || '')`, 20));
    await click('[data-testid="aiondx-fed-block-confirm"]');
    check('then posts persons/{id}/block; the person shows Blocked with Unblock', await waitFor(`!!document.querySelector('[data-person-id="palex"] [data-testid="aiondx-fed-blocked-tag"]') && !!document.querySelector('[data-person-id="palex"] [data-testid="aiondx-fed-unblock"]')`, 30)
      && (await calls('^POST /persons/palex/block$')).length === 1);
    await shot('18-blocked', '[data-testid="aiondx-fed-peers"]');
    check('a blocked person gets no Steer in People', await waitFor(`!document.querySelector('[data-testid="aiondx-people-instance"][data-instance-id="ialex1"] [data-testid="aiondx-people-steer"]')`, 30));
    await click('[data-person-id="palex"] [data-testid="aiondx-fed-unblock"]');
    check('Unblock lists what comes back first', await waitFor(`(() => { const b = document.querySelector('[data-testid="aiondx-fed-unblock-confirm"]'); return !!b && !b.disabled; })()`, 30) && (await calls('^POST /persons/palex/unblock$')).length === 0, await text('[data-testid="aiondx-fed-unblock-dialog"]'));
    await click('[data-testid="aiondx-fed-unblock-confirm"]');
    check('Unblock posts unblock and the tag goes', await waitFor(`!document.querySelector('[data-person-id="palex"] [data-testid="aiondx-fed-blocked-tag"]')`, 30) && (await calls('^POST /persons/palex/unblock$')).length === 1);
    await js(`window.__fedMock.peers = window.__fedMock.peers.filter((p) => p.instanceId !== 'ialex2'); 0`);

    // ---- recovery code and key rotation (the person-key holder) ----
    await click('[data-settings-id="aiondx-fed"]');
    await js(`document.querySelector('#aiondx-fed .aiondx-fed-adv').open = true; 0`);
    await click('[data-testid="aiondx-fed-recovery"]');
    check('the recovery dialog warns first: "These words ARE your key", nothing fetched yet', await waitFor(`/These words ARE your key.*Anyone who sees these words can act as you/.test((document.querySelector('[data-testid="aiondx-fed-recovery-warning"]') || {}).textContent || '')`, 20)
      && (await calls('^POST /recovery/export$')).length === 0);
    await click('[data-testid="aiondx-fed-recovery-show"]');
    check('the recovery code is 24 words, fetched only on "Show the words"', await waitFor(`(document.querySelector('[data-testid="aiondx-fed-recovery-words"]') || { children: [] }).children.length === 24`, 30) && (await calls('^POST /recovery/export$')).length === 1);
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); document.querySelector('.aiondx-fed-overlay').dispatchEvent(new MouseEvent('click', { bubbles: true })); 0`);
    await sleep(300);
    check('while they show, Escape and a click outside do not close it; Done waits for "I wrote them down"', !!(await q('[data-testid="aiondx-fed-recovery-words"]')) && (await q('[data-testid="aiondx-fed-recovery-done"]', 'e.disabled')) === true);
    await shot('11-recovery');
    await click('[data-testid="aiondx-fed-recovery-written"]');
    await click('[data-testid="aiondx-fed-recovery-done"]');
    check('Done removes the words from the page', await waitFor(`!document.querySelector('.aiondx-fed-dialog') && !document.querySelector('[data-testid="aiondx-fed-recovery-words"]')`, 20));
    await click('[data-testid="aiondx-fed-rotate"]');
    await click('[data-testid="aiondx-fed-rotate-confirm"]');
    check('"Replace this PC\'s key" asks, then rotates', await waitFor(`!document.querySelector('.aiondx-fed-dialog') && window.__fedMock.keySerial === 2`, 20));
    await js(`window.__fedMock.status.instance.rotationUnreached = 2; window.__aionDxFed.refresh(); 0`);
    check('while a key change has not reached every PC, replacing is off and says why', await waitFor(`document.querySelector('[data-testid="aiondx-fed-rotate"]').disabled && /2 paired PCs haven't had the last key change/.test(document.querySelector('[data-testid="aiondx-fed-rotate-hint"]').textContent)`, 20));
    await js(`window.__fedMock.status.instance.rotationUnreached = 0; 0`);
    await js(`document.querySelector('#aiondx-fed .aiondx-fed-adv').open = false; 0`);

    // ---- unpair and revoke ----
    await click('[data-testid="aiondx-fed-peer"][data-instance-id="ialex1"] [data-testid="aiondx-fed-unpair"]');
    check('Unpair asks first', await waitFor(`!!document.querySelector('[data-testid="aiondx-fed-unpair-dialog"]')`, 20));
    await click('[data-testid="aiondx-fed-unpair-confirm"]');
    check('and then Alex is gone, with their permissions', await waitFor(`!document.querySelector('[data-person-id="palex"][data-testid="aiondx-fed-person"]')`, 30)
      && (await js(`window.__fedMock.grants.filter((g) => g.peerPerson === 'palex').length`)) === 0 && (await calls('^DELETE /peers/ialex1\\?personId=palex$')).length === 1);
    check('Revoke is offered for my own PC only (this PC holds the person key)', (await q('[data-testid="aiondx-fed-peer"][data-instance-id="ilap1"] [data-testid="aiondx-fed-revoke"]')) === true);
    await click('[data-testid="aiondx-fed-peer"][data-instance-id="ilap1"] [data-testid="aiondx-fed-revoke"]');
    check('Revoke waits for a reason', await waitFor(`!!document.querySelector('[data-testid="aiondx-fed-revoke-confirm"]')`, 20) && (await q('[data-testid="aiondx-fed-revoke-confirm"]', 'e.disabled')) === true);
    const lapName = await js(`window.__fedMock.peers.find((p) => p.instanceId === 'ilap1').label`);
    await click('[data-testid="aiondx-fed-reason-lost"]');
    await shot('12-revoke');
    await click('[data-testid="aiondx-fed-revoke-confirm"]');
    check('revoking the lost laptop sends {reason: "lost"}; it stays listed as revoked, without Revoke', await waitFor(`(() => { const r = document.querySelector('[data-testid="aiondx-fed-peer"][data-instance-id="ilap1"]'); return !!r && r.getAttribute('data-status') === 'revoked' && r.textContent.includes(${JSON.stringify(lapName)}) && /Revoked by its owner/.test(r.textContent) && !r.querySelector('[data-testid="aiondx-fed-revoke"]'); })()`, 30)
      && JSON.stringify(((await calls('^POST /instances/ilap1/revoke\\?personId=' + myId + '$'))[0] || {}).body) === '{"reason":"lost"}');
    await js(`window.__fedMock.addPeer({ instanceId: 'iold', label: 'Old PC', samePerson: true }); window.__fedMock.status.instance.isPersonKeyHolder = false; 0`);
    check('on a PC without the person key: no Revoke and no recovery code', await waitFor(`!!document.querySelector('[data-testid="aiondx-fed-peer"][data-instance-id="iold"]') && !document.querySelector('[data-testid="aiondx-fed-revoke"]') && document.querySelector('[data-testid="aiondx-fed-recovery"]').closest('.aiondx-fed-row').hidden && /on another of your PCs/.test(document.querySelector('[data-testid="aiondx-fed-status"]').textContent)`, 30));

    // ---- restore from recovery words, and a rename still on its way ----
    await js(`window.__fedMock.status.instance.labelPending = true; window.__aionDxFed.refresh(); 0`);
    check('a rename waiting for the key holder says it is updating', await waitFor(`/updating on your other PCs/.test((document.querySelector('[data-testid="aiondx-fed-label-pending"]') || {}).textContent || '')`, 20));
    await js(`delete window.__fedMock.status.instance.labelPending; window.__aionDxFed.refresh(); 0`);
    await js(`document.querySelector('#aiondx-fed .aiondx-fed-adv').open = true; 0`);
    await click('[data-testid="aiondx-fed-restore"]');
    check('Restore warns first that it changes this PC\'s federation identity', await waitFor(`/changes this PC's federation identity/.test((document.querySelector('[data-testid="aiondx-fed-restore-warning"]') || {}).textContent || '')`, 20));
    const rootWords = await js(`window.__fedMock.rootWords`);
    const typeWords = (t) => js(`(() => { const e = document.querySelector('[data-testid="aiondx-fed-restore-words"]'); e.textContent = ${JSON.stringify(t)}; return 0; })()`);
    const restoreErr = () => text('[data-testid="aiondx-fed-restore-error"]');
    await sleep(3500);
    check('it says restore is for a PC that is already one of yours', /already one of your PCs; to add a new PC, pair it/.test(await text('[data-testid="aiondx-fed-restore-where"]')));
    check('the words field is not spellchecked', (await q('[data-testid="aiondx-fed-restore-words"]', `e.getAttribute('spellcheck')`)) === 'false');
    await typeWords(rootWords.slice(0, 23).join(' '));
    await click('[data-testid="aiondx-fed-restore-confirm"]');
    check('23 words: said, nothing sent', /That is 23 words/.test(await restoreErr()) && (await calls('^POST /recovery/import$')).length === 0, await restoreErr());
    await typeWords(rootWords.slice().reverse().join(' '));
    await click('[data-testid="aiondx-fed-restore-confirm"]');
    check('wrong words: a message that quotes none of them, and the field is cleared', await waitFor(`/not the recovery words/.test(document.querySelector('[data-testid="aiondx-fed-restore-error"]').textContent) && document.querySelector('[data-testid="aiondx-fed-restore-words"]').textContent === ''`, 20)
      && !(await restoreErr()).split(/[^a-z]+/).includes(rootWords[23]), await restoreErr());
    await typeWords(rootWords.map((w, n) => (n + 1) + '. ' + w.toUpperCase()).join('\n'));
    await shot('11b-restore');
    await click('[data-testid="aiondx-fed-restore-confirm"]');
    check('the right words (numbered, any case) restore the key to this PC', await waitFor(`!document.querySelector('.aiondx-fed-dialog') && /person key is on this PC/.test(document.querySelector('[data-testid="aiondx-fed-status"]').textContent) && document.querySelector('[data-testid="aiondx-fed-restore"]').closest('.aiondx-fed-row').hidden`, 30), await text('[data-testid="aiondx-fed-status"]'));
    check('the words are nowhere on the page or in the call log afterwards', (await js(`(() => { const w = window.__fedMock.rootWords; const seq = w[0] + ' ' + w[1] + ' ' + w[2]; return document.body.textContent.indexOf(seq) === -1 && JSON.stringify(window.__fedMock.calls).indexOf(seq) === -1 && !('state' in window.__aionDxFed); })()`)) === true);
    await js(`document.querySelector('#aiondx-fed .aiondx-fed-adv').open = false; 0`);

    // ---- errors ----
    await js(`window.__fedMock.failNext(/^PUT \\/settings$/, 500, 'disk full'); 0`);
    await click('[data-testid="aiondx-fed-enable"]');
    check('a failed save shows the reason and the switch stays as it was', await waitFor(`/Could not save: disk full/.test(document.querySelector('[data-testid="aiondx-fed-error"]').textContent)`, 20)
      && (await q('[data-testid="aiondx-fed-enable"]', `e.getAttribute('aria-checked')`)) === 'true');
    await js(`window.__fedMock.failAlways(/^GET \\/status$/, 404, 'no such route', 'not_found'); window.__aionDxFed.refresh(); 0`);
    check('a core without federation (404) says it is not available here', await waitFor(`/not available in this version/.test(document.querySelector('[data-testid="aiondx-fed-status"]').textContent)`, 20)
      && (await q('[data-testid="aiondx-fed-pair"]', 'e.disabled')) === true);
    await js(`window.__fedMock.failClear(); 0`);
    check('and recovers on the next read', await waitFor(`/This PC: Studio PC/.test(document.querySelector('[data-testid="aiondx-fed-status"]').textContent)`, 30));
    await js(`window.__fedMock.failAlways(/^GET \\/status$/, 500, 'database is busy'); window.__aionDxFed.refresh(); 0`);
    check('any other failed status read says it could not be read, not that there is no federation', await waitFor(`/Could not read the federation status\\./.test(document.querySelector('[data-testid="aiondx-fed-status"]').textContent) && /database is busy/.test(document.querySelector('[data-testid="aiondx-fed-error"]').textContent)`, 20));
    await js(`window.__fedMock.failClear(); 0`);
    check('and that error goes once a read works', await waitFor(`document.querySelector('[data-testid="aiondx-fed-error"]').hidden`, 30));

    // ---- what the page can reach ----
    // (the mock also answers the app's own GET /api/teams and /api/assistants while it lists made-up ones; those calls are the app's)
    check('every federation call carried the CSRF header', (await js(`window.__fedMock.calls.filter((c) => !/^\\/api\\//.test(c.path)).every((c) => c.csrf)`)) === true,
      JSON.stringify(await js(`window.__fedMock.calls.filter((c) => !/^\\/api\\//.test(c.path) && !c.csrf).slice(0, 3)`)));
    check('no privileged bridge in the page for federation (nothing like 0020\'s window.aiondxMobile)', (await js(`Object.keys(window).filter((k) => /^aiondx/i.test(k) && /fed/i.test(k))`)).length === 0);

    // ---- dark theme ----
    await js(`document.body.setAttribute('arco-theme', 'dark'); document.documentElement.setAttribute('data-theme', 'dark'); 0`);
    await js(`window.__fedMock.addPeer({ instanceId: 'isam1', personId: 'psam', personLabel: 'Sam', label: 'Sam desktop', presence: 'idle', lastSeen: Date.now() - 300000 }); window.__fedMock.status.instance.isPersonKeyHolder = true;
      window.__fedMock.addAsk({ id: 'a9', kind: 'handoff', direction: 'in', peer: { personId: 'psam', personLabel: 'Sam', label: 'Sam desktop' }, team: { id: 't2', name: 'Release' }, title: 'Review the changelog', summary: 'Two paragraphs, nothing urgent.' }); 0`);
    await waitFor(`!!document.querySelector('[data-ask-id="a9"]')`, 20);
    await shot('13-dark', '#aiondx-fed');
  } catch (e) {
    check('no exception', false, e && e.stack);
    await shot('99-failure').catch(() => {});
  } finally {
    await app.close();
    try { fs.rmSync(WORK, { recursive: true, force: true }); } catch (e) {}
  }
  console.log('\n' + pass + '/' + (pass + fail) + ' passed' + (fail ? ', ' + fail + ' FAILED' : '') + '; screenshots in ' + SHOTS);
  process.exit(fail ? 1 : 0);
})();
