#!/usr/bin/env node
/**
 * AionDX patch 0031-busy-team-page: a team page with several chats at work asks less of the processor.
 *
 *   node patches/0031-busy-team-page/apply.js <extracted-asar-root> [--check] [--only limits,older,searches,cards,hide]
 *
 * Runs after 0013, 0027-live-connection and 0028-restored-card: it edits what those three wrote into the message list. PATCH.md has the
 * five changes and their measurements; each can be taken out alone by removing its entry from CHANGES.
 *
 * Every anchor must match exactly once, or nothing is written and the exit code is 1. A second run changes nothing.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ID = '[A-Za-z_$][\\w$]*';

function once(text, re, what, put) {
  const n = [...text.matchAll(new RegExp(re.source, 'g'))].length;
  if (n !== 1) throw new Error(what + ': ' + n + ' matches instead of 1');
  return text.replace(re, put);
}
/** A function's text, the same whatever line endings this file was checked out with. */
const source = (f) => f.toString().replace(/\r\n/g, '\n');
const has = (text, part, what) => { const n = text.split(part).length - 1; if (n !== 1) throw new Error(what + ': ' + n + ' matches instead of 1'); return part; };
const swap = (text, from, to, what) => text.replace(has(text, from, what), () => to);

/** How many of a chat's newest messages stay in the page, or 0 to leave it as it is. `rows` are the drawn rows, each made of one or more messages. Runs in the page. */
function keepNewest(messages, rows, scroller, content, off, open) {
  const side = document.querySelectorAll('[data-slot-id]').length > 2, from = off ? 100 : side ? 120 : 200, least = off || side ? 60 : 100;
  if (messages.length < from) return 0;
  // Enough to fill the chat three times over, so that there is always something to scroll up through; the older ones are read again from there.
  let keep = 100;
  if (content && content.children.length === rows.length + 2) {
    let high = 0, i = rows.length, at = -1;
    while (i > 0 && (high < scroller.clientHeight * 3 || at < 0)) {
      i--;
      high += content.children[i + 1].offsetHeight;
      const first = rows[i].sourceMessageIds ? rows[i].sourceMessageIds[0] : rows[i].id;
      at = messages.findIndex((m) => m.id === first);
    }
    keep = Math.max(least, at < 0 ? messages.length : messages.length - at);
  }
  keep = Math.min(keep, 150);
  // An open question is in no older page: it can't be read again, so it stays, up to 400 messages with all that came after it.
  const asked = messages.findIndex((m) => open.has(m.id));
  if (asked >= 0 && messages.length < 400) keep = Math.max(keep, messages.length - asked);
  return messages.length < 200 && keep > messages.length - 40 || keep >= messages.length ? 0 : keep;
}

/** The ids of the questions that still have their buttons. One whose card isn't found counts as open. Runs in the page. */
function openQuestions(messages, rows, content) {
  const drawn = content && content.children.length === rows.length + 2, open = new Set();
  for (const m of messages) {
    if (!/^(acp_permission|ask|permission)$/.test(m.type)) continue;
    const i = drawn ? rows.findIndex((row) => row.id === m.id || (row.sourceMessageIds || []).includes(m.id)) : -1;
    if (i < 0 || content.children[i + 1].querySelector('[data-testid*="permission-option-"],[data-testid="message-question-submit"]')) open.add(m.id);
  }
  return open;
}

/**
 * By how many milliseconds the core's clock may be ahead of this page's, or null while that isn't known. A message seen live has the page's
 * time, its saved copy the core's. The app's own window runs on the core's PC; a browser reads the time of an answer, once a minute. Runs in the page.
 */
function coreAhead() {
  if (window.electronAPI || location.protocol === 'file:') return 0;
  const k = coreAhead.known ||= { at: -1e9, by: null }, sent = Date.now();
  if (performance.now() - k.at > 6e4) {
    k.at = performance.now();
    fetch('/auth/status', { cache: 'no-store' }).then((answer) => {
      const at = Date.parse(answer.headers.get('date'));
      if (at) k.by = Math.max(0, at + 1000 - sent);   // it has whole seconds
    }).catch(() => {});
  }
  return k.by;
}

