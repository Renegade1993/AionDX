#!/usr/bin/env node
/** test-dialogs.js - aiondx-dialogs.js (patch 0009): a file dialog opens where the last one was used. No Electron, a made-up dialog.
 *
 *   node patches\0009-identity\test-dialogs.js
 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { install } = require('./aiondx-dialogs');
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + JSON.stringify(detail).slice(0, 300) + ']')); };

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-dialogs-')), dir = (n) => { const d = path.join(root, n); fs.mkdirSync(d, { recursive: true }); return d; };
  const data = dir('data'), a = dir('a'), b = dir('b'), asked = [];
  let answer = { canceled: true, filePaths: [] };
  const start = () => { const dialog = { showOpenDialog: async (...x) => { asked.push(x); return answer; }, showSaveDialog: async (...x) => { asked.push(x); return answer; } }; install({ app: { getPath: () => data }, dialog }); return dialog; };
  let d = start();
  const win = { a: 'window' }, ask = async (...x) => { await d.showOpenDialog(...x); return asked[asked.length - 1]; };
  try {
    let got = await ask({ title: 'x' });
    check('the first dialog of all is left to the system', !got[0].defaultPath && got[0].title === 'x', got);
    answer = { canceled: false, filePaths: [path.join(a, 'one.txt')] };
    await ask(win, { title: 'x' });
    answer = { canceled: true, filePaths: [] };
    const mine = { title: 'y', properties: ['openFile'] };
    got = await ask(win, mine);
    check('the next one opens in the folder of the file picked before, with its own window and settings', got[0] === win && got[1].defaultPath === a && got[1].title === 'y', got);
    check('the asker\'s own settings are not changed', !('defaultPath' in mine));
    got = await ask({ defaultPath: b });
    check('a dialog that names its folder keeps it', got[0].defaultPath === b);
    got = await ask({});
    check('a dialog that was closed changes nothing', got[0].defaultPath === a, got);
    answer = { canceled: false, filePath: path.join(b, 'saved.zip') };
    await d.showSaveDialog({ defaultPath: path.join(a, 'saved.zip') });
    answer = { canceled: true, filePaths: [] };
    got = await ask(undefined, {});
    check('saving counts too, and a missing window is no trouble', got[1].defaultPath === b, got);
    d = start();
    check('it is kept when AionDX is closed', (await ask({}))[0].defaultPath === b);
    answer = { canceled: false, filePaths: ['\\\\server.invalid\\share\\x.txt'] };
    await ask({}); answer = { canceled: true, filePaths: [] };
    check('a folder on another PC is not remembered', (await ask({}))[0].defaultPath === b);
    // a drive that doesn't answer: whoever looks for it and waits never comes back
    { const stat = fs.promises.stat, statSync = fs.statSync; let held = 0, looks = 0; fs.promises.stat = () => { looks++; return new Promise(() => {}); }; fs.statSync = (p, ...x) => { if (p === b) held++; return statSync(p, ...x); };
      const t = Date.now(); got = await ask({ title: 'z' }); const ms = Date.now() - t; await ask({}); await ask({}); fs.promises.stat = stat; fs.statSync = statSync;
      check('a drive that doesn\'t answer holds nothing up: the dialog opens, without the folder', held === 0 && !got[0].defaultPath && got[0].title === 'z' && ms < 5000, [held, got, ms]);
      check('and it is looked for once, until a folder is picked again', looks === 1 && !(await ask({}))[0].defaultPath, looks);
      answer = { canceled: false, filePaths: [path.join(b, 'x.txt')] }; await ask({}); answer = { canceled: true, filePaths: [] };
      check('then it is used again', (await ask({}))[0].defaultPath === b); }
    fs.rmSync(b, { recursive: true });
    check('a folder that is gone is not used', !(await ask({}))[0].defaultPath);
    fs.writeFileSync(path.join(data, 'aiondx-last-folder.json'), '{broken');
    d = start();
    check('a broken note is no trouble', !(await ask({}))[0].defaultPath);
    check('no settings at all: passed on as asked', (await ask()).length === 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
