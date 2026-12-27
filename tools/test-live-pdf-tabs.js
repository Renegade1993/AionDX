#!/usr/bin/env node
/**
 * test-live-pdf-tabs.js - patch 0040 in the built app, on a hidden desktop and a throwaway profile: several PDFs opened one beside the other,
 * the first closed while the second is open, the same one opened twice, and back to an earlier tab. Each PDF is a page of one colour, and its
 * colour is counted in the picture of the window: what counts is what can be seen, not how the page is built.
 *   node tools\test-live-pdf-tabs.js --stage <absolute path> [--shots <folder>] [--scale 0.5 | --emulate]
 * The file list needs a page at least 1200 wide. On a small screen --scale draws everything smaller, --emulate only tells the page a size of 1600 x 900.
 * A stage without the patch must fail at the second PDF.
 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
const { launch, sleep } = require('./live-app');
const arg = (n) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : null; };
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + JSON.stringify(detail).slice(0, 400) + ']')); };

/** A complete PDF: one page of one colour. */
const pdf = (rgb) => {
  const draw = rgb.map((x) => (x / 255).toFixed(4)).join(' ') + ' rg 0 0 600 800 re f', parts = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Contents 4 0 R>>', `<</Length ${draw.length}>>stream\n${draw}\nendstream`];
  let t = '%PDF-1.7\n'; const at = parts.map((x, i) => { const n = t.length; t += `${i + 1} 0 obj\n${x}\nendobj\n`; return n; }), x = t.length;
  return t + `xref\n0 5\n0000000000 65535 f \n${at.map((n) => String(n).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size 5/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`;
};
/** Which share of a PNG each colour has (each part at most 12 off). */
const shares = (png, colours) => {
  const w = png.readUInt32BE(16), h = png.readUInt32BE(20), n = png[25] === 6 ? 4 : 3, data = [];
  for (let i = 8; i < png.length;) { const l = png.readUInt32BE(i); if (png.toString('latin1', i + 4, i + 8) === 'IDAT') data.push(png.subarray(i + 8, i + 8 + l)); i += 12 + l; }
  const d = zlib.inflateSync(Buffer.concat(data)), row = w * n, hits = colours.map(() => 0); let last = Buffer.alloc(row);
  for (let y = 0; y < h; y++) {
    const f = d[y * (row + 1)], r = d.subarray(y * (row + 1) + 1, (y + 1) * (row + 1));
    for (let i = 0; i < row; i++) {
      const a = i >= n ? r[i - n] : 0, b = last[i], c = i >= n ? last[i - n] : 0, p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      r[i] = (r[i] + (f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0)) & 255;
    }
    for (let i = 0; i < row; i += n) colours.forEach((k, j) => { if (Math.abs(r[i] - k[0]) < 13 && Math.abs(r[i + 1] - k[1]) < 13 && Math.abs(r[i + 2] - k[2]) < 13) hits[j]++; });
    last = r;
  }
  return hits.map((x) => +(x / w / h).toFixed(3));
};
const FILES = [['red.pdf', [230, 30, 40]], ['blue.pdf', [30, 70, 230]], ['green.pdf', [20, 200, 90]], ['pink.pdf', [240, 40, 200]]], names = FILES.map((f) => f[0]), colours = FILES.map((f) => f[1]);

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-live-pdf-')), work = path.join(root, 'work'), shots = arg('--shots'); fs.mkdirSync(work); if (shots) fs.mkdirSync(shots, { recursive: true });
  for (const [name, rgb] of FILES) fs.writeFileSync(path.join(work, name), pdf(rgb), 'latin1');
  let app = null;
  try {
    app = await launch({ port: 9606, profile: path.join(root, 'profile'), stage: arg('--stage') || undefined, deadlineMs: 300000, args: arg('--scale') ? ['--force-device-scale-factor=' + arg('--scale')] : [] });
    let up = false; for (let i = 0; i < 90 && !up; i++) { up = await app.js('!!(window.__aionDx && window.__backendPort)').catch(() => false); if (!up) await sleep(1000); }
    check('the app is up', up);
    if (process.argv.includes('--emulate')) await app.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(3000);
    const size = await app.js('[innerWidth, innerHeight, devicePixelRatio, screen.width, screen.height]'); console.log('      (the page: ' + JSON.stringify(size) + ')');
    if (size[0] < 1200) throw Error('the page is only ' + size[0] + ' wide, the file list has no room: --scale 0.5 or --emulate');
    const made = await app.js(`(async () => { const h = { 'Content-Type': 'application/json', 'x-csrf-token': window.__coreCsrfToken || (document.cookie.match(/aionui-csrf-token=([^;]+)/) || [])[1] || '' }, base = 'http://127.0.0.1:' + window.__backendPort;
      const call = (m, p, b) => fetch(base + p, { method: m, credentials: 'include', headers: h, body: b && JSON.stringify(b) }).then((r) => r.json());
      const list = (await call('GET', '/api/assistants')).data || [], a = list.find((x) => /claude/i.test(x.id + ' ' + (x.name || ''))) || list[0];
      const c = await call('POST', '/api/conversations', { name: 'PDF tabs', assistant: { id: a.id, locale: 'en-US' }, extra: { workspace: ${JSON.stringify(work)}, custom_workspace: true } });
      return c.data ? c.data.id : JSON.stringify(c).slice(0, 300); })()`);
    await app.js(`(() => { const s = document.createElement('style'); s.textContent = '.aiondx-welcome-backdrop,.aiondx-coach,.aiondx-whatsnew{display:none !important}'; document.head.append(s); location.hash = ${JSON.stringify('#/conversation/' + made)}; return 0; })()`);
    const press = async (find, button) => {
      const p = await app.js(`(() => { const seen = (x) => { const b = x.getBoundingClientRect(), at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return b.width > 0 && !!at && (x.contains(at) || at.contains(x)); }; const e = ${find}; if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
      if (!p) return false;
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, ...p, button: type === 'mouseMoved' ? 'none' : button || 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
      return true;
    };
    // the name stands in the tab as well: the tab has it as its title too
    const tab = (name) => `[...document.querySelectorAll('span.truncate[title="${name}"]')].find(seen)`, entry = (name) => `[...document.querySelectorAll('span,div')].filter((x) => !x.children.length && x.textContent.trim() === '${name}' && !x.matches('span.truncate[title="${name}"]') && seen(x)).pop()`;
    const open = async (name) => { for (let i = 0; i < 20; i++) { if (await press(entry(name))) return true; if (i % 7 === 3) await press(`[...document.querySelectorAll('button.app-titlebar__button')].pop()`); await sleep(1000); } return false; };
    let step = 0;
    const look = async (name) => {   // up to 12 seconds: this one's colour in view, no other's
      const me = names.indexOf(name); let s = [], png = null;
      for (const end = Date.now() + 12000; Date.now() < end;) { await sleep(600); const r = await app.send('Page.captureScreenshot', { format: 'png' }); png = Buffer.from((r.result || r).data, 'base64'); s = shares(png, colours); if (s[me] >= 0.03 && s.every((x, i) => i === me || x < 0.005)) break; }
      if (shots) fs.writeFileSync(path.join(shots, ++step + '-' + name + '.png'), png);
      return { ok: s[me] >= 0.03 && s.every((x, i) => i === me || x < 0.005), s };
    };
    const shows = async (what, name, does) => { const did = await does(), l = await look(name); check(what, did && l.ok, [did, l.s]); };
    await shows('a PDF shows', 'red.pdf', () => open('red.pdf'));
    await shows('a second one opened beside it shows', 'blue.pdf', () => open('blue.pdf'));
    await shows('a third one shows', 'green.pdf', () => open('green.pdf'));
    await shows('a fourth one shows', 'pink.pdf', () => open('pink.pdf'));
    await shows('back to an earlier tab, it shows', 'blue.pdf', () => press(tab('blue.pdf')));
    await shows('the same one opened again from the list shows', 'blue.pdf', () => open('blue.pdf'));
    await shows('the first tab closed while another one is open: that one still shows', 'blue.pdf', () => press(tab('red.pdf'), 'middle'));
    check('and the first tab is gone', await app.js(`!document.querySelector('span.truncate[title="red.pdf"]')`));
    await shows('the closed one opened again shows', 'red.pdf', () => open('red.pdf'));
    await shows('the open tab closed: the one that takes its place shows', 'pink.pdf', async () => { for (const n of ['blue.pdf', 'green.pdf']) { if (!(await press(tab(n), 'middle'))) return false; await sleep(500); } return press(tab('red.pdf'), 'middle'); });
  } catch (e) { check('no exception', false, e.stack); } finally {
    if (app) await app.close();
    try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* temp */ }
    console.log('\n' + pass + '/' + (pass + fail) + ' passed'); process.exit(fail ? 1 : 0);
  }
})();
