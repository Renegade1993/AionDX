// AionDX's window comes back after a crash of its page: the core starts once the engine's first processes are up, not at the same moment. Pinned to the 2.2.2 bundle; the places are checked before a file is written.
//   node patches/0042-window-comes-back/apply.js <folder with the app's out/, unpacked> [--check]
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const MAIN = 'out/main/index.js', MODULE = 'out/aiondx/aiondx-engine.js', mark = '/*AIONDX-0042*/';

/** Exactly one place, with either line end. */
function put(source, anchor, make) {
  const parts = source.split(anchor);
  if (parts.length !== 2) throw Error('0042 expected one copy of ' + JSON.stringify(anchor) + ' in ' + MAIN + ', found ' + (parts.length - 1));
  return parts[0] + make(anchor) + parts[1];
}

const LOAD = 'require(path__namespace.join(__dirname, "..", "aiondx", "aiondx-engine.js"))';
const STOP = 'if (!this.childProcess) return;';   // in stop(): nothing runs yet, so until now there was nothing to stop
const CORE = 'console.log(`[aioncore] starting: ${binaryPath} ${args2.join(" ")}`);';   // right before the one place that starts the core, also after a crash of the core

function patchMain(source) {
  if (source.includes(mark)) return null;
  // stop() during the wait sets the status: then no core is started any more
  source = put(source, CORE, (a) => mark + 'const engine = await ' + LOAD + '.settled(require$$0$2.app);\n' +
    '    console[engine.all && engine.page ? "log" : "warn"](`[AionDX] engine ${engine.all ? engine.page ? "up" : "up, but no page process yet," : "NOT up, limit reached"} after ${engine.ms} ms, starting the core`);\n' +
    '    if (this._status !== "starting") throw new BackendStartupCancelledError("aioncore startup cancelled before it was started");\n    ' + a);
  source = put(source, STOP, () => mark + 'if (!this.childProcess) { if (this._status === "starting") this._status = "stopped"; return; }');
  return source;
}

function apply(root, check) {
  const file = path.join(root, MAIN), data = patchMain(fs.readFileSync(file, 'utf8'));
  if (!check) {
    if (data !== null) fs.writeFileSync(file, data);
    fs.copyFileSync(path.join(__dirname, 'aiondx-engine.js'), path.join(root, MODULE));
  }
  console.log('0042 window comes back: ' + (data === null ? 'already there' : check ? 'ready' : 'patched'));
}
if (require.main === module) apply(process.argv[2], process.argv.includes('--check'));
module.exports = { patchMain, MAIN, mark };