/** The elements of one kind that are in the page: noted as they come, looked for all over once a second. Runs in the page. */
function keepTrack(selector) {
  const found = new Set();
  let all = -1e9;
  const take = (n) => { if (n.nodeType !== 1) return; if (n.matches(selector)) found.add(n); for (const e of n.querySelectorAll(selector)) found.add(e); };
  new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) take(n); }).observe(document.documentElement, { childList: true, subtree: true });
  return () => {
    const now = performance.now();
    if (now - all >= 1000) { all = now; take(document.documentElement); }
    for (const e of found) if (!e.isConnected || !e.matches(selector)) found.delete(e);
    return found;
  };
}

/**
 * While older messages are being added above, the reader's place stays where it is: a few rows from the top of the view are followed, and what
 * they move by within the chat is scrolled along, also when a message takes its full height a moment after it was drawn. Runs in the page.
 */
function holdPlace(scroller, content, reloads) {
  if (scroller._dxHold) scroller._dxHold.disconnect();   // the last page's: two of them would each scroll by what the next one adds
  const from = (e) => e.getBoundingClientRect().top - content.getBoundingClientRect().top;
  const top = scroller.getBoundingClientRect().top, marks = [];
  for (const e of content.children) if (e.id !== '' || e.querySelector('[id^="message-"]')) { if (e.getBoundingClientRect().bottom > top && marks.push([e, from(e)]) === 6) break; }
  const before = reloads();
  let turn = 0, moved = false;
  const follow = () => {
    // a chat read again after a reconnect has its place kept by patch 0027-live-connection
    if (reloads() !== before) { sizes.disconnect(); return; }
    // the first of them that is still there: the top ones can join the messages that came before them
    const mark = marks.find(([e]) => e.isConnected), by = mark && scroller.isConnected ? from(mark[0]) - mark[1] : 0;
    if (Math.abs(by) < 1) return;
    scroller.scrollTop += by;
    for (const m of marks) if (m[0].isConnected) m[1] = from(m[0]);
    if (turn) { moved = true; rest(); }
  };
  // Told of a new height before it is painted. The app's own ResizeObserver answers a frame late, which would show the wrong place for a moment.
  const Sizes = window.__AionSafeResizeObserver__ ? Object.getPrototypeOf(ResizeObserver) : ResizeObserver;
  const sizes = scroller._dxHold = new Sizes(follow);
  sizes.observe(content);
  // Called once the older messages have come. A busy page can draw them much later, so the 0.7 s begin with what they move, and again with every
  // further move; the two frames let through what was put in but not laid out yet. If nothing moves at all, it ends after 6 s.
  const rest = () => { const mine = ++turn, end = () => { if (mine === turn) sizes.disconnect(); }; setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(end)), moved ? 700 : 6000); };
  return rest;
}

/**
 * Whether two messages are the same one: by id, or by the key the app itself goes by, because the core's saved copy of a message can have another
 * id than the one shown live. Runs in the page.
 */
function sameMessage(a, b, key) { return !!a && !!b && (a.id === b.id || key(a) === key(b)); }

/** The ids of the calls in a row of steps, none for any other row. Runs in the page. */
function callsOf(row) {
  const { type, content } = row;
  if (!/^(tool_call|acp_tool_call|tool_group)$/.test(type)) return [];
  return (type === 'tool_group' ? (content || []).map((step) => step.call_id) : [content?.call_id ?? content?.update?.tool_call_id]).filter(Boolean);
}

/**
 * Hands over what waits, in its order: a question at once, everything else at low priority. Each kind by itself, because a piece of text
 * drawn together with a question could overtake an earlier piece that is still being drawn. Runs in the page.
 */
function inTurn(queue, timer, run, low) {
  const asks = (q) => !!q.message && /^(acp_permission|ask|permission)$/.test(q.message.type), all = queue.current;
  if (!all.some(asks)) { low(run); return; }
  for (let i = 0, k; i < all.length; i = k) {
    for (k = i + 1; k < all.length && asks(all[k]) === asks(all[i]);) k++;
    if (timer.current !== null) clearTimeout(timer.current);
    queue.current = all.slice(i, k);
    if (asks(all[i])) run(); else low(run);
  }
}

/**
 * The chats of a team far outside the window aren't drawn. Runs in the page, once.
 *
 * Being drawn is the resting state: a chat is left out only while the look below, once in half a second, keeps saying so. When that stops,
 * or anything in it fails, every chat is drawn again. Always drawn: the chats in view and the ones up to 600 px beside it (a column is 400 px
 * wide when they don't all fit), the leader's (hands-free reads it aloud), and one that holds the cursor or is part of a selection. A chat that is
 * scrolled to or gets the cursor is drawn first. `hidden="until-found"` is the browser's own way to say this: its search in the page still
 * finds the text and shows it. A browser without it draws everything.
 */
