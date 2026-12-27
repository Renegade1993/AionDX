'use strict';
// node patches/0031-busy-team-page/test-page.js <folder with the patched app's out/, unpacked> [--without] [--part list|hide|own]
// The real page in headless Edge against a stand-in core, and the list's own queue by itself. The page must hold every window patch up to 0029;
// without 0031 the cases marked * fail (--without: checks that they do). Three parts, which can run side by side; listens on 127.0.0.1 only.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const { createHash } = require('node:crypto'), { spawn } = require('node:child_process');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = path.resolve(process.argv[2], 'out', 'renderer'), without = process.argv.includes('--without'), assets = path.join(root, 'assets');
const NEW = ['cut', 'tall', 'searches', 'place', 'first', 'twice', 'steps', 'double', 'open', 'clock', 'many', 'fields', 'undrawn', 'asleep', 'jump', 'fails', 'lease', 'same', 'own4', 'own1', 'ownask', 'sized', 'late', 'ends'];
const part = process.argv.includes('--part') ? process.argv[process.argv.indexOf('--part') + 1] : '';
let wrong = 0, count = 0;
const check = (id, what, ok, detail = '') => { const want = !(without && NEW.includes(id)); count++; if (!!ok !== want) wrong++; console.log((!!ok === want ? 'PASS  ' : 'FAIL  ') + (NEW.includes(id) ? '* ' : '  ') + what + (want ? '' : ' (not so without 0031)') + '   ' + detail); };

