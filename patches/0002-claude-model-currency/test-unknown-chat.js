'use strict';
require('../../tools/test-user.js');   // a made-up user: nothing real is found
// test-unknown-chat.js - a chat the database does not have runs on the config's default account (December 17th, 2026: the release tests'
// own profiles start Claude chats this PC's database does not know; they ran on the default Claude folder, whose own sign-in had expired,
// and every one failed). Only when the database was read and the chat is not in it, and only for a launch with the default folder (no
// other account's home or config folder in its environment). A made-up data folder and a stand-in Claude (a hard link to node); nothing
// real is read or written.
//   node patches\0002-claude-model-currency\test-unknown-chat.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + String(detail).slice(0, 500) + ']')); };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-unknown-chat-'));
try {
  const cat = path.join(root, 'router');
  fs.mkdirSync(cat);
  for (const f of ['claude-account-router.js', 'claude-stream-proxy.js']) fs.copyFileSync(path.join(__dirname, f), path.join(cat, f));
  const claude = path.join(cat, 'claude.exe');
  try { fs.linkSync(process.execPath, claude); } catch (e) { fs.copyFileSync(process.execPath, claude); }
  const profile = path.join(root, 'profile');
  const appdata = path.join(profile, 'AppData', 'Roaming');
  const data = path.join(appdata, 'AionDX');
  fs.mkdirSync(path.join(data, 'aionui'), { recursive: true });
  const dbFile = path.join(data, 'aionui', 'aiondx-backend.db');
  const db = new DatabaseSync(dbFile);
  db.exec('CREATE TABLE conversations (id TEXT PRIMARY KEY, extra TEXT, user_id TEXT); CREATE TABLE agent_metadata (agent_id TEXT, env TEXT, user_id TEXT, backend TEXT); CREATE TABLE teams (id TEXT PRIMARY KEY, name TEXT);');
  db.prepare('INSERT INTO conversations VALUES (?,?,?)').run('solo1', JSON.stringify({ backend: 'claude', agent_id: 'ownagent' }), 'u1');
  db.close();
  const cfgDir = path.join(profile, '.claude');
  const workHome = path.join(profile, 'work-home');
  const workDir = path.join(profile, '.claude-work');
  for (const d of [cfgDir, workHome, workDir]) fs.mkdirSync(d, { recursive: true });
  const tok = path.join(root, 'personal.tok');
  const wtok = path.join(root, 'work.tok');
  fs.writeFileSync(tok, 'tok-personal');
  fs.writeFileSync(wtok, 'tok-work');
  const writeCfg = (database) => fs.writeFileSync(path.join(cat, 'claude-account-router.config.json'), JSON.stringify({ claudeExe: claude, streamProxy: false, modelCatalog: false,
    database, usageMeter: false, defaultAccount: 'personal',
    accounts: { personal: { label: 'personal', configDir: cfgDir, tokenFile: tok }, work: { label: 'work', home: workHome, configDir: workDir, tokenFile: wtok } } }));
  const fake = path.join(cat, 'fake-claude.js');
  fs.writeFileSync(fake, "process.stdout.write(JSON.stringify({ o: process.env.CLAUDE_CODE_OAUTH_TOKEN || null, c: process.env.CLAUDE_CONFIG_DIR || null, h: process.env.USERPROFILE || null }));");
  const run = (conv, extra) => {
    const env = Object.assign({}, process.env, { AIONDX_CONVERSATION_ID: conv, APPDATA: appdata, USERPROFILE: profile, HOME: profile }, extra || {});
    delete env.CLAUDE_CODE_OAUTH_TOKEN;
    delete env.ANTHROPIC_AUTH_TOKEN;
    delete env.AIONUI_CONVERSATION_ID;
    if (!(extra && extra.CLAUDE_CONFIG_DIR)) delete env.CLAUDE_CONFIG_DIR;
    const r = spawnSync(process.execPath, [path.join(cat, 'claude-account-router.js'), fake, '--input-format', 'stream-json', '--output-format', 'stream-json', '-p'],
      { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 60000, env });
    try { return JSON.parse(r.stdout); } catch (e) { return { err: (r.stdout || '') + (r.stderr || '') }; }
  };
  const same = (a, b) => !!a && !!b && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

  writeCfg(dbFile);
  let e = run('testchat1');
  check('a chat the database does not have, started with the default folder, runs on the default account (its token, its folder)',
    e.o === 'tok-personal' && same(e.c, cfgDir), JSON.stringify(e));
  e = run('testchat1', { CLAUDE_CONFIG_DIR: workDir });
  check('started with another account\'s config folder, it is left as it is (no token added)', e.o === null && same(e.c, workDir), JSON.stringify(e));
  e = run('testchat1', { USERPROFILE: workHome, HOME: workHome });
  check('started with another account\'s home, it is left as it is', e.o === null && same(e.h, workHome), JSON.stringify(e));
  e = run('solo1');
  check('a chat the database has keeps its own agent\'s choice as before (no account for its agent: the default account)', e.o === 'tok-personal', JSON.stringify(e));
  const junk = path.join(root, 'not-a-database.db');
  fs.writeFileSync(junk, 'this is not sqlite');
  writeCfg(junk);
  e = run('testchat1');
  check('when the database cannot be read, nothing is guessed: the launch keeps its own environment', e.o === null && e.c === null, JSON.stringify(e));
} catch (e) {
  check('no exception', false, e.stack);
} finally {
  try { fs.rmSync(root, { recursive: true, force: true }); } catch (e) { /* temp */ }
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
}
