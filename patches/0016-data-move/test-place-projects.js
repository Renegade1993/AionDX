#!/usr/bin/env node
'use strict';
/**
 * test-place-projects.js - AionCore's project record of a chat's working folder follows the chat when it moves (aiondx-place-move.js,
 * rebindProjects; December 17th, 2026). Made-up AionDX folder; nothing of this PC's chats is touched.
 *
 *   node patches\0016-data-move\test-place-projects.js
 *
 * Every chat and team is bound to a project (project_id, folder_id) whose workspace entry names a folder (AionCore's folders and
 * project_explorer tables, their real schema). A move rewrote the chat's paths and left that record naming the old folder, so AionCore could
 * not watch the folder and a file attached from the Files panel resolved against a folder that was gone. Checked: a move clears the binding
 * (AionCore binds again on its next read) or points it at the record AionCore already has for the new folder (stored in either case);
 * move back finds the first record again; a failed move puts the binding back; the start-up tidy repairs chats moved before this fix and
 * leaves alone a chat bound on purpose to another folder that is there; a team's own binding follows too.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');
const { pathToFileURL } = require('url');

const TOOL = path.join(__dirname, 'aiondx-place-move.js');
const BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-projects-'));
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + String(detail).slice(0, 600) + ']')); };
const deadline = setTimeout(() => { console.log('DEADLINE'); process.exit(2); }, 180000);
process.on('exit', () => { try { fs.rmSync(BASE, { recursive: true, force: true }); } catch { /* best effort */ } });

const SCHEMA = `
CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT);
CREATE TABLE conversations (id TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id), name TEXT, type TEXT, extra TEXT, model TEXT, status TEXT, source TEXT, pinned INTEGER, created_at INTEGER, updated_at INTEGER, project_id TEXT, folder_id TEXT);
CREATE TABLE messages (id TEXT PRIMARY KEY, conversation_id TEXT REFERENCES conversations(id), msg_id TEXT, type TEXT, content TEXT, position TEXT, status TEXT, hidden INTEGER, created_at INTEGER);
CREATE TABLE teams (id TEXT PRIMARY KEY, user_id TEXT, name TEXT, workspace TEXT, workspace_mode TEXT, agents TEXT, lead_agent_id TEXT, created_at INTEGER, updated_at INTEGER, project_id TEXT, folder_id TEXT);
CREATE TABLE mailbox (id TEXT PRIMARY KEY, team_id TEXT REFERENCES teams(id), to_agent_id TEXT, from_agent_id TEXT, type TEXT, content TEXT, files TEXT, read INTEGER, created_at INTEGER);
CREATE TABLE team_tasks (id TEXT PRIMARY KEY, team_id TEXT, subject TEXT, description TEXT, status TEXT, metadata TEXT, created_at INTEGER, updated_at INTEGER);
CREATE TABLE cron_jobs (id TEXT PRIMARY KEY, name TEXT, enabled INTEGER, payload_message TEXT, agent_config TEXT, conversation_id TEXT, user_id TEXT, created_at INTEGER, updated_at INTEGER);
CREATE TABLE projects (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, user_id TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE folders (id INTEGER PRIMARY KEY AUTOINCREMENT, folder_id TEXT NOT NULL, resource_uri TEXT NOT NULL, resource_canonical TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE UNIQUE INDEX idx_folders_folder_id_unique ON folders(folder_id);
CREATE UNIQUE INDEX idx_folders_resource_canonical_unique ON folders(resource_canonical);
CREATE TABLE project_explorer (id INTEGER PRIMARY KEY AUTOINCREMENT, pe_id TEXT NOT NULL, project_id TEXT NOT NULL, owner_user_id TEXT NOT NULL DEFAULT 'system_default_user', folder_id TEXT NOT NULL, role TEXT NOT NULL, display_name TEXT, order_index INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE UNIQUE INDEX idx_project_explorer_pe_id_unique ON project_explorer(pe_id);
CREATE UNIQUE INDEX idx_project_explorer_one_workspace ON project_explorer(project_id) WHERE role = 'workspace';
CREATE UNIQUE INDEX idx_project_explorer_one_workspace_folder ON project_explorer(owner_user_id, folder_id) WHERE role = 'workspace';`;

