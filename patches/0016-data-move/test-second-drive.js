#!/usr/bin/env node
'use strict';
/**
 * test-second-drive.js - moving a chat, or the whole data folder, to a real second drive and back, and two PCs sharing a chat there. Made-up
 * data; everything that is not on the second drive is in a temporary folder.
 *
 *   node patches\0016-data-move\test-second-drive.js [folder on another drive, or -] [folder with the two tools to test] [folder with earlier tools]
 *
 * The folder must not exist yet: the test makes it and removes it at the end. Nothing is written outside it on that drive. The list of chats
 * that the tools keep at a drive's root (AionDX-chats.json) is kept in the folder instead, so an AionDX running on this PC does not see it.
 * Without a second drive only the checks on one drive run. With the tools of an earlier version, chats are also moved with those and undone
 * with the ones to test. It stops at the first write to the drive that fails.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

if (process.env.AIONDX_SECOND_DRIVE_ONLY) {   // loaded into the tools (node -r): holds them to the test's own folders
  const [drive, base] = process.env.AIONDX_SECOND_DRIVE_ONLY.split('|');
  if (process.env.AIONDX_SECOND_DRIVE_HOST) os.hostname = () => process.env.AIONDX_SECOND_DRIVE_HOST;
  const index = path.join(path.parse(drive).root, 'AionDX-chats.json').toLowerCase();
  const to = (p) => (typeof p === 'string' && path.resolve(p).toLowerCase() === index ? path.join(drive, 'root-AionDX-chats.json') : p);
  const within = (p) => [drive, base].some((d) => { const r = path.relative(d, path.resolve(p)); return !r.startsWith('..') && !path.isAbsolute(r); });
  const own = (p) => { const q = to(p); if (typeof q === 'string' && !within(q)) { console.error('OUTSIDE THE TEST: ' + q); process.exit(99); } return q; };
  const wrap = (name, args) => { const real = fs[name]; fs[name] = (...a) => { for (const i of args) a[i] = own(a[i]); return real(...a); }; };
  for (const n of ['writeFileSync', 'appendFileSync', 'mkdirSync', 'rmdirSync', 'rmSync', 'unlinkSync', 'utimesSync']) wrap(n, [0]);
  wrap('renameSync', [0, 1]); wrap('copyFileSync', [1]); wrap('cpSync', [1]);
  const read = fs.readFileSync, access = fs.accessSync, open = fs.openSync;
  fs.readFileSync = (f, ...a) => read(to(f), ...a);
  fs.accessSync = (f, ...a) => access(to(f), ...a);
  fs.openSync = (f, flags, ...a) => open(flags && flags !== 'r' ? own(f) : f, flags, ...a);
  return;
}

const { spawnSync, spawn } = require('child_process');
const { DatabaseSync } = require('node:sqlite');
const given = process.argv[2] && process.argv[2] !== '-' ? process.argv[2] : process.env.AIONDX_SECOND_DRIVE_DIR;
let DRIVE = given && path.resolve(given);
if (!DRIVE || !fs.existsSync(path.parse(DRIVE).root) || path.parse(DRIVE).root.toLowerCase() === path.parse(os.tmpdir()).root.toLowerCase()) {
  console.log('SKIP  the second-drive tests: ' + (DRIVE ? DRIVE + ' is not on another drive that is there' : 'no folder on another drive was given'));
  DRIVE = null;
}
if (DRIVE && fs.existsSync(DRIVE)) { console.log('STOPPED  ' + DRIVE + ' exists already; name a folder that does not'); process.exit(2); }
const DIR = path.resolve(process.argv[3] || __dirname);
const EARLIER = process.argv[4] && path.resolve(process.argv[4], 'aiondx-place-move.js');
const PLACE = path.join(DIR, 'aiondx-place-move.js'), DATA = path.join(DIR, 'aiondx-data-move.js');
const BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-second-drive-'));
let pass = 0, fail = 0;
const holders = [];
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + String(detail).slice(0, 700) + ']')); };
const rootBefore = DRIVE && fs.readdirSync(path.parse(DRIVE).root).join();
process.on('exit', () => {
  for (const h of holders) try { h.kill(); } catch { /* gone */ }
  for (const d of [BASE, DRIVE].filter(Boolean)) try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) { console.log('left over: ' + d + ' (' + e.message + ')'); }
});
const deadline = setTimeout(() => { console.log('DEADLINE'); process.exit(2); }, 280000);
const onDrive = (f) => { try { return f(); } catch (e) { if (['EIO', 'ENXIO', 'ENODEV', 'UNKNOWN'].includes(e.code)) { console.log('DRIVE FAULT  ' + e.message + ' - stopped'); process.exit(3); } throw e; } };
const W = (f, s, when) => onDrive(() => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); if (when) fs.utimesSync(f, when, when); return f; });
const R = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return '(' + e.code + ')'; } };
const there = (...a) => fs.existsSync(path.join(...a));
const NOW = Date.now(), at = (min) => new Date(NOW + min * 60000);
const L = (o) => JSON.stringify(o) + '\n';
const mangle = (p) => p.replace(/[^A-Za-z0-9]/g, '-');
if (DRIVE) W(path.join(DRIVE, 'probe.bin'), Buffer.alloc(1 << 20, 7));
if (DRIVE && !onDrive(() => fs.readFileSync(path.join(DRIVE, 'probe.bin'))).equals(Buffer.alloc(1 << 20, 7))) { console.log('DRIVE FAULT  the drive gave back other bytes - stopped'); process.exit(3); }
if (DRIVE) fs.rmSync(path.join(DRIVE, 'probe.bin'));

