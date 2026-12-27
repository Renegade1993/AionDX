'use strict';
// aiondx-codex-accounts.js (patches/0009-identity): ChatGPT accounts for Codex, each signed in to its own folder (0.28.10, December 14th,
// 2026; the Add an agent window's ChatGPT row).
//
// Codex keeps its sign-in in CODEX_HOME (by default %USERPROFILE%\.codex, this PC's own sign-in). An account AionDX adds signs in with
// CODEX_HOME set to %USERPROFILE%\.codex-<name>, so the PC's own sign-in is never touched. The accounts, and which chat runs on which, are
// kept in <data>\aiondx-codex-accounts.json:
//   { v: 1, accounts: { <name>: { label, home, addedAt, addedBy: 'aiondx' } }, chats: { <conversation id>: <name> } }
// The Codex launcher (aiondx-codex.exe) reads the same file at each start of a chat's Codex and sets CODEX_HOME from it.
//
// Sign-in ways (Codex 0.177.4's own): browser (`codex login`, the ChatGPT plan; it renews itself), device (`codex login --device-auth`, a
// code to type on another device), apikey (`codex login --with-api-key`, an OpenAI API key read from stdin, paid per use).
// Nothing here prints or returns a key: verify reads `codex login status` and, from auth.json, only the email and plan claims.
//
// Requests (ipc "aiondx:accounts" with provider "chatgpt"): start {name, how, apiKey} | poll | cancel | verify {name} | save {name, label} |
//   status | remove {name} | bind {conversation, account} | homeFor (main process only).

const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;
const CONV_RE = /^[A-Za-z0-9_-]{1,128}$/;
const THREAD_RE = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const KEY_RE = /\bsk-[A-Za-z0-9_\-]{16,}/g;
const HOWS = { browser: ['login'], device: ['login', '--device-auth'], apikey: ['login', '--with-api-key'] };

