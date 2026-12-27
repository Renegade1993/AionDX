#!/usr/bin/env node
/**
 * claude-account-router - picks the right Claude account AND the newest Claude Code
 * binary before launching claude.exe.
 *
 * WHY THIS EXISTS
 * AionUi routes `backend='claude'` conversations through its direct-CLI path, which spawns
 * plain `claude` from PATH using AionUi's own HOME and ignores the agent's configured
 * command. That is what silently billed both AionUi agents to the main account.
 * It does, however, inject AIONDX_CONVERSATION_ID into that process. This router reads it,
 * looks up which agent owns the conversation, and sets HOME/USERPROFILE and the OAuth token
 * for that account before handing off.
 *
 * That lets both AionUi agents keep backend='claude' (so mid-turn typing and everything else
 * gated on it work natively) while still billing the correct org.
 *
 * WHY IT ALSO PICKS THE BINARY  (AionDX patch 0002, 2026-09-22)
 * Which models AionUi offers is decided entirely by the Claude Code build this router hands
 * off to. The picker is not a list AionUi owns: the ACP bridge asks the Agent SDK, the SDK
 * asks the CLI, and Anthropic's API refuses a model the CLI predates, with "Claude Code
 * <old> does not support this model; version <new> or newer is required".
 *
 * The original router hardcoded the npm-installed binary, and npm never self-updates. The
 * native build under ~\.local\bin does self-update (autoUpdatesChannel in settings.json,
 * plus `claude install latest`). Preferring whichever binary reports the higher version means
 * a newly released model becomes selectable in AionUi on its own, for both accounts, with no
 * edit to this file.
 *
 * The version probe is cached against each file's size and mtime, so an ordinary launch costs
 * one small JSON read and no extra process spawn.
 *
 * SAFETY
 * Every failure path falls through to launching claude.exe completely unmodified, so a bad
 * database read, a missing token, an unreadable cache, or a bug here degrades to "behaves
 * exactly like stock claude", never to a broken CLI. Binary resolution falls back to the npm
 * path this file used before patch 0002. Outside AionUi (no conversation id) it is a pure
 * passthrough, still on the newest binary.
 *
 * REVERTING
 * Whole router:  copy /Y claude-account-router.js.ORIGINAL claude-account-router.js
 * Binary pick:   set "claudeExe" in claude-account-router.config.json to pin one path.
 * Shim entirely: copy /Y claude.cmd.ORIGINAL claude.cmd
 */

const { spawn, spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const HERE = __dirname;

/**
 * A Claude agent that works here for a team on another PC (shared teams). AionCore sets AIONDX_HOSTED_MEMBER to exactly "1" for its start, for
 * no other, and decides itself what such an agent gets. So the launcher only picks the program and the account: no added folders, pinned
 * skills or plan hooks, claude.ai's connectors and artifacts stay off, whatever this PC's projects say, and AionCore's arguments go on as
 * they came. The two switches are set here, before anything can fail, so the plain hand-off has them too.
 * AionCore names no chat for it (the variable is there and empty). The account is then the config's default one, unless the start's own
 * variables name a sign-in. Should a chat be named one day, the account is that of the chat's own agent, never one the chat was moved to.
 */
const HOSTED = process.env.AIONDX_HOSTED_MEMBER === '1';
function closeConnectors(env) { env.ENABLE_CLAUDEAI_MCP_SERVERS = 'false'; env.CLAUDE_CODE_DISABLE_ARTIFACT = '1'; }
if (HOSTED) { closeConnectors(process.env); delete process.env.AIONDX_PLAN_USAGE_FILE; }   // the file is this start's own, never one it came with
/** Whether a start's variables say which sign-in or which provider Claude uses. The default account's key must not go to another address.
 *  The user's own .claude folder says nothing: that's where Claude looks anyway, and a portable AionDX names it for every start. */
const SIGN_IN_VARS = ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_PROFILE', 'ANTHROPIC_FEDERATION_RULE_ID',
  'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_MANTLE', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'CLAUDE_CODE_USE_ANTHROPIC_AWS', 'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD'];
function namesSignIn(env) {
  const set = (name) => String(env[name] || '').trim();
  return SIGN_IN_VARS.some(set) || (set('CLAUDE_CONFIG_DIR') !== '' && !samePath(env.CLAUDE_CONFIG_DIR, path.join(realProfileDir(), '.claude')));
}
/** Claude's variables under one spelling: Windows finds a variable in upper or lower case, a plain copy of the environment doesn't. */
function claudeName(name) { return process.platform === 'win32' && /^(ANTHROPIC|CLAUDE)_/i.test(name) ? name.toUpperCase() : name; }
function claudeNames(vars) { const out = {}; for (const k of Object.keys(vars)) out[claudeName(k)] = vars[k]; return out; }
/** An agent's list of variables ([{name, value}]) as an object. */
function listed(list) {
  const out = {};
  for (const e of Array.isArray(list) ? list : []) if (e && e.name) out[claudeName(String(e.name))] = String(e.value == null ? '' : e.value);
  return out;
}
/** Whether these variables send Claude to somebody else than Anthropic: another address, a cloud provider, or an Anthropic profile (its file
 *  can hold an address). An account's sign-in must not go there. Anthropic's own address is no other one. Nor is an address on this PC, a
 *  helper program that passes the account's sign-in on, unless the variables bring a key for it: then it is a provider like any other. */
function otherProvider(vars) {
  const set = (name) => String(vars[name] == null ? '' : vars[name]).trim();
  if (SIGN_IN_VARS.some((n) => /^CLAUDE_CODE_USE_/.test(n) && set(n) && !/^(0|false|no|off)$/i.test(set(n)))) return true;
  if (set('ANTHROPIC_PROFILE') || set('ANTHROPIC_FEDERATION_RULE_ID')) return true;
  if (!set('ANTHROPIC_BASE_URL')) return false;
  let u;
  try { u = new URL(set('ANTHROPIC_BASE_URL')); } catch { return true; }
  if (u.protocol === 'https:' && u.hostname === 'api.anthropic.com' && !u.port) return false;
  if (/^https?:$/.test(u.protocol) && /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(u.hostname)) return !!(set('ANTHROPIC_AUTH_TOKEN') || set('ANTHROPIC_API_KEY'));
  return true;
}
/** Takes out all that belongs to another provider: addresses, keys, headers, switches, and its model names, which Anthropic doesn't know. */
function dropProvider(env) {
  for (const k of Object.keys(env)) {
    if (SIGN_IN_VARS.indexOf(k) >= 0 || /^(ANTHROPIC_.+|CLAUDE_CODE_SKIP_.+_AUTH|CLAUDE_CODE_SUBAGENT_MODEL(_FORCE)?)$/.test(k)) delete env[k];
  }
}
/** Whether the settings file in this account's folder names another provider while the account's sign-in would come from its token file. (Claude
 *  Code lets that file's env win over the variables it is started with.) A folder with a sign-in of its own is left as the user set it up. */
function folderNamesProvider(account, env) {
  try {
    if ((account.signIn !== 'token' && hasFullSignIn(account.configDir || path.join(account.home || realProfileDir(), '.claude'))) || !account.tokenFile || !fs.existsSync(account.tokenFile)) return false;
    // the folder Claude will use: an account without one of its own gets the start's
    const dir = account.configDir || env.CLAUDE_CONFIG_DIR || path.join(account.home || env.USERPROFILE || env.HOME || realProfileDir(), '.claude');
    const vars = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8').replace(/^\uFEFF/, '')).env;
    return !!vars && typeof vars === 'object' && otherProvider(claudeNames(vars));
  } catch { return false; }
}

// node:sqlite is experimental in Node 22 and 24 and says so on stderr, which AionCore logs as the agent's
// own error output. Only that one warning is dropped (AionDX, 2026-09-26).
const emitWarning = process.emitWarning;
process.emitWarning = function (warning, ...rest) {
  if (/SQLite is an experimental feature/i.test(String((warning && warning.message) || warning))) return;
  return emitWarning.call(process, warning, ...rest);
};

/**
 * The real user profile, which is NOT os.homedir() here.
 *
 * AionUi spawns the second agent with HOME and USERPROFILE pointed at
 * C:\Users\<you>\.claude-second-home (agent_metadata.env), which is how the second account gets
 * its own credential store. This router inherits that environment, so os.homedir() returns
 * the sandbox profile and the native build, which lives under the real profile, is invisible.
 *
 * That is not hypothetical. On 2026-09-22 the first version of this file used os.homedir(),
 * every second-account conversation resolved to a claude.exe that does not exist, spawnSync returned
 * ENOENT, this process exited 1, and AionUi reported UserAgentDisconnected about 79 ms into
 * every turn. Main-account conversations were unaffected, which is what made it look like an
 * account problem rather than a path problem.
 *
 * APPDATA is not rewritten by the wrapper or by AionUi, so it is the stable way back to the
 * real profile: C:\Users\<you>\AppData\Roaming -> C:\Users\<you>.
 */
