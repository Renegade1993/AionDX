#!/usr/bin/env node
/**
 * AionDX patch 0027-fast-streams: the window stays usable while many agents reply at once.
 *
 *   node patches\0027-fast-streams\apply.js <extracted-asar-root>
 *
 * Written December 22nd, 2026, for teams of 14 lanes: the main thread was busy 99% of the time, a click waited about half a second, and
 * AionCore dropped live updates the window could not take fast enough. Measured with tools\perf-team.js. Three edits to AionUi's bundle:
 *
 *  1. Live reply events (message.stream) are collected and handed to the app together, in order, so the page is painted once for all lanes
 *     instead of once per chunk: every 80 ms when repaints are quick, less often when they are slow. Any other event first hands over what is waiting, so nothing is ever reordered. The debug
 *     line that turned every payload back into text is removed.
 *  2. A message box measures its own height when its text, its state or its width changes. It did so on every repaint of the chat, because
 *     AionUi passes a new autoSize object every time.
 *  3. Each new reply block read ten colours from the page's computed style, which forces the whole page's styles to be worked out in the
 *     middle of a stream. They are read at most once a second, and again at once when the theme changes.
 *
 * SAFETY. Every anchor is a regex that survives the bundler renaming variables and must match exactly once, or nothing is written and the
 * exit code is 1. Re-running on a patched tree changes nothing.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const GAP_MS = 80, MAX_REST_MS = 120, MAX_WAITING = 600, OFFSCREEN_MS = 1000, FAR_PER_TURN = 2;

// The handover interval follows how long the last batch kept the window busy (until it next went idle, follow-up renders included): after a
// slow one the next batch waits about as long again, so the window is free to take a click a good part of the time however many agents are
// replying. A quiet chat is handed over at once. A batch still being drawn is waited for, but never for more than a second.
//
// Lanes scrolled out of sight (the page script keeps their conversation ids in window.__aiondxOffscreen) get theirs once a second: most of a
// big team is off screen, and drawing it at the same pace was most of the work. Another event for one of them hands its waiting updates
// over first; scrolling one into view hands everything over (window.__aiondxFlushStream).
//
// Lanes scrolled out of sight (the page script keeps their conversation ids in window.__aiondxOffscreen) get theirs once a second: most of
// a big team is off screen, and drawing it at the same pace was most of the work. Another event for one of them hands its waiting updates
// over first; scrolling one into view hands everything over (window.__aiondxFlushStream).
const STREAM_HELPER = 'var __aiondxQ=[],__aiondxT=null,__aiondxTAt=0,__aiondxNext=0,__aiondxPaint=0,__aiondxSeen=new Map(),__aiondxD=null;'
  + 'function __aiondxFar(s){var h=window.__aiondxOffscreen;return !!(h&&s&&h.has(s.conversation_id))}'
  // one timer, brought forward when something due sooner arrives, never pushed back
  + 'function __aiondxArm(ms){var at=performance.now()+ms;if(__aiondxT!==null){if(__aiondxTAt<=at)return;clearTimeout(__aiondxT)}__aiondxTAt=at;__aiondxT=setTimeout(__aiondxFire,ms)}'
  + 'function __aiondxWaitFor(c){return (__aiondxSeen.get(c)||0)+' + OFFSCREEN_MS + '-performance.now()}'
  // off-screen lanes take turns, a couple at a time: all of them at once made one long repaint a second
  + 'function __aiondxDrain(all,conv){if(__aiondxT!==null){clearTimeout(__aiondxT);__aiondxT=null}if(!__aiondxQ.length)return;'
  + 'var t0=performance.now(),picked=new Set(),q=[],keep=[],wait=1e9;'
  + 'for(var k=0;k<__aiondxQ.length;k++){var item=__aiondxQ[k],s=item[1],c=s&&s.conversation_id,take=all||!__aiondxFar(s)||conv!==void 0&&c===conv||picked.has(c);'
  + 'if(!take&&__aiondxWaitFor(c)<=0&&picked.size<' + FAR_PER_TURN + '){picked.add(c);take=!0}(take?q:keep).push(item)}'
  + 'picked.forEach(function(c){__aiondxSeen.set(c,t0)});__aiondxQ=keep;'
  + 'if(keep.length){for(var j=0;j<keep.length;j++){var w=__aiondxWaitFor(keep[j][1]&&keep[j][1].conversation_id);if(w<wait)wait=w}__aiondxArm(Math.max(' + GAP_MS + ',wait))}'
  + 'if(!q.length)return;__aiondxNext=t0+' + GAP_MS + ';'
  + 'var d=__aiondxD;__aiondxReact.startTransition(function(){for(var i=0;i<q.length;i++)try{d(q[i][0],q[i][1])}catch(e){console.warn("[ws] a live update was not taken",e)}});'
  + 'if(typeof requestIdleCallback==="function"){__aiondxPaint=t0;requestIdleCallback(function(){var end=performance.now();__aiondxPaint=0;'
  + '__aiondxNext=Math.max(t0+' + GAP_MS + ',end+Math.min(' + MAX_REST_MS + ',end-t0))},{timeout:1000})}}'
  + 'function __aiondxFire(){__aiondxT=null;var now=performance.now(),left=__aiondxPaint&&now-__aiondxPaint<1000?16:__aiondxNext-now;'
  + 'if(left>1){__aiondxArm(left);return}__aiondxDrain(!1)}'
  + 'window.__aiondxFlushStream=function(){if(__aiondxD)__aiondxDrain(!0)};'
  + 'function __aiondxDispatch(d,a,s){__aiondxD=d;if(a!=="message.stream"){__aiondxDrain(!1,s&&s.conversation_id);d(a,s);return}__aiondxQ.push([a,s]);'
  + 'if(__aiondxQ.length>=' + MAX_WAITING + '){__aiondxDrain(!0);return}'
  + '__aiondxArm(__aiondxFar(s)?Math.max(' + GAP_MS + ',__aiondxWaitFor(s.conversation_id)):Math.max(0,__aiondxNext-performance.now()))}\n';

// true the first time for a chat, then again only after 30 s, so a list that failed to load is still asked for again
const ASKED_HELPER = 'var __aiondxAskedAt=new Map();function __aiondxAsked(c){var t=Date.now();if(t-(__aiondxAskedAt.get(c)||0)<30000)return!1;__aiondxAskedAt.set(c,t);return!0}\n';

const VARS_HELPER = 'var __aiondxV=null;'
  + 'function __aiondxVars(read){var h=document.documentElement,k=h.getAttribute("data-theme")+"|"+h.getAttribute("style")+"|"+h.className,n=performance.now();'
  + 'if(!__aiondxV||__aiondxV.k!==k||n-__aiondxV.at>1000)__aiondxV={k:k,at:n,v:read()};return Object.assign({},__aiondxV.v)}\n';

const EDITS = [
  {
    name: 'live events handed over together',
    done: /__aiondxDispatch\([\w$]+,[\w$]+,[\w$]+\)\}catch/,
    anchor: /console\.debug\("\[WS:msg\]",([\w$]+),JSON\.stringify\(([\w$]+)\)\.slice\(0,200\)\),([\w$]+\(\)&&[\w$]+\(\1,\2\)\)\{[\w$]+\(\);return\})\1&&([\w$]+)\(\1,\2\)\}catch/g,
    replace: (m, a, s, auth, dispatch) => auth + a + '&&__aiondxDispatch(' + dispatch + ',' + a + ',' + s + ')}catch',
    prepend: STREAM_HELPER,
    react: true,
  },
  {
    name: 'the message list takes live replies as a transition',
    done: /__aiondxReact\.startTransition\([\w$]+\)\}\)\)\},\[\]\);return /,
    anchor: /\.current=setTimeout\(([\w$]+)\)\)\},\[\]\);return /g,
    replace: (m, flush) => '.current=setTimeout(function(){__aiondxReact.startTransition(' + flush + ')}))},[]);return ',
    react: true,
  },
  {
    name: 'the first live reply in the message list is a transition too',
    done: /===null&&\([\w$]+\.current=setTimeout\(function\(\)\{__aiondxReact/,
    anchor: /\.current===null&&\(([\w$]+)\.current=setTimeout\(([\w$]+)\)\)\)\},\[\2\]\)/g,
    replace: (m, ref, flush) => '.current===null&&(' + ref + '.current=setTimeout(function(){__aiondxReact.startTransition(' + flush + ')})))},[' + flush + '])',
    react: true,
  },
  {
    name: 'message box measured when it changes',
    done: /__dxFit/,
    anchor: /([\w$]+)\(function\(\)\{([\w$]+)\(\)\},\[([\w$]+),([\w$]+),([\w$]+)\.autoSize\]\)(?=,[\w$]+\.useImperativeHandle\([\w$]+,function\(\)\{return\{dom:([\w$]+)\.current)/g,
    replace: (m, layout, fit, value, disabled, props, ref) => layout + '(function(){' + fit + '()},[' + value + ',' + disabled + ',JSON.stringify(' + props + '.autoSize)]),'
      + layout + '(function(){' + ref + '.current&&(' + ref + '.current.__dxFit=' + fit + ')}),'
      + layout + '(function(){var el=' + ref + '.current;if(!el||typeof ResizeObserver!=="function")return;var w=-1,ro=new ResizeObserver(function(es){var now=es[es.length-1].contentRect.width;'
      + 'if(w>=0&&Math.abs(now-w)>.5&&el.__dxFit)el.__dxFit();w=now});ro.observe(el);return function(){ro.disconnect()}},[])',
  },
  {
    name: 'reply blocks read the theme colours once a second',
    done: /__aiondxVars\(function/,
    anchor: /const ([\w$]+)=getComputedStyle\(document\.documentElement\),([\w$]+)=document\.documentElement\.getAttribute\("data-theme"\)\|\|"light",([\w$]+)=(\{(?:"--[\w-]+":\1\.getPropertyValue\("--[\w-]+"\),?)+\});/g,
    replace: (m, style, theme, vars, object) => 'const ' + theme + '=document.documentElement.getAttribute("data-theme")||"light",' + vars + '=__aiondxVars(function(){const ' + style
      + '=getComputedStyle(document.documentElement);return ' + object + '});',
    prepend: VARS_HELPER,
  },
  {
    // AionUi's sidebar list leaves archived chats out, and a live piece from a chat the page does not know reloads the whole list, with
    // no memory of having just done it: an archived chat that was working reloaded every chat once per streamed piece.
    name: 'a chat the list leaves out reloads it at most every 30 seconds',
    done: /__aiondxAsked/,
    anchor: /responseStream\.on\(([\w$]+)=>\{const ([\w$]+)=\1\.conversation_id;if\(!\2\)return;if\(([\w$]+)\.has\(\2\)\|\|([\w$]+)\(\),/g,
    replace: (m, msg, id, known, refresh) => 'responseStream.on(' + msg + '=>{const ' + id + '=' + msg + '.conversation_id;if(!' + id + ')return;if('
      + known + '.has(' + id + ')||__aiondxAsked(' + id + ')&&' + refresh + '(),',
    prepend: ASKED_HELPER,
  },
  {
    // AionCore closes a connection that fell behind (core-0039), and the page connects again. What was said in between was never
    // sent to it, and AionUi's message lists do not ask again on a reconnect.
    name: 'a reconnect is told to the page',
    done: /new Event\("aiondx-reconnected"\)/,
    anchor: /([\w$]+)&&([\w$]+)\(([\w$]+),\{timestamp:Date\.now\(\)\}\)\}\),([\w$]+)\.addEventListener\("close"/g,
    replace: (m, was, send, event, socket) => was + '&&(' + send + '(' + event + ',{timestamp:Date.now()}),window.dispatchEvent(new Event("aiondx-reconnected")))}),'
      + socket + '.addEventListener("close"',
  },
  {
    // The list is emptied first: merging the newest page into what is on screen would leave a silent hole between them.
    name: 'an open chat reloads after a reconnect',
    done: /addEventListener\("aiondx-reconnected"/,
    anchor: /([\w$]+)\.useEffect\(\(\)=>\{if\(([\w$]+)\)return ([\w$]+)\.statusChanged\.on\(([\w$]+)=>\{\4\.conversation_id===\2&&([\w$]+)\([\s\S]{0,700}?Failed to reconcile pending messages after turn completion:",([\w$]+)\)\}\)\}\)\},\[\2,([\w$]+)\]\)(?!,[\w$]+\.useEffect\(\(\)=>\{if\(![\w$]+\)return;const again=)/g,
    replace: (m, react, key, bridge, ev, update, err, load) => m + ',' + react + '.useEffect(()=>{if(!' + key + ')return;const again=()=>{' + update
      + '(()=>[]);' + load + '().catch(x=>{console.error("[useMessageLstCache] Failed to reload after a reconnect:",x)})};'
      + 'window.addEventListener("aiondx-reconnected",again);return()=>window.removeEventListener("aiondx-reconnected",again)},[' + key + ',' + load + ',' + update + '])',
  },
];

/** The line that imports React from the vendor chunk, under this patch's own name. */
function reactImport(files) {
  for (const [name, text] of Object.entries(files)) {
    if (!/^vendor-(?!diff)[\w-]+\.js$/.test(name)) continue;
    const m = text.match(/[{,]reactExports as ([\w$]+)[,}]/);
    if (m) return 'import{' + m[1] + ' as __aiondxReact}from"./' + name + '";\n';
  }
  throw new Error('React was not found among the vendor chunk\'s exports');
}