function plain(s) { return String(s || '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(KEY_RE, '(key)'); }
function linkIn(s) { const m = /https:\/\/\S+/.exec(s); return m ? m[0].replace(/[)\].,]+$/, '') : null; }
function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }
function writeJson(f, obj) {
  if (fs.existsSync(f)) { try { fs.copyFileSync(f, f + '.bak'); } catch { /* the write still goes on */ } }
  fs.writeFileSync(f + '.tmp', JSON.stringify(obj, null, 2));
  fs.renameSync(f + '.tmp', f);
}
/** The claims of a JSON web token's payload, unverified (only the email and the plan are read from it; the token itself goes nowhere). */
function claims(jwt) {
  try {
    const p = String(jwt || '').split('.')[1];
    return p ? JSON.parse(Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')) : null;
  } catch { return null; }
}

function create(opts) {
  const o = opts || {};
  const home = o.home || os.homedir();
  const env0 = o.env || process.env;
  const dataDir = o.dataDir || (() => null);
  const spawn = o.spawn || cp.spawn;
  const execFile = o.execFile || cp.execFile;
  // the PC's own sign-in is where Codex itself looks when nothing is set for the chat: CODEX_HOME as AionDX (so AionCore, so Codex) has it,
  // else %USERPROFILE%\.codex
  const ownHome = (env0.CODEX_HOME && String(env0.CODEX_HOME).trim()) || path.join(home, '.codex');
  const folderOf = (name) => path.join(home, '.codex-' + name);
  const fileOf = () => { const d = dataDir(); return d ? path.join(d, 'aiondx-codex-accounts.json') : null; };
  const load = () => {
    const f = fileOf();
    const j = (f && readJson(f)) || {};
    return { v: 1, accounts: j.accounts && typeof j.accounts === 'object' ? j.accounts : {}, chats: j.chats && typeof j.chats === 'object' ? j.chats : {} };
  };
  const store = (rec) => { const f = fileOf(); if (!f) throw new Error('AionDX has no data folder to keep ChatGPT accounts in.'); writeJson(f, rec); };

  /** Codex's own program, codex.exe: a codex.exe on PATH (not AionDX's launcher), else the one npm unpacks beside codex.cmd. */
  const findCodex = o.findCodex || (() => {
    const dirs = String(env0.PATH || env0.Path || '').split(path.delimiter).map((d) => d.trim().replace(/^"|"$/g, '')).filter((d) => /^(?:[a-z]:[\\/]|\\\\)/i.test(d));   // only folders given in full
    if (env0.APPDATA) dirs.push(path.join(env0.APPDATA, 'npm'));
    const vendor = (d) => path.join(d, 'node_modules', '@openai', 'codex', 'node_modules', '@openai', 'codex-win32-x64', 'vendor', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe');
    for (const d of dirs) {
      try {
        if (fs.existsSync(path.join(d, 'aiondx.exe'))) continue;   // an AionDX bin folder: there codex.exe is the launcher
        const exe = path.join(d, 'codex.exe');
        if (fs.statSync(exe).isFile()) return exe;
      } catch { /* next */ }
      try { if (fs.existsSync(path.join(d, 'codex.cmd')) && fs.statSync(vendor(d)).isFile()) return vendor(d); } catch { /* next */ }
    }
    return null;
  });
  const envFor = (dir) => {
    const env = Object.assign({}, env0);
    for (const k of ['ELECTRON_RUN_AS_NODE', 'OPENAI_API_KEY', 'CODEX_API_KEY', 'AIONUI_CONVERSATION_ID', 'AIONDX_CONVERSATION_ID']) delete env[k];
    env.CODEX_HOME = dir;
    return env;
  };
  const homeOf = (id, rec) => {
    if (!id || id === 'default') return ownHome;
    const a = (rec || load()).accounts[id];
    return a && a.home ? a.home : null;
  };
  const end = (r) => { r.ending = true; if (o.endTree) o.endTree(r.child); else { try { r.child.kill(); } catch { /* gone */ } } };   // aiondx-accounts.js: with all it started
  const ended = async () => { for (let i = 0; i < 40 && run && run.code === null && run.ending; i++) await new Promise((res) => setTimeout(res, 250)); };
  let run = null;   // { child, out, code, name, how, started }
  // a start waits until the cancelled one is gone. Cancel while it waits, or a newer start, ends it before it has started anything.
  let asked = 0;
  const STOPPED = { ok: false, canceled: true, error: 'Cancelled.' };

  async function start(req) {
    const name = String(req.name || '');
    if (!NAME_RE.test(name)) return { ok: false, error: 'Give the account a short name: letters, digits and dashes (for example chatgpt2).' };
    const how = HOWS[req.how] ? req.how : 'browser';
    const mine = ++asked;
    await ended();
    if (mine !== asked) return STOPPED;
    if (run && run.code === null) return { ok: false, error: 'A sign-in is already going; finish it or cancel it first.' };
    const exe = findCodex();
    if (!exe) return { ok: false, error: 'Codex is not installed on this PC.', install: true };
    const key = how === 'apikey' ? String(req.apiKey || '').trim() : '';
    if (how === 'apikey' && !/^sk-[A-Za-z0-9_\-]{16,}$/.test(key)) return { ok: false, error: 'That does not look like an OpenAI API key (it starts with sk-).' };
    const dir = folderOf(name);
    fs.mkdirSync(dir, { recursive: true });
    const child = spawn(exe, HOWS[how], { env: envFor(dir), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const r = { child, out: '', code: null, name, how, started: Date.now() };
    run = r;
    const take = (d) => { if (r.out.length < 40000) r.out += d; };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('error', (e) => { r.out += String(e && e.message || e); r.code = -1; });
    child.on('exit', (c) => { r.code = c === null ? -1 : c; clearTimeout(r.timer); });
    if (how === 'apikey') { try { child.stdin.write(key + '\n'); child.stdin.end(); } catch { /* exit says */ } }
    r.timer = setTimeout(() => end(r), 900000);
    for (let i = 0; i < 60 && r.code === null && !linkIn(plain(r.out)); i++) await new Promise((res) => setTimeout(res, 250));
    const text = plain(r.out);
    return { ok: r.code === null || r.code === 0, url: linkIn(text), how, folder: dir, text: text.slice(-600), error: r.code > 0 ? (text.trim().split('\n').pop() || 'Codex stopped') : undefined };
  }

  /** Installs Codex the way OpenAI's README says (npm install -g @openai/codex), hidden; poll() follows it like a sign-in. npm comes
   *  with Node.js; without it the answer says so. */
  async function installCodex() {
    const mine = ++asked;
    await ended();
    if (mine !== asked) return STOPPED;
    if (run && run.code === null) return { ok: false, error: 'A sign-in or install is already going; finish it or cancel it first.' };
    const r = { child: null, out: '', code: null, name: '', how: 'install', started: Date.now() };
    const shell = env0.ComSpec || 'cmd.exe';
    let child;
    try { child = spawn(shell, ['/d', '/s', '/c', 'npm install -g @openai/codex'], { env: Object.assign({}, env0), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (e) { return { ok: false, error: 'npm could not be started: ' + (e && e.message || e) }; }
    r.child = child;
    run = r;
    const take = (d) => { if (r.out.length < 40000) r.out += d; };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('error', (e) => { r.out += String(e && e.message || e); r.code = -1; });
    child.on('exit', (c) => {
      r.code = c === null ? -1 : c;
      clearTimeout(r.timer);
      // AionDX's codex.exe (patch 0025) goes into AionDX's bin now, as the next start's setup would put it there: chats on an added
      // account need it to get their account's folder
      if (r.code === 0 && o.launcher) {
        try { const l = o.launcher(); if (l && l.src && l.dst && fs.existsSync(l.src) && !fs.existsSync(l.dst) && fs.existsSync(path.dirname(l.dst))) { fs.copyFileSync(l.src, l.dst); r.out += '\nAionDX\'s Codex launcher is in place.'; } } catch { /* the next start puts it there */ }
      }
      if (r.code !== 0 && /not recognized|ENOENT|cannot find/i.test(r.out)) r.out += '\nnpm was not found. It comes with Node.js (nodejs.org); install that, then try again.';
    });
    r.timer = setTimeout(() => end(r), 600000);
    return { ok: true, how: 'install' };
  }

  function poll() {
    if (!run) return { ok: true, state: 'none' };
    const text = plain(run.out).slice(-800);
    if (run.code === null) {
      const code = /\b([A-Z0-9]{4}-[A-Z0-9]{4,5})\b/.exec(text);
      return { ok: true, state: 'running', text, url: linkIn(text), code: run.how === 'device' && code ? code[1] : '' };
    }
    return { ok: true, state: run.code === 0 ? 'done' : 'failed', text };
  }

  function cancel() {
    asked++;
    if (run && run.code === null && !run.ending) end(run);
    return { ok: true };
  }

  function loginStatus(dir) {
    const exe = findCodex();
    if (!exe) return Promise.resolve('');
    return new Promise((resolve) => {
      execFile(exe, ['login', 'status'], { env: envFor(dir), windowsHide: true, timeout: 30000 }, (err, stdout, stderr) => {
        resolve(plain(String(stdout || '') + '\n' + String(stderr || '')).split('\n').map((l) => l.trim()).filter(Boolean).find((l) => /^(Logged in|Not logged in)/.test(l)) || '');
      });
    });
  }

  /** The email and plan in a folder's auth.json, and whether it holds a sign-in that renews itself or an API key. No key leaves this. */
  function authFacts(dir) {
    const a = readJson(path.join(dir, 'auth.json'));
    if (!a) return { kind: '', email: '', plan: '' };
    const t = a.tokens || {};
    const c = claims(t.id_token) || {};
    const auth = c['https://api.openai.com/auth'] || {};
    const kind = t.refresh_token ? 'chatgpt' : (a.OPENAI_API_KEY ? 'apikey' : (t.access_token ? 'token' : ''));
    return { kind, email: String(c.email || ''), plan: String(auth.chatgpt_plan_type || '') };
  }

  async function verify(req) {
    const name = String(req.name || '');
    const dir = name === 'default' ? ownHome : (NAME_RE.test(name) ? folderOf(name) : null);
    if (!dir) return { ok: false, error: 'Which account?' };
    const line = await loginStatus(dir);
    const f = authFacts(dir);
    const out = { ok: /^Logged in/.test(line), name, folder: dir, status: line, method: line.replace(/^Logged in using /, ''), email: f.email, plan: f.plan, kind: f.kind };
    if (!out.ok) out.error = line ? 'Codex says: ' + line + '. Start the sign-in again.' : 'Codex did not answer. Start the sign-in again.';
    return out;
  }

  function save(req) {
    const name = String(req.name || '');
    if (!NAME_RE.test(name)) return { ok: false, error: 'Which account?' };
    const label = String(req.label || name).trim().slice(0, 40) || name;
    const rec = load();
    rec.accounts[name] = Object.assign({}, rec.accounts[name] || {}, { label, home: folderOf(name), addedBy: 'aiondx', addedAt: Date.now() });
    store(rec);
    return { ok: true, name, label };
  }

  /** Every ChatGPT sign-in on this PC: this PC's own (.codex) first, then the ones AionDX added, with whether each still signs in (from
   *  its auth.json alone; nothing is started, nothing goes over the network). */
  function status() {
    const rec = load();
    const out = [];
    const st = (dir) => { const f = authFacts(dir); return { state: f.kind ? 'ok' : 'signed-out', key: f.kind, email: f.email, plan: f.plan }; };
    out.push(Object.assign({ id: 'default', label: 'ChatGPT', folder: ownHome, added: false, own: true }, st(ownHome)));
    for (const [id, a] of Object.entries(rec.accounts)) {
      if (!a || !NAME_RE.test(id)) continue;
      out.push(Object.assign({ id, label: a.label || id, folder: a.home || folderOf(id), added: a.addedBy === 'aiondx', own: false }, st(a.home || folderOf(id))));
    }
    return { ok: true, accounts: out, chats: rec.chats, codex: !!findCodex() };
  }

  /** Takes an account AionDX added off the list and signs it out (its auth.json goes); its chats' session records stay in the folder,
   *  and its chats go back to this PC's own sign-in. */
  function remove(req) {
    const name = String(req.name || '');
    if (!NAME_RE.test(name)) return { ok: false, error: 'Which account?' };
    const rec = load();
    const a = rec.accounts[name];
    if (!a) return { ok: false, error: 'There is no ChatGPT account called "' + name + '".' };
    if (a.addedBy !== 'aiondx') return { ok: false, error: 'That account was set up outside AionDX, so AionDX leaves it alone.' };
    try { fs.rmSync(path.join(a.home || folderOf(name), 'auth.json'), { force: true }); } catch { /* already gone */ }
    delete rec.accounts[name];
    let moved = 0;
    for (const [c, id] of Object.entries(rec.chats)) if (id === name) { delete rec.chats[c]; moved++; }
    store(rec);
    return { ok: true, name, chats: moved };
  }

  /** The chat's Codex thread id, from AionCore's database (read-only). */
  function threadOf(conversation) {
    const dd = dataDir();
    if (!dd || !CONV_RE.test(conversation)) return null;
    const db0 = ['aiondx-backend.db', 'aionui-backend.db'].map((n) => path.join(dd, 'aionui', n)).find((f) => fs.existsSync(f));
    if (!db0) return null;
    let db = null;
    try {
      const { DatabaseSync } = require('node:sqlite');
      db = new DatabaseSync(db0, { readOnly: true });
      const row = db.prepare("SELECT s.session_id FROM acp_session s JOIN agent_metadata a ON a.agent_id = s.agent_id AND a.agent_source = s.agent_source WHERE s.conversation_id = ? AND a.backend = 'codex'").get(conversation);
      return row && THREAD_RE.test(String(row.session_id || '')) ? String(row.session_id) : null;
    } catch { return null; } finally { try { if (db) db.close(); } catch { /* closed */ } }
  }

  /** The thread's rollout file under a Codex folder (sessions\YYYY\MM\DD\rollout-...-<thread>.jsonl), relative to that folder. */
  function rolloutOf(dir, thread) {
    const root = path.join(dir, 'sessions');
    const suffix = '-' + thread.toLowerCase() + '.jsonl';
    const walk = (d, depth) => {
      let names = [];
      try { names = fs.readdirSync(d, { withFileTypes: true }); } catch { return null; }
      for (const e of names) {
        const p = path.join(d, e.name);
        if (e.isFile() && e.name.toLowerCase().endsWith(suffix)) return p;
        if (e.isDirectory() && depth < 3) { const f = walk(p, depth + 1); if (f) return f; }
      }
      return null;
    };
    const f = walk(root, 0);
    return f ? path.relative(dir, f) : null;
  }

  /** Copies the chat's Codex session from one folder to another, so it carries on there: only when the copy there is missing or older. */
  function carry(thread, from, to) {
    if (!thread || !from || !to || path.resolve(from).toLowerCase() === path.resolve(to).toLowerCase()) return false;
    const rel = rolloutOf(from, thread);
    if (!rel) return false;
    const src = path.join(from, rel), dst = path.join(to, rel);
    try {
      if (fs.existsSync(dst) && fs.statSync(dst).mtimeMs >= fs.statSync(src).mtimeMs) return false;
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      return true;
    } catch { return false; }
  }

  /** Puts a chat on a ChatGPT account ('default' or '' for this PC's own), carrying its session to that account's folder. */
  function bind(req) {
    const conversation = String(req.conversation || '');
    const account = String(req.account || 'default');
    if (!CONV_RE.test(conversation)) return { ok: false, error: 'Which chat?' };
    const rec = load();
    if (account !== 'default' && !rec.accounts[account]) return { ok: false, error: 'There is no ChatGPT account called "' + account + '".' };
    const from = homeOf(rec.chats[conversation] || 'default', rec);
    const to = homeOf(account, rec);
    if (account === 'default') delete rec.chats[conversation]; else rec.chats[conversation] = account;
    store(rec);
    const carried = carry(threadOf(conversation), from, to);
    return { ok: true, conversation, account, carried };
  }

  /** For the usage readings: the Codex folder a chat runs on, and that account's id and name. */
  function homeFor(conversation) {
    const rec = load();
    const id = (conversation && rec.chats[conversation]) || 'default';
    const a = rec.accounts[id];
    return { id: a ? id : 'default', label: a ? (a.label || id) : 'ChatGPT', home: a ? (a.home || folderOf(id)) : ownHome };
  }

  async function handle(req) {
    const op = req && req.op;
    if (op === 'start') return start(req);
    if (op === 'poll') return poll();
    if (op === 'cancel') return cancel();
    if (op === 'verify') return verify(req);
    if (op === 'save') return save(req);
    if (op === 'status' || op === 'list') return status();
    if (op === 'remove') return remove(req);
    if (op === 'bind') return bind(req);
    if (op === 'install') return installCodex();
    return { ok: false, error: 'unknown request' };
  }
  return { handle, folderOf, homeFor, findCodex, carry, rolloutOf };
}

module.exports = { create, NAME_RE, HOWS };
