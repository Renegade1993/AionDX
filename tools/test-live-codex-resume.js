#!/usr/bin/env node
/**
 * test-live-codex-resume.js - core-0032 (R-177) in the real built app, on a hidden desktop and in a throwaway profile: a ChatGPT (Codex) chat
 * answers, its agent is stopped, and it is woken twice more. Each wake starts Codex once and resumes the thread with `excludeTurns`, so the
 * chat gets no "Full-history hydration is deprecated" notice, and the agent still knows what was said before (the thread is resumed, not
 * started fresh). Three short turns on this PC's own ChatGPT sign-in. The staged app must carry AionDX's AionCore
 * (tools\build-release.ps1 -AionDxCore). When ChatGPT's plan is at its usage limit the turns fail; the test then checks the other half of
 * core-0032 instead: the chat shows ChatGPT's own words and AionCore does not restart Codex to retry.
 *   node tools\test-live-codex-resume.js [--stage DIR]
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { launch, sleep } = require('./live-app');

let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + String(detail).slice(0, 700) + ']')); };
const arg = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : undefined; };
const WORK = path.join(os.tmpdir(), 'aiondx-codexresume-work');
const PROFILE = path.join(os.tmpdir(), 'aiondx-codexresume-profile');
const CODE = 'heron' + String(1000 + Math.floor(Math.random() * 9000));
const deadline = setTimeout(() => { console.log('DEADLINE'); process.exit(2); }, 1500000);

// the chat's rows, read from the profile's database (read-only)
function rows(cid, since) {
  const db = new DatabaseSync(path.join(PROFILE, 'aionui', 'aiondx-backend.db'), { readOnly: true, timeout: 30000 });
  try { return db.prepare('SELECT type, position, status, content, created_at FROM messages WHERE conversation_id = ? AND created_at > ? ORDER BY created_at, id').all(cid, since || 0); }
  finally { db.close(); }
}
const textOf = (r) => { try { const j = JSON.parse(r.content); return typeof j === 'string' ? j : String(j.content || j.text || r.content); } catch (e) { return String(r.content); } };
// every line of AionCore's log in the profile that says Codex's app-server started (one per start: the first, then one per wake). The app's
// own log copies AionCore's lines, so only the .aioncore.log is counted (a first run counted each start twice).
function starts() {
  let n = 0;
  const walk = (d) => { let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const e of es) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (/\.aioncore\.log$/.test(e.name)) n += (fs.readFileSync(f, 'utf8').match(/starting Codex app-server/g) || []).length; } };
  walk(path.join(PROFILE, 'logs'));
  return n;
}

(async () => {
  let app = null, cid = null, call = null;
  try {
    fs.mkdirSync(WORK, { recursive: true });
    app = await launch({ port: 9611, profile: PROFILE, deadlineMs: 1400000, stage: arg('--stage') || undefined });
    for (let i = 0; i < 60; i++) { if ((await app.js('!!window.__aionDx && !!window.__backendPort')) === true) break; await sleep(1000); }
    call = (method, url, body) => app.js(`(async () => {
      const csrf = window.__coreCsrfToken || ((document.cookie.match(/(?:^|;\\s*)aiondx-csrf-token=([^;]+)/) || document.cookie.match(/(?:^|;\\s*)aionui-csrf-token=([^;]+)/) || [])[1] || '');
      const r = await fetch('http://127.0.0.1:' + window.__backendPort + ${JSON.stringify(url)}, { method: ${JSON.stringify(method)}, credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': decodeURIComponent(csrf) }, body: ${body === undefined ? 'undefined' : JSON.stringify(JSON.stringify(body))} });
      let j = null; try { j = await r.json(); } catch (e) { /* none */ }
      return [r.status, j]; })()`);
    const data = (r) => (r && r[1] && r[1].data !== undefined) ? r[1].data : (r && r[1]);
    // the first-run setup reloads the page once; a request across that reload is cut off (test-live-swap.js, December 14th, 2026)
    let prov = null;
    for (let i = 0; i < 60; i++) {
      const st = await call('GET', '/api/settings/client');
      const d = st && st[1] ? (st[1].data !== undefined ? st[1].data : st[1]) : null;
      prov = d && d['aiondx.provisioned'];
      if (prov && Number(prov.v) >= 2) break;
      await sleep(1000);
    }
    await app.js('window.__crMark = 1; 0');
    for (let i = 0; i < 20; i++) {
      const st = await app.js('[!!window.__crMark, !!window.__aionDx && !!window.__backendPort, sessionStorage.getItem("aionui.dx.provision-reloaded")]');
      if (st && !st[0] && st[1]) break;
      if (st && st[0] && st[2] && i >= 2) break;
      if (st && st[0] && i >= 8) break;
      await sleep(500);
    }
    check('the first-run setup has finished before anything is made', prov && Number(prov.v) >= 2, JSON.stringify(prov));
    let list = [];
    for (let i = 0; i < 40; i++) {
      const as = await call('GET', '/api/assistants');
      list = (data(as) || []).filter((a) => a && a.id && a.enabled !== false);
      if (list.some((a) => a.agent && (a.agent.acp_backend === 'codex' || a.agent.type === 'codex'))) break;
      await sleep(1000);
    }
    const codex = list.find((a) => a.agent && (a.agent.acp_backend === 'codex' || a.agent.type === 'codex'));
    check('the app lists a ChatGPT (Codex) assistant', !!codex, list.map((a) => a.id + ':' + ((a.agent && (a.agent.acp_backend || a.agent.type)) || '?')).join(' '));
    if (!codex) throw new Error('no Codex assistant');
    const made = await call('POST', '/api/conversations', { name: 'Codex resume test', assistant: { id: codex.id, locale: 'en-US' }, extra: { workspace: WORK, custom_workspace: true } });
    cid = data(made) && data(made).id;
    check('a Codex chat is made', !!cid, made[0] + ' ' + JSON.stringify(made[1]).slice(0, 300));
    if (!cid) throw new Error('no chat');

    // one turn: send, then wait for a reply naming the word, or for the turn to end in an error
    const turn = async (content, want) => {
      const at = Date.now() - 1000;
      const s0 = starts();
      const sent = await call('POST', '/api/conversations/' + cid + '/messages', { content });
      let got = null, err = null;
      for (let i = 0; i < 240 && !got && !err; i++) {
        await sleep(1000);
        const rs = rows(cid, at);
        got = rs.find((r) => r.type === 'text' && r.position === 'left' && textOf(r).toLowerCase().includes(want));
        const e = rs.find((r) => r.status === 'error' || (r.type === 'tips' && /error|limit|failed/i.test(textOf(r))));
        if (e && !got && i > 5) err = textOf(e);
      }
      await sleep(3000);   // a retry, if AionCore made one, starts Codex again within seconds
      return { sent: sent[0], got: got ? textOf(got) : null, err, started: starts() - s0 };
    };
    const stop = async () => {
      await call('POST', '/api/conversations/' + cid + '/runtime/hold', { hold: true, stop: true });
      await sleep(2500);
      await call('POST', '/api/conversations/' + cid + '/runtime/hold', { hold: false });
    };

    const t1 = await turn('Reply with only this word and nothing else: ' + CODE, CODE);
    if (t1.err && /limit/i.test(t1.err)) {
      // ChatGPT's plan is at its limit: the other half of core-0032
      console.log('ChatGPT is at its usage limit here: ' + t1.err);
      check('at the usage limit the chat shows ChatGPT\'s own words about the limit', /limit/i.test(t1.err) && !/upstream Agent failed/i.test(t1.err), t1.err);
      check('and AionCore starts Codex once for the turn, with no restarts to retry it', t1.started === 1, t1.started);
    } else {
      check('turn 1: the chat answers (Codex started once)', !!t1.got && t1.started === 1, JSON.stringify(t1));
      await stop();
      const t2 = await turn('What single word did you reply with in your previous answer? Reply with only that word.', CODE);
      check('woken again: Codex starts once and the resumed thread remembers the first answer', !!t2.got && t2.started === 1, JSON.stringify(t2));
      await stop();
      const t3 = await turn('Once more: reply with only the word you were asked to reply with in my first message.', CODE);
      check('woken a third time: once more, one start and the same memory', !!t3.got && t3.started === 1, JSON.stringify(t3));
    }
    const all = rows(cid, 0);
    const hyd = all.filter((r) => /hydration|excludeTurns/i.test(r.content || ''));
    check('no "Full-history hydration is deprecated" notice anywhere in the chat', hyd.length === 0, hyd.map(textOf).join(' | ').slice(0, 400));
    console.log('the chat:', all.map((r) => r.type + '/' + r.position + '/' + (r.status || '') + ': ' + textOf(r).slice(0, 80).replace(/\s+/g, ' ')).join('\n  '));
  } catch (e) {
    check('the test ran', false, e && e.stack || e);
  } finally {
    try { if (call && cid) { await call('POST', '/api/conversations/' + cid + '/runtime/hold', { hold: true, stop: true }); await call('DELETE', '/api/conversations/' + cid); } } catch (e) { /* closing */ }
    if (app) await app.close();
    try { fs.rmSync(WORK, { recursive: true, force: true }); } catch (e) { /* leave it */ }
    clearTimeout(deadline);
    console.log(`\n${pass}/${pass + fail} passed`);
    process.exit(fail ? 1 : 0);
  }
})();
