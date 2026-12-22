#!/usr/bin/env node
/** Patch 0028 on text shaped like the bundle's, and the edited code run. node patches\0028-upstream-fixes\test.js */
'use strict';
const { patchAssets } = require('./apply');

let ran = 0, failed = 0;
const ok = (name, cond, extra) => { ran++; if (!cond) { failed++; console.log('FAIL ' + name + (extra === undefined ? '' : ' ' + JSON.stringify(extra))); } };

const hook = 'const Ut=()=>{const a=o.useRef(!1);return{createKeyDownHandler:(i,p)=>E=>{a.current||p?.(E)||E.key==="Enter"&&!E.shiftKey&&(E.preventDefault(),i())}}};';
const clip = 'const ss=async e=>{if(navigator.clipboard&&window.isSecureContext){await navigator.clipboard.writeText(e);return}fallback(e)};';
const acp = 'u.useEffect(()=>{if(t?.skipWarmup&&!t.prepareRuntime)return;let c=!1;const _=t?.prepareRuntime?.()??et(e);return _.then(()=>{if(!c)return st(e)}).then(g=>{c||g?.length&&C(g)}).catch(()=>{})},[e]);';
const files = { 'useX.js': hook, 'index.js': clip, 'Acp.js': acp };
const once = patchAssets(files);
ok('every edit applied', once.notes.length === 3 && !once.notes.some((n) => /already/.test(n)), once.notes);
const twice = patchAssets(once.files);
ok('a second run changes nothing', Object.keys(files).every((n) => twice.files[n] === once.files[n]));
let threw = '';
try { patchAssets({ 'useX.js': 'nothing' }); } catch (e) { threw = e.message; }
ok('a changed bundle stops the build', /anchor not found/.test(threw), threw);

// the Enter handler, run
const makeHandler = (touch) => {
  const window = { matchMedia: () => ({ matches: touch }) };
  const o = { useRef: (v) => ({ current: v }) };
  const Ut = new Function('o', 'window', once.files['useX.js'] + 'return Ut;')(o, window);
  let sent = 0;
  const h = Ut().createKeyDownHandler(() => { sent++; }, () => false);
  return { press: (e) => { let prevented = false; h(Object.assign({ key: 'Enter', shiftKey: false, preventDefault: () => { prevented = true; }, nativeEvent: {} }, e)); return { sent, prevented }; } };
};
ok('Enter sends', makeHandler(false).press({}).sent === 1);
ok('Shift+Enter does not', makeHandler(false).press({ shiftKey: true }).sent === 0);
ok('confirming a candidate does not send', makeHandler(false).press({ nativeEvent: { isComposing: true } }).sent === 0);
ok('nor the keyCode 229 some browsers give', makeHandler(false).press({ nativeEvent: { keyCode: 229 } }).sent === 0);
const onTouch = makeHandler(true).press({});
ok('on a touch screen Enter is left to the box, which adds a line', onTouch.sent === 0 && !onTouch.prevented, onTouch);

// copying, run with a clipboard that refuses
(async () => {
  let fellBack = '';
  const ss = new Function('navigator', 'window', 'fallback', 'console', once.files['index.js'] + 'return ss;')(
    { clipboard: { writeText: () => Promise.reject(new Error('not allowed')) } }, { isSecureContext: true }, (t) => { fellBack = t; }, { warn: () => {} });
  await ss('words');
  ok('a refused clipboard falls back', fellBack === 'words', fellBack);
  console.log(ran - failed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
