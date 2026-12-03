'use strict';
// test-live-attach.js - an attachment goes with nothing typed (2026-12-03), in the real app: the staged build, a throwaway profile, the edited
// aiondx-ui.js, a two-member team with a Haiku lead. A small file is dropped onto the lead lane's message box with a real drag; the box must
// fill with "Attached: <name>", all of it selected, and Send must be on. Enter sends it: the lead's chat then holds that message with the file.
// The turn is stopped at once (one short Haiku turn at most). Output: .tmp\test-live-attach.out
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, sleep } = require('./live-app');

const OUT = path.join(__dirname, '..', '.tmp', 'test-live-attach.out');
const lines = [];
let pass = 0, fail = 0;
const log = (s) => { lines.push(String(s)); fs.writeFileSync(OUT, lines.join('\n') + '\n'); };
const check = (name, ok, detail) => { if (ok) pass++; else fail++; log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + String(detail).slice(0, 600) + ']')); };
const DIR = path.join(os.tmpdir(), 'aiondx-attach-test');
const FILE = path.join(DIR, 'field-notes.txt');
const WANT = (fs.readFileSync(path.join(__dirname, '..', 'patches', '0001-renderer-dx', 'aiondx-ui.js'), 'utf8').match(/var BUILD = '([^']+)'/) || [])[1];

(async () => {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(FILE, 'Notes for the test. Nothing in here matters.\n');
  const app = await launch({ port: 9617, profile: path.join(os.tmpdir(), 'aiondx-attach-profile'), deadlineMs: 270000 });
  let teamId = null, leadConv = null;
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
    await app.js(`(() => { const s = document.createElement('style'); s.textContent = '.aiondx-welcome-backdrop,.aiondx-coach,.aiondx-whatsnew{display:none !important}'; document.head.appendChild(s); return 0; })()`);
    const as = await call('GET', '/api/assistants');
    const claude = (as[1] || []).filter((a) => a && a.enabled !== false && /claude/i.test(String((a.agent && (a.agent.acp_backend || a.agent.backend)) || a.name || '')));
    if (!claude.length) throw new Error('no Claude assistant in this profile');
    const made = await call('POST', '/api/teams', { name: 'Attach probe', workspace: DIR, agents: [
      { assistant_id: claude[0].id, name: 'Lead', role: 'lead', model: 'haiku' }, { assistant_id: claude[0].id, name: 'Worker', role: 'teammate', model: 'haiku' }] });
    teamId = made[1] && made[1].id;
    const lead = ((made[1] && (made[1].assistants || made[1].agents)) || []).find((a) => /lead/i.test(String(a.role || '')));
    leadConv = lead && lead.conversation_id;
    log('team ' + made[0] + ' ' + teamId + ' lead chat ' + leadConv);
    if (!teamId || !lead) throw new Error('no team');
    await app.js(`location.hash = '#/team/${teamId}'; 0`);
    await sleep(8000);
    const lane = `[data-slot-id="${lead.slot_id}"]`;
    const p = await app.js(`(() => { const e = document.querySelector('${lane} .sendbox-panel'); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    check("the lead lane's message box is on screen", !!p, JSON.stringify(p));
    if (!p) throw new Error('no box');
    const data = { items: [], files: [FILE], dragOperationsMask: 1 };
    for (const type of ['dragEnter', 'dragOver', 'drop']) { await app.send('Input.dispatchDragEvent', { type, x: p.x, y: p.y, data }); await sleep(150); }
    let st = null;
    for (let i = 0; i < 20; i++) {
      await sleep(500);
      st = await app.js(`(() => { const t = document.querySelector('${lane} [data-testid="sendbox-input"]'); const ta = t && (t.tagName === 'TEXTAREA' ? t : t.querySelector('textarea'));
        const b = document.querySelector('${lane} [data-testid="sendbox-send-btn"]'); return ta ? { v: ta.value, s: ta.selectionStart, e: ta.selectionEnd, send: !!b && !b.disabled, chip: /field-notes\\.txt/.test(document.querySelector('${lane} .sendbox-panel').innerText) } : null; })()`);
      if (st && st.v) break;
    }
    log('box: ' + JSON.stringify(st));
    check('the file shows in the box', !!st && st.chip);
    check('with nothing typed, the box fills with "Attached: field-notes.txt", all of it selected', !!st && st.v === 'Attached: field-notes.txt' && st.s === 0 && st.e === st.v.length, JSON.stringify(st));
    check('and Send is on', !!st && st.send, JSON.stringify(st));
    await app.js(`(() => { const t = document.querySelector('${lane} [data-testid="sendbox-input"]'); const ta = t.tagName === 'TEXTAREA' ? t : t.querySelector('textarea'); ta.focus(); return 0; })()`);
    await app.key('Enter');
    let said = '';
    for (let i = 0; i < 30 && !/Attached: field-notes\.txt/.test(said); i++) {
      await sleep(1000);
      said = await app.js(`(async () => { const rs = await (await fetch('http://127.0.0.1:' + window.__backendPort + '/api/conversations/${leadConv}/messages?limit=20', { credentials: 'include' })).text(); return rs; })()`) || '';
    }
    check("Enter sends it: the lead's chat holds that message, with the file", /Attached: field-notes\.txt/.test(said) && /field-notes\.txt/.test(said), said.slice(0, 500));
    await call('POST', '/api/conversations/' + leadConv + '/cancel', {});
  } catch (e) { log('ERROR ' + (e && e.stack || e)); fail++; }
  finally {
    try { if (teamId) { await call('POST', '/api/teams/' + teamId + '/stop', {}); await call('DELETE', '/api/teams/' + teamId); } } catch (e) { /* closing anyway */ }
    await app.close();
    try { fs.rmSync(DIR, { recursive: true, force: true }); } catch (e) { /* left for the OS */ }
    log(pass + '/' + (pass + fail) + ' passed');
    process.exit(fail ? 1 : 0);
  }
})();
