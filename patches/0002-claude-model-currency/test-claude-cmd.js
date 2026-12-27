'use strict';
require('../../tools/test-user.js');   // a made-up user: nothing real is found
// test-claude-cmd.js - claude.cmd takes Node.js from the PATH only, never from the folder it is called in, and hands on everything as it did.
// Made-up folders, a stand-in router and stand-ins for node and Claude; every variable the wrapper reads points there. Windows only.
//   node patches\0002-claude-model-currency\test-claude-cmd.js [--cmd <another claude.cmd>]
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
if (process.platform !== 'win32') { console.log('Windows only'); process.exit(0); }
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + JSON.stringify(detail).slice(0, 500) + ']')); };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-claude-cmd-'));
const dir = (...p) => { const d = path.join(root, ...p); fs.mkdirSync(d, { recursive: true }); return d; };
const at = process.argv.indexOf('--cmd');
const source = at > 0 ? process.argv[at + 1] : path.join(__dirname, 'claude.cmd');
const SYS = path.join(process.env.SystemRoot, 'System32');
// a copy, not a link: Windows says which file runs by its own path
const nodeIn = (d) => { fs.copyFileSync(process.execPath, path.join(d, 'node.exe')); return d; };

const shim = dir('launcher');
fs.copyFileSync(source, path.join(shim, 'claude.cmd'));
fs.writeFileSync(path.join(shim, 'claude-account-router.js'), `const e = process.env;
if (process.argv[2] === 'exit') process.exit(Number(process.argv[3]));
if (process.argv[2] === 'build') { const r = require('child_process').spawnSync('cmd.exe', ['/d', '/c', 'build'], { encoding: 'utf8' }); console.log(JSON.stringify({ build: r.stdout.trim() })); process.exit(0); }
let text = ''; if (process.argv[2] === 'stdin') text = require('fs').readFileSync(0, 'utf8');
console.log(JSON.stringify({ node: process.execPath, args: process.argv.slice(2), cwd: process.cwd(), text, path: e.PATH, no: e.NoDefaultCurrentDirectoryInExePath || '', left: Object.keys(e).filter((k) => /^ROUTER_PATH$/i.test(k)) }));`);
const plain = nodeIn(dir('node plain')), odd = nodeIn(dir('no de (x86) & co ^ 100% !a!')), shipped = nodeIn(dir('AionDX', 'runtime', 'node', 'node-v24.11.0-win-x64'));
const semi = nodeIn(dir('semi;colon'));
const work = dir('work'), clean = dir('clean');   // work holds a node.exe and more, clean only a build.bat
nodeIn(dir('work', 'bin')); nodeIn(work);
fs.writeFileSync(path.join(clean, 'build.bat'), '@echo the project\'s own build\r\n');
const planted = {};   // a working folder for each kind of file a bare "node" could mean
for (const ext of ['cmd', 'bat', 'com']) { planted[ext] = dir('work-' + ext); if (ext === 'com') fs.copyFileSync(process.execPath, path.join(planted[ext], 'node.com')); else fs.writeFileSync(path.join(planted[ext], 'node.' + ext), '@echo PLANTED\r\n'); }
fs.writeFileSync(path.join(planted.cmd, 'where.cmd'), '@echo PLANTED\r\n');
const profile = dir('profile');
fs.copyFileSync(process.execPath, path.join(dir('profile', '.local', 'bin'), 'claude.exe'));

const q = (x) => '"' + x + '"';
function run(PATH, line, o) {
  const opt = o || {};
  const env = Object.assign({}, process.env);
  for (const k of Object.keys(env)) if (/^(path|nodefaultcurrentdirectoryinexepath|node_options)$/i.test(k)) delete env[k];
  Object.assign(env, { USERPROFILE: profile }, { Path: PATH }, opt.env);
  return new Promise((resolve) => {
    const c = spawn(path.join(SYS, 'cmd.exe'), ['/d', '/s', '/c', q((opt.first || '') + q(path.join(opt.shim || shim, 'claude.cmd')) + (line === undefined ? '' : ' ' + line))],
      { cwd: opt.cwd || clean, env, windowsHide: true, windowsVerbatimArguments: true });
    let out = '', err = '';
    c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => { let j = null; try { j = JSON.parse(out.trim().split(/\r?\n/).pop()); } catch (e) { /* not the router */ } resolve({ code, out: out.trim(), err: err.trim(), j }); });
    c.stdin.end(opt.input || '');
  });
}
const same = (a, b) => String(a || '').toLowerCase() === String(b).toLowerCase();
const from = (r, d) => !!r.j && same(r.j.node, path.join(d, 'node.exe'));
// with no node on the PATH the wrapper runs Claude itself, here a copy of node: -p prints where it is
const FALL = '-p process.execPath', fell = (r) => same(r.out, path.join(profile, '.local', 'bin', 'claude.exe'));

