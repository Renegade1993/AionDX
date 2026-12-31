'use strict';
// node patches/0027-live-connection/test-reconnect.js <stock asar extraction>
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const http = require('node:http');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { patchSocket, patchLanes } = require('./apply');
const { laneRecovery } = require('./lanes');
const assets = path.resolve(process.argv[2], 'out', 'renderer', 'assets');
const load = name => fs.readFileSync(path.join(assets, name), 'utf8');
const socket = patchSocket(load('index-S6lvnzMQ.js'));
const lane = patchLanes(load('MessageList-CZ_dOsHL.js'));
for (const source of [socket, lane]) {
  const check = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: source, encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr?.slice(-300));
}
function section(start, stop, source = socket) {
  const left = source.indexOf(start), right = source.indexOf(stop, left);
  assert.ok(left >= 0 && right > left, start);
  return source.slice(left, right);
}
// 0027-fast-streams hands live updates over in batches. It goes before this patch, so test both with and without it.
const batched = socket.includes('var __aiondxQ=[]');
const batches = batched ? section('var __aiondxQ=[]', '\n') + '\n' : '';
const functions = batches + section('const Dh="aionui:auth-unauthorized"', 'const sF=') +
  section('const hF=new Set(["REALTIME_AUTH_MISSING"', 'function Pv(') +
  section('const yF=1008,', '/**') +
  section('/*AIONDX-0027*/', 'function A$(');
// Keep the actual status effect, refresh request and unauthorized listener from the web UI.
const authEffect = section('function L2(e){return e?.id?', '},[p,m]),y.useEffect') + '},[p,m])};N2({});';

function client(api, host) {
  const page = new EventTarget();
  const context = {
    window: page, console: { debug() {}, error() {} }, Event, AbortController,
    Vr: () => false, aF: () => host, Pv: () => {}, mF: 'realtime.reconnected',
    En: null, Hs: null, Dv: false, ei: 0, ti: false, Bc: false,
    ...api,
  };
  vm.runInNewContext(functions, context);
  return context;
}

function clockTest() {
  let clock = 0;
  const sockets = [], timers = new Set();
  class Socket extends EventTarget {
    constructor() { super(); sockets.push(this); }
    open() { this.dispatchEvent(new Event('open')); }
    close(code = 1013) { this.dispatchEvent(Object.assign(new Event('close'), { code })); }
  }
  const api = {
    WebSocket: Socket, performance: { now: () => clock },
    setTimeout(fn, delay) { const task = { fn, delay }; timers.add(task); assert.equal(timers.size, 1); return task; },
    clearTimeout(task) { timers.delete(task); },
  };
  let told = 0, emptied = 0;
  const c = client({ ...api, Pv: name => { told += name === 'realtime.reconnected'; } });
  // The reload of 0027-fast-streams empties the list first. Only one reload may answer a reconnect.
  c.window.addEventListener('aiondx-reconnected', () => { emptied++; });
  c.Si();
  for (const base of [1000, 2000, 4000, 8000, 16000, 30000, 30000]) {
    const current = sockets.at(-1);
    current.open();
    clock += 1000;
    current.close();
    const count = sockets.length;
    c.Rv(); c.Si(); current.close();
    assert.equal(sockets.length, count);
    assert.equal(timers.size, 1);
    const [task] = timers;
    assert.ok(task.delay >= base * 0.95 && task.delay <= Math.min(30000, base * 1.05));
    timers.delete(task);
    clock += task.delay;
    task.fn();
    assert.equal(sockets.length, count + 1);
  }
  sockets.at(-1).open();
  assert.deepEqual([told, emptied], [7, 0]);
  clock += 30000;
  sockets.at(-1).close();
  assert.ok([...timers][0].delay <= 1050);
  c.window.dispatchEvent(new Event('pagehide'));
  c.Si(); c.Rv();
  assert.equal(timers.size, 0);
  console.log('PASS single timer, increasing delays, cap, stable reset and shutdown');
}