function realProfileDir() {
  const appdata = process.env.APPDATA;
  if (appdata) {
    const derived = path.dirname(path.dirname(appdata));
    if (derived && derived !== '.') return derived;
  }
  return os.homedir();
}
/** Two folder paths name the same folder (Windows: case and the trailing separator do not matter). */
function samePath(a, b) {
  if (!a || !b) return false;
  const n = (x) => path.resolve(String(x)).replace(/[\\/]+$/, '').toLowerCase();
  return n(a) === n(b);
}

const NPM_CLAUDE_EXE = path.join(HERE, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
const NATIVE_CLAUDE_EXE = path.join(realProfileDir(), '.local', 'bin', 'claude.exe');
// Kept as a last resort for the case where APPDATA is missing and homedir is the sandbox.
const NATIVE_CLAUDE_EXE_HOMEDIR = path.join(os.homedir(), '.local', 'bin', 'claude.exe');
const CONFIG = path.join(HERE, 'claude-account-router.config.json');
const EXE_CACHE = path.join(HERE, 'claude-account-router.exe-cache.json');

const args = process.argv.slice(2);

// ---------------------------------------------------------------------------
// Binary resolution
// ---------------------------------------------------------------------------

function parseVersion(text) {
  const m = String(text || '').match(/(\d+)\.(\d+)\.(\d+)/);
  return m ? { raw: m[0], parts: [Number(m[1]), Number(m[2]), Number(m[3])] } : null;
}

function isNewer(a, b) {
  for (let i = 0; i < 3; i += 1) {
    const x = a.parts[i] || 0;
    const y = b.parts[i] || 0;
    if (x !== y) return x > y;
  }
  return false;
}

/** Version of `exe`, cached against its size and mtime so an unchanged binary is never
 *  probed twice. Returns null when the file is missing or will not report a version. */
function versionOf(exe, cache) {
  let st;
  try {
    st = fs.statSync(exe);
  } catch {
    return null;
  }
  const key = exe.toLowerCase();
  const hit = cache[key];
  if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs && hit.version) {
    return parseVersion(hit.version);
  }
  const probe = spawnSync(exe, ['--version'], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30000,
  });
  const version = parseVersion(probe.stdout);
  if (!version) return null;
  cache[key] = { size: st.size, mtimeMs: st.mtimeMs, version: version.raw };
  return version;
}

/** An explicit config pin wins outright. Otherwise the highest-versioned candidate wins.
 *  Native is listed first so a tie, or a binary that will not report a version, still
 *  lands on the build that self-updates.
 *
 *  Note that `claude install` DELETES the npm package (observed 2026-09-22: it removed
 *  node_modules\@anthropic-ai\claude-code and the claude.cmd shim with it), so the npm
 *  candidate is usually absent. It stays in the list because a later `npm i -g
 *  @anthropic-ai/claude-code` puts it back, and on that day it may be the newer one. */
/** Every claude.exe on PATH that is Claude Code itself: folders holding an AionDX launcher (this one, or the
 *  copy in %APPDATA%\npm) are skipped, so the search can never land back on a shim. For a PC whose Claude Code
 *  came from somewhere other than its own installer or npm (winget, say). */
function claudeOnPath() {
  const out = [];
  const add = (exe) => { if (fs.existsSync(exe) && !out.some((x) => x.toLowerCase() === exe.toLowerCase())) out.push(exe); };
  const dirs = String(process.env.PATH || '').split(';').map((d) => d.trim().replace(/^"|"$/g, '')).filter((d) => /^(?:[a-z]:[\\/]|\\\\)/i.test(d));   // only folders given in full
  // An npm prefix of the user's own choosing (a request of 2026-10-12: a PC whose npm prefix is %LOCALAPPDATA%\Programs\nodejs, with an
  // older hand-made router in it, so the folder itself is skipped below). The package's own claude.exe is Claude Code, never a shim.
  if (process.env.LOCALAPPDATA) dirs.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'nodejs'));
  for (const dir of dirs) {
    try {
      add(path.join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'));
      if (path.resolve(dir).toLowerCase() === path.resolve(HERE).toLowerCase()) continue;
      if (fs.existsSync(path.join(dir, 'claude-account-router.js'))) continue;
      add(path.join(dir, 'claude.exe'));
    } catch { /* an unreadable PATH entry */ }
  }
  return out;
}

function resolveClaudeExe(cfg) {
  const GLOBAL_NPM_CLAUDE_EXE = path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
  const candidates = [NATIVE_CLAUDE_EXE, NPM_CLAUDE_EXE, GLOBAL_NPM_CLAUDE_EXE, NATIVE_CLAUDE_EXE_HOMEDIR].concat(claudeOnPath());
  try {
    const pinned = cfg && typeof cfg.claudeExe === 'string' ? cfg.claudeExe.trim() : '';
    const isPinned = !!pinned && fs.existsSync(pinned);

    let cache = {};
    try {
      cache = JSON.parse(fs.readFileSync(EXE_CACHE, 'utf8')) || {};
    } catch { /* first run, or unreadable: probe fresh */ }
    const before = JSON.stringify(cache);

    let best = null;
    let bestVersion = null;
    for (const candidate of isPinned ? [pinned] : candidates) {
      const version = versionOf(candidate, cache);
      if (!version) continue;
      if (!bestVersion || isNewer(version, bestVersion)) {
        best = candidate;
        bestVersion = version;
      }
    }

    if (JSON.stringify(cache) !== before) {
      try { fs.writeFileSync(EXE_CACHE, JSON.stringify(cache, null, 2)); } catch { /* cache is only an optimization */ }
    }

    if (isPinned) return { exe: pinned, why: 'pinned', version: bestVersion };
    if (best) return { exe: best, why: bestVersion.raw, version: bestVersion };
  } catch { /* fall through to whatever is on disk */ }

  // Nothing reported a version. Use the first candidate that at least exists, so a CLI
  // that refuses `--version` still launches instead of failing the conversation.
  for (const candidate of candidates) {
    try { if (fs.existsSync(candidate)) return { exe: candidate, why: 'unprobed' }; } catch { /* keep looking */ }
  }

  // Nothing exists. Do NOT fall back to `claude` from PATH: the shim beside this file re-enters
  // this router, which would recurse instead of failing. Return the real-profile native path so
  // the error names a real location, and log it as a hard miss.
  return { exe: NATIVE_CLAUDE_EXE, why: 'fallback-nothing-found' };
}

let RESOLVED = { exe: NATIVE_CLAUDE_EXE, why: 'fallback' };

/** Claude Code knows CLAUDE_CODE_DISABLE_FILE_MENTIONS, which AionCore sets for every chat, since 2.1.299. A native Claude used only
 *  through AionDX doesn't update itself, so an older one can stay for months. An unknown version counts as old. */
const FILE_MENTION_SWITCH = { parts: [2, 1, 299] };
function knowsFileMentionSwitch() { return !!RESOLVED.version && !isNewer(FILE_MENTION_SWITCH, RESOLVED.version); }

// ---------------------------------------------------------------------------
// Moving a session between accounts (AionDX, 2026-09-25)
// ---------------------------------------------------------------------------

function routerLog(line) {
  try { fs.appendFileSync(path.join(HERE, 'claude-account-router.log'), `${new Date().toISOString()} ${line}\n`); } catch { /* never fatal */ }
}

/** When this launch resumes a session (--resume <id>), make sure the account about to run it has
 *  the newest copy of its transcript, copied from whichever account's config folder has the most
 *  recent one. The folder name under projects\ comes from the working folder, which is the same
 *  whichever account runs the chat. Any failure leaves things as they were: Claude then reports
 *  the session missing and AionCore starts a fresh one, which is what happened before this. */
function carryTranscript(targetDir, dirs) {
  try {
    const i = args.indexOf('--resume');
    const id = i >= 0 ? args[i + 1] : null;
    if (!id || !/^[0-9a-f-]{36}$/i.test(id) || !targetDir) return;
    if (!dirs.some((d) => d.toLowerCase() === targetDir.toLowerCase())) dirs = dirs.concat([targetDir]);
    if (dirs.length < 2) return;
    // The folder Claude files this working folder's sessions under; checked first, then every folder.
    const slug = process.cwd().replace(/[^a-zA-Z0-9]/g, '-');
    let best = null;
    for (const d of dirs) {
      const root = path.join(d, 'projects');
      let subs = [];
      try { subs = fs.existsSync(path.join(root, slug, id + '.jsonl')) ? [slug] : fs.readdirSync(root); } catch { continue; }
      for (const sub of subs) {
        const f = path.join(root, sub, id + '.jsonl');
        let st;
        try { st = fs.statSync(f); } catch { continue; }
        if (!best || st.mtimeMs > best.mtimeMs) best = { f, sub, dir: d, mtimeMs: st.mtimeMs };
      }
    }
    if (!best || best.dir.toLowerCase() === targetDir.toLowerCase()) return;
    const dstDir = path.join(targetDir, 'projects', best.sub);
    const dst = path.join(dstDir, id + '.jsonl');
    try { if (fs.statSync(dst).mtimeMs >= best.mtimeMs) return; } catch { /* not there yet */ }
    fs.mkdirSync(dstDir, { recursive: true });
    fs.copyFileSync(best.f, dst);
    const side = path.join(path.dirname(best.f), id);   // its subagents and tool-results
    if (fs.existsSync(side)) fs.cpSync(side, path.join(dstDir, id), { recursive: true, force: true });
    // The chat's own memory folder (Claude keeps one per working folder), only where there is none yet. A hosted agent has no memory of its
    // own (AionCore switches it off), so this would only be the user's notes.
    const mem = path.join(path.dirname(best.f), 'memory');
    if (!HOSTED && fs.existsSync(mem) && !fs.existsSync(path.join(dstDir, 'memory'))) fs.cpSync(mem, path.join(dstDir, 'memory'), { recursive: true });
    routerLog(`carried session ${id} from ${best.dir} to ${targetDir}`);
  } catch (e) {
    routerLog(`could not carry the session transcript: ${e.message}`);
  }
}

