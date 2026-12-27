// Diagrams are drawn by a newer Mermaid, one file for the chats and for DX Docs. Pinned to the 2.2.2 bundle; the places are checked before anything is written.
//   node patches/0039-diagrams/apply.js <folder with the app's out/, unpacked> [--check]      after 0009, which puts the older file there
'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const FILE = 'out/renderer/assets/index-S6lvnzMQ.js', LIB = 'aiondx-mermaid.min.js', SHA = '9b91cd1d5eedbe3814ab998f5da160a3950df94d2eea0dd678013ef89fee3a4e';
const mark = '/*AIONDX-0039*/';
// Loaded when the first diagram is shown. The chats get a Mermaid of their own, so the settings of DX Docs don't change theirs.
const LOADER = mark + 'let aiondxDia=null;const aiondxDiagrams=()=>aiondxDia||(aiondxDia=new Promise((ok,no)=>{if(window.aiondxMermaid){ok(window.aiondxMermaid());return}const s=document.createElement("script");s.src="./' + LIB + '";s.onload=()=>window.aiondxMermaid?ok(window.aiondxMermaid()):s.onerror();s.onerror=()=>{aiondxDia=null;s.remove();no(new Error("diagrams"))};document.head.appendChild(s)}));';
const CHANGES = [
  ['const Ffa=e=>{Uk!==e&&(xM.initialize({', LOADER + 'const Ffa=(e,xM)=>{Uk!==e&&(xM.initialize({'],
  ['try{Ffa(b);const{svg:q}=await xM.render(', 'try{const xM=await aiondxDiagrams();Ffa(b,xM);const{svg:q}=await xM.render('],
];

function patchPage(source) {
  for (const [from, to] of CHANGES) {
    const at = source.indexOf(from);
    if (at < 0 || source.indexOf(from, at + 1) !== -1) throw Error('0039 expected one copy of ' + from);
    source = source.replace(from, () => to);
  }
  if ((source.match(/\bxM\.(initialize|render)\b/g) || []).length !== 2) throw Error('0039: the page draws diagrams somewhere else too');
  return source;
}

function apply(root, check) {
  const name = path.join(root, FILE), source = fs.readFileSync(name, 'utf8'), lib = fs.readFileSync(path.join(__dirname, LIB));
  if (crypto.createHash('sha256').update(lib).digest('hex') !== SHA) throw Error('0039: ' + LIB + ' is not the file that was tested');
  const data = source.includes(mark) ? null : patchPage(source);
  if (!check) {
    if (data !== null) fs.writeFileSync(name, data);
    fs.writeFileSync(path.join(root, 'out/renderer', LIB), lib);
    fs.copyFileSync(path.join(__dirname, 'LICENSES.txt'), path.join(root, 'out/renderer', 'aiondx-mermaid.LICENSES.txt'));
  }
  console.log('0039 diagrams: ' + (data === null ? 'already there' : check ? 'ready' : 'patched'));
}
if (require.main === module) apply(process.argv[2], process.argv.includes('--check'));
module.exports = { patchPage, FILE, LIB, mark };
