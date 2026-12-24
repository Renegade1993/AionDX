// The stock desktop renderer and web UI share the same WebSocket and lane components.
// Pin the edits to the 2.2.2 bundles and check every anchor before writing either file.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { laneRecovery } = require('./lanes');
const mark = '/*AIONDX-0027*/';

function once(source, anchor, replacement) {
  const at = source.indexOf(anchor);
  if (at < 0 || source.indexOf(anchor, at + 1) !== -1) throw Error('0027 expected one copy of ' + anchor.slice(0, 74));
  return source.slice(0, at) + replacement + source.slice(at + anchor.length);
}

function patchSocket(source) {
  // Hs is the existing retry timer, ei the attempt number, ti the login latch.
  // Both a passive status check and an explicit login invoke Mv.
  if (!source.includes('const yF=1008,') || !source.includes('pN as eU') ||
      !source.includes('function Mv(){ti&&(ti=!1,ei=0,Si())}')) throw Error('0027 realtime exports changed');
  const refresh = source.match(/async function fF\(\)\{[^\n]*?\}(?=function Si\(\))/)?.[0];
  if (!refresh?.includes('await Tl()')) throw Error('0027 realtime refresh changed');
  let s = once(source, refresh, mark + `
let dxClosing = false, dxOpened = null, dxLogin = 0;
function dxCancelRetry() {
  if (Hs !== null) clearTimeout(Hs);
  Hs = null;
}
async function fF() {
  if (dxClosing || ti || Bc) return;
  Bc = true;
  const login = dxLogin;
  dxCancelRetry();
  const socket = En;
  En = null;
  if (dxOpened !== null && performance.now() - dxOpened >= 30000) ei = 0;
  dxOpened = null;
  if (socket) socket.close();
  let refreshed = false;
  try { refreshed = await Tl(); } finally {
    Bc = false;
    if (!dxClosing) {
      if (refreshed || login !== dxLogin) Rv();
      else { ti = true; b$(); }
    }
  }
}
if (typeof window !== 'undefined') window.addEventListener('pagehide', event => {
  if (!event.persisted) {
    dxClosing = true;
    dxCancelRetry();
    if (En) En.close();
  }
});
`);
  s = once(s, 'function Si(){if(typeof window>',
    'function Si(){if(dxClosing || Bc || Hs !== null || En) return;if(typeof window>');
  // 0027-fast-streams goes first in a build. It hands live updates over in batches, and tells the page of a reconnect with an event of its own,
  // on which each chat empties its list and loads it again. The reload here keeps the list and the reader's place, so that event goes.
  // What waits for its batch belongs before the reconnect, so it is handed over first.
  const batched = s.includes('function __aiondxDispatch(');
  const tell = 'Pv(mF,{timestamp:Date.now()})';
  s = once(s, 'const n=Dv;Dv=!0,ei=0,n&&' + (batched ? '(' + tell + ',window.dispatchEvent(new Event("aiondx-reconnected")))' : tell),
    'if(En!==t||dxClosing||ti)return;dxOpened=performance.now();const n=Dv;Dv=!0,n&&' + (batched ? '(window.__aiondxFlushStream(),' + tell + ')' : tell));
  s = once(s, 'const o=En===t;if(o&&(En=null),o&&Vr()&&n.code===yF){bF();return}Rv()', `
    if (En !== t) return;
    En = null;
    if (dxOpened !== null && performance.now() - dxOpened >= 30000) ei = 0;
    dxOpened = null;
    if (n.code === yF && Vr()) { fF(); return; }
    Rv()`);
  const deliver = batched ? 'a&&__aiondxDispatch(Pv,a,s)' : 'a&&Pv(a,s)';
  s = once(s, 'Vr()&&gF(a,s)){fF();return}' + deliver, 'En!==t||dxClosing||ti)return;if(Vr()&&gF(a,s)){fF();return}' + (batched ? 'a&&dxHand(a,s)' : deliver));
  // A question for the user comes as a live update as well (the same three types as in the bundle's own list), and would wait for its batch: a
  // second or more for a chat out of view, longer in a hidden window, whose timers the browser slows down. Like every other event it is handed
  // over inside the socket's event, after what waits for its chat.
  if (batched) s = once(s, 'function Pv(e,t){', `function dxHand(name, data) {
  const asks = name === 'message.stream' && (data?.type === 'acp_permission' || data?.type === 'permission' || data?.type === 'ask');
  if (!asks) return __aiondxDispatch(Pv, name, data);
  __aiondxDrain(false, data.conversation_id);
  Pv(name, data);
}
function Pv(e,t){`);
  s = once(s, 'function Mv(){ti&&(ti=!1,ei=0,Si())}async function bF(){await Tl()&&(ei=0,Si())}', `
function Mv(explicit = false) {
  if (dxClosing || (!ti && !explicit)) return;
  if (explicit) {
    dxLogin++;
    dxCancelRetry();
    ei = 0;
  }
  ti = false;
  Rv();
}`);
  s = once(s, 'D2()?.(),Mv()),{success:!0}', 'D2()?.(),Mv(true)),{success:!0}');
  // One line in the log per update that comes after a chat's turn has ended: a step in the background sends several a second, which was
  // 10 MB in two hours. One per chat and minute says as much.
  s = once(s, 'HAa=(e,t)=>{Ao.writeRendererLog.invoke({level:"warn",tag:"conversationRuntimeView",message:"late_stream_ignored_for_runtime"',
    'dxLate=new Map,HAa=(e,t)=>{const o=performance.now();if(o-(dxLate.get(e)??-6e4)<6e4)return;dxLate.set(e,o),' +
    'Ao.writeRendererLog.invoke({level:"warn",tag:"conversationRuntimeView",message:"late_stream_ignored_for_runtime"');
  return once(s, 'if(ti||Bc||Hs)return;const e=Math.min(1e3*Math.pow(2,ei),3e4);ei++', `
    if(dxClosing || ti || Bc || Hs !== null || En) return;
    const base = Math.min(1000 * 2 ** ei, 30000);
    const e = Math.min(30000, Math.round(base * (0.95 + Math.random() * 0.10)));
    ei = Math.min(ei + 1, 5)`);
}

