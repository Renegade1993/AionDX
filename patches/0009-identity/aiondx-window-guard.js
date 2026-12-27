'use strict';
/**
 * aiondx-window-guard.js - what a page in AionDX's windows may load and where it may go (patches/0009-identity).
 *
 * 1. No page loads a file from another PC, however its address is written. Every such request is cancelled, in every session, so the rule
 *    also covers sound, video, frames, style sheets and the hidden window that draws a DX Doc. The one exception is the server AionDX
 *    itself was started from, as its own pages carry that name. Files on this PC are left alone, and other requests never come here.
 * 2. AionDX's windows stay on their own page. A click on a web link that no handler took opens the system browser; anything else is
 *    cancelled. The Docs pane, its sign-in windows and web views have their own rules or their own session and aren't touched.
 * 3. Nothing comes from the internet by itself. AionDX's own window reaches the core, and the voice provider for its voice; whatever else it
 *    asks for by http, https, ws or wss is cancelled. A picture is loaded by the main process after a click (aiondx-outside-net.js) and handed
 *    to the page. A page in the preview reaches nothing over the network, an Office preview only the port it was opened with. What was
 *    held back is told to AionDX's page, which draws the line above the preview. A web view opens no window; a web link goes to the system
 *    browser, one for each click or press of Enter.
 * 4. A web page in the preview (a file, or text not saved yet) has a session of its own, in memory only: no sign-in, and no permissions but
 *    full screen and copying. From this PC it loads what it shows, and only from its own folder. Any other web address gets a second
 *    session with the same rules; that includes the Office preview, which comes from another program's port. Only what comes from
 *    the core itself (a PDF) stays in the app's session, as it needs the sign-in, and it can't go to another address there.
 *    A page's folder is the one of the file its web view was opened with, whatever address the page has later.
 * 5. In the app's session only AionDX's own window, on its own page, gets permissions (the microphone, notices). A page there runs script
 *    files of the app only, and shows no file in a frame or an object.
 *
 * Electron keeps one onBeforeRequest listener per session. Nothing else in the app sets one; whoever needs another one adds it here.
 */
const path = require('path');
const { fileURLToPath } = require('url');
const outside = require('./aiondx-outside-net.js');

const PREVIEW = 'aiondx-preview', BROWSER = 'persist:aiondx-browser';

/** The server a file: address names, '' for a file on this PC, null for any other address. */
function serverOf(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'file:') return null;
    // no name, but a path that begins with a second slash, plain or encoded: nothing on this PC is spelled so
    return u.hostname.toLowerCase() || (/^\/(?:[\\/]|%5c|%2f)/i.test(u.pathname) ? '?' : '');
  } catch { return /^\s*file:/i.test(String(url)) ? '?' : null; }
}
/** The server in a Windows network path (\\server\share\...), as a file: address spells it; '' for a path on this PC. */
function serverOfPath(p) {
  const m = /^[\\/]{2}(?:[?.][\\/]UNC[\\/])?([^\\/?]+)[\\/]/i.exec(String(p || ''));
  return m && m[1] !== '.' ? serverOf('file://' + m[1] + '/') || '' : '';
}
function mayLoad(url, ownServer) {
  const server = serverOf(url);
  return !server || (!!ownServer && server === ownServer);
}
/** What a page in the app's session may do with a file: run a script of the app's own folder, show no file in a frame or an object, and load
 *  the rest (pictures, styles, fonts, sound). */
function ownMayLoad(url, type, ownPage) {
  if (!/^(?:script|subFrame|object)$/.test(type) || serverOf(url) === null) return true;
  try {
    return type === 'script' && path.normalize(fileURLToPath(url)).toLowerCase().startsWith(path.dirname(path.normalize(fileURLToPath(ownPage))).toLowerCase() + path.sep);
  } catch { return false; }
}
/** Whether two addresses are the same local page, whatever comes after ? or #. */
function samePage(a, b) {
  const file = (u) => { const x = new URL(u); x.search = ''; x.hash = ''; return path.normalize(fileURLToPath(x)).toLowerCase(); };
  try { return file(a) === file(b); } catch { return false; }
}

