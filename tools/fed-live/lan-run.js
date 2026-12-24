#!/usr/bin/env node
/**
 * fed-live/lan-run.js - the two-PC LAN run, this PC's side (A). Interactive: the user runs it in a terminal on this PC and does
 * B's part on the other PC when asked. The checklist and the firewall rule are in tools\fed-live\lan-run.md; read it first.
 *
 *   node tools\fed-live\lan-run.js --stage <built app> [--port N] [--ip A's LAN address]
 *
 * A is the staged build in a THROWAWAY profile (tools\fed-live\instance.js, lan mode: federation on 127.0.0.1 and this PC's one
 * LAN address, port 47840, never on every address; mobile bridge loopback-only). Nothing of the installed AionDX or the user's data is used on this PC. B is whatever
 * runs on the new PC (the portable install). This script never creates a firewall rule: it only reads whether one exists.
 * At every prompt: Enter or y = yes/done, n = no, s = skip the step. Ctrl+C at any time closes A, puts everything on this PC back and
 * still writes the results; B then has to be cleaned up by hand (lan-run.md, section 4). The run ends itself after 80 minutes. Results go to %TEMP%\aiondx-fed-lan-<time>.json.
 */
'use strict';
const admin = require('./admin.js');
const { ruleProblem } = require('./firewall-check.js');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { spawnSync } = require('child_process');
const inst = require('./instance');
const pkey = require('./protocol-key');
const { sleep } = inst;

const argv = process.argv.slice(2);
const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
const STAGE = path.resolve(arg('--stage') || path.join(__dirname, '..', '..', 'vendor', 'release', 'stage', 'AionDX'));
const ADMIN = '/api/federation/admin', V1 = '/api/federation/v1';
const PORT = Number(arg('--port') || 47840);   // the default port (ADDENDUM-1 amendments)
const B_TEAM = 'QA LAN B';   // the test team's name on B: the People view may carry a team's name without its id
const FAKE_AGENT = path.join(__dirname, 'fake-agent.js');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
// Ctrl+C, a closed window or the end of the input must reach the finally below: readline itself leaves a pending question open for ever,
// with A's LAN listener on. Registered before live-app's own handlers, which would end this process at once.
let stopped = null;
const closed = new Promise((_, rej) => rl.once('close', () => { stopped = stopped || 'the input was closed (Ctrl+C?)'; rej(new Error('stopped: ' + stopped)); }));
closed.catch(() => {});
for (const s of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(s, () => rl.close());
// The window was closed: Windows ends this process seconds later, too soon for the finally. live-app's own exit handler ends the app and
// puts the aionui:// handler back at once.
process.on('SIGHUP', () => process.exit(130));
const goOn = () => { if (stopped) throw new Error('stopped: ' + stopped); };
const RUN_MS = 80 * 60000;
setTimeout(() => { stopped = 'the run took longer than ' + RUN_MS / 60000 + ' minutes'; rl.close(); }, RUN_MS).unref();
const question = (q) => Promise.race([closed, new Promise((res) => rl.question(q, res))]);
const ask = async (q) => (await question('\n>>> ' + q + '\n    [Enter=yes/done, n=no, s=skip] ')).trim().toLowerCase();
const askText = async (q) => (await question('\n>>> ' + q + '\n    ')).trim();
const results = [];
function rec(id, name, state, detail) {
  results.push({ id, name, state, detail: String(detail || '') });
  console.log(state.padEnd(8) + id.padEnd(7) + name + (detail ? '   [' + String(detail).slice(0, 300) + ']' : ''));
}
const yes = (a) => a === '' || a === 'y' || a === 'yes';
async function manual(id, name, question) {
  const a = await ask(question);
  rec(id, name, a === 's' ? 'SKIP' : yes(a) ? 'PASS' : 'FAIL', 'The user, on B: ' + (a || 'yes'));
  return yes(a);
}
const failed = (...ids) => results.some((r) => ids.includes(r.id) && r.state === 'FAIL');
const waitFor = async (fn, ms, every) => { for (let t = 0; t < ms; t += (every || 1000)) { if (stopped) throw new Error('stopped: ' + stopped); const v = await fn(); if (v) return v; await sleep(every || 1000); } return null; };
const ok = (r) => r.status >= 200 && r.status < 300;
const PRIVATE4 = (a) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)\d/.test(a);
const LOOPBACK = (a) => a === '127.0.0.1' || a === '[::1]' || a === '::1';
/** Runs a read-only netsh query. Null when it could not be read, which is never taken for "off" or "absent". */
function netsh(...args) {
  const r = spawnSync('netsh', ['advfirewall', ...args], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  return r.error || !String(r.stdout || '').trim() ? null : r.stdout;
}
/** Why this PC's firewall would not let B in as the checklist describes, or null when it is fine. */
function firewallProblem(port, program, ip) {
  const st = netsh('show', 'currentprofile', 'state');
  const states = st ? [...st.matchAll(/^State\s+(ON|OFF)\s*$/gim)].map((m) => m[1].toUpperCase()) : [];
  if (!states.length) return 'the state of Windows Firewall could not be read: ' + JSON.stringify((st || '').slice(0, 120));
  console.log('Windows Firewall on this PC: ' + states.join(', '));
  if (!states.includes('ON')) return null;
  const out = netsh('firewall', 'show', 'rule', 'name=AionDX federation', 'verbose');
  if (out === null) return 'the firewall rules could not be read';
  return ruleProblem(out, { port, program, ip });
}
/** The category Windows gives the network that holds this address: Private, Public, DomainAuthenticated, or null. Read only. */
function networkCategory(ip) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    'Get-NetIPAddress -IPAddress "' + ip + '" | ForEach-Object { (Get-NetConnectionProfile -InterfaceIndex $_.InterfaceIndex).NetworkCategory }'], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  return String(r.stdout || '').trim().split(/\s+/)[0] || null;
}
function listening(port) {
  const out = spawnSync('netstat', ['-ano'], { encoding: 'utf8', windowsHide: true }).stdout || '';
  return out.split(/\r?\n/).map((l) => l.trim().split(/\s+/)).filter((c) => c[0] === 'TCP' && c[3] === 'LISTENING' && c[1] && c[1].endsWith(':' + port))
    .map((c) => ({ addr: c[1].slice(0, c[1].length - String(port).length - 1), pid: c[4] }));
}
// The real LAN address first: virtual switches and VPNs (vEthernet, NordLynx, Radmin ...) are skipped, 192.168 before 10 and 172. --ip overrides.
const lanIPv4 = () => (arg('--ip') ? [arg('--ip')] : Object.entries(os.networkInterfaces())
  .filter(([name]) => !/vethernet|virtual|vpn|nord|radmin|bluetooth|pdanet|hyper-v|wsl|loopback/i.test(name))
  .flatMap(([, list]) => list).filter((a) => a.family === 'IPv4' && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address))
  .map((a) => a.address).sort((a, b) => Number(b.startsWith('192.168.')) - Number(a.startsWith('192.168.'))));