function patchLanes(source) {
  if (!source.includes('from"./index-S6lvnzMQ.js"') || !source.includes('Nl=e=>{const t=Re(),o=Ze(),r=zo(),s=et()') ||
      !source.includes('g.current=I,M(I)') || !source.includes('Qa({messages:t,itemCount:v.length})'))
    throw Error('0027 message list hooks changed');
  let s = once(source, 'import{H as X,de as Dn,', 'import{eU as dxRealtime,H as X,de as Dn,');
  s = once(s, 'function Qa({messages:e,itemCount:t}){',
    mark + '\nconst dxLanes = (' + laneRecovery.toString() + ')(u, dxRealtime, X, Tn, An, tt, sn, pe);\nfunction Qa({messages:e,itemCount:t}){');
  s = once(s, 'function on(e,t,o){if(!e)return t||[];', 'function on(e,t,o){if(!e||dxLanes.late(e))return t||[];');
  s = once(s, 'if(m.current=N,p.current=Y,!ee){',
    'if(m.current=N,p.current=Y,dxLanes.held.has(e)){c.current=!0;return}if(!ee){');
  const hook = '},[N,l,r.hasMoreBefore,r.isLoadingBefore]);';
  s = once(s, hook, hook + 'const dxRow=dxLanes.useRecovery(i?.conversation_id,t,Re(),et(),g);');
  // Pieces wait here for a timer. A reload empties this queue before it puts the saved rows in.
  const stop = 'u.useEffect(()=>()=>{o.current!==null&&clearTimeout(o.current)},[])';
  s = once(s, stop, stop + ',u.useEffect(()=>dxLanes.queue(e,()=>{o.current!==null&&(clearTimeout(o.current),r())}),[e,r])');
  // Stock moves the list by what an older page added, also when a reload has already added those rows.
  s = once(s, 'isLoadingBefore:!0}));try{const s=await An(', 'isLoadingBefore:!0}));const dxMoves=dxLanes.moves(e);try{const s=await An(');
  s = once(s, 'i=s.items.map(tt);return r(i),',
    'i=s.items.map(tt);if(dxLanes.moves(e)!==dxMoves)return o(a=>({...a,isLoadingBefore:!1})),!1;return r(i),');
  return once(s, 'n.createElement(n.Fragment,{key:Ee(I)||k},he(k,I))', 'dxRow(Nn(I),Ee(I)||k,he(k,I))');
}

function apply(root, check) {
  const dir = path.join(root, 'out', 'renderer', 'assets');
  const edits = [['index-S6lvnzMQ.js', patchSocket], ['MessageList-CZ_dOsHL.js', patchLanes]].map(([file, patch]) => {
    const name = path.join(dir, file);
    const source = fs.readFileSync(name, 'utf8');
    return { name, data: source.includes(mark) ? null : patch(source) };
  });
  if (!check) for (const edit of edits) if (edit.data !== null) fs.writeFileSync(edit.name, edit.data);
  console.log('0027 live connection: ' + edits.filter(e => e.data !== null).length + (check ? ' bundles ready' : ' bundles patched'));
}
if (require.main === module) apply(process.argv[2], process.argv.includes('--check'));
module.exports = { patchSocket, patchLanes };
