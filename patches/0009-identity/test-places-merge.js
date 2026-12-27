#!/usr/bin/env node
'use strict';
require('../../tools/test-user.js');   // a made-up user: nothing real is found
/**
 * test-places-merge.js - chats move between PCs without losing anything (R-176, December 16th, 2026). aiondx-places-main.js with a stand-in
 * for Electron and the real mover (patches/0016-data-move), on made-up databases and folders in %TEMP%: two or more "PCs" and a folder
 * standing in for a drive's root. Nothing of this PC's chats is read or written.
 *   node patches\0009-identity\test-places-merge.js
 * The sequence that lost Igiugig's December 9th to 14th is replayed (both PCs change a chat while apart, then sync in turn), and the other
 * parts of the plan: a write-back refused while the drive has rows this PC lacks, a leftover session row, a failure held until the package
 * changes, a newer team taking over the chats of an older one and the older team's package retired, chats marked with a gone team cleared,
 * Find it's messages, and package folders named after their chats.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { DatabaseSync } = require('node:sqlite');

const BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-places-merge-'));
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + String(detail).slice(0, 700) + ']')); };
const deadline = setTimeout(() => { console.log('DEADLINE'); process.exit(2); }, 300000);
process.on('exit', () => { try { fs.rmSync(BASE, { recursive: true, force: true }); } catch { /* best effort */ } });

const SCHEMA = `
CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT);
CREATE TABLE conversations (id TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id), name TEXT, type TEXT, extra TEXT, created_at INTEGER, updated_at INTEGER, project_id TEXT, folder_id TEXT, archived_at INTEGER);
CREATE TABLE messages (id TEXT PRIMARY KEY, conversation_id TEXT REFERENCES conversations(id), content TEXT, status TEXT, created_at INTEGER);
CREATE TABLE acp_session (conversation_id TEXT PRIMARY KEY, session_id TEXT, session_config TEXT);
CREATE TABLE teams (id TEXT PRIMARY KEY, user_id TEXT, name TEXT, workspace TEXT, agents TEXT, lead_agent_id TEXT, agents_version INTEGER NOT NULL DEFAULT 1, created_at INTEGER, updated_at INTEGER, archived_at INTEGER);
CREATE TABLE mailbox (id TEXT PRIMARY KEY, team_id TEXT REFERENCES teams(id), content TEXT, files TEXT, created_at INTEGER);
CREATE TABLE team_tasks (id TEXT PRIMARY KEY, team_id TEXT, description TEXT, created_at INTEGER);`;

