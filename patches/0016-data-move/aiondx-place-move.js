#!/usr/bin/env node
'use strict';
/**
 * aiondx-place-move.js - a chat, a team (or several) kept where the user chooses (R-130, November 15th, 2026; the user: "users should be
 * able to tick any active team, conversation, or group and move any of them to a different drive", "the user should also be able to
 * specify a specific location for these chats as well ... though that should be the default", "if a chat loads as missing from a drive
 * or expected location, a user should be able to designate where the chat that goes there is").
 *
 * A chat is three things: its rows in AionDX's chats database, its working folder, and its agent's history (Claude Code: a folder named
 * after the working folder's path; other agents likewise). A chat placed somewhere is a package folder there:
 *   <place>\<name> (<id8>)\aiondx-chat.json   what it is: kind, ids, names, where each working folder sits in the package, when written
 *                          \aiondx-chat.db     its rows (the chat's, or the team's and every member's), for another PC to bring in
 *                          \workspace\         the working folder (a team: workspace\ for the team, members\<n>\ for a member's own)
 *                          \agents\            Claude Code's history, only where another PC can bring the package in (sharedPlace)
 * and the drive's root gets AionDX-chats.json listing the packages on it, so AionDX on another PC finds them.
 *
 * Run by AionDX's main process with its bundled Node (it has node:sqlite), hidden, while AionDX stays open; the chat's agent must not be
 * running (AionDX stops it first). Commands (args as JSON in --json-file):
 *   move   { items: [{ kind: "c"|"t", id }], to: <place folder> }      each item into its package under <to>
 *   back   { items: [...] }                                             each placed item back to where it was before it was first moved
 *   relink { item, to: <folder> }                                       the package (or working folder) is at <folder> now: use it from there
 *   export { items: [...] }                                             the rows into each package (kept current while the chat lives there)
 *   import { package: <folder> }                                        a package another PC wrote: its chat (or team) into this database
 *   tidy   { items?: [...] }                                           packages made before November 16th, 2026: their working folders
 *                                                                       get their own names back (AionUi listed "workspace" ones under Projects);
 *                                                                       with no items, chats marked with a gone team are cleared (R-176)
 *   rename { items: [...] }                                             each package's folder named after its chat or team now (R-176)
 *   undo   { journal: <file> }                                          a move undone from its journal
 *   status {}                                                           every chat and team: its working folder, whether it is there, placed
 * Common: --db <chats database> --home <user folder> --work <folder for journals and backups>. Prints one JSON line; exit 0 ok, 1 refused
 * or failed (and undone), 2 failed and not fully undone. Only counts, ids and paths are logged; no message text.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };

// ---------------------------------------------------------------- paths and text
const SEPS = ['\\', '\\\\', '/'];
/** A folder's path in the three spellings rows hold it in (plain, JSON-escaped, forward slashes), each with the separator after it, and the
 *  path alone at the end of a value: only that folder and what is inside it match, never a neighbour whose name starts the same way. */
function spellings(p) { const a = [p, p.replace(/\\/g, '\\\\'), p.replace(/\\/g, '/')]; return a.map((s, i) => [s + SEPS[i], s]); }
function swapPairs(oldP, newP) { const o = spellings(oldP), n = spellings(newP); return o.map((x, i) => [x, n[i]]); }
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Text with each old folder path rewritten to its new one, in every spelling and letter case; a path at the very end of a quoted value too. */
function rewrite(text, pairs) {
  let u = String(text);
  for (const [o, n] of pairs) for (const [[oSep, oBare], [nSep, nBare]] of swapPairs(o, n)) {
    u = u.replace(new RegExp(reEsc(oSep), 'gi'), () => nSep);
    u = u.replace(new RegExp(reEsc(oBare) + '(?=["\'\\s,}\\]]|$)', 'gi'), () => nBare);
  }
  return u;
}
function holds(text, pairs) { const low = String(text).toLowerCase(); return pairs.some(([o]) => spellings(o).some(([s, b]) => low.includes(s.toLowerCase()) || low.includes(b.toLowerCase()))); }
function mangle(p) { return p.replace(/[^A-Za-z0-9]/g, '-'); }   // how Claude Code names a project folder
const sameVolume = (a, b) => path.parse(path.resolve(a)).root.toLowerCase() === path.parse(path.resolve(b)).root.toLowerCase();
function safeName(s) { return String(s || 'Chat').replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 60) || 'Chat'; }
function exists(p) { try { fs.accessSync(p); return true; } catch { return false; } }
function inside(child, parent) { const r = path.relative(path.resolve(parent), path.resolve(child)); return !!r && !r.startsWith('..') && !path.isAbsolute(r); }
function stamp() { return new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-') + '-' + crypto.randomBytes(2).toString('hex'); }
/** Every file under a folder: count and bytes (to check a copy). */
function tally(dir) { let files = 0, bytes = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else { files++; bytes += fs.statSync(p).size; } } }; if (exists(dir)) walk(dir); return { files, bytes }; }

// ---------------------------------------------------------------- the database
function openDb(file, readOnly) { const { DatabaseSync } = require('node:sqlite'); return new DatabaseSync(file, { readOnly: !!readOnly, timeout: 60000 }); }
function tableCols(db, t) { try { return db.prepare('PRAGMA table_info("' + t + '")').all(); } catch { return []; } }
function hasTable(db, t) { return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t); }
/** The rows of a chat or a team: { table: [rows] } by the tables AionCore keeps them in. */
const CONV_TABLES = [['conversations', 'id'], ['messages', 'conversation_id'], ['acp_session', 'conversation_id'], ['conversation_assistant_snapshots', 'conversation_id'], ['conversation_artifacts', 'conversation_id']];
const TEAM_TABLES = [['teams', 'id'], ['mailbox', 'team_id'], ['team_tasks', 'team_id']];
function itemInfo(db, item) {
  if (item.kind === 't') {
    const t = db.prepare('SELECT * FROM teams WHERE id = ?').get(item.id);
    if (!t) throw new Error('No team ' + item.id + '.');
    let agents = [];
    try { agents = JSON.parse(t.agents || '[]'); } catch { agents = []; }
    const convIds = agents.map((a) => a && a.conversation_id).filter(Boolean);
    return { kind: 't', id: t.id, name: t.name || 'Team', team: t, convIds, agents };
  }
  const c = db.prepare('SELECT id, name FROM conversations WHERE id = ?').get(item.id);
  if (!c) throw new Error('No chat ' + item.id + '.');
  return { kind: 'c', id: c.id, name: c.name || 'Chat', convIds: [c.id] };
}
function workspaceOf(db, convId) {
  const r = db.prepare('SELECT extra FROM conversations WHERE id = ?').get(convId);
  try { const e = JSON.parse((r && r.extra) || '{}'); return typeof e.workspace === 'string' && e.workspace ? e.workspace : null; } catch { return null; }
}
/** The item's rows in every table it has, for the package and for a backup. */
function itemRows(db, info) {
  const out = {};
  const ids = info.convIds;
  for (const [t, col] of CONV_TABLES) {
    if (!hasTable(db, t) || !ids.length) continue;
    out[t] = db.prepare('SELECT * FROM "' + t + '" WHERE "' + col + '" IN (' + ids.map(() => '?').join(',') + ')').all(...ids);
  }
  if (info.kind === 't') for (const [t, col] of TEAM_TABLES) if (hasTable(db, t)) out[t] = db.prepare('SELECT * FROM "' + t + '" WHERE "' + col + '" = ?').all(info.id);
  return out;
}
/** The item's rows with every old folder path rewritten to its new one (text columns only); returns how many values changed. */
function rewriteRows(db, info, pairs, journal) {
  let changed = 0;
  // a scheduled task tied to a chat keeps its own copy of the chat's folder (agent_config): it follows the chat (R-179, December 17th, 2026:
  // "Holiday price check" still named a folder its chat had left, and Run now was refused). Rewritten here only: a task is this PC's, and
  // is not written into the package, so it never runs on two PCs.
  const tables = CONV_TABLES.concat(info.kind === 't' ? TEAM_TABLES : [], [['cron_jobs', 'conversation_id']]);
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const [t, col] of tables) {
      if (!hasTable(db, t)) continue;
      const cols = tableCols(db, t);
      const pk = (cols.find((c) => c.pk) || {}).name || 'rowid';
      const text = cols.filter((c) => /CHAR|TEXT|CLOB|JSON|^$/i.test(c.type || '')).map((c) => c.name);
      const keyVals = t === 'teams' || col === 'team_id' ? [info.id] : info.convIds;
      if (!keyVals.length) continue;
      const rows = db.prepare('SELECT "' + pk + '" AS __pk, ' + text.map((c) => '"' + c + '"').join(',') + ' FROM "' + t + '" WHERE "' + col + '" IN (' + keyVals.map(() => '?').join(',') + ')').all(...keyVals);
      for (const r of rows) for (const c of text) {
        const v = r[c];
        if (typeof v !== 'string' || !holds(v, pairs)) continue;
        const u = rewrite(v, pairs);
        if (u === v) continue;
        db.prepare('UPDATE "' + t + '" SET "' + c + '" = ? WHERE "' + pk + '" = ?').run(u, r.__pk);
        // the old value is kept only when rewriting the paths back would not give it exactly (rare): a journal holds ids and paths, not
        // message text (November 17th, 2026: relink journals held 15,552 old values, tool output and replies, kept for good)
        if (journal) journal.rows.push(rewrite(u, inversePairs(pairs)) === v ? { t, pk, id: r.__pk, c, p: journalPairs(journal, pairs) } : { t, pk, id: r.__pk, c, v });
        changed++;
      }
    }
    changed += rebindProjects(db, { convs: info.convIds, teams: info.kind === 't' ? [info.id] : [] }, journal, pairs);
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch { /* none */ } throw e; }
  return changed;
}

/** AionCore's project record of a chat's or team's working folder follows it when the folder moves. Each chat and team is bound to a
 *  project whose workspace entry names a folder (conversations and teams: project_id, folder_id; AionCore's folders and project_explorer).
 *  A move rewrote the chat's paths but not that record, so it kept naming the old folder: AionCore could not watch the folder ("fs
 *  subscribe: target mount failed ... neither a file nor a directory", December 17th, 2026: 18 chats here), and a file attached from the
 *  Files panel resolved against a folder that was gone. A chat or team whose bound folder is gone (or is one this move just left) and whose
 *  working folder is there is pointed at that folder's record when AionCore has one; otherwise its binding is cleared and AionCore makes
 *  the record itself the next time it reads it (its own lazy bind, the same one a chat made before projects existed goes through).
 *  ids: the chats and teams to look at (all of them when null); pairs: the folders a move just left; returns how many were rebound. */
function rebindProjects(db, ids, journal, pairs) {
  if (!hasTable(db, 'folders') || !hasTable(db, 'project_explorer')) return 0;
  const { fileURLToPath, pathToFileURL } = require('url');
  const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
  const uriPath = (u) => { try { return u ? fileURLToPath(u) : ''; } catch { return ''; } };
  const left = (b) => (pairs || []).some(([o]) => normDir(b) === normDir(o) || inside(b, o));
  const find = db.prepare("SELECT pe.project_id, pe.folder_id FROM folders f JOIN project_explorer pe ON pe.folder_id = f.folder_id AND pe.role = 'workspace' " +
    'AND pe.owner_user_id = ? WHERE lower(f.resource_canonical) = lower(?) LIMIT 1');
  let n = 0;
  for (const [t, wsOf] of [['conversations', (r) => { try { return String((JSON.parse(r.extra || '{}') || {}).workspace || ''); } catch { return ''; } }], ['teams', (r) => String(r.workspace || '')]]) {
    if (!hasTable(db, t)) continue;
    const cols = tableCols(db, t).map((c) => c.name);
    if (!cols.includes('project_id') || !cols.includes('folder_id')) continue;
    const keys = ids ? (t === 'teams' ? ids.teams : ids.convs) || [] : null;
    if (keys && !keys.length) continue;
    const rows = db.prepare('SELECT x.id, x.user_id, x.' + (t === 'teams' ? 'workspace' : 'extra') + ', x.project_id, x.folder_id, f.resource_uri AS uri FROM "' + t + '" x ' +
      'LEFT JOIN folders f ON f.folder_id = x.folder_id' + (keys ? ' WHERE x.id IN (' + keys.map(() => '?').join(',') + ')' : '')).all(...(keys || []));
    for (const r of rows) {
      const ws = wsOf(r);
      if (!ws || !isDir(ws)) continue;                  // nothing there to bind to
      const bound = r.project_id ? uriPath(r.uri) : '';
      if (bound && normDir(bound) === normDir(ws)) continue;
      if (bound && isDir(bound) && !left(bound)) continue;   // a folder that is there: a project chosen on purpose stays
      let hit = null;
      try { hit = find.get(r.user_id, pathToFileURL(path.resolve(ws).replace(/[\\/]+$/, '')).href); } catch { hit = null; }
      // not bound (a move cleared it): bound only to a record that is there. AionCore's own bind would make a second project for a folder
      // that already has one under AionDX's data folder, which its one-workspace-per-folder rule refuses, and the chat would stay unbound.
      if (!r.project_id && !hit) continue;
      const pid = hit ? hit.project_id : null, fid = hit ? hit.folder_id : null;
      if (pid === r.project_id && fid === r.folder_id) continue;
      db.prepare('UPDATE "' + t + '" SET project_id = ?, folder_id = ? WHERE id = ?').run(pid, fid, r.id);
      if (journal) journal.rows.push({ t, pk: 'id', id: r.id, c: 'project_id', v: r.project_id }, { t, pk: 'id', id: r.id, c: 'folder_id', v: r.folder_id });
      n++;
    }
  }
  return n;
}

