#!/usr/bin/env node
/**
 * profile-window.js - a CPU profile of the running AionDX window (December 21st, 2026). Opens the main process's inspector, attaches Chromium's
 * debugger to the window from there, records, detaches and closes the inspector again, then prints where the time went: main-thread busy time,
 * style and layout work, the running animations, and the top files and functions. Reads timings and counts only, never chat text. A window in
 * the background measures nothing useful: run it while AionDX is on screen. The window's pid is the AionDX.exe process without --type.
 *   node tools\profile-window.js MAINPID [seconds] [out.json]
 */
'use strict';
const fs = require('fs');
const http = require('http');
const pid = Number(process.argv[2]), secs = Number(process.argv[3] || 10), out = process.argv[4] || require('path').join(require('os').tmpdir(), 'aiondx-window-profile.json');
const get = (u) => new Promise((res, rej) => http.get(u, (r) => { let s = ''; r.on('data', (d) => { s += d; }); r.on('end', () => res(JSON.parse(s))); }).on('error', rej));
(async () => {
  const kill = setTimeout(() => { console.log('timed out'); process.exit(1); }, (secs + 60) * 1000);
  process._debugProcess(pid);
  let list = null;
  for (let i = 0; i < 40 && !list; i++) { await new Promise((r) => setTimeout(r, 250)); try { list = await get('http://127.0.0.1:9229/json'); } catch (e) { list = null; } }
  if (!list) throw new Error('the inspector did not open');
  const ws = new WebSocket(list[0].webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('ws')); });
  let id = 0; const waiting = new Map();
  ws.onmessage = (m) => { const j = JSON.parse(m.data); if (waiting.has(j.id)) { waiting.get(j.id)(j); waiting.delete(j.id); } };
  const call = (method, params) => new Promise((ok) => { const n = ++id; waiting.set(n, ok); ws.send(JSON.stringify({ id: n, method, params: params || {} })); });
  const main = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, includeCommandLineAPI: true });
    if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception && r.result.exceptionDetails.exception.description));
    return r.result.result.value;
  };
  try {
    const code = `(async () => {
      const { webContents } = require('electron');
      const all = webContents.getAllWebContents().filter((w) => !w.isDestroyed() && /index\\.html/.test(w.getURL()));
      const wc = all.find((w) => w.getType() === 'window') || all[0];
      if (!wc) return { error: 'no window' };
      const d = wc.debugger;
      const was = d.isAttached();
      if (!was) d.attach('1.3');
      try {
        const send = (m, p) => d.sendCommand(m, p || {});
        const ev = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true })).result.value;
        await send('Performance.enable');
        const metrics = async () => Object.fromEntries((await send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]));
        const info = await ev(\`(() => { const a = document.getAnimations(); const by = {}; a.forEach((x) => { const t = x.effect && x.effect.target; const n = (x.animationName || x.transitionProperty || 'anim') + ' @ ' + (t ? (t.tagName + '.' + String(t.getAttribute && t.getAttribute('class') || '').slice(0, 60)) : '?') + (x.playState === 'running' ? '' : ' (' + x.playState + ')'); by[n] = (by[n] || 0) + 1; });
          const lists = [...document.querySelectorAll('[data-testid="message-list-scroller"]')].map((s) => ({ rows: s.querySelectorAll('[id^="message-"]').length, shown: s.getClientRects().length > 0 }));
          return { route: location.hash.split('?')[0].replace(/[0-9a-f]{8,}[-0-9a-f]*/g, 'ID'), nodes: document.getElementsByTagName('*').length, lists, animations: a.length, by, visible: document.visibilityState }; })()\`);
        const m0 = await metrics();
        await send('Profiler.enable');
        await send('Profiler.setSamplingInterval', { interval: 500 });
        await send('Profiler.start');
        await new Promise((r) => setTimeout(r, ${secs * 1000}));
        const profile = (await send('Profiler.stop')).profile;
        const m1 = await metrics();
        const diff = {}; for (const k of Object.keys(m1)) diff[k] = m1[k] - (m0[k] || 0);
        return { info, diff, profile };
      } finally { if (!was) d.detach(); }
    })()`;
    const res = await main(code);
    fs.writeFileSync(out, JSON.stringify(res));
    console.log('saved', out, res.error || '');
    if (!res.error) report(res);
  } finally {
    try { ws.send(JSON.stringify({ id: ++id, method: 'Runtime.evaluate', params: { expression: "(() => { const insp = require('inspector'); setTimeout(() => insp.close(), 200); })(); 1", includeCommandLineAPI: true } })); } catch (e) { /* closing */ }
    await new Promise((r) => setTimeout(r, 800));
    ws.close();
    clearTimeout(kill);
  }
})().catch((e) => { console.log('failed:', e.message); process.exit(1); });

function report(r) {
const { info, diff, profile } = r;
console.log('route', info.route, '| DOM nodes', info.nodes, '| lists', JSON.stringify(info.lists), '| visible', info.visible);
console.log('animations', info.animations); Object.entries(info.by).sort((a, b) => b[1] - a[1]).slice(0, 12).forEach(([k, v]) => console.log('  ', v, 'x', k));
const s = (k) => (diff[k] || 0).toFixed(2);
console.log('10 s window: task', s('TaskDuration'), 's | script', s('ScriptDuration'), 's | layout', s('LayoutDuration'), 's (' + diff.LayoutCount + ') | style', s('RecalcStyleDuration'), 's (' + diff.RecalcStyleCount + ')');
const byId = new Map(profile.nodes.map((n) => [n.id, n])); const self = new Map();
const dt = profile.timeDeltas; profile.samples.forEach((id, i) => self.set(id, (self.get(id) || 0) + (dt[i] || 0)));
const fn = new Map(), url = new Map(); let total = 0;
const parent = new Map(); profile.nodes.forEach((n) => (n.children || []).forEach((c) => parent.set(c, n.id)));
const file = (u) => (u || '').split('/').pop();
for (const [id, t] of self) { const n = byId.get(id), f = n.callFrame; total += t; const k = (f.functionName || '(anon)') + ' ' + file(f.url) + ':' + (f.lineNumber + 1); fn.set(k, (fn.get(k) || 0) + t); url.set(file(f.url) || f.functionName, (url.get(file(f.url) || f.functionName) || 0) + t); }
console.log('\nby file (ms of', Math.round(total / 1000), '):'); [...url].sort((a, b) => b[1] - a[1]).slice(0, 10).forEach(([k, v]) => console.log('  ', Math.round(v / 1000), k));
console.log('\ntop functions by self time:'); [...fn].sort((a, b) => b[1] - a[1]).slice(0, 22).forEach(([k, v]) => console.log('  ', Math.round(v / 1000), k));
// inclusive time of aiondx-ui.js functions
const inc = new Map(); for (const [id, t] of self) { const seen = new Set(); let c = id; while (c) { const f = byId.get(c).callFrame; if (/aiondx/.test(f.url) && !seen.has(f.functionName + f.lineNumber)) { seen.add(f.functionName + f.lineNumber); const k = (f.functionName || '(anon)') + ' ' + file(f.url) + ':' + (f.lineNumber + 1); inc.set(k, (inc.get(k) || 0) + t); } c = parent.get(c); } }
console.log('\nAionDX functions, time including what they call:'); [...inc].sort((a, b) => b[1] - a[1]).slice(0, 25).forEach(([k, v]) => console.log('  ', Math.round(v / 1000), k));

}
