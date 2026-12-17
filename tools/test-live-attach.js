'use strict';
// test-live-attach.js - an attachment goes with nothing typed (R-164), in the real app: the staged build (bundle patch 0021, AionCore with
// core-0027), a throwaway profile, the edited aiondx-ui.js, a two-member team with a Haiku lead and a plain Haiku chat. A small file is dropped
// onto each message box with a real drag; the box must stay empty (nothing is written into it) and Send must be on. Enter sends it: the chat
// then holds a message with the file and no words of ours. Each turn is stopped at once (one short Haiku turn at most).
// Output: .tmp\test-live-attach.out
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
  let teamId = null, leadConv = null, soloConv = null;
  const call = (method, url, body) => app.js(`(async () => {
      const csrf = window.__coreCsrfToken || ((document.cookie.match(/(?:^|;\\s*)aiondx-csrf-token=([^;]+)/) || document.cookie.match(/(?:^|;\\s*)aionui-csrf-token=([^;]+)/) || [])[1] || '');
      const r = await fetch('http://127.0.0.1:' + window.__backendPort + ${JSON.stringify(url)}, { method: ${JSON.stringify(method)}, credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': decodeURIComponent(csrf) }, body: ${body === undefined ? 'undefined' : JSON.stringify(JSON.stringify(body))} });
      let j = null; try { j = await r.json(); } catch (e) { /* none */ }
      return [r.status, j && j.data !== undefined ? j.data : j]; })()`);
  // Drag the file onto the box under `scope` (a lane, or '' for the page's one box), check the box stays empty with Send on, press Enter,
  // and read the chat's messages back from AionCore.
  const dropAndSend = async (where, scope, convId) => {
    const sel = (x) => (scope ? scope + ' ' : '') + x;
    const p = await app.js(`(() => { const e = document.querySelector('${sel('.sendbox-panel')}'); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    check(where + ': the message box is on screen', !!p, JSON.stringify(p));
    if (!p) return;
    const data = { items: [], files: [FILE], dragOperationsMask: 1 };
    for (const type of ['dragEnter', 'dragOver', 'drop']) { await app.send('Input.dispatchDragEvent', { type, x: p.x, y: p.y, data }); await sleep(150); }
    let st = null;
    for (let i = 0; i < 20; i++) {
      await sleep(500);
      st = await app.js(`(() => { const t = document.querySelector('${sel('[data-testid="sendbox-input"]')}'); const ta = t && (t.tagName === 'TEXTAREA' ? t : t.querySelector('textarea'));
        const b = document.querySelector('${sel('[data-testid="sendbox-send-btn"]')}'); return ta ? { v: ta.value, send: !!b && !b.disabled, chip: /field-notes\\.txt/.test(document.querySelector('${sel('.sendbox-panel')}').innerText) } : null; })()`);
      if (st && st.chip && st.send) break;
    }
    await sleep(1500);   // the page script used to write its line within half a second; give it longer to prove it no longer does
    st = Object.assign({}, st, await app.js(`(() => { const t = document.querySelector('${sel('[data-testid="sendbox-input"]')}'); const ta = t && (t.tagName === 'TEXTAREA' ? t : t.querySelector('textarea')); return { v: ta ? ta.value : null }; })()`));
    log(where + ' box: ' + JSON.stringify(st));
    // pictures of the box with the file in it, light and dark, for a look by eye (.tmp\attach-<where>-<theme>.png)
    const was = await app.js(`document.body.getAttribute('arco-theme') || 'light'`);
    for (const theme of ['light', 'dark']) {
      const r = await app.js(`(() => { document.documentElement.setAttribute('data-theme', '${theme}'); document.body.setAttribute('arco-theme', '${theme}');
        const e = document.querySelector('${sel('.sendbox-panel')}'); const b = e.getBoundingClientRect(); return { x: Math.max(0, b.left - 12), y: Math.max(0, b.top - 90), width: b.width + 24, height: b.height + 102 }; })()`);
      await sleep(400);
      const shot = await Promise.race([app.send('Page.captureScreenshot', { format: 'png', clip: Object.assign({ scale: 1 }, r) }), sleep(8000).then(() => null)]);
      if (shot && shot.result && shot.result.data) fs.writeFileSync(path.join(__dirname, '..', '.tmp', 'attach-' + where.replace(/\W+/g, '-') + '-' + theme + '.png'), Buffer.from(shot.result.data, 'base64'));
    }
    await app.js(`(() => { document.documentElement.setAttribute('data-theme', '${was}'); document.body.setAttribute('arco-theme', '${was}'); return 0; })()`);
    check(where + ': the file shows in the box', !!st && st.chip);
    check(where + ': the box stays empty, nothing is written into it', !!st && st.v === '', JSON.stringify(st));
    check(where + ': and Send is on', !!st && st.send, JSON.stringify(st));
    await app.js(`(() => { const t = document.querySelector('${sel('[data-testid="sendbox-input"]')}'); const ta = t.tagName === 'TEXTAREA' ? t : t.querySelector('textarea'); ta.focus(); return 0; })()`);
    await app.key('Enter');
    let mine = null, raw = '';
    for (let i = 0; i < 30 && !mine; i++) {
      await sleep(1000);
      raw = await app.js(`(async () => (await fetch('http://127.0.0.1:' + window.__backendPort + '/api/conversations/${convId}/messages?limit=20', { credentials: 'include' })).text())()`) || '';
      let list = [];
      try { const j = JSON.parse(raw); list = (j && (j.data && (j.data.items || j.data.messages || j.data))) || []; } catch (e) { /* not yet */ }
      if (!Array.isArray(list)) list = [];
      mine = list.find((m) => m && m.position === 'right' && /field-notes\.txt/.test(JSON.stringify(m.content))) || null;
    }
    const text = mine ? String((mine.content && (mine.content.content || mine.content.text)) || mine.content || '') : '';
    const words = text.split('[[AION_FILES]]')[0].trim();
    check(where + ': Enter sends it, and the chat holds a message with the file', !!mine, raw.slice(0, 500));
    check(where + ': and no words were added to it', !!mine && words === '', JSON.stringify(text).slice(0, 300));
    const err = await app.js(`Array.from(document.querySelectorAll('.arco-message')).map((m) => m.innerText).join(' | ')`);
    check(where + ': no error notice', !/must not be empty|error/i.test(err || ''), err);
  };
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
    await dropAndSend('the team lead lane', lane, leadConv);
    await call('POST', '/api/conversations/' + leadConv + '/cancel', {});
    // a plain chat (the ordinary send route, where AionCore used to refuse a message with no words)
    const conv = await call('POST', '/api/conversations', { name: 'Attach probe chat', assistant: { id: claude[0].id, locale: 'en-US', conversation_overrides: { model: 'haiku' } }, extra: { workspace: DIR, custom_workspace: true } });
    soloConv = conv[1] && conv[1].id;
    log('chat ' + conv[0] + ' ' + soloConv);
    if (soloConv) {
      await app.js(`location.hash = '#/conversation/${soloConv}'; 0`);
      await sleep(5000);
      await dropAndSend('a plain chat', '', soloConv);
      await call('POST', '/api/conversations/' + soloConv + '/cancel', {});
    } else check('a plain chat could be made for the test', false, JSON.stringify(conv));
  } catch (e) { log('ERROR ' + (e && e.stack || e)); fail++; }
  finally {
    try { if (teamId) { await call('POST', '/api/teams/' + teamId + '/stop', {}); await call('DELETE', '/api/teams/' + teamId); } } catch (e) { /* closing anyway */ }
    try { if (soloConv) await call('DELETE', '/api/conversations/' + soloConv); } catch (e) { /* closing anyway */ }
    await app.close();
    try { fs.rmSync(DIR, { recursive: true, force: true }); } catch (e) { /* left for the OS */ }
    log(pass + '/' + (pass + fail) + ' passed');
    process.exit(fail ? 1 : 0);
  }
})();