// ---------------------------------------------------------------- agents' history (Claude Code's folders, and other agents' files)
function claudeDirs(home, db) {
  const dirs = new Set();
  try { for (const n of fs.readdirSync(home)) if (/^\.claude(-[A-Za-z0-9_]+)?$/.test(n) && !/imported|backup|\.bak/i.test(n)) dirs.add(path.join(home, n)); } catch { /* no listing */ }
  try { for (const r of db.prepare("SELECT env FROM agent_metadata WHERE env LIKE '%CLAUDE_CONFIG_DIR%'").all()) { try { const e = JSON.parse(r.env); if (e && e.CLAUDE_CONFIG_DIR) dirs.add(path.resolve(e.CLAUDE_CONFIG_DIR)); } catch { /* not JSON */ } } } catch { /* no table */ }
  return [...dirs].filter((d) => exists(path.join(d, 'projects')) || exists(d));
}
/** Claude Code's history folders of a working folder: renamed to the new folder's name in every Claude config folder. */
function moveClaudeHistory(dirs, oldWs, newWs, journal) {
  let n = 0;
  for (const d of dirs) {
    const from = path.join(d, 'projects', mangle(oldWs)), to = path.join(d, 'projects', mangle(newWs));
    if (from === to || !exists(from)) continue;
    if (exists(to)) { journal.notes.push('history folder already at the new name: ' + to); continue; }
    fs.renameSync(from, to);
    journal.steps.push({ kind: 'rename', from, to });
    n++;
  }
  return n;
}
const AGENT_FILE = /\.(json|jsonl|md|txt|toml|ya?ml|ini|cfg|conf)$/i;
const AGENT_SKIP = /^(node_modules|cache|caches|Cache|logs?|tmp-.*|extensions|\.git|bin|backups?|imported.*)$/i;
/** Other agents (Codex, Gemini CLI and the rest) that name a working folder in their files or folder names: rewritten or renamed. Bounded. */
function moveOtherHistory(home, pairs, journal, budgetMs) {
  const t0 = Date.now();
  let files = 0, dirs = 0;
  const backupDir = path.join(journal.dir, 'agents');
  const names = new Map();
  const hash = (alg, s) => crypto.createHash(alg).update(s).digest('hex');
  for (const [o, n] of pairs) for (const f of [mangle, (s) => mangle(s).toLowerCase(), (s) => hash('sha256', s), (s) => hash('sha256', s.toLowerCase()), (s) => hash('sha256', s.replace(/\\/g, '/')), (s) => hash('md5', s), (s) => hash('sha1', s)]) { const a = f(o), b = f(n); if (a !== b) names.set(a, b); }
  const roots = [];
  try { for (const e of fs.readdirSync(home, { withFileTypes: true })) if (e.isDirectory() && /^\.(codex|gemini|qwen|opencode|cursor|devin|goose|kiro|amp|continue|crush|iflow|auggie|droid|qoder|kimi)/i.test(e.name)) roots.push(path.join(home, e.name)); } catch { /* none */ }
  for (const f of ['.claude.json']) if (exists(path.join(home, f))) roots.push(path.join(home, f));
  for (const d of fs.readdirSync(home, { withFileTypes: true }).filter((e) => e.isDirectory() && /^\.claude(-[A-Za-z0-9_]+)?$/.test(e.name))) roots.push(path.join(home, d.name));
  const doFile = (p) => {
    let st; try { st = fs.statSync(p); } catch { return; }
    if (st.size > 50 * 1048576) return;
    let text; try { text = fs.readFileSync(p, 'utf8'); } catch { return; }
    if (!holds(text, pairs)) return;
    const u = rewrite(text, pairs);
    if (u === text) return;
    if (/\.json$/i.test(p)) { try { JSON.parse(text); try { JSON.parse(u); } catch { journal.notes.push('would no longer parse: ' + p); return; } } catch { /* was not JSON */ } }
    fs.mkdirSync(backupDir, { recursive: true });
    const bk = path.join(backupDir, files + '-' + path.basename(p) + '.before');
    fs.writeFileSync(bk, text);
    fs.writeFileSync(p + '.aiondx-tmp', u);
    fs.renameSync(p + '.aiondx-tmp', p);
    try { fs.utimesSync(p, st.atime, st.mtime); } catch { /* a nicety */ }
    journal.steps.push({ kind: 'file', file: p, backup: bk });
    files++;
  };
  const walk = (dir, depth, isClaude) => {
    if (Date.now() - t0 > budgetMs || depth > 6) return;
    let es; try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (AGENT_SKIP.test(e.name) || (isClaude && depth === 0 && e.name === 'projects')) continue;
        let q = p;
        if (!isClaude && names.has(e.name) && !exists(path.join(dir, names.get(e.name)))) { const to = path.join(dir, names.get(e.name)); fs.renameSync(p, to); journal.steps.push({ kind: 'rename', from: p, to }); dirs++; q = to; }
        walk(q, depth + 1, isClaude);
      } else if (AGENT_FILE.test(e.name)) doFile(p);
    }
  };
  for (const r of roots) {
    let st; try { st = fs.statSync(r); } catch { continue; }
    if (st.isFile()) doFile(r); else walk(r, 0, /\.claude/i.test(path.basename(r)));
  }
  return { files, dirs };
}

// ---------------------------------------------------------------- folders
/** A folder moved: renamed on the same drive; copied, checked and the old one kept until commit, on another. */
function moveFolder(from, to, journal) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  if (exists(to)) throw new Error('Something is already at ' + to + '.');
  if (!exists(from)) { fs.mkdirSync(to, { recursive: true }); journal.steps.push({ kind: 'mkdir', dir: to }); return 'made'; }
  if (sameVolume(from, to)) { fs.renameSync(from, to); journal.steps.push({ kind: 'rename', from, to }); return 'renamed'; }
  const before = tally(from);
  fs.cpSync(from, to, { recursive: true, preserveTimestamps: true, errorOnExist: true, force: false });
  journal.steps.push({ kind: 'copy', from, to });
  const after = tally(to);
  if (after.files !== before.files || after.bytes !== before.bytes) throw new Error('The copy of ' + from + ' does not match it (' + after.files + ' of ' + before.files + ' files).');
  journal.removeAfter.push(from);   // the old one goes once everything else has worked
  return 'copied';
}

// ---------------------------------------------------------------- the journal (undo)
/** Journals of finished commands go after 30 days (they hold ids and paths; Undo of the last move uses its journal). */
function pruneJournals(work) {
  const root = path.join(work, 'place-move');
  let names = [];
  try { names = fs.readdirSync(root); } catch { return; }
  const old = Date.now() - 30 * 86400000;
  for (const n of names) {
    const d = path.join(root, n);
    try {
      if (fs.statSync(d).mtimeMs > old) continue;
      const j = readJson(path.join(d, 'journal.json'));
      if (j && j.state !== 'done' && j.state !== 'undone' && j.state !== 'imported') continue;
      fs.rmSync(d, { recursive: true, force: true });
    } catch { /* next time */ }
  }
}
function newJournal(work, cmd) {
  pruneJournals(work);
  const dir = path.join(work, 'place-move', stamp());
  fs.mkdirSync(dir, { recursive: true });
  return { dir, file: path.join(dir, 'journal.json'), cmd, steps: [], rows: [], notes: [], removeAfter: [], state: 'started', save() { fs.writeFileSync(this.file, JSON.stringify({ cmd: this.cmd, state: this.state, steps: this.steps, rows: this.rows, pairSets: this.pairSets || [], notes: this.notes, removeAfter: this.removeAfter, info: this.info || null }, null, 1)); } };
}
function inversePairs(pairs) { return pairs.map(([o, n]) => [n, o]); }
/** The journal's index of this set of path pairs (kept once, for every row it rewrote). */
function journalPairs(journal, pairs) {
  journal.pairSets = journal.pairSets || [];
  const key = JSON.stringify(pairs);
  let i = journal.pairSets.findIndex((p) => JSON.stringify(p) === key);
  if (i < 0) { journal.pairSets.push(pairs); i = journal.pairSets.length - 1; }
  return i;
}
/** Undo the steps of a journal, newest first; the rows' old values back (the paths rewritten back, or the value kept). */
function undoJournal(j, db) {
  const left = [];
  if (j.rows && j.rows.length && db) {
    try {
      db.exec('BEGIN IMMEDIATE');
      for (const r of j.rows.slice().reverse()) {
        let v = r.v;
        if (v === undefined) {
          const cur = db.prepare('SELECT "' + r.c + '" AS v FROM "' + r.t + '" WHERE "' + r.pk + '" = ?').get(r.id);
          if (!cur || typeof cur.v !== 'string') continue;
          v = rewrite(cur.v, inversePairs((j.pairSets || [])[r.p] || []));
        }
        db.prepare('UPDATE "' + r.t + '" SET "' + r.c + '" = ? WHERE "' + r.pk + '" = ?').run(v, r.id);
      }
      db.exec('COMMIT');
    } catch (e) { try { db.exec('ROLLBACK'); } catch { /* none */ } left.push('rows: ' + e.message); }
  }
  for (const s of (j.steps || []).slice().reverse()) {
    try {
      if (s.kind === 'rename') fs.renameSync(s.to, s.from);
      else if (s.kind === 'copy') { if (!exists(s.from)) fs.cpSync(s.to, s.from, { recursive: true, preserveTimestamps: true }); fs.rmSync(s.to, { recursive: true, force: true }); }   // the original was removed once the move was done: copied back first
      else if (s.kind === 'saved') fs.cpSync(s.saved, s.file, { recursive: true, preserveTimestamps: true });
      else if (s.kind === 'rmdir') fs.mkdirSync(s.dir, { recursive: true });
      else if (s.kind === 'index') indexOnDrive(s.pkg, { id: s.id, kind: s.ikind, name: s.name }, !s.remove);
      else if (s.kind === 'mkdir') fs.rmSync(s.dir, { recursive: true, force: true });
      else if (s.kind === 'file') fs.copyFileSync(s.backup, s.file);
      else if (s.kind === 'write') { if (s.backup && exists(s.backup)) fs.copyFileSync(s.backup, s.file); else fs.rmSync(s.file, { force: true }); }
    } catch (e) { left.push(s.kind + ' ' + (s.from || s.file || s.dir || s.to) + ': ' + e.message); }
  }
  return left;
}

