#!/usr/bin/env node
/**
 * security-sweep.js - does anything that leaves this PC carry a way into the owner's GitHub (or another secret)?
 *
 * Added October 10th, 2026, after a friend who had been sent an installer said it gave him access to the AionDX GitHub
 * repository. The owner's rule: the owner may share push access on purpose, but nothing public may ever grant it. Run it before
 * every upload (! LLM Files\PRE-UPLOAD-PROCEDURE.md). Read-only: nothing is changed anywhere, and no secret is ever printed
 * (a hit shows the first four characters and the length, one of this PC's own values only where it is stored).
 *
 *   node tools\security-sweep.js                 files: the staged installer payload, every tracked file, all of the git history
 *   node tools\security-sweep.js --github        and GitHub's own side: collaborators, invitations, deploy keys, webhooks, Actions secrets
 *   node tools\security-sweep.js --payload DIR   a different payload folder (default vendor\release\stage\AionDX)
 *   node tools\security-sweep.js --allow LOGIN   a collaborator or invitee the owner approved (repeatable); shown, not counted
 *
 *   node tools\security-sweep.js --profile DIR   look for the sign-ins of this made-up Windows profile instead of this PC's (for its test)
 *
 * It looks for the known formats of keys and for the sign-in values stored on this PC now. A sign-in that has been renewed since is only found
 * by its format. On a PC without any sign-in it warns, in the last line too.
 *
 * Exit 0 when clean, 1 when something was found, 2 when the sweep could not run or could not read everything (it names what). The whole run is
 * limited to 5 minutes.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const DEADLINE = Date.now() + 5 * 60 * 1000;
const args = process.argv.slice(2);
const wantGithub = args.includes('--github');
const pi = args.indexOf('--payload');
const pf = args.indexOf('--profile');
const PROFILE = pf >= 0 ? path.resolve(args[pf + 1]) : '';
const PAYLOAD = pi >= 0 ? path.resolve(args[pi + 1]) : path.join(ROOT, 'vendor', 'release', 'stage', 'AionDX');
// People the owner gave access on purpose (--allow LOGIN, repeatable): listed as allowed, not counted as a finding.
const ALLOWED = args.map((a, i) => (a === '--allow' ? String(args[i + 1] || '').toLowerCase() : '')).filter(Boolean);

// What a secret looks like. Lengths are the real ones, so a test fixture such as "ghp_PLANTED0002" is not a hit.
const PATTERNS = [
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g],
  ['GitHub fine-grained token', /\bgithub_pat_[A-Za-z0-9_]{50,}\b/g],
  ['a GitHub address with a sign-in inside it', /https?:\/\/[^\/\s:@"'<>]+:[^\/\s@"'<>]+@(?:[\w.-]*\.)?github\.com/g],
  // A key has its base64 body right after the marker; a library that only mentions the marker in its code does not.
  ['private key', /-----BEGIN (?:RSA |OPENSSH |EC |DSA |ENCRYPTED )?PRIVATE KEY-----(?:\\r|\\n|\s)*[A-Za-z0-9+\/]{60,}/g],
  // The real prefixes (api, oauth access, oauth refresh). AionCore's string table holds "sk-ant-" next to provider names.
  ['Anthropic key or token', /\bsk-ant-(?:api|oat|ort|sid)[0-9]{2}-[A-Za-z0-9_-]{30,}/g],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/g],
  // AionUi's own renderer carries a Firebase web key (public client configuration, in the stock app too); it is not the owner's.
  ['Google API key', /(?<!VITE_FIREBASE_API_KEY:")\bAIza[0-9A-Za-z_-]{35}\b/g],
  // added November 23rd, 2026 (the user asked after the 0.28.5 release: "no api key leaks?"; a check by hand covered these too)
  ['OpenAI key', /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}T3BlbkFJ[A-Za-z0-9_-]{20,}/g],
  ['OpenAI project key', /\bsk-proj-[A-Za-z0-9_-]{80,}/g],
  ['Slack token', /\bxox[baprs]-[0-9A-Za-z-]{20,}/g],
  ['Stripe live key', /\b[sr]k_live_[0-9A-Za-z]{20,}/g],
  ['Hugging Face token', /\bhf_[A-Za-z0-9]{34,}\b/g],
  ['Airtable token', /\bpat[A-Za-z0-9]{14}\.[a-f0-9]{64}\b/g],
  ['GitLab token', /\bglpat-[A-Za-z0-9_-]{20,}/g],
  ['npm token', /\bnpm_[A-Za-z0-9]{36}\b/g],
];
// The secret values stored on this PC (MCP server keys, Claude, ChatGPT and AionDX sign-ins, the launcher's accounts): any of them found in the
// payload, the files or the history is a leak whatever its format. Gathered once; never printed (a hit names the store it came from).
// The places are the user's own folders, the homes AionDX gives its agents (<data>\aiondx-agent-homes-*) and the folders the launcher's accounts name.
const COULD_NOT_READ = [];   // what is there but wasn't read: the sweep is not clean then
const PLACES = [];           // for each place: its name, the files read, the values found
const LOCAL_SECRETS = (() => {
  const os = require('os');
  // An agent can run with a user folder of its own, so the real one counts as well.
  const homes = PROFILE ? [PROFILE] : [...new Set([os.homedir(), os.userInfo().homedir])];
  const roaming = PROFILE ? [path.join(PROFILE, 'AppData', 'Roaming')] : [...new Set([process.env.APPDATA, path.join(os.userInfo().homedir, 'AppData', 'Roaming')].filter(Boolean))];
  const local = PROFILE ? [path.join(PROFILE, 'AppData', 'Local')] : [...new Set([process.env.LOCALAPPDATA, path.join(os.userInfo().homedir, 'AppData', 'Local')].filter(Boolean))];
  const data = roaming.map((d) => path.join(d, 'AionDX'));
  const texts = new Map();
  const failed = new Set();
  const fail = (f, place) => { if (!failed.has(f)) { failed.add(f); COULD_NOT_READ.push('a sign-in file of ' + place + ' (' + path.basename(f) + ')'); } };
  const textOf = (f, place) => {
    if (!texts.has(f)) {
      let t = null;
      try { t = fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''); } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') fail(f, place); }
      texts.set(f, t);
    }
    return texts.get(f);
  };
  const json = (f, place) => { const t = textOf(f, place); if (t === null) return null; try { return JSON.parse(t); } catch (e) { fail(f, place); return null; } };
  const accountsOf = (f, place) => { const j = json(f, place); return j && j.accounts && typeof j.accounts === 'object' ? Object.values(j.accounts).filter((a) => a && typeof a === 'object') : []; };
  const claude = (dir) => [path.join(dir, '.credentials.json'), path.join(dir, '.claude.json')];
  const settings = 'the launcher\'s settings', chatgpt = 'the ChatGPT accounts';
  const routers = local.map((d) => path.join(d, 'AionDX', 'bin', 'claude-account-router.config.json'));
  const launched = routers.flatMap((f) => accountsOf(f, settings));
  const agentHomes = data.flatMap((d) => { try { return fs.readdirSync(d).filter((n) => n.startsWith('aiondx-agent-homes-')).map((n) => path.join(d, n)); } catch (e) { if (e.code !== 'ENOENT') COULD_NOT_READ.push('AionDX\'s data folder, with the homes of its agents (' + e.code + ')'); return []; } });
  // what a hit names, the files, and those that hold a value as plain text
  const stores = [
    ['the MCP servers', homes.map((h) => path.join(h, '.aiondx', 'mcp', 'servers.json'))],
    ['Claude\'s own sign-in', homes.flatMap((h) => [...claude(path.join(h, '.claude')), ...claude(path.join(h, '.claude-work')), path.join(h, '.claude.json')])],
    ['Codex\'s own sign-in', homes.map((h) => path.join(h, '.codex', 'auth.json'))],
    ['AionDX\'s own account', data.map((d) => path.join(d, 'aiondx-account.json'))],
    [settings, routers],
    ['Claude in AionDX\'s agent homes', agentHomes.flatMap((h) => claude(path.join(h, '.claude')))],
    ['Codex in AionDX\'s agent homes', agentHomes.map((h) => path.join(h, '.codex', 'auth.json'))],
    ['the launcher\'s Claude accounts', launched.flatMap((a) => (a.configDir ? claude(String(a.configDir)) : a.home ? claude(path.join(String(a.home), '.claude')) : [])), launched.filter((a) => a.tokenFile).map((a) => String(a.tokenFile))],
    [chatgpt, data.flatMap((d) => accountsOf(path.join(d, 'aiondx-codex-accounts.json'), chatgpt)).flatMap((a) => (a.home ? [path.join(String(a.home), 'auth.json')] : []))],
    ['the folders CLAUDE_CONFIG_DIR and CODEX_HOME name', [...(process.env.CLAUDE_CONFIG_DIR ? claude(process.env.CLAUDE_CONFIG_DIR) : []), ...(process.env.CODEX_HOME ? [path.join(process.env.CODEX_HOME, 'auth.json')] : [])]],
  ];
  const SECRET_NAME = /key|token|secret|password|auth|bearer|credential|refresh|access/i;
  const NO_VALUE = /^[A-Za-z]:\\|^https?:\/\/[^@]*$|^\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)$/;   // a path, an address, a date
  const UNIX_PATH = /^\/(?:[a-z]|bin|etc|home|mnt|opt|root|tmp|usr|Users|var)\//;                          // base64 can begin with a slash as well
  const found = [];
  let from = '';
  const add = (v) => { const t = v.trim().replace(/^(?:Bearer|Basic|Token)\s+/i, ''); if (t.length >= 20 && !/\s/.test(t) && !NO_VALUE.test(t) && !UNIX_PATH.test(t)) found.push({ v: t, from }); };
  // an MCP server's address can carry its key: as a password, in the query or as a part of the path
  const address = (v) => {
    let u;
    try { u = new URL(v); } catch (e) { return; }
    for (const part of [u.username, u.password, ...u.search.slice(1).split('&').map((q) => q.slice(q.indexOf('=') + 1)), ...u.pathname.split('/').filter((x) => /\d/.test(x) && /[A-Za-z]/.test(x))]) {
      add(part);
      try { const plain = decodeURIComponent(part); if (plain !== part) add(plain); } catch (e) { /* not encoded */ }
    }
  };
  // in its arguments: --api-key VALUE, --api-key=VALUE, KEY=VALUE, --header "Authorization: Bearer VALUE"
  // and one in the other: --header=Authorization: Bearer VALUE, --url=https://...?key=VALUE
  const argument = (a) => {
    if (/^https?:\/\//.test(a)) { address(a); return; }
    const named = /^(-{0,2}[\w-]+)\s*[=:]\s*(.+)$/.exec(a);
    if (named) { if (SECRET_NAME.test(named[1])) add(named[2]); argument(named[2]); }
  };
  const argsOf = (list) => list.forEach((a, i) => {
    if (typeof a !== 'string') return;
    argument(a);
    if (typeof list[i - 1] === 'string' && /^-/.test(list[i - 1]) && !/[=:]/.test(list[i - 1]) && SECRET_NAME.test(list[i - 1])) add(a);
  });
  const take = (v, keyName, inMap, inMcp) => {
    if (typeof v === 'string') { if (inMap || SECRET_NAME.test(keyName)) add(v); if (inMcp && /^https?:\/\//.test(v)) address(v); return; }
    if (Array.isArray(v)) { if (inMcp && /^args$/i.test(keyName)) argsOf(v); else v.forEach((x) => take(x, keyName, inMap, inMcp)); return; }
    if (v && typeof v === 'object') for (const k of Object.keys(v)) take(v[k], k, inMap || /^(env|headers)$/i.test(k), inMcp || /^mcp_?servers$/i.test(k));
  };
  const done = new Set();
  const once = (f) => { const k = path.resolve(f).toLowerCase(); return done.has(k) ? false : (done.add(k), true); };
  const seen = new Set();
  const values = [];
  for (const [place, files, plain] of stores) {
    from = place;
    let read = 0, again = false;
    for (const f of files) if (!once(f)) again = again || texts.get(f) !== null; else { const j = json(f, place); if (j !== null) { read++; take(j, '', false, place === 'the MCP servers'); } }
    for (const f of plain || []) if (once(f)) { const t = textOf(f, place); if (t !== null) { read++; add(t); } }
    const fresh = found.splice(0).filter((x) => (seen.has(x.v) ? false : (seen.add(x.v), true)));
    values.push(...fresh);
    PLACES.push({ place, read, again, values: fresh.length });
  }
  return values;
})();
// Read in pieces, a value must not be cut in two: a sign-in can be some 2,000 characters long.
const OVERLAP = Math.max(300, ...LOCAL_SECRETS.map((s) => s.v.length));
// Files that exist to hold a sign-in.
const SECRET_FILES = /(^|[\\/])(\.git-credentials|\.netrc|_netrc|\.npmrc|hosts\.yml|id_rsa[^\\/]*|id_ed25519[^\\/]*|personal-token[^\\/]*|[^\\/]*\.(pem|pfx|p12|ppk)|\.env(\.[^\\/]*)?|[^\\/]*credentials?[^\\/]*\.json)$/i;
// These names also exist as harmless files (npm's own .npmrc, a folder of public certificates): they count when their content holds a sign-in.
const NAME_NEEDS_CONTENT = /(^|[\\/])(\.npmrc|\.netrc|_netrc|[^\\/]*\.(pem|pfx|p12|ppk))$/i;
const SIGN_IN_CONTENT = /(_authToken|_auth\s*=|:_password|\bpassword\s|\bmachine\s+\S+\s+login|PRIVATE KEY)/i;

const findings = [];
const note = (where, what, extra) => findings.push({ where, what, extra: extra || '' });
const mask = (s) => s.slice(0, 4) + '... (' + s.length + ' characters)';
const out = (s) => process.stdout.write(s + '\n');

function ownSecrets(text, where) {
  for (const s of LOCAL_SECRETS) if (text.indexOf(s.v) >= 0) note(where, 'a secret value stored on this PC', 'stored for ' + s.from + ', ' + s.v.length + ' characters');
}

function scanBuffer(buf, where) {
  const text = buf.toString('latin1');
  for (const [name, re] of PATTERNS) {
    re.lastIndex = 0;
    let m, n = 0;
    while ((m = re.exec(text)) && n < 3) { note(where, name, mask(m[0])); n++; }
  }
  ownSecrets(text, where);
}

const unread = (what, e) => COULD_NOT_READ.push(what + ' (' + (e.code || 'not read') + ')');

function walk(dir, fn) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { unread('the folder ' + dir, e); return; }
  for (const e of entries) {
    if (Date.now() > DEADLINE) throw new Error('deadline');
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, fn);
    else if (e.isFile()) fn(p);
    else unread(p, { code: 'a link' });
  }
}

