#!/usr/bin/env node
/**
 * test-live-agent-asks.js - an agent's request to make or end a team, in the real built app: a hidden desktop, a throwaway profile. The
 * request is written the way the `aiondx` tool writes it, the window asks, and only a yes changes something. No agent is started.
 *   node tools\test-live-agent-asks.js [--stage <absolute stage>] [--page <aiondx-ui.js to put over the built one>]
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, sleep } = require(process.env.AIONDX_LIVE_APP || './live-app');
const arg = (name) => { const at = process.argv.indexOf('--' + name); return at > 0 ? process.argv[at + 1] : undefined; };

let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + String(detail).slice(0, 500) + ']')); };

(async () => {
  let app = null;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-agentasks-'));
  try {
    app = await launch({ port: 9717, stage: arg('stage'), profile: path.join(work, 'profile'), deadlineMs: 240000 });
    const up = async () => { for (let i = 0; i < 60; i++) { if ((await app.js('!!window.__aionDx && !!window.__backendPort && !!document.querySelector(".layout-content")')) === true) return; await sleep(500); } };
    await up();
    await app.firstRunDone();
    if (arg('page')) { await app.overrideScript('aiondx-ui.js', path.resolve(arg('page'))); await sleep(1500); await up(); }
    const call = (method, url, body) => app.js(`(async () => {
      const r = await fetch('http://127.0.0.1:' + window.__backendPort + ${JSON.stringify(url)}, { method: ${JSON.stringify(method)}, credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': window.__coreCsrfToken || '' }, body: ${body === undefined ? 'undefined' : JSON.stringify(JSON.stringify(body))} });
      let j = null; try { j = await r.json(); } catch (e) { /* none */ }
      return { status: r.status, data: j && j.data !== undefined ? j.data : j }; })()`);
    const until = async (what, ms) => { let v; for (const end = Date.now() + ms; Date.now() < end; await sleep(300)) { v = await what(); if (v) return v; } return v; };
    const box = () => app.js(`(document.querySelector('[data-testid="aiondx-agent-ask"]') || {}).innerText || ''`);
    const press = async (id) => {
      const at = await app.js(`(() => { const r = document.querySelector('[data-testid="aiondx-agent-ask-${id}"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', Object.assign({ type, button: 'left', clickCount: 1 }, at));
    };
    let n = 0;
    // like the tool: write the request, read the answer, clear it
    const ask = async (request) => {
      const id = 'live' + (++n), key = 'aiondx.accounts.res.' + id;
      await call('PUT', '/api/settings/client', { ['aiondx.accounts.req.' + id]: Object.assign({ at: Date.now(), self: true, member: false }, request) });
      const text = await until(async () => { const r = await call('GET', '/api/settings/client?keys=' + key); return r.data && r.data[key] && r.data[key].text; }, 20000);
      await call('PUT', '/api/settings/client', { [key]: null });
      return text || '';
    };
    const assistants = await until(async () => { const l = ((await call('GET', '/api/assistants')).data || []).filter((a) => a && a.enabled !== false && /claude/i.test(String(a.name))); return l.length && l; }, 30000);
    const conv = (await call('POST', '/api/conversations', { name: 'Site work', assistant: { id: assistants[0].id, locale: 'en-US' }, extra: { workspace: work, custom_workspace: true } })).data;
    const team = async () => ((await call('GET', '/api/teams')).data || [])[0];

    const make = { op: 'maketeam', conv: conv.id, kind: 'conv', team: '', slot: '', name: 'Site team' };
    const told = await ask(make);
    const q1 = await box();
    check('the window asks before a team is made, and answers the agent within its 20 seconds', /^Not done yet: AionDX is asking the user now/.test(told) && /The chat "Site work" would lead a new team named "Site team"/.test(q1), JSON.stringify([told, q1]));
    await sleep(5000);
    check('nothing is made while the question is open', !(await team()));
    await press('no');
    await sleep(5000);
    check('a no makes nothing', !(await team()) && !(await box()));
    await ask(Object.assign({ asks: true }, make));
    await sleep(1200);
    await press('yes');
    const made = await until(team, 20000);
    check('a yes makes the team, with this chat as its lead', made && made.name === 'Site team' && (made.assistants || made.agents)[0].conversation_id === conv.id, JSON.stringify(made));

    // moving a chat: the account is an entry in this profile's settings only, nobody is signed in to it, and no agent runs
    const saved = async (key) => { const r = await call('GET', '/api/settings/client?keys=' + key); return r.data && r.data[key]; };
    const had = (await saved('aiondx.accounts')) || {};
    await call('PUT', '/api/settings/client', { 'aiondx.accounts': Object.assign({ v: 1 }, had, { accounts: (had.accounts || []).concat([{ id: 'live-second', label: 'Second', added: true }]), at: Date.now() }) });
    const solo = (await call('POST', '/api/conversations', { name: 'Letters', assistant: { id: assistants[0].id, locale: 'en-US' }, extra: { workspace: work, custom_workspace: true } })).data;
    const pick = 'aiondx.agent.conv.' + solo.id, move = { op: 'move', conv: solo.id, kind: 'conv', team: '', slot: '', to: 'Claude Code (Second)' };
    const heard = await until(async () => { const t = await ask(move); return /^Not done yet/.test(t) && t; }, 30000);   // the page reads the new account at its next look at the settings
    const q3 = await box();
    check('the window asks before a chat moves to another account, and says what goes there', !!heard && /The chat "Letters" would go on with Claude Code \(Second\)\./.test(q3) && /goes to that account and its organization/.test(q3) && !(await saved(pick)), JSON.stringify([heard, q3]));
    await sleep(1200);
    await press('no');
    await sleep(3000);
    check('a no moves nothing', !(await saved(pick)) && !(await box()));
    await ask(move);
    await sleep(1200);
    await press('yes');
    const now = await until(() => saved(pick), 20000);
    check('a yes moves it', now && now.agent === 'live-second' && !(await box()), JSON.stringify(now));

    const member = (await call('POST', '/api/teams/' + made.id + '/agents', { assistant_id: assistants[0].id, name: 'Helper', role: 'teammate', model: '' })).data;
    const end = { op: 'dissolve', conv: conv.id, kind: 'team', team: made.id, slot: (made.assistants || made.agents)[0].slot_id, asks: false, leave: ['Helper'], left: 'delete' };
    await ask(end);
    const q2 = await box();
    check('ending a team asks even if the agent needn\'t, and says which chat is deleted', /Helper\s+Its chat is deleted with its history, for good/.test(q2) && /End it and delete 1 chat/.test(q2), q2);
    await sleep(1200);
    await press('no');
    await sleep(5000);
    check('a no leaves the team and the member\'s chat', !!(await team()) && (await call('GET', '/api/conversations/' + member.conversation_id)).status === 200);
    await ask(end);
    await sleep(1200);
    await press('yes');
    await until(async () => !(await team()), 20000);
    await sleep(1500);
    check('a yes ends the team, deletes that chat and keeps the lead\'s', !(await team()) && (await call('GET', '/api/conversations/' + member.conversation_id)).status === 404 && (await call('GET', '/api/conversations/' + conv.id)).status === 200);
  } catch (e) { check('the test ran', false, e && e.stack || e); } finally {
    if (app) await app.close();
    try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch (e) { console.log('left behind: ' + work); }
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
