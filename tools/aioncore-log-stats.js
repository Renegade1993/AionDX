#!/usr/bin/env node
/**
 * aioncore-log-stats.js - what one day of AionCore's log says about slowness: requests by time taken, live updates it dropped because
 * the window was not reading them, and gaps in the Loop engine's "last seen". Read only.
 *
 *   node tools\aioncore-log-stats.js "%APPDATA%\AionDX\logs\2026\12\22\2026-12-22.aioncore.log"
 *
 * Ids are folded to :id, so nothing about a chat is printed. Written December 22nd, 2026, when this found a history outline taking
 * 189 s, the whole chat list asked for 40,000 times in a day and an engine silent for 18 minutes.
 */
'use strict';
const fs = require('fs');
const readline = require('readline');

const file = process.argv[2];
if (!file || !fs.existsSync(file)) { console.error('usage: node tools\\aioncore-log-stats.js <aioncore.log of one day>'); process.exit(2); }

(async () => {
  const byPath = {}, beats = [], perMinute = {};
  let drops = 0, first = 0, last = 0;
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) {
    const ts = /"timestamp":"([^"]+)"/.exec(line);
    if (!ts) continue;
    const t = Date.parse(ts[1]);
    if (!first) first = t;
    last = t;
    if (line.includes('"key":"aiondx.engine"')) { beats.push(t); continue; }
    if (line.includes('outbound channel full')) { drops++; continue; }
    if (!line.includes('"message":"http response"')) continue;
    const p = /"path":"([^"]+)"/.exec(line), l = /"latency_ms":(\d+)/.exec(line);
    if (!p || !l) continue;
    const route = p[1].replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/g, ':id').replace(/\/[0-9a-f]{8}(?=\/|$)/g, '/:id');
    const ms = +l[1];
    const e = byPath[route] = byPath[route] || { n: 0, sum: 0, max: 0, slow: 0 };
    e.n++; e.sum += ms; e.max = Math.max(e.max, ms); if (ms > 2000) e.slow++;
    const minute = route + '@' + Math.floor(t / 60000);
    perMinute[minute] = (perMinute[minute] || 0) + 1;
  }
  const bursts = {};
  for (const [k, n] of Object.entries(perMinute)) { const r = k.slice(0, k.lastIndexOf('@')); bursts[r] = Math.max(bursts[r] || 0, n); }
  const show = (title, order) => {
    console.log(title);
    for (const [route, e] of Object.entries(byPath).sort(order).slice(0, 8))
      console.log('  ' + route + '  n=' + e.n + ' mean=' + Math.round(e.sum / e.n) + 'ms max=' + e.max + 'ms over2s=' + e.slow + ' most in a minute=' + bursts[route]);
  };
  console.log('log covers ' + new Date(first).toLocaleTimeString() + ' to ' + new Date(last).toLocaleTimeString());
  show('requests by total time:', (a, b) => b[1].sum - a[1].sum);
  show('requests by count:', (a, b) => b[1].n - a[1].n);
  console.log('live updates dropped (the window was not reading them): ' + drops);
  const gaps = beats.slice(1).map((t, i) => (t - beats[i]) / 1000).sort((a, b) => a - b);
  if (gaps.length) console.log('Loop engine "last seen" writes: ' + beats.length + ', gap median ' + Math.round(gaps[gaps.length >> 1]) + ' s, worst '
    + Math.round(gaps[gaps.length - 1]) + ' s (120 s intended before 0.28.16)');
})();