function hideFar() {
  if (window.__aionDxFar || !('onbeforematch' in document.documentElement) || !window.IntersectionObserver) return;
  const FAR = 'until-found', WAIT = 1000, LEASE = 3000, far = new Set(), style = document.createElement('style');
  // the app's own [hidden]{display:none} would take the column out of the row
  // nothing in a chat that isn't drawn is a size container: the engine of Electron 45 can end the page's process over one (electron/electron#56405)
  const lane = '[data-slot-id][hidden="' + FAR + '"]';
  style.textContent = lane + '{display:block}' + lane + ',' + lane + ' *{container-type:normal!important}';
  let columns = new Map(), row = null, eye = null, lease = 0, timer = 0;
  const draw = (e, hold = 0) => { const c = columns.get(e); if (c) c.since = performance.now() + hold; far.delete(e); if (e.getAttribute('hidden') === FAR) e.removeAttribute('hidden'); };
  const drawAll = () => { for (const e of [...far]) draw(e); };
  const stop = () => { clearInterval(timer); clearTimeout(lease); eye?.disconnect(); drawAll(); document.querySelectorAll('[data-slot-id][hidden="' + FAR + '"]').forEach((e) => e.removeAttribute('hidden')); };
  const safely = (f) => (...a) => { try { return f(...a); } catch (e) { stop(); console.warn('[dx] every chat is drawn', e); } };
  const seen = safely((list) => { for (const { target, isIntersecting } of list) { const c = columns.get(target); if (!c) continue; if (isIntersecting) { c.near = true; draw(target); } else if (c.near !== false) { c.near = false; c.since = Math.max(c.since, performance.now()); } } });
  // the browser tells of a jump across many chats a frame late; the scroll itself comes before that frame is painted
  const moved = safely(() => {
    if (!far.size || !row) return;
    const { left, right } = row.getBoundingClientRect(), close = [...far].filter((e) => { const r = e.getBoundingClientRect(); return r.right > left - 600 && r.left < right + 600; });
    for (const e of close) draw(e);
  });
  const inUse = (e) => {
    if (e.dataset.role === 'leader' || e.contains(document.activeElement)) return true;
    const s = getSelection();
    return s?.type === 'Range' && (e.contains(s.anchorNode) || e.contains(s.focusNode) || s.containsNode(e, true));   // inside one message, whose text has a root of its own, a selection says it is collapsed
  };
  const look = () => {
    const first = row?.isConnected && row.querySelector(':scope > [data-slot-id]') || document.querySelector('[data-slot-id]'), now = performance.now();
    if ((first?.parentElement ?? null) !== row) {   // another team's page, or none
      eye?.disconnect(); eye = null; row?.removeEventListener('scroll', moved); drawAll(); columns = new Map(); row = first?.parentElement ?? null;
      row?.addEventListener('scroll', moved, { passive: true });
      if (row) eye = new IntersectionObserver(seen, { root: row, rootMargin: '0px 600px' });
    }
    if (!row) return;
    const here = new Set([...row.children].filter((e) => e.hasAttribute('data-slot-id')));
    for (const e of columns.keys()) if (!here.has(e)) { eye.unobserve(e); draw(e); columns.delete(e); }
    for (const e of here) if (!columns.has(e)) { columns.set(e, { near: null, since: now }); eye.observe(e); }
    for (const [e, c] of columns) {
      if (c.near !== false || inUse(e) || !e.offsetWidth) { if (far.has(e)) draw(e); continue; }
      if (now - c.since < WAIT || far.has(e) && e.getAttribute('hidden') === FAR) continue;
      far.add(e);
      e.setAttribute('hidden', FAR);
    }
    clearTimeout(lease);
    if (far.size) lease = setTimeout(drawAll, LEASE);
  };
  // the cursor can't go into, and nothing scrolls to, what isn't drawn
  const first = (e) => {
    if (!far.size) return;
    for (let n = e, lane; n?.closest; n = n.getRootNode().host) if ((lane = n.closest('[data-slot-id][hidden="' + FAR + '"]'))) draw(lane, 4000);   // a message's text has a root of its own
  };
  for (const [kind, name] of [[HTMLElement.prototype, 'focus'], [Element.prototype, 'scrollIntoView']]) {
    const was = kind[name];
    kind[name] = function () { try { first(this); } catch { /* as before */ } return was.apply(this, arguments); };
  }
  document.addEventListener('beforematch', (e) => { try { first(e.target); } catch { /* the browser shows it by itself */ } }, true);
  window.addEventListener('resize', moved);
  // what is selected is drawn at once, or a copy would leave it out
  document.addEventListener('selectionchange', safely(() => { if (far.size && getSelection()?.type === 'Range') for (const e of [...far]) if (inUse(e)) draw(e); }));
  document.head.appendChild(style);
  const go = () => { clearInterval(timer); timer = setInterval(safely(look), 500); };
  go();
  window.__aionDxFar = { far, stop, go, pause: () => clearInterval(timer) };
}

