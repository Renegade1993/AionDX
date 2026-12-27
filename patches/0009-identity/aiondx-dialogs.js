'use strict';
/**
 * aiondx-dialogs.js - the system's file dialogs open where the last one was used (patches/0009-identity). From Electron 43 on, a dialog that
 * is given no folder opens in Downloads, and Windows no longer remembers the last one. So AionDX remembers it: a dialog that names no folder
 * of its own gets the last one, in every place that asks for a dialog. A folder that is gone, or on another PC, is not used. A drive letter can
 * belong to another PC too: the folder is looked for without holding up the window, and one that doesn't answer in time is not used.
 */
const fs = require('fs'), path = require('path');

const WAIT = 2500;   // ms; on a busy PC the first look at a folder can take most of a second
const isLocal = (p) => /^[a-z]:[\\/]/i.test(String(p || ''));

function install(electron) {
  const { app, dialog } = electron;
  const file = () => path.join(app.getPath('userData'), 'aiondx-last-folder.json');
  let last = null;   // null: not read yet
  const start = async () => {
    if (last === null) { try { last = String(JSON.parse(fs.readFileSync(file(), 'utf8')).folder || ''); } catch { last = ''; } }
    const folder = last;
    if (!isLocal(folder)) return '';
    let timer;
    const late = new Promise((r) => { timer = setTimeout(r, WAIT, null); });
    const there = await Promise.race([fs.promises.stat(folder).then((s) => s.isDirectory(), () => false), late]);
    clearTimeout(timer);
    // the look goes on in the background: not asked again until another folder is picked
    if (there === null && last === folder) last = '';
    return there ? folder : '';
  };
  const used = (picked) => {
    const folder = isLocal(picked) ? path.dirname(picked) : '';
    if (!folder || folder === last) return;
    last = folder;
    try { fs.writeFileSync(file(), JSON.stringify({ folder })); } catch { /* remembered until AionDX closes */ }
  };
  for (const [name, pickedOf] of [['showOpenDialog', (r) => (r.filePaths || [])[0]], ['showSaveDialog', (r) => r.filePath]]) {
    const show = dialog[name].bind(dialog);
    dialog[name] = async (...args) => {
      const options = args.length ? args[args.length - 1] : undefined;
      if (options && typeof options === 'object' && !options.defaultPath) {
        const folder = await start();
        if (folder) args[args.length - 1] = Object.assign({}, options, { defaultPath: folder });
      }
      const r = await show(...args);
      if (r && !r.canceled) used(pickedOf(r));
      return r;
    };
  }
}

module.exports = { install };
