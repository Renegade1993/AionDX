#!/usr/bin/env node
'use strict';
/**
 * test-history-goes-on.js - an agent's own history never goes back to an older state: when a chat's history is copied between two PCs, and when
 * a move is undone after the agents have gone on. Made-up folders only.
 *
 *   node patches\0016-data-move\test-history-goes-on.js [folder with the two tools to test]
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');

const DIR = path.resolve(process.argv[2] || __dirname);
const PLACE = path.join(DIR, 'aiondx-place-move.js'), DATA = path.join(DIR, 'aiondx-data-move.js');
const { syncTree } = require(PLACE);
const BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-goes-on-'));
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + String(detail).slice(0, 500) + ']')); };
const part = (name, f) => { try { f(); } catch (e) { check(name + ' (stopped)', false, e.stack); } };
process.on('exit', () => { try { fs.rmSync(BASE, { recursive: true, force: true }); } catch { /* best effort */ } });
const W = (f, s, when) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); if (when) fs.utimesSync(f, when, when); return f; };
const R = (f) => fs.readFileSync(f, 'utf8');
const NOW = Date.now(), at = (min) => new Date(NOW + min * 60000);
const says = (...ids) => ids.map((id) => JSON.stringify({ type: 'user', message: { uuid: 'inner', text: 'says "uuid":"x"' }, uuid: id }) + '\n').join('');
const mangle = (p) => p.replace(/[^A-Za-z0-9]/g, '-');

// ---------------------------------------------------------------- copying between two PCs
let n = 0;
/** One file on both sides, copied once: what is there afterwards, and what was put aside. */
function copied(name, source, target, sMin, tMin, pairs) {
  const d = path.join(BASE, 'sync' + n++), from = path.join(d, 'from'), to = path.join(d, 'to');
  W(path.join(from, name), source, at(sMin)); W(path.join(to, name), target, at(tMin));
  const count = syncTree(from, to, pairs);
  const aside = fs.readdirSync(to).filter((f) => f !== name).map((f) => R(path.join(to, f)));
  return { d, from, to, count, now: R(path.join(to, name)), aside };
}
part('copying', () => {
  let r = copied('s.jsonl', says('a', 'b', 'c'), says('a', 'b', 'd'), 0, -5);
  check('both went on: the newer goes on, the other one is put aside whole', r.now === says('a', 'b', 'c') && r.aside.length === 1 && r.aside[0] === says('a', 'b', 'd'), JSON.stringify(r.aside));
  const t = path.join(r.to, 's.jsonl');
  fs.utimesSync(t, at(-9), at(-9)); fs.appendFileSync(path.join(r.from, 's.jsonl'), says('e')); syncTree(r.from, r.to);
  check('  ... and once only; a put-aside file is not copied on', fs.readdirSync(r.to).length === 2 && syncTree(r.to, path.join(r.d, 'third')) === 1);
  r = copied('s.jsonl', says('a', 'b', 'c'), says('a', 'b'), -60, 0);
  check('longer, but dated earlier (a clock that is behind): it is copied, nothing to put aside', r.now === says('a', 'b', 'c') && !r.aside.length);
  r = copied('s.jsonl', says('a'), says('a', 'b'), 60, 0);
  check('shorter, but dated later (a clock that is ahead): the longer one here stays', r.now === says('a', 'b') && r.count === 0);
  r = copied('s.jsonl', says('a'), says('a', 'b'), 0, 0);
  check('shorter at the same time: the longer one here stays', r.now === says('a', 'b'));
  r = copied('s.jsonl', says('a') + says('b').slice(0, -9), says('a', 'c'), 60, 0);
  check('a line that is not finished does not count as a message', r.now === says('a', 'c'));
  const P = 'C:\\one\\ws', Q = 'D:\\another\\longer\\ws', line = (id, p) => JSON.stringify({ uuid: id, cwd: p }) + '\n';
  r = copied('s.jsonl', line('a', P), line('a', Q), 0, 0, [[P, Q]]);
  check('the same history with other paths, at the same time, is not written again', r.count === 0 && r.now === line('a', Q));
  // files without ids
  r = copied('journal.jsonl', '{"n":1}\n{"n":2}\n', '{"n":1}\n', 5, 0);
  check('a file without ids that only grew is replaced, with nothing put aside', r.now === '{"n":1}\n{"n":2}\n' && !r.aside.length);
  const pl = (p) => JSON.stringify({ cwd: p }) + '\n';
  r = copied('journal.jsonl', pl(P) + pl('x'), pl(Q), 5, 0, [[P, Q]]);
  check('  ... also when its paths were rewritten', r.now === pl(Q) + pl('x') && !r.aside.length);
  r = copied('memory.md', 'new note', 'my note', 5, 0);
  check('notes changed on both PCs: the newer goes on, the old one is put aside', r.now === 'new note' && r.aside.join() === 'my note');
  for (let i = 1; i <= 5; i++) { fs.utimesSync(path.join(r.to, 'memory.md'), at(i * 10 - 5), at(i * 10 - 5)); W(path.join(r.from, 'memory.md'), 'edit ' + i, at(i * 10)); syncTree(r.from, r.to); }
  const kept = fs.readdirSync(r.to).filter((f) => f !== 'memory.md').map((f) => R(path.join(r.to, f))).sort();
  check('  ... and only the newest three of them are kept', kept.join() === 'edit 2,edit 3,edit 4', kept.join());
  r = copied('s.jsonl', says('a', 'z0'), says('a', 'y0'), 5, 0);
  for (let i = 1; i <= 4; i++) { W(path.join(r.to, 's.jsonl'), says('a', 'y' + i), at(i * 10)); W(path.join(r.from, 's.jsonl'), says('a', 'z' + i), at(i * 10 + 5)); syncTree(r.from, r.to); }
  check('  ... but every put-aside history with messages stays', fs.readdirSync(r.to).length === 6, fs.readdirSync(r.to).join());
});
part('growing', () => {   // the agent writes a message while the copy is made
  const d = path.join(BASE, 'grow'), t = path.join(d, 'to', 's.jsonl');
  W(path.join(d, 'from', 's.jsonl'), says('a', 'b'), at(0)); W(t, says('a'), at(-5));
  const real = fs.copyFileSync;
  fs.copyFileSync = (...a) => { real(...a); fs.copyFileSync = real; fs.appendFileSync(t, says('mine')); };
  try { syncTree(path.join(d, 'from'), path.join(d, 'to')); } finally { fs.copyFileSync = real; }
  check('the file here grows during the copy: it is left for the next round, with nothing left over', R(t) === says('a', 'mine') && fs.readdirSync(path.join(d, 'to')).length === 1, R(t));
});

