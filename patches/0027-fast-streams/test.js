#!/usr/bin/env node
/**
 * Patch 0027: the handover keeps every live update, in order, and nothing overtakes what is waiting.
 *   node patches\0027-fast-streams\test.js
 * The dispatcher is the very text the patch writes into the bundle, run here with its own clock and timers.
 */
'use strict';
const { patchAssets, STREAM_HELPER, VARS_HELPER, ASKED_HELPER } = require('./apply');

let ran = 0, failed = 0;
const ok = (name, cond, extra) => { ran++; if (!cond) { failed++; console.log('FAIL ' + name + (extra === undefined ? '' : ' ' + JSON.stringify(extra))); } };

/** The helper with a hand-turned clock: run(ms) moves time on, firing timers, then idle callbacks, in time order. */
function world() {
  let now = 1000, seq = 0;
  let timers = [], idle = [];
  const transitions = [];
  const window = { __aiondxOffscreen: new Set() };
  const env = {
    window,
    performance: { now: () => now },
    setTimeout: (f, ms) => { const id = ++seq; timers.push({ id, at: now + Math.max(0, ms || 0), f }); return id; },
    clearTimeout: (id) => { timers = timers.filter((t) => t.id !== id); },
    requestIdleCallback: (f) => { idle.push(f); },
    console: { warn: () => {} },
    __aiondxReact: { startTransition: (f) => { transitions.push(1); f(); } },
  };
  const names = Object.keys(env);
  const dispatch = new Function(...names, STREAM_HELPER + 'return __aiondxDispatch;')(...names.map((n) => env[n]));
  const got = [];
  const deliver = (a, s) => { got.push([a, s, now]); if (s && s.boom) throw new Error('boom'); };
  return {
    got, transitions, window,
    send: (a, s) => dispatch(deliver, a, s),
    spend: (ms) => { now += ms; },
    run: (ms) => {
      const end = now + ms;
      for (;;) {
        if (idle.length) { const f = idle.shift(); f(); continue; }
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

const stream = (i, conv) => ['message.stream', { i, conversation_id: conv || 'seen' }];
const order = (w) => w.got.map((g) => (g[0] === 'message.stream' ? g[1].i : g[0]));

{ // a quiet chat: the first update is handed over at once
  const w = world(); w.send(...stream(1));
  ok('not handed over inside the socket event', w.got.length === 0);
  w.run(1);
  ok('handed over on the next turn', order(w).join() === '1', order(w));
  ok('as a transition', w.transitions.length === 1);
}
{ // many updates: kept, in order, handed over together
  const w = world(); w.send(...stream(1)); w.run(1);
  for (let i = 2; i <= 40; i++) w.send(...stream(i));
  ok('waiting until the interval is over', w.got.length === 1);
  w.run(500);
  ok('all kept, in order', order(w).join() === Array.from({ length: 40 }, (_, i) => i + 1).join(), order(w).length);
  ok('in one handover', new Set(w.got.slice(1).map((g) => g[2])).size === 1);
}
{ // another event never overtakes what is waiting
  const w = world(); w.send(...stream(1)); w.run(1); w.send(...stream(2)); w.send(...stream(3));
  w.send('turn.completed', {});
  ok('waiting updates first, then the other event, at once', order(w).join() === '1,2,3,turn.completed', order(w));
  w.run(2000);
  ok('nothing delivered twice', w.got.length === 4);
}
{ // one handler failing does not lose the rest
  const w = world(); w.send('message.stream', { i: 1, boom: true }); w.send(...stream(2)); w.send(...stream(3)); w.run(500);
  ok('the others still arrive', order(w).join() === '1,2,3', order(w));
}
{ // a flood is handed over without waiting
  const w = world(); for (let i = 1; i <= 600; i++) w.send(...stream(i));
  ok('six hundred waiting: handed over at once', w.got.length === 600);
}
{ // a slow batch makes the next one wait, but not for long
  const w = world(); w.send(...stream(1));
  w.run(0);
  const first = w.got[0][2];
  w.send(...stream(2)); w.run(1000);
  ok('the next one comes within half a second', w.got.length === 2 && w.got[1][2] - first <= 500, w.got.map((g) => g[2]));
}

{ // a lane out of sight is handed its updates once a second, in order; one on screen is not held back
  const w = world(); w.window.__aiondxOffscreen.add('far');
  w.send(...stream(1, 'far')); w.run(100);   // a lane never drawn is drawn at the next handover
  const first = w.got.length;
  w.send(...stream(2, 'far')); w.send(...stream(3, 'seen')); w.run(200);
  ok('the lane on screen is handed over at its own pace', order(w).includes(3), order(w));
  ok('the one out of sight is still waiting', !order(w).includes(2), order(w));
  w.send(...stream(4, 'far')); w.run(1200);
  ok('and gets what waited within a second, in order', order(w).filter((x) => x !== 3).join() === '1,2,4', order(w));
  ok('the first of a lane was not held a second', first === 1, first);
  for (let i = 0; i < 6; i++) w.window.__aiondxOffscreen.add('far' + i);
  for (let i = 0; i < 6; i++) w.send(...stream(10 + i, 'far' + i));
  w.run(90);
  ok('lanes out of sight take turns, two at a time', order(w).filter((x) => x >= 10).length === 2, order(w));
  w.run(600);
  ok('and all get theirs', order(w).filter((x) => x >= 10).length === 6, order(w));
}
{ // another event for a lane out of sight hands its waiting updates over first
  const w = world(); w.window.__aiondxOffscreen.add('far'); w.send(...stream(1, 'seen')); w.run(1);
  w.send(...stream(2, 'far')); w.run(2);
  w.send(...stream(3, 'far'));
  w.send('turn.completed', { conversation_id: 'far' });
  ok('its updates come before its event', order(w).join() === '1,2,3,turn.completed', order(w));
}
{ // scrolled into view: everything at once
  const w = world(); w.window.__aiondxOffscreen.add('far'); w.send(...stream(1, 'seen')); w.run(1);
  w.run(100); w.send(...stream(2, 'far')); w.send(...stream(3, 'far'));
  w.window.__aiondxFlushStream();
  ok('flushed on demand', order(w).join() === '1,2,3', order(w));
  w.run(3000);
  ok('nothing delivered twice after a flush', w.got.length === 3, order(w));
}

// the edits, against text shaped like the bundle's
const index = 'import{c as x}from"./vendor-A.js";s.addEventListener("message",n=>{try{const o=JSON.parse(n.data),a=o.name,s=o.data;if(console.debug("[WS:msg]",a,JSON.stringify(s).slice(0,200)),Vr()&&gF(a,s)){fF();return}a&&Pv(a,s)}catch{}});Kt.responseStream.on(e=>{const t=e.conversation_id;if(!t)return;if(ud.has(t)||or(),_Aa(e)){return}});t.addEventListener("open",()=>{const n=Dv;Dv=!0,ei=0,n&&Pv(mF,{timestamp:Date.now()})}),t.addEventListener("close",x);';
const list = 'const r=cb(()=>{o.current=null;s.length&&(t.current=[],e(i=>i),o.current=setTimeout(r))},[]);return useEffect(()=>{}),cb((s,i=!1)=>{s&&(t.current.push(s),o.current===null&&(o.current=setTimeout(r)))},[r])};';
const cache = 'const a=u.useCallback(async()=>[],[e,t]);u.useEffect(()=>{if(e)return X.statusChanged.on(l=>{l.conversation_id===e&&t(c=>c.map(d=>d.msg_id===l.msg_id?{...d,status:l.status}:d))})},[e,t]),u.useEffect(()=>{if(e)return X.turnCompleted.on(l=>{if(l.session_id!==e)return;i.current.some(d=>d.status==="pending")&&a().catch(d=>{console.error("[useMessageLstCache] Failed to reconcile pending messages after turn completion:",d)})})},[e,a])};';
const vendor = 'const Ze=1;useLayout$1(function(){Ze()},[Ye,W,w.autoSize]),reactExports.useImperativeHandle(O,function(){return{dom:Pe.current}});export{reactExports as c};';
const md = 'const i=cb(t=>{const r=getComputedStyle(document.documentElement),w=document.documentElement.getAttribute("data-theme")||"light",f={"--bg-1":r.getPropertyValue("--bg-1"),"--bg-2":r.getPropertyValue("--bg-2")};G(w,f)},[]);';
const files = { 'index-A.js': index, 'MessageList-A.js': list, 'MessageList-B.js': cache, 'vendor-A.js': vendor, 'index-B.js': md };
const once = patchAssets(files);
ok('every edit applied', once.notes.length === 8 && !once.notes.some((n) => /already/.test(n)), once.notes);
ok('React imported once where it is used', (once.files['index-A.js'].match(/__aiondxReact\}from"\.\/vendor-A\.js"/g) || []).length === 1
  && (once.files['MessageList-A.js'].match(/__aiondxReact\}from"\.\/vendor-A\.js"/g) || []).length === 1);
ok('the debug copy of every payload is gone', !/WS:msg/.test(once.files['index-A.js']));
ok('the sign-in check still runs first', /if\(Vr\(\)&&gF\(a,s\)\)\{fF\(\);return\}a&&__aiondxDispatch\(Pv,a,s\)/.test(once.files['index-A.js']));
const twice = patchAssets(once.files);
ok('a second run changes nothing', Object.keys(files).every((n) => twice.files[n] === once.files[n]) && twice.notes.every((n) => /already/.test(n)), twice.notes);
let threw = '';
try { patchAssets({ 'index-A.js': 'nothing here', 'vendor-A.js': vendor }); } catch (e) { threw = e.message; }
ok('a changed bundle stops the build', /anchor not found/.test(threw), threw);
ok('the helpers are whole statements', (() => { try { new Function(STREAM_HELPER + VARS_HELPER); return true; } catch (e) { return false; } })());

{ // a chat the sidebar list leaves out
  let t = 1000000; let asked = 0;
  const f = new Function('Date', ASKED_HELPER + 'return __aiondxAsked;')({ now: () => t });
  for (let i = 0; i < 500; i++) { if (f('archived')) asked++; t += 20; }
  ok('500 pieces in 10 s reload the list once', asked === 1, asked);
  ok('another chat is asked for on its own', f('new one') === true);
  t += 30000;
  ok('and again after 30 s, so a failed load is retried', f('archived') === true);
  ok('the list reload is behind it', /if\(ud\.has\(t\)\|\|__aiondxAsked\(t\)&&or\(\),_Aa\(e\)\)/.test(once.files['index-A.js']));
}

{ // after a reconnect, an open chat empties its list and reads it again
  const heard = {}, log = [];
  const window = { addEventListener: (n, f) => { heard[n] = f; }, removeEventListener: (n) => { delete heard[n]; }, dispatchEvent: (e) => { if (heard[e.type]) heard[e.type](); } };
  const effect = once.files['MessageList-B.js'].slice(once.files['MessageList-B.js'].indexOf('[e,a]),u.useEffect(()=>{if(!e)') + '[e,a]),'.length, once.files['MessageList-B.js'].lastIndexOf('};'));
  let undo;
  new Function('u', 'e', 't', 'a', 'window', effect)({ useEffect: (f) => { undo = f(); } }, 'chat1', (fn) => log.push('set:' + fn(['old']).length), () => { log.push('load'); return Promise.resolve([]); }, window);
  window.dispatchEvent({ type: 'aiondx-reconnected' });
  ok('the list is emptied, then loaded', log.join() === 'set:0,load', log);
  undo(); window.dispatchEvent({ type: 'aiondx-reconnected' });
  ok('a closed chat no longer listens', log.length === 2, log);
  ok('the reconnect is announced', /n&&\(Pv\(mF,\{timestamp:Date\.now\(\)\}\),window\.dispatchEvent\(new Event\("aiondx-reconnected"\)\)\)/.test(once.files['index-A.js']));
}

console.log(ran - failed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