// ---------------------------------------------------------------------------
// Any agent, not just two accounts (AionDX, 2026-09-26)
// ---------------------------------------------------------------------------
// a request.
// The renderer's pill writes aiondx.agent.conv.<conversation id> = {agent: <agent_id>} for a chat moved
// to another Claude agent. Every agent AionUi knows keeps its own environment in agent_metadata.env
// (HOME, CLAUDE_CONFIG_DIR and so on: that is what puts two Claude agents on two accounts), and AionCore
// hands a chat's process its own agent's. So a moved chat gets the chosen agent's environment in place of
// its own agent's. A config file's named accounts (token files; the developer's machine) still win where they exist.

/** The chats database: AionDX's own data folder, or an earlier AionUi folder that is still being used in place, under the file name
 *  AionCore writes now or the one an earlier version wrote (AionDX, 2026-11-01). The first that exists; the current one's path if none does. */
function findBackendDb(appData) {
  const names = ['aiondx-backend.db', 'aionui-backend.db']; // legacy-name
  const dirs = [path.join(appData, 'AionDX', 'aionui'), path.join(appData, 'AionUi', 'aionui')]; // legacy-name
  for (const n of names) for (const d of dirs) { const f = path.join(d, n); try { if (require('fs').existsSync(f)) return f; } catch (e) { /* next */ } }
  return path.join(dirs[0], names[0]);
}
const DEFAULT_DB = findBackendDb(process.env.APPDATA || path.join(realProfileDir(), 'AppData', 'Roaming'));

/** Names that AionCore leaves out when a user adds them to an agent (is_blocked_override_env_key in its registry.rs). */
const NOT_ADDED = /^(AIONDX_.*|AIONUI_.*|HOME|PATH|USER|SHELL|TERM|CODEX_HOME)$/i; // legacy-name

/** What the database says about this chat: its agent, its user, any per-chat choice, and every Claude
 *  agent's environment. Read-only; any failure leaves the fields empty. */
function readChat(dbPath, convId) {
  const out = { agentId: null, userId: null, chosenAgent: null, chosenAccount: null, envs: {}, own: {}, read: false, found: false };
  let db = null;
  try {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(dbPath, { readOnly: true });
    const row = db.prepare('SELECT extra, user_id FROM conversations WHERE id = ?').get(convId);
    out.read = true;
    out.found = !!row;
    if (row) {
      out.userId = row.user_id;
      try { const ex = JSON.parse(row.extra || '{}') || {}; out.agentId = ex.agent_id || null; out.teamId = ex.teamId || ex.team_id || null; } catch { /* no agent */ }
      if (out.teamId) { try { const tr = db.prepare('SELECT name FROM teams WHERE id = ?').get(out.teamId); out.teamName = tr ? String(tr.name || '') : ''; } catch { /* no teams table */ } }
    }
    const pref = (key) => {
      try {
        const r = db.prepare('SELECT value FROM client_preferences WHERE key = ? AND user_id = ?').get(key, out.userId);
        return r && r.value ? JSON.parse(r.value) : null;
      } catch { return null; }
    };
    // a hosted agent stays with the agent it was accepted with, whatever a setting of its chat says
    const a = HOSTED ? null : pref('aiondx.agent.conv.' + convId);
    if (a) out.chosenAgent = typeof a === 'string' ? a : (a.agent || null);
    const b = HOSTED ? null : pref('aiondx.account.conv.' + convId);   // the first version's per-chat account (2026-09-25)
    if (b) out.chosenAccount = typeof b === 'string' ? b : (b.account || null);
    try {
      const rows = db.prepare("SELECT agent_id, env, user_id FROM agent_metadata WHERE backend = 'claude' AND (user_id = ? OR user_id IS NULL)").all(out.userId);
      for (const r of rows) {
        let e = [];
        try { e = JSON.parse(r.env || '[]'); } catch { e = []; }
        if (!out.envs[r.agent_id] || r.user_id) out.envs[r.agent_id] = Array.isArray(e) ? e : [];
      }
    } catch { /* an older database: no per-agent env */ }
    // what an agent's own chats start with: its variables and, after them, those the user added to it
    try {
      const rows = db.prepare("SELECT agent_id, env_override, user_id FROM agent_metadata WHERE backend = 'claude' AND (user_id = ? OR user_id IS NULL)").all(out.userId);
      for (const r of rows) {
        let e = [];
        try { e = JSON.parse(r.env_override || '[]'); } catch { e = []; }
        if (!out.own[r.agent_id] || r.user_id) out.own[r.agent_id] = (Array.isArray(e) ? e : []).filter((x) => x && x.name && !NOT_ADDED.test(x.name));
      }
    } catch { /* an older database: none added */ }
    for (const id of Object.keys(out.envs)) out.own[id] = out.envs[id].concat(out.own[id] || []);
  } catch { /* database busy or missing */ }
  finally { try { if (db) db.close(); } catch { /* closed */ } }
  return out;
}

/** The chosen agent's environment in place of this chat's agent's: what the chat's agent set and the
 *  chosen one does not is put back (HOME and USERPROFILE to the real profile) or removed. */
function swapAgentEnv(env, fromList, toList) {
  const to = new Map(Object.entries(listed(toList)));
  for (const e of fromList || []) {
    if (!e || !e.name || to.has(claudeName(String(e.name)))) continue;
    if (/^(HOME|USERPROFILE)$/i.test(e.name)) env[e.name] = realProfileDir();
    else delete env[claudeName(String(e.name))];
  }
  for (const [k, v] of to) env[k] = v;
}

/** Every folder a Claude session of this user could live in: each account's and each Claude agent's
 *  CLAUDE_CONFIG_DIR, and the default one. */
function claudeDirs(cfg, facts) {
  const dirs = [path.join(realProfileDir(), '.claude')];
  const add = (d) => { if (d && !dirs.some((x) => x.toLowerCase() === String(d).toLowerCase())) dirs.push(String(d)); };
  for (const a of Object.values((cfg && cfg.accounts) || {})) add(a && a.configDir);
  for (const list of Object.values(facts.envs || {})) {
    for (const e of list) if (e && e.name === 'CLAUDE_CONFIG_DIR') add(e.value);
    const home = list.find((e) => e && /^(HOME|USERPROFILE)$/i.test(e.name));
    if (home && !list.some((e) => e && e.name === 'CLAUDE_CONFIG_DIR')) add(path.join(String(home.value), '.claude'));
  }
  return dirs;
}

/** Windows' RedirectionGuard by the chat's mode (November 16th, 2026; the user: not for agents in yolo mode, "otherwise, integrate it
 *  with one of the other safety levels"). AionCore always passes --permission-mode; a chat in any mode but bypassPermissions (and not
 *  started with --dangerously-skip-permissions) is started through aiondx-guard.exe, beside this launcher, so it cannot follow a folder
 *  link an ordinary user made. AIONDX_GUARD=off turns it off; a missing helper starts the chat as before. */
function guardFor(argv) {
  if (process.platform !== 'win32' || String(process.env.AIONDX_GUARD || '').toLowerCase() === 'off') return null;
  let mode = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--permission-mode') mode = argv[i + 1] || null;
    else if (/^--permission-mode=/.test(argv[i])) mode = argv[i].slice('--permission-mode='.length);
    if (argv[i] === '--dangerously-skip-permissions') return null;
  }
  if (!mode || mode === 'bypassPermissions') return null;
  const exe = path.join(HERE, 'aiondx-guard.exe');
  return fs.existsSync(exe) ? exe : null;
}

/** Linked skills for a guarded chat (November 16th, 2026). Under the guard Claude cannot open a skill reached through a folder link (a
 *  junction, as DX Skills' link and the global library's updater make them, or a skills folder that is itself a link). Before a guarded
 *  start, every skill in the folders Claude reads (the personal <config>\skills, and <root>\.claude\skills of each --add-dir root) that
 *  is a link, or sits behind one, is given to it as real files in <data>\guard-skills\<chat>\.claude\skills: hard links to the skill's own
 *  files (the same bytes; an edit there is an edit of the skill), copies where a hard link cannot be made. That folder goes in with one
 *  more --add-dir. It is made again at every guarded start. A name already given (a nearer layer) wins. */
