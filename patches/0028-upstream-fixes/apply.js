#!/usr/bin/env node
/**
 * AionDX patch 0028-upstream-fixes: AionUi's own fixes made after 2.2.2 (its main branch, November 4th, 2026), carried into the built bundle
 * until a release brings them.
 *
 *   node patches\0028-upstream-fixes\apply.js <extracted-asar-root>
 *
 *  - 799b828eb (#4206): Enter that only confirms an input-method candidate (Chinese, Japanese, Korean typing) no longer sends the message.
 *  - d1b844dc2 (#4361): on a touch screen Enter inserts a new line; the send button sends.
 *  - b8f0923ad (#4321): copying falls back to the older way when the browser's clipboard refuses, instead of copying nothing.
 *  - e59b0c1d1 (#4186): a chat opened while its agent is already running lists the agent's slash commands at once.
 *
 * Each anchor is a regex that survives the bundler renaming variables and must match exactly once, or nothing is written and the exit code
 * is 1. Re-running on a patched tree changes nothing. When AionUi's release with these is taken, this patch is dropped.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const EDITS = [
  {
    name: 'Enter while composing, and on a touch screen',
    done: /__dxTouch\(\)/,
    anchor: /createKeyDownHandler:\(([\w$]+),([\w$]+)\)=>([\w$]+)=>\{([\w$]+)\.current\|\|\2\?\.\(\3\)\|\|\3\.key==="Enter"&&!\3\.shiftKey&&\(\3\.preventDefault\(\),\1\(\)\)\}/g,
    replace: (m, send, intercept, ev, composing) => 'createKeyDownHandler:(' + send + ',' + intercept + ')=>' + ev + '=>{var __dxTouch=function(){return typeof window.matchMedia==="function"&&window.matchMedia("(hover: none) and (pointer: coarse)").matches};'
      + composing + '.current||' + ev + '.nativeEvent&&(' + ev + '.nativeEvent.isComposing||' + ev + '.nativeEvent.keyCode===229)||' + intercept + '?.(' + ev + ')||'
      + ev + '.key==="Enter"&&!' + ev + '.shiftKey&&!__dxTouch()&&(' + ev + '.preventDefault(),' + send + '())}',
  },
  {
    name: 'copying falls back when the clipboard refuses',
    done: /catch\(__dxc\)/,
    anchor: /(if\(navigator\.clipboard&&window\.isSecureContext\)\{)await navigator\.clipboard\.writeText\(([\w$]+)\);return\}/g,
    replace: (m, head, text) => head + 'try{await navigator.clipboard.writeText(' + text + ');return}catch(__dxc){console.warn("[copyText] the clipboard refused; copying the other way",__dxc)}}',
  },
  {
    name: 'slash commands listed for a running chat',
    done: /__dxSlash/,
    anchor: /\.useEffect\(\(\)=>\{if\(([\w$]+)\?\.skipWarmup&&!\1\.prepareRuntime\)return;(?=let ([\w$]+)=!1;const ([\w$]+)=\1\?\.prepareRuntime\?\.\(\)\?\?[\w$]+\(([\w$]+)\);return \3\.then\(\(\)=>\{if\(!\2\)return ([\w$]+)\(\4\)\}\)\.then\(([\w$]+)=>\{\2\|\|\6\?\.length&&([\w$]+)\(\6\)\}\))/g,
    replace: (m, options, stop, ready, conv, fetchCommands, list, set) => '.useEffect(()=>{if(' + options + '?.skipWarmup&&!' + options + '.prepareRuntime){let __dxSlash=!1;'
      + fetchCommands + '(' + conv + ').then(' + list + '=>{__dxSlash||' + list + '?.length&&' + set + '(' + list + ')}).catch(()=>{});return()=>{__dxSlash=!0}}',
  },
];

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
    out[hits[0]] = out[hits[0]].replace(e.anchor, e.replace);
    notes.push(e.name + ': ' + hits[0]);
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
    for (const note of notes) console.log('0028: ' + note);
    return 0;
  } catch (e) {
    console.error('0028: ' + e.message);
    return 1;
  }
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { patchAssets, EDITS };
