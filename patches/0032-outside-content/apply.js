// What comes from the internet waits for a click: the page's part (outside-page.js). The rule itself is in the main process
// (patches/0009-identity/aiondx-window-guard.js). Pinned to the 2.2.2 bundles, after 0009 and 0028; every anchor is checked before a file is written.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const mark = 'AIONDX-0032';
const pagePart = () => fs.readFileSync(path.join(__dirname, 'outside-page.js'), 'utf8').replace(/\r\n/g, '\n');

function once(source, anchor, replacement) {
  const at = source.indexOf(anchor);
  if (at < 0 || source.indexOf(anchor, at + 1) !== -1) throw Error('0032 expected one copy of ' + anchor.slice(0, 80));
  return source.slice(0, at) + replacement + source.slice(at + anchor.length);
}
const all = (source, edits) => edits.reduce((s, [a, b]) => once(s, a, b), source);

// the big bundle: the page's part itself, a file's Markdown preview, diagrams, assistants, the page viewer, and the line above a preview
const patchPage = (source) => pagePart() + all(source, [
  // a Markdown file's picture: the same box as in a chat, and not by way of the core
  ['if(/^https?:/i.test(e)){l(e,()=>ft.fetchRemoteImage.invoke({url:e})).then(g=>{c||r(g)}).catch(g=>{console.error("[MarkdownPreview] Failed to fetch remote image:",e,g),c||r(e)});return}r(e);return}', 'r(e);return}'],
  ['if(!e){r(void 0);return}if($ba(e)){', 'if(!e){r(void 0);return}const dxw=__dxOutside.text(e);if(dxw){r(dxw);return}if($ba(e)){'],
  [',i?h.createElement("img",{src:i,', ',i?h.createElement(__dxOutside.Pic(y),{src:i,'],
  // <picture> may name addresses of its own; the <img> in it is the one that counts
  ['table:Cba,td:kba}),[d,S,i,r])', 'table:Cba,td:kba,source:()=>null}),[d,S,i,r])'],
  ['const o=new Image;o.src=t?.img??"",await o.decode();', 't?.img&&(t.img=__dxOutside.stand(t.img));const o=new Image;o.src=t?.img??"",await o.decode();'],
  ['await xM.render(`${i.current}-${Date.now()}`,W)', 'await xM.render(`${i.current}-${Date.now()}`,__dxOutside.drawing(W))'],
  // and a picture in a diagram's label
  ['t.getAttribute("target")==="_blank"&&t.setAttribute("rel","noopener"))})}C(AE,', 't.getAttribute("target")==="_blank"&&t.setAttribute("rel","noopener")),__dxOutside.tame(t)})}C(AE,'],
  // an assistant's or an agent's picture given as a web address: the normal stand-in
  ['return{kind:"fallback"};const n=Nu(t)??t;return/', 'return{kind:"fallback"};const n=Nu(t)??t;if(__dxOutside.web(n))return{kind:"fallback"};return/'],
  ['return null;const n=Nu(t)??t;return/', 'return null;const n=Nu(t)??t;if(__dxOutside.web(n))return null;return/'],
  // the Office preview: its links are heard in the main process, not by way of a line in the page's console
  ['(o===void 0?window.open(we[1],"_blank","noopener,noreferrer"):q(we[1]))', '(o===void 0||q(we[1]))'],
  ['ye=()=>{z.executeJavaScript(`\n        (function() {\n          if (window.__webviewHostInjected) return;', 'ye=()=>{if(o===void 0)return;z.executeJavaScript(`\n        (function() {\n          if (window.__webviewHostInjected) return;'],
  ['G={allowpopups:"false",webpreferences:', 'G={webpreferences:'],
  // "Open in browser" for a saved .html or .htm only: what it opens is the file that is shown
  ['rightExtra:L?.right}),wp(),', 'rightExtra:L?.right}),h.createElement(__dxOutside.Bar(y),{tab:s,open:Je==="html"&&mea(!!ie?.file_path,ie?.fileRef)&&!i.isDirty&&/\\.html?$/i.test(ie?.file_name||ie?.file_path||"")?Jl:null}),wp(),'],
]);

// chats and everything else drawn from Markdown: both picture components
const patchMarkdown = (source) => '/*' + mark + '*/' + all(source, [
  // a diagram stands in a code block, but Mermaid measures its words in the page's own font: they are shown in that one too
  ['  code span{\n', '  [data-testid="mermaid-diagram"]{\n    font-family: var(--app-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif);\n    font-weight: var(--app-font-weight, normal);\n  }\n  code span:where(:not(svg span)){\n'],
  // an address that names another machine isn't a path for the core
  ['const b=decodeURIComponent(s.src||"");return a.createElement(q,', 'const b=decodeURIComponent(s.src||""),dxw=__dxOutside.text(b);if(dxw)return a.createElement(__dxOutside.Pic(a),{...s,src:dxw,alt:s.alt||""});return a.createElement(q,'],
  ['return a.createElement("img",{...s,alt:s.alt||""})', 'return a.createElement(__dxOutside.Pic(a),{...s,alt:s.alt||""})'],
  ['a.createElement("img",{src:g,alt:o,className:m})', 'a.createElement(__dxOutside.Pic(a),{src:g,alt:o,className:m})'],
]);

// a generated picture given as an address
const patchList = (source) => '/*' + mark + '*/' + all(source, [
  ['Qr=({imgUrl:e,relativePath:t})=>{', 'Qr=r=>n.createElement(Qr.gate||(Qr.gate=__dxOutside.Gate(n,DxQr,"imgUrl")),r),DxQr=({imgUrl:e,relativePath:t})=>{'],
]);

const FILES = [['index-S6lvnzMQ.js', patchPage], ['index-CnpoPnoM.js', patchMarkdown], ['MessageList-CZ_dOsHL.js', patchList]];
function apply(root, check) {
  const edits = FILES.map(([file, patch]) => {
    const name = path.join(root, 'out', 'renderer', 'assets', file), source = fs.readFileSync(name, 'utf8');
    return { name, data: source.includes(mark) ? null : patch(source) };
  });
  // the window that draws a doc for an agent has the page's part as a file of its own
  const own = path.join(root, 'out', 'renderer', 'aiondx-outside-page.js');
  edits.push({ name: own, data: fs.existsSync(own) && fs.readFileSync(own, 'utf8') === pagePart() ? null : pagePart() });
  if (!check) for (const e of edits) if (e.data !== null) fs.writeFileSync(e.name, e.data);
  console.log('0032 outside content: ' + edits.filter((e) => e.data !== null).length + (check ? ' files ready' : ' files patched'));
}
if (require.main === module) {
  if (!process.argv[2]) { console.error('usage: node apply.js <extracted asar root> [--check]'); process.exit(2); }
  apply(process.argv[2], process.argv.includes('--check'));
}
module.exports = { pagePart, patchPage, patchMarkdown, patchList, FILES };
