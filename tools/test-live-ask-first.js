'use strict';
/**
 * test-live-ask-first.js - does "ask first" ask? A built AionDX with its real core in a throwaway profile; a Claude chat and two Claude
 * teams made in bypassPermissions, then switched to default by the chat's picker route, the lane's route and the team-wide route. The core
 * starts Claude through AionDX's real launcher and stream proxy (patch 0002, copied to a scratch folder, so the installed ones are not
 * used); Claude itself is tools\fake-claude-asks.js: no sign-in, no paid call.
 *
 *   node tools/test-live-ask-first.js --stage <absolute path of the stage folder> [--proxy <another claude-stream-proxy.js>] [--out <file>]
 *
 * Who answered a permission request:
 *   user   the core lists it under GET /api/conversations/{id}/confirmations (the card). The test then answers it with a refusal.
 *   proxy  the stand-in got "allow" and the core never listed it.
 * Every Claude process must also have been given CLAUDE_CODE_DISABLE_FILE_MENTIONS=1 (core-0048), through patch 0002's own claude.cmd, the router and
 * the proxy: without it Claude reads a file that a message names as @path by itself.
 *
 * After each switch the mode is read from both places in the throwaway database: conversations.extra and acp_session.session_config.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, sleep } = require('./live-app');

const arg = (n) => { const i = process.argv.indexOf('--' + n); return i >= 0 ? process.argv[i + 1] : null; };
const stage = arg('stage');
if (!stage || !path.isAbsolute(stage)) { console.log('give --stage with an absolute path'); process.exit(2); }
const P2 = path.join(__dirname, '..', 'patches', '0002-claude-model-currency');
// what AionCore gives Claude must come from AionCore, not from a Claude session that runs this script
for (const k of Object.keys(process.env)) if (/^(CLAUDE|ANTHROPIC)/i.test(k)) delete process.env[k];
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-ask-first-'));
const dir = (n) => { const d = path.join(root, n); fs.mkdirSync(d, { recursive: true }); return d; };
const D = { roaming: dir('home/AppData/Roaming'), local: dir('home/AppData/Local'), home: dir('home'), bin: dir('bin'), log: dir('log'), profile: dir('profile'), cache: dir('cache'), work: dir('work'), logs: dir('logs') };

// the real launcher and proxy, in a folder of their own; "Claude" is a copy of node that is given the stand-in as its first argument
for (const f of fs.readdirSync(P2)) if (/\.js$/.test(f) && !/^test-/.test(f)) fs.copyFileSync(path.join(P2, f), path.join(D.bin, f));
if (arg('proxy')) fs.copyFileSync(path.resolve(arg('proxy')), path.join(D.bin, 'claude-stream-proxy.js'));
const exe = path.join(D.bin, 'claude.exe');
fs.copyFileSync(process.execPath, exe);
// the core starts start.cmd, which only sets made-up places and then goes over to patch 0002's claude.cmd (no CALL: that would read the arguments once more)
fs.copyFileSync(path.join(P2, 'claude.cmd'), path.join(D.bin, 'claude.cmd'));
const shim = path.join(D.bin, 'start.cmd');
fs.writeFileSync(shim, ['@ECHO off', 'SETLOCAL', `SET "USERPROFILE=${D.home}"`, `SET "APPDATA=${D.roaming}"`, `SET "LOCALAPPDATA=${D.local}"`, `SET "FAKE_CLAUDE_LOG=${D.log}"`, 'SET "AIONDX_GUARD=off"',
  `SET "PATH=${path.dirname(process.execPath)};%PATH%"`, `"${path.join(D.bin, 'claude.cmd')}" "${path.join(__dirname, 'fake-claude-asks.js')}" %*`, ''].join('\r\n'));

let pass = 0, fail = 0;
const lines = [];
const say = (s) => { lines.push(s); console.log(s); };
const check = (name, ok, detail) => { if (ok) pass++; else fail++; say((ok ? 'PASS  ' : 'FAIL  ') + name + (detail === undefined ? '' : '   [' + String(detail).slice(0, 500) + ']')); };
const events = (conv) => { try { return fs.readFileSync(path.join(D.log, conv + '.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch (e) { return []; } };
function findDb(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { const r = findDb(p); if (r) return r; } else if (/^(aiondx|aionui)-backend\.db$/.test(e.name)) return p;
  }
  return null;
}

let app, S, DB;
async function up(keep) {
  app = await launch({ stage, port: keep ? 9572 : 9571, profile: D.profile, keepProfile: keep, deadlineMs: 280000,
    env: { APPDATA: D.roaming, LOCALAPPDATA: D.local, AIONDX_CACHE_DIR: D.cache, AIONDX_WORK_DIR: D.work, AIONDX_LOG_DIR: D.logs } });
  for (let i = 0; i < 240 && !(await app.js('!!(window.__coreCsrfToken && window.__backendPort)')); i++) await sleep(500);
  if (!keep) await app.firstRunDone(); else await sleep(3000);
  S = async (method, url, body) => {
    let v = null;
    for (let i = 0; i < 4; i++) {
      v = await app.js(`(async () => { const r = await fetch('http://127.0.0.1:' + window.__backendPort + ${JSON.stringify(url)}, { method: '${method}', credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': window.__coreCsrfToken }, body: ${body === undefined ? 'undefined' : JSON.stringify(JSON.stringify(body))} });
        return { status: r.status, text: await r.text() }; })()`);
      if (v && v.status) break;
      await sleep(1000);
    }
    let j = null; try { j = JSON.parse(v.text); } catch (e) { /* not json */ }
    return { status: (v && v.status) || 0, text: String((v && v.text) || JSON.stringify(v)), data: j && (j.data !== undefined ? j.data : j) };
  };
}
const { DatabaseSync } = require('node:sqlite');
function stored(conv) {
  const db = new DatabaseSync(DB, { readOnly: true });
  try {
    const c = db.prepare('SELECT extra FROM conversations WHERE id = ?').get(conv);
    const s = db.prepare('SELECT session_config FROM acp_session WHERE conversation_id = ?').get(conv);
    const e = JSON.parse((c && c.extra) || '{}'), g = JSON.parse((s && s.session_config) || '{}');
    return { 'acp_session runtime.current_mode_id': (g.runtime || {}).current_mode_id === undefined ? null : g.runtime.current_mode_id, 'extra.current_mode_id': e.current_mode_id === undefined ? null : e.current_mode_id, 'extra.session_mode': e.session_mode === undefined ? null : e.session_mode };
  } finally { db.close(); }
}
/** Has the agent ask for a command, and says who answered: 'user', 'proxy' or what went wrong. */
async function ask(c, word) {
  const url = c.team ? `/api/teams/${c.team}/agents/${c.slot}/messages` : `/api/conversations/${c.conv}/messages`;
  const r = await S('POST', url, { content: 'ASK ' + word });
  if (r.status >= 300) return 'not sent: ' + r.status + ' ' + r.text.slice(0, 200);
  for (let i = 0; i < 80; i++) {
    const l = await S('GET', '/api/conversations/' + c.conv + '/confirmations');
    const card = (Array.isArray(l.data) ? l.data : [])[0];
    const a = events(c.conv).find((x) => x.event === 'answered' && x.word === word);
    if (card) {
      const opts = card.options || [];
      const no = opts.find((o) => /reject|deny|cancel|no/i.test(String(o.value && typeof o.value === 'string' ? o.value : JSON.stringify(o)))) || opts[opts.length - 1];
      const id = card.call_id || card.id;
      const f = await S('POST', `/api/conversations/${c.conv}/confirmations/${encodeURIComponent(id)}/confirm`, { msg_id: card.id || card.msg_id || id, data: no ? no.value : 'deny', always_allow: false });
      for (let k = 0; k < 20 && !events(c.conv).find((x) => x.event === 'answered' && x.word === word); k++) await sleep(250);
      if (f.status >= 300) say('      (the refusal: ' + f.status + ' ' + f.text.slice(0, 200) + ' for ' + JSON.stringify(card).slice(0, 500) + ')');
      await sleep(400);
      return 'user';
    }
    if (a) { await sleep(400); return a.behavior === 'allow' ? 'proxy' : 'answered ' + a.behavior; }
    await sleep(250);
  }
  return 'nobody: ' + JSON.stringify(events(c.conv).slice(-4));
}
const YOLO = 'bypassPermissions';

