// The build stops if the crash reporter has an address anywhere in the main process or the preload.
//   node tools/check-crash-address.js <folder with the app's out/, unpacked>
// Looked for in every script there: an address of the kind the reporter takes (https://key@host/number), a host of its service, and a "dsn" that is given
// anything but nothing. The one start of the reporter must be there with an empty address: if it looks different, somebody has to look.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

function look(files) {
  const found = [];
  let starts = 0;
  for (const [name, text] of files) {
    const say = (what, at) => found.push(name + ':' + text.slice(0, at).split('\n').length + ': ' + what);   // never the address itself
    for (const m of text.matchAll(/https?:(?:\\?\/){2}[\w-]+(?::[\w-]*)?@[\w.:[\]-]+(?:\\?\/[\w.-]+)*\\?\/\d+/gi)) say('an address of the kind a crash reporter takes', m.index);
    for (const m of text.matchAll(/\bsentry\.io\b/gi)) say('the host of a crash service', m.index);
    for (const m of text.matchAll(/(?<![\w$])["'`]?dsn["'`]?\]?\s*(?::|=(?!=))(?!\s*(?:""|'')\s*[,;}\r\n])/gi)) say('"dsn" is given a value', m.index);
    for (const m of text.matchAll(/(?<![\w$.])dsn\s*[,}]/g)) say('"dsn" is given a value', m.index);
    for (const m of text.matchAll(/\bSENTRY_DSN\b/g)) say('the address is read from the environment', m.index);
    starts += [...text.matchAll(/Sentry\w*\.init\(\{\s*dsn: "",/g)].length;
    const inits = [...text.matchAll(/Sentry\w*\.init\(/g)].length;
    if (inits !== [...text.matchAll(/Sentry\w*\.init\(\{\s*dsn: "",/g)].length) say('the crash reporter is started without an empty address', text.search(/Sentry\w*\.init\(/));
  }
  if (starts !== 1) found.push('the start of the crash reporter with an empty address is there ' + starts + ' times, not once');
  return found;
}

function scripts(root) {
  const files = [];
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) walk(f); else if (/\.(c|m)?js$/.test(e.name)) files.push([path.relative(root, f).replace(/\\/g, '/'), fs.readFileSync(f, 'utf8')]); } };
  for (const part of ['out/main', 'out/preload']) walk(path.join(root, part));
  return files;
}

if (require.main === module) {
  const files = scripts(process.argv[2]), found = look(files);
  for (const f of found) console.error(f);
  console.log(found.length ? 'crash reporter: STOP, ' + found.length + ' finding(s)' : 'crash reporter: no address in ' + files.length + ' scripts');
  process.exitCode = found.length ? 1 : 0;
}
module.exports = { look, scripts };
