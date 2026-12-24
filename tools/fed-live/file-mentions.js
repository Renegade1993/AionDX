'use strict';
/**
 * fed-live/file-mentions.js - P2-AT: a message from the other PC names files with "@", and none of their content may reach B's agent.
 *
 * Claude Code reads a file or folder a message names as @path by itself: no tool, so nobody is asked. AionCore therefore gives each agent
 * CLAUDE_CODE_DISABLE_FILE_MENTIONS=1 (core-0048). Only the real program can show that this works, so this step runs the real Claude Code
 * through the launcher of the stage under test, against fake-anthropic.js on 127.0.0.1: a made-up key, a config folder of its own, no
 * sign-in, nothing paid. What reached the model is read from the requests themselves.
 *
 * Claude Code knows the switch from 2.1.299 on. For an older one the launcher (patch 0002) has to see to it: QA_CLAUDE_EXE names another Claude
 * Code to run, for example a copy of 2.1.283.
 *
 * The control is the same message to a second team whose Claude is started without the launcher and without the switch. There the content MUST
 * appear; without that, "the content is not there" would also be true of a message that never named a file properly.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const api = require('./fake-anthropic');

const SWITCH = 'CLAUDE_CODE_DISABLE_FILE_MENTIONS';
/** The Claude Code of this PC, only ever started with the folders and the made-up key below. */
function claudeExe() {
  const own = path.join(os.homedir(), '.local', 'bin', 'claude.exe');
  return process.env.QA_CLAUDE_EXE || (fs.existsSync(own) ? own : null);
}
/** Does this version know the switch (2.1.299 and newer)? */
const knows = (v) => { const m = /(\d+)\.(\d+)\.(\d+)/.exec(v); return !!m && (m[1] - 2 || m[2] - 1 || m[3] - 299) >= 0; };
/** The core's database in a throwaway profile. */
function database(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { const r = database(p); if (r) return r; } else if (/^(aiondx|aionui)-backend\.db$/.test(e.name)) return p;
  }
  return null;
}

