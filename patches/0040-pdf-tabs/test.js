'use strict';
// node patches/0040-pdf-tabs/test.js <stock asar extraction>
// AionUi's own PDF view, taken out of its bundle, run with a small stand-in for React: is its web view there after each new file?
// The same steps on the view as it was must fail.
const fs = require('node:fs'), path = require('node:path');
const { patchText } = require('./apply.js');
const dir = path.join(path.resolve(process.argv[2] || ''), 'out', 'renderer', 'assets');
const source = fs.readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).find((s) => s.includes('preview.pdf.pathMissing"'));
let pass = 0, fail = 0;
const check = (name, ok, more) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '   ' + JSON.stringify(more))); };

/** The effect that runs at every new file, and what it does to "loading" and the error, with or without a web view on the page. */
function effectOf(text) {
  const at = text.indexOf('preview.pdf.pathMissing"'), from = text.lastIndexOf('.useEffect(()=>{try{', at) + '.useEffect('.length, to = text.indexOf('},[', at) + 1;
  const code = text.slice(from, to), m = /const ([\w$]+)=([\w$]+)\.current;/.exec(code), gone = /!([\w$]+)&&!([\w$]+)&&!([\w$]+)\)\{([\w$]+)\(([\w$]+)\("preview/.exec(code), done = /,([\w$]+)\(!1\);return\}/.exec(code)[1];
  return ({ file, view }) => {
    const said = [], names = [m[2], gone[1], gone[2], gone[3], gone[4], gone[5], done];
    new Function(...names, 'return (' + code + ')')({ current: view }, file, undefined, '', (e) => said.push(['error', e]), (k) => k, (l) => said.push(['loading', l]))();
    return said;
  };
}
/** The view through a row of files: its web view is on the page as long as it neither loads nor has an error. */
function walk(text, files) {
  const effect = effectOf(text); let loading = true, error = null, view = null; const shows = [];
  for (const file of files) {
    for (const [what, value] of effect({ file, view })) { if (what === 'loading') loading = value; else error = value; }
    // React draws: the web view comes or goes, and with it whoever would have said that it's done
    view = !loading && !error ? { addEventListener() {}, removeEventListener() {} } : null;
    shows.push(!!view);
  }
  return shows;
}
const a = { path: 'a.pdf' }, b = { path: 'b.pdf' }, rows = { 'one PDF': [a], 'a second one beside it': [a, b], 'four in a row': [a, b, { path: 'c.pdf' }, { path: 'd.pdf' }], 'the same one again': [a, { ...a }], 'back to the first': [a, b, a] };
const now = patchText(source);
for (const [name, files] of Object.entries(rows)) { const s = walk(now, files); check(name + ' shows', s.every(Boolean), s); }
{ const s = walk(now, [a, undefined, b]); check('without a file it says so, and the next one shows', JSON.stringify(s) === '[true,false,true]', s); }
check('AionUi\'s view as it was loses the second one (this is what the patch is for)', JSON.stringify(walk(source, [a, b])) === '[true,false]', walk(source, [a, b]));
check('a second run changes nothing', patchText(now) === now);
{ let said = ''; try { patchText('nothing here'); } catch (e) { said = e.message; } check('another build of AionUi is refused', /expected once/.test(said), said); }
console.log('\n' + pass + '/' + (pass + fail) + ' passed'); process.exit(fail ? 1 : 0);
