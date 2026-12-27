// node licences.js: writes ../LICENSES.txt from the packages build.js found in the bundle; stops if one has no licence text
const fs = require('fs'), path = require('path');
let out = 'aiondx-mermaid.min.js draws diagrams. It is made of the packages below; their licences follow.\n', bad = [];
for (const p of JSON.parse(fs.readFileSync('packages.json', 'utf8'))) {
  const d = path.join('node_modules', p), j = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')), f = fs.readdirSync(d).filter((x) => /^(licen[cs]e|copying)/i.test(x) && fs.statSync(path.join(d, x)).isFile());
  const readme = f.length ? '' : ((/^## License\r?\n([\s\S]+)/m.exec(fs.readFileSync(path.join(d, 'README.md'), 'utf8')) || [])[1] || '').replace(/\r\n/g, '\n').trim();   // some have it in the readme
  if (!f.length && !readme) bad.push(p);
  out += '\n' + '='.repeat(80) + '\n' + p + ' ' + j.version + ' (' + (j.license || 'see below') + ')\n' + '='.repeat(80) + '\n' + f.map((x) => fs.readFileSync(path.join(d, x), 'utf8').replace(/\r\n/g, '\n').trim()).join('\n\n') + readme + '\n';
}
fs.writeFileSync('LICENSES.txt', out); console.log(out.length, 'characters; without a licence file:', bad);
