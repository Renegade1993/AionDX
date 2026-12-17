'use strict';
// test-live-lane-model.js - a team lane that has not started has its model chosen from its own header button (2026-12-03): the staged app with
// the edited aiondx-ui.js, a throwaway profile, a two-member Claude team (a lead and a worker that stays dormant). Nothing is sent, so nothing
// is spent. The worker's Select Model button must open AionDX's model list; a pick must be saved in the roster and start nothing; the button
// then shows it; Start it now wakes the lane. Output: .tmp\test-live-lane-model.out, picture .tmp\lane-model-live.png
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, sleep } = require('./live-app');

const OUT = path.join(__dirname, '..', '.tmp', 'test-live-lane-model.out');
const lines = [];
let pass = 0, fail = 0;
const log = (s) => { lines.push(String(s)); fs.writeFileSync(OUT, lines.join('\n') + '\n'); };
const check = (name, ok, detail) => { if (ok) pass++; else fail++; log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + detail + ']')); };
const WORK = path.join(os.tmpdir(), 'aiondx-lanemodel-work');
const WANT = (fs.readFileSync(path.join(__dirname, '..', 'patches', '0001-renderer-dx', 'aiondx-ui.js'), 'utf8').match(/var BUILD = '([^']+)'/) || [])[1];

