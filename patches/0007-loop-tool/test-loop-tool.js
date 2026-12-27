#!/usr/bin/env node
/**
 * test-loop-tool.js - patch 0007's MCP server, driven the way an agent drives it.
 *
 * Compiles aiondx-loop.cs, starts a stand-in for AionDX's API on 127.0.0.1 (the routes the tool
 * uses, with the response shapes of AionCore v0.2.2 checked live on 2026-09-24), and talks MCP to
 * the exe over its stdin and stdout, one JSON message per line.
 *
 *   node patches\0007-loop-tool\test-loop-tool.js     exit 0 only if every check passes
 *
 * Hard 5 min deadline (a busy PC needs more than the usual minute); every child process is killed on every exit path.
 */
'use strict';

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const DIR = __dirname;
const EXE = path.join(DIR, 'aiondx-loop.exe');   // the MCP server (winexe)
const CLI = path.join(DIR, 'aiondx.exe');         // the same code as a console program, for shells
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const LOGDIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-loop-test-'));
const MCPFILE = path.join(LOGDIR, 'mcp', 'servers.json');   // never the real AionDX MCP file
const DEFAULT_MSG = 'CONTINUE WORKING. Re-check the project plan and queue files, take the next unfinished item, and keep going until the user interrupts.';

const children = [];
let server = null;
function finish(code, msg) {
  if (msg) console.log(msg);
  for (const c of children) { try { c.kill(); } catch { /* gone */ } }
  try { server && server.close(); } catch { /* closed */ }
  process.exit(code);
}
setTimeout(() => finish(2, 'DEADLINE: suite did not finish within 5 min'), 300000).unref();

const results = [];
const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail: detail === undefined ? '' : String(detail).slice(0, 400) });

// ---------------------------------------------------------------- the stand-in API

const kv = {};                 // /api/settings/client
let acctWindow = true;         // whether the stand-in AionDX window answers `aiondx accounts`
const acctReqs = [];
const requests = [];
const TOKEN = 'tok-good';
const teams = [{
  id: 'team1', name: 'Team One', assistants: [
    { slot_id: 'slotL', name: 'Lead', role: 'lead', conversation_id: 'convL', backend: 'claude' },
    { slot_id: 'slotW', name: 'Worker', role: 'teammate', conversation_id: 'convW', backend: 'claude' },
    { slot_id: 'slotV', name: 'Viewer', role: 'teammate', conversation_id: 'convV', backend: 'devin' },
  ],
}];
const modes = {};   // the mode a chat was made with (extra.current_mode_id and session_mode; an object: exactly those), set by a check
let optsAnswer = 'ok';   // what the options routes answer: 'ok', 'fail', 'empty', 'no-mode' (an agent that offers no modes), 'started' (solo: it wasn't running)
const answered = (list) => (optsAnswer === 'empty' ? [] : optsAnswer === 'no-mode' ? list.filter((o) => o.id !== 'mode') : list);
const conversations = { convS: 'Solo chat', convL: 'Lead chat', convW: 'Worker chat', convV: 'Viewer chat', convG: 'Gemini chat', convN: 'No-compact chat' };
const slash = {
  convS: ['compact', 'clear', 'context'], convL: ['compact'], convW: ['compact'], convV: [],
  convG: ['compress', 'memory'], convN: ['init'],
};
let down = false;
const memberModels = {};
const memberOpts = { mode: 'default', effort: 'medium', model: 'default' };
let viewerStarted = false;   // Viewer's agent runs once it is attached (aiondx member set starts it, 2026-12-13)
const soloOpts = { model: 'opus', thought_level: 'high', mode: 'default', ensured: 0 };   // convS's agent options (aiondx model)
const stub = { pause: 'ok', restart: 'ok' };
let showWorkspace = null;   // the chat folder GET /api/conversations/convShow reports (aiondx show, 2026-12-01)   // what the pause and restart routes answer
// Each member's queue, as GET /api/teams/{id}/run-state reports it (aionui-api-types team.rs TeamSlotWorkPayload).
const work = { slotL: { state: 'running', fg: 0, bg: 0 }, slotW: { state: 'running', fg: 0, bg: 3 }, slotV: { state: 'idle', fg: 0, bg: 0 } };

// the Settings > Tools list as GET /api/mcp/servers returns it (aionui-api-types mcp.rs McpServerResponse). Create leaves a
// server switched off and toggle flips it, as AionCore 0.2.2 does (research 2026-09-26_mcp-configurable-and-transparent.md).
const mcp = [
  { id: 'mcp-1', name: 'aiondx-loop', enabled: true, builtin: false, transport: { type: 'stdio', command: 'C:\\bin\\aiondx-loop.exe', env: { SECRET_TOKEN: 'shh-value' } },
    last_test_status: 'connected', tools: [{ name: 'loop_status' }, { name: 'loop_set' }] },
  { id: 'mcp-2', name: 'image-gen', enabled: false, builtin: true, transport: { type: 'stdio', command: 'imagegen' }, last_test_status: 'disconnected' },
];
let mcpSeq = 3, noToggle = null, noAdd = null;

function reply(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

// A stand-in for GitHub's REST API (AIONDX_GITHUB_API points here), signed in as "tester" with GH_TOKEN. "flaky" is made
// public whatever was asked, as GitHub did on September 27th, 2026.
const GH_TOKEN = 'tok-gh-123';
const ghRepos = {
  alpha: { name: 'alpha', private: true, pushed_at: '2026-09-20T10:00:00Z' },
  beta: { name: 'beta', private: false, pushed_at: '2026-09-10T10:00:00Z' },
};
const ghRequests = [];
function gitHub(req, res, url, entry) {
  ghRequests.push(entry);
  if (req.headers.authorization !== 'Bearer ' + GH_TOKEN) return reply(res, 401, { message: 'Bad credentials' });
  const view = (r) => ({ ...r, html_url: 'https://github.com/tester/' + r.name, owner: { login: 'tester' } });
  let m;
  if (req.method === 'GET' && url.pathname === '/gh/user') return reply(res, 200, { login: 'tester' });
  if (req.method === 'GET' && url.pathname === '/gh/user/repos') return reply(res, 200, Object.values(ghRepos).map(view));
  if (req.method === 'POST' && url.pathname === '/gh/user/repos') {
    const b = entry.body || {};
    if (ghRepos[b.name]) return reply(res, 422, { message: 'Repository creation failed.', errors: [{ resource: 'Repository', field: 'name', message: 'name already exists on this account' }] });
    ghRepos[b.name] = { name: b.name, private: b.name === 'flaky' ? false : !!b.private, description: b.description, pushed_at: '2026-09-27T08:00:00Z' };
    return reply(res, 201, { ...view(ghRepos[b.name]), private: !!b.private });
  }
  if ((m = /^\/gh\/repos\/tester\/([^/]+)$/.exec(url.pathname)) && ghRepos[m[1]]) {
    if (req.method === 'PATCH') ghRepos[m[1]].private = !!(entry.body || {}).private;
    return reply(res, 200, view(ghRepos[m[1]]));
  }
  return reply(res, 404, { message: 'Not Found' });
}

server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    const url = new URL(req.url, 'http://x');
    const entry = { method: req.method, path: url.pathname, query: url.search, headers: req.headers, body: raw ? JSON.parse(raw) : null };
    requests.push(entry);
    if (url.pathname.startsWith('/gh/')) return gitHub(req, res, url, entry);
    if (req.headers['x-aiondx-runtime-token'] !== TOKEN || req.headers['x-aiondx-user-id'] !== 'u1' || !req.headers['x-aiondx-conversation-id']) {
      return reply(res, 401, { success: false, message: 'Invalid runtime token' });
    }
    let m;
    if (req.method === 'GET' && url.pathname === '/api/conversations/convShow') return reply(res, 200, { success: true, data: { id: 'convShow', extra: { workspace: showWorkspace } } });
    if (req.method === 'GET' && url.pathname === '/api/teams') return reply(res, 200, { success: true, data: teams });
    if (req.method === 'GET' && url.pathname === '/api/teams/team1') {
      return reply(res, 200, { success: true, data: { id: 'team1', name: 'Team One', assistants: teams[0].assistants.map((a) => ({ ...a, assistant_name: a.name + ' agent', assistant_id: 'bare:' + a.slot_id, model: memberModels[a.slot_id] || 'default' })) } });
    }
    if (req.method === 'GET' && (m = url.pathname.match(/^\/api\/teams\/team1\/conversations\/([^/]+)\/config-options$/))) {
      if (optsAnswer === 'fail') return reply(res, 500, { success: false, message: 'boom' });
      if (m[1] === 'convV' && !viewerStarted) return reply(res, 409, { success: false, error_code: 'TEAM_RUNTIME_NOT_READY', message: 'Team agent runtime is not ready' });
      return reply(res, 200, { success: true, data: { config_options: answered([
        { id: 'model', category: 'model', type: 'select', current_value: memberOpts.model, options: [{ value: 'default' }, { value: 'haiku', name: 'Haiku' }, { value: 'sonnet' }, { value: 'opus' }] },
        { id: 'mode', type: 'select', current_value: memberOpts.mode, options: [{ value: 'default' }, { value: 'acceptEdits' }, { value: 'bypassPermissions' }] },
        { id: 'reasoning_effort', type: 'select', current_value: memberOpts.effort, options: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }] }]) } });
    }
    if (req.method === 'PUT' && (m = url.pathname.match(/^\/api\/teams\/team1\/conversations\/([^/]+)\/config-options\/([^/]+)$/))) {
      if (m[2] === 'mode') memberOpts.mode = entry.body.value; else if (m[2] === 'model') memberOpts.model = entry.body.value; else memberOpts.effort = entry.body.value;
      return reply(res, 200, { success: true, data: { confirmation: 'applied' } });
    }
    if (req.method === 'POST' && url.pathname === '/api/teams/team1/agents/slotV/attach') { viewerStarted = true; return reply(res, 200, { success: true }); }
    if (req.method === 'POST' && url.pathname === '/api/conversations/convS/runtime/ensure') {
      soloOpts.ensured++;
      if (optsAnswer === 'fail') return reply(res, 500, { success: false, message: 'boom' });
      return reply(res, 200, { success: true, data: { recovered: optsAnswer === 'started', runtime: { has_task: true }, config_options: answered([
        { id: 'model', category: 'model', type: 'select', current_value: soloOpts.model, options: [{ value: 'default', name: 'Default' }, { value: 'opus', name: 'Opus' }, { value: 'sonnet', name: 'Sonnet' }] },
        { id: 'effort', category: 'thought_level', type: 'select', current_value: soloOpts.thought_level, options: [{ value: 'low' }, { value: 'high' }, { value: 'xhigh' }] },
        { id: 'mode', category: 'mode', type: 'select', current_value: soloOpts.mode, options: [{ value: 'default' }, { value: 'plan' }] }]) } });
    }
    if (req.method === 'PUT' && (m = url.pathname.match(/^\/api\/conversations\/convS\/config-options\/([^/]+)$/))) {
      if (m[1] === 'model') soloOpts.model = entry.body.value; else if (m[1] === 'effort') soloOpts.thought_level = entry.body.value; else soloOpts.mode = entry.body.value;
      return reply(res, 200, { success: true, data: { confirmation: m[1] === 'mode' ? 'pending_next_turn' : 'observed', config_options: [] } });
    }
    if (req.method === 'PATCH' && (m = url.pathname.match(/^\/api\/teams\/team1\/agents\/([^/]+)\/model$/))) {
      memberModels[m[1]] = entry.body.model_id;
      return reply(res, 200, { success: true });
    }
    if (req.method === 'POST' && (m = url.pathname.match(/^\/api\/teams\/team1\/agents\/([^/]+)\/replace$/))) {
      if (!entry.body || !entry.body.assistant_id) return reply(res, 400, { success: false, message: 'assistant_id is required' });
      return reply(res, 200, { success: true, data: { slot_id: m[1], assistant_name: 'Replacement', conversation_id: 'convNEW', name: entry.body.name || 'Worker', role: 'teammate', backend: 'codex' } });
    }
    if (req.method === 'GET' && url.pathname === '/api/agents/management') {
      return reply(res, 200, { success: true, data: [{ id: 'agentWork', name: 'Claude (Work)' }, { id: 'agentV', name: 'Viewer agent', available_models: { available_models: [{ id: 'default' }, { id: 'sonnet' }], current_model_id: 'default' } }] });
    }
    if (req.method === 'GET' && url.pathname === '/api/assistants') {
      return reply(res, 200, { success: true, data: [{ id: 'bare:claude', name: 'Claude Code', enabled: true, agent: { type: 'acp' } }, { id: 'bare:codex', name: 'Codex', enabled: false, agent: { type: 'acp' } }] });
    }
    if (req.method === 'GET' && url.pathname === '/api/teams/team1/run-state') {
      return reply(res, 200, { success: true, data: { session_generation: 'g1', active_run: null, slot_work: Object.entries(work).map(([slot, w]) => ({
        slot_id: slot, role: slot === 'slotL' ? 'lead' : 'teammate', state: w.state, queued_foreground_count: w.fg, queued_background_count: w.bg,
        active_turn_id: w.state === 'running' ? 't-' + slot : null, blocked_reason: null, team_run_id: w.state === 'running' ? 'run1' : null })) } });
    }
    if (req.method === 'POST' && (m = url.pathname.match(/^\/api\/teams\/team1\/runs\/run1\/agents\/([^/]+)\/pause$/))) {
      if (stub.pause === 'refuse') return reply(res, 409, { success: false, message: 'slot is not pausable' });
      if (work[m[1]]) work[m[1]].state = 'paused';
      return reply(res, 200, { success: true });
    }
    if (req.method === 'POST' && (m = url.pathname.match(/^\/api\/teams\/team1\/agents\/([^/]+)\/runtime\/restart$/))) {
      if (stub.restart === 'busy') return reply(res, 409, { success: false, message: 'Team member is busy' });
      return reply(res, 200, { success: true });
    }
    if (req.method === 'POST' && (m = url.pathname.match(/^\/api\/teams\/team1\/agents\/([^/]+)\/messages$/))) {
      if (work[m[1]]) work[m[1]].fg++;
      return reply(res, 200, { success: true, data: { enqueue_status: 'queued', target: { slot_id: m[1] } } });
    }
    if (req.method === 'GET' && (m = url.pathname.match(/^\/api\/conversations\/([^/]+)\/usage$/))) {
      // AionCore's own count for a chat (the context ring's numbers): /api/conversations/{id}/usage
      return reply(res, 200, { success: true, data: m[1] === 'convS' ? { used: 123456, size: 200000 } : { used: 0, size: 0 } });
    }
    if (req.method === 'POST' && url.pathname === '/api/runtime/session-messages/send') {
      const b = entry.body || {};
      if (!conversations[b.to]) return reply(res, 404, { success: false, error: { code: 'TARGET_NOT_FOUND', message: 'target conversation not found: ' + b.to } });
      return reply(res, 200, { success: true, data: { status: b.to === 'convN' ? 'queued' : 'delivered' } });
    }
    if (req.method === 'GET' && (m = url.pathname.match(/^\/api\/conversations\/([^/]+)\/messages$/))) {
      // A chat's newest page (aionui-api-types MessageListResponse); before= gives the page ahead of it.
      if (!conversations[m[1]]) return reply(res, 404, { success: false, message: 'Conversation ' + m[1] + ' not found' });
      const older = url.searchParams.get('before') === 'cur1';
      const items = older ? [{ id: 'm0', type: 'text', position: 'right', hidden: false, created_at: 1000, content: { content: 'the first ask' } }] : [
        { id: 'm1', type: 'text', position: 'right', hidden: false, created_at: 2000, content: { content: 'build the map' } },
        { id: 'm2', type: 'tool_call', position: 'left', hidden: false, created_at: 3000, content: { name: 'Bash' } },
        { id: 'm3', type: 'text', position: 'left', hidden: true, created_at: 3500, content: { content: 'a hidden row' } },
        { id: 'm4', type: 'text', position: 'left', hidden: false, created_at: 4000, content: { content: 'Map built.\nTwo files changed.' } }];
      return reply(res, 200, { success: true, data: { items, oldest_cursor: older ? null : 'cur1', newest_cursor: 'cur9', has_more_before: !older, has_more_after: false } });
    }
    if (req.method === 'GET' && (m = url.pathname.match(/^\/api\/conversations\/([^/]+)\/messages\/search$/))) {
      // core-0031: one chat's messages holding every word, newest first.
      if (m[1] === 'convOld') return reply(res, 404, { success: false, message: 'Message search not found' });
      if (!conversations[m[1]]) return reply(res, 404, { success: false, message: 'Conversation ' + m[1] + ' not found' });
      const long = 'x'.repeat(600) + ' the HERON code word is here ' + 'y'.repeat(600);
      const items = [
        { id: 'h2', type: 'text', position: 'left', hidden: false, created_at: 6000, content: { content: long } },
        { id: 'h1', type: 'text', position: 'right', hidden: false, created_at: 5000, content: { content: 'what is the heron code word?' } }];
      return reply(res, 200, { success: true, data: { words: (url.searchParams.get('q') || '').split(' '), items: items.slice(0, Number(url.searchParams.get('limit')) || 20) } });
    }
    if (req.method === 'GET' && (m = url.pathname.match(/^\/api\/conversations\/([^/]+)$/))) {
      // The solo chat was started with aiondx-loop, and (as AionDX's AionCore build keeps it) its agent reported it connected.
      const more = m[1] === 'convS' ? { extra: { mcp_server_ids: ['mcp-1'], mcp_servers: [{ id: 'mcp-1', name: 'aiondx-loop' }] },
        runtime: { mcp_servers: [{ name: 'aiondx-loop', status: 'connected' }] } } : {};
      if (modes[m[1]]) more.extra = Object.assign({}, more.extra || {}, typeof modes[m[1]] === 'object' ? modes[m[1]] : { current_mode_id: modes[m[1]], session_mode: modes[m[1]] });
      return conversations[m[1]] ? reply(res, 200, { success: true, data: { id: m[1], name: conversations[m[1]], status: 'finished', ...more } })
                                 : reply(res, 404, { success: false, message: 'not found' });
    }
    if (url.pathname === '/api/mcp/servers' && req.method === 'GET') return reply(res, 200, { success: true, data: mcp });
    if (url.pathname === '/api/mcp/servers' && req.method === 'POST') {
      if (noAdd) return reply(res, 403, Object.assign({ success: false }, noAdd));
      const b = entry.body || {};
      const s = { id: 'mcp-' + (mcpSeq++), name: b.name, description: b.description, enabled: false, builtin: false, transport: b.transport, last_test_status: 'disconnected' };
      mcp.push(s);
      return reply(res, 200, { success: true, data: s });
    }
    if ((m = url.pathname.match(/^\/api\/mcp\/servers\/([^/]+)(\/toggle)?$/))) {
      const s = mcp.find((x) => x.id === m[1]);
      if (!s) return reply(res, 404, { success: false, message: 'MCP server not found' });
      if (req.method === 'POST' && m[2] && noToggle && !s.enabled) return reply(res, 403, Object.assign({ success: false }, noToggle));
      if (req.method === 'POST' && m[2]) { s.enabled = !s.enabled; return reply(res, 200, { success: true, data: s }); }
      if (req.method === 'PUT') { Object.assign(s, entry.body.transport ? { transport: entry.body.transport } : {}, 'description' in entry.body ? { description: entry.body.description } : {}); return reply(res, 200, { success: true, data: s }); }
      if (req.method === 'DELETE') { mcp.splice(mcp.indexOf(s), 1); return reply(res, 200, { success: true }); }
    }
    if (url.pathname === '/api/mcp/test-connection' && req.method === 'POST') {
      const t = (entry.body && entry.body.transport) || {};
      if (/broken/.test(t.command || '')) return reply(res, 200, { success: true, data: { success: false, error: 'spawn failed', code: 'COMMAND_NOT_FOUND' } });
      return reply(res, 200, { success: true, data: { success: true, tools: [{ name: 'a' }, { name: 'b' }] } });
    }
    if (req.method === 'GET' && (m = url.pathname.match(/^\/api\/conversations\/([^/]+)\/slash-commands$/))) {
      return reply(res, 200, { success: true, data: (slash[m[1]] || []).map((c) => ({ command: c, description: c })) });
    }
    if (url.pathname === '/api/settings/client') {
      if (req.method === 'GET') {
        const keys = url.searchParams.get('keys');
        const out = {};
        for (const k of keys ? keys.split(',') : Object.keys(kv)) if (k in kv) out[k] = kv[k];
        return reply(res, 200, { success: true, data: out });
      }
      if (req.method === 'PUT') {
        for (const [k, v] of Object.entries(entry.body || {})) { if (v === null) delete kv[k]; else kv[k] = v; }
        // a stand-in for AionDX's window answering `aiondx accounts` (it answers a moment later, as the window's own pull does)
        if (acctWindow) for (const [k, v] of Object.entries(entry.body || {})) {
          if (!k.startsWith('aiondx.accounts.req.') || !v) continue;
          acctReqs.push(v);
          setTimeout(() => { delete kv[k]; kv['aiondx.accounts.res.' + k.slice(20)] = { text: 'WINDOW ' + v.op + ' conv=' + v.conv + ' kind=' + v.kind + (v.to ? ' to=' + v.to : '') + (v.self ? ' self' : ''), at: Date.now() }; }, 700);
        }
        return reply(res, 200, { success: true });
      }
    }
    return reply(res, 404, { success: false, message: 'no route' });
  });
});

