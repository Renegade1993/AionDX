#!/usr/bin/env node
'use strict';
/**
 * test-live-window-press.js - does every press on a web link in a preview open the system browser? One line for each press: when it was sent,
 * when the main process heard its release, when the page asked to leave, what the window guard's rule says to that, and whether the browser was
 * called. The browser is a stand-in, nothing opens.
 *
 *   node tools\test-live-window-guard.js --prepare-copy <folder with AionDX.exe> <new folder>
 *   node tools\test-live-window-press.js --stage <new folder> [--scale 0.5] [--more 120] [--out result.jsonl]
 *
 * With --waits 0,25,50,100,200 every press comes that many milliseconds after a load, in turn, --more presses in all, and the result is given for each.
 * Otherwise: 40 presses as in test-live-window-guard.js (ten in a row, ten each right after the page has loaded again, and the same once more), then --more
 * further ones, all right after loading. The guard isn't changed: a second listener beside it notes the same events (AIONDX_GUARD_TEST_EXTRA).
 */
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
if (process.versions.electron) {   // loaded into the copy by the guard test's recorder
  module.exports = (e) => {
    const log = process.env.AIONDX_PRESS_FILE, note = (what, more) => fs.appendFileSync(log, JSON.stringify(Object.assign({ at: Date.now(), what }, more)) + '\n');
    const open = e.shell.openExternal; e.shell.openExternal = (url) => { note('browser', { url }); return open(url); };
    let last = Date.now(); setInterval(() => { const now = Date.now(); if (now - last > 150) note('main busy', { ms: now - last - 50 }); last = now; }, 50);
    e.app.on('web-contents-created', (_e, wc) => {
      if (wc.getType() !== 'webview') return;
      for (const name of ['input-event', 'before-mouse-event']) wc.on(name, (_ev, input) => { if (/^mouse(Down|Up)$/.test(input.type)) note(input.type, { by: name, button: input.button, modifiers: input.modifiers }); });
      wc.on('will-frame-navigate', (ev) => note('asks to leave', { url: ev.url, main: ev.isMainFrame }));
      wc.on('did-start-navigation', (ev) => note('starts loading', { url: ev.url, main: ev.isMainFrame }));
      for (const name of ['did-stop-loading', 'dom-ready', 'did-navigate']) wc.on(name, () => note(name));
      const set = wc.setWindowOpenHandler.bind(wc); wc.setWindowOpenHandler = (f) => set((d) => { note('asks to leave', { url: d.url, window: true }); return f(d); });
    });
  };
  return;
}
const { launch, sleep } = require('./live-app');
const arg = (n) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : null; };
if (!arg('--stage')) { console.error('give --stage, a copy made with test-live-window-guard.js --prepare-copy'); process.exit(2); }
if (process.argv.includes('--waits') && (!/^\d+(,\d+)*$/.test(arg('--waits') || '') || !(Number(arg('--more')) > 0))) { console.error('--waits needs its milliseconds, like 0,25,50, and --more with the number of presses'); process.exit(2); }
(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-live-press-')), file = path.join(root, 'press.jsonl'), log = path.join(root, 'log.jsonl');
  fs.writeFileSync(file, ''); fs.writeFileSync(log, '');
  const events = () => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const srv = http.createServer((_q, r) => r.end('')); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const web = 'http://127.0.0.1:' + srv.address().port, page = path.join(root, 'work', 'press.html');
  // the guard test's page, and it notes the presses it gets
  const OUT = new Function('web', 'return ' + /const OUT = \(web\) => (`[\s\S]*?`);\r?\n/.exec(fs.readFileSync(path.join(__dirname, 'test-live-window-guard.js'), 'utf8'))[1]);
  fs.mkdirSync(path.dirname(page));
  fs.writeFileSync(page, OUT(web).replace('<!doctype html>', '<!doctype html><script>window.GOT = []; for (const t of ["mousedown", "mouseup", "click"]) addEventListener(t, (e) => GOT.push([t, e.target.id || e.target.tagName, Math.round(performance.timeOrigin + e.timeStamp)]), true);</script>'));
  const home = { USERPROFILE: path.join(root, 'home'), HOME: path.join(root, 'home'), APPDATA: path.join(root, 'home', 'AppData', 'Roaming'), CODEX_HOME: path.join(root, 'home', '.codex'), LOCALAPPDATA: path.join(root, 'home', 'AppData', 'Local'), CLAUDE_CONFIG_DIR: path.join(root, 'home', '.claude'), OFFICECLI_SKIP_UPDATE: '1' };
  for (const k of ['USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR']) fs.mkdirSync(home[k], { recursive: true });
  let app = null, bad = 0; const all = [];
  try {
    app = await launch({ port: 9604, profile: path.join(root, 'profile'), stage: arg('--stage'), deadlineMs: 900000, env: Object.assign({ AIONDX_GUARD_TEST_FILE: log, AIONDX_GUARD_TEST_EXTRA: __filename, AIONDX_PRESS_FILE: file }, home), args: arg('--scale') ? ['--force-device-scale-factor=' + arg('--scale')] : [] });
    let up = false; for (let i = 0; i < 90 && !up; i++) { up = await app.js('!!(window.__aionDx && window.__backendPort)').catch(() => false); if (!up) await sleep(1000); }
    if (!up) throw new Error('the app did not come up');
    console.log('      Electron ' + await app.js('(/Electron\\/(\\S+)/.exec(navigator.userAgent) || [])[1] || navigator.userAgent'));
    const setUp = () => app.js(`(() => { window.MISSED = []; for (const t of ['mousedown', 'mouseup']) addEventListener(t, (e) => MISSED.push([t, e.target.id || e.target.tagName, Date.now()]), true);
      const v = document.createElement('webview'); v.setAttribute('webpreferences', 'allowRunningInsecureContent, javascript=yes'); v.src = ${JSON.stringify('file://' + page)}; v.id = 'gt6'; v.style.cssText = 'position:fixed;left:0;top:0;width:300px;height:400px;z-index:99999'; document.body.append(v); return 0; })()`);
    const inView = (code) => app.js(`document.getElementById('gt6').executeJavaScript(${JSON.stringify(code)})`).catch((e) => String(e));
    // the app's page may load once more after the start, and what was put into it is gone then
    const stands = async () => (await app.js('Array.isArray(window.MISSED)')) === true && (await inView('Array.isArray(window.GOT) && !!document.getElementById("plain")')) === true;
    await sleep(6000); let there = false;
    for (let i = 0; i < 4 && !there; i++) { const said = await setUp(); await sleep(3500); there = await stands(); if (!there) console.log('      not set up yet: ' + JSON.stringify(said)); }
    if (!there) throw new Error('the page with the link does not stand');
    // in a copy that wasn't prepared a press would open the real browser
    if (!events().some((e) => e.what === 'did-stop-loading')) throw new Error('this copy has no recorder: make one with test-live-window-guard.js --prepare-copy. Nothing was pressed');
    const cpu = () => os.cpus().reduce((a, c) => { const t = Object.values(c.times).reduce((x, y) => x + y, 0); return [a[0] + t, a[1] + c.times.idle]; }, [0, 0]);
    const more = Number(arg('--more') || 0), waits = arg('--waits') ? arg('--waits').split(',').map(Number) : null;
    for (let i = 0; i < (waits ? more : 40 + more); i++) {
      const again = !!waits || i >= 40 || i % 20 >= 10, busy = cpu();
      if (again) await app.js(`new Promise((r) => { const v = document.getElementById('gt6'); const done = () => { v.removeEventListener('did-stop-loading', done); r(1); }; v.addEventListener('did-stop-loading', done); v.reload(); setTimeout(done, 8000); })`);
      const b = await inView('(() => { const b = document.getElementById("plain").getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()');
      const wait = waits ? waits[i % waits.length] : 0; if (wait) await sleep(wait);
      const sent = Date.now();
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, x: b[0], y: b[1], button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
      const answered = Date.now() - sent;
      await sleep(900);
      const opened = () => events().filter((e) => e.at >= sent && e.what === 'browser').map((e) => e.url.replace(web, ''));
      const inTime = opened().join() === '/plain';
      if (!inTime) await sleep(waits ? 1500 : 4000);   // only late, or never?
      const list = (t) => { try { const l = JSON.parse(t); return Array.isArray(l) ? l : [['no list', String(t).slice(0, 200), sent]]; } catch (e) { return [['no list', String(t).slice(0, 200), sent]]; } };
      const got = list(await inView('JSON.stringify(GOT.splice(0))')), outer = list(await app.js('JSON.stringify(MISSED.splice(0))').catch((e) => String(e))), now = cpu(), ev = events().filter((e) => e.at >= sent - 400);
      const heard = ev.find((e) => e.at >= sent && e.what === 'mouseUp'), asks = ev.filter((e) => e.at >= sent && e.what === 'asks to leave');
      const loaded = events().filter((e) => e.at <= sent && e.what === 'did-stop-loading').pop();
      const one = { n: i + 1, wait, sinceLoaded: loaded ? sent - loaded.at : null, afterLoading: again, opened: opened(), inTime, answeredMs: answered, heardMs: heard ? heard.at - sent : null, asks: asks.map((e) => [e.url.replace(web, ''), e.at - sent, heard ? e.at - heard.at : null]), browserMs: ev.filter((e) => e.at >= sent && e.what === 'browser').map((e) => e.at - sent), cpu: Math.round(100 - 100 * (now[1] - busy[1]) / (now[0] - busy[0])), sentAt: sent, page: got.map((g) => [g[0], g[1], g[2] - sent]), outer: outer.map((g) => [g[0], g[1], g[2] - sent]) };
      one.why = inTime ? 'opened' : !heard ? 'the main process heard no release' : !asks.some((e) => /\/plain$/.test(e.url)) ? 'heard, but the page never asked to leave' : one.opened.length ? 'opened late or something else opened' : 'asked, but the guard kept it back';
      if (!inTime) { bad++; one.all = ev.map((e) => Object.assign({}, e, { at: e.at - sent })); }
      all.push(one);
      console.log(String(one.n).padStart(3) + (again ? ' after loading' : ' in a row     ') + '  heard ' + one.heardMs + ' ms, asked ' + JSON.stringify(one.asks) + ', browser ' + one.browserMs + ' ms, cpu ' + one.cpu + ' %: ' + one.why);
      if (i === 39 && !waits) console.log('      the first 40: ' + all.filter((o) => o.inTime).length + ' of 40 opened the browser');
    }
  } catch (e) { bad++; console.log('EXCEPTION ' + e.stack); } finally {
    if (app) await app.close();
    srv.close();
    if (arg('--out')) fs.writeFileSync(arg('--out'), all.map((o) => JSON.stringify(o)).join('\n') + '\n');
    const after = all.filter((o) => o.afterLoading), worst = Math.max(...all.flatMap((o) => o.asks.map((a) => a[2] || 0)));
    if (arg('--waits')) for (const w of new Set(all.map((o) => o.wait))) { const l = all.filter((o) => o.wait === w), t = l.map((o) => o.sinceLoaded).sort((a, b) => a - b); console.log('      ' + w + ' ms: ' + l.filter((o) => o.inTime).length + '/' + l.length + ' opened; sent ' + t[0] + ' to ' + t[t.length - 1] + ' ms after the load; press seen by the window around it: ' + l.filter((o) => o.outer.some((g) => g[0] === 'mousedown')).length); }
    console.log('\n' + all.filter((o) => o.inTime).length + '/' + all.length + ' opened the browser; right after loading ' + after.filter((o) => o.inTime).length + '/' + after.length + '; longest from release to asking ' + worst + ' ms');
    try { fs.rmSync(root, { recursive: true, force: true }); } catch (e) { /* temp */ }
    process.exit(bad ? 1 : 0);
  }
})();
