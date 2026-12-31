#!/usr/bin/env node
'use strict';
// test-stop-first.js - an interrupt with a message of the user's: that message is the first thing Claude reads, whatever a team had put into its
// queue before (R-222, December 31st, 2026). A stand-in Claude keeps a queue the way Claude Code 2.1.358 was measured to: it drops a message
// whose uuid it has seen, and after an interrupt it starts with the oldest entry. The same with the real Claude Code: tools\test-stop-order.js.
//   node patches\0002-claude-model-currency\test-stop-first.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PassThrough } = require('stream');
const { startProxy } = require('./claude-stream-proxy.js');
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + detail + ']')); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-stop-first-'));
const FAKE = path.join(scratch, 'fake-claude.js');
fs.writeFileSync(FAKE, `
let buf = ''; const seen = new Set(), queue = []; const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
const mode = process.argv[2] || '';
const life = (id, state) => out({ type: 'command_lifecycle', command_uuid: id, state });
const text = (m) => m.message.content[0].text;
process.stdin.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\\n')) >= 0) { const j = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
  const r = j.request || {};
  out({ type: 'got', what: j.type === 'user' ? text(j).slice(0, 40) : r.subtype });
  if (j.type === 'user') { if (seen.has(j.uuid)) { out({ type: 'dropped', what: text(j).slice(0, 40) }); continue; } seen.add(j.uuid); queue.push(j); life(j.uuid, 'queued'); }
  else if (r.subtype === 'cancel_async_message') { const say = () => { const k = queue.findIndex((m) => m.uuid === r.message_uuid); if (k >= 0) { queue.splice(k, 1); life(r.message_uuid, 'cancelled'); }
      out({ type: 'control_response', response: { subtype: 'success', request_id: j.request_id, response: { cancelled: k >= 0 } } }); };
    if (mode === 'late') setTimeout(say, 700); else say(); }
  else if (r.subtype === 'interrupt') { out({ type: 'control_response', response: { subtype: 'success', request_id: j.request_id, response: {} } });
    setTimeout(() => { while (queue.length) { const m = queue.shift(); life(m.uuid, 'started'); out({ message: m.message, type: 'user', isReplay: true, uuid: m.uuid }); out({ type: 'turn', first: text(m).slice(0, 40) }); life(m.uuid, 'completed'); } }, mode === 'late' ? 1500 : 60); }
  else if (r.subtype === 'read') { const m = queue.shift(); life(m.uuid, 'started'); life(m.uuid, 'completed'); }
} });
process.stdin.on('end', () => process.exit(0));
`);
function run(mode, extra) {
  const input = new PassThrough(), output = new PassThrough(), seen = [];
  let buf = '';
  output.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { seen.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
  const done = startProxy(Object.assign({ exe: process.execPath, args: [FAKE, mode], env: process.env, input, output, tap: false, approve: false, log() {} }, extra));
  return { input, seen, done, got: () => seen.filter((x) => x.type === 'got').map((x) => x.what), turns: () => seen.filter((x) => x.type === 'turn').map((x) => x.first),
    life: (id) => seen.filter((x) => x.type === 'command_lifecycle' && x.command_uuid === id).map((x) => x.state).join() };
}
const mate = (uuid, t) => JSON.stringify({ message: { content: [{ text: t, type: 'text' }], role: 'user' }, text_not_typed: true, type: 'user', uuid }) + '\n';
const mine = (uuid, t) => JSON.stringify({ message: { content: [{ text: t, type: 'text' }], role: 'user' }, type: 'user', uuid }) + '\n';
const stop = JSON.stringify({ request: { subtype: 'interrupt' }, request_id: 'core-1', type: 'control_request' }) + '\n';
(async () => {
  try {
    let p = run('');
    p.input.write(mate('aaaa1111', 'from A') + mate('bbbb2222', 'from B, who quotes "uuid":"aaaa1111"'));
    await sleep(700);
    p.input.write(mine('cccc3333', 'read this now') + stop + mate('dddd4444', 'from D'));
    await sleep(900);
    check('after the stop Claude reads the user\'s message first, then the others in their order', p.turns().join('|') === 'read this now|from A|from B, who quotes "uuid":"aaaa1111"|from D', p.turns().join('|'));
    check('nothing is lost and nothing is read twice', !p.seen.some((x) => x.type === 'dropped') && p.turns().length === 4);
    check('the messages are out of the queue before the stop goes in', p.got().join('|').includes('read this now|cancel_async_message|cancel_async_message|interrupt|from A|from B'), p.got().join('|'));
    check('AionCore hears of each message once, under its own id, and never that it was cancelled', ['aaaa1111', 'bbbb2222', 'cccc3333', 'dddd4444'].every((id) => p.life(id) === 'queued,started,completed') &&
      p.seen.filter((x) => x.type === 'command_lifecycle').length === 12, JSON.stringify(p.seen.filter((x) => x.type === 'command_lifecycle')));
    check('what Claude shows back has those ids too', p.seen.filter((x) => x.isReplay).map((x) => x.uuid).join() === 'cccc3333,aaaa1111,bbbb2222,dddd4444');
    check('the launcher\'s own requests stay out of AionCore\'s stream', p.seen.filter((x) => x.type === 'control_response').map((x) => x.response.request_id).join() === 'core-1');
    p.input.end(); await p.done;

    p = run('');
    p.input.write(mate('aaaa1111', 'from A'));
    await sleep(500);
    p.input.write(stop);
    await sleep(300);
    check('a plain Stop, with no message of the user\'s, goes through as it is', p.got().join('|') === 'from A|interrupt' && p.turns().join() === 'from A', p.got().join('|'));
    p.input.end(); await p.done;

    p = run('', { fromUserMs: 200 });
    p.input.write(mate('aaaa1111', 'from A') + mine('cccc3333', 'an older one'));
    await sleep(700);
    p.input.write(stop);
    await sleep(300);
    check('a message the user wrote long before the Stop doesn\'t change the order', p.got().join('|') === 'from A|an older one|interrupt', p.got().join('|'));
    p.input.end(); await p.done;

    p = run('');
    p.input.write(mate('aaaa1111', 'from A'));
    await sleep(400);
    p.input.write(JSON.stringify({ type: 'control_request', request_id: 'x', request: { subtype: 'read' } }) + '\n');
    await sleep(200);
    p.input.write(mine('cccc3333', 'read this now') + stop);
    await sleep(300);
    check('a message Claude has read already is not sent again', p.got().join('|') === 'from A|read|read this now|interrupt', p.got().join('|'));
    p.input.end(); await p.done;

    p = run('late', { stopWaitMs: 300 });
    p.input.write(mate('aaaa1111', 'from A'));
    await sleep(400);
    const t0 = Date.now();
    p.input.write(mine('cccc3333', 'read this now') + stop);
    while (!p.got().includes('interrupt') && Date.now() - t0 < 3000) await sleep(20);
    const waited = Date.now() - t0;
    await sleep(2300);
    check('a Claude that doesn\'t answer holds the Stop up for a moment only', waited >= 250 && waited < 900, waited);
    check('and a message it gives back late still reaches it, once', p.turns().join('|') === 'read this now|from A' && p.life('aaaa1111') === 'queued,started,completed', p.turns().join('|') + ' ' + p.life('aaaa1111'));
    p.input.end(); await p.done;
  } catch (e) { check('no exception', false, e.stack); }
  fs.rmSync(scratch, { recursive: true, force: true });
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})();
