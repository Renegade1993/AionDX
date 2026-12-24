'use strict';
/**
 * fake-claude-asks.js - stands in for the Claude Code program in tools\test-live-ask-first.js. No sign-in, no network, no paid call.
 * It speaks Claude's stream-json on stdin and stdout, as probed with Claude Code 2.1.354: a set_permission_mode request is answered under its
 * id with the mode, and system/status{permissionMode} follows when the mode changed. It starts in the mode --permission-mode names.
 *
 * A message with "ASK <word>" makes it ask for a Bash command (can_use_tool), whatever its own mode: real Claude does that in bypass mode
 * too, for what its safety checks flag. Everything it sees goes to <FAKE_CLAUDE_LOG>\<conversation>.jsonl, one JSON object per line:
 * start (and whether AionCore's CLAUDE_CODE_DISABLE_FILE_MENTIONS=1 got here), mode (who asked for it), asked, answered (allow or deny).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const args = process.argv.slice(2);
if (args.includes('--version') || args.includes('-v')) { console.log('2.1.354 (Claude Code)'); process.exit(0); }
const after = (f) => { const i = args.lastIndexOf(f); return i >= 0 ? args[i + 1] : null; };
let mode = args.includes('--dangerously-skip-permissions') ? 'bypassPermissions' : (after('--permission-mode') || 'default');
const session = after('--session-id') || after('--resume') || crypto.randomUUID();
const conv = process.env.AIONDX_CONVERSATION_ID || 'none';
const log = (o) => { try { fs.appendFileSync(path.join(process.env.FAKE_CLAUDE_LOG || '.', conv + '.jsonl'), JSON.stringify(Object.assign({ at: Date.now(), pid: process.pid }, o)) + '\n'); } catch (e) { /* the test sees it missing */ } };
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const say = (text) => out({ type: 'assistant', session_id: session, uuid: crypto.randomUUID(), parent_tool_use_id: null, message: { id: 'msg_' + crypto.randomUUID(), type: 'message', role: 'assistant', model: 'claude-test-1', content: [{ type: 'text', text }], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } });
const done = (text) => out({ type: 'result', subtype: 'success', is_error: false, duration_ms: 5, duration_api_ms: 5, num_turns: 1, result: text, session_id: session, uuid: crypto.randomUUID(), total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 } });
log({ event: 'start', mode, mentionsOff: process.env.CLAUDE_CODE_DISABLE_FILE_MENTIONS === '1' });

const open = new Map();
function onLine(line) {
  let j; try { j = JSON.parse(line); } catch (e) { return; }
  if (j.type === 'control_request' && j.request) {
    const r = j.request;
    if (r.subtype === 'set_permission_mode') {
      const changed = r.mode !== mode;
      mode = r.mode;
      log({ event: 'mode', mode, by: /^aiondx-/.test(String(j.request_id)) ? 'AionDX proxy' : 'AionCore' });
      out({ type: 'control_response', response: { subtype: 'success', request_id: j.request_id, response: { mode } } });
      if (changed) out({ type: 'system', subtype: 'status', status: null, permissionMode: mode, session_id: session, uuid: crypto.randomUUID() });
      return;
    }
    const answer = r.subtype === 'initialize' ? { commands: [], models: [{ value: 'default', displayName: 'Default', description: 'test' }], account: {} } : {};
    out({ type: 'control_response', response: { subtype: 'success', request_id: j.request_id, response: answer } });
    return;
  }
  if (j.type === 'control_response' && j.response) {
    const word = open.get(j.response.request_id);
    if (word === undefined) return;
    open.delete(j.response.request_id);
    const got = (j.response.response && j.response.response.behavior) || j.response.subtype;
    log({ event: 'answered', word, behavior: got });
    say(word + ' ' + got); done(word + ' ' + got);
    return;
  }
  if (j.type === 'user') {
    const c = j.message && j.message.content;
    const text = typeof c === 'string' ? c : (c || []).map((b) => b.text || '').join('\n');
    out(Object.assign({}, j, { isReplay: true, session_id: session }));
    out({ type: 'system', subtype: 'init', session_id: session, uuid: crypto.randomUUID(), cwd: process.cwd(), tools: ['Bash'], mcp_servers: [], model: 'claude-test-1', permissionMode: mode, slash_commands: [], apiKeySource: 'none' });
    const all = text.match(/ASK ([a-z0-9-]+)/g);
    if (!all) { say('ok'); done('ok'); return; }
    const word = all[all.length - 1].slice(4);
    const id = crypto.randomUUID(), tool = 'toolu_' + word.replace(/-/g, '');
    open.set(id, word);
    log({ event: 'asked', word, mode });
    out({ type: 'assistant', session_id: session, uuid: crypto.randomUUID(), parent_tool_use_id: null, message: { id: 'msg_' + word, type: 'message', role: 'assistant', model: 'claude-test-1', content: [{ type: 'tool_use', id: tool, name: 'Bash', input: { command: 'echo ' + word } }], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } });
    out({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: 'Bash', tool_use_id: tool, input: { command: 'echo ' + word }, decision_reason: 'test' } });
  }
}
let buf = '';
process.stdin.on('data', (d) => { buf += d.toString('utf8'); let i; while ((i = buf.indexOf('\n')) >= 0) { onLine(buf.slice(0, i)); buf = buf.slice(i + 1); } });
process.stdin.on('end', () => process.exit(0));
