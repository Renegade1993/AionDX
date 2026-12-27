#!/usr/bin/env node
'use strict';
// AionDX patch 0040-pdf-tabs: a PDF opened beside another one shows. See PATCH.md.
//   node patches/0040-pdf-tabs/apply.js <extracted-asar-root> [--check]
// The place must be there exactly once, or nothing is written and the exit code is 1. A second run changes nothing.
const fs = require('node:fs'), path = require('node:path');
const mark = 'AIONDX-0040';
// AionUi's PDF view: at every new file it says "Loading..." instead of its web view, then waits for that same web view to finish
const PLACE = /if\(([\w$]+)\(!0\),([\w$]+)\(null\),((?:![\w$]+(?:&&)?){3})\)\{(\2\([\w$]+\("preview\.pdf\.pathMissing"\)\),\1\(!1\);return\}const [\w$]+=([\w$]+)\.current;)/g;
function patchText(source) {
  if (source.includes(mark)) return source;
  const found = [...source.matchAll(PLACE)].length;
  if (found !== 1) throw new Error('AionUi\'s PDF view: expected once, found ' + found);
  return source.replace(PLACE, (_all, loading, error, none, rest, view) => `if(${view}.current/*${mark}*/||${loading}(!0),${error}(null),${none}){${rest}`);
}
function apply(root, check) {
  const dir = path.join(root, 'out', 'renderer', 'assets');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => path.join(dir, f)).filter((f) => fs.readFileSync(f, 'utf8').includes('preview.pdf.pathMissing"'));
  if (files.length !== 1) throw new Error('AionUi\'s PDF view: expected in one file, found in ' + files.length);
  const source = fs.readFileSync(files[0], 'utf8'), data = patchText(source);
  if (!check && data !== source) fs.writeFileSync(files[0], data);
  console.log('0040 pdf tabs: ' + (data === source ? 'nothing to do' : check ? '1 file ready' : '1 file patched'));
}
if (require.main === module) {
  try { apply(path.resolve(process.argv[2] || ''), process.argv.includes('--check')); } catch (e) { console.error('0040 pdf tabs: ' + e.message + '; nothing written'); process.exit(1); }
}
module.exports = { patchText };
