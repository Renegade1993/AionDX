#!/usr/bin/env node
/**
 * test-window-guard.js - aiondx-window-guard.js (patch 0009): which requests are cancelled and where a window may go. No Electron: install()
 * runs with a stand-in, so what the real hook is told is checked in the app itself (see PATCH.md).
 *
 *   node patches\0009-identity\test-window-guard.js
 */
'use strict';
const { install, serverOf, serverOfPath, mayLoad, ownMayLoad, samePage, isCore, sessionFor, previewMayLoad, PREVIEW, BROWSER } = require('./aiondx-window-guard');
const { withRule, wrong, inline, hash } = require('./script-rule');

let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + JSON.stringify(detail) + ']')); };

(async () => {
  for (const u of ['file://server.invalid/share/x.png', 'FILE://Server.invalid/x', 'file:////server.invalid/x', 'file:\\\\server.invalid\\x', 'file://10.0.0.1/x', 'file:///%5C%5Cserver.invalid/x', 'file:///.//server.invalid/x']) check('cancelled: ' + u, !mayLoad(u, '') && !mayLoad(u, 'other'));
  for (const u of ['file:///C:/a/x.png', 'file://localhost/C:/a/x.png', 'file://C:/a/x.png', 'http://server.invalid/x.png', 'https://example.com//x.png', 'data:image/png;base64,AA', 'blob:file:///x', 'devtools://devtools/x', 'about:blank']) check('left alone: ' + u, mayLoad(u, ''));
  check('AionDX\'s own server is allowed, and only that one', mayLoad('file://nas/AionDX/x.js', 'nas') && !mayLoad('file://nas2/x', 'nas'));
  for (const [p, s] of [['\\\\NAS\\apps\\AionDX\\resources\\app.asar', 'nas'], ['//nas/apps/x', 'nas'], ['\\\\?\\UNC\\nas\\apps\\x', 'nas'], ['C:\\AionDX\\app.asar', ''], ['\\\\?\\C:\\AionDX\\app.asar', ''], ['\\\\.\\pipe\\x', ''], ['', '']]) check('the server of ' + (p || 'nothing') + ' is ' + (s || 'none'), serverOfPath(p) === s, serverOfPath(p));
  check('one page, whatever comes after ? or #', samePage('file:///C:/a/index.html?x#y', 'file:///c:/A/index.html') && !samePage('file:///C:/a/other.html', 'file:///C:/a/index.html') && !samePage('https://a/', 'https://a/'));
  check('an address that cannot be read as a file: one is no server', serverOf('x') === null);

  // the preview: what its page may load from this PC
  const at = 'file:///C:/work/proj/page.html';
  for (const [what, url, type, page, want] of [
    ['a picture in its folder', 'file:///C:/work/proj/a.png', 'image', at, true],
    ['a style sheet below it', 'file:///C:/work/proj/css/deep/a.css', 'stylesheet', at, true],
    ['a font', 'file:///C:/work/proj/a.woff2', 'font', at, true], ['a film', 'file:///C:/work/proj/a.mp4', 'media', at, true],
    ['a script', 'file:///C:/work/proj/a.mjs?v=2', 'script', at, true],
    ['a page of its own in a frame', 'file:///C:/work/proj/sub/in.html', 'subFrame', at, true],
    ['capital letters', 'file:///c:/WORK/Proj/A.PNG', 'image', at, true],
    ['a space and an umlaut', 'file:///C:/my%20w%C3%B6rk/a.png', 'image', 'file:///C:/my%20w%C3%B6rk/page.html', true],
    ['the page itself', at, 'mainFrame', '', true],
    ['a folder above', 'file:///C:/work/a.png', 'image', at, false],
    ['a neighbour that begins alike', 'file:///C:/work/proj2/a.png', 'image', at, false],
    ['a way out with ..', 'file:///C:/work/proj/../a.png', 'image', at, false],
    ['a way out with %2e%2e', 'file:///C:/work/proj/%2e%2e/a.png', 'image', at, false],
    ['a way out with an encoded slash', 'file:///C:/work/proj/..%5Ca.png', 'image', at, false],
    ['a name that ends in a space', 'file:///C:/work/proj/..%20/a.png', 'image', at, false],
    ['a name with a dot at its end', 'file:///C:/work/proj/key.env.', 'image', at, false],
    ['a colon in a name', 'file:///C:/work/proj/key.env:a.js', 'script', at, false],
    ['another drive', 'file:///D:/work/proj/a.png', 'image', at, false],
    ['another PC', 'file://server.invalid/work/proj/a.png', 'image', at, false],
    ['another PC as the page', 'file://server.invalid/a.html', 'mainFrame', '', false],
    ['its own folder on another PC', 'file://nas/proj/a.png', 'image', 'file://nas/proj/page.html', false],
    ['reading a file', 'file:///C:/work/proj/.env', 'xhr', at, false],
    ['a file that is no page in a frame', 'file:///C:/work/proj/.env', 'subFrame', at, false],
    ['a file that is no script as a script', 'file:///C:/work/proj/.env', 'script', at, false],
    ['a file that is no style sheet as one', 'file:///C:/work/proj/notes.txt', 'stylesheet', at, false],
    ['anything else', 'file:///C:/work/proj/a.html', 'other', at, false],
    ['next to a page right on a drive', 'file:///C:/a.png', 'image', 'file:///C:/page.html', true],
    ['a folder below a page right on a drive', 'file:///C:/work/a.png', 'image', 'file:///C:/page.html', false],
    ['a file from unsaved text', 'file:///C:/work/a.png', 'image', 'data:text/html,x', false],
    ['a page that is gone', 'file:///C:/work/a.png', 'image', '', false],
  ]) check('preview, ' + what + ': ' + (want ? 'loads' : 'refused'), previewMayLoad(url, type, page) === want);
  for (const [src, partition, want] of [
    ['file://C:/a.html', '', PREVIEW], [' DATA:text/html,x', '', PREVIEW], ['file://server.invalid/a.html', '', PREVIEW],
    ['data:application/pdf;base64,AA', '', ''], ['http://127.0.0.1:4000/api/fs/stream?path=a.pdf', '', ''],
    ['http://127.0.0.1:4001/', '', BROWSER], ['http://localhost:4000/', '', BROWSER], ['https://127.0.0.1:4000/', '', BROWSER], ['http://127.0.0.1:4000@example.com/', '', BROWSER],
    ['https://example.com/', '', BROWSER], [' HTTPS://example.com/', '', BROWSER], ['file:///C:/a.html', 'persist:x', ''], ['https://example.com/', 'persist:x', ''], ['', '', ''], ['about:blank', '', '']]) {
    check('the session for ' + (src || 'nothing') + (partition && ', which chose one') + ': ' + (want || 'as it is'), sessionFor(src, partition, 4000) === want, sessionFor(src, partition, 4000));
  }
  check('no address is the core\'s before its port is known', !isCore('http://127.0.0.1:0/', 0) && !isCore('http://127.0.0.1/', 0) && sessionFor('http://127.0.0.1:4000/', '', 0) === BROWSER);

  const own = 'file:///C:/AionDX/resources/app.asar/out/renderer/index.html';
  for (const [what, url, type, want] of [
    ['its own script', 'file:///C:/AionDX/resources/app.asar/out/renderer/assets/a.js', 'script', true],
    ['its own script in other letters', 'file:///c:/aiondx/Resources/app.asar/out/renderer/a.js', 'script', true],
    ['a script from elsewhere', 'file:///C:/work/a.js', 'script', false], ['a script beside its folder', 'file:///C:/AionDX/resources/app.asar/out/main/a.js', 'script', false],
    ['a script by a way out', 'file:///C:/AionDX/resources/app.asar/out/renderer/..%2F..%2Fa.js', 'script', false],
    ['a file in a frame', 'file:///C:/AionDX/resources/app.asar/out/renderer/index.html', 'subFrame', false], ['a file as an object', 'file:///C:/work/a.html', 'object', false],
    ['a picture from anywhere on this PC', 'file:///C:/work/a.png', 'image', true], ['a web address in a frame', 'https://example.com/', 'subFrame', true],
  ]) check('the app\'s page, ' + what + ': ' + (want ? 'loads' : 'refused'), ownMayLoad(url, type, own) === want);

  const asked = [], on = {}, opened = [],
    main = { name: 'default' }, other = { name: 'other' }, prev = { name: 'preview' }, brow = { name: 'browser' };
  for (const s of [main, other, prev, brow]) { s.sets = 0; s.webRequest = { onBeforeSendHeaders: (filter, f) => { s.mainPages = filter; s.goTo = (url, more) => { let r; f({ url, resourceType: 'mainFrame', ...more }, (x) => { r = x.cancel; }); return r; }; }, onBeforeRequest: (filter, f) => { s.sets++; s.asks = filter.urls; s.ask = (url, more) => { let r; f({ url, resourceType: 'image', ...more }, (x) => { r = x.cancel; }); return r; }; } }; }
  for (const s of [prev, brow]) { s.setPermissionRequestHandler = (f) => { s.request = f; }; s.setPermissionCheckHandler = (f) => { s.may = f; }; s.setDevicePermissionHandler = (f) => { s.device = f; }; }
  const view = () => ({ at: '', isDestroyed: () => false, getType: () => 'webview', getURL() { return this.at; } }), views = { 5: view(), 6: view(), 7: view() };
  const electron = { app: { isPackaged: true, getAppPath: () => 'C:\\AionDX\\resources\\app.asar', on: (n, f) => { const b = on[n]; on[n] = b ? (...a) => { b(...a); f(...a); } : f; }, whenReady: () => Promise.resolve() }, session: { defaultSession: main, fromPartition: (p) => { const ses = p === PREVIEW ? prev : brow; asked.push(p); on['session-created'](ses); return ses; } }, webContents: { fromId: (id) => (views[id] ? views[id] : id === 8 ? { isDestroyed: () => false, getType: () => 'window', getURL: () => own } : null) }, shell: { openExternal: async (u) => { opened.push(u); } } };
  const warn = console.warn; console.warn = () => {};
  const guard = install(electron, own);
  on['session-created'](main); on['session-created'](other);
  await new Promise((r) => setTimeout(r, 0));
  check('every session has the listener, once', main.sets === 1 && other.sets === 1);
  check('it listens to every file: address and to nothing else', [main, other].every((x) => JSON.stringify(x.asks) === '["file://*/*"]'));
  check('it cancels a file on another PC and lets the others through', [main, other].every((s) => s.ask('file://server.invalid/x.png') === true && s.ask('file:///C:/x.png') === false && s.ask('https://example.com/x.png') === false));
  console.warn = warn;
  { const h = {}; on['web-contents-created']({}, { session: main, getType: () => 'window', on: (n, f) => { h[n] = f; } }); h['will-attach-webview']({}, {}, { src: 'file:///C:/work/page.html' }); h['did-attach-webview']({}, views[7]); }
  check('the preview\'s session is kept in memory only, and the browser\'s gets its rules too', JSON.stringify(asked) === JSON.stringify([PREVIEW, BROWSER]) && !PREVIEW.startsWith('persist:'), asked);
  for (const s of [prev, brow]) {
    check('the ' + s.name + '\'s session has its own rule for files', s.sets === 2 && s.ask('file:///C:/work/a.png', { webContentsId: 7 }) === false && s.ask('file:///C:/a.png', { webContentsId: 7 }) === true && s.ask('file:///C:/work/a.png') === true && s.ask('file://server.invalid/a.png', { webContentsId: 7 }) === true);
    const granted = ['fullscreen', 'clipboard-sanitized-write', 'clipboard-read', 'media', 'geolocation', 'notifications', 'openExternal', 'fileSystem'].filter((p) => { let y; s.request(null, p, (x) => { y = x; }); if (y !== s.may(null, p)) throw new Error(p); return y; });
    check('the ' + s.name + '\'s session grants full screen and copying, nothing else, and no device', granted.join() === 'fullscreen,clipboard-sanitized-write' && s.device({}) === false, granted);
  }
  // the app's own session
  check('its rule for main pages asks about web addresses only', JSON.stringify(main.mainPages) === '{"urls":["http://*/*","https://*/*"],"types":["mainFrame"]}');
  check('before the core\'s port is known no web view goes anywhere there', main.goTo('http://127.0.0.1:4000/x.pdf', { webContentsId: 7 }) === true);
  guard.coreIsAt(4000);
  check('then a web view stays on the core\'s address', main.goTo('http://127.0.0.1:4000/x.pdf', { webContentsId: 7 }) === false && main.goTo('http://127.0.0.1:4001/', { webContentsId: 7 }) === true && main.goTo('https://example.com/', { webContentsId: 7 }) === true && main.goTo('https://example.com/') === true);
  check('AionDX\'s own window isn\'t asked there', main.goTo('http://127.0.0.1:1/', { webContentsId: 8 }) === false);
  guard.coreIsAt(4002);
  check('a core that comes back on another port counts from then on', main.goTo('http://127.0.0.1:4000/x.pdf', { webContentsId: 7 }) === true && main.goTo('http://127.0.0.1:4002/x.pdf', { webContentsId: 7 }) === false);
  guard.coreIsAt(4000);
  const wc = (type, url, gone) => ({ getType: () => type, getURL: () => url, isDestroyed: () => !!gone });
  check('AionDX\'s own window gets the microphone and notices', guard.mayAsk(wc('window', own + '#/chat/1'), 'media', { isMainFrame: true }) && guard.mayAsk(wc('window', own), 'notifications', {}));
  check('a frame in it, another page in it, a window that is gone and nobody don\'t', !guard.mayAsk(wc('window', own), 'media', { isMainFrame: false }) && !guard.mayAsk(wc('window', 'https://example.com/'), 'media', { isMainFrame: true }) && !guard.mayAsk(wc('window', own, true), 'media', {}) && !guard.mayAsk(null, 'media', {}));
  check('a web view in its session gets full screen and copying only', ['fullscreen', 'clipboard-sanitized-write', 'media', 'geolocation', 'notifications'].filter((p) => guard.mayAsk(wc('webview', 'http://127.0.0.1:4000/x.pdf'), p, { isMainFrame: true })).join() === 'fullscreen,clipboard-sanitized-write');

  const page = (type, url, session) => {
    const h = {}; const wc = { session: session || main, getType: () => type, getURL: () => url, on: (n, f) => { h[n] = f; }, setWindowOpenHandler: (f) => { wc.open = f; } };
    on['web-contents-created']({}, wc);
    wc.attach = h['will-attach-webview']; wc.attached = h['did-attach-webview'];
    wc.go = (target, name, frame) => { opened.length = 0; let stopped = false; if (h[name || 'will-navigate']) h[name || 'will-navigate']({ url: target, isMainFrame: frame !== false, preventDefault: () => { stopped = true; } }); return (stopped ? 'stopped' : 'goes') + (opened.length ? ' browser ' + opened[0] : ''); };
    return wc;
  };
  const win = page('window', own + '#/chat/1');
  const attach = (src, partition) => { const prefs = {}, params = { src, partition }; win.attach({}, prefs, params); return [prefs.partition, params.partition].join(); };
  check('a web page in the preview gets that session, the others keep theirs', attach('file://C:/a.html') === PREVIEW + ',' + PREVIEW && attach('https://a/', 'persist:b') === ',persist:b' && attach('http://127.0.0.1:4000/a.pdf') === ',' && attach('http://127.0.0.1:4001/') === BROWSER + ',' + BROWSER);
  for (const [to, want] of [['https://example.com/a', 'stopped browser https://example.com/a'], ['http://127.0.0.1:1/', 'stopped browser http://127.0.0.1:1/'], ['file:///C:/other.html', 'stopped'], ['file://server.invalid/x.html', 'stopped'], ['mailto:a@b.invalid', 'stopped'], ['javascript:1', 'stopped'], ['data:text/html,x', 'stopped'], ['ms-settings:x', 'stopped'], [own, 'goes'], [own + '?a=1#/b', 'goes']]) check('the main window, to ' + to + ': ' + want, win.go(to) === want, win.go(to));
  // two previews at once, and one that gives itself another address
  for (const [id, src] of [[5, ' file://C:/one/page.html'], [6, 'file:///C:/two/page.html']]) { win.attach({}, {}, { src }); win.attached({}, views[id]); }
  const sees = (id) => ['one', 'two', 'three'].filter((d) => prev.ask('file:///C:/' + d + '/a.png', { webContentsId: id }) === false).join();
  check('two previews at once: each has its own folder', sees(5) === 'one' && sees(6) === 'two', [sees(5), sees(6)]);
  views[5].at = 'file:///C:/three/x.html';
  check('a page that gives itself another address keeps its folder', sees(5) === 'one', sees(5));
  win.attach({}, {}, { src: 'data:text/html,x' }); win.attached({}, views[6]);
  check('text has no folder', sees(6) === '', sees(6));
  check('a redirect too', win.go('https://example.com/a', 'will-redirect') === 'stopped browser https://example.com/a');
  check('not a frame inside the page', win.go('https://example.com/a', 'will-redirect', false) === 'goes');
  const look = page('offscreen', 'file:///C:/temp/look.html');
  check('the window that draws a DX Doc goes nowhere, and no browser opens', look.go('https://example.com/') === 'stopped' && look.go('file:///C:/temp/look.html') === 'goes');
  check('and opens no window', look.open({ url: 'https://example.com/' }).action === 'deny');
  check('the Docs pane\'s sign-in windows and web views are left alone', page('window', 'https://claude.ai/login', other).go('https://accounts.google.com/x') === 'goes' && page('webview', 'https://a/').go('https://b/') === 'goes');

  // the rule for the page's scripts
  const html = '\uFEFF<!doctype html>\r\n<html>\r\n  <head>\r\n    <meta charset="UTF-8" />\r\n    <script>\r\n      a("AionUi");\r\n    </script>\r\n    <script type="module" src="./a.js"></script>\r\n    <script>b()</script>\r\n  </head>\r\n</html>\r\n';
  const ruled = withRule(html);
  check('the page gets one rule, right after its charset, and nothing else changes', wrong(ruled) === '' && /<meta charset="UTF-8" \/>\r\n    <meta http-equiv="Content-Security-Policy"/.test(ruled) && ruled.replace(/    <meta http-equiv[^>]*>\r\n/, '') === html, wrong(ruled));
  check('it names the page\'s own scripts, with plain line ends, and rules out a moved base and objects', inline(html).length === 2 && ruled.includes(hash('\n      a("AionUi");\n    ')) && ruled.includes(hash('b()')) && /content="script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' blob: 'sha256-[^;]*; base-uri 'none'; object-src 'none'"/.test(ruled) && !ruled.includes('unsafe-inline'));
  check('a second run gives the same page', withRule(ruled) === ruled);
  const renamed = ruled.replace('AionUi', 'AionDX');
  check('a script changed afterwards is noticed, and a second run puts it right', /not in the rule/.test(wrong(renamed)) && wrong(withRule(renamed)) === '' && !withRule(renamed).includes(hash('\n      a("AionUi");\n    ')));
  check('a page without a rule, or with two, is noticed', /^0 rules/.test(wrong(html)) && /^2 rules/.test(wrong(ruled.replace(/(    <meta http-equiv[^>]*>\r\n)/, '$1$1'))));

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