/** Whether an address is the core's: exactly http://127.0.0.1:<its port>. */
function isCore(url, port) {
  try { return !!port && new URL(url).origin === 'http://127.0.0.1:' + port; } catch { return false; }
}
/** The session a web view gets, '' to leave it as the page asked: one it chose itself, the preview's for a web page from a file or from text,
 *  the browser's for a web address that isn't the core's. */
function sessionFor(src, partition, corePort) {
  if (partition) return '';
  if (/^\s*(?:file|data):/i.test(src || '')) return /^\s*data:application\/pdf/i.test(src) ? '' : PREVIEW;
  return /^\s*https?:/i.test(src || '') && !isCore(src, corePort) ? BROWSER : '';
}
const VOICE = 'https://api.elevenlabs.io';
const isWeb = (url) => /^(?:https?|wss?):/i.test(url);
/** The port of an address on this PC (http or ws), 0 for any other address. */
function portHere(url) {
  try { const u = new URL(url); return /^(?:http|ws):$/.test(u.protocol) && /^(?:127\.0\.0\.1|localhost)$/.test(u.hostname) ? Number(u.port) || 80 : 0; } catch { return 0; }
}
/** Whether something in the app's session may ask a web address. by: 'window' (AionDX's own page, not a frame in it), 'main' (the main process
 *  itself), 'other'. The core's route that fetches a picture from the internet stays closed. */
function ownMayReach(url, { type, method, by, corePort }) {
  let u; try { u = new URL(url); } catch { return false; }
  if (corePort && u.hostname === '127.0.0.1' && portHere(url) === corePort) { try { return !/fetch-remote-image/i.test(decodeURIComponent(u.pathname)); } catch { return false; } }
  if (by === 'main') return type === 'xhr' || type === 'other';
  // the browser asks with OPTIONS first, and doesn't always say for whom
  return u.origin === VOICE && ((by === 'window' && type === 'xhr') || method === 'OPTIONS');
}
/** Whether a page in the preview may ask a web address: only the port on this PC it was opened with, 0 for none, and never the core's. */
const viewMayReach = (url, port, corePort) => !!port && port !== corePort && portHere(url) === port;
const foreignMay = (permission) => permission === 'fullscreen' || permission === 'clipboard-sanitized-write';
/** What the page in the preview may load from this PC: what it shows, from its own folder and below. A page right on a drive: only the files
 * next to it. type is the request's resourceType, page the address its web view was opened with. */
function previewMayLoad(url, type, page) {
  try {
    if (serverOf(url) !== '') return false;
    if (type === 'mainFrame') return true;
    const file = path.normalize(fileURLToPath(url)).toLowerCase(), folder = path.dirname(path.normalize(fileURLToPath(page)).toLowerCase());
    // Windows reads names that end in a dot or a space, or have a colon in them, as something else than they look like
    if (/[. ](?:\\|$)|:/.test(file.slice(2))) return false;
    if (path.dirname(file) !== folder && (path.dirname(folder) === folder || !file.startsWith(folder + path.sep))) return false;
    // a script's file has to be one, and a style sheet's too: the page could read what other files set there
    if (type === 'script') return /\.(?:[cm]?jsx?|[cm]?tsx?)$/.test(file);
    if (type === 'stylesheet') return /\.css$/.test(file);
    return /^(?:image|font|media)$/.test(type) || (type === 'subFrame' && /\.x?html?$/.test(file));
  } catch { return false; }
}

