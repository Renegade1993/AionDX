'use strict';
// test-live-model-pick.js - a model and an effort picked in a chat whose agent is not running take at once (2026-12-13). The picker waits on
// runtime/ensure before every pick, and AionDX held that call for a chat whose agent was not running, so the picker spun until the next
// message. The staged app, a throwaway profile, the edited aiondx-ui.js:
//   1. a new Haiku chat that has never run (its start is held): its model pill is pressed with a real mouse, Sonnet is picked, then an effort;
//   2. a Haiku chat stopped with AionUi's Stop in the middle of a command: Sonnet is picked straight away, on the same page.
// Each pick must show on the pill with no spinner left, and AionCore must report the new value. Spends one short Haiku turn.
// Output: .tmp\test-live-model-pick.out
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, sleep } = require('./live-app');

const OUT = path.join(__dirname, '..', '.tmp', 'test-live-model-pick.out');
const lines = [];
let pass = 0, fail = 0;
const log = (s) => { lines.push(String(s)); fs.writeFileSync(OUT, lines.join('\n') + '\n'); };
const check = (name, ok, detail) => { if (ok) pass++; else fail++; log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + String(detail).slice(0, 600) + ']')); };
const DIR = path.join(os.tmpdir(), 'aiondx-modelpick-work');
const WANT = (fs.readFileSync(path.join(__dirname, '..', 'patches', '0001-renderer-dx', 'aiondx-ui.js'), 'utf8').match(/var BUILD = '([^']+)'/) || [])[1];
const PILL = '[data-testid="acp-model-selector"], [data-testid="acp-model-selector-warmup"], [data-testid="acp-model-selector-loading"]';