function tool(file, args, host, stop) {
  const r = spawnSync(process.execPath, ['--no-warnings', '-r', __filename, file, ...args], { encoding: 'utf8', windowsHide: true, timeout: 120000,
    env: Object.assign({}, process.env, { AIONDX_SECOND_DRIVE_ONLY: (DRIVE || BASE) + '|' + BASE, AIONDX_SECOND_DRIVE_HOST: host || '', AIONDX_PLACE_UNDO_STOP: String(stop || '') }) });
  if (r.status === 99) { console.log('STOPPED  ' + r.stderr); process.exit(2); }
  if (/\b(EIO|ENXIO|ENODEV)\b/.test(r.stdout + r.stderr)) { console.log('DRIVE FAULT  ' + r.stdout + r.stderr); process.exit(3); }
  return r;
}
/** A made-up PC: its user folder, chats database, one chat with a working folder, and what its agents keep. */
function pc(name, withChat) {
  const p = { name, home: path.join(BASE, name, 'home'), data: path.join(BASE, name, 'AionDX') };
  p.db = path.join(p.data, 'aionui', 'aiondx-backend.db'); p.ws = path.join(p.data, 'aionui', 'conversations', 'chat-temp-c1');
  fs.mkdirSync(path.join(p.home, '.claude', 'projects'), { recursive: true }); fs.mkdirSync(path.dirname(p.db), { recursive: true });
  const db = new DatabaseSync(p.db);
  db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT);
