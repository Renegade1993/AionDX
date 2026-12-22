#!/usr/bin/env node
/**
 * perf-animations.js - what AionDX's always-running animations cost the window, and what each change saves (December 21st, 2026). In the
 * built app on a hidden desktop and a throwaway profile, dark theme: the animated elements a busy team page has (11 loading spinners, 3
 * "working" dots, 2 pulsing Stop buttons) are put on the page, and the renderer's own counters are read over 6 s for each variant, twice.
 *   node tools\perf-animations.js [--stage DIR]
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, sleep } = require('./live-app');
const arg = (n) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : null; };
const profile = path.join(os.tmpdir(), 'aiondx-perf-profile');

const SPIN = '<svg class="arco-icon arco-icon-loading" viewBox="0 0 48 48" width="14" height="14" fill="none" stroke="currentColor" stroke-width="4"><path d="M42 24c0 9.941-8.059 18-18 18S6 33.941 6 24 14.059 6 24 6"/></svg>';
const DOT = '<span class="arco-badge-status-dot arco-badge-status-processing"></span>';
const STOP = '<button class="arco-btn arco-btn-secondary arco-btn-size-default arco-btn-shape-circle sendbox-stop-button bg-animate" style="width:28px;height:28px"></button>';
const FIX = {
  'spinners on their own layer': '.arco-icon-loading{will-change:transform}',
  'dots on their own layer': '.arco-badge-status-processing{will-change:opacity}',
  'Stop pulse without repaint': null,   // read from the renderer (the fix as it ships)
};

(async () => {
  const stage = arg('--stage') || undefined;
  const ui = fs.readFileSync(path.join(__dirname, '..', 'patches', '0001-renderer-dx', 'aiondx-ui.js'), 'utf8');
  const m = /var PERF_CSS = \[([\s\S]*?)\]\.join\(''\);/.exec(ui.replace(/\r\n/g, '\n'));
  if (!m) throw new Error('PERF_CSS not found in the renderer');
  FIX['Stop pulse without repaint'] = eval('[' + m[1] + ']').join('');
  fs.rmSync(profile, { recursive: true, force: true });
  const app = await launch({ port: 9663, deadlineMs: 240000, stage, profile });
  try {
    for (let i = 0; i < 90; i++) { if ((await app.js('!!window.__backendPort')) === true) break; await sleep(1000); }
    await app.firstRunDone();
    await sleep(3000);
    await app.js(`(() => { document.documentElement.setAttribute('data-theme', 'dark'); document.body.setAttribute('arco-theme', 'dark');
      const s = document.createElement('style'); s.textContent = '.aiondx-welcome-backdrop,.aiondx-coach,.aiondx-whatsnew,.aiondx-toasts{display:none !important}'; document.head.appendChild(s); return 0; })()`);
    // the Stop pulse's own stylesheet loads with a chat page, so it is linked here
    const sheet = fs.readdirSync(path.join(__dirname, '..', 'vendor', 'extracted', 'out', 'renderer', 'assets')).find((n) => /\.css$/.test(n) && /sendbox-stop-breathe/.test(fs.readFileSync(path.join(__dirname, '..', 'vendor', 'extracted', 'out', 'renderer', 'assets', n), 'utf8')));
    await app.js(`(() => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = './assets/${sheet}'; document.head.appendChild(l); return 0; })()`);
    await sleep(1500);
    await app.send('Performance.enable');
    const metrics = async () => Object.fromEntries((await app.send('Performance.getMetrics')).result.metrics.map((x) => [x.name, x.value]));
    const put = (html, css) => app.js(`(() => { let b = document.getElementById('perf-box'); if (!b) { b = document.createElement('div'); b.id = 'perf-box'; b.style.cssText = 'position:fixed;left:40px;bottom:40px;z-index:99999;display:flex;gap:14px;align-items:center;background:var(--color-bg-2,#222);padding:14px'; document.body.appendChild(b); }
      b.innerHTML = ${JSON.stringify(html)}; let s = document.getElementById('perf-fix'); if (!s) { s = document.createElement('style'); s.id = 'perf-fix'; document.head.appendChild(s); } s.textContent = ${JSON.stringify(css)}; return document.getAnimations().filter((a) => a.playState === 'running').length; })()`);
    const all = SPIN.repeat(11) + DOT.repeat(3) + STOP.repeat(2);
    const shot = async (name) => { const r = await app.send('Page.captureScreenshot', { format: 'png' }); if (r.result && r.result.data) fs.writeFileSync(path.join(__dirname, '..', '.tmp', 'perf', name + '.png'), Buffer.from(r.result.data, 'base64')); };
    await put(STOP.repeat(2), FIX['Stop pulse without repaint']); await sleep(1400); await shot('stop-new');
    await put(STOP.repeat(2), ''); await sleep(1400); await shot('stop-old');
    const variants = [['nothing animating', '', ''], ['11 spinners', SPIN.repeat(11), ''], ['3 working dots', DOT.repeat(3), ''], ['2 Stop pulses (' + sheet.split('-')[0] + ')', STOP.repeat(2), ''], ['all of them (a busy team page)', all, '']];
    for (const [n, c] of Object.entries(FIX)) variants.push(['all, ' + n, all, c]);
    variants.push(['all, with all three changes', all, Object.values(FIX).join('')]);
    for (let round = 1; round <= 2; round++) {
      for (const [name, html, css] of variants) {
        await put(html, css);
        await sleep(1200);
        const running = await put(html, css);
        await sleep(300);
        const a = await metrics();
        await sleep(6000);
        const b = await metrics();
        const d = (k) => ((b[k] || 0) - (a[k] || 0));
        console.log(`${round}  ${name.padEnd(44)} busy ${d('TaskDuration').toFixed(2)} of 6 s   style ${d('RecalcStyleDuration').toFixed(2)} (${d('RecalcStyleCount')})   animations ${running}`);
      }
    }
  } catch (e) {
    console.log('failed', e.stack || e.message);
    process.exitCode = 1;
  } finally {
    await app.close();
  }
})();