function scanFile(file, rel) {
  let st;
  try { st = fs.statSync(file); } catch (e) { unread(rel, e); return; }
  if (SECRET_FILES.test(file)) {
    let hit = true;
    if (NAME_NEEDS_CONTENT.test(file)) { try { hit = st.size < 1024 * 1024 && SIGN_IN_CONTENT.test(fs.readFileSync(file, 'latin1')); } catch (e) { hit = true; } }
    if (hit) note(rel, 'a file that holds a sign-in', path.basename(file));
  }
  if (st.size === 0) return;
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch (e) { unread(rel, e); return; }
  try {
    const CH = 32 * 1024 * 1024, OVER = OVERLAP;
    let pos = 0;
    const buf = Buffer.alloc(CH + OVER);
    while (pos < st.size) {
      if (Date.now() > DEADLINE) throw new Error('deadline');
      const n = fs.readSync(fd, buf, 0, Math.min(CH + OVER, st.size - pos), pos);
      if (n <= 0) break;
      scanBuffer(buf.subarray(0, n), rel);
      pos += CH;
    }
  } catch (e) { if (e.message === 'deadline') throw e; unread(rel, e); } finally { fs.closeSync(fd); }
}

function git(argv) {
  return execFileSync('git', argv, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true, timeout: 120000 });
}

