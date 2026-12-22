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

const GAP_MS = 80, MAX_REST_MS = 120, MAX_WAITING = 600;

// The handover interval follows how long the last batch kept the window busy (until it next went idle, follow-up renders included): after a
// slow one the next batch waits about as long again, so the window is free to take a click a good part of the time however many agents are
// replying. A quiet chat is handed over at once. A batch still being drawn is waited for, but never for more than a second.
const STREAM_HELPER = 'var __aiondxQ=[],__aiondxT=null,__aiondxNext=0,__aiondxPaint=0;'
  + 'function __aiondxDrain(d){if(__aiondxT!==null){clearTimeout(__aiondxT);__aiondxT=null}if(!__aiondxQ.length)return;var q=__aiondxQ;__aiondxQ=[];'
  + 'var t0=performance.now();__aiondxNext=t0+' + GAP_MS + ';'
  + '__aiondxReact.startTransition(function(){for(var i=0;i<q.length;i++)try{d(q[i][0],q[i][1])}catch(e){console.warn("[ws] a live update was not taken",e)}});'
  + 'if(typeof requestIdleCallback==="function"){__aiondxPaint=t0;requestIdleCallback(function(){var end=performance.now();__aiondxPaint=0;'
  + '__aiondxNext=Math.max(t0+' + GAP_MS + ',end+Math.min(' + MAX_REST_MS + ',end-t0))},{timeout:1000})}}'
  + 'function __aiondxFire(d){__aiondxT=null;var now=performance.now(),left=__aiondxPaint&&now-__aiondxPaint<1000?16:__aiondxNext-now;'
  + 'if(left>1){__aiondxT=setTimeout(function(){__aiondxFire(d)},left);return}__aiondxDrain(d)}'
  + 'function __aiondxDispatch(d,a,s){if(a!=="message.stream"){__aiondxDrain(d);d(a,s);return}__aiondxQ.push([a,s]);'
  + 'if(__aiondxQ.length>=' + MAX_WAITING + '){__aiondxDrain(d);return}'
  + 'if(__aiondxT===null)__aiondxT=setTimeout(function(){__aiondxFire(d)},Math.max(0,__aiondxNext-performance.now()))}\n';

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
module.exports = { patchAssets, EDITS, STREAM_HELPER, VARS_HELPER };