CREATE TABLE conversations (id TEXT PRIMARY KEY, user_id TEXT, name TEXT, type TEXT, extra TEXT, created_at INTEGER, updated_at INTEGER);
CREATE TABLE messages (id TEXT PRIMARY KEY, conversation_id TEXT, content TEXT, created_at INTEGER);
CREATE TABLE agent_metadata (agent_id TEXT, user_id TEXT, env TEXT, backend TEXT, name TEXT, command TEXT);`);
  db.prepare('INSERT INTO users VALUES (?,?)').run('u-' + name, 'someone');
  db.prepare('INSERT INTO agent_metadata VALUES (?,?,?,?,?,?)').run('a', null, null, 'codex', 'Codex', 'codex');
  if (withChat) {
    db.prepare('INSERT INTO conversations VALUES (?,?,?,?,?,?,?)').run('c1', 'u-' + name, 'Chat', 'acp', JSON.stringify({ workspace: p.ws }), 1, 1);
    db.prepare('INSERT INTO messages VALUES (?,?,?,?)').run('m1', 'c1', 'first, in ' + p.ws, 1);
    W(path.join(p.ws, 'a.txt'), 'before'); W(path.join(p.ws, 'sub', 'b.txt'), 'x'.repeat(200000));
    W(path.join(p.home, '.claude', 'projects', mangle(p.ws), 's.jsonl'), L({ uuid: 'one', cwd: p.ws }), at(-600));
    p.codex = W(path.join(p.home, '.codex', 'sessions', 'one.jsonl'), L({ cwd: p.ws }), at(-600));
  }
  db.close();
  p.q = (sql, ...a) => { const d = new DatabaseSync(p.db); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
  p.say = (id, text, when) => { p.q('INSERT INTO messages VALUES (?,?,?,?) RETURNING id', id, 'c1', text, when || 2); p.q('UPDATE conversations SET updated_at = ? RETURNING id', Date.now()); };
  p.where = () => JSON.parse(p.q("SELECT extra FROM conversations WHERE id = 'c1'")[0].extra).workspace;
  p.history = () => path.join(p.home, '.claude', 'projects', mangle(p.where()), 's.jsonl');
  p.run = (cmd, args, o = {}) => {
    const f = W(path.join(BASE, name, 'args.json'), JSON.stringify(args));
    const r = tool(o.file || PLACE, [cmd, '--db', p.db, '--home', p.home, '--work', path.join(BASE, name, 'work'), '--json-file', f], 'PC-' + name, o.stop);
    if (r.status === 77) return { cut: true };
    try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch { return { ok: false, error: r.stdout + r.stderr }; }
  };
  return p;
}
/** A chat moved, and gone on with there. */
function movedAndUsed(name, place, file) {
  const p = pc(name, true);
  p.old = p.ws;
  const m = p.run('move', { items: [{ kind: 'c', id: 'c1' }], to: place }, { file });
  if (!m.ok) throw new Error('move: ' + m.error);
  p.journal = m.moved[0].journal; p.pkg = m.moved[0].package; p.at = p.where();
  if (!p.at.startsWith(p.pkg) || !there(p.at, 'sub', 'b.txt') || there(p.old)) throw new Error('not moved as expected: ' + p.at);
  fs.appendFileSync(p.codex, L({ cwd: p.at, text: 'since' })); fs.appendFileSync(p.history(), L({ uuid: 'two', cwd: p.at }));
  W(path.join(p.at, 'since.txt'), 'made since'); W(path.join(p.at, 'a.txt'), 'changed since');
  p.say('m2', 'since, in ' + p.at);
  return p;
}
/** Everything back at the old place, with what was done since. */
function allBack(label, p, u, changed = 'changed since') {
  check(label + 'Undo finishes', u.ok && u.undone === true, JSON.stringify(u));
  check(label + 'the folder is back, with the files made and changed since', R(path.join(p.old, 'since.txt')) === 'made since' && R(path.join(p.old, 'a.txt')) === changed && there(p.old, 'sub', 'b.txt'), R(path.join(p.old, 'a.txt')));
  const beside = fs.readdirSync(path.dirname(p.old)).concat(there(path.dirname(p.pkg)) ? fs.readdirSync(path.dirname(p.pkg)) : []).filter((n) => /aiondx-(undo|tmp)$/.test(n));
  check(label + 'and gone from the other place, with nothing left over', !there(p.pkg) && !beside.length, (there(p.pkg) ? fs.readdirSync(p.pkg, { recursive: true }).join() : '') + beside.join());
  check(label + 'Codex and Claude Code know everything said since', R(p.codex) === L({ cwd: p.old }) + L({ cwd: p.old, text: 'since' }) && /"one"[^]*"two"/.test(R(p.history())), R(p.codex) + R(p.history()));
  const said = p.q('SELECT content FROM messages ORDER BY id').map((x) => x.content);   // a message written after the move keeps the folder it names
  check(label + 'the chat names the old folder, with the message written since', p.where() === p.old && said[0] === 'first, in ' + p.old && said[1] === 'since, in ' + p.at, p.where() + ' ' + said.join());
}
/** Another program that has a folder open (as its own folder), or a file in it that it shares with nobody. */
function holder(folder, file) {
  const h = file ? spawn('powershell', ['-NoProfile', '-Command', "$f=[IO.File]::Open($env:HELD,'Open','ReadWrite','None'); 'held'; Start-Sleep 200"], { env: Object.assign({}, process.env, { HELD: path.join(folder, file) }), windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    : spawn(process.execPath, ['-e', "console.log('held'); setTimeout(() => {}, 200000)"], { cwd: folder, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  holders.push(h);
  return new Promise((ok, no) => { h.stdout.once('data', () => ok({ close: () => new Promise((done) => { h.once('exit', done); h.kill(); }) })); h.once('exit', () => no(new Error('the other program ended'))); });
}

(async () => {
  const part = async (name, f) => { console.log('\n' + name); try { await f(); } catch (e) { check(name + ' (stopped)', false, e.stack); } };
  if (DRIVE) await part('1. A chat moved to the second drive, used there, Undo', () => {
    const p = movedAndUsed('one', path.join(DRIVE, 'one'));
    allBack('', p, p.run('undo', { journal: p.journal }));
    const again = p.run('undo', { journal: p.journal });
    check('once more: it is done already, and nothing changes', again.undone === true && p.where() === p.old && there(p.old, 'since.txt'), JSON.stringify(again));
  });
  for (const [name, title, place, file] of [
    ['cwd', '2a. The folder on the second drive is open in another program during Undo', DRIVE && path.join(DRIVE, 'cwd'), null],
    ['file', '2b. A file on the second drive is open in another program that shares it with nobody', DRIVE && path.join(DRIVE, 'file'), 'since.txt'],
    ['same', '2c. The same on one drive, the folder open', path.join(BASE, 'place-same'), null],
  ]) if (place) await part(title, async () => {
    const p = movedAndUsed(name, place);
    const h = await holder(p.at, file);
    const u = p.run('undo', { journal: p.journal });
    check('while it is open: Undo says that it could not finish', !u.ok || (u.undone === false && u.left.length > 0), JSON.stringify(u));
    check('  it says what to do, and that nothing was changed', (u.left || []).length === 1 && /open in another program .*Nothing was changed\. Close it there, or stop the chat's agent, and press Undo again\.$/.test(u.left[0]), JSON.stringify(u.left));
    console.log('      it says: ' + (u.error || (u.left || []).join(' | ')));
    await h.close();
    const ws = p.where();
    check('  nothing is lost, and the chat goes on where it was moved to', ws === p.at && !there(p.old) && R(path.join(ws, 'since.txt')) === 'made since' && R(path.join(ws, 'a.txt')) === 'changed since' && there(ws, 'sub', 'b.txt'), ws + ': ' + (there(ws) ? fs.readdirSync(ws).join() : 'not there') + '; package: ' + (there(p.pkg) ? fs.readdirSync(p.pkg, { recursive: true }).join() : 'not there'));
    check('  its agents still find everything said since', /since/.test(R(p.codex)) && R(p.codex).split('\n').filter(Boolean).every((l) => JSON.parse(l).cwd === ws) && /"one"[^]*"two"/.test(R(p.history())), R(p.codex) + R(p.history()));
    allBack('closed, and Undo again: ', p, p.run('undo', { journal: p.journal }));
  });
  for (const [kind, place] of [['drive', DRIVE && path.join(DRIVE, 'cut')], ['one', path.join(BASE, 'place-cut')]]) if (place) {
    await part('2d. Undo cut off at each of its steps, ' + (kind === 'drive' ? 'from the second drive' : 'on one drive'), () => {
      let n = 1, bad = [];
      for (; n < 60; n++) {
        const p = movedAndUsed('cut-' + kind + n, path.join(place, String(n)));
        if (!p.run('undo', { journal: p.journal }, { stop: n }).cut) break;
        const ws = p.where(), whole = (d) => R(path.join(d, 'since.txt')) === 'made since' && there(d, 'sub', 'b.txt');
        // from another drive the chat always names a whole folder; on one drive the folder and the chat's row change one after the other
        if (kind === 'drive' ? !whole(ws) : !whole(p.old) && !whole(p.at)) bad.push(n + ' not whole at ' + ws);
        let last = 'changed since';
        if (whole(ws)) { last = 'changed after the cut'; W(path.join(ws, 'a.txt'), last); }   // the chat goes on where it is
        const u = p.run('undo', { journal: p.journal });
        const ok = u.undone === true && p.where() === p.old && whole(p.old) && R(path.join(p.old, 'a.txt')) === last && !there(p.pkg) && !fs.readdirSync(path.dirname(p.old)).some((f) => f.includes('.aiondx-undo')) &&
          R(p.codex) === L({ cwd: p.old }) + L({ cwd: p.old, text: 'since' }) && /"one"[^]*"two"/.test(R(p.history()));
        if (!ok) bad.push(n + ' ' + JSON.stringify(u) + ' ' + R(path.join(p.old, 'a.txt')) + ' ' + p.where());
      }
      if (n === 1) { console.log('SKIP  these tools have no way to be cut off'); return; }
      check('cut off at each of ' + (n - 1) + ' steps: nothing is lost, and pressing Undo again finishes', !bad.length, bad.join(' | '));
    });
    if (EARLIER) await part('2e. Moved with the earlier version, undone with this one, ' + (kind === 'drive' ? 'from the second drive' : 'on one drive'), async () => {
      const p = movedAndUsed('early-' + kind, path.join(place, 'early'), EARLIER);
      const h = await holder(p.at, null), u = p.run('undo', { journal: p.journal });
      check('while the folder is open: nothing is changed', u.undone === false && u.changed === false && p.where() === p.at && there(p.at, 'since.txt') && !there(p.old), JSON.stringify(u));
      await h.close();
      allBack('closed: ', p, p.run('undo', { journal: p.journal }));
    });
  }
  if (DRIVE) await part('3. The whole data folder moved to the second drive, used there, rollback', () => {
    const p = pc('data', true), to = path.join(DRIVE, 'data', 'AionDX-Data'), at2 = (f) => path.join(to, path.relative(p.data, f));
    const base = ['--roaming', path.join(BASE, 'data', 'Roaming'), '--home', p.home, '--local', path.join(BASE, 'data', 'Local'), '--from', p.data, '--to', to];
    const r = tool(DATA, ['run', ...base]);
    check('it is moved', r.status === 0 && there(at2(p.db)) && !there(p.data), r.stdout.slice(-600) + r.stderr);
    if (r.status !== 0) return;
    const oldDb = p.db; p.db = at2(oldDb);
    const ws2 = p.where();
    p.say('m2', 'since, in ' + ws2); W(path.join(ws2, 'since.txt'), 'made since');
    fs.appendFileSync(p.codex, L({ cwd: ws2, text: 'since' })); fs.appendFileSync(p.history(), L({ uuid: 'two', cwd: ws2 }));
    const b = tool(DATA, ['rollback', ...base]);
    check('rollback finishes', b.status === 0, b.stdout.slice(-600) + b.stderr);
    check('the folder on the second drive stays, with what was done there since', there(p.db) && R(path.join(ws2, 'since.txt')) === 'made since' && (there(p.db) && p.q("SELECT id FROM messages WHERE id = 'm2'").length === 1));
    check('rollback says where that is', b.stdout.includes('kept') && b.stdout.includes(to), b.stdout.slice(-400));
    p.db = oldDb;
    check('the chat works from the old place: its database, folder and history', there(oldDb) && p.where() === p.ws && there(p.ws, 'a.txt') && /"one"[^]*"two"/.test(R(p.history())), there(oldDb) && p.where());
    check('Codex knows everything said since, with the old folder', R(p.codex) === L({ cwd: p.ws }) + L({ cwd: p.ws, text: 'since' }), R(p.codex));
  });
  if (DRIVE) for (const [name, title, bTime] of [['x', '4a. Two PCs share the chat on the second drive, and both go on', 20], ['y', "4b. The same, with the second PC's clock three hours behind", -180]]) await part(title, () => {
    const a = pc(name + '1', true), b = pc(name + '2', false);
    const m = a.run('move', { items: [{ kind: 'c', id: 'c1' }], to: path.join(DRIVE, 'shared-' + name) });
    const pkg = m.moved && m.moved[0].package, item = { items: [{ kind: 'c', id: 'c1' }] };
    let r = b.run('import', { package: pkg });
    check('the second PC brings the chat in', m.ok && r.ok && /"one"/.test(R(b.history())), JSON.stringify([m.error, r]));
    const go = (p, id, when) => { p.say('m-' + id, 'from ' + id, id === 'a1' ? 5 : 6); fs.appendFileSync(p.history(), L({ uuid: id, cwd: p.where() })); fs.utimesSync(p.history(), when, when); W(path.join(p.where(), id + '.txt'), id); };
    go(a, 'a1', at(10)); go(b, 'b1', at(bTime));
    // the program compares the number of messages and the time of the newest one, so the two messages have different times here
    // as AionDX does it each minute: write; when the package has rows this PC lacks, bring them in first, then write
    const sync = (p) => { let e = p.run('export', item); if (e.ok && e.exported[0].behind) { const i = p.run('import', { package: pkg }); e = p.run('export', item); return i.ok && e.ok && !e.exported[0].behind; } return e.ok; };
    const ok = [sync(a), sync(b)]; r = a.run('import', { package: pkg }); ok.push(r.ok); r = b.run('import', { package: pkg }); ok.push(r.ok);
    check('both keep in step without an error', ok.every(Boolean), ok.join());
    const rows = (p) => p.q('SELECT id FROM messages ORDER BY id').map((x) => x.id).join();
    check('both have all messages', rows(a) === 'm-a1,m-b1,m1' && rows(b) === rows(a), rows(a) + ' / ' + rows(b));
    const all = (d) => (there(d) ? fs.readdirSync(d).map((f) => R(path.join(d, f))).join('') : '');
    const drive = path.join(pkg, 'agents', '.claude');
    const texts = [all(path.dirname(a.history())), all(path.dirname(b.history())), there(drive) ? fs.readdirSync(drive).map((d) => all(path.join(drive, d))).join('') : ''];
    check('what each agent was told is still on its own PC', /"a1"/.test(texts[0]) && /"b1"/.test(texts[1]), JSON.stringify(texts));
    // the newer one goes on on both PCs; the older one stays beside it on the PC it was told on
    check('the newer of the two goes on on both PCs', [a, b].every((p) => R(p.history()).includes(bTime > 10 ? '"b1"' : '"a1"')), JSON.stringify(texts));
    for (const p of [a, b]) check('  ... ' + (p === a ? 'the first' : 'the second') + ' PC\'s history holds each message once', R(p.history()).split('\n').filter((l) => l.includes('"one"')).length === 1, R(p.history()));
    check('the files both made are there', there(a.where(), 'a1.txt') && there(a.where(), 'b1.txt'));
  });
  if (DRIVE) check('nothing was written at the drive\'s root', fs.readdirSync(path.parse(DRIVE).root).join() === rootBefore);
  clearTimeout(deadline);
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
