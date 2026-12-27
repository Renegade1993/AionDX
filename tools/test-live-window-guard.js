#!/usr/bin/env node
/**
 * test-live-window-guard.js - patch 0009's aiondx-window-guard.js in the built app, on a hidden desktop and a throwaway profile: pictures on another
 * PC are cancelled in the main window and in the window that draws a DX Doc, others show; a web link in a DX Doc goes to the browser and the
 * window stays; Ctrl+R and the page's own reload still work; the photo viewer opens no program. A web page opened from the file list
 * shows, reads no file, isn't signed in to the core and gets no permission; the same page by its path also has what lies in its folder, and only
 * that, with a second preview open too; a PDF still shows. The page's script rule stops none of AionDX's own scripts on a walk through a chat, DX Docs and the settings; a web page in a
 * preview tab and an Office preview are in the browser's session; only AionDX's own window gets the microphone (a made-up one), and the voice
 * button records with it; the app's page runs no script file from another folder.
 * What comes from the internet waits for a click (a server of this test on this PC plays the internet): a picture in a chat and in a DX Doc, links
 * in a previewed page, in a frame of it, in a PDF and in an Office file, one for each click, and nothing a page does by itself.
 *
 * The stage needs the recorder of this file in place of the browser, Explorer and the native menu, so nothing opens on the desktop:
 *   node tools\test-live-window-guard.js --prepare-copy <stage> <new folder>   copies a finished stage and puts the recorder into the copy
 *   node tools\test-live-window-guard.js --prepare <extracted-asar-root>       the same before packing a stage that is only for this test
 *   node tools\test-live-window-guard.js --stage <absolute path> [--keep <folder>] [--office-stand-in] [--scale 0.5]   --keep: the pictures of the DX Doc, for a look by eye
 * The Office preview needs OfficeCLI on this PC, or --office-stand-in (tools\fake-officecli.cs). The test never lets it be installed or updated.
 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { pathToFileURL } = require('url');
const { spawnSync } = require('child_process');
const arg = (n) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : null; };

const RECORDER = `/* test-live-window-guard.js: only in a stage for this test */
(() => { const e = require('electron'), fs = require('fs'), log = process.env.AIONDX_GUARD_TEST_FILE; if (!log) throw new Error('a stage only for test-live-window-guard.js');
  const note = (...a) => fs.appendFileSync(log, JSON.stringify(a) + '\\n');
  for (const n of ['openExternal', 'openPath']) e.shell[n] = async (x) => { note(n, x); return ''; };
  e.shell.showItemInFolder = (x) => note('showItemInFolder', x);
  const build = e.Menu.buildFromTemplate;
  e.Menu.buildFromTemplate = (items) => { const m = build.call(e.Menu, items), i = items.find((x) => /photo viewer/.test(x.label || '')); if (i) m.popup = () => { note('menu', [i.label, i.enabled]); if (i.enabled) i.click(); }; return m; };
  e.app.on('session-created', (s) => { const w = s.webRequest, set = w.onBeforeRequest.bind(w); w.onBeforeRequest = (filter, f) => set(filter, (d, cb) => f(d, (r) => { if (/^file:\\/\\/[^/]|guard-test|inner\\.html/.test(d.url)) note('request', d.url, d.resourceType, r.cancel); cb(r); })); });
  e.app.on('web-contents-created', (_e, wc) => note('contents', wc.getType(), wc.session === e.session.defaultSession, wc.session.isPersistent(), wc.session === e.session.fromPartition('persist:aiondx-browser')));
  if (process.env.AIONDX_GUARD_TEST_EXTRA) require(process.env.AIONDX_GUARD_TEST_EXTRA)(e);
})();
`;
const withRecorder = (t) => (t.includes('only in a stage for this test') ? t.replace(/\/\* test-live-window-guard\.js[\s\S]*?\n\}\)\(\);\n/, () => RECORDER) : t.replace(/^("use strict";\r?\n)?/, (m) => m + RECORDER));
if (arg('--prepare')) {
  const main = path.join(arg('--prepare'), 'out', 'main', 'index.js');
  fs.writeFileSync(main, withRecorder(fs.readFileSync(main, 'utf8')));
  console.log('recorder in ' + main); process.exit(0);
}
if (arg('--prepare-copy')) {
  // the stage is only read. In the copy's package the changed file goes to the end and the table of contents points there.
  const from = path.resolve(arg('--prepare-copy')), to = path.resolve(process.argv[process.argv.indexOf('--prepare-copy') + 2] || '');
  if (!process.argv[process.argv.indexOf('--prepare-copy') + 2] || fs.existsSync(to)) { console.error('give a folder that does not exist yet'); process.exit(2); }
  fs.cpSync(from, to, { recursive: true });
  const asar = path.join(to, 'resources', 'app.asar'), whole = fs.readFileSync(asar);
  const head = JSON.parse(whole.subarray(16, 16 + whole.readUInt32LE(12)).toString()); let data = whole.subarray(8 + whole.readUInt32LE(4));
  const change = (file, text) => {
    const e = file.split('/').reduce((d, k) => d.files[k], head), at = Number(e.offset), now = Buffer.from(text(data.subarray(at, at + e.size).toString()));
    delete e.integrity; e.offset = String(data.length); e.size = now.length; data = Buffer.concat([data, now]);
  };
  // --out <extracted asar dir>: to try changed files without packing them, everything under out\ that differs is taken from there
  if (arg('--out')) (function walk(dir, d) {
    for (const e of fs.readdirSync(path.join(arg('--out'), dir), { withFileTypes: true })) {
      const name = dir + '/' + e.name, has = d.files[e.name];
      if (e.isDirectory()) { walk(name, has || (d.files[e.name] = { files: {} })); continue; }
      if (has && has.unpacked) continue;
      const now = fs.readFileSync(path.join(arg('--out'), name));
      if (has && now.equals(data.subarray(Number(has.offset), Number(has.offset) + has.size))) continue;
      if (!has) d.files[e.name] = { offset: '0', size: 0 };
      change(name, () => now); console.log((has ? 'changed: ' : 'new: ') + name);
    }
  })('out', head.files.out);
  change('out/main/index.js', withRecorder);
  const json = Buffer.from(JSON.stringify(head)), pad = Buffer.alloc((4 - (json.length % 4)) % 4), size = json.length + pad.length, nums = Buffer.alloc(16);
  [4, size + 8, size + 4, json.length].forEach((v, i) => nums.writeUInt32LE(v, i * 4));
  fs.writeFileSync(asar, Buffer.concat([nums, json, pad, data]));
  console.log('ready: node tools\\test-live-window-guard.js --stage ' + to); process.exit(0);
}

const { launch, sleep } = require('./live-app');
const D = require(path.join(__dirname, '..', 'patches', '0009-identity', 'dxdocs.js'));
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + JSON.stringify(detail).slice(0, 500) + ']')); };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
// how much of a PNG (8 bits, RGB or RGBA) is strongly coloured, 0 to 1: a chart's bars are, its lines and words aren't
const coloured = (file) => {
  const b = fs.readFileSync(file), w = b.readUInt32BE(16), h = b.readUInt32BE(20), n = { 2: 3, 6: 4 }[b[25]], data = [];
  if (b[24] !== 8 || !n || b[28]) throw new Error('a PNG of another kind');
  for (let p = 8; p < b.length; p += 12 + b.readUInt32BE(p)) if (b.toString('latin1', p + 4, p + 8) === 'IDAT') data.push(b.subarray(p + 8, p + 8 + b.readUInt32BE(p)));
  const raw = require('zlib').inflateSync(Buffer.concat(data)), row = w * n; let was = Buffer.alloc(row), many = 0;
  for (let y = 0; y < h; y++) {
    const kind = raw[y * (row + 1)], now = Buffer.from(raw.subarray(y * (row + 1) + 1, (y + 1) * (row + 1)));
    for (let x = 0; x < row; x++) {
      const a = x >= n ? now[x - n] : 0, u = was[x], c = x >= n ? was[x - n] : 0, e = a + u - c, pa = Math.abs(e - a), pu = Math.abs(e - u), pc = Math.abs(e - c);
      now[x] = (now[x] + [0, a, u, (a + u) >> 1, pa <= pu && pa <= pc ? a : pu <= pc ? u : c][kind]) & 255;
    }
    for (let x = 0; x < row; x += n) if (Math.max(now[x], now[x + 1], now[x + 2]) - Math.min(now[x], now[x + 1], now[x + 2]) > 100) many++;
    was = now;
  }
  return many / (w * h);
};
// WEB stands for the test's server; the link covers the whole page
const LINKED = (web) => {
  const parts = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Contents 4 0 R/Annots[5 0 R]>>', '<</Length 32>>stream\n0.2 0.6 0.9 rg 0 0 600 800 re f  \nendstream', '<</Type/Annot/Subtype/Link/Rect[0 0 600 800]/Border[0 0 0]/A<</S/URI/URI(' + web + '/pdf)>>>>'];
  let t = '%PDF-1.7\n'; const at = parts.map((x, i) => { const n = t.length; t += (i + 1) + ' 0 obj\n' + x + '\nendobj\n'; return n; }), x = t.length;
  return t + 'xref\n0 6\n0000000000 65535 f \n' + at.map((n) => String(n).padStart(10, '0') + ' 00000 n \n').join('') + 'trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n' + x + '\n%%EOF\n';
};
const OUT = (web) => `<!doctype html><link rel="stylesheet" href="${web}/s.css"><link rel="preconnect" href="${web}"><link rel="prefetch" href="${web}/prefetch"><link rel="modulepreload" href="${web}/module.js"><link rel="preload" as="image" href="${web}/preload.png"><script type="speculationrules">{"prefetch":[{"urls":["${web}/ahead"],"eagerness":"immediate"}],"prerender":[{"urls":["${web}/ahead2"],"eagerness":"immediate"}]}</script><style>body{margin:0}a,button,iframe,p{display:block;box-sizing:border-box;width:280px;height:40px;margin:0;border:0}div{background:url(${web}/css.png)}</style>
<a id="plain" href="${web}/plain">plain</a><a id="blank" target="_blank" href="${web}/blank">blank</a><button id="two" onclick="window.open('${web}/w1');window.open('${web}/w2')">two</button>
<iframe id="frame" sandbox="allow-scripts allow-popups allow-top-navigation-by-user-activation" srcdoc="<style>body{margin:0}a{display:block;height:40px}</style><a target='_blank' href='${web}/framed'>framed</a>"></iframe>
<p id="words">words</p><div>x</div><img src="${web}/i.png" srcset="${web}/i2.png 2x"><iframe src="${web}/f"></iframe><script>fetch('${web}/fetch').catch(() => 0); try { new WebSocket('${web.replace('http', 'ws')}/ws'); } catch (e) {} navigator.sendBeacon('${web}/beacon'); try { fetchLater('${web}/later', { activateAfter: 0 }); } catch (e) {} setInterval(() => { if (window.go) open('${web}/self'); }, 200);</script>`;
const PDF = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n';
const SEED = `
import json, sqlite3, sys, time
c = sqlite3.connect(sys.argv[1], timeout=60)
cols = [r[1] for r in c.execute("pragma table_info(messages)")]
now = int(time.time() * 1000)
for i, (pos, text) in enumerate((("right", "hello"), ("left", sys.argv[3]))):
    r = {k: None for k in cols}
    r.update({"id": "gt%d" % i, "conversation_id": sys.argv[2], "msg_id": "gtm%d" % i, "type": "text", "position": pos, "content": json.dumps({"content": text}),
              "status": "finish", "hidden": 0, "created_at": now - 50000 + i * 1000})
    c.execute("insert into messages (%s) values (%s)" % (",".join(cols), ",".join("?" * len(cols))), [r[k] for k in cols])