const home = path.join(BASE, 'home');
const data = path.join(BASE, 'AionDX');
const inner = path.join(data, 'aionui');
const convs = path.join(inner, 'conversations', 'users', 'u1', '2026', '12', '17');
const dbFile = path.join(inner, 'aiondx-backend.db');
const work = path.join(BASE, 'work');
const ws = { p1: path.join(convs, 'temp-p1'), p2: path.join(convs, 'temp-p2'), p3: path.join(convs, 'temp-p3'), t1: path.join(convs, 'team-t1') };
const elsewhere = path.join(BASE, 'My Projects', 'Chosen (on purpose)');   // a project folder picked for a chat: it is there, and stays
fs.mkdirSync(path.join(home, '.claude', 'projects'), { recursive: true });
for (const d of Object.values(ws).concat([elsewhere])) { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'a.txt'), 'x'); }
fs.mkdirSync(path.join(elsewhere, 'sub'), { recursive: true });
fs.mkdirSync(inner, { recursive: true });

// AionCore's canonical form: the path lowercased (the drive letter stays upper), as a file URI; rows written by older versions kept the case
const uri = (p) => pathToFileURL(p).href;
const canon = (p) => uri(p.toLowerCase()).replace(/^file:\/\/\/([a-z]):/, (x, d) => 'file:///' + d.toUpperCase() + ':');
{
  const db = new DatabaseSync(dbFile);
  db.exec(SCHEMA);
  db.prepare('INSERT INTO users VALUES (?,?)').run('u1', 'someone');
  let n = 0;
  const project = (name, dir, kind, keepCase) => {
    n++;
    const pid = 'project_' + n, fid = 'folder_' + n;
    db.prepare('INSERT INTO projects (project_id, user_id, name, kind, created_at, updated_at) VALUES (?,?,?,?,?,?)').run(pid, 'u1', name, kind, 1, 1);
    db.prepare('INSERT INTO folders (folder_id, resource_uri, resource_canonical, created_at, updated_at) VALUES (?,?,?,?,?)').run(fid, uri(dir), keepCase ? uri(dir) : canon(dir), 1, 1);
    db.prepare('INSERT INTO project_explorer (pe_id, project_id, owner_user_id, folder_id, role, created_at, updated_at) VALUES (?,?,?,?,?,?,?)').run('pe_' + n, pid, 'u1', fid, 'workspace', 1, 1);
    return [pid, fid];
  };
  const insC = db.prepare('INSERT INTO conversations (id, user_id, name, type, extra, created_at, updated_at, project_id, folder_id) VALUES (?,?,?,?,?,?,?,?,?)');
  const b1 = project('temp-p1', ws.p1, 'temp', false);
  insC.run('p1', 'u1', 'Chat one', 'acp', JSON.stringify({ backend: 'claude', workspace: ws.p1 }), 1, 100, ...b1);
  const b2 = project('temp-p2', ws.p2, 'temp', true);   // an old row: its canonical kept the case
  insC.run('p2', 'u1', 'Chat two', 'acp', JSON.stringify({ backend: 'claude', workspace: ws.p2 }), 1, 100, ...b2);
  const b3 = project('temp-p3', ws.p3, 'temp', false);
  insC.run('p3', 'u1', 'Chat three', 'acp', JSON.stringify({ backend: 'claude', workspace: ws.p3 }), 1, 100, ...b3);
  const be = project('Chosen (on purpose)', elsewhere, 'standard', false);
  insC.run('p4', 'u1', 'Chat four', 'acp', JSON.stringify({ backend: 'claude', workspace: path.join(elsewhere, 'sub') }), 1, 100, ...be);   // bound on purpose to the folder above its own
  const bt = project('team-t1', ws.t1, 'temp', false);
  insC.run('m1', 'u1', 'Lead', 'acp', JSON.stringify({ backend: 'claude', workspace: ws.t1, teamId: 't1' }), 1, 100, ...bt);
  insC.run('m2', 'u1', 'Helper', 'acp', JSON.stringify({ backend: 'claude', workspace: ws.t1, teamId: 't1' }), 1, 100, ...bt);
  db.prepare('INSERT INTO cron_jobs VALUES (?,?,?,?,?,?,?,?,?)').run('job1', 'Daily check', 1, 'check the list', JSON.stringify({ backend: 'claude', workspace: ws.p1 }), 'p1', 'u1', 1, 1);
  db.prepare('INSERT INTO teams (id, user_id, name, workspace, workspace_mode, agents, lead_agent_id, created_at, updated_at, project_id, folder_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run('t1', 'u1', 'Team One', ws.t1, 'shared', JSON.stringify([{ slot_id: 's1', name: 'Lead', role: 'lead', conversation_id: 'm1' }, { slot_id: 's2', name: 'Helper', conversation_id: 'm2' }]), 's1', 1, 100, ...bt);
  db.close();
}
function run(cmd, args, env) {
  const jf = path.join(BASE, 'args-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.json');
  fs.writeFileSync(jf, JSON.stringify(args));
  const r = spawnSync(process.execPath, [TOOL, cmd, '--db', dbFile, '--home', home, '--work', work, '--json-file', jf],
    { encoding: 'utf8', timeout: 120000, windowsHide: true, env: Object.assign({}, process.env, env || {}) });
  let out = null; try { out = JSON.parse((r.stdout || '').trim().split('\n').pop()); } catch { /* not JSON */ }
  return { code: r.status, out, raw: (r.stdout || '') + (r.stderr || '') };
}
const row = (t, id) => { const db = new DatabaseSync(dbFile, { readOnly: true }); try { return db.prepare('SELECT project_id, folder_id FROM "' + t + '" WHERE id = ?').get(id); } finally { db.close(); } };
const bindOf = (t, id) => { const r = row(t, id); return r ? (r.project_id || 'null') + '/' + (r.folder_id || 'null') : 'gone'; };
const wsOf = (id) => { const db = new DatabaseSync(dbFile, { readOnly: true }); try { return JSON.parse(db.prepare('SELECT extra FROM conversations WHERE id = ?').get(id).extra).workspace; } finally { db.close(); } };
const exec = (sql, ...a) => { const db = new DatabaseSync(dbFile); try { return db.prepare(sql).run(...a); } finally { db.close(); } };

try {
  // 1. a move to a folder AionCore has no record of: the binding is cleared, so AionCore binds the chat afresh when it next reads it
  const place = path.join(BASE, 'Kept chats');
  let r = run('move', { items: [{ kind: 'c', id: 'p1' }], to: place });
  check('move: ok', r.code === 0 && r.out && r.out.ok, r.raw);
  check('move: the chat no longer names the project of the folder it left (cleared, for AionCore to bind again)', bindOf('conversations', 'p1') === 'null/null', bindOf('conversations', 'p1'));
  check('move: a chat that did not move keeps its binding', bindOf('conversations', 'p3') === 'project_3/folder_3', bindOf('conversations', 'p3'));
  const jobWs = () => { const db = new DatabaseSync(dbFile, { readOnly: true }); try { return JSON.parse(db.prepare("SELECT agent_config FROM cron_jobs WHERE id = 'job1'").get().agent_config).workspace; } finally { db.close(); } };
  check('move: a scheduled task on the chat names the chat\'s new folder (R-179)', jobWs() === wsOf('p1') && jobWs() !== ws.p1, jobWs() + ' vs ' + wsOf('p1'));
  check('move: the task is not written into the package (it is this PC\'s)', (() => { const pk = new DatabaseSync(path.join(path.dirname(wsOf('p1')), 'aiondx-chat.db'), { readOnly: true }); try { return !pk.prepare("SELECT 1 FROM sqlite_master WHERE name = 'cron_jobs'").get(); } finally { pk.close(); } })());

  // 2. move back: the record of the first folder is still there, and the chat is pointed at it again
  r = run('back', { items: [{ kind: 'c', id: 'p1' }] });
  check('back: ok', r.code === 0 && r.out && r.out.ok, r.raw);
  const back = row('conversations', 'p1');
  check('back: the chat is bound to the record of its first folder again', back.project_id === 'project_1' && back.folder_id === 'folder_1', JSON.stringify(back));
  check('back: the task follows it home', jobWs() === ws.p1, jobWs());

  // 3. AionCore already has a record for the new folder (an old row that kept its case): the chat is pointed at that one
  const place2 = path.join(BASE, 'Second place');
  const dest2 = path.join(place2, 'Chat two (p2)', 'workspace');   // a folder under AionDX's data folder goes in as "workspace"
  exec('INSERT INTO projects (project_id, user_id, name, kind, created_at, updated_at) VALUES (?,?,?,?,?,?)', 'project_new', 'u1', 'temp-p2', 'standard', 2, 2);
  exec('INSERT INTO folders (folder_id, resource_uri, resource_canonical, created_at, updated_at) VALUES (?,?,?,?,?)', 'folder_new', uri(dest2), uri(dest2), 2, 2);
  exec('INSERT INTO project_explorer (pe_id, project_id, owner_user_id, folder_id, role, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', 'pe_new', 'project_new', 'u1', 'folder_new', 'workspace', 2, 2);
  r = run('move', { items: [{ kind: 'c', id: 'p2' }], to: place2 });
  check('move to a folder AionCore knows: ok', r.code === 0 && r.out && r.out.ok && fs.existsSync(path.join(dest2, 'a.txt')), wsOf('p2') + ' ' + r.raw);
  check('move to a folder AionCore knows: the chat is bound to that folder\'s record (found whatever its case)', bindOf('conversations', 'p2') === 'project_new/folder_new', bindOf('conversations', 'p2'));

  // 4. a move that fails midway puts the binding back with everything else
  r = run('move', { items: [{ kind: 'c', id: 'p3' }], to: path.join(BASE, 'Never') }, { AIONDX_PLACE_FAIL_AFTER: 'rows' });
  check('a failed move: refused', !(r.out && r.out.ok && (r.out.moved || []).length), r.raw);
  check('a failed move: the binding is as it was', bindOf('conversations', 'p3') === 'project_3/folder_3' && fs.existsSync(path.join(ws.p3, 'a.txt')), bindOf('conversations', 'p3'));

  // 5. a team: the team's own binding follows, and its members'
  r = run('move', { items: [{ kind: 't', id: 't1' }], to: place });
  check('team move: ok', r.code === 0 && r.out && r.out.ok, r.raw);
  check('team move: the team and both members no longer name the folder they left',
    bindOf('teams', 't1') === 'null/null' && bindOf('conversations', 'm1') === 'null/null' && bindOf('conversations', 'm2') === 'null/null',
    [bindOf('teams', 't1'), bindOf('conversations', 'm1'), bindOf('conversations', 'm2')].join(' '));

  // 6. the start-up tidy: a chat moved before this fix (its record names a folder that is gone, its working folder is somewhere else)
  const moved = path.join(BASE, 'Moved by hand', 'temp-p3');
  fs.mkdirSync(path.dirname(moved), { recursive: true });
  fs.renameSync(ws.p3, moved);
  exec('UPDATE conversations SET extra = ? WHERE id = ?', JSON.stringify({ backend: 'claude', workspace: moved }), 'p3');
  const before = fs.existsSync(path.join(work, 'place-move')) ? fs.readdirSync(path.join(work, 'place-move')).length : 0;
  r = run('tidy', {});
  check('tidy: ok, and says how many it put right', r.code === 0 && r.out && r.out.ok && r.out.rebound === 1, r.raw);
  check('tidy: the chat moved before no longer names the gone folder', bindOf('conversations', 'p3') === 'null/null', bindOf('conversations', 'p3'));
  check('tidy: a chat bound on purpose to a folder that is there is left alone', bindOf('conversations', 'p4') === 'project_4/folder_4', bindOf('conversations', 'p4'));
  check('tidy: chats bound to their own folder are left alone', bindOf('conversations', 'p1') === 'project_1/folder_1' && bindOf('conversations', 'p2') === 'project_new/folder_new');
  const after = fs.readdirSync(path.join(work, 'place-move')).length;
  check('tidy: it kept a journal of the change', after === before + 1, before + ' -> ' + after);
  r = run('tidy', {});
  const again = fs.readdirSync(path.join(work, 'place-move')).length;
  check('tidy again: nothing to do, and no journal for nothing', r.out && r.out.ok && !r.out.rebound && again === after, JSON.stringify(r.out) + ' ' + again);
} catch (e) {
  check('no exception', false, e.stack);
} finally {
  clearTimeout(deadline);
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exitCode = fail ? 1 : 0;
}
