'use strict';
// node patches/0027-live-connection/test-questions.js <stock asar extraction> [--waiting]
// The window's own connection code, with 0027-fast-streams and this patch applied, on a clock and a socket of the test's: a question for the
// user must reach the page inside the socket's event, after everything that waits for its chat. --waiting lets questions wait like text; the
// checks marked * have to fail then.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { patchSocket } = require('./apply');
const { patchAssets } = require('../0027-fast-streams/apply');

const dir = path.resolve(process.argv[2], 'out', 'renderer', 'assets');
const files = {};
for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.js'))) files[name] = fs.readFileSync(path.join(dir, name), 'utf8');
let code = patchSocket(patchAssets(files).files['index-S6lvnzMQ.js']);
if (process.argv.includes('--waiting')) {
  const waits = code.replace('a&&dxHand(a,s)', 'a&&__aiondxDispatch(Pv,a,s)');
  if (waits === code) throw Error('dxHand was not found');
  code = waits;
}
const cut = (start, stop) => {
  const from = code.indexOf(start), to = code.indexOf(stop, from);
  if (from < 0 || to < 0) throw Error('not found: ' + start);
  return code.slice(from, to);
};
const source = cut('var __aiondxQ=', '\n') + '\n' + cut('const mF="realtime.reconnected"', 'function Oe(e){return{on:');

let failed = 0, passed = 0;
const check = (name, is, should) => {
  if (JSON.stringify(is) === JSON.stringify(should)) { passed++; console.log('PASS  ' + name); } else { failed++; console.log('FAIL  ' + name + '\n      ' + JSON.stringify(is) + ' instead of ' + JSON.stringify(should)); }
};

/** timersRun: false is a hidden window at its worst, where no timer and no idle time comes. */
function world({ timersRun = true, far = [] } = {}) {
  let now = 1000, seq = 0, timers = [], idle = [];
  const got = [], page = new EventTarget();
  page.__aiondxOffscreen = new Set(far);
  class Socket extends EventTarget {
    static OPEN = 1; static CONNECTING = 0; readyState = 1;
    constructor() { super(); world.socket = this; }
    close() {}
  }
  const context = {
    window: page, console: { debug() {}, info() {}, warn() {}, error() {} }, Event, Map, Set, JSON, Math, Object, Promise, WebSocket: Socket,
    Vr: () => false, aF: () => 'ws://test', Tl: async () => false, b$: () => {}, performance: { now: () => now },
    setTimeout: (f, ms) => { timers.push({ id: ++seq, at: now + Math.max(0, ms || 0), f }); return seq; }, clearTimeout: (id) => { timers = timers.filter((t) => t.id !== id); },
    requestIdleCallback: (f) => { idle.push(f); }, __aiondxReact: { startTransition: (f) => f() },
  };
  vm.runInNewContext(source + '\n;for(const e of ["message.stream","turn.completed","realtime.reconnected"])sr.set(e,new Set([s=>hear(e,s)]));Si();', Object.assign(context, { hear: (e, s) => got.push({ e, chat: s.conversation_id, n: s.n, at: now }) }));
  const socket = world.socket;
  socket.dispatchEvent(new Event('open'));
  const send = (name, data) => socket.dispatchEvent(Object.assign(new Event('message'), { data: JSON.stringify({ name, data }) }));
  let n = 0;
  return {
    got, socket,
    text: (chat) => { send('message.stream', { type: 'content', conversation_id: chat, n: ++n, data: 'x' }); return n; },
    ask: (chat, type) => { send('message.stream', { type, conversation_id: chat, n: ++n, data: {} }); return n; },
    end: (chat) => { send('turn.completed', { conversation_id: chat, n: ++n }); return n; },
    of: (chat) => got.filter((g) => g.chat === chat).map((g) => g.n),
    run: (ms) => {
      const end = now + ms;
      while (timersRun) {
        if (idle.length) { idle.shift()(); continue; }
        const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
        if (!next) break;
        timers = timers.filter((t) => t !== next);
        now = Math.max(now, next.at);
        next.f();
      }
      now = end;
    },
  };
}
const others = Array.from({ length: 10 }, (_, i) => 'other' + i);

for (const type of ['acp_permission', 'permission', 'ask']) {
  { // a chat in view
    const w = world();
    w.text('seen'); w.run(1);
    const should = [1, w.text('seen'), w.text('seen')];
    should.push(w.ask('seen', type));
    check('* ' + type + ', chat in view: there at once, after its text', w.of('seen'), should);
    const more = w.text('seen');
    w.run(3000);
    check(type + ', chat in view: nothing comes twice, and later text after it', w.of('seen'), [...should, more]);
  }
  { // a chat out of view, ten others writing, all out of view too
    const w = world({ far: ['far', ...others] });
    for (let i = 0; i < 40; i++) { for (const chat of ['far', ...others]) w.text(chat); w.run(25); }
    const should = [...w.of('far')], before = w.got.length;
    const missing = []; for (let i = 0; i < 3; i++) missing.push(w.text('far'));
    const card = w.ask('far', type), now = w.of('far');
    check('* ' + type + ', chat out of view: there at once', now.at(-1), card);
    check('* ' + type + ', chat out of view: all of its text is before it, in order', [now.length === new Set(now).size, now.every((x, i) => !i || x > now[i - 1]), missing.every((x) => now.includes(x)), now.length > should.length], [true, true, true, true]);
    check('* ' + type + ', chat out of view: at most two of the others are drawn along with it', new Set(w.got.slice(before).map((g) => g.chat).filter((c) => c !== 'far')).size <= 2 && w.got.length > before, true);
    w.run(20000);
    check(type + ', chat out of view: every chat gets all of its text, once and in order', ['far', ...others].filter((c) => { const l = w.of(c); return l.length !== (c === 'far' ? 44 : 40) || l.some((x, i) => i && x <= l[i - 1]); }), []);
  }
  { // a hidden window: no timer runs at all
    const w = world({ timersRun: false, far: ['far'] });
    const should = [w.text('far'), w.text('far')];
    w.run(60000);
    check(type + ', hidden window: the text waits, as the timers do', w.of('far'), []);
    should.push(w.ask('far', type));
    check('* ' + type + ', hidden window: the question is there at once, after its text', w.of('far'), should);
  }
}
{ // an answered question must not come back: its removal or the turn's end comes after it
  const w = world({ far: ['far'] });
  w.text('far'); w.run(1); w.text('far');
  w.ask('far', 'acp_permission'); w.text('far'); w.end('far');
  check('the end of a turn comes after its question and its last text', w.of('far'), [1, 2, 3, 4, 5]);
}
{ // text goes on waiting: this patch must not undo the other one
  const w = world({ far: ['far'] });
  w.text('far'); w.run(100); w.text('far'); w.run(300);
  check('text of a chat out of view still waits', w.of('far'), [1]);
}
{ // a socket that was replaced has nothing to say
  const w = world(), old = w.socket;
  old.dispatchEvent(Object.assign(new Event('close'), { code: 1013 }));
  w.ask('seen', 'acp_permission');
  check('a question from a connection that is closed is not shown', w.of('seen'), []);
}
console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