let SKILL_PLAN = null;   // { dataDir, convId } for a Claude agent session (projectSetup)
const GUARD_SKIP = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv']);
function isLink(p) { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } }
/** The real folder behind a path, each link on the way read from its own record (readlink), never followed: this works when the launcher
 *  itself runs under the guard (an AionDX started by an earlier installer). */
function realOf(p) {
  const parts = path.resolve(p).split(path.sep);
  let cur = parts[0] + path.sep;
  for (let i = 1; i < parts.length; i++) {
    let next = path.join(cur, parts[i]);
    for (let k = 0; k < 8 && isLink(next); k++) {
      const t = String(fs.readlinkSync(next)).replace(/^\\\\\?\\/, '');
      next = path.isAbsolute(t) ? t : path.resolve(path.dirname(next), t);
    }
    cur = next;
  }
  return cur;
}
function filesOf(src, dst, depth) {
  fs.mkdirSync(dst, { recursive: true });
  if (depth > 16) return;
  for (const e of fs.readdirSync(src)) {
    if (GUARD_SKIP.has(e.toLowerCase())) continue;
    const from = path.join(src, e), to = path.join(dst, e);
    const st = fs.statSync(from);
    if (st.isDirectory()) filesOf(from, to, depth + 1);
    else if (st.isFile()) { try { fs.linkSync(from, to); } catch { fs.copyFileSync(from, to); try { fs.utimesSync(to, st.atime, st.mtime); } catch { /* time only */ } } }
  }
}
function guardSkills(env) {
  if (!SKILL_PLAN || !SKILL_PLAN.dataDir) return 0;
  const e = env || process.env;
  const folders = [path.join(e.CLAUDE_CONFIG_DIR || path.join(realProfileDir(), '.claude'), 'skills')];
  for (let i = 0; i < args.length - 1; i++) if (args[i] === '--add-dir') folders.push(path.join(args[i + 1], '.claude', 'skills'));
  const mirror = path.join(SKILL_PLAN.dataDir, 'guard-skills', String(SKILL_PLAN.convId || 'chat').replace(/[^\w.-]/g, '_'));
  const into = path.join(mirror, '.claude', 'skills');
  try { fs.rmSync(mirror, { recursive: true, force: true }); } catch { /* in use: written over */ }
  let n = 0;
  const failed = [];
  for (const folder of folders) {
    let behind = false;
    for (let p = folder, k = 0; k < 4; k++, p = path.dirname(p)) if (isLink(p)) behind = true;
    let names = [];
    try { names = fs.readdirSync(folder); } catch { continue; }
    for (const name of names) {
      const at = path.join(folder, name);
      if (!behind && !isLink(at)) continue;
      const to = path.join(into, name);
      if (fs.existsSync(to)) continue;
      try {
        const real = realOf(at);
        if (!fs.existsSync(path.join(real, 'SKILL.md'))) continue;
        filesOf(real, to, 0);
        n++;
      } catch (err) { failed.push(name + ': ' + err.message); try { fs.rmSync(to, { recursive: true, force: true }); } catch { /* left */ } }
    }
  }
  if (n) args.push('--add-dir', mirror);
  routerLog(`guard: ${n} linked skill(s) given as files${failed.length ? '; not given: ' + failed.join('; ') : ''}`);
  return n;
}

let LAUNCH_FOR = { dataDir: '', convId: '' };   // the chat this launch is for, so a failed start goes into its launch record
function convIdOf() { return process.env.AIONDX_CONVERSATION_ID || process.env.AIONUI_CONVERSATION_ID; } // legacy-name
/** What a plain launch starts: Claude, or the guard in front of it for a chat that asks before it acts. */
function programFor(env) {
  const guard = guardFor(args);
  if (!guard) return { exe: RESOLVED.exe, argv: args };
  try { guardSkills(env); } catch (e) { routerLog('guard skills: ' + e.message); }
  return { exe: guard, argv: [RESOLVED.exe].concat(args) };
}
function handOff(env) {
  // An older Claude without the proxy, which changes the @ signs for it: no attachments at all, so no file a message names is read.
  if (convIdOf() && isStreamSession() && !knowsFileMentionSwitch()) {
    env = Object.assign({}, env || process.env, { CLAUDE_CODE_DISABLE_ATTACHMENTS: '1' });
  }
  const what = programFor(env);
  const r = spawnSync(what.exe, what.argv, { stdio: 'inherit', env: env || process.env, windowsHide: true });
  mirrorBack();
  if (r.error) { recordLaunchFailure(LAUNCH_FOR.dataDir, LAUNCH_FOR.convId, r.error.message); console.error(r.error.message); process.exit(1); }
  process.exit(typeof r.status === 'number' ? r.status : 1);
}

/*
 * AionDX on a drive (R-102, 2026-11-12). When AionDX's data folder is a portable one (it holds aiondx-portable.json, written by the move to a
 * drive), Claude Code still keeps each chat's history in this PC's user folder (<config>\projects\<working folder>\<session>.jsonl), which
 * does not travel. So the data folder keeps a copy, <data>\claude-history\projects\..., laid out as a Claude folder: at the start of a chat
 * carryTranscript reads it as one more place (the newest copy wins), and when the chat's process ends, every history file of this working
 * folder written since the start is copied back to it. On the other PC the chat then resumes with its memory.
 */
let mirror = null;   // { dir: <data>\claude-history, from: <this PC's Claude folder>, slug, since }
function portableHistory(dbPath) {
  try {
    const dataDir = path.dirname(path.dirname(dbPath));
    if (!fs.existsSync(path.join(dataDir, 'aiondx-portable.json'))) return null;
    return path.join(dataDir, 'claude-history');
  } catch { return null; }
}
function mirrorBack() {
  if (!mirror) return;
  try {
    const src = path.join(mirror.from, 'projects', mirror.slug);
    const dst = path.join(mirror.dir, 'projects', mirror.slug);
    let copied = 0;
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      const f = path.join(src, e.name);
      const st = fs.statSync(f);
      if (st.mtimeMs < mirror.since - 2000) continue;
      fs.mkdirSync(dst, { recursive: true });
      if (e.isDirectory()) fs.cpSync(f, path.join(dst, e.name), { recursive: true, force: true });
      else fs.copyFileSync(f, path.join(dst, e.name));
      copied++;
    }
    if (copied) routerLog(`copied ${copied} history item(s) of this chat to the drive (${mirror.dir})`);
  } catch (e) { if (e && e.code !== 'ENOENT') routerLog(`could not copy the history to the drive: ${e.message}`); }
}

/** AionCore's own session (stream-json in and out) runs Claude behind the pass-through in
 *  claude-stream-proxy.js, so a message Claude has not read yet can be taken back (AionDX,
 *  2026-09-25). "streamProxy": false in the config switches it off. Any trouble loading it: the
 *  plain launch above, on the same account. */
function isStreamSession() {
  const i = args.indexOf('--input-format');
  return i >= 0 && args[i + 1] === 'stream-json';
}
/** The account this launch belongs to, for the usage meter (October 1st, 2026: the numbers now come from Claude's own
 *  traffic through the proxy's loopback tap, claude-stream-proxy.js, so no call of AionDX's own is made). All the
 *  meter needs is a store key and a label: the key is a hash (of the token, else of the credentials file's path, else of
 *  the config folder's), the label the config's account name or the plan ("Pro", "Max") from the credentials file.
 *  The token itself goes along only when the config asks for the old direct probe ("usageProbe": true), which called
 *  the API with it and is off (Anthropic's terms do not permit a Free, Pro or Max OAuth token in any tool but Claude
 *  Code). "usageMeter": false switches the meter off. */
/** The plan's name for the meter, from the two plan fields Claude Code keeps in the config folder's .credentials.json (never the token):
 *  subscriptionType "max" with rateLimitTier ending _20x is Ultra (Anthropic renamed Max 20x to Ultra on 2026-10-30, and Ultra has no 5-hour
 *  window); "max" otherwise is Max (formerly Max 5x); pro, team and enterprise as they are. '' when it cannot be read. */
