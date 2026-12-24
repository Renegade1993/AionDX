'use strict';
/**
 * aiondx-window-guard.js - what a page in AionDX's windows may load and where it may go (patches/0009-identity).
 *
 * 1. No page loads a file from another PC, however its address is written. Every such request is cancelled, in every session, so the rule
 *    also covers sound, video, frames, style sheets and the hidden window that draws a DX Doc. The one exception is the server AionDX
 *    itself was started from, as its own pages carry that name. Files on this PC are left alone, and other requests never come here.
 * 2. AionDX's windows stay on their own page. A click on a web link that no handler took opens the system browser; anything else is
 *    cancelled. The Docs pane, its sign-in windows and web views have their own rules or their own session and aren't touched.
 * 3. A web page in the preview (a file, or text not saved yet) has a session of its own, in memory only: no sign-in, and no permissions but
 *    full screen and copying. From this PC it loads what it shows, and only from its own folder. Any other web address goes to the built-in
 *    browser's session, with the same rules; that includes the Office preview, which comes from another program's port. Only what comes from
 *    the core itself (a PDF) stays in the app's session, as it needs the sign-in, and it can't go to another address there.
 *    A page's folder is the one of the file its web view was opened with, whatever address the page has later.
 * 4. In the app's session only AionDX's own window, on its own page, gets permissions (the microphone, notices). A page there runs script
 *    files of the app only, and shows no file in a frame or an object.
 *
 * Electron keeps one onBeforeRequest listener per session. Nothing else in the app sets one; whoever needs another one adds it here.
 */
const path = require('path');
const { fileURLToPath } = require('url');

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
  const { app, session, shell, webContents } = electron;
  let corePort = 0;
  const asker = (details) => { const wc = details.webContents || (details.webContentsId ? webContents.fromId(details.webContentsId) : null); return wc && !wc.isDestroyed() ? wc : null; };
  // the dev server's page, never in the packaged app
  const isDevPage = (url) => !app.isPackaged && /^http:\/\/(localhost|127\.0\.0\.1):/.test(url);
  const ownServer = serverOfPath(app.getAppPath());
  const guarded = new WeakSet();
  // every file: address, with or without a server's name in it (tools/test-live-window-guard.js checks both)
  const files = { urls: ['file://*/*'] };
  const guardSession = (ses) => {
    if (!ses || guarded.has(ses)) return;
    guarded.add(ses);
    ses.webRequest.onBeforeRequest(files, (details, callback) => {
      const ok = mayLoad(details.url, ownServer) && ownMayLoad(details.url, details.resourceType, ownPage);
      if (!ok) console.warn('[AionDX] a page asked for a file it may not load (' + details.resourceType + '); cancelled');
      callback({ cancel: !ok });
    });
  };
  app.on('session-created', guardSession);
  app.whenReady().then(() => guardSession(session.defaultSession));

  // pages that aren't AionDX's own. The file each web view was opened with, '' for text and web addresses: a page can change its own address.
  const openedWith = new WeakMap();
  const guardForeign = (ses) => {
    ses.setPermissionRequestHandler((_wc, permission, answer) => answer(foreignMay(permission)));
    ses.setPermissionCheckHandler((_wc, permission) => foreignMay(permission));
    ses.setDevicePermissionHandler(() => false);
    // takes the place of the listener every session gets; other PCs are refused here too
    ses.webRequest.onBeforeRequest(files, (details, callback) => {
      const wc = asker(details);
      callback({ cancel: !previewMayLoad(details.url, details.resourceType, (wc && openedWith.get(wc)) || '') });
    });
  };
  app.whenReady().then(() => {
    for (const name of [PREVIEW, BROWSER]) guardForeign(session.fromPartition(name));
    // a web view in the app's session shows what the core serves and goes nowhere else
    session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['http://*/*', 'https://*/*'], types: ['mainFrame'] }, (details, callback) => {
      const wc = asker(details);
      callback({ cancel: (!wc || wc.getType() === 'webview') && !isCore(details.url, corePort) });
    });
  });

  app.on('web-contents-created', (_event, wc) => {
    const type = wc.getType();
    if (type !== 'window' && type !== 'offscreen') return;
    // Electron says the one right after the other, for the same web view
    let next = '';
    wc.on('will-attach-webview', (_ev, prefs, params) => {
      const name = sessionFor(params.src, params.partition, corePort);
      if (name) params.partition = prefs.partition = name;
      next = /^\s*file:/i.test(params.src || '') ? params.src.trim() : '';
    });
    wc.on('did-attach-webview', (_ev, view) => { openedWith.set(view, next); next = ''; });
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

  return {
    /** The core's port, told each time the page is signed in to it. */
    coreIsAt: (port) => { corePort = Number(port) || 0; },
    /** Whether a page in the app's session gets a permission it asks for. */
    mayAsk: (wc, permission, details) => {
      if (!wc || wc.isDestroyed()) return false;
      if (wc.getType() !== 'window') return foreignMay(permission);
      return !(details && details.isMainFrame === false) && (samePage(wc.getURL(), ownPage) || isDevPage(wc.getURL()));
    },
  };
}

module.exports = { install, serverOf, serverOfPath, mayLoad, ownMayLoad, samePage, isCore, sessionFor, previewMayLoad, PREVIEW, BROWSER };
