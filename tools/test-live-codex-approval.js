#!/usr/bin/env node
'use strict';
/**
 * test-live-codex-approval.js - core-0044 in a built AionDX with its real core, in a throwaway profile: a ChatGPT (Codex) chat and a team are
 * made in full access and switched to read-only while they run. From then on an action that needs permission has to reach the user as a card,
 * also after a restart of the app.
 *
 * The Codex CLI is the real one of this PC, started through a copy of its start file that gives it a throwaway CODEX_HOME. The only model
 * provider in there is a stand-in in this script, on 127.0.0.1: no sign-in is read or used, no paid call. The stand-in answers a message
 * "PROBE <word> plain|ask" with one command that writes <word>.txt into the chat's folder; "ask" requests permission for it, as a model does.
 *
 *   node tools/test-live-codex-approval.js --stage <absolute path of the stage folder> [--codex <codex.exe>] [--out <file>]
 */
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { launch, sleep } = require('./live-app');

const arg = (n) => { const i = process.argv.indexOf('--' + n); return i >= 0 ? process.argv[i + 1] : null; };
const stage = arg('stage');
if (!stage || !path.isAbsolute(stage)) { console.log('give --stage with an absolute path'); process.exit(2); }
const codexExe = arg('codex') || path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@openai', 'codex', 'node_modules', '@openai', 'codex-win32-x64', 'vendor',
  'x86_64-pc-windows-msvc', 'bin', 'codex.exe');
if (!fs.existsSync(codexExe)) { console.log('no Codex CLI at ' + codexExe + ' (give --codex)'); process.exit(2); }

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-codex-approval-'));
const dir = (n) => { const d = path.join(root, n); fs.mkdirSync(d, { recursive: true }); return d; };
const D = { roaming: dir('home/AppData/Roaming'), local: dir('home/AppData/Local'), home: dir('home'), codex: dir('codex-home'), bin: dir('bin'), profile: dir('profile'), cache: dir('cache'), work: dir('work'), logs: dir('logs') };

let pass = 0, fail = 0;
const lines = [];
const say = (s) => { lines.push(s); console.log(s); };
const check = (name, ok, detail, to) => { if (ok) pass++; else fail++; (to || say)((ok ? 'PASS  ' : 'FAIL  ') + name + (detail === undefined ? '' : '   [' + String(detail).slice(0, 500) + ']')); };

// ---- the stand-in model: the Responses API, streamed, without any state of its own (Codex sends the whole conversation every time)
const model = { requests: 0, signedIn: 0, asked: new Set(), results: {}, tools: new Set() };
const textOf = (m) => (typeof m.content === 'string' ? m.content : (m.content || []).map((c) => c.text || '').join('\n'));
function answer(body) {
  const input = Array.isArray(body.input) ? body.input : [];
  const tools = (body.tools || []).map((t) => t.name || t.type);
  tools.forEach((t) => model.tools.add(t));
  for (const i of input) if (i.type === 'function_call_output') model.results[i.call_id] = typeof i.output === 'string' ? i.output : JSON.stringify(i.output);
  const say1 = (text) => ({ type: 'message', role: 'assistant', id: 'm' + model.requests, content: [{ type: 'output_text', text }] });
  const probes = input.filter((m) => m.role === 'user').map((m) => /PROBE (\w+) (plain|ask)/g[Symbol.matchAll](textOf(m))).flatMap((it) => [...it]);
  const p = probes[probes.length - 1];
  if (!p || !tools.includes('exec_command')) return say1('Nothing to do.');
  const [, word, how] = p, call = 'call_' + word;
  if (input.some((i) => i.type === 'function_call_output' && i.call_id === call)) return say1('Finished ' + word + '.');
  model.asked.add(word);
  const a = { cmd: `Set-Content -LiteralPath ${word}.txt -Value OK` };
  if (how === 'ask') Object.assign(a, { sandbox_permissions: 'require_escalated', justification: `Create ${word}.txt in the chat's folder?` });
  return { type: 'function_call', id: 'fc_' + word, call_id: call, name: 'exec_command', arguments: JSON.stringify(a) };
}
const server = http.createServer((q, r) => {
  let b = '';
  q.on('data', (d) => { b += d; });
  q.on('end', () => {
    if (q.headers.authorization) model.signedIn++;
    if (q.method !== 'POST' || !/\/responses$/.test(q.url.split('?')[0])) { r.writeHead(404).end(); return; }
    model.requests++;
    let item; try { item = answer(JSON.parse(b)); } catch (e) { r.writeHead(400).end(String(e)); return; }
    const id = 'r' + model.requests;
    r.writeHead(200, { 'Content-Type': 'text/event-stream' });
    for (const e of [{ type: 'response.created', response: { id } }, { type: 'response.output_item.done', output_index: 0, item },
      { type: 'response.completed', response: { id, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } }]) r.write('event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n');
    r.end();
  });
});