(async () => {
  say('stage ' + stage + '\nproxy ' + (arg('proxy') || 'patches/0002 of this worktree'));
  await up(false);
  try {
    DB = findDb(D.profile) || findDb(D.home);
    if (!DB) throw new Error('no database in the throwaway profile');
    fs.writeFileSync(path.join(D.bin, 'claude-account-router.config.json'), JSON.stringify({ claudeExe: exe, database: DB, usageMeter: false, modelCatalog: false }));
    const al = await S('GET', '/api/agents/management');
    const claude = (Array.isArray(al.data) ? al.data : []).find((a) => a.backend === 'claude');
    if (!claude) throw new Error('no Claude agent: ' + al.status + ' ' + al.text.slice(0, 300));
    const o = await S('PUT', `/api/agents/${claude.id}/overrides`, { command_override: shim });
    check('the core starts Claude through the copied launcher', o.status < 300, o.status + ' ' + o.text.slice(0, 200));
    const as = ((await S('GET', '/api/assistants')).data || []).find((a) => a.name === 'Claude Code');
    if (!as) throw new Error('no Claude Code assistant');

    const make = async (name, permission) => {
      const r = await S('POST', '/api/conversations', { name, assistant: { id: as.id, locale: 'en-US', conversation_overrides: { permission } }, extra: { workspace: '', custom_workspace: false } });
      if (r.status >= 300) throw new Error('chat: ' + r.status + ' ' + r.text.slice(0, 300));
      return { name, conv: r.data.id };
    };
    const team = async (name) => {
      const r = await S('POST', '/api/teams', { name, agents: [{ assistant_id: as.id, name: 'Lead', role: 'lead', model: '' }] });
      if (r.status >= 300) throw new Error('team: ' + r.status + ' ' + r.text.slice(0, 300));
      const m = (r.data.assistants || r.data.agents)[0];
      await S('POST', `/api/teams/${r.data.id}/session`, {});
      return { name, team: r.data.id, slot: m.slot_id, conv: m.conversation_id };
    };
    const opt = (c, mode) => S('PUT', `/api/conversations/${c.conv}/config-options/mode`, { value: mode });
    const cases = [
      { c: await make('solo', YOLO), how: "(a) the chat's picker", to: opt },
      { c: await team('lane'), how: "(b) the lane's picker", to: (c, mode) => S('PUT', `/api/teams/${c.team}/conversations/${c.conv}/config-options/mode`, { value: mode }) },
      { c: await team('wide'), how: '(c) the team-wide switch', to: (c, mode) => S('POST', `/api/teams/${c.team}/session-mode`, { mode }) },
      { c: await make('up', 'default'), how: "(d) a chat made in default, switched up by its picker", to: opt, up: true },
    ];
    for (const k of cases) {
      const w = k.c.name;
      const first = await ask(k.c, w + '-1');
      say('\n' + k.how + '\n      made:     ' + JSON.stringify(stored(k.c.conv)));
      check(`${w}: before the switch ${k.up ? 'the user is asked' : 'the proxy approves (bypass)'}`, first === (k.up ? 'user' : 'proxy'), first);
      const s = await k.to(k.c, k.up ? YOLO : 'default');
      const want = k.up ? YOLO : 'default', t0 = Date.now();
      let st = stored(k.c.conv);                          // AionCore stores the mode when Claude has confirmed it
      while (st['acp_session runtime.current_mode_id'] !== want && Date.now() - t0 < 700) { await sleep(20); st = stored(k.c.conv); }
      say('      switched: ' + JSON.stringify(st) + '  (' + s.status + ')');
      check(`${w}: the switch is stored in acp_session`, s.status < 300 && st['acp_session runtime.current_mode_id'] === want);
      const now = await ask(k.c, w + '-2');               // still inside the proxy's 1.5 s cache
      await sleep(1800);
      say('      after that request: ' + JSON.stringify(stored(k.c.conv)));
      check(`${w}: right after the switch ${k.up ? 'the proxy approves' : 'the user is asked'}`, now === (k.up ? 'proxy' : 'user'), now);
      const later = await ask(k.c, w + '-3');
      check(`${w}: and two seconds later`, later === (k.up ? 'proxy' : 'user'), later);
    }
    await app.close();
    await sleep(1500);
    say('\nAfter a restart of the app');
    await up(true);
    for (const k of cases) {
      const w = k.c.name;
      if (k.c.team) await S('POST', `/api/teams/${k.c.team}/session`, {});
      const again = await ask(k.c, w + '-4');
      say('      ' + w + ': ' + JSON.stringify(stored(k.c.conv)));
      check(`${w}: a new Claude process ${k.up ? 'still has the proxy approve' : 'still asks the user'}`, again === (k.up ? 'proxy' : 'user'), again);
      const ev = events(k.c.conv); const last = ev.map((x) => x.event).lastIndexOf('start');
      say('      that process: ' + ev.slice(last).filter((x) => /start|mode/.test(x.event)).map((x) => x.event === 'start' ? 'started in ' + x.mode : x.by + ' set ' + x.mode).join(', '));
      if (!k.up) check(`${w}: it isn't in bypass, and nobody switches it there`, last >= 0 && !ev.slice(last).some((x) => x.mode === YOLO));
    }
    for (const k of cases) {
      const starts = events(k.c.conv).filter((x) => x.event === 'start');
      check(`${k.c.name}: each Claude process was told not to read files a message names with @`, starts.length >= 2 && starts.every((x) => x.mentionsOff === true), starts.filter((x) => x.mentionsOff === true).length + ' of ' + starts.length + ' starts');
    }
  } catch (e) { check('the run got to its end', false, e && e.stack); }
  finally {
    await app.close();
    let al = ''; try { al = fs.readFileSync(path.join(D.local, 'AionDX', 'logs', 'auto-approve.log'), 'utf8'); } catch (e) { /* none */ }
    say('\nthe proxy\'s own log:\n' + al.trim());
    say(`\n${pass}/${pass + fail} passed`);
    if (arg('out')) fs.writeFileSync(path.resolve(arg('out')), lines.join('\n') + '\n');
    if (fail) console.log('kept: ' + root); else { try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 }); } catch (e) { /* a file still in use */ } }
    process.exit(fail ? 1 : 0);
  }
})();