// R-223: the engine drops the connection and no close ever arrives. The window asks, gets no answer, and opens a new one by itself.
function silentTest() {
  let clock = 0, look = null, told = 0;
  const sockets = [], timers = new Set(), live = [];
  class Socket extends EventTarget {
    constructor() { super(); this.readyState = 0; this.sent = []; sockets.push(this); }
    open() { this.readyState = 1; this.dispatchEvent(new Event('open')); }
    send(text) { this.sent.push(JSON.parse(text).name); }
    close() { this.readyState = 2; }                       // the other end never answers: no close event
    say(name) { this.dispatchEvent(Object.assign(new Event('message'), { data: JSON.stringify({ name, data: {} }) })); }
  }
  const c = client({
    WebSocket: Socket, performance: { now: () => clock }, Date,
    setTimeout(fn, delay) { const task = { fn, delay }; timers.add(task); return task; }, clearTimeout(task) { timers.delete(task); },
    setInterval(fn, every) { assert.equal(look, null); assert.equal(every, 15000); look = fn; return 1; }, clearInterval() { look = null; },
    Pv: name => { told += name === 'realtime.reconnected'; }, console: { debug() {}, error() {}, warn() {} },
  });
  c.window.addEventListener('aiondx-live', () => live.push(c.window.__aiondxLive.live));
  const pass = seconds => { for (let s = 0; s < seconds; s += 15) { clock += 15000; look(); } };
  c.Si();
  const first = sockets[0];
  first.open();
  pass(15);
  assert.deepEqual(first.sent, []);                          // not quiet long enough to ask
  pass(15);
  assert.deepEqual(first.sent, ['ping']);
  first.say('pong');
  pass(15);
  assert.equal(sockets.length, 1);                           // a quiet connection that answers stays
  for (let i = 0; i < 20; i++) { first.say('message.stream'); pass(15); }
  assert.deepEqual(first.sent, ['ping']);                    // a busy one is never asked
  pass(15);
  assert.equal(first.sent.length, 2);                        // from here on it is dead
  pass(30);
  assert.equal(first.readyState, 2);
  assert.equal(timers.size, 1);
  const [task] = timers; timers.delete(task); task.fn();
  assert.equal(sockets.length, 2);
  first.say('message.stream');                               // a late piece of the old one is nobody's
  pass(45);                                                  // the new one doesn't come up either
  assert.equal(timers.size, 1);
  const [again] = timers; timers.delete(again); again.fn();
  sockets[2].open();
  assert.equal(told, 1);                                     // the chats are read again once
  assert.deepEqual(live, [true, false, true]);
  c.window.dispatchEvent(new Event('pagehide'));
  assert.equal(look, null);
  console.log('PASS a connection that died without a close is noticed and replaced, a quiet one is kept');
}