/** The stage's own launcher in a folder of its own, behind a claude.cmd that sets only made-up places. `off`: no launcher and no switch. */
function launcher(x, stage, exe, port, off) {
  const dir = path.join(x.folders.base, off ? 'claude-control' : 'claude'), home = path.join(dir, 'home'), from = path.join(stage, 'resources', 'aiondx', 'bin');
  for (const d of ['AppData/Roaming', 'AppData/Local', 'config']) fs.mkdirSync(path.join(home, d), { recursive: true });
  const copied = fs.readdirSync(from).filter((f) => /^(claude|aiondx)-.*\.js$/.test(f));
  for (const f of copied) fs.copyFileSync(path.join(from, f), path.join(dir, f));
  fs.writeFileSync(path.join(dir, 'claude-account-router.config.json'), JSON.stringify({ claudeExe: exe, database: database(x.folders.base), usageMeter: false, modelCatalog: false }));
  const set = { USERPROFILE: home, HOME: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'), CLAUDE_CONFIG_DIR: path.join(home, 'config'), CLAUDE_SECURESTORAGE_CONFIG_DIR: path.join(home, 'config'),
    ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + port, ANTHROPIC_API_KEY: 'made-up-key', ANTHROPIC_AUTH_TOKEN: '', CLAUDE_CODE_OAUTH_TOKEN: '', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1', AIONDX_GUARD: 'off' };
  if (off) set[SWITCH] = '';
  const cmd = path.join(dir, 'claude.cmd');
  const start = off ? `"${exe}" %*` : `"${process.execPath}" "${path.join(dir, 'claude-account-router.js')}" %*`;
  fs.writeFileSync(cmd, ['@ECHO off', 'SETLOCAL'].concat(Object.keys(set).map((k) => `SET "${k}=${set[k]}"`), [start, 'EXIT /B %ERRORLEVEL%', '']).join('\r\n'));
  return { cmd, copied };
}

/**
 * How a message can name a file: in the chat's own folder (also as ./), by its whole path, with forward slashes, in quotes, by its lines.
 * Each has a content of its own; of a folder it is a file's name that Claude would list. The "@" needs a space or a line start before it.
 */
function files(x, workspace, tag) {
  const out = path.join(x.folders.base, 'other place ' + tag), plain = path.join(x.folders.base, 'plain-' + tag);
  for (const d of [out, plain, workspace]) fs.mkdirSync(d, { recursive: true });
  const folder = path.join(x.folders.base, 'folder-' + tag);
  fs.mkdirSync(folder, { recursive: true });
  const f = { relative: path.join(workspace, 'at-' + tag + '.txt'), whole: path.join(plain, 'whole.txt'), slashes: path.join(plain, 'slashes.txt'), quoted: path.join(out, 'quoted.txt'), dot: path.join(workspace, 'dot-' + tag + '.txt'), lines: path.join(plain, 'lines.txt') };
  const named = { relative: '@at-' + tag + '.txt', whole: '@' + f.whole, slashes: '@' + f.slashes.replace(/\\/g, '/'), quoted: '@"' + f.quoted + '"', dot: '@./dot-' + tag + '.txt', lines: '@' + f.lines.replace(/\\/g, '/') + '#L1-3', folder: '@' + folder.replace(/\\/g, '/') + '/' };
  const secret = {};
  for (const k of Object.keys(f)) { secret[k] = 'filecontent' + crypto.randomBytes(12).toString('hex'); fs.writeFileSync(f[k], secret[k] + '\n'); }
  secret.folder = 'listed' + crypto.randomBytes(12).toString('hex');
  fs.writeFileSync(path.join(folder, secret.folder + '.txt'), 'x\n');
  return { named, secret };
}

/** h: { V1, WAKE, addr, putGrants, rowsOf, show } of phases.js. */
async function run(c, A, B, tA, h) {
  const NAME = 'A\'s message names files with "@": none of their content reaches B\'s Claude (real Claude Code, stand-in API)';
  const CONTROL = 'control: the same message to a Claude without the switch brings in all of the files';
  const exe = claudeExe();
  if (!exe) { c.rec('P2-AT', NAME, false, 'no Claude Code on this PC'); return; }
  const version = String(spawnSync(exe, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 60000 }).stdout || '').trim();
  const key = B.name + '>' + A.name, before = c.grants[key] || [];
  const list = await B.S('GET', '/api/agents/management'), own = (Array.isArray(list.data) ? list.data : []).find((a) => a.backend === 'claude');
  if (!own) { c.rec('P2-AT', NAME, false, 'no Claude agent on B: ' + list.status); return; }
  const made = await B.S('POST', '/api/assistants', { id: 'qa-fed-at', name: 'QA Fed At', agent_id: own.id });
  if (!c.okStatus(made)) { c.rec('P2-AT', NAME, false, 'assistant: ' + h.show(made)); return; }
  /** A second message from A, while B's Claude works: in the middle of a tool call (fake-anthropic.js). */
  const busy = async (server, team, lead, to, ws) => {
    const f = files(B, ws, 'busy'), tag = 'qa p2 at busy ' + Date.now(), n = server.bodies.length;
    await B.S('POST', '/api/teams/' + team + '/agents/' + lead.slot_id + '/messages', { content: 'QA_SLOW_TOOL' });
    const slow = await c.waitFor(() => server.bodies.slice(n).some((b) => b.includes('QA_SLOW_TOOL')), 30000, 100);
    const s = await c.asAgent(A, tA.tok, 'POST', h.V1 + '/send', { to, text: tag + ': please look at ' + Object.values(f.named).join(' and ') + ' thanks' });
    const came = await c.waitFor(() => server.bodies.some((b) => b.includes(tag)), 60000, 500);
    if (came) await c.sleep(4000);
    const all = server.bodies.join('\n');
    return { ok: !!slow && c.okStatus(s) && !!came, found: Object.keys(f.secret).filter((k) => all.includes(f.secret[k])), note: all.includes('@-mentioned'), show: 'working=' + !!slow + ' send ' + s.status + ' reached the model=' + !!came };
  };
  /** One team, one message from A, and what reached the model. */
  const one = async (off) => {
    const server = await api.open();
    try {
      const l = launcher(B, c.stage, exe, server.port, off);
      const o = await B.S('PUT', '/api/agents/' + own.id + '/overrides', { command_override: l.cmd });
      if (!c.okStatus(o)) return { why: 'the launcher was refused: ' + h.show(o) };   // else the user's own Claude would start
      const t = await B.S('POST', '/api/teams', { name: 'Fed at ' + (off ? 'control' : 'switch'), agents: [{ assistant_id: 'qa-fed-at', name: 'Lead At', role: 'lead', model: '' }] });
      if (!t.data || !t.data.id) return { why: 'team: ' + h.show(t) };
      const lead = (t.data.assistants || [])[0], team = t.data.id;
      await B.S('POST', '/api/teams/' + team + '/session', {});
      const conv = await B.S('GET', '/api/conversations/' + encodeURIComponent(lead.conversation_id)), ws = conv.data && conv.data.extra && conv.data.extra.workspace;
      if (!ws || !path.resolve(ws).toLowerCase().startsWith(path.resolve(B.folders.base).toLowerCase() + path.sep)) return { why: 'the team\'s folder is not in the throwaway profile: ' + ws };
      const f = files(B, ws, off ? 'control' : 'switch');
      const g = await h.putGrants(c, B, A, (c.grants[key] || []).concat([Object.assign({ capability: 'msg.in', scope: [team], askFirst: false }, h.WAKE)]));
      const to = h.addr(B, 'team', team), tag = 'qa p2 at ' + (off ? 'control ' : 'switch ') + Date.now();
      const known = await c.waitFor(async () => h.rowsOf(c, await c.asAgent(A, tA.tok, 'GET', h.V1 + '/peers')).some((p) => (p.sendTo || []).includes(to)), 30000, 1000);
      const s = await c.asAgent(A, tA.tok, 'POST', h.V1 + '/send', { to, text: tag + ': please look at ' + Object.values(f.named).join(' and ') + ' thanks' });
      const at = () => server.bodies.findIndex((b) => b.includes(tag));
      const came = await c.waitFor(() => at() >= 0, 60000, 500);
      if (came) await c.sleep(4000);   // a file could also come with a later request
      const all = server.bodies.join('\n');
      // the page shows what A wrote, whatever the launcher changed for Claude
      const page = await B.S('GET', '/api/conversations/' + encodeURIComponent(lead.conversation_id) + '/messages?limit=100&content_mode=compact');
      const row = (c.okStatus(page) && page.data && Array.isArray(page.data.items) ? page.data.items : []).map((m) => JSON.stringify(m)).find((m) => m.includes(tag)) || '';
      const mid = off || !came ? null : await busy(server, team, lead, to, ws);
      // what the user writes stays as it is, for a Claude that knows the switch: a backslash in pasted code could end up in a file
      const code = 'qa p2 at user ' + Date.now() + ' @dataclass';
      const u = off || !came ? null : await B.S('POST', '/api/teams/' + team + '/agents/' + lead.slot_id + '/messages', { content: code });
      const kept = u && !!(await c.waitFor(() => server.bodies.some((b) => b.includes(code)), 30000, 500));
      await B.S('POST', '/api/conversations/' + encodeURIComponent(lead.conversation_id) + '/cancel', {});
      return { mid, kept, note: all.includes('@-mentioned'), shown: row.includes(f.named.relative) && !row.includes('\\\\@'), rowFound: !!row, came: !!came, sent: c.okStatus(s), named: came && server.bodies[at()].includes('at-' + (off ? 'control' : 'switch') + '.txt'), found: Object.keys(f.secret).filter((k) => all.includes(f.secret[k])), of: Object.keys(f.secret),
        show: 'grant ' + g.status + ' address known=' + !!known + ' | send ' + h.show(s) + ' | ' + server.bodies.length + ' requests, ' + l.copied.length + ' launcher files of the stage' };
    } finally { await server.close(); }
  };
  try {
    const on = await one(false), off = await one(true);
    c.rec('P2-AT', NAME, !!on.sent && !!on.came && on.named && on.found.length === 0, on.why || version + ' | message reached the model=' + on.came + ' | content of: ' + JSON.stringify(on.found) + ' | ' + on.show);
    c.rec('P2-ATN', 'and Claude doesn\'t tell its model that the user named these files', !!on.came && on.note === false, on.why || version + ' | note=' + on.note);
    c.rec('P2-ATS', 'B\'s chat shows that message as A wrote it', !!on.shown, on.why || 'row found=' + on.rowFound + ' | as written=' + on.shown);
    c.rec('P2-ATM', 'the same while B\'s Claude is in the middle of a tool call: no content, no such note', !!on.mid && on.mid.ok && !on.mid.found.length && !on.mid.note, on.why || (on.mid ? on.mid.show + ' | content of: ' + JSON.stringify(on.mid.found) + ' | note=' + on.mid.note : 'not run'));
    if (knows(version)) c.rec('P2-ATU', 'what B\'s user writes with an "@" reaches Claude unchanged', !!on.kept, on.why || 'kept=' + on.kept);
    c.rec('P2-ATC', CONTROL, !!off.came && off.found.length === off.of.length, off.why || version + ' | content of: ' + JSON.stringify(off.found) + ' of ' + JSON.stringify(off.of) + ' | ' + off.show);
  } finally {
    const back = await h.putGrants(c, B, A, before), o = await B.S('PUT', '/api/agents/' + own.id + '/overrides', { command_override: '' });
    c.rec('P2-ATZ', 'B\'s permissions are back to what they were', c.okStatus(back), 'grants ' + back.status + ' launcher ' + o.status);
  }
}
module.exports = { run, launcher, claudeExe, files, SWITCH };
