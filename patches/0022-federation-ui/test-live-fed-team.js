#!/usr/bin/env node
/**
 * test-live-fed-team.js - patch 0022's team page parts (aiondx-federation-team.js: P2 remote badge, P3 handoffs, P6 remote
 * members) in a real app, against the mock admin API (fed-mock.js). Through tools\live-app.js: a throwaway profile, made-up
 * APPDATA/LOCALAPPDATA/cache/work/log folders, AIONUI_E2E_TEST=1, AIONDX_NO_ACTIVATE=1, AIONDX_MOBILE_BIND=127.0.0.1. The page runs
 * this tree's patches\0001-renderer-dx\aiondx-ui.js in place of the stage's (live-app's overrideScript), then fed-mock.js and the
 * script are evaluated into it. The team is the mock's: GET /api/teams/{id} and the members' messages come from fixtures. When
 * AionUi's own team page draws the fixture team, the parts are checked on its real columns; when it does not, a copy of its column
 * and message-row markup (TeamPage's div[data-slot-id][data-role], MessageItem's id="message-<id>") stands in, and the run says so.
 * Nothing leaves the PC.
 *
 *   STAGE=<folder holding AionDX.exe> SHOTS=<folder> node test-live-fed-team.js
 */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const HERE = __dirname;
const REPO = path.join(HERE, '..', '..');
const BASE = process.env.AIONDX_BASE || path.join(REPO, '..');
// always absolute for live-app (the lead, 2026-12-21)
const STAGE = path.resolve(process.env.STAGE || path.join(BASE, 'AionDX-release', 'vendor', 'release', 'stage', 'AionDX'));
const SHOTS = process.env.SHOTS || path.join(BASE, 'fed-ui-shots');
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-fed-team-'));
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
  const app = await launch({ stage: STAGE, port: 9574, profile: path.join(WORK, 'profile'), env, deadlineMs: 600000 });
  console.log('app pid ' + app.pid);
  const shot = async (name) => {
    const r = await app.send('Page.captureScreenshot', { format: 'png' });
    const data = (r.result || r).data;
    if (data) fs.writeFileSync(path.join(SHOTS, 'team-' + name + '.png'), Buffer.from(data, 'base64'));
  };
  // an expression that throws comes back from live-app as {__error}, which is truthy: here it is a failed (undefined) answer
  const js = async (s) => { const r = await app.js(s); if (r && typeof r === 'object' && r.__error) { console.log('      page error: ' + String(r.__error).slice(0, 200)); return undefined; } return r; };
  const click = (sel) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.scrollIntoView({ block: 'center' }); e.click(); return true; })()`);
  const waitFor = async (expr, tries = 60, ms = 250) => { for (let i = 0; i < tries; i++) { if (await js(expr)) return true; await sleep(ms); } return false; };
  const text = (sel) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e ? e.textContent : null; })()`);
  const calls = (re) => js(`window.__fedMock.calls.filter((c) => new RegExp(${JSON.stringify(re)}).test(c.method + ' ' + c.path))`);
  const setValue = (sel, v) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return 0; })()`);
  const refresh = () => js('window.__aionDxFedTeam.refresh(); 0');
  try {
    if (!(await waitFor('!!(window.__coreCsrfToken && window.__backendPort)', 240, 500))) throw new Error('the core session never became ready');
    if (app.firstRunDone) await app.firstRunDone();
    await app.overrideScript('aiondx-ui.js', path.join(REPO, 'patches', '0001-renderer-dx', 'aiondx-ui.js'));
    if (!(await waitFor('!!(window.__coreCsrfToken && window.__backendPort && window.__aionDx)', 240, 500))) throw new Error('the page never came back after the 0001 override');
    await sleep(1500);
    await js(`(() => { const b = [...document.querySelectorAll('button,a,span')].find((e) => e.textContent.trim() === 'Not now'); if (b) b.click(); return 0; })()`);
    check('the page runs this tree\'s 0001 (the override took)', await js(`(() => [...document.scripts].some((s) => /aiondx-ui\\.js/.test(s.src)) && !!window.__aionDx)()`));
    await js(fs.readFileSync(path.join(HERE, 'fed-mock.js'), 'utf8') + '\n;0');

    // ---- fixtures: this PC on, three peers (one with hostile labels), one pending, one blocked; a two-member team; three handoffs ----
    const EVIL_PERSON = '<b>Bob</b>\u202Egnp.exe';
    const EVIL_PC = '<img src=x onerror="window.__pwned=1">Laptop\u0007';
    await js(`(() => { const M = window.__fedMock;
      M.status.enabled = true; M.status.listener.bound = true;
      M.addPeer({ instanceId: 'imine', samePerson: true, label: 'Studio' });
      M.addPeer({ instanceId: 'ibob', personId: 'pbob', personLabel: ${JSON.stringify(EVIL_PERSON)}, label: ${JSON.stringify(EVIL_PC)} });
      M.newDevice('pbob', { instanceId: 'ibobnew', label: 'Bob new PC' });
      M.addPeer({ instanceId: 'icar', personId: 'pcar', personLabel: 'Carol', label: 'Carol PC' }); M.blocked.pcar = true;
      M.teams = [{ id: 'tfed1', name: 'Website' }];
      // whole rows: AionUi's own page refuses a member without context_reset, and draws a chat only for a conversation it can read
      const member = (slot, conv, name, role) => ({ slot_id: slot, conversation_id: conv, name, assistant_name: name, role, backend: 'claude', assistant_backend: 'claude', model: '',
        context_reset: { supported: false, availability: 'unsupported' } });
      M.teamDetails.tfed1 = { id: 'tfed1', name: 'Website', agents: [member('sA', 'cA', 'Lead', 'leader'), member('sB', 'cB', 'Worker', 'member')] };
      for (const [id, name] of [['cA', 'Lead'], ['cB', 'Worker']]) M.conversations[id] = { id, type: 'acp', name, status: 'finished', extra: { backend: 'claude' }, created_at: Date.now(), modified_at: Date.now() };
      const msg = (id, pos, t) => ({ id, msg_id: 'x' + id, conversation_id: 'cA', type: 'text', position: pos, status: 'finish', created_at: Date.now(), content: { content: t } });
      M.convMessages.cA = [msg('mA1', 'right', 'Plan the release.'), msg('mA2', 'left', '[[AION_REMOTE_MESSAGE]] please review the map'), msg('mA3', 'left', 'ok')];
      M.convMessages.cB = [];
      M.msgFed.mA3 = { msgId: 'fm2', peer: { instanceId: 'imal', label: 'Studio', personId: 'pmal', personLabel: '' } };
      M.msgFed.mA2 = { msgId: 'fm1', peer: { instanceId: 'ibob', label: ${JSON.stringify(EVIL_PC)}, personId: 'pbob', personLabel: ${JSON.stringify(EVIL_PERSON)} } };
      M.addHandoff({ handoffId: 'h1', direction: 'out', peer: { instanceId: 'imine', label: 'Studio' }, teamId: 'tfed1', serviceTeam: true, title: 'Build the <i>installer</i>', state: 'running', deadline: Date.now() + 2 * 3600000 });
      M.addHandoff({ handoffId: 'h2', direction: 'in', peer: { instanceId: 'ibob', label: ${JSON.stringify(EVIL_PC)} }, teamId: 'tfed1', title: 'Review the map', state: 'done', resultBytes: 200 * 1024 });
      M.addHandoff({ handoffId: 'h3', direction: 'in', peer: { instanceId: 'ibob', label: 'Laptop' }, teamId: 'tfed1', title: 'Translate the notes', state: 'offered', deadline: Date.now() + 86400000 });
      M.addHandoff({ handoffId: 'hx', direction: 'out', peer: { instanceId: 'imine', label: 'Studio' }, teamId: 'other', title: 'Another team', state: 'running' });
      return 0; })()`);
    await js(fs.readFileSync(path.join(HERE, 'aiondx-federation-team.js'), 'utf8') + '\n;0');

    // ---- the team page: AionUi's own when it draws the fixture team, else a copy of its markup ----
    await js(`location.hash = '#/team/tfed1'; 0`);
    const real = await waitFor(`document.querySelectorAll('[data-slot-id]').length >= 2`, 40);
    console.log('team page: ' + (real ? "AionUi's own TeamPage drew the fixture team" : 'AionUi did not draw it; a copy of its markup stands in'));
    check("AionUi's own TeamPage drew the fixture team (the checks below go on over a stand-in if not)", real);
    if (!real) {
      if (process.env.FEDT_DIAG) console.log('diag: ' + JSON.stringify(await js(`({ calls: window.__fedMock.calls.filter((c) => c.path.indexOf('/api/') === 0).map((c) => c.method + ' ' + c.path + ' ' + c.status), hash: location.hash, text: (document.querySelector('main, #root') || document.body).innerText.slice(0, 300) })`)));
      await js(`(() => {
        const row = (id, pos, t) => '<div id="message-' + id + '" class="message-item text" data-testid="message-text-' + pos + '" data-message-type="text" data-message-position="' + pos + '" style="display:flex;margin:6px 0;justify-content:' + (pos === 'right' ? 'flex-end' : 'flex-start') + '"><div class="min-w-0 flex flex-col group"><div style="padding:6px 10px;border-radius:8px;background:var(--color-fill-2)"><div data-testid="message-text-content">' + t + '</div></div></div></div>';
        const host = document.createElement('div'); host.id = 'fedt-standin'; host.style.cssText = 'position:fixed;left:260px;right:0;top:40px;bottom:0;z-index:50;display:flex;flex-direction:column;background:var(--color-bg-1)';
        const box = document.createElement('div'); box.className = 'relative flex-1'; box.style.cssText = 'flex:1;min-height:0;position:relative';
        const sc = document.createElement('div'); sc.className = 'flex h-full w-full'; sc.style.cssText = 'display:flex;height:100%';
        const col = (slot, role, name, inner) => '<div data-slot-id="' + slot + '" data-role="' + role + '" class="relative h-full" style="position:relative;flex:1 1 400px;border-right:1px solid var(--color-border-2)"><div style="height:40px;display:flex;align-items:center;padding:0 12px;font-weight:600">' + name + '</div><div style="padding:8px 12px">' + inner + '</div></div>';
        sc.innerHTML = col('sA', 'leader', 'Lead', row('mA1', 'right', 'Plan the release.') + row('mA2', 'left', 'please review the map') + row('mA3', 'left', 'ok')) + col('sB', 'member', 'Worker', '');
        const bar = document.createElement('div'); bar.setAttribute('data-testid', 'team-tab-bar'); bar.style.cssText = 'display:flex;height:36px';
        const tab = (slot, role, name) => '<div data-testid="team-tab-' + slot + '" data-team-tab-role="' + role + '" style="display:flex;align-items:center;height:34px;max-width:220px;padding:0 10px"><span style="min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + name + '</span></div>';
        bar.innerHTML = tab('sA', 'leader', 'Lead') + tab('sB', 'member', 'Worker');
        box.appendChild(sc); host.appendChild(bar); host.appendChild(box); document.body.appendChild(host); window.__fedtStandin = true; return 0; })()`);
    }

    check('the strip shows above the member columns', await waitFor(`!!document.querySelector('[data-testid="fed-team-strip"]')`, 40));
    check('it sits right before the tab bar, or the columns\' box when there is none', await js(`(() => { const s = document.getElementById('aiondx-fedt-strip'); const at = document.querySelector('[data-testid="team-tab-bar"]') || document.querySelector('[data-slot-id]').parentNode.parentNode; return s.nextSibling === at; })()`));
    check('the summary counts this team\'s handoffs only (3, 2 open)', await waitFor(`/^3 handoffs \\(2 open\\)/.test(document.querySelector('.aiondx-fedt-sum').textContent)`, 40), await text('.aiondx-fedt-sum'));
    check('the list starts closed', await js(`document.querySelector('.aiondx-fedt-body').hidden === true`));

    // ---- P2: the badge ----
    check('a badge on the remote message (mA2)', await waitFor(`!!document.querySelector('#message-mA2 [data-testid="fed-remote-badge"]')`, 40));
    check('no badge on a local message', await js(`!document.querySelector('#message-mA1 .aiondx-fedt-badge') && document.querySelectorAll('.aiondx-fedt-badge').length === 2`));
    check('a PC that is not mine is never called yours, whatever it is named', (await text('#message-mA3 [data-testid="fed-remote-badge"]')) === 'Remote \u00b7 from someone\u2019s Studio', await text('#message-mA3 [data-testid="fed-remote-badge"]'));
    const badge = await text('#message-mA2 [data-testid="fed-remote-badge"]');
    check('the badge names the person and PC, as text', badge === 'Remote \u00b7 from <b>Bob</b>gnp.exe\u2019s <img src=x onerror="window.__pwned=1">Laptop', JSON.stringify(badge));
    check('no markup from the labels came alive, no bidi override or control character shown', await js(`(() => { const b = document.querySelector('#message-mA2 .aiondx-fedt-badge'); return b.children.length === 0 && !document.querySelector('.aiondx-fedt-badge img, .aiondx-fedt-badge b') && !window.__pwned && !/[\\u202e\\u0007]/.test(b.textContent); })()`));
    check('the row is marked with the federation msgId', (await js(`document.getElementById('message-mA2').getAttribute('data-aiondx-fed')`)) === 'fm1');
    await shot('badge');
    const reads = () => js(`window.__fedMock.calls.filter((c) => /^\\/api\\/conversations\\/cA\\/messages/.test(c.path)).length`);
    await sleep(2000);
    const r0 = await reads();
    await sleep(7000);
    check('with no new row on screen, messages are not read again', (await reads()) === r0 && r0 >= 1, r0 + ' then ' + (await reads()));
    await js(`(() => { const M = window.__fedMock; M.convMessages.cA.push({ id: 'mA4', msg_id: 'xmA4', conversation_id: 'cA', type: 'text', position: 'left', status: 'finish', created_at: Date.now(), content: { content: 'one more' } });
      M.msgFed.mA4 = { msgId: 'fm4', peer: M.msgFed.mA2.peer };
      const first = document.getElementById('message-mA3'); const copy = first.cloneNode(true); copy.id = 'message-mA4'; const b = copy.querySelector('.aiondx-fedt-badge'); if (b) b.remove(); first.parentNode.appendChild(copy); return 0; })()`);
    check('a new remote row gets its badge', await waitFor(`!!document.querySelector('#message-mA4 [data-testid="fed-remote-badge"]')`, 40));
    // a row whose DOM id is no stored message (the app makes such ids for rows built from its live stream)
    await js(`(() => { const first = document.getElementById('message-mA3'); const copy = first.cloneNode(true); copy.id = 'message-nostore1'; const b = copy.querySelector('.aiondx-fedt-badge'); if (b) b.remove(); copy.removeAttribute('data-aiondx-fed'); first.parentNode.appendChild(copy); return 0; })()`);
    await sleep(9000);
    const r1 = await reads();
    await sleep(9000);
    check('a row the store does not have is asked about only a few times', (await reads()) === r1 && r1 <= r0 + 6, r0 + ', ' + r1 + ', ' + (await reads()));
    await js(`(() => { const M = window.__fedMock; M.convMessages.cA.push({ id: 'mA5', msg_id: 'xmA5', conversation_id: 'cA', type: 'text', position: 'left', status: 'finish', created_at: Date.now(), content: { content: 'and another' } });
      M.msgFed.mA5 = { msgId: 'fm5', peer: M.msgFed.mA2.peer };
      const first = document.getElementById('message-mA3'); const copy = first.cloneNode(true); copy.id = 'message-mA5'; const b = copy.querySelector('.aiondx-fedt-badge'); if (b) b.remove(); first.parentNode.appendChild(copy); return 0; })()`);
    check('and a later remote row still gets its badge', await waitFor(`!!document.querySelector('#message-mA5 [data-testid="fed-remote-badge"]')`, 40));

    // a live row is matched by the msg_id on the message React drew it from: check that it can be read on AionUi's own page
    if (real) check('the msg_id of a drawn row can be read from AionUi\'s message list', (await js(`window.__aionDxFedTeam.msgIdOf(document.getElementById('message-mA2'))`)) === 'xmA2',
      await js(`String(window.__aionDxFedTeam.msgIdOf(document.getElementById('message-mA2')))`));

    // ---- P3: handoffs ----
    await waitFor(`window.__fedMock.calls.some((c) => c.method === 'GET' && c.path === '/peers')`, 40);
    await click('[data-testid="fed-team-toggle"]');
    check('opening the strip lists the three handoffs', await waitFor(`document.querySelectorAll('.aiondx-fedt-body [data-testid^="fed-handoff-h"]').length === 3`, 20));
    check('another team\'s handoff is not listed', await js(`!document.querySelector('[data-testid="fed-handoff-hx"]')`));
    const h1 = await text('[data-testid="fed-handoff-h1"]');
    check('a running handoff: direction, peer, title as text, state, service team, deadline', /^\u2197 To your Studio/.test(h1) && /Build the <i>installer<\/i>/.test(h1) && /Running/.test(h1) && /service team/.test(h1) && /due in 2 h/.test(h1)
      && (await js(`!document.querySelector('[data-testid="fed-handoff-h1"] i')`)), h1);
    const h2 = await text('[data-testid="fed-handoff-h2"]');
    check('a done handoff from Bob: result size, no Cancel', /\u2199 From <b>Bob<\/b>gnp\.exe\u2019s <img/.test(h2) && /Done/.test(h2) && /result 200 KiB/.test(h2) && (await js(`!document.querySelector('[data-testid="fed-handoff-h2"] [data-testid="fed-handoff-cancel"]')`)), h2);
    check('open handoffs have Cancel', await js(`!!document.querySelector('[data-testid="fed-handoff-h1"] [data-testid="fed-handoff-cancel"]') && !!document.querySelector('[data-testid="fed-handoff-h3"] [data-testid="fed-handoff-cancel"]')`));
    await shot('strip-open');
    await click('[data-testid="fed-handoff-h3"] [data-testid="fed-handoff-cancel"]');
    check('Cancel asks first', /Cancel this handoff\?/.test(await text('[data-testid="fed-handoff-h3"]')));
    await js(`window.__fedMock.handoffs[1].resultBytes = 300 * 1024; 0`); await refresh();
    check('the question stays when the list is redrawn', await waitFor(`/result 300 KiB/.test((document.querySelector('[data-testid="fed-handoff-h2"]') || {}).textContent || '')`, 30)
      && /Cancel this handoff\?/.test(await text('[data-testid="fed-handoff-h3"]')), await text('[data-testid="fed-handoff-h3"]'));
    await click('[data-testid="fed-handoff-h3"] [data-testid="fed-handoff-cancel-no"]');
    check('"Keep it" sends nothing', (await calls('^POST /handoffs/')).length === 0 && !!(await js(`document.querySelector('[data-testid="fed-handoff-h3"] [data-testid="fed-handoff-cancel"]')`)));
    await click('[data-testid="fed-handoff-h3"] [data-testid="fed-handoff-cancel"]');
    await sleep(800);   // the answer isn't taken just after the question is there
    await click('[data-testid="fed-handoff-h3"] [data-testid="fed-handoff-cancel-yes"]');
    check('"Cancel it" posts the cancel', await waitFor(`window.__fedMock.calls.some((c) => c.method === 'POST' && c.path === '/handoffs/h3/cancel')`, 20));
    check('the row shows Cancelled, no Cancel left, 1 open', await waitFor(`(() => { const r = document.querySelector('[data-testid="fed-handoff-h3"]'); return r && /Cancelled/.test(r.textContent) && !r.querySelector('[data-testid="fed-handoff-cancel"]') && /\\(1 open\\)/.test(document.querySelector('.aiondx-fedt-sum').textContent); })()`, 40));
    await js(`window.__fedMock.handoffs[0].state = 'done'; window.__fedMock.failNext(/^POST \\/handoffs\\/h1\\/cancel/, 409, 'already done', 'bad_state'); 0`);
    await click('[data-testid="fed-handoff-h1"] [data-testid="fed-handoff-cancel"]');
    await sleep(800);   // the answer isn't taken just after the question is there
    await click('[data-testid="fed-handoff-h1"] [data-testid="fed-handoff-cancel-yes"]');
    check('a refused cancel says why', await waitFor(`/Not cancelled: already done/.test(document.querySelector('.aiondx-fedt-note').textContent)`, 20));

    // ---- waiting mail: why it waits, on the badge and in the strip ----
    await js(`(() => { const M = window.__fedMock, peer = { instanceId: 'ibob', label: 'Laptop', personLabel: 'Bob' };
      M.inbound = [{ msgId: 'fm1', teamId: 'tfed1', peer, receivedAt: Date.now() - 60000, waiting: 'bypass' }, { msgId: 'fm9', teamId: 'tfed1', peer, receivedAt: Date.now(), waiting: 'paused' },
        { msgId: 'fmx', teamId: 'other', peer, receivedAt: Date.now(), waiting: 'held' }]; return 0; })()`);
    await refresh();
    check('a waiting message says why on its badge', await waitFor(`/ \u00b7 waiting: team runs without asking$/.test((document.querySelector('#message-mA2 [data-testid="fed-remote-badge"]') || {}).textContent || '')`, 40), await text('#message-mA2 [data-testid="fed-remote-badge"]'));
    check('the strip counts and lists this team\'s waiting mail only', await waitFor(`/2 waiting/.test(document.querySelector('.aiondx-fedt-sum').textContent) && /waiting: team runs without asking/.test((document.querySelector('[data-testid="fed-inbound-fm1"]') || {}).textContent || '') && /waiting: paused/.test((document.querySelector('[data-testid="fed-inbound-fm9"]') || {}).textContent || '') && !document.querySelector('[data-testid="fed-inbound-fmx"]')`, 40),
      await text('.aiondx-fedt-body'));
    await js(`window.__fedMock.inbound = []; 0`); await refresh();
    check('once handled, the reason and the list go', await waitFor(`!/waiting/.test((document.querySelector('#message-mA2 [data-testid="fed-remote-badge"]') || {}).textContent || 'waiting') && !document.querySelector('[data-testid^="fed-inbound-"]') && !/waiting/.test(document.querySelector('.aiondx-fedt-sum').textContent)`, 40));

    // ---- P6: add a member from another PC ----
    await click('[data-testid="fed-add-remote"]');
    check('the add dialog opens', await waitFor(`!!document.querySelector('[data-testid="fed-add-dialog"]')`, 20));
    check('only active, unblocked PCs are offered (not the pending one, not Carol\'s)', await waitFor(`(() => { const o = [...document.querySelectorAll('[data-testid="fed-add-peer"] option')].map((x) => x.getAttribute('data-instance-id')); return o.length === 2 && o.includes('imine') && o.includes('ibob'); })()`, 20),
      JSON.stringify(await js(`[...document.querySelectorAll('[data-testid="fed-add-peer"] option')].map((x) => x.value + '=' + x.textContent)`)));
    check('a peer\'s label in the list is text, cleaned', await js(`(() => { const o = [...document.querySelectorAll('[data-testid="fed-add-peer"] option')].find((x) => x.getAttribute('data-instance-id') === 'ibob'); return o.children.length === 0 && !/[\\u202e\\u0007]/.test(o.textContent) && /<img/.test(o.textContent); })()`));
    await click('[data-testid="fed-add-send"]');
    await setValue('[data-testid="fed-add-peer"]', await js(`document.querySelector('[data-testid="fed-add-peer"] [data-instance-id="imine"]').value`));
    await click('[data-testid="fed-add-send"]');
    check('no name: refused in the page, nothing sent', /Give the member a name/.test(await text('[data-testid="fed-add-error"]')) && (await calls('^POST /teams/')).length === 0);
    await setValue('[data-testid="fed-add-name"]', 'Reviewer');
    await setValue('[data-testid="fed-add-backend"]', 'claude');
    await shot('add-dialog');
    await click('[data-testid="fed-add-send"]');
    check('it posts exactly the addendum\'s body', await waitFor(`window.__fedMock.calls.some((c) => c.method === 'POST' && c.path === '/teams/tfed1/remote-members')`, 20) &&
      JSON.stringify((await calls('^POST /teams/tfed1/remote-members$'))[0].body) === JSON.stringify({ peer: { personId: await js(`window.__fedMock.peers.find((p) => p.instanceId === 'imine').personId`), instanceId: 'imine' }, name: 'Reviewer', wanted: { backend: 'claude' } }), JSON.stringify(await calls('^POST /teams/')));
    check('the dialog closes with a note', await waitFor(`!document.querySelector('[data-testid="fed-add-dialog"]') && /Asked your Studio to run Reviewer/.test(document.querySelector('.aiondx-fedt-note').textContent)`, 20));
    const seat = await js(`window.__fedMock.remoteMembers.tfed1[0].seatId`);
    check('the strip lists it as Requested', await waitFor(`/Reviewer.*hosted on your Studio.*Requested/.test((document.querySelector('[data-testid="fed-remote-${seat}"]') || {}).textContent || '')`, 40));
    await js(`window.__fedMock.setRemoteState('tfed1', ${JSON.stringify(seat)}, 'connecting'); 0`);   // its owner accepted: it is in the team now
    const slot = await js(`window.__fedMock.remoteMembers.tfed1[0].slotId`);
    check('the team route now carries its slot, with the seat', await waitFor(`fetch('/api/teams/tfed1').then((r) => r.json()).then((r) => ((r.data || r).agents || []).some((m) => m.remote && m.remote.seat_id === ${JSON.stringify(seat)}))`, 40));
    // AionUi draws a column per member; the stand-in adds the proxy slot's column as the team route lists it
    if (!real) await js(`(() => { const sc = document.querySelector('[data-slot-id="sB"]').parentNode; const c = document.createElement('div'); c.setAttribute('data-slot-id', ${JSON.stringify(slot)}); c.setAttribute('data-role', 'member'); c.className = 'relative h-full'; c.style.cssText = 'position:relative;flex:1 1 400px'; c.innerHTML = '<div style="height:40px;display:flex;align-items:center;padding:0 12px;font-weight:600">Reviewer</div>'; sc.appendChild(c);
      const t = document.querySelector('[data-testid="team-tab-sB"]').cloneNode(true); t.setAttribute('data-testid', 'team-tab-' + ${JSON.stringify(slot)}); t.querySelector('span').textContent = 'Reviewer'; t.querySelectorAll('.aiondx-fedt-host').forEach((n) => n.remove()); document.querySelector('[data-testid="team-tab-bar"]').appendChild(t); return 0; })()`);
    // the mock sends no team event, so AionUi's own page is left and opened again to read the team
    else {
      await js(`location.hash = '#/guid'; 0`); await sleep(1000); await js(`location.hash = '#/team/tfed1'; 0`); await waitFor(`!!document.querySelector('[data-slot-id="${slot}"]')`, 40);
      // the strip starts closed on a team opened again
      await waitFor(`!!document.querySelector('[data-testid="fed-team-toggle"]')`, 40);
      await click('[data-testid="fed-team-toggle"]');
      await waitFor(`!!document.querySelector('[data-testid="fed-remote-${seat}"]')`, 40);
    }
    check('its column gets a "Hosted on" chip with its state', await waitFor(`(() => { const c = document.querySelector('[data-testid="fed-remote-chip-${slot}"]'); return !!c && c.textContent === 'Hosted on your Studio \u00b7 Connecting' && c.getAttribute('data-state') === 'connecting'; })()`, 40),
      await text(`[data-testid="fed-remote-chip-${slot}"]`));
    check('its tab gets a small state dot, the words in its title, and the name keeps its room', await waitFor(`(() => { const d = document.querySelector('[data-testid="fed-remote-tabdot-${slot}"]'); if (!d) return false; const n = document.querySelector('[data-testid="team-tab-name-${slot}"]') || d.parentNode.querySelector('span');
      return d.textContent === '' && d.getBoundingClientRect().width <= 10 && /^Hosted on your Studio \u00b7 Connecting\\./.test(d.title) && n.getBoundingClientRect().width > 30; })()`, 40));
    await js(`window.__fedMock.setRemoteState('tfed1', ${JSON.stringify(seat)}, 'live'); 0`); await refresh();
    check('the chip follows the slot\'s state (live)', await waitFor(`/Live$/.test((document.querySelector('[data-testid="fed-remote-chip-${slot}"]') || {}).textContent || '') && document.querySelector('[data-testid="fed-remote-chip-${slot}"]').classList.contains('aiondx-fedt-chip--ok')`, 40));
    await shot('remote-live');
    await js(`window.__fedMock.setRemoteState('tfed1', ${JSON.stringify(seat)}, 'asleep'); 0`); await refresh();
    check('and asleep while the host is away', await waitFor(`/Asleep$/.test((document.querySelector('[data-testid="fed-remote-chip-${slot}"]') || {}).textContent || '')`, 40));
    await click(`[data-testid="fed-remote-${seat}"] [data-testid="fed-remote-remove"]`);
    check('Remove asks first', /Remove Reviewer from the team\?/.test(await text(`[data-testid="fed-remote-${seat}"]`)));
    await sleep(800);   // the answer isn't taken just after the question is there
    await click(`[data-testid="fed-remote-${seat}"] [data-testid="fed-remote-remove-yes"]`);
    check('Remove sends the DELETE', await waitFor(`window.__fedMock.calls.some((c) => c.method === 'DELETE' && c.path === '/api/teams/tfed1/agents/${slot}')`, 20));
    check('and the chip and row go', await waitFor(`!document.querySelector('[data-testid="fed-remote-chip-${slot}"]') && !document.querySelector('[data-testid="fed-remote-${seat}"]')`, 40));
    // no paired PC can take one
    await js(`window.__fedMock.peers.forEach((p) => { if (p.status === 'active') p.status = 'suspended'; }); 0`);
    await click('[data-testid="fed-add-remote"]');
    check('with no usable PC the dialog says so and cannot send', await waitFor(`/No paired PC can take one/.test(document.querySelector('[data-testid="fed-add-peer"]').textContent) && document.querySelector('[data-testid="fed-add-send"]').disabled`, 20));
    await js(`(() => { const d = document.querySelector('[data-testid="fed-add-dialog"]'); d.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 0; })()`);
    check('Escape closes it', await waitFor(`!document.querySelector('[data-testid="fed-add-dialog"]')`, 10));

    // ---- what the page can reach, and off ----
    check('every federation call carried the CSRF header', (await js(`window.__fedMock.calls.filter((c) => c.path.indexOf('/api/') !== 0).every((c) => c.csrf)`)) === true);
    check('it only wrote through cancel, add and remove', JSON.stringify(await js(`[...new Set(window.__fedMock.calls.filter((c) => c.method !== 'GET').map((c) => c.method + ' ' + c.path.replace(/slot_[a-z0-9]+/, 'SLOT')))]`)) ===
      JSON.stringify(['POST /handoffs/h3/cancel', 'POST /handoffs/h1/cancel', 'POST /teams/tfed1/remote-members', 'DELETE /api/teams/tfed1/agents/SLOT']), JSON.stringify(await js(`window.__fedMock.calls.filter((c) => c.method !== 'GET').map((c) => c.method + ' ' + c.path)`)));
    await js(`window.__fedMock.status.enabled = false; 0`); await refresh();
    check('federation off: the strip and the badges go', await waitFor(`!document.querySelector('#aiondx-fedt-strip') && !document.querySelector('.aiondx-fedt-badge')`, 40));
    await js(`window.__fedMock.status.enabled = true; 0`); await refresh();
    check('and come back when it is on again', await waitFor(`!!document.querySelector('#aiondx-fedt-strip') && !!document.querySelector('.aiondx-fedt-badge')`, 40));
    await js(`window.__fedMock.failNext(/^GET \\/status/, 500, 'busy'); 0`); await refresh();
    await sleep(1500);
    check('a status read that fails for another reason changes nothing', await js(`!!document.querySelector('#aiondx-fedt-strip') && !!document.querySelector('.aiondx-fedt-badge')`));
    await js(`window.__fedMock.failNext(/^GET \\/status/, 404, 'no such route', 'not_found'); 0`); await refresh();
    check('no federation routes in the core (404): nothing shows', await waitFor(`!document.querySelector('#aiondx-fedt-strip') && !document.querySelector('.aiondx-fedt-badge')`, 40));
    await refresh();
    await waitFor(`!!document.querySelector('#aiondx-fedt-strip')`, 40);
    await js(`location.hash = '#/settings/agent'; 0`);
    check('leaving the team page takes it all away', await waitFor(`!document.querySelector('#aiondx-fedt-strip') && !document.querySelector('.aiondx-fedt-badge')`, 20));
    if (!real) await js(`(() => { const h = document.getElementById('fedt-standin'); if (h) h.remove(); return 0; })()`);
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