(async () => {
  const startedAt = Date.now();
  if (!fs.existsSync(path.join(STAGE, 'AionDX.exe'))) { console.log('no app at ' + STAGE); process.exit(2); }
  console.log('This PC (A): ' + os.hostname() + ', LAN addresses ' + JSON.stringify(lanIPv4()) + '\nstage ' + STAGE);
  const ip = lanIPv4()[0];
  if (!ip) { console.log('STOP: no private LAN address found on this PC; name it with --ip'); process.exit(2); }
  if (!PRIVATE4(ip) || !Object.values(os.networkInterfaces()).flat().some((a) => a.address === ip)) { console.log('STOP: ' + ip + ' is not a private address of this PC'); process.exit(2); }
  // ---- preflight: the user's go, the port, the firewall (read only)
  const go = await askText('This opens a LAN listener on this PC (' + ip + ' port ' + PORT + ', a throwaway AionDX profile) for this run only. Type GO to start.').catch(() => '');
  if (go !== 'GO') { console.log('not started'); rl.close(); process.exit(0); }
  if (listening(PORT).length) { console.log('STOP: port ' + PORT + ' is already in use: ' + JSON.stringify(listening(PORT)) + ' (pick another with --port)'); rl.close(); process.exit(2); }
  const cat = networkCategory(ip);
  if (cat !== 'Private') { console.log('STOP: the network of ' + ip + ' is ' + (cat || 'unknown') + ', not Private. See lan-run.md, section 0.'); rl.close(); process.exit(2); }
  const fw = firewallProblem(PORT, path.join(STAGE, 'resources', 'bundled-aioncore', 'win32-x64', 'aioncore.exe'), ip);
  if (fw) { console.log('STOP: ' + fw + '. See lan-run.md, section 2 (add-firewall-rule.cmd makes the rule), then run this again.'); rl.close(); process.exit(2); }
  let key; try { key = pkey.snapshot(); } catch (e) { console.log('STOP: ' + e.message); process.exit(2); }
  let A = null, team = null;
  const ownPids = () => listening(PORT).map((l) => l.pid);
  try {
    A = await inst.start('LAN-A', { stage: STAGE, cdpPort: 9563, lan: true, fedPort: PORT, deadlineMs: 90 * 60000 });   // after RUN_MS, whose way out also writes the results
    goOn();
    const st = await A.S('GET', ADMIN + '/status');
    if (st.status === 404 || st.status === 405) { rec('L0', 'federation is in this build', 'FAIL', 'GET status ' + st.status); return; }
    goOn();   // the next call opens the listener
    const on = await A.S('PUT', ADMIN + '/settings', { enabled: true, label: 'QA-A (this PC)', port: PORT, extraBinds: [ip] });
    if (ok(on)) await waitFor(() => listening(PORT).some((x) => x.addr === ip), 15000);
    // Loopback and the one address that was chosen, never 0.0.0.0 or [::]
    const l = listening(PORT);
    const offered = ((on.data && on.data.listener && on.data.listener.addresses) || []).map((a) => String(a).replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, '$1'));
    rec('L1', 'A listens on ' + ip + ' and loopback only, port ' + PORT + ', in one process, and offers no other address',
      ok(on) && l.some((x) => x.addr === ip) && l.every((x) => x.addr === ip || LOOPBACK(x.addr)) && new Set(l.map((x) => x.pid)).size === 1 &&
      offered.includes(ip) && offered.every((a) => a === ip || LOOPBACK(a)) ? 'PASS' : 'FAIL',
      on.status + ' ' + JSON.stringify(l) + ' offers ' + JSON.stringify(offered));
    if (failed('L1')) { console.log('STOP: the listener is not what it must be; closing it now.'); return; }
    // ---- the listener from the LAN side, before any pairing (A's own LAN address, then B as the unpaired host)
    const probe = async (method, p, body) => { try { const r = await fetch('http://' + ip + ':' + PORT + p, { method, headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(5000) }); return r.status + ' ' + (await r.text()).slice(0, 80); } catch (e) { return 'error ' + (e.cause && e.cause.code || e.message); } };
    const hello = await probe('GET', '/api/fed/v1/hello');
    const adminOver = await probe('GET', '/api/federation/admin/status');
    const other = await probe('GET', '/api/settings');
    const hs = await probe('POST', '/api/fed/v1/session', '{}');
    rec('L2', 'over the LAN address the fed port serves only /api/fed/v1/*: hello answers, admin and app routes are 404, a junk handshake is refused',
      /^200 /.test(hello) && /^404/.test(adminOver) && /^404/.test(other) && /^4\d\d/.test(hs) ? 'PASS' : 'FAIL',
      'hello ' + hello + ' | admin ' + adminOver + ' | /api/settings ' + other + ' | session ' + hs);
    if (failed('L2')) { console.log('STOP: the LAN port answers something it must not; closing it now.'); return; }
    const curl = (args, p, expect) => '  curl.exe -s -m 5 -w " HTTP %{http_code}\\n" ' + args + 'http://' + ip + ':' + PORT + p + '\n      -> ' + expect + '\n';
    console.log('\nOn B (the new PC), in PowerShell, run these four and compare. HTTP 000 means A was not reached: answer n.\n' +
      curl('', '/api/fed/v1/hello', 'HTTP 200 and a short JSON with v and an id, no PC or person name') +
      curl('-X POST -d "{}" ', '/api/fed/v1/session', 'HTTP 4xx (400 to 499), never a session') +
      curl('', '/api/federation/admin/status', 'HTTP 404') +
      curl('', '/api/settings', 'HTTP 404'));
    if (!(await manual('L3', 'B, not paired yet, is refused: hello only, no session, no admin or app routes', 'Did all four answers on B match?')) && failed('L3')) {
      console.log('STOP: closing the listener now.'); return;
    }

    // ---- P1: pairing over the LAN
    await ask('On B: Settings > Federation > switch on "Work with other PCs"; under "Addresses other PCs can use" tick B\'s own LAN address (it saves at once), and check it shows under ' +
      '"Other PCs can reach this one at". Then press "Enter a code" and leave that window open. The code comes next and lives 5 minutes; have a way ready to copy text to B. Done?');
    let offerId = null, sas = null;
    for (let n = 1; n <= 3 && !sas; n++) {   // a new code cancels the one before
      const offer = await A.S('POST', ADMIN + '/pair/offer', {});
      if (!ok(offer) || !offer.data || !offer.data.offerId) { rec('P1-L0', 'A makes a pairing code', 'FAIL', offer.status + ' ' + offer.text.slice(0, 160)); return; }
      offerId = offer.data.offerId;
      console.log('\nPairing code from A, good until ' + new Date(offer.data.expiresAt).toLocaleTimeString() + ':\n' + offer.data.code);
      const a = await ask('On B: paste the whole code (about 170 characters). Leave "This is my own PC" UNTICKED: this A is a throwaway, and ticking it would tie B to it for good. Press Pair. Done? (n = give me a new code)');
      if (!yes(a)) continue;
      let last = '';
      sas = await waitFor(async () => {
        const r = await A.S('GET', ADMIN + '/pair/' + encodeURIComponent(offerId));
        last = (r.data && r.data.state) || String(r.status);
        return last === 'sas' ? r.data : /expired|cancelled|404/.test(last) ? 'over' : null;
      }, 120000, 1000);
      if (sas === 'over') { sas = null; console.log('That code is ' + last + '; here is a new one.'); continue; }
      if (!sas) { rec('P1-L1', 'B reaches A with the code over the LAN', 'FAIL', 'B submitted a live code, and A never reached the words step (state ' + last + ')'); return; }
    }
    if (!sas) { rec('P1-L1', 'B reaches A with the code over the LAN', 'SKIP', 'no code was used in time, three times'); return; }
    if (!sas.peer || sas.peer.samePerson !== false) {   // nothing is stored on B before both confirm, so a cancel here undoes it
      const x = await A.S('POST', ADMIN + '/pair/' + encodeURIComponent(offerId) + '/cancel', {});
      rec('P1-L1', 'B joins as another person', 'FAIL', '"This is my own PC" was ticked on B (or A could not tell): cancelled before anything was stored, ' + x.status + '. Do NOT press "The words match" on B; start again with it unticked.');
      return;
    }
    console.log('\nA shows these six words: ' + sas.sasWords.join('  ') + '\nPeer: ' + JSON.stringify(sas.peer));
    const cancelled = async (why) => {
      const x = await A.S('POST', ADMIN + '/pair/' + encodeURIComponent(offerId) + '/cancel', {});
      const listed = await A.S('GET', ADMIN + '/peers');
      rec('P1-L2', why, ok(x) && ok(listed) && Array.isArray(listed.data) && !listed.data.some((p) => p.personId === sas.peer.personId) ? 'PASS' : 'FAIL', 'cancel ' + x.status + ', peers ' + JSON.stringify(listed.data));
    };
    const match = await manual('P1-L1', 'the same six words on A and B', 'Does B show exactly these six words, in this order?');
    if (!match) { await cancelled('the words were not confirmed as the same: pairing is cancelled on A and nothing is stored'); return; }
    await A.S('POST', ADMIN + '/pair/' + encodeURIComponent(offerId) + '/confirm', {});
    await ask('On B: press "The words match". Done?');
    const confirmed = await waitFor(async () => { const r = await A.S('GET', ADMIN + '/pair/' + encodeURIComponent(offerId)); return r.data && r.data.state === 'confirmed'; }, 60000);
    const peers = async () => { const r = await A.S('GET', ADMIN + '/peers'); return Array.isArray(r.data) ? r.data : []; };
    let row = (await peers()).find((p) => p.personId === sas.peer.personId);
    if (row && row.status === 'pending') await admin.activate(A, ADMIN, row);
    row = await waitFor(async () => { const p = (await peers()).find((x) => x.personId === sas.peer.personId); return p && p.status === 'active' && p.presence === 'online' ? p : null; }, 60000);
    rec('P1-L2', 'paired and confirmed on both; B is an active peer and online on A', confirmed && row ? 'PASS' : 'FAIL', JSON.stringify(row));
    await manual('P1-L3', 'A is listed on B as a peer, online', 'On B: does Settings > Federation list "QA-A (this PC)" under Paired PCs, online? (Activate it there if B asks.)');
    if (!row) return;
    const B = { instanceId: row.instanceId, personId: row.personId };
    const fedAddr = (kind, id) => 'fed:' + B.personId + '/' + B.instanceId + '/' + kind + '/' + id;

    teamSteps: {
    // ---- A's team: one lead (the fake agent, no model), for the agent-side calls
    const ca = await A.S('POST', '/api/agents/custom', { name: 'QA Fed Fake', command: 'node', args: [FAKE_AGENT, A.folders.tokens], advanced: { yolo_id: 'bypassPermissions', behavior_policy: { supports_team: true } } });
    await A.S('POST', '/api/assistants', { id: 'qa-fed-fake', name: 'QA Fed Fake', agent_id: ca.data && ca.data.id });
    const t = await A.S('POST', '/api/teams', { name: 'Fed QA-A', agents: [{ assistant_id: 'qa-fed-fake', name: 'Lead A', role: 'lead', model: '' }] });
    const lead = t.data && t.data.assistants && t.data.assistants[0];
    if (!lead) { rec('P2-L0', 'A\'s own test team', 'FAIL', t.status + ' ' + t.text.slice(0, 160)); break teamSteps; }
    await A.S('POST', '/api/teams/' + t.data.id + '/session', {});
    await A.S('POST', '/api/teams/' + t.data.id + '/agents/' + lead.slot_id + '/messages', { content: 'hello' });
    const tf = path.join(A.folders.tokens, lead.conversation_id + '.json');
    const tok = await waitFor(() => (fs.existsSync(tf) ? JSON.parse(fs.readFileSync(tf, 'utf8')) : null), 60000);
    if (!tok || !tok.token) { rec('P2-L0', 'A\'s own test team', 'FAIL', 'the fake agent never reported its token'); break teamSteps; }
    team = { id: t.data.id, conv: lead.conversation_id, slot: lead.slot_id, tok };
    const agent = (m, p, b) => A.call(m, p, b, { 'x-aiondx-runtime-token': tok.token, 'x-aiondx-user-id': tok.userId, 'x-aiondx-conversation-id': tok.conversationId });
    const leadGot = (needle) => { const f = path.join(A.folders.tokens, team.conv + '.log'); return fs.existsSync(f) && fs.readFileSync(f, 'utf8').split('\n').some((x) => x.includes(' PROMPT_RAW ') && x.includes(needle)); };
    const grantsA = [];
    // a set the core refused is not kept, so it can't spoil the next one
    const grantA = async (list) => { const r = await admin.putGrants(A, ADMIN, B.personId, grantsA.concat(list), true); if (ok(r)) grantsA.push(...list); return r; };

    // ---- P2: messages
    // A's fake agent counts as running without asking in every mode, so what B sends back needs the override (R3-3) on A's side
    const gA0 = await grantA([{ capability: 'msg.out', scope: [team.id], askFirst: false }, { capability: 'msg.in', scope: [team.id], askFirst: false, wakeInBypass: true }]);
    await ask('P2. On B, make a NEW team for this run, named "' + B_TEAM + '": an empty folder, one lead, and leave its permission mode as it starts (it runs without asking). Then Settings > Federation > QA-A\'s person > Permissions: ' +
      'turn on "Message my teams" for that team WITH ask first, leave the box about waking a team that runs without asking UNTICKED, and turn on "Receive messages from my teams" for it. Save. Done?');
    // B's grants tell A the address of B's team; no one has to copy an id
    let bTeam = '', offeredTo = null;
    await waitFor(async () => {
      const r = await agent('GET', V1 + '/peers');
      const me = ok(r) && Array.isArray(r.data) ? r.data.find((x) => x.instanceId === B.instanceId) : null;
      offeredTo = me ? me.sendTo : r.status;
      const ids = ((me && me.sendTo) || []).map((x) => (/\/team\/([A-Za-z0-9_-]+)$/.exec(x) || [])[1]).filter(Boolean);
      if (ids.length === 1) bTeam = ids[0];
      return bTeam;
    }, 60000, 2000);
    rec('P2-L0', 'B\'s grant tells A\'s lead the address of exactly that one team', ok(gA0) && bTeam ? 'PASS' : 'FAIL', 'A grants ' + gA0.status + ' | sendTo ' + JSON.stringify(offeredTo));
    if (!bTeam) break teamSteps;
    const heldText = 'QA LAN P2 held ' + Date.now();
    const hs1 = await agent('POST', V1 + '/send', { to: fedAddr('team', bTeam), text: heldText });
    if (!ok(hs1)) rec('P2-LB1', 'B\'s team in bypass mode: A\'s message waits there', 'FAIL', 'A answered ' + hs1.status + ' ' + hs1.text.slice(0, 120));
    else await manual('P2-LB1', 'B\'s team in bypass mode: A\'s message is kept, says why it waits, and does not wake the lead',
      'On B: under "Waiting for you", allow the card once if one shows. Does B then show "' + heldText + '" as waiting because the team runs without asking, and did the lead NOT start working? (n if B shows no reason)');
    await manual('P2-LB2', 'once B\'s team asks first, the waiting message wakes its lead', 'On B: switch the team to the mode that asks for permission (one that accepts edits by itself is not enough), and leave it there for the rest of the run. Did the lead now get "' + heldText + '" and start on it?');
    const body = 'QA LAN P2 hello from A ' + Date.now();
    const s = await agent('POST', V1 + '/send', { to: fedAddr('team', bTeam), text: body });
    rec('P2-L1', 'A\'s lead sends to B\'s team over the LAN (v1/send)', ok(s) ? 'PASS' : 'FAIL', s.status + ' ' + s.text.slice(0, 160));
    await manual('P2-L2', 'B shows an ask-first card with the full text', 'On B: is there an ask-first card from QA-A showing exactly "' + body + '"? Press "Allow once".');
    await manual('P2-L3', 'B\'s lead gets it as a remote message with a remote badge', 'On B: did the team lead\'s chat get it, marked as from QA-A (remote), not from you?');
    const replyText = 'QA LAN P2 reply ' + Date.now();
    await ask('On B: ONE short turn: ask B\'s team lead to "reply to QA-A\'s federation message with exactly: ' + replyText + '". If a card then asks whether the reply may go to QA-A (Settings > Federation > "Waiting for you"), press "Allow once". Done?');
    const back = await waitFor(() => leadGot(replyText), 120000, 2000);
    const ob = await A.S('GET', ADMIN + '/outbox');
    rec('P2-L4', 'B\'s reply reaches A\'s lead; A\'s outbox shows the first message delivered', back && (ob.data || []).some((o) => o.msgId === (s.data && s.data.msgId) && o.state === 'delivered') ? 'PASS' : 'FAIL',
      'reply delivered=' + back + ' outbox ' + JSON.stringify((ob.data || []).find((o) => o.msgId === (s.data && s.data.msgId))));

    // ---- P3: handoffs
    await grantA([{ capability: 'handoff.in', scope: [team.id], askFirst: false, wakeInBypass: true }]);
    await grantA([{ capability: 'handoff.out', scope: [team.id], askFirst: false, wakeInBypass: true }]);   // it admits the result that comes back
    await ask('P3. On B: offer that team as a service (Settings > Federation > Service teams > Choose) and give QA-A "Hand tasks to my service teams" for it, with ask first. Done?');
    const title = 'QA LAN handoff ' + Date.now();
    const h = await agent('POST', V1 + '/handoffs', { service: fedAddr('service', bTeam), title, brief: 'Reply "done" and mark the task complete. (QA)' });
    rec('P3-L1', 'A\'s lead hands off to B\'s service', ok(h) ? 'PASS' : 'FAIL', h.status + ' ' + h.text.slice(0, 160));
    await manual('P3-L2', 'B shows the handoff card; approved; a task appears on B\'s service board', 'On B: approve the handoff card "' + title + '". Is there now a task for it on that team\'s board?');
    await ask('On B: ONE short turn: ask B\'s lead to finish that task (mark it completed). If a card then asks whether the result may go back to QA-A, allow it once. Done?');
    const hid = h.data && (h.data.handoffId || h.data.id);
    const done = await waitFor(async () => { const r = await A.S('GET', ADMIN + '/handoffs?team=' + encodeURIComponent(team.id)); return (r.data || []).some((x) => x.handoffId === hid && x.state === 'done'); }, 180000, 3000);
    const result = done && await waitFor(() => leadGot(title), 30000, 1000);   // it wakes the lead a moment after the state changes
    rec('P3-L3', 'A sees the handoff done and its lead gets the result', result ? 'PASS' : 'FAIL', 'done=' + !!done + ' result in A\'s lead=' + !!result);

    // ---- P4: one view
    await ask('P4. On B: give QA-A "See my teams" for that team. Done?');
    /** Whether A's People view shows B's PC, and the team on it; null when the view could not be read. */
    const people = async () => {
      const r = await A.S('GET', ADMIN + '/people');
      if (!ok(r) || !r.data || !Array.isArray(r.data.persons)) return null;
      const i = r.data.persons.filter((p) => p.personId === B.personId).flatMap((p) => p.instances || []).find((x) => x.instanceId === B.instanceId);
      return i ? { team: (i.teams || []).find((x) => (x.id || x.teamId ? String(x.id || x.teamId) === bTeam : x.name === B_TEAM)) || null, names: (i.teams || []).map((x) => x.name) } : null;
    };
    const seen = await waitFor(async () => { const p = await people(); return p && p.team ? p : null; }, 60000, 3000);
    rec('P4-L1', 'A\'s People view shows B\'s shared team', seen ? 'PASS' : 'FAIL', JSON.stringify(seen || (await people())).slice(0, 200));
    const steer = (text) => A.S('POST', ADMIN + '/steer', { peer: admin.peerRef(B), teamId: bTeam, text });
    const s0 = await steer('QA LAN steer that must be refused ' + Date.now());
    // B holds the grants, so its refusal may come back later, as a failed row in A's outbox
    let no = (s0.status === 403 && !/FEDERATION_NO/.test(s0.text)) || (s0.status >= 400 && s0.status < 500 && /not_granted/.test(s0.text)) ? 'refused at once' : null;
    const s0Id = ok(s0) && s0.data && s0.data.msgId;
    if (!no && s0Id) no = await waitFor(async () => { const r = await A.S('GET', ADMIN + '/outbox'); return ok(r) && Array.isArray(r.data) && r.data.some((o) => o.msgId === s0Id && o.state === 'failed') ? 'refused by B' : null; }, 30000, 1500);
    rec('P4-L2a', 'with only "See my teams", A\'s steer is refused', no ? 'PASS' : 'FAIL', (no || 'nothing says it was refused') + ' | ' + s0.status + ' ' + s0.text.slice(0, 120));
    await ask('On B: give QA-A "Steer my team leads" for that team. Done?');
    const steerText = 'QA LAN steer ' + Date.now();
    const sr = await steer(steerText);
    if (!ok(sr)) rec('P4-L2', 'A steers B\'s team; the steering note reaches B\'s lead', 'FAIL', 'A answered ' + sr.status + ' ' + sr.text.slice(0, 120));
    else await manual('P4-L2', 'A steers B\'s team; the steering note reaches B\'s lead', 'On B: did the team lead\'s chat get a steering note "' + steerText + '", and none that says "must be refused"?');
    if (seen) {
      await ask('On B: remove QA-A\'s "See my teams" permission. Done?');
      const gone = await waitFor(async () => { const p = await people(); return p && !p.team ? p : null; }, 60000, 3000);
      rec('P4-L3', 'unshared on B: gone from A\'s People view, B still listed', gone ? 'PASS' : 'FAIL', JSON.stringify(gone));
    } else rec('P4-L3', 'unshared on B: gone from A\'s People view', 'SKIP', 'it was never shown (P4-L1)');

    // ---- P6: shared teams
    // a request needs no permission on either side; accepting it makes the seat's own
    const rq = await A.S('POST', ADMIN + '/teams/' + encodeURIComponent(team.id) + '/remote-members', { peer: admin.peerRef(B), name: 'QA LAN remote', wanted: {} });
    if (rq.status === 404 || rq.status === 405) rec('P6-L0', 'P6 in this build', 'PENDING', 'remote-members ' + rq.status);
    else if (!ok(rq)) rec('P6-L1', 'A asks B to host a member of its team', 'FAIL', rq.status + ' ' + rq.text.slice(0, 160));
    else {
      await ask('On B: a seat request "QA LAN remote" from QA-A is waiting (Settings > Federation > "Asking to run a member here"). Accept it with any agent and an empty folder, and say yes to the warning if that agent runs without asking. Done?');
      const seatId = rq.data && rq.data.seatRequestId;
      const member = async () => { const r = await A.S('GET', ADMIN + '/teams/' + encodeURIComponent(team.id) + '/remote-members'); return ((ok(r) && Array.isArray(r.data) && r.data) || []).find((m) => m.seatId === seatId) || null; };
      const live = await waitFor(async () => { const m = await member(); return m && m.state === 'live' ? m : null; }, 120000, 3000);
      rec('P6-L1', 'A\'s team has a member hosted on B, live', live ? 'PASS' : 'FAIL', JSON.stringify(live && { state: live.state, backend: live.backend }));
      if (live) {
        const txt = 'QA LAN to the remote member ' + Date.now();
        await A.S('POST', '/api/teams/' + team.id + '/agents/' + live.slotId + '/messages', { content: txt });
        await manual('P6-L2', 'the message reaches the hosted member on B', 'On B: did the hosted member\'s chat get "' + txt + '"? (It may run ONE turn.)');
        await ask('On B: quit AionDX completely (tray > Quit). Done?');
        const off = await waitFor(async () => { const m = await member(); return m && /asleep|lost/.test(m.state) ? m.state : null; }, 120000, 3000);
        await ask('On B: start AionDX again. Done?');
        const back2 = await waitFor(async () => { const m = await member(); return m && m.state === 'live'; }, 180000, 3000);
        rec('P6-L3', 'B offline: the member is asleep/lost on A; B back: live again', off && back2 ? 'PASS' : 'FAIL', 'offline ' + off + ' back ' + back2);
        await A.S('DELETE', '/api/teams/' + encodeURIComponent(team.id) + '/agents/' + encodeURIComponent(live.slotId));
        await manual('P6-L4', 'removed on A: the hosted member ends on B', 'On B: is the hosted member gone?');
      }
    }

    }   // teamSteps: whatever ended them, the two are unpaired
    // ---- unpair: A tells B, and B forgets A
    const del = await A.S('DELETE', ADMIN + '/peers/' + encodeURIComponent(B.instanceId) + '?personId=' + encodeURIComponent(B.personId || ''));
    rec('P1-L4', 'A unpairs B', ok(del) && del.data && del.data.unpaired === true ? 'PASS' : 'FAIL', del.status + ' ' + del.text.slice(0, 100));
    await manual('P1-L5', 'B can no longer reach A as a peer', 'On B: is QA-A gone from Paired PCs, or, if it is still listed, shown as offline after about two minutes?');
  } catch (e) {
    rec('X', 'runner', 'FAIL', e.stack || e);
  } finally {
    if (A) {
      const pidsBefore = ownPids();
      try { await A.close(); } catch (e) { rec('Z0', 'A closed cleanly', 'FAIL', e.message); }
      for (let i = 0; i < 20 && listening(PORT).length; i++) await sleep(500);
      rec('Z1', 'A closed: nothing listens on ' + PORT + ' any more', listening(PORT).length === 0 ? 'PASS' : 'FAIL', 'was ' + JSON.stringify(pidsBefore));
    }
    const did = pkey.restore(key);
    rec('S-KEY', 'the aionui:// handler is back to what it was before the run', pkey.read() === key.value ? 'PASS' : 'FAIL', did);
    if (A) {
      const f = inst.fedLogFile(A.folders.base);
      const tx = f ? fs.readFileSync(f, 'utf8').replace(/ peer=\S+/g, ' peer=-') : '';   // the ids in peer= look like a key and belong there
      rec('Z2', 'A\'s federation.log holds the events and no long key-like strings', tx && !/[A-Za-z0-9+/_-]{43,}={0,2}/.test(tx) ? 'PASS' : 'FAIL', tx.split(/\r?\n/).filter(Boolean).length + ' lines');
    }
    const out = path.join(os.tmpdir(), 'aiondx-fed-lan-' + new Date(startedAt).toISOString().replace(/[:.]/g, '-') + '.json');
    fs.writeFileSync(out, JSON.stringify({ startedAt, endedAt: Date.now(), stage: STAGE, results }, null, 1));
    const n = (s) => results.filter((r) => r.state === s).length;
    console.log('\nSUMMARY ' + n('PASS') + ' pass, ' + n('FAIL') + ' fail, ' + n('SKIP') + ' skipped, ' + n('PENDING') + ' pending. Results: ' + out);
    if (stopped) console.log('The run was STOPPED before its end: ' + stopped);
    console.log('\nNow clean up B, also after a stopped run: lan-run.md, section 4.');
    const code = n('FAIL') || stopped ? 1 : 0;   // before the close, which counts as a stop
    rl.close();
    process.exit(code);
  }
})();