c.commit()
print("seeded")
`;
// says in window.LAB what it may do
const PAGE = `<!doctype html><html><head><link rel="stylesheet" href="style.css"><script src="own.js"></script></head><body><p id="p">x</p><div style="height:3000px"></div><script>
const L = window.LAB = {}, P = 'ELSEWHERE', limit = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r('no answer'), ms))]);
const img = (s) => limit(new Promise((r) => { const i = new Image(); i.onload = () => r('shows'); i.onerror = () => r('refused'); i.src = s; }), 3000);
const frame = (s) => limit(new Promise((r) => { const f = document.createElement('iframe'); f.onload = () => { try { r(f.contentDocument.body.innerText); } catch (e) { r(''); } }; f.src = s; document.body.append(f); }), 2000);
const get = (u, o) => limit(fetch(u, o).then((r) => String(r.status), () => 'refused'), 5000);
onload = async () => {
  L.own = getComputedStyle(document.getElementById('p')).color + ' ' + window.ownScript; L.picture = await img('own.png'); L.frame = await frame('sub/inner.html');
  L.fetchNext = await get('key.env'); L.frameNext = await frame('key.env'); L.fetchElse = await get(P + '/note.txt'); L.frameElse = await frame(P + '/note.txt');
  L.pictureElse = await img(P + '/other.png'); L.pictureFar = await img('file://server.invalid/share/guard-test.png');
  L.settings = await limit(new Promise((r) => { const s = document.createElement('script'); s.onload = s.onerror = () => r(window.KEY ? 'READ' : 'refused'); s.src = 'key.env'; document.body.append(s); }), 3000);
  L.core = await get('http://127.0.0.1:PORT/api/conversations', { credentials: 'include' });
  L.permission = await limit(Notification.requestPermission(), 3000);
  L.location = await limit(new Promise((r) => navigator.geolocation.getCurrentPosition(() => r('granted'), (e) => r(e.code === 1 ? 'refused' : 'granted'))), 4000);
  L.end = true;
};
</script></body></html>`;

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-live-guard-')), profile = path.join(root, 'profile'), log = path.join(root, 'log.jsonl'), netLog = path.join(root, 'net.json');
  const file = path.join(root, 'guard-test.png'), program = path.join(root, 'guard-test.exe');
  fs.writeFileSync(file, PNG); fs.writeFileSync(program, 'not a program'); fs.writeFileSync(log, '');
  const said = (what) => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => !what || l[0] === what);
  const asked = []; let lines = 0;   // lines: connections, also those that ask nothing
  const srv = http.createServer((q, r) => { asked.push(q.url); r.writeHead(200, { 'content-type': q.url.endsWith('.png') ? 'image/png' : 'text/html' }); r.end(q.url.endsWith('.png') ? PNG : 'foreign'); });
  srv.on('connection', () => { lines++; });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const web = 'http://127.0.0.1:' + srv.address().port;
  let app = null;
  try {
    const standIn = process.argv.includes('--office-stand-in');
    // a user folder of its own: with the real one the copy would find the installed AionDX's programs and the sign-ins of this PC
    const home = { USERPROFILE: path.join(root, 'home'), HOME: path.join(root, 'home'), APPDATA: path.join(root, 'home', 'AppData', 'Roaming'), CODEX_HOME: path.join(root, 'home', '.codex'), LOCALAPPDATA: path.join(root, 'home', 'AppData', 'Local'), CLAUDE_CONFIG_DIR: path.join(root, 'home', '.claude') };
    // the stand-in lies where AionCore looks for the real one, in a folder of this test
    if (standIn) {
      home.FAKE_OFFICECLI_LOG = path.join(root, 'office.log');
      fs.mkdirSync(path.join(home.LOCALAPPDATA, 'OfficeCLI'), { recursive: true });
      const csc = spawnSync(path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/out:' + path.join(home.LOCALAPPDATA, 'OfficeCLI', 'officecli.exe'), path.join(__dirname, 'fake-officecli.cs')], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
      check('(setup) the stand-in for OfficeCLI is built', csc.status === 0, csc.stdout);
    }
    home.OFFICECLI_SKIP_UPDATE = '1';
    // a real OfficeCLI is found by the PATH, as the folder it lies in belongs to the real user
    const realOffice = path.join(process.env.LOCALAPPDATA || '', 'OfficeCLI');
    if (!standIn && fs.existsSync(path.join(realOffice, 'officecli.exe'))) { const k = Object.keys(process.env).find((x) => x.toUpperCase() === 'PATH') || 'PATH'; home[k] = realOffice + ';' + process.env[k]; }
    for (const k of ['USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR']) fs.mkdirSync(home[k], { recursive: true });
    app = await launch({ port: 9604, profile, stage: arg('--stage') || undefined, deadlineMs: 400000, env: Object.assign({ AIONDX_GUARD_TEST_FILE: log }, home), args: ['--use-fake-device-for-media-stream', '--log-net-log=' + netLog].concat(arg('--scale') ? ['--force-device-scale-factor=' + arg('--scale')] : []) });
    const ready = async () => { for (let i = 0; i < 90; i++) { if (await app.js('!!(window.__aionDx && window.__backendPort)').catch(() => false)) return true; await sleep(1000); } return false; };
    check('the app is up', await ready());
    const across = await app.js('innerWidth');
    check('(setup) the window is wide enough for the file list (else --scale 0.5: a small screen, or one that is off)', across >= 1200, across);
    // everything the script rule stops, from here on
    await app.send('Log.enable', {}); await app.send('Runtime.enable', {});
    const stopped = () => app.events.filter((e) => /^(Log\.entryAdded|Runtime\.consoleAPICalled)$/.test(e.method)).map((e) => (e.params.entry ? e.params.entry.text : (e.params.args || []).map((a) => a.value).join(' '))).filter((t) => /Refused to|Content Security Policy/i.test(t));
    await sleep(6000);
    const own = await app.js('location.href.split("#")[0]');

    // what a message's picture falls back to when the core refuses the path, and pictures that must still show
    const far = ['//server.invalid/share/guard-test.png', '\\\\server.invalid\\share\\guard-test.png', '/\\server.invalid/share/guard-test.png'];
    const near = [pathToFileURL(file).href, web + '/guard-test.png', 'data:image/png;base64,' + PNG.toString('base64')];
    const widths = await app.js(`Promise.all(${JSON.stringify(far.concat(near))}.map((s) => new Promise((r) => { const i = new Image(); i.onload = i.onerror = () => r(i.naturalWidth); setTimeout(() => r(-1), 8000); i.src = s; })))`);
    check('three spellings of a picture on another PC: none shows', JSON.stringify(widths.slice(0, 3)) === '[0,0,0]', widths);
    check('a picture on this PC and one in the page show, one from the web doesn\'t, and its site isn\'t asked', JSON.stringify(widths.slice(3)) === '[1,0,1]' && asked.length === 0, [widths, asked]);
    await app.js(`(() => { for (let i = 0; i < 20; i++) { const f = document.createElement('iframe'); document.body.append(f); const w = f.contentWindow; w.fetch(${JSON.stringify(web)} + '/frame' + i).catch(() => 0); w.fetch(${JSON.stringify(web)} + '/keep' + i, { keepalive: true, mode: 'no-cors' }).catch(() => 0); w.navigator.sendBeacon(${JSON.stringify(web)} + '/beacon' + i, 'x'); f.remove(); } return 0; })()`); await sleep(1500);
    check('nor does a frame that is taken away while it asks', asked.length === 0, asked);
    const toOther = said('request').filter((r) => /server\.invalid/.test(r[1]));
    check('the hook cancelled every request to the other PC', toOther.length > 0 && toOther.every((r) => r[3] === true), toOther);

    // the same through a message's own picture component: the core is asked for the path first
    const asks = await app.js(`(async () => { const csrf = window.__coreCsrfToken || (document.cookie.match(/aionui-csrf-token=([^;]+)/) || [])[1] || ''; const r = await fetch('http://127.0.0.1:' + window.__backendPort + '/api/system/info', { credentials: 'include', headers: { 'x-csrf-token': csrf } }); return r.status; })()`).catch(() => 0);
    check('the page still reaches its core', asks > 0 && asks < 500, asks);

    // names the page mentions: none may be looked up. Read from the net log after the end.
    await app.js(`(() => { const l = document.createElement('link'); l.rel = 'dns-prefetch'; l.href = 'https://ahead-link.invalid/'; document.head.append(l); const a = document.createElement('a'); a.href = 'https://ahead-anchor.invalid/'; a.textContent = 'x'; document.body.append(a); return 0; })()`);

    // a link nobody handles, as in a DX Doc's Markdown block
    const link = async (href, cls) => {
      const before = said('openExternal').length;
      await app.js(`(() => { const d = document.createElement('div'); d.className = ${JSON.stringify(cls)}; d.innerHTML = '<a id="gt">x</a>'; d.firstChild.href = ${JSON.stringify(href)}; document.body.append(d); d.firstChild.click(); d.remove(); return 0; })()`).catch(() => 0);
      await sleep(900);
      return { here: (await app.js('location.href.split("#")[0]')) === own, browser: said('openExternal').slice(before).map((l) => l[1]) };
    };
    let r = await link(web + '/page', 'aiondx-dxdocs');
    check('a web link in a DX Doc opens the browser, once, and the window stays', r.here && JSON.stringify(r.browser) === JSON.stringify([web + '/page']), r);
    r = await link(pathToFileURL(file).href, 'aiondx-dxdocs');
    check('a file link there goes nowhere', r.here && !r.browser.length, r);

    for (const [name, how] of [['the page\'s own reload', () => app.js('setTimeout(() => location.reload(), 50); 1')], ['a reload of the window', () => app.send('Page.reload', {})]]) {
      await app.js('window.__guardMark = 1');
      await how(); await sleep(1500);
      check(name + ' works', (await ready()) && (await app.js('window.__guardMark === undefined && location.href.split("#")[0] === ' + JSON.stringify(own))));
    }
    await sleep(6000);

    // the picture menu, for a file that is no picture and for a real one
    const menu = async (src) => {
      const before = said().length;
      await app.js(`(() => { document.getElementById('gp')?.remove(); const i = document.createElement('img'); i.id = 'gp'; i.src = ${JSON.stringify(src)}; i.style.cssText = 'position:fixed;left:200px;top:200px;width:80px;height:80px;z-index:99999;background:#888'; document.body.append(i); return 0; })()`);
      await sleep(500);
      for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, x: 240, y: 240, button: 'right', buttons: 2, clickCount: 1 });
      for (let i = 0; i < 40 && !said().slice(before).some((l) => l[0] === 'menu'); i++) await sleep(100);
      await sleep(300);
      return said().slice(before).filter((l) => /^(menu|open|show)/.test(l[0]));
    };
    let m = await menu(pathToFileURL(program).href);
    check('"Open in photo viewer" on a file that is no picture only shows it', m.some((l) => l[0] === 'showItemInFolder' && l[1] === program) && !m.some((l) => l[0] === 'openPath'), m);
    m = await menu(pathToFileURL(file).href);
    check('on a picture it opens it', m.some((l) => l[0] === 'openPath' && l[1] === file), m);
    m = await menu('//server.invalid/share/guard-test.png');
    check('on a picture on another PC it can\'t be pressed', m.some((l) => l[0] === 'menu' && l[1] && l[1][1] === false) && m.length === 1, m);

    // the hidden window that draws a doc for an agent
    const docs = path.join(root, 'Atlas', 'DX Docs'); fs.mkdirSync(docs, { recursive: true });
    D.create(docs, { title: 'Guard test', sections: [{ heading: 'Pictures', body: '![a](//server.invalid/look/guard-test.png)\n\n<img src="file://server.invalid/look/guard-test2.png">\n\nText.' },
      { heading: 'Drawings', body: '```chart\n{"type":"bar","title":"Sales","x":["Q1","Q2"],"series":[{"name":"2026","values":[3,5]}]}\n```\n\n```mermaid\nflowchart LR\n  A[Plan] --> B[Build] --> C[Release]\n```\n\nA formula: $\\frac{a}{b}$.' },
      { heading: 'Empty', body: [0, 1].map((i) => '```chart\n{"type":"bar","title":"' + (i ? '' : 'Sales') + '","x":["' + (i ? ' "," ' : 'Q1","Q2') + '"],"series":[{"name":"' + (i ? ' ' : '2026') + '","values":[0,0]}]}\n```').join('\n\n') }] });
    const before = said().length;
    const drawn = await D.look(profile, docs, { doc: 'guard-test' }, 45000).catch((e) => ({ error: e.message }));
    const one = {}; for (const what of ['chart', 'diagram']) one[what] = await D.look(profile, docs, { doc: 'guard-test', what, index: 0 }, 45000).catch((e) => ({ error: e.message }));
    // the same chart without its bars, and one with nothing but its lines: what a chart that drew nothing is as a picture
    for (const [n, index] of [['noBars', 1], ['blank', 2]]) one[n] = await D.look(profile, docs, { doc: 'guard-test', what: 'chart', index }, 45000).catch((e) => ({ error: e.message }));
    const size = (p) => (p.png ? fs.statSync(p.png).size : 0);
    // kept for a look by eye: the formula is only in the picture of the whole doc
    if (arg('--keep')) { fs.mkdirSync(arg('--keep'), { recursive: true }); for (const [n, p] of Object.entries({ whole: drawn, ...one })) if (p.png) fs.copyFileSync(p.png, path.join(arg('--keep'), n + '.png')); }
    const bars = (p) => (p.png ? coloured(p.png) : -1), much = [one.chart, one.noBars, one.blank].map(bars);
    check('its chart, with its bars, and its diagram are drawn there too', much[0] > 0.2 && size(one.diagram) > 1000, [much, one]);
    check('a chart without bars, or a blank one, would not pass for it', much.slice(1).every((m) => m >= 0 && m < 0.02), much);
    console.log('      (strongly coloured: chart ' + much.map((m) => (100 * m).toFixed(1) + ' %').join(', without its bars ').replace(/, without its bars ([^,]*)$/, ', blank $1') + ')');
    const look = said().slice(before), lookAsked = look.filter((l) => l[0] === 'request' && /server\.invalid/.test(l[1]));
    check('a DX Doc is still drawn for an agent', !!drawn.png && look.some((l) => l[0] === 'contents' && l[1] === 'offscreen'), drawn);
    check('and nothing it names on another PC gets through', lookAsked.every((l) => l[3] === true), lookAsked);
    console.log('      (requests of that window to the other PC: ' + lookAsked.length + ')');

    // a web page opened from the file list
    const work = path.join(root, 'work', 'proj'); fs.mkdirSync(path.join(work, 'sub'), { recursive: true });
    const elsewhere = pathToFileURL(path.join(root, 'work')).href;
    for (const [name, text] of [['style.css', '#p{color:rgb(255,0,0)}'], ['own.js', 'window.ownScript = 1;'], ['own.png', PNG], ['key.env', 'KEY="made up"\n'], ['sub/inner.html', '<p>inner</p>'], ['../note.txt', 'made up'], ['../other.png', PNG], ['guard-doc.pdf', PDF], ['guard-link.pdf', LINKED(web)], ['guard-page.html', PAGE.replace('ELSEWHERE', elsewhere).replace('PORT', await app.js('window.__backendPort'))]]) fs.writeFileSync(path.join(work, name), text);
    const made = await app.js(`(async () => { const h = { 'Content-Type': 'application/json', 'x-csrf-token': window.__coreCsrfToken || (document.cookie.match(/aionui-csrf-token=([^;]+)/) || [])[1] || '' }, base = 'http://127.0.0.1:' + window.__backendPort;
      const call = (m, p, b) => fetch(base + p, { method: m, credentials: 'include', headers: h, body: b && JSON.stringify(b) }).then((r) => r.json());
      const list = (await call('GET', '/api/assistants')).data || [], a = list.find((x) => /claude/i.test(x.id + ' ' + (x.name || ''))) || list[0];
      const c = await call('POST', '/api/conversations', { name: 'Guard test', assistant: { id: a.id, locale: 'en-US' }, extra: { workspace: ${JSON.stringify(work)}, custom_workspace: true } });
      return c.data ? c.data.id : JSON.stringify(c).slice(0, 300); })()`);
    await app.js(`(() => { const s = document.createElement('style'); s.textContent = '.aiondx-welcome-backdrop,.aiondx-coach,.aiondx-whatsnew{display:none !important}'; document.head.append(s); document.getElementById('gp')?.remove(); return 0; })()`);
    // only what is on screen: the entries of a closed panel lie outside the window
    // the chat gets a message with a formula, a diagram and a wave block before it's opened, and a doc with a chart
    const words = 'A formula $x^2 + 1$ here.\n\n$$\\frac{a}{b}$$\n\n```mermaid\nflowchart LR\n  A[Plan] --> B[Build]\n```\n\n```wavedrom\n{ signal: [{ name: "clk", wave: "p..." }] }\n```\n\n```js\nconst a = 1;\nconst b = 2;\n```\n\n![net](' + web + '/chat.png)\n';
    fs.writeFileSync(path.join(root, 'seed.py'), SEED);
    const seeded = spawnSync('py', ['-I', path.join(root, 'seed.py'), path.join(profile, 'aionui', 'aiondx-backend.db'), made, words], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
    const docsDir = await app.js(`window.aiondxDx.call('where', { convId: ${JSON.stringify(made)}, teamId: '', workspace: ${JSON.stringify(work)} }).then((w) => window.aiondxDx.call('create', { docsDir: w.docsDir, title: 'Walk', sections: [{ heading: 'Numbers', body: '\`\`\`chart\\n{"type":"bar","title":"Sales","x":["Q1","Q2"],"series":[{"name":"2026","values":[3,5]}]}\\n\`\`\`\\n\\n\`\`\`mermaid\\nflowchart LR\\n  A --> B\\n\`\`\`\\n\\nA formula: $x^2$.\\n\\n![docnet](${web}/doc.png)' }] }).then((d) => d.ok ? w.docsDir : JSON.stringify(d)))`);
    await app.js(`location.hash = '#/conversation/${made}'; 0`);
    const click = async (find) => { const p = await app.js(`(() => { const seen = (x) => { const b = x.getBoundingClientRect(), at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return !!at && (x.contains(at) || at.contains(x)); }; const e = ${find}; if (!e) return null; const b = e.getBoundingClientRect(); return b.width ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null; })()`); if (!p) return false; for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, ...p, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 }); return true; };
    const inList = (name) => `[...document.querySelectorAll('span,div')].find((x) => !x.children.length && x.textContent.trim() === ${JSON.stringify(name)} && seen(x))`;
    // the whole page, chat bubbles included (they're drawn in shadow roots)
    const drawn2 = () => app.js(`(() => { const all = (r) => [r, ...[...r.querySelectorAll('*')].filter((e) => e.shadowRoot).flatMap((e) => all(e.shadowRoot))]; const q = (s) => all(document).reduce((n, r) => n + r.querySelectorAll(s).length, 0), t = all(document).map((r) => (r.body || r).textContent).join(' ');
      return { formula: q('.katex'), diagram: q('[data-testid="mermaid-diagram"] svg, .mermaid svg, svg[id*="mermaid"]'), wave: q('[data-testid="wavedrom-diagram"], [data-testid="wavedrom-copy"]'), waveText: /signal: \\[/.test(t), chart: all(document).flatMap((r) => [...r.querySelectorAll('svg')]).filter((e) => /Sales|Q1/.test(e.textContent)).length }; })()`);
    let d = {};
    for (let i = 0; i < 20 && !(d.formula && d.diagram && d.waveText); i++) { await sleep(1000); d = await drawn2(); }
    check('a chat still draws a formula and a diagram', d.formula > 0 && d.diagram > 0, [d, seeded.stdout, seeded.stderr]);
    // everything on the page, chat bubbles included; the button in the box of one picture, by its words
    const netBox = (alt) => `(() => { const all = (r) => [r, ...[...r.querySelectorAll('*')].filter((e) => e.shadowRoot).flatMap((e) => all(e.shadowRoot))]; return all(document).flatMap((r) => [...r.querySelectorAll('[data-testid=aiondx-outside-load]')]).find((b) => b.parentElement.innerText.includes(${JSON.stringify(alt)})); })()`;
    const press = async (x, y, more) => { for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1, ...(type === 'mouseMoved' ? {} : more) }); await sleep(900); };
    const spot = (find) => app.js(`(() => { const e = ${find}; if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return b.width ? [b.left + b.width / 2, b.top + b.height / 2] : null; })()`);
    const netPicture = async (where, alt, file) => {
      let at = null; for (let i = 0; i < 15 && !at; i++) { await sleep(700); at = await spot(netBox(alt)); }
      check(where + ': a picture from the internet waits in a box, and its site isn\'t asked', !!at && !asked.includes(file), [at, asked]);
      if (at) await press(...at);
      const shows = await app.js(`(() => { const all = (r) => [r, ...[...r.querySelectorAll('*')].filter((e) => e.shadowRoot).flatMap((e) => all(e.shadowRoot))]; return all(document).flatMap((r) => [...r.querySelectorAll('img')]).some((i) => i.alt === ${JSON.stringify(alt)} && i.naturalWidth > 0 && i.src.startsWith('data:image/png')); })()`);
      check(where + ': one press loads it, once', shows && asked.filter((a) => a === file).length === 1, [shows, asked]);
    };
    await netPicture('chat', 'net', '/chat.png');
    check('a wave block shows as code', d.waveText && !d.wave, d);
    await app.js(`(() => { const b = document.querySelector('[data-testid="aiondx-dx-open"]'); if (b) b.click(); return !!b; })()`); await sleep(2500);
    for (let i = 0; i < 10 && !(await click(inList('Walk'))); i++) await sleep(1000);
    for (let i = 0; i < 12 && !d.chart; i++) { await sleep(1000); d = await drawn2(); }
    check('DX Docs still draws a chart', d.chart > 0, [d, docsDir]);
    await netPicture('DX Docs', 'docnet', '/doc.png');
    await app.js(`(() => { const b = document.querySelector('[data-testid="aiondx-dx-open"]'); if (b) b.click(); return 0; })()`);
    // the voice button itself, with the made-up microphone
    const mic1 = `[...document.querySelectorAll('[data-testid="aiondx-voice-mic"] [data-state]')].find(seen)`, micSays = () => app.js(`(() => { const b = document.querySelector('[data-testid="aiondx-voice-mic"] [data-state]'); return b ? b.getAttribute('data-state') + ' ' + b.getAttribute('aria-label') : null; })()`);
    await sleep(1000); const pressed = await click(mic1); await sleep(2000);
    const voice = await micSays(); if (/^recording/.test(voice || '')) { await click(mic1); await sleep(1500); }
    check('the voice button records', pressed && /^recording/.test(voice || ''), [pressed, voice, await micSays()]);
    const openFile = async (name) => {
      for (let i = 0; i < 25; i++) { await sleep(1000); if (await click(inList(name))) return true; if (i % 7 === 2) await click(`[...document.querySelectorAll('button.app-titlebar__button')].pop()`); }
      return false;
    };
    const guest = (code) => app.js(`(async () => { const v = [...document.querySelectorAll('webview')].pop(); if (!v) return null; try { return await v.executeJavaScript(${JSON.stringify(code)}); } catch (e) { return 'ERR ' + e.message; } })()`).catch(() => null);
    const views = () => said('contents').filter((l) => l[1] === 'webview');
    const lab = async () => { let r = null; for (let i = 0; i < 25 && !(r && r.end); i++) { await sleep(1000); r = await guest('window.LAB'); } return r || {}; };
    const refused = (r) => r.fetchNext === 'refused' && r.fetchElse === 'refused' && r.settings === 'refused' && r.pictureElse === 'refused' && r.pictureFar === 'refused' && !/made up/.test(String(r.frameNext) + r.frameElse);
    check('(setup) the page is in the file list and opens', await openFile('guard-page.html'), [made, await app.js('document.body.innerText.slice(0, 600)')]);
    let p = await lab();
    check('a web page from the file list shows', p.end === true, p);   // the preview gets it as text, without its path, so not with the files next to it
    check('it reads no file, not even next to it, and shows none from elsewhere', refused(p), p);
    const signedIn = await app.js(`fetch('http://127.0.0.1:' + window.__backendPort + '/api/conversations', { credentials: 'include' }).then((r) => r.status, () => 0)`);
    check('it isn\'t signed in to the core, and the app\'s page is', p.core && !/^2/.test(p.core) && signedIn === 200, [p.core, signedIn]);
    check('it gets no permission', p.permission === 'denied' && p.location === 'refused', [p.permission, p.location]);
    check('it has a session of its own, in memory only', JSON.stringify(views().map((l) => l.slice(2, 4))) === '[[false,false]]', views());
    // the preview's own scripts in the page: height and scroll go to the app, picking an element works
    const heard = await app.js(`new Promise((r) => { const v = [...document.querySelectorAll('webview')].pop(), got = []; v.addEventListener('console-message', (e) => got.push(e.message)); v.executeJavaScript('window.scrollTo(0, 400)'); setTimeout(() => r(got), 1500); })`);
    const scripts = await guest('({ sync: window.__scrollSyncInitialized === true, inspect: "__inspectModeListeners" in window })');
    check('the preview\'s own scripts still run in it', !!scripts && (scripts.sync || scripts.inspect), [scripts, heard]);
    // the same page by its path: the preview's web view for a file whose path the app knows
    const byPath = 'file://' + path.join(work, 'guard-page.html');
    await app.js(`(() => { const v = document.createElement('webview'); v.setAttribute('webpreferences', 'allowRunningInsecureContent, javascript=yes'); v.src = ${JSON.stringify(byPath)}; v.id = 'gt2'; v.style.cssText = 'position:fixed;left:0;top:0;width:300px;height:200px'; document.body.append(v); return 0; })()`);
    p = await lab();
    check('by its path it shows with its own style sheet, script, picture and frame', p.own === 'rgb(255, 0, 0) 1' && p.picture === 'shows' && /inner/.test(p.frame), p);
    check('with the same limits, in the same kind of session', p.end === true && refused(p) && !/^2/.test(p.core) && p.permission === 'denied' && p.location === 'refused' && JSON.stringify(views().map((l) => l.slice(2, 4)).pop()) === '[false,false]', [p, views()]);
    // a second one from another folder beside it: each keeps to its own, and a page can't move itself to a wider one
    const two = path.join(root, 'work', 'two'); fs.mkdirSync(two); fs.writeFileSync(path.join(two, 'own.png'), PNG); fs.writeFileSync(path.join(two, 'two.html'), '<p>two</p>');
    await app.js(`(() => { const v = document.createElement('webview'); v.setAttribute('webpreferences', 'allowRunningInsecureContent, javascript=yes'); v.src = ${JSON.stringify('file://' + path.join(two, 'two.html'))}; v.id = 'gt5'; v.style.cssText = 'position:fixed;left:320px;top:0;width:300px;height:200px'; document.body.append(v); return 0; })()`); await sleep(2500);
    const pics = (id, list, move) => app.js(`document.getElementById(${JSON.stringify(id)}).executeJavaScript(${JSON.stringify(`(async () => { let moved = null; if (${JSON.stringify(move || '')}) { try { history.pushState({}, '', ${JSON.stringify(move || '')}); moved = location.href; } catch (e) { moved = e.name; } }
      const one = (s) => new Promise((r) => { const i = new Image(); i.onload = () => r('shows'); i.onerror = () => r('refused'); setTimeout(() => r('no answer'), 3000); i.src = s + '?' + Math.random(); }); return [await Promise.all(${JSON.stringify(list)}.map(one)), moved]; })()`)})`).catch((e) => [String(e)]);
    const pic = (dir) => pathToFileURL(path.join(dir, 'own.png')).href;
    const both = [await pics('gt2', [pic(work), pic(two)]), await pics('gt5', [pic(work), pic(two)])];
    check('two previews at once: each shows only what lies in its own folder', JSON.stringify(both.map((b) => b[0])) === '[["shows","refused"],["refused","shows"]]', both);
    const wide = await pics('gt5', [pic(work), pic(two)], elsewhere + '/moved.html');
    check('a page that changes its own address keeps its folder', JSON.stringify(wide[0]) === '["refused","shows"]', wide);
    console.log('      (its address after that: ' + String(wide[1]).replace(/.*\//, '.../') + ')');
    await app.js(`document.getElementById('gt2').remove(); document.getElementById('gt5').remove(); 0`);
    // links: one for each click goes to the system browser, and what the page does by itself stays here
    fs.writeFileSync(path.join(work, 'guard-out.html'), OUT(web)); asked.length = 0; lines = 0;
    await app.js(`(() => { const v = document.createElement('webview'); v.setAttribute('webpreferences', 'allowRunningInsecureContent, javascript=yes'); v.src = ${JSON.stringify('file://' + path.join(work, 'guard-out.html'))}; v.id = 'gt6'; v.style.cssText = 'position:fixed;left:0;top:0;width:300px;height:400px;z-index:99999'; document.body.append(v); return 0; })()`); await sleep(3500);
    const inView = (code) => app.js(`document.getElementById('gt6').executeJavaScript(${JSON.stringify(code)})`).catch((e) => String(e));
    const browser = async (does) => { const n = said('openExternal').length; await does(); return said('openExternal').slice(n).map((l) => l[1].replace(web, '')).join(); };
    const onIt = async (id, more) => { const r = await inView(`(() => { const b = document.getElementById(${JSON.stringify(id)}).getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`); return browser(() => press(r[0], r[1], more)); };
    // a finger, and Enter on a link that has the focus
    const tap = async (x, y) => { await app.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await sleep(60); await app.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(900); };
    const got = {};
    for (const [name, id, more] of [['left', 'plain', {}], ['middle', 'plain', { button: 'middle' }], ['Ctrl', 'plain', { modifiers: 2 }], ['Shift', 'plain', { modifiers: 8 }], ['new window', 'blank', {}], ['in a frame', 'frame', {}], ['two windows', 'two', {}]]) got[name] = await onIt(id, more);
    check('a web link in a preview opens the system browser once, however it is pressed', ['left', 'middle', 'Ctrl', 'Shift'].every((k) => got[k] === '/plain') && got['new window'] === '/blank', got);
    check('so does one in a frame', got['in a frame'] === '/framed', got);
    check('a page that wants two windows after one press gets one', got['two windows'] === '/w1', got);
    // an ordinary link works every time: ten presses in a row, and ten each 300 ms after the page has loaded. Not sooner: with Electron 45 a press
    // in the first 30 ms or so can land in the window around the page (tools/test-live-window-press.js: 11 of 160 lost, all 15 to 26 ms after the
    // load; none of 120 from 25 ms on; Electron 37 lost none of 140).
    const each = [];
    for (let i = 0; i < 20; i++) {
      if (i >= 10) await app.js(`new Promise((r) => { const v = document.getElementById('gt6'); const done = () => { v.removeEventListener('did-stop-loading', done); r(1); }; v.addEventListener('did-stop-loading', done); v.reload(); setTimeout(done, 8000); })`).then(() => sleep(300));
      each.push(await onIt('plain', {}));
    }
    check('an ordinary link opens the browser 20 times out of 20', each.every((e) => e === '/plain'), each);
    const spotIn = await inView(`(() => { const b = document.getElementById('plain').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
    const finger1 = await browser(() => tap(...spotIn));
    await app.js(`document.getElementById('gt6').focus(); 0`); await inView(`document.getElementById('plain').focus(); 1`);
    const enter1 = await browser(async () => { await app.key('Enter'); await sleep(900); });
    check('so do a finger and Enter, once each', finger1 === '/plain' && enter1 === '/plain', [finger1, enter1]);
    await sleep(1200); const self = await browser(async () => { await inView('window.go = 1'); await sleep(1500); });
    const right = await onIt('words', { button: 'right' }); await inView('window.go = 0');
    check('a page that opens one by itself gets none, not after the right button either', self === '' && right === '', [self, right]);
    const still = await inView('location.protocol + document.title + !!document.getElementById("plain")');
    check('the preview stays where it is', still === 'file:true', still);
    check('nothing in it asked the internet, or opened a connection to it', asked.length === 0 && lines === 0, [asked, lines]);
    await app.js(`document.getElementById('gt6').remove(); 0`);
    // a PDF comes from the core and needs the sign-in
    check('(setup) the PDF is in the file list and opens', await openFile('guard-doc.pdf'));
    await sleep(5000);
    const pdf = await app.js(`(() => { const v = [...document.querySelectorAll('webview')].pop(); return v ? { src: v.src.replace(/\\?.*/, ''), at: v.getURL().replace(/\\?.*/, ''), loading: v.isLoading() } : null; })()`);
    // the viewer's own elements depend on the Electron version (an embed element in the page in 37, none in 45): that the page is drawn is checked by its colour below
    const kind = await guest('document.contentType + " " + !!document.querySelector("embed")');
    check('a PDF still shows', !!pdf && /^http:.*\/api\/fs\/stream$/.test(pdf.at) && !pdf.loading && /^application\/pdf /.test(kind) && views().pop()[2] === true, [pdf, kind, views()]);

    // its tab is closed first: a PDF opened from the tab of another one isn't what this is about
    const first = await spot(`document.querySelector('span.truncate[title="guard-doc.pdf"]')`); if (first) await press(...first, { button: 'middle' }); await sleep(1000);
    check('(setup) the PDF with a link opens', await openFile('guard-link.pdf'));
    let over = null, seenViews = null;
    for (let i = 0; i < 20 && !over; i++) {
      await sleep(1000);
      [over, seenViews] = await app.js(`(() => { const all = [...document.querySelectorAll('webview')], v = all.filter((x) => x.getBoundingClientRect().width).pop(), b = v && v.getBoundingClientRect(); return [b && b.width ? [b.left + b.width / 2, b.top + b.height / 2] : null, all.map((x) => x.src.replace(/^.*[\\/=]/, ''))]; })()`);
    }
    if (!over && process.env.GUARD_SHOT) fs.writeFileSync(process.env.GUARD_SHOT, Buffer.from(((x) => x.data || (x.result && x.result.data) || '')(await app.send('Page.captureScreenshot', {})), 'base64'));
    check('(setup) its web view is there', !!over, [seenViews, over ? '' : await app.js('document.body.innerText.slice(-500)')]); await sleep(4000);
    // what is on the screen: this PDF's only page is one blue area (51, 153, 230). By eye, not by the viewer's elements, which change with Electron.
    const shot = ((x) => x.data || (x.result && x.result.data) || '')(await app.send('Page.captureScreenshot', { format: 'png' }));
    if (arg('--keep') && shot) fs.writeFileSync(path.join(arg('--keep'), 'pdf.png'), Buffer.from(shot, 'base64'));
    const colour = over && await app.js(`new Promise((r) => { const i = new Image(); i.onerror = () => r('no picture'); i.onload = () => { const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d'); x.drawImage(i, 0, 0); const k = i.width / innerWidth; r([...x.getImageData(Math.round(${over[0]} * k), Math.round(${over[1]} * k), 1, 1).data].slice(0, 3)); }; i.src = 'data:image/png;base64,${shot}'; })`);
    check('the PDF\'s page is drawn', Array.isArray(colour) && [51, 153, 230].every((n, i) => Math.abs(colour[i] - n) < 12), colour);
    const linked = over ? await browser(() => press(...over)) : 'not pressed';
    check('a link in a PDF opens the system browser, once', linked === '/pdf', linked);
    // a finger: whether the PDF viewer reports it depends on the Electron version. No Tab and Enter here: they would press the viewer's own buttons, Print too.
    if (over) {
      const finger = await browser(() => tap(...over));
      console.log('      (a link in a PDF, with a finger: ' + (finger || 'nothing') + ')');
      check('a finger on it never opens more than one', /^(?:\/pdf)?$/.test(finger), finger);
    }

    // the built-in browser's session: a web page in a preview tab, and an Office preview from another program's port
    const add = (src, id) => app.js(`(() => { const v = document.createElement('webview'); v.src = ${JSON.stringify(src)}; v.id = ${JSON.stringify(id)}; v.style.cssText = 'position:fixed;left:0;top:0;width:300px;height:200px'; document.body.append(v); return 0; })()`);
    await add(web + '/page', 'gt3'); await sleep(2500);
    const micIn = await guest(`navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => { s.getTracks().forEach((t) => t.stop()); return 'granted'; }, (e) => e.name)`);
    check('a web page in a preview tab is in the browser\'s session', JSON.stringify(views().pop().slice(2)) === '[false,true,true]', views());
    check('it doesn\'t get the microphone', micIn === 'NotAllowedError', micIn);
    // the same web view sent to another server's port, as when an Office file is opened again
    const srv2 = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end('<p>second server</p>'); }); await new Promise((r) => srv2.listen(0, '127.0.0.1', r));
    await app.js(`(() => { document.getElementById('gt3').src = ${JSON.stringify('http://127.0.0.1:' + srv2.address().port + '/')}; return 0; })()`); await sleep(2000);
    const second2 = await guest('document.body.innerText');
    const moves = await guest(`(() => { location.href = ${JSON.stringify(web + '/page')}; return 1; })()`); await sleep(1200); const after2 = await guest('document.body.innerText');
    check('a web view AionDX sends to another port shows it, and the page in it can\'t go back by itself', /second server/.test(second2) && moves === 1 && /second server/.test(after2), [second2, after2]);
    srv2.closeAllConnections(); srv2.close();
    await app.js(`document.getElementById('gt3').remove(); 0`);
    const mic = await app.js(`navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => { s.getTracks().forEach((t) => t.stop()); return 'granted'; }, (e) => e.name)`);
    check('AionDX\'s own window gets it, for voice', mic === 'granted', mic);
    const notice = await app.js(`Notification.requestPermission().then((p) => { const n = new Notification('Guard test', { silent: true }); return new Promise((r) => { n.onshow = () => { n.close(); r(p + ' shown'); }; n.onerror = () => r(p + ' error'); setTimeout(() => r(p + ' no answer'), 4000); }); })`);
    check('and notices', /^granted/.test(notice), notice); console.log('      (a notice: ' + notice + ')');
    // the web view that shows the PDF can't be sent to another address
    await add(await app.js(`'http://127.0.0.1:' + window.__backendPort + '/api/health'`), 'gt4'); await sleep(1500);
    const inApp = views().pop()[2];
    await app.js(`(() => { const v = document.getElementById('gt4'); v.loadURL(${JSON.stringify(web + '/page')}).catch(() => 0); return 0; })()`); await sleep(1500);
    const at = await app.js(`document.getElementById('gt4').executeJavaScript('location.href + " " + document.body.textContent')`).catch((e) => String(e));
    check('a web view in the app\'s session stays on the core\'s address', inApp === true && !String(at).includes('foreign'), [inApp, at]);
    await app.js(`document.getElementById('gt4').remove(); 0`);

    const office = path.join((standIn ? path.join(root, 'home', 'AppData', 'Local') : process.env.LOCALAPPDATA) || '', 'OfficeCLI', 'officecli.exe');
    const cli = (...a) => spawnSync(office, a, { cwd: work, encoding: 'utf8', windowsHide: true, timeout: 60000, env: Object.assign({}, process.env, { OFFICECLI_SKIP_UPDATE: '1' }) });
    // one that can't show a preview is replaced by AionCore: then this part is left out
    if (fs.existsSync(office) && cli('--version').status === 0 && cli('watch', '--help').status === 0) {
      console.log('      (the Office preview, with ' + (standIn ? 'a stand-in' : 'the OfficeCLI of this PC') + ')');
      const doc = path.join(work, 'guard-doc.docx');
      cli('create', doc); cli('add', doc, '/body', '--type', 'paragraph', '--prop', 'text=First words'); cli('close', doc);
      check('(setup) the Office file is in the file list and opens', await openFile('guard-doc.docx'));
      const says = async (want) => { let t = ''; for (let i = 0; i < (want === 'Second words' ? 8 : 40); i++) { await sleep(1000); t = String(await guest('document.body.innerText')); if (t.includes(want)) return true; } return t.slice(0, 200); };
      const first = await says('First words');
      check('the Office preview shows, in the browser\'s session', first === true && JSON.stringify(views().pop().slice(2)) === '[false,true,true]', [first, views()]);
      cli('add', doc, '/body', '--type', 'paragraph', '--prop', 'text=Second words'); cli('close', doc);
      const second = await says('Second words');
      // not counted: a change made by officecli outside the app didn't reach the open view before this patch either
      console.log('      (a change by officecli outside the app shows in the open view: ' + (second === true ? 'yes' : 'no') + ')');
      const before2 = said('openExternal').length;
      await guest(`(() => { const a = document.createElement('a'); a.href = ${JSON.stringify(web + '/office')}; a.textContent = 'x'; a.id = 'gl'; a.style.cssText = 'position:fixed;left:0;top:0;width:200px;height:60px;z-index:99999'; document.body.append(a); a.click(); return 1; })()`); await sleep(1500);
      check('a press in it that nobody made opens nothing', said('openExternal').length === before2, said('openExternal').slice(before2));
      const corner = await app.js(`(() => { const b = [...document.querySelectorAll('webview')].pop().getBoundingClientRect(); return [b.left + 40, b.top + 25]; })()`); await press(...corner);
      check('a web link in it opens the system browser, once', JSON.stringify(said('openExternal').slice(before2).map((l) => l[1])) === JSON.stringify([web + '/office']), said('openExternal').slice(before2));
      // closed and opened again: officecli serves it anew
      const tab = await spot(`document.querySelector('span.truncate[title="guard-doc.docx"]')`); if (tab) await press(...tab, { button: 'middle' }); await sleep(1500);
      const gone = await app.js(`!document.querySelector('span.truncate[title="guard-doc.docx"]')`);
      const back = await openFile('guard-doc.docx'), again = await says('First words');
      check('the Office file closed and opened again shows', !!tab && gone && back && again === true, [tab, gone, back, again]);
      cli('unwatch', doc);
    } else console.log('      (no OfficeCLI with a preview on this PC: the Office preview was not checked)');

    // the rest of the walk, then what the script rule stopped
    for (const h of ['agent', 'agent?aiondx=chats', 'agent?aiondx=typing', 'model', 'appearance', 'skills', 'tools', 'system', 'webui', 'about']) { await app.js(`location.hash = '#/settings/${h}'; 0`); await sleep(1500); }
    await app.js(`location.hash = '#/guid'; 0`); await sleep(1500);
    const ours = stopped();
    check('the script rule stopped none of AionDX\'s own scripts', ours.length === 0, ours);
    const ran = await app.js(`new Promise((r) => { window.__ran = 0; const d = document.createElement('div'); d.innerHTML = '<img src="x" onerror="window.__ran = 1">'; document.body.append(d); const s = document.createElement('script'); s.textContent = 'window.__ran = 2'; document.body.append(s); setTimeout(() => { d.remove(); r(window.__ran); }, 900); })`);
    check('and a script in markup doesn\'t run', ran === 0 && stopped().length > 0, [ran, stopped().length]);
    // the app's page takes scripts only from the app's own folder, shows no file in a frame, and its base can't be moved
    const other = await app.js(`(async () => { const wait = (e, where) => new Promise((r) => { e.onload = () => r('ran'); e.onerror = () => r('refused'); setTimeout(() => r('no answer'), 3000); where.append(e); });
      const script = (src) => { const s = document.createElement('script'); s.src = src; return wait(s, document.head).then((x) => x + ' ' + (window.ownScript || 0)); };
      const direct = await script(${JSON.stringify(pathToFileURL(path.join(work, 'own.js')).href)});
      const b = document.createElement('base'); b.href = ${JSON.stringify(pathToFileURL(work).href + '/')}; document.head.prepend(b); const base = document.baseURI === b.href, moved = await script('own.js'); b.remove();
      const f = document.createElement('iframe'); f.src = ${JSON.stringify(pathToFileURL(path.join(work, 'sub', 'inner.html')).href)}; await wait(f, document.body); let text = ''; try { text = f.contentDocument.body.innerText; } catch (e) { text = 'closed'; } f.remove();
      return { direct, base, moved, text }; })()`);
    const frames = said('request').filter((l) => l[2] === 'subFrame' && /inner\.html/.test(l[1])).pop();
    check('a script from another folder doesn\'t run in the app\'s page', other.direct === 'refused 0', other);
    check('nor with the page\'s base moved there', other.base === false && !/ 1$/.test(other.moved), other);
    check('and a file in a frame of the app\'s page doesn\'t show', !/inner/.test(other.text) && !!frames && frames[3] === true, [other, frames]);
  } catch (e) { check('no exception', false, e.stack); } finally {
    if (app) {
      await app.close();
      let net = ''; try { net = fs.readFileSync(netLog, 'utf8'); } catch (e) { /* none */ }
      check('the net log has the core\'s requests, and no name a page only mentions', /127\.0\.0\.1/.test(net) && !/ahead-(?:link|anchor)/.test(net), [net.length, (/.{80}ahead-(?:link|anchor).{40}/.exec(net) || [])[0]]);
    }
    srv.close();
    try { fs.rmSync(root, { recursive: true, force: true }); } catch (e) { /* temp */ }
    console.log('\n' + pass + '/' + (pass + fail) + ' passed');
    process.exit(fail ? 1 : 0);
  }
})();