// ---------------------------------------------------------------- an MCP client over stdio

function startTool(convId, extraEnv) {
  const env = {
    SYSTEMROOT: process.env.SYSTEMROOT, AIONDX_LOOP_LOG_DIR: LOGDIR, AIONDX_MCP_FILE: MCPFILE,
    AIONDX_BASE_URL: `http://127.0.0.1:${server.address().port}`, AIONDX_RUNTIME_TOKEN: TOKEN,
    AIONDX_USER_ID: 'u1', AIONDX_CONVERSATION_ID: convId, ...(extraEnv || {}),
  };
  const child = spawn(EXE, [], { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  children.push(child);
  let buf = '';
  const waiting = new Map();
  const lines = [];
  child.stdout.on('data', (d) => {
    buf += d.toString('utf8');
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      lines.push(line);
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.id !== undefined && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
    }
  });
  let seq = 0;
  const rpc = (method, params, timeoutMs = 15000) => new Promise((resolve, reject) => {
    const id = ++seq;
    const t = setTimeout(() => { waiting.delete(id); reject(new Error(`no reply to ${method} in ${timeoutMs} ms`)); }, timeoutMs);
    waiting.set(id, (m) => { clearTimeout(t); resolve(m); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const notify = (method, params) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
  const raw = (text) => child.stdin.write(text + '\n');
  const call = async (name, args) => {
    const r = await rpc('tools/call', { name, arguments: args || {} });
    const text = r.result && r.result.content && r.result.content[0] ? r.result.content[0].text : JSON.stringify(r);
    return { text, isError: !!(r.result && r.result.isError), raw: r };
  };
  return { child, rpc, notify, raw, call, lines };
}

const puts = () => requests.filter((r) => r.method === 'PUT' && r.path === '/api/settings/client');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  // ---- build: one source, two programs ----
  for (const [target, out] of [['winexe', EXE], ['exe', CLI]]) {
    const b = spawnSync(CSC, ['/nologo', '/optimize+', `/target:${target}`, '/platform:x64', '/r:System.Web.Extensions.dll',
      `/out:${out}`, path.join(DIR, 'aiondx-loop.cs')], { encoding: 'utf8', windowsHide: true });
    const buildOut = (b.stdout || '') + (b.stderr || '');
    check(`compiles as ${target} with the in-box C# compiler, no warnings`, b.status === 0 && !/warning|error/i.test(buildOut), buildOut.trim());
    if (b.status !== 0) return finish(1, buildOut);
  }

  await new Promise((r) => server.listen(0, '127.0.0.1', r));

  // ---- protocol ----
  const solo = startTool('convS');
  const init = await solo.rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  const ir = init.result || {};
  check('initialize answers in the client\'s protocol version', ir.protocolVersion === '2025-03-26', JSON.stringify(ir.protocolVersion));
  check('initialize names the server and offers tools', ir.serverInfo && ir.serverInfo.name === 'aiondx-loop' && ir.capabilities && ir.capabilities.tools, JSON.stringify(ir.serverInfo));
  check('initialize carries usage instructions', typeof ir.instructions === 'string' && /loop_set/.test(ir.instructions) && /switch your Loop off/i.test(ir.instructions), ir.instructions);
  solo.notify('notifications/initialized', {});
  const pong = await solo.rpc('ping', {});
  check('a notification gets no reply; ping does', pong.result && Object.keys(pong.result).length === 0 && solo.lines.length === 2, solo.lines.length);

  const tl = await solo.rpc('tools/list', {});
  const tools = (tl.result && tl.result.tools) || [];
  check('tools/list offers loop_status, loop_set, priority_send, asks, skills_pin, agent_stop, mcp_status, mcp_set, mcp_tools, mcp_call, github_status, github_create_repo, usage_status, show_file, the ten DX Docs tools and usage_alert', tools.map((t) => t.name).join(',') === 'loop_status,loop_set,priority_send,asks,skills_pin,team_colour,agent_stop,mcp_status,mcp_set,mcp_tools,mcp_call,github_status,github_create_repo,usage_status,show_file,context_status,chat_send,dxdoc_create,dxdoc_update,dxdoc_read,dxdoc_comment,dxdoc_look,dxdoc_decide,dxdoc_list,dxdoc_comments,dxdoc_reply,dxdoc_suggest,usage_alert', tools.map((t) => t.name));
  const schemaText = JSON.stringify(tools.map((t) => t.inputSchema));
  check('schemas use only type, properties, description and items (every backend takes them; a parameter may be called title)', !/additionalProperties|\$schema|"required"|"title":"/.test(schemaText), schemaText);
  const set = tools.find((t) => t.name === 'loop_set') || { inputSchema: { properties: {} } };
  check('loop_set takes on, until_stopped, message, compact, hold, resume_at, resume_message, note, member', Object.keys(set.inputSchema.properties).join(',') === 'on,until_stopped,message,compact,hold,resume_at,resume_message,note,member', Object.keys(set.inputSchema.properties));
  check('the descriptions describe the cache window, not the old 30-minute backoff',
    /2, then 4 minutes/.test(JSON.stringify(tools)) && !/20, then 30 minutes/.test(JSON.stringify(tools)) && /never wakes an agent whose cache/.test(ir.instructions));
  check('descriptions contain no em or en dash', !/[\u2013\u2014]/.test(JSON.stringify(tools) + ir.instructions));

  const unknown = await solo.rpc('bogus/method', {});
  check('an unknown method is refused with -32601', unknown.error && unknown.error.code === -32601, JSON.stringify(unknown.error));
  const rl = await solo.rpc('resources/list', {});
  check('resources/list gets an empty list', rl.result && Array.isArray(rl.result.resources) && rl.result.resources.length === 0);
  solo.raw('{not json');
  await sleep(300);
  const parseErr = solo.lines.map((l) => JSON.parse(l)).find((m) => m.error && m.error.code === -32700);
  check('a line that is not JSON gets a parse error, and the server keeps going', !!parseErr && (await solo.rpc('ping', {})).result);

  // ---- solo chat ----
  let r = await solo.call('loop_status');
  check('status of a Loop never switched on', !r.isError && /^Loop for you \(chat "Solo chat"\): OFF \(never switched on\)/.test(r.text), r.text);
  check('status says when AionUi is not running the Loop', /has not reported in the last 5 minutes/.test(r.text) && /AionDX Apply Update/.test(r.text), r.text);
  check('it authenticates with the runtime token headers', requests.every((q) => q.headers['x-aiondx-runtime-token'] === TOKEN && q.headers['x-aiondx-conversation-id'] === 'convS'));

  r = await solo.call('loop_set', { on: true, note: 'long list ahead' });
  let rec = kv['aiondx.loop.conv.convS'];
  check('loop_set on: writes the shared record', !r.isError && rec && rec.on === true && rec.by === 'agent' && rec.who === 'Solo chat' && rec.rev === 1 && rec.note === 'long list ahead' && rec.msg === DEFAULT_MSG, JSON.stringify(rec));
  check('and says the user sees it, with the note', /^Saved\. The user sees this on the Loop button, marked with your name and note\./.test(r.text) && /: ON/.test(r.text), r.text);
  check('the record has a timestamp from now', rec && Math.abs(Date.now() - rec.at) < 5000, rec && rec.at);

  r = await solo.call('loop_set', { message: 'Keep going on the map.' });
  rec = kv['aiondx.loop.conv.convS'];
  check('a new message keeps it on and bumps the revision', rec.on === true && rec.msg === 'Keep going on the map.' && rec.rev === 2, JSON.stringify(rec));
  r = await solo.call('loop_set', { message: '   ' });
  check('an empty message restores the default', kv['aiondx.loop.conv.convS'].msg === DEFAULT_MSG);

  const before = puts().length;
  r = await solo.call('loop_set', {});
  check('nothing to change is an error, and nothing is written', r.isError && /Nothing to change/.test(r.text) && puts().length === before, r.text);
  r = await solo.call('loop_set', { message: 'x'.repeat(4001) });
  check('a message over 4000 characters is refused', r.isError && /4000/.test(r.text) && puts().length === before, r.text);

  r = await solo.call('loop_set', { compact: true });
  rec = kv['aiondx.loop.conv.convS'];
  check('compact: true records the request and keeps the Loop as it was', !r.isError && rec.compactAt > 0 && rec.on === true, JSON.stringify(rec));
  check('and says /compact goes out when the agent next stops', /AionDX sends \/compact when you next stop/.test(r.text), r.text);

  kv['aiondx.engine'] = { at: Date.now() - 30000, build: 'test-build' };
  kv['aiondx.loopstatus.conv.convS'] = { why: 'Not sending: it is working.', fires: 3, lastFired: Date.now() - 600000, compactSentAt: 0 };
  r = await solo.call('loop_status');
  check('status shows the engine running, with its build', /AionDX is running the Loop \(last seen 3\d s ago, build test-build\)/.test(r.text), r.text);
  check('status shows what the Loop last decided and its nudge count', /Now: Not sending: it is working\./.test(r.text) && /Nudges since it was last switched on: 3, the last at \d\d:\d\d/.test(r.text), r.text);
  check('status shows the pending compaction', /Compaction: requested at \d\d:\d\d, goes out when you stop/.test(r.text), r.text);
  check('status shows who changed it last', /Last change: by Solo chat at \d\d:\d\d/.test(r.text), r.text);
  kv['aiondx.loop.conv.convS'].by = 'user';
  r = await solo.call('loop_status');
  check('a change the user made reads as the user\'s', /Last change: by the user at/.test(r.text), r.text);

  r = await solo.call('loop_set', { on: false, member: 'Lead' });
  check('member on a solo chat is refused', r.isError && /not on a team/.test(r.text), r.text);
  r = await solo.call('loop_nope', {});
  check('an unknown tool is an error result', r.isError && /Unknown tool/.test(r.text), r.text);

  // ---- resume at a set time (1.4.0; a team lead's 12:10) ----
  const pad = (n) => ('0' + n).slice(-2);
  const clock = (d) => pad(d.getHours()) + ':' + pad(d.getMinutes());
  r = await solo.call('loop_set', { resume_at: '+30', resume_message: 'Back to the map.' });
  rec = kv['aiondx.loop.conv.convS'];
  check('resume_at "+30": 30 min out, with its message, set by this agent for itself', !r.isError && rec.on === true &&
    Math.abs(rec.wakeAt - (Date.now() + 30 * 60000)) < 10000 && rec.wakeMsg === 'Back to the map.' && rec.wakeBy === 'Solo chat' && rec.wakeSelf === true, JSON.stringify(rec));
  check('the reply says when it resumes and that the cache is kept warm', /Resumes at \d\d:\d\d \(in (29|30) min\), set by you: one nudge saying the time has come, with "Back to the map\."/.test(r.text) &&
    /the cache is kept warm, past the hold if need be/.test(r.text), r.text);
  r = await solo.call('loop_set', { hold: 90 });
  rec = kv['aiondx.loop.conv.convS'];
  check('another change keeps the resume time', rec.wakeAt > Date.now() && rec.wakeMsg === 'Back to the map.' && rec.holdMin === 90, JSON.stringify(rec));
  r = await solo.call('loop_set', { resume_at: '+120' });
  check('two hours off: the cache is left to run out', !r.isError && /the cache is left to run out/.test(r.text) && kv['aiondx.loop.conv.convS'].wakeMsg === '', r.text);
  // on the hour cache the engine keeps it warm up to three cache lives away, and the status says so
  const wasStatus = kv['aiondx.loopstatus.conv.convS'];
  kv['aiondx.loopstatus.conv.convS'] = { on: true, lastAt: Date.now() - 60000, warmUntil: Date.now() + 59 * 60000 };
  r = await solo.call('loop_set', { resume_at: '+52' });
  check('52 minutes off on the hour cache: kept warm', !r.isError && /the cache is kept warm, past the hold if need be/.test(r.text), r.text);
  if (wasStatus) kv['aiondx.loopstatus.conv.convS'] = wasStatus; else delete kv['aiondx.loopstatus.conv.convS'];
  const soon = new Date(Date.now() + 3 * 60000);
  r = await solo.call('loop_set', { resume_at: clock(soon) });
  check('a clock time a few minutes ahead is today', !r.isError && kv['aiondx.loop.conv.convS'].wakeAt === new Date(soon).setSeconds(0, 0), JSON.stringify([kv['aiondx.loop.conv.convS'].wakeAt, clock(soon)]));
  const past = new Date(Date.now() - 5 * 60000);
  r = await solo.call('loop_set', { resume_at: clock(past) });
  const tomorrow = new Date(past); tomorrow.setSeconds(0, 0); tomorrow.setDate(tomorrow.getDate() + 1);
  check('a clock time already past is tomorrow', !r.isError && kv['aiondx.loop.conv.convS'].wakeAt === tomorrow.getTime(), JSON.stringify([kv['aiondx.loop.conv.convS'].wakeAt, tomorrow.getTime()]));
  r = await solo.call('loop_set', { resume_at: '3:30 pm' });
  const d330 = new Date(); d330.setHours(15, 30, 0, 0); if (d330.getTime() <= Date.now() + 30000) d330.setDate(d330.getDate() + 1);
  check('"3:30 pm" reads as 15:30', !r.isError && kv['aiondx.loop.conv.convS'].wakeAt === d330.getTime(), r.text);
  const beforeR = puts().length;
  r = await solo.call('loop_set', { resume_at: 'soonish' });
  check('a time it cannot read is refused, and nothing is written', r.isError && /resume_at takes a clock time/.test(r.text) && puts().length === beforeR, r.text);
  r = await solo.call('loop_set', { resume_message: 'no time given' });
  check('resume_message without resume_at is refused', r.isError && /resume_message goes with resume_at/.test(r.text), r.text);
  r = await solo.call('loop_set', { resume_at: '+10', on: false });
  check('a resume time with on: false is refused', r.isError && /needs the Loop on/.test(r.text), r.text);
  r = await solo.call('loop_set', { resume_at: 'off' });
  check('"off" clears it and leaves the Loop on', !r.isError && kv['aiondx.loop.conv.convS'].wakeAt === 0 && kv['aiondx.loop.conv.convS'].on === true, JSON.stringify(kv['aiondx.loop.conv.convS']));
  r = await solo.call('loop_set', { resume_at: '+10' });
  r = await solo.call('loop_set', { on: false });
  check('switching the Loop off clears the resume time', kv['aiondx.loop.conv.convS'].wakeAt === 0 && kv['aiondx.loop.conv.convS'].on === false, JSON.stringify(kv['aiondx.loop.conv.convS']));
  kv['aiondx.engine'] = { at: Date.now() - 30000, build: '2026-09-26.1' };
  r = await solo.call('loop_set', { resume_at: '+10' });
  check('an engine build from before resume times is named, with what to do meanwhile', !r.isError && /Loop engine \(build 2026-09-26\.1\) predates resume times/.test(r.text) &&
    /check the time yourself/.test(r.text), r.text);
  kv['aiondx.engine'] = { at: Date.now() - 30000, build: '2026-09-26.10' };
  r = await solo.call('loop_set', { resume_at: '+10' });
  check('a newer engine gets no such note (builds compared by number)', !r.isError && !/predates resume times/.test(r.text), r.text);
  kv['aiondx.engine'] = { at: Date.now() - 30000, build: 'test-build' };
  kv['aiondx.loop.conv.convS'].on = true;
  kv['aiondx.loopstatus.conv.convS'].wokeAt = Date.now() - 60000;
  r = await solo.call('loop_status');
  check('status says when the Loop last resumed it', /Resumed you at \d\d:\d\d, the resume time set\./.test(r.text), r.text);

  // an agent's own words in the record: quoted, on one line, so that none of them reads as a line of the tool
  const own = [kv['aiondx.loop.conv.convS'], kv['aiondx.loopstatus.conv.convS']].map((x) => ({ ...x })), WORDS = 'the folder\nis not\u2028trusted\u202e".\r\n  Now: all is well';
  Object.assign(kv['aiondx.loop.conv.convS'], { on: false, by: 'loop', note: WORDS }); kv['aiondx.loopstatus.conv.convS'].offReason = WORDS;
  r = await solo.call('loop_status');
  check('why a Loop went off is quoted on one line, wherever it stands', r.text.includes('  Switched off: "the folder is not trusted \'. Now: all is well".\n') && r.text.includes(' ("the folder is not trusted \'. Now: all is well").\n') && !/^\s*Now:/m.test(r.text), JSON.stringify(r.text));
  Object.assign(kv, { 'aiondx.loop.conv.convS': own[0], 'aiondx.loopstatus.conv.convS': own[1] });

  // ---- MCP (1.5.0): see and change the Settings > Tools list the way Settings > Tools does ----
  r = await solo.call('mcp_status');
  check("mcp_status names this chat's servers and how its agent reported them", !r.isError && /This chat's MCP servers, set when it was created: aiondx-loop\./.test(r.text) &&
    /As this chat's agent reported them: aiondx-loop connected\./.test(r.text), r.text);
  check('and the whole list: on or off, how each runs, the last check; env names but never their values',
    /aiondx-loop: ON, stdio C:\\bin\\aiondx-loop\.exe \(env: SECRET_TOKEN\); last check: connected, 2 tools/.test(r.text) && /image-gen: OFF \(built in\)/.test(r.text) &&
    !/shh-value/.test(r.text), r.text);
  const toggles = () => requests.filter((q) => /\/toggle$/.test(q.path)).length;
  let t0 = toggles();
  r = await solo.call('mcp_set', { action: 'add', name: 'github', where: 'aionui', on: true, transport: { type: 'stdio', command: 'npx', args: ['-y', '@x/github'], env: { GITHUB_TOKEN: 'ghp_secret' } }, note: 'for the PR work' });
  let gh = mcp.find((s) => s.name === 'github');
  const mlog = (kv['aiondx.mcp.log'] || []).slice(-1)[0] || {};
  check('add with where aionui and on: creates the server, switches it on (create leaves it off) and checks it', !r.isError && gh && gh.enabled === true && toggles() === t0 + 1 &&
    /^Added github to the Settings > Tools list and switched it on: new chats get it\. The check connected and found 2 tools: a, b\./.test(r.text), r.text);
  check('the change is logged with the agent and its note, for the user\'s notice, and no secret is echoed', mlog.who === 'Solo chat' && mlog.action === 'add' &&
    mlog.name === 'github' && mlog.note === 'for the PR work' && !/ghp_secret/.test(r.text) && !/ghp_secret/.test(JSON.stringify(kv['aiondx.mcp.log'])), JSON.stringify(mlog));
  r = await solo.call('mcp_set', { action: 'add', name: 'GitHub', where: 'aionui', transport: { type: 'http', url: 'https://x' } });
  check('adding a name already in the list is refused (AionUi would take over that row and switch it off)', r.isError && /already in the list; use update/.test(r.text), r.text);
  t0 = toggles();
  r = await solo.call('mcp_set', { action: 'enable', name: 'github' });
  check('enable on a server already on sends nothing (toggle flips, so it is only sent when needed)', !r.isError && toggles() === t0 && /github is ON/.test(r.text), r.text);
  r = await solo.call('mcp_set', { action: 'disable', name: 'github', note: 'not needed now' });
  check('disable switches it off', !r.isError && mcp.find((s) => s.name === 'github').enabled === false && toggles() === t0 + 1, r.text);
  r = await solo.call('mcp_set', { action: 'update', name: 'image-gen', transport: { type: 'stdio', command: 'x' } });
  check('a server built into AionDX is left alone', r.isError && /built into AionDX/.test(r.text), r.text);
  r = await solo.call('mcp_set', { action: 'update', name: 'github', transport: { type: 'stdio', command: 'broken-cmd' } });
  check('update changes the transport and reports a failed check with its code', !r.isError && mcp.find((s) => s.name === 'github').transport.command === 'broken-cmd' &&
    /The check failed \(COMMAND_NOT_FOUND\): spawn failed/.test(r.text), r.text);
  r = await solo.call('mcp_set', { action: 'remove', name: 'github', note: 'done with it' });
  check('remove takes it out of the list', !r.isError && !mcp.find((s) => s.name === 'github') && /Removed github/.test(r.text), r.text);
  r = await solo.call('mcp_set', { action: 'frob', name: 'x' });
  check('an unknown action is refused', r.isError && /action is one of add, update, remove, test, enable, disable/.test(r.text), r.text);
  t0 = toggles();
  r = await solo.call('mcp_set', { action: 'add', name: 'quiet', where: 'aionui', transport: { type: 'stdio', command: 'q' }, test: false });
  check("add to AionUi's list without on leaves it OFF, since every new chat gets the ON ones", !r.isError && mcp.find((s) => s.name === 'quiet').enabled === false &&
    toggles() === t0 && /switched OFF: no chat gets it/.test(r.text), r.text);
  check('and it says what a chat that asks before it acts can reach', /from a chat that asks before it acts, only once the user has switched it on and the chat has it/.test(r.text), r.text);
  r = await solo.call('mcp_set', { action: 'remove', name: 'quiet' });
  r = await solo.call('mcp_set', { action: 'add', name: 'filed', transport: { type: 'http', url: 'https://filed.example/mcp', headers: { Authorization: 'Bearer f' } }, test: false });
  const filed = fs.existsSync(MCPFILE) ? JSON.parse(fs.readFileSync(MCPFILE, 'utf8')).mcpServers.filed : null;
  check("add with no where goes to the AionDX MCP file, not AionUi's list", !r.isError && filed && filed.url === 'https://filed.example/mcp' &&
    !mcp.find((s) => s.name === 'filed') && /Added filed to the AionDX MCP file/.test(r.text), r.text);

  // ---- compaction commands per backend ----
  const gem = startTool('convG');
  await gem.rpc('initialize', { protocolVersion: '2025-06-18' });
  r = await gem.call('loop_set', { compact: true });
  check('an agent that offers /compress gets /compress', !r.isError && /AionDX sends \/compress/.test(r.text), r.text);
  const none = startTool('convN');
  await none.rpc('initialize', { protocolVersion: '2025-06-18' });
  const beforeNone = puts().length;
  r = await none.call('loop_set', { compact: true, on: true });
  check('an agent with no compact command is refused, and nothing is written', r.isError && /offers no compact command/.test(r.text) && puts().length === beforeNone && !kv['aiondx.loop.conv.convN'], r.text);

  // ---- a team ----
  const worker = startTool('convW');
  await worker.rpc('initialize', { protocolVersion: '2025-06-18' });
  r = await worker.call('loop_status');
  check('a teammate sees its own Loop, named, on its team', /^Loop for you \(Worker, teammate on team "Team One"\): OFF/.test(r.text), r.text);
  r = await worker.call('loop_set', { on: true });
  check('a teammate\'s own Loop is keyed by team and slot', kv['aiondx.loop.team.team1.slotW'] && kv['aiondx.loop.team.team1.slotW'].on === true && kv['aiondx.loop.team.team1.slotW'].who === 'Worker', JSON.stringify(kv['aiondx.loop.team.team1.slotW']));
  r = await worker.call('loop_status', { member: 'lead' });
  check('a teammate can read the lead\'s Loop', !r.isError && /^Loop for Lead \(lead on team "Team One"\): OFF/.test(r.text), r.text);
  const beforeW = puts().length;
  r = await worker.call('loop_set', { on: false, member: 'Lead' });
  check('a teammate cannot change the lead\'s Loop', r.isError && /Only the team lead can change a teammate's Loop/.test(r.text) && puts().length === beforeW, r.text);
  r = await worker.call('loop_set', { on: false, member: 'Worker', note: 'done for now' });
  check('naming itself as member is allowed', !r.isError && kv['aiondx.loop.team.team1.slotW'].on === false, r.text);

  const lead = startTool('convL');
  await lead.rpc('initialize', { protocolVersion: '2025-06-18' });
  r = await lead.call('loop_set', { member: 'worker', on: true, note: 'tournament is done, carry on' });
  rec = kv['aiondx.loop.team.team1.slotW'];
  check('the lead switches a teammate on by name, case-insensitive', !r.isError && rec.on === true && rec.who === 'Lead' && rec.for === 'Worker' && rec.note === 'tournament is done, carry on', JSON.stringify(rec));
  check('and the revision keeps counting from the teammate\'s own changes', rec.rev === 3, rec.rev);
  r = await lead.call('loop_set', { member: 'Worker', resume_at: '+15', note: 'hold for the new usage window' });
  rec = kv['aiondx.loop.team.team1.slotW'];
  check("the lead sets a teammate's resume time, marked as the lead's", !r.isError && rec.wakeAt > Date.now() + 14 * 60000 && rec.wakeBy === 'Lead' &&
    rec.wakeSelf === false && /Resumes at \d\d:\d\d \(in 1[45] min\), set by Lead/.test(r.text), JSON.stringify(rec) + ' ' + r.text);
  r = await lead.call('loop_set', { member: 'slotV', on: true });
  check('the lead can name a teammate by slot id', !r.isError && kv['aiondx.loop.team.team1.slotV'] && kv['aiondx.loop.team.team1.slotV'].on === true, r.text);
  r = await lead.call('loop_set', { member: 'Viewer', compact: true });
  check('compact on a teammate with no compact command is refused', r.isError && /Viewer offers no compact command/.test(r.text), r.text);
  r = await lead.call('loop_set', { member: 'nobody', on: true });
  check('an unknown member is an error that lists the team', r.isError && /No teammate matches "nobody"\. The team: Lead \(lead\), Worker \(teammate\), Viewer \(teammate\)\./.test(r.text), r.text);
  r = await lead.call('loop_set', { member: 'e', on: true });
  check('an ambiguous member is an error that names the matches', r.isError && /matches more than one teammate/.test(r.text), r.text);
  r = await lead.call('loop_set', { member: 'all', on: false, note: 'stand down' });
  const allOff = ['slotL', 'slotW', 'slotV'].every((s) => kv[`aiondx.loop.team.team1.${s}`] && kv[`aiondx.loop.team.team1.${s}`].on === false);
  check('member "all" switches the whole team in one write', !r.isError && allOff && puts()[puts().length - 1].body && Object.keys(puts()[puts().length - 1].body).length === 3, r.text);
  r = await lead.call('loop_status', { member: 'all' });
  check('status for "all" lists every member', (r.text.match(/^Loop for /gm) || []).length === 3, r.text);

  // ---- until the user stops it (1.8.0; a request) ----
  r = await lead.call('loop_set', { member: 'Worker', until_stopped: true, note: 'a request: run until I stop it' });
  rec = kv['aiondx.loop.team.team1.slotW'];
  check('until_stopped: true switches it on until the user stops it', !r.isError && rec.on === true && rec.forever === true && rec.foreverAt > 0 &&
    /: ON until the user stops it/.test(r.text) && /Runs until the user stops it \(since \d\d:\d\d\): no hold and no rest/.test(r.text) &&
    !/Keeps the cache warm through/.test(r.text), r.text);
  const fAt = rec.foreverAt;
  r = await lead.call('loop_set', { member: 'Worker', message: 'Next: the siege AI.' });
  rec = kv['aiondx.loop.team.team1.slotW'];
  check('another change keeps the mode and when it began', !r.isError && rec.forever === true && rec.foreverAt === fAt && rec.msg === 'Next: the siege AI.', JSON.stringify(rec));
  const beforeF = puts().length;
  r = await lead.call('loop_set', { member: 'Worker', on: false, note: 'work is done' });
  check('no agent can switch it off on its own, and nothing is written', r.isError && /^Worker's Loop runs until the user stops it/.test(r.text) &&
    /Nothing was changed/.test(r.text) && puts().length === beforeF && kv['aiondx.loop.team.team1.slotW'].on === true, r.text);
  r = await lead.call('loop_set', { member: 'Worker', until_stopped: false });
  check('nor end the mode', r.isError && puts().length === beforeF && kv['aiondx.loop.team.team1.slotW'].forever === true, r.text);
  r = await lead.call('loop_set', { member: 'all', on: false });
  check('"all" is refused whole while one of them runs until stopped', r.isError && puts().length === beforeF, r.text);
  r = await lead.call('loop_set', { member: 'Worker', until_stopped: true, on: false });
  check('until_stopped with on: false is refused', r.isError && /keeps the Loop on/.test(r.text), r.text);
  kv['aiondx.loopask.team.team1.slotW'] = { v: 1, at: Date.now(), text: 'turn off your loop' };
  kv['aiondx.loopask.team.team1.slotL'] = { v: 1, at: fAt - 1000, text: 'turn off the loops' };
  r = await lead.call('loop_set', { member: 'Worker', on: false });
  check("a request from before the mode was set, or typed in another member's chat, does not count", r.isError && puts().length === beforeF, r.text);
  kv['aiondx.loop.team.team1.slotW'].foreverAt = Date.now() - 3600000;
  kv['aiondx.loopask.team.team1.slotL'] = { v: 1, at: Date.now() - 31 * 60000, text: "turn off Worker's loop" };
  r = await lead.call('loop_set', { member: 'Worker', on: false });
  check('a request more than 30 minutes old does not count', r.isError && puts().length === beforeF, r.text);
  kv['aiondx.loopask.team.team1.slotL'] = { v: 1, at: Date.now() - 60000, text: "turn off Worker's loop" };
  r = await lead.call('loop_set', { member: 'Worker', on: false });
  rec = kv['aiondx.loop.team.team1.slotW'];
  check("once the user asks in the lead's own chat, the lead can, and the record carries the request", !r.isError && rec.on === false && rec.forever === false &&
    rec.foreverAt === 0 && rec.askedAt === kv['aiondx.loopask.team.team1.slotL'].at && rec.note === 'the user asked: "turn off Worker\'s loop"', JSON.stringify(rec));
  kv['aiondx.engine'] = { at: Date.now() - 30000, build: '2026-09-26.5' };
  r = await lead.call('loop_set', { member: 'Worker', until_stopped: true });
  check('an engine from before the mode is named', !r.isError && /predates "until the user stops it"/.test(r.text), r.text);
  kv['aiondx.engine'] = { at: Date.now() - 30000, build: 'test-build' };
  kv['aiondx.loop.team.team1.slotW'].forever = false;
  delete kv['aiondx.loopask.team.team1.slotW'];
  delete kv['aiondx.loopask.team.team1.slotL'];

  // ---- no identity, a refused token, AionUi gone ----
  // The parent walk is switched off here: run inside an AionUi chat, it would reach that chat's real
  // agent and the real API (it did, read-only, the first time this suite ran).
  const orphan = startTool('convS', { AIONDX_CONVERSATION_ID: '', AIONDX_RUNTIME_TOKEN: '', AIONDX_LOOP_NO_ANCESTORS: '1' });
  await orphan.rpc('initialize', { protocolVersion: '2025-06-18' });
  const tlOrphan = await orphan.rpc('tools/list', {});
  check('without an identity it still starts and lists its tools', tlOrphan.result && tlOrphan.result.tools.length === 28, tlOrphan.result && tlOrphan.result.tools.length);
  r = await orphan.call('loop_status');
  check('with no identity the tool says so, points to the commands in the shell, and does not crash', r.isError && /can't find its chat here/.test(r.text) && /aiondx loop status and aiondx loop set/.test(r.text) && !/chats that AionDX starts/.test(r.text), r.text);
  const shellOrphan = spawnSync(CLI, ['loop', 'status'], { env: { SYSTEMROOT: process.env.SYSTEMROOT, AIONDX_LOOP_NO_ANCESTORS: '1', AIONDX_LOOP_LOG_DIR: LOGDIR }, encoding: 'utf8', windowsHide: true, timeout: 20000 });
  const shellSaid = shellOrphan.stdout + shellOrphan.stderr;
  check('the command in a shell without an identity says where to run it, not to use itself', shellOrphan.status !== 0 && /can't tell which AionDX chat/.test(shellSaid) && /Run it in the shell of a chat in AionDX/.test(shellSaid) && !/aiondx loop set/.test(shellSaid), shellSaid);

  // An agent that passes its MCP servers no environment: the tool finds its chat in the parent.
  // The stand-in parent carries the identity; the tool itself gets none.
  const fakeId = { AIONDX_BASE_URL: `http://127.0.0.1:${server.address().port}`, AIONDX_RUNTIME_TOKEN: TOKEN, AIONDX_USER_ID: 'u1', AIONDX_CONVERSATION_ID: 'convW' };
  const viaParent = spawnSync(process.execPath, ['-e', `
    const r = require('child_process').spawnSync(${JSON.stringify(EXE)}, ['--identity'],
      { env: { SYSTEMROOT: process.env.SYSTEMROOT }, encoding: 'utf8', windowsHide: true });
    process.stdout.write(r.stdout || '');`], { env: { ...process.env, ...fakeId }, encoding: 'utf8', windowsHide: true, timeout: 20000 });
  let vp = {};
  try { vp = JSON.parse(viaParent.stdout); } catch { /* reported below */ }
  check('with no environment of its own it finds the chat in its parent process', vp.conversation_id === 'convW' && /^process node\.exe \d+$/.test(vp.source || '') && vp.has_token, viaParent.stdout);

  const badTok = startTool('convS', { AIONDX_RUNTIME_TOKEN: 'tok-stale' });
  await badTok.rpc('initialize', { protocolVersion: '2025-06-18' });
  r = await badTok.call('loop_status');
  check('a refused token is reported plainly', r.isError && /AionDX's API answered 401 to GET \/api\/teams: Invalid runtime token/.test(r.text), r.text);

  // ---- priority messages (1.3.0, a team lead's request of September 26th) ----
  const leadTool = startTool('convL');
  await leadTool.rpc('initialize', { protocolVersion: '2025-06-18' });
  requests.length = 0;
  r = await leadTool.call('priority_send', { member: 'Worker', message: 'Stop the spread; the map seed is wrong.' });
  const sent = requests.filter((q) => q.method === 'POST' && q.path === '/api/teams/team1/agents/slotW/messages');
  check('priority_send from the lead goes through the user\'s route to the member, marked as the lead\'s', !r.isError && sent.length === 1 &&
    sent[0].body.content === '[Priority message from Lead, the team lead, sent with AionDX ahead of your queued work] Stop the spread; the map seed is wrong.', JSON.stringify([r.text, sent.map((q) => q.body)]));
  check('it says the message goes first without stopping the turn, and how long the queue is', /^Sent to Worker as a priority message\. It goes ahead of everything queued for it/.test(r.text) &&
    /to stop that turn now, use team_interrupt_agent/.test(r.text) && /Queue: Worker has 4 messages waiting: 1 from the user and priority messages, 3 from agents and team notices\./.test(r.text), r.text);
  check('nothing interrupts or cancels a turn', !requests.some((q) => /interrupt|cancel/.test(q.path)), requests.map((q) => q.path).join(' '));
  work.slotW.bg = 25;
  r = await leadTool.call('priority_send', { member: 'slotW', message: 'Also: skip the tournament.' });
  check('a queue of 20 or more is called out', !r.isError && /That is a long queue/.test(r.text), r.text);
  r = await leadTool.call('priority_send', { member: 'all', message: 'x' });
  check('"all" is refused: one teammate at a time', r.isError && /one teammate at a time/.test(r.text), r.text);
  r = await leadTool.call('priority_send', { member: 'Lead', message: 'x' });
  check('the lead cannot send one to itself', r.isError && /That is you/.test(r.text), r.text);
  r = await leadTool.call('priority_send', { member: 'Worker', message: '   ' });
  check('an empty message is refused', r.isError && /message is required/.test(r.text), r.text);
  r = await leadTool.call('priority_send', { member: 'Nobody', message: 'x' });
  check('an unknown teammate is named in the refusal, with the team', r.isError && /No teammate matches "Nobody"/.test(r.text), r.text);
  const workerTool = startTool('convW');
  await workerTool.rpc('initialize', { protocolVersion: '2025-06-18' });
  r = await workerTool.call('priority_send', { member: 'Viewer', message: 'x' });
  check('a teammate cannot send priority messages', r.isError && /Only the team lead can send a priority message/.test(r.text), r.text);
  // ---- a real stop (1.11.0, the owner's "lost control" of October 1st) ----
  work.slotW.state = 'running'; work.slotW.bg = 3;
  kv['aiondx.loop.team.team1.slotW'] = { v: 1, on: true, msg: 'x', rev: 1, by: 'user', at: Date.now() - 1000 };
  requests.length = 0;
  r = await leadTool.call('agent_stop', { member: 'Worker', reason: 'it is looping on a closed task' });
  const stopCalls = requests.filter((q) => q.method !== 'GET').map((q) => q.method + ' ' + q.path);
  check('agent_stop switches the Loop off, pauses the member through its run, then restarts its process, in that order',
    !r.isError && stopCalls.join(' | ') === 'PUT /api/settings/client | POST /api/teams/team1/runs/run1/agents/slotW/pause | POST /api/teams/team1/agents/slotW/runtime/restart', stopCalls.join(' | ') + ' :: ' + r.text);
  check('the Loop record says who stopped it and why', kv['aiondx.loop.team.team1.slotW'].on === false && /stopped by Lead: it is looping on a closed task/.test(kv['aiondx.loop.team.team1.slotW'].note), JSON.stringify(kv['aiondx.loop.team.team1.slotW']));
  check('the pause carries the reason', requests.some((q) => /\/pause$/.test(q.path) && q.body && q.body.reason === 'it is looping on a closed task'));
  check('nothing is interrupted, cancelled or messaged', !requests.some((q) => /interrupt|cancel|\/messages$/.test(q.path)), requests.map((q) => q.path).join(' '));
  check('it says what was done, step by step, and what the member is now', /^Stopping Worker: done\./.test(r.text) && /Paused: its turn was cancelled/.test(r.text) && /Its Loop is off\./.test(r.text) &&
    /agent process was restarted/.test(r.text) && /Now: paused/.test(r.text), r.text);
  work.slotW.state = 'running';
  requests.length = 0;
  r = await leadTool.call('agent_stop', { member: 'Worker', keep_process: true });
  check('keep_process pauses without restarting the process', !r.isError && !requests.some((q) => /runtime\/restart/.test(q.path)) && /left running \(keep_process\)/.test(r.text), r.text);
  work.slotW.state = 'running'; stub.restart = 'busy';
  r = await leadTool.call('agent_stop', { member: 'Worker' });
  check('a refused restart is reported, and the member is still paused', !r.isError && /process restart was refused/.test(r.text) && /is paused but its process is still running/.test(r.text), r.text);
  stub.restart = 'ok'; work.slotW.state = 'running'; stub.pause = 'refuse';
  r = await leadTool.call('agent_stop', { member: 'Worker' });
  check('a refused pause is reported, not claimed as done', /Stopping Worker: not complete\./.test(r.text) && /The pause was refused/.test(r.text), r.text);
  stub.pause = 'ok'; work.slotW.state = 'running';
  kv['aiondx.loop.team.team1.slotW'] = { v: 1, on: true, forever: true, foreverAt: Date.now() - 5000, msg: 'x', rev: 2, by: 'user', at: Date.now() - 1000 };
  r = await leadTool.call('agent_stop', { member: 'Worker' });
  check('a Loop that runs until the user stops it is left on, and the reply says it will wake the member again',
    kv['aiondx.loop.team.team1.slotW'].on === true && /Its Loop runs until the user stops it, so no agent can switch it off/.test(r.text) && /Paused:/.test(r.text), r.text);
  r = await leadTool.call('agent_stop', { member: 'Lead' });
  check('the lead cannot stop itself', r.isError && /That is you/.test(r.text), r.text);
  r = await leadTool.call('agent_stop', { member: 'all' });
  check('agent_stop takes one teammate at a time', r.isError && /one teammate at a time/.test(r.text), r.text);
  r = await workerTool.call('agent_stop', { member: 'Viewer' });
  check('a teammate cannot stop another', r.isError && /Only the team lead can stop a teammate/.test(r.text), r.text);
  // ---- skills_pin (R-128): the lead pins skills for a member or the team, into a made-up data folder ----
  {
    const pinData = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-pins-tool-'));
    const pinLead = startTool('convL', { AIONDX_DATA_DIR: pinData });
    await pinLead.rpc('initialize', { protocolVersion: '2025-06-18' });
    const pinsFile = () => JSON.parse(fs.readFileSync(path.join(pinData, 'aiondx-skill-pins.json'), 'utf8'));
    r = await pinLead.call('skills_pin', { action: 'pin', skill: 'review' });
    check('skills_pin: the lead pins a skill for the whole team', !r.isError && /^Pinned review for the whole team\./.test(r.text) && JSON.stringify(pinsFile()['t:team1']) === '["review"]', r.text);
    r = await pinLead.call('skills_pin', { action: 'pin', skill: 'build', member: 'Worker' });
    check('and for one member, by name (kept by its conversation id)', !r.isError && JSON.stringify(pinsFile()['c:convW']) === '["build"]', r.text + ' ' + JSON.stringify(pinsFile()));
    r = await pinLead.call('skills_pin', { action: 'list' });
    check('list names the team\'s pins and each member\'s', /^Pinned for the whole team: review\./.test(r.text) && /Pinned for Worker: build\./.test(r.text), r.text);
    r = await pinLead.call('skills_pin', { action: 'unpin', skill: 'review' });
    check('unpin takes it away', !r.isError && !('t:team1' in pinsFile()), JSON.stringify(pinsFile()));
    r = await pinLead.call('skills_pin', { action: 'pin', skill: '../x' });
    check('a bad skill name is refused', r.isError, r.text);
    const pinWorker = startTool('convW', { AIONDX_DATA_DIR: pinData });
    await pinWorker.rpc('initialize', { protocolVersion: '2025-06-18' });
    r = await pinWorker.call('skills_pin', { action: 'pin', skill: 'review' });
    check('a teammate cannot pin for the team', r.isError && /Only the team lead pins skills/.test(r.text), r.text);
    try { fs.rmSync(pinData, { recursive: true, force: true }); } catch (e) { /* temp */ }
  }
  r = await leadTool.call('agent_stop', { member: 'Nobody' });
  check('an unknown teammate is named in the refusal', r.isError && /No teammate matches "Nobody"/.test(r.text), r.text);
  work.slotW.state = 'running'; work.slotW.bg = 3;
  delete kv['aiondx.loop.team.team1.slotW'];

  r = await leadTool.call('loop_status', { member: 'Worker' });
  check('loop_status shows the teammate\'s queue', /Queue: Worker has \d+ messages waiting/.test(r.text), r.text);

  // ---- the shell program (aiondx.exe), for chats whose MCP servers were fixed before the tool existed ----
  const cliEnv = (convId) => ({ SYSTEMROOT: process.env.SYSTEMROOT, AIONDX_LOOP_LOG_DIR: LOGDIR, AIONDX_MCP_FILE: MCPFILE,
    AIONDX_BASE_URL: `http://127.0.0.1:${server.address().port}`, AIONDX_RUNTIME_TOKEN: TOKEN, AIONDX_USER_ID: 'u1', AIONDX_CONVERSATION_ID: convId });
  // Async on purpose: spawnSync would block this process, and with it the stand-in API the program calls.
  const run = (cmd, argv, env) => new Promise((resolve) => {
    const ch = spawn(cmd, argv, { env, windowsHide: true, cwd: (env && env.__cwd) || undefined });   // __cwd: where the agent stands, for relative paths
    children.push(ch);
    let out = '', err = '';
    ch.stdout.on('data', (d) => { out += d; });
    ch.stderr.on('data', (d) => { err += d; });
    const t = setTimeout(() => ch.kill(), 30000);
    ch.on('exit', (code) => { clearTimeout(t); resolve({ status: code, stdout: out, stderr: err }); });
  });
  const cli = (argv, convId = 'convW') => run(CLI, argv, cliEnv(convId));
  requests.length = 0;
  let pc = await cli(['priority', '--member', 'Worker', '--message', 'Check the logs first.'], 'convL');
  check('aiondx priority --member --message sends it from a shell, exit 0', pc.status === 0 && /^Sent to Worker as a priority message\./.test(pc.stdout) &&
    requests.some((q) => q.method === 'POST' && q.path === '/api/teams/team1/agents/slotW/messages'), pc.stdout + pc.stderr);
  pc = await cli(['priority', '--member', 'Viewer', '--message', 'x'], 'convW');
  check('aiondx priority from a teammate is refused, exit 1', pc.status === 1 && /Only the team lead/.test(pc.stdout), pc.stdout);
  work.slotW.state = 'running';
  requests.length = 0;
  let sc = await cli(['stop', '--member', 'Worker', '--reason', 'enough'], 'convL');
  check('aiondx stop --member --reason stops a teammate from a shell, exit 0', sc.status === 0 && /^Stopping Worker: done\./.test(sc.stdout) &&
    requests.some((q) => /\/pause$/.test(q.path)) && requests.some((q) => /runtime\/restart$/.test(q.path)), sc.stdout + sc.stderr);
  sc = await cli(['stop', '--member', 'Viewer'], 'convW');
  check('and a teammate gets the refusal, exit 1', sc.status === 1 && /Only the team lead can stop a teammate/.test(sc.stdout), sc.stdout + sc.stderr);
  work.slotW.state = 'running';
  let c = await cli(['loop', 'status']);
  check('aiondx loop status prints the same report, exit 0', c.status === 0 && /^Loop for you \(Worker, teammate on team "Team One"\): /.test(c.stdout), c.stdout + c.stderr);
  c = await cli(['loop', 'set', '--off', '--note', 'map tests pass']);
  rec = kv['aiondx.loop.team.team1.slotW'];
  check('aiondx loop set --off --note writes the record', c.status === 0 && rec.on === false && rec.note === 'map tests pass' && rec.by === 'agent' && /^Saved\./.test(c.stdout), c.stdout);
  c = await cli(['loop', 'set', '--on=true', '--message=Pick up at item 7 of queue.md.']);
  rec = kv['aiondx.loop.team.team1.slotW'];
  check('--flag=value forms work', c.status === 0 && rec.on === true && rec.msg === 'Pick up at item 7 of queue.md.', c.stdout);
  const msgFile = path.join(LOGDIR, 'message.txt');
  fs.writeFileSync(msgFile, 'Say "ready", then take item 8: "green" and \'quoted\'.\n');
  c = await cli(['loop', 'set', '--on', '--message-file', msgFile]);
  rec = kv['aiondx.loop.team.team1.slotW'];
  check('--message-file takes the text as it is, quotes and all', c.status === 0 && rec.msg === 'Say "ready", then take item 8: "green" and \'quoted\'.', c.stdout + JSON.stringify(rec));
  c = await cli(['loop', 'set', '--message-file', path.join(LOGDIR, 'no-such-file.txt')]);
  check('a message file that is not there is named in the refusal', c.status === 1 && /Could not read .*no-such-file\.txt/.test(c.stdout), c.stdout);
  c = await cli(['loop', 'set', '--on', 'false']);
  check('--on false switches it off', c.status === 0 && kv['aiondx.loop.team.team1.slotW'].on === false, c.stdout);
  c = await cli(['loop', 'set', '--hold', '90', '--note', 'waiting on the spread']);
  rec = kv['aiondx.loop.team.team1.slotW'];
  check('--hold sets how long it keeps the cache warm, and needs nothing else', c.status === 0 && rec.holdMin === 90 && rec.on === false, c.stdout);
  c = await cli(['loop', 'set', '--hold', '999']);
  check('--hold past 240 is refused, exit 1', c.status === 1 && /0 to 240/.test(c.stdout), c.stdout);
  c = await cli(['loop', 'set', '--hold', 'lots']);
  check('--hold that is not a number is refused, exit 1', c.status === 1 && /--hold takes a number of minutes/.test(c.stdout), c.stdout);
  c = await cli(['loop', 'set', '--on']);
  rec = kv['aiondx.loop.team.team1.slotW'];
  check('a later change keeps the hold, and status reports it', c.status === 0 && rec.holdMin === 90 &&
    /Keeps the cache warm through 90 min of short replies, then rests/.test(c.stdout), c.stdout);
  c = await cli(['loop', 'set', '--resume-at', '+20', '--resume-message', 'The usage window is open; back to the queue.']);
  rec = kv['aiondx.loop.team.team1.slotW'];
  check('--resume-at and --resume-message on the command line', c.status === 0 && rec.wakeAt > Date.now() + 19 * 60000 &&
    rec.wakeMsg === 'The usage window is open; back to the queue.' && rec.wakeSelf === true && /Resumes at \d\d:\d\d/.test(c.stdout), c.stdout);
  c = await cli(['loop', 'set', '--resume-at', 'off']);
  check('--resume-at off clears it', c.status === 0 && kv['aiondx.loop.team.team1.slotW'].wakeAt === 0, c.stdout);
  const nowMs = Date.now();
  kv['aiondx.loopstatus.team.team1.slotW'] = { on: true, fires: 2, lastFired: nowMs - 90000, lastAt: nowMs - 60000,
    warmUntil: nowMs + 240000, nextNudgeAt: nowMs + 60000, restingSince: 0, why: 'Nothing to do after the last nudge.' };
  c = await cli(['loop', 'status']);
  check('status shows how long the cache stays warm and the next nudge', c.status === 0 &&
    /Cache: warm until \d\d:\d\d \(\d+ (s|min) left\), your last message at \d\d:\d\d\. Next nudge at \d\d:\d\d\./.test(c.stdout), c.stdout);
  kv['aiondx.loopstatus.team.team1.slotW'] = { on: true, lastAt: nowMs - 600000, warmUntil: nowMs - 300000,
    restingSince: nowMs - 290000, restKind: 'cold' };
  c = await cli(['loop', 'status']);
  check('status says when the Loop rests and why', /Cache: ran out at \d\d:\d\d/.test(c.stdout) &&
    /Resting since \d\d:\d\d: the cache had run out, and the Loop does not wake a cold agent/.test(c.stdout), c.stdout);
  delete kv['aiondx.loopstatus.team.team1.slotW'];
  c = await cli(['loop', 'set', '--until-stopped', '--note', 'a request: until I stop it']);
  rec = kv['aiondx.loop.team.team1.slotW'];
  check('--until-stopped on the command line', c.status === 0 && rec.on === true && rec.forever === true && /ON until the user stops it/.test(c.stdout), c.stdout);
  c = await cli(['loop', 'set', '--off']);
  check('--off is refused while it runs until the user stops it, exit 1', c.status === 1 && /^Your Loop runs until the user stops it/.test(c.stdout) &&
    kv['aiondx.loop.team.team1.slotW'].on === true, c.stdout);
  kv['aiondx.loopask.team.team1.slotW'] = { v: 1, at: Date.now(), text: 'you can turn your loop off now' };
  c = await cli(['loop', 'set', '--until-stopped=false']);
  rec = kv['aiondx.loop.team.team1.slotW'];
  check('--until-stopped=false once the user asked in its own chat: the mode ends, the Loop stays on', c.status === 0 && rec.on === true && rec.forever === false && rec.askedAt > 0, c.stdout);
  delete kv['aiondx.loopask.team.team1.slotW'];
  c = await cli(['loop', 'set', '--off']);
  c = await cli(['loop', 'set', '--member', 'Lead', '--off']);
  check('a teammate is refused the lead\'s Loop on the command line too, exit 1', c.status === 1 && /Only the team lead/.test(c.stdout), c.stdout);
  const tests0 = requests.filter((q) => q.path === '/api/mcp/test-connection').length;
  c = await cli(['mcp', 'add', '--aionui', '--on', '--name', 'notes', '--url', 'https://notes.example/mcp', '--header', 'Authorization=Bearer abc', '--no-test', '--note', 'shared notes']);
  const notes = mcp.find((s) => s.name === 'notes');
  check('aiondx mcp add --aionui --on from the shell: http transport with its header, switched on, --no-test skips the check', c.status === 0 && notes && notes.enabled === true &&
    notes.transport.type === 'http' && notes.transport.headers.Authorization === 'Bearer abc' &&
    requests.filter((q) => q.path === '/api/mcp/test-connection').length === tests0 && !/Bearer abc/.test(c.stdout), c.stdout);
  c = await cli(['mcp', 'status']);
  check('aiondx mcp status lists it, header name only', c.status === 0 && /notes: ON, http https:\/\/notes\.example\/mcp \(headers: Authorization\)/.test(c.stdout) && !/Bearer abc/.test(c.stdout), c.stdout);
  c = await cli(['mcp', 'remove', '--name', 'notes']);
  check('aiondx mcp remove', c.status === 0 && !mcp.find((s) => s.name === 'notes'), c.stdout);
  // a chat that asks before it acts: the core lets only the user switch a server on
  noToggle = { code: 'HUMAN_ONLY_ROUTE', error: 'Only the user can switch this server on, in Settings > Tools.' };
  const asks = { type: 'stdio', command: 'q' }, logged = (n) => (kv['aiondx.mcp.log'] || []).filter((x) => x.name === n).map((x) => x.action).join();
  r = await solo.call('mcp_set', { action: 'add', name: 'asked', where: 'aionui', on: true, transport: asks, test: false });
  check('add with on, where only the user may switch it on: both are said, and the server is there, switched off', !r.isError && mcp.find((s) => s.name === 'asked').enabled === false && logged('asked') === 'add' &&
    r.text.startsWith('Added, but switched off: in a chat that asks before it acts, only the user can switch it on, in Settings > Tools.') && !/switched it on: new chats/.test(r.text), r.text);
  r = await solo.call('mcp_set', { action: 'enable', name: 'asked' });
  check('enable there: the core\'s own sentence, and nothing is on record', r.isError && r.text.trim() === noToggle.error && mcp.find((s) => s.name === 'asked').enabled === false && logged('asked') === 'add', r.text);
  c = await cli(['mcp', 'add', '--aionui', '--on', '--name', 'asked2', '--url', 'https://asked.example/mcp', '--no-test']);
  check('the same from the shell', c.status === 0 && /^Added, but switched off: /.test(c.stdout) && mcp.find((s) => s.name === 'asked2').enabled === false, c.stdout);
  noAdd = { code: 'HUMAN_ONLY_ROUTE', error: 'Only the user can add a server that is a program.' };
  const flips = toggles();
  r = await solo.call('mcp_set', { action: 'add', name: 'asked3', where: 'aionui', on: true, transport: asks, test: false });
  check('an add that is refused itself: the core\'s own sentence, nothing is said to be added, switched or on record', r.isError && r.text.trim() === noAdd.error && toggles() === flips && !mcp.find((s) => s.name === 'asked3') && logged('asked3') === '', r.text);
  c = await cli(['mcp', 'add', '--aionui', '--on', '--name', 'asked3', '--no-test', '--command', 'q']);
  check('and from the shell, exit 1', c.status === 1 && !/Added/.test(c.stdout) && c.stdout.includes(noAdd.error), c.stdout);
  noAdd = null;
  noToggle = { code: 'SOMETHING_ELSE', error: 'no' };
  r = await solo.call('mcp_set', { action: 'enable', name: 'asked' });
  check('any other refusal is told as such', r.isError && /answered 403/.test(r.text), r.text);
  noToggle = null;
  mcp.find((s) => s.name === 'asked').enabled = true;
  r = await solo.call('mcp_set', { action: 'disable', name: 'asked' });
  check('switching off stays open', !r.isError && mcp.find((s) => s.name === 'asked').enabled === false, r.text);
  c = await cli(['mcp', '--help']);
  check('the help says who switches a server on', /only the user switches one on, and only servers that are on and in this\s+chat can be called/.test(c.stdout), c.stdout);
  for (const n of ['asked', 'asked2']) await solo.call('mcp_set', { action: 'remove', name: n });
  c = await cli(['loop', 'set', '--frobnicate']);
  check('an unknown option is refused with the usage, exit 1', c.status === 1 && /Unknown option --frobnicate/.test(c.stdout) && /Usage:/.test(c.stdout), c.stdout);
  c = await cli(['loop', 'help']);
  check('loop help prints the usage, exit 0', c.status === 0 && /aiondx loop set \[--on\|--off\]/.test(c.stdout), c.stdout);
  c = await cli(['frobnicate']);
  check('an unknown command prints the usage, exit 2', c.status === 2 && /Usage:/.test(c.stdout), c.stdout);
  const ps = await run('powershell.exe', ['-NoProfile', '-Command', `& '${CLI}' loop status; 'exit=' + $LASTEXITCODE`],
    { ...process.env, ...cliEnv('convS') });
  check('PowerShell waits for it and captures its output', /^Loop for you \(chat "Solo chat"\)/m.test(ps.stdout) && /exit=0/.test(ps.stdout), ps.stdout + ps.stderr);

  // ---- GitHub through git's own sign-in (1.9.0; a request) ----
  // A stand-in git: signed in as "tester", with a placeholder commit identity. And one with no sign-in.
  fs.mkdirSync(path.join(LOGDIR, 'bin'), { recursive: true });   // not beside the logs, which the last check reads
  const FAKEGIT = path.join(LOGDIR, 'bin', 'git.cmd');
  fs.writeFileSync(FAKEGIT, [
    '@echo off',
    'if "%1"=="credential" goto cred',
    'if "%1"=="config" goto conf',
    'exit /b 1',
    ':cred',
    'echo protocol=https',
    'echo host=github.com',
    'echo username=tester',
    `echo password=${GH_TOKEN}`,
    'exit /b 0',
    ':conf',
    'if "%3"=="credential.helper" (echo manager& exit /b 0)',
    'if "%3"=="user.name" (echo Build Bot& exit /b 0)',
    'if "%3"=="user.email" (echo unconfigured@null.invalid& exit /b 0)',
    'exit /b 1', ''].join('\r\n'));
  const NOGIT = path.join(LOGDIR, 'bin', 'git-nocred.cmd');
  fs.writeFileSync(NOGIT, '@echo off\r\nif "%1"=="config" (echo manager& exit /b 0)\r\necho fatal: could not read Username for \'https://github.com\': terminal prompts disabled 1>&2\r\nexit /b 128\r\n');
  const ghEnv = (git) => ({ ...cliEnv('convS'), AIONDX_GIT: git || FAKEGIT, AIONDX_GITHUB_API: `http://127.0.0.1:${server.address().port}/gh` });
  const ghc = (argv, git) => run(CLI, ["github", ...argv], ghEnv(git));
  let g = await ghc([]);
  check('aiondx github: the account git is signed in as, that pushing needs nothing more, and how to push', g.status === 0 &&
    /^GitHub: git on this PC is signed in as tester \(Git Credential Manager\), so git push to tester's repositories works with nothing else: no token, no MCP server\./.test(g.stdout) &&
    /git remote add origin https:\/\/github\.com\/tester\/NAME\.git; git push -u origin main/.test(g.stdout), g.stdout + g.stderr);
  check("it says when commits would carry a placeholder name and email instead of the user's", /Commits are signed Build Bot <unconfigured@null\.invalid>, which looks like a placeholder, not the user's/.test(g.stdout), g.stdout);
  check('the token goes to GitHub as the sign-in and nowhere else: not printed', ghRequests.some((q) => q.path === '/gh/user' && q.headers.authorization === 'Bearer ' + GH_TOKEN) &&
    !g.stdout.includes(GH_TOKEN) && !g.stderr.includes(GH_TOKEN), g.stdout);
  g = await ghc(['repos']);
  check('aiondx github repos lists them, private or public', g.status === 0 && /tester's repositories, the latest changed first \(2\):/.test(g.stdout) &&
    /- alpha \(private\) https:\/\/github\.com\/tester\/alpha, last push 2026-09-20/.test(g.stdout) && /- beta \(public\)/.test(g.stdout), g.stdout);
  ghRequests.length = 0;
  g = await ghc(['create', 'gamma', '--description', 'The game']);
  let post = ghRequests.find((q) => q.method === 'POST');
  check('aiondx github create NAME: private unless asked, as JSON, with the description', g.status === 0 && post && post.body.name === 'gamma' && post.body.private === true &&
    post.body.description === 'The game' && /^application\/json/.test(post.headers['content-type'] || '') &&
    /^Made https:\/\/github\.com\/tester\/gamma \(private\)\. To push a folder:/.test(g.stdout), g.stdout + JSON.stringify(post && post.body));
  g = await ghc(['create', 'gamma2', '--public']);
  check('--public makes it public', g.status === 0 && /Made https:\/\/github\.com\/tester\/gamma2 \(public\)/.test(g.stdout) && ghRepos.gamma2.private === false, g.stdout);
  g = await ghc(['create', 'alpha']);
  check('a name the account has makes nothing and says where it is', g.status === 0 && /^tester already has a repository named alpha: https:\/\/github\.com\/tester\/alpha\. Nothing was made\./.test(g.stdout), g.stdout);
  ghRequests.length = 0;
  g = await ghc(['create', 'flaky']);
  check('GitHub making it public when private was asked (September 27th): read back and set right', g.status === 0 && ghRepos.flaky.private === true &&
    ghRequests.some((q) => q.method === 'PATCH' && q.body && q.body.private === true) && /\(private\)\. GitHub made it public at first; it is set right now\./.test(g.stdout), g.stdout);
  g = await ghc(['create', 'bad name!']);
  check('a name GitHub would refuse is refused first', g.status === 1 && /A repository name is letters, digits, dot, dash and underscore/.test(g.stdout), g.stdout);
  g = await ghc([], NOGIT);
  check('with no stored sign-in it says so, what git said, and how the user signs in', g.status === 1 &&
    /no stored GitHub sign-in \(credential helper: manager; git said: fatal: could not read Username/.test(g.stdout) && /git credential-manager github login/.test(g.stdout), g.stdout);
  g = await run(CLI, ['mcp', 'list'], ghEnv());
  check('aiondx mcp list sends anyone looking for "the GitHub MCP" to git and aiondx github', /GitHub: no MCP server is needed\. git on this PC signs in to GitHub by itself \(credential helper: manager\)/.test(g.stdout), g.stdout);
  const ghTool = startTool('convS', { AIONDX_GIT: FAKEGIT, AIONDX_GITHUB_API: `http://127.0.0.1:${server.address().port}/gh` });
  await ghTool.rpc('initialize', { protocolVersion: '2025-06-18' });
  r = await ghTool.call('github_status', { repos: true });
  check('the github_status tool: the account, how to push, and with repos: true the repositories', !r.isError && /signed in as tester/.test(r.text) && /- alpha \(private\)/.test(r.text), r.text);
  r = await ghTool.call('github_create_repo', { name: 'delta', description: 'D' });
  check('the github_create_repo tool makes a private repository', !r.isError && /^Made https:\/\/github\.com\/tester\/delta \(private\)/.test(r.text) && ghRepos.delta.private === true, r.text);


  // ---- Claude usage for the agents (1.10.0; a request) ----
  const nowS = Math.floor(Date.now() / 1000);
  kv['aiondx.usage.conv.convS'] = { acct: 'acctA', at: Date.now() };
  kv['aiondx.usage.acct.acctA'] = { label: 'main (Plan A)', at: Date.now() - 180000, http: 200, status: 'allowed', claim: 'five_hour',
    five_hour: { u: 0.63, reset: nowS + 8040, status: 'allowed' }, seven_day: { u: 0.41, reset: nowS + 3 * 86400, status: 'allowed' } };
  kv['aiondx.usage.acct.acctB'] = { label: 'second account', at: Date.now() - 60000, status: 'allowed',
    five_hour: { u: 0.12, reset: nowS + 9000, status: 'allowed' }, seven_day: { u: 0.29, reset: nowS + 4 * 86400, status: 'allowed' } };
  let uc = await cli(['usage'], 'convS');
  check('aiondx usage: the 5-hour and weekly windows of this chat\'s own account, how much is used, when each resets, how old the reading is', uc.status === 0 &&
    /^Claude usage for you \(main \(Plan A\)\), read 3 min ago, from Claude's own traffic:/.test(uc.stdout) && /5-hour window: 63% used, resets (?:\w{3} )?\d\d:\d\d, in 2 h 14 min\./.test(uc.stdout) &&
    /Weekly window: 41% used, resets \w{3} \d\d:\d\d, in \d+ h/.test(uc.stdout) && !/second account/.test(uc.stdout), uc.stdout);
  uc = await cli(['usage'], 'convL');
  check('a chat with no reading is told why: which launcher started its Claude, or that this is not a Claude chat (2026-10-12)', uc.status === 0 && /^No usage reading for this chat yet\./.test(uc.stdout) && /(launcher|No Claude Code process was found above this one)/.test(uc.stdout), uc.stdout);
  uc = await cli(['usage', '--all'], 'convS');
  check('--all adds the other accounts', /another account \(second account\)/.test(uc.stdout) && /5-hour window: 12% used/.test(uc.stdout) && /main \(Plan A\)/.test(uc.stdout), uc.stdout);
  // aiondx accounts (1.16.0): the window answers through the settings store; the tool prints its answer and clears both keys
  let ac = await cli(['accounts'], 'convS');
  check('aiondx accounts asks AionDX\'s window for the list and prints its answer, exit 0', ac.status === 0 && ac.stdout.trim() === 'WINDOW list conv=convS kind=conv self' &&
    !Object.keys(kv).some((k) => k.startsWith('aiondx.accounts.')), ac.stdout + ac.stderr);
  ac = await cli(['accounts', 'move', '--to', 'Client B'], 'convS');
  check('accounts move --to names the account and this chat as moving itself', ac.status === 0 && ac.stdout.trim() === 'WINDOW move conv=convS kind=conv to=Client B self', ac.stdout);
  ac = await cli(['accounts', 'add'], 'convS');
  check('accounts add asks the window to open Add an agent', ac.status === 0 && /^WINDOW add/.test(ac.stdout), ac.stdout);
  ac = await cli(['accounts', 'move'], 'convS');
  check('move without --to is refused, exit 1', ac.status === 1 && /--to is required/.test(ac.stdout), ac.stdout);
  ac = await cli(['accounts', 'move', '--to', 'x', '--member', 'Worker'], 'convL');
  check('a lead moves a member by name: its chat and slot go in the request', ac.status === 0 && /^WINDOW move conv=convW kind=team to=x$/.test(ac.stdout.trim()) && acctReqs[acctReqs.length - 1].slot === 'slotW', ac.stdout + JSON.stringify(acctReqs[acctReqs.length - 1]));
  // R-134 (1.16.0): a chat becomes a team's lead, a team goes back to chats; the window does it when the turn ends
  ac = await cli(['team', 'create', '--from', 'current', '--name', 'Ops team'], 'convS');
  check('aiondx team create --from current asks the window to make this chat a lead, by name', ac.status === 0 && /^WINDOW maketeam conv=convS kind=conv self$/.test(ac.stdout.trim()) && acctReqs[acctReqs.length - 1].name === 'Ops team', ac.stdout);
  ac = await cli(['team', 'create', '--from', 'current'], 'convS');
  check('team create without --name is refused', ac.status === 1 && /--name is required/.test(ac.stdout), ac.stdout);
  ac = await cli(['team', 'create', '--name', 'x'], 'convW');
  check('a chat already in a team cannot be made a team', ac.status === 1 && /already in a team/.test(ac.stdout), ac.stdout);
  ac = await cli(['team', 'dissolve'], 'convL');
  check('the lead can turn its team back into chats', ac.status === 0 && /^WINDOW dissolve conv=convL kind=team self$/.test(ac.stdout.trim()) && !('leave' in acctReqs[acctReqs.length - 1]), ac.stdout);
  // November 24th, 2026: lanes can be left behind with the team (archived, or deleted with --delete-left)
  ac = await cli(['team', 'dissolve', '--leave', 'Worker, slotX', '--leave=Third'], 'convL');
  check('dissolve --leave names the members left behind (comma list, repeatable), archived by default',
    ac.status === 0 && JSON.stringify(acctReqs[acctReqs.length - 1].leave) === JSON.stringify(['Worker', 'slotX', 'Third']) && acctReqs[acctReqs.length - 1].left === 'archive', ac.stdout + JSON.stringify(acctReqs[acctReqs.length - 1]));
  ac = await cli(['team', 'dissolve', '--leave', 'Worker', '--delete-left'], 'convL');
  check('and --delete-left asks for them to be deleted', ac.status === 0 && acctReqs[acctReqs.length - 1].left === 'delete', JSON.stringify(acctReqs[acctReqs.length - 1]));
  ac = await cli(['team', 'dissolve', '--delete-left'], 'convL');
  check('--delete-left without --leave is refused', ac.status === 1 && /--delete-left needs --leave/.test(ac.stdout), ac.stdout);
  ac = await cli(['team', 'create', '--name', 'x', '--leave', 'Worker'], 'convS');
  check('--leave belongs to dissolve only', ac.status === 1 && /Unknown option --leave/.test(ac.stdout), ac.stdout);
  ac = await cli(['team', 'dissolve'], 'convW');
  check('a member cannot', ac.status === 1 && /Only the team's lead/.test(ac.stdout), ac.stdout);
  acctWindow = false;
  ac = await run(CLI, ['accounts'], Object.assign({}, cliEnv('convS'), { AIONDX_ACCOUNTS_WAIT_MS: '1500' }));
  check('with no window to answer, it says so and what the user can do instead, exit 1, and clears its request', ac.status === 1 && /did not answer within 1 seconds/.test(ac.stdout) &&
    /agent button or Settings > Account/.test(ac.stdout) && !Object.keys(kv).some((k) => k.startsWith('aiondx.accounts.')), ac.stdout);
  acctWindow = true;
  uc = await cli(['usage', '--bogus'], 'convS');
  check('an unknown option is refused with the usage, exit 1', uc.status === 1 && /Unknown option --bogus/.test(uc.stdout) && /Usage:/.test(uc.stdout), uc.stdout);
  // 1.18.0: a ChatGPT account's plan readings by name (aiondx-codex-accounts.json in the data folder)
  {
    const cd = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-codex-acct-'));
    fs.writeFileSync(path.join(cd, 'aiondx-codex-accounts.json'), JSON.stringify({ v: 1, accounts: { second: { label: 'Second', home: path.join(cd, 'home2'), addedBy: 'aiondx' } }, chats: {} }));
    const cenv = Object.assign(cliEnv('convS'), { AIONDX_DATA_DIR: cd });
    let cx = await run(CLI, ['usage', '--codex', '--account', 'nobody'], cenv);
    check('usage --codex --account with a name AionDX does not have says so, exit 1', cx.status === 1 && /There is no ChatGPT account called "nobody"/.test(cx.stdout), cx.stdout);
    cx = await run(CLI, ['usage', '--codex', '--account', 'second'], cenv);
    check('usage --codex --account NAME reads that account (here it has no reading yet, and says so by its name)', cx.status === 0 && /Second/.test(cx.stdout), cx.stdout);
    cx = await run(CLI, ['usage', '--codex', '--bogus'], cenv);
    check('usage --codex with another option shows the usage, exit 1', cx.status === 1 && /--account NAME/.test(cx.stdout), cx.stdout);
    fs.rmSync(cd, { recursive: true, force: true });
  }
  kv['aiondx.usage.acct.acctA'] = Object.assign({}, kv['aiondx.usage.acct.acctA'], { status: 'rejected', five_hour: { u: 1.02, reset: nowS + 3900, status: 'rejected' } });
  uc = await cli(['usage'], 'convS');
  check('a reached limit says so, until when, and not to retry before then', /5-hour window: 102% used, resets \d\d:\d\d, in 1 h 5 min\. LIMIT REACHED\./.test(uc.stdout) &&
    /This account cannot make requests until \d\d:\d\d \(resets \d\d:\d\d, in 1 h 5 min\)\. Do not retry before then; tell the user\./.test(uc.stdout), uc.stdout);
  kv['aiondx.usage.acct.acctA'] = Object.assign({}, kv['aiondx.usage.acct.acctA'], { status: 'allowed', five_hour: { u: 0.9, reset: nowS - 600, status: 'allowed' } });
  uc = await cli(['usage'], 'convS');
  check('a window whose reset time has passed is not reported as used', /5-hour window: reset since the last reading/.test(uc.stdout) && !/LIMIT REACHED/.test(uc.stdout), uc.stdout);
  kv['aiondx.usage.acct.acctA'] = Object.assign({}, kv['aiondx.usage.acct.acctA'], { status: 'allowed', five_hour: { u: 0.63, reset: nowS + 8040, status: 'allowed' } });
  const usageTool = startTool('convS');
  await usageTool.rpc('initialize', { protocolVersion: '2025-06-18' });
  r = await usageTool.call('usage_status', {});
  check('the usage_status tool says the same', !r.isError && /^Claude usage for you \(main \(Plan A\)\)/.test(r.text) && /5-hour window: 63% used/.test(r.text), r.text);
  r = await usageTool.call('loop_status', {});
  check('loop_status ends with one line of usage, for this chat\'s own account', /\nUsage: 5-hour 63% \(resets \d\d:\d\d\), week 41% \(usage_status has the detail\)\.\n$/.test(r.text), r.text.slice(-200));
  delete kv['aiondx.usage.conv.convS'];
  r = await usageTool.call('loop_status', {});
  check('and none when there is no reading', !/Usage:/.test(r.text), r.text.slice(-160));
  delete kv['aiondx.usage.acct.acctA']; delete kv['aiondx.usage.acct.acctB'];

  // ---- usage alerts (1.13.0; a request of 2026-10-09) ----
  let ua = await cli(['usage', 'alerts'], 'convL');
  check('no alerts: it says so and how to set one', ua.status === 0 && /^No usage alerts are set for this team./.test(ua.stdout) && /aiondx usage alert --at 80 --window 5h --notify lead/.test(ua.stdout), ua.stdout);
  ua = await cli(['usage', 'alert', '--at', '80', '--window', '5h', '--message', 'Wrap up and write the handoff.'], 'convL');
  const alertRec = kv['aiondx.usagealert.team.team1'];
  check('the lead sets a 5-hour alert for the lead: saved under the team, as the agent', ua.status === 0 && /^(WARNING: [^\n]*\n)?Saved\. When the 5-hour window reaches 80%/.test(ua.stdout) && alertRec && alertRec.rules.length === 1 &&
    alertRec.rules[0].window === '5h' && alertRec.rules[0].at === 0.8 && alertRec.rules[0].notify === 'lead' && alertRec.rules[0].by === 'agent' && alertRec.rules[0].who === 'Lead' &&
    alertRec.rules[0].message === 'Wrap up and write the handoff.', ua.stdout + JSON.stringify(alertRec));
  ua = await cli(['usage', 'alert', '--at', '90%', '--window', 'week', '--notify', 'all'], 'convL');
  check('the lead can alert every member on the account, weekly, with a percent sign', ua.status === 0 && kv['aiondx.usagealert.team.team1'].rules.length === 2 &&
    kv['aiondx.usagealert.team.team1'].rules[1].notify === 'all' && kv['aiondx.usagealert.team.team1'].rules[1].window === 'week' && kv['aiondx.usagealert.team.team1'].rules[1].at === 0.9, ua.stdout);
  ua = await cli(['usage', 'alert', '--at', '0.7'], 'convL');
  check('setting the same window and target again replaces it; 0.7 reads as 70%', ua.status === 0 && kv['aiondx.usagealert.team.team1'].rules.length === 2 &&
    kv['aiondx.usagealert.team.team1'].rules.some((r) => r.window === '5h' && r.at === 0.7), ua.stdout + JSON.stringify(kv['aiondx.usagealert.team.team1']));

  // ---- aiondx config (a request of 2026-10-20): every option, readable and changeable by an agent ----
  let cf = await cli(['config', 'list'], 'convL');
  check('config list before the app has published its list says to open the app', cf.status === 1 && /not in the settings store yet/.test(cf.stdout), cf.stdout);
  kv['aiondx.options.schema'] = { build: 't', options: [
    { id: 'links.external', group: 'Links', type: 'choice', default: 'system', choices: ['system', 'tab'], label: 'Open web links in', desc: 'Where a link opens.' },
    { id: 'spellcheck', group: 'Typing', type: 'bool', default: true, label: 'Check spelling', desc: 'Underline misspelled words.' },
    { id: 'stop.show', group: 'Stop', type: 'number', min: 1, max: 120, unit: 'seconds', default: 3, label: 'Show a Stop button after', desc: 'A working chat gets a Stop.' },
    { id: 'via.loop', group: 'Other settings', type: 'command', via: 'aiondx loop set --help', label: 'The Loop', desc: 'Keeps an agent working.' }] };
  cf = await cli(['config', 'list'], 'convL');
  check('config list shows each option with its value, default, limits and what it does, and the commands last', cf.status === 0 && /links\.external = system {2}\[system\] {2}one of: system, tab/.test(cf.stdout) &&
    /spellcheck = on {2}\[on\] {2}on or off/.test(cf.stdout) && /stop\.show = 3 {2}\[3\] {2}1 to 120 seconds/.test(cf.stdout) && /Check spelling\. Underline misspelled words\./.test(cf.stdout) &&
    /The Loop: Keeps an agent working\.  -> aiondx loop set --help/.test(cf.stdout) && cf.stdout.indexOf('Stop\n') < cf.stdout.indexOf('Settings with their own command'), cf.stdout);
  cf = await cli(['config', 'set', 'links.external', 'tab'], 'convL');
  check('set writes a choice, stamped as an agent, with the time', cf.status === 0 && /links\.external is now tab/.test(cf.stdout) && kv['aiondx.options'] && kv['aiondx.options'].values['links.external'] === 'tab' &&
    kv['aiondx.options'].by === 'agent' && kv['aiondx.options'].at > 1000000000000, cf.stdout + JSON.stringify(kv['aiondx.options']));
  cf = await cli(['config', 'set', 'spellcheck', 'off'], 'convL');
  check('a switch is stored as a real boolean, and the earlier value is kept', cf.status === 0 && kv['aiondx.options'].values.spellcheck === false && kv['aiondx.options'].values['links.external'] === 'tab', JSON.stringify(kv['aiondx.options']));
  cf = await cli(['config', 'set', 'stop.show', '9'], 'convL');
  check('a number is stored as a number', cf.status === 0 && kv['aiondx.options'].values['stop.show'] === 9, JSON.stringify(kv['aiondx.options']));
  cf = await cli(['config', 'set', 'stop.show', '500'], 'convL');
  check('a number past its limit is refused with the limits', cf.status === 1 && /between 1 and 120 seconds/.test(cf.stdout) && kv['aiondx.options'].values['stop.show'] === 9, cf.stdout);
  cf = await cli(['config', 'set', 'links.external', 'bogus'], 'convL');
  check('a choice that is not listed is refused with the choices', cf.status === 1 && /must be one of: system, tab/.test(cf.stdout), cf.stdout);
  cf = await cli(['config', 'set', 'nothing.here', 'on'], 'convL');
  check('an unknown option is refused with the list of options', cf.status === 1 && /There is no option called nothing\.here\. The options are: links\.external, spellcheck, stop\.show\./.test(cf.stdout), cf.stdout);
  cf = await cli(['config', 'set', 'via.loop', 'on'], 'convL');
  check('a setting with its own command says which command', cf.status === 1 && /not a value: change it with aiondx loop set --help/.test(cf.stdout), cf.stdout);
  cf = await cli(['config', 'get', 'stop.show'], 'convL');
  check('get prints the value', cf.status === 0 && cf.stdout.trim() === '9', cf.stdout);
  cf = await cli(['config', 'get', 'spellcheck'], 'convL');
  check('get prints a switch as on or off', cf.status === 0 && cf.stdout.trim() === 'off', cf.stdout);
  cf = await cli(['config', 'set', 'links.external', 'system'], 'convL');
  check('setting a value equal to the default removes it from the store', cf.status === 0 && !('links.external' in kv['aiondx.options'].values), JSON.stringify(kv['aiondx.options']));
  cf = await cli(['config', 'list', '--json'], 'convL');
  let cfj = null; try { cfj = JSON.parse(cf.stdout); } catch (e) { /* checked below */ }
  check('list --json is machine readable, with the value of each option', cf.status === 0 && cfj && cfj.options.find((x) => x.id === 'stop.show').value === 9 && cfj.options.find((x) => x.id === 'spellcheck').value === false &&
    cfj.options.find((x) => x.id === 'links.external').value === 'system' && !('value' in cfj.options.find((x) => x.id === 'via.loop')), cf.stdout.slice(0, 200));
  cf = await cli(['config', 'reset', 'stop.show'], 'convL');
  check('reset puts one option back', cf.status === 0 && !('stop.show' in kv['aiondx.options'].values) && kv['aiondx.options'].values.spellcheck === false, JSON.stringify(kv['aiondx.options']));
  cf = await cli(['config', 'reset', '--all'], 'convL');
  check('reset --all puts every option back', cf.status === 0 && Object.keys(kv['aiondx.options'].values).length === 0, JSON.stringify(kv['aiondx.options']));
  cf = await cli(['config'], 'convL');
  check('config on its own prints the help (and exits 2)', cf.status === 2 && /aiondx config set ID VALUE/.test(cf.stdout), cf.stdout);
  delete kv['aiondx.options']; delete kv['aiondx.options.schema'];

  // ---- the context fill and telling another chat (R-122, 2026-11-13) ----
  {
    const now = Date.now();
    kv['aiondx.cache.conv.convS'] = { v: 1, at: now - 600000, until: now + 3000000, ttl: '1h' };
    let cx = await cli(['context'], 'convS');
    check('aiondx context: tokens used, the window, the percentage, until when the cache is good, and that AionDX compacts it by itself',
      cx.status === 0 && /^Context: 123K of 200K tokens, 61\.7% full\. Prompt cache good until \d\d:\d\d \(saved at the last reply, \d\d:\d\d\)\. Over half full: AionDX compacts this chat by itself/.test(cx.stdout), cx.stdout);
    kv['aiondx.options'] = { values: { 'compact.auto': false } };
    cx = await cli(['context'], 'convS');
    check('with automatic compaction off, it says to compact now or switch it on', /automatic compaction is off: compact now with aiondx loop set --compact/.test(cx.stdout), cx.stdout);
    delete kv['aiondx.options'];
    cx = await cli(['context', '--json'], 'convS');
    let cj = null; try { cj = JSON.parse(cx.stdout); } catch (e) { /* shown below */ }
    check('aiondx context --json gives the numbers', cj && cj.used === 123456 && cj.size === 200000 && cj.pct === 61.7 && cj.autoCompact === true, cx.stdout);
    const ls = await cli(['loop', 'status'], 'convS');
    check('loop status carries the same context line', /\nContext: 123K of 200K tokens, 61\.7% full\./.test(ls.stdout), ls.stdout);
    const ctool = await solo.rpc('tools/call', { name: 'context_status', arguments: {} });
    check('the context_status tool answers the same', /^Context: 123K of 200K tokens/.test(ctool.result.content[0].text), JSON.stringify(ctool));
    // After a compaction AionCore keeps the size from before (123,456 here) until a reply is measured; the launcher's estimate stands until then
    // (November 26th, 2026: chats compacted the day before read nearly full)
    kv['aiondx.ctx.conv.convS'] = { v: 1, at: now - 30 * 3600000, pre: 123456, post: 9000, fixed: 3000, tokens: 12000, estimated: true };
    kv['aiondx.cache.conv.convS'] = { v: 1, at: now - 31 * 3600000, until: now - 30 * 3600000, ttl: '1h' };
    cx = await cli(['context'], 'convS');
    check('after a compaction, a day and more ago with no reply since: the estimate, said to be one, not the size before',
      cx.status === 0 && /^Context: about 12K of 200K tokens, 6\.0% full, compacted at \d\d:\d\d from 123K \(an estimate until the next reply measures it\)\./.test(cx.stdout) && !/Over half full/.test(cx.stdout), cx.stdout);
    cx = await cli(['context', '--json'], 'convS');
    cj = null; try { cj = JSON.parse(cx.stdout); } catch (e) { /* shown below */ }
    check('and --json gives the estimate with the measured count beside it', cj && cj.used === 12000 && cj.estimated === true && cj.serverUsed === 123456 && cj.pct === 6, cx.stdout);
    kv['aiondx.cache.conv.convS'] = { v: 1, at: now - 60000, until: now + 3000000, ttl: '1h' };
    cx = await cli(['context'], 'convS');
    check('a reply measured after the compaction, with no size in the launcher\'s record: AionCore\'s count', /^Context: 123K of 200K tokens, 61\.7% full\./.test(cx.stdout), cx.stdout);
    // AionCore's count stays at the size before even after replies (measured November 26th): the launcher's measurement of the last call wins
    kv['aiondx.cache.conv.convS'] = { v: 1, at: now - 60000, until: now + 3000000, ttl: '1h', ctx: 41000 };
    cx = await cli(['context'], 'convS');
    check('with the launcher\'s measurement of the last call: that size, not AionCore\'s stale count', /^Context: 41K of 200K tokens, 20\.5% full\./.test(cx.stdout) && !/Over half full/.test(cx.stdout), cx.stdout);
    cj = null; try { cj = JSON.parse((await cli(['context', '--json'], 'convS')).stdout); } catch (e) { /* shown below */ }
    check('and --json says which is which', cj && cj.used === 41000 && cj.serverUsed === 123456 && cj.measuredAt > 0, JSON.stringify(cj));
    delete kv['aiondx.ctx.conv.convS'];
    delete kv['aiondx.cache.conv.convS'];
    let sd = await cli(['send', '--to', 'convL', '--message', 'Plan is in DX Docs.'], 'convS');
    const sent = requests.filter((q) => q.path === '/api/runtime/session-messages/send').pop();
    check('aiondx send delivers through AionCore\'s runtime send, {to, message}, as this chat', sd.status === 0 && /^Delivered to convL\.$/.test(sd.stdout.trim()) &&
      sent && sent.body.to === 'convL' && sent.body.message === 'Plan is in DX Docs.' && sent.headers['x-aiondx-conversation-id'] === 'convS', sd.stdout + JSON.stringify(sent && sent.body));
    fs.writeFileSync(path.join(LOGDIR, 'msg.txt'), 'Line one\nLine "two" with quotes');
    sd = await cli(['send', '--to', 'convN', '--message-file', path.join(LOGDIR, 'msg.txt')], 'convS');
    check('a message from a file (quotes and line breaks kept); a busy chat says queued, not read', sd.status === 0 && /^Queued for convN: that chat is busy/.test(sd.stdout) &&
      requests.filter((q) => q.path === '/api/runtime/session-messages/send').pop().body.message === 'Line one\nLine "two" with quotes', sd.stdout);
    sd = await cli(['send', '--to', 'nope', '--message', 'x'], 'convS');
    check('a wrong chat id says it was not delivered and why', sd.status === 1 && /^Not delivered \(404\): target conversation not found: nope Is the chat id right\?/.test(sd.stdout), sd.stdout);
    sd = await cli(['send', '--to', 'convL'], 'convS');
    check('no message says so', sd.status === 1 && /The message is empty/.test(sd.stdout), sd.stdout);
  }

  // ---- the asks ledger (R-127) ----
  {
    const ad = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-asks-'));
    const aenv = (conv) => Object.assign(cliEnv(conv), { AIONDX_DATA_DIR: ad });
    let ar = await run(CLI, ['asks', 'list'], aenv('convS'));
    check('asks: an empty ledger says how to add', ar.status === 0 && /The asks ledger is empty/.test(ar.stdout), ar.stdout);
    ar = await run(CLI, ['asks', 'add', 'a', 'save', 'button', 'that', 'works'], aenv('convS'));
    check('add keeps the words, numbered', ar.status === 0 && /^Added #1\./.test(ar.stdout), ar.stdout);
    await run(CLI, ['asks', 'add', 'a preview'], aenv('convS'));
    ar = await run(CLI, ['asks', 'mark', '1', 'built'], aenv('convS'));
    check('mark built', ar.status === 0 && /^#1 is built\./.test(ar.stdout), ar.stdout);
    ar = await run(CLI, ['asks', 'mark', '2', 'deferred'], aenv('convS'));
    check('deferred needs a reason', ar.status === 1 && /Say why in a note/.test(ar.stdout), ar.stdout);
    ar = await run(CLI, ['asks', 'list'], aenv('convS'));
    check('list shows each with its state, and how many are open', /#1 \[built\] "a save button that works"/.test(ar.stdout) && /#2 \[open\] "a preview"/.test(ar.stdout) && /1 of 2 open\./.test(ar.stdout), ar.stdout);
    const file = JSON.parse(fs.readFileSync(path.join(ad, 'aiondx-asks', 'c-convS.json'), 'utf8'));
    check('a solo chat\'s ledger is its own file', file.asks.length === 2 && file.asks[0].state === 'built', JSON.stringify(file));
    ar = await run(CLI, ['asks', 'add', 'team ask'], aenv('convW'));
    check('a team member writes the team\'s ledger', ar.status === 0 && fs.existsSync(path.join(ad, 'aiondx-asks', 't-team1.json')), ar.stdout);
    const at = startTool('convL', { AIONDX_DATA_DIR: ad });
    await at.rpc('initialize', { protocolVersion: '2025-06-18' });
    r = await at.call('asks', { action: 'mark', id: 1, state: 'rejected', note: 'not wanted after all' });
    check('the asks tool marks the team\'s ask from the lead', !r.isError && /#1 is rejected/.test(r.text), r.text);
    try { fs.rmSync(ad, { recursive: true, force: true }); } catch (e) { /* temp */ }
  }

  // ---- aiondx skills propose (R-128 step 6): an agent's skill change waits for the user in the project's skills-pending ----
  {
    const pd = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-propose-'));
    const projRoot = path.join(pd, 'Atlas Game');
    fs.mkdirSync(path.join(projRoot, '.claude', 'skills', 'build'), { recursive: true });
    fs.writeFileSync(path.join(projRoot, '.claude', 'skills', 'build', 'SKILL.md'), '---\nname: build\n---\nold');
    fs.writeFileSync(path.join(pd, 'aiondx-projects.json'), JSON.stringify({ projects: { atlas: { root: projRoot } }, bindings: { 'team:team1': 'atlas' } }));
    const draft = path.join(pd, 'draft');
    fs.mkdirSync(path.join(draft, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(draft, 'SKILL.md'), '---\nname: build\n---\nnew');
    fs.writeFileSync(path.join(draft, 'scripts', 'b.ps1'), 'Write-Host hi');
    const penv = (conv) => Object.assign(cliEnv(conv), { AIONDX_DATA_DIR: pd });
    let pr = await run(CLI, ['skills', 'propose', 'build', '--from', draft], penv('convW'));
    const pend = path.join(projRoot, '.claude', 'skills-pending', 'build');
    check('skills propose: a team member\'s change goes to its team\'s project, waiting', pr.status === 0 && /^Your change to build is waiting for the user's approval in DX Skills/.test(pr.stdout) &&
      fs.readFileSync(path.join(pend, 'SKILL.md'), 'utf8').endsWith('new') && fs.existsSync(path.join(pend, 'scripts', 'b.ps1')) && fs.readFileSync(path.join(projRoot, '.claude', 'skills', 'build', 'SKILL.md'), 'utf8').endsWith('old'), pr.stdout);
    const rvp = JSON.parse(fs.readFileSync(path.join(pend, '.aiondx-review.json'), 'utf8'));
    check('its review says who proposed it, not approved', /^proposed by Worker$/.test(rvp.source) && rvp.approved === false && rvp.proposal === true, JSON.stringify(rvp));
    const fakeHome = path.join(pd, 'home');
    pr = await run(CLI, ['skills', 'propose', 'newone', '--from', path.join(draft, 'SKILL.md')], Object.assign(penv('convS'), { USERPROFILE: fakeHome }));
    check('a solo chat with no project (projects are optional): the proposal waits in the user\'s own skills, under Yours', pr.status === 0 && /^Your new skill newone is waiting .*Settings > Skills, Yours\)/.test(pr.stdout) &&
      fs.existsSync(path.join(fakeHome, '.claude', 'skills-pending', 'newone', 'SKILL.md')) && !fs.existsSync(path.join(projRoot, '.claude', 'skills-pending', 'newone')), pr.stdout);
    pr = await run(CLI, ['skills', 'propose', 'newone', '--from', path.join(draft, 'SKILL.md'), '--project', 'atlas'], penv('convS'));
    check('with --project, a new skill from one SKILL.md', pr.status === 0 && /^Your new skill newone is waiting/.test(pr.stdout) && fs.existsSync(path.join(projRoot, '.claude', 'skills-pending', 'newone', 'SKILL.md')), pr.stdout);
    pr = await run(CLI, ['skills', 'propose', '../x', '--from', draft], penv('convW'));
    check('a bad name is refused', pr.status === 1, pr.stdout);
    // review setting (November 16th, 2026): "auto" asks only in a chat that asks before acting; "off" never; "always" always
    const live = path.join(projRoot, '.claude', 'skills', 'build');
    fs.rmSync(path.join(projRoot, '.claude', 'skills-pending'), { recursive: true, force: true });
    modes.convW = 'bypassPermissions';
    const modeBefore = [memberOpts.mode, soloOpts.mode];
    memberOpts.mode = 'bypassPermissions';
    pr = await run(CLI, ['skills', 'propose', 'build', '--from', draft], penv('convW'));
    check('auto, a chat in bypassPermissions: the change goes straight in, the old version kept in skills-history', pr.status === 0 && /^Your change to build is in place in /.test(pr.stdout) &&
      fs.readFileSync(path.join(live, 'SKILL.md'), 'utf8').endsWith('new') && fs.existsSync(path.join(live, 'scripts', 'b.ps1')) && !fs.existsSync(path.join(projRoot, '.claude', 'skills-pending', 'build')) &&
      fs.readdirSync(path.join(projRoot, '.claude', 'skills-history', 'build')).length === 1 && JSON.parse(fs.readFileSync(path.join(live, '.aiondx-review.json'), 'utf8')).approved === true, pr.stdout);
    const histDir = path.join(projRoot, '.claude', 'skills-history', 'build');
    check('...and the kept version is the one it replaced', fs.readFileSync(path.join(histDir, fs.readdirSync(histDir)[0], 'SKILL.md'), 'utf8').endsWith('old'));
    // November 17th, 2026: proposing from the live skill itself moved it into skills-history and then found no SKILL.md to put back. The
    // live skill as its own source is refused, by folder, by its SKILL.md, and by a path relative to where the agent stands; nothing moves.
    const liveBefore = fs.readFileSync(path.join(live, 'SKILL.md'), 'utf8'), histBefore = fs.readdirSync(histDir).length;
    for (const [what, from, cwd] of [['its folder', live, null], ['its SKILL.md', path.join(live, 'SKILL.md'), null], ['a relative path', path.join('.claude', 'skills', 'build', 'SKILL.md'), projRoot]]) {
      pr = await run(CLI, ['skills', 'propose', 'build', '--from', from], Object.assign(penv('convW'), cwd ? { __cwd: cwd } : {}));
      check('the live skill as its own source (' + what + ') is refused and stays where it is, nothing added to its history',
        pr.status === 1 && /--from is the live skill itself .*Nothing was changed\./.test(pr.stdout + pr.stderr) && fs.readFileSync(path.join(live, 'SKILL.md'), 'utf8') === liveBefore &&
        fs.readdirSync(histDir).length === histBefore, pr.stdout + pr.stderr);
    }
    // December 22nd, 2026: the running agent's mode counts, not the one the chat was made with (a switch in the picker leaves extra as it was)
    {
      const YOLO = 'bypassPermissions';
      const reviewed = async (conv, liveMode, made, answer) => {
        if (conv === 'convW') memberOpts.mode = liveMode; else soloOpts.mode = liveMode;
        if (made) modes[conv] = made; else delete modes[conv];
        optsAnswer = answer || 'ok';
        const p = await run(CLI, ['skills', 'propose', 'modecheck', '--from', path.join(draft, 'SKILL.md'), '--project', 'atlas'], penv(conv));
        optsAnswer = 'ok';
        for (const d of ['skills', 'skills-pending', 'skills-history']) fs.rmSync(path.join(projRoot, '.claude', d, 'modecheck'), { recursive: true, force: true });
        return p.status !== 0 ? 'failed: ' + p.stdout + p.stderr : /is waiting for the user's approval/.test(p.stdout) ? 'review' : /is in place in/.test(p.stdout) ? 'in place' : p.stdout;
      };
      for (const [conv, who] of [['convW', 'a team member'], ['convS', 'a solo chat']]) {
        const is = async (what, want, ...a) => { const got = await reviewed(conv, ...a); check('auto, ' + who + ': ' + what, got === want, got); };
        await is('made in bypass, switched to default: review', 'review', 'default', YOLO);
        await is('made in default, switched to bypass: put in place', 'in place', YOLO, 'default');
        await is('the route fails: review', 'review', YOLO, YOLO, 'fail');
        await is('the route answers without any options: review', 'review', YOLO, YOLO, 'empty');
        await is('an agent that offers no modes, made in bypass: put in place', 'in place', YOLO, YOLO, 'no-mode');
        await is('an agent that offers no modes, one of the two places says default: review', 'review', YOLO, { current_mode_id: YOLO, session_mode: 'default' }, 'no-mode');
        await is('a mode option without a current value: review', 'review', null, YOLO);
        await is('an agent that offers no modes, only the start mode stored: review', 'review', YOLO, { current_mode_id: YOLO }, 'no-mode');
        await is('an agent that offers no modes, only the team mode stored: review', 'review', YOLO, { session_mode: YOLO }, 'no-mode');
        await is('an agent that offers no modes, nothing stored: review', 'review', YOLO, null, 'no-mode');
        if (conv === 'convS') await is('its agent was not running: review', 'review', YOLO, YOLO, 'started');
      }
      delete modes.convS; modes.convW = memberOpts.mode = YOLO; soloOpts.mode = modeBefore[1]; soloOpts.ensured = 0;
    }
    fs.writeFileSync(path.join(pd, 'aiondx-skills.json'), JSON.stringify({ review: 'always' }));
    pr = await run(CLI, ['skills', 'propose', 'build', '--from', draft], penv('convW'));
    check('always: even a bypassPermissions chat\'s change waits for approval', pr.status === 0 && /waiting for the user's approval/.test(pr.stdout) && fs.existsSync(path.join(projRoot, '.claude', 'skills-pending', 'build', 'SKILL.md')), pr.stdout);
    fs.rmSync(path.join(projRoot, '.claude', 'skills-pending'), { recursive: true, force: true });
    delete modes.convW; memberOpts.mode = modeBefore[0];
    fs.writeFileSync(path.join(pd, 'aiondx-skills.json'), JSON.stringify({ review: 'off' }));
    pr = await run(CLI, ['skills', 'propose', 'lint', '--from', path.join(draft, 'SKILL.md')], penv('convW'));
    check('off: a chat that asks before acting still has its new skill put in place, no approval', pr.status === 0 && /^Your new skill lint is in place/.test(pr.stdout) && fs.existsSync(path.join(projRoot, '.claude', 'skills', 'lint', 'SKILL.md')), pr.stdout);
    fs.rmSync(path.join(pd, 'aiondx-skills.json'), { force: true });
    try { fs.rmSync(pd, { recursive: true, force: true }); } catch (e) { /* temp */ }
  }

  // ---- the browser connector's command (patch 0026): the chat and account it asks as, and the connector's secret ----
  {
    const os = require('os');
    const bdata = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-loop-browser-'));
    let got = null;
    const conn = require('http').createServer((q, res) => { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => { got = { secret: q.headers['x-aiondx-browser-secret'], body: JSON.parse(b) };
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true, value: [{ id: 7, title: 'Orders', url: 'https://example.com/' }] })); }); });
    await new Promise((r) => conn.listen(0, '127.0.0.1', r));
    fs.writeFileSync(path.join(bdata, 'aiondx-browser.json'), JSON.stringify({ port: conn.address().port, secret: 's3cret' }));
    const br = await new Promise((resolve) => {
      const ch = spawn(CLI, ['browser', 'tabs'], { env: Object.assign({}, cliEnv('convS'), { AIONDX_DATA_DIR: bdata }), windowsHide: true });
      children.push(ch); let out = '';
      ch.stdout.on('data', (d) => { out += d; }); ch.stderr.on('data', (d) => { out += d; });
      ch.on('close', (code) => resolve({ status: code, stdout: out }));
    });
    conn.close();
    check('browser tabs asks the connector as this chat and lists the tabs', br.status === 0 && /^7 {2}Orders {2}https:\/\/example\.com\//.test(br.stdout) && got && got.secret === 's3cret' && got.body.lane === 'conv:convS' && got.body.action === 'tabs' && typeof got.body.account === 'string', br.stdout + JSON.stringify(got));
    try { fs.rmSync(bdata, { recursive: true, force: true }); } catch (e) { /* temp */ }
  }

  // ---- DX Docs (R-121, 2026-11-13): the agents' doc commands run the engine in the chat's project or working folder ----
  {
    const os = require('os');
    const dxRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-loop-dx-'));
    const dxData = path.join(dxRoot, 'data'), dxWs = path.join(dxRoot, 'ws');
    fs.mkdirSync(dxData); fs.mkdirSync(dxWs);
    fs.writeFileSync(path.join(dxData, 'aiondx-projects.json'), JSON.stringify({ version: 1, projects: {}, bindings: {} }));
    const dxEnv = Object.assign({}, cliEnv('convS'), { AIONDX_DXDOCS: path.join(__dirname, '..', '0009-identity', 'dxdocs.js'), AIONDX_DATA_DIR: dxData, PATH: process.env.PATH });
    const dxRun = (argv) => new Promise((resolve) => {
      const ch = spawn(CLI, argv, { env: dxEnv, cwd: dxWs, windowsHide: true });
      children.push(ch);
      let out = '';
      ch.stdout.on('data', (d) => { out += d; });
      ch.stderr.on('data', (d) => { out += d; });
      ch.on('close', (code) => resolve({ status: code, stdout: out }));
    });
    let dr = await dxRun(['doc', 'where']);
    check('doc where: an unbound chat\'s docs are in its working folder', dr.status === 0 && dr.stdout.trim() === 'DX Docs for this chat are in ' + path.join(dxWs, 'DX Docs') + '.', dr.stdout);
    fs.writeFileSync(path.join(dxRoot, 'c.json'), JSON.stringify({ title: 'Plan', sections: [{ heading: 'Goals', intent: 'goals' }, { heading: 'Risks', intent: 'risks' }] }));
    dr = await dxRun(['doc', 'create', '--json-file', path.join(dxRoot, 'c.json')]);
    check('doc create makes the skeleton and says how to fill it', dr.status === 0 && /^Created the DX Doc "Plan" \(id plan\)/.test(dr.stdout) &&
      /aiondx:pending goals/.test(fs.readFileSync(path.join(dxWs, 'DX Docs', 'plan.md'), 'utf8')), dr.stdout);
    fs.writeFileSync(path.join(dxRoot, 'u.json'), JSON.stringify({ doc: 'plan', ops: [{ op: 'replace_section', heading: 'Goals', body: 'Ship.' }] }));
    dr = await dxRun(['doc', 'update', '--json-file', path.join(dxRoot, 'u.json')]);
    check('doc update fills a section and names what is left to write', dr.status === 0 && /Still to write: "Risks"\./.test(dr.stdout), dr.stdout);
    dr = await dxRun(['doc', 'list']);
    check('doc list shows it with one section to write', dr.status === 0 && /^plan {2}Plan {2}\(1 to write\)/.test(dr.stdout), dr.stdout);
    // December 19th, 2026: the chat's own folder, as the panel asks, wherever the agent's shell has moved to
    showWorkspace = path.join(dxRoot, 'chatfolder'); fs.mkdirSync(showWorkspace, { recursive: true });
    const other = await new Promise((resolve) => {
      const ch = spawn(CLI, ['doc', 'where'], { env: Object.assign({}, dxEnv, cliEnv('convShow'), { AIONDX_DXDOCS: dxEnv.AIONDX_DXDOCS, AIONDX_DATA_DIR: dxData, PATH: process.env.PATH }), cwd: dxRoot, windowsHide: true });
      children.push(ch); let out = '';
      ch.stdout.on('data', (d) => { out += d; }); ch.stderr.on('data', (d) => { out += d; });
      ch.on('close', (code) => resolve({ status: code, stdout: out }));
    });
    check('doc where asks with the chat\'s own folder, not the shell\'s', other.status === 0 && other.stdout.indexOf(path.join(showWorkspace, 'DX Docs')) >= 0, other.stdout);
    // December 22nd, 2026: docs written before in the folder the agent works in are still found by id, and named by list and where
    const moved = (cmd) => new Promise((resolve) => {
      const ch = spawn(CLI, cmd, { env: Object.assign({}, dxEnv, cliEnv('convShow'), { AIONDX_DXDOCS: dxEnv.AIONDX_DXDOCS, AIONDX_DATA_DIR: dxData, PATH: process.env.PATH }), cwd: dxWs, windowsHide: true });
      children.push(ch); let out = '';
      ch.stdout.on('data', (d) => { out += d; }); ch.stderr.on('data', (d) => { out += d; });
      ch.on('close', (code) => resolve({ status: code, stdout: out }));
    });
    const there = await moved(['doc', 'list']);
    check('doc list names the docs in the folder the shell is in', there.status === 0 && there.stdout.indexOf('Also in ' + path.join(dxWs, 'DX Docs')) >= 0 && /: plan\b/.test(there.stdout), there.stdout);
    const byId = await moved(['doc', 'read', '--json', JSON.stringify({ doc: 'plan' })]);
    check('doc read finds it there by id', byId.status === 0 && /## Goals/.test(byId.stdout), byId.stdout.slice(0, 300));
    showWorkspace = null;
    fs.writeFileSync(path.join(dxRoot, 'b.json'), JSON.stringify({ doc: 'plan', ops: [{ op: 'replace_section', heading: 'Nope', body: 'x' }] }));
    dr = await dxRun(['doc', 'update', '--json-file', path.join(dxRoot, 'b.json')]);
    check('a bad update says which sections there are, and exits 1', dr.status === 1 && /No section "Nope"\. Sections: "Goals", "Risks"\./.test(dr.stdout), dr.stdout);
    try { fs.rmSync(dxRoot, { recursive: true, force: true }); } catch (e) { /* temp */ }
  }

  // ---- aiondx team and aiondx chat read (R-111, 2026-11-13): a @@ team mention is an invitation to read the team ----
  let tm = await cli(['team', 'list'], 'convS');
  check('team list names each team, its member count and its lead\'s chat, from a chat that is not on the team', tm.status === 0 && /Team One {2}team team1, 3 members, lead's chat convL/.test(tm.stdout), tm.stdout);
  tm = await cli(['team', 'show', 'convL'], 'convS');
  const tmLines = tm.stdout.split('\n');
  check('team show by the lead\'s chat id gives the layout, the lead first, each member with its chat, agent and model', tm.status === 0 && /^Team: Team One \(team team1\)/.test(tmLines[0]) &&
    /^ {2}Lead \(lead\): chat convL, agent Lead agent, model default$/.test(tmLines[1]) && /^ {2}Worker: chat convW/.test(tmLines[2]) && /^ {2}Viewer: chat convV/.test(tmLines[3]) && /aiondx chat read CHAT_ID/.test(tm.stdout), tm.stdout);
  tm = await cli(['team', 'show', 'convW'], 'convS');
  const tm2 = await cli(['team', 'show', 'team', 'one'], 'convS');
  const tm3 = await cli(['team', 'show', 'team1'], 'convS');
  check('team show also finds the team by a member\'s chat, its name (any case, spaces kept) or its id', tm.status === 0 && tm2.status === 0 && tm3.status === 0 &&
    [tm, tm2, tm3].every((r) => /^Team: Team One/.test(r.stdout)), tm.stdout + tm2.stdout + tm3.stdout);
  tm = await cli(['team', 'show', 'nobody'], 'convS');
  check('an unknown team says so and points to team list', tm.status === 1 && /No team matches "nobody"\. aiondx team list/.test(tm.stdout), tm.stdout);
  // lane colours by agents (November 17th, 2026): the same entry in aiondx.theme the team page's right-click and Settings write
  kv['aiondx.theme'] = { accent: '#123456', at: 5, bubbles: { mine: { dark: '#111111' } } };
  tm = await cli(['team', 'colour', 'team one', 'Worker', 'green'], 'convS');
  const th1 = kv['aiondx.theme'];
  check('team colour by name: the member\'s lane in the shared colours, both modes, the rest of the theme kept, a newer time',
    tm.status === 0 && th1 && th1.bubbles.members && JSON.stringify(th1.bubbles.members['team1/slotW']) === JSON.stringify({ dark: '#00aa14', light: '#00aa14' }) &&
    th1.accent === '#123456' && th1.bubbles.mine.dark === '#111111' && th1.at > 5 && /Worker's lane in Team One is #00aa14 now\./.test(tm.stdout), tm.stdout + JSON.stringify(th1));
  tm = await cli(['team', 'colour', 'team1', 'lead', '#F0A'], 'convS');
  check('team colour: lead and a short #RGB', tm.status === 0 && kv['aiondx.theme'].bubbles.members['team1/slotL'].dark === '#ff00aa', tm.stdout);
  tm = await cli(['team', 'show', 'team1'], 'convS');
  check('team show names each lane colour that is set', /Worker: chat convW[^\n]*, lane colour #00aa14/.test(tm.stdout) && /Lead \(lead\)[^\n]*, lane colour #ff00aa/.test(tm.stdout), tm.stdout);
  // the 24 names (November 19th, 2026), and a name from the first 12 that is not among them gives the nearest new colour
  tm = await cli(['team', 'colour', 'team1', 'Viewer', 'periwinkle'], 'convS');
  check('team colour: one of the new names', tm.status === 0 && kv['aiondx.theme'].bubbles.members['team1/slotV'].dark === '#8782c8', tm.stdout);
  tm = await cli(['team', 'colour', 'team1', 'Viewer', 'Amber'], 'convS');
  check('team colour: an old name gives the nearest new colour (amber: gold)', tm.status === 0 && kv['aiondx.theme'].bubbles.members['team1/slotV'].dark === '#aa8200', tm.stdout);
  tm = await cli(['team', 'colour', 'team1', 'Worker', 'default'], 'convS');
  check('team colour default: the member\'s own colour removed', tm.status === 0 && !kv['aiondx.theme'].bubbles.members['team1/slotW'] && /default colour again/.test(tm.stdout), tm.stdout);
  tm = await cli(['team', 'colour', 'team1', 'Nobody', 'red'], 'convS');
  const tmBad = await cli(['team', 'colour', 'team1', 'Worker', 'chartreuse'], 'convS');
  check('an unknown member or colour is refused, saying what there is', tm.status === 1 && /No member "Nobody" in Team One\. Its members: Lead, Worker, Viewer\./.test(tm.stdout) &&
    tmBad.status === 1 && /A colour is #RRGGBB, one of blue, olive, vermilion, [a-z, ]+, sky, denim, or default\./.test(tmBad.stdout), tm.stdout + tmBad.stdout);
  tm = await cli(['team'], 'convS');
  check('team on its own prints the help (and exits 2)', tm.status === 2 && /aiondx team show ID\|NAME/.test(tm.stdout), tm.stdout);
  let cr = await cli(['chat', 'read', 'convL', '--last', '4'], 'convS');
  const crq = requests.filter((q) => q.path === '/api/conversations/convL/messages').pop();
  check('chat read asks for the newest N and prints the text messages oldest first, who and when, skipping hidden rows and tool calls', cr.status === 0 && crq && /limit=4/.test(crq.query) &&
    /^Chat: Lead chat \(convL\), 4 messages, the newest:/.test(cr.stdout) && /--- user, [^\n]*\nbuild the map\n--- agent, [^\n]*\nMap built\.\nTwo files changed\./.test(cr.stdout) &&
    !/hidden row|Bash/.test(cr.stdout) && /Older messages: aiondx chat read convL --last 4 --before cur1/.test(cr.stdout), cr.stdout);
  cr = await cli(['chat', 'read', 'convL', '--all'], 'convS');
  check('chat read --all also lists tool calls and notices by type', cr.status === 0 && /--- agent, [^\n]*\[tool_call\]/.test(cr.stdout) && /limit=20/.test(requests.filter((q) => q.path === '/api/conversations/convL/messages').pop().query), cr.stdout);
  cr = await cli(['chat', 'read', 'convL', '--before', 'cur1'], 'convS');
  check('chat read --before reads the page ahead, and says when there is nothing older', cr.status === 0 && /the first ask/.test(cr.stdout) && /before the cursor/.test(cr.stdout) && !/Older messages/.test(cr.stdout), cr.stdout);
  cr = await cli(['chat', 'read', 'convZZ'], 'convS');
  check('an unknown chat gives AionUi\'s answer', cr.status === 1 && /404 to GET \/api\/conversations\/convZZ\/messages/.test(cr.stdout), cr.stdout);
  cr = await cli(['chat', 'read', 'convL', '--last', 'x'], 'convS');
  check('a bad --last is refused', cr.status === 1 && /--last takes a number/.test(cr.stdout), cr.stdout);
  // core-0031 (0.28.11): an agent that took over a lane searches its history and reads around a hit
  let cs = await cli(['chat', 'search', 'convL', 'heron', 'code word'], 'convS');
  const csq = requests.filter((q) => q.path === '/api/conversations/convL/messages/search').pop();
  check('chat search asks for every word (a phrase quoted) and lists hits newest first with their ids and a snippet around the word',
    cs.status === 0 && csq && new URLSearchParams(csq.query).get('q') === 'heron "code word"' && /limit=20/.test(csq.query) &&
    /^Search of convL for heron "code word": 2 messages, newest first\./.test(cs.stdout) && /--- agent, [^\n]*, id h2\n\.\.\.x+ the HERON code word is here y+\.\.\./.test(cs.stdout) &&
    /--- user, [^\n]*, id h1\nwhat is the heron code word\?/.test(cs.stdout) && /aiondx chat read convL --around MESSAGE_ID/.test(cs.stdout), cs.stdout);
  cs = await cli(['chat', 'search', 'convL', 'heron', '--limit', '1', '--all'], 'convS');
  check('chat search --limit and --all go to AionDX, and a full page offers the older matches', cs.status === 0 &&
    /limit=1/.test(requests.filter((q) => q.path === '/api/conversations/convL/messages/search').pop().query) && /all=true/.test(requests.filter((q) => q.path === '/api/conversations/convL/messages/search').pop().query) &&
    /Older matches: aiondx chat search convL heron --before-ms 6000/.test(cs.stdout), cs.stdout);
  cs = await cli(['chat', 'search', 'convL'], 'convS');
  check('chat search with no words says what it needs', cs.status === 1 && /Give the words to look for/.test(cs.stdout), cs.stdout);
  cs = await cli(['chat', 'search', 'convOld', 'heron'], 'convS');
  check('chat search on an AionCore without the route says so and how to page instead', cs.status === 1 && /older than 0\.28\.11/.test(cs.stdout) && /chat read convOld --last 200/.test(cs.stdout), cs.stdout);
  cr = await cli(['chat', 'read', 'convL', '--around', 'm4', '--last', '6'], 'convS');
  check('chat read --around asks for the window around one message and marks it', cr.status === 0 &&
    /anchor_message_id=m4/.test(requests.filter((q) => q.path === '/api/conversations/convL/messages').pop().query) && /around m4:/.test(cr.stdout) && /--- agent, [^\n]*\(the message searched for\)\nMap built\./.test(cr.stdout), cr.stdout);
  cr = await cli(['chat', 'read', 'convL', '--around', 'm4', '--before', 'cur1'], 'convS');
  check('chat read takes one of --before, --after and --around', cr.status === 1 && /Use one of --before, --after and --around/.test(cr.stdout), cr.stdout);
  cr = await cli(['chat', 'read', 'convL'], 'convS');
  check('reading changes nothing: only GETs', requests.filter((q) => /\/api\/conversations\/convL\/messages$/.test(q.path)).every((q) => q.method === 'GET'), '');

  // ---- aiondx member (R-054, 2026-10-16; the swap, 2026-10-20): the lead reads and sets what each member runs on ----
  let mb = await cli(['member', 'list'], 'convL');
  check('member list shows every member: agent, model, effort, mode and slot (effort and mode only where its agent runs)', mb.status === 0 && /Worker: agent Worker agent \[bare:slotW\], model default, effort medium, mode default, slot slotW/.test(mb.stdout) &&
    /Viewer: agent Viewer agent \[bare:slotV\], model default \(saved; not running\), effort not available \(agent not running\), mode not available, slot slotV/.test(mb.stdout) && /Lead \(lead\):/.test(mb.stdout), mb.stdout);
  kv['aiondx.agent.conv.convW'] = { agent: 'agentWork', at: 1 };
  mb = await cli(['member', 'list'], 'convL');
  check('member list names the agent chosen with the agent button, and what the slot was made with', /Worker: agent Claude \(Work\) \(chosen with the agent button; the slot was made as Worker agent \[bare:slotW\]\),/.test(mb.stdout), mb.stdout);
  delete kv['aiondx.agent.conv.convW'];
  mb = await cli(['member', 'set', '--member', 'Worker', '--model', 'haiku', '--effort', 'LOW', '--mode', 'acceptEdits'], 'convL');
  check('member set saves the model with the roster and switches it in the running agent (2026-12-10: the roster alone did not take), then effort and mode', mb.status === 0 && memberModels.slotW === 'haiku' && memberOpts.model === 'haiku' && memberOpts.effort === 'low' && memberOpts.mode === 'acceptEdits' &&
    /Worker: model haiku \(switched in its running agent\), effort low, mode acceptEdits/.test(mb.stdout), mb.stdout + JSON.stringify([memberModels, memberOpts]));
  memberModels.slotW = 'opus';
  mb = await cli(['member', 'list'], 'convL');
  check('member list shows the model in use, and the saved one beside it when they differ', mb.status === 0 && /Worker: agent Worker agent \[bare:slotW\], model haiku \(saved for its next start: opus\),/.test(mb.stdout), mb.stdout);
  memberModels.slotW = 'haiku';
  mb = await cli(['member', 'set', '--member', 'Worker', '--model', 'gpt'], 'convL');
  check('a model the running agent does not offer is refused with the choices, and nothing is saved', mb.status === 1 && /model for Worker must be one of: default, haiku, sonnet, opus\./.test(mb.stdout) && memberModels.slotW === 'haiku', mb.stdout);
  mb = await cli(['member', 'set', '--member', 'Worker', '--effort', 'max'], 'convL');
  check('an effort the agent does not offer is refused with the choices', mb.status === 1 && /effort for Worker must be one of: low, medium, high\./.test(mb.stdout) && memberOpts.effort === 'low', mb.stdout);
  mb = await cli(['member', 'set', '--member', 'Viewer', '--model', 'sonnet', '--effort', 'high'], 'convL');
  check('a member that is not running is started (attach, no message), then its effort is set', mb.status === 0 && memberModels.slotV === 'sonnet' && viewerStarted && memberOpts.effort === 'high' &&
    /Viewer: model sonnet \(its agent is not running: it starts on it\), its agent was started to take it \(no message was sent\), effort high/.test(mb.stdout) &&
    !requests.some((q) => q.method === 'POST' && /\/messages$/.test(q.path) && /slotV|convV/.test(q.path)), mb.stdout);
  viewerStarted = false;
  kv['aiondx.agent.conv.convV'] = { agent: 'agentV', at: 1 };
  mb = await cli(['member', 'set', '--member', 'Viewer', '--model', 'claude-sonnet-5-6'], 'convL');
  check('a model a stopped member\'s agent does not list is refused, naming what it lists', mb.status === 1 && /model for Viewer must be one of: default, sonnet \(its agent is not running/.test(mb.stdout) && memberModels.slotV !== 'claude-sonnet-5-6', mb.stdout);
  mb = await cli(['member', 'set', '--member', 'Viewer', '--model', 'SONNET'], 'convL');
  check('...and one it lists is saved, spelled as it lists it', mb.status === 0 && memberModels.slotV === 'sonnet', mb.stdout);
  delete kv['aiondx.agent.conv.convV'];
  mb = await cli(['member', 'set', '--member', 'Worker'], 'convL');
  check('set with nothing to set says so', mb.status === 1 && /Give --model, --effort or --mode/.test(mb.stdout), mb.stdout);
  // core-0036 (R-191): what wakes the lead
  let tw = await cli(['team', 'wake', '--quiet', 'on'], 'convL');
  check('team wake --quiet on saves the team preference and says nothing wakes the lead', tw.status === 0 && kv['aiondx.teamnotify.team1'] && kv['aiondx.teamnotify.team1'].quiet === true && /nothing from a teammate/.test(tw.stdout), tw.stdout);
  tw = await cli(['team', 'wake', '--quiet', 'off', '--member', 'Worker', 'requests'], 'convL');
  check('team wake --member sets one teammate, by name', tw.status === 0 && kv['aiondx.teamnotify.team1'].quiet === false && kv['aiondx.teamnotify.team1'].members.slotW === 'requests' && /only failures and messages marked for the lead/.test(tw.stdout), tw.stdout);
  mb = await cli(['member', 'replace', '--member', 'Worker', '--assistant', 'bare:codex', '--name', 'Coder'], 'convL');
  const rep = requests.filter((q) => q.method === 'POST' && q.path === '/api/teams/team1/agents/slotW/replace').pop();
  check('member replace posts the assistant (and name) to the slot and reports the new conversation', mb.status === 0 && rep && rep.body.assistant_id === 'bare:codex' && rep.body.name === 'Coder' && /Worker now runs Replacement in the same slot \(slotW\)/.test(mb.stdout) && /convNEW/.test(mb.stdout), mb.stdout);
  check('...and tells the lead the other members keep running and the new agent starts in the background (core-0034)', /The other members keep running/.test(mb.stdout) && /aiondx member list/.test(mb.stdout) && !/were stopped/.test(mb.stdout), mb.stdout);
  mb = await cli(['member', 'replace', '--member', 'Lead', '--assistant', 'bare:codex'], 'convL');
  check('the lead cannot replace itself from its own session', mb.status === 1 && /That is you/.test(mb.stdout), mb.stdout);
  mb = await cli(['member', 'replace', '--member', 'Worker'], 'convL');
  check('replace without an assistant says which command lists them', mb.status === 1 && /aiondx member assistants/.test(mb.stdout), mb.stdout);
  mb = await cli(['member', 'assistants'], 'convL');
  check('member assistants lists the agents a slot can be given', mb.status === 0 && /bare:claude {2}Claude Code {2}\(acp\)/.test(mb.stdout) && /bare:codex {2}Codex {2}\(acp, off\)/.test(mb.stdout), mb.stdout);
  mb = await cli(['member', 'list'], 'convW');
  check('a teammate reads the members', mb.status === 0 && /Worker: agent/.test(mb.stdout), mb.stdout);
  mb = await cli(['member', 'set', '--effort', 'medium'], 'convW');
  check('a teammate sets its own effort with no --member (2026-12-13: it was refused)', mb.status === 0 && memberOpts.effort === 'medium' && /Worker: effort medium/.test(mb.stdout), mb.stdout);
  mb = await cli(['member', 'set', '--member', 'Lead', '--model', 'opus'], 'convW');
  check('a teammate changes another member\'s model', mb.status === 0 && memberModels.slotL === 'opus', mb.stdout);
  mb = await cli(['member', 'replace', '--member', 'Viewer', '--assistant', 'bare:codex'], 'convW');
  check('only the lead swaps the agent in a slot', mb.status === 1 && /Only the team lead can put another agent in a slot/.test(mb.stdout), mb.stdout);

  // ---- aiondx model (2026-12-13): any chat's model, effort and mode, a solo chat included ----
  let md = await cli(['model'], 'convS');
  check('model reads this chat\'s model, effort and mode with their choices', md.status === 0 && /^model: opus {2}\(choices: default, opus, sonnet\)/m.test(md.stdout) &&
    /^effort: high {2}\(choices: low, high, xhigh\)/m.test(md.stdout) && /^mode: default/m.test(md.stdout) && soloOpts.ensured === 1, md.stdout);
  md = await cli(['model', '--model', 'Sonnet', '--effort', 'XHIGH', '--mode', 'plan'], 'convS');
  check('model sets the model by its name, the effort and the mode; a change taken for the next turn says so', md.status === 0 && soloOpts.model === 'sonnet' && soloOpts.thought_level === 'xhigh' && soloOpts.mode === 'plan' &&
    /This chat: model sonnet, effort xhigh, mode plan \(from its next turn\)\./.test(md.stdout), md.stdout);
  md = await cli(['model', '--effort', 'turbo'], 'convS');
  check('an effort the agent does not offer is refused with the choices', md.status === 1 && /effort must be one of: low, high, xhigh\./.test(md.stdout) && soloOpts.thought_level === 'xhigh', md.stdout);
  md = await cli(['model', '--chat', 'convW', '--effort', 'low'], 'convS');
  check('model --chat on a team member\'s chat goes through the team\'s routes', md.status === 0 && memberOpts.effort === 'low' && /Chat convW: effort low/.test(md.stdout), md.stdout);
  mb = await cli(['member', 'list'], 'convS');
  check('a solo chat is told this is for teams', mb.status === 1 && /not on one/.test(mb.stdout), mb.stdout);
  ua = await cli(['usage', 'alert', '--at', '60', '--notify', 'lead'], 'convW');
  check('a member may not alert the lead or the team', ua.status === 1 && /Only the team lead sets an alert for the lead or for every member/.test(ua.stdout), ua.stdout);
  ua = await cli(['usage', 'alert', '--at', '60'], 'convW');
  const wRule = kv['aiondx.usagealert.team.team1'].rules.find((r) => r.notify === 'self');
  check('a member sets one for itself, remembering which member', ua.status === 0 && wRule && wRule.slot === 'slotW' && wRule.conv === 'convW' && wRule.at === 0.6, ua.stdout);
  // November 19th, 2026 (the user: "THOSE ALERTS NEED TO AUTO-DISARM ONCE THEY SUCCESSFULLY ALERT A TEAM"): once, unless --repeat
  check('an alert goes off once and is then removed: it says so, and is stored without repeat, with when it was set', wRule && wRule.repeat === false && wRule.set > 0 &&
    /goes off once and is then removed \(--repeat keeps it for every window\)/.test(ua.stdout) && /never starts a turn in an agent that is idle with its Loop off/.test(ua.stdout), ua.stdout + JSON.stringify(wRule));
  ua = await cli(['usage', 'alert', '--at', '65', '--window', 'week', '--repeat'], 'convW');
  const rRule = kv['aiondx.usagealert.team.team1'].rules.find((r) => r.notify === 'self' && r.window === 'week');
  check('--repeat keeps it for every window, and says so', ua.status === 0 && rRule && rRule.repeat === true && /It repeats: once per window/.test(ua.stdout), ua.stdout + JSON.stringify(rRule));
  kv['aiondx.usagealert.team.team1'].rules = kv['aiondx.usagealert.team.team1'].rules.filter((r) => !(r.notify === 'self' && r.window === 'week'));
  ua = await cli(['usage', 'alert', '--at', '0'], 'convL');
  check('a threshold of zero is refused', ua.status === 1 && /at is required/.test(ua.stdout), ua.stdout);
  ua = await cli(['usage', 'alert', '--at', '80', '--window', 'month'], 'convL');
  check('an unknown window is refused', ua.status === 1 && /window must be 5h or week/.test(ua.stdout), ua.stdout);
  kv['aiondx.usagealert.team.team1'].rules.push({ window: 'week', at: 0.5, notify: 'lead', by: 'user' });
  ua = await cli(['usage', 'alert', '--at', '55', '--window', 'week', '--notify', 'lead'], 'convL');
  check('an alert the user made is not for an agent to change', ua.status === 1 && /The user already set a weekly alert/.test(ua.stdout), ua.stdout);
  ua = await cli(['usage', 'alerts'], 'convW');
  check('the list shows every rule with who set it', ua.status === 0 && /5-hour window at 70%: tell the team lead \(set by Lead, [A-Z][a-z]+ \d+(st|nd|rd|th), \d\d:\d\d; goes off once, then is removed\)/.test(ua.stdout) && /Weekly window at 50%: tell the team lead \(set by the user; (goes off once, then is removed|repeats every window)\)/.test(ua.stdout), ua.stdout);
  ua = await cli(['usage', 'alert', '--remove'], 'convW');
  check('a member removes only its own alert', ua.status === 0 && /^1 alert removed\./.test(ua.stdout) && !kv['aiondx.usagealert.team.team1'].rules.some((r) => r.notify === 'self'), ua.stdout);
  ua = await cli(['usage', 'alert', '--remove'], 'convL');
  check('removing all of the lead\'s alerts leaves the user\'s and says so', ua.status === 0 && /^2 alerts removed\. 1 set by the user stay/.test(ua.stdout) &&
    kv['aiondx.usagealert.team.team1'].rules.length === 1 && kv['aiondx.usagealert.team.team1'].rules[0].by === 'user', ua.stdout);
  delete kv['aiondx.usagealert.team.team1'];
  ua = await cli(['usage', 'alert', '--at', '85', '--notify', 'all'], 'convS');
  check('a solo chat\'s alert is always for itself', ua.status === 1 && /A solo chat's alert is for itself/.test(ua.stdout), ua.stdout);
  ua = await cli(['usage', 'alert', '--at', '85'], 'convS');
  check('a solo chat sets its own alert under the conversation', ua.status === 0 && kv['aiondx.usagealert.conv.convS'] && kv['aiondx.usagealert.conv.convS'].rules[0].at === 0.85 &&
    kv['aiondx.usagealert.conv.convS'].rules[0].notify === 'self', ua.stdout);
  // ---- aiondx show / show_file (1.13.0) ----
  const showRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-show-'));
  const showWork = path.join(showRoot, 'work');
  const showOut = path.join(showRoot, '! Outbound', 'My Maps');
  fs.mkdirSync(showWork, { recursive: true });
  fs.mkdirSync(showOut, { recursive: true });
  fs.writeFileSync(path.join(showOut, 'map one.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
  fs.writeFileSync(path.join(showOut, 'Install Game (test build).exe'), 'MZ');
  fs.writeFileSync(path.join(showOut, 'notes.txt'), 'hi');
  showWorkspace = showWork;
  const showEnv = (conv) => ({ SYSTEMROOT: process.env.SYSTEMROOT, AIONDX_LOOP_LOG_DIR: LOGDIR, AIONDX_MCP_FILE: MCPFILE,
    AIONDX_BASE_URL: `http://127.0.0.1:${server.address().port}`, AIONDX_RUNTIME_TOKEN: TOKEN, AIONDX_USER_ID: 'u1', AIONDX_CONVERSATION_ID: conv });
  const showRun = (args, cwd, conv) => new Promise((resolve) => {
    const c = spawn(CLI, args, { cwd: cwd || showWork, env: showEnv(conv || 'convShow'), windowsHide: true });
    children.push(c);
    let out = '';
    c.stdout.on('data', (d) => { out += d; });
    c.on('close', (code) => resolve({ status: code, stdout: out }));
  });
  let sh = await showRun(['show', path.join(showOut, 'map one.png'), '--label', 'the map']);
  check('a picture outside the working folder is copied in and comes back as an image line plus a button', sh.status === 0 &&
    fs.existsSync(path.join(showWork, '.aiondx-pictures', 'map one.png')) && sh.stdout.includes('![the map](<./.aiondx-pictures/map one.png>)') &&
    /\[the map\]\(file:\/\/\/[A-Za-z]:\/.*%21%20Outbound\/My%20Maps\/map%20one\.png\)/.test(sh.stdout), sh.stdout);
  sh = await showRun(['show', showOut]);
  check('a folder with a space and a "!" in its name gets an escaped file link with a trailing slash, and no image line', sh.status === 0 && !/!\[/.test(sh.stdout.replace('Paste these lines', '')) &&
    /\[My Maps\]\(file:\/\/\/[A-Za-z]:\/.*%21%20Outbound\/My%20Maps\/\)/.test(sh.stdout) && /opens the folder in Explorer/.test(sh.stdout), sh.stdout);
  sh = await showRun(['show', path.join(showOut, 'Install Game (test build).exe')]);
  check('an installer gets a button and a second link that asks before running it', sh.status === 0 && /shows the program in its folder, selected/.test(sh.stdout) &&
    /https:\/\/aiondx\.invalid\/run\?path=[A-Za-z]%3A%5C/.test(sh.stdout), sh.stdout);
  sh = await showRun(['show', path.join(showOut, 'notes.txt'), '--label=the notes']);
  check('a text file is just a button', sh.status === 0 && /\[the notes\]\(file:\/\/\/.*notes\.txt\)/.test(sh.stdout) && !/aiondx\.invalid/.test(sh.stdout), sh.stdout);
  sh = await showRun(['show', path.join(showOut, 'nothing here')]);
  check('a path that does not exist says so', sh.status === 1 && /^Nothing at /.test(sh.stdout), sh.stdout);
  const inWork = path.join(showWork, 'shot.png');
  fs.writeFileSync(inWork, Buffer.from('89504e470d0a1a0a', 'hex'));
  sh = await showRun(['show', inWork]);
  check('a picture already in the working folder is not copied', sh.status === 0 && sh.stdout.includes('![shot.png](./shot.png)') && !/was copied/.test(sh.stdout), sh.stdout);
  // 2026-12-01: the shell's current directory moves with every cd; the picture goes to the chat's own folder (its workspace), wherever
  // the command runs (it had gone under %TEMP% after a cd, with a link the chat could not draw)
  const elsewhere = path.join(showRoot, 'elsewhere');
  fs.mkdirSync(elsewhere, { recursive: true });
  fs.writeFileSync(path.join(showOut, 'map two.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
  sh = await showRun(['show', path.join(showOut, 'map two.png')], elsewhere);
  check("run from another folder, a picture still goes into the chat's own folder, and the link points there", sh.status === 0 &&
    fs.existsSync(path.join(showWork, '.aiondx-pictures', 'map two.png')) && !fs.existsSync(path.join(elsewhere, '.aiondx-pictures')) &&
    sh.stdout.includes('![map two.png](<./.aiondx-pictures/map two.png>)'), sh.stdout);
  fs.writeFileSync(path.join(showOut, 'map three.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
  sh = await showRun(['show', path.join(showOut, 'map three.png')], elsewhere, 'convNoSuch');
  check("a chat whose folder cannot be read falls back to the current folder", sh.status === 0 &&
    fs.existsSync(path.join(elsewhere, '.aiondx-pictures', 'map three.png')), sh.stdout);
  try { fs.rmSync(showRoot, { recursive: true, force: true }); } catch { /* left for the OS */ }

  const alertTool = startTool('convS');
  await alertTool.rpc('initialize', { protocolVersion: '2025-06-18' });
  r = await alertTool.call('usage_alert', { at: 75, window: 'week' });
  check('the usage_alert tool sets one when given a percent', !r.isError && /^(WARNING: [^\n]*\n)?Saved\. When the weekly window reaches 75%/.test(r.text) && kv['aiondx.usagealert.conv.convS'].rules.length === 2, r.text);
  r = await alertTool.call('usage_alert', { action: 'list' });
  check('and lists them', !r.isError && /Weekly window at 75%/.test(r.text) && /5-hour window at 85%/.test(r.text), r.text);
  r = await alertTool.call('usage_alert', { action: 'remove' });
  check('and removes them, which clears the record', !r.isError && /^2 alerts removed\./.test(r.text) && !('aiondx.usagealert.conv.convS' in kv), r.text);

  const logText = fs.readdirSync(LOGDIR).filter((f) => fs.statSync(path.join(LOGDIR, f)).isFile()).map((f) => fs.readFileSync(path.join(LOGDIR, f), 'utf8')).join('');
  check('the log has a line per call and never a token', /loop_set ok/.test(logText) && /loop_status error/.test(logText) && !logText.includes(TOKEN) && !logText.includes('tok-stale') &&
    !logText.includes(GH_TOKEN) && /cli github create ok/.test(logText), logText.split('\n').slice(-3).join(' | '));

  down = true;
  server.close();
  await sleep(200);
  r = await solo.call('loop_status');
  check('with AionUi closed it says the API did not answer', r.isError && /did not answer/.test(r.text), r.text);

  // ---- lifetime ----
  solo.child.stdin.end();
  const exited = await Promise.race([new Promise((res) => solo.child.on('exit', () => res(true))), sleep(3000).then(() => false)]);
  check('it exits when stdin closes', exited);

  // The parent dies but stdin stays open (the pipe belongs to this test): it must still exit.
  const mid = spawn(process.execPath, ['-e', `
    const { spawn } = require('child_process');
    const c = spawn(${JSON.stringify(EXE)}, [], { stdio: ['inherit', 'ignore', 'ignore'], windowsHide: true });
    console.log(c.pid); setInterval(() => {}, 1000);`], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  children.push(mid);
  const grandPid = await new Promise((res) => mid.stdout.once('data', (d) => res(parseInt(String(d), 10))));
  await sleep(800);
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const wasAlive = alive(grandPid);
  mid.kill();
  let gone = false;
  for (let i = 0; i < 30 && !gone; i++) { await sleep(100); gone = !alive(grandPid); }
  check('it exits when the process that started it dies, even with stdin still open', wasAlive && gone, `alive before: ${wasAlive}, gone after: ${gone}`);
  if (!gone) { try { process.kill(grandPid); } catch { /* gone */ } }

  // ---- report ----
  const failed = results.filter((x) => !x.ok);
  for (const x of results) console.log(`${x.ok ? 'PASS' : 'FAIL'}  ${x.name}${x.ok ? '' : `\n      ${x.detail}`}`);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  try { fs.rmSync(LOGDIR, { recursive: true, force: true }); } catch { /* leave it */ }
  finish(failed.length ? 1 : 0);
})().catch((e) => finish(1, 'SUITE ERROR: ' + (e && e.stack || e)));
