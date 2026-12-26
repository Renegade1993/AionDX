// The file view does not discard files whose path has signs AionCore's discard does not take as they are. Pinned to the 2.2.2 bundle; the place is checked before the file is written.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const FILE = 'out/renderer/assets/index-S6lvnzMQ.js';
const mark = '/*AIONDX-0035*/';
const TEXT = "AionDX can't safely discard files with signs such as [ or # in their name or folder yet. Nothing was changed. Please use git for these files.";

// Every discard goes through this step: one file, several, and "try again". l is the action, u the chosen files, aw says that git does not
// know a file yet (it goes to the recycle bin by its exact name), Pn is the dialog the step asks with.
// What git's library reads as more than a name in a path: # at the start, a lone !, [ * ? \\ and control characters anywhere, a space at the
// end. Windows has no files with most of these, but a repository made elsewhere lists them, as deleted.
const SIGNS = String.raw`/^#|^!$|[[*?\\\x00-\x1f]|\s$/`;
const ANCHOR = 'const u=fl(d);if(u.length===0)return;if(l!=="discard"){a(l,c,u);return}';

function patchPage(source) {
  const at = source.indexOf(ANCHOR);
  if (at < 0 || source.indexOf(ANCHOR, at + 1) !== -1) throw Error('0035 expected one copy of ' + ANCHOR);
  if (!source.includes('aw=e=>e.state==="created"&&e.staged!==!0,')) throw Error('0035: "git does not know this file" reads differently');
  const end = at + ANCHOR.length;
  return source.slice(0, end) + mark +
    'if(u.some(q=>!aw(q)&&[q.file.relative_path,q.repo_relative_path,q.rename_from].some(p=>' + SIGNS + '.test(p??"")))){' +
    'Pn.warning({title:"Nothing was discarded",content:' + JSON.stringify(TEXT) + '});return}' + source.slice(end);
}

function apply(root, check) {
  const name = path.join(root, FILE);
  const source = fs.readFileSync(name, 'utf8');
  const data = source.includes(mark) ? null : patchPage(source);
  if (!check && data !== null) fs.writeFileSync(name, data);
  console.log('0035 discard guard: ' + (data === null ? 'already there' : check ? 'ready' : 'patched'));
}
if (require.main === module) apply(process.argv[2], process.argv.includes('--check'));
module.exports = { patchPage, TEXT, SIGNS, FILE };
