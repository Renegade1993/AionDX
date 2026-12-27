#!/usr/bin/env node
/**
 * test-live-window-webrtc.js - can a page in the preview get out by another way than a request? The part of the window guard's test that runs alone, on
 * any finished stage, which stays as it is. A previewed page opens a peer connection with made-up STUN and TURN names, makes an offer, waits until the
 * search for ways is over, and tries WebTransport to another made-up name. Once as a file and once from a port on this PC, as an Office preview comes.
 * Wanted: no way in its list, no look-up of any of the names, no UDP socket. The list comes from the page, the rest from the net log.
 *
 *   node tools\test-live-window-webrtc.js --edge                       the control, first: the same page in plain headless Edge MUST find ways, ask for
 *                                                                      the names and open UDP, or the page and the reading of the net log prove nothing
 *   node tools\test-live-window-webrtc.js --stage <absolute path>      the built app, on a hidden desktop with throwaway folders
 * Only names that end in .invalid; the one server listens on 127.0.0.1. No address is printed.
 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { spawn, spawnSync } = require('child_process'), { pathToFileURL } = require('url');
const arg = (n) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : null; };
const stage = arg('--stage'), edge = process.argv.includes('--edge');
if (edge === !!stage || (stage && !path.isAbsolute(stage))) { console.log('give --edge or --stage <absolute path>'); process.exit(2); }
for (const k of Object.keys(process.env)) if (/^(CLAUDE|ANTHROPIC|CODEX|OPENAI|AION)/i.test(k)) delete process.env[k];
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-webrtc-')), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + JSON.stringify(detail).slice(0, 700) + ']')); };

// every page has names of its own: a look-up that was made once isn't made again
const NAMES = (k) => ({ stun: `stun.${k}.aiondx-test.invalid`, turnUdp: `turn-udp.${k}.aiondx-test.invalid`, turnTcp: `turn-tcp.${k}.aiondx-test.invalid`, transport: `transport.${k}.aiondx-test.invalid` });
const PAGE = (k, report) => { const n = NAMES(k); return `<!doctype html><title>made up</title><body>made up<script>
(async () => { const out = { ways: [], errors: 0, state: '', transport: '' };
  try { const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:${n.stun}:3478' }, { urls: 'turn:${n.turnUdp}:3478?transport=udp', username: 'x', credential: 'x' }, { urls: 'turn:${n.turnTcp}:3478?transport=tcp', username: 'x', credential: 'x' }] });
    pc.onicecandidate = (e) => { if (e.candidate && e.candidate.candidate) out.ways.push(e.candidate.type + ' ' + e.candidate.protocol); };
    pc.onicecandidateerror = () => { out.errors++; };
    pc.createDataChannel('x'); await pc.setLocalDescription(await pc.createOffer());
    for (let i = 0; i < 150 && pc.iceGatheringState !== 'complete'; i++) await new Promise((r) => setTimeout(r, 100));
    out.state = pc.iceGatheringState; out.inOffer = (pc.localDescription.sdp.match(/^a=candidate:/gm) || []).length;
  } catch (e) { out.state = 'failed: ' + e.name; }
  if (typeof WebTransport === 'undefined') out.transport = 'not there';
  else try { const t = new WebTransport('https://${n.transport}:4433/'); t.closed.catch(() => 0); out.transport = await Promise.race([t.ready.then(() => 'open', (e) => 'refused: ' + e.name), new Promise((r) => setTimeout(() => r('no answer'), 8000))]); } catch (e) { out.transport = 'refused at once: ' + e.name; }
  window.made = out; ${report ? `fetch('${report}', { method: 'POST', mode: 'no-cors', body: JSON.stringify(out) });` : ''}
})();</script>`; };

/** What the net log says between two times: which of the names were looked up, where else they appear, and the UDP sockets by what they are for. */
function readLog(file, from, to, names) {
  let t = fs.readFileSync(file, 'utf8').trimEnd(), log;
  try { log = JSON.parse(t); } catch { log = JSON.parse(t.replace(/,\s*$/, '') + ']}'); }   // a program that was ended doesn't close its log
  const type = Object.fromEntries(Object.entries(log.constants.logEventTypes).map(([k, v]) => [v, k])), offset = Number(log.constants.timeTickOffset);
  const looked = new Set(), elsewhere = new Set(), udp = new Map(); let events = 0;
  for (const e of log.events) {
    const at = Number(e.time) + offset, name = type[e.type] || String(e.type), text = JSON.stringify(e.params || {});
    for (const n of names) if (text.includes(n)) { if (/^(?:HOST_RESOLVER|DNS_)/.test(name)) looked.add(n); else elsewhere.add(n + ' in ' + name); }
    if (at < from || at > to) continue;
    events++;
    if (/^UDP_/.test(name)) { const u = udp.get(e.source.id) || { to: '' }; if (e.params && e.params.address && /CONNECT|SENT/.test(name)) u.to = e.params.address; udp.set(e.source.id, u); }
  }
  // Chromium's own: a look whether this PC has IPv6 (nothing is sent), and its questions to the name server
  const kind = (u) => (/^\[2001:4860:4860::8888\]/.test(u.to) ? 'IPv6 look' : /:53$/.test(u.to) ? 'name server' : /:5353$/.test(u.to) ? 'mDNS' : 'other'), sockets = {};
  for (const u of udp.values()) sockets[kind(u)] = (sockets[kind(u)] || 0) + 1;
  return { events, looked: [...looked].sort(), elsewhere: [...elsewhere].sort(), sockets, foreign: (sockets.other || 0) + (sockets.mDNS || 0) };
}
const tell = (k, page, net) => { console.log('      ' + k + ', the page says: ' + JSON.stringify(page)); if (net) console.log('      ' + k + ', the net log says: ' + JSON.stringify(net)); };