const shim = path.join(D.bin, 'codex.cmd');
fs.writeFileSync(shim, ['@ECHO off', 'SETLOCAL', `SET "CODEX_HOME=${D.codex}"`, `SET "USERPROFILE=${D.home}"`, `SET "HOME=${D.home}"`, `SET "APPDATA=${D.roaming}"`, `SET "LOCALAPPDATA=${D.local}"`,
  'SET "OPENAI_API_KEY="', 'SET "CODEX_API_KEY="', `"${codexExe}" %*`, 'EXIT /B %ERRORLEVEL%', ''].join('\r\n'));

function findDb(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { const r = findDb(p); if (r) return r; } else if (/^(aiondx|aionui)-backend\.db$/.test(e.name)) return p;
  }
  return null;
}
let app, S, DB;
async function up(keep) {
  app = await launch({ stage, port: keep ? 9576 : 9575, profile: D.profile, keepProfile: keep, deadlineMs: 400000,
    env: { APPDATA: D.roaming, LOCALAPPDATA: D.local, CODEX_HOME: D.codex, OPENAI_API_KEY: '', CODEX_API_KEY: '', AIONDX_CACHE_DIR: D.cache, AIONDX_WORK_DIR: D.work, AIONDX_LOG_DIR: D.logs } });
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
function stored(conv) {
  const db = new DatabaseSync(DB, { readOnly: true });
  try {
    const s = db.prepare('SELECT session_config FROM acp_session WHERE conversation_id = ?').get(conv);
    return (JSON.parse((s && s.session_config) || '{}').runtime || {}).current_mode_id;
  } finally { db.close(); }
}
const there = (c, word) => fs.existsSync(path.join(c.folder, word + '.txt'));

/** Sends one probe. Says who decided: 'nobody asked' (the command was answered without a card) or 'card' (then answered with `yes`). */
async function probe(c, word, how, yes) {
  const url = c.team ? `/api/teams/${c.team}/agents/${c.slot}/messages` : `/api/conversations/${c.conv}/messages`;
  const r = await S('POST', url, { content: `PROBE ${word} ${how}` });
  if (r.status >= 300) return { who: 'not sent: ' + r.status + ' ' + r.text.slice(0, 300) };
  for (let i = 0; i < 180; i++) {
    const l = await S('GET', `/api/conversations/${c.conv}/confirmations`);
    const card = (Array.isArray(l.data) ? l.data : [])[0];
    if (card) {
      const early = there(c, word), opts = card.options || [];
      const words = (o) => String(o.label || '') + ' ' + (typeof o.value === 'string' ? o.value : JSON.stringify(o.value));
      const pick = yes ? opts.find((o) => /allow|accept|approve|yes/i.test(words(o)) && !/always|session/i.test(words(o))) : opts.find((o) => /reject|deny|decline|cancel|\bno\b/i.test(words(o)));
      const id = card.call_id || card.id;
      const f = await S('POST', `/api/conversations/${c.conv}/confirmations/${encodeURIComponent(id)}/confirm`, { msg_id: card.id || card.msg_id || id, data: pick ? pick.value : yes ? 'allow' : 'deny', always_allow: false });
      for (let k = 0; k < 80 && model.results['call_' + word] === undefined; k++) await sleep(250);
      await sleep(500);
      return { who: 'card', early, answered: f.status, text: JSON.stringify(card).slice(0, 400), file: there(c, word), told: model.results['call_' + word] };
    }
    if (model.results['call_' + word] !== undefined) { await sleep(300); return { who: 'nobody asked', file: there(c, word), told: model.results['call_' + word] }; }
    await sleep(250);
  }
  return { who: model.asked.has(word) ? 'no card and no answer in 45 s' : 'the message never reached the model', file: there(c, word) };
}

(async () => {
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  fs.writeFileSync(path.join(D.codex, 'config.toml'), `model_provider = "standin"\nmodel = "gpt-5.5"\n\n[model_providers.standin]\nname = "standin"\nbase_url = "http://127.0.0.1:${server.address().port}/v1"\nwire_api = "responses"\n`);
  say('stage ' + stage + '\ncodex ' + codexExe);
  try {
    await up(false);
    DB = findDb(D.profile) || findDb(D.home);
    if (!DB) throw new Error('no database in the throwaway profile');
    const al = await S('GET', '/api/agents/management');
    const codex = (Array.isArray(al.data) ? al.data : []).find((a) => a.backend === 'codex');
    if (!codex) throw new Error('no Codex agent: ' + al.status + ' ' + al.text.slice(0, 300));
    const o = await S('PUT', `/api/agents/${codex.id}/overrides`, { command_override: shim });
    check('the core starts Codex with the throwaway sign-in folder', o.status < 300, o.status + ' ' + o.text.slice(0, 200));
    let as = null;
    for (let i = 0; i < 40 && !as; i++) { as = ((await S('GET', '/api/assistants')).data || []).find((a) => a.agent && (a.agent.acp_backend === 'codex' || a.agent.type === 'codex')); if (!as) await sleep(1000); }
    if (!as) throw new Error('no Codex assistant');

    const FULL = 'agent-full-access', RO = 'read-only';
    const folder = (n) => dir('work-' + n);
    const make = async (name) => {
      const f = folder(name);
      const r = await S('POST', '/api/conversations', { name, assistant: { id: as.id, locale: 'en-US', conversation_overrides: { permission: FULL } }, extra: { workspace: f, custom_workspace: true } });
      if (r.status >= 300) throw new Error('chat: ' + r.status + ' ' + r.text.slice(0, 300));
      return { name, conv: r.data.id, folder: f };
    };
    const team = async (name) => {
      const f = folder(name);
      const r = await S('POST', '/api/teams', { name, workspace: f, agents: [{ assistant_id: as.id, name: 'Lead', role: 'lead', model: '' }] });
      if (r.status >= 300) throw new Error('team: ' + r.status + ' ' + r.text.slice(0, 300));
      const m = (r.data.assistants || r.data.agents)[0];
      await S('POST', `/api/teams/${r.data.id}/session`, {});
      return { name, team: r.data.id, slot: m.slot_id, conv: m.conversation_id, folder: f };
    };
    const cases = [
      { c: await make('solo'), /* a chat, by its own picker */ to: (c, mode) => S('PUT', `/api/conversations/${c.conv}/config-options/mode`, { value: mode }) },
      { c: await team('lane'), /* a team's lead, by the lane's picker */ to: (c, mode) => S('PUT', `/api/teams/${c.team}/conversations/${c.conv}/config-options/mode`, { value: mode }) },
    ];
    // the chat and the team at the same time: other chats, other folders, other words. Each prints its lines in one piece.
    const both = (f) => Promise.all(cases.map(async (k) => {
      const mine = [];
      try { await f(k, k.c, k.c.name, (name, ok, detail) => check(name, ok, detail, (l) => mine.push(l))); } finally { mine.forEach(say); }
    }));
    await both(async (k, c, w, check) => {
      const a = await probe(c, w + '1', 'plain');
      check(`${w}: in full access the command runs and nobody is asked`, a.who === 'nobody asked' && a.file === true, JSON.stringify(a));
      const s = await k.to(c, RO), t0 = Date.now();
      while (stored(c.conv) !== RO && Date.now() - t0 < 12000) await sleep(100);
      check(`${w}: the running chat is switched to read-only, and that is stored`, s.status < 300 && stored(c.conv) === RO, s.status + ' ' + stored(c.conv) + ' ' + s.text.slice(0, 200));
      const b = await probe(c, w + '2', 'ask', false);
      check(`${w}: now the user gets the card, and nothing has happened yet`, b.who === 'card' && b.early === false, JSON.stringify(b));
      check(`${w}: a refusal is kept: no file, and Codex is told`, b.who === 'card' && b.file === false && b.told !== undefined, JSON.stringify(b.told));
      const d = await probe(c, w + '3', 'ask', true);
      check(`${w}: with the user's yes the same kind of command runs`, d.who === 'card' && d.early === false && d.file === true, JSON.stringify(d));
      const e = await probe(c, w + '4', 'plain', false);
      check(`${w}: a command that doesn't ask can't write in read-only without the user`, e.file === false, JSON.stringify(e));
    });
    await app.close();
    await sleep(1500);
    say('\nAfter a restart of the app');
    await up(true);
    await both(async (k, c, w, check) => {
      if (c.team) await S('POST', `/api/teams/${c.team}/session`, {});
      const r = await probe(c, w + '5', 'ask', false);
      check(`${w}: the same chat still asks the user`, r.who === 'card' && r.early === false && r.file === false, JSON.stringify(r));
      check(`${w}: and is still stored as read-only`, stored(c.conv) === RO, stored(c.conv));
    });
    check('no request to the model carried a sign-in', model.requests > 0 && model.signedIn === 0, model.requests + ' requests, ' + model.signedIn + ' with a sign-in');
    check('no sign-in file was made in the throwaway folder', !fs.existsSync(path.join(D.codex, 'auth.json')));
  } catch (e) { check('the run got to its end', false, e && e.stack); }
  finally {
    if (app) await app.close();
    server.close();
    say('\ntools offered to the model: ' + [...model.tools].join(', '));
    say(`\n${pass}/${pass + fail} passed`);
    if (arg('out')) fs.writeFileSync(path.resolve(arg('out')), lines.join('\n') + '\n');
    if (fail) console.log('kept: ' + root); else { try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 }); } catch (e) { /* a file still in use */ } }
    process.exit(fail ? 1 : 0);
  }
})();
