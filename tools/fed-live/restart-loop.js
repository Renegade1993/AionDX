/**
 * fed-live/restart-loop.js - restarts one of two paired copies again and again, to find a start-up that hangs now and then.
 *
 *   node tools\test-live-federation.js restart --stage DIR [--rounds 20] [--minutes 8]
 *
 * A stays open. Each round closes B and starts it again on the same profile, and takes three times from the moment B is started:
 * its page opens, its core session is ready, and A sees it online again. The first start that fails ends the loop, with the logs
 * of both copies kept (LIVE_APP_FAILURES, default %TEMP%\aiondx-live-failures). --minutes counts from the start of the whole run.
 */
'use strict';
const os = require('os');
const path = require('path');
const { keepLogs } = require('../live-app');

const SLOW = 30000, ONLINE_MS = 90000;
const middle = (l) => { const s = l.slice().sort((a, b) => a - b), n = s.length; return n % 2 ? s[(n - 1) / 2] : Math.round((s[n / 2 - 1] + s[n / 2]) / 2); };

module.exports = async function restartLoop({ rec, sleep, ADMIN, okStatus, peerRow, startError, open, close, pairOther, rounds, minutes, began }) {
  const A = await open('A');
  let B = await open('B');
  const on = await A.S('PUT', ADMIN + '/settings', { enabled: true, label: 'QA-A' });
  if (okStatus(on)) A.status = on.data;
  const paired = okStatus(on) && await pairOther(A, B);
  rec('RL-1', 'A and B are paired and see each other online', !!paired, 'enable ' + on.status + ' ' + (startError(A) || ''));
  if (!paired) return;
  const status = B.status, done = [], slow = [];
  let failed = null;
  for (let n = 1; n <= rounds && !failed; n++) {
    const longest = Math.max(0, ...done.map((d) => d.round));
    if (Date.now() - began + longest > minutes * 60000) break;     // another round like the slowest one would not fit in any more
    const t0 = Date.now(), folders = B.folders;
    // Watches A from before the close, or a row that A has not yet marked offline would pass for the new session.
    const seen = { off: null, on: null }; let stop = false;
    const watch = (async () => { while (!stop && !seen.on) { const p = await peerRow(A, { status }).catch(() => null); if (p) { if (p.presence !== 'online') seen.off = seen.off || Date.now(); else if (seen.off) seen.on = Date.now(); } await sleep(200); } })();
    await close(B);
    const t1 = Date.now();
    try {
      B = await open('B', true); B.status = status;
      while (!seen.on && Date.now() - t1 < ONLINE_MS) await sleep(200);
      if (!seen.on) throw new Error(seen.off ? 'A did not see B online again within ' + ONLINE_MS / 1000 + ' s' : 'A never saw B go offline, so its row proves no new session');
      const d = { page: B.times.page, ready: B.times.ready, online: seen.on - t1, round: Date.now() - t0 };
      done.push(d);
      console.log('round ' + String(n).padStart(2) + '  close ' + (t1 - t0) + '  page ' + d.page + '  core session ' + d.ready + '  online ' + d.online + ' ms');
      for (const k of ['page', 'ready', 'online']) if (d[k] > SLOW) slow.push('round ' + n + ' ' + k + ' ' + d[k] + ' ms');
    } catch (e) {
      failed = 'round ' + n + ', ' + (Date.now() - t1) + ' ms after the start: ' + e.message;
      const dest = path.join(process.env.LIVE_APP_FAILURES || path.join(os.tmpdir(), 'aiondx-live-failures'), new Date().toISOString().replace(/[:.]/g, '-') + '-restart-loop');
      failed += '; ' + keepLogs(dest, [A.folders, folders].flatMap((f, i) => [['AB'[i] + '/logs', f.logs, true], ['AB'[i] + '/profile', f.profile, false], ['AB'[i] + '/roaming', f.roaming, false], ['AB'[i] + '/local', f.local, false]])) + ' log files of A and B in ' + dest;
    } finally { stop = true; await watch; }
  }
  const row = (k) => k + ' middle ' + (done.length ? middle(done.map((d) => d[k])) : '-') + ', slowest ' + (done.length ? Math.max(...done.map((d) => d[k])) : '-');
  console.log('restart loop: ' + done.length + ' of ' + rounds + ' rounds; in ms from the start of B: ' + ['page', 'ready', 'online'].map(row).join('; '));
  console.log('over ' + SLOW / 1000 + ' s without failing: ' + (slow.join(', ') || 'none'));
  rec('RL-2', 'every restart of B opens a page, gets its core session and is online on A again', !failed && done.length > 0, failed || done.length + ' rounds');
};
