#!/usr/bin/env node
/**
 * test-privacy-check.js - what privacy-check.js lets through and what it refuses, on a copy of it in a small repository of its own.
 *   node tools/test-privacy-check.js [another privacy-check.js]
 * The addresses are put together here, so that this file passes the check itself.
 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { spawnSync } = require('child_process');

const at = (a, b) => a + '@' + b;
const ONE = at('test', 'test.com'), TWO = at('scm', 'test.local'), OTHER = at('someone', 'mail.org');
const LICENCES = 'patches/0039-diagrams/LICENSES.txt';
const licenceText = fs.readFileSync(path.join(__dirname, '..', LICENCES), 'utf8');
const FASTDOM = licenceText.split(/\r?\n/).find((l) => crypto.createHash('sha256').update(l + '\n').digest('hex') === 'cdc020d0f45feacc0c0ecb7951cf3b51603ec032fe2c50af55c3bbb172cfc16c');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'privacy-check-'));
const run = (cmd, args) => spawnSync(cmd, args, { cwd: dir, encoding: 'utf8', windowsHide: true });
const put = (f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };
let bad = 0, n = 0;
const say = (ok, name, more) => { n++; if (!ok) { bad++; console.log('FAILED  ' + name + (more ? '\n        ' + more : '')); } };
/** The number of hits, or a text when the tool itself failed. */
const hitsOf = (r) => {
  if (r.status === 0) return 0;
  const m = /file\(s\), (\d+) hit\(s\): refused/.exec(r.stderr);
  return r.status === 1 && m ? +m[1] : 'exit ' + r.status + ' ' + r.stderr.slice(0, 300);
};
/** The hits of each of these files, asked in one call. */
const byFile = (files) => {
  const r = run(process.execPath, ['tools/privacy-check.js', '--files', ...files]);
  const out = files.map((f) => r.stderr.split(/\r?\n/).filter((l) => l.startsWith(`privacy-check: ${f}:`)).length);
  const all = hitsOf(r), sum = out.reduce((a, b) => a + b, 0);
  say(all === sum, 'every hit belongs to one of the files', `${all} in all, ${sum} found`);
  return out;
};
const check = (...args) => hitsOf(run(process.execPath, ['tools/privacy-check.js', ...args]));