/** Every edit against every file's text. Returns { files, notes }, or throws before anything is changed. */
function patchAssets(files) {
  const out = Object.assign({}, files);
  const notes = [];
  for (const e of EDITS) {
    let total = 0;
    const hits = [];
    for (const [name, text] of Object.entries(out)) {
      const n = (text.match(e.anchor) || []).length;
      if (n) { total += n; hits.push(name); }
    }
    if (total === 0) {
      if (Object.values(out).some((t) => e.done.test(t))) { notes.push(e.name + ': already done'); continue; }
      throw new Error('anchor not found: ' + e.name);
    }
    if (total !== 1) throw new Error(e.name + ': expected 1 match, found ' + total + ' in ' + hits.join(', '));
    const name = hits[0];
    let text = (e.prepend || '') + out[name].replace(e.anchor, e.replace);
    if (e.react && !/^import\{[\w$]+ as __aiondxReact\}/m.test(text)) text = reactImport(out) + text;
    out[name] = text;
    notes.push(e.name + ': ' + name);
  }
  return { files: out, notes };
}

function main(argv) {
  const root = argv[0];
  if (!root) { console.error('usage: node apply.js <extracted-asar-root>'); return 2; }
  const dir = path.join(root, 'out', 'renderer', 'assets');
  try {
    const files = {};
    for (const n of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) files[n] = fs.readFileSync(path.join(dir, n), 'utf8');
    const { files: patched, notes } = patchAssets(files);
    for (const [n, t] of Object.entries(patched)) if (t !== files[n]) fs.writeFileSync(path.join(dir, n), t);
    for (const note of notes) console.log('0027: ' + note);
    return 0;
  } catch (e) {
    console.error('0027: ' + e.message);
    return 1;
  }
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { patchAssets, EDITS, STREAM_HELPER, VARS_HELPER, ASKED_HELPER };