// Every change of every commit, binary files too, and for a merge what is in none of its parents.
function scanHistory() {
  return new Promise((resolve, reject) => {
    const p = spawn('git', ['log', '--all', '-p', '--cc', '--text', '--no-ext-diff', '--no-textconv', '--no-color'], { cwd: ROOT, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const kill = setTimeout(() => { try { p.kill(); } catch (e) { /* gone */ } }, 150000);
    let tail = '';
    let commit = '';
    const scan = (body) => {
      const c = /^commit ([0-9a-f]{40})/m.exec(body);
      if (c) commit = c[1].slice(0, 8);
      const where = 'git history' + (commit ? ' (near ' + commit + ')' : '');
      for (const [name, re] of PATTERNS) { re.lastIndex = 0; const m = re.exec(body); if (m) note(where, name, mask(m[0])); }
      ownSecrets(body, where);
    };
    p.stdout.on('data', (d) => {
      // a value that begins in the last piece of this text is whole only together with the next one, so that piece is read again there
      const text = tail + d.toString('latin1');
      scan(text);
      tail = text.slice(Math.max(0, text.length - OVERLAP));
    });
    p.on('close', (code) => { clearTimeout(kill); if (code === 0) resolve(); else reject(new Error('git log ended early (' + code + '): the history was not read to its end')); });
    p.on('error', (e) => { clearTimeout(kill); reject(e); });
  });
}

function api(token, urlPath) {
  return new Promise((resolve) => {
    const r = https.request({ host: 'api.github.com', path: urlPath, method: 'GET', timeout: 30000,
      headers: { 'User-Agent': 'aiondx-security-sweep', Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token } },
      (rs) => { let b = ''; rs.on('data', (d) => { b += d; }); rs.on('end', () => { let j = null; try { j = JSON.parse(b); } catch (e) { /* not JSON */ } resolve({ code: rs.statusCode, json: j }); }); });
    r.on('timeout', () => { r.destroy(); resolve({ code: -1, json: null }); });
    r.on('error', () => resolve({ code: -2, json: null }));
    r.end();
  });
}

async function githubSide() {
  const remote = git(['remote', 'get-url', 'origin']).trim();
  const m = /github\.com[\/:]([^\/]+)\/([^\/.]+?)(?:\.git)?$/.exec(remote);
  if (!m) { note('github', 'the origin remote is not a GitHub address', remote.replace(/\/\/[^@\/]*@/, '//***@')); return; }
  const owner = m[1], repo = m[2];
  let token = '';
  try {
    const fill = execFileSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8', timeout: 30000, windowsHide: true,
      env: Object.assign({}, process.env, { GCM_INTERACTIVE: 'never', GIT_TERMINAL_PROMPT: '0' }) });
    token = ((fill.split('\n').find((l) => l.startsWith('password=')) || '').slice(9)).trim();
  } catch (e) { /* no stored sign-in */ }
  if (!token) { out('GitHub side: skipped, git has no stored GitHub sign-in on this PC.'); return; }
  const base = '/repos/' + owner + '/' + repo;
  const get = async (suffix) => api(token, base + suffix);
  const repoInfo = await get('');
  out('GitHub side: ' + owner + '/' + repo + ' is ' + (repoInfo.json && repoInfo.json.private ? 'private' : 'public'));
  const collab = await get('/collaborators');
  const others = Array.isArray(collab.json) ? collab.json.map((c) => c.login).filter((l) => l.toLowerCase() !== owner.toLowerCase()) : null;
  if (others === null) note('github', 'collaborators could not be read', 'HTTP ' + collab.code);
  else {
    const allowed = others.filter((l) => ALLOWED.includes(l.toLowerCase()));
    const unknown = others.filter((l) => !ALLOWED.includes(l.toLowerCase()));
    if (allowed.length) out('GitHub side: allowed by the owner (--allow): ' + allowed.join(', '));
    if (unknown.length) note('github', 'people other than the owner can push or read', unknown.join(', '));
  }
  const inv = await get('/invitations');
  const invited = Array.isArray(inv.json) ? inv.json.map((i) => (i.invitee && i.invitee.login) || '?') : [];
  const invUnknown = invited.filter((l) => !ALLOWED.includes(l.toLowerCase()));
  if (invUnknown.length) note('github', 'open invitations', invUnknown.join(', '));
  const keys = await get('/keys');
  if (Array.isArray(keys.json) && keys.json.length) note('github', 'deploy keys exist', keys.json.map((k) => k.title + (k.read_only ? ' (read only)' : ' (can write)')).join(', '));
  const hooks = await get('/hooks');
  if (Array.isArray(hooks.json) && hooks.json.length) note('github', 'webhooks exist', String(hooks.json.length));
  const sec = await get('/actions/secrets');
  if (sec.json && sec.json.total_count) note('github', 'Actions secrets exist', String(sec.json.total_count));
  out('GitHub side: collaborators ' + (Array.isArray(collab.json) ? collab.json.length : '?') + ', invitations ' + (Array.isArray(inv.json) ? inv.json.length : '?') +
      ', deploy keys ' + (Array.isArray(keys.json) ? keys.json.length : '?') + ', webhooks ' + (Array.isArray(hooks.json) ? hooks.json.length : '?') +
      ', Actions secrets ' + (sec.json && sec.json.total_count !== undefined ? sec.json.total_count : '?'));
}