const CHANGES = {
  limits(text) {
    const done = '/*AIONDX-0031:limits*/';
    if (text.includes(done)) return text;
    // the rows and the content box have other names in every build; both stand in the list's own drawing
    const rows = [...text.matchAll(new RegExp('\\}\\),(' + ID + ')\\.map\\(\\((' + ID + '),(' + ID + ')\\)=>dxRow\\(', 'g'))];
    const second = [...text.matchAll(new RegExp('"data-testid":"message-list-content"', 'g'))];
    const ref = /ref:([\w$]+),"data-testid":"message-list-content"/.exec(text);
    if (rows.length !== 1 || second.length !== 1 || !ref) throw new Error('the list\'s rows: ' + [rows.length, second.length, !!ref]);
    const holder = new RegExp('[ ,]' + ref[1].replace(/\$/g, '\\$') + '=' + ID + '\\.useCallback\\((' + ID + ')=>\\{(' + ID + ')\\.current=\\1,').exec(text);
    if (!holder) throw new Error('the list\'s content box was not found');
    // The jump to a message of another time starts after that part of the chat was loaded, from the end of the list: no cut for two seconds.
    const anchor = new RegExp(ID + '\\.isLoadingAnchor(?=\\)return;if\\(__s\\.scrollHeight)').exec(text);
    if (!anchor) throw new Error('the mark of a jump was not found');
    let out = once(text, new RegExp('const __o=(!!\\(__s\\.closest&&\\(__s\\.closest\\("\\[data-slot-id\\]"\\)\\|\\|\\{\\}\\)\\._dxOff\\)),__at=__o\\?100:200,__to=__o\\?60:100;if\\((' + ID + ')\\|\\|(' + ID + ')\\.length<__at\\|\\|'), 'the start of the cut',
      (all, off, button, list) => done + 'if(' + anchor[0] + ')__s._dxJump=1/0;else if(__s._dxJump===1/0)__s._dxJump=performance.now()+2e3;let __n;const __cut=()=>{if(' + button + '||' + list + '.length<100||');
    const list = /\.length<100\|\|/.exec(out) && /let __n;const __cut=\(\)=>\{if\([\w$]+\|\|([\w$]+)\.length<100/.exec(out)[1];
    out = once(out, new RegExp('isLoadingAnchor\\)return;if\\(__s\\.scrollHeight-__s\\.clientHeight-__s\\.scrollTop>80\\)return;const __f='), 'the end of the chat',
      () => 'isLoadingAnchor)return!0;if(performance.now()<(__s._dxJump||0)||__s.scrollHeight-__s.clientHeight-__s.scrollTop>80)return!1;const __open=dxOpenQuestions(' + list + ',' + rows[0][1] + ',' + holder[2] + '.current),__to=dxKeepNewest(' + list + ',' + rows[0][1] + ',__s,' + holder[2] + '.current,!!(__s.closest("[data-slot-id]")||{})._dxOff,__open);if(!__to)return!0;const __ahead=dxCoreAhead();if(__ahead===null)return!1;const __f=');
    out = swap(out, '.id)return;const __c="v1."', '.id)return!0;const __c="v1."', 'the first message kept');
    out = swap(out, 'JSON.stringify({created_at:__f.created_at,', 'JSON.stringify({created_at:__f.created_at+__ahead,', 'the time of the first message kept');   // what is shown already is left out of the older page
    out = swap(out, 'const __c="v1."', '__s._dxHold?.disconnect();const __c="v1."', 'the end of a kept place');   // it would scroll by what the cut takes away
    out = swap(out, '__l.length>=__at?__l.slice(-__to):__l', '(__i=>__i>0?[...__l.slice(0,__i).filter(__m=>__open.has(__m.id)),...__l.slice(__i)]:__l)(__l.findIndex(__m=>__m.id===__f.id))', 'the cut itself');   // where the next older page ends, also when more has come meanwhile
    // a message higher than the 80 px is still being scrolled to when it has just been drawn: asked again until the chat is at its end
    out = once(out, /(oldestCursor:__c,hasMoreBefore:!0\}\)\))\},\[/, 'the end of the cut', (all, head) => head + ';return!0};if(!__cut())__n=setInterval(()=>{__cut()&&clearInterval(__n)},250);return()=>clearInterval(__n)},[');
    return out + '\n;' + [keepNewest, openQuestions, coreAhead].map((f) => source(f).replaceAll(f.name, 'dx' + f.name[0].toUpperCase() + f.name.slice(1))).join('\n') + '\n';
  },
  older(text) {
    const done = '/*AIONDX-0031:older*/';
    if (text.includes(done)) return text;
    const re = new RegExp('const (' + ID + ')=(' + ID + ')\\.current\\?\\.scrollHeight\\?\\?0;(' + ID + ')\\(\\)\\.then\\((' + ID + ')=>\\{\\4&&requestAnimationFrame\\(\\(\\)=>\\{const (' + ID + ')=\\2\\.current\\?\\.scrollHeight\\?\\?\\1;(' + ID + ')\\.scrollTop\\+=\\5-\\1\\}\\)\\}\\)');
    const chat = /dxLanes\.useRecovery\(([\w$]+\?\.conversation_id),/.exec(text);
    if (!chat) throw new Error('the list\'s chat was not found');
    // A step seen live has another id than its saved copy; both have the call's.
    const merge = new RegExp('(function ' + ID + '\\((' + ID + '),(' + ID + ')\\)\\{if\\(!\\3\\.length\\)return \\2;const ' + ID + '=new Set\\(\\2\\.map\\(' + ID + '=>' + ID + '\\.id\\)\\),' + ID + '=new Set\\(\\2\\.map\\(' + ID + '\\)\\),' + ID + '=\\3\\.filter\\()(' + ID + ')=>');
    const key = merge.exec(text)?.[0].match(new RegExp('new Set\\(' + ID + '\\.map\\((' + ID + ')\\)\\)'))?.[1];
    let out = once(text, merge, 'the merge of older messages', (all, head, here, older, one) => head.replace('return ' + here + ';', 'return ' + here + ';const dxHere=new Set(' + here + '.flatMap(dxCalls));') + one + '=>!(dxCalls(' + one + ').length&&dxCalls(' + one + ').every(c=>dxHere.has(c)))&&');
    // The list goes to its end when it has grown and the newest message is the user's own. Only a newest message that wasn't there before says that they
    // have just sent one; older messages make it longer too.
    const sent = new RegExp('const (' + ID + ')=' + ID + '\\.length,' + ID + '=' + ID + '\\.current,(' + ID + ')=' + ID + '\\[' + ID + '\\.length-1\\],(' + ID + ')=' + ID + '\\.current,[\\s\\S]{0,300}?if\\(\\2\\?\\.position!=="right"(?=\\)\\{)');
    if (!key) throw new Error('the key of a message was not found');
    out = once(out, sent, 'the way to the end after sending', (all, length, last, before) => all + '||dxSameMessage(' + before + ',' + last + ',' + key + ')');
    return once(out, re, 'the place while older messages load', (all, was, box, load, got, now, scroller) => done + 'const dxHeld=' + box + '.current?dxHoldPlace(' + scroller + ',' + box + '.current,()=>dxLanes.moves(' + chat[1] + ')):()=>{};' + load + '().finally(dxHeld)')
      + '\n;' + source(holdPlace).replace('function holdPlace', 'function dxHoldPlace') + '\n' + source(callsOf).replace('function callsOf', 'function dxCalls') + '\n' + source(sameMessage).replace('function sameMessage', 'function dxSameMessage') + '\n';
  },
  searches(text) {
    const done = '/*AIONDX-0031:searches*/';
    if (text.includes(done)) return text;
    let out = swap(text, 'const boxes = names.map((n) => document.getElementsByClassName(n)), known', 'const boxes = dxKeepTrack(names.map((n) => \'.\' + n).join()), known', 'the boxes of a card');
    out = swap(out, 'const below = (e) => e.scrollHeight', 'const fields = dxKeepTrack(\'[class*="_optionsFieldset_\' + hash + \'_"]\'), below = (e) => e.scrollHeight', 'the start of the look at the cards');   // one line: 0028's file can have either line ending
    out = swap(out, 'if (boxes.every((l) => !l.length)) return;', 'if (!boxes().size) return;', 'the look for any card');
    out = swap(out, "for (const field of document.querySelectorAll('[class*=\"_optionsFieldset_' + hash + '_\"]')) {", 'for (const field of fields()) {', 'the look at the open cards');
    out = swap(out, 'for (const l of boxes) for (const e of l) look(e);', 'for (const e of boxes()) look(e);', 'the look at the boxes');
    // a list, as the guard asks for its length: without one it would think that there are no buttons
    out = swap(out, 'setInterval(() => { const all = document.querySelectorAll(BUTTONS); any = all.length > 0;', 'const buttons = dxKeepTrack(BUTTONS);\n  setInterval(() => { const all = [...buttons()]; any = all.length > 0;', 'the look at the buttons');
    return out + '\n;' + done + source(keepTrack).replace('function keepTrack', 'function dxKeepTrack') + '\n';
  },
  cards(text) {
    const done = '/*AIONDX-0031:cards*/';
    if (text.includes(done)) return text;
    // The update can run twice over the same list, first for the question and then in its place in the line: each run gets an index of its own.
    const index = new RegExp('const (' + ID + ')=(' + ID + ')\\((' + ID + ')\\);let (' + ID + ')=\\3;for\\(const (' + ID + ') of (' + ID + ')\\)if\\(\\5\\.message&&');
    const m = index.exec(text), fresh = m && new RegExp('function ' + m[2].replace(/\$/g, '\\$') + '\\((' + ID + ')\\)\\{let (' + ID + ')=' + ID + '\\.get\\(\\1\\);return \\2\\|\\|\\(\\2=(' + ID + ')\\(\\1\\)').exec(text);
    if (!fresh) throw new Error('the list\'s index was not found');
    let out = once(text, index, 'the list\'s update', (all) => all.replace('=' + m[2] + '(', '=' + fresh[3] + '('));
    const flush = new RegExp('(' + ID + ')\\.current=setTimeout\\(function\\(\\)\\{__aiondxReact\\.startTransition\\((' + ID + ')\\)\\}\\)', 'g');
    const queue = new RegExp('(' + ID + ')\\.current\\.push\\(\\{message:' + ID + ',add:' + ID + '\\}\\)').exec(out), n = [...out.matchAll(flush)].length;
    if (n !== 2 || !queue) throw new Error('the list\'s own queue: ' + n + ' matches instead of 2');
    out = out.replace(flush, (all, timer, run) => timer + '.current=setTimeout(function(){dxInTurn(' + queue[1] + ',' + timer + ',' + run + ',__aiondxReact.startTransition)})');
    return out + '\n;' + done + source(inTurn).replace('function inTurn', 'function dxInTurn') + '\n';
  },
  hide(text) {
    const done = '/*AIONDX-0031:hide*/';
    return text.includes(done) ? text : text + '\n;' + done + '(' + source(hideFar) + ')();\n';
  },
};

