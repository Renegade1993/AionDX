#!/usr/bin/env node
/** aiondx-wake.js: each window is called every few seconds until it closes; a loading or destroyed window is left alone.
 *    node patches\0009-identity\test-wake.js */
'use strict';
require('../../tools/test-user.js');   // a made-up user: nothing real is found
const { install, CALL } = require('./aiondx-wake');

let ran = 0, failed = 0;
const ok = (name, cond, extra) => { ran++; if (!cond) { failed++; console.log('FAIL ' + name + (extra === undefined ? '' : ' ' + JSON.stringify(extra))); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fakeWindow() {
  const w = { calls: [], loading: false, destroyed: false, closed: null,
    isDestroyed: () => w.destroyed, once: (ev, f) => { if (ev === 'closed') w.closed = f; },
    webContents: { isDestroyed: () => w.destroyed, isLoading: () => w.loading, executeJavaScript: (code) => { w.calls.push(code); return Promise.reject(new Error('the page said no')); } } };
  return w;
}

(async () => {
  const first = fakeWindow();
  let created = null;
  install({ app: { on: (ev, f) => { if (ev === 'browser-window-created') created = f; } }, BrowserWindow: { getAllWindows: () => [first] } }, { ms: 20 });
  const later = fakeWindow(); created({}, later); created({}, later);
  const keep = setTimeout(() => {}, 2000);
  await sleep(110);
  ok('a window already open is called', first.calls.length >= 2, first.calls.length);
  ok('one opened later too, once per turn', later.calls.length >= 2 && later.calls.length <= first.calls.length + 1, [first.calls.length, later.calls.length]);
  ok('the call asks the page and nothing else', first.calls[0] === CALL && /__aiondxWake/.test(CALL), first.calls[0]);
  later.loading = true;
  const atLoad = later.calls.length;
  await sleep(70);
  ok('a page still loading is left alone', later.calls.length === atLoad, later.calls.length - atLoad);
  first.destroyed = true;
  const atClose = first.calls.length;
  await sleep(70);
  ok('a destroyed window is dropped', first.calls.length === atClose);
  later.closed();
  later.loading = false;
  const n = later.calls.length;
  await sleep(70);
  ok('a closed window is called no more', later.calls.length === n);
  clearTimeout(keep);
  console.log(ran - failed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