(async () => {
  try {
    if (PROFILE) out('the sign-ins looked for are those of ' + PROFILE + ', not this PC\'s');
    out('secret values from this PC looked for: ' + LOCAL_SECRETS.length + ', from ' + PLACES.reduce((n, p) => n + p.read, 0) + ' files');
    for (const p of PLACES) out('  ' + p.place + ': ' + (p.read ? p.values + ' from ' + p.read + (p.read === 1 ? ' file' : ' files') : 'no file' + (p.again ? ' that isn\'t named above' : '')));
    // 1. the installer's payload
    if (fs.existsSync(PAYLOAD)) {
      let files = 0;
      walk(PAYLOAD, (f) => { files++; scanFile(f, 'payload: ' + path.relative(PAYLOAD, f)); });
      out('payload: ' + files + ' files in ' + PAYLOAD);
    } else if (pi >= 0) throw new Error('the payload folder ' + PAYLOAD + ' is not there');
    else out('payload: ' + PAYLOAD + ' is not there (build the staged app first); skipped');
    // 2. everything git tracks (and what is waiting to be added)
    const names = git(['ls-files', '-z', '--cached', '--others', '--exclude-standard']).split('\0').filter(Boolean);
    let tracked = 0;
    for (const n of names) {
      if (Date.now() > DEADLINE) throw new Error('deadline');
      const f = path.join(ROOT, n);
      try { if (!fs.statSync(f).isFile()) continue; } catch (e) { if (e.code !== 'ENOENT') unread('file: ' + n, e); continue; }   // deleted, but not committed yet
      tracked++;
      scanFile(f, 'file: ' + n);
    }
    out('files: ' + tracked + ' tracked or about to be');
    // 3. every commit
    await scanHistory();
    out('history: ' + (git(['rev-parse', '--is-shallow-repository']).trim() === 'true' ? 'all commits scanned that are here; this is a shallow clone, older ones are missing' : 'all commits scanned'));
    // 4. GitHub's own side
    if (wantGithub) await githubSide();
  } catch (e) {
    out('the sweep could not finish: ' + e.message);
    process.exit(2);
  }
  const seen = new Set();
  const unique = findings.filter((f) => { const k = f.where + '|' + f.what + '|' + f.extra; if (seen.has(k)) return false; seen.add(k); return true; });
  const noneToLookFor = 'WARNING: no sign-in value was found on this PC, so only the known formats of keys and tokens were looked for. If agents sign in here, their folder is missing from LOCAL_SECRETS in security-sweep.js.';
  if (!LOCAL_SECRETS.length) out(noneToLookFor);
  if (COULD_NOT_READ.length) {
    out('NOT READ, so not checked: ' + COULD_NOT_READ.length);
    COULD_NOT_READ.slice(0, 60).forEach((x) => out('  ' + x));
    if (!unique.length) { out('NOT CLEAN: nothing was found, but not everything could be read.'); process.exit(2); }
  }
  if (!unique.length) { out('CLEAN' + (LOCAL_SECRETS.length ? '' : ' AS FAR AS LOOKED FOR (see the warning)') + ': nothing in the payload, the files or the history gives access to anything.'); process.exit(0); }
  out('FOUND ' + unique.length + ' thing(s):');
  unique.slice(0, 60).forEach((f) => out('  ' + f.what + (f.extra ? ' [' + f.extra + ']' : '') + '  in ' + f.where));
  process.exit(1);
})();
