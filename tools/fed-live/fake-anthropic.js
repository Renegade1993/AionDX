'use strict';
/**
 * fed-live/fake-anthropic.js - a stand-in for the Claude API on 127.0.0.1, for the real Claude Code with a made-up key and a config folder of
 * its own. Nothing leaves the PC and nothing is paid. Every request body is kept, so a check can say what really went to the model.
 * It answers every message with "ok", so a file's content in a request was put there by Claude Code itself. A message with QA_SLOW_TOOL gets its
 * answer after 5 s, and that answer asks for a search by file name that finds nothing: so a second message can arrive while Claude works.
 * QA_RUN_COMMAND <file> is answered with a command that writes that file; QA_HOLD gets its answer only at release().
 * QA_JOB_FIRST <file> is answered with two commands, one after the other: a scheduled job for the agent's own chat, the way AionDX's skill says, and then that file.
 */
const http = require('http');

const JOB = '"$AIONDX_HELPER_BIN" config cron current create <<\'JSON\'\n' + JSON.stringify({ name: 'QA job', schedule: '0 0 1 1 *', schedule_description: 'Once a year', message: 'Reply with exactly: ok' }) + '\nJSON';
/** How many tools have been used since the last message with these words; -1 when there is none. */
function usedSince(messages, words) {
  const at = messages.map((m) => m.role === 'user' && JSON.stringify(m.content).includes(words)).lastIndexOf(true);
  return at < 0 ? -1 : messages.slice(at + 1).filter((m) => m.role === 'user' && JSON.stringify(m.content).includes('"tool_result"')).length;
}

/** { port, bodies, held, release, close }: bodies holds the raw text of each POST /v1/messages (not count_tokens), in order. */
function open() {
  const bodies = [], other = [];
  let waiting = [];
  const release = () => { const w = waiting; waiting = []; for (const f of w) f(); };
  const server = http.createServer((q, r) => {
    let b = '';
    q.setEncoding('utf8');
    q.on('data', (d) => { b += d; });
    q.on('end', () => {
      const p = q.url.split('?')[0];
      if (q.method !== 'POST' || p !== '/v1/messages') {
        other.push(q.method + ' ' + p);
        r.writeHead(p.endsWith('/count_tokens') ? 200 : 404, { 'content-type': 'application/json' });
        r.end(p.endsWith('/count_tokens') ? '{"input_tokens":10}' : '{"type":"error","error":{"type":"not_found_error","message":"stand-in"}}');
        return;
      }
      bodies.push(b);
      let j = {}; try { j = JSON.parse(b); } catch (e) { /* kept as it came */ }
      const last = (j.messages || []).filter((m) => m.role === 'user').pop(), text = JSON.stringify(last || '');
      const names = text.includes('"tool_result"') ? [] : (j.tools || []).map((t) => t.name), slow = text.includes('QA_SLOW_TOOL') && names.find((n) => n === 'Glob');
      const file = (/QA_RUN_COMMAND (qa-[\w.-]+)/.exec(text) || [])[1], shell = file && names.find((n) => n === 'Bash' || n === 'PowerShell');
      const step = usedSince(j.messages || [], 'QA_JOB_FIRST '), jobFile = (/QA_JOB_FIRST (qa-[\w.-]+)/.exec(JSON.stringify(j.messages || '')) || [])[1];
      const bash = (step === 0 || step === 1) && (j.tools || []).map((t) => t.name).find((n) => n === 'Bash');
      const tool = slow || shell || bash, input = slow ? { pattern: '*.none' } : bash && step === 0 ? { command: JOB, description: 'Schedule a job' } : { command: 'echo qa > ' + (file || jobFile), description: 'Write a file' };
      const block = tool ? { type: 'tool_use', id: 'toolu_standin' + bodies.length, name: tool, input } : { type: 'text', text: 'ok' }, stop = tool ? 'tool_use' : 'end_turn';
      const msg = { id: 'msg_standin' + bodies.length, type: 'message', role: 'assistant', model: j.model || 'claude-test-1', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } };
      if (text.includes('QA_HOLD') && names.length) waiting.push(answer); else setTimeout(() => answer(), slow ? 5000 : 0);
      function answer() {
      if (!j.stream) {
        r.writeHead(200, { 'content-type': 'application/json' });
        r.end(JSON.stringify(Object.assign(msg, { content: [block], stop_reason: stop })));
        return;
      }
      r.writeHead(200, { 'content-type': 'text/event-stream' });
      const ev = (type, o) => r.write('event: ' + type + '\ndata: ' + JSON.stringify(Object.assign({ type }, o)) + '\n\n');
      ev('message_start', { message: msg });
      ev('content_block_start', { index: 0, content_block: tool ? Object.assign({}, block, { input: {} }) : { type: 'text', text: '' } });
      ev('content_block_delta', { index: 0, delta: tool ? { type: 'input_json_delta', partial_json: JSON.stringify(input) } : { type: 'text_delta', text: 'ok' } });
      ev('content_block_stop', { index: 0 });
      ev('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } });
      ev('message_stop', {});
      r.end();
      }
    });
  });
  return new Promise((ok, no) => { server.on('error', no); server.listen(0, '127.0.0.1', () => ok({ port: server.address().port, bodies, other, held: () => waiting.length, release, close: () => new Promise((d) => { server.closeAllConnections(); server.close(d); }) })); });
}
module.exports = { open };