// ---- the list's own queue: a question isn't put behind the other updates, and an update that runs twice gives the same list
function queue() {
  const file = fs.readdirSync(assets).filter((n) => /^MessageList.*\.js$/.test(n)).map((n) => fs.readFileSync(path.join(assets, n), 'utf8')).find((t) => t.includes('dxLanes'));
  const from = /([\w$]+)=\[\];function [\w$]+\(e\)\{if\(e\.type==="acp_permission"/.exec(file), hook = /const ([\w$]+)=\(\)=>\{const e=([\w$]+)\(\),t=([\w$]+)\.useRef\(\[\]\)/.exec(file);
  const rest = /function dxInTurn[\s\S]*?\n}\n/.exec(file)?.[0] ?? '';
  const code = rest + 'const ' + file.slice(from.index, file.indexOf('},[r])}', hook.index) + 7) + ';return ' + hook[1];
  let low = false; const sets = [], how = [], timers = [], window = {}, fire = () => timers.splice(0).forEach((f) => f());
  window.__aionDxAdd = require('../0028-restored-card/apply.js').addQuestion;
  const react = { useRef: (current) => ({ current }), useCallback: (f) => f, useEffect() {} };
  const names = { [hook[2]]: () => (f) => { sets.push(f); how.push(low ? 'waits' : 'at once'); }, [hook[3]]: react, window, dxLanes: { late: () => false, queue() {} }, __aiondxReact: { startTransition(f) { low = true; f(); low = false; } }, setTimeout: (f) => timers.push(f), clearTimeout() {}, console };
  const push = Function(...Object.keys(names), code)(...Object.values(names))();
  const tool = (id, status) => ({ id, msg_id: id, conversation_id: 'c1', type: 'tool_call', content: { call_id: id, name: 'Bash', status } });
  const ask = { id: 'q1', msg_id: 'q1', conversation_id: 'c1', type: 'acp_permission', content: { tool_call: { tool_call_id: 'q1' }, options: [] } };
  push(tool('a', 'running')); fire(); fire();
  push(tool('b', 'running')); push(tool('a', 'completed')); push(ask); fire();
  check('first', 'a question is drawn before other updates that wait', how[0] === 'waits' && how.at(-1) === 'at once', 'a step ' + how[0] + ', the question ' + how.at(-1));
  // What the page does when a question overtakes updates that are still being drawn: it runs the question's over the list without them, and
  // then all of them in turn.
  const base = [tool('z', 'completed')], show = (l) => l.map((m) => m.id + ':' + (m.content.status ?? 'asks')).join(' ');
  const [step, ...more] = sets, question = more.at(-1);
  step(base); const ahead = show(question(base)), then = show(more.reduce((l, f) => f(l), step(base)));
  check('twice', 'a question that overtakes comes alone, and then everything is in its order', ahead === 'z:completed q1:asks' && then === 'z:completed a:completed b:running q1:asks', ahead + ' | ' + then);

  // older messages from the core: a step seen live has an id of the window's own, its saved copy the call's
  const merge = /function ([\w$]+)\(([\w$]+),([\w$]+)\)\{if\(!\3\.length\)return \2;.{0,400}?:\2\}/.exec(file)[0], key = /new Set\([\w$]+\.map\(([\w$]+)\)\)/.exec(merge)[1], sort = /\.length\?([\w$]+)\(\[\.\.\./.exec(merge)[1];
  const calls = /function dxCalls[\s\S]*?\n}\n/.exec(file)?.[0] ?? '';
  const older = Function(key, sort, calls + 'return ' + merge)((m) => m.type + ':' + m.msg_id, (l) => l);
  const live = (id, type, content) => ({ id: 'w-' + id, msg_id: 'turn', type, content }), saved = (id, type, content) => ({ id, msg_id: id, type, content });
  const here = [live('a', 'tool_call', { call_id: 'a' }), live('b', 'acp_tool_call', { update: { tool_call_id: 'b' } })];
  const page = [saved('t', 'text', { content: 'x' }), saved('0', 'tool_call', { call_id: '0' }), saved('a', 'tool_call', { call_id: 'a' }), saved('b', 'acp_tool_call', { update: { tool_call_id: 'b' } }), saved('g', 'tool_group', [{ call_id: 'a' }, { call_id: 'c' }])];
  const got = older(here, page).map((m) => m.id).join();
  // the newest message is the same one when the core's saved copy of it, which can have another id, takes its place
  const sameText = /function dxSameMessage.*/.exec(file)?.[0], same = sameText && Function(sameText + ';return dxSameMessage')(), by = (m) => m.msg_id ? m.type + ':' + m.msg_id : 'id:' + m.id;
  const mine = { id: 'w1', msg_id: 'm1', type: 'text' }, pairs = same && [[mine, { ...mine }], [mine, { ...mine, id: 's1' }], [mine, { ...mine, msg_id: 'm2' }], [mine, { id: 'w2', msg_id: 'm2', type: 'text' }], [{ id: 'a' }, { id: 'b' }], [undefined, mine]].map(([a, b]) => same(a, b, by));
  check('same', 'a message is the same one by its id or by the key the app goes by', pairs && pairs.join() === 'true,true,true,false,false,false', String(pairs));
  check('steps', 'a step that is shown isn\'t added again from an older page, everything else is', got === 't,0,g,w-a,w-b', got);
}

const START = Date.now() - 2e7, RUN = { state: 'running', can_send_message: false, has_task: true, is_processing: true, pending_confirmations: 0, turn_id: 't1', processing_started_at: Date.now() - 5000 };
let CHATS = [], db = {}, first = 50;
const row = (chat, i) => { const id = chat + 'old' + i, r = { id, msg_id: 'm' + id, conversation_id: chat, type: 'text', position: i % 2 ? 'left' : 'right', status: 'finish', hidden: false, created_at: START + i * 1000 };
  r.content = { content: i % 2 ? `**Done.** Point ${i} is checked:\n\n- first\n- second\n\nAll of it passes.` : `Message ${i}: please look at this.` }; return r; };
const cursor = (r) => 'v1.' + Buffer.from(JSON.stringify({ created_at: r.created_at, id: r.id })).toString('base64url');
const setUp = (chats, rows) => { CHATS = Array.from({ length: chats }, (_, i) => 'c' + (i + 1)); first = rows; db = Object.fromEntries(CHATS.map((c) => [c, Array.from({ length: 400 }, (_, i) => row(c, i))])); };
const messages = (chat, q) => { const all = db[chat], before = q.get('before'), at = before && JSON.parse(Buffer.from(before.slice(3), 'base64url')), late = at ? all.findIndex((r) => r.created_at > at.created_at || r.created_at === at.created_at && r.id >= at.id) : -1, end = late < 0 ? all.length : late;
  const n = before ? 50 : Math.max(+q.get('limit') || 50, first), items = all.slice(Math.max(0, end - n), end);
  return { items, oldest_cursor: items[0] ? cursor(items[0]) : null, newest_cursor: items.length ? cursor(items.at(-1)) : null, has_more_before: end > n, has_more_after: false }; };
const conv = (id) => ({ id, name: 'Chat ' + id, type: 'acp', created_at: START, updated_at: START, status: 'running', source: 'aionui', extra: { backend: 'claude', workspace: 'C:/work', agent_name: 'Claude', team_id: 'team1' }, model: null, runtime: RUN });
const answer = (p, q) => {
  const m = /^\/api\/conversations\/(c\d+)(\/.*)?$/.exec(p), ok = (data) => ({ success: true, data });
  const members = CHATS.map((id, i) => ({ slot_id: 'slot' + (i + 1), assistant_name: 'Claude', name: i ? 'Member ' + i : 'Lead', role: i ? 'teammate' : 'lead', conversation_id: id, assistant_backend: 'claude', backend: 'claude', model: 'default', status: 'active', pending_confirmations: 0, context_reset: { supported: false, availability: 'unsupported' } }));
  const team = { id: 'team1', name: 'Team', workspace: 'C:/work', workspace_mode: 'shared', leader_assistant_id: 'slot1', assistants: members, agents: members, created_at: START, updated_at: START };
  if (p === '/auth/status') return { mode: 'password', authenticated: true, user: { id: 'u1', username: 'tester' } };
  if (m && m[2] === '/messages') return ok(messages(m[1], q));
  if (m && !m[2]) return ok(conv(m[1]));
  if (m && /^\/confirmations/.test(m[2])) return ok([]);
  if (p === '/api/conversations') return ok({ items: CHATS.map(conv), total: CHATS.length, has_more: false });
  if (p === '/api/teams') return ok([team]);
  if (p === '/api/teams/team1') return ok(team);
  if (p === '/api/teams/team1/run-state') return ok({ session_generation: null, active_run: null, slot_work: [] });
  if (/^\/api\/teams\/team1\/(session|active-lease|agents\/.*\/attach)$/.test(p)) return ok(null);
  if (/^\/api\/settings|\/ensure$/.test(p)) return ok({});
  if (/\/(jobs|assistants|management|artifacts|mailbox|tasks|activity)$/.test(p)) return ok([]);
  return null;
};

// In the page: how often the whole page is searched for a question's buttons, and what the tests read.
function inPage() {
  try { localStorage.setItem('onboarding.openingGuideSeen_v1', 'true'); localStorage.setItem('aionui.dx.whatsnew.seen', '99.0.0'); } catch { /* no storage */ }
  window.__aionDxTips = false;   // first-run hints would lie over what is pressed
  window.searches = window.tipSearches = window.fieldSearches = window.boxSearches = 0;
  for (const [what, page] of [[Document.prototype, () => true], [Element.prototype, (e) => e === document.documentElement]]) { const real = what.querySelectorAll; what.querySelectorAll = function (s) { if (page(this) && String(s).includes('message-question-submit')) { if (/questionIsOpen/.test(Error().stack)) window.tipSearches++; else window.searches++; } if (page(this) && String(s).includes('_optionsFieldset_')) window.fieldSearches++; if (page(this) && /^\._title_\w+,/.test(s)) window.boxSearches++; return real.call(this, s); }; }
  window.lists = () => [...document.querySelectorAll('[data-testid=message-list-scroller]')];
  window.rows = (l) => [...l.querySelectorAll('[id^="message-"]')].map((e) => e.id);
  // up like a wheel to the top, then one row followed through every frame of the load
  window.older = async () => {
    const l = window.lists()[0], had = window.rows(l).length, wheel = () => l.dispatchEvent(new WheelEvent('wheel', { deltaY: -300, bubbles: true })), frame = () => new Promise((r) => requestAnimationFrame(r));
    wheel(); while (l.scrollTop > 460) { wheel(); l.scrollTop -= 300; await new Promise((r) => setTimeout(r, 25)); }
    if (l.scrollTop <= 160) { l.scrollTop = 300; await frame(); }   // the same place again would be no scroll
    wheel(); l.scrollTop = 100; await frame();
    const top = l.getBoundingClientRect().top, e = [...l.querySelectorAll('[id^="message-"]')].find((x) => x.getBoundingClientRect().bottom > top + 5), at = e.getBoundingClientRect().top;
    for (const end = performance.now() + 5000; performance.now() < end && window.rows(l).length <= had;) await frame();
    await new Promise((r) => setTimeout(r, 900));
    return e.isConnected ? Math.round(e.getBoundingClientRect().top - at) : 'gone';
  };
  // the same on a page so busy that it puts the older rows in only after a second or more: what is to happen 0.5 to 2 s after they came from the core comes first
  window.late = async () => {
    const real = window.setTimeout, l = window.lists()[0], had = window.rows(l).length; let early = true, sooner = 0;
    const seen = new MutationObserver(() => { if (window.rows(l).length > had) { early = false; seen.disconnect(); } }); seen.observe(l, { childList: true, subtree: true });
    window.setTimeout = function (f, ms, ...rest) { if (early && ms >= 500 && ms <= 2000 && /sizes|disconnect|requestAnimationFrame\(end\)/.test(String(f))) { sooner++; queueMicrotask(() => f(...rest)); return 0; } return real.call(window, f, ms, ...rest); };
    try { return [await window.older(), window.rows(l).length - had, sooner]; } finally { window.setTimeout = real; seen.disconnect(); }
  };
  window.twoPages = async () => {
    const l = window.lists()[0], frame = () => new Promise((r) => requestAnimationFrame(r)), first = window.older();
    const had = window.rows(l).length; for (const end = performance.now() + 8000; performance.now() < end && window.rows(l).length <= had;) await frame();
    await first.constructor.race([first, new Promise((r) => setTimeout(r, 60))]);
    const wheel = () => l.dispatchEvent(new WheelEvent('wheel', { deltaY: -300, bubbles: true }));
    wheel(); if (l.scrollTop <= 160) { l.scrollTop = 300; await frame(); } l.scrollTop = 120; await frame();
    const top = l.getBoundingClientRect().top, e = [...l.querySelectorAll('[id^="message-"]')].find((x) => x.getBoundingClientRect().bottom > top + 5), at = e.getBoundingClientRect().top, now = window.rows(l).length;
    for (const end = performance.now() + 5000; performance.now() < end && window.rows(l).length <= now;) await frame();
    await new Promise((r) => setTimeout(r, 900));
    window.said = [had, now, window.rows(l).length, Math.round(l.scrollTop)].join(' ');
    return window.rows(l).length <= now ? 'no second page (' + window.said + ')' : e.isConnected ? Math.round(e.getBoundingClientRect().top - at) : 'gone';
  };
}

// Chats far beside the window aren't drawn (hide). Twelve chats, 400 px each, in a window 1600 px wide.
async function hide(open, say, push, drop) {
  const p = await open(12, 60), lanes = "[...document.querySelectorAll('[data-slot-id]')]", off = lanes + '.map((e, i) => e.hasAttribute("hidden") ? i + 1 : 0).filter(Boolean)';
  await p.js(`{
    window.lane = (n) => document.querySelectorAll('[data-slot-id]')[n - 1]; window.list = (n) => lane(n).querySelector('[data-testid=message-list-scroller]'); window.bar = () => lane(1).parentElement;
    window.gap = (n) => Math.round(list(n).scrollHeight - list(n).clientHeight - list(n).scrollTop); window.frame = () => new Promise((r) => requestAnimationFrame(r));
    window.shown = (n) => { const b = bar().getBoundingClientRect(), r = lane(n).getBoundingClientRect(); return r.right > b.left + 1 && r.left < b.right - 1; };
    bar().style.scrollSnapType = 'none';   // the tests stop where they want to
    window.asked = []; const told = window.__aionDxOnAsk; window.__aionDxOnAsk = function (...a) { asked.push(JSON.stringify(a)); return told?.apply(this, a); };
    // goes there at once, and says for how many ms a chat in the window wasn't drawn, and how the chat looked in the first frame it was drawn in
    window.go = async (x, n) => { bar().scrollLeft = x; let blank = 0, first = null, was = performance.now(); for (const end = was + 1200; performance.now() < end;) { await frame(); const now = performance.now(), bad = [...document.querySelectorAll('[data-slot-id][hidden]')].some((e) => { const b = bar().getBoundingClientRect(), r = e.getBoundingClientRect(); return r.right > b.left + 1 && r.left < b.right - 1; }); if (bad) blank += now - was; else if (n && first === null) first = gap(n); was = now; } return { blank: Math.round(blank), first }; };
  } 0`);
  await p.js(`[...document.querySelectorAll('[data-testid="aiondx-whatsnew"] button')].find((b) => /^Got it$/.test(b.textContent.trim()))?.click()`);
  const slow = [], away = async (n) => { await p.js('document.activeElement?.blur(); bar().scrollLeft = 0'); const ok = await p.until(`lane(${n}).hidden === 'until-found'`, 10000); if (!ok) slow.push('line ' + /:(\d+):\d+\)?\s*$/m.exec(Error().stack.split('\n').slice(2).join('\n'))?.[1] + ' ' + await p.js(`(document.activeElement?.closest('[data-slot-id]') ? 'cursor ' + document.activeElement.tagName + ' ' : '') + getSelection().type + ' ' + ${off}.join()`)); return ok; }, atEnd = '1e6';
  await p.until(off + '.length > 4', 6000); await sleep(1500);
  const left = await p.js(off), near = await p.js(`${lanes}.filter((e) => e.hidden && e.getBoundingClientRect().left < bar().getBoundingClientRect().right + 400).length`);
  check('undrawn', 'chats far beside the window aren\'t drawn', left.length >= 5 && left.at(-1) === 12, 'not drawn: ' + left.join(' '));
  check('beside', 'the chat next to the visible ones is always ready', near === 0 && !left.includes(1), near + ' too close');
  check('width', 'a chat that isn\'t drawn keeps its width', await p.js(`${lanes}.every((e) => Math.abs(e.offsetWidth - 400) < 2)`));

  // it writes meanwhile
  for (let i = 0; i < 25; i++) { say('c12', 'Written out of view ' + i); await sleep(30); } await sleep(2500);
  const seen = await p.js(`go(${atEnd}, 12)`), last = await p.js(`[...list(12).querySelectorAll('.markdown-shadow')].map((e) => /Written out of view \\d+/.exec(e.shadowRoot.textContent)?.[0]).slice(-3).join()`);
  check('newest', 'a chat that wrote out of view is at its newest message when it comes into view', last.endsWith('Written out of view 24') && seen.first <= 2 && await p.js('gap(12)') <= 2, 'in its first frame ' + seen.first + ' px from the end, ' + await p.js('gap(12)') + ' after; ' + last);
  check('blank', 'after a jump across the whole team no chat is empty for longer than a moment', seen.blank <= 150, seen.blank + ' ms');

  // one the user had scrolled up
  const spot = `(() => { const l = list(12), top = l.getBoundingClientRect().top, e = window.held ||= [...l.querySelectorAll('[id^="message-"]')].find((x) => x.getBoundingClientRect().bottom > top + 5); return e.isConnected ? Math.round(e.getBoundingClientRect().top - top) : 'gone'; })()`;
  await p.js(`(async () => { const l = list(12); for (let i = 0; i < 4; i++) { l.dispatchEvent(new WheelEvent('wheel', { deltaY: -300, bubbles: true })); l.scrollTop -= 300; await frame(); await frame(); } })()`); await sleep(600);
  const was = await p.js(spot); await p.js('go(0)'); const gone = await away(12);
  for (let i = 0; i < 12; i++) { say('c12', 'While it is scrolled up ' + i); await sleep(40); } await sleep(1500);
  await p.js(`go(${atEnd}, 12)`); const now = await p.js(spot);
  check('stays', 'one the user had scrolled up is still at the same message', (gone || without) && Math.abs(now - was) <= 2 && await p.js('gap(12)') > 500, was + ' px and ' + now + ' px');
  await p.js('list(12).scrollTop = 1e7'); await p.js('go(0)'); await away(12);

  // the connection is lost and comes back while chats aren't drawn: one is at its end, one was scrolled up
  await p.js(`go(${atEnd})`); await p.js(`(async () => { const l = list(11); window.held = null; for (let i = 0; i < 4; i++) { l.dispatchEvent(new WheelEvent('wheel', { deltaY: -300, bubbles: true })); l.scrollTop -= 300; await frame(); await frame(); } })()`); await sleep(600);
  const spot11 = spot.replaceAll('list(12)', 'list(11)'), was11 = await p.js(spot11); await p.js('go(0)'); await away(12); const both = await away(11);
  const waiting = { ...row('c12', 0), id: 'c12waits', msg_id: 'c12waits', created_at: Date.now(), position: 'right', status: 'pending', content: { content: 'Not read by the agent yet' } };
  drop(); db.c12.push(waiting); for (const c of ['c11', 'c12']) say(c, 'Written while the connection was lost'); await sleep(6000);
  const asleep = await p.js('!!lane(11).hidden && !!lane(12).hidden'), marks = `list(12).querySelectorAll('[data-testid="message-status-badge"]').length`, unread = [await p.js(marks)]; await p.js(`go(${atEnd}, 12)`); await sleep(500);
  const came = await p.js(`[...list(12).querySelectorAll('.markdown-shadow')].some((e) => e.shadowRoot.textContent.includes('Written while the connection was lost'))`), now11 = await p.js(spot11);
  check('again', 'after a lost connection a chat that wasn\'t drawn has what it missed, and one scrolled up is still at its place', (both && asleep || without) && came && await p.js('gap(12)') <= 2 && Math.abs(now11 - was11) <= 4, (came ? 'all there' : 'missing') + ', ' + was11 + ' px and ' + now11 + ' px');
  unread.push(await p.js(marks)); await p.js('go(0)'); await away(12);
  waiting.status = 'finish'; push({ session_id: 'c12', status: 'finished', state: 'idle', turn_id: 't1' }, 'turn.completed'); await sleep(2500);
  unread.push(await p.js(marks)); const dark = await p.js('!!lane(12).hidden'); await p.js(`go(${atEnd})`); unread.push(await p.js(marks));
  check('unread', 'a message the agent hasn\'t read is marked in a chat that isn\'t drawn, and the mark goes there once it is read', (dark || without) && unread.join() === '1,1,0,0', unread.join(' '));
  await p.js('list(11).scrollTop = 1e7'); await p.js('go(0)'); await away(12);

  // a question
  const id = 'askfar', told = await p.js('asked.length');
  push({ conversation_id: 'c12', msg_id: id, turn_id: 't1', type: 'acp_permission', hidden: false, data: { session_id: 's1', tool_call: { tool_call_id: id, title: 'Bash ' + id, kind: 'execute', raw_input: { command: Array.from({ length: 30 }, (_, i) => 'echo line ' + i).join('\n') } }, options: [{ option_id: 'allow', name: 'Allow', kind: 'allow_once' }, { option_id: 'reject', name: 'Reject', kind: 'reject_once' }] } });
  const card = await p.until(`!!lane(12).querySelector('[data-testid="message-acp-permission-card"]')`, 5000), notice = await p.js('asked.length') - told, still = await p.js('lane(12).hasAttribute("hidden")');
  check('told', 'a question in a chat that isn\'t drawn is announced, and its card is in the page', card && notice > 0 && (still || without), notice + ' announced');
  await sleep(1200);
  const button = `[...lane(12).querySelectorAll('[data-testid^="message-acp-permission-option-allow"]')].at(-1)`;
  const at = await p.js(`(async () => { bar().scrollLeft = 1e6; for (const from = performance.now(); performance.now() - from < 3000; await frame()) { const b = ${button}, r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, top = document.elementFromPoint(x, y); if (r.width && (b === top || b.contains(top))) return { ms: Math.round(performance.now() - from), x, y }; } return null; })()`);
  await sleep(900); /* 0028 takes no press in a button's first 600 ms, and none from a pointer it slid under */ const spotNow = at && await p.js(`(() => { const r = ${button}.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (at) await p.press(spotNow.x, spotNow.y);
  const whole = await p.js(`(() => { const c = lane(12).querySelector('[data-testid="message-acp-permission-card"]').getBoundingClientRect(), l = list(12).getBoundingClientRect(); return c.height > 100 && c.top >= l.top - 1 && c.bottom <= l.bottom + 1; })()`);
  const answered = await p.until(`!!lane(12).querySelector('[data-testid="message-acp-permission-status"]')`, 5000);
  check('pressed', 'its button can be pressed as soon as the chat is in view', at && at.ms <= 400 && answered && whole, (at ? at.ms + ' ms' : 'never in view') + ', ' + (answered ? 'answered' : 'not answered') + ', ' + (whole ? 'whole in view' : 'cut off'));
  // the next one is scrolled in under a pointer that rests: 0028 holds a click in a button's first 600 ms there, and then lets it through
  await p.js('go(0)'); await away(12); await p.move(5, 5);
  push({ conversation_id: 'c12', msg_id: 'askrest', turn_id: 't1', type: 'acp_permission', hidden: false, data: { session_id: 's1', tool_call: { tool_call_id: 'askrest', title: 'Bash askrest', kind: 'execute', raw_input: { command: 'echo rest' } }, options: [{ option_id: 'allow', name: 'Allow', kind: 'allow_once' }, { option_id: 'reject', name: 'Reject', kind: 'reject_once' }] } });
  const mine = `[...lane(12).querySelectorAll('[data-testid="message-acp-permission-card"]')].find((c) => c.textContent.includes('askrest'))`, allow = `${mine}?.querySelector('[data-testid^="message-acp-permission-option-allow"]')`, done = `!!${mine}?.querySelector('[data-testid="message-acp-permission-status"]')`;
  await p.until('!!' + allow, 5000); await p.js(`go(${atEnd})`); await sleep(900);
  const rest = await p.js(`(() => { const r = ${allow}.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
  await p.js('go(0)'); await away(12); await p.move(5, 5); await p.move(rest.x, rest.y); await sleep(300); const unseen = await p.js('!!lane(12).hidden');
  const under = await p.js(`(async () => { bar().scrollLeft = 1e6; for (const from = performance.now(); performance.now() - from < 3000; await frame()) if (${allow}.contains(document.elementFromPoint(${rest.x}, ${rest.y}))) { window.under = performance.now(); window.clicks = []; window.addEventListener('click', () => window.clicks.push(Math.round(performance.now() - window.under)), { capture: true }); return true; } return false; })()`);
  await p.click(rest.x, rest.y); await sleep(1000); const early = await p.js(done);
  await p.click(rest.x, rest.y); const later = await p.until(done, 5000), pressed = await p.js('window.clicks ?? []');
  check('resting', 'a question scrolled in under a resting pointer takes no click in its first 0.6 s, and one after that', (unseen || without) && under && pressed[0] < 600 && !early && later, (under ? 'under the pointer' : 'never under the pointer') + ', at once ' + (early ? 'answered' : 'held') + ', later ' + (later ? 'answered' : 'not answered') + ', clicks after ' + pressed.join(' and ') + ' ms');
  await p.js('document.activeElement.blur()');

  // things that reach into a chat that isn't drawn
  await p.js('go(0)'); await away(12); const hid = await p.js(off);
  const jump = await p.js(`(async () => { const l = list(12), e = l.querySelectorAll('[id^="message-"]')[12]; e.scrollIntoView({ block: 'center' }); const drawn = !lane(12).hidden; await new Promise((r) => setTimeout(r, 1200)); const a = e.getBoundingClientRect(), b = l.getBoundingClientRect(); return { drawn, in: shown(12) && a.top < b.bottom && a.bottom > b.top }; })()`);
  check('jump', 'a jump to a message in a chat that isn\'t drawn arrives there', jump.drawn && jump.in && hid.includes(12), JSON.stringify(jump));
  await p.js('go(0)'); await away(12);
  const cursor = await p.js(`(async () => { const t = lane(12).querySelector('textarea'); t.focus({ preventScroll: true }); const got = document.activeElement === t; bar().scrollLeft = 0; await new Promise((r) => setTimeout(r, 6500)); return { got, kept: document.activeElement === t && !lane(12).hidden }; })()`);
  check('cursor', 'the cursor can go into such a chat, and stays there out of view', cursor.got && cursor.kept, JSON.stringify(cursor));
  await p.js('document.activeElement.blur()'); await away(12);
  const inner = await p.js(`(() => { const t = [...list(12).querySelectorAll('.markdown-shadow')].at(-1).shadowRoot.querySelector('p'); t.tabIndex = -1; t.focus({ preventScroll: true }); const got = t.getRootNode().activeElement === t; t.blur(); return got; })()`);
  check('inner', 'the cursor can go into a message\'s text there', inner); await away(12);
  const copy = await p.js(`(async () => { const n = ${lanes}.filter((e) => e.hidden).length, s = getSelection(); s.setBaseAndExtent(lane(2), 0, lane(12), 0); await new Promise((r) => setTimeout(r, 50)); const left = ${lanes}.filter((e, i) => i > 0 && i < 11 && e.hidden).length; await new Promise((r) => setTimeout(r, 2500)); const later = ${lanes}.filter((e, i) => i > 0 && i < 11 && e.hidden).length; s.removeAllRanges(); return [n, left, later]; })()`);
  check('copy', 'chats between the two ends of a selection are drawn, so that a copy has them', (copy[0] > 4 || without) && !copy[1] && !copy[2], copy.join(' then ')); await away(12);
  // inside one message: three clicks select a line of it. What a copy takes is what the selection says (the PC's own clipboard isn't touched)
  await p.js('go(1e6)'); const line = await p.js(`(() => { const e = [...list(12).querySelectorAll('.markdown-shadow')].at(-1).shadowRoot.querySelector('p'); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + 12, y: r.top + r.height / 2, text: e.textContent.trim() }; })()`);
  await p.press(line.x, line.y, 3); await p.js('document.activeElement.blur()');   // the click puts the cursor there as well, and that alone would keep the chat
  const taken = '[getSelection().toString().trim(), lane(12).contains(document.activeElement)]', [marked, held] = await p.js(taken);
  await p.js('go(0)'); await sleep(4000); const [after] = await p.js(taken), out = await p.js('!shown(12)');
  check('marked', 'text selected in one message can still be copied when its chat is far out of view', out && !held && marked === line.text && after === marked, JSON.stringify([line.text, marked, after, held, out]));
  await p.js('getSelection().removeAllRanges()'); await away(12);
  const texts = await p.js(`(() => { const e = [...list(12).querySelectorAll('.markdown-shadow')].at(-1).shadowRoot.querySelector('p'); return [!!e.textContent.trim(), list(12).scrollHeight > 1000, lane(12).querySelector('textarea').getClientRects().length > 0]; })()`);
  check('read', 'its texts and sizes can still be read', texts.every(Boolean), texts.join(' '));
  // the browser's own search tells of a match with this event before it shows it. A script can't start that search, and window.find shows nothing
  const search = await p.js(`(() => { const was = !!lane(12).hidden; [...list(12).querySelectorAll('[id^="message-"]')].at(-1).dispatchEvent(new Event('beforematch', { bubbles: true })); return { was, drawn: !lane(12).hidden }; })()`);
  check('found', 'a chat is drawn as soon as the browser\'s own search tells of a match in it', (search.was || without) && search.drawn, JSON.stringify(search));

  // sideways like a fast wheel, there and back
  await p.js('go(0)'); await away(12);
  const swipe = await p.js(`(async () => { let worst = 0, run = 0, was = performance.now(); for (const by of [90, -90]) for (let i = 0; i < 40; i++) { bar().scrollLeft += by; await frame(); const now = performance.now(), b = bar().getBoundingClientRect(); const bad = [...document.querySelectorAll('[data-slot-id][hidden]')].some((e) => { const r = e.getBoundingClientRect(); return r.right > b.left + 1 && r.left < b.right - 1; }); run = bad ? run + now - was : 0; worst = Math.max(worst, run); was = now; } return Math.round(worst); })()`);
  check('swipe', 'scrolling sideways quickly shows no empty chat', swipe <= 50, 'at most ' + swipe + ' ms');
  await p.js('go(0)'); await away(12); await p.wide(4900); await sleep(1500);
  check('wider', 'a window made wider shows every chat', (await p.js(off)).length === 0 && await p.js('shown(12)'), 'not drawn: ' + (await p.js(off)).length);
  await p.wide(1600); await p.js('bar().scrollLeft = 0'); const again = await away(12);

  // the leader's chat, the member tabs and the other views
  await p.js(`go(${atEnd})`); await p.until('lane(3).hidden', 5000); await sleep(1500);
  const front = await p.js(`[lane(1).dataset.role, lane(1).hidden, lane(3).hidden]`);
  check('leader', 'the leader\'s chat is drawn, however far away', front[0] === 'leader' && !front[1] && (front[2] || without), front.join(' '));
  await p.js('go(0)'); await away(12);
  await p.js(`document.querySelector('[data-testid="team-tab-slot12"]').click()`);
  const tab = await p.until('shown(12) && !lane(12).hidden && lane(12).getBoundingClientRect().right <= bar().getBoundingClientRect().right + 2', 4000);
  check('tab', 'a click on a member\'s tab brings its chat into view', tab);
  await p.js('go(0)'); await away(12);
  const view = (mode) => p.js(`document.querySelector('[data-testid="team-view-toggle-${mode}"]').click()`), saw = [];
  for (const mode of ['single', 'board']) {
    await view(mode); await sleep(1500);
    saw.push(await p.js(`[document.querySelectorAll('[data-slot-id]').length, document.querySelectorAll('[hidden="until-found"]').length, lists().filter((l) => l.offsetWidth > 100).length].join('/')`));
    await view('parallel'); await p.until('lists().length === 12', 8000); await sleep(1500);
    saw.push(await p.js(`${lanes}.filter((e, i) => shown(i + 1) && e.hidden).length`));
  }
  check('views', 'the single view shows its chat, and back beside each other all in view are drawn', /^0\/0\/[1-9]/.test(saw[0]) && saw[1] === 0 && /\/0\//.test(saw[2]) && saw[3] === 0, saw.join(' '));
  await p.js(`bar().style.scrollSnapType = 'none'; go(0)`); await away(12);

  {
  // no size container in a chat that isn't drawn, and it looks the same afterwards: a long line of code and an open card above someone who scrolled up
  await p.js(`go(${atEnd})`); await p.js('list(12).scrollTop = 1e7'); await sleep(300);
  say('c12', 'Some code:\n\n```\n' + 'a_long_line_'.repeat(40) + '\n```'); await sleep(300);
  push({ conversation_id: 'c12', msg_id: 'asksize', turn_id: 't1', type: 'acp_permission', hidden: false, data: { session_id: 's1', tool_call: { tool_call_id: 'asksize', title: 'Bash with a title long enough for a second line', kind: 'execute', raw_input: { command: 'echo ' + 'word '.repeat(60) } }, options: [{ option_id: 'allow', name: 'Allow', kind: 'allow_once' }, { option_id: 'reject', name: 'Reject', kind: 'reject_once' }] } });
  await p.until(`[...lane(12).querySelectorAll('[data-testid="message-acp-permission-card"]')].some((e) => e.textContent.includes('second line'))`, 5000);
  for (let i = 0; i < 25; i++) { say('c12', 'After the card ' + i); await sleep(30); } await p.until('gap(12) < 5', 4000); await sleep(800);
  await p.js(`(async () => { const l = list(12); for (let i = 0; i < 3; i++) { l.dispatchEvent(new WheelEvent('wheel', { deltaY: -200, bubbles: true })); l.scrollTop -= 200; await frame(); await frame(); } window.held = null; })()`); await sleep(600);
  // the roots of the messages' texts as well
  const sized = `(() => { const out = [], walk = (n) => { for (const e of n.querySelectorAll('*')) { const t = getComputedStyle(e).containerType; if (t && t !== 'normal') out.push(t); if (e.shadowRoot) walk(e.shadowRoot); } }; walk(lane(12)); return out.length; })()`;
  const looks = `(() => { const l = list(12), rows = [...l.querySelectorAll('[id^="message-"]')]; return { high: rows.map((e) => [e.id, Math.round(e.offsetHeight), Math.round(e.scrollWidth)].join(' ')), all: l.scrollHeight }; })()`;
  const before = [await p.js(sized), await p.js(looks), await p.js(spot)]; await p.js('go(0)'); const slept = await away(12);
  const during = [await p.js(sized), await p.js(looks)], off12 = await p.js('lane(12).hidden === "until-found"');
  const shown = await p.js(`(async () => { const b = bar(), t = performance.now(); b.scrollLeft = 1e6; await frame(); lane(12).getBoundingClientRect(); list(12).scrollHeight; await frame(); return Math.round(performance.now() - t); })()`); await sleep(1200);
  const after = [await p.js(sized), await p.js(looks), await p.js(spot)], other = (a, b) => a.high.filter((h, i) => h !== b.high[i]).length;
  check('sized', 'nothing in a chat that isn\'t drawn is a size container', slept && off12 && before[0] > 0 && during[0] === 0 && after[0] === before[0], `${before[0]}, then ${during[0]}, then ${after[0]}`);
  check('looks', 'it looks the same afterwards, and someone who scrolled up is at the same place', (slept || without) && !other(before[1], after[1]) && before[1].all === after[1].all && Math.abs(before[2] - after[2]) <= 2, `${other(before[1], during[1])} rows other meanwhile, ${other(before[1], after[1])} afterwards; ${before[1].all}, ${during[1].all}, ${after[1].all} px high; at ${before[2]} px and ${after[2]} px; shown after ${shown} ms`);
  }
  await p.js('list(12).scrollTop = 1e7; go(0)'); await away(12);

  // the look stops, or something in it fails
  const lease = await p.js(`(async () => { const far = window.__aionDxFar; if (!far) return null; for (let i = 0; i < 6 && !far.far.size; i++) await new Promise((r) => setTimeout(r, 500)); const n = far.far.size; far.pause?.(); await new Promise((r) => setTimeout(r, 4000)); const left = document.querySelectorAll('[data-slot-id][hidden]').length; far.go?.(); return [n, left]; })()`);
  check('lease', 'when the look stops, every chat is drawn again', lease && lease[0] > 4 && lease[1] === 0, JSON.stringify(lease));
  await away(12);
  const fails = await p.js(`(async () => { const n = document.querySelectorAll('[data-slot-id][hidden]').length, real = window.getSelection; window.getSelection = () => { throw Error('a fault for the test'); }; await new Promise((r) => setTimeout(r, 1500)); const left = document.querySelectorAll('[data-slot-id][hidden]').length; window.getSelection = real; await new Promise((r) => setTimeout(r, 2500)); return [n, left, document.querySelectorAll('[data-slot-id][hidden]').length]; })()`);
  check('fails', 'when the look fails, every chat is drawn, and stays so', again && fails[0] > 4 && fails[1] === 0 && fails[2] === 0, fails.join(' then '));
  check('asleep', 'the chat wasn\'t drawn before each of these cases', !slow.length, slow.join('; '));
  await p.close();
}

// The user's own message is the newest one, and older messages are read with a real mouse wheel.
async function own(open, say, push) {
  let sent = 0;
  // as the core tells of it; its saved copy has another id and the same msg_id
  const mine = (chat, content, status = 'finish') => { const id = chat + 'mine' + sent++; db[chat].push({ ...row(chat, 0), id: 'saved-' + id, msg_id: id, created_at: Date.now(), content: { content } }); push({ conversation_id: chat, msg_id: id, position: 'right', status, hidden: false, created_at: Date.now(), content }, 'message.userCreated'); return id; };
  // the chat is at its end, and that message is its last row
  const last = async (p, id, less = 1e9) => { const there = `rows(list()).at(-1) === 'message-${id}' && gap() < 5 && count() < ${less}`; if (!await p.until(there, 12000)) throw Error('not the last row: ' + id + ', ' + await p.js('rows(list()).at(-1) + " " + gap() + " " + count()')); await sleep(800); if (!await p.js(there)) throw Error('not the last row for long: ' + id); };
  const ready = (p) => p.js(`{ window.list = () => lists()[0]; window.gap = () => Math.round(list().scrollHeight - list().clientHeight - list().scrollTop); window.count = () => rows(list()).length;
    // the smallest distance from the end in any frame until then
    window.nearest = async (ms) => { let least = 1e9; for (const end = performance.now() + ms; performance.now() < end;) { await new Promise((r) => requestAnimationFrame(r)); least = Math.min(least, gap()); } return least; }; } 0`);
  // up with the wheel until older messages have come, and how near the end the chat was in the second after that
  const up = async (p) => {
    const [x, y, had] = await p.js('(() => { const r = list().getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, count()]; })()');
    let now = had; for (let i = 0; i < 400 && now < had + 30; i++) { await p.wheel(x, y, -240); await sleep(40); now = await p.js('count()'); }
    return { had, now, near: now >= had + 30 ? await p.js('nearest(1200)') : 'no older messages', left: await p.js('count()') };
  };
  const twice = async (p) => [await up(p), await up(p)], stayed = (l) => l.every((u) => u.near > 300 && u.left >= u.now), tell = (l) => l.map((u) => `${u.had} to ${u.now} rows, ${u.near} px from the end, then ${u.left} rows`).join('; ');

  let p = await open(4, 112); await ready(p);
  for (let i = 0; i < 12; i++) { say('c1', 'Short answer ' + i); await sleep(60); }
  await sleep(1500); await last(p, mine('c1', 'My newest one'), without ? 1e9 : 100);
  let l = await twice(p); check('own4', 'four chats: older messages come in twice while the newest is the user\'s own, and the reader stays', stayed(l), tell(l));
  // reading further up, then sending
  if (without) await up(p);
  const from = await p.js('gap()'); mine('c1', 'Sent while reading', 'pending');
  check('sent', 'a message sent from further up brings the chat to its end', await p.until('gap() < 5', 4000) && (from > 300 || without), 'from ' + from + ' px');
  say('c1', 'An answer at the end.\n\n' + Array.from({ length: 12 }, (_, i) => 'Paragraph ' + i).join('\n\n'));
  await sleep(1200); check('answer', 'a new answer at the end is followed', await p.js('gap()') < 5, await p.js('gap()') + ' px from the end');
  await p.close();

  // the core's saved copy takes the place of the message that was shown at once
  p = await open(1, 60); await ready(p); await last(p, mine('c1', 'My newest one', 'pending'));
  l = await twice(p); check('own1', 'one chat alone: the same', stayed(l), tell(l));
  if (!without) {
    const near = p.js('nearest(2500)'); await sleep(200); push({ session_id: 'c1', turn_id: 't1', status: 'finished', runtime: { ...RUN, state: 'idle', can_send_message: true, is_processing: false } }, 'turn.completed');
    const n = await near; check('saved', 'the reader stays when the core has saved the user\'s newest message', n > 300, n + ' px from the end');
  }
  await p.close();

  // the chat was cut right up to an open question: going to its card brings older messages in above it
  p = await open(4, 50); await ready(p);
  push({ conversation_id: 'c1', msg_id: 'ask1', turn_id: 't1', type: 'acp_permission', hidden: false, data: { session_id: 's1', tool_call: { tool_call_id: 'ask1', title: 'Bash', kind: 'execute', raw_input: { command: 'echo' } }, options: [{ option_id: 'allow', name: 'Allow', kind: 'allow_once' }, { option_id: 'reject', name: 'Reject', kind: 'reject_once' }] } });
  await p.until(`!!document.querySelector('[data-testid="message-acp-permission-card"]')`, 5000); await sleep(600);
  let id; for (let i = 0; i < 75; i++) { id = mine('c1', 'While it is open ' + i); await sleep(40); } await last(p, id);
  const top = await p.js(`!!document.getElementById(rows(list())[0]).querySelector('[data-testid="message-acp-permission-card"]')`), had = await p.js('count()');
  // the middle of its Allow, when that is in view
  const allow = () => p.js(`(() => { const e = list().querySelector('[data-testid^="message-acp-permission-option-allow"]'), r = e && e.getBoundingClientRect(), l = list().getBoundingClientRect(); return r && r.top > l.top && r.bottom < l.bottom ? [r.left + r.width / 2, r.top + r.height / 2] : null; })()`);
  const [x, y] = await p.js('(() => { const r = list().getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()');
  for (let i = 0; i < 400 && !await allow(); i++) { await p.wheel(x, y, -240); await sleep(40); }
  await sleep(1500); const at = await allow(), now = await p.js('count()'); if (at) await p.press(...at);
  const took = !!at && await p.until(`!!document.querySelector('[data-testid="message-acp-permission-status"]')`, 4000);
  check('ownask', 'with the wheel to a question that is the first row: 1.5 s later it is still in view, and one press answers it', top && took, `${top ? '' : 'not the first row, '}${had} to ${now} rows, ${at ? 'in view' : 'not in view'}, ${took ? 'answered' : 'not answered'}, ${await p.js('gap()')} px from the end`);
  await p.close();
}

async function page() {
  const sockets = new Set(), TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2' };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x'), send = (code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };
    if (/^\/(api|auth)\//.test(url.pathname)) { const b = answer(url.pathname, url.searchParams); return b ? send(200, JSON.stringify(b)) : send(404, '{"success":false}'); }
    const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname);
    if (url.pathname === '/sw.js' || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(404, '');
    let data = fs.readFileSync(file);
    if (file.endsWith('index.html')) data = data.toString('utf8').replace(/<meta[^>]+http-equiv="Content-Security-Policy"[^>]*>/i, '');   // the page's script rule belongs to the app's own window
    return send(200, data, TYPES[path.extname(file)] ?? 'application/octet-stream');
  });
  server.on('upgrade', (req, s) => { s.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64') + '\r\n\r\n'); sockets.add(s); s.on('data', () => {}).on('error', () => {}).on('close', () => sockets.delete(s)); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const push = (data, name = 'message.stream') => { const t = Buffer.from(JSON.stringify({ name, data })), h = t.length < 126 ? Buffer.from([0x81, t.length]) : Buffer.from([0x81, 126, t.length >> 8, t.length & 255]); for (const s of sockets) s.write(Buffer.concat([h, t])); };
  let said = 0;
  const say = (chat, content) => { const id = chat + 'new' + said++; db[chat].push({ ...row(chat, 1), id, msg_id: id, created_at: Date.now(), content: { content } }); push({ conversation_id: chat, msg_id: id, turn_id: 't1', type: 'content', hidden: false, data: { content } }); };
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-0031-page-'));
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio', '--user-data-dir=' + profile, '--remote-debugging-port=0', '--window-size=1600,900', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let ws, send = () => Promise.resolve();
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 300 && !fs.existsSync(portFile); i++) await sleep(100);
    await sleep(100);
    const [port, route] = fs.readFileSync(portFile, 'utf8').split('\n').map((l) => l.trim());
    ws = new WebSocket('ws://127.0.0.1:' + port + route);
    await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(Error('Edge does not answer')); });
    let id = 0; const calls = new Map();
    ws.onmessage = ({ data }) => { const m = JSON.parse(data), c = calls.get(m.id); if (!c) return; calls.delete(m.id); if (m.error) c[1](Error(m.error.message)); else c[0](m.result); };
    send = (method, params = {}, sessionId) => new Promise((...c) => { calls.set(++id, c); ws.send(JSON.stringify({ id, method, params, sessionId })); });
    const open = async (chats, rows, behind = 0) => {
      setUp(chats, rows);
      const { targetId } = await send('Target.createTarget', { url: 'about:blank', newWindow: true, width: 1600, height: 900 }), { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      const js = async (expression) => { const { result, exceptionDetails: d } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId); if (d) throw Error(d.exception?.description ?? d.text); return result.value; };
      const until = async (expression, ms) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) { try { if (await js(expression)) return true; } catch { /* loading */ } } return false; };
      await send('Page.enable', {}, sessionId);
      await send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + inPage + ')()' }, sessionId);
      if (behind) await send('Page.addScriptToEvaluateOnNewDocument', { source: `{ const now = Date.now; Date.now = () => now() - ${behind}; }` }, sessionId);
      await send('Page.navigate', { url: base + '/#/team/team1' }, sessionId);
      if (!await until(`lists().length === ${chats} && lists().every((l) => rows(l).length >= 40)`, 60000)) throw Error('the chats did not come: ' + await js('document.body.innerText.slice(0, 300)'));
      await sleep(2500);
      // by the page's own clock: on a busy PC the asking takes time as well
      const rate = async (what, run) => { const now = `[${what}, performance.now()]`, [n, at] = await js(now); await run(); const [m, end] = await js(now); return (m - n) / (end - at) * 1000; };
      const press = async (x, y, times = 1) => { for (const from of [9, 0]) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x - from, y }, sessionId); await sleep(150); for (let clickCount = 1; clickCount <= times; clickCount++) for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount }, sessionId); };
      const wide = (width) => send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
      const move = (x, y) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, sessionId), click = async (x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }, sessionId); };   // a click with no move before it
      const wheel = (x, y, deltaY) => send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY }, sessionId);
      return { js, until, rate, wheel, press, move, click, wide, close: () => send('Target.closeTarget', { targetId }) };
    };
    if (part === 'own') { await own(open, say, push); return; }
    if (part !== 'list') await hide(open, say, push, () => { for (const s of sockets) s.destroy(); });
    if (part === 'hide') return;
    if (!part) await own(open, say, push);
    const count = 'rows(lists()[0]).length', newest = (n) => `[...lists()[0].querySelectorAll('.markdown-shadow')].at(-1).shadowRoot.textContent.includes(${JSON.stringify(n)})`;

    let p = await open(4, 112);
    // the tips look for an open question by themselves, every 0.7 s (patch 0001); this patch doesn't touch that
    const t0 = await p.js('tipSearches'), s = await p.rate('searches', () => sleep(3000)), tips = await p.js('tipSearches') - t0;
    check('searches', 'the page is looked over for a question\'s buttons about once a second', s <= 1.7, s.toFixed(1) + ' times a second, and ' + tips + ' times in all for the tips');
    await p.js(`{ const l = lists()[0]; l._dxHold = { disconnect() { (window.cutAt ||= []).push(rows(l).length); } }; } 0`);   // as if a place were kept at this moment
    const f0 = await p.js('fieldSearches'), boxes = await p.rate('boxSearches', async () => { for (let i = 0; i < 12; i++) { say('c1', 'Short answer ' + i); await sleep(120); } });
    check('none', 'with no question in the page nobody looks for open cards, and for their texts about once a second', await p.js('fieldSearches') === f0 && boxes <= 1.7, await p.js('fieldSearches') - f0 + ' times, and ' + boxes.toFixed(1) + ' times a second');
    await p.until(count + ' < 100', 4000);
    const left = await p.js(count), high = await p.js('lists()[0].scrollHeight / lists()[0].clientHeight');
    check('cut', 'four chats side by side: one of 120 messages keeps its newest', left < 100 && left >= 40, left + ' rows');
    const cutAt = await p.js('window.cutAt ?? []');
    check('ends', 'a place still kept from older messages is let go before the chat is cut', cutAt.length === 1 && cutAt[0] >= 100, 'let go at ' + (cutAt.join(', ') || 'no') + ' rows');
    check('fill', 'what is left fills the chat at least twice', high >= 2, high.toFixed(1) + ' times its height');
    check('end', 'the newest message is still there', await p.js(newest('Short answer 11')));
    const seen = new Set(await p.js('rows(lists()[0])')), moved = [];
    for (let i = 0; i < 4; i++) { moved.push(await p.js('older()')); const now = await p.js('rows(lists()[0])'); if (new Set(now).size !== now.length) seen.add('twice'); now.forEach((r) => seen.add(r)); }
    const old = [...seen].map((r) => /^message-c1old(\d+)$/.exec(r)?.[1]).filter(Boolean).map(Number).sort((a, b) => a - b);
    check('all', 'scrolling up brings back every older message, none twice', !seen.has('twice') && old[0] <= 200 && old.at(-1) === 399 && old.length === 400 - old[0], old.length + ' older messages from ' + old[0]);
    check('place', 'the reader\'s row stays where it is while older messages load', moved.every((m) => Math.abs(m) <= 4), 'moved by ' + moved.join(', ') + ' px');
    const away = await p.js(count); for (let i = 0; i < 4; i++) { say('c1', 'While reading ' + i); await sleep(150); } await sleep(700);
    check('reading', 'nothing is dropped while the user reads further up', await p.js(count) >= away, away + ' rows and ' + await p.js(count));
    await p.close();

    // steps seen live, under an id of the window's own; the core has them under the call's
    p = await open(4, 100);
    for (let i = 0; i < 40; i++) {
      const call = 'c1call' + i, data = { call_id: call, name: 'Bash', args: { command: 'echo ' + call, description: 'Says ' + call } };
      db.c1.push({ id: call, msg_id: call, conversation_id: 'c1', type: 'tool_call', position: 'left', status: 'finish', hidden: false, created_at: Date.now() - 1500, content: { ...data, status: 'completed', output: call } });
      push({ conversation_id: 'c1', msg_id: 't1', turn_id: 't1', type: 'tool_call', hidden: false, data: { ...data, status: 'completed', output: call } });
      say('c1', 'After ' + call); await sleep(60);
    }
    await p.until(count + ' < 100', 4000);
    // two loads, the second as soon as the first is there
    const held = await p.js('twoPages()');
    check('double', 'the reader stays in place when a second page follows the first at once', typeof held === 'number' && Math.abs(held) <= 4, 'moved by ' + held + ' px');
    const late = await p.js('late()');
    check('late', 'nor does the reader\'s row move when a busy page puts the older messages in late', Math.abs(late[0]) <= 4 && late[1] >= 20, `moved by ${late[0]} px, ${late[1]} more rows, ${late[2]} times ended before that`);
    await p.close();

    // a browser whose clock is behind the core's: what is cut comes back whole all the same
    p = await open(4, 100, 30000);
    for (let i = 0; i < 130; i++) { say('c1', 'Clock ' + i + '.'); await sleep(30); }
    await p.until(count + ' < 130', 6000); await sleep(500);
    const kept = await p.js(count), texts = `[...lists()[0].querySelectorAll('.markdown-shadow')].map((e) => /Clock (\\d+)\\./.exec(e.shadowRoot.textContent)?.[1]).filter(Boolean).map(Number)`;
    for (let i = 0; i < 4 && (await p.js(texts))[0] !== 0; i++) await p.js('older()');
    const all = await p.js(texts), gone = Array.from({ length: 130 }, (_, i) => i).filter((i) => !all.includes(i));
    check('clock', 'nothing is missing when the page\'s clock is 30 seconds behind the core\'s', kept < 130 && !gone.length && all.length === 130, kept + ' rows kept, then ' + all.length + ' of 130, missing ' + gone.length);
    await p.close();

    // an open question isn't in any older page
    const ask = (id) => push({ conversation_id: 'c1', msg_id: id, turn_id: 't1', type: 'acp_permission', hidden: false, data: { session_id: 's1', tool_call: { tool_call_id: id, title: 'Bash ' + id, kind: 'execute', raw_input: { command: 'echo ' + id } }, options: [{ option_id: 'allow', name: 'Allow', kind: 'allow_once' }, { option_id: 'reject', name: 'Reject', kind: 'reject_once' }] } });
    const cards = `document.querySelectorAll('[data-testid="message-acp-permission-card"]').length`;
    p = await open(4, 90);
    ask('ask1'); await p.until(cards + ' === 1', 5000); await sleep(1500);
    const f = await p.rate('fieldSearches', async () => { for (let i = 0; i < 30; i++) { say('c2', 'Beside it ' + i); await sleep(100); } });
    check('fields', 'open cards are looked for all over the page about once a second', f > 0.2 && f <= 1.7, f.toFixed(1) + ' times a second');
    for (let i = 0; i < 110; i++) { say('c1', 'While it is open ' + i); await sleep(40); } await sleep(1500);
    check('open', 'an open question stays, however much comes after it', await p.js(cards) === 1, await p.js(count) + ' rows');
    for (let i = 0; i < 330; i++) { say('c1', 'Still open ' + i); await sleep(25); }
    await p.until(`rows(lists()[0]).length < 250 && ${newest('Still open 329')}`, 60000);
    const many = await p.js(count); check('many', 'from 400 messages the chat is cut and the open question stays', many < 250 && await p.js(cards) === 1, many + ' rows, ' + await p.js(cards) + ' card');
    await p.close();

    // an answered one is like any other message
    p = await open(4, 90);
    ask('ask2'); await p.until(cards + ' === 1', 5000); await sleep(900);
    await p.js(`document.querySelector('[data-testid^="message-acp-permission-option-allow"]').click()`);
    const answered = await p.until(`!!document.querySelector('[data-testid="message-acp-permission-status"]')`, 5000);
    for (let i = 0; i < 110; i++) { say('c1', 'After the answer ' + i); await sleep(30); } await p.until(count + ' < 130', 5000);
    const after = await p.js(count); check('answered', 'an answered question doesn\'t keep a chat long', answered && after < 130, after + ' rows, ' + (answered ? 'answered' : 'not answered'));
    await p.close();

    p = await open(4, 90);
    // the 120 are reached by a message higher than the 80 px within which a chat counts as at its end, and nothing comes after it
    for (let i = 0; i < 29; i++) { say('c1', 'Short answer ' + i); await sleep(60); }
    await sleep(1200); say('c1', 'A long answer.\n\n' + Array.from({ length: 30 }, (_, i) => 'Paragraph ' + i).join('\n\n'));
    await p.until(count + ' < 100', 4000);
    const tall = await p.js(count); check('tall', 'a chat whose newest message is a long one is cut as well', tall < 100, tall + ' rows');
    await p.close();

    p = await open(2, 125);
    for (let i = 0; i < 6; i++) { say('c1', 'Short answer ' + i); await sleep(120); } await sleep(1500);
    const two = await p.js(count); check('two', 'two chats side by side keep up to 200, as before', two >= 125, two + ' rows');
    await p.close();
  } finally {
    await Promise.race([send('Browser.close').catch(() => {}), sleep(3000)]); ws?.close(); for (const s of sockets) s.destroy(); server.close();
    if (edge.exitCode === null) await Promise.race([new Promise((r) => edge.once('exit', r)), sleep(5000)]);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* the browser still holds it */ }
  }
}
(async () => { if (part !== 'hide' && part !== 'own') queue(); await page(); console.log(`${count - wrong} of ${count} as expected`); process.exit(wrong ? 1 : 0); })().catch((e) => { console.error(e); process.exit(1); });