// ---------------------------------------------------------------- Undo of a chat's move, after further work
part('undo of a move', () => {
  const home = path.join(BASE, 'home'), data = path.join(BASE, 'AionDX'), dbFile = path.join(data, 'aionui', 'aiondx-backend.db');
  const ws = path.join(data, 'aionui', 'conversations', 'chat-c1');
  W(path.join(ws, 'a.txt'), 'x'); fs.mkdirSync(path.join(home, '.claude', 'projects'), { recursive: true });
  const db = new DatabaseSync(dbFile);
  db.exec('CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT); CREATE TABLE conversations (id TEXT PRIMARY KEY, user_id TEXT, name TEXT, extra TEXT, updated_at INTEGER); CREATE TABLE messages (id TEXT PRIMARY KEY, conversation_id TEXT, content TEXT, created_at INTEGER)');
  db.prepare('INSERT INTO users VALUES (?,?)').run('u1', 'someone');
  db.prepare('INSERT INTO conversations VALUES (?,?,?,?,?)').run('c1', 'u1', 'Chat', JSON.stringify({ workspace: ws }), 1);
  db.close();
  const run = (cmd, args) => {
    const f = W(path.join(BASE, 'args.json'), JSON.stringify(args));
    const r = spawnSync(process.execPath, ['--no-warnings', PLACE, cmd, '--db', dbFile, '--home', home, '--work', path.join(BASE, 'work'), '--json-file', f], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
    try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch { throw new Error(r.stdout + r.stderr); }
  };
  const L = (o) => JSON.stringify(o) + '\n';
  const files = {
    codex: W(path.join(home, '.codex', 'sessions', '2026', 'rollout-1.jsonl'), L({ cwd: ws }) + L({ text: 'before' }), at(-600)),
    gemini: W(path.join(home, '.gemini', 'chat.json'), JSON.stringify({ cwd: ws, said: ['before'] }), at(-600)),
    claude: W(path.join(home, '.claude.json'), JSON.stringify({ projects: { [ws]: { trusted: true } } }), at(-600)),
    same: W(path.join(home, '.qwen', 'notes.md'), 'worked in ' + ws + ' today', at(-600)),
    gone: W(path.join(home, '.codex', 'sessions', '2026', 'rollout-2.jsonl'), L({ cwd: ws }), at(-600)),
    old: W(path.join(home, '.codex', 'sessions', '2026', 'rollout-3.jsonl'), L({ cwd: ws }), at(-600)),
    unread: W(path.join(home, '.codex', 'sessions', '2026', 'rollout-4.jsonl'), L({ cwd: ws }), at(-600)),
  };
  const before = R(files.same);
  const m = run('move', { items: [{ kind: 'c', id: 'c1' }], to: path.join(BASE, 'place') });
  const there = JSON.parse(R(files.gemini)).cwd;
  check('a chat is moved and its agents\' files follow', m.ok && there.startsWith(m.moved[0].package + path.sep) && fs.existsSync(path.join(there, 'a.txt')), JSON.stringify(m));
  fs.appendFileSync(files.codex, L({ cwd: there, text: 'after' })); fs.utimesSync(files.codex, at(-30), at(-30));
  W(files.gemini, JSON.stringify({ cwd: there, said: ['before', 'after'] }));
  W(files.claude, JSON.stringify({ projects: { [there]: { trusted: true, last: 7 }, 'D:\\other': {} } }));
  fs.rmSync(files.gone);
  fs.appendFileSync(files.old, L({ text: 'after' }));
  // a journal as the released version wrote it: the steps do not say how the file was left
  const journal = m.moved[0].journal, j = JSON.parse(R(journal));
  for (const s of j.steps) if (s.file === files.old || s.file === files.unread) { delete s.after; delete s.p; }
  fs.writeFileSync(journal, JSON.stringify(j));
  const u = run('undo', { journal });
  check('Undo after further work succeeds', u.ok && u.undone, JSON.stringify(u));
  check('  Codex: the session keeps what was said since, with the old paths', R(files.codex) === L({ cwd: ws }) + L({ text: 'before' }) + L({ cwd: ws, text: 'after' }), R(files.codex));
  check('  ... and its own time', Math.abs(fs.statSync(files.codex).mtimeMs - at(-30).getTime()) < 2000);
  check('  Gemini and .claude.json: the same', R(files.gemini) === JSON.stringify({ cwd: ws, said: ['before', 'after'] }) && R(files.claude) === JSON.stringify({ projects: { [ws]: { trusted: true, last: 7 }, 'D:\\other': {} } }), R(files.gemini));
  check('  a file nobody touched is exactly as before, with its time', R(files.same) === before && Math.abs(fs.statSync(files.same).mtimeMs - at(-600).getTime()) < 2000);
  check('  a file that is gone stays gone', !fs.existsSync(files.gone));
  check('  a journal of the released version: what was said since is kept there too', R(files.old) === L({ cwd: ws }) + L({ text: 'after' }) && R(files.unread) === L({ cwd: ws }), R(files.old));
  check('  the chat is back in its folder', fs.existsSync(path.join(ws, 'a.txt')));
});
part('undo cut off, and the other folder changed meanwhile', () => {
  const d = path.join(BASE, 'cut'), dbFile = path.join(d, 'x', 'y', 'c.db'), work = (n, ...a) => path.join(d, n, ...a);
  fs.mkdirSync(path.dirname(dbFile), { recursive: true }); new DatabaseSync(dbFile).close();
  const undo = (n, stop) => {
    const f = W(work(n, 'args.json'), JSON.stringify({ journals: [work(n, 'j', 'journal.json')] }));
    const r = spawnSync(process.execPath, ['--no-warnings', PLACE, 'undo', '--db', dbFile, '--home', d, '--work', d, '--json-file', f], { encoding: 'utf8', windowsHide: true, timeout: 60000, env: Object.assign({}, process.env, { AIONDX_PLACE_UNDO_STOP: String(stop || '') }) });
    return r.status === 77 ? 'cut' : JSON.parse(r.stdout.trim().split('\n').pop());
  };
  const journal = (n, ...names) => W(work(n, 'j', 'journal.json'), JSON.stringify({ state: 'done', steps: names.map((x) => ({ kind: 'copy', from: work(n, 'old', x), to: work(n, 'pkg', x) })) }));
  for (const stop of [4, 5]) {
    const n = 'one' + stop;
    W(work(n, 'pkg', 'a', 'work.txt'), 'the only copy'); journal(n, 'a');
    const cut = undo(n, stop);
    fs.rmSync(work(n, 'pkg', 'a', 'work.txt')); W(work(n, 'pkg', 'a', 'new.txt'), 'new');
    const u = [undo(n), undo(n)];
    check('cut off at step ' + stop + ', the other folder emptied and a new file put there: both folders are kept, and Undo names them', cut === 'cut' && u.every((x) => x.undone === false && x.left.length === 1 && x.left[0].includes(work(n, 'old', 'a')) && x.left[0].includes(work(n, 'pkg', 'a'))) &&
      R(work(n, 'old', 'a', 'work.txt')) === 'the only copy' && R(work(n, 'pkg', 'a', 'new.txt')) === 'new', JSON.stringify([cut, u]));
  }
  for (const gone of [false, true]) {
    const n = 'two' + gone;
    W(work(n, 'pkg', 'a', 'x.txt'), 'x'); W(work(n, 'pkg', 'b', 'work.txt'), 'the only copy'); journal(n, 'a', 'b');
    const cut = undo(n, 5);   // b is back, a is not
    fs.rmSync(work(n, 'pkg', 'b'), { recursive: true }); if (!gone) fs.mkdirSync(work(n, 'pkg', 'b'));
    W(work(n, 'old', 'a', 'other.txt'), 'something else');   // a cannot come back
    const u = [undo(n), undo(n)];
    check('cut off, one folder ' + (gone ? 'gone' : 'emptied') + ' and the next one cannot come back: the only whole copy stays', cut === 'cut' && u.every((x) => x.undone === false) && fs.existsSync(work(n, 'old', 'b', 'work.txt')) && R(work(n, 'old', 'b', 'work.txt')) === 'the only copy' && R(work(n, 'pkg', 'a', 'x.txt')) === 'x', JSON.stringify([cut, u]));
  }
  const n = 'agents', hist = (x) => work(n, '.gemini', 'tmp', x), A = 'a'.repeat(64), B = 'b'.repeat(64);
  W(path.join(hist(B), 'moved.json'), '1'); W(path.join(hist(A), 'since.json'), '2');
  W(work(n, 'j', 'journal.json'), JSON.stringify({ state: 'done', steps: [{ kind: 'rename', from: hist(A), to: hist(B), agent: true }] }));
  const u = undo(n);
  check('an agent has a folder for both places: what it lacked comes in, and nothing goes', u.undone === true && fs.existsSync(path.join(hist(A), 'moved.json')) && fs.existsSync(path.join(hist(A), 'since.json')) && fs.existsSync(path.join(hist(B), 'moved.json')), JSON.stringify(u));
  W(work('failed', 'j', 'journal.json'), JSON.stringify({ state: 'failed', steps: [{ kind: 'mkdir', dir: work('failed', 'pkg') }] })); W(work('failed', 'pkg', 'x.txt'), 'x');
  check('a move that did not finish is not undone a second time', undo('failed').ok === false && fs.existsSync(work('failed', 'pkg', 'x.txt')));
});
part('undo of a file that is not UTF-8', () => {
  const { undoJournal } = require(PLACE), d = path.join(BASE, 'bytes');
  const f = W(path.join(d, 'notes.txt'), Buffer.concat([Buffer.from('worked in C:\\new\\ws, '), Buffer.from([0xe9, 0xff])])), was = fs.readFileSync(f);
  const left = undoJournal({ steps: [{ kind: 'file', file: f, backup: W(path.join(d, 'b'), 'worked in C:\\old\\ws'), after: 'x', p: 0 }], pairSets: [[['C:\\old\\ws', 'C:\\new\\ws']]] });
  check('a changed file that is not UTF-8 is left as it is, and Undo says so', left.length === 1 && fs.readFileSync(f).equals(was), left.join());
});
part('undo of a package\'s history', () => {
  const { undoJournal } = require(PLACE), d = path.join(BASE, 'pkg');
  const f = path.join('.claude', 'ws', 's.jsonl');
  W(path.join(d, 'saved', 'agents', f), says('a'), at(0)); W(path.join(d, 'agents', f), says('a', 'other PC'), at(-5));
  W(path.join(d, 'saved', 'agents', '.claude', 'ws', 'only.jsonl'), says('q'));
  const left = undoJournal({ steps: [{ kind: 'saved', saved: path.join(d, 'saved', 'agents'), file: path.join(d, 'agents') }] });
  check('a package\'s history put back does not go over a longer one there', !left.length && R(path.join(d, 'agents', f)) === says('a', 'other PC') && fs.existsSync(path.join(d, 'agents', '.claude', 'ws', 'only.jsonl')), left.join());
});

part('undo keeps the folder', () => {   // the folder cannot go back, or was used since: the package folder is not deleted with it inside
  const { undoJournal } = require(PLACE), d = path.join(BASE, 'keep'), p = (...a) => path.join(d, ...a);
  W(p('1', 'pkg', 'ws', 'work.txt'), 'work'); W(p('1', 'old', 'x.txt'), 'x');
  let left = undoJournal({ state: 'done', steps: [{ kind: 'mkdir', dir: p('1', 'pkg') }, { kind: 'rename', from: p('1', 'old'), to: p('1', 'pkg', 'ws') }] });
  check('Undo when the chat\'s folder cannot be moved back: it stays where it is, and Undo says so', fs.existsSync(p('1', 'pkg', 'ws', 'work.txt')) && left.length === 1, left.join(' | '));
  const copied = (n, state) => ({ state, steps: [{ kind: 'mkdir', dir: p(n, 'pkg') }, { kind: 'copy', from: p(n, 'old'), to: p(n, 'pkg', 'ws') }] });
  W(p('2', 'pkg', 'ws', 'work.txt'), 'work'); fs.mkdirSync(p('2', 'old'));
  left = undoJournal(copied('2', 'done'));
  check('Undo from another drive when an empty folder is at the old place: the work comes back', !left.length && fs.existsSync(p('2', 'old', 'work.txt')) && !fs.existsSync(p('2', 'pkg')), left.join(' | '));
  W(p('3', 'pkg', 'ws', 'work.txt'), 'work, longer'); W(p('3', 'old', 'work.txt'), 'work');
  left = undoJournal(copied('3', 'done'));
  check('  ... when another version is there: both are kept', left.length === 1 && R(p('3', 'pkg', 'ws', 'work.txt')) === 'work, longer' && R(p('3', 'old', 'work.txt')) === 'work', left.join(' | '));
  W(p('4', 'pkg', 'ws', 'work.txt'), 'work', at(-9)); W(p('4', 'old', 'work.txt'), 'work', at(-9));
  left = undoJournal(copied('4', 'failed'));
  check('  ... when the original is still there whole: the copy goes', !left.length && !fs.existsSync(p('4', 'pkg')) && fs.existsSync(p('4', 'old', 'work.txt')), left.join(' | '));
  W(p('5', 'pkg', 'ws', 'work.txt'), 'made since');
  left = undoJournal({ state: 'done', steps: [{ kind: 'mkdir', dir: p('5', 'pkg') }, { kind: 'mkdir', dir: p('5', 'pkg', 'ws') }] });
  check('  ... a folder that was made by the move and used since is kept', fs.existsSync(p('5', 'pkg', 'ws', 'work.txt')) && left.length === 2, left.join(' | '));
});

part('undo is all or nothing', () => {
  const { undoJournal } = require(PLACE), d = path.join(BASE, 'whole'), p = (...a) => path.join(d, ...a);
  const locked = { exec: (s) => { if (/BEGIN/.test(s)) throw new Error('database is locked'); } };
  const rows = [{ t: 'conversations', pk: 'id', id: 'c1', c: 'extra', v: 'x' }];
  for (const kind of ['rename', 'copy']) {
    W(p(kind, 'pkg', 'ws', 'work.txt'), 'work');
    const left = undoJournal({ state: 'done', rows, steps: [{ kind: 'mkdir', dir: p(kind, 'pkg') }, { kind, from: p(kind, 'gone', 'old'), to: p(kind, 'pkg', 'ws') }] }, locked);
    check('the chats cannot be changed (' + kind + '): the folder goes back to where the chat looks for it', left.length === 1 && /Nothing was changed/.test(left[0]) && fs.existsSync(p(kind, 'pkg', 'ws', 'work.txt')) && !fs.existsSync(p(kind, 'gone')), left.join(' | '));
  }
  const left = undoJournal({ state: 'done', rows, steps: [{ kind: 'mkdir', dir: p('off', 'pkg') }, { kind: 'copy', from: p('off', 'old'), to: p('off', 'pkg', 'ws') }] }, locked);
  check('the drive is not connected: nothing is changed, and Undo says what to do', left.length === 1 && /not connected, connect it and press Undo again/.test(left[0]), left.join(' | '));
});

// ---------------------------------------------------------------- rollback of the whole data folder, after further work
for (const released of [false, true]) part('rollback', () => {
  const root = path.join(BASE, 'data' + released), roaming = path.join(root, 'Roaming'), home = path.join(root, 'home'), local = path.join(root, 'Local');
  const was = path.join(roaming, 'AionUi'), now = path.join(roaming, 'AionDX'); // legacy-name
  const ws = path.join(was, 'aionui', 'conversations', 'chat-1'), there = path.join(now, 'aionui', 'conversations', 'chat-1');
  W(path.join(ws, 'a.txt'), 'x'); fs.mkdirSync(path.join(home, '.claude', 'projects'), { recursive: true });
  let db = new DatabaseSync(path.join(was, 'aionui', 'aiondx-backend.db'));
  db.exec('CREATE TABLE conversations (id TEXT PRIMARY KEY, extra TEXT); CREATE TABLE messages (id INTEGER PRIMARY KEY, content TEXT); CREATE TABLE agent_metadata (agent_id TEXT, env TEXT, backend TEXT, name TEXT, command TEXT)');
  db.prepare('INSERT INTO conversations VALUES (?,?)').run('c1', JSON.stringify({ workspace: ws }));
  db.prepare('INSERT INTO agent_metadata VALUES (?,?,?,?,?)').run('a', null, 'codex', 'Codex', 'codex'); db.close();
  const agentDb = path.join(home, '.codex', 'state.sqlite');
  const session = W(path.join(home, '.codex', 'sessions', 'one.jsonl'), JSON.stringify({ cwd: ws }) + '\n', at(-600));
  const quiet = W(path.join(home, '.codex', 'sessions', 'two.jsonl'), JSON.stringify({ cwd: ws }) + '\n', at(-600));
  db = new DatabaseSync(agentDb); db.exec('CREATE TABLE threads (id TEXT, cwd TEXT)'); db.prepare('INSERT INTO threads VALUES (?,?)').run('t1', ws); db.close();
  const tool = (cmd) => spawnSync(process.execPath, ['--no-warnings', DATA, cmd, '--roaming', roaming, '--home', home, '--local', local], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  const r = tool('run');
  const label = released ? 'rollback with a journal of the released version: ' : 'rollback: ';
  check(label + 'the data folder is moved first', r.status === 0 && R(session).includes('AionDX'), r.stdout + r.stderr);
  if (released) { const w = path.join(local, 'AionDX', 'data-move'), f = path.join(w, fs.readdirSync(w)[0], 'journal.json'), j = JSON.parse(R(f)); for (const s of j.steps) delete s.after; fs.writeFileSync(f, JSON.stringify(j)); }
  fs.appendFileSync(session, JSON.stringify({ cwd: there, text: 'after' }) + '\n');
  db = new DatabaseSync(agentDb); db.prepare('INSERT INTO threads VALUES (?,?)').run('t2', there); db.close();
  db = new DatabaseSync(path.join(now, 'aionui', 'aiondx-backend.db')); db.prepare('INSERT INTO messages VALUES (1,?)').run('after, in ' + there + '\\a.txt'); db.close();
  const b = tool('rollback');
  check(label + 'it succeeds, and the folder is back', b.status === 0 && fs.existsSync(path.join(ws, 'a.txt')), b.stdout.slice(-400) + b.stderr);
  check(label + 'the session keeps what was said since, with the old paths', R(session) === JSON.stringify({ cwd: ws }) + '\n' + JSON.stringify({ cwd: ws, text: 'after' }) + '\n', R(session));
  check(label + 'a session nobody touched is as before, with its time', R(quiet) === JSON.stringify({ cwd: ws }) + '\n' && Math.abs(fs.statSync(quiet).mtimeMs - at(-600).getTime()) < 2000);
  db = new DatabaseSync(agentDb, { readOnly: true }); const rows = db.prepare('SELECT id, cwd FROM threads ORDER BY id').all().map((x) => x.id + '=' + x.cwd).join(); db.close();
  check(label + 'the agent\'s database keeps its new row, with the old paths', rows === 't1=' + ws + ',t2=' + ws, rows);
  db = new DatabaseSync(path.join(was, 'aionui', 'aiondx-backend.db'), { readOnly: true }); const msg = db.prepare('SELECT content FROM messages').all().map((x) => x.content).join(); db.close();
  check(label + 'the chats keep the new message, with the old path', msg === 'after, in ' + ws + '\\a.txt', msg);
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