function install(electron, ownPage) {
  const { app, session, shell, webContents, ipcMain } = electron;
  // no page has names looked up ahead of time: the engine does that past the listeners below. It counts only before the app is ready.
  if (app.commandLine) {
    const had = app.commandLine.getSwitchValue('blink-settings');
    app.commandLine.appendSwitch('blink-settings', (had ? had + ',' : '') + 'dnsPrefetchingEnabled=false');
  }
  // a server that asks the main process itself for a certificate of this person gets none. Without an answer Electron takes the first that fits,
  // from version 44 on. A window that asks is left as it is: the Docs pane's sign-in may need one.
  app.on('select-client-certificate', (ev, wc, _url, _list, answer) => { if (!wc) { ev.preventDefault(); answer(); } });
  let corePort = 0;
  const asker = (details) => { const wc = details.webContents || (details.webContentsId ? webContents.fromId(details.webContentsId) : null); return wc && !wc.isDestroyed() ? wc : null; };
  // the dev server's page, never in the packaged app
  const isDevPage = (url) => !app.isPackaged && /^http:\/\/(localhost|127\.0\.0\.1):/.test(url);
  const ownServer = serverOfPath(app.getAppPath());
  const guarded = new WeakSet();
  // every file: address, with or without a server's name in it (tools/test-live-window-guard.js checks both). These filters name no types on
  // purpose: a request of a type a filter doesn't name goes past the listener.
  const files = { urls: ['file://*/*'] };
  const all = { urls: ['file://*/*', 'http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] };
  // one line in the log for each kind of thing and site
  const told = new Set();
  const hostOf = (url) => { try { return new URL(url).host; } catch { return ''; } };
  const tell = (text) => { if (told.has(text) || told.size > 500) return; told.add(text); console.warn('[AionDX] ' + text); };
  /** Who asks for something in the app's session. */
  const byWhom = (details) => {
    if (!details.webContents && !details.webContentsId) return 'main';
    const wc = asker(details);
    if (!wc || wc.getType() !== 'window' || !(samePage(wc.getURL(), ownPage) || isDevPage(wc.getURL()))) return 'other';
    return details.frame && details.frame.parent ? 'other' : 'window';
  };
  const guardSession = (ses) => {
    if (!ses || guarded.has(ses)) return;
    guarded.add(ses);
    // only the app's own session: the Docs pane is a web page by design, and so are the sessions of others
    const own = ses === session.defaultSession;
    ses.webRequest.onBeforeRequest(own ? all : files, (details, callback) => {
      if (isWeb(details.url)) {
        const by = own ? byWhom(details) : '';
        const may = !own || ownMayReach(details.url, { type: details.resourceType, method: details.method, by, corePort }) || (!app.isPackaged && !!portHere(details.url) && by !== 'other');
        if (!may) tell('not loaded from the internet by itself: ' + details.resourceType + ' from ' + hostOf(details.url));
        return callback({ cancel: !may });
      }
      const ok = mayLoad(details.url, ownServer) && ownMayLoad(details.url, details.resourceType, ownPage);
      if (!ok) console.warn('[AionDX] a page asked for a file it may not load (' + details.resourceType + '); cancelled');
      callback({ cancel: !ok });
    });
  };
  app.on('session-created', guardSession);
  app.whenReady().then(() => guardSession(session.defaultSession));

  // pages that aren't AionDX's own. The file each web view was opened with, '' for text and web addresses: a page can change its own address.
  const openedWith = new WeakMap();
  // the port on this PC a web view was opened with, and the sites it asked for in vain; the page hears of those
  const portOf = new WeakMap(), missed = new Map();
  const held = (view, url) => {
    const host = hostOf(url);
    if (!view || !host || (corePort && portHere(url) === corePort)) return;
    let m = missed.get(view.id);
    if (!m) {
      const id = view.id, page = view.hostWebContents;
      missed.set(id, m = { hosts: new Set(), later: null });
      // its line goes with it
      view.once('destroyed', () => { clearTimeout(m.later); missed.delete(id); if (page && !page.isDestroyed()) page.send('aiondx:outside-event', { id, hosts: [] }); });
    }
    if (m.hosts.has(host) || m.hosts.size >= 50) return;
    m.hosts.add(host);
    sayMissed(view, m);
  };
  const sayMissed = (view, m) => {
    if (m.later) return;
    m.later = setTimeout(() => { m.later = null; const page = !view.isDestroyed() && view.hostWebContents; if (page && !page.isDestroyed()) page.send('aiondx:outside-event', { id: view.id, hosts: [...m.hosts] }); }, 100);
  };
  const guardForeign = (ses) => {
    ses.setPermissionRequestHandler((_wc, permission, answer) => answer(foreignMay(permission)));
    ses.setPermissionCheckHandler((_wc, permission) => foreignMay(permission));
    ses.setDevicePermissionHandler(() => false);
    // a second lock, for what doesn't pass the listener below: a proxy that isn't there. Addresses on this PC don't use one.
    if (ses.setProxy) Promise.resolve(ses.setProxy({ mode: 'fixed_servers', proxyRules: '127.0.0.1:9' })).catch(() => {});
    // takes the place of the listener every session gets; other PCs are refused here too
    ses.webRequest.onBeforeRequest(all, (details, callback) => {
      const wc = asker(details);
      if (isWeb(details.url)) {
        const may = ses !== preview() && viewMayReach(details.url, (wc && portOf.get(wc)) || 0, corePort);
        if (!may) held(wc, details.url);
        return callback({ cancel: !may });
      }
      callback({ cancel: !previewMayLoad(details.url, details.resourceType, (wc && openedWith.get(wc)) || '') });
    });
  };
  const preview = () => session.fromPartition(PREVIEW);
  app.whenReady().then(() => {
    for (const name of [PREVIEW, BROWSER]) guardForeign(session.fromPartition(name));
    // a web view in the app's session shows what the core serves and goes nowhere else
    session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['http://*/*', 'https://*/*'], types: ['mainFrame'] }, (details, callback) => {
      const wc = asker(details);
      callback({ cancel: (!wc || wc.getType() === 'webview') && !isCore(details.url, corePort) });
    });
  });

  // a web view opens no window and stays where it is. A web link it wants to follow goes to the system browser, one for each click or key.
  const pressed = new WeakMap();
  const outsideOf = (wc, url) => {
    if (!/^https?:\/\//i.test(url)) return;
    const at = pressed.get(wc) || 0;
    pressed.delete(wc);
    if (Date.now() - at < 1000) Promise.resolve(shell.openExternal(url)).catch(() => {});
    else if (wc.session !== session.defaultSession) held(wc, url);   // a PDF from the core loads nothing from there: no line for it
  };
  const guardView = (wc) => {
    wc.setWindowOpenHandler(({ url }) => { outsideOf(wc, String(url || '')); return { action: 'deny' }; });
    if (wc.setWebRTCIPHandlingPolicy) wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
    // the left or the middle button, a finger, Enter or Space. Not every event says which button it was; the one that does comes with it.
    let otherButton = false;
    const heard = (_ev, input) => {
      const with_ = (input.modifiers || []).join(' ').toLowerCase();
      if (input.type === 'mouseDown') otherButton = input.button ? !/^(?:left|middle)$/.test(input.button) : /right/.test(with_) || (otherButton && !/left|middle/.test(with_));
      if (input.type === 'mouseUp' && (input.button ? !/^(?:left|middle)$/.test(input.button) : otherButton)) return;
      const key = /^(?:rawKeyDown|keyDown)$/.test(input.type) && !input.isAutoRepeat && !/autorepeat/.test(with_) && /^(?:Enter|Return|Space| )$/.test(input.key || input.keyCode || '');
      if (key || input.type === 'mouseUp' || input.type === 'gestureTap') pressed.set(wc, Date.now());
    };
    for (const name of ['input-event', 'before-mouse-event', 'before-input-event']) wc.on(name, heard);
    // what a start of a navigation changed. When the page in the web view started it, Electron asks right after that whether it may
    // (will-frame-navigate), and nothing of it counts until then.
    let started = null;
    wc.on('will-frame-navigate', (ev) => {
      const url = String(ev.url || '');
      if (started && ev.isMainFrame !== false && started.url === url) {
        portOf.set(wc, started.port);
        const m = missed.get(wc.id);
        if (m && started.hosts.length) { for (const h of started.hosts) m.hosts.add(h); sayMissed(wc, m); }
        started = null;
      }
      if (!isWeb(url) || viewMayReach(url, portOf.get(wc) || 0, corePort) || (wc.session === session.defaultSession && isCore(url, corePort))) return;
      ev.preventDefault();
      outsideOf(wc, url);
    });
    wc.on('did-start-navigation', (ev) => {
      if (!ev.isMainFrame || ev.isSameDocument) return;
      // AionDX's page gave the same web view another address: an Office file opened again has a new port
      const m = missed.get(wc.id);
      started = { url: String(ev.url || ''), port: portOf.get(wc) || 0, hosts: m ? [...m.hosts] : [] };
      const port = wc.session === session.fromPartition(BROWSER) ? portHere(ev.url) : 0;
      if (port && port !== corePort) portOf.set(wc, port);
      if (m && m.hosts.size) { m.hosts.clear(); sayMissed(wc, m); }
    });
    wc.on('did-navigate', () => { started = null; });
  };
  app.on('web-contents-created', (_event, wc) => {
    const type = wc.getType();
    if (type === 'webview') return guardView(wc);
    if (type !== 'window' && type !== 'offscreen') return;
    // Electron says the one right after the other, for the same web view
    let next = '', nextPort = 0;
    wc.on('will-attach-webview', (ev, prefs, params) => {
      const asks = params.partition || prefs.partition;
      // a session nobody has rules for: no web view at all
      if (asks && asks !== PREVIEW && asks !== BROWSER) { ev.preventDefault(); return tell('a web view asked for a session of its own; not opened'); }
      const name = sessionFor(params.src, params.partition, corePort);
      if (name) params.partition = prefs.partition = name;
      next = /^\s*file:/i.test(params.src || '') ? params.src.trim() : '';
      nextPort = portHere(params.src);
      // a page's link that wants a window is heard this way, and the window refused (guardView)
      prefs.disablePopups = false; prefs.allowRunningInsecureContent = false;
    });
    wc.on('did-attach-webview', (_ev, view) => { openedWith.set(view, next); portOf.set(view, nextPort); next = ''; nextPort = 0; });
    const stay = (ev, url, _inPlace, isMainFrame) => {
      if (wc.session !== session.defaultSession || (ev.isMainFrame ?? isMainFrame) === false) return;
      const target = String(ev.url || url || '');
      const here = wc.getURL();
      if (samePage(target, ownPage) || samePage(target, here)) return;
      if (isDevPage(here) && new URL(target).origin === new URL(here).origin) return;
      ev.preventDefault();
      // only from the app's own page: nobody clicks in the hidden windows
      if (samePage(here, ownPage) && /^https?:\/\//i.test(target)) Promise.resolve(shell.openExternal(target)).catch(() => {});
    };
    wc.on('will-navigate', stay);
    wc.on('will-redirect', stay);
    // the window that draws a DX Doc opens no other window
    if (type === 'offscreen') wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  });

  // what the page may ask for: pictures from the internet somebody clicked on, those that are here already, and what the previews went without
  const kept = outside.pictures({ corePort: () => corePort, said: tell });
  if (ipcMain) ipcMain.handle('aiondx:outside', async (ev, req) => {
    const f = ev.senderFrame, wc = ev.sender;
    if (!f || f !== wc.mainFrame || wc.getType() !== 'window' || wc.session !== session.defaultSession || !(samePage(f.url, ownPage) || isDevPage(f.url))) return {};
    if (req && req.op === 'load') return kept.load(req.urls);
    if (req && req.op === 'have') return kept.have(req.urls);
    if (req && req.op === 'missed') { const out = {}; for (const [id, m] of missed) { const view = webContents.fromId(id); if (view && !view.isDestroyed() && view.hostWebContents === wc) out[id] = [...m.hosts]; } return out; }
    return {};
  });

  return {
    /** The core's port, told each time the page asks for it and is signed in to it. */
    coreIsAt: (port) => { corePort = Number(port) || 0; },
    /** Whether a page in the app's session gets a permission it asks for. */
    mayAsk: (wc, permission, details) => {
      if (!wc || wc.isDestroyed()) return false;
      if (wc.getType() !== 'window') return foreignMay(permission);
      return !(details && details.isMainFrame === false) && (samePage(wc.getURL(), ownPage) || isDevPage(wc.getURL()));
    },
  };
}

module.exports = { install, ownMayReach, viewMayReach, portHere, serverOf, serverOfPath, mayLoad, ownMayLoad, samePage, isCore, sessionFor, previewMayLoad, PREVIEW, BROWSER };
