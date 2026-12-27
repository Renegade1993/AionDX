// An Office preview asks before OfficeCLI is installed: the page's part (office-page.js). Pinned to the 2.2.2 bundle, after 0032; every place is checked
// before the file is written.
//   node patches/0038-office-question/apply.js <folder with the app's out/, unpacked> [--check]
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const FILE = 'out/renderer/assets/index-S6lvnzMQ.js', mark = 'AIONDX-0038';
const pagePart = () => fs.readFileSync(path.join(__dirname, 'office-page.js'), 'utf8').replace(/\r\n/g, '\n');

const EDITS = [
  // all three previews (Word, Excel, PowerPoint) are this one component, and only it starts them
  ['const oy=({docType:e,fileRef:t,file_path:n,workspace:o})=>{', 'const oy=__dxOffice.gate({react:()=>y,useText:()=>me().t,base:()=>$l(),session:()=>Tl(),post:e=>so("POST",e),desktop:()=>At(),guide:()=>void JT(Pea),'
    + 'open:(e,t)=>xg(e)?ft.openSystem.invoke({file:e}):Yr.openFile.invoke(t)},e=>h.createElement(DxOy,e)),DxOy=({docType:e,fileRef:t,file_path:n,workspace:o})=>{'],
  ['if(T){m({code:T,message:a(qA[T])}),c(!1);return}const x=$.url;', 'if(T){T==="OFFICECLI_NOT_FOUND"&&oy.gone(),m({code:T,message:a(qA[T])}),c(!1);return}const x=$.url;'],
  ['const T=as($)?jA($.code):void 0;if(T){m({', 'const T=as($)?jA($.code):void 0;if(T){T==="OFFICECLI_NOT_FOUND"&&oy.gone(),m({'],
  // nothing is installed by itself, and nobody is told to run a script
  ['!p.code&&h.createElement("div",{className:"text-12px text-t-secondary mb-12px"},a(s.installHint)),', ''],
  ['{showServerInstallGuide:!t&&n,', '{showServerInstallGuide:!1,'],
];

function patchPage(source) {
  for (const [from, to] of EDITS) {
    const at = source.indexOf(from);
    if (at < 0 || source.indexOf(from, at + 1) !== -1) throw Error('0038 expected one copy of ' + from.slice(0, 80));
    source = source.slice(0, at) + to + source.slice(at + from.length);
  }
  return pagePart() + source;
}

function apply(root, check) {
  const name = path.join(root, FILE), source = fs.readFileSync(name, 'utf8'), data = source.includes(mark) ? null : patchPage(source);
  if (!check && data !== null) fs.writeFileSync(name, data);
  console.log('0038 office question: ' + (data === null ? 'already there' : check ? 'ready' : 'patched'));
}
if (require.main === module) apply(process.argv[2], process.argv.includes('--check'));
module.exports = { patchPage, EDITS, FILE, mark, pagePart };