// ---------------------------------------------------------------- packages
const MANIFEST = 'aiondx-chat.json', ROWS = 'aiondx-chat.db', DRIVE_INDEX = 'AionDX-chats.json';
function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }
/** Where each working folder of an item goes in its package: the first (a chat's, or a team's) is workspace\, others members\<n>\. */
function packageLayout(db, info, pkg, homeMap) {
  const map = [];   // [{ convId, old, rel }]
  const seen = new Map();
  const teamWs = info.kind === 't' && info.team.workspace ? info.team.workspace : null;
  const teamRel = ownName((homeMap && homeMap._team) || teamWs);
  if (teamWs) seen.set(teamWs.toLowerCase(), teamRel);
  let k = 0;
  for (const id of info.convIds) {
    const ws = workspaceOf(db, id);
    if (!ws) continue;
    let rel = seen.get(ws.toLowerCase());
    if (!rel) {
      rel = !teamWs && !seen.size ? ownName((homeMap && homeMap[id]) || ws) : path.join('members', String(++k) + ' ' + safeName((info.agents || []).find((a) => a.conversation_id === id) ? (info.agents.find((a) => a.conversation_id === id).name) : id.slice(0, 8)));
      seen.set(ws.toLowerCase(), rel);
    }
    map.push({ convId: id, old: ws, rel });
  }
  if (teamWs) map.push({ convId: null, old: teamWs, rel: teamRel });
  void pkg;
  return map;
}
/** The rows of an item into its package's database (a fresh file swapped in), and its manifest. */
/** group: the name of the item's sidebar group on this PC (null: none); undefined keeps what the manifest had. */
function exportRows(db, info, pkg, layout, homeOf, userHome, group, op) {
  const prev = readJson(path.join(pkg, MANIFEST)) || {};
  const shared = sharedPlace(pkg, prev);
  if (userHome && shared) exportHistory(db, userHome, pkg, layout);
  const rows = itemRows(db, info);
  // a chat's assistant snapshot points at an assistant record this PC made (November 16th, 2026: another PC has none, so every chat
  // was refused there with "FOREIGN KEY constraint failed"): those records go with it, for the other PC to add when it lacks them
  const defIds = [...new Set((rows.conversation_assistant_snapshots || []).map((r) => r.assistant_definition_id).filter(Boolean))];
  if (defIds.length && hasTable(db, 'assistant_definitions')) rows.assistant_definitions = defIds.map((id) => db.prepare('SELECT * FROM assistant_definitions WHERE id = ?').get(id)).filter(Boolean);
  // the custom agents the item runs on (November 17th, 2026: every chat ran on "Claude Code (Office)", which the other PC did not have, so
  // none could have answered there): their records go with it, every secret and local check left out
  const agents = agentRowsFor(db, rows);
  if (agents.length) rows.agent_metadata = agents;
  const tmp = path.join(pkg, ROWS + '.tmp');
  fs.rmSync(tmp, { force: true });
  const out = openDb(tmp, false);
  try {
    // the tables come over with their foreign keys (conversations to users, and so on), but not the tables those point at: the package
    // holds this item's rows only, so its keys are not enforced (the 0.28.0 live test: "no such table: main.users")
    out.exec('PRAGMA foreign_keys = OFF');
    out.exec('BEGIN');
    for (const [t, list] of Object.entries(rows)) {
      const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(t);
      if (!sql || !sql.sql) continue;
      out.exec(sql.sql.replace(/^CREATE TABLE\s+(IF NOT EXISTS\s+)?/i, 'CREATE TABLE IF NOT EXISTS '));
      if (!list.length) continue;
      const cols = Object.keys(list[0]);
      const ins = out.prepare('INSERT INTO "' + t + '" (' + cols.map((c) => '"' + c + '"').join(',') + ') VALUES (' + cols.map(() => '?').join(',') + ')');
      for (const r of list) ins.run(...cols.map((c) => r[c]));
    }
    out.exec('COMMIT');
  } finally { out.close(); }
  fs.renameSync(tmp, path.join(pkg, ROWS));
  const version = localVersion(db, info);
  const at = Date.now();
  const archived = (rows.conversations || []).length > 0 && (info.kind === 't' ? !!((rows.teams || [])[0] || {}).archived_at : (rows.conversations || []).every((c) => !!c.archived_at));
  // who wrote the package when: the newest 20 writes (exportedBy alone lost the first PC's name the first time another PC wrote it)
  const history = (Array.isArray(prev.history) ? prev.history : (prev.exportedAt ? [{ op: 'export', by: prev.exportedBy || null, at: prev.exportedAt, version: prev.version || null }] : []))
    .concat([{ op: op || 'export', by: os.hostname(), at, version }]).slice(-20);
  const manifest = { format: 1, kind: info.kind, id: info.id, name: info.name, convIds: info.convIds,
    workspaces: layout.map((l) => ({ convId: l.convId, rel: l.rel, path: path.join(pkg, l.rel) })),
    home: homeOf || prev.home || {},
    group: group !== undefined ? (group || null) : (prev.group || null),
    // where Claude's history is: in this package's agents folder, or only in this PC's Claude folders
    agentHistory: shared ? 'package' : 'pc', otherPc: writtenElsewhere(prev) || undefined,
    archived, version, exportedAt: at, exportedBy: os.hostname(), history };
  fs.writeFileSync(path.join(pkg, MANIFEST), JSON.stringify(manifest, null, 1));
  return manifest;
}
/** The stamp packages were written with before November 19th, 2026: its chats' last change and message counts. Still read, so an
 *  update of AionDX does not take every package for changed (a whole package rewritten, or a copy of a chat made on the next import). */
function localVersionOld(db, info) {
  const ids = info.convIds;
  if (!ids.length) return '0';
  const q = (sql) => { try { return db.prepare(sql.replace('@ids', ids.map(() => '?').join(','))).get(...ids); } catch { return {}; } };
  const a = q('SELECT MAX(updated_at) AS u, COUNT(*) AS n FROM conversations WHERE id IN (@ids)');
  const b = q('SELECT MAX(created_at) AS m, COUNT(*) AS n FROM messages WHERE conversation_id IN (@ids)');
  return [a.u || 0, a.n || 0, b.m || 0, b.n || 0].join('.');
}
/** The agent ids an item's rows name: each chat's own, its session's, its assistant snapshot's, and a team's members' ("bare:<id>"). */
function agentIdsOf(rows) {
  const ids = new Set();
  for (const c of rows.conversations || []) { try { const e = JSON.parse(c.extra || '{}'); if (e.agent_id) ids.add(String(e.agent_id)); } catch { /* none */ } }
  for (const r of rows.acp_session || []) if (r.agent_id) ids.add(String(r.agent_id));
  for (const r of rows.conversation_assistant_snapshots || []) if (r.agent_id) ids.add(String(r.agent_id));
  for (const t of rows.teams || []) { let a = []; try { a = JSON.parse(t.agents || '[]'); } catch { /* none */ } for (const m of a) { const id = m && (m.assistant_id || ''); if (/^bare:/.test(id)) ids.add(id.slice(5)); } }
  return [...ids];
}
const AGENT_SECRET_COLS = ['env', 'env_override', 'command_override', 'last_check_status', 'last_check_kind', 'last_check_error_code', 'last_check_error_message',
  'last_check_guidance', 'last_check_latency_ms', 'last_check_at', 'last_success_at', 'last_failure_at'];
/** Those agents' custom records, with nothing secret or local in them (env, overrides, the last check). Built-in agents are on every PC. */
function agentRowsFor(db, rows) {
  if (!hasTable(db, 'agent_metadata')) return [];
  const cols = new Set(tableCols(db, 'agent_metadata').map((c) => c.name));
  const out = [];
  for (const id of agentIdsOf(rows)) {
    const a = db.prepare("SELECT * FROM agent_metadata WHERE agent_id = ? AND agent_source = 'custom' ORDER BY (user_id IS NULL) LIMIT 1").get(id);
    if (!a) continue;
    const r = Object.assign({}, a);
    for (const c of AGENT_SECRET_COLS) if (cols.has(c)) r[c] = c === 'env' ? '{}' : null;
    out.push(r);
  }
  return out;
}
/** A package's custom agents into this database, for the owner, where none with that id is there for them yet. Never replaces one. */
function addAgents(db, agents, owner) {
  const added = [];
  if (!agents.length || !hasTable(db, 'agent_metadata')) return added;
  const have = new Set(tableCols(db, 'agent_metadata').map((c) => c.name));
  for (const a0 of agents) {
    if (!a0 || !a0.agent_id) continue;
    if (db.prepare('SELECT 1 FROM agent_metadata WHERE agent_id = ? AND (user_id IS NULL OR user_id = ?)').get(a0.agent_id, owner)) continue;
    const a = Object.assign({}, a0, { user_id: owner, updated_at: Date.now() });
    if (a.id !== undefined && db.prepare('SELECT 1 FROM agent_metadata WHERE id = ?').get(a.id)) a.id = typeof a.id === 'number' ? null : crypto.randomUUID();
    for (const c of AGENT_SECRET_COLS) if (have.has(c)) a[c] = c === 'env' ? '{}' : null;
    const cols = Object.keys(a).filter((c) => have.has(c) && !(c === 'id' && a.id === null));
    db.prepare('INSERT INTO agent_metadata (' + cols.map((c) => '"' + c + '"').join(',') + ') VALUES (' + cols.map(() => '?').join(',') + ')').run(...cols.map((c) => a[c]));
    added.push({ agent_id: a.agent_id, name: a.name, backend: a.backend || null });
  }
  return added;
}
/** A stamp of what an item holds: its messages (count, newest, last change) and what its chats and team are (name, settings, archived),
 *  but not updated_at, which AionCore moves when a chat is only opened (November 17th, 2026: a read rewrote a 234 MB package). The
 *  folders' own paths are left out of the settings: they differ from PC to PC and say nothing about the chat. */
function localVersion(db, info) {
  const ids = info.convIds;
  if (!ids.length) return 'c2.0';
  const q = (sql) => { try { return db.prepare(sql.replace('@ids', ids.map(() => '?').join(','))).get(...ids); } catch { return {}; } };
  const b = q('SELECT MAX(created_at) AS m, COUNT(*) AS n' + (tableCols(db, 'messages').some((c) => c.name === 'updated_at') ? ', MAX(updated_at) AS u' : ', 0 AS u') + ' FROM messages WHERE conversation_id IN (@ids)');
  const h = crypto.createHash('sha1');
  const hasArch = tableCols(db, 'conversations').some((c) => c.name === 'archived_at');
  const conv = db.prepare('SELECT id, name, extra' + (hasArch ? ', archived_at' : ', NULL AS archived_at') + ' FROM conversations WHERE id IN (' + ids.map(() => '?').join(',') + ') ORDER BY id').all(...ids);
  const settled = (extra) => { let e = {}; try { e = JSON.parse(extra || '{}'); } catch { return String(extra || ''); } delete e.workspace; delete e.mcp_statuses; return JSON.stringify(e, Object.keys(e).sort()); };
  for (const c of conv) h.update([c.id, c.name || '', settled(c.extra), c.archived_at ? 1 : 0].join(' ') + '');
  if (info.kind === 't' && hasTable(db, 'teams')) {
    const tArch = tableCols(db, 'teams').some((c) => c.name === 'archived_at');
    const t = db.prepare('SELECT name, agents' + (tArch ? ', archived_at' : ', NULL AS archived_at') + ' FROM teams WHERE id = ?').get(info.id);
    if (t) h.update([t.name || '', t.agents || '', t.archived_at ? 1 : 0].join(' '));
  }
  return ['c2', b.n || 0, b.m || 0, b.u || 0, h.digest('hex').slice(0, 16)].join('.');
}
/** An item is archived: a team by its own row, a chat when it is. */
function isArchived(db, info) {
  try {
    if (info.kind === 't') return hasTable(db, 'teams') && tableCols(db, 'teams').some((c) => c.name === 'archived_at') && !!(db.prepare('SELECT archived_at FROM teams WHERE id = ?').get(info.id) || {}).archived_at;
    if (!tableCols(db, 'conversations').some((c) => c.name === 'archived_at')) return false;
    const ids = info.convIds || [];
    return ids.length > 0 && ids.every((id) => !!(db.prepare('SELECT archived_at FROM conversations WHERE id = ?').get(id) || {}).archived_at);
  } catch { return false; }
}
/** Whether an item still is as it was when its package was written or read (a stamp of either kind). */
function sameVersion(db, info, version) {
  if (!version) return false;
  return /^c2\./.test(String(version)) ? localVersion(db, info) === version : localVersionOld(db, info) === version;
}
/** The drive's root lists the packages on it (another PC reads this to find them). */
function indexOnDrive(pkg, info, remove) {
  const root = path.parse(path.resolve(pkg)).root;
  if (root.toLowerCase() === path.parse(os.homedir()).root.toLowerCase()) return;   // the PC's own drive: nothing to find it by elsewhere
  const f = path.join(root, DRIVE_INDEX);
  const idx = readJson(f) || { format: 1, packages: [] };
  const rel = path.relative(root, pkg);
  idx.packages = (idx.packages || []).filter((p) => p.id !== info.id);
  if (!remove) idx.packages.push({ id: info.id, kind: info.kind, name: info.name, path: rel, at: Date.now() });
  try { fs.writeFileSync(f, JSON.stringify(idx, null, 1)); } catch { /* a read-only root: the package is still found by Find it */ }
}

// ---------------------------------------------------------------- agents' history in a package (for another PC)
/** Another PC has written this package (kept as a mark: the list of writers holds only the newest 20). */
function writtenElsewhere(m) {
  const me = os.hostname();
  return !!m && (!!m.otherPc || (!!m.exportedBy && m.exportedBy !== me) || (Array.isArray(m.history) && m.history.some((h) => h && h.by && h.by !== me)));
}
const CLOUD_DIR = /^(onedrive( ?- ?.*)?|dropbox( \(.*\))?|google ?drive.*|my drive|shared drives|icloud ?drive|box( sync)?|nextcloud|syncthing|sync)$/i;
/** Whether another PC can bring a package in from where it is: any drive but this PC's own (the one the drive index leaves out), a cloud
 *  folder, or a package another PC has written. Only there is the agents' history copied into it. On this PC's own drive the copy served
 *  nobody and was a second set of every Claude record (December 23rd, 2026: 9 GB for one team, 15 GB in all, written again on every change);
 *  moving the chat to a drive copies the history then. A copy already there is left for the user to delete. */
