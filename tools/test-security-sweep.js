#!/usr/bin/env node
/**
 * test-security-sweep.js - security-sweep.js finds the sign-ins stored on this PC, whatever they look like, in the payload, in a tracked file
 * and in the git history, and says so when there are none to look for.
 *
 * Everything is made up for the run: a profile and a data folder with sign-in files, a small repository with a copy of the tool, a payload.
 * Nothing of this PC's own profile is read. Run: node tools\test-security-sweep.js   (exit 0 when all pass; deletes its temp folder)
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');

const tool = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, 'security-sweep.js');   // another version of the tool, to compare
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-sweep-'));
const locked = [];
let fails = 0;
const check = (name, ok, detail) => { if (!ok) fails++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '   [' + detail + ']')); };
const made = (n) => crypto.randomBytes(n).toString('hex').slice(0, n);   // no known format, so only its being stored gives it away
const write = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof s === 'string' || Buffer.isBuffer(s) ? s : JSON.stringify(s)); };

// A PC: profile, data folder, and a repository with the tool in it. `fill(pc)` puts sign-ins and leaks into it.
function pc(name, fill) {
  const root = path.join(top, name);
  const p = { root, home: path.join(root, 'home'), appdata: path.join(root, 'home', 'AppData', 'Roaming'), local: path.join(root, 'home', 'AppData', 'Local'), repo: path.join(root, 'repo'), payload: path.join(root, 'payload') };
  p.agents = path.join(p.appdata, 'AionDX', 'aiondx-agent-homes-0a1b2c');
  for (const d of [p.home, p.appdata, p.local, p.repo]) fs.mkdirSync(d, { recursive: true });
  write(path.join(p.repo, 'tools', 'security-sweep.js'), fs.readFileSync(tool));
  write(path.join(p.payload, 'readme.txt'), 'nothing here');
  const hooks = path.join(root, 'no-hooks');
  p.git = (...a) => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=' + hooks, '-c', 'core.autocrlf=false', ...a], { cwd: p.repo, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  p.commit = (what) => { p.git('add', '-A'); p.git('commit', '-q', '-m', what); };
  p.git('init', '-q');
  p.commit('first');
  if (fill) fill(p);
  return p;
}
function sweep(p, args, more) {
  const env = Object.assign({}, process.env, { USERPROFILE: p.home, HOME: p.home, APPDATA: p.appdata, LOCALAPPDATA: p.local });
  for (const k of Object.keys(env)) if (/^(CODEX|CLAUDE|ANTHROPIC|GIT_)/i.test(k)) delete env[k];
  Object.assign(env, more);
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [path.join(p.repo, 'tools', 'security-sweep.js'), '--profile', p.home, ...(args || ['--payload', p.payload])], { cwd: p.repo, env, windowsHide: true });
    let text = '';
    c.stdout.on('data', (d) => { text += d; });
    c.stderr.on('data', (d) => { text += d; });
    c.on('close', (code) => resolve({ code, text }));
  });
}

(async () => {
  try {
    const secrets = {};
    const s = (name, n) => (secrets[name] = made(n || 108));
    const claudeFile = (token) => ({ claudeAiOauth: { accessToken: token, refreshToken: made(108), scopes: ['user:inference'], expiresAt: 1 } });
    const codexFile = (token) => ({ tokens: { access_token: token, refresh_token: made(200), account_id: made(36) }, last_refresh: '2026-12-25T01:02:03.456789Z' });

    const mcp = (p, server) => write(path.join(p.home, '.claude.json'), { mcpServers: { one: server } });
    // a file nobody may read, until the end
    const lock = (f) => { locked.push(f); if (process.platform === 'win32') execFileSync('icacls', [f, '/deny', '*S-1-1-0:(R)'], { windowsHide: true, stdio: 'ignore' }); else fs.chmodSync(f, 0); };
    // each sign-in in one place where AionDX's agents keep theirs, and leaked in one place
    const leaks = {
      'Claude in an agent home, in the payload': (p) => { const v = s('a'); write(path.join(p.agents, '.claude', '.credentials.json'), claudeFile(v)); write(path.join(p.payload, 'resources', 'app.bin'), Buffer.concat([crypto.randomBytes(500), Buffer.from(v), crypto.randomBytes(500)])); return ['payload: ' + path.join('resources', 'app.bin')]; },
      'Codex in an agent home, in a tracked file': (p) => { const v = s('b', 1950); write(path.join(p.agents, '.codex', 'auth.json'), codexFile(v)); write(path.join(p.repo, 'docs', 'notes.md'), 'see ' + v + ' there'); p.commit('notes'); return ['file: docs/notes.md', 'git history']; },
      'Claude in an agent home, only in the history': (p) => { const v = s('c'); write(path.join(p.agents, '.claude', '.credentials.json'), claudeFile(v)); write(path.join(p.repo, 'old.txt'), 'x ' + v); p.commit('old'); fs.rmSync(path.join(p.repo, 'old.txt')); p.commit('gone'); return ['git history']; },
      'Codex\'s own sign-in, in the payload': (p) => { const v = s('d'); write(path.join(p.home, '.codex', 'auth.json'), codexFile(v)); write(path.join(p.payload, 'a.txt'), v); return ['payload: a.txt']; },
      'a Claude account of the launcher, in the payload': (p) => { const v = s('e'); const dir = path.join(p.root, 'elsewhere'); write(path.join(p.local, 'AionDX', 'bin', 'claude-account-router.config.json'), { accounts: { one: { label: 'one', configDir: dir } } }); write(path.join(dir, '.credentials.json'), claudeFile(v)); write(path.join(p.payload, 'a.txt'), v); return ['payload: a.txt']; },
      'a token file of the launcher, in the payload': (p) => { const v = s('f'); const f = path.join(p.root, 'token.txt'); write(p.local + '/AionDX/bin/claude-account-router.config.json', { accounts: { two: { signIn: 'token', tokenFile: f } } }); write(f, v + '\r\n'); write(path.join(p.payload, 'a.txt'), v); return ['payload: a.txt']; },
      'a ChatGPT account, in the payload': (p) => { const v = s('g'); const dir = path.join(p.home, '.codex-work'); write(path.join(p.appdata, 'AionDX', 'aiondx-codex-accounts.json'), { v: 1, accounts: { work: { label: 'work', home: dir } } }); write(path.join(dir, 'auth.json'), codexFile(v)); write(path.join(p.payload, 'a.txt'), v); return ['payload: a.txt']; },
      'a long value across two pieces of a large file': (p) => { const v = s('h', 1950); write(path.join(p.agents, '.codex', 'auth.json'), codexFile(v)); const b = Buffer.alloc(33 * 1024 * 1024, 46); b.write(v, 32 * 1024 * 1024 - 900, 'latin1'); write(path.join(p.payload, 'big.bin'), b); return ['payload: big.bin']; },
      'a folder named by CLAUDE_CONFIG_DIR, in the payload': (p) => { const v = s('i'); const dir = path.join(p.root, 'config'); p.env = { CLAUDE_CONFIG_DIR: dir }; write(path.join(dir, '.credentials.json'), claudeFile(v)); write(path.join(p.payload, 'a.txt'), v); return ['payload: a.txt']; },
      'a sign-in file with a byte order mark, in the payload': (p) => { const v = s('j'); write(path.join(p.home, '.claude', '.credentials.json'), '\uFEFF' + JSON.stringify(claudeFile(v))); write(path.join(p.payload, 'a.txt'), v); return ['payload: a.txt']; },
      'a value that begins with a slash, in the payload': (p) => { const v = s('k'); write(path.join(p.home, '.claude', '.credentials.json'), claudeFile('/' + v)); write(path.join(p.payload, 'a.txt'), '/' + v); return ['payload: a.txt']; },
      'a Basic header of an MCP server, in the payload': (p) => { const v = s('l'); mcp(p, { url: 'https://mcp.example.invalid/', headers: { 'X-Any': 'Basic ' + v } }); write(path.join(p.payload, 'a.txt'), v); return ['payload: a.txt']; },
      'a key in an MCP server\'s arguments, in the payload': (p) => { const v = s('m'); mcp(p, { command: 'npx', args: ['some-server', '--api-key', v] }); write(path.join(p.payload, 'a.txt'), v); return ['payload: a.txt']; },
      'a key behind an equals sign in the arguments, in the payload': (p) => { const v = s('n'); mcp(p, { command: 'npx', args: ['-e', 'API_KEY=' + v] }); write(path.join(p.payload, 'a.txt'), v); return ['payload: a.txt']; },
      'a header in the arguments, in the payload': (p) => { const v = s('o'); mcp(p, { command: 'npx', args: ['--header', 'Authorization: Bearer ' + v] }); write(path.join(p.payload, 'a.txt'), v); return ['payload: a.txt']; },
      'a key in an MCP server\'s address, in the payload': (p) => { const v = s('q'); mcp(p, { url: 'https://mcp.example.invalid/sse?k=' + v }); write(path.join(p.payload, 'a.txt'), v); return ['payload: a.txt']; },
      'a key in the path of the address, in the payload': (p) => { const v = s('r'); mcp(p, { url: 'https://mcp.example.invalid/s/' + v + '/mcp' }); write(path.join(p.payload, 'a.txt'), v); return ['payload: a.txt']; },
      'an address with a key behind an equals sign, in the payload': (p) => { const v = s('v'); mcp(p, { command: 'npx', args: ['--url=https://mcp.example.invalid/sse?k=' + v] }); write(path.join(p.payload, 'a.txt'), v); return ['payload: a.txt']; },
      'a header behind an equals sign, in the payload': (p) => { const v = s('w'); mcp(p, { command: 'npx', args: ['--header=Authorization: Bearer ' + v] }); write(path.join(p.payload, 'a.txt'), v); return ['payload: a.txt']; },
      'a file with an umlaut in its name, not committed yet': (p) => { const v = s('x'); write(path.join(p.home, '.claude', '.credentials.json'), claudeFile(v)); write(path.join(p.repo, 'm\u00fcll.txt'), v); return ['file: m\u00fcll.txt']; },
      'in a binary file, only in the history': (p) => { const v = s('t'); write(path.join(p.home, '.claude', '.credentials.json'), claudeFile(v)); write(path.join(p.repo, 'x.bin'), Buffer.concat([Buffer.alloc(64), Buffer.from(v), Buffer.alloc(64)])); p.commit('bin'); fs.rmSync(path.join(p.repo, 'x.bin')); p.commit('gone'); return ['git history']; },
      'what only a merge brought in, only in the history': (p) => {
        const v = s('u'); write(path.join(p.home, '.claude', '.credentials.json'), claudeFile(v));
        const main = String(p.git('branch', '--show-current')).trim();
        p.git('switch', '-q', '-c', 'side'); write(path.join(p.repo, 'm.txt'), 'side\n'); p.commit('side');
        p.git('switch', '-q', main); write(path.join(p.repo, 'n.txt'), 'main\n'); p.commit('main');
        p.git('merge', '-q', '--no-commit', '--no-ff', 'side'); write(path.join(p.repo, 'm.txt'), 'side\n' + v + '\n'); p.commit('merge');
        write(path.join(p.repo, 'm.txt'), 'side\n'); p.git('add', '-A'); p.git('commit', '-q', '--amend', '--no-edit', '--allow-empty'); p.git('branch', 'kept', 'HEAD@{1}');
        return ['git history'];
      },
    };
    const names = Object.keys(leaks);
    const jobs = names.map((name, i) => {
      let want;
      const p = pc('leak' + i, (x) => { want = leaks[name](x); });
      return async () => {
        const r = await sweep(p, null, p.env);
        const lines = r.text.split('\n').filter((l) => /a secret value stored on this PC/.test(l));
        const places = want.filter((w) => !lines.some((l) => l.indexOf('  in ' + w) >= 0));
        check(name + ': found, exit 1', r.code === 1 && !places.length, 'exit ' + r.code + ', not named: ' + places.join(', ') + '; ' + lines.length + ' hits');
        const v = Object.values(secrets)[i];
        check(name + ': no part of the value is shown', r.text.indexOf(v.slice(0, 8)) < 0 && r.text.indexOf(v.slice(-8)) < 0, 'shown');
      };
    });
    const clean = pc('clean', (p) => { write(path.join(p.agents, '.claude', '.credentials.json'), claudeFile(made(108))); write(path.join(p.agents, '.codex', 'auth.json'), codexFile(made(108))); write(path.join(p.payload, 'a.txt'), '2026-12-25T01:02:03.456789Z'); });
    const none = pc('none');
    jobs.push(async () => {
      const r = await sweep(clean);
      check('sign-ins that are nowhere else: clean, exit 0, four values from two files looked for', r.code === 0 && /looked for: 4, from 2 files/.test(r.text) && /^CLEAN: /m.test(r.text) && !/WARNING/.test(r.text), 'exit ' + r.code + ': ' + r.text.slice(-300));
    }, async () => {
      const r = await sweep(none);
      check('no sign-in on this PC: said clearly, and not simply CLEAN', r.code === 0 && /^WARNING: no sign-in value was found on this PC/m.test(r.text) && !/^CLEAN: /m.test(r.text), 'exit ' + r.code + ': ' + r.text.slice(-300));
    }, async () => {
      // a history git can't read to its end is no clean history
      const p = pc('broken', (x) => { write(path.join(x.repo, 'b.txt'), 'b'); x.commit('second'); });
      const tree = String(p.git('rev-parse', 'HEAD~1^{tree}')).trim();
      const f = path.join(p.repo, '.git', 'objects', tree.slice(0, 2), tree.slice(2));
      fs.chmodSync(f, 0o666); fs.rmSync(f);
      const r = await sweep(p);
      check('a history that ends early: exit 2, not clean', r.code === 2 && !/^CLEAN/m.test(r.text), 'exit ' + r.code + ': ' + r.text.slice(-300));
    });
    const good = (p) => write(path.join(p.home, '.codex', 'auth.json'), codexFile(made(108)));
    const notClean = (name, fill, says, args) => jobs.push(async () => {
      const p = pc('not' + jobs.length + made(4), fill);
      const r = await sweep(p, args && args(p));
      check(name + ': exit 2, named, not clean', r.code === 2 && says.test(r.text) && !/^CLEAN/m.test(r.text), 'exit ' + r.code + ': ' + r.text.slice(-300));
      if (p.value) check(name + ': no part of the value is shown', r.text.indexOf(p.value.slice(0, 8)) < 0, 'shown');
    });
    notClean('a sign-in file that is no JSON, beside a good one', (p) => { good(p); p.value = made(108); write(path.join(p.home, '.claude', '.credentials.json'), '{"claudeAiOauth":{"accessToken":' + p.value); }, /a sign-in file of Claude's own sign-in \(\.credentials\.json\)/);
    notClean('a sign-in file that can\'t be opened, beside a good one', (p) => { good(p); const f = path.join(p.home, '.claude', '.credentials.json'); write(f, claudeFile(made(108))); lock(f); }, /a sign-in file of Claude's own sign-in/);
    notClean('a data folder that can\'t be read', (p) => { good(p); write(path.join(p.agents, '.claude', '.credentials.json'), claudeFile(made(108))); lock(path.join(p.appdata, 'AionDX')); }, /AionDX's data folder, with the homes of its agents/);
    notClean('a file of the payload that can\'t be opened', (p) => { good(p); const f = path.join(p.payload, 'locked.bin'); write(f, 'x'); lock(f); }, /^ {2}payload: locked\.bin/m);
    notClean('a payload folder that isn\'t there', good, /the payload folder .* is not there/, (p) => ['--payload', path.join(p.root, 'nowhere')]);
    jobs.push(async () => {
      const r = await sweep(pc('nopayload', good), []);
      check('without --payload and without a staged app: skipped, the rest is checked', r.code === 0 && /skipped/.test(r.text) && /^CLEAN: /m.test(r.text), 'exit ' + r.code + ': ' + r.text.slice(-300));
    }, async () => {
      const p = pc('deep', (x) => { good(x); write(path.join(x.repo, 'b.txt'), 'b'); x.commit('second'); });
      const from = 'file:///' + p.repo.replace(/\\/g, '/').replace(/^\//, '');
      p.repo = path.join(p.root, 'shallow'); execFileSync('git', ['clone', '-q', '--depth', '1', from, p.repo], { windowsHide: true, stdio: 'ignore' });
      const r = await sweep(p);
      check('a shallow clone: said', r.code === 0 && /^history: .*shallow clone, older ones are missing/m.test(r.text), 'exit ' + r.code + ': ' + r.text.slice(-300));
    });
    // four at a time
    const next = async () => { while (jobs.length) await jobs.shift()(); };
    await Promise.all([next(), next(), next(), next()]);
  } finally {
    for (const f of locked) if (process.platform === 'win32') execFileSync('icacls', [f, '/reset'], { windowsHide: true, stdio: 'ignore' }); else fs.chmodSync(f, 0o600);
    fs.rmSync(top, { recursive: true, force: true });
  }
  console.log(fails ? fails + ' failed' : 'all pass');
  process.exit(fails ? 1 : 0);
})();