function patch(text, only) { for (const name of Object.keys(CHANGES)) if (!only || only.includes(name)) text = CHANGES[name](text); return text; }

function main(argv) {
  const root = argv[0], check = argv.includes('--check'), only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1].split(',') : null;
  if (!root) { console.error('usage: node apply.js <extracted-asar-root> [--check] [--only limits,older,searches,cards,hide]'); return 2; }
  try {
    const dir = path.join(root, 'out', 'renderer', 'assets');
    const hits = fs.readdirSync(dir).filter((n) => n.endsWith('.js')).map((n) => path.join(dir, n)).filter((f) => fs.readFileSync(f, 'utf8').includes('/*AIONDX-0013:W1*/'));
    if (hits.length !== 1) throw new Error('expected the message list in 1 file, found ' + hits.length);
    const before = fs.readFileSync(hits[0], 'utf8'), after = patch(before, only);
    if (after === before) { console.log('0031: already applied'); return 0; }
    if (check) { console.log('0031: not applied; every place was found'); return 0; }
    fs.writeFileSync(hits[0], after);
    console.log('0031: ' + (only || Object.keys(CHANGES)).join(', ') + ' in ' + path.basename(hits[0]));
    return 0;
  } catch (e) { console.error('0031: ' + e.message + '. Nothing was written.'); return 1; }
}
module.exports = { patch, CHANGES };
if (require.main === module) process.exit(main(process.argv.slice(2)));