(async () => {
  fs.mkdirSync(DIR, { recursive: true });
  const app = await launch({ port: 9619, profile: path.join(os.tmpdir(), 'aiondx-modelpick-profile'), deadlineMs: 290000 });
  const made = [];
  const call = (method, url, body) => app.js(`(async () => {
      const csrf = window.__coreCsrfToken || ((document.cookie.match(/(?:^|;\\s*)aiondx-csrf-token=([^;]+)/) || document.cookie.match(/(?:^|;\\s*)aionui-csrf-token=([^;]+)/) || [])[1] || '');
      const r = await fetch('http://127.0.0.1:' + window.__backendPort + ${JSON.stringify(url)}, { method: ${JSON.stringify(method)}, credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': decodeURIComponent(csrf) }, body: ${body === undefined ? 'undefined' : JSON.stringify(JSON.stringify(body))} });
      let j = null; try { j = await r.json(); } catch (e) { /* none */ }
      return [r.status, j && j.data !== undefined ? j.data : j]; })()`);
  const at = (expr) => app.js(`(() => { const e = ${expr}; if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const press = async (p) => { for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1 }); };
  const hover = (p) => app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
  // a row of the open dropdown whose text starts with `word` (a submenu title or an item)
  const row = (word) => `[...document.querySelectorAll('.arco-dropdown-menu-item, .arco-dropdown-menu-pop-header, .arco-menu-item, .arco-menu-pop-header')]
    .filter((e) => e.offsetParent !== null).find((e) => (e.innerText || '').trim().toLowerCase().startsWith(${JSON.stringify(word.toLowerCase())}))`;
  const pillText = () => app.js(`(() => { const p = document.querySelector('${PILL}'); return p ? p.getAttribute('data-testid') + ' | ' + (p.innerText || '').trim() + ' | spin ' + !!p.querySelector('.arco-icon-loading, .arco-spin, [class*="loading"]') : null; })()`);
  // Press the pill, open the "Model" or "Effort" submenu when there is one, pick `choice`; true when the row was pressed.
  const pick = async (sub, choice) => {
    let p = null;
    for (let i = 0; i < 40 && !(p = await at(`document.querySelector('[data-testid="acp-model-selector"]')`)); i++) {
      const any = await at(`document.querySelector('${PILL}')`);
      if (any && i % 5 === 0) await press(any);   // a held chat's pill: a press starts its agent, so its options load
      await sleep(1000);
    }
    log('pill before ' + sub + ': ' + await pillText());
    if (!p) return false;
    await press(p);
    let r = null;
    for (let i = 0; i < 20 && !(r = await at(row(choice))); i++) {
      const s = await at(row(sub));
      if (s) await hover(s);
      await sleep(300);
    }
    if (!r) { log('menu rows: ' + await app.js(`[...document.querySelectorAll('.arco-dropdown-menu-item, .arco-dropdown-menu-pop-header, .arco-menu-item, .arco-menu-pop-header')].map((e) => (e.innerText || '').trim().split('\\n')[0]).join(' / ')`)); return false; }
    await hover(r);
    await sleep(150);
    await press(r);
    return true;
  };
  // The pill shows `want` with no spinner, within 30 seconds of the pick.
  const settled = async (want) => {
    let t = '';
    for (let i = 0; i < 60; i++) { await sleep(500); t = await pillText() || ''; if (new RegExp(want, 'i').test(t) && / spin false$/.test(t) && /^acp-model-selector \|/.test(t)) return [true, t, i / 2]; }
    return [false, t, 30];
  };
  const options = async (convId) => {
    const e = await call('POST', '/api/conversations/' + convId + '/runtime/ensure', {});
    const o = (e[1] && e[1].config_options) || [];
    log('options: ' + o.map((x) => x.id + '/' + x.category + '=' + x.current_value).join(', '));
    const f = (cat) => o.find((x) => x.category === cat || x.id === cat);
    const eff = o.find((x) => x.category === 'thought_level' || /effort|thought|thinking/i.test(String(x.id)));
    return { model: f('model') && f('model').current_value, effort: eff && eff.current_value };
  };
  try {
    for (let i = 0; i < 60; i++) { if ((await app.js('!!window.__aionDx && !!window.__backendPort')) === true) break; await sleep(1000); }
    await app.overrideScript('aiondx-ui.js', path.join(__dirname, '..', 'patches', '0001-renderer-dx', 'aiondx-ui.js'));
    for (let i = 0; i < 60; i++) { await sleep(1000); if ((await app.js('window.__aionDx && window.__aionDx.build')) === WANT && (await app.js('!!window.__backendPort'))) break; }
    log('build ' + await app.js('window.__aionDx && window.__aionDx.build'));
    await app.js(`(() => { const s = document.createElement('style'); s.textContent = '.aiondx-welcome-backdrop,.aiondx-coach,.aiondx-whatsnew{display:none !important}'; document.head.appendChild(s); return 0; })()`);
    const as = await call('GET', '/api/assistants');
    const claude = (as[1] || []).filter((a) => a && a.enabled !== false && /claude/i.test(String((a.agent && (a.agent.acp_backend || a.agent.backend)) || a.name || '')));
    if (!claude.length) throw new Error('no Claude assistant in this profile');
    const newChat = async (name) => {
      const c = await call('POST', '/api/conversations', { name, assistant: { id: claude[0].id, locale: 'en-US', conversation_overrides: { model: 'haiku' } }, extra: { workspace: DIR, custom_workspace: true } });
      const id = c[1] && c[1].id;
      if (id) made.push(id);
      return id;
    };

    // 1. a chat that has never run
    const cold = await newChat('Model pick probe (never run)');
    log('cold chat ' + cold);
    await app.js(`location.hash = '#/conversation/${cold}'; 0`);
    let held = null;
    for (let i = 0; i < 20 && held !== cold; i++) { await sleep(500); held = await app.js(`document.documentElement.getAttribute('data-aiondx-held')`); }
    check('a chat that has never run: opening it does not start its agent (the start is held)', held === cold, held);
    check('its model pill can be pressed and Sonnet picked', await pick('model', 'sonnet'));
    let s = await settled('sonnet');
    log('pill after: ' + s[1] + ' (' + s[2] + ' s)');
    check('the pill shows Sonnet, no spinner left, without a message being sent', s[0], s[1]);
    const effortsBefore = await options(cold);
    const effortTo = effortsBefore.effort === 'low' ? 'medium' : 'low';
    check('AionCore reports the model as Sonnet', /sonnet/i.test(String(effortsBefore.model)), JSON.stringify(effortsBefore));
    check('and an effort can be picked the same way (Thinking Level)', await pick('thinking level', effortTo));
    s = await settled(effortTo);
    check('the pill shows the effort, no spinner left', s[0], s[1]);
    const after1 = await options(cold);
    check('AionCore reports the effort', String(after1.effort).toLowerCase() === effortTo, JSON.stringify(after1));
    const msgs1 = await call('GET', '/api/conversations/' + cold + '/messages?limit=10');
    const sentAny = JSON.stringify(msgs1[1] || '').indexOf('"position":"right"') >= 0;
    check('nothing was sent to the chat for it', !sentAny);

    // 2. a chat stopped in the middle of a command, then a pick on the same page
    const run = await newChat('Model pick probe (stopped)');
    log('stopped chat ' + run);
    await app.js(`location.hash = '#/conversation/${run}'; 0`);
    await sleep(3000);
    await call('POST', '/api/conversations/' + run + '/messages', { content: 'Run this shell command and wait for it: ping -n 60 127.0.0.1. Then reply with just: done.' });
    let busy = false;
    for (let i = 0; i < 60 && !busy; i++) { await sleep(1000); const g = await call('GET', '/api/conversations/' + run); busy = !!(g[1] && g[1].runtime && g[1].runtime.is_processing); }
    check('the second chat is working on a command', busy);
    let stopAt = null;
    for (let i = 0; i < 20 && !stopAt; i++) { await sleep(500); stopAt = await at(`document.querySelector('.sendbox-stop-button, .aiondx-stop-wrap:not(.aiondx-solo-bolt-wrap) button')`); }
    if (!stopAt) log('no Stop; messages: ' + JSON.stringify((await call('GET', '/api/conversations/' + run + '/messages?limit=8'))[1]).slice(0, 1500));
    check("AionUi's Stop is on screen", !!stopAt);
    if (stopAt) await press(stopAt);
    let idle = false, rt = null;
    for (let i = 0; i < 30 && !idle; i++) { await sleep(1000); const g = await call('GET', '/api/conversations/' + run); rt = g[1] && g[1].runtime; idle = !!rt && !rt.is_processing; }
    log('after Stop: ' + JSON.stringify(rt));
    check('Stop stops it', idle, JSON.stringify(rt));
    await sleep(2000);
    check('straight after the Stop, Sonnet can be picked', await pick('model', 'sonnet'));
    s = await settled('sonnet');
    log('pill after: ' + s[1] + ' (' + s[2] + ' s)');
    check('the pill shows Sonnet, no spinner left, without a message being sent', s[0], s[1]);
    const after2 = await options(run);
    check('AionCore reports the model as Sonnet', /sonnet/i.test(String(after2.model)), JSON.stringify(after2));
    for (const theme of ['light', 'dark']) {
      await app.js(`(() => { document.documentElement.setAttribute('data-theme', '${theme}'); document.body.setAttribute('arco-theme', '${theme}'); return 0; })()`);
      await sleep(400);
      const shot = await Promise.race([app.send('Page.captureScreenshot', { format: 'png' }), sleep(8000).then(() => null)]);
      if (shot && shot.result && shot.result.data) fs.writeFileSync(path.join(__dirname, '..', '.tmp', 'model-pick-' + theme + '.png'), Buffer.from(shot.result.data, 'base64'));
    }
  } catch (e) { log('ERROR ' + (e && e.stack || e)); fail++; }
  finally {
    for (const id of made) { try { await call('POST', '/api/conversations/' + id + '/cancel', {}); await call('DELETE', '/api/conversations/' + id); } catch (e) { /* closing anyway */ } }
    await app.close();
    try { fs.rmSync(DIR, { recursive: true, force: true }); } catch (e) { /* left for the OS */ }
    log(pass + '/' + (pass + fail) + ' passed');
    process.exit(fail ? 1 : 0);
  }
})();
