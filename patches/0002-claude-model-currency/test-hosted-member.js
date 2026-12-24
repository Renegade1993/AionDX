'use strict';
// test-hosted-member.js - a Claude agent that works here for a team on another PC (AIONDX_HOSTED_MEMBER=1) gets nothing from this PC's
// projects: no added folders, pinned skills or plan hooks, --strict-mcp-config stays and claude.ai's connectors stay off, also where a
// project has Claude Docs on; AionCore's arguments reach Claude as they were, the empty one too; AionCore names no chat for
// it, so it runs on the config's default account, unless the start's own variables name a sign-in. With a chat named the account is chosen
// as ever. Without the marker (or with any other value) everything is as before. A made-up data folder and a stand-in Claude (a copy of Node
// named claude.exe that prints its arguments and a few variables). Nothing real is read or written.
//   node patches\0002-claude-model-currency\test-hosted-member.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 700) + ']')); };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-hosted-'));
try {
  const cat = path.join(root, 'router');
  fs.mkdirSync(cat);
  for (const f of ['claude-account-router.js', 'claude-stream-proxy.js', 'claude.cmd']) fs.copyFileSync(path.join(__dirname, f), path.join(cat, f));
  fs.copyFileSync(path.join(__dirname, '..', '0009-identity', 'aiondx-plan-hooks.js'), path.join(cat, 'aiondx-plan-hooks.js'));
  const claudeExe = path.join(root, 'bin', 'claude.exe');
  fs.mkdirSync(path.dirname(claudeExe));
  fs.copyFileSync(process.execPath, claudeExe);
  const data = path.join(root, 'AionDX');
  fs.mkdirSync(path.join(data, 'aionui'), { recursive: true });
  const dbFile = path.join(data, 'aionui', 'aiondx-backend.db');
  const db = new DatabaseSync(dbFile);
  db.exec('CREATE TABLE conversations (id TEXT PRIMARY KEY, extra TEXT, user_id TEXT); CREATE TABLE agent_metadata (agent_id TEXT, env TEXT, user_id TEXT, backend TEXT); CREATE TABLE teams (id TEXT PRIMARY KEY, name TEXT);');
  db.prepare('INSERT INTO conversations VALUES (?,?,?)').run('m1', JSON.stringify({ backend: 'claude', teamId: 'team1', agent_id: 'ag2' }), 'u1');
  db.prepare('INSERT INTO teams VALUES (?,?)').run('team1', 'Atlas Team');
  // a second chat, moved to an agent whose own environment switches the connectors on, and a third, moved by the older setting
  db.prepare('INSERT INTO conversations VALUES (?,?,?)').run('m2', JSON.stringify({ backend: 'claude', teamId: 'team1', agent_id: 'ag1' }), 'u1');
  db.prepare('INSERT INTO conversations VALUES (?,?,?)').run('m3', JSON.stringify({ backend: 'claude', teamId: 'team1', agent_id: 'ag2' }), 'u1');
  db.exec('CREATE TABLE client_preferences (key TEXT, value TEXT, user_id TEXT)');
  db.prepare('INSERT INTO client_preferences VALUES (?,?,?)').run('aiondx.agent.conv.m2', JSON.stringify('ag3'), 'u1');
  db.prepare('INSERT INTO client_preferences VALUES (?,?,?)').run('aiondx.account.conv.m3', JSON.stringify('ag1'), 'u1');
  db.prepare('INSERT INTO agent_metadata VALUES (?,?,?,?)').run('ag3', JSON.stringify([{ name: 'ENABLE_CLAUDEAI_MCP_SERVERS', value: 'true' }, { name: 'CLAUDE_CODE_DISABLE_ARTIFACT', value: '0' }]), 'u1', 'claude');
  db.close();
  const profile = path.join(root, 'profile'), second = path.join(root, 'second');
  const skill = (dir, name) => { fs.mkdirSync(path.join(dir, name), { recursive: true }); fs.writeFileSync(path.join(dir, name, 'SKILL.md'), '---\nname: ' + name + '\ndescription: x\n---\nBODY OF ' + name); };
  const proj = path.join(root, 'Atlas'), shared = path.join(root, 'Shared');
  skill(path.join(profile, '.claude', 'skills'), 'notes');
  skill(path.join(second, 'skills'), 'own');
  skill(path.join(proj, '.claude', 'skills'), 'build');
  skill(path.join(shared, '.claude', 'skills'), 'review');
  // the most this PC can give: a bound project with Claude Docs on, a shared skill folder, a pin for the chat and one for its team
  fs.writeFileSync(path.join(data, 'aiondx-projects.json'), JSON.stringify({ version: 1, skillRoots: [shared],
    projects: { atlas: { root: proj, domain: 'personal', accounts: ['personal'], docs: 'on' } }, bindings: { 'team:team1': 'atlas' }, accountDocs: { personal: 'on', ag2: 'on' } }));
  fs.writeFileSync(path.join(data, 'aiondx-skill-pins.json'), JSON.stringify({ 'c:m1': ['build'], 't:team1': ['review'] }));
  // the other ways to name a sign-in or a cloud provider, from Claude Code's list of variables
  const OTHER = ['ANTHROPIC_PROFILE', 'ANTHROPIC_FEDERATION_RULE_ID', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_MANTLE', 'CLAUDE_CODE_USE_VERTEX',
    'CLAUDE_CODE_USE_FOUNDRY', 'CLAUDE_CODE_USE_ANTHROPIC_AWS', 'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD'];
  const fake = path.join(cat, 'fake-claude.js');
  fs.writeFileSync(fake, "const e = process.env; process.stdout.write(JSON.stringify({ args: process.argv.slice(2), env: { conn: e.ENABLE_CLAUDEAI_MCP_SERVERS || '', art: e.CLAUDE_CODE_DISABLE_ARTIFACT || '', dir: e.CLAUDE_CONFIG_DIR || '', token: e.CLAUDE_CODE_OAUTH_TOKEN || '', plan: e.AIONDX_DATA_DIR || '', auth: e.ANTHROPIC_AUTH_TOKEN || '', key: e.ANTHROPIC_API_KEY || '', base: e.ANTHROPIC_BASE_URL || '', other: " + JSON.stringify(OTHER) + ".filter((k) => e[k]).map((k) => k + '=' + e[k]).join(), user: e.USERPROFILE || '' } }) + '\\n');");
  const tokenFile = path.join(root, 'token.txt');
  fs.writeFileSync(tokenFile, 'made-up-token\n');
  const configFile = path.join(cat, 'claude-account-router.config.json');
  const config = (more) => fs.writeFileSync(configFile, JSON.stringify(Object.assign({ claudeExe, streamProxy: false, modelCatalog: false, database: dbFile, usageMeter: false, defaultAccount: 'ag1',
    accounts: { ag1: { label: 'personal', configDir: path.join(profile, '.claude') }, ag2: { label: 'personal two', configDir: second, tokenFile } } }, more)));
  config({});
  const base = Object.assign({}, process.env, { AIONDX_CONVERSATION_ID: 'm1', CLAUDE_CODE_OAUTH_TOKEN: '', USERPROFILE: profile, HOME: profile, CLAUDE_CONFIG_DIR: path.join(profile, '.claude') });
  for (const k of ['AIONDX_HOSTED_MEMBER', 'AIONDX_DATA_DIR', 'AIONDX_TEAM_ID', 'ENABLE_CLAUDEAI_MCP_SERVERS', 'CLAUDE_CODE_DISABLE_ARTIFACT', 'ANTHROPIC_AUTH_TOKEN'].concat(OTHER)) delete base[k];
  const parsed = (r) => { try { return JSON.parse(r.stdout); } catch (e) { return { args: [], env: {}, err: String(r.stdout) + r.stderr }; } };
  // as AionCore starts one: an empty argument in the middle, a value with quotes and spaces, and settings of its own
  const SENT = ['--input-format', 'stream-json', '--output-format', 'stream-json', '--mcp-config', '{"mcpServers":{}}', '--strict-mcp-config', '--setting-sources', '', '--settings', '{"a": "b c"}',
    '--disallowedTools', 'Skill', '--append-system-prompt', 'AIONCORE TEXT', '--permission-mode', 'default'];
  const run = (marker, sent, env) => parsed(spawnSync(process.execPath, [path.join(cat, 'claude-account-router.js'), fake].concat(sent || SENT),
    { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 60000, input: '', env: Object.assign({}, base, marker === undefined ? {} : { AIONDX_HOSTED_MEMBER: marker }, env) }));
  const has = (r, f) => r.args.indexOf(f) >= 0;
  const all = (r) => JSON.stringify(r.args);
  const logFile = path.join(cat, 'claude-account-router.log');
  const PLAIN = SENT.filter((x, i) => x !== '--settings' && SENT[i - 1] !== '--settings');   // without settings of its own, so that the hooks would go in

  // the ground the rest stands on: any other chat gets all of it here
  const usual = run(undefined, PLAIN);
  check('without the marker this chat gets all of it: folders, pins, hooks, connectors, no strict flag', has(usual, '--add-dir') && /BODY OF build/.test(all(usual)) && has(usual, '--settings') && !has(usual, '--strict-mcp-config') && usual.env.conn === '' && !!usual.env.plan, usual);

  const h = run('1', PLAIN);
  check('hosted: no folders are added', h.args.length > 0 && !has(h, '--add-dir'), h);
  check('hosted: no pinned skills, the system prompt is AionCore\'s own', h.args[h.args.indexOf('--append-system-prompt') + 1] === 'AIONCORE TEXT' && !/BODY OF|pinned/i.test(all(h)), h);
  check('hosted: no plan hooks, no --settings and no variable for them', h.args.length > 0 && !has(h, '--settings') && h.env.plan === '', h);
  check('hosted: --strict-mcp-config stays, though the project has Claude Docs on', has(h, '--strict-mcp-config'), h);
  check('hosted: claude.ai\'s connectors and artifacts are off', h.env.conn === 'false' && h.env.art === '1', h.env);
  const inherited = run('1', PLAIN, { ENABLE_CLAUDEAI_MCP_SERVERS: 'true', CLAUDE_CODE_DISABLE_ARTIFACT: '0' });
  check('hosted: they are off also when the start came with them on', inherited.env.conn === 'false' && inherited.env.art === '1', inherited.env);
  // which agent or account a chat was moved to is a setting; a hosted agent stays with the one it was accepted with
  const lastOf = (chat) => fs.readFileSync(logFile, 'utf8').split('\n').filter((l) => l.indexOf('conv=' + chat + ' ') > 0 && l.indexOf(' -> ') > 0).pop() || '';
  const own = path.join(profile, '.claude');   // the folder of ag1
  const m2 = run(undefined, PLAIN, { AIONDX_CONVERSATION_ID: 'm2' }), m2Log = lastOf('m2');
  const m3 = run(undefined, PLAIN, { AIONDX_CONVERSATION_ID: 'm3' }), m3Log = lastOf('m3');
  check('without the marker both settings move a chat', m2.args.length > 0 && / chosen=ag3 /.test(m2Log) && / chosen=ag1 /.test(m3Log) && m3.env.dir === own, [m2Log, m3Log, m3.env]);
  const moved = run('1', PLAIN, { AIONDX_CONVERSATION_ID: 'm2' });
  check('hosted: a chat moved to another agent runs on its own, connectors off', !!lastOf('m2') && !/chosen=/.test(lastOf('m2')) && moved.env.dir === own && moved.env.conn === 'false' && moved.env.art === '1', [lastOf('m2'), moved.env]);
  const older = run('1', PLAIN, { AIONDX_CONVERSATION_ID: 'm3' });
  check('hosted: nor does the older setting for the account move it', !!lastOf('m3') && !/chosen=/.test(lastOf('m3')) && older.env.dir === second && older.env.token === usual.env.token, [lastOf('m3'), older.env]);
  const full = run('1');
  check('hosted: every argument goes on unchanged and in order, the empty one too', JSON.stringify(full.args) === JSON.stringify(SENT), full);
  check('hosted: the account and its sign-in are chosen as for any chat', !!usual.env.token && h.env.token === usual.env.token && h.env.dir === usual.env.dir && h.env.dir === second, [h.env, usual.env]);
  const rec = JSON.parse(fs.readFileSync(path.join(data, 'aiondx-launches', 'm1.json'), 'utf8'));
  check('hosted: the launch is on record, with Claude Docs off', rec.hosted === true && rec.docs === false && rec.pid > 0, rec);
  const { noticesFor } = require(path.join(__dirname, '..', '0009-identity', 'aiondx-notices.js'));
  const bell = noticesFor(data, 'm1', { pidAlive: () => true, hasFullSignIn: () => true, home: path.join(root, 'nobody') });
  check('hosted: the bell does not offer Claude Docs for it', bell.length === 0, bell);

  for (const v of ['', '0', 'true', ' 1']) {
    const r = run(v, PLAIN);
    check('the marker as ' + JSON.stringify(v) + ' changes nothing', JSON.stringify(r) === JSON.stringify(usual), r);
  }

  // through the stream proxy, which is how AionDX runs Claude, and through claude.cmd, which is what AionCore finds
  config({ streamProxy: true });
  const px = run('1');
  check('hosted, through the stream proxy: the same arguments, connectors off', JSON.stringify(px.args) === JSON.stringify(SENT) && px.env.conn === 'false' && px.env.art === '1', px);
  config({});
  if (process.platform === 'win32') {
    const q = (x) => '"' + x + '"';
    const simple = SENT.filter((x) => x.indexOf('"') < 0).filter((x) => x !== '--mcp-config' && x !== '--settings');
    const viaCmd = parsed(spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', q([q(path.join(cat, 'claude.cmd')), q(fake)].concat(simple.map(q)).join(' '))],
      { cwd: root, encoding: 'utf8', windowsHide: true, windowsVerbatimArguments: true, timeout: 60000, input: '', env: Object.assign({}, base, { AIONDX_HOSTED_MEMBER: '1' }) }));
    check('hosted, through claude.cmd: the same arguments, the empty one too', JSON.stringify(viaCmd.args) === JSON.stringify(simple), viaCmd);
  }

  // when something goes wrong here, Claude is still started, and still with nothing of this PC's
  config({ accounts: { ag2: { label: 'x', configDir: 5 } } });   // a broken entry: the launcher's own code throws on it
  const broken = run('1');
  check('hosted, with a broken config: the same arguments, connectors off', JSON.stringify(broken.args) === JSON.stringify(SENT) && broken.env.conn === 'false' && broken.env.art === '1', broken);
  config({});

  // as AionCore really starts one: the marker, and the five variables of an ordinary chat there but empty (take_ordinary in AionCore's
  // member_runs.rs), so no chat is named. This PC's own Claude folder has no sign-in here, the default account has one.
  const appdata = path.join(profile, 'AppData', 'Roaming');
  fs.mkdirSync(appdata, { recursive: true });
  const real = (env, sent, marker) => {
    const e = Object.assign({}, base, { APPDATA: appdata });
    for (const k of Object.keys(e)) if (/^(AIONUI_|ANTHROPIC_|CLAUDE)/i.test(k)) delete e[k];   // legacy-name
    for (const k of ['USER_ID', 'CONVERSATION_ID', 'HELPER_BIN', 'BASE_URL', 'RUNTIME_TOKEN']) e['AIONDX_' + k] = '';
    if (marker !== null) e.AIONDX_HOSTED_MEMBER = '1';
    return parsed(spawnSync(process.execPath, [path.join(cat, 'claude-account-router.js'), fake].concat(sent || SENT),
      { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 60000, input: '', env: Object.assign(e, env) }));
  };
  const launches = path.join(data, 'aiondx-launches');
  const records = () => { try { return fs.readdirSync(launches).sort().join(); } catch (e) { return ''; } };
  const asSent = (r, sent) => JSON.stringify(r.args) === JSON.stringify(sent || SENT) && r.env.conn === 'false' && r.env.art === '1';
  const onDefault = (r) => r.env.dir === second && r.env.token === 'made-up-token';
  const inheritedOnly = (r) => r.env.dir === '' && r.env.token === '';
  const two = { defaultAccount: 'ag2' }, before = records();
  config(two);
  const r1 = real();
  check('as AionCore starts it: it runs on the default account, with its folder and its key', onDefault(r1), r1.env);
  check('as AionCore starts it: every argument goes on unchanged, connectors and artifacts off', asSent(r1), r1);
  const r2 = real({}, PLAIN);
  check('as AionCore starts it: no folders, pinned skills or plan hooks', asSent(r2, PLAIN) && r2.env.plan === '', r2);
  const on = real({ ENABLE_CLAUDEAI_MCP_SERVERS: 'true', CLAUDE_CODE_DISABLE_ARTIFACT: '0' });
  check('as AionCore starts it: connectors are off also when the start came with them on', onDefault(on) && asSent(on), on.env);

  // the start's own variables win, and the default account's key goes nowhere else
  const third = path.join(root, 'third');
  const v1 = real({ CLAUDE_CONFIG_DIR: third });
  check('its own config folder wins over the default account', v1.env.dir === third && v1.env.token === '' && asSent(v1), v1.env);
  const portable = real({ CLAUDE_CONFIG_DIR: own, CLAUDE_SECURESTORAGE_CONFIG_DIR: own }), slashes = real({ CLAUDE_CONFIG_DIR: own.toUpperCase() + path.sep });
  check('the user\'s own .claude folder, which a portable AionDX names for every start, does not win', onDefault(portable) && asSent(portable) && onDefault(slashes), [portable.env, slashes.env]);
  const v2 = real({ USERPROFILE: third, HOME: third });
  check('its own user folder wins', v2.env.user === third && inheritedOnly(v2) && asSent(v2), v2.env);
  const v3 = real({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', ANTHROPIC_AUTH_TOKEN: 'provider-key' });
  check('a provider wins, and never gets the default account\'s key', v3.env.base === 'http://127.0.0.1:9' && v3.env.auth === 'provider-key' && inheritedOnly(v3) && asSent(v3), v3.env);
  const v4 = real({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' });
  check('an address alone is enough for that', v4.env.base === 'http://127.0.0.1:9' && inheritedOnly(v4) && asSent(v4), v4.env);
  const v5 = real({ ANTHROPIC_API_KEY: 'own-key' }), v6 = real({ CLAUDE_CODE_OAUTH_TOKEN: 'own-token' });
  check('its own key or token wins', v5.env.key === 'own-key' && inheritedOnly(v5) && asSent(v5) && v6.env.token === 'own-token' && v6.env.dir === '' && asSent(v6), [v5.env, v6.env]);
  for (const name of OTHER) {
    const r = real({ [name]: '1' });
    check(name + ' wins and arrives unchanged', r.env.other === name + '=1' && inheritedOnly(r) && asSent(r), r.env);
  }
  const empty = real({ CLAUDE_CONFIG_DIR: '', ANTHROPIC_API_KEY: '', ANTHROPIC_BASE_URL: ' ' });
  check('empty variables name no sign-in', onDefault(empty) && asSent(empty), empty.env);

  // nothing to choose from, or something broken: as before, with what it inherited
  const without = [['no default account', { defaultAccount: undefined }], ['a default account that isn\'t in the list', { defaultAccount: 'gone' }], ['no list', { accounts: undefined }]].map(([name, more]) => { config(more); return [name, real()]; });
  // a config that can't be read names no program either: Claude is then found where it installs itself
  const native = path.join(profile, '.local', 'bin', 'claude.exe');
  fs.mkdirSync(path.dirname(native), { recursive: true });
  fs.copyFileSync(process.execPath, native);
  fs.writeFileSync(configFile, '{ broken');
  without.push(['a config that can\'t be read', real()]);
  fs.rmSync(native);
  config({ defaultAccount: 'ag2', accounts: { ag2: { label: 'x', configDir: 5 } } });
  const odd = real();
  check('with a broken default account Claude still starts, with the same arguments, connectors off', asSent(odd) && odd.env.token === '', odd);
  config(two);
  for (const [name, r] of without) check('with ' + name + ' it has what it inherited, connectors off', inheritedOnly(r) && asSent(r), r);
  config({ defaultAccount: 'ag2', database: path.join(root, 'none.db') });
  const nodb = real();
  check('it needs no database for that', onDefault(nodb) && asSent(nodb), nodb);

  // what belongs to a chat with a name is left out: the proxy, the model list's refresh, the launch record, files for a long command line
  const long = SENT.map((x) => (x === 'AIONCORE TEXT' ? 'x'.repeat(30500) : x));
  config(two);
  const l = real({}, long);
  check('a command line of more than 30,000 characters goes on as it came', onDefault(l) && asSent(l, long), l.args.map((x) => x.slice(0, 60)));
  check('no launch record and no file is written for it', records() === before, [before, records()]);
  const proxyFile = path.join(cat, 'claude-stream-proxy.js'), proxyWas = fs.readFileSync(proxyFile), catalogFile = path.join(cat, 'claude-model-catalog.js');
  const seen = (what, who) => fs.existsSync(path.join(root, what + '-' + who));
  const note = (what) => "require('fs').writeFileSync(" + JSON.stringify(path.join(root, what + '-')) + " + (process.env.AIONDX_HOSTED_MEMBER === '1' ? 'hosted' : 'usual'), 'x');\n";
  fs.writeFileSync(proxyFile, 'exports.startProxy = async (o) => { ' + note('proxy') + "return require('child_process').spawnSync(o.exe, o.args, { stdio: 'inherit', env: o.env, windowsHide: true }).status; };\n");
  fs.writeFileSync(catalogFile, note('catalog'));
  config({ defaultAccount: 'ag2', streamProxy: true, modelCatalog: true });
  const quiet = real();
  run(undefined, PLAIN);   // the same for an ordinary chat, which has both
  for (let i = 0; i < 100 && !seen('catalog', 'usual'); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  check('neither the proxy nor the refresh of the model list is started, and an ordinary chat has both', onDefault(quiet) && asSent(quiet) && seen('proxy', 'usual') && seen('catalog', 'usual') && !seen('proxy', 'hosted') && !seen('catalog', 'hosted'),
    ['proxy-usual', 'catalog-usual', 'proxy-hosted', 'catalog-hosted'].filter((x) => fs.existsSync(path.join(root, x))));
  fs.writeFileSync(proxyFile, proxyWas);
  fs.rmSync(catalogFile);

  // its session comes along when the account has changed, the user's notes don't, and AionDX on a drive keeps a copy
  config(two);
  const id = '11111111-2222-4333-8444-555555555555', slug = root.replace(/[^a-zA-Z0-9]/g, '-');
  const old = path.join(own, 'projects', slug), now = path.join(second, 'projects', slug), drive = path.join(data, 'claude-history', 'projects', slug);
  fs.mkdirSync(path.join(old, 'memory'), { recursive: true });
  fs.writeFileSync(path.join(old, id + '.jsonl'), '{"made":"up"}\n');
  fs.writeFileSync(path.join(old, 'memory', 'MEMORY.md'), 'the user\'s own notes');
  fs.writeFileSync(path.join(data, 'aiondx-portable.json'), '{}');
  const resume = SENT.concat(['--resume', id]), res = real({}, resume);
  check('its session is brought along to the default account, the user\'s notes are not', onDefault(res) && asSent(res, resume) && fs.existsSync(path.join(now, id + '.jsonl')) && !fs.existsSync(path.join(now, 'memory')), [res.env, fs.existsSync(now) ? fs.readdirSync(now) : 'nothing']);
  check('AionDX on a drive keeps a copy of its history', fs.existsSync(path.join(drive, id + '.jsonl')) && !fs.existsSync(path.join(drive, 'memory')), fs.existsSync(drive) ? fs.readdirSync(drive) : 'nothing');
  fs.rmSync(path.join(data, 'aiondx-portable.json'));

  const outside = real({}, PLAIN, null);
  check('a start without the marker and without a chat is left alone, as ever', JSON.stringify(outside.args) === JSON.stringify(PLAIN) && inheritedOnly(outside) && outside.env.conn === '' && outside.env.art === '', outside);
  check('the log says which starts were hosted', /works for another PC's team: nothing added, docs=off/.test(fs.readFileSync(logFile, 'utf8')));
} catch (e) {
  check('no exception', false, e.stack);
} finally {
  try { fs.rmSync(root, { recursive: true, force: true }); } catch (e) { /* temp */ }
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
}