function makePc(name, user) {
  const userData = path.join(BASE, name, 'AionDX');
  const home = path.join(BASE, name, 'home');
  fs.mkdirSync(path.join(home, '.claude', 'projects'), { recursive: true });
  const dbFile = path.join(userData, 'aionui', 'aiondx-backend.db');
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  const db = new DatabaseSync(dbFile);
  db.exec(SCHEMA);
  db.prepare('INSERT INTO users VALUES (?,?)').run(user, 'someone');
  db.close();
  return { name, user, userData, home, dbFile, work: path.join(BASE, name, 'work') };
}
const wsOf = (pc, id) => path.join(pc.userData, 'aionui', 'conversations', id);
function addChat(pc, id, name, extra) {
  const ws = wsOf(pc, id);
  fs.mkdirSync(ws, { recursive: true });
  fs.writeFileSync(path.join(ws, 'a.txt'), 'file of ' + id);
  exec(pc, 'INSERT INTO conversations (id, user_id, name, type, extra, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', id, pc.user, name, 'acp', JSON.stringify(Object.assign({ workspace: ws }, extra || {})), 1, 100);
  return ws;
}
const exec = (pc, sql, ...a) => { const d = new DatabaseSync(pc.dbFile); try { d.prepare(sql).run(...a); } finally { d.close(); } };
const q = (pc, sql, ...a) => { const d = new DatabaseSync(pc.dbFile, { readOnly: true }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const msg = (pc, id, conv, text, at, status) => exec(pc, 'INSERT INTO messages VALUES (?,?,?,?,?)', id, conv, text, status || 'finish', at);
const ids = (pc, conv) => q(pc, 'SELECT id FROM messages WHERE conversation_id = ? ORDER BY created_at, id', conv).map((r) => r.id);
const pkgIds = (pkg) => { const d = new DatabaseSync(path.join(pkg, 'aiondx-chat.db'), { readOnly: true }); try { return d.prepare('SELECT id FROM messages ORDER BY created_at, id').all().map((r) => r.id); } finally { d.close(); } };
const manifest = (pkg) => JSON.parse(fs.readFileSync(path.join(pkg, 'aiondx-chat.json'), 'utf8'));

/** aiondx-places-main.js installed for one "PC": its handler and its before-quit (a new install is a new start of AionDX). */
function install(pc) {
  const handlers = {}, quit = [];
  const electron = {
    app: { getPath: () => pc.userData, on: (ev, fn) => { if (ev === 'before-quit') quit.push(fn); } },
    ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    BrowserWindow: { getFocusedWindow: () => null },
  };
  const key = require.resolve('./aiondx-places-main.js');
  delete require.cache[key];
  require('./aiondx-places-main.js').install(electron, { log: () => {} });
  const env = { AIONDX_PLACES_DB: pc.dbFile, AIONDX_PLACES_HOME: pc.home, AIONDX_PLACES_WORK: pc.work };
  const withEnv = async (fn) => { const old = {}; for (const k of Object.keys(env)) { old[k] = process.env[k]; process.env[k] = env[k]; } try { return await fn(); } finally { for (const k of Object.keys(env)) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } } };
  return { call: (op, args) => withEnv(() => handlers['aiondx:places'](null, Object.assign({}, args, { op }))), quit: () => withEnv(async () => quit.forEach((f) => f())) };
}
/** One minute's sync as the page runs it: what changed on the drive and what is new there is brought in. */
async function pageSync(x) {
  const r = await x.call('sync');
  const came = [];
  for (const c of (r.changed || []).concat(r.incoming || [])) came.push(await x.call('import', { package: c.package }));
  return { r, came };
}

process.env.AIONDX_PLACE_MOVER = path.join(__dirname, '..', '0016-data-move', 'aiondx-place-move.js');
process.env.AIONDX_PORTABLE_NODE = process.execPath;
const ROOT = path.join(BASE, 'drive') + path.sep;   // stands in for a drive's root (the mover lists packages only on drives other than the PC's own)
fs.mkdirSync(ROOT, { recursive: true });
process.env.AIONDX_PORTABLE_ROOTS = ROOT;
const listOnDrive = (entries) => fs.writeFileSync(path.join(ROOT, 'AionDX-chats.json'), JSON.stringify({ format: 1, packages: entries.map((e) => ({ id: e.id, kind: e.kind, name: e.name, path: path.relative(ROOT, e.pkg) })) }));

(async () => {
  // ---------------------------------------------------------------- the Igiugig sequence (December 8th to 15th, 2026), replayed
  {
    const p1 = makePc('arb', 'u1'), p2 = makePc('desk', 'u2');
    addChat(p1, 'ig', 'Village Freight');
    for (let i = 1; i <= 3; i++) msg(p1, 'm' + i, 'ig', 'message ' + i, i * 10);
    const a = install(p1), b = install(p2);
    let r = await a.call('move', { items: [{ kind: 'c', id: 'ig' }], to: path.join(ROOT, 'Chats') });
    const pkg = r.moved && r.moved[0].package;
    check('Igiugig: the first PC puts the chat on the drive', r.ok && !!pkg, JSON.stringify(r));
    listOnDrive([{ id: 'ig', kind: 'c', name: 'Village Freight', pkg }]);
    let s = await pageSync(b);
    check('Igiugig: the second PC brings it in, new', s.came.length === 1 && s.came[0].imported.mode === 'new' && ids(p2, 'ig').length === 3, JSON.stringify(s));
    await pageSync(b);   // the second PC settles: its record of the package
    // apart: the second PC adds one (its last 8 messages on December 8th never reached the drive); the first adds two (December 9th to 14th)
    msg(p2, 'd8', 'ig', 'second PC, Dec 8', 80);
    msg(p1, 'a9', 'ig', 'first PC, Dec 9', 90);
    msg(p1, 'a14', 'ig', 'first PC, Dec 14', 140);
    s = await pageSync(a);
    check('Igiugig: the first PC writes its two to the drive (it wrote the package last)', s.r.exported === 1 && pkgIds(pkg).includes('a14') && !pkgIds(pkg).includes('d8'), JSON.stringify([s.r, pkgIds(pkg)]));
    s = await pageSync(b);
    const im = s.came[0] && s.came[0].imported;
    check('Igiugig: the second PC sees the drive changed and merges it: no copy, the same chat', !!im && im.mode === 'merge' && im.id === 'ig' && im.added === 2 && im.kept === 1, JSON.stringify(s));
    check('Igiugig: the second PC has both sides\' messages, in time order, in one chat', JSON.stringify(ids(p2, 'ig')) === '["m1","m2","m3","d8","a9","a14"]' && q(p2, 'SELECT COUNT(*) AS n FROM conversations')[0].n === 1 && !q(p2, "SELECT name FROM conversations WHERE name LIKE '%from the drive%'").length, JSON.stringify(ids(p2, 'ig')));
    s = await pageSync(b);
    check('Igiugig: the next minute the second PC writes the merged chat back: the drive has everything', s.r.exported === 1 && JSON.stringify(pkgIds(pkg)) === '["m1","m2","m3","d8","a9","a14"]', JSON.stringify([s.r, pkgIds(pkg)]));
    s = await pageSync(a);
    const fw = s.came[0] && s.came[0].imported;
    check('Igiugig: the first PC brings the second PC\'s message forward and loses nothing', !!fw && fw.mode === 'forward' && JSON.stringify(ids(p1, 'ig')) === '["m1","m2","m3","d8","a9","a14"]', JSON.stringify([s, ids(p1, 'ig')]));
    s = await pageSync(a);
    const s2 = await pageSync(b);
    check('Igiugig: then both are settled: nothing written, nothing coming in', s.r.exported === 0 && !s.came.length && s2.r.exported === 0 && !s2.came.length, JSON.stringify([s.r, s2.r]));

    // a PC with no record of the package (its record lost) and an older copy: its write-back is refused, the drive's rows come in first
    const p3 = makePc('third', 'u3');
    const c = install(p3);
    s = await pageSync(c);
    check('stale PC: brings the chat in', s.came.length === 1 && ids(p3, 'ig').length === 6, JSON.stringify(s));
    fs.rmSync(path.join(p3.userData, 'aiondx-places.json'));   // its record gone; placed is found again from the folder
    msg(p1, 'a15', 'ig', 'first PC, Dec 15', 150);
    await pageSync(a);   // the drive moves ahead
    msg(p3, 't1', 'ig', 'third PC, its own', 145);
    const before = pkgIds(pkg);
    s = await c.call('sync');
    check('stale PC: its write-back is refused while the drive has a message it lacks; it is sent to be brought in', s.exported === 0 && s.changed.some((x) => x.id === 'ig' && x.behind === 1) && JSON.stringify(pkgIds(pkg)) === JSON.stringify(before), JSON.stringify([s, pkgIds(pkg)]));
    const im3 = await c.call('import', { package: pkg });
    check('stale PC: merged (no record: both sides kept)', im3.ok && im3.imported.mode === 'merge' && ids(p3, 'ig').includes('a15') && ids(p3, 'ig').includes('t1'), JSON.stringify(im3));
    s = await pageSync(c);
    check('stale PC: then it writes the union: the drive has its message and the first PC\'s', s.r.exported === 1 && pkgIds(pkg).includes('t1') && pkgIds(pkg).includes('a15') && pkgIds(pkg).length === 8, JSON.stringify(pkgIds(pkg)));
    // the before-quit write is guarded the same way
    msg(p2, 'd16', 'ig', 'second PC, on its way out', 160);
    const at0 = manifest(pkg).exportedAt;
    await b.quit();
    check('closing AionDX: a PC whose record is behind the drive writes nothing on the way out', manifest(pkg).exportedAt === at0 && !pkgIds(pkg).includes('d16'), JSON.stringify(pkgIds(pkg)));
    s = await pageSync(b);
    s = await pageSync(b);
    check('and its message reaches the drive by the next syncs, merged', pkgIds(pkg).includes('d16') && pkgIds(pkg).includes('t1'), JSON.stringify(pkgIds(pkg)));

    // a half-written message on this PC: the drive's finished one wins in a merge; this PC's project and folder stay
    msg(p2, 'half', 'ig', 'par', 170, 'work');
    exec(p2, "UPDATE conversations SET project_id = 'proj-2', folder_id = 'fold-2' WHERE id = 'ig'");
    await pageSync(b);
    // the first PC has the same message finished, and a reply after it (a message whose status alone changes does not change the package's
    // stamp: AionCore's messages have no updated_at, so the finished one travels with the next message)
    exec(p1, "INSERT INTO messages VALUES ('half','ig','partial answer, finished','finish',170)");
    msg(p1, 'after', 'ig', 'the next one', 180);
    await pageSync(a);   // merges the second PC's package (its own 'half' stays: finished), then writes
    await pageSync(a);
    s = await pageSync(b);
    const half = q(p2, "SELECT content, status FROM messages WHERE id = 'half'")[0];
    const conv2 = q(p2, "SELECT project_id, folder_id FROM conversations WHERE id = 'ig'")[0];
    check('merge: a message this PC has half-written takes the drive\'s finished one', half && half.status === 'finish' && half.content === 'partial answer, finished', JSON.stringify([half, s]));
    check('merge: the chat keeps this PC\'s project and sidebar folder', conv2.project_id === 'proj-2' && conv2.folder_id === 'fold-2', JSON.stringify(conv2));
  }

  // ---------------------------------------------------------------- a leftover session row of a deleted chat
  {
    const p1 = makePc('sess1', 'u1'), p2 = makePc('sess2', 'u2');
    addChat(p1, 'lx', 'Leftover');
    msg(p1, 'lx1', 'lx', 'one', 10);
    exec(p1, "INSERT INTO acp_session VALUES ('lx', 's-new', '{}')");
    const a = install(p1);
    const r = await a.call('move', { items: [{ kind: 'c', id: 'lx' }], to: path.join(BASE, 'sessplace') });
    exec(p2, "INSERT INTO acp_session VALUES ('lx', 's-old', '{}')");   // the chat was deleted on this PC; its session row stayed
    const b = install(p2);
    const im = await b.call('import', { package: r.moved[0].package });
    check('a chat deleted here with its session row left comes back in cleanly, the drive\'s session taken', im.ok && im.imported.mode === 'new' && q(p2, "SELECT session_id FROM acp_session WHERE conversation_id = 'lx'")[0].session_id === 's-new', JSON.stringify(im));
  }

  // ---------------------------------------------------------------- a failure is held until the package changes, AionDX starts, or Try again
  {
    const p = makePc('held', 'u1');
    const bad = path.join(ROOT, 'Broken (bad00001)');
    fs.mkdirSync(path.join(bad, 'workspace'), { recursive: true });
    fs.writeFileSync(path.join(bad, 'aiondx-chat.json'), JSON.stringify({ format: 1, kind: 'c', id: 'bad00001', name: 'Broken', convIds: ['bad00001'], workspaces: [{ convId: 'bad00001', rel: 'workspace', path: 'X:\\gone\\workspace' }], exportedAt: 1000, version: 'c2.0' }));
    fs.writeFileSync(path.join(bad, 'aiondx-chat.db'), 'this is not a database');
    const keep = JSON.parse(fs.readFileSync(path.join(ROOT, 'AionDX-chats.json'), 'utf8'));
    keep.packages.push({ id: 'bad00001', kind: 'c', name: 'Broken', path: path.relative(ROOT, bad) });
    fs.writeFileSync(path.join(ROOT, 'AionDX-chats.json'), JSON.stringify(keep));
    let x = install(p);
    let s = await pageSync(x);
    const tried = s.came.find((c) => !c.ok);
    check('held: a package that cannot come in fails once', !!tried && s.r.incoming.some((i) => i.id === 'bad00001'), JSON.stringify(s));
    s = await pageSync(x);
    check('held: the next minute it is not tried again, and the sync lists it with the reason', !s.r.incoming.some((i) => i.id === 'bad00001') && s.r.failed.some((f) => f.id === 'bad00001' && f.name === 'Broken' && f.error.length > 0), JSON.stringify(s.r));
    const m = manifest(bad); m.exportedAt = 2000; fs.writeFileSync(path.join(bad, 'aiondx-chat.json'), JSON.stringify(m));
    s = await x.call('sync');
    check('held: a new copy on the drive is tried again', s.incoming.some((i) => i.id === 'bad00001'), JSON.stringify(s));
    await x.call('import', { package: bad });
    s = await x.call('sync');
    check('held: failed again, held again', !s.incoming.some((i) => i.id === 'bad00001') && s.failed.length === 1, JSON.stringify(s));
    await x.call('retry', { id: 'bad00001' });
    s = await x.call('sync');
    check('held: Try again puts it back into the next sync', s.incoming.some((i) => i.id === 'bad00001'), JSON.stringify(s));
    await x.call('import', { package: bad });
    x = install(p);   // AionDX starts again
    s = await x.call('sync');
    check('held: and so does AionDX starting', s.incoming.some((i) => i.id === 'bad00001'), JSON.stringify(s));
    fs.rmSync(bad, { recursive: true, force: true });
    await x.call('import', { package: bad });
    s = await x.call('sync');
    check('held: a package gone from the drive is no longer listed as failed', !s.failed.some((f) => f.id === 'bad00001'), JSON.stringify(s));
    keep.packages = keep.packages.filter((e) => e.id !== 'bad00001');
    fs.writeFileSync(path.join(ROOT, 'AionDX-chats.json'), JSON.stringify(keep));
  }

  // ---------------------------------------------------------------- a newer team with the same lead takes over; the older team's package retires
  {
    const desk = makePc('tdesk', 'u1'), arb = makePc('tarb', 'u2');
    // the other PC: the old team (made first) with the lead and a helper
    const wsOld = addChat(desk, 'lead1', 'Lead', { teamId: 'old-team', slot_id: 's-lead', role: 'lead' });
    addChat(desk, 'help1', 'Helper', { teamId: 'old-team', slot_id: 's-help', role: 'teammate' });
    exec(desk, 'INSERT INTO teams (id, user_id, name, workspace, agents, lead_agent_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', 'old-team', 'u1', 'Field Team', wsOld,
      JSON.stringify([{ slot_id: 's-lead', role: 'lead', conversation_id: 'lead1' }, { slot_id: 's-help', role: 'teammate', conversation_id: 'help1' }]), 's-lead', 100, 100);
    msg(desk, 'L1', 'lead1', 'old team, first', 10);
    // this PC: the same lead chat in a newer team, with a new helper, and more of the lead's messages
    const wsNew = addChat(arb, 'lead1', 'Lead', { teamId: 'new-team', slot_id: 's-lead2', role: 'lead' });
    addChat(arb, 'help2', 'Analyst', { teamId: 'new-team', slot_id: 's-help2', role: 'teammate' });
    exec(arb, 'INSERT INTO teams (id, user_id, name, workspace, agents, lead_agent_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', 'new-team', 'u2', 'Field Team', wsNew,
      JSON.stringify([{ slot_id: 's-lead2', role: 'lead', conversation_id: 'lead1' }, { slot_id: 's-help2', role: 'teammate', conversation_id: 'help2' }]), 's-lead2', 200, 200);
    msg(arb, 'L1', 'lead1', 'old team, first', 10);
    msg(arb, 'L2', 'lead1', 'new team, second', 20);
    const d = install(desk), a = install(arb);
    let r = await d.call('move', { items: [{ kind: 't', id: 'old-team' }], to: path.join(ROOT, 'Teams') });
    const oldPkg = r.moved && r.moved[0].package;
    r = await a.call('move', { items: [{ kind: 't', id: 'new-team' }], to: path.join(ROOT, 'Teams2') });
    const newPkg = r.moved && r.moved[0].package;
    check('teams: both teams on the drive', !!oldPkg && !!newPkg, JSON.stringify(r));
    const keep = JSON.parse(fs.readFileSync(path.join(ROOT, 'AionDX-chats.json'), 'utf8'));
    keep.packages.push({ id: 'old-team', kind: 't', name: 'Field Team', path: path.relative(ROOT, oldPkg) }, { id: 'new-team', kind: 't', name: 'Field Team', path: path.relative(ROOT, newPkg) });
    fs.writeFileSync(path.join(ROOT, 'AionDX-chats.json'), JSON.stringify(keep));
    // the other PC: the newer team comes in and takes the lead; its old team loses the lead and is archived, not deleted
    const im = await d.call('import', { package: newPkg });
    const oldRow = q(desk, "SELECT agents, archived_at FROM teams WHERE id = 'old-team'")[0];
    const leadX = JSON.parse(q(desk, "SELECT extra FROM conversations WHERE id = 'lead1'")[0].extra);
    check('takeover: the newer team comes in and takes its lead from the older team', im.ok && im.imported.mode === 'takeover' && q(desk, "SELECT id FROM teams WHERE id = 'new-team'").length === 1 && leadX.teamId === 'new-team', JSON.stringify(im));
    check('takeover: the older team loses the lead and is archived (kept, with its helper)', !!oldRow && !!oldRow.archived_at && JSON.parse(oldRow.agents).length === 1 && JSON.parse(oldRow.agents)[0].conversation_id === 'help1' && q(desk, "SELECT id FROM conversations WHERE id = 'help1'").length === 1, JSON.stringify(oldRow));
    check('takeover: the result names the older team, for the notice', im.imported.tookOver.length === 1 && im.imported.tookOver[0].id === 'old-team' && im.imported.tookOver[0].archived === true, JSON.stringify(im.imported.tookOver));
    check('takeover: the lead has both teams\' messages and the new helper came in', JSON.stringify(ids(desk, 'lead1')) === '["L1","L2"]' && q(desk, "SELECT id FROM conversations WHERE id = 'help2'").length === 1, JSON.stringify(ids(desk, 'lead1')));
    // this PC: the older team's package, nothing new for the chats it has: retired, off the drive's list for good
    let s = await a.call('sync');
    check('retire: the older team\'s package is offered once', s.incoming.some((i) => i.id === 'old-team'), JSON.stringify(s));
    const rt = await a.call('import', { package: oldPkg });
    check('retire: nothing new in it: it is marked retired, for the newer team', rt.ok && rt.imported.retired === true && manifest(oldPkg).retired && manifest(oldPkg).retired.for.id === 'new-team' && q(arb, "SELECT id FROM teams WHERE id = 'old-team'").length === 0, JSON.stringify(rt));
    s = await a.call('sync');
    const s2 = await install(makePc('tfresh', 'u9')).call('sync');
    check('retire: no PC offers it again (its files are kept on the drive)', !s.incoming.some((i) => i.id === 'old-team') && !s2.incoming.some((i) => i.id === 'old-team') && fs.existsSync(path.join(oldPkg, 'aiondx-chat.db')), JSON.stringify([s.incoming, s2.incoming]));
    // an older team's package that does have news for the chats here: those come into the chats; the older team stays out
    const desk2 = makePc('tdesk2', 'u1');
    const ws2 = addChat(desk2, 'lead9', 'Lead', { teamId: 'old9', slot_id: 'a', role: 'lead' });
    exec(desk2, 'INSERT INTO teams (id, user_id, name, workspace, agents, lead_agent_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', 'old9', 'u1', 'Crew', ws2, JSON.stringify([{ slot_id: 'a', role: 'lead', conversation_id: 'lead9' }]), 'a', 100, 100);
    msg(desk2, 'n1', 'lead9', 'kept going on the old team', 50);
    const arb2 = makePc('tarb2', 'u2');
    const ws3 = addChat(arb2, 'lead9', 'Lead', { teamId: 'new9', slot_id: 'b', role: 'lead' });
    exec(arb2, 'INSERT INTO teams (id, user_id, name, workspace, agents, lead_agent_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', 'new9', 'u2', 'Crew', ws3, JSON.stringify([{ slot_id: 'b', role: 'lead', conversation_id: 'lead9' }]), 'b', 200, 200);
    r = await install(desk2).call('move', { items: [{ kind: 't', id: 'old9' }], to: path.join(BASE, 'old9place') });
    const im9 = await install(arb2).call('import', { package: r.moved[0].package });
    check('an older team\'s package with news: its messages come into the chats here, the team stays out', im9.ok && im9.imported.mode === 'chats' && ids(arb2, 'lead9').includes('n1') && q(arb2, "SELECT id FROM teams WHERE id = 'old9'").length === 0 && JSON.parse(q(arb2, "SELECT extra FROM conversations WHERE id = 'lead9'")[0].extra).teamId === 'new9', JSON.stringify(im9));
    const im9b = await install(arb2).call('import', { package: r.moved[0].package });
    check('and once it has nothing new it is retired', im9b.ok && im9b.imported.retired === true, JSON.stringify(im9b));
  }

  // ---------------------------------------------------------------- chats marked with a gone team, cleared at start
  {
    const p = makePc('gone', 'u1');
    addChat(p, 'orph', 'Old member', { teamId: 'no-such-team', slot_id: 's9', role: 'teammate', team_mcp_stdio_config: { x: 1 } });
    addChat(p, 'plain', 'Plain');
    let s = await install(p).call('status');
    check('gone team: before, the marked chat is listed nowhere', !s.items.some((i) => i.id === 'orph'), JSON.stringify(s.items.map((i) => i.id)));
    const r = await install(p).call('sync');
    const ex = JSON.parse(q(p, "SELECT extra FROM conversations WHERE id = 'orph'")[0].extra);
    check('gone team: the first sync clears its marks, as dissolving a team does, and names it', r.ok && r.cleared.length === 1 && r.cleared[0].id === 'orph' && r.cleared[0].name === 'Old member' && !('teamId' in ex) && !('slot_id' in ex) && !('role' in ex) && !('team_mcp_stdio_config' in ex) && ex.workspace === wsOf(p, 'orph'), JSON.stringify([r, ex]));
    s = await install(p).call('status');
    check('gone team: it lists as a plain chat', s.items.some((i) => i.id === 'orph' && i.kind === 'c'), JSON.stringify(s.items.map((i) => i.id)));
  }

  // ---------------------------------------------------------------- Find it: names and ids; a copy; a package without the chat's folder
  {
    const p = makePc('find', 'u1');
    addChat(p, 'aaaa1111', 'Survey Team');
    addChat(p, 'bbbb2222', 'Survey Team');
    addChat(p, 'cccc3333', 'Village Freight (from the drive, 2026-12-14)');
    addChat(p, 'dddd4444', 'Notes');
    const x = install(p);
    let r = await x.call('move', { items: [{ kind: 'c', id: 'bbbb2222' }], to: path.join(BASE, 'findplace') });
    const pkgB = r.moved[0].package;
    r = await x.call('relink', { item: { kind: 'c', id: 'aaaa1111' }, to: pkgB });
    check('Find it: two chats of one name are told apart by id, with who wrote the package when', !r.ok && /holds "Survey Team" \(bbbb2222, written by .+ on \d{4}-\d{2}-\d{2}\), not "Survey Team" \(aaaa1111\)/.test(r.error), r.error);
    r = await x.call('relink', { item: { kind: 'c', id: 'cccc3333' }, to: pkgB });
    check('Find it: a "(from the drive)" copy is told it is a copy and what to do with it', !r.ok && /is a copy AionDX made on 2026-12-14/.test(r.error) && /delete this copy/.test(r.error), r.error);
    r = await x.call('move', { items: [{ kind: 'c', id: 'dddd4444' }], to: path.join(BASE, 'findplace') });
    const pkgD = r.moved[0].package;
    const wsD = JSON.parse(q(p, "SELECT extra FROM conversations WHERE id = 'dddd4444'")[0].extra).workspace;
    fs.renameSync(wsD, wsD + '-elsewhere');
    r = await x.call('relink', { item: { kind: 'c', id: 'dddd4444' }, to: pkgD });
    check('Find it: a package without this chat\'s working folder is refused, saying which folder', !r.ok && /its working folder is not/.test(r.error) && r.error.includes(wsD), r.error);
    fs.renameSync(wsD + '-elsewhere', wsD);
  }

  // ---------------------------------------------------------------- package folders named after their chats, and Undo
  {
    const p = makePc('names', 'u1');
    addChat(p, 'eeee5555', 'hi can you look at the logs');
    msg(p, 'e1', 'eeee5555', 'see ' + wsOf(p, 'eeee5555') + '\\a.txt', 10);
    const x = install(p);
    let r = await x.call('move', { items: [{ kind: 'c', id: 'eeee5555' }], to: path.join(BASE, 'nameplace') });
    const pkg0 = r.moved[0].package;
    exec(p, "UPDATE conversations SET name = 'Harbor Survey' WHERE id = 'eeee5555'");
    let s = await x.call('status');
    const it = s.items.find((i) => i.id === 'eeee5555');
    check('names: a package whose folder is not named after the chat is marked, with the name it would get', it && it.folderName === path.basename(pkg0) && it.wantName === 'Harbor Survey (eeee5555)', JSON.stringify(it));
    r = await x.call('rename', { items: [{ kind: 'c', id: 'eeee5555' }] });
    const want = path.join(BASE, 'nameplace', 'Harbor Survey (eeee5555)');
    const extra = JSON.parse(q(p, "SELECT extra FROM conversations WHERE id = 'eeee5555'")[0].extra);
    const text = q(p, "SELECT content FROM messages WHERE id = 'e1'")[0].content;
    check('names: renamed, the chat working from there, its messages\' paths following', r.ok && r.renamed[0].to === want && fs.existsSync(path.join(want, 'aiondx-chat.json')) && !fs.existsSync(pkg0) && extra.workspace.startsWith(want) && text.includes(want), JSON.stringify([r, extra.workspace, text]));
    s = await x.call('status');
    check('names: no longer marked', !('wantName' in s.items.find((i) => i.id === 'eeee5555')) && s.last && s.last.op === 'rename', JSON.stringify(s.items.find((i) => i.id === 'eeee5555')));
    r = await x.call('undo');
    const extra2 = JSON.parse(q(p, "SELECT extra FROM conversations WHERE id = 'eeee5555'")[0].extra);
    check('names: Undo puts the old folder name and paths back', r.ok && r.undone === 'rename' && fs.existsSync(path.join(pkg0, 'aiondx-chat.json')) && !fs.existsSync(want) && extra2.workspace.startsWith(pkg0) && manifest(pkg0).workspaces[0].path.startsWith(pkg0), JSON.stringify([r, extra2.workspace]));
  }

  clearTimeout(deadline);
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('ERROR ' + (e && e.stack || e)); process.exit(2); });