(async () => {
  const jobs = [];
  const t = (name, promise, ok) => jobs.push(promise.then((r) => [name, ok(r), r]));
  // where node comes from
  t('node.exe in the working folder is not taken: the one on the PATH runs', run(SYS + ';' + plain, 'a', { cwd: work }), (r) => from(r, plain));
  for (const ext of ['cmd', 'bat', 'com']) t(`node.${ext} in the working folder is not taken`, run(SYS + ';' + plain, 'a', { cwd: planted[ext] }), (r) => from(r, plain) && !/PLANTED/.test(r.out));
  t('with no node on the PATH, one in the working folder is still not taken: Claude itself starts', run(SYS, FALL, { cwd: work }), fell);
  for (const ext of ['cmd', 'bat', 'com']) t(`the same with node.${ext} (and a where.cmd) there`, run(SYS, FALL, { cwd: planted[ext] }), fell);
  for (const [what, p] of [['.', '.'], ['.\\', '.\\'], ['"."', '"."'], ['an empty entry', ';;'], ['a relative entry', 'bin'], ['a relative entry in quotes', '".\\bin"'], ['..\\work', '..\\work'], ['a drive without a folder', root.slice(0, 2)]]) {
    t(`${what} in the PATH does not mean the working folder`, run(p + ';' + SYS, FALL, { cwd: work }), fell);
    t(`${what} in the PATH before a real one: the real one runs`, run(p + ';' + SYS + ';' + plain, 'a', { cwd: work }), (r) => from(r, plain));
  }
  // ordinary PATHs
  t('a PATH entry with spaces, brackets, &, ^, % and !', run(odd + ';' + SYS, 'a'), (r) => from(r, odd));
  t('the same in quotes, and nothing of the second look is left in the variables', run(q(odd) + ';' + SYS, 'a'), (r) => from(r, odd) && !r.j.left.length);
  t('a quoted entry among others', run(SYS + ';' + q(plain) + ';C:\\Nothing', 'a'), (r) => from(r, plain));
  t('a PATH with one stray quote', run('"' + SYS + ';' + plain, 'a'), (r) => from(r, plain));
  t('an entry with a trailing backslash', run(plain + '\\;' + SYS, 'a'), (r) => from(r, plain));
  t('only the Node.js that AionDX ships', run(shipped + ';' + SYS, 'a'), (r) => from(r, shipped));
  t('two on the PATH: the first one', run(shipped + ';' + plain + ';' + SYS, 'a'), (r) => from(r, shipped));
  const many = (n) => Array.from({ length: n }, (_, i) => 'C:\\Nothing here\\folder ' + i).join(';');
  t('a PATH of 30,000 characters', run(many(1150) + ';' + plain + ';' + SYS, 'a'), (r) => from(r, plain));
  t('a PATH of 30,000 characters without node: Claude itself', run(many(1150), FALL), fell);
  t('no PATH at all: Claude itself', run('', FALL, { first: 'set "PATH=" & ' }), fell);
  const shimOnly = dir('cmd node');
  fs.writeFileSync(path.join(shimOnly, 'node.cmd'), `@"${path.join(plain, 'node.exe')}" %*\r\n`);
  t('a node.cmd on the PATH (a version manager\'s) still works, with its exit code', run(shimOnly + ';' + SYS, 'exit 7'), (r) => r.code === 7);
  t('node.exe goes before a node.cmd in the same folder', (() => { const d = nodeIn(dir('both')); fs.writeFileSync(path.join(d, 'node.cmd'), '@echo SHIM\r\n'); return run(d + ';' + SYS, 'a'); })(), (r) => from(r, path.join(root, 'both')));
  // what is handed on
  t('arguments with quotes, spaces, &, !, ^ and an empty one arrive as they were', run(plain + ';' + SYS, '"a b" "" "x & y" "wow! !a!" "c^d" "say \\"hi\\"" 100% "50% off" --end'),
    (r) => !!r.j && JSON.stringify(r.j.args) === JSON.stringify(['a b', '', 'x & y', 'wow! !a!', 'c^d', 'say "hi"', '100%', '50% off', '--end']));
  const long = 'x'.repeat(7000);
  t('an argument of 7,000 characters', run(plain + ';' + SYS, long), (r) => !!r.j && r.j.args[0] === long);
  t('no arguments', run(plain + ';' + SYS), (r) => !!r.j && r.j.args.length === 0);
  t('the exit code', run(plain + ';' + SYS, 'exit 42'), (r) => r.code === 42);
  t('exit code 0', run(plain + ';' + SYS, 'exit 0'), (r) => r.code === 0);
  t('Claude\'s own exit code, when it starts itself, and an argument with brackets', run(SYS, '-e process.exit(3*(1+2))'), (r) => r.code === 9);
  const npmShim = dir('npm only'), npmBin = dir('npm only', 'node_modules', '@anthropic-ai', 'claude-code', 'bin');
  fs.copyFileSync(path.join(shim, 'claude.cmd'), path.join(npmShim, 'claude.cmd')); fs.copyFileSync(process.execPath, path.join(npmBin, 'claude.exe'));
  t('the npm package\'s Claude when there is no other, with its exit code', run(SYS, '-e process.exit(5)', { shim: npmShim, env: { USERPROFILE: root } }), (r) => r.code === 5);
  t('what is typed in reaches it', run(plain + ';' + SYS, 'stdin', { input: 'line one\nline two\n' }), (r) => !!r.j && r.j.text === 'line one\nline two\n');
  t('the working folder, the PATH and the variables stay as they were', run('.;' + plain + ';;' + SYS, 'a'), (r) => !!r.j && same(r.j.cwd, clean) && r.j.path === '.;' + plain + ';;' + SYS && r.j.no === '' && !r.j.left.length);
  t('a project\'s own build.bat still runs by its bare name', run(plain + ';' + SYS, 'build'), (r) => !!r.j && r.j.build === 'the project\'s own build');
  const oddShim = dir('laun cher (1) & more'); for (const f of ['claude.cmd', 'claude-account-router.js']) fs.copyFileSync(path.join(shim, f), path.join(oddShim, f));
  t('the launcher in a folder with spaces, brackets and &', run(plain + ';' + SYS, 'a', { shim: oddShim }), (r) => from(r, plain));
  const oddWork = dir('wo rk (1) & 100% !b!');
  t('a working folder with spaces, brackets, &, % and !', run(plain + ';' + SYS, 'a', { cwd: oddWork }), (r) => from(r, plain) && same(r.j.cwd, oddWork));
  const bare = dir('no router'); fs.copyFileSync(path.join(shim, 'claude.cmd'), path.join(bare, 'claude.cmd'));
  t('no launcher beside it: Claude itself', run(plain + ';' + SYS, FALL, { shim: bare }), fell);
  const SWITCH = '-p "String(process.env.CLAUDE_CODE_DISABLE_ATTACHMENTS)"';
  for (const k of ['AIONDX_CONVERSATION_ID', 'AIONUI_CONVERSATION_ID']) t(`Claude itself in a chat (${k}): no attachments, since its version isn't known here`, run(SYS, SWITCH, { env: { [k]: 'c1' } }), (r) => r.out === '1');
  t('Claude itself outside a chat: as it is', run(SYS, SWITCH, { env: { AIONDX_CONVERSATION_ID: undefined, AIONUI_CONVERSATION_ID: undefined, CLAUDE_CODE_DISABLE_ATTACHMENTS: undefined } }), (r) => r.out === 'undefined');
  t('no Claude anywhere: it says so and ends with 1', run(SYS, FALL, { env: { USERPROFILE: root } }), (r) => r.code === 1 && /no Claude Code binary found/.test(r.err));
  for (const [name, ok, r] of await Promise.all(jobs)) check(name, ok, r);
})().catch((e) => check('no exception', false, e.stack)).finally(() => {
  try { fs.rmSync(root, { recursive: true, force: true }); } catch (e) { /* temp */ }
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
});