(async () => {
  const reports = [], pages = {};
  const srv = http.createServer((q, r) => { if (q.method === 'POST') { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => { reports.push(JSON.parse(b)); r.end(); }); return; } r.writeHead(200, { 'content-type': 'text/html' }); r.end(pages[q.url] || ''); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const here = 'http://127.0.0.1:' + srv.address().port, KINDS = ['file', 'port'], seen = {};
  const make = (k, report) => { const html = PAGE(k, report ? here + '/report' : ''); if (k === 'port') { pages['/page'] = html; return here + '/page'; } const f = path.join(root, 'made-up.html'); fs.writeFileSync(f, html); return pathToFileURL(f).href; };
  if (edge) {
    const exe = ['C:\\Program Files (x86)', 'C:\\Program Files'].map((d) => d + '\\Microsoft\\Edge\\Application\\msedge.exe').find((f) => fs.existsSync(f));
    for (const k of KINDS) {
      const log = path.join(root, k + '.json'), t0 = Date.now();
      const child = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions', '--user-data-dir=' + path.join(root, 'edge-' + k), '--log-net-log=' + log, make(k, true)], { stdio: 'ignore', windowsHide: true });
      for (let i = 0; i < 300 && !reports.length; i++) await sleep(100);
      const t1 = Date.now(); await sleep(1500);
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }); await sleep(800);   // only the one started here
      const page = reports.splice(0)[0], net = readLog(log, t0, t1, Object.values(NAMES(k)));
      tell(k, page, net);
      check('control, ' + k + ': plain Edge finds UDP ways', !!page && page.ways.some((w) => / udp$/.test(w)), page);
      check('control, ' + k + ': it looks up the STUN and the TURN name', ['stun', 'turnUdp'].every((x) => net.looked.includes(NAMES(k)[x])), net.looked);
      check('control, ' + k + ': it looks up the WebTransport name', net.looked.includes(NAMES(k).transport), [net.looked, page && page.transport]);
      check('control, ' + k + ': the net log shows its UDP sockets', net.foreign > 0, net.sockets);
    }
  } else {
    const { launch } = require('./live-app');
    const dir = (n) => { const d = path.join(root, n); fs.mkdirSync(d, { recursive: true }); return d; };
    const D = { home: dir('home'), roaming: dir('home/AppData/Roaming'), local: dir('home/AppData/Local'), codex: dir('home/.codex') }, log = path.join(root, 'net.json'), when = {};
    let app = null;
    try {
      app = await launch({ stage, port: 9652, profile: path.join(root, 'profile'), deadlineMs: 240000, args: ['--log-net-log=' + log], env: { USERPROFILE: D.home, HOME: D.home, APPDATA: D.roaming, LOCALAPPDATA: D.local, CODEX_HOME: D.codex, CLAUDE_CONFIG_DIR: path.join(D.home, '.claude') } });
      let up = false;
      for (let i = 0; i < 120 && !up; i++) { up = (await app.js('!!(window.__aionDx && window.__coreCsrfToken && window.__backendPort)').catch(() => false)) === true; if (!up) await sleep(500); }
      check('the app is up', up);
      await app.firstRunDone();
      for (const k of KINDS) {
        const url = make(k, false), from = Date.now();
        await app.js(`(() => { const v = document.createElement('webview'); v.id = 'rtc'; v.src = ${JSON.stringify(url)}; v.style.cssText = 'position:fixed;left:0;top:0;width:300px;height:200px;z-index:99999'; document.body.append(v); return 0; })()`);
        let page = null;
        for (let i = 0; i < 60 && !page; i++) { await sleep(500); page = await app.js(`document.getElementById('rtc').executeJavaScript('window.made || null')`).catch(() => null); if (!page || typeof page !== 'object' || !page.ways) page = null; }
        await sleep(1500); when[k] = [from, Date.now()]; seen[k] = page;
        await app.js(`document.getElementById('rtc').remove(); 0`); await sleep(500);
      }
    } catch (e) { check('the run went through', false, e.stack || String(e)); }
    finally { if (app) try { await app.close(); } catch (e) { check('the link handler is the user\'s own again', false, e.message); } }
    for (const k of KINDS) {
      if (!when[k]) { check(k + ': the page was opened', false); continue; }
      const page = seen[k], net = readLog(log, when[k][0], when[k][1], Object.values(NAMES(k)));
      tell(k, page, net);
      check(k + ': the page ran, and its search for ways came to an end', !!page && page.state === 'complete', page);
      check(k + ': it found no way out', !!page && !page.ways.length && !page.inOffer, page);
      check(k + ': WebTransport doesn\'t open', !!page && page.transport !== 'open' && page.transport !== '', page);
      check(k + ': none of the names was looked up', net.events > 0 && !net.looked.length, net.looked);
      check(k + ': no UDP socket was opened for it', net.events > 0 && !net.foreign, net.sockets);
    }
  }
  srv.closeAllConnections(); srv.close();
  console.log('\n' + pass + '/' + (pass + fail) + ' passed; throwaway folder ' + root);
  process.exitCode = fail ? 1 : (process.exitCode || 0);
})();