try {
  put('tools/privacy-check.js', fs.readFileSync(path.resolve(process.argv[2] || path.join(__dirname, 'privacy-check.js'))));
  put('! LLM Files/private-terms.txt', 'secretword\n');
  say(!!FASTDOM, 'the licence line is in ' + LICENCES);

  const lines = [
    // may stay
    [`let sig = Signature::now("test", "${ONE}").unwrap();`, 0, 'the first address in quotes'],
    [`-cfg.set_str("user.email", "${TWO}")`, 0, 'the second address in quotes'],
    [`"${TWO}" "${ONE}"`, 0, 'both on one line'],
    // refused
    [ONE, 1, 'without quotes'],
    [`'${ONE}'`, 1, 'in single quotes'],
    [`<${TWO}> (${ONE})`, 1, 'in brackets'],
    [`mail o'${ONE} now`, 1, 'an apostrophe in the name'],
    ['a`' + ONE, 1, 'a backtick in the name'],
    [`"${ONE}"@mail.org`, 1, 'a name in quotes at another domain'],
    [`"${ONE} "`, 1, 'a space inside the quotes'],
    [`"${at('mytest', 'test.com')}"`, 1, 'more before it'],
    [`"${at('my.test', 'test.com')}"`, 1, 'a dot before it'],
    [`"\u00e9${ONE}"`, 1, 'an accented letter before it'],
    [`"a!${ONE}"`, 1, 'a sign an address can hold before it'],
    [`"${ONE}.org"`, 1, 'a longer domain'],
    [`"${ONE}-x"`, 1, 'more after it'],
    [`"${ONE}\u00e9"`, 1, 'an accented letter after it'],
    [`"${at('other', 'test.com')}"`, 1, 'another name at the first domain'],
    [`"${at('other', 'test.local')}"`, 1, 'another name at the second domain'],
    [`"${at('scm', 'test.com')}"`, 1, 'the two mixed'],
    [`"${at('Test', 'Test.com')}"`, 1, 'written another way'],
    [`"${ONE}", "${OTHER}"`, 1, 'another address after a known one'],
    [`"${OTHER}", "${ONE}"`, 1, 'another address before a known one'],
    [`"${ONE}" secretword`, 1, 'a private term on the same line'],
    [FASTDOM, 1, 'the licence line in another file'],
  ];
  lines.forEach(([text], i) => put(`t/${i}.txt`, 'first\n' + text + '\nlast\n'));
  const perFile = byFile(lines.map((_, i) => `t/${i}.txt`));
  lines.forEach(([, want, name], i) => say(perFile[i] === want, name, `expected ${want} hit(s), got ${perFile[i]}`));

  const licence = [
    [FASTDOM + '\n', 1, 'the licence line'],
    [FASTDOM + '\r\n', 1, 'the licence line with Windows line ends'],
    [FASTDOM + ' \n', 1, 'one space more'],
    [FASTDOM + ' ' + OTHER + '\n', 1, 'another address on that line'],
    [FASTDOM + '\n' + OTHER + '\n', 2, 'the licence line and another address'],
    [FASTDOM + ' secretword\n', 2, 'a changed line with a private term'],
  ].flatMap(([text, want, name], i) => {
    put(`l${i}/${LICENCES}`, text);
    return [`l${i}/${LICENCES}`, `l${i}/${LICENCES}`.replace(/\//g, '\\'), path.join(dir, `l${i}`, LICENCES)].map((f, k) => [f, want, name + [' /', ' \\', ' as a full path'][k]]);
  });
  // none of these is the repository's own file, so the unchanged line counts here as well; its own file is asked further down
  licence.forEach((l) => { l[2] += ', in a folder below another'; });
  put('x' + LICENCES, FASTDOM + '\n');
  licence.push(['x' + LICENCES, 1, 'a folder whose name only ends the same']);
  for (const [name, bytes] of [['8', Buffer.from('\0\0jos\u00e9' + ONE + '\0"' + ONE + '"\0')], ['16', Buffer.concat([Buffer.alloc(2), Buffer.from('jos\u00e9"' + ONE + '"', 'utf16le'), Buffer.alloc(2)])]]) {
    put(`b${name}.bin`, bytes);
    licence.push([`b${name}.bin`, name === '8' ? 2 : 1, 'in a binary file, UTF-' + name]);
  }
  byFile(licence.map(([f]) => f)).forEach((got, i) => say(got === licence[i][1], licence[i][2], `expected ${licence[i][1]} hit(s), got ${got}`));
  for (const [text, want, name] of [[FASTDOM + '\n', 0, 'the licence line in its own file'], [FASTDOM + '\r\n', 0, 'the same with Windows line ends'], [FASTDOM + ' ' + OTHER + '\n', 1, 'changed in its own file'], [FASTDOM + '\n' + OTHER + '\n', 1, 'another address in its own file']]) {
    put(LICENCES, text);
    const got = check('--files', LICENCES, path.join(dir, LICENCES));
    say(got === want * 2, name, `expected ${want} hit(s) for each way to name it, got ${got} in all`);
  }
  put(LICENCES, FASTDOM + '\n');
  say(check('--dir', 'patches') === 0, 'the licence line, asked with --dir');
  put('! LLM Files/private-terms.txt', 'copyright\n');
  say(check('--files', LICENCES) === 1, 'a private term on the licence line still counts');
  put('! LLM Files/private-terms.txt', 'secretword\n');

  // the two ways the git hooks ask
  const git = (...a) => { const r = run('git', a); if (r.status !== 0) throw new Error('git ' + a.join(' ') + ': ' + r.stderr); return r.stdout.trim(); };
  git('init', '-q');
  for (const [k, v] of [['user.name', 'Test'], ['user.email', at('noreply', 'anthropic.com')], ['commit.gpgsign', 'false'], ['core.hooksPath', 'none'], ['core.autocrlf', 'false']]) git('config', k, v);
  const commit = (text, more) => {
    put(LICENCES, FASTDOM + '\n' + more); put('a.patch', text + '\n'); git('add', '--', LICENCES, 'a.patch');
    const staged = check('--staged'); git('commit', '-q', '--no-verify', '-m', 'x');
    return [staged, check('--commits', git('rev-parse', 'HEAD'))].join(' ');
  };
  let got = commit(`-"${ONE}"`, '');
  say(got === '0 0', 'staged and committed: known ones', 'got ' + got);
  got = commit(`-"${at('mytest', 'test.com')}"`, OTHER + '\n');
  say(got === '2 2', 'staged and committed: one refused in each file', 'got ' + got);
  git('commit', '-q', '--no-verify', '--allow-empty', '-m', `x "${ONE}"`);
  got = check('--commits', git('rev-parse', 'HEAD'));
  say(got === 1, "a known address in a commit's message is refused", 'got ' + got);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`${n - bad}/${n} passed`);
process.exit(bad ? 1 : 0);
