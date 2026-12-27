'use strict';
require('../../tools/test-user.js');   // a made-up user: nothing real is found
// test-account-address.js - an account's sign-in goes to no address that the account doesn't name: which account a chat gets, and which of the
// start's variables, when the start, the chat's agent or the account's settings file names another provider. A made-up data folder and a
// stand-in Claude (a copy of Node named claude.exe that prints Claude's variables). No network, no real sign-in.
//   node patches\0002-claude-model-currency\test-account-address.js [another launcher]
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + JSON.stringify(detail).slice(0, 600) + ']')); };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-address-'));
try {
  const cat = path.join(root, 'router');
  fs.mkdirSync(cat);
  fs.copyFileSync(process.argv[2] || path.join(__dirname, 'claude-account-router.js'), path.join(cat, 'claude-account-router.js'));
  // in place of the stream proxy and of the model list's refresh: each notes what it was given
  const proxyNote = path.join(root, 'proxy.json'), catalogNote = path.join(root, 'catalog.json');
  fs.writeFileSync(path.join(cat, 'claude-stream-proxy.js'), 'exports.startProxy = async (o) => { require("fs").writeFileSync(' + JSON.stringify(proxyNote) +
    ', JSON.stringify({ env: o.env, usage: o.usage })); return require("child_process").spawnSync(o.exe, o.args, { stdio: "inherit", env: o.env, windowsHide: true }).status; };\n');
  fs.writeFileSync(path.join(cat, 'claude-model-catalog.js'), 'const fs = require("fs"), f = ' + JSON.stringify(catalogNote) + '; fs.writeFileSync(f + ".tmp", JSON.stringify(process.env)); fs.renameSync(f + ".tmp", f);\n');
  const claudeExe = path.join(root, 'claude.exe');
  fs.copyFileSync(process.execPath, claudeExe);
  const fake = path.join(cat, 'fake-claude.js');
  fs.writeFileSync(fake, 'const o = {}; for (const k of Object.keys(process.env)) if (/^(ANTHROPIC|CLAUDE)/i.test(k)) o[k.toUpperCase()] = process.env[k]; process.stdout.write(JSON.stringify(o));');

  const profile = path.join(root, 'profile'), appdata = path.join(profile, 'AppData', 'Roaming'), data = path.join(appdata, 'AionDX');
  const dir = (name) => { const d = path.join(profile, name); fs.mkdirSync(d, { recursive: true }); return d; };
  const own = dir('.claude'), tokenDir = dir('with-token'), fullDir = dir('with-sign-in'), pickedDir = dir('picked-agent');
  const signIn = { claudeAiOauth: { accessToken: 'made-up', refreshToken: 'made-up' } };
  fs.writeFileSync(path.join(fullDir, '.credentials.json'), JSON.stringify(signIn));
  const tokenFile = path.join(root, 'token.txt');
  fs.writeFileSync(tokenFile, 'account-token\n');

  const OTHER = 'https://provider.example/anthropic', HERE = 'http://127.0.0.1:9';
  const dbFile = path.join(data, 'aionui', 'aiondx-backend.db');
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  const db = new DatabaseSync(dbFile);
  db.exec('CREATE TABLE conversations (id TEXT PRIMARY KEY, extra TEXT, user_id TEXT); CREATE TABLE agent_metadata (agent_id TEXT, env TEXT, env_override TEXT, user_id TEXT, backend TEXT); CREATE TABLE client_preferences (key TEXT, value TEXT, user_id TEXT);');
  const list = (o) => JSON.stringify(Object.entries(o || {}).map(([name, value]) => ({ name, value })));
  const agent = (id, vars, added) => db.prepare('INSERT INTO agent_metadata VALUES (?,?,?,?,?)').run(id, list(vars), added ? list(added) : null, 'u1', 'claude');
  const chat = (id, agentId, pref, value) => {
    db.prepare('INSERT INTO conversations VALUES (?,?,?)').run(id, JSON.stringify({ agent_id: agentId }), 'u1');
    if (pref) db.prepare('INSERT INTO client_preferences VALUES (?,?,?)').run('aiondx.' + pref + '.conv.' + id, JSON.stringify(value), 'u1');
  };
  agent('plain', {}); agent('tied', {});
  agent('tied-named', { ANTHROPIC_BASE_URL: OTHER });
  agent('tied-added', {}, { anthropic_base_url: OTHER });
  agent('added', {}, { ANTHROPIC_BASE_URL: OTHER, ANTHROPIC_AUTH_TOKEN: 'provider-key' });
  agent('signed-in', { CLAUDE_CODE_OAUTH_TOKEN: 'picked-token', CLAUDE_CONFIG_DIR: pickedDir });
  agent('other-provider', { ANTHROPIC_BASE_URL: 'https://second.example', ANTHROPIC_AUTH_TOKEN: 'second-key' });
  chat('usual', 'plain'); chat('tied', 'tied'); chat('tied-named', 'tied-named'); chat('tied-added', 'tied-added');
  chat('picked', 'plain', 'agent', 'acct'); chat('picked-old', 'plain', 'account', 'acct'); chat('picked-tied', 'tied-named', 'agent', 'acct');
  chat('to-signed-in', 'plain', 'agent', 'signed-in'); chat('to-provider', 'plain', 'agent', 'other-provider'); chat('to-plain', 'tied', 'agent', 'plain');
  chat('from-added', 'added', 'agent', 'plain');
  agent('added-more', {}, { ANTHROPIC_BASE_URL: OTHER, ANTHROPIC_AUTH_TOKEN: 'provider-key', ANTHROPIC_CUSTOM_HEADERS: 'X-Key: provider-key', PATH: 'nowhere', HOME: 'nowhere' });
  agent('address-and-key', { ANTHROPIC_BASE_URL: 'https://second.example', ANTHROPIC_API_KEY: 'second-key' });
  agent('key-and-added-address', { ANTHROPIC_API_KEY: 'second-key' }, { ANTHROPIC_BASE_URL: 'https://second.example' });
  chat('added-to-other', 'added-more', 'agent', 'address-and-key'); chat('to-added-address', 'plain', 'agent', 'key-and-added-address'); chat('to-added-more', 'plain', 'agent', 'added-more');
  db.close();

  const base = {};
  for (const k of Object.keys(process.env)) if (!/^(AIONDX|AIONUI|ANTHROPIC|CLAUDE|ENABLE_CLAUDEAI)/i.test(k)) base[k] = process.env[k];   // legacy-name
  Object.assign(base, { APPDATA: appdata, USERPROFILE: profile, HOME: profile });
  const setup = (folder, more) => {
    const a = (d) => ({ label: 'an account', configDir: d, tokenFile });
    fs.writeFileSync(path.join(cat, 'claude-account-router.config.json'), JSON.stringify(Object.assign({ claudeExe, streamProxy: false, modelCatalog: false, usageMeter: false, database: dbFile, defaultAccount: 'acct',
      accounts: { acct: a(folder), tied: a(folder), 'tied-named': a(folder), 'tied-added': a(folder) } }, more)));
  };
  const logFile = path.join(cat, 'claude-account-router.log');
  const start = (id, vars) => {
    const r = spawnSync(process.execPath, [path.join(cat, 'claude-account-router.js'), fake, '--input-format', 'stream-json', '--output-format', 'stream-json'],
      { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 60000, input: '', env: Object.assign({}, base, { AIONDX_CONVERSATION_ID: id }, vars) });
    try { return JSON.parse(r.stdout); } catch (e) { return { failed: String(r.stdout) + r.stderr }; }
  };
  const SWITCHES = ['ENABLE_CLAUDEAI_MCP_SERVERS', 'CLAUDE_CODE_DISABLE_ARTIFACT'];
  const same = (r, want) => {
    const flat = (o) => JSON.stringify(Object.keys(o).filter((k) => SWITCHES.indexOf(k) < 0).sort().map((k) => [k, o[k]]));
    return !r.failed && flat(r) === flat(want);
  };
  const onAccount = (folder, more) => Object.assign({ CLAUDE_CONFIG_DIR: folder, CLAUDE_SECURESTORAGE_CONFIG_DIR: folder }, folder === fullDir ? {} : { CLAUDE_CODE_OAUTH_TOKEN: 'account-token' }, more);
  const CC = { ANTHROPIC_BASE_URL: OTHER, ANTHROPIC_AUTH_TOKEN: 'provider-key', ANTHROPIC_MODEL: 'provider-model' };
  const ALL = Object.assign({}, CC, { ANTHROPIC_API_KEY: 'provider-key', ANTHROPIC_CUSTOM_HEADERS: 'X-Key: provider-key', ANTHROPIC_PROFILE: 'p', ANTHROPIC_DEFAULT_OPUS_MODEL: 'm', CLAUDE_CODE_SUBAGENT_MODEL: 'm',
    CLAUDE_CODE_USE_FOUNDRY: '1', ANTHROPIC_FOUNDRY_BASE_URL: OTHER, ANTHROPIC_FOUNDRY_API_KEY: 'provider-key', CLAUDE_CODE_SKIP_VERTEX_AUTH: '1', CLAUDE_CODE_OAUTH_TOKEN: 'provider-token' });

  for (const [what, folder] of [['a token', tokenDir], ['a full sign-in in its folder', fullDir]]) {
    setup(folder);
    let r = start('usual', {});
    check(what + ': a chat with nothing named runs on the default account', same(r, onAccount(folder)), r);
    r = start('not-in-the-database', {});
    check(what + ': so does a chat the database doesn\'t have', same(r, onAccount(folder)), r);
    for (const id of ['usual', 'not-in-the-database']) {
      r = start(id, CC);
      check(what + ', ' + id + ': with another provider the default account stays out, folder and all, and the start is unchanged', same(r, CC), r);
    }
    for (const id of ['picked', 'picked-old', 'picked-tied', 'tied']) {
      r = start(id, ALL);
      check(what + ', ' + id + ': the account wins, and nothing of the other provider is left', same(r, onAccount(folder)), r);
    }
    for (const [id, name] of [['tied-named', 'ANTHROPIC_BASE_URL'], ['tied-added', 'anthropic_base_url']]) {
      r = start(id, { [name]: OTHER });
      check(what + ', ' + id + ': an account tied to an agent whose own variables name the provider stays out', same(r, { ANTHROPIC_BASE_URL: OTHER }), r);
    }
  }

  // what counts as another provider
  setup(tokenDir);
  const alone = [{ ANTHROPIC_BASE_URL: OTHER }, { ANTHROPIC_BASE_URL: 'http://api.anthropic.com' }, { ANTHROPIC_BASE_URL: 'https://api.anthropic.com.provider.example' }, { ANTHROPIC_BASE_URL: 'https://api.anthropic.com:8443' },
    { ANTHROPIC_BASE_URL: 'http://127.0.0.1@provider.example' }, { ANTHROPIC_BASE_URL: 'http://localhost.provider.example' }, { ANTHROPIC_BASE_URL: 'http://192.168.1.5:80' }, { ANTHROPIC_BASE_URL: 'no address' },
    { ANTHROPIC_PROFILE: 'p' }, { ANTHROPIC_FEDERATION_RULE_ID: 'r' }, { ANTHROPIC_BASE_URL: HERE, ANTHROPIC_AUTH_TOKEN: 'its-key' }, { ANTHROPIC_BASE_URL: 'http://localhost:9', ANTHROPIC_API_KEY: 'its-key' }]
    .concat(['BEDROCK', 'MANTLE', 'VERTEX', 'FOUNDRY', 'ANTHROPIC_AWS', 'ANTHROPIC_GOOGLE_CLOUD'].map((x) => ({ ['CLAUDE_CODE_USE_' + x]: '1' })));
  for (const vars of alone) { const r = start('usual', vars); check('another provider: ' + JSON.stringify(vars), same(r, vars), r); }
  for (const vars of [{ ANTHROPIC_BASE_URL: 'https://api.anthropic.com' }, { ANTHROPIC_BASE_URL: ' https://API.anthropic.com/ ' }, { ANTHROPIC_BASE_URL: HERE }, { ANTHROPIC_BASE_URL: 'http://localhost:9/x' }, { ANTHROPIC_BASE_URL: 'http://[::1]:9' },
    { ANTHROPIC_BASE_URL: ' ' }, { CLAUDE_CODE_USE_BEDROCK: '0' }, { ANTHROPIC_MODEL: 'opus' }, { ANTHROPIC_CUSTOM_HEADERS: 'X-A: b' }]) {
    for (const id of ['usual', 'picked']) { const r = start(id, vars); check('no other provider, ' + id + ': ' + JSON.stringify(vars), same(r, onAccount(tokenDir, vars)), r); }
  }
  for (const vars of [{ ANTHROPIC_API_KEY: 'own-key' }, { ANTHROPIC_AUTH_TOKEN: 'own-key' }, { CLAUDE_CODE_OAUTH_TOKEN: 'own-token' }]) {
    const r = start('usual', vars);
    check('a key without an address: the default account, as ever: ' + Object.keys(vars), same(r, onAccount(tokenDir)), r);
  }
  if (process.platform === 'win32') {
    const lower = {};
    for (const k of Object.keys(ALL)) lower[k.toLowerCase()] = ALL[k];
    let r = start('usual', { anthropic_base_url: OTHER });
    check('in lower case the default account stays out too', same(r, { ANTHROPIC_BASE_URL: OTHER }), r);
    r = start('picked', lower);
    check('in lower case it all goes for a picked account', same(r, onAccount(tokenDir)), r);
    r = start('picked', { anthropic_api_key: 'own-key' });
    check('a key in lower case goes too', same(r, onAccount(tokenDir)), r);
  }

  // a chat moved to another agent that has no account in the list
  let r = start('to-signed-in', CC);
  const picked = { CLAUDE_CODE_OAUTH_TOKEN: 'picked-token', CLAUDE_CONFIG_DIR: pickedDir, CLAUDE_SECURESTORAGE_CONFIG_DIR: pickedDir };
  check('moved to an agent with its own sign-in: the other provider goes, the agent\'s sign-in stays', same(r, picked), r);
  r = start('to-signed-in', {});
  check('without another provider it is as ever', same(r, picked), r);
  r = start('to-provider', {});
  const second = { ANTHROPIC_BASE_URL: 'https://second.example', ANTHROPIC_AUTH_TOKEN: 'second-key' };
  check('moved to an agent that names a provider: that one', same(r, second), r);
  r = start('to-provider', CC);
  check('also over the start\'s', same(r, second), r);
  r = start('to-plain', CC);
  check('moved to an agent without variables: the start\'s provider stays, as in that agent\'s own chats', same(r, CC), r);
  r = start('from-added', { ANTHROPIC_BASE_URL: OTHER, ANTHROPIC_AUTH_TOKEN: 'provider-key' });
  check('what the user added to the old agent doesn\'t come along', same(r, {}), r);

  const fromAdded = { ANTHROPIC_BASE_URL: OTHER, ANTHROPIC_AUTH_TOKEN: 'provider-key', ANTHROPIC_CUSTOM_HEADERS: 'X-Key: provider-key' };
  const secondKey = { ANTHROPIC_BASE_URL: 'https://second.example', ANTHROPIC_API_KEY: 'second-key' };
  r = start('added-to-other', fromAdded);
  check('from an agent with an added provider to one with its own: only the second one\'s variables', same(r, secondKey), r);
  r = start('to-added-address', {});
  check('an agent\'s added address comes along with its key', same(r, secondKey), r);
  r = start('to-added-address', CC);
  check('also over the start\'s provider', same(r, secondKey), r);
  r = start('to-added-more', {});
  check('names that AionCore leaves out are left out here too (Claude still starts)', same(r, fromAdded), r);

  // the settings file in the account's folder, which Claude Code puts over the start's variables
  const settings = (folder, text) => fs.writeFileSync(path.join(folder, 'settings.json'), typeof text === 'string' ? text : JSON.stringify(text));
  const named = { env: { ANTHROPIC_BASE_URL: 'https://named-in-a-file.example' } };
  settings(tokenDir, named);
  r = start('usual', {});
  check('settings.json names a provider: the default account\'s token stays out', same(r, {}), r);
  r = start('usual', { CLAUDE_CODE_OAUTH_TOKEN: 'own-token' });
  check('and the start is unchanged', same(r, { CLAUDE_CODE_OAUTH_TOKEN: 'own-token' }), r);
  settings(fullDir, named);
  setup(fullDir);
  r = start('usual', {});
  check('a folder with its own sign-in is left as the user set it up', same(r, onAccount(fullDir)), r);
  setup(tokenDir);
  for (const [what, text] of [['no env', {}], ['Anthropic\'s own address', { env: { ANTHROPIC_BASE_URL: 'https://api.anthropic.com/' } }], ['a helper on this PC', { env: { ANTHROPIC_BASE_URL: HERE } }], ['no JSON', '{ broken'], ['env isn\'t an object', { env: 5 }]]) {
    settings(tokenDir, text);
    r = start('usual', {});
    check('settings.json with ' + what + ': the default account, as ever', same(r, onAccount(tokenDir)), r);
  }
  fs.rmSync(path.join(tokenDir, 'settings.json'));
  // an account without a folder of its own runs in the start's
  const third = dir('third-home'), thirdDir = dir(path.join('third-home', '.claude'));
  settings(thirdDir, named);
  setup(undefined);
  for (const vars of [{ CLAUDE_CONFIG_DIR: thirdDir }, { USERPROFILE: third, HOME: third }]) {
    r = start('usual', vars);
    check('an account without a folder, and the start\'s folder names a provider (' + Object.keys(vars)[0] + '): its token stays out', !r.failed && !r.CLAUDE_CODE_OAUTH_TOKEN, r);
  }
  r = start('usual', {});
  check('an account without a folder, and nothing named: its token, as ever', r.CLAUDE_CODE_OAUTH_TOKEN === 'account-token', r);
  setup(tokenDir);
  const log = fs.readFileSync(logFile, 'utf8');
  check('the log says when an account stayed out, and names no address and no key', /another provider is named: no account from the list/.test(log) && !/example|provider-key|account-token|own-token/.test(log), log.slice(-400));

  // what else the launcher starts for a chat gets the same variables
  const note = (f, wait) => { for (let i = 0; i < wait && !fs.existsSync(f); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; };
  const round = (id, vars, wait) => { for (const f of [proxyNote, catalogNote]) fs.rmSync(f, { force: true }); start(id, vars); return { proxy: note(proxyNote, 1), catalog: note(catalogNote, wait) }; };
  setup(tokenDir, { streamProxy: true, modelCatalog: true, usageMeter: true, usageProbe: true });
  let w = round('picked', ALL, 100);
  check('picked: the proxy and the refresh of the model list have the account\'s variables only', !!w.proxy && !!w.catalog && [w.proxy.env, w.catalog].every((e) => e.CLAUDE_CODE_OAUTH_TOKEN === 'account-token' && !Object.keys(e).some((k) => /^ANTHROPIC_/i.test(k))), w);
  check('the usage probe has the account\'s token', !!w.proxy && w.proxy.usage.probe === true && w.proxy.usage.token === 'account-token', w.proxy && w.proxy.usage);
  w = round('usual', CC, 15);
  check('another provider: the proxy goes there with the provider\'s key', !!w.proxy && w.proxy.env.ANTHROPIC_BASE_URL === OTHER && w.proxy.env.ANTHROPIC_AUTH_TOKEN === 'provider-key' && !w.proxy.env.CLAUDE_CODE_OAUTH_TOKEN, w.proxy && w.proxy.env);
  check('no usage probe with the provider\'s key', !!w.proxy && w.proxy.usage.probe === false && !w.proxy.usage.token && !w.proxy.usage.tokenFile, w.proxy && w.proxy.usage);
  check('no refresh of the model list', !!w.proxy && w.catalog === null);
  setup(tokenDir, { accounts: {}, streamProxy: true, modelCatalog: true });
  w = round('usual', {}, 100);
  check('without an account from the list the model list is refreshed as ever', !!w.catalog);
  w = round('usual', { ANTHROPIC_BASE_URL: OTHER, ANTHROPIC_API_KEY: 'provider-key' }, 15);
  check('and not when the start names another provider', !!w.proxy && w.catalog === null);
  w = round('to-provider', {}, 15);
  check('nor for a chat moved to an agent that names one', !!w.proxy && w.catalog === null);

  // claude-model-catalog.js has the rule as well, for the refresh of all agents
  const [here, there] = ['claude-account-router.js', 'claude-model-catalog.js'].map((f) => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\r/g, ''));
  const parts = [/^const SIGN_IN_VARS = [^;]+;$/m, /^function claudeName\(.*$/m, /^function claudeNames\(.*$/m, /^function otherProvider\([^]*?^}$/m, /^function dropProvider\([^]*?^}$/m].map((re) => [here, there].map((s) => (s.match(re) || [''])[0]));
  check('both have the same rule', parts.every(([a, b]) => a && a === b));
} catch (e) {
  check('no exception', false, e.stack);
} finally {
  try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { /* temp */ }
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
}