function sharedPlace(pkg, m) {
  let real = path.resolve(pkg);
  try { real = fs.realpathSync.native(pkg); } catch { /* as given */ }
  const rootOf = (p) => path.parse(path.resolve(p)).root.toLowerCase();
  if (rootOf(real) !== rootOf(os.homedir()) || rootOf(pkg) !== rootOf(os.homedir())) return true;
  if (writtenElsewhere(m)) return true;
  // the test roots that stand for drives, as in aiondx-places-main.js
  if ((process.env.AIONDX_PORTABLE_ROOTS || '').split(';').filter(Boolean).some((r) => inside(pkg, r))) return true;
  if (['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial'].some((k) => process.env[k] && inside(real, process.env[k]))) return true;
  return real.split(/[\\/]/).some((s) => CLOUD_DIR.test(s));
}
/** Claude Code's history of each working folder, copied into the package as agents\<config folder>\<working folder in the package>; only
 *  files that are new or changed since the last copy are written. */
function exportHistory(db, userHome, pkg, layout) {
  let n = 0;
  const seen = new Set();
  for (const l of layout) {
    const ws = path.join(pkg, l.rel);
    if (seen.has(ws.toLowerCase())) continue;
    seen.add(ws.toLowerCase());
    for (const d of claudeDirs(userHome, db)) {
      const from = path.join(d, 'projects', mangle(ws));
      if (!exists(from)) continue;
      n += syncTree(from, path.join(pkg, 'agents', path.basename(d), mangle(l.rel)));
    }
  }
  return n;
}
/** A package's agents' history to where this PC's agents look for it (the working folder's path here), its paths rewritten. */
function importHistory(userHome, pkg, m, pairs) {
  let n = 0;
  const folded = [];
  const root = path.join(pkg, 'agents');
  if (!exists(root)) return { files: 0, folded };
  for (const cfg of fs.readdirSync(root)) {
    const cfgHere = exists(path.join(userHome, cfg)) ? path.join(userHome, cfg) : path.join(userHome, '.claude');
    const seen = new Set();
    let copied = 0;
    for (const w of m.workspaces) {
      if (seen.has(w.rel)) continue;
      seen.add(w.rel);
      const from = path.join(root, cfg, mangle(w.rel));
      if (!exists(from)) continue;
      copied += syncTree(from, path.join(cfgHere, 'projects', mangle(path.join(pkg, w.rel))), pairs);
    }
    n += copied;
    // a config folder this PC does not have (.claude-work, say): its history goes where this PC's Claude Code reads it, and the result says
    // so, only when files were copied (December 15th, 2026: the log said it on every import, with nothing copied)
    if (copied && cfgHere !== path.join(userHome, cfg) && cfg !== '.claude') folded.push(cfg);
  }
  return { files: n, folded };
}
/** Files under one folder copied to another when missing there, or different and not newer there (paths in text files rewritten when
 *  pairs are given). A newer file is never replaced: a history that has grown here, or in the newer of two config folders that end up in
 *  one, was overwritten by an older, smaller copy (December 22nd, 2026). */
function syncTree(from, to, pairs) {
  let n = 0;
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) { n += syncTree(a, b, pairs); continue; }
    const sa = fs.statSync(a);
    let sb = null; try { sb = fs.statSync(b); } catch { /* not there */ }
    if (sb && (sb.mtimeMs > sa.mtimeMs + 1000 || (sb.mtimeMs >= sa.mtimeMs - 1000 && sb.size === sa.size))) continue;
    fs.mkdirSync(to, { recursive: true });
    if (pairs && pairs.length && /\.(jsonl?|md|txt)$/i.test(e.name) && sa.size < 50 * 1048576) fs.writeFileSync(b + '.aiondx-tmp', rewrite(fs.readFileSync(a, 'utf8'), pairs));
    else fs.copyFileSync(a, b + '.aiondx-tmp');
    fs.renameSync(b + '.aiondx-tmp', b);
    try { fs.utimesSync(b, sa.atime, sa.mtime); } catch { /* a nicety */ }
    n++;
  }
  return n;
}

// ---------------------------------------------------------------- commands
/** The working folders of an item (a chat's, a team's and its members'), each once. */
function foldersOf(db, info) {
  const out = new Map();
  for (const id of info.convIds) { const ws = workspaceOf(db, id); if (ws) out.set(normDir(ws), ws); }
  if (info.kind === 't' && info.team.workspace) out.set(normDir(info.team.workspace), info.team.workspace);
  return out;
}
const normDir = (x) => path.resolve(String(x)).toLowerCase().replace(/[\\/]+$/, '');
/** Every id an item answers to (its own, its chats'), so items moved together do not count as each other's sharers. */
function idsOf(infos) { const s = new Set(); for (const i of infos) { s.add(i.id); for (const c of i.convIds) s.add(c); } return s; }
/** Folders worked in by two or more of the items moving together (R-130b, November 16th, 2026: the user, "for others you should make
 *  sure they get moved with chats as needed"): moved once, in a journal of their own, before the items. Returns { journal, dest: Map } or
 *  null when no folder is shared. A folder inside another item's folder is refused (one of them would carry the other off). */
function moveSharedFolders(db, infos, place, ctx, destOf, all) {
  const users = new Map();   // folder key -> { old, names: [] }
  for (const info of infos) for (const [k, ws] of foldersOf(db, info)) { if (!users.has(k)) users.set(k, { old: ws, names: [] }); users.get(k).names.push(info.name); }
  const keys = [...users.keys()];
  // a folder inside another one moving goes with it (a chat working in a project's subfolder follows the project's folder)
  const outerOf = (k) => keys.filter((j) => j !== k && k.startsWith(j + path.sep)).sort((x, y) => x.length - y.length)[0] || null;
  const tops = keys.filter((k) => !outerOf(k));
  const shared = tops.filter((k) => all || users.get(k).names.length > 1 || keys.some((j) => outerOf(j) === k || (outerOf(j) && j.startsWith(k + path.sep))));
  if (!shared.length) return null;
  const journal = newJournal(ctx.work, 'shared folders');
  const dest = new Map();
  try {
    const pairs = [];
    for (const k of shared) {
      const old = users.get(k).old;
      const to = destOf(old);
      if (path.resolve(to).toLowerCase() === k) continue;   // already where it goes
      if (inside(to, old)) throw new Error('The new place is inside ' + old + '.');
      moveFolder(old, to, journal);
      dest.set(k, to);
      pairs.push([old, to]);
      for (const j of keys) if (j.startsWith(k + path.sep)) dest.set(j, path.join(to, path.relative(old, users.get(j).old)));
    }
    journal.save();
    // every folder whose path changed, the ones inside too (Claude Code keeps a history folder per working folder)
    const allPairs = [...dest].map(([k, to]) => [users.get(k).old, to]);
    const cdirs = claudeDirs(ctx.home, db);
    for (const [o, n] of allPairs) moveClaudeHistory(cdirs, o, n, journal);
    journal.save();
    moveOtherHistory(ctx.home, allPairs, journal, 30000);
    followProjects(ctx, pairs, journal);
    journal.save();
    return { journal, dest, pairs };
  } catch (e) {
    journal.state = 'failed'; journal.save();
    const left = undoJournal(journal, db);
    const err = new Error('The shared folder was not moved: ' + e.message + (left.length ? ' (not everything could be put back: ' + left.join('; ') + ')' : ' Nothing was changed.'));
    err.code = left.length ? 2 : 1;
    throw err;
  }
}
/** A project whose folder moved (or one inside a folder that moved): its root in aiondx-projects.json follows (R-130b part 2; projects
 *  are optional, so nothing here is needed for a chat to move). The file is saved in the journal first, for undo. Returns how many. */
function followProjects(ctx, pairs, journal) {
  const f = path.join(ctx.dataDir, 'aiondx-projects.json');
  const j = readJson(f);
  if (!j || !j.projects || !pairs.length) return 0;
  let n = 0;
  const follow = (v) => { if (typeof v !== 'string' || !v) return v; const r = normDir(v); for (const [o, to] of pairs) { const k = normDir(o); if (r === k) { n++; return to; } if (r.startsWith(k + path.sep)) { n++; return path.join(to, path.relative(o, v)); } } return v; };
  for (const p of Object.values(j.projects)) if (p) p.root = follow(p.root);
  if (Array.isArray(j.skillRoots)) j.skillRoots = j.skillRoots.map(follow);   // a skill folder inside a moved folder too
  if (!n) return 0;
  const saved = path.join(journal.dir, 'projects', 'aiondx-projects.json');
  fs.mkdirSync(path.dirname(saved), { recursive: true });
  fs.copyFileSync(f, saved);
  journal.steps.push({ kind: 'saved', file: f, saved });
  fs.writeFileSync(f + '.aiondx-tmp', JSON.stringify(j, null, 2));
  fs.renameSync(f + '.aiondx-tmp', f);
  return n;
}
/** Everything a call did, undone newest first (items moved together with a shared folder move or stay as one). */
function undoAll(journals, db) {
  const left = [];
  for (const j of journals.slice().reverse()) { j.state = 'failed'; try { j.save(); } catch { /* the journal's folder is gone */ } left.push(...undoJournal(j, db)); }
  return left;
}
function sharerText(sharers) {
  return sharers.slice(0, 5).map((x) => '"' + x + '"').join(', ') + (sharers.length > 5 ? ' and ' + (sharers.length - 5) + ' more' : '');
}