async function webTest() {
  const timers = new Set(), sockets = [];
  let refresh = false, signedIn = true, posts = 0, reads = 0;
  const c = client({
    document: {}, Vr: () => true, zs: () => null, Ma: false, me: () => ({}), P2: '/auth/status',
    y: { useState: v => [v, () => {}], useEffect: fn => fn(), useRef: current => ({ current }), useCallback: fn => fn },
    WebSocket: class extends EventTarget {
      constructor() { super(); sockets.push(this); }
      close() { this.dispatchEvent(Object.assign(new Event('close'), { code: 1008 })); }
    },
    fetch: async (url, request) => {
      if (url === '/api/auth/refresh' && request.method === 'POST') { posts++; return { ok: refresh }; }
      assert.equal(url, '/auth/status');
      reads++;
      return { ok: true, json: async () => ({ mode: 'password', authenticated: signedIn }) };
    },
    performance: { now: () => 0 },
    setTimeout(fn, delay) { const task = { fn, delay }; timers.add(task); assert.equal(timers.size, 1); return task; },
    clearTimeout(task) { timers.delete(task); },
  });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  vm.runInNewContext(authEffect, c);
  await settle();
  assert.equal(reads, 1);
  c.Si();
  for (const base of [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]) {
    const count = sockets.length;
    const current = sockets.at(-1);
    current.dispatchEvent(new Event('open'));
    refresh = count === 8;
    if (count === 7 || refresh) {
      const data = JSON.stringify({ name: 'realtime.error', data: { code: 'REALTIME_AUTH_EXPIRED' } });
      current.dispatchEvent(Object.assign(new Event('message'), { data }));
    } else current.close();
    c.Si();
    await settle();
    c.Si(); c.Rv();
    assert.equal(posts, count);
    assert.equal(reads, 1 + count - Number(refresh));
    assert.equal(sockets.length, count);
    assert.equal(timers.size, 1);
    const [task] = timers;
    assert.ok(task.delay >= base * 0.95 && task.delay <= Math.min(30000, base * 1.05));
    timers.delete(task);
    task.fn();
    assert.equal(sockets.length, count + 1);
  }
  // A successful refresh after a policy close must also wait for the timer.
  sockets.at(-1).close();
  await settle();
  const [retry] = timers;
  assert.ok(retry.delay >= 28500);
  timers.delete(retry);
  retry.fn();
  refresh = signedIn = false;
  sockets.at(-1).close();
  await settle();
  c.Si(); c.Rv();
  assert.equal(c.ti, true);
  assert.equal(timers.size, 0);
  assert.ok(socket.includes('D2()?.(),Mv(true))'));
  c.Mv(true);
  assert.equal(c.ti, false);
  assert.equal(timers.size, 1);
  assert.ok([...timers][0].delay <= 1050);
  console.log('PASS web refresh, passive status, auth error, signed out and explicit login');
}

