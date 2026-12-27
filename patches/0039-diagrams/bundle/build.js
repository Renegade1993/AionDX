// one file, two users: window.aiondxMermaid() gives a new mermaid with settings of its own; window.mermaid is the one DX Docs uses
const fs = require('fs'), path = require('path'), es = require('esbuild');
const HELP = fs.readFileSync('outside.js', 'utf8').replace(/\r\n/g, '\n').replace(/^\/\/.*\n|^\/\*\*.*\n/gm, '');
// [package, what is there exactly once, what takes its place]. The first two are patch 0032's places in the page's older copy.
const EDITS = [
  ['mermaid', '  img.src = node?.img ?? "";\n', '  if (node?.img) node.img = aiondxPicture(node.img);\n  img.src = node?.img ?? "";\n'],
  ['mermaid', '        node.setAttribute("rel", "noopener");\n      }\n    }\n', '        node.setAttribute("rel", "noopener");\n      }\n    }\n    aiondxTame(node);\n'],
  // DX Docs draws without HTML labels; Mermaid then forgets to hang its hooks in before the first label
  ['mermaid', '  if (config2.dompurifyConfig) {\n', '  setupDompurifyHooksIfNotSetup();\n  if (config2.dompurifyConfig) {\n'],
  ['mermaid', '  style1.innerHTML = rules;\n', '  style1.innerHTML = aiondxQuiet(rules);\n'],
  // most attributes and styles a diagram's code sets go through d3's setters; those set without d3: ours.setup below
  ['d3-selection', '    this.setAttribute(name, value);\n', '    this.setAttribute(name, aiondxAttr(this, name, value));\n'],
  ['d3-selection', '    else this.setAttribute(name, v);\n', '    else this.setAttribute(name, aiondxAttr(this, name, v));\n'],
  ['d3-selection', '    this.setAttributeNS(fullname.space, fullname.local, value);\n', '    this.setAttributeNS(fullname.space, fullname.local, aiondxAttr(this, fullname.local, value));\n'],
  ['d3-selection', '    else this.setAttributeNS(fullname.space, fullname.local, v);\n', '    else this.setAttributeNS(fullname.space, fullname.local, aiondxAttr(this, fullname.local, v));\n'],
  ['d3-selection', '    this.style.setProperty(name, value, priority);\n', '    this.style.setProperty(name, aiondxQuiet(value), priority);\n'],
  ['d3-selection', '    else this.style.setProperty(name, v, priority);\n', '    else this.style.setProperty(name, aiondxQuiet(v), priority);\n'],
];
const found = EDITS.map(() => 0), direct = { mermaid: 0, roughjs: 0 };
const ours = { name: 'ours', setup(b) { b.onLoad({ filter: /[\\/](?:mermaid|d3-selection)[\\/]dist[\\/].*\.mjs$|[\\/]roughjs[\\/]bundled[\\/]rough\.esm\.js$/ }, (a) => {
  const was = fs.readFileSync(a.path, 'utf8').replace(/\r\n/g, '\n'); let t = was;
  EDITS.forEach(([pkg, from, to], i) => { if (!a.path.replace(/\\/g, '/').includes('/node_modules/' + pkg + '/dist/')) return; found[i] += t.split(from).length - 1; t = t.replace(from, () => to); });
  if (!/[\\/]d3-selection[\\/]/.test(a.path)) t = t.replace(/([\w$]+)\.setAttribute\(/g, (m, el) => { direct[/roughjs/.test(a.path) ? 'roughjs' : 'mermaid']++; return 'aiondxSet(' + el + ', '; });
  return { contents: t === was ? t : HELP + t, loader: 'js', resolveDir: path.dirname(a.path) };
}); } };
(async () => {
  const r = await es.build({ entryPoints: ['entry.js'], bundle: true, minify: true, format: 'iife', globalName: '__m', target: 'es2022', write: false, metafile: true, legalComments: 'none', charset: 'utf8', plugins: [ours] });
  if (found.some((n) => n !== 1)) throw Error('expected one copy of each place: ' + found);
  if (!direct.mermaid || !direct.roughjs) throw Error('expected attributes set without d3 in both: ' + JSON.stringify(direct));
  const code = r.outputFiles[0].text.replace(/^"use strict";/, '');
  if (!/__dxOutside\.stand\(/.test(code) || !/__dxOutside\.tame\(/.test(code)) throw Error("patch 0032's places are not in the file");
  const out = '/*AIONDX-0032*/window.aiondxMermaid=function(){"use strict";' + code + 'return __m.default};window.mermaid=window.aiondxMermaid();\n';   // the mark: tools/build-release.ps1 asks for it
  fs.writeFileSync('aiondx-mermaid.min.js', out);
  const pk = [...new Set(Object.keys(r.metafile.inputs).map((f) => (/.*node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(f) || [])[1]).filter(Boolean))].sort();
  console.log(out.length, 'bytes;', pk.length, 'packages;', r.warnings.length, 'warnings'); fs.writeFileSync('packages.json', JSON.stringify(pk));
})().catch((e) => { console.error(e.message || e); process.exit(1); });
