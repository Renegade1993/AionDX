#!/usr/bin/env node
'use strict';
// test-planted-programs.js - AionDX's own starters take programs from full PATH folders only, never from the folder a chat works in.
// Builds the starters into %TEMP% and calls each one in a folder that holds programs of the same names, which leave a mark when they run.
//   node tools\test-planted-programs.js [--patches <another patches folder>]
// Nothing outside %TEMP% is changed, and no real Claude, Codex or Antigravity is started.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
if (process.platform !== 'win32') { console.log('Windows only'); process.exit(0); }
const at = process.argv.indexOf('--patches');
const PATCHES = at > 0 ? path.resolve(process.argv[at + 1]) : path.join(__dirname, '..', 'patches');
const WIN = process.env.SystemRoot || 'C:\\Windows', SYS = path.join(WIN, 'System32'), CSC = path.join(WIN, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-planted-'));
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + JSON.stringify(detail).slice(0, 500) + ']')); };
const dir = (...p) => { const d = path.join(T, ...p); fs.mkdirSync(d, { recursive: true }); return d; };
const write = (d, name, text) => { const p = path.join(d, name); fs.writeFileSync(p, text); return p; };
const start = (exe, args, opt) => new Promise((resolve) => {
  const c = spawn(exe, args, Object.assign({ windowsHide: true, timeout: 60000 }, opt));
  let out = '', err = '';
  c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; });
  c.on('error', (e) => resolve({ code: -1, out, err: String(e) }));
  c.on('close', (code) => resolve({ code, out: out.trim(), err: err.trim() }));
  if (c.stdin) c.stdin.end();
});
const build = async (src, out, refs) => { const r = await start(CSC, ['/nologo', '/target:exe', '/platform:x64', ...(refs || []), '/out:' + out, src]); if (r.code !== 0) throw new Error('csc: ' + r.out + r.err); return out; };
const JSONREF = ['/r:System.Web.Extensions.dll'];