async function serverTest() {
  const times = [];
  let pending = 0;
  const server = http.createServer();
  const clients = new Set();
  const api = {
    WebSocket, performance,
    setTimeout(fn, delay) {
      assert.equal(++pending, 1);
      return setTimeout(() => { pending--; fn(); }, delay);
    },
    clearTimeout(task) { pending--; clearTimeout(task); },
  };
  // The desktop retries three policy closes. The fourth connection stays open.
  server.on('upgrade', (req, stream) => {
    times.push(performance.now());
    clients.add(stream);
    stream.on('close', () => clients.delete(stream));
    stream.on('error', () => {});
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    stream.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    if (times.length === 4) return;
    const frame = Buffer.from([0x88, 2, 0, 0]);
    frame.writeUInt16BE(1008, 2);
    stream.end(frame);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const c = client(api, 'ws://127.0.0.1:' + server.address().port);
  try {
    c.Si();
    const deadline = Date.now() + 18000;
    while ((times.length < 4 || c.En?.readyState !== WebSocket.OPEN) && Date.now() < deadline)
      await new Promise(resolve => setTimeout(resolve, 80));
    assert.equal(c.En?.readyState, WebSocket.OPEN);
    assert.equal(c.ti, false);
    assert.equal(times.length, 4);
    assert.equal(pending, 0);
    const gaps = times.slice(1).map((at, i) => Math.round(at - times[i]));
    assert.ok(gaps[0] >= 900 && gaps[1] > gaps[0] && gaps[2] > gaps[1]);
    console.log('PASS real reconnect intervals (ms)', gaps.join(', '));
  } finally {
    c.window.dispatchEvent(new Event('pagehide'));
    for (const stream of clients) stream.destroy();
    server.close();
  }
}

// The least of React that the hook needs. Effects run once.
function fakeReact(cleanups) {
  return {
    useState: first => [first()],
    useLayoutEffect: fn => fn(),
    useEffect: fn => cleanups.push(fn()),
    Fragment: 'fragment',
    createElement: (type, props, child) => ({ type, key: props.key, child }),
    cloneElement: (element, props) => ({ ...element, ...props }),
  };
}
function emitter() {
  const listeners = new Set();
  return { listeners, on(fn) { listeners.add(fn); return () => listeners.delete(fn); }, emit: value => Promise.all(Array.from(listeners, fn => fn(value))) };
}
const merge = (_, saved, old) => saved.concat(old.filter(row => !saved.some(f => f.id === row.id)));
const key = row => row.type + ':' + (row.msg_id ?? row.id);
const nowhere = { current: null };

async function laneTest() {
  const reconnected = emitter(), turnCompleted = emitter(), cleanups = [], calls = [], rows = new Map();
  let active = 0;
  const recovery = laneRecovery(fakeReact(cleanups), { reconnected }, { turnCompleted }, async id => {
    calls.push(id);
    assert.equal(++active, 1);
    await new Promise(resolve => setTimeout(resolve, 3));
    active--;
    return { items: [{ id: 'known', conversation_id: id }, { id: 'new', conversation_id: id }] };
  }, null, row => row, merge, key);
  for (let id = 1; id <= 7; id++) {
    const before = ['older', 'known', 'in-flight'].map(name => ({ conversation_id: id, id: name }));
    recovery.useRecovery(id, before, update => rows.set(id, update(before)), () => {}, nowhere);
  }
  const jobs = reconnected.emit();
  cleanups.at(-1)();
  await jobs;
  assert.deepEqual(calls, [1, 2, 3, 4, 5, 6]);
  assert.equal(rows.size, 6);
  for (const [id, messages] of rows) {
    assert.ok(messages.every(row => row.conversation_id === id));
    assert.deepEqual(messages.map(row => row.id), ['older', 'known', 'new', 'in-flight']);
  }
  // A turn's end reads its own chat once more, and only after a reconnect.
  calls.length = 0;
  await turnCompleted.emit({ session_id: 2 });
  await turnCompleted.emit({ session_id: 2 });
  assert.deepEqual(calls, [2]);
  for (const cleanup of cleanups) cleanup?.();
  assert.equal(reconnected.listeners.size + turnCompleted.listeners.size, 0);
  console.log('PASS six serial lane refreshes, one more read at the end of a turn, history, concurrent rows and unmount');
}

async function rowsTest() {
  const reconnected = emitter(), turnCompleted = emitter();
  const text = (id, status, content, created_at) => ({ id, msg_id: id, conversation_id: 1, type: 'text', status, content: { content }, created_at });
  const call = (id, msg_id, created_at) => ({ id, msg_id, conversation_id: 1, type: 'tool_call', status: 'finish', content: { call_id: 'call' }, created_at });
  const saved = [text('answer', 'finish', 'Whole text', 1), call('call', 'call', 2), text('running', 'work', 'Saved', 4)];
  let rows = [text('answer', 'work', 'Text with a gap that is longer', 1), call('live', 'turn', 2),
    { id: 'card', conversation_id: 1, type: 'permission', content: {}, created_at: 3 }, text('running', 'work', 'Saved and more', 4)];
  let page = { oldestCursor: 'old', hasMoreBefore: false };
  // Like stock, keep the longer copy of a running text.
  const longer = (_, fresh, old) => merge(_, fresh, old).map(row => old.find(o => o.id === row.id && o.content.content?.length > row.content.content?.length) ?? row);
  const recovery = laneRecovery(fakeReact([]), { reconnected }, { turnCompleted },
    async () => ({ items: saved, oldest_cursor: 'older', newest_cursor: 'newest', has_more_before: true, has_more_after: false }),
    async () => ({ items: [], oldest_cursor: 'older', has_more_before: true }), row => row, longer, key);
  const row = recovery.useRecovery(1, rows, update => { rows = update(rows); }, update => { page = update(page); }, nowhere);
  await reconnected.emit();
  assert.deepEqual(rows.map(r => r.id), ['answer', 'call', 'card', 'running']);
  assert.equal(rows[0].content.content, 'Whole text');
  assert.equal(rows[3].content.content, 'Saved and more');
  // The saved tool step keeps the place of the live one.
  assert.equal(row(['call'], 'call', {}).key, 'live');
  assert.equal(row(['answer'], 'answer', {}).key, 'answer');
  // A group of steps keeps its place when earlier steps join it, and no key is given twice.
  assert.equal(row(['earlier', 'answer'], 'earlier', {}).key, 'earlier');
  assert.deepEqual([page.oldestCursor, page.hasMoreBefore, page.newestCursor], ['older', true, 'newest']);
  const late = (msg_id, content = {}) => recovery.late({ conversation_id: 1, type: 'text', msg_id, content });
  assert.deepEqual([late('answer'), late('running'), late('answer', { replace: true })], [true, false, false]);
  // One saved group holds the calls of two live rows. A message in the middle splits a running text.
  const group = (id, calls) => ({ id, conversation_id: 1, type: 'tool_group', content: calls.map(call_id => ({ call_id })), created_at: 1 });
  saved.splice(0, 9, group('x', ['x', 'y']), text('running', 'work', '12', 2), { ...text('note', 'finish', 'Wait', 3), position: 'right' });
  rows = [group('live1', ['x']), group('live2', ['y']), text('running', 'work', '12', 2), text('note', 'finish', 'Wait', 3), { ...text('more', 'work', '34', 4), msg_id: 'running' }];
  await reconnected.emit();
  assert.deepEqual(rows.map(r => r.id), ['x', 'running', 'note']);
  assert.equal(rows[1].content.content, '1234');
  // A live group can be ahead of its saved copy, and a live tip can come before the first row both have.
  saved.splice(0, 9, { id: 'tip', conversation_id: 1, type: 'tips', content: { content: 'Tip' }, created_at: 1 }, group('x', ['x']));
  rows = [{ id: 'old', conversation_id: 1, type: 'text', content: {}, created_at: 0 },
    { id: 'live tip', conversation_id: 1, type: 'tips', content: { content: 'Tip' }, created_at: 1 }, group('live', ['x', 'y'])];
  await reconnected.emit();
  assert.deepEqual(rows.map(r => r.id), ['old', 'tip', 'x', 'live+']);
  assert.deepEqual(rows.at(-1).content, [{ call_id: 'y' }]);
  // Also when both copies carry the same msg_id, and with a live tip that is older than its saved copy, or has no time.
  for (const created_at of [9, undefined]) {
    const tip = (id, at) => ({ id, conversation_id: 1, type: 'tips', content: { content: 'Tip' }, created_at: at });
    saved.splice(0, 9, tip('tip', 10), text('shared', 'finish', 'Text', 11), { ...group('x', ['x']), msg_id: 'one', created_at: 12 });
    rows = [text('old', 'finish', 'Old', 0), tip('live tip', created_at), text('shared', 'finish', 'Text', 11), { ...group('live', ['x', 'y']), msg_id: 'one', created_at: 12 }];
    await reconnected.emit();
    assert.deepEqual(rows.map(r => r.id), ['old', 'tip', 'shared', 'x', 'live+']);
    assert.equal(rows.at(-1).msg_id, 'live+');
  }
  console.log('PASS finished and running texts, tool steps, unsaved cards, late pieces and the page cursor');
}

// The page's own batches, list queue and merge around this patch's reload. React may show the updates outside a transition
// first, and then runs all of them again in their order. So look at both.
async function waitingPiecesTest() {
  const page = section('xt=[];function ae(', ',Cl=jo', lane), merges = section('function Se(e){', 'function qo(', lane);
  const joins = section('ZA=e=>e?.replace===!0', ',is=e=>typeof');
  const numbers = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => 'X' + (from + i) + ' ');
  for (const far of batched ? [false, true] : [false]) for (const status of ['work', 'finish']) {
    const what = (far ? 'out of sight' : 'in sight') + ', saved as ' + status;
    const reconnected = emitter(), turnCompleted = emitter(), tasks = new Set(), updates = [];
    let clock = 5000, transition = false, answer;
    const start = [{ id: 'live', msg_id: 'answer', conversation_id: 1, type: 'text', status: 'work', content: { content: numbers(1, 25).join('') }, created_at: 1 }];
    const setRows = change => { updates.push({ change, transition }); };
    const text = all => updates.filter(u => all || !u.transition).reduce((rows, u) => u.change(rows), start).map(row => row.content.content).join('|');
    const context = vm.createContext({
      console, performance: { now: () => clock }, Re: () => setRows, Hn: null, Wn: null, dxLanes: null,
      u: { useRef: current => ({ current }), useCallback: fn => fn, useEffect: fn => { fn(); } },
      __aiondxReact: { startTransition(fn) { const was = transition; transition = true; try { fn(); } finally { transition = was; } } },
      setTimeout(fn, delay = 0) { const task = { fn, at: clock + delay }; tasks.add(task); return task; },
      clearTimeout(task) { tasks.delete(task); },
    });
    context.window = context;
    const run = ms => {
      const end = clock + ms;
      for (let next; (next = [...tasks].filter(t => t.at <= end).sort((a, b) => a.at - b.at)[0]);) {
        tasks.delete(next); clock = Math.max(clock, next.at); next.fn();
      }
      clock = end;
    };
    const { add, recovery } = vm.runInContext(batches + 'const ' + joins + ';Hn=mta;Wn=Yxa;' + merges + ';const ' + page + ';(make => { dxLanes = make(sn, pe); return { add: jo(), recovery: dxLanes }; })', context)(
      (merge, key) => vm.runInContext('(' + laneRecovery + ')', context)(fakeReact([]), { reconnected }, { turnCompleted },
        () => new Promise(resolve => { answer = resolve; }), null, row => row, merge, key));
    recovery.useRecovery(1, start, setRows, () => {}, nowhere);
    const deliver = (name, content) => add({ id: content, msg_id: 'answer', conversation_id: 1, type: 'text', content: { content }, created_at: 2 });
    context.push = (from, to) => { for (const content of numbers(from, to)) batched ? context.send(content) : deliver('', content); };
    if (batched) context.send = content => vm.runInContext('__aiondxDispatch', context)((name, piece) => deliver(name, piece.content), 'message.stream', { conversation_id: 1, content });
    if (far) context.__aiondxOffscreen = new Set([1]);
    context.push(26, 27); run(100);
    assert.equal(text(true), numbers(1, 27).join(''), what);
    const reload = reconnected.emit();
    await new Promise(resolve => setImmediate(resolve));
    // These still wait when the read comes back, and the saved copy has them. Some are one step further than the others.
    context.push(28, 33); run(1); context.push(34, 40);
    answer({ items: [{ id: 'answer', msg_id: 'answer', conversation_id: 1, type: 'text', status, content: { content: numbers(1, 40).join('') }, created_at: 1 }] });
    await reload;
    for (const all of [false, true]) assert.equal(text(all), numbers(1, 40).join(''), what + ', at once');
    run(3000);
    assert.equal(text(true), numbers(1, 40).join(''), what + ', later');
    if (status === 'finish') continue;
    context.push(41, 45); run(3000);
    assert.equal(text(true), numbers(1, 45).join(''), what + ', and on');
  }
  console.log('PASS pieces that wait during a read show once, ' + (batched ? 'in sight and out of sight' : 'without batches'));
}

// The core has 560 rows, the window rows 1 to 60 and what came in during the disconnect.
async function pagesTest() {
  const row = (n, type = 'text') => ({ id: 'r' + n, msg_id: 'r' + n, conversation_id: 1, type, status: 'finish', position: 'left', content: { content: type === 'tips' ? 'Tip' : 'Row ' + n }, created_at: n });
  for (const [what, extra, type] of [
    ['a sent message and then a tip', [{ ...row(361), position: 'right' }, { ...row(362, 'tips'), id: 'live tip', msg_id: 'turn' }], () => 'text'],
    ['a page of nothing but tips', [], n => n > 360 ? 'tips' : 'text'],
  ]) {
    const reconnected = emitter(), saved = Array.from({ length: 560 }, (_, i) => row(i + 1, type(i + 1)));
    const page = end => ({ items: saved.slice(Math.max(0, end - 200), end), oldest_cursor: Math.max(0, end - 200), has_more_before: end > 200 });
    let rows = saved.slice(0, 60).concat(extra);
    const recovery = laneRecovery(fakeReact([]), { reconnected }, { turnCompleted: emitter() }, async () => page(560), async (id, { before }) => page(before), row => row, merge, key);
    recovery.useRecovery(1, rows, update => { rows = update(rows); }, () => {}, nowhere);
    await reconnected.emit();
    const shown = new Set(rows.map(r => r.id));
    assert.deepEqual(saved.filter(r => !shown.has(r.id)).map(r => r.id), [], what);
  }
  console.log('PASS no gap after a message sent during the disconnect, a tip, or a page of tips');
}

async function hungLaneTest() {
  const reconnected = emitter(), turnCompleted = emitter(), cleanups = [], calls = [], writes = [];
  let late, switched, deadline;
  const runtime = vm.runInNewContext('(' + laneRecovery + ')', {
    setTimeout(fn, delay) { assert.equal(delay, 15000); deadline = fn; return fn; },
    clearTimeout() {}, console,
  });
  const recovery = runtime(fakeReact(cleanups), { reconnected }, { turnCompleted }, async id => {
    calls.push(id);
    if (calls.length === 1) return new Promise(resolve => { late = resolve; });
    if (id === 3) return new Promise(resolve => { switched = resolve; });
    return { items: [{ id, conversation_id: id }] };
  }, null, row => row, (_, saved) => saved, row => row.id);
  for (const id of [1, 2, 3]) recovery.useRecovery(id, [], () => writes.push(id), () => {}, nowhere);
  const jobs = [...reconnected.listeners], all = reconnected.emit();
  await new Promise(resolve => setImmediate(resolve));
  deadline();
  await new Promise(resolve => setImmediate(resolve));
  cleanups.at(-1)();
  switched({ items: [{ id: 3 }] });
  await all;
  assert.deepEqual(calls, [1, 2, 3, 1]);
  assert.deepEqual(writes, [2, 1]);
  await Promise.all(jobs.slice(0, 2).map(fn => fn()));
  late({ items: [{ id: 1 }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(writes, [2, 1, 1, 2]);
  console.log('PASS hung lane, one retry at the end, later reconnect, switched and late results ignored');
}

// A chat whose turn has ended says at most once a minute in the log that an update came late, each chat for itself.
function lateLogTest() {
  let clock = 5;
  const lines = [];
  const context = {
    performance: { now: () => clock },
    Ao: { writeRendererLog: { invoke(line) { lines.push([line.message, line.data.conversation_id, line.data.stream_type]); return Promise.resolve(); } } },
  };
  vm.runInNewContext('const ' + section('dxLate=new Map,HAa=(e,t)=>{', ',WAa=') + ';globalThis.late=HAa', context);
  const said = (...what) => { assert.deepEqual(lines.splice(0), what.map(([chat, type]) => ['late_stream_ignored_for_runtime', chat, type])); };
  for (let i = 0; i < 9; i++) context.late('a', 'tool_call');
  context.late('b', 'content');
  said(['a', 'tool_call'], ['b', 'content']);
  clock += 59999;
  context.late('a', 'tool_call');
  said();
  clock += 1;
  context.late('a', 'content');
  context.late('a', 'content');
  said(['a', 'content']);
  console.log('PASS late updates: one line in the log per chat and minute');
}

(async () => { clockTest(); silentTest(); lateLogTest(); await webTest(); await laneTest(); await rowsTest(); await waitingPiecesTest(); await pagesTest(); await hungLaneTest(); await serverTest(); })()
  .catch(error => { console.error(error); process.exitCode = 1; });