function cmdMove(db, a, ctx) {
  const to = path.resolve(String(a.to || ''));
  if (!a.to || !path.isAbsolute(to)) throw new Error('Choose a folder to keep them in.');
  if (inside(to, ctx.dataDir) || path.resolve(to).toLowerCase() === path.resolve(ctx.dataDir).toLowerCase()) throw new Error('That folder is inside AionDX\'s own data folder, where they already are.');
  fs.mkdirSync(to, { recursive: true });
  const done = [];
  const infos = (a.items || []).map((item) => itemInfo(db, item));
  const together = idsOf(infos);
  // a folder other chats or teams also work in is not carried off by one (November 16th, 2026: five chats and a team share one project
  // folder): when they are all moving it goes once, beside their packages under its own name; when some are not, refused, naming them
  for (const info of infos) {
    const sharers = sharersOf(db, info, [...foldersOf(db, info).values()], together);
    if (sharers.length) throw new Error('"' + info.name + '" was not moved: its folder is also used by ' + sharerText(sharers) + '. Tick them too and they move together with it. Nothing was changed.');
  }
  const shared = moveSharedFolders(db, infos, to, ctx, (old) => path.join(to, path.basename(old)));
  const journals = shared ? [shared.journal] : [];
  for (const info of infos) {
    const pkg = path.join(to, safeName(info.name) + ' (' + info.id.slice(0, 8) + ')');
    const journal = newJournal(ctx.work, 'move ' + info.kind + ':' + info.id);
    journals.push(journal);
    // moved again from a place it already has (November 16th, 2026: the first package's own files were left behind): that package
    const prev = packageOf(db, info);
    try {
      if (exists(pkg)) throw new Error('Something is already at ' + pkg + '.');
      fs.mkdirSync(pkg, { recursive: true });
      journal.steps.push({ kind: 'mkdir', dir: pkg });
      const layout = packageLayout(db, info, pkg, prev && prev.m.home);
      const home = {};
      const pairs = [];   // folders this item moved itself
      const rowPairs = [];   // and shared ones, already moved: its rows follow both
      const moved = new Set();
      for (const l of layout) {
        const key = l.old.toLowerCase();
        home[l.convId || '_team'] = l.old;
        const sh = shared && shared.dest.get(normDir(l.old));
        if (sh) { l.rel = path.relative(pkg, sh); if (!rowPairs.some((p) => p[0] === l.old)) rowPairs.push([l.old, sh]); continue; }
        if (moved.has(key)) continue;
        moved.add(key);
        const dest = path.join(pkg, l.rel);
        if (inside(dest, l.old)) throw new Error('The new place is inside the chat\'s own folder.');
        moveFolder(l.old, dest, journal);
        pairs.push([l.old, dest]);
      }
      if (prev && prev.m.home) Object.assign(home, prev.m.home);
      journal.save();
      const cdirs = claudeDirs(ctx.home, db);
      for (const [o, n] of pairs) moveClaudeHistory(cdirs, o, n, journal);
      journal.save();
      const changed = rewriteRows(db, info, pairs.concat(rowPairs), journal);
      journal.save();
      const agents = moveOtherHistory(ctx.home, pairs, journal, 30000);
      const projects = followProjects(ctx, pairs, journal);
      if (process.env.AIONDX_PLACE_FAIL_AFTER === 'rows') throw new Error('injected failure after rows');
      exportRows(db, info, pkg, layout.map((l) => Object.assign({}, l)), home, ctx.home, a.groupOf ? (a.groupOf[info.id] || null) : (prev ? prev.m.group : undefined));
      journal.steps.push({ kind: 'write', file: path.join(pkg, MANIFEST) }, { kind: 'write', file: path.join(pkg, ROWS) });
      indexOnDrive(pkg, info, false);
      journal.steps.push({ kind: 'index', pkg, id: info.id, ikind: info.kind, name: info.name, remove: false });
      for (const old of journal.removeAfter) { try { fs.rmSync(old, { recursive: true, force: true }); } catch (e) { journal.notes.push('the old folder could not be removed: ' + old); } }
      if (prev && path.resolve(prev.dir).toLowerCase() !== path.resolve(pkg).toLowerCase()) dropPackageFiles(prev.dir, journal);
      journal.state = 'done'; journal.save();
      done.push({ kind: info.kind, id: info.id, name: info.name, package: pkg, folders: pairs.length, shared: rowPairs.map((p) => p[1]), projects, rows: changed, agentFiles: agents.files, journal: journal.file });
    } catch (e) {
      if (shared) {   // with a shared folder moved, the items go together or not at all
        const left = undoAll(journals, db);
        const err = new Error('"' + info.name + '" was not moved: ' + e.message + (left.length ? ' (not everything could be put back: ' + left.join('; ') + ')' : ' Nothing was changed; the chats moving with it stayed too.'));
        err.partial = []; err.code = left.length ? 2 : 1;
        throw err;
      }
      journal.state = 'failed'; journal.save();
      const left = undoJournal(journal, db);
      const err = new Error('"' + info.name + '" was not moved: ' + e.message + (left.length ? ' (not everything could be put back: ' + left.join('; ') + ')' : ' Nothing was changed.'));
      err.partial = done; err.code = left.length ? 2 : 1;
      throw err;
    }
  }
  if (shared) {
    for (const old of shared.journal.removeAfter) { try { fs.rmSync(old, { recursive: true, force: true }); } catch (e) { shared.journal.notes.push('the old folder could not be removed: ' + old); } }
    shared.journal.state = 'done'; shared.journal.save();
  }
  return { moved: done, shared: shared ? { folders: shared.pairs.map((p) => p[1]), journal: shared.journal.file } : null };
}
/** Back to where it was before it was first moved (the package's manifest remembers), or into AionDX's own folder when that is taken. */
/** A first-PC folder usable here: its drive and its parent folder exist, and it is not under another Windows user's profile. */
function homeHere(dest, ctx) {
  try {
    if (!exists(path.parse(path.resolve(dest)).root) || !exists(path.dirname(path.resolve(dest)))) return false;
    const users = path.dirname(path.resolve(ctx.home));
    if (path.basename(users).toLowerCase() === 'users' && inside(dest, users) && !inside(dest, ctx.home) && path.resolve(dest).toLowerCase() !== path.resolve(ctx.home).toLowerCase()) return false;
    return true;
  } catch { return false; }
}
function cmdBack(db, a, ctx) {
  const done = [];
  const infos = (a.items || []).map((item) => itemInfo(db, item));
  const ats = new Map();
  for (const info of infos) {
    const at = packageOf(db, info);
    if (!at) throw new Error('"' + info.name + '" is not in a place of its own (it is in AionDX\'s folder already).');
    ats.set(info.id, at);
  }
  // a folder chats moved together share (outside each package): back with the last of them; while others still work in it, it stays
  const together = idsOf(infos);
  const outside = (at, w) => { const r = path.relative(at.dir, path.join(at.dir, w.rel)); return r.startsWith('..'); };
  const sharedInfos = infos.filter((info) => { const at = ats.get(info.id); return at.m.workspaces.some((w) => outside(at, w)); });
  const stays = new Map();   // folder key -> who still works in it
  for (const info of sharedInfos) {
    const at = ats.get(info.id);
    for (const w of at.m.workspaces) if (outside(at, w)) { const cur = path.join(at.dir, w.rel); const s = sharersOf(db, info, [cur], together); if (s.length) stays.set(normDir(cur), s); }
  }
  const homeOfShared = new Map();
  for (const info of sharedInfos) { const at = ats.get(info.id); for (const w of at.m.workspaces) if (outside(at, w)) { const k = normDir(path.join(at.dir, w.rel)); if (!homeOfShared.has(k)) homeOfShared.set(k, (at.m.home && at.m.home[w.convId || '_team']) || null); } }
  const backable = sharedInfos.filter((info) => { const at = ats.get(info.id); return at.m.workspaces.some((w) => outside(at, w) && !stays.has(normDir(path.join(at.dir, w.rel)))); });
  const shared = backable.length ? moveSharedFolders(db, backable.map((info) => {
    // only the shared folders that go back: a view of each item with just those
    const at = ats.get(info.id);
    const keep = new Set(at.m.workspaces.filter((w) => outside(at, w) && !stays.has(normDir(path.join(at.dir, w.rel)))).map((w) => w.convId));
    return Object.assign({}, info, { convIds: info.convIds.filter((c) => keep.has(c)), kind: keep.has(null) ? info.kind : 'c' });
  }), null, ctx, (cur) => { const h = homeOfShared.get(normDir(cur)); return h && !exists(h) ? h : path.join(ctx.dataDir, 'aionui', 'conversations', 'placed-back', path.basename(cur)); }, true) : null;
  const journals = shared ? [shared.journal] : [];
  for (const info of infos) {
    const at = ats.get(info.id);
    const pkg = at.dir, m = at.m;
    const journal = newJournal(ctx.work, 'back ' + info.kind + ':' + info.id);
    journals.push(journal);
    try {
      const pairs = [];
      const rowPairs = [];
      const seen = new Set();
      for (const w of m.workspaces) {
        const cur = path.join(pkg, w.rel);
        if (seen.has(cur.toLowerCase())) continue;
        seen.add(cur.toLowerCase());
        if (outside(at, w)) {   // shared: moved above, or staying where the others still use it
          const sh = shared && shared.dest.get(normDir(cur));
          if (sh) rowPairs.push([cur, sh]); else journal.notes.push('stays for ' + (stays.get(normDir(cur)) || []).join(', ') + ': ' + cur);
          continue;
        }
        let dest = m.home && m.home[w.convId || '_team'];
        // the first PC's folder only when it is on this PC and free: another PC's user folder (C:\Users\<someone else>) is not ours to make
        if (!dest || exists(dest) || !homeHere(dest, ctx)) dest = path.join(ctx.dataDir, 'aionui', 'conversations', 'placed-back', safeName(info.name) + ' (' + info.id.slice(0, 8) + ')', w.rel);
        moveFolder(cur, dest, journal);
        pairs.push([cur, dest]);
      }
      journal.save();
      for (const [o, n] of pairs) moveClaudeHistory(claudeDirs(ctx.home, db), o, n, journal);
      rewriteRows(db, info, pairs.concat(rowPairs), journal);
      moveOtherHistory(ctx.home, pairs, journal, 30000);
      followProjects(ctx, pairs, journal);
      indexOnDrive(pkg, info, true);
      journal.steps.push({ kind: 'index', pkg, id: info.id, ikind: info.kind, name: info.name, remove: true });
      for (const old of journal.removeAfter) { try { fs.rmSync(old, { recursive: true, force: true }); } catch { journal.notes.push('could not remove ' + old); } }
      dropPackageFiles(pkg, journal);
      journal.state = 'done'; journal.save();
      done.push({ kind: info.kind, id: info.id, name: info.name, to: pairs.concat(rowPairs).map((p) => p[1]), stayed: journal.notes.filter((n) => /^stays for /.test(n)), journal: journal.file });
    } catch (e) {
      const left = shared ? undoAll(journals, db) : (journal.state = 'failed', journal.save(), undoJournal(journal, db));
      const err = new Error('"' + info.name + '" was not moved back: ' + e.message + (left.length ? ' (not everything could be put back: ' + left.join('; ') + ')' : shared ? ' Nothing was changed; the chats coming back with it stayed too.' : ''));
      err.code = left.length ? 2 : 1;
      throw err;
    }
  }
  if (shared) {
    for (const old of shared.journal.removeAfter) { try { fs.rmSync(old, { recursive: true, force: true }); } catch { shared.journal.notes.push('could not remove ' + old); } }
    shared.journal.state = 'done'; shared.journal.save();
  }
  return { back: done, shared: shared ? { folders: shared.pairs.map((p) => p[1]), journal: shared.journal.file } : null };
}
/** Other chats and teams (not this item's own members) whose working folder is one of these folders, inside one, or holds one. */
function sharersOf(db, info, folders, together) {
  const mine = new Set(info.convIds);
  const norm = normDir;
  const fs_ = folders.filter(Boolean).map(norm);
  const touches = (ws) => { const w = norm(ws); return fs_.some((f) => w === f || w.startsWith(f + path.sep) || f.startsWith(w + path.sep)); };
  const out = [];
  const arch = tableCols(db, 'conversations').some((c) => c.name === 'archived_at') ? ', archived_at' : ', NULL AS archived_at';
  for (const c of db.prepare('SELECT id, name, extra' + arch + ' FROM conversations').all()) {
    if (mine.has(c.id) || (together && together.has(c.id))) continue;
    let e = {}; try { e = JSON.parse(c.extra || '{}'); } catch { /* none */ }
    if (e.teamId && ((info.kind === 't' && e.teamId === info.id) || (together && together.has(e.teamId)))) continue;
    if (typeof e.workspace === 'string' && e.workspace && touches(e.workspace)) out.push((c.name || c.id) + (c.archived_at ? ' (archived)' : ''));
  }
  if (hasTable(db, 'teams')) for (const t of db.prepare('SELECT id, name, workspace FROM teams').all()) {
    if ((info.kind === 't' && t.id === info.id) || (together && together.has(t.id))) continue;
    if (t.workspace && touches(t.workspace)) out.push(t.name || t.id);
  }
  return [...new Set(out)];
}
/** The package an item is in now: the folder holding its working folder (workspace\ or members\<n>\) whose manifest is this item's. */
function packageOf(db, info) {
  const firstWs = workspaceOf(db, info.convIds[0]) || (info.team && info.team.workspace);
  return firstWs ? pkgDirOf(firstWs, info.id) : null;
}
/** The package holding a working folder: its parent (workspace\ or the folder's own name), or two up (members\<n>\). */
const DIR_CACHE = new Map();   // folder -> its package-named folders, read once per run (status asks for every chat)
function pkgDirOf(ws, id) {
  const cands = [path.dirname(ws.replace(/[\\/]members[\\/][^\\/]+$/i, '').replace(/[\\/]workspace$/i, '') + path.sep + 'x'), path.dirname(ws), path.dirname(path.dirname(ws))];
  for (const d of cands) { const m = readJson(path.join(d, MANIFEST)); if (m && (!id || m.id === id)) return { dir: d, m }; }
  // a folder several chats moved together share sits beside their packages ("<place>\<folder>", the packages "<place>\<name> (<id8>)")
  // (a chat in a subfolder of it: a few levels up)
  if (id) {
    const tail = '(' + String(id).slice(0, 8) + ')';
    let par = path.dirname(ws);
    for (let up = 0; up < 6; up++) {
      if (!DIR_CACHE.has(par)) { let es = []; try { es = fs.readdirSync(par, { withFileTypes: true }).filter((e) => e.isDirectory() && / \([0-9A-Za-z-]{1,8}\)$/.test(e.name)).map((e) => e.name); } catch { /* unreadable */ } DIR_CACHE.set(par, es); }
      for (const name of DIR_CACHE.get(par)) {
        const e = { name };
        if (!e.name.endsWith(tail)) continue;
        const d = path.join(par, e.name), m = readJson(path.join(d, MANIFEST));
        if (m && m.id === id && (m.workspaces || []).some((w) => normDir(path.join(d, w.rel)) === normDir(ws))) return { dir: d, m };
      }
      const next = path.dirname(par);
      if (next === par) break;
      par = next;
    }
  }
  return null;
}
/** A working folder that was in a package (now missing or not): its folder is named for the package's shape, or its parent is
 *  "<name> (<id8>)". */
function looksPackaged(ws, id) {
  return /[\\/](workspace|members[\\/][^\\/]+)$/i.test(ws) || (!!id && path.basename(path.dirname(ws)).endsWith('(' + String(id).slice(0, 8) + ')'));
}
/** The name a working folder keeps in its package: its own when AionUi counts it as a chat's own folder (a "-temp-" name; any other
 *  name made AionUi list the chat under Projects, November 16th, 2026), else "workspace". */
function ownName(ws) {
  const leaf = ws ? path.basename(ws) : '';
  return /-temp-/.test(leaf) ? leaf : 'workspace';
}
/** A package's own files go once its working folders have moved out (a copy kept with the journal, for undo), then an empty members\
 *  folder, then the package's folder once nothing else is in it. Anything the user put there is left. */
function dropPackageFiles(pkg, journal) {
  try {
    for (const f of [MANIFEST, ROWS, 'agents']) {
      const p = path.join(pkg, f);
      if (!exists(p)) continue;
      const saved = path.join(journal.dir, 'package', f);
      fs.mkdirSync(path.dirname(saved), { recursive: true });
      fs.cpSync(p, saved, { recursive: true, preserveTimestamps: true });
      journal.steps.push({ kind: 'saved', file: p, saved });
      fs.rmSync(p, { recursive: true, force: true });
    }
    const mem = path.join(pkg, 'members');
    if (exists(mem) && !fs.readdirSync(mem).length) { fs.rmdirSync(mem); journal.steps.push({ kind: 'rmdir', dir: mem }); }
    if (!fs.readdirSync(pkg).length) { fs.rmdirSync(pkg); journal.steps.push({ kind: 'rmdir', dir: pkg }); }
  } catch { /* left for the user */ }
}
/** Tidy: a package made before November 16th, 2026 named its working folder "workspace", so AionUi listed the chat under Projects.
 *  Each such folder gets its own name back (from the manifest's record of where it lived), with the rows, the agents' history and the
 *  manifest following. One journal per item; a failure puts that item back. Items with nothing to do are skipped. */
