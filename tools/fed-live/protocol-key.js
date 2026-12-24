/**
 * fed-live/protocol-key.js - the harness's own check of the aionui:// handler around a whole federation run. live-app.js
 * restores it per launch (tools\\protocol-handler.js); this records the value before the run and checks it afterwards.
 */
'use strict';
const { createGuard } = require('../protocol-handler');

const guard = createGuard();
const read = () => guard.read();

/** The value now, or a refusal when it already points at a test build. */
function snapshot() {
  const v = read();
  if (v !== null && guard.isTestBuild(v)) throw new Error('the aionui:// handler already points at a test build (' + v + '); another test run is active, or one left it there');
  return { value: v, session: guard.begin(null) };
}

/** Puts it back if it changed. Returns what it did (or why it could not). */
function restore(snap) {
  const same = read() === snap.value;
  try { const did = guard.end(snap.session); return same ? 'unchanged' : did; }   // end() also takes this run's launch record away
  catch (e) { return 'RESTORE FAILED: ' + e.message; }
}

module.exports = { read, snapshot, restore };
