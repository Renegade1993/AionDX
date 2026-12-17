'use strict';
// test-live-maketeam.js - "Make this a team" through its real dialog, in the staged app with the edited aiondx-ui.js, a throwaway profile
// and one Claude chat (nothing is sent, so nothing is spent). The dialog's name must be the one typed (not the suggested one), the team
// must be the chat made its lead with that name, and its page must offer a way to add members. Output: .tmp\test-live-maketeam.out,
// pictures .tmp\maketeam-dialog.png and .tmp\maketeam-team.png
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, sleep } = require('./live-app');

const OUT = path.join(__dirname, '..', '.tmp', 'test-live-maketeam.out');
const lines = [];
let pass = 0, fail = 0;
const log = (s) => { lines.push(String(s)); fs.writeFileSync(OUT, lines.join('\n') + '\n'); };
const check = (name, ok, detail) => { if (ok) pass++; else fail++; log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + detail + ']')); };
const WORK = path.join(os.tmpdir(), 'aiondx-maketeam-work');
const WANT = (fs.readFileSync(path.join(__dirname, '..', 'patches', '0001-renderer-dx', 'aiondx-ui.js'), 'utf8').match(/var BUILD = '([^']+)'/) || [])[1];
const TYPED = 'Typed By The User';

(async () => {
  fs.mkdirSync(WORK, { recursive: true });
  const app = await launch({ port: 9635, profile: path.join(os.tmpdir(), 'aiondx-maketeam-profile'), deadlineMs: 300000 });
  let teamId = null, chatId = null;
  const call = (method, url, body) => app.js(`(async () => {
      const csrf = window.__coreCsrfToken || ((document.cookie.match(/(?:^|;\\s*)aiondx-csrf-token=([^;]+)/) || document.cookie.match(/(?:^|;\\s*)aionui-csrf-token=([^;]+)/) || [])[1] || '');
      const r = await fetch('http://127.0.0.1:' + window.__backendPort + ${JSON.stringify(url)}, { method: ${JSON.stringify(method)}, credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': decodeURIComponent(csrf) }, body: ${body === undefined ? 'undefined' : JSON.stringify(JSON.stringify(body))} });
      let j = null; try { j = await r.json(); } catch (e) { /* none */ }
      return [r.status, j && j.data !== undefined ? j.data : j]; })()`);
  const shot = async (name) => { try { fs.writeFileSync(path.join(__dirname, '..', '.tmp', name), Buffer.from((await app.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); } catch (e) { log('no picture ' + name); } };
  try {
    for (let i = 0; i < 60; i++) { if ((await app.js('!!window.__aionDx && !!window.__backendPort')) === true) break; await sleep(1000); }
    await app.overrideScript('aiondx-ui.js', path.join(__dirname, '..', 'patches', '0001-renderer-dx', 'aiondx-ui.js'));
    for (let i = 0; i < 60; i++) { await sleep(1000); if ((await app.js('window.__aionDx && window.__aionDx.build')) === WANT && (await app.js('!!window.__backendPort'))) break; }
    log('build ' + await app.js('window.__aionDx && window.__aionDx.build'));
    await app.firstRunDone();   // the first-run setup and its one page reload, before anything is made
    await app.js(`(() => { const s = document.createElement('style'); s.textContent = '.aiondx-welcome-backdrop,.aiondx-coach,.aiondx-whatsnew{display:none !important}'; document.head.appendChild(s); return 0; })()`);
    let claude = [];
    for (let i = 0; i < 40; i++) {
      const as = await call('GET', '/api/assistants');
      claude = (as[1] || []).filter((a) => a && a.enabled !== false && /claude/i.test(String((a.agent && (a.agent.acp_backend || a.agent.backend)) || a.name || '')));
      if (claude.length) break;
      await sleep(1000);
    }
    if (!claude.length) throw new Error('no Claude assistant in this profile');
    const cr = await call('POST', '/api/conversations', { name: 'TEP Team Leader', assistant: { id: claude[0].id, locale: 'en-US' }, extra: { workspace: WORK, custom_workspace: true } });
    chatId = cr[1] && cr[1].id;
    log('chat ' + cr[0] + ' ' + chatId);
    if (!chatId) throw new Error('no chat');
    await app.js(`location.hash = '#/conversation/${chatId}'; 0`);
    await sleep(6000);
    log('actions: ' + JSON.stringify(await app.js(`window.__aionDx.menuActionIds('c:${chatId}')`)));
    // the real way: right-click the chat in the sidebar, press "Make this a team…"
    const at = await app.js(`(() => { const e = [...document.querySelectorAll('.chat-history__item-name')].filter((x) => /TEP Team Leader/.test(x.textContent || ''))[0]; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!at) throw new Error('the chat is not in the sidebar');
    for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'right', clickCount: 1 });
    await sleep(800);
    const line = await app.js(`(() => { const e = [...document.querySelectorAll('.arco-dropdown-menu-item')].filter((x) => /Make this a team/.test(x.textContent || ''))[0]; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!line) throw new Error('the menu has no Make this a team line');
    for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, x: line.x, y: line.y, button: 'left', clickCount: 1 });
    await sleep(1200);
    const dlg = await app.js(`(() => { const i = document.querySelector('[data-testid="aiondx-group-name"]'); const t = document.querySelector('.aiondx-gdlg-title'); return i ? { title: t && t.textContent, value: i.value, focused: document.activeElement === i } : null; })()`);
    log('dialog: ' + JSON.stringify(dlg));
    check('the dialog opens with a suggested name, its text selected', !!dlg && /team/i.test(String(dlg.value)) && dlg.focused, JSON.stringify(dlg));
    await shot('maketeam-dialog.png');
    // typed key by key, as a person types: the first key replaces the selected suggestion
    log('focus before typing: ' + JSON.stringify(await app.js(`(() => { const a = document.activeElement; return a ? a.tagName + '.' + String(a.className).slice(0, 40) + ' ' + (a.getAttribute('data-testid') || '') : null; })()`)));
    for (const ch of TYPED) await app.key(ch);
    await sleep(200);
    const typedVal = await app.js(`(() => { const i = document.querySelector('[data-testid="aiondx-group-name"]'); return i ? i.value : null; })()`);
    log('typed value: ' + JSON.stringify(typedVal));
    check('what is typed lands in the name box', typedVal === TYPED, JSON.stringify(typedVal));
    const okAt = await app.js(`(() => { const b = document.querySelector('[data-testid="aiondx-group-ok"]'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (okAt) for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, x: okAt.x, y: okAt.y, button: 'left', clickCount: 1 });
    else await app.key('Enter');
    await sleep(4000);
    const tl = await call('GET', '/api/teams');
    const mine = (tl[1] || []).find((t) => (t.assistants || t.agents || []).some((a) => a.conversation_id === chatId));
    teamId = mine && mine.id;
    log('team: ' + JSON.stringify(mine && { id: mine.id, name: mine.name, n: (mine.assistants || mine.agents || []).length }));
    check('the team is named what was typed', !!mine && mine.name === TYPED, JSON.stringify(mine && mine.name));
    check('the chat leads it, with no one else yet', !!mine && (mine.assistants || mine.agents || []).length === 1, '');
    log('hash ' + await app.js('location.hash'));
    // the chat list after the conversion: the chat must not stay as a separate chat entry beside its team (a request of 2026-12-04:
    // an orphan single-agent chat was left behind)
    const orphan = async () => app.js(`[...document.querySelectorAll('.chat-history__item')].filter((e) => /TEP Team Leader/.test(e.textContent || '')).length`);
    const teamRows = async () => app.js(`[...document.querySelectorAll('[data-testid^="team-icon-"], [data-testid^="team-item-"], .team-history__item')].map((e) => (e.textContent || '').trim().slice(0, 40)).filter((s) => s)`);
    await sleep(2500);
    const o1 = await orphan();
    log('chat entries still named for the chat, 2.5 s after: ' + o1 + '; team rows: ' + JSON.stringify(await teamRows()));
    await sleep(8000);
    const o2 = await orphan();
    log('and 10.5 s after: ' + o2);
    check('no separate chat entry is left beside the new team', o2 === 0, String(o2));
    await shot('maketeam-sidebar.png');
    await sleep(5000);
    const ui = await app.js(`(() => ({ hash: location.hash, buttons: [...document.querySelectorAll('button,[role=button],[data-testid]')].map((b) => (b.getAttribute('data-testid') || '') + '|' + (b.getAttribute('aria-label') || '') + '|' + (b.textContent || '').trim().slice(0, 30)).filter((s) => /add|member|agent|plus|team|lead/i.test(s)).slice(0, 40), svgPlus: !!document.querySelector('.i-icon-plus, [class*="plus"]') }))()`);
    log('team page: ' + JSON.stringify(ui));
    await shot('maketeam-team.png');
    // can members be added from the converted team's page?
    const addState = () => app.js(`(() => { const b = document.querySelector('[data-testid="team-tab-add-member"]'); return b ? { disabled: !!b.disabled, text: (b.textContent || '').trim() } : null; })()`);
    const add1 = await addState();
    log('add member on the converted team: ' + JSON.stringify(add1));
    check('the converted team\'s page offers Add member, enabled', !!add1 && !add1.disabled, JSON.stringify(add1));
    // the same page for a team made the usual way, to compare
    const cr2 = await call('POST', '/api/teams', { name: 'Usual team', workspace: WORK, agents: [{ assistant_id: claude[0].id, name: 'Lead', role: 'lead', model: 'haiku' }] });
    const usual = cr2[1] && cr2[1].id;
    if (usual) {
      await app.js(`location.hash = '#/team/${usual}'; 0`);
      await sleep(7000);
      const add2 = await addState();
      log('add member on a usual team: ' + JSON.stringify(add2));
      await call('POST', '/api/teams/' + usual + '/dissolve', {});
    }
    // the sidebar menu of the chat that now leads a team
    await app.js(`location.hash = '#/conversation/${chatId}'; 0`);
    await sleep(3000);
    const leadIds = await app.js(`window.__aionDx.menuActionIds('c:${chatId}')`);
    log('menu actions for the chat that leads a team: ' + JSON.stringify(leadIds) + ' and as a team: ' + JSON.stringify(await app.js(`window.__aionDx.menuActionIds('t:${teamId}')`)));
    check('the chat that leads a team is not offered Make this a team again, but its team page and the way back', leadIds.includes('openteam') && leadIds.includes('dissolve') && !leadIds.includes('maketeam'), JSON.stringify(leadIds));
    const landed = await app.js('location.hash');
    check('the lead chat\'s own page opens its team page, with Add member', landed === '#/team/' + teamId && !!(await addState()), landed);
    const conv = await call('GET', '/api/conversations/' + chatId);
    log('chat extra team keys: ' + JSON.stringify({ teamId: conv[1] && conv[1].extra && conv[1].extra.teamId, role: conv[1] && conv[1].extra && conv[1].extra.role, mcp: !!(conv[1] && conv[1].extra && conv[1].extra.team_mcp_stdio_config) }));
  } catch (e) { log('ERROR ' + (e && e.stack || e)); fail++; }
  finally {
    try { if (teamId) { await call('POST', '/api/teams/' + teamId + '/dissolve', {}); } if (chatId) await call('DELETE', '/api/conversations/' + chatId); } catch (e) { /* closing anyway */ }
    await app.close();
    log(pass + '/' + (pass + fail) + ' passed');
    process.exit(fail ? 1 : 0);
  }
})();
