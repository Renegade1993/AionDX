#!/usr/bin/env node
/**
 * live-app.js - starts a built AionDX (default: the staged one, vendor\release\stage\AionDX) the way
 * smoke-standalone.js does, in a throwaway profile on its own debugging port, and hands back a small CDP
 * driver. For tests that need the real app (React's own message box, its attachment state, the backend) and not
 * the DOM harness in tools\dx-harness. Nothing of the installed AionDX or its data is touched: its own
 * --user-data-dir, AIONUI_E2E_TEST (no single-instance lock), no per-user setup (AIONDX_NO_ACTIVATE), and the
 * aionui:// link handler key exported first and put back afterwards.
 *
 *   const { launch } = require('./live-app');
 *   const app = await launch({ port: 9557, deadlineMs: 240000 });
 *   await app.js('document.title');           // Runtime.evaluate, returns the value
 *   await app.key('z', { ctrl: true });       // a real key press through the browser's input path
 *   await app.type('hello');                  // Input.insertText
 *   await app.firstRunDone();                 // waits out the first-run setup and its one page reload; call before making anything
 *   await app.close();                        // kills the process tree, restores the registry key
 *
 * Every launch has a hard deadline (deadlineMs, default 300 s): the process tree is killed when it passes.
 */
'use strict';

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const reg = (args) => spawnSync('reg.exe', args, { encoding: 'utf8', windowsHide: true, timeout: 15000 });

/** tools\hidden-run.exe, compiled from hidden-run.cs when it is missing or older than its source. Null when it cannot be built (the app then shows). */
function hiddenRun() {
  const src = path.join(__dirname, 'hidden-run.cs');
  const exe = path.join(__dirname, 'hidden-run.exe');
  try {
    if (!fs.existsSync(exe) || fs.statSync(exe).mtimeMs < fs.statSync(src).mtimeMs) {
      const csc = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
      const r = spawnSync(csc, ['/nologo', '/target:winexe', '/out:' + exe, src], { windowsHide: true, timeout: 60000, encoding: 'utf8' });
      if (r.status !== 0) { console.log('live-app: could not build hidden-run.exe, the app will show: ' + String(r.stdout || r.stderr).slice(0, 300)); return null; }
    }
    return exe;
  } catch (e) { return null; }
}

