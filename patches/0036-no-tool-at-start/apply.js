// The browser tool (the server chrome-devtools in the settings) is not loaded at the start while it is switched off. Pinned to the 2.2.2 bundle; the place is checked before the file is written.
//   node patches/0036-no-tool-at-start/apply.js <folder with the app's out/, unpacked> [--check]
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const FILE = 'out/main/chunks/runBackendMigrations-BFW_dpKF.js';
const mark = '/*AIONDX-0036*/';
// The start-up step that looks whether npx is there, and has the core start the tool if it isn't. AionCore's list always says whether a server is on.
const ANCHOR = 'if (!server || server.name !== BUILTIN_CHROME_DEVTOOLS_NAME || server.transport.type !== "stdio" || server.transport.command !== "npx") {';

function patchMain(source) {
  const at = source.indexOf(ANCHOR);
  if (at < 0 || source.indexOf(ANCHOR, at + 1) !== -1) throw Error('0036 expected one copy of ' + ANCHOR);
  return source.replace(ANCHOR, () => ANCHOR.replace('!server || ', '!server || ' + mark + 'server.enabled !== true || '));
}

function apply(root, check) {
  const name = path.join(root, FILE);
  const source = fs.readFileSync(name, 'utf8');
  const data = source.includes(mark) ? null : patchMain(source);
  if (!check && data !== null) fs.writeFileSync(name, data);
  console.log('0036 no tool at start: ' + (data === null ? 'already there' : check ? 'ready' : 'patched'));
}
if (require.main === module) apply(process.argv[2], process.argv.includes('--check'));
module.exports = { patchMain, FILE, ANCHOR, mark };