function planOf(dir) {
  try {
    const o = JSON.parse(fs.readFileSync(path.join(dir, '.credentials.json'), 'utf8')).claudeAiOauth || {};
    const t = String(o.subscriptionType || '').toLowerCase(), tier = String(o.rateLimitTier || '').toLowerCase();
    if (t === 'max') return /20x/.test(tier) ? 'Ultra' : 'Max';
    return t ? t[0].toUpperCase() + t.slice(1) : '';
  } catch { return ''; }
}
function usageFor(env, cfg, label) {
  const u = usageFor0(env, cfg, label);
  if (u && u.configDir) { const p = planOf(u.configDir); if (p) u.plan = p; }
  if (u && u.probe && otherProvider(env)) { u.probe = false; delete u.token; delete u.tokenFile; }   // the probe asks Anthropic: not with a provider's key
  return u;
}
function usageFor0(env, cfg, label) {
  if ((cfg && cfg.usageMeter === false) || process.env.AIONDX_NO_USAGE === '1') return null;
  const probe = !!(cfg && cfg.usageProbe === true);
  const hash = (s) => require('crypto').createHash('sha256').update(s).digest('hex').slice(0, 12);
  const named = /^(its own agent|account|agent .*)$/.test(String(label || '')) ? '' : String(label || '');
  const token = String(env.CLAUDE_CODE_OAUTH_TOKEN || env.ANTHROPIC_AUTH_TOKEN || '').trim();
  const dir = env.CLAUDE_CONFIG_DIR || path.join(env.USERPROFILE || env.HOME || realProfileDir(), '.claude');
  if (token) return Object.assign({ key: hash(token), label: named, probe, configDir: dir }, probe ? { token } : {});
  const file = path.join(dir, '.credentials.json');
  let plan = '', hasToken = false;
  try {
    const o = JSON.parse(fs.readFileSync(file, 'utf8')).claudeAiOauth;
    if (o && o.accessToken) { hasToken = true; plan = String(o.subscriptionType || ''); }
  } catch { /* a login kept in the system's secure store has no file: the meter does not need one */ }
  const lab = named || (plan ? plan[0].toUpperCase() + plan.slice(1) : '');
  if (hasToken) return Object.assign({ key: hash('file:' + path.resolve(file).toLowerCase()), label: lab, probe, configDir: dir }, probe ? { tokenFile: file } : {});
  return { key: hash('dir:' + path.resolve(dir).toLowerCase()), label: lab, probe: false };
}
/** A full Claude Code sign-in in this config folder: an access token and the renewal key that keeps it current, while that key has not
 *  expired (refreshTokenExpiresAt; measured November 12th: a month after the sign-in). After it, the chat falls back to the account's token. */
function hasFullSignIn(dir) {
  try {
    const o = JSON.parse(fs.readFileSync(path.join(dir, '.credentials.json'), 'utf8')).claudeAiOauth || {};
    if (Number(o.refreshTokenExpiresAt) > 0 && Number(o.refreshTokenExpiresAt) < Date.now() + 60000) return false;
    return !!(o.accessToken && o.refreshToken);
  } catch { return false; }
}
let fullSignIn = false;
let signInFolder = '';   // the folder whose sign-in this launch used (R-112: the launch record)
let accountKey = '';     // the launcher config's key of the account this launch runs on (R-119: Claude Docs per added account)
let CFG_ACCOUNTS = null;   // the launcher config's accounts, for projectSetup's domain check
function proxyOff(env, convId, dbPath, usage, cfg) {
  let proxy;
  try {
    proxy = require(path.join(HERE, 'claude-stream-proxy.js'));
  } catch (e) {
    routerLog(`conv=${convId} stream proxy unavailable (${e.message}); plain launch`);
    handOff(env);
    return;
  }
  const runtimeToken = process.env.AIONDX_RUNTIME_TOKEN || process.env.AIONUI_RUNTIME_TOKEN; // legacy-name
  const headers = runtimeToken ? {
    'x-aiondx-runtime-token': runtimeToken,
    'x-aiondx-user-id': process.env.AIONDX_USER_ID || process.env.AIONUI_USER_ID || '', // legacy-name
    'x-aiondx-conversation-id': convId,
  } : null;
  proxy.startProxy({
    exe: RESOLVED.exe, args, env, convId, database: dbPath, usage, knowsFileMentionSwitch: knowsFileMentionSwitch(),
    tap: !(cfg && cfg.usageTap === false), approve: !(cfg && cfg.autoApprove === false),   // each can be switched off in the config
    apiBase: String(process.env.AIONDX_BASE_URL || process.env.AIONUI_BASE_URL || '').replace(/\/+$/, ''), apiHeaders: headers, // legacy-name
    log: (m) => routerLog(`conv=${convId} ${m}`),
    onStartFail: (msg) => recordLaunchFailure(LAUNCH_FOR.dataDir, convId, msg),
  }).then((code) => { mirrorBack(); process.exit(code); }, () => { mirrorBack(); process.exit(1); });
}

/*
 * The plan's usage for an agent that works for a team on another PC (December 26th, 2026). AionCore names no chat for it, so it has no proxy and
 * nothing of AionDX to ask. Its Claude is started as in a plain launch, with the same program, arguments and pipes; only its requests go
 * through the proxy's usage tap, and what the answers' headers say about the two usage windows goes into one small file in the temp folder.
 * `aiondx usage` reads it there (AIONDX_PLAN_USAGE_FILE). It holds numbers, times and status words: no account, plan, name or key.
 */
const PLAN_FILE = /^aiondx-plan-usage-(\d{1,10})-[0-9a-f]{16}\.json(\.new)?$/;
function planReading(u) {
  const word = (s) => (typeof s === 'string' && /^[a-z_]{1,32}$/.test(s) ? s : null);
  const win = (w) => ({ u: w.u, reset: w.reset, status: word(w.status) });
  return { at: Date.now(), status: word(u.status), five_hour: win(u.five_hour), seven_day: win(u.seven_day) };
}
/** What a launcher that was ended hard has left: older than a day, and its process is gone. */
function sweepPlanFiles(dir) {
  try {
    for (const name of fs.readdirSync(dir)) {
      const m = PLAN_FILE.exec(name), f = path.join(dir, name);
      if (!m) continue;
      try {
        const st = fs.lstatSync(f);
        if (!st.isFile() || Date.now() - st.mtimeMs < 24 * 3600000) continue;
        try { process.kill(Number(m[1]), 0); continue; } catch (e) { if (e.code !== 'ESRCH') continue; }
        fs.unlinkSync(f);
      } catch { /* gone, or not ours to delete */ }
    }
  } catch { /* no temp folder to read */ }
}
/** Whether this start's requests can go through the tap. It asks the service itself, so not behind a network proxy, and never for another provider. */
function hostedTap(env, cfg, apart) {
  if (!isStreamSession() || apart || otherProvider(env) || (cfg && cfg.usageTap === false)) return false;
  if (Object.keys(env).some((k) => /^(https?|all)_proxy$/i.test(k) && String(env[k] || '').trim())) return false;
  const u = usageFor(env, cfg, '');
  return !!(u && u.key);
}
function launchHosted(env) {
  const dir = os.tmpdir();
  let startTap;
  try { ({ startTap } = require(path.join(HERE, 'claude-stream-proxy.js'))); } catch (e) { routerLog(`hosted: no usage tap (${e.message}); plain launch`); handOff(env); return; }
  sweepPlanFiles(dir);
  const file = path.join(dir, `aiondx-plan-usage-${process.pid}-${require('crypto').randomBytes(8).toString('hex')}.json`);
  const drop = () => { for (const f of [file + '.new', file]) { try { fs.unlinkSync(f); } catch { /* not there */ } } };
  let over = false;
  const onResponse = (i) => {
    if (over || !i.usage) return;
    try {
      fs.writeFileSync(file + '.new', JSON.stringify(planReading(i.usage)), { flag: 'wx', mode: 0o600 });
      fs.renameSync(file + '.new', file);
    } catch { try { fs.unlinkSync(file + '.new'); } catch { /* the next answer brings the next reading */ } }
  };
  const upstream = String(env.ANTHROPIC_BASE_URL || '').trim() || undefined;
  Promise.resolve().then(() => startTap({ upstream, onResponse, log: (m) => routerLog('hosted: ' + m) })).then((tap) => {
    const what = programFor(env);
    const done = (code, failed) => {
      if (over) return;
      over = true;
      tap.close();
      drop();
      mirrorBack();
      if (failed) console.error(failed);
      process.exit(code);
    };
    let child;
    try {
      child = spawn(what.exe, what.argv, { stdio: 'inherit', windowsHide: true, env: Object.assign({}, env, { ANTHROPIC_BASE_URL: tap.url, AIONDX_PLAN_USAGE_FILE: file }) });
    } catch (e) { done(1, e.message); return; }
    child.on('error', (e) => done(1, e.message));
    child.on('exit', (code) => done(typeof code === 'number' ? code : 1));
  }, (e) => { routerLog(`hosted: no usage tap (${e.message}); plain launch`); handOff(env); });
}

/** Keep this account's model picker current (a request of 2026-10-11): when the saved catalog in its config folder is older than six hours
 *  (thirty minutes after a failed try), start claude-model-catalog.js, detached and hidden, with this chat's own environment. It asks Claude Code
 *  what the account may use and updates availableModels in the folder's settings.json for the chats that start afterwards; this launch does not
 *  wait for it. "modelCatalog": false in the router config switches it off. Any trouble here is swallowed: a chat must always start. */
