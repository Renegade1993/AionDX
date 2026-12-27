// AionDX's core is started only once the window's engine (Electron) has its first processes up. In the main process.
// On Windows a program started at the same moment as one of them can keep the app from being told that a page has crashed, so the core is kept apart from them.
'use strict';

const LIMIT = 5000;   // ms: the core never waits longer than this. Without its engine the window couldn't show anything yet either
const EXTRA = 1000;   // ms after drawing and network are up in which the early page process may still come. Electron 45 starts one in AionDX every time
const STEP = 10;

/** Resolves with { ms, all, page }: how long it took, whether drawing and network were up by then, and whether the early page process was. */
async function settled(app, { now = Date.now, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const start = now(); let both = 0;
  for (;;) {
    const ms = now() - start; let types;
    try { types = new Set(app.getAppMetrics().map((p) => p.type)); } catch { return { ms, all: false, page: false }; }
    if (types.has('GPU') && types.has('Utility')) {
      if (!both) both = now();
      if (types.has('Tab') || now() - both >= EXTRA) return { ms, all: true, page: types.has('Tab') };
    } else both = 0;
    if (ms >= LIMIT) return { ms, all: false, page: types.has('Tab') };
    await wait(STEP);
  }
}

module.exports = { settled, LIMIT, EXTRA };
