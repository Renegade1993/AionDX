// AionDX notices when it has lost the graphics chip while running, and the bell says so. Pinned to the 2.2.2 bundle; the places are checked before a file is written.
// After patch 0009, whose bell shows the one line.
//   node patches/0041-graphics-chip/apply.js <folder with the app's out/, unpacked> [--check]
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const MAIN = 'out/main/index.js', BELL = 'out/aiondx/aiondx-notices.js', MODULE = 'out/aiondx/aiondx-graphics.js';
const mark = '/*AIONDX-0041*/';

/** Exactly one place, with either line end. */
function put(source, anchor, make, where) {
  const parts = source.split(anchor);
  if (parts.length !== 2) throw Error('0041 expected one copy of ' + JSON.stringify(anchor) + ' in ' + where + ', found ' + (parts.length - 1));
  return parts[0] + make(anchor) + parts[1];
}

const START = '\ninstallGpuCrashHandler();';
const LIST = 'for (const id of ids) notices = notices.concat(noticesFor(dir, String(id)));';

function patchMain(source) {
  if (source.includes(mark)) return null;
  if (!/function getGpuStatus\(\) \{[\s\S]{0,400}userOverride: [\s\S]{0,200}autoDisabled: /.test(source)) throw Error('0041: getGpuStatus reads differently');
  return put(source, START, (a) => a + '\n' + mark + '(() => {\n  try {\n    require(path__namespace.join(__dirname, "..", "aiondx", "aiondx-graphics.js")).install(require$$0$2, getGpuStatus);\n' +
    '  } catch (e) { console.error("[GPU] the look at the graphics could not start", e); }\n})();', MAIN);
}
function patchBell(source) {
  if (source.includes(mark)) return null;
  return put(source, LIST, (a) => a + '\n      ' + mark + 'const drawing = require(\'./aiondx-graphics.js\').notice(); if (drawing) notices.push(drawing);', BELL);
}

function apply(root, check) {
  const out = [[MAIN, patchMain], [BELL, patchBell]].map(([f, fn]) => [path.join(root, f), fn(fs.readFileSync(path.join(root, f), 'utf8'))]);
  if (!check) {
    for (const [f, data] of out) if (data !== null) fs.writeFileSync(f, data);
    fs.copyFileSync(path.join(__dirname, 'aiondx-graphics.js'), path.join(root, MODULE));
  }
  console.log('0041 graphics chip: ' + (out.every(([, d]) => d === null) ? 'already there' : check ? 'ready' : 'patched'));
}
if (require.main === module) apply(process.argv[2], process.argv.includes('--check'));
module.exports = { patchMain, patchBell, MAIN, BELL, mark };