function cmdTidy(db, a, ctx) {
  const out = [];
  const cleared = a.items ? [] : clearGoneTeams(db);
  // chats and teams moved before their project records followed them (rebindProjects): put right once, with a journal to undo it by
  let rebound = 0;
  if (!a.items) {
    const rows = { rows: [] };
    db.exec('BEGIN IMMEDIATE');
    try { rebound = rebindProjects(db, null, rows, null); db.exec('COMMIT'); } catch (e) { try { db.exec('ROLLBACK'); } catch { /* none */ } rebound = 0; }
    if (rebound) { const j = newJournal(ctx.work, 'rebind projects'); j.rows = rows.rows; j.state = 'done'; j.save(); }
  }
  let items = a.items;
  if (!items) {   // every chat and team
    items = db.prepare('SELECT id FROM conversations').all().map((r) => ({ kind: 'c', id: r.id }));
    if (hasTable(db, 'teams')) items = items.concat(db.prepare('SELECT id FROM teams').all().map((r) => ({ kind: 't', id: r.id })));
  }
  for (const item of items) {
    let info; try { info = itemInfo(db, item); } catch (e) { continue; }
    if (item.kind === 'c' && info.team) continue;   // a member: its team is tidied
    const at = packageOf(db, info);
    if (!at || !Array.isArray(at.m.workspaces)) continue;
    const ren = [];
    for (const w of at.m.workspaces) {
      if (w.rel !== 'workspace') continue;
      const want = ownName(at.m.home && at.m.home[w.convId || '_team']);
      if (want === 'workspace' || ren.some((r) => r.to === want)) continue;
      ren.push({ from: path.join(at.dir, 'workspace'), to: want });
    }
    if (!ren.length) continue;
    const journal = newJournal(ctx.work, 'tidy ' + info.kind + ':' + info.id);
    try {
      const pairs = [];
      for (const r of ren) {
        const dest = path.join(at.dir, r.to);
        if (exists(dest)) throw new Error('Something is already at ' + dest + '.');
        moveFolder(r.from, dest, journal);
        pairs.push([r.from, dest]);
      }
      journal.save();
      const cdirs = claudeDirs(ctx.home, db);
      for (const [o, n] of pairs) moveClaudeHistory(cdirs, o, n, journal);
      const rows = rewriteRows(db, info, pairs, journal);
      journal.save();
      moveOtherHistory(ctx.home, pairs, journal, 30000);
      for (const f of [MANIFEST, ROWS]) { const pth = path.join(at.dir, f); if (exists(pth)) { const saved = path.join(journal.dir, 'package', f); fs.mkdirSync(path.dirname(saved), { recursive: true }); fs.copyFileSync(pth, saved); journal.steps.push({ kind: 'saved', file: pth, saved }); } }
      const layout = at.m.workspaces.map((w) => ({ convId: w.convId, old: path.join(at.dir, w.rel === 'workspace' ? (ren[0] ? ren[0].to : w.rel) : w.rel), rel: w.rel === 'workspace' ? (ren[0] ? ren[0].to : w.rel) : w.rel }));
      exportRows(db, info, at.dir, layout, at.m.home, ctx.home);
      for (const old of journal.removeAfter) { try { fs.rmSync(old, { recursive: true, force: true }); } catch { /* left */ } }
      journal.state = 'done'; journal.save();
      out.push({ kind: info.kind, id: info.id, name: info.name, renamed: ren.map((r) => r.to), rows, journal: journal.file });
    } catch (e) {
      journal.state = 'failed'; journal.save();
      const left = undoJournal(journal, db);
      out.push({ kind: info.kind, id: info.id, name: info.name, error: e.message + (left.length ? ' (not everything could be put back: ' + left.join('; ') + ')' : '') });
    }
  }
  return { tidied: out, cleared, rebound };
}
/** Chats still marked as members of a team that is not on this PC: the marks go, as AionCore's own dissolve clears them (teamId, slot_id,
 *  role, team_mcp_stdio_config), so they list and sync as plain chats. December 15th, 2026: three TEP member chats kept a gone team's mark,
 *  were listed nowhere, never written to their package, and their package was read again every minute. */
function clearGoneTeams(db) {
  if (!hasTable(db, 'teams')) return [];
  const teams = new Set(db.prepare('SELECT id FROM teams').all().map((r) => r.id));
  const out = [];
  const upd = db.prepare('UPDATE conversations SET extra = ? WHERE id = ?');
  for (const c of db.prepare("SELECT id, name, extra FROM conversations WHERE extra LIKE '%teamId%'").all()) {
    let e; try { e = JSON.parse(c.extra || '{}'); } catch { continue; }
    if (!e || typeof e.teamId !== 'string' || !e.teamId.trim() || teams.has(e.teamId)) continue;
    const team = e.teamId;
    for (const k of ['teamId', 'slot_id', 'role', 'team_mcp_stdio_config']) delete e[k];
    upd.run(JSON.stringify(e), c.id);
    out.push({ id: c.id, name: c.name || 'Chat', team });
  }
  return out;
}
/** A package's folder named after its chat or team now ("<name> (<id8>)"), the way a move names it; folders were named once, at the move,
 *  from the name the chat had then, often its first message (R-176). The folder is renamed where it is; the rows, the agents' history, the
 *  projects list, the manifest and the drive's list follow, as for Find it. One journal per item, for Undo; a failure puts that item back. */
function cmdRename(db, a, ctx) {
  const out = [];
  for (const item of a.items || []) {
    let info; try { info = itemInfo(db, item); } catch (e) { out.push({ id: item.id, error: e.message }); continue; }
    const at = packageOf(db, info);
    if (!at) { out.push({ id: info.id, name: info.name, error: 'not in a place of its own' }); continue; }
    const want = path.join(path.dirname(at.dir), safeName(info.name) + ' (' + info.id.slice(0, 8) + ')');
    if (path.basename(at.dir) === path.basename(want)) { out.push({ id: info.id, name: info.name, skipped: 'already named after it' }); continue; }
    const journal = newJournal(ctx.work, 'rename ' + info.kind + ':' + info.id);
    try {
      if (exists(want) && path.resolve(want).toLowerCase() !== path.resolve(at.dir).toLowerCase()) throw new Error('Something is already at ' + want + '.');
      for (const f of [MANIFEST, ROWS]) { const p = path.join(at.dir, f); if (exists(p)) { const saved = path.join(journal.dir, 'package', f); fs.mkdirSync(path.dirname(saved), { recursive: true }); fs.copyFileSync(p, saved); journal.steps.push({ kind: 'saved', file: p, saved }); } }   // undone last, once the folder has its old name back
      fs.renameSync(at.dir, want);
      journal.steps.push({ kind: 'rename', from: at.dir, to: want });
      journal.save();
      const pairs = (at.m.workspaces || []).map((w) => [path.join(at.dir, w.rel), path.join(want, w.rel)]);
      const cdirs = claudeDirs(ctx.home, db);
      for (const [o, n] of pairs) moveClaudeHistory(cdirs, o, n, journal);
      const rows = rewriteRows(db, info, [[at.dir, want]], journal);
      journal.save();
      moveOtherHistory(ctx.home, [[at.dir, want]], journal, 30000);
      followProjects(ctx, [[at.dir, want]], journal);
      const layout = (at.m.workspaces || []).map((w) => ({ convId: w.convId, old: path.join(want, w.rel), rel: w.rel }));
      exportRows(db, info, want, layout, at.m.home, ctx.home, undefined, 'rename');
      indexOnDrive(want, info, false);
      journal.steps.push({ kind: 'index', pkg: at.dir, id: info.id, ikind: info.kind, name: info.name, remove: false });
      journal.state = 'done'; journal.save();
      out.push({ kind: info.kind, id: info.id, name: info.name, from: at.dir, to: want, rows, journal: journal.file });
    } catch (e) {
      journal.state = 'failed'; journal.save();
      const left = undoJournal(journal, db);
      out.push({ kind: info.kind, id: info.id, name: info.name, error: e.message + (left.length ? ' (not everything could be put back: ' + left.join('; ') + ')' : ' Nothing was changed.') });
    }
  }
  return { renamed: out };
}
/** Find it: the folder the user points at is the package (or the bare working folder) now; the rows and history follow it there. */
function cmdRelink(db, a, ctx) {
  const info = itemInfo(db, a.item || {});
  let to = path.resolve(String(a.to || ''));
  if (!exists(to)) throw new Error('There is no folder at ' + to + '.');
  let m = readJson(path.join(to, MANIFEST));
  if (!m) {   // the folder the package is in: the package itself, found among what is in it
    try { for (const e of fs.readdirSync(to, { withFileTypes: true })) { if (!e.isDirectory()) continue; const mm = readJson(path.join(to, e.name, MANIFEST)); if (mm && mm.id === info.id) { to = path.join(to, e.name); m = mm; break; } } } catch { /* unreadable */ }
  }
  const was = workspaceOf(db, info.convIds[0]) || (info.team && info.team.workspace) || '';
  if (!m && looksPackaged(was, info.id) && !pkgDirOf(was, info.id))
    throw new Error('"' + info.name + '" is not in that folder. Pick the folder named "' + safeName(info.name) + ' (' + info.id.slice(0, 8) + ')", or the one it is in.');
  const journal = newJournal(ctx.work, 'relink ' + info.kind + ':' + info.id);
  const pairs = [];
  if (m) {
    if (m.id !== info.id) {
      // December 15th, 2026: "That folder holds "TEP Team", not "TEP Team"": two teams of one name read as the same. Both by name and id, and
      // who wrote the package when. A "(from the drive)" copy (made before 0.28.12, when both PCs had changed) is told what it is.
      const h = (Array.isArray(m.history) && m.history.length ? m.history[m.history.length - 1] : null) || { by: m.exportedBy, at: m.exportedAt };
      const who = h && h.at ? ', written by ' + (h.by || 'another PC') + ' on ' + new Date(h.at).toISOString().slice(0, 10) : '';
      const copy = /\(from the drive, (\d{4}-\d{2}-\d{2})\)\s*$/.exec(info.name || '');
      if (copy) throw new Error('"' + info.name + '" is a copy AionDX made on ' + copy[1] + ', when this PC and the drive had both changed it. That folder holds the chat it was copied from, "' + m.name + '" (' + String(m.id).slice(0, 8) + who + '). AionDX now brings the drive\'s new messages into that chat itself; once it has everything, delete this copy.');
      throw new Error('That folder holds "' + m.name + '" (' + String(m.id).slice(0, 8) + who + '), not "' + info.name + '" (' + String(info.id).slice(0, 8) + ').');
    }
    // the working folders of this item's own chats must be in the package (December 15th, 2026: a package whose folder was gone was taken,
    // and its manifest rewritten from an old list of folders)
    const mine = (m.workspaces || []).filter((w) => (w.convId === null || w.convId === undefined) ? info.kind === 't' : info.convIds.includes(w.convId));
    if (!mine.length && (m.workspaces || []).length) throw new Error('That package lists "' + info.name + '" but none of its working folders. Copy the whole package folder from the other PC or the drive, then try again.');
    const gone = mine.filter((w) => !exists(path.join(to, w.rel)));
    if (gone.length) throw new Error('"' + info.name + '" is in that package, but its working folder is not: ' + path.join(to, gone[0].rel) + '. Copy the whole package folder from the other PC or the drive, then try again.');
    m = Object.assign({}, m, { workspaces: mine });
    for (const w of m.workspaces) {
      const now = path.join(to, w.rel);
      const before = w.convId ? workspaceOf(db, w.convId) : info.team && info.team.workspace;
      if (before && before.toLowerCase() !== now.toLowerCase() && !pairs.some((p) => p[0].toLowerCase() === before.toLowerCase())) pairs.push([before, now]);
    }
  } else {
    if (info.convIds.length !== 1) throw new Error('For a team, point at its package folder (the one holding ' + MANIFEST + ').');
    const before = workspaceOf(db, info.convIds[0]);
    if (before && before.toLowerCase() !== to.toLowerCase()) pairs.push([before, to]);
  }
  try {
    for (const [o, n] of pairs) moveClaudeHistory(claudeDirs(ctx.home, db), o, n, journal);
    const changed = pairs.length ? rewriteRows(db, info, pairs, journal) : 0;
    // writing to the package waits until AionDX has checked the signed-in user sees the item (a.exportAfter false: the next sync does it).
    // November 17th, 2026: a relink on the PC where every chat was invisible rewrote every package with that PC's state.
    if (m && a.exportAfter !== false) { const layout = m.workspaces.map((w) => ({ convId: w.convId, old: path.join(to, w.rel), rel: w.rel })); exportRows(db, info, to, layout, m.home, ctx.home, a.group, 'relink'); }
    if (m) indexOnDrive(to, info, false);
    journal.state = 'done'; journal.save();
    return { relinked: { kind: info.kind, id: info.id, name: info.name, at: to, rows: changed, journal: journal.file } };
  } catch (e) {
    journal.state = 'failed'; journal.save();
    const left = undoJournal(journal, db);
    const err = new Error('"' + info.name + '" was not found there: ' + e.message);
    err.code = left.length ? 2 : 1;
    throw err;
  }
}
/** The rows of placed items into their packages, when they changed since the last time (a chat on a drive kept current). */
function cmdExport(db, a, ctx) {
  const out = [];
  for (const item of a.items || []) {
    let info; try { info = itemInfo(db, item); } catch (e) { out.push({ id: item.id, error: e.message }); continue; }
    const at = packageOf(db, info);
    const pkg = at ? at.dir : null, m = at ? at.m : null;
    if (!m) { out.push({ id: info.id, skipped: 'not placed' }); continue; }
    const group = a.groupOf ? (a.groupOf[info.id] || null) : undefined;
    const groupMoved = group !== undefined && (m.group || null) !== group;
    // archived or restored since the package was written (an old-style stamp does not see it)
    const archivedMoved = !!m.archived !== isArchived(db, info);
    if (!a.force && !groupMoved && !archivedMoved && sameVersion(db, info, m.version)) { out.push({ id: info.id, skipped: 'unchanged' }); continue; }
    // R-176: no PC writes over rows it has not got. Unless this PC wrote the package last or has brought in everything up to its last
    // write (a.known: the package's exportedAt then), the package's ids are read first; any this PC lacks and it writes nothing, and the
    // sync brings them in (merged) before the next write. December 15th, 2026: a PC with Igiugig up to December 8th wrote it over the
    // drive's copy, which had up to December 14th.
    const known = a.known ? a.known[info.id] : undefined;
    if (!a.force && !(known && m.exportedAt && known === m.exportedAt)) {
      const news = packageNews(db, pkg);
      if (news.total) { out.push({ id: info.id, behind: news.total, byTable: news.byTable, package: pkg, name: info.name, kind: info.kind }); continue; }
    }
    const layout = m.workspaces.map((w) => ({ convId: w.convId, old: path.join(pkg, w.rel), rel: w.rel }));
    const nm = exportRows(db, info, pkg, layout, m.home, ctx && ctx.home, group, 'export');
    indexOnDrive(pkg, info, false);   // the drive's list keeps current with its packages (its times went stale: only move and relink wrote it)
    out.push({ id: info.id, exported: nm.version, exportedAt: nm.exportedAt });
  }
  return { exported: out };
}
/** Who an imported chat belongs to: the signed-in user AionDX names (a.user), else the one real user (never AionCore's built-in
 *  system_default_user while a real one exists). November 17th, 2026: "the user with the most conversations, else the first user" gave a
 *  fresh install's chats to system_default_user, made 0.7 s before the real one, so every chat answered 404 to the person who owns it. */