function keepCatalogCurrent(env, cfg) {
  try {
    if (cfg && cfg.modelCatalog === false) return;
    const script = path.join(HERE, 'claude-model-catalog.js');
    if (!fs.existsSync(script)) return;
    const dir = env.CLAUDE_CONFIG_DIR || path.join(env.HOME || env.USERPROFILE || realProfileDir(), '.claude');
    let st = null;
    try { st = JSON.parse(fs.readFileSync(path.join(dir, 'aiondx-models.json'), 'utf8')); } catch { /* none yet */ }
    const now = Date.now();
    if (st && st.at && now - st.at < 6 * 3600000) return;
    if (st && st.failedAt && now - st.failedAt < 30 * 60000) return;
    if (st && st.startedAt && now - st.startedAt < 2 * 60000) return;
    const child = require('child_process').spawn(process.execPath, [script, '--config-dir', dir, '--exe', RESOLVED.exe],
      { env, detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => {});
    child.unref();
    routerLog(`catalog refresh started for ${dir}`);
  } catch { /* never in the way of a chat */ }
}

/** Projects (R-084 and R-083, November 9th, 2026). AionDX's registry, aiondx-projects.json in AionDX's data folder (beside the aionui folder
 *  that holds the chats database), names the folders whose skills every Claude session loads (skillRoots), each project's root, its domain
 *  and whether it may use Claude Docs, and which team or chat belongs to which project (bindings: "team:<id>" or "conv:<id>"). A team
 *  member with no binding is matched to a project by its team's name ("Atlas Team" to "Atlas"), a solo chat only by a binding.
 *
 *  R-084: AionUi starts a session in the conversation's own folder, so Claude Code found no project's .claude\skills, and
 *  permissions.additionalDirectories gives file access only. Each skill root and the bound project's root go in with --add-dir, which loads
 *  their .claude\skills and watches them during the session (a skill a teammate adds or edits reaches a running agent).
 *  R-083 (phase 1): closed by default. Unless the bound project has docs "on", the session's account is allowed for it and the account owns
 *  the project's domain, claude.ai connectors and artifacts are switched off for the launch (ENABLE_CLAUDEAI_MCP_SERVERS=false,
 *  CLAUDE_CODE_DISABLE_ARTIFACT=1). Today every session signs in with a token, which loads no connector anyway; this keeps it so if that changes.
 *  No registry: no skill root, nothing bound, everything closed. Any trouble: the launch goes on. */
function projectSetup(env, dbPath, convId, facts, label) {
  const dataDir = dbPath ? path.dirname(path.dirname(dbPath)) : '';
  if (HOSTED) {
    routerLog(`conv=${convId} works for another PC's team: nothing added, docs=off sign-in=${fullSignIn ? 'full' : 'token or none'}`);
    // no account in the record: the bell would go on offering a reconnect for Claude Docs, which such an agent never gets
    if (convId && dataDir && isStreamSession()) recordLaunch(dataDir, convId, { hosted: true, project: null, team: facts.teamId || null, docs: false, fullSignIn, signInDir: signInFolder });
    return;
  }
  let reg = null;
  try { reg = JSON.parse(fs.readFileSync(path.join(dataDir, 'aiondx-projects.json'), 'utf8')); } catch { /* none yet */ }
  const roots = (reg && Array.isArray(reg.skillRoots) ? reg.skillRoots : []).filter((r) => typeof r === 'string' && r && fs.existsSync(r));
  const projects = (reg && reg.projects && typeof reg.projects === 'object') ? reg.projects : {};
  const bindings = (reg && reg.bindings && typeof reg.bindings === 'object') ? reg.bindings : {};
  let name = (convId && bindings['conv:' + convId]) || (facts.teamId && bindings['team:' + facts.teamId]) || null;
  let how = name ? 'bound' : '';
  if (!name && facts.teamName) {
    // the team's name against each project's folder name: the words of three letters or more, "team" left out
    const words = facts.teamName.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && w !== 'team' && w !== 'dev' && w !== 'development');
    let best = null, bestScore = 0, tie = false;
    for (const [key, p] of Object.entries(projects)) {
      const hay = String((p && p.root) ? path.basename(p.root) : key).toLowerCase();
      const score = words.filter((w) => hay.indexOf(w) >= 0).length;
      if (score > bestScore) { best = key; bestScore = score; tie = false; } else if (score && score === bestScore) tie = true;
    }
    if (best && !tie) { name = best; how = 'by team name'; }
  }
  const proj = name && projects[name] ? projects[name] : null;
  // --add-dir is for an agent session only (stream-json in and out), and only when what starts is Claude Code: a subcommand such as
  // `claude plugin list` refuses it (2026-11-10: AionDX's plugin list failed with "unknown option '--add-dir'"), and a stand-in gets none
  const isClaude = isStreamSession() && /^claude(\.exe|\.cmd)?$/i.test(path.basename(String(RESOLVED.exe || '')));
  const dirs = isClaude ? roots.slice() : [];
  if (isClaude && proj && proj.root && fs.existsSync(proj.root)) dirs.push(proj.root);
  const have = new Set();
  for (let i = 0; i < args.length - 1; i++) if (args[i] === '--add-dir') have.add(String(args[i + 1]).toLowerCase());
  const added = [];
  for (const d of dirs) { if (!have.has(d.toLowerCase())) { args.push('--add-dir', d); have.add(d.toLowerCase()); added.push(d); } }
  if (isClaude && dataDir) SKILL_PLAN = { dataDir, convId };
  if (isClaude) pinnedSkills(dataDir, convId, facts.teamId, roots, proj);
  if (isClaude) planHooks(env, dataDir, convId, facts.teamId);
  // which account this is, against the project's domain and allowed accounts: the account's own "domain" when it has one (an account added
  // in the Add an agent window is "any", allowed in every project and owning its domain), else the old rule, "work" in its label
  const own = (() => { try { const a = accountKey && CFG_ACCOUNTS ? CFG_ACCOUNTS[accountKey] : null; return a && typeof a.domain === 'string' ? a.domain : ''; } catch { return ''; } })();
  const acct = own === 'any' ? ((proj && (proj.domain === 'work' || proj.domain === 'personal')) ? proj.domain : 'personal')
    : (own === 'work' || own === 'personal') ? own : (/work/i.test(String(label || '')) ? 'work' : 'personal');
  const owns = proj && ((proj.domain === 'work' && acct === 'work') || (proj.domain === 'personal' && acct === 'personal'));
  const allowed = proj && (own === 'any' || !Array.isArray(proj.accounts) || proj.accounts.indexOf(acct) >= 0 || (accountKey && proj.accounts.indexOf(accountKey) >= 0));
  // A chat bound to no project follows its account (registry accountDocs, 2026-11-12).
  // an account AionDX added has its own entry (accountDocs.<its key>, R-119); the others follow personal or work
  const docsMap = reg && reg.accountDocs && typeof reg.accountDocs === 'object' ? reg.accountDocs : null;
  const acctDocs = docsMap ? (accountKey && docsMap[accountKey] !== undefined ? docsMap[accountKey] : docsMap[acct]) : undefined;
  const docs = proj ? !!(proj.docs === 'on' && owns && allowed) : acctDocs === 'on';
  if (!docs) closeConnectors(env);
  else { delete env.ENABLE_CLAUDEAI_MCP_SERVERS; delete env.CLAUDE_CODE_DISABLE_ARTIFACT; }   // an inherited switch (a parent chat with Docs off) must not close it
  // AionCore adds --strict-mcp-config whenever it gives a chat MCP servers (every team chat has the team's), and that flag makes Claude Code
  // ignore every other MCP source, claude.ai's connectors included (measured 2026-11-13: with it, only the injected server; without it, the
  // same server plus Claude Docs, Google Drive and the rest). With Docs on, the flag goes; AionCore's own servers still come from --mcp-config.
  let strictDropped = false;
  if (docs) {
    for (let i = args.indexOf('--strict-mcp-config'); i >= 0; i = args.indexOf('--strict-mcp-config')) { args.splice(i, 1); strictDropped = true; }
  }
  routerLog(`conv=${convId} project=${name || '-'}${how ? ' (' + how + ')' : ''} add-dir=${added.length} docs=${docs ? 'on' : 'off'} sign-in=${fullSignIn ? 'full' : 'token or none'}${strictDropped ? ' strict-mcp dropped' : ''}`);
  if (isClaude && convId && dataDir) recordLaunch(dataDir, convId, { project: name || null, team: facts.teamId || null, acct, accountKey: accountKey || null, docs, fullSignIn, signInDir: signInFolder });
}

/** R-127: AionDX's planning hooks (aiondx-plan-hooks.js, beside this launcher) in every Claude chat: a plan-first note on a build request,
 *  "re-read the asks" on a correction, an ending that says done sent back once while asks are open, and edits held for an approved plan in
 *  a project that asks for one. Passed with --settings (a file in the data folder holding only "hooks"): hook entries merge with the
 *  user's own across settings levels (filed research 2026-11-15_claude-code-hooks-contract-web.md). Switched off by the registry's
 *  "planHooks": "off". Any trouble: no hooks, the launch goes on. */
