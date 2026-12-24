#!/usr/bin/env node
'use strict';
// github-retire-installers.js - takes the installers of old releases off GitHub (December 23rd, 2026: they carried a file whose licence does not
// allow passing it on). The release pages, their notes and checksums stay; each page says its installer is gone and points at the newest one.
// An installer is removed only when --kept lists a file on this PC with the same SHA-256 as GitHub's own, checked again just before.
//   node tools\github-retire-installers.js --keep-tag v0.28.16-beta --kept .tmp\kept-installers.json [--go]     (without --go it only says what it would do)
// Stops at the first thing that is not as expected; run again it carries on.
const fs = require('fs');
const crypto = require('crypto');
const { api, OWNER, REPO } = require('./github-api');
const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : ''; };
const KEEP = arg('--keep-tag'), GO = process.argv.includes('--go');
const R = '/repos/' + OWNER + '/' + REPO + '/releases';
const sha = (f) => new Promise((ok, no) => { const h = crypto.createHash('sha256'); fs.createReadStream(f).on('data', (d) => h.update(d)).on('error', no).on('end', () => ok(h.digest('hex'))); });
const NOTE = 'The installer of this version has been taken down; get the newest one from the [releases page](https://github.com/' + OWNER + '/' + REPO + '/releases).';
const IS = /^AionDX-[\d.]+-setup\.exe$/;
(async () => {
  if (!KEEP || !arg('--kept')) throw new Error('--keep-tag and --kept are needed');
  const kept = new Map(JSON.parse(fs.readFileSync(arg('--kept'), 'utf8')).filter((k) => k.ok).map((k) => [k.name, k]));
  const all = [];
  for (let p = 1; p < 6; p++) { const r = await api('GET', R + '?per_page=100&page=' + p); if (!r.ok) throw new Error('releases: HTTP ' + r.status); all.push(...r.json); if (r.json.length < 100) break; }
  const now = all.find((r) => r.tag_name === KEEP);
  if (!now || now.draft || !now.assets.some((a) => IS.test(a.name) && a.state === 'uploaded')) throw new Error(KEEP + ' is not published with its installer yet; nothing was removed');
  let gone = 0;
  for (const r of all) {
    if (r.tag_name === KEEP || r.draft) continue;
    for (const a of r.assets.filter((x) => IS.test(x.name))) {
      const k = kept.get(a.name);
      if (!k || !fs.existsSync(k.file) || fs.statSync(k.file).size !== a.size) { console.log('LEFT   ' + a.name + ': no copy of the same size on this PC'); continue; }
      const s = await sha(k.file);
      if (s !== k.sha || (a.digest && a.digest !== 'sha256:' + s)) { console.log('LEFT   ' + a.name + ': the copy is not the same file'); continue; }
      if (GO) { const d = await api('DELETE', R + '/assets/' + a.id); if (d.status !== 204) throw new Error(a.name + ': HTTP ' + d.status); }
      gone++;
      console.log((GO ? 'REMOVED ' : 'would remove ') + a.name + '  (copy: ' + k.file + ')');
    }
    // the sentence that sent people to the file
    const body = String(r.body || '').replace(/\r\n/g, '\n');
    const next = body.includes(NOTE) ? body : /Get `AionDX-[\d.]+-setup\.exe` below[^\n]*?`\)?\.(?=\s|$)/.test(body) ? body.replace(/Get `AionDX-[\d.]+-setup\.exe` below[^\n]*?`\)?\.(?=\s|$)/, NOTE) : NOTE + '\n\n' + body;
    if (next !== body && !r.assets.some((x) => IS.test(x.name) && !kept.has(x.name))) {
      if (GO) { const e = await api('PATCH', R + '/' + r.id, { body: next }); if (!e.ok) throw new Error(r.tag_name + ' notes: HTTP ' + e.status); }
      else console.log('       notes: ' + next.slice(0, 330).replace(/\n/g, ' '));
    }
  }
  console.log('DONE ' + gone + (GO ? ' removed' : ' would be removed'));
})().catch((e) => { console.error('STOPPED: ' + e.message); process.exit(1); });