(async () => {
  const bin = dir('bin'), src = dir('src');
  // a planted program leaves its name; a stand-in Claude prints the switch it was given
  const mark = write(src, 'mark.cs', `using System; using System.IO; static class P { static int Main() { File.AppendAllText(Environment.GetEnvironmentVariable("PLANTED"), System.Reflection.Assembly.GetExecutingAssembly().Location + "\\n"); Console.Write("PLANTED"); return 0; } }`);
  const claude = (v) => write(src, 'claude' + v + '.cs', `using System; ${v ? `[assembly: System.Reflection.AssemblyFileVersion("${v}")]` : ''} static class C { static int Main() { Console.Write("claude[" + Environment.GetEnvironmentVariable("CLAUDE_CODE_DISABLE_ATTACHMENTS") + "]"); return 0; } }`);
  const VERSIONS = ['2.1.298.0', '2.1.299.0', '2.2.0.0', ''];
  const shim = path.join(dir('shim'), 'claude.exe'), codex = path.join(bin, 'aiondx-codex.exe'), cli = path.join(dir('cli'), 'aiondx.exe'), planted = path.join(src, 'planted.exe');
  await Promise.all([build(path.join(PATCHES, '0005-claude-exe-shim', 'claude-shim.cs'), shim), build(path.join(PATCHES, '0025-chatgpt', 'aiondx-codex.cs'), codex, JSONREF),
    build(path.join(PATCHES, '0007-loop-tool', 'aiondx-loop.cs'), cli, JSONREF), build(mark, planted), ...VERSIONS.map((v) => build(claude(v), path.join(dir('claude-' + (v || 'none')), 'claude.exe')))]);

  // the project: every program the starters look for, in it and in its bin folder
  const work = dir('project');
  for (const d of [work, dir('project', 'bin')]) for (const n of ['node', 'npx', 'npm', 'claude', 'codex', 'agy', 'schtasks', 'reg', 'tool']) fs.copyFileSync(planted, path.join(d, n + '.exe'));
  write(work, 'package.json', '{}');
  const node = dir('node'); fs.copyFileSync(process.execPath, path.join(node, 'node.exe'));
  let n = 0;
  const call = async (exe, args, PATH, more, cwd) => {
    const seen = path.join(T, 'planted-' + (++n) + '.txt'), env = {};
    for (const k of Object.keys(process.env)) if (!/^(path|aiondx_.*|aionui_.*|claude_.*|codex_home|nodefaultcurrentdirectoryinexepath|node_options|appdata|localappdata|programfiles|programw6432|userprofile)$/i.test(k)) env[k] = process.env[k];
    Object.assign(env, { Path: PATH, PLANTED: seen, USERPROFILE: dir('user'), APPDATA: dir('user', 'AppData', 'Roaming'), LOCALAPPDATA: dir('user', 'AppData', 'Local'), ProgramFiles: dir('pf'), ProgramW6432: dir('pf'), AIONDX_DATA_DIR: dir('data') }, more);
    const r = await start(exe, args, { cwd: cwd || work, env });
    r.planted = fs.existsSync(seen) ? fs.readFileSync(seen, 'utf8').trim() : '';
    return r;
  };
  const jobs = [];
  const t = (name, promise, ok) => jobs.push(promise.then((r) => [name, ok(r) && !r.planted, r]));

  const NOT_FULL = [['.', '.'], ['an empty entry', ''], ['a relative entry', 'bin'], ['a relative entry in quotes', '".\\bin"'], ['a drive without a folder', T.slice(0, 2)], ['a folder without a drive', work.slice(2)]];
  for (const [what, p] of NOT_FULL) {
    t(`claude.exe: ${what} in the PATH names no program`, call(shim, ['--version'], p + ';' + SYS), (r) => r.code === 1);
    t(`claude.exe: ${what} before a full one: the full one`, call(shim, ['--version'], p + ';' + SYS + ';' + path.join(T, 'claude-2.2.0.0')), (r) => r.out === 'claude[]');
    t(`Codex: ${what} in the PATH names no program`, call(codex, ['x'], p + ';' + SYS), (r) => r.code === 1);
  }

  // Claude itself, without the router: the switch for an older one
  const STREAM = ['--print', '--input-format', 'stream-json'], CHAT = { AIONDX_CONVERSATION_ID: 'c1' };
  for (const [v, want] of [['2.1.298.0', '1'], ['2.1.299.0', ''], ['2.2.0.0', ''], ['none', '1']]) t(`Claude ${v} in a chat without the router: ${want ? 'no attachments' : 'as it is'}`, call(shim, STREAM, SYS + ';' + path.join(T, 'claude-' + v), CHAT), (r) => r.out === `claude[${want}]`);
  t('an older Claude outside a chat: as it is', call(shim, STREAM, SYS + ';' + path.join(T, 'claude-2.1.298.0')), (r) => r.out === 'claude[]');

  // Codex from npm without its native program: codex.cmd, which calls "node"
  const npmc = dir('npm-codex'); write(npmc, 'x.js', 'console.log("codex " + process.execPath)'); write(npmc, 'codex.cmd', '@node "%~dp0x.js" %*\r\n');
  t('Codex through codex.cmd: Node.js from the PATH', call(codex, ['x'], npmc + ';' + node + ';' + SYS), (r) => r.out.toLowerCase() === 'codex ' + path.join(node, 'node.exe').toLowerCase());

  for (const [what, p] of NOT_FULL) t(`Codex through codex.cmd, ${what} first in the PATH: Node.js from the full folder`, call(codex, ['x'], p + ';' + npmc + ';' + node + ';' + SYS), (r) => r.out.toLowerCase() === 'codex ' + path.join(node, 'node.exe').toLowerCase());

  // aiondx mcp: servers started through npx, and others. None of them answers: where they started is what counts.
  const npx = dir('npx'); write(npx, 'npx.cmd', '@node "%~dp0where.js" %*\r\n'); write(npx, 'where.js', 'require("fs").writeFileSync(process.env.WHERE, process.cwd())');
  const mcp = async (def, PATH, from) => {
    const id = ++n, file = write(dir('mcp-' + id), 'servers.json', JSON.stringify({ mcpServers: { x: def } })), where = path.join(T, 'where-' + id + '.txt');
    const r = await call(cli, ['mcp', 'tools', 'x'], PATH, { AIONDX_MCP_FILE: file, WHERE: where, NPXDIR: npx, TOOLS: tools, AIONDX_LOOP_LOG_DIR: dir('mcp-' + id), AIONDX_LOOP_NO_ANCESTORS: '1' }, from);
    r.where = fs.existsSync(where) ? fs.readFileSync(where, 'utf8').toLowerCase() : '';
    return r;
  };
  const tools = dir('tools'), full = npx + ';' + node + ';' + SYS, quiet = path.join(T, 'data', 'aiondx-mcp-start').toLowerCase();
  t('aiondx mcp: npx without a cwd starts in a folder of our own', mcp({ command: 'npx', args: ['-y', 'thing'] }, full), (r) => r.where === quiet);
  t('aiondx mcp: npx with a cwd starts there, with Node.js from the PATH', mcp({ command: 'npx', args: ['-y', 'thing'], cwd: work }, full), (r) => r.where === work.toLowerCase());
  t('aiondx mcp: a script of the user\'s for node still starts in the project', mcp({ command: 'node', args: [path.join(npx, 'where.js')] }, full), (r) => r.where === work.toLowerCase());
  fs.copyFileSync(process.execPath, path.join(tools, 'tool.exe')); write(tools, 'claude.cmd', `@node "${path.join(npx, 'where.js')}"\r\n`);
  t('aiondx mcp: another program comes from the PATH and starts in the project', mcp({ command: 'tool', args: [path.join(npx, 'where.js')] }, tools + ';' + SYS), (r) => r.where === work.toLowerCase());
  t('aiondx mcp: so does the Node.js that an installed .cmd calls', mcp({ command: 'claude' }, tools + ';' + node + ';' + SYS), (r) => r.where === work.toLowerCase());
  for (const [what, p] of NOT_FULL) t(`aiondx mcp: ${what} in the PATH names no program`, mcp({ command: 'tool' }, p + ';' + SYS), (r) => /Cannot find tool/.test(r.out + r.err));

  const here = work.toLowerCase(), cmdExe = path.join(SYS, 'cmd.exe'), byPath = path.join(npx, 'npx.cmd');
  const spaced = dir('a folder with spaces'); fs.copyFileSync(byPath, path.join(spaced, 'npx.cmd')); for (const d of [spaced, npx]) for (const f of ['where.js', 'npx-cli.js']) fs.copyFileSync(path.join(npx, 'where.js'), path.join(d, 'w.tmp')), fs.renameSync(path.join(d, 'w.tmp'), path.join(d, f));
  for (const [what, command, args] of [['cmd /c npx', 'cmd', ['/c', 'npx', '-y', 'thing']], ['cmd.exe by its path, /d /s /c npx.cmd', cmdExe, ['/d', '/s', '/c', 'npx.cmd', '-y', 'thing']], ['cmd /C with the line as one argument', 'cmd.exe', ['/C', 'npx -y thing']],
    ['cmd with one argument for all', 'cmd', ['/c npx -y thing']], ['cmd /c set ... && npx', 'cmd', ['/c', 'set', 'A=1&&', 'npx', '-y', 'thing']], ['cmd /c call npx', 'cmd', ['/c', 'call', 'npx', 'thing']], ['cmd /c npx.cmd by its path', 'cmd', ['/c', byPath, 'thing']], ['npx.cmd', 'npx.cmd', ['thing']], ['npx.cmd by its path', byPath, ['thing']],
    ['cmd /c chcp with its output away && npx', 'cmd', ['/c', 'chcp 65001 >nul 2>&1 && npx -y thing']], ['cmd /c npx by a path with a space', 'cmd', ['/c', path.join(spaced, 'npx'), '-y', 'thing']], ['cmd /c %NPXDIR%\\npx', 'cmd', ['/c', '%NPXDIR%\\npx', 'thing']], ['node npx-cli.js', 'node', [path.join(npx, 'npx-cli.js'), 'thing']]]) {
    t(`aiondx mcp: ${what} without a cwd: our own folder`, mcp({ command, args }, full), (r) => r.where === quiet);
    t(`aiondx mcp: ${what} with a cwd: there`, mcp({ command, args, cwd: work }, full), (r) => r.where === here);
  }
  for (const [what, p] of NOT_FULL) {
    t(`aiondx mcp: npx, ${what} first in the PATH`, mcp({ command: 'npx' }, p + ';' + full), (r) => r.where === quiet);
    t(`aiondx mcp: cmd /c npx, ${what} first in the PATH`, mcp({ command: 'cmd', args: ['/c', 'npx'] }, p + ';' + full), (r) => r.where === quiet);
    t(`aiondx mcp: an installed .cmd, ${what} first in the PATH`, mcp({ command: 'claude' }, p + ';' + tools + ';' + node + ';' + SYS), (r) => r.where === here);
  }
  t('aiondx mcp: an installed .cmd by its path: Node.js from the PATH', mcp({ command: path.join(tools, 'claude.cmd') }, full), (r) => r.where === here);
  t('aiondx mcp: cmd /c with an installed program', mcp({ command: 'cmd', args: ['/c', 'claude'] }, tools + ';' + full), (r) => r.where === here);
  t('aiondx mcp: cmd /c node with a script', mcp({ command: 'cmd', args: ['/c', 'node', path.join(npx, 'where.js')] }, full), (r) => r.where === here);
  t('aiondx mcp: cmd /c %TOOLS%\\claude.cmd', mcp({ command: 'cmd', args: ['/c', '%TOOLS%\\claude.cmd'] }, full), (r) => r.where === here);
  for (const line of ['/x /c npx thing', '/c ^npx thing', '/c npx;-y thing', '/c npx,-y thing', '/c npx=-y thing', '/c npx/y thing', '/c echo x&npx thing', '/c cd . && npx thing', '/c ver >nul & call npx.cmd thing'])
    t(`aiondx mcp: cmd ${line}`, mcp({ command: 'cmd', args: [line] }, full), (r) => !!r.where);
  // a chat in a folder that holds the installed programs too, as the home folder does
  const home = dir('home'), inst = dir('home', 'npm'); fs.copyFileSync(planted, path.join(home, 'node.exe')); fs.copyFileSync(path.join(tools, 'claude.cmd'), path.join(inst, 'claude.cmd'));
  t('aiondx mcp: an installed .cmd by its path, below the current folder', mcp({ command: path.join(inst, 'claude.cmd'), cwd: home }, inst + ';' + full), (r) => r.where === home.toLowerCase());
  t('aiondx mcp: a server that stops in our own folder: the message names the cwd', mcp({ command: 'npx' }, full), (r) => /set its \\?"cwd/.test(r.out + r.err));
  t('aiondx mcp: one that stops elsewhere: it does not', mcp({ command: 'npx', cwd: work }, full), (r) => !!r.where && !/set its/.test(r.out + r.err));
  // the user's own scripts in the folder, which call each other by name
  const own = dir('own project', 'sub'); write(path.dirname(own), 'build.bat', `@"${path.join(node, 'node.exe')}" "${path.join(npx, 'where.js')}"\r\n`); write(path.dirname(own), 'server.cmd', '@call build.bat\r\n');
  write(own, 'build.bat', `@"${path.join(node, 'node.exe')}" "${path.join(npx, 'where.js')}"\r\n`); write(own, 'server.cmd', '@cd /d "%~dp0"\r\n@call build.bat\r\n');
  const mine = path.dirname(own); fs.copyFileSync(path.join(mine, 'build.bat'), path.join(dir('own project', 'bin'), 'npx.cmd'));
  for (const [what, def, at] of [['cmd /c build.bat', { command: 'cmd', args: ['/c', 'build.bat'] }, mine], ['a script by its path that calls build.bat', { command: path.join(mine, 'server.cmd') }, mine], ['the same as .\\server.cmd', { command: '.\\server.cmd' }, mine],
    ['one in a folder below', { command: 'sub\\server.cmd' }, own], ['cmd /c with that script\'s path', { command: 'cmd', args: ['/c', '.\\server.cmd'] }, mine], ['build.bat before npm in the same line', { command: 'cmd', args: ['/c', 'build.bat && npm --version'] }, mine], ['build.bat with npm as a word for it', { command: 'cmd', args: ['/c', 'build.bat npm'] }, mine], ['its own npx.cmd by a relative path', { command: 'cmd', args: ['/c', '.\\bin\\npx.cmd'], cwd: undefined }, mine]]) t(`aiondx mcp: the project's own scripts: ${what}`, mcp(Object.assign({ cwd: mine }, def), full, mine), (r) => r.where === at.toLowerCase());

  // npx or npm later in the line: after cmd's own commands, also where the project has scripts of their names
  const trap = dir('trap'), named = dir('trap with scripts'); for (const d of [trap, named]) for (const n of ['npx', 'npm', 'node']) fs.copyFileSync(planted, path.join(d, n + '.exe'));
  for (const n of ['cd', 'echo', 'ver']) write(named, n + '.cmd', '@rem\r\n');
  for (const line of ['cd . && npx thing', 'echo x&npx thing', 'ver >nul & npx thing']) for (const d of [trap, named]) t(`aiondx mcp: cmd /c ${line}${d === named ? ', with a script of that name in the project' : ''}`, mcp({ command: 'cmd', args: ['/c', line], cwd: d }, full), (r) => !!r.where);
  // and after the project's own scripts, by name and by a relative path
  for (const [line, at] of [['server.cmd && npm --version', mine], ['.\\server.cmd && npm --version', mine], ['sub\\server.cmd && npm --version', own], ['cd sub && npx thing', own], ['cd sub && .\\build.bat && npm --version', own]])
    t(`aiondx mcp: the project's own scripts: cmd /c ${line}`, mcp({ command: 'cmd', args: ['/c', line], cwd: mine }, full, mine), (r) => r.where === at.toLowerCase());
  t('aiondx mcp: a known limit: cmd /c cd sub && build.bat && npm doesn\'t find build.bat without .\\', mcp({ command: 'cmd', args: ['/c', 'cd sub && build.bat && npm --version'], cwd: mine }, full, mine), (r) => !r.where && /build\.bat/.test(r.out + r.err));

  // Claude's launcher, the model lists and the accounts: the scripts' own searches, run in the project
  for (const d of [work, path.join(work, 'bin')]) for (const p of [['@anthropic-ai', 'claude-code', 'bin', 'claude.exe'], ['@openai', 'codex', 'node_modules', '@openai', 'codex-win32-x64', 'vendor', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe'], ['@anthropic-ai', 'claude-code', 'package.json']]) {
    const f = path.join(d, 'node_modules', ...p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.copyFileSync(planted, f);
  }
  for (const d of [work, path.join(work, 'bin')]) write(d, 'codex.cmd', '');
  const JS = (...p) => path.join(PATCHES, ...p), probe = write(src, 'probe.js', `const r = require(${JSON.stringify(JS('0002-claude-model-currency', 'aiondx-model-refresh.js'))}), c = require(${JSON.stringify(JS('0009-identity', 'aiondx-codex-accounts.js'))}).create({});
    console.log(JSON.stringify([r.claudeCandidates(), r.npmPrefixes(), [r.findCodex(), c.findCodex()].filter(Boolean)]));`);
  for (const [what, p] of NOT_FULL) {
    t(`Claude's launcher: ${what} in the PATH names no program`, call(process.execPath, [JS('0002-claude-model-currency', 'claude-account-router.js'), '--version'], p + ';' + SYS), (r) => !/PLANTED/.test(r.out));
    t(`the model lists and ChatGPT accounts: ${what} in the PATH names no program`, call(process.execPath, [probe], p + ';' + SYS), (r) => r.out === '[[],[],[]]');
  }
  t('the model lists find Claude in a full folder, also in quotes', call(process.execPath, [probe], '.;"' + path.join(T, 'claude-2.2.0.0') + '";' + SYS), (r) => r.out === JSON.stringify([[path.join(T, 'claude-2.2.0.0', 'claude.exe')], [], []]));

  // aiondx setup scan. Without --home, which leaves Windows' own programs out; the user folder is the test's, and the two programs only read.
  const survey = path.join(PATCHES, '0004-setup-butler', 'skill', 'aiondx-setup', 'scripts', 'survey.js');
  t('the setup scan takes Windows\' own programs', call(process.execPath, [survey, '--json', '--out', path.join(T, 'survey.json')], node + ';' + SYS), (r) => r.code === 0);

  for (const [name, ok, r] of await Promise.all(jobs)) check(name, ok, r);
  let kept = ''; try { kept = fs.readFileSync(path.join(quiet, 'package.json'), 'utf8'); } catch (e) { /* not there */ }
  check('our own folder for npx is a project folder of its own for npm', kept === '{}' && fs.readdirSync(quiet).length === 1, kept);
  // Antigravity's starter would start the real one where that is installed: its search is only read here
  const agy = fs.readFileSync(path.join(PATCHES, '0008-agy-signin', 'agy-shim.cs'), 'utf8').split(/\r?\n/), loop = agy.findIndex((l) => /"PATH"\).*Split\(';'\)/.test(l));
  check('Antigravity: only full PATH folders (read, not run)', loop > 0 && /if \(!InFull\(d\)\) continue;/.test(agy.slice(loop, loop + 4).join('\n')));
  // these two would need Claude's own answers or the app: read, not run
  const FULL = '/^(?:[a-z]:[\\\\/]|\\\\\\\\)/i.test(d)';
  for (const [f, n] of [['0002-claude-model-currency/claude-model-catalog.js', 1], ['0009-identity/aiondx-accounts.js', 1]]) check(f + ': only full PATH folders (read, not run)', fs.readFileSync(path.join(PATCHES, f), 'utf8').split(FULL).length - 1 === n);
  check('0009-identity/apply.js: only full PATH folders (read, not run)', fs.readFileSync(path.join(PATCHES, '0009-identity', 'apply.js'), 'utf8').split('.filter((d) => path__namespace.parse(d).root.length > 2)').length - 1 === 3);
  try { fs.rmSync(T, { recursive: true, force: true }); } catch (e) { /* left in %TEMP% */ }
  console.log('\n' + pass + '/' + (pass + fail) + ' passed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('FAIL  crashed: ' + (e && e.stack || e)); process.exit(1); });
