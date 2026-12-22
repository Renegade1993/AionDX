#!/usr/bin/env node
/**
 * perf-team.js - how responsive the window stays while every lane of a big team streams at once (December 22nd, 2026: a 14-lane team, and
 * AionCore dropping live updates because the window could not take them). In the built app on a hidden desktop and a throwaway profile: a
 * team of N lanes, every lane sent reply text and tool calls through AionUi's own live-update socket (no agent runs, nothing is spent). Over
 * the window measured: how late a 100 ms timer fires (what a click or a key waits), long tasks, frames drawn and main-thread busy time.
 *   node tools\perf-team.js [--stage DIR] [--lanes 14] [--secs 15] [--rate 15] [--ui FILE] [--chunk NAME=FILE ...] [--history ROWS-PER-LANE] [--css RULES] [--probe JS] [--label TEXT] [--cpu OUT.json]
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, sleep } = require('./live-app');

const arg = (n, d) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : d; };
const args = (n) => process.argv.map((v, i) => (v === n ? process.argv[i + 1] : null)).filter(Boolean);
const LANES = Number(arg('--lanes', 14)), SECS = Number(arg('--secs', 15)), RATE = Number(arg('--rate', 15));
const profile = path.join(os.tmpdir(), 'aiondx-perf-team-profile');

const HOOK = `(() => { const W = window.WebSocket; window.__sockets = []; window.WebSocket = class extends W { constructor(...a) { super(...a); window.__sockets.push(this); } };
  window.__long = []; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long.push(e.duration); }).observe({ entryTypes: ['longtask'] }); } catch (e) {} })();`;

// The stream, run in the page: RATE updates a second for every lane, a new reply block every 60 updates and a tool call every 25.
const DRIVE = `window.__drive = (convs, secs, rate) => new Promise((done) => {
  const socks = () => window.__sockets.filter((s) => s.readyState === 1 && /\\/ws(\\?|$)/.test(s.url));
  const send = (data) => { const ev = JSON.stringify({ name: 'message.stream', data }); for (const s of socks()) s.dispatchEvent(new MessageEvent('message', { data: ev })); };
  const words = 'Checked the build and the tests; reading the next file before changing anything. ';
  let n = 0; const t0 = performance.now(); let sent = 0;
  const lag = []; let last = performance.now();
  const probe = setInterval(() => { const now = performance.now(); lag.push(Math.max(0, now - last - 100)); last = now; }, 100);
  let frames = 0; const frame = () => { frames++; if (performance.now() - t0 < secs * 1000) requestAnimationFrame(frame); }; requestAnimationFrame(frame);
  const tick = () => {
    const due = Math.min(secs * rate, Math.floor((performance.now() - t0) / 1000 * rate));
    while (n < due) {
      n++;
      for (let i = 0; i < convs.length; i++) {
        const c = convs[i], seg = Math.floor(n / 60);
        if (n % 25 === 0) { const call = 'call-' + i + '-' + n; send({ type: 'tool_call', conversation_id: c, msg_id: call, data: { call_id: call, name: 'Run dir', args: { command: 'dir' }, status: 'completed', output: words.repeat(20) } }); }
        else send({ type: 'content', conversation_id: c, msg_id: 'r' + i + '-' + seg, data: words.slice(0, 24 + (n % 40)) });
        sent++;
      }
    }
    if (n < secs * rate) setTimeout(tick, 1000 / rate);
    else { clearInterval(probe); lag.sort((a, b) => a - b); done({ sent, frames, lag50: lag[Math.floor(lag.length * 0.5)] || 0, lag95: lag[Math.floor(lag.length * 0.95)] || 0, lagMax: lag[lag.length - 1] || 0, probes: lag.length }); }
  };
  tick();
});`;

(async () => {
  const stage = arg('--stage', undefined);
  fs.rmSync(profile, { recursive: true, force: true });
  const app = await launch({ port: 9671, deadlineMs: 600000, stage, profile });
  const call = (method, url, body) => app.js(`(async () => {
    const csrf = window.__coreCsrfToken || ((document.cookie.match(/(?:^|;\\s*)aiondx-csrf-token=([^;]+)/) || document.cookie.match(/(?:^|;\\s*)aionui-csrf-token=([^;]+)/) || [])[1] || '');
    const r = await fetch('http://127.0.0.1:' + window.__backendPort + ${JSON.stringify(url)}, { method: ${JSON.stringify(method)}, credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': decodeURIComponent(csrf) }, body: ${body === undefined ? 'undefined' : JSON.stringify(JSON.stringify(body))} });
    let j = null; try { j = await r.json(); } catch (e) {} return [r.status, j]; })()`);
  const data = (r) => (r && r[1] && r[1].data !== undefined) ? r[1].data : (r && r[1]);
  const ready = async () => { for (let i = 0; i < 120; i++) { if ((await app.js('!!window.__backendPort && !!window.__aionDx')) === true) return; await sleep(1000); } };
  try {
    await ready(); await app.firstRunDone(); await sleep(4000);
    await app.send('Page.enable');
    await app.send('Page.addScriptToEvaluateOnNewDocument', { source: HOOK });
    for (const c of args('--chunk')) { const [n, f] = c.split('='); await app.overrideScript(n, path.resolve(f)); }
    if (arg('--ui')) await app.overrideScript('aiondx-ui.js', path.resolve(arg('--ui')));
    if (!args('--chunk').length && !arg('--ui')) await app.send('Page.reload', { ignoreCache: true });
    await sleep(3000); await ready(); await sleep(3000);
    let list = [];
    for (let i = 0; i < 30 && !list.length; i++) { list = (data(await call('GET', '/api/assistants')) || []).filter((a) => a && a.id && a.enabled !== false && a.team_selectable !== false); if (!list.length) await sleep(1000); }
    const pick = list.find((a) => a.agent && a.agent.acp_backend === 'claude') || list[0];
    const made = await call('POST', '/api/teams', { name: 'Perf team', agents: Array.from({ length: LANES }, (_, i) => ({ assistant_id: pick.id, name: i ? 'Worker ' + i : 'Lead', role: i ? 'teammate' : 'lead', model: '' })) });
    const team = data(made);
    if (!team || !team.id) throw new Error('no team: ' + JSON.stringify(made).slice(0, 300));
    const members = team.assistants || team.agents;
    await app.js(`(() => { localStorage.setItem('aionui.dx.whatsnew.seen', 'x'); const s = document.createElement('style'); s.textContent = '.aiondx-welcome-backdrop,.aiondx-coach,.aiondx-whatsnew,.aiondx-toasts{display:none !important}'; document.head.appendChild(s); location.hash = '#/team/${team.id}'; return 0; })()`);
    let cols = 0;
    for (let i = 0; i < 40 && cols < LANES; i++) { await sleep(1000); cols = await app.js(`document.querySelectorAll('[data-slot-id] .sendbox-actions').length`); }
    await sleep(6000);
    const convs = members.map((m) => m.conversation_id);
    if (arg('--probe')) { console.log(await app.js(arg('--probe'))); return; }
    await app.js(DRIVE);
    if (arg('--css')) await app.js(`(() => { const st = document.createElement('style'); st.textContent = ${JSON.stringify(arg('--css'))}; document.head.appendChild(st); return 0; })()`);
    const history = Number(arg('--history', 0));
    if (history) {   // lanes that already hold a long chat: replies and tool cards, handed over in bursts
      await app.js(`(async () => { const convs = ${JSON.stringify(members.map((m) => m.conversation_id))}; const socks = window.__sockets.filter((s) => s.readyState === 1 && /\\/ws(\\?|$)/.test(s.url));
        const send = (data) => { const ev = JSON.stringify({ name: 'message.stream', data }); for (const s of socks) s.dispatchEvent(new MessageEvent('message', { data: ev })); };
        for (let i = 0; i < ${history}; i++) { for (let k = 0; k < convs.length; k++) { const c = convs[k];
          if (i % 3 === 2) { const call = 'h-' + k + '-' + i; send({ type: 'tool_call', conversation_id: c, msg_id: call, data: { call_id: call, name: 'Run dir', args: { command: 'dir' }, status: 'completed', output: 'done' } }); }
          else send({ type: 'content', conversation_id: c, msg_id: 'hr-' + k + '-' + i, data: 'An earlier reply, **number ' + i + '**, with a list:\\n\\n- one\\n- two\\n\\nand \`code\`.' }); }
          if (i % 10 === 9) await new Promise((r) => setTimeout(r, 400)); }
        await new Promise((r) => setTimeout(r, 4000)); return 0; })()`);
    }
    await app.js(`window.__drive(${JSON.stringify(convs)}, 4, ${RATE})`);   // warm up: lists fill
    await sleep(2000);
    await app.send('Performance.enable');
    const metrics = async () => Object.fromEntries((await app.send('Performance.getMetrics')).result.metrics.map((x) => [x.name, x.value]));
    await app.js('window.__long = []; 0');
    if (arg('--cpu')) { await app.send('Profiler.enable'); await app.send('Profiler.setSamplingInterval', { interval: 500 }); await app.send('Profiler.start'); }
    await app.js('window.__stats = []; 0');
    const m0 = await metrics();
    const t0 = Date.now();
    const r = await app.js(`window.__drive(${JSON.stringify(convs)}, ${SECS}, ${RATE})`);
    const wall = (Date.now() - t0) / 1000;
    const m1 = await metrics();
    if (arg('--cpu')) { const p = (await app.send('Profiler.stop')).result.profile; fs.writeFileSync(path.resolve(arg('--cpu')), JSON.stringify({ profile: p })); }
    const long = await app.js(`[window.__long.length, Math.round(window.__long.reduce((a, b) => a + b, 0)), Math.round(Math.max(0, ...window.__long))]`);
    const st = await app.js('JSON.stringify(window.__stats || [])');
    if (st && st !== '[]') { const a = JSON.parse(st); const mid = (i) => a.map((x) => x[i]).sort((p, q) => p - q)[a.length >> 1]; const gaps = a.slice(1).map((x, i) => x[2] - a[i][2]).sort((p, q) => p - q); console.log(`batches ${a.length}: median size ${mid(0)}, median repaint ${mid(1)} ms, median time between ${gaps[gaps.length >> 1]} ms`); }
    if (arg('--dump')) {   // what each lane shows afterwards, to compare a patched run with an unpatched one
      await sleep(4000);
      const shown = await app.js(`JSON.stringify([...document.querySelectorAll('[data-testid="message-list-scroller"]')].map((s) => [...s.querySelectorAll('[id^="message-"]')].map((r) => { const md = r.querySelector('.markdown-shadow'); const t = md && md.shadowRoot ? [...md.shadowRoot.children].filter((c) => c.tagName !== 'STYLE').map((c) => c.textContent).join('') : r.textContent; return String(t || '').replace(/\\d{1,2}:\\d\\d( ?[AP]M)?/g, '').replace(/\\s+/g, ' ').trim(); })))`);
      fs.writeFileSync(path.resolve(arg('--dump')), shown);
    }
    const d = (k) => (m1[k] || 0) - (m0[k] || 0);
    const rows = await app.js(`[...document.querySelectorAll('[data-testid="message-list-scroller"]')].map((s) => s.querySelectorAll('[id^="message-"]').length).reduce((a, b) => a + b, 0)`);
    const nodes = await app.js(`document.getElementsByTagName('*').length`);
    console.log(`${arg('--label', 'run')}: ${cols} lanes, ${rows} rows, ${nodes} elements | sent ${r.sent} updates in ${wall.toFixed(1)} s | a click waits p50 ${r.lag50.toFixed(0)} ms, p95 ${r.lag95.toFixed(0)} ms, worst ${r.lagMax.toFixed(0)} ms | long tasks ${long[0]} (${long[1]} ms, worst ${long[2]}) | ${(r.frames / wall).toFixed(0)} frames/s | busy ${(d('TaskDuration') / wall * 100).toFixed(0)}% (script ${(d('ScriptDuration') / wall * 100).toFixed(0)}%, style ${(d('RecalcStyleDuration') / wall * 100).toFixed(0)}%, layout ${(d('LayoutDuration') / wall * 100).toFixed(0)}%)`);
    if (process.argv.includes('--idle')) {
      await sleep(3000);
      const a = await metrics(); await sleep(8000); const b = await metrics();
      const q = (k) => ((b[k] || 0) - (a[k] || 0)) / 8 * 100;
      console.log(`idle afterwards: busy ${q('TaskDuration').toFixed(1)}% (script ${q('ScriptDuration').toFixed(1)}%, style ${q('RecalcStyleDuration').toFixed(1)}%, layout ${q('LayoutDuration').toFixed(1)}%), ${((b.RecalcStyleCount - a.RecalcStyleCount) / 8).toFixed(0)} style passes a second`);
      console.log(await app.js(`JSON.stringify(document.getAnimations().filter((x) => x.playState === 'running').reduce((m, x) => { const k = (x.animationName || x.transitionProperty || '?') + ' ' + ((x.effect && x.effect.target && x.effect.target.className && String(x.effect.target.className.baseVal ?? x.effect.target.className).slice(0, 60)) || ''); m[k] = (m[k] || 0) + 1; return m; }, {}))`));
    }
  } catch (e) {
    console.log('failed', e.stack || e.message);
    process.exitCode = 1;
  } finally {
    await app.close();
  }
})();
