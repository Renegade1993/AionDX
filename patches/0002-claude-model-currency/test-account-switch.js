#!/usr/bin/env node
/**
 * test-account-switch.js - the account router's per-chat choice and transcript carry-over, run
 * from a scratch copy so the installed router is never touched.
 *
 * Everything is made up in a temp folder: the user's folders, the chats database, the accounts with their config folders, and a claude.exe
 * that answers with a version. No real Claude Code, account, chat or running AionDX is used; a start that would leave the temp folder is refused.
 *
 *   node patches\0002-claude-model-currency\test-account-switch.js
 *
 * 120 s deadline.
 */
'use strict';
require('../../tools/test-user.js');   // a made-up user: nothing real is found
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const deadline = setTimeout(() => { console.log('DEADLINE'); process.exit(2); }, 120000);
const { DatabaseSync } = require('node:sqlite');
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(require('os').tmpdir(), 'aiondx-router-test-')));
const inScratch = (p) => { if (!path.resolve(p).toLowerCase().startsWith(scratch.toLowerCase() + path.sep)) throw new Error('not a stand-in: ' + p); return p; };
const profile = path.join(scratch, 'profile'), appdata = path.join(profile, 'AppData', 'Roaming'), DB = path.join(appdata, 'AionDX', 'aionui', 'aiondx-backend.db');
fs.mkdirSync(path.dirname(DB), { recursive: true });
fs.copyFileSync(path.join(__dirname, 'claude-account-router.js'), path.join(scratch, 'claude-account-router.js'));
// the stand-in Claude Code: a version for every start, and Claude's own answer to a subcommand that gets an option it doesn't know
const SYS = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32'), CLAUDE = path.join(scratch, 'stand-in', 'claude.exe');
fs.mkdirSync(path.dirname(CLAUDE));
fs.writeFileSync(path.join(scratch, 'stand-in.cs'), 'using System; static class P { static int Main(string[] a) { if (Array.IndexOf(a, "plugin") >= 0 && Array.IndexOf(a, "--add-dir") >= 0) { Console.Error.WriteLine("error: unknown option \'--add-dir\'"); return 1; } Console.WriteLine("2.1.400 (Claude Code)"); return 0; } }');
const csc = spawnSync(path.join(SYS, '..', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/target:exe', '/out:' + CLAUDE, path.join(scratch, 'stand-in.cs')], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
if (csc.status !== 0) { console.log('the stand-in was not built: ' + csc.stdout + csc.stderr); process.exit(2); }
const ACC_A = 'personal', ACC_B = 'work', accounts = {};
for (const n of [ACC_A, ACC_B]) {
  const configDir = path.join(profile, '.claude-' + n), tokenFile = path.join(scratch, n + '.tok');
  fs.mkdirSync(configDir, { recursive: true }); fs.writeFileSync(tokenFile, 'tok-' + n);
  accounts[n] = { label: n, configDir, tokenFile };
}
const cfg = { claudeExe: CLAUDE, streamProxy: false, modelCatalog: false, usageMeter: false, database: DB, defaultAccount: ACC_A, accounts };
fs.writeFileSync(path.join(scratch, 'claude-account-router.config.json'), JSON.stringify(cfg, null, 2));
const LOG = path.join(scratch, 'claude-account-router.log'), CHAT = 'switchtest1';
const AGENTS = ['one', 'two'].map((n) => ({ id: 'agent-' + n, env: [{ name: 'CLAUDE_CONFIG_DIR', value: path.join(profile, '.claude-' + n) }, { name: 'HOME', value: path.join(profile, 'home-' + n) }] }));
const withDb = (fn) => { const d = new DatabaseSync(DB); try { return fn(d); } finally { d.close(); } };
withDb((d) => {
  d.exec('CREATE TABLE conversations (id TEXT PRIMARY KEY, extra TEXT, user_id TEXT); CREATE TABLE agent_metadata (agent_id TEXT, env TEXT, env_override TEXT, user_id TEXT, backend TEXT); CREATE TABLE client_preferences (key TEXT, value TEXT, user_id TEXT); CREATE TABLE teams (id TEXT PRIMARY KEY, name TEXT)');
  d.prepare('INSERT INTO conversations VALUES (?,?,?)').run(CHAT, JSON.stringify({ backend: 'claude', agent_id: 'ownagent' }), 'u1');
  for (const x of AGENTS) d.prepare('INSERT INTO agent_metadata VALUES (?,?,?,?,?)').run(x.id, JSON.stringify(x.env), null, 'u1', 'claude');
});
/** a setting as the window saves it; null takes it out */
const put = async (body) => withDb((d) => { for (const [k, v] of Object.entries(body)) { d.prepare('DELETE FROM client_preferences WHERE key = ?').run(k); if (v !== null) d.prepare('INSERT INTO client_preferences VALUES (?,?,?)').run(k, JSON.stringify(v), 'u1'); } });
/** the environment of every start here: Windows' own variables, and the made-up user */
function envOfTest(more) {
  const env = {};
  for (const k of Object.keys(process.env)) if (!/^(path|home|aiondx_.*|aionui_.*|claude.*|anthropic_.*|codex_.*|node_options|appdata|localappdata|userprofile|homepath|homedrive|programfiles.*|programw6432)$/i.test(k)) env[k] = process.env[k];
  Object.assign(env, { Path: SYS, APPDATA: appdata, LOCALAPPDATA: path.join(profile, 'AppData', 'Local'), USERPROFILE: profile, HOME: profile }, more);
  for (const k of Object.keys(env)) if (env[k] === null) delete env[k];
  for (const k of ['APPDATA', 'LOCALAPPDATA', 'USERPROFILE']) inScratch(env[k]);
  return env;
}

let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : '   [' + detail + ']'}`); };
function router(args, env, cwd) {
  const e = envOfTest(env);
  return spawnSync(process.execPath, [path.join(scratch, 'claude-account-router.js')].concat(args),
    { cwd: cwd || scratch, env: e, encoding: 'utf8', windowsHide: true, timeout: 60000 });
}
const lastLog = () => { try { return fs.readFileSync(LOG, 'utf8').trim().split('\n').slice(-3).join(' | '); } catch { return ''; } };

(async () => {
  const cleanups = [];
  try {
    let r = router(['--version'], { AIONDX_CONVERSATION_ID: null });
    check('outside AionUi it passes straight through', r.status === 0 && /\d+\.\d+\.\d+/.test(r.stdout) && !fs.existsSync(LOG), r.stderr || r.stdout);

    r = router(['--version'], { AIONDX_CONVERSATION_ID: CHAT });
    check('a chat with no choice runs on its agent\'s account (or the default)', r.status === 0 && /conv=\w+ agent=\S+ -> /.test(lastLog()) && !/chosen=/.test(lastLog()), lastLog());
    // a Claude Code subcommand run from inside a chat (AionDX's plugin list, an agent's own `claude ...`) gets no session flags
    // (2026-11-10: 0.26.3 added --add-dir to every start, and `claude plugin list` failed with "unknown option '--add-dir'")
    r = router(['plugin', 'list', '--json'], { AIONDX_CONVERSATION_ID: CHAT });
    check('a subcommand from inside a chat gets no --add-dir and runs (claude plugin list --json)', r.status === 0 && !/unknown option/.test(String(r.stderr || '')), String(r.stderr || '').slice(0, 300));

    const key = 'aiondx.account.conv.' + CHAT;
    cleanups.push(() => put({ [key]: null }));
    await put({ [key]: { account: ACC_B, at: Date.now(), by: 'test' } });
    r = router(['--version'], { AIONDX_CONVERSATION_ID: CHAT });
    check('a chat moved to the second account launches on it', r.status === 0 && new RegExp(' chosen=' + ACC_B + ' -> ' + ACC_B, 'i').test(lastLog()), lastLog());

    await put({ [key]: 'nosuchaccount' });
    r = router(['--version'], { AIONDX_CONVERSATION_ID: CHAT });
    check('an unknown name is ignored: the agent\'s own account', r.status === 0 && !/chosen=/.test(lastLog().split(' | ').pop()), lastLog());

    await put({ [key]: { account: ACC_A, at: Date.now() } });
    // The session's newest transcript is on the second account; this launch resumes it on the first.
    const cwd = fs.mkdtempSync(path.join(scratch, 'cwd-'));
    cleanups.push(() => fs.rmSync(cwd, { recursive: true, force: true }));
    const id = crypto.randomUUID();
    const slug = fs.realpathSync(cwd).replace(/[^a-zA-Z0-9]/g, '-');
    const work = cfg.accounts[ACC_B].configDir, personal = cfg.accounts[ACC_A].configDir;
    const src = inScratch(path.join(work, 'projects', slug));
    fs.mkdirSync(path.join(src, id, 'subagents'), { recursive: true });
    fs.writeFileSync(path.join(src, id + '.jsonl'), '{"type":"user","test":true}\n');
    fs.writeFileSync(path.join(src, id, 'subagents', 'a.jsonl'), '{}\n');
    fs.mkdirSync(path.join(src, 'memory'), { recursive: true });
    fs.writeFileSync(path.join(src, 'memory', 'MEMORY.md'), '- test\n');
    cleanups.push(() => fs.rmSync(src, { recursive: true, force: true }));
    cleanups.push(() => fs.rmSync(path.join(personal, 'projects', slug), { recursive: true, force: true }));
    r = router(['--resume', id, '--version'], { AIONDX_CONVERSATION_ID: CHAT }, cwd);
    const dst = path.join(personal, 'projects', slug, id + '.jsonl');
    check('resuming on another account carries the newest transcript over', r.status === 0 && fs.existsSync(dst) &&
      fs.existsSync(path.join(personal, 'projects', slug, id, 'subagents', 'a.jsonl')) && /carried session/.test(lastLog()), lastLog());
    check("and the chat's memory folder, where it has none", fs.existsSync(path.join(personal, 'projects', slug, 'memory', 'MEMORY.md')));
    const before = fs.statSync(dst).mtimeMs;
    r = router(['--resume', id, '--version'], { AIONDX_CONVERSATION_ID: CHAT }, cwd);
    check('a copy that is already the newest is left alone', r.status === 0 && fs.statSync(dst).mtimeMs === before);
    r = router(['--resume', 'not-a-session-id', '--version'], { AIONDX_CONVERSATION_ID: CHAT }, cwd);
    check('a malformed session id copies nothing and still launches', r.status === 0);

    // ---- any agent, no accounts in the config (2026-09-26) ----
    const generic = path.join(scratch, 'generic');
    fs.mkdirSync(generic, { recursive: true });
    fs.copyFileSync(path.join(__dirname, 'claude-account-router.js'), path.join(generic, 'claude-account-router.js'));
    fs.writeFileSync(path.join(generic, 'claude-account-router.config.json'), JSON.stringify({ claudeExe: process.execPath, database: DB, usageMeter: false, streamProxy: false, modelCatalog: false }));
    const envOf = (res) => { try { return JSON.parse(res.stdout.trim().split(/\r?\n/).pop()); } catch { return null; } };
    const probe = ['-e', 'console.log(JSON.stringify({ dir: process.env.CLAUDE_CONFIG_DIR || null, home: process.env.HOME || null, extra: process.env.AIONDX_TEST_EXTRA || null }))'];
    const genericRun = (extraEnv) => spawnSync(process.execPath, [path.join(generic, 'claude-account-router.js')].concat(probe),
      { cwd: generic, env: envOfTest(Object.assign({ AIONDX_CONVERSATION_ID: CHAT }, extraEnv || {})), encoding: 'utf8', windowsHide: true, timeout: 60000 });
    await put({ [key]: null });
    const akey = 'aiondx.agent.conv.' + CHAT;
    cleanups.push(() => put({ [akey]: null }));
    const pick = AGENTS;
    const want = (e, name) => { const x = e.find((v) => v.name === name); return x ? x.value : null; };
    if (pick.length < 2) { check('two Claude agents with their own CLAUDE_CONFIG_DIR exist to test with', false, pick.length); }
    else {
      let g = genericRun({ CLAUDE_CONFIG_DIR: 'X:\\left-over', AIONDX_TEST_EXTRA: 'kept' });
      let e1 = envOf(g);
      check('with no accounts and no choice, the chat keeps the environment AionCore gave it', e1 && e1.dir === 'X:\\left-over' && e1.extra === 'kept', g.stdout + g.stderr);
      await put({ [akey]: { agent: pick[1].id, at: Date.now(), by: 'test' } });
      g = genericRun({ AIONDX_TEST_EXTRA: 'kept' });
      e1 = envOf(g);
      check("a chat moved to another Claude agent gets that agent's own environment from the database",
        e1 && e1.dir === want(pick[1].env, 'CLAUDE_CONFIG_DIR') && e1.home === want(pick[1].env, 'HOME') && e1.extra === 'kept', JSON.stringify([e1, pick[1].env]));
      await put({ [akey]: { agent: pick[0].id, at: Date.now(), by: 'test' } });
      g = genericRun();
      e1 = envOf(g);
      check('and moved to a third, that one', e1 && e1.dir === want(pick[0].env, 'CLAUDE_CONFIG_DIR'), JSON.stringify([e1, pick[0].env]));
      check('the choice is logged with the agent it chose', new RegExp('chosen=' + pick[0].id + ' -> agent ' + pick[0].id).test(fs.readFileSync(path.join(generic, 'claude-account-router.log'), 'utf8')));
      await put({ [akey]: { agent: 'nosuchagent', at: Date.now() } });
      g = genericRun({ CLAUDE_CONFIG_DIR: 'X:\\own' });
      e1 = envOf(g);
      check("an agent the database does not know leaves the chat's own environment", e1 && e1.dir === 'X:\\own', JSON.stringify(e1));
    }

    // ---- the model catalog is kept current by the router (2026-10-11): a stand-in script records how it was started ----
    {
      const cat = path.join(scratch, 'catalog');
      fs.mkdirSync(cat, { recursive: true });
      fs.copyFileSync(path.join(__dirname, 'claude-account-router.js'), path.join(cat, 'claude-account-router.js'));
      const marker = path.join(cat, 'started.json');
      fs.writeFileSync(path.join(cat, 'claude-model-catalog.js'), "require('fs').appendFileSync(" + JSON.stringify(marker) + ", JSON.stringify(process.argv.slice(2)) + '\\n');");
      const dir = path.join(cat, 'acct-config');
      fs.mkdirSync(dir, { recursive: true });
      const writeCfg = (extra) => fs.writeFileSync(path.join(cat, 'claude-account-router.config.json'), JSON.stringify(Object.assign({ claudeExe: process.execPath, database: DB, usageMeter: false, streamProxy: false }, extra || {})));
      const run = () => spawnSync(process.execPath, [path.join(cat, 'claude-account-router.js'), '-e', '0'],
        { cwd: cat, env: envOfTest({ AIONDX_CONVERSATION_ID: CHAT, CLAUDE_CONFIG_DIR: dir }), encoding: 'utf8', windowsHide: true, timeout: 60000 });
      const started = async () => { for (let i = 0; i < 40; i++) { if (fs.existsSync(marker)) { await new Promise((r) => setTimeout(r, 300)); return fs.readFileSync(marker, 'utf8').trim().split('\n').filter(Boolean).length; } await new Promise((r) => setTimeout(r, 150)); } return 0; };
      writeCfg();
      run();
      check('starting a chat starts the catalog refresh, detached, for the chat\'s config folder', (await started()) === 1 && JSON.parse(fs.readFileSync(marker, 'utf8').trim().split('\n')[0]).join(' ') === '--config-dir ' + dir + ' --exe ' + process.execPath,
        fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8') : 'not started');
      fs.writeFileSync(path.join(dir, 'aiondx-models.json'), JSON.stringify({ at: Date.now() - 3600000 }));
      run(); await new Promise((r) => setTimeout(r, 1500));
      check('a catalog saved an hour ago is not asked for again', fs.readFileSync(marker, 'utf8').trim().split('\n').length === 1);
      fs.writeFileSync(path.join(dir, 'aiondx-models.json'), JSON.stringify({ at: Date.now() - 7 * 3600000 }));
      run();
      for (let i = 0; i < 30 && fs.readFileSync(marker, 'utf8').trim().split('\n').length < 2; i++) await new Promise((r) => setTimeout(r, 150));
      check('one saved seven hours ago is', fs.readFileSync(marker, 'utf8').trim().split('\n').length === 2);
      fs.writeFileSync(path.join(dir, 'aiondx-models.json'), JSON.stringify({ at: Date.now() - 7 * 3600000, failedAt: Date.now() - 60000 }));
      run(); await new Promise((r) => setTimeout(r, 1500));
      check('after a failed try it waits half an hour', fs.readFileSync(marker, 'utf8').trim().split('\n').length === 2);
      fs.writeFileSync(path.join(dir, 'aiondx-models.json'), JSON.stringify({ at: Date.now() - 7 * 3600000 }));
      writeCfg({ modelCatalog: false });
      run(); await new Promise((r) => setTimeout(r, 1500));
      check('"modelCatalog": false in the router config switches it off', fs.readFileSync(marker, 'utf8').trim().split('\n').length === 2);
      writeCfg();
      fs.unlinkSync(path.join(cat, 'claude-model-catalog.js'));
      const before = fs.readFileSync(marker, 'utf8');
      const rr = run();
      check('with the script missing the chat still launches', rr.status === 0 && fs.readFileSync(marker, 'utf8') === before, rr.stderr);
      // 2026-10-12: the account's token goes only in CLAUDE_CODE_OAUTH_TOKEN (Claude Code keeps it out of the commands it runs);
      // ANTHROPIC_AUTH_TOKEN, which it passes through, is not set, and an inherited one is removed.
      const tokFile = path.join(cat, 'tok.txt');
      fs.writeFileSync(tokFile, 'tok-test-123');
      fs.writeFileSync(path.join(cat, 'claude-account-router.config.json'), JSON.stringify({ claudeExe: process.execPath, database: DB, usageMeter: false, streamProxy: false, modelCatalog: false, defaultAccount: 'only',
        accounts: { only: { label: 'only', configDir: dir, tokenFile: tokFile } } }));
      await put({ [akey]: null });
      await put({ ['aiondx.account.conv.' + CHAT]: { account: 'only', at: Date.now(), by: 'test' } });
      cleanups.push(() => put({ ['aiondx.account.conv.' + CHAT]: null }));
      const tr = spawnSync(process.execPath, [path.join(cat, 'claude-account-router.js'), '-e', 'console.log(JSON.stringify({ o: process.env.CLAUDE_CODE_OAUTH_TOKEN || null, a: process.env.ANTHROPIC_AUTH_TOKEN || null }))'],
        { cwd: cat, env: envOfTest({ AIONDX_CONVERSATION_ID: CHAT, ANTHROPIC_AUTH_TOKEN: 'inherited' }), encoding: 'utf8', windowsHide: true, timeout: 60000 });
      const te = envOf(tr);
      check("the account's token goes in CLAUDE_CODE_OAUTH_TOKEN only; ANTHROPIC_AUTH_TOKEN (visible to tools) is not set", te && te.o === 'tok-test-123' && te.a === null, tr.stdout + tr.stderr);
      // R-106 (2026-11-12): one sign-in per account. A folder holding a full Claude Code sign-in (access token and renewal key) runs the chat
      // on it: no token variable at all, so Claude Docs, claude.ai skills and connectors load. "signIn": "token" keeps the token.
      const credFile = path.join(dir, '.credentials.json');
      const hadCred = fs.existsSync(credFile) ? fs.readFileSync(credFile) : null;
      fs.writeFileSync(credFile, JSON.stringify({ claudeAiOauth: { accessToken: 'acc-test', refreshToken: 'ref-test', expiresAt: Date.now() + 3600000, scopes: ['user:inference', 'user:profile'], subscriptionType: 'max' } }));
      cleanups.push(() => { if (hadCred) fs.writeFileSync(credFile, hadCred); else fs.rmSync(credFile, { force: true }); });
      const envRun = () => envOf(spawnSync(process.execPath, [path.join(cat, 'claude-account-router.js'), '-e', 'console.log(JSON.stringify({ o: process.env.CLAUDE_CODE_OAUTH_TOKEN || null, a: process.env.ANTHROPIC_AUTH_TOKEN || null, c: process.env.CLAUDE_CONFIG_DIR || null }))'],
        { cwd: cat, env: envOfTest({ AIONDX_CONVERSATION_ID: CHAT, ANTHROPIC_AUTH_TOKEN: 'inherited', CLAUDE_CODE_OAUTH_TOKEN: 'inherited2' }), encoding: 'utf8', windowsHide: true, timeout: 60000 }));
      const fe = envRun();
      check('an account folder with a full sign-in runs the chat on it: no token in either variable, inherited ones removed, its folder set',
        fe && fe.o === null && fe.a === null && fe.c === dir, JSON.stringify(fe));
      fs.writeFileSync(path.join(cat, 'claude-account-router.config.json'), JSON.stringify({ claudeExe: process.execPath, database: DB, usageMeter: false, streamProxy: false, modelCatalog: false, defaultAccount: 'only',
        accounts: { only: { label: 'only', configDir: dir, tokenFile: tokFile, signIn: 'token' } } }));
      const ke = envRun();
      check('"signIn": "token" keeps the account on its token', ke && ke.o === 'tok-test-123' && ke.a === null, JSON.stringify(ke));
      fs.writeFileSync(credFile, JSON.stringify({ claudeAiOauth: { accessToken: 'acc-test', refreshToken: '', expiresAt: 0 } }));
      fs.writeFileSync(path.join(cat, 'claude-account-router.config.json'), JSON.stringify({ claudeExe: process.execPath, database: DB, usageMeter: false, streamProxy: false, modelCatalog: false, defaultAccount: 'only',
        accounts: { only: { label: 'only', configDir: dir, tokenFile: tokFile } } }));
      const oe = envRun();
      check('a sign-in with no renewal key (the old kind) is not used: the token is', oe && oe.o === 'tok-test-123', JSON.stringify(oe));
      fs.writeFileSync(credFile, JSON.stringify({ claudeAiOauth: { accessToken: 'acc-test', refreshToken: 'ref-test', expiresAt: Date.now() - 1000, refreshTokenExpiresAt: Date.now() - 3600000 } }));
      const xe = envRun();
      check('a sign-in whose renewal key has expired is not used: the token is', xe && xe.o === 'tok-test-123', JSON.stringify(xe));
      fs.writeFileSync(credFile, JSON.stringify({ claudeAiOauth: { accessToken: 'acc-test', refreshToken: 'ref-test', expiresAt: Date.now() - 1000, refreshTokenExpiresAt: Date.now() + 86400000 } }));
      const ve = envRun();
      check('an access token past its hour with a renewal key still valid: the full sign-in (Claude Code renews it)', ve && ve.o === null, JSON.stringify(ve));
    }
  } catch (e) {
    check('no exception', false, e.message);
  } finally {
    for (const c of cleanups.reverse()) { try { await c(); } catch { /* keep cleaning */ } }
    try { fs.rmSync(scratch, { recursive: true, force: true }); } catch { /* temp */ }
    clearTimeout(deadline);
    console.log(`\n${pass}/${pass + fail} passed`);
    process.exit(fail ? 1 : 0);
  }
})();
