// The desktop window hears once that the core's session is ready. This makes the state the page reads the newest one, not the one from
// the page's load. Pinned to the 2.2.2 bundles; every anchor is checked before a file is written.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const mark = '/*AIONDX-0029*/';

function once(source, anchor, replacement) {
  const at = source.indexOf(anchor);
  if (at < 0 || source.indexOf(anchor, at + 1) !== -1) throw Error('0029 expected one copy of ' + anchor.slice(0, 74));
  return source.slice(0, at) + replacement + source.slice(at + anchor.length);
}

// contextBridge hands the page a copy of a value, so only a function can tell it what the state is now.
function patchPreload(source) {
  const s = once(source, 'electron.contextBridge.exposeInMainWorld("__coreUserState", coreUserState ?? null);', mark + `
let coreUserStateNow = coreUserState ?? null;
electron.contextBridge.exposeInMainWorld("__coreUserStateNow", () => coreUserStateNow);
electron.contextBridge.exposeInMainWorld("__coreUserState", coreUserState ?? null);`);
  return once(s, 'electron.ipcRenderer.on("core-user-state-changed", (_event, state) => {',
    'electron.ipcRenderer.on("core-user-state-changed", (_event, state) => {\n  coreUserStateNow = state ?? null;');
}

// kwa reads the state, CI is the hook around it.
function patchPage(source) {
  const s = once(source, 'const kwa=()=>typeof window>"u"?null:window.__coreUserState??null;', mark +
    'const kwa=()=>typeof window>"u"?null:window.__coreUserStateNow?window.__coreUserStateNow():window.__coreUserState??null;');
  return once(s, 'return window.addEventListener("core-user-state-changed",n),()=>',
    'return window.addEventListener("core-user-state-changed",n),t(o=>{const a=kwa();return JSON.stringify(a)===JSON.stringify(o)?o:a}),()=>');
}

function apply(root, check) {
  const edits = [['out/preload/index.js', patchPreload], ['out/renderer/assets/index-S6lvnzMQ.js', patchPage]].map(([file, patch]) => {
    const name = path.join(root, file);
    const source = fs.readFileSync(name, 'utf8');
    return { name, data: source.includes(mark) ? null : patch(source) };
  });
  if (!check) for (const edit of edits) if (edit.data !== null) fs.writeFileSync(edit.name, edit.data);
  console.log('0029 start gate: ' + edits.filter(e => e.data !== null).length + (check ? ' files ready' : ' files patched'));
}
if (require.main === module) apply(process.argv[2], process.argv.includes('--check'));
module.exports = { patchPreload, patchPage };