function ownerFor(db, named) {
  if (named) {
    if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(String(named))) throw new Error('No user ' + named + ' in this AionDX.');
    return String(named);
  }
  const order = tableCols(db, 'users').some((c) => c.name === 'created_at') ? 'created_at' : 'rowid';
  const real = db.prepare("SELECT id FROM users WHERE id <> 'system_default_user' ORDER BY " + order).all();
  if (real.length === 1) return real[0].id;
  if (!real.length) throw new Error('This AionDX has no signed-in user to give the chat to yet; open it once first.');
  throw new Error('This AionDX has more than one user; AionDX has to say which one the chat is for.');
}
/** The primary key of a table, to match a package's row with this PC's (a chat's session and snapshot rows are keyed by the chat). */
function pkOf(db, t) { const c = tableCols(db, t).find((x) => x.pk); return c ? c.name : null; }
const UNFINISHED = new Set(['pending', 'work']);
/** How many of a package's rows this PC does not have, per table, by primary key. Ids only, read from the package's own file. onlyChats:
 *  count the rows of those chats alone (an older team's package: a member this PC never had is not news for the chats it has). */
function packageNews(db, pkg, onlyChats) {
  const out = { total: 0, byTable: {} };
  let src; try { src = openDb(path.join(pkg, ROWS), true); } catch { return out; }
  try {
    for (const [t, col] of CONV_TABLES.concat(TEAM_TABLES)) {
      if (t === 'acp_session' || t === 'conversation_assistant_snapshots') continue;   // one per chat: the chat itself counts
      if (!hasTable(src, t) || !hasTable(db, t)) continue;
      const isConv = CONV_TABLES.some((x) => x[0] === t);
      if (onlyChats && !isConv) continue;
      const pk = pkOf(src, t) || 'id';
      const has = db.prepare('SELECT 1 FROM "' + t + '" WHERE "' + pk + '" = ?');
      let n = 0;
      const sel = onlyChats ? src.prepare('SELECT "' + pk + '" AS k FROM "' + t + '" WHERE "' + col + '" IN (' + (onlyChats.length ? onlyChats.map(() => '?').join(',') : "''") + ')').all(...onlyChats)
        : src.prepare('SELECT "' + pk + '" AS k FROM "' + t + '"').all();
      for (const r of sel) if (!has.get(r.k)) n++;
      if (n) { out.byTable[t] = n; out.total += n; }
    }
  } finally { src.close(); }
  return out;
}
/** Teams on this PC (not archived) that have any of these chats as a member. */
function teamsWith(db, convIds) {
  if (!hasTable(db, 'teams')) return [];
  const arch = tableCols(db, 'teams').some((c) => c.name === 'archived_at');
  return db.prepare('SELECT * FROM teams' + (arch ? ' WHERE archived_at IS NULL' : '')).all().filter((t) => {
    let a = []; try { a = JSON.parse(t.agents || '[]'); } catch { a = []; }
    return a.some((x) => x && convIds.includes(x.conversation_id));
  });
}
/** An old team package, kept on the drive but no longer offered: its manifest says so and the drive's list leaves it out (December 15th,
 *  2026: the drive listed "TEP Team" twice, the old team's package and the new one's, for the same lead). Its files stay. */
function retirePackage(pkg, m, team) {
  const mm = Object.assign({}, m, { retired: { by: os.hostname(), at: Date.now(), for: { id: team.id, name: team.name || 'Team' } } });
  fs.writeFileSync(path.join(pkg, MANIFEST + '.tmp'), JSON.stringify(mm, null, 1));
  fs.renameSync(path.join(pkg, MANIFEST + '.tmp'), path.join(pkg, MANIFEST));
  indexOnDrive(pkg, { id: m.id, kind: m.kind, name: m.name }, true);
}
/** Another PC's package into this database, merged by id (R-176, December 16th, 2026). Rows this PC lacks are added; nothing here is
 *  deleted. A chat this PC does not have comes in whole ("new"). One it has: when only the drive changed since they last met, the drive's
 *  version of rows both have wins ("forward"); when both changed, this PC's rows stay, both sides' messages are kept, and a message this PC
 *  has half-written that the drive has finished takes the drive's ("merge"). The chat's project and sidebar folder here are kept. Before
 *  December 17th, 2026 both-changed made a "(from the drive)" copy with new ids and only-the-drive replaced every row: an import that way
 *  rolled Igiugig back to December 8th on one PC, and its write-back put that over the drive.
 *  A team package whose team is not here while its chats are (here in another team): the newer team (by when it was made) takes over the
 *  chats, and the older team here loses them and is archived ("takeover"); an older team's package with messages this PC lacks brings
 *  those into the chats only ("chats"); with nothing new it is retired. */
