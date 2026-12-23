'use strict';
// test-live-stopped-effort.js - the effort of an agent you stopped can be changed (R-207, December 23rd, 2026). A Stop holds the chat so nothing wakes it (core-0020), and the picker's read of
// its options was refused with it, so the pick was lost. Since core-0040 AionCore answers from what the chat has saved and keeps the pick for
// the next start. The staged app in a throwaway profile, the edited aiondx-ui.js, real mouse presses, no turn spent:
//   1. a solo chat held as Stop holds it: an effort is picked; the pill shows it, AionCore has it, and no agent was started;
//   2. the same in a team, on its lead's lane and on a teammate's.
//   node tools\test-live-stopped-effort.js [--only solo|team]      Output: .tmp\test-live-stopped-effort-<part>.out
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, sleep } = require('./live-app');
const ONLY = (() => { const i = process.argv.indexOf('--only'); return i > 0 ? process.argv[i + 1] : ''; })();
const OUT = path.join(__dirname, '..', '.tmp', 'test-live-stopped-effort-' + (ONLY || 'all') + '.out');
const lines = [];
let pass = 0, fail = 0;
const log = (s) => { lines.push(String(s)); console.log(String(s)); fs.writeFileSync(OUT, lines.join('\n') + '\n'); };
const check = (name, ok, detail) => { if (ok) pass++; else fail++; log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + String(detail).slice(0, 700) + ']')); };
const UI = path.join(__dirname, '..', 'patches', '0001-renderer-dx', 'aiondx-ui.js');
const WANT = (fs.readFileSync(UI, 'utf8').match(/var BUILD = '([^']+)'/) || [])[1];

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-stopeffort-'));
  const app = await launch({ port: ONLY === 'team' ? 9632 : 9631, profile: path.join(root, 'profile'), deadlineMs: 200000 });
  // XMLHttpRequest, not the page's fetch: AionDX holds a start call made through fetch until a picker is pressed or a message is sent
  const call = (method, url, body) => app.js(`new Promise((done) => {
      const csrf = window.__coreCsrfToken || ((document.cookie.match(/(?:^|;\\s*)aiondx-csrf-token=([^;]+)/) || document.cookie.match(/(?:^|;\\s*)aionui-csrf-token=([^;]+)/) || [])[1] || '');
      const x = new XMLHttpRequest();
      x.open(${JSON.stringify(method)}, 'http://127.0.0.1:' + window.__backendPort + ${JSON.stringify(url)});
      x.withCredentials = true; x.timeout = 30000;
      x.setRequestHeader('Content-Type', 'application/json'); x.setRequestHeader('x-csrf-token', decodeURIComponent(csrf));
      x.onloadend = () => { let j = null; try { j = JSON.parse(x.responseText); } catch (e) { /* none */ } done([x.status, j && j.data !== undefined ? j.data : j]); };
      x.send(${body === undefined ? 'null' : JSON.stringify(JSON.stringify(body))}); })`);
  const at = (expr) => app.js(`(() => { const e = ${expr}; if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`);
  const move = (p) => app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
  const press = async (p) => { await move(p); for (const type of ['mousePressed', 'mouseReleased']) { await app.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1 }); await sleep(60); } };
  const ROWS = '.arco-dropdown-menu-item, .arco-dropdown-menu-pop-header, .arco-menu-item, .arco-menu-pop-header';
  const row = (word) => `[...document.querySelectorAll('${ROWS}')].filter((e) => e.offsetParent !== null).find((e) => (e.innerText || '').trim().toLowerCase().startsWith(${JSON.stringify(word)}))`;
  // presses the pill in `scope`, opens Thinking Level and presses `choice`; the pill's words once it shows it, or what was there instead
  const pickEffort = async (scope, choice) => {
    const pill = `document.querySelector(${JSON.stringify(scope)} + ' [data-testid^="acp-model-selector"]')`;
    let p = null;
    for (let i = 0; i < 40 && !(p = await at(pill)); i++) await sleep(250);
    if (!p) return { ok: false, text: 'no pill' };
    let r = null;
    for (let round = 0; round < 3 && !r; round++) {
      await press(p);
      for (let i = 0; i < 12 && !(r = await at(row(choice))); i++) { const s = await at(row('thinking level')); if (s) await move(s); await sleep(250); }
    }
    if (!r) return { ok: false, text: 'not in the menu; pill: ' + String(await app.js(`((${pill}) || {}).outerHTML || ''`)).replace(/<svg.*?<\/svg>/g, '').slice(0, 400) };
    const hit = await app.js(`(() => { window.__toasts = []; if (!window.__tw) { window.__tw = new MutationObserver(() => document.querySelectorAll('.arco-message').forEach((m) => { const t = m.innerText.trim(); if (t && window.__toasts.indexOf(t) < 0) window.__toasts.push(t); })); window.__tw.observe(document.body, { childList: true, subtree: true }); } performance.clearResourceTimings(); const e = document.elementFromPoint(${r.x}, ${r.y}); return e ? e.className + ' | ' + (e.innerText || '').slice(0, 40) : ''; })()`);
    await move(r); await sleep(120); await press(r);
    let t = '';
    for (let i = 0; i < 40; i++) { await sleep(250); t = await app.js(`((${pill}) || {}).innerText || ''`); if (new RegExp(choice, 'i').test(t)) break; }
    const ok = new RegExp('\\b' + choice + '\\b', 'i').test(t);
    const why = ok ? '' : ' | pressed: ' + hit + ' | notices: ' + await app.js(`JSON.stringify(window.__toasts)`) + ' | calls: ' + await app.js(`performance.getEntriesByType('resource').map((e) => e.name.replace(/^.*?\\/api/, '/api') + ' ' + (e.responseStatus || '')).filter((n) => /config-options|ensure|session|hold/.test(n)).slice(0, 12).join(', ')`);
    return { ok, text: t.trim() + why };
  };
  const effortOf = (o) => { const e = ((o && o.config_options) || []).find((x) => x.category === 'thought_level'); return e ? e.current_value : null; };
  const hold = async (id) => {   // what AionDX's Stop leaves behind: the mark, and AionCore's hold
    await call('PUT', '/api/settings/client', { ['aiondx.dead.' + id]: { at: Date.now(), key: 'test' } });
    return call('POST', '/api/conversations/' + id + '/runtime/hold', { hold: true, stop: true });
  };
  const running = async (id) => { const c = await call('GET', '/api/conversations/' + id); return !!(c[1] && c[1].runtime && c[1].runtime.has_task); };
  let teamId = null;
  try {
    for (let i = 0; i < 60; i++) { if ((await app.js('!!window.__aionDx && !!window.__backendPort')) === true) break; await sleep(1000); }
    await app.overrideScript('aiondx-ui.js', UI);
    for (let i = 0; i < 60; i++) { await sleep(1000); if ((await app.js('window.__aionDx && window.__aionDx.build')) === WANT && (await app.js('!!window.__backendPort'))) break; }
    await app.firstRunDone();
    await app.js(`(() => { const s = document.createElement('style'); s.textContent = '.aiondx-welcome-backdrop,.aiondx-coach,.aiondx-whatsnew{display:none !important}'; document.head.appendChild(s); return 0; })()`);
    const as = await call('GET', '/api/assistants');
    const claude = (as[1] || []).filter((a) => a && a.enabled !== false && /claude/i.test(String((a.agent && (a.agent.acp_backend || a.agent.backend)) || a.name || '')));
    if (!claude.length) throw new Error('no Claude assistant in this profile');
    log('app up, build ' + WANT);
    // An agent a user stops has run, so AionCore has its catalog. A new profile has none until one has started: start one and wait for it.
    const c0 = await call('POST', '/api/conversations', { name: 'Catalog', assistant: { id: claude[0].id, locale: 'en-US', conversation_overrides: { model: 'sonnet' } }, extra: { workspace: root, custom_workspace: true } });
    let ready = null;
    for (let i = 0; i < 40 && !ready; i++) { const e = await call('POST', '/api/conversations/' + c0[1].id + '/runtime/ensure', {}); ready = ((e[1] && e[1].config_options) || []).find((o) => o.category === 'thought_level'); if (!ready) await sleep(1000); }
    if (!ready) throw new Error('the agent reported no effort choices in 40 s');
    log('effort choices: ' + ready.options.map((o) => o.value).join(' '));
    await sleep(2500);   // the catalog is written back in the background
    if (ONLY !== 'team') {
      const c = await call('POST', '/api/conversations', { name: 'Stopped effort probe', assistant: { id: claude[0].id, locale: 'en-US', conversation_overrides: { model: 'sonnet' } }, extra: { workspace: root, custom_workspace: true } });
      const id = c[1] && c[1].id;
      const e0 = await call('POST', '/api/conversations/' + id + '/runtime/ensure', {});   // it has run before, as a chat you stop has
      log('solo ' + id + ': effort ' + effortOf(e0[1]));
      const h = await hold(id);
      check('solo: held as a Stop holds it, no agent running', h[0] === 200 && !(await running(id)), JSON.stringify(h));
      await app.js(`location.hash = '#/conversation/${id}'; 0`);
      await sleep(3000);
      const want = effortOf(e0[1]) === 'low' ? 'medium' : 'low';
      const shown = await pickEffort('body', want);
      check('solo: an effort picked in the stopped chat shows on its pill', shown.ok, shown.text);
      const e1 = await call('POST', '/api/conversations/' + id + '/runtime/ensure', {});
      check('solo: AionCore has it, and still no agent was started', effortOf(e1[1]) === want && !(await running(id)), JSON.stringify([effortOf(e1[1]), await running(id)]));
      await call('PUT', '/api/settings/client', { ['aiondx.dead.' + id]: null });
      await call('POST', '/api/conversations/' + id + '/runtime/hold', { hold: false });
      const e2 = await call('POST', '/api/conversations/' + id + '/runtime/ensure', {});
      check('solo: started again, the agent runs with it', effortOf(e2[1]) === want && (await running(id)), JSON.stringify([e2[0], effortOf(e2[1])]));
    }
    if (ONLY !== 'solo') {
      const made = await call('POST', '/api/teams', { name: 'Stopped effort team', workspace: root, agents: [
        { assistant_id: claude[0].id, name: 'Lead', role: 'lead', model: 'sonnet' }, { assistant_id: claude[0].id, name: 'Worker', role: 'teammate', model: 'sonnet' }] });
      const team = made[1] || {};
      teamId = team.id;
      if (!teamId) throw new Error('no team: ' + JSON.stringify(made).slice(0, 300));
      const ms = team.assistants || team.agents || [];
      await app.js(`location.hash = '#/team/${teamId}'; 0`);
      await sleep(5000);
      for (const m of ms) await hold(m.conversation_id);
      await call('POST', '/api/teams/' + teamId + '/session', {});
      await sleep(1500);
      for (const m of ms) {
        const who = /lead/i.test(String(m.role)) ? 'the lead' : 'a teammate';
        const url = '/api/teams/' + teamId + '/conversations/' + m.conversation_id + '/config-options';
        const g = await call('GET', url);
        const want = effortOf(g[1]) === 'low' ? 'medium' : 'low';
        check('team, ' + who + ' stopped: its options can be read', g[0] === 200 && !!(g[1] && g[1].config_options && g[1].config_options.length), JSON.stringify(g).slice(0, 300));
        const shown = await pickEffort('[data-slot-id="' + m.slot_id + '"]', want);
        check('team, ' + who + ' stopped: an effort picked in its lane shows on its pill', shown.ok, shown.text);
        const g1 = await call('GET', url);
        check('team, ' + who + ': AionCore has it, and no agent was started', effortOf(g1[1]) === want && !(await running(m.conversation_id)), JSON.stringify([effortOf(g1[1]), await running(m.conversation_id)]));
      }
    }
  } catch (e) { check('no exception', false, e.stack); } finally {
    await app.close();
    try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* temp */ }
    log('\n' + pass + '/' + (pass + fail) + ' passed');
    process.exit(fail ? 1 : 0);
  }
})();
