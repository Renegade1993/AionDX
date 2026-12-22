'use strict';
/**
 * AionDX: work that runs on time while the window is minimized or covered (December 22nd, 2026).
 *
 * Chromium slows the timers of a window nobody can see, down to about one run a minute. AionDX's page runs the Loop, scheduled sends,
 * account requests from agents and queued account moves from timers, so all of them waited. The main process's timers are not slowed:
 * every few seconds it calls window.__aiondxWake() in each window, and the page runs what is overdue, only while it is hidden (a visible
 * window's own timers are on time, and nothing runs twice). Loaded by patch 0009.
 */
const EVERY_MS = 3000;
const CALL = 'void (window.__aiondxWake && window.__aiondxWake())';

function install(electron, options) {
  const every = (options && options.ms) || EVERY_MS;
  const watched = new WeakSet();
  const watch = (win) => {
    if (!win || watched.has(win)) return;
    watched.add(win);
    const timer = setInterval(() => {
      try {
        if (win.isDestroyed()) { clearInterval(timer); return; }
        const wc = win.webContents;
        if (wc.isDestroyed() || wc.isLoading()) return;
        const sent = wc.executeJavaScript(CALL, true);
        if (sent && sent.catch) sent.catch(() => {});
      } catch { /* a window going away */ }
    }, every);
    if (timer.unref) timer.unref();   // never keeps the app open
    win.once('closed', () => clearInterval(timer));
  };
  electron.app.on('browser-window-created', (_event, win) => watch(win));
  try { electron.BrowserWindow.getAllWindows().forEach(watch); } catch { /* before the app is ready there are none */ }
}

module.exports = { install, EVERY_MS, CALL };
