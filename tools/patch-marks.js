#!/usr/bin/env node
/**
 * patch-marks.js - a patch that puts a whole file in place, or draws with another file, can undo what an earlier patch did, and neither says a word.
 * --note after a patch writes down which marks (AIONDX-0032 and so on) are in which files; --check stops the build if one of them has gone since.
 *   node tools\patch-marks.js <folder with the app's out/, unpacked> <list.json> --note | --check
 *   node tools\patch-marks.js --test
 */
'use strict';
const fs = require('fs'), path = require('path');
const marksOf = (root) => {
  const found = {}, walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(js|mjs|cjs|html|css)$/.test(e.name)) {
    const m = [...new Set(fs.readFileSync(p, 'latin1').match(/AIONDX-\d{4}/g) || [])]; if (m.length) found[path.relative(root, p).replace(/\\/g, '/')] = m.sort(); } } };
  walk(path.join(root, 'out')); return found;
};
/** What was there and is gone: ["AIONDX-0032 in out/x.js"]. */
const gone = (noted, now) => Object.entries(noted).flatMap(([f, marks]) => marks.filter((m) => !(now[f] || []).includes(m)).map((m) => m + ' in ' + f));
function run(root, list, how) {
  const noted = fs.existsSync(list) ? JSON.parse(fs.readFileSync(list, 'utf8')) : {}, now = marksOf(root), lost = gone(noted, now);
  if (lost.length) throw new Error('a later patch took away what an earlier one did: ' + lost.join(', '));
  if (how === '--note') { for (const [f, m] of Object.entries(now)) noted[f] = [...new Set([...(noted[f] || []), ...m])].sort(); fs.writeFileSync(list, JSON.stringify(noted, null, 1)); }
  else if (!Object.keys(noted).length) throw new Error('no marks were noted');
  return Object.values(how === '--note' ? noted : now).flat().length;
}
if (require.main === module) {
  const [root, list, how] = process.argv.slice(2);
  if (root === '--test') {
    const d = fs.mkdtempSync(path.join(require('os').tmpdir(), 'aiondx-marks-')), f = path.join(d, 'out', 'a.js'), l = path.join(d, 'l.json'), fails = (g) => { try { g(); return ''; } catch (e) { return e.message; } };
    fs.mkdirSync(path.join(d, 'out')); fs.writeFileSync(f, '/*AIONDX-0032*/one'); let ok = 0; const t = (n, v) => { ok += v ? 1 : 0; console.log((v ? 'PASS  ' : 'FAIL  ') + n); };
    t('a check before any note stops', /no marks/.test(fails(() => run(d, l, '--check')))); t('a mark is noted', run(d, l, '--note') === 1); t('and found again', run(d, l, '--check') === 1);
    fs.appendFileSync(f, '/*AIONDX-0039*/'); t('a second patch in the same file is fine', run(d, l, '--note') === 2);
    fs.writeFileSync(f, '/*AIONDX-0039*/new file'); t('a file put in place of a changed one stops the next note', /AIONDX-0032 in out\/a\.js/.test(fails(() => run(d, l, '--note')))); t('and the check', /AIONDX-0032 in out\/a\.js/.test(fails(() => run(d, l, '--check'))));
    fs.rmSync(f); t('a file that went away stops it too', /0032.*0039/.test(fails(() => run(d, l, '--check')))); console.log(ok + '/7 passed'); process.exit(ok === 7 ? 0 : 1);
  }
  try { console.log('patch marks: ' + run(root, list, how) + (how === '--note' ? ' noted' : ' in place')); } catch (e) { console.error('patch marks: ' + e.message); process.exit(1); }
}
module.exports = { marksOf, gone };