function cmdImport(db, a, ctx) {
  const pkg = path.resolve(String(a.package || ''));
  const m = readJson(path.join(pkg, MANIFEST));
  if (!m || !m.id) throw new Error('No AionDX chat in ' + pkg + '.');
  if (m.retired) return { imported: { id: m.id, skipped: 'retired: an older package of the team "' + ((m.retired.for || {}).name || 'Team') + '"', retired: true } };
  const src = openDb(path.join(pkg, ROWS), true);
  const rows = {};
  try { for (const t of CONV_TABLES.concat(TEAM_TABLES).map((x) => x[0]).concat(['assistant_definitions', 'agent_metadata'])) if (hasTable(src, t)) rows[t] = src.prepare('SELECT * FROM "' + t + '"').all(); } finally { src.close(); }
  const defs = rows.assistant_definitions || [];
  delete rows.assistant_definitions;
  const agents = rows.agent_metadata || [];
  delete rows.agent_metadata;
  const user = { u: ownerFor(db, a.user) };
  // the paths the package's rows were written with, and where its folders are on this PC now
  const pairs = m.workspaces.map((w) => [w.path, path.join(pkg, w.rel)]).filter(([o, n]) => o && o.toLowerCase() !== n.toLowerCase());
  const here = m.convIds.filter((id) => db.prepare('SELECT 1 FROM conversations WHERE id = ?').get(id));
  const last = (a.lastSync || {});   // { version: local version when they last met, exportedAt: the package's then }
  let mode = 'new';
  let olderTeams = [];
  if (here.length && m.kind === 't' && !db.prepare('SELECT 1 FROM teams WHERE id = ?').get(m.id)) {
    const others = teamsWith(db, m.convIds);
    // its chats are plain chats here (the team was turned back into chats on this PC): left alone, and said so (December 3rd, 2026)
    if (!others.length) return { imported: { id: m.id, skipped: 'its chats are on this PC without the team (turned back into chats here), so the team was not brought in' } };
    const made = (t) => Number(t && t.created_at) || 0;
    const pkgTeam = (rows.teams || [])[0] || {};
    if (others.every((t) => made(t) < made(pkgTeam))) { mode = 'takeover'; olderTeams = others; }
    else {
      const news = packageNews(db, pkg, here);
      if (!news.total) {
        const keep = others.slice().sort((x, y) => made(y) - made(x))[0];
        retirePackage(pkg, m, keep);
        return { imported: { id: m.id, skipped: 'retired: an older package of the team "' + (keep.name || 'Team') + '" (' + String(keep.id).slice(0, 8) + '), which this PC has', retired: true } };
      }
      mode = 'chats';
    }
  } else if (here.length) {
    const info = itemInfo(db, { kind: m.kind, id: m.id });
    const localChanged = !last.version || !sameVersion(db, info, last.version);
    const pkgChanged = !last.exportedAt || m.exportedAt !== last.exportedAt;
    if (!pkgChanged) return { imported: { id: m.id, skipped: 'this PC has it as the package has it' + (localChanged ? ' (and newer: it will be written to the package)' : '') } };
    mode = localChanged ? 'merge' : 'forward';
  }
  // which side's version of a row both have stays. new and forward: the package's (a leftover row of a chat deleted here, its session row
  // for one, used to refuse the chat back for good with a duplicate key). merge and chats: this PC's, except a message this PC has
  // half-written that the package has finished. takeover: the package's chat and session rows (they carry the new team's marks).
  const pkgWins = (t, local, inc) => {
    if (mode === 'new' || mode === 'forward') return true;
    if (mode === 'takeover' && (t === 'conversations' || t === 'acp_session' || t === 'conversation_assistant_snapshots')) return true;
    if (t === 'messages') return UNFINISHED.has(String(local.status || '')) && !UNFINISHED.has(String(inc.status || ''));
    return false;
  };
  const fixRow = (t, r) => {
    const o = Object.assign({}, r);
    for (const k of Object.keys(o)) if (typeof o[k] === 'string') o[k] = rewrite(o[k], pairs);
    if ('user_id' in o) o.user_id = user.u;
    return o;
  };
  const keepHere = new Set(['project_id', 'folder_id', 'user_id']);   // this PC's project, sidebar folder and owner of a row it has
  db.exec('BEGIN IMMEDIATE');
  try {
    let added = 0, updated = 0, skipped = 0;
    const agentsAdded = addAgents(db, agents, user.u);
    if (defs.length && hasTable(db, 'assistant_definitions')) {
      const have = new Set(tableCols(db, 'assistant_definitions').map((c) => c.name));
      for (const d0 of defs) {
        if (db.prepare('SELECT 1 FROM assistant_definitions WHERE id = ?').get(d0.id)) continue;
        const d = Object.assign({}, d0);
        if ('user_id' in d) d.user_id = user.u;
        const cols = Object.keys(d).filter((c) => have.has(c));
        db.prepare('INSERT OR IGNORE INTO assistant_definitions (' + cols.map((c) => '"' + c + '"').join(',') + ') VALUES (' + cols.map(() => '?').join(',') + ')').run(...cols.map((c) => d[c]));
      }
    }
    // a link to something this PC does not have (and the package did not bring): a column that may be empty is emptied, else the row
    // is left out, so one stale link never refuses a whole chat
    const fkCache = new Map();
    const linksOf = (t) => { if (!fkCache.has(t)) { let l = []; try { l = db.prepare('PRAGMA foreign_key_list("' + t + '")').all(); } catch { /* none */ } fkCache.set(t, l); } return fkCache.get(t); };
    const notNull = (t, c) => tableCols(db, t).some((x) => x.name === c && x.notnull);
    const linked = (t, r) => {
      for (const f of linksOf(t)) {
        const v = r[f.from];
        if (v === null || v === undefined) continue;
        if (!hasTable(db, f.table)) continue;
        if (db.prepare('SELECT 1 FROM "' + f.table + '" WHERE "' + (f.to || 'id') + '" = ?').get(v)) continue;
        if (notNull(t, f.from)) return false;
        r[f.from] = null;
      }
      return true;
    };
    // tables in the order their links need: chats before their messages, a team before its mail
    const order = ['teams', 'conversations'].concat(Object.keys(rows).filter((t) => t !== 'teams' && t !== 'conversations'));
    for (const t of order) {
      const list = rows[t];
      if (!list || !list.length || !hasTable(db, t)) continue;
      if (mode === 'chats' && TEAM_TABLES.some((x) => x[0] === t)) continue;   // the older team's own rows stay out
      const have = new Set(tableCols(db, t).map((c) => c.name));
      const pk = pkOf(db, t);
      const convCol = (CONV_TABLES.find((x) => x[0] === t) || [])[1];
      const getLocal = pk ? db.prepare('SELECT * FROM "' + t + '" WHERE "' + pk + '" = ?') : null;
      for (const r0 of list) {
        if (mode === 'chats' && convCol && !here.includes(r0[convCol])) continue;   // a member chat this PC never had stays with its team
        const r = fixRow(t, r0);
        const local = getLocal && r[pk] !== undefined && r[pk] !== null ? getLocal.get(r[pk]) : null;
        if (local) {
          if (!pkgWins(t, local, r)) continue;
          const cols = Object.keys(r).filter((c) => have.has(c) && c !== pk && !keepHere.has(c) && r[c] !== local[c]);
          if (!cols.length) continue;
          if (!linked(t, r)) { skipped++; continue; }
          db.prepare('UPDATE "' + t + '" SET ' + cols.map((c) => '"' + c + '" = ?').join(', ') + ' WHERE "' + pk + '" = ?').run(...cols.map((c) => r[c]), r[pk]);
          updated++;
          continue;
        }
        if ('project_id' in r) r.project_id = null;   // a project and a folder are this PC's own
        if ('folder_id' in r) r.folder_id = null;
        if (!linked(t, r)) { skipped++; continue; }
        const cols = Object.keys(r).filter((c) => have.has(c));
        db.prepare('INSERT INTO "' + t + '" (' + cols.map((c) => '"' + c + '"').join(',') + ') VALUES (' + cols.map(() => '?').join(',') + ')').run(...cols.map((c) => r[c]));
        added++;
      }
    }
    // the older team here gives up the chats the newer one took, and is archived when its lead went (never deleted)
    const tookOver = [];
    for (const t of olderTeams) {
      let ag = []; try { ag = JSON.parse(t.agents || '[]'); } catch { ag = []; }
      const gone = ag.filter((x) => x && m.convIds.includes(x.conversation_id));
      const left = ag.filter((x) => !(x && m.convIds.includes(x.conversation_id)));
      const leadGone = gone.some((x) => x.role === 'lead' || x.slot_id === t.lead_agent_id) || !left.length;
      const now = Date.now();
      const tcols = new Set(tableCols(db, 'teams').map((c) => c.name));
      const sets = ['agents = ?', 'updated_at = ?'], vals = [JSON.stringify(left), now];
      if (tcols.has('agents_version')) sets.push('agents_version = agents_version + 1');
      if (leadGone && tcols.has('archived_at')) { sets.push('archived_at = ?'); vals.push(now); }
      db.prepare('UPDATE teams SET ' + sets.join(', ') + ' WHERE id = ?').run(...vals, t.id);
      tookOver.push({ id: t.id, name: t.name || 'Team', chats: gone.length, archived: leadGone });
    }
    // rows this PC has that the package lacks: the next write-back puts them on the drive, so both PCs end with everything
    let kept = 0;
    if (mode !== 'new') {
      const ids = mode === 'chats' ? here : m.convIds;
      for (const [t, col] of [['messages', 'conversation_id']].concat(m.kind === 't' && mode !== 'chats' ? [['mailbox', 'team_id'], ['team_tasks', 'team_id']] : [])) {
        if (!hasTable(db, t)) continue;
        const pkIds = new Set((rows[t] || []).map((r) => r.id));
        const keys = col === 'team_id' ? [m.id] : ids;
        if (!keys.length) continue;
        for (const r of db.prepare('SELECT id FROM "' + t + '" WHERE "' + col + '" IN (' + keys.map(() => '?').join(',') + ')').all(...keys)) if (!pkIds.has(r.id)) kept++;
      }
    }
    db.exec('COMMIT');
    // every working folder the chat names is there after it comes in (December 15th, 2026: a chat that came in named a folder that did not
    // exist, so its agent could not start)
    const foldersMade = [];
    for (const w of m.workspaces || []) { const d = path.join(pkg, w.rel); if (!exists(d)) { try { fs.mkdirSync(d, { recursive: true }); foldersMade.push(d); } catch { /* reported below as missing */ } } }
    // history files name the folder where the chat first lived (home) as well as where the package was written
    const histPairs = pairs.concat(m.workspaces.map((w) => [m.home && m.home[w.convId || '_team'], path.join(pkg, w.rel)]).filter(([o, n]) => o && o.toLowerCase() !== n.toLowerCase()));
    const hist = importHistory(ctx.home, pkg, m, histPairs);
    let version = null, convIds = mode === 'chats' ? here : m.convIds;
    if (mode !== 'chats') { try { const inf = itemInfo(db, { kind: m.kind, id: m.id }); version = localVersion(db, inf); convIds = inf.convIds; } catch { /* counted next time */ } }
    // a journal of the import: what came in and for whom (ids and counts only), so support can tell when and how it ran
    try { const j = newJournal(ctx.work, 'import ' + m.kind + ':' + m.id); j.state = 'imported'; j.info = { id: m.id, kind: m.kind, mode, owner: user.u, added, updated, kept, skipped, agentsAdded, history: hist.files, tookOver, foldersMade, package: pkg, at: Date.now() }; j.save(); } catch { /* no journal: the import stands */ }
    // the agents the chats need that are on neither PC as custom agents nor built in here (a missing record makes a chat fail on its first message)
    const needs = agentIdsOf({ conversations: rows.conversations || [], acp_session: rows.acp_session || [], teams: rows.teams || [] })
      .filter((id) => hasTable(db, 'agent_metadata') && !db.prepare('SELECT 1 FROM agent_metadata WHERE agent_id = ? AND (user_id IS NULL OR user_id = ?)').get(id, user.u));
    return { imported: { id: m.id, from: m.id, kind: m.kind, name: m.name, mode, rows: added + updated, added, updated, kept, skipped, owner: user.u, convIds, agentsAdded, agentsMissing: needs,
      history: hist.files, historyFolded: hist.folded, foldersMade, tookOver, version, exportedAt: m.exportedAt, group: m.group || null, archived: !!m.archived } };
  } catch (e) { try { db.exec('ROLLBACK'); } catch { /* none */ } throw e; }
}

/** Every chat (not in a team) and every team, with where its working folder is, whether that folder is there, and whether it is placed (a
 *  package's manifest beside it). Read only. Archived ones are left out. */
function cmdStatus(db) {
  const items = [];
  const teamOf = new Map();
  const teams = hasTable(db, 'teams') ? db.prepare('SELECT id, name, workspace, agents, updated_at' + (tableCols(db, 'teams').some((c) => c.name === 'archived_at') ? ', archived_at' : ', NULL AS archived_at') + ' FROM teams').all() : [];
  for (const t of teams) {
    let agents = []; try { agents = JSON.parse(t.agents || '[]'); } catch { /* none */ }
    for (const a of agents) if (a && a.conversation_id) teamOf.set(a.conversation_id, t.id);
  }
  const look = (ws, id) => {
    if (!ws) return { exists: false, placed: false };
    const there = exists(ws);
    const at = there ? pkgDirOf(ws, id) : null;
    return { exists: there, placed: !!at, package: at ? at.dir : null, packaged: looksPackaged(ws, id) };
  };
  // a package folder named otherwise than its chat is now (folders were named once, at the move): the name it would get
  const named = (pkg, name, id) => { if (!pkg) return {}; const want = safeName(name) + ' (' + String(id).slice(0, 8) + ')'; return path.basename(pkg) === want ? {} : { folderName: path.basename(pkg), wantName: want }; };
  const hasArch = tableCols(db, 'conversations').some((c) => c.name === 'archived_at');
  for (const c of db.prepare('SELECT id, name, extra, updated_at' + (hasArch ? ', archived_at' : ', NULL AS archived_at') + ' FROM conversations').all()) {
    let e = {}; try { e = JSON.parse(c.extra || '{}'); } catch { /* none */ }
    if (teamOf.has(c.id) || e.teamId) continue;
    const ws = typeof e.workspace === 'string' ? e.workspace : '';
    const where = look(ws, c.id);
    // November 19th, 2026 (the user: an archived chat "stays where it's stored ... and it remains archived until it's restored or deleted"):
    // an archived chat kept in a place is still listed, marked archived, so it is still written to its package (archived there too)
    if (c.archived_at && !where.placed) continue;
    items.push(Object.assign({ kind: 'c', id: c.id, name: c.name || 'Chat', ws, custom: !!e.customWorkspace, updated: c.updated_at || 0, convIds: [c.id], archived: !!c.archived_at }, where, named(where.package, c.name || 'Chat', c.id)));
  }
  for (const t of teams) {
    if (t.archived_at && !look(t.workspace || '', t.id).placed) continue;
    let agents = []; try { agents = JSON.parse(t.agents || '[]'); } catch { /* none */ }
    const tw = look(t.workspace || '', t.id);
    items.push(Object.assign({ kind: 't', id: t.id, name: t.name || 'Team', ws: t.workspace || '', custom: true, members: agents.length, updated: t.updated_at || 0, archived: !!t.archived_at, convIds: agents.map((a) => a && a.conversation_id).filter(Boolean) }, tw, named(tw.package, t.name || 'Team', t.id)));
  }
  return { items };
}

module.exports = { cmdStatus, rewrite, spellings, mangle, localVersion, localVersionOld, sameVersion, ownerFor, agentRowsFor, addAgents, homeHere, packageLayout, cmdMove, cmdBack, cmdRelink, cmdExport, cmdImport, cmdRename, clearGoneTeams, rebindProjects, packageNews, undoJournal, openDb, syncTree, sharedPlace, safeName, MANIFEST, ROWS, DRIVE_INDEX };

if (require.main === module) {
  const cmd = argv[0];
  const done = (o, code) => { process.stdout.write(JSON.stringify(o) + '\n'); process.exit(code || 0); };
  let db = null;
  try {
    const args = opt('--json-file') ? JSON.parse(fs.readFileSync(opt('--json-file'), 'utf8')) : opt('--json') ? JSON.parse(opt('--json')) : {};
    const dbFile = opt('--db');
    if (!dbFile || !exists(dbFile)) done({ ok: false, error: 'No chats database at ' + dbFile + '.' }, 1);
    const ctx = { home: opt('--home', os.homedir()), work: opt('--work', path.join(os.tmpdir(), 'aiondx-place')), dataDir: path.dirname(path.dirname(path.resolve(dbFile))) };
    db = openDb(dbFile, cmd === 'status');
    const r = cmd === 'move' ? cmdMove(db, args, ctx) : cmd === 'back' ? cmdBack(db, args, ctx) : cmd === 'relink' ? cmdRelink(db, args, ctx)
      : cmd === 'status' ? cmdStatus(db) : cmd === 'export' ? cmdExport(db, args, ctx) : cmd === 'import' ? cmdImport(db, args, ctx)
      : cmd === 'tidy' ? cmdTidy(db, args, ctx) : cmd === 'rename' ? cmdRename(db, args, ctx)
      : cmd === 'undo' ? (() => { const j = readJson(args.journal); if (!j) throw new Error('No journal at ' + args.journal + '.'); const left = undoJournal(j, db); return { undone: !left.length, left }; })()
      : null;
    if (!r) done({ ok: false, error: 'Commands: status, move, back, relink, export, import, tidy, rename, undo.' }, 1);
    db.close(); db = null;
    done(Object.assign({ ok: true }, r));
  } catch (e) {
    try { if (db) db.close(); } catch { /* closed */ }
    done({ ok: false, error: e.message, partial: e.partial }, e.code === 2 ? 2 : 1);
  }
}
