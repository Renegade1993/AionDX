/**
 * fed-live/fake-agent.js - a scripted ACP agent with no model, for tools\test-live-federation.js. Registered as a custom
 * agent in a throwaway profile only. It records its own runtime variables (so the harness can call routes with a real
 * runtime token), its prompts, and the cancels it gets. A prompt with QA_SLOW_TURN in it is answered only when cancelled. It never runs anything: in the LAN run its prompts hold text from the other PC.
 * The output folder is the first argument (the harness registers the agent per instance).
 *
 * An agent that works, or has worked, for a team on another PC isn't told its chat, so its record is run-<time>-<pid>. Every record has the NAMES
 * (never a value) of the variables that matter for P6. A prompt with QA_LEAVE_PLAN in it asks to leave the plan mode, the way claude does.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const OUT = process.argv[2] || process.env.QA_FED_TOKENS;   // the harness passes its instance's tokens folder as the first argument
const E = (k) => process.env['AIONDX_' + k] || process.env['AIONUI_' + k] || '';
const M = (k) => E('MEMBER_TOOLS_' + k);
const chat = E('CONVERSATION_ID'), conv = chat || 'run-' + Date.now() + '-' + process.pid;
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, conv + '.json'), JSON.stringify({ pid: process.pid, token: E('RUNTIME_TOKEN'), userId: E('USER_ID'),
  conversationId: conv, names: process.env.AIONDX_RUNTIME_TOKEN ? 'aiondx' : 'aionui', baseUrl: E('BASE_URL'), helperBin: E('HELPER_BIN'),
  member: M('TOKEN') ? { token: M('TOKEN'), url: M('URL'), names: process.env.AIONDX_MEMBER_TOOLS_TOKEN ? 'aiondx' : 'aionui' } : null,
  envNames: Object.keys(process.env).filter((n) => /^AION|SECRET/i.test(n)).sort() }));
const log = (s) => fs.appendFileSync(path.join(OUT, conv + '.log'), new Date().toISOString() + ' ' + s + '\n');
const send = (o) => process.stdout.write(JSON.stringify(o) + '\n');

let buf = '';
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (line) handle(line).catch((e) => log('ERR ' + e.message));
  }
});

const modes = { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Ask first' }, { id: 'bypassPermissions', name: 'Bypass permissions' }] };
let slow = null;   // the open slow turn's end
const asked = new Map();   // its own open questions, by request id
let forks = 0;
/** Asks for leave to end the plan mode, and waits for the answer (two minutes at most). Resolves to the option picked, or 'cancelled'. */
function leavePlan(sessionId) {
  const id = 'qa-ask-' + Date.now();
  return new Promise((res) => {
    asked.set(id, res);
    setTimeout(() => { if (asked.delete(id)) res('no answer'); }, 120000).unref();
    send({ jsonrpc: '2.0', id, method: 'session/request_permission', params: { sessionId, toolCall: { toolCallId: id, title: 'ExitPlanMode' },
      options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }] } });
  });
}
async function handle(line) {
  let m; try { m = JSON.parse(line); } catch (e) { return; }
  if (m.method === 'session/cancel') { log('CANCEL'); if (slow) slow('cancelled'); return; }   // a notification: it has no id
  if (!m.method && asked.has(m.id)) {
    const res = asked.get(m.id), o = (m.result && m.result.outcome) || {};
    asked.delete(m.id);
    return res(o.optionId || o.outcome || 'no answer');
  }
  if (m.id === undefined || !m.method) return;
  const p = m.params || {};
  // without its chat's id it can open its session again: a hosted member that is started anew then says its mode again
  if (m.method === 'initialize') return send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: p.protocolVersion || 1, agentCapabilities: { loadSession: !chat, promptCapabilities: {}, sessionCapabilities: { fork: {} } }, authMethods: [] } });
  if (m.method === 'session/new') return send({ jsonrpc: '2.0', id: m.id, result: { sessionId: 'qa-' + conv, modes } });
  if (m.method === 'session/fork') { log('FORK'); return send({ jsonrpc: '2.0', id: m.id, result: { sessionId: 'qa-' + conv + '-fork' + (++forks), modes } }); }
  if (m.method === 'session/load') { log('LOAD'); return send({ jsonrpc: '2.0', id: m.id, result: { modes } }); }
  if (m.method === 'session/set_mode') log('SET_MODE ' + p.modeId);
  if (m.method === 'session/prompt') {
    const text = (p.prompt || []).map((c) => c.text || '').join(' ');
    log('PROMPT_RAW ' + JSON.stringify(text.slice(0, 20000)));
    if (/QA_LEAVE_PLAN/.test(text)) log('PLAN_ANSWER ' + await leavePlan(p.sessionId));
    // a turn that goes on until it is cancelled (or two minutes), for the steps that stop one
    const end = /QA_SLOW_TURN/.test(text) ? await new Promise((res) => { slow = res; setTimeout(() => res('end_turn'), 120000).unref(); }) : 'end_turn';
    slow = null;
    log('TURN_END ' + end);
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: p.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'qa-fake ok' } } } });
    return send({ jsonrpc: '2.0', id: m.id, result: { stopReason: end } });
  }
  send({ jsonrpc: '2.0', id: m.id, result: {} });
}
