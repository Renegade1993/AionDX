#!/usr/bin/env node
// log-since.js - the warnings and errors AionDX and AionCore logged since a time, grouped by message so a repeated one counts once.
// The first step of a bug sweep or a post-install check (start from the backend log).
//   node tools\log-since.js 10:09                  today's logs from 10:09 local time
//   node tools\log-since.js 10:09 --all            every level, not only WARN and ERROR
//   node tools\log-since.js 10:09 --day 2026-12-16 that day's logs from 10:09 (December 17th, 2026: a sweep needed yesterday's too)
//   node tools\log-since.js 0:00 --grep 404        only lines that match the text (a regular expression, case ignored)
// Reads %APPDATA%\AionDX\logs\YYYY\MM\DD\YYYY-MM-DD.log (the app) and .aioncore.log (AionCore). Prints counts and the first line of each
// group, cut to 300 characters; message text from chats is not in these logs.
const fs = require('fs');
const path = require('path');
const args = process.argv.slice(2);
const hhmm = args[0];
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const all = args.includes('--all');
const dayArg = opt('--day');
const grep = opt('--grep') ? new RegExp(opt('--grep'), 'i') : null;
if (!/^\d{1,2}:\d{2}$/.test(hhmm || '') || (dayArg !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(dayArg))) {
  console.log('usage: node tools\\log-since.js HH:MM [--all] [--day YYYY-MM-DD] [--grep TEXT]');
  process.exit(2);
}
const base = dayArg ? new Date(+dayArg.slice(0, 4), +dayArg.slice(5, 7) - 1, +dayArg.slice(8, 10)) : new Date();
const since = new Date(base.getFullYear(), base.getMonth(), base.getDate(), +hhmm.split(':')[0], +hhmm.split(':')[1]).getTime();
const pad = (n) => String(n).padStart(2, '0');
const day = `${base.getFullYear()}-${pad(base.getMonth() + 1)}-${pad(base.getDate())}`;
const dir = path.join(process.env.APPDATA, 'AionDX', 'logs', String(base.getFullYear()), pad(base.getMonth() + 1), pad(base.getDate()));
for (const name of [day + '.log', day + '.aioncore.log']) {
  const f = path.join(dir, name);
  if (!fs.existsSync(f)) { console.log('== ' + name + ': none'); continue; }
  const groups = new Map();
  let lines = 0;
  for (const ln of fs.readFileSync(f, 'utf8').split('\n')) {
    const m = /^\[?(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?)\]?/.exec(ln);
    if (!m) continue;
    const t = Date.parse(m[1].replace(' ', 'T'));
    if (!(t >= since)) continue;
    lines++;
    if (!all && !grep && !/\b(WARN|ERROR|warn|error|panic)\b/.test(ln)) continue;
    if (grep && !grep.test(ln)) continue;
    const key = ln.slice(m[0].length).replace(/\b[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/g, '<id>').replace(/\b\d+(\.\d+)?(ms|s)?\b/g, '#').slice(0, 160);
    const g = groups.get(key) || { n: 0, first: ln };
    g.n++;
    groups.set(key, g);
  }
  console.log(`== ${name}: ${lines} lines since ${hhmm}${dayArg ? ' on ' + day : ''}, ${groups.size} distinct ${all || grep ? 'messages' : 'warnings or errors'}`);
  for (const g of [...groups.values()].sort((a, b) => b.n - a.n)) console.log(`  x${g.n}  ${g.first.slice(0, 300)}`);
}