function planHooks(env, dataDir, convId, teamId) {
  try {
    const script = path.join(__dirname, 'aiondx-plan-hooks.js');
    if (!fs.existsSync(script) || !dataDir) return;
    const reg = (() => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'aiondx-projects.json'), 'utf8')); } catch { return {}; } })();
    if (reg.planHooks === 'off') return;
    // Exec form: the program in "command", its arguments in "args", no shell. As one quoted string the hook ran in Git Bash, or in
    // PowerShell on a PC without Git for Windows, where a quoted path followed by arguments is not a command; a failed PreToolUse hook
    // there blocked every Write and Edit (November 17th, 2026, the laptop; Claude Code's hooks reference, filed
    // Research\2026-11-19_claude-code-hooks-exec-form-web.md). onFailure "continue": a broken hook never stops the agent's work.
    const hook = (mode) => ({ type: 'command', command: process.execPath, args: [script, mode], timeout: 10, onFailure: 'continue' });
    const hooks = { hooks: {
      UserPromptSubmit: [{ hooks: [hook('prompt')] }],
      Stop: [{ hooks: [hook('stop')] }],
      PreToolUse: [{ matcher: 'Edit|Write|MultiEdit|NotebookEdit', hooks: [hook('pretool')] }] } };
    const file = path.join(dataDir, 'aiondx-claude-hooks.json');
    const text = JSON.stringify(hooks, null, 1);
    let have = ''; try { have = fs.readFileSync(file, 'utf8'); } catch { /* first time */ }
    if (have !== text) { fs.writeFileSync(file + '.tmp', text); fs.renameSync(file + '.tmp', file); }
    if (args.indexOf('--settings') < 0) args.push('--settings', file);
    env.AIONDX_DATA_DIR = dataDir;
    if (teamId) env.AIONDX_TEAM_ID = teamId;
  } catch { /* no hooks */ }
}

/** R-128: pinned skills (<data folder>\aiondx-skill-pins.json, { "c:<conversation>": [names], "t:<team>": [names] }, set from the Skills
 *  panel or by a team lead) are given to the agent in full at its start: each SKILL.md is added to the system prompt text AionCore already
 *  passes (--append-system-prompt), or as one when there is none. Looked up in the same layers the chat has, nearest first: the bound
 *  project, the shared roots, the user's own, AionDX's built-in skills. Capped at 60,000 characters. Any trouble: no pins, the launch goes on. */
function pinnedSkills(dataDir, convId, teamId, roots, proj) {
  try {
    const pins = JSON.parse(fs.readFileSync(path.join(dataDir, 'aiondx-skill-pins.json'), 'utf8'));
    const names = [...new Set([].concat((convId && pins['c:' + convId]) || [], (teamId && pins['t:' + teamId]) || []))];
    if (!names.length) return;
    const home = process.env.USERPROFILE || require('os').homedir();
    const dirs = [];
    if (proj && proj.root) dirs.push(path.join(proj.root, '.claude', 'skills'));
    for (const r of roots.slice().reverse()) dirs.push(path.join(r, '.claude', 'skills'));
    dirs.push(path.join(home, '.claude', 'skills'), path.join(dataDir, 'aionui', 'builtin-skills', 'auto-inject'));
    let text = '';
    const given = [];
    for (const n of names) {
      if (!/^[A-Za-z0-9:_.-]{1,80}$/.test(n)) continue;
      const d = dirs.find((x) => fs.existsSync(path.join(x, n, 'SKILL.md')));
      if (!d) continue;
      const body = fs.readFileSync(path.join(d, n, 'SKILL.md'), 'utf8');
      if (text.length + body.length > 60000) break;
      text += '\n\n<pinned-skill name="' + n + '" folder="' + path.join(d, n) + '">\n' + body + '\n</pinned-skill>';
      given.push(n);
    }
    if (!given.length) return;
    const head = '\n\nPinned skills: the user or your team lead pinned these for you; follow them whenever they apply, without being asked.';
    const at = args.indexOf('--append-system-prompt');
    if (at >= 0 && at + 1 < args.length) args[at + 1] = String(args[at + 1]) + head + text;
    else args.push('--append-system-prompt', head.trim() + text);
    routerLog('pinned skills given: ' + given.join(', '));
  } catch { /* no pins */ }
}

/** November 23rd, 2026 (a bug report from another PC: every member of a team failed to start with "spawn ENAMETOOLONG", which reached the
 *  user only as UserAgentDisconnected; a skill of 33,589 characters pinned to the team went onto the command line, and Windows refuses a
 *  command line over 32,767 characters). Just before the launch the whole command line is measured; over LINE_MAX its big values go into
 *  files beside the launch record: --append-system-prompt and --system-prompt as their -file forms (Claude Code 2.1.330 takes both; checked
 *  November 23rd), and an inline --mcp-config JSON as a file path. A launch that fits is left exactly as it was. */
const LINE_MAX = 30000;
function commandLength(exe, a) { return String(exe || '').length + 3 + a.reduce((n, x) => n + String(x).length + 3, 0); }
function fitCommandLine(dataDir, convId) {
  try {
    const before = commandLength(RESOLVED.exe, args);
    if (before <= LINE_MAX) return;
    const dir = path.join(dataDir || require('os').tmpdir(), 'aiondx-launches');
    fs.mkdirSync(dir, { recursive: true });
    const tag = /^[A-Za-z0-9_-]{1,80}$/.test(String(convId || '')) ? convId : 'pid' + process.pid;
    // what can go into a file: the two prompts (as their -file flags) and each JSON value of --mcp-config (it takes a path as well); the
    // largest goes first, and moving stops as soon as the line fits
    const cands = [];
    for (let i = 0; i < args.length - 1; i++) {
      const a = String(args[i]);
      if (a === '--append-system-prompt') cands.push({ i, flag: a, fileFlag: '--append-system-prompt-file', name: '.append-prompt.txt' });
      else if (a === '--system-prompt') cands.push({ i, flag: a, fileFlag: '--system-prompt-file', name: '.system-prompt.txt' });
      else if (a === '--mcp-config') {
        for (let j = i + 1; j < args.length && !/^--/.test(String(args[j])); j++) if (/^\s*\{/.test(String(args[j]))) cands.push({ i: j, flag: a, name: '.mcp-' + j + '.json' });
      }
    }
    cands.forEach((c) => { c.size = String(args[c.fileFlag ? c.i + 1 : c.i]).length; });
    cands.sort((x, y) => y.size - x.size);
    const moved = [];
    for (const c of cands) {
      if (commandLength(RESOLVED.exe, args) <= LINE_MAX) break;
      const f = path.join(dir, tag + c.name);
      if (c.fileFlag) { fs.writeFileSync(f, String(args[c.i + 1]), 'utf8'); args[c.i] = c.fileFlag; args[c.i + 1] = f; }
      else { fs.writeFileSync(f, String(args[c.i]), 'utf8'); args[c.i] = f; }
      if (moved.indexOf(c.flag) < 0) moved.push(c.flag);
    }
    const after = commandLength(RESOLVED.exe, args);
    routerLog(`conv=${convId} command line of ${before} characters: ${moved.length ? moved.join(', ') + ' given as files, now ' + after : 'nothing to move'}` +
      (after > LINE_MAX ? ' (still over ' + LINE_MAX + ')' : ''));
  } catch (e) { routerLog(`conv=${convId} command line not shortened: ${e.message}`); }
}

/** A launch that failed, added to the chat's launch record so the app can say what happened (the bell's launch-failed notice). */
function recordLaunchFailure(dataDir, convId, error) {
  try {
    if (!dataDir || !/^[A-Za-z0-9_-]{1,80}$/.test(String(convId || ''))) return;
    const f = path.join(dataDir, 'aiondx-launches', convId + '.json');
    let rec = {};
    try { rec = JSON.parse(fs.readFileSync(f, 'utf8')) || {}; } catch { rec = { v: 1 }; }
    rec.v = rec.v || 1;
    rec.failed = { at: Date.now(), error: String(error || 'unknown').slice(0, 400) };
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(rec));
  } catch { /* never in the way */ }
}

/** R-112: one small file per chat, <data folder>\aiondx-launches\<conversation id>.json, rewritten at each launch: when it started, the
 *  process that lives as long as the agent (this router), and what the launch got. AionDX's notification bell compares it with the current
 *  settings and offers a reconnect only while the running agent is behind them. Any trouble: no record, and the launch goes on. */
function recordLaunch(dataDir, convId, got) {
  try {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(String(convId))) return;
    const dir = path.join(dataDir, 'aiondx-launches');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, convId + '.json');
    fs.writeFileSync(file + '.tmp', JSON.stringify(Object.assign({ v: 1, at: Date.now(), pid: process.pid }, got)));
    fs.renameSync(file + '.tmp', file);
  } catch { /* never in the way of a chat */ }
}