async function launch(opts) {
  opts = opts || {};
  const stage = opts.stage || path.join(ROOT, 'vendor', 'release', 'stage', 'AionDX');
  const exe = path.join(stage, opts.exeName || 'AionDX.exe');
  const port = opts.port || 9557;
  const profile = opts.profile || path.join(os.tmpdir(), 'aiondx-live-profile');
  const regBackup = path.join(os.tmpdir(), 'aiondx-live-aionui-protocol.reg');
  if (!fs.existsSync(exe)) throw new Error('no app at ' + exe);
  const hadKey = reg(['query', 'HKCU\\Software\\Classes\\aionui']).status === 0;
  if (hadKey) reg(['export', 'HKCU\\Software\\Classes\\aionui', regBackup, '/y']);
  if (!opts.keepProfile) fs.rmSync(profile, { recursive: true, force: true });
  fs.mkdirSync(profile, { recursive: true });
  // The app scans every drive for chats kept on one, and would take in and write back to the user's real packages (November 16th,
  // 2026): a test app looks only in an empty folder of its own, unless the test names the roots it wants.
  const roots = path.join(os.tmpdir(), 'aiondx-live-roots');
  fs.mkdirSync(roots, { recursive: true });
  const env = Object.assign({}, process.env, { AIONDX_NO_ACTIVATE: '1', AIONDX_NO_UPDATE_CHECK: '1', AIONDX_E2E_TEST: '1', AIONDX_E2E_USER_DATA_DIR: profile,
    AIONDX_PORTABLE_ROOTS: process.env.AIONDX_PORTABLE_ROOTS || (roots + path.sep) }, opts.env || {});
  // The Claude Code session this runs in must not be mistaken for the app's own: no runtime variables of an AionDX (or an earlier AionUi) go in.
  Object.keys(env).forEach((k) => { if (/^AION(DX|UI)_(RUNTIME_TOKEN|BASE_URL|USER_ID|CONVERSATION_ID|CDP_)/.test(k)) delete env[k]; });
  // Nor the installed AionDX's helpers on the inherited PATH: the app's agent detection runs what it finds there. Not enough on
  // its own: at start-up the app re-reads PATH from HKCU\Environment (hydrateWindowsProcessPath), so a helper folder listed in
  // the registry comes back. The real agy shim still logs one "--version" line per launch (2026-11-08).
  Object.keys(env).forEach((k) => {
    if (k.toUpperCase() === 'PATH') env[k] = String(env[k]).split(';').filter((p) => !/[\\/]AionDX[\\/]bin[\\/]?$/i.test(p.trim())).join(';');
  });
  // On a desktop nobody sees (tools\hidden-run.cs), so a test never puts a window on the user's screen. AIONDX_VISIBLE_TESTS=1 shows it.
  const appArgs = (opts.noUserDataDir ? [] : ['--user-data-dir=' + profile]).concat(['--remote-debugging-port=' + port]).concat(opts.args || []);   // noUserDataDir: the data-folder test, where the app picks its own folder under the APPDATA given in opts.env
  const quiet = process.env.AIONDX_VISIBLE_TESTS !== '1' ? hiddenRun() : null;
  const child = quiet ? spawn(quiet, [exe].concat(appArgs), { env, stdio: 'ignore', windowsHide: true, detached: false })
    : spawn(exe, appArgs, { env, stdio: 'ignore', windowsHide: true, detached: false });
  let closed = false;
  let deadline = null;
  const close = async () => {
    if (closed) return;
    closed = true;
    clearTimeout(deadline);        // a test that opens a second app must not be ended by the first one's deadline
    try { if (child.pid) spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 20000 }); } catch (e) { /* gone */ }
    try { if (hadKey && fs.existsSync(regBackup)) reg(['import', regBackup]); else if (!hadKey) reg(['delete', 'HKCU\\Software\\Classes\\aionui', '/f']); } catch (e) { /* best effort */ }
  };
  deadline = setTimeout(() => { console.log('live-app: deadline passed, killing the app'); close().then(() => process.exit(3)); }, opts.deadlineMs || 300000);
  if (deadline.unref) deadline.unref();
  child.on('error', () => { closed = true; });

  let page = null;
  for (let i = 0; i < 240 && !page; i++) {
    try {
      const list = await (await fetch('http://127.0.0.1:' + port + '/json')).json();
      page = list.find((x) => x.type === 'page' && /index\.html/.test(x.url));
    } catch (e) { /* not up yet */ }
    if (!page) await sleep(500);
  }
  if (!page) { await close(); throw new Error('the app never opened a page on the debugging port'); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let seq = 0;
  const waiting = new Map();
  const events = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } else if (m.method) events.push(m);
  };
  const send = (method, params) => new Promise((res) => { const id = ++seq; waiting.set(id, res); ws.send(JSON.stringify({ id, method, params: params || {} })); });
  const js = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { __error: (r.result.exceptionDetails.exception && r.result.exceptionDetails.exception.description) || r.result.exceptionDetails.text };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  const MODS = { alt: 1, ctrl: 2, meta: 4, shift: 8 };
  const KEYS = { Enter: 13, Backspace: 8, Tab: 9, Escape: 27, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Delete: 46, PageUp: 33, Home: 36 };
  const key = async (k, o) => {
    o = o || {};
    const modifiers = (o.ctrl ? MODS.ctrl : 0) | (o.shift ? MODS.shift : 0) | (o.alt ? MODS.alt : 0) | (o.meta ? MODS.meta : 0);
    const code = KEYS[k] || (k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0);
    const text = !o.ctrl && !o.alt && !o.meta && k.length === 1 ? k : (k === 'Enter' ? '\r' : undefined);
    const base = { key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, modifiers };
    await send('Input.dispatchKeyEvent', Object.assign({ type: text ? 'keyDown' : 'rawKeyDown' }, base, text ? { text, unmodifiedText: text } : {}));
    await send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base));
  };
  const type = (text) => send('Input.insertText', { text });
  // Serve a file in place of the app's own copy of a script (by the end of its URL), then reload the page: the real app, running the
  // edited page script without a rebuild. A folder can stand in for one of the app's own (overrideFolder: pictures the build has not copied
  // in yet). Other requests go on untouched.
  const overrides = [];
  let wired = false;
  const wire = async () => {
    if (!wired) {
      wired = true;
      ws.addEventListener('message', async (ev) => {
        const m = JSON.parse(ev.data);
        if (m.method !== 'Fetch.requestPaused') return;
        const url = m.params.request.url.split('?')[0];
        const hit = overrides.find((o) => (o.dir ? url.indexOf(o.urlEnd) >= 0 : url.endsWith(o.urlEnd)));
        if (hit && hit.dir) {
          // a file the folder does not have is a 404
          const name = decodeURIComponent(url.slice(url.indexOf(hit.urlEnd) + hit.urlEnd.length));
          const file = path.join(hit.dir, name);
          if (name && !/\.\.|[\\/]/.test(name) && fs.existsSync(file)) {
            await send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 200,
              responseHeaders: [{ name: 'Content-Type', value: /\.png$/i.test(name) ? 'image/png' : 'application/octet-stream' }, { name: 'Cache-Control', value: 'no-store' }],
              body: fs.readFileSync(file).toString('base64') });
          } else await send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 404, responseHeaders: [], body: '' });
        } else if (hit) {
          await send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 200,
            responseHeaders: [{ name: 'Content-Type', value: 'application/javascript; charset=utf-8' }, { name: 'Cache-Control', value: 'no-store' }],
            body: fs.readFileSync(hit.file).toString('base64') });
        } else await send('Fetch.continueRequest', { requestId: m.params.requestId });
      });
    }
    // every override asked for so far (a second call used to be served by the first one's pattern only, so its file was never replaced)
    await send('Fetch.enable', { patterns: overrides.map((o) => ({ urlPattern: '*' + o.urlEnd + (o.dir ? '*' : ''), requestStage: 'Request' })) });
  };
  const overrideScript = async (urlEnd, file) => {
    overrides.push({ urlEnd, file });
    await wire();
    await send('Page.reload', { ignoreCache: true });
  };
  // every request whose path holds urlPart is answered from that folder (the rest of the path is the file name); the page is not reloaded
  const overrideFolder = async (urlPart, dir) => {
    overrides.push({ urlEnd: urlPart, dir });
    await wire();
  };
  // A fresh profile's first-run setup writes aiondx.provisioned (v 2) to the client settings, switches Aion CLI off and reloads the page
  // once; a request made across that reload is cut off with no answer (the swap, Codex usage and chat-to-team tests each lost one).
  // Waits for the record, then for the reload, and gives back the record (null when it never came). Call it before making anything.
  const firstRunDone = async () => {
    let prov = null;
    for (let i = 0; i < 60; i++) {
      const d = await js(`(async () => { try {
        const r = await fetch('http://127.0.0.1:' + window.__backendPort + '/api/settings/client', { credentials: 'include' });
        const j = await r.json(); return (j && j.data !== undefined ? j.data : j) || null; } catch (e) { return null; } })()`);
      prov = d && !d.__error ? d['aiondx.provisioned'] : null;
      if (prov && Number(prov.v) >= 2) break;
      await sleep(1000);
    }
    await js('window.__firstRunMark = 1; 0');
    for (let i = 0; i < 20; i++) {
      const st = await js('[!!window.__firstRunMark, !!window.__aionDx && !!window.__backendPort, sessionStorage.getItem("aionui.dx.provision-reloaded")]');
      if (Array.isArray(st) && !st[0] && st[1]) break;          // reloaded and up again
      if (Array.isArray(st) && st[0] && st[2] && i >= 2) break; // this window already reloaded once, before the mark
      if (Array.isArray(st) && st[0] && i >= 8) break;          // no reload came
      await sleep(500);
    }
    return prov && Number(prov.v) >= 2 ? prov : null;
  };
  return { js, send, key, type, events, close, port, profile, page, sleep, overrideScript, overrideFolder, firstRunDone, pid: child.pid };
}

module.exports = { launch, sleep };