(async () => {
  fs.mkdirSync(WORK, { recursive: true });
  const app = await launch({ port: 9615, profile: path.join(os.tmpdir(), 'aiondx-lanemodel-profile'), deadlineMs: 240000 });
  let teamId = null;
  const call = (method, url, body) => app.js(`(async () => {
      const csrf = window.__coreCsrfToken || ((document.cookie.match(/(?:^|;\\s*)aiondx-csrf-token=([^;]+)/) || document.cookie.match(/(?:^|;\\s*)aionui-csrf-token=([^;]+)/) || [])[1] || '');
      const r = await fetch('http://127.0.0.1:' + window.__backendPort + ${JSON.stringify(url)}, { method: ${JSON.stringify(method)}, credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': decodeURIComponent(csrf) }, body: ${body === undefined ? 'undefined' : JSON.stringify(JSON.stringify(body))} });
      let j = null; try { j = await r.json(); } catch (e) { /* none */ }
      return [r.status, j && j.data !== undefined ? j.data : j]; })()`);
  try {
    for (let i = 0; i < 60; i++) { if ((await app.js('!!window.__aionDx && !!window.__backendPort')) === true) break; await sleep(1000); }
    await app.overrideScript('aiondx-ui.js', path.join(__dirname, '..', 'patches', '0001-renderer-dx', 'aiondx-ui.js'));
    for (let i = 0; i < 60; i++) { await sleep(1000); if ((await app.js('window.__aionDx && window.__aionDx.build')) === WANT && (await app.js('!!window.__backendPort'))) break; }
    log('build ' + await app.js('window.__aionDx && window.__aionDx.build'));
    await app.firstRunDone();   // the first-run setup and its one page reload, before anything is made
    await app.js(`(() => { const s = document.createElement('style'); s.textContent = '.aiondx-welcome-backdrop,.aiondx-coach,.aiondx-whatsnew{display:none !important}'; document.head.appendChild(s); return 0; })()`);
    const as = await call('GET', '/api/assistants');
    const claude = (as[1] || []).filter((a) => a && a.enabled !== false && /claude/i.test(String((a.agent && (a.agent.acp_backend || a.agent.backend)) || a.name || '')));
    if (!claude.length) throw new Error('no Claude assistant in this profile');
    const made = await call('POST', '/api/teams', { name: 'Lane model probe', workspace: WORK, agents: [
      { assistant_id: claude[0].id, name: 'Lead', role: 'lead', model: 'haiku' }, { assistant_id: claude[0].id, name: 'Worker', role: 'teammate', model: 'haiku' }] });
    teamId = made[1] && made[1].id;
    log('team ' + made[0] + ' ' + teamId);
    if (!teamId) throw new Error('no team');
    const slots = ((made[1].assistants || made[1].agents) || []).map((a) => [a.slot_id, a.role, a.model, a.conversation_id]);
    log('slots ' + JSON.stringify(slots));
    const worker = slots.find((s) => !/lead/i.test(String(s[1] || '')));
    await app.js(`location.hash = '#/team/${teamId}'; 0`);
    await sleep(9000);
    const lane = `[data-slot-id="${worker[0]}"]`;
    const pills = await app.js(`[...document.querySelectorAll('[data-slot-id]')].map((c) => [c.getAttribute('data-slot-id'), c.getAttribute('data-role'),
      [...c.querySelectorAll('[data-testid^="acp-model-selector"]')].map((p) => p.getAttribute('data-testid') + ':' + p.textContent.trim()), !!c.querySelector('[data-testid="aiondx-account"]')])`);
    log('lanes: ' + JSON.stringify(pills));
    const wp = (pills.find((p) => p[0] === worker[0]) || [])[2] || [];
    check('the worker lane that has not started shows its model button (AionUi\'s read-only pill, or its loading one)', wp.length === 1 && /warmup|loading/.test(wp[0]), JSON.stringify(wp));
    log('pill info: ' + JSON.stringify(await app.js(`window.__aionDx.lanePillInfo('${lane} [data-testid^="acp-model-selector"]')`)));
    const rect = await app.js(`(() => { const p = document.querySelector('${lane} [data-testid^="acp-model-selector"]'); if (!p) return null; const r = p.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!rect) throw new Error('no pill in the worker lane');
    await app.js(`(() => { window.__clk = []; window.__logs = []; const ol = console.log; console.log = function () { try { window.__logs.push([].slice.call(arguments).map(String).join(' ').slice(0, 300)); } catch (e) {} return ol.apply(console, arguments); };
      document.addEventListener('click', (e) => { const t = e.target; window.__clk.push([t.tagName, t.getAttribute && t.getAttribute('data-testid'), !!(t.closest && t.closest('[data-testid^="acp-model-selector"]')), e.defaultPrevented]); }, true); return 0; })()`);
    const press = async () => { for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, x: rect.x, y: rect.y, button: 'left', clickCount: 1 }); };
    await press();
    await sleep(1500);
    log('clicks: ' + JSON.stringify(await app.js('window.__clk')) + ' logs: ' + JSON.stringify(await app.js('window.__logs')) + ' rect ' + JSON.stringify(rect) + ' at: ' + JSON.stringify(await app.js(`(() => { const e = document.elementFromPoint(${rect.x}, ${rect.y}); return e ? e.tagName + ':' + (e.getAttribute('data-testid') || e.className).toString().slice(0, 60) : null; })()`)));
    const menu = await app.js(`(() => { const m = document.querySelector('.aiondx-lane-model-menu'); return m ? { items: [...m.querySelectorAll('[data-model]')].map((e) => e.getAttribute('data-model')),
      wake: !!m.querySelector('[data-wake]'), on: [...m.querySelectorAll('[data-model][aria-checked="true"]')].map((e) => e.getAttribute('data-model')) } : null; })()`);
    log('menu: ' + JSON.stringify(menu));
    check("pressing it opens AionDX's model list: Default, Fable, Opus, Sonnet, Haiku", !!menu && JSON.stringify(menu.items) === JSON.stringify(['default', 'fable', 'opus', 'sonnet', 'haiku']), JSON.stringify(menu));
    check("the roster's model is the ticked one", !!menu && menu.on.length === 1 && menu.on[0] === 'haiku', JSON.stringify(menu && menu.on));
    check('Start it now is offered', !!menu && menu.wake);
    const before = await call('GET', '/api/conversations/' + worker[3]);
    const rtBefore = before[1] && before[1].runtime && before[1].runtime.state;
    // pick Fable
    const fr = await app.js(`(() => { const e = document.querySelector('.aiondx-lane-model-menu [data-model="fable"]'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (fr) for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, x: fr.x, y: fr.y, button: 'left', clickCount: 1 });
    await sleep(2500);
    const t2 = await call('GET', '/api/teams/' + teamId);
    const w2 = ((t2[1] && (t2[1].assistants || t2[1].agents)) || []).find((a) => a.slot_id === worker[0]);
    check("a pick is saved in the team's roster", !!w2 && /fable/i.test(String(w2.model || '')), JSON.stringify(w2 && w2.model));
    const after = await call('GET', '/api/conversations/' + worker[3]);
    const rtAfter = after[1] && after[1].runtime && after[1].runtime.state;
    check('and starts nothing in the lane', rtAfter === rtBefore && !(after[1] && after[1].runtime && after[1].runtime.is_processing), JSON.stringify([rtBefore, rtAfter]));
    const label = await app.js(`(document.querySelector('${lane} [data-testid^="acp-model-selector"]') || {}).textContent`);
    check('the button then shows the saved model', /fable/i.test(String(label || '')), JSON.stringify(label));
    await sleep(500);
    try { fs.writeFileSync(path.join(__dirname, '..', '.tmp', 'lane-model-live.png'), Buffer.from((await app.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); } catch (e) { log('no picture: ' + e.message); }
  } catch (e) { log('ERROR ' + (e && e.stack || e)); fail++; }
  finally {
    try { if (teamId) { await call('POST', '/api/teams/' + teamId + '/stop', {}); await call('DELETE', '/api/teams/' + teamId); } } catch (e) { /* closing anyway */ }
    await app.close();
    log(pass + '/' + (pass + fail) + ' passed');
    process.exit(fail ? 1 : 0);
  }
})();