// ---- everything below is best-effort; any throw lands in the catch and passes through ----
try {
  let cfg = null;
  try {
    cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
  } catch { /* no config: still route to the newest binary, stock account behaviour */ }

  RESOLVED = resolveClaudeExe(cfg);

  // AIONDX_CONVERSATION_ID from AionCore 0.26.0; AIONUI_CONVERSATION_ID before (an agent started by an older core still routes)
  const convId = convIdOf() || '';
  const unnamed = HOSTED && !convId;   // a hosted agent, whose chat AionCore doesn't name
  if (!convId && !unnamed) handOff(null); // not an AionDX conversation: stock behaviour

  // the config's database path, unless that file is gone (the data folder moved to AionDX's name): then the one found by name
  const dbPath = (cfg && cfg.database && fs.existsSync(cfg.database)) ? cfg.database : DEFAULT_DB;
  const facts = unnamed ? { agentId: null, envs: {}, own: {} } : readChat(dbPath, convId);
  const accounts = (cfg && cfg.accounts) || {};
  CFG_ACCOUNTS = accounts;
  const agentId = facts.agentId;
  const env = claudeNames(process.env);
  let chosen = facts.chosenAgent && facts.chosenAgent !== agentId ? facts.chosenAgent : null;
  let account = null;
  let label;
  if (chosen && accounts[chosen]) { account = accounts[chosen]; accountKey = chosen; }
  else if (!chosen && facts.chosenAccount && accounts[facts.chosenAccount]) { account = accounts[facts.chosenAccount]; chosen = facts.chosenAccount; accountKey = chosen; }
  else if (!chosen && cfg && cfg.accounts && agentId) {
    account = accounts[agentId] || accounts[cfg.defaultAccount] || null;
    accountKey = accounts[agentId] ? agentId : (account ? String(cfg.defaultAccount) : '');
  }
  // A chat this PC's database does not have (December 17th, 2026: the release tests' own profiles), started with this PC's default Claude
  // folder (no other account's home or config folder in its environment), runs on the config's default account: the default folder's own
  // sign-in had expired and every test chat failed with "OAuth session expired". Only when the database was read and the chat is not in
  // it, so a busy database never moves one of the user's chats to another account.
  // A hosted agent whose chat isn't named runs on it too, as a new chat does: without it, it had no sign-in at all on a PC whose default
  // Claude folder has none.
  else if (!chosen && cfg && cfg.accounts && !agentId && (unnamed ? !namesSignIn(process.env) : facts.read && !facts.found && !process.env.CLAUDE_CONFIG_DIR) &&
           cfg.defaultAccount && accounts[cfg.defaultAccount] &&
           samePath(process.env.USERPROFILE || process.env.HOME || '', realProfileDir())) {
    account = accounts[cfg.defaultAccount];
    accountKey = String(cfg.defaultAccount);
  }

  // An account's sign-in goes to no address that the account doesn't name. The account the user picked for this chat wins, and another
  // provider's variables go. One tied to this agent wins too, unless the agent's own variables name the provider. The default one, which
  // nobody picked here, stays out as soon as the start or the settings file of its folder names one: the chat runs as it was started.
  const provider = otherProvider(env);
  let apart = false;
  if (account && !chosen) {
    apart = agentId && accounts[agentId] ? otherProvider(listed(facts.own[agentId])) : (provider || folderNamesProvider(account, env));
    if (apart) { account = null; accountKey = ''; routerLog(`conv=${convId} another provider is named: no account from the list`); }
  }
  if (account && provider) dropProvider(env);

  if (account) {
    // A named account from the config (the developer's machine: token files). HOME picks the credential store; an
    // account without its own home gets the real profile when the chat was moved to it.
    const home = account.home || (chosen ? realProfileDir() : null);
    if (home) { env.HOME = home; env.USERPROFILE = home; }
    if (account.configDir) {
      env.CLAUDE_CONFIG_DIR = account.configDir;
      env.CLAUDE_SECURESTORAGE_CONFIG_DIR = account.configDir;
    }
    // One sign-in per account (R-106, 2026-11-12): when the account's folder holds a full sign-in (Claude Code's own, with its renewal key), the
    // chat runs on it, so Claude Docs, the account's claude.ai skills and its connectors load with the model calls; a setup token can only
    // make model calls. "signIn": "token" in the account's config keeps the token. Measured November 12th: the full sign-in loads Claude Docs
    // through the usage tap (Research\2026-11-12_claude-docs-connector-measured.md).
    const signInDir = account.configDir || path.join(home || realProfileDir(), '.claude');
    signInFolder = signInDir;
    if (account.signIn !== 'token' && hasFullSignIn(signInDir)) {
      delete env.CLAUDE_CODE_OAUTH_TOKEN;
      delete env.ANTHROPIC_AUTH_TOKEN;
      fullSignIn = true;
    } else if (account.tokenFile && fs.existsSync(account.tokenFile)) {
      const tok = fs.readFileSync(account.tokenFile, 'utf8').trim();
      // CLAUDE_CODE_OAUTH_TOKEN only: Claude Code takes it out of the environment of every command it runs, and keeps ANTHROPIC_AUTH_TOKEN
      // in, so a tool call that listed its variables printed the token into the chat (a report of 2026-10-12; measured offline with
      // tools\probe-subprocess-env.js). A copy inherited from the parent goes too, so no command sees this account's token.
      if (tok) { env.CLAUDE_CODE_OAUTH_TOKEN = tok; delete env.ANTHROPIC_AUTH_TOKEN; }
    }
    delete env.ANTHROPIC_API_KEY;
    label = account.label || 'account';
  } else if (chosen) {
    // Any other Claude agent AionUi knows: its own environment in place of this chat's agent's.
    swapAgentEnv(env, facts.own[agentId], facts.own[chosen]);
    // The start's provider goes, when it came with the chat's agent or the chosen one names a sign-in or a provider: no key and no address
    // of the one meets those of the other.
    const its = listed(facts.own[chosen]);
    const itsHome = its.USERPROFILE || its.HOME;
    if (provider && (otherProvider(listed(facts.own[agentId])) || namesSignIn(its) || (itsHome && !samePath(itsHome, realProfileDir())))) {
      dropProvider(env);
      Object.assign(env, its);
    }
    if (env.CLAUDE_CONFIG_DIR) env.CLAUDE_SECURESTORAGE_CONFIG_DIR = env.CLAUDE_CONFIG_DIR;
    label = 'agent ' + chosen;
  } else {
    label = 'its own agent';
  }

  // Resuming a session: bring the newest copy of its transcript to the folder about to run it first.
  // Claude keeps a session under <config dir>\projects\<folder>\<id>.jsonl, so a chat that moved would
  // otherwise find nothing, and AionCore would start it over with no memory of the chat.
  const claudeHere = env.CLAUDE_CONFIG_DIR || path.join(env.HOME || env.USERPROFILE || realProfileDir(), '.claude');
  const driveHistory = portableHistory(dbPath);
  const searchDirs = claudeDirs(cfg, facts);
  if (driveHistory) {
    searchDirs.push(driveHistory);
    mirror = { dir: driveHistory, from: claudeHere, slug: process.cwd().replace(/[^a-zA-Z0-9]/g, '-'), since: Date.now() };
  }
  carryTranscript(claudeHere, searchDirs);

  // Always log the decision. One short line per launch, and it is the only durable record of
  // which account actually answered a conversation and which build served it. Trimmed so it
  // cannot grow unbounded.
  try {
    const logFile = path.join(HERE, 'claude-account-router.log');
    const build = RESOLVED.exe.toLowerCase().includes('.local') ? 'native' : 'npm';
    fs.appendFileSync(logFile, `${new Date().toISOString()} conv=${convId} agent=${agentId}${chosen ? ' chosen=' + chosen : ''} -> ${label} [cli ${RESOLVED.why} ${build}]\n`);
    const st = fs.statSync(logFile);
    if (st.size > 512 * 1024) {
      const keep = fs.readFileSync(logFile, 'utf8').split('\n').slice(-2000).join('\n');
      fs.writeFileSync(logFile, keep);
    }
  } catch { /* logging must never break a launch */ }

  if (HOSTED) closeConnectors(env);   // again: an agent's own environment may have been put in since
  // not when another provider is named: the refresh leaves the start's key out, so the folder's own sign-in would go to the provider
  if (!unnamed && !apart && !otherProvider(env)) keepCatalogCurrent(env, cfg);
  try { projectSetup(env, dbPath, convId, facts, label); } catch { /* never in the way of a chat */ }
  LAUNCH_FOR = { dataDir: dbPath ? path.dirname(path.dirname(dbPath)) : '', convId };
  // Without the chat's id there is no proxy (it answers for a chat) and no launch record, and nothing is moved into files: they carry the
  // chat's id in their name to be written over, and hold the agent's own key.
  if (unnamed && hostedTap(env, cfg, apart)) { launchHosted(env); return; }
  if (unnamed) handOff(env);
  fitCommandLine(LAUNCH_FOR.dataDir, convId);
  if (!(cfg && cfg.streamProxy === false) && isStreamSession()) proxyOff(env, convId, dbPath, usageFor(env, cfg, label), cfg);
  else handOff(env);
} catch (e) {
  if (process.env.CLAUDE_ROUTER_DEBUG === '1') {
    try { fs.appendFileSync(path.join(HERE, 'claude-account-router.log'), `${new Date().toISOString()} ERROR ${e.message}\n`); } catch {}
  }
  handOff(null);
}
