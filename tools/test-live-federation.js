#!/usr/bin/env node
/**
 * test-live-federation.js - federation between two AionDX instances on one PC, over loopback (IMPLEMENTATION-PLAN §1, §9.2).
 *
 * A and B are the same built app, each through tools\live-app.js in its own throwaway profile, with its own made-up APPDATA /
 * LOCALAPPDATA (so its own federation key, aiondx-fed.db and federation.log), CDP ports 9561 / 9562, federation ports
 * 47840 / 47841 (AIONDX_FED_PORT) and loopback-only listeners (AIONDX_FED_BIND, AIONDX_MOBILE_BIND). Both are driven over CDP:
 * the admin API is called from inside each page with its session, and pairing goes through Settings > Federation (app
 * patch 0022) when that card is in the page, else through the same admin routes the card calls.
 *
 *   node tools\test-live-federation.js [p1|p2|p3|p4|p6|all|intro|restart|update|ask|refuse] [--stage DIR] [--ui FILE] [--window DIR] [--keep]
 *     intro    a person's new PC introduced to that person's other PC, with three profiles; a run of its own, not part of all
 *     restart  restarts one of two paired copies again and again (tools\fed-live\restart-loop.js); a run of its own too
 *     update   an update from an earlier version (--old DIR) and the way back (tools\fed-live\update-back.js); a run of its own too
 *     ask      only p2's steps with a team that asks first (tools\fed-live\ask-first.js), after the pairing
 *     refuse   mail that waits is refused on the team page (tools\fed-live\refuse.js), after the pairing
 *     --stage  the built app folder (default: vendor\release\stage\AionDX)
 *     --ui     patch 0022's aiondx-federation.js, evaluated into both pages when the stage doesn't have it yet
 *     --window patch 0022's folder: after A and B have closed, its two window tests (test-live-fed-ui.js, test-live-fed-team.js) run on
 *              the same stage, one after the other, so the live app is needed once. Their pictures go to %TEMP%\aiondx-fed-shots
 *     --keep   leave the two throwaway profiles in %TEMP%\aiondx-fed-live for a look afterwards
 *
 * A step is PASS, FAIL or PENDING. PENDING means the core or app part it needs isn't in this build yet (the route answers
 * 404 or 405, or `aiondx fed` is unknown); it is never counted as a pass. Exit 0 when nothing FAILed.
 *
 * Rules (IMPLEMENTATION-PLAN §1): no firewall changes, no LAN binding, never the installed app, the user's profile or
 * %APPDATA%\AionDX / %APPDATA%\AionUi, never a kill of a process this script didn't start (each instance ends through
 * live-app's close()), and no model turns: the agents are tools\fed-live\fake-agent.js.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const inst = require('./fed-live/instance');
const pkey = require('./fed-live/protocol-key');
const { sleep } = inst;

// a Claude session that runs this script must not lend the apps its own settings, sign-in or address
for (const k of Object.keys(process.env)) if (/^(CLAUDE|ANTHROPIC)/i.test(k)) delete process.env[k];
const argv = process.argv.slice(2);
const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const phase = (argv.find((a) => /^(p[1-6]|all|intro|restart|update|ask|refuse)$/.test(a)) || 'p1');
const STAGE = path.resolve(arg('--stage') || path.join(__dirname, '..', 'vendor', 'release', 'stage', 'AionDX'));
const UI = arg('--ui');
const WINDOW = arg('--window') && path.resolve(arg('--window'));
const KEEP = argv.includes('--keep');
const admin = require('./fed-live/admin.js');
const FAKE_AGENT = path.join(__dirname, 'fed-live', 'fake-agent.js');
const ADMIN = '/api/federation/admin';
// Not 47820/47821: the installed AionDX's Stream Deck helper listens on both (found 2026-12-21).
const PORT_A = 47840, PORT_B = 47841, PORT_C = 47842;   // C and D only in intro
const want = (p) => phase === 'all' || phase === p;

// ---------------------------------------------------------------- results
const results = [];
function rec(id, name, state, detail) {
  results.push({ id, name, state, detail: detail === undefined ? '' : String(detail) });
  const tag = state === true ? 'PASS' : state === false ? 'FAIL' : 'PENDING';
  results[results.length - 1].state = tag;
  console.log(tag.padEnd(8) + id.padEnd(7) + name + (detail === undefined || detail === '' ? '' : '   [' + String(detail).slice(0, 400) + ']'));
}
const pending = (id, name, why) => rec(id, name, null, why);
const notWired = (r) => r.status === 404 || r.status === 405;
const okStatus = (r) => r.status >= 200 && r.status < 300;
const waitFor = async (fn, ms, every) => { for (let t = 0; t < ms; t += (every || 500)) { const v = await fn(); if (v) return v; await sleep(every || 500); } return null; };

// ---------------------------------------------------------------- the real machine, read-only checks
const REAL = {
  roamingDx: path.join(process.env.APPDATA || '', 'AionDX'),
  roamingUi: path.join(process.env.APPDATA || '', 'AionUi'),
  fedLog: path.join(process.env.LOCALAPPDATA || '', 'AionDX', 'logs', 'federation.log'),
};
/** Where a federation folder would sit in the real data folders, and whether it exists (names only, nothing is read). */
function realFedTraces() {
  const out = {};
  for (const r of [REAL.roamingDx, REAL.roamingUi]) for (const sub of ['aiondx-fed', path.join('aionui', 'aiondx-fed'), path.join('aionui', 'aiondx-fed.db')]) {
    const p = path.join(r, sub); out[p] = fs.existsSync(p);
  }
  out[REAL.fedLog] = fs.existsSync(REAL.fedLog) ? fs.statSync(REAL.fedLog).mtimeMs : false;
  return out;
}
/** Local addresses LISTENING on a TCP port (netstat), e.g. ["127.0.0.1"] or ["0.0.0.0","[::]"]. */
function listeners(port) {
  const out = spawnSync('netstat', ['-ano'], { encoding: 'utf8', windowsHide: true }).stdout || '';
  return [...new Set(out.split(/\r?\n/).map((l) => l.trim().split(/\s+/)).filter((c) => c[0] === 'TCP' && c[3] === 'LISTENING' && c[1] && c[1].endsWith(':' + port))
    .map((c) => c[1].slice(0, c[1].length - String(port).length - 1)))];
}
const LOOPBACK = (a) => a === '127.0.0.1' || a === '[::1]' || a === '::1' || /^127\./.test(a) || a === 'localhost';

/** Files under a folder whose path matches a pattern. */
function find(dir, re, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!/^(Cache|Code Cache|GPUCache|node_modules|runtime|builtin-skills)$/.test(e.name)) find(p, re, out); }
    else if (re.test(p)) out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------- Settings > Federation (patch 0022), when the page has it
/** 'ready' (the card is open), 'absent' (patch 0022 isn't in this build and no --ui), or what is wrong with it. */
async function uiState(x) {
  if (!(await x.app.js('!!window.__aionDxFed')) && UI) await x.app.js(fs.readFileSync(UI, 'utf8') + '\n;0');
  if (!(await x.app.js('!!window.__aionDxFed'))) return UI ? 'the --ui script did not start' : 'absent';
  await x.app.js(`(() => { const b = [...document.querySelectorAll('button,a,span')].find((e) => e.textContent.trim() === 'Not now'); if (b) b.click(); return 0; })()`);
  await x.app.js(`location.hash = '#/settings/agent'; 0`);
  if (!(await waitFor(() => x.app.js(`!!document.querySelector('[data-settings-id="aiondx-fed"]')`), 20000))) return 'no Federation entry in Settings';
  await click(x, '[data-settings-id="aiondx-fed"]');
  return (await waitFor(() => x.app.js(`!!document.getElementById('aiondx-fed')`), 20000)) ? 'ready' : 'the Federation entry opens no card';
}
const click = (x, sel) => x.app.js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.scrollIntoView({ block: 'center' }); e.click(); return true; })()`);
const attr = (x, sel, a) => x.app.js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e ? e.getAttribute(${JSON.stringify(a)}) : null; })()`);
const text = (x, sel) => x.app.js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e ? e.textContent : null; })()`);
const setValue = (x, sel, v) => x.app.js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false;
  const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value'); d.set.call(e, ${JSON.stringify(v)});
  e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);

// ---------------------------------------------------------------- agents (no model): a custom agent, an assistant, a one-member team
async function setupTeam(x, label) {
  const ca = await x.S('POST', '/api/agents/custom', { name: 'QA Fed Fake', command: 'node', args: [FAKE_AGENT, x.folders.tokens], advanced: { yolo_id: 'bypassPermissions', behavior_policy: { supports_team: true } } });
  const agentId = ca.data && (ca.data.id || (ca.data.agent && ca.data.agent.id));
  await x.S('POST', '/api/assistants', { id: 'qa-fed-fake', name: 'QA Fed Fake', agent_id: agentId });
  return newTeam(x, label, agentId);
}
/** One more team of the fake agent, which is there already. */
async function newTeam(x, label, agentId) {
  const t = await x.S('POST', '/api/teams', { name: 'Fed ' + label, agents: [{ assistant_id: 'qa-fed-fake', name: 'Lead ' + label, role: 'lead', model: '' }] });
  if (!t.data || !t.data.id) throw new Error(x.name + ': team create failed: ' + t.status + ' ' + t.text.slice(0, 200));
  const lead = (t.data.assistants || [])[0];
  await x.S('POST', '/api/teams/' + t.data.id + '/session', {});
  await x.S('POST', '/api/teams/' + t.data.id + '/agents/' + lead.slot_id + '/messages', { content: 'hello' });
  const f = path.join(x.folders.tokens, lead.conversation_id + '.json');
  const tok = await waitFor(() => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null), 60000);
  if (!tok || !tok.token) throw new Error(x.name + ': the fake agent never reported its runtime token');
  return { teamId: t.data.id, teamName: t.data.name, slot: lead.slot_id, conv: lead.conversation_id, tok, agentId };
}
/** An agent's headers. `names`: whose they are in this core. A release has been through core-0003's renaming, a core built straight from its source has not. */
const agentHeaders = (tok) => { const h = 'x-' + (tok.names || 'aiondx') + '-'; return { [h + 'runtime-token']: tok.token, [h + 'user-id']: tok.userId, [h + 'conversation-id']: tok.conversationId }; };
const asAgent = (x, tok, method, p, body) => x.call(method, p, body, agentHeaders(tok));
/** The newest prompt a lead got that contains `needle`. */
function promptWith(x, team, needle) {
  const logf = path.join(x.folders.tokens, team.conv + '.log');
  if (!fs.existsSync(logf)) return null;
  const l = fs.readFileSync(logf, 'utf8').split('\n').filter((s) => s.includes(' PROMPT_RAW ') && s.includes(needle)).pop();
  return l ? JSON.parse(l.slice(l.indexOf(' PROMPT_RAW ') + 12)) : null;
}

/** The fake agent's own log for a team's lead, in order. */
function agentLog(x, team) { const f = path.join(x.folders.tokens, team.conv + '.log'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l, i) => ({ i, t: l.trim() })) : []; }

// ---------------------------------------------------------------- P1: identity, pairing, restart, gate, unpair, log
/** The core makes the person only at the first pair offer or accept, so personId is null until then: read the status again after it. */
async function refresh(x) { const r = await x.S('GET', ADMIN + '/status'); if (okStatus(r) && r.data && r.data.instance) x.status = r.data; }
/** In E2E mode the core keeps federation.log in the profile's own aiondx-fed folder. */
function fedLog(x) { const f = inst.fedLogFile(x.folders.base); return f ? fs.readFileSync(f, 'utf8').split(/\r?\n/).filter(Boolean) : []; }
const refusals = (x) => fedLog(x).filter((l) => / action=handshake outcome=refused/.test(l));
/** The peers list, or null when the call itself failed (so "not listed" is never read from an error). */
async function peerList(x) { const r = await x.S('GET', ADMIN + '/peers'); return okStatus(r) && Array.isArray(r.data) ? r.data : null; }
/** The core's own line when federation could not start (it then has no federation routes), or null. */
function startError(x) {
  for (const f of find(x.folders.base, /\.log$/i)) {
    const l = fs.readFileSync(f, 'utf8').split(/\r?\n/).filter((t) => t.includes('federation: could not start')).pop();
    if (l) return l.slice(0, 300);
  }
  return null;
}
async function p1Setup(A, B) {
  // A core whose federation could not start answers 404 too: that is a FAIL, not "not in this build"
  const first = [];
  for (const x of [A, B]) first.push([x, await x.S('GET', ADMIN + '/status')]);
  if (first.some(([, st]) => notWired(st))) {
    const broken = first.filter(([x, st]) => notWired(st) && (startError(x) || inst.fedDir(x.folders.base) || first.some(([, o]) => !notWired(o)))).map(([x]) => x.name);
    if (broken.length) rec('P1-0', 'federation starts on both', false, 'no federation routes on ' + broken.join(' and ') + ', though this build has federation (a federation folder, or the other instance has them): it could not start: ' + [A, B].map((x) => x.name + ' ' + (startError(x) || 'no line about it in the core log')).join('; '));
    return false;
  }
  for (const [x, label] of [[A, 'QA-A'], [B, 'QA-B']]) {
    const on = await x.S('PUT', ADMIN + '/settings', { enabled: true, label });
    const s = on.data || {};
    const l = listeners(x.fedPort);
    rec('P1-1' + x.name, x.name + ': federation on, listening on its own port, loopback only',
      okStatus(on) && s.enabled === true && s.listener && s.listener.port === x.fedPort && s.listener.bound === true &&
      (s.listener.addresses || []).length > 0 && s.listener.addresses.every((a) => LOOPBACK(String(a).replace(/:\d+$/, ''))) && l.length > 0 && l.every(LOOPBACK),
      on.status + ' listener=' + JSON.stringify(s.listener) + ' netstat=' + JSON.stringify(l));
    x.status = s;
  }
  // Each instance's federation state lives in its own profile (plan §1: "to be verified, not assumed").
  const keys = {};
  for (const x of [A, B]) keys[x.name] = find(x.folders.base, /[\\/]aiondx-fed[\\/].*key|aiondx-fed\.db$/i);
  const keyFile = (n) => keys[n].find((p) => /key/i.test(path.basename(p)));
  const sealed = (p) => { const b = fs.readFileSync(p); return b.length > 20 && b.slice(0, 8).toString('hex') === '01000000d08c9ddf'; };
  rec('P1-3', 'each profile has its own aiondx-fed key (DPAPI-sealed, different on A and B) and DB, under its own data folder',
    !!keyFile('A') && !!keyFile('B') && sealed(keyFile('A')) && sealed(keyFile('B')) && !fs.readFileSync(keyFile('A')).equals(fs.readFileSync(keyFile('B'))) &&
    keys.A.some((p) => /aiondx-fed\.db$/.test(p)) && keys.B.some((p) => /aiondx-fed\.db$/.test(p)),
    JSON.stringify({ A: keys.A.map((p) => path.relative(inst.ROOT, p)), B: keys.B.map((p) => path.relative(inst.ROOT, p)) }));
  return true;
}

async function pair(A, B) {
  const ui = { A: await uiState(A), B: await uiState(B) };
  const useUi = ui.A === 'ready' && ui.B === 'ready';
  rec('P1-UI', 'Settings > Federation opens in both windows', useUi ? true : ui.A === 'absent' && ui.B === 'absent' ? null : false, JSON.stringify(ui));
  console.log('pairing through ' + (useUi ? 'Settings > Federation (patch 0022, the real UI path)' : 'the admin API (no patch 0022 card in these pages; pass --ui to use it)'));
  let offerId, pairId, code;
  if (useUi) {
    const c1 = await click(A, '[data-testid="aiondx-fed-pair"]');
    await waitFor(() => attr(A, '[data-testid="aiondx-fed-pairing"]', 'data-offer-id'), 20000);
    offerId = await attr(A, '[data-testid="aiondx-fed-pairing"]', 'data-offer-id');
    code = ((await text(A, '[data-testid="aiondx-fed-offer-code"]')) || '').trim();
    const c2 = await click(B, '[data-testid="aiondx-fed-enter-code"]');
    await waitFor(() => B.app.js(`!!document.querySelector('[data-testid="aiondx-fed-code-input"]')`), 20000);
    // setValue goes around maxLength, which a person's paste does not
    const max = await B.app.js(`(() => { const e = document.querySelector('[data-testid="aiondx-fed-code-input"]'); return e ? e.maxLength : null; })()`);
    rec('P1-UI2', 'the code field takes a whole pairing code', code.length > 0 && max !== null && (max === -1 || max >= code.length), 'code ' + code.length + ' characters, maxLength ' + max);
    await setValue(B, '[data-testid="aiondx-fed-code-input"]', code);
    const c3 = await click(B, '[data-testid="aiondx-fed-code-submit"]');
    pairId = await waitFor(() => attr(B, '[data-testid="aiondx-fed-accept"]', 'data-pair-id'), 20000);
    rec('P1-UI3', 'the pairing buttons are there: Pair on A, Enter a code and Pair on B', c1 && c2 && c3, JSON.stringify([c1, c2, c3]));
  } else {
    const o = await A.S('POST', ADMIN + '/pair/offer', {});
    offerId = o.data && o.data.offerId; code = o.data && o.data.code;
    const exp = o.data && o.data.expiresAt ? o.data.expiresAt - Date.now() : null;
    rec('P1-4', 'A makes an offer: an id, a code, an aiondx-fed://pair QR payload, about 5 minutes to live',
      okStatus(o) && !!offerId && !!code && /^aiondx-fed:\/\/pair\?/.test((o.data && o.data.qrPayload) || '') && exp > 4 * 60000 && exp <= 5 * 60000 + 5000,
      o.status + ' code=' + (code ? code.replace(/[A-Z2-7]/g, 'x') : null) + ' expiresIn=' + Math.round((exp || 0) / 1000) + 's');
    const a = await B.S('POST', ADMIN + '/pair/accept', { code });
    pairId = a.data && a.data.pairId;
    rec('P1-5', 'B accepts the code: a pairId', okStatus(a) && !!pairId, a.status + ' ' + a.text.slice(0, 120));
  }
  if (!offerId || !pairId) { rec('P1-6', 'both sides reach the SAS step', false, 'offerId=' + offerId + ' pairId=' + pairId); return null; }
  await refresh(A); await refresh(B);
  rec('P1-2', 'A and B are different instances of different persons, each holding its own person key',
    !!A.status.instance.personId && !!B.status.instance.personId && A.status.instance.id !== B.status.instance.id && A.status.instance.personId !== B.status.instance.personId &&
    A.status.instance.isPersonKeyHolder === true && B.status.instance.isPersonKeyHolder === true, JSON.stringify({ A: A.status.instance, B: B.status.instance }));
  const sasOf = async (x, id) => { const r = await x.S('GET', ADMIN + '/pair/' + encodeURIComponent(id)); return r.data && r.data.state === 'sas' ? r.data : null; };
  const sa = await waitFor(() => sasOf(A, offerId), 30000), sb = await waitFor(() => sasOf(B, pairId), 30000);
  const wa = (sa && sa.sasWords) || [], wb = (sb && sb.sasWords) || [];
  let uiWords = null;
  // the windows draw the words from their own poll, up to a second after the API has them
  if (useUi) for (const x of [A, B]) await waitFor(async () => (await attr(x, '[data-testid="aiondx-fed-sas"]', 'data-words')) && x.app.js(`!!document.querySelector('[data-testid="aiondx-fed-sas-match"]')`), 15000);
  if (useUi) uiWords = { A: await attr(A, '[data-testid="aiondx-fed-sas"]', 'data-words'), B: await attr(B, '[data-testid="aiondx-fed-sas"]', 'data-words') };
  rec('P1-6', 'both sides show the same six SAS words' + (useUi ? ' (in both windows and in the API)' : ''),
    wa.length === 6 && wa.join(' ') === wb.join(' ') && (!uiWords || (uiWords.A === wa.join(' ') && uiWords.B === wa.join(' '))),
    'A=' + wa.join(' ') + ' | B=' + wb.join(' ') + (uiWords ? ' | windows ' + JSON.stringify(uiWords) : ''));
  rec('P1-7', 'each side names the other person correctly, not as the same person',
    !!sa && !!sb && sa.peer && sb.peer && sa.peer.personId === B.status.instance.personId && sb.peer.personId === A.status.instance.personId &&
    sa.peer.samePerson === false && sb.peer.samePerson === false, JSON.stringify({ A: sa && sa.peer, B: sb && sb.peer }));
  // Confirm: A first, then B. After A alone, nothing is paired yet.
  let ca, pressedA = true, pressedB = true;
  if (useUi) {
    pressedA = await click(A, '[data-testid="aiondx-fed-sas-match"]');
    ca = (await waitFor(async () => { const r = await A.S('GET', ADMIN + '/pair/' + encodeURIComponent(offerId)); return r.data && r.data.localConfirmed ? r : null; }, 10000)) ||
      await A.S('GET', ADMIN + '/pair/' + encodeURIComponent(offerId));
  }
  else ca = await A.S('POST', ADMIN + '/pair/' + encodeURIComponent(offerId) + '/confirm', {});
  const pa = await peerList(A);
  rec('P1-8', 'after A confirms alone: A waits for B, and no peer is stored yet',
    pressedA && okStatus(ca) && !!ca.data && ca.data.state !== 'confirmed' && ca.data.localConfirmed === true && ca.data.peerConfirmed === false &&
    !!pa && !pa.some((p) => p.instanceId === B.status.instance.id),
    (pressedA ? '' : 'no "The words match" button on A; ') + JSON.stringify(ca.data) + ' peers=' + (pa ? pa.length : 'GET failed'));
  if (useUi) pressedB = await click(B, '[data-testid="aiondx-fed-sas-match"]');
  else await B.S('POST', ADMIN + '/pair/' + encodeURIComponent(pairId) + '/confirm', {});
  const done = async (x, id) => { const r = await x.S('GET', ADMIN + '/pair/' + encodeURIComponent(id)); return r.data && r.data.state === 'confirmed' ? r.data : null; };
  const da = await waitFor(() => done(A, offerId), 20000), db = await waitFor(() => done(B, pairId), 20000);
  rec('P1-9', 'after both confirm, both pairings are confirmed', pressedB && !!da && !!db, (pressedB ? '' : 'no "The words match" button on B; ') + JSON.stringify({ A: da, B: db }));
  const again = await B.S('POST', ADMIN + '/pair/accept', { code });
  rec('P1-10', 'the used code is refused on a second accept', again.status === 409 && !!again.json && again.json.code === 'FEDERATION_REFUSED', again.status + ' ' + again.text.slice(0, 120));
  return { offerId, pairId, useUi, code, words: wa };
}

/** The other side's row in this side's peers list. */
/** Unpair and activate name the person too (ADDENDUM-1): one PC id can be listed under two people. */
const them = (o) => ({ instanceId: o.status.instance.id, personId: o.status.instance.personId || '' });
const ofPerson = (o) => '?personId=' + encodeURIComponent(o.status.instance.personId || '');
async function peerRow(x, other) { return ((await peerList(x)) || []).find((p) => p.instanceId === other.status.instance.id) || null; }
async function activateAndHandshake(A, B, label) {
  // R3-1: a new device may start pending until this side activates it. Activate where the row says so.
  const notes = [];
  for (const [x, o] of [[A, B], [B, A]]) {
    const row = await peerRow(x, o);
    if (row && row.status === 'pending') {   // ADDENDUM-1: peers rows carry status pending | active | suspended | revoked
      const { r, preview, stale } = await admin.activate(x, ADMIN, them(o));
      notes.push(x.name + ' activated ' + o.name + ': ' + r.status + (preview ? ', an old preview got ' + stale.status + ' ' + admin.code(stale) : ', no preview in this build'));
    }
  }
  const ra = await peerRow(A, B), rb = await peerRow(B, A);
  rec(label + 'a', 'each side lists the other as an active, unblocked peer: its instance, its person, not the same person',
    !!ra && !!rb && ra.status === 'active' && rb.status === 'active' && ra.blocked === false && rb.blocked === false && ra.personId === B.status.instance.personId && rb.personId === A.status.instance.personId && ra.samePerson === false && rb.samePerson === false,
    JSON.stringify({ A: ra, B: rb }) + (notes.length ? ' | ' + notes.join('; ') : ''));
  const online = await waitFor(async () => { const a = await peerRow(A, B), b = await peerRow(B, A); return a && b && a.presence === 'online' && b.presence === 'online' ? [a, b] : null; }, 45000, 1500);
  rec(label + 'b', 'a session comes up: each sees the other online', !!online, JSON.stringify(online || { A: await peerRow(A, B), B: await peerRow(B, A) }));
}

async function p1Gate(A, team) {
  const routes = [['GET', '/status'], ['PUT', '/settings', { enabled: false }], ['POST', '/pair/offer', {}], ['GET', '/peers'],
    ['DELETE', '/peers/x'], ['POST', '/recovery/export', {}], ['POST', '/keys/rotate', {}]];
  const out = [];
  for (const [m, p, b] of routes) { const r = await asAgent(A, team.tok, m, ADMIN + p, b); out.push(m + ' ' + p + ' ' + r.status + (r.json && r.json.code ? ' ' + r.json.code : '')); }
  const st = await A.S('GET', ADMIN + '/status');
  rec('P1-12', 'an agent\'s runtime token gets 403 on every federation admin route; the session still gets 200',
    out.every((s) => / 403 HUMAN_ONLY_ROUTE( |$)/.test(s)) && st.status === 200 && st.data && st.data.enabled === true, out.join(' | ') + ' | session status ' + st.status);
}

/** A unpairs B while B is running: B is told, and forgets A too. */
async function p1UnpairTold(A, B) {
  const were = [!!(await peerRow(A, B)), !!(await peerRow(B, A))];   // else "gone afterwards" says nothing
  const del = await A.S('DELETE', ADMIN + '/peers/' + encodeURIComponent(B.status.instance.id) + ofPerson(B));
  const la = await peerList(A);
  rec('P1-14', 'A unpairs B: unpaired, and B leaves A\'s list', were[0] && okStatus(del) && !!del.data && del.data.unpaired === true && !!la && !la.some((p) => p.instanceId === B.status.instance.id),
    'listed before=' + were[0] + ' ' + del.status + ' ' + del.text.slice(0, 120));
  const forgot = await waitFor(async () => { const l = await peerList(B); return l && !l.some((p) => p.instanceId === A.status.instance.id); }, 20000, 1000);
  rec('P1-15', 'B, running, is told: A leaves B\'s list too', were[1] && !!forgot, 'listed before=' + were[1] + ', B lists ' + JSON.stringify(((await peerList(B)) || []).map((p) => p.presence)));
}

/** The same two pair once more after an unpair, through the admin API. */
async function pairAgain(A, B, secrets, quiet) {
  const o = await A.S('POST', ADMIN + '/pair/offer', {}), code = (o.data && o.data.code) || '';
  const a = await B.S('POST', ADMIN + '/pair/accept', { code });
  const ids = [[A, o.data && o.data.offerId], [B, a.data && a.data.pairId]];
  const at = (x, id, state) => waitFor(async () => { const r = await x.S('GET', ADMIN + '/pair/' + encodeURIComponent(id)); return r.data && r.data.state === state ? r.data : null; }, 30000);
  const words = ids.every((i) => i[1]) ? [await at(A, ids[0][1], 'sas'), await at(B, ids[1][1], 'sas')].map((s) => ((s && s.sasWords) || []).join(' ')) : ['', ''];
  secrets.push({ code, words: words[0].split(' ') });
  const same = words[0].split(' ').length === 6 && words[0] === words[1];
  if (same) for (const [x, id] of ids) await x.S('POST', ADMIN + '/pair/' + encodeURIComponent(id) + '/confirm', {});
  const done = same && (await at(A, ids[0][1], 'confirmed')) && (await at(B, ids[1][1], 'confirmed'));
  if (quiet) return !!done && !!(await waitFor(async () => { const l = [await peerRow(A, B), await peerRow(B, A)]; return l.every((p) => p && p.presence === 'online'); }, 45000, 1500));
  rec('P1-17', 'after an unpair, the same two can pair again', !!done, 'offer ' + o.status + ' accept ' + a.status + ' ' + (done ? '' : a.text.slice(0, 160)) + ' same words=' + same);
  if (done) await activateAndHandshake(A, B, 'P1-18');
  return !!done;
}

/** A save confirmed before an unpair, sent after the two paired again: refused, and the revision it was confirmed for never comes back. */
async function p1StaleGrants(A, B, shown, team) {
  const name = 'permissions confirmed before an unpair are refused after the two pair again (STALE_GRANTS), and nothing is granted';
  const pid = B.status.instance.personId, probe = await A.S('GET', ADMIN + '/grants?person=' + encodeURIComponent(pid));
  if (notWired(probe)) return pending('P2-G3', name, 'GET grants ' + probe.status + ': grants are not in this build');
  const now = await admin.readGrants(A, ADMIN, pid);
  const old = await A.S('PUT', ADMIN + '/grants', admin.grantBody(shown, pid, [{ capability: 'msg.in', scope: [team.teamId], askFirst: false }], true));
  const after = await admin.readGrants(A, ADMIN, pid);
  rec('P2-G3', name, !!shown && !!now && now.revision !== shown.revision && now.grants.length === 0 && old.status === 409 && admin.code(old) === 'STALE_GRANTS' && !!after && after.grants.length === 0 && after.revision === now.revision,
    'revision before the unpair ' + (shown && shown.revision) + ' with ' + (shown && shown.grants.length) + ' grants, after pairing again ' + (now && now.revision) + ' | old save ' + old.status + ' ' + old.text.slice(0, 120) + ' | grants now ' + (after && after.grants.length));
}

/** A and a fresh profile C pair as one person's two PCs. C must have no identity yet, which is why it isn't B. */
async function pairSamePerson(A, C, id) {
  const st = await C.S('GET', ADMIN + '/status');
  const on = await C.S('PUT', ADMIN + '/settings', { enabled: true, label: 'QA-' + C.name });
  const o = await A.S('POST', ADMIN + '/pair/offer', {});
  const a = await C.S('POST', ADMIN + '/pair/accept', { code: (o.data && o.data.code) || '', samePerson: true });
  const ids = [[A, o.data && o.data.offerId], [C, a.data && a.data.pairId]];
  const at = (x, id, state) => waitFor(async () => { const r = await x.S('GET', ADMIN + '/pair/' + encodeURIComponent(id)); return r.data && r.data.state === state ? r.data : null; }, 30000);
  const sas = ids.every((i) => i[1]) ? [await at(A, ids[0][1], 'sas'), await at(C, ids[1][1], 'sas')] : [null, null];
  const words = sas.map((s) => ((s && s.sasWords) || []).join(' '));
  const same = words[0].split(' ').length === 6 && words[0] === words[1];
  if (same) for (const [x, id] of ids) await x.S('POST', ADMIN + '/pair/' + encodeURIComponent(id) + '/confirm', {});
  const done = same && (await at(A, ids[0][1], 'confirmed')) && (await at(C, ids[1][1], 'confirmed'));
  await refresh(A); await refresh(C);
  if (done) for (const [x, y] of [[A, C], [C, A]]) {
    const row = await peerRow(x, y);
    if (row && row.status === 'pending') await admin.activate(x, ADMIN, them(y));
  }
  const rows = done ? await waitFor(async () => { const r = [await peerRow(A, C), await peerRow(C, A)]; return r.every((p) => p && p.presence === 'online' && p.status === 'active') ? r : null; }, 45000, 1500) : null;
  const pid = A.status.instance.personId;
  rec(id || 'P2-S1', 'a fresh PC joins A as the same person: one person id on both, each lists the other as its own PC, online',
    !!rows && !!pid && C.status.instance.personId === pid && rows.every((p) => p.samePerson === true && p.personId === pid) && C.status.instance.isPersonKeyHolder === false,
    'status ' + st.status + ' enable ' + on.status + ' offer ' + o.status + ' accept ' + a.status + ' ' + (done ? '' : a.text.slice(0, 160)) + ' rows ' + JSON.stringify(rows));
  return !!rows;
}

/** A unpairs B while B is off, so B is not told and tries to connect when it is back: that handshake must be refused. */
async function p1UnpairOffline(A, ctx) {
  let del = { status: 0, text: 'not run' }, before = 0;
  await ctx.restartB(async () => {
    del = await A.S('DELETE', ADMIN + '/peers/' + encodeURIComponent(ctx.currentB().status.instance.id) + ofPerson(ctx.currentB()));
    before = refusals(A).length;
  });
  const B = ctx.currentB();
  const refused = await waitFor(() => { const r = refusals(A); return r.length > before ? r[r.length - 1] : null; }, 45000, 1500);
  const row = (await peerList(B) || []).find((p) => p.instanceId === A.status.instance.id) || null;
  rec('P1-19', 'unpaired while B was off: B still lists A, tries to connect, and A refuses the handshake; A never shows online on B',
    okStatus(del) && !!refused && !!row && row.presence !== 'online', 'unpair ' + del.status + ' | A log: ' + (refused || 'no new refusal') + ' | A on B: ' + JSON.stringify(row));
}

/** A approves its own message while B is off, then blocks B: nothing goes out later, and no old card returns after a new pairing. */
async function unsentApproval(A, ctx, tA, tB, secrets) {
  const name = 'approved while B is off, then B is blocked: nothing goes out when B is back, and no old card returns after a new pairing';
  const gate = [await A.S('GET', ADMIN + '/askfirst'), await A.S('GET', ADMIN + '/grants?person=x'), await asAgent(A, tA.tok, 'GET', '/api/federation/v1/status')];
  if (gate.some(notWired)) return pending('P2-G7', name, 'askfirst / grants / v1 ' + gate.map((r) => r.status).join('/') + ': not in this build');
  const again = async () => { for (const [x, y] of [[A, ctx.currentB()], [ctx.currentB(), A]]) if (await peerRow(x, y)) await x.S('DELETE', ADMIN + '/peers/' + encodeURIComponent(y.status.instance.id) + ofPerson(y)); return pairAgain(A, ctx.currentB(), secrets, true); };
  if (!(await again())) return rec('P2-G7', name, false, 'not run: the two could not pair again');
  let B = ctx.currentB(); const pid = B.status.instance.personId, who = ADMIN + '/persons/' + encodeURIComponent(pid);
  const text = 'qa p2 approved but never sent ' + Date.now(), to = 'fed:' + pid + '/' + B.status.instance.id + '/team/' + tB.teamId;
  const cardOf = async () => { const r = await A.S('GET', ADMIN + '/askfirst'); return okStatus(r) && Array.isArray(r.data) ? r.data.find((k) => String(k.body || '').includes(text)) || null : undefined; };
  const inB = async () => { const r = await B.S('GET', '/api/teams/' + tB.teamId + '/mailbox'); return okStatus(r) && Array.isArray(r.data) ? r.data.some((m) => String(m.content || '').includes(text)) : undefined; };
  const g = [await admin.putGrants(A, ADMIN, pid, [{ capability: 'msg.out', scope: [tA.teamId], askFirst: true }], true),
    await admin.putGrants(B, ADMIN, A.status.instance.personId, [{ capability: 'msg.in', scope: [tB.teamId], askFirst: false, wakeInBypass: true }], true)];
  const s = await waitFor(async () => { const r = await asAgent(A, tA.tok, 'POST', '/api/federation/v1/send', { to, text }); return okStatus(r) ? r : null; }, 20000, 2000);
  const card = s && (await waitFor(cardOf, 15000, 1000));
  let yes = { status: 0 }, block = { status: 0 };
  await ctx.restartB(async () => {
    await waitFor(async () => { const p = await peerRow(A, B); return p && p.presence !== 'online'; }, 30000, 1500);
    if (card) yes = await A.S('POST', ADMIN + '/askfirst/' + encodeURIComponent(card.id), { decision: 'once' });
    block = await A.S('POST', who + '/block', {});
  });
  B = ctx.currentB();
  await sleep(12000);
  const first = await inB(), ub = await admin.unblock(A, ADMIN, pid);
  const paired = await again();
  await admin.putGrants(B, ADMIN, A.status.instance.personId, [{ capability: 'msg.in', scope: [tB.teamId], askFirst: false, wakeInBypass: true }], true);   // B would take it
  await admin.putGrants(A, ADMIN, pid, [{ capability: 'msg.out', scope: [tA.teamId], askFirst: true }], true);
  await sleep(12000);
  const second = await inB(), old = await cardOf();
  rec('P2-G7', name, g.every(okStatus) && !!card && card.operation === 'message.out' && okStatus(yes) && okStatus(block) && first === false && okStatus(ub) && paired && second === false && old === null,
    'grants ' + g.map((r) => r.status).join('/') + ' | card=' + (card && card.operation) + ' approved ' + yes.status + ' blocked ' + block.status + ' | on B while blocked=' + first + ', after pairing again (' + paired + ')=' + second + ' | old card=' + (old === undefined ? 'list not read' : !!old));
}

/** Every pairing state the two sides show, once both are at the six words; null when they never got there. */
async function toSas(A, B, secrets) {
  const o = await A.S('POST', ADMIN + '/pair/offer', {}), code = (o.data && o.data.code) || '';
  const a = await B.S('POST', ADMIN + '/pair/accept', { code });
  const ids = { [A.name]: o.data && o.data.offerId, [B.name]: a.data && a.data.pairId };
  const get = async (x) => { const r = await x.S('GET', ADMIN + '/pair/' + encodeURIComponent(ids[x.name])); return (r.data && r.data.state) || 'HTTP ' + r.status; };
  const at = async (x) => !!ids[x.name] && !!(await waitFor(async () => (await get(x)) === 'sas', 30000));
  const both = (await at(A)) && (await at(B));
  if (both) {
    const r = await A.S('GET', ADMIN + '/pair/' + encodeURIComponent(ids.A));
    secrets.push({ code, words: (r.data && r.data.sasWords) || [] });
  }
  return { both, get, post: (x, what) => x.S('POST', ADMIN + '/pair/' + encodeURIComponent(ids[x.name]) + '/' + what, {}), show: 'offer ' + o.status + ' accept ' + a.status };
}
/** "They don't match": one side cancels at the words, the other presses "The words match". Nothing may be stored on either. Runs while unpaired. */
async function p1Cancel(A, B, secrets) {
  const strangers = async () => { const l = [await peerList(A), await peerList(B)]; return !!l[0] && !!l[1] && !l[0].some((p) => p.instanceId === B.status.instance.id) && !l[1].some((p) => p.instanceId === A.status.instance.id); };
  for (const [id, no, yes, first] of [['P1-20', B, A, 'cancel'], ['P1-21', A, B, 'confirm']]) {
    const before = await strangers(), p = await toSas(A, B, secrets);
    let c = { status: 0 }, y = { status: 0 };
    if (p.both) {   // the second time round the other side has already confirmed when this one cancels
      if (first === 'confirm') { y = await p.post(yes, 'confirm'); c = await p.post(no, 'cancel'); }
      else { c = await p.post(no, 'cancel'); y = await p.post(yes, 'confirm'); }
      await sleep(8000);
    }
    const s = p.both ? [await p.get(no), await p.get(yes)] : ['', ''];
    rec(id, no.name + ' says the words don\'t match' + (first === 'confirm' ? ' after ' + yes.name + ' confirmed' : ', then ' + yes.name + ' confirms') + ': cancelled, and neither stores the other',
      before && p.both && okStatus(c) && s[0] === 'cancelled' && !!s[1] && s[1] !== 'confirmed' && (await strangers()),
      p.show + ' strangers before=' + before + ' at the words=' + p.both + ' cancel ' + c.status + ' confirm ' + y.status + ' | ' + no.name + ' ' + s[0] + ', ' + yes.name + ' ' + s[1]);
  }
}
const bothOnline = (A, B, ms) => waitFor(async () => { const r = [await peerRow(A, B), await peerRow(B, A)]; return r.every((p) => p && p.presence === 'online' && p.status === 'active' && p.blocked === false) ? r : null; }, ms || 60000, 1500);
/** Block, key rotation (B on, then B off) and the recovery words. A and B are paired and online when this starts. */
async function p1More(A, B0, ctx, secrets) {
  let B = B0;
  const start = !!(await bothOnline(A, B));
  // block: B's owner blocks A's person
  const who = '/persons/' + encodeURIComponent(A.status.instance.personId), before = refusals(B).length;
  const bl = await B.S('POST', ADMIN + who + '/block', {});
  const off = await waitFor(async () => { const r = [await peerRow(A, B), await peerRow(B, A)]; return r[1] && r[1].blocked === true && r.every((p) => p && p.presence !== 'online') ? r : null; }, 60000, 1500);
  const refused = await waitFor(() => refusals(B).length > before, 45000, 1500);
  rec('P1-22', 'B blocks A\'s person: B marks it blocked, the session ends on both, and B refuses A\'s next handshake', start && okStatus(bl) && !!off && !!refused,
    'online before=' + start + ' block ' + bl.status + ' offline on both=' + !!off + ' | B log: ' + (refusals(B).slice(before).pop() || 'no new refusal'));
  const blind = await B.S('POST', ADMIN + who + '/unblock', {}), still = await peerRow(B, A);   // without the revision the page showed
  rec('P1-23b', 'an unblock that doesn\'t name the revision shown is refused with STALE_GRANTS, and the person stays blocked', blind.status === 409 && /STALE_GRANTS/.test(blind.text) && !!still && still.blocked === true, blind.status + ' ' + String(blind.text).slice(0, 120) + ' | blocked=' + (still && still.blocked));
  const ub = await admin.unblock(B, ADMIN, A.status.instance.personId);
  const back = await bothOnline(A, B, 90000);
  rec('P1-23', 'B unblocks: both online again, without pairing again', !!off && okStatus(ub) && !!back, 'unblock ' + ub.status + ' online=' + !!back);
  // rotation with B there
  await refresh(A); const k0 = A.status.instance;
  const r1 = await A.S('POST', ADMIN + '/keys/rotate', {});
  const settled = await waitFor(async () => { await refresh(A); return A.status.instance.keyEpoch === k0.keyEpoch + 1 && A.status.instance.rotationUnreached === 0 && (await bothOnline(A, B, 1)); }, 90000, 1500);
  const k1 = A.status.instance;
  rec('P1-24', 'A rotates its keys: next epoch, new fingerprint, same PC and person; B takes it and both are online again',
    okStatus(r1) && !!settled && k1.id === k0.id && k1.personId === k0.personId && !!k1.keyFingerprint && k1.keyFingerprint !== k0.keyFingerprint,
    'rotate ' + r1.status + ' ' + (okStatus(r1) ? '' : r1.text.slice(0, 160)) + ' epoch ' + k0.keyEpoch + '->' + k1.keyEpoch + ' unreached ' + k1.rotationUnreached + ' online=' + !!settled);
  // rotation while B is off
  let r2 = { status: 0, text: 'not run' }, r3 = r2, un = null;
  await ctx.restartB(async () => {
    r2 = await A.S('POST', ADMIN + '/keys/rotate', {}); await refresh(A); un = A.status.instance.rotationUnreached;
    r3 = await A.S('POST', ADMIN + '/keys/rotate', {});
  });
  B = ctx.currentB();
  const caught = await waitFor(async () => { await refresh(A); return A.status.instance.rotationUnreached === 0 && (await bothOnline(A, B, 1)); }, 90000, 1500);
  rec('P1-25', 'A rotates while B is off: B counts as not reached, another rotation is refused (409), and B catches up when it is back',
    okStatus(r2) && un === 1 && r3.status === 409 && !!caught && A.status.instance.keyEpoch === k1.keyEpoch + 1,
    'rotate ' + r2.status + ' unreached ' + un + ' again ' + r3.status + ' | after B is back: epoch ' + A.status.instance.keyEpoch + ' unreached ' + A.status.instance.rotationUnreached + ' online=' + !!caught);
  // recovery words: they are the person key, so only counts and answers are printed
  const ex = await A.S('POST', ADMIN + '/recovery/export', {}), words = (ex.data && Array.isArray(ex.data.words) && ex.data.words) || [];
  if (words.length) secrets.push({ recovery: words });
  const own = await A.S('POST', ADMIN + '/recovery/import', { words });
  const swapped = words.slice(1).concat(words.slice(0, 1));
  const bad = await A.S('POST', ADMIN + '/recovery/import', { words: swapped });
  const foreign = await B.S('POST', ADMIN + '/recovery/import', { words });
  const pB = B.status.instance.personId;
  await refresh(A); await refresh(B);
  rec('P1-26', 'A\'s 24 recovery words restore on A; in the wrong order they are refused; on B, another person, they are refused and change nothing',
    okStatus(ex) && words.length === 24 && words.every((w) => /^[a-z]+$/.test(w)) && okStatus(own) && bad.status === 400 && foreign.status === 400 &&
    A.status.instance.isPersonKeyHolder === true && !!pB && B.status.instance.personId === pB && B.status.instance.isPersonKeyHolder === true && !!(await bothOnline(A, B)),
    'export ' + ex.status + ' ' + words.length + ' words, import on A ' + own.status + ', wrong order ' + bad.status + ', on B ' + foreign.status);
  // the words say nothing in an error answer either
  const said = [own, bad, foreign].filter((r) => words.length && words.slice(0, 3).every((w) => r.text.includes(w))).length;
  rec('P1-27', 'no answer to an import repeats the words', words.length === 24 && [own, bad, foreign].every((r) => r.status >= 200) && said === 0, said + ' answers did');
}
/** C is A's own second PC and does not hold the person key: what it may not do, then the words make it a holder, then A revokes it. */
async function p1Second(A, C, joined, secrets) {
  const names = [['P1-28', 'a PC that does not hold the person key can\'t rotate, revoke or export the words (403)'], ['P1-29', 'the recovery words make that PC a holder of the person key'],
    ['P1-30', 'A revokes that PC as stolen: A refuses it from then on, and it is never online again']];
  if (!joined) { for (const [id, n] of names) rec(id, n, false, 'not run: A and C did not pair as one person'); return; }
  const at = '/instances/' + encodeURIComponent(A.status.instance.id) + '/revoke';
  const tries = [await C.S('POST', ADMIN + '/keys/rotate', {}), await C.S('POST', ADMIN + at, { reason: 'stolen' }), await C.S('POST', ADMIN + '/recovery/export', {})];
  const still = await bothOnline(A, C, 30000);
  rec(names[0][0], names[0][1], tries.every((r) => r.status === 403 && r.json && r.json.code === 'NOT_PERSON_KEY_HOLDER') && !!still, tries.map((r) => r.status + ' ' + ((r.json && r.json.code) || '')).join(' | ') + ' | A and C still online=' + !!still);
  const known = (secrets.find((s) => s && s.recovery) || {}).recovery;
  const ex = known ? null : await A.S('POST', ADMIN + '/recovery/export', {}), words = known || (ex.data && ex.data.words) || [];
  if (!known && words.length) secrets.push({ recovery: words });
  const was = C.status.instance.isPersonKeyHolder;
  const im = await C.S('POST', ADMIN + '/recovery/import', { words });
  await refresh(C);
  rec(names[1][0], names[1][1], was === false && okStatus(im) && C.status.instance.isPersonKeyHolder === true, 'holder before=' + was + ' import ' + im.status + ' holder now=' + C.status.instance.isPersonKeyHolder);
  const before = refusals(A).length;
  const rv = await A.S('POST', ADMIN + '/instances/' + encodeURIComponent(C.status.instance.id) + '/revoke', { reason: 'stolen' });
  const gone = await waitFor(async () => { const l = await peerList(A), p = l && l.find((q) => q.instanceId === C.status.instance.id), o = await peerRow(C, A); return l && (!p || (p.status === 'revoked' && p.presence !== 'online')) && (!o || o.presence !== 'online'); }, 60000, 1500);
  const refused = await waitFor(() => refusals(A).length > before, 45000, 1500);
  const logged = fedLog(A).some((l) => / action=revoke outcome=stolen/.test(l) && l.includes(C.status.instance.id));
  rec(names[2][0], names[2][1], !!still && okStatus(rv) && !!gone && !!refused && logged, 'revoke ' + rv.status + ' offline on both=' + !!gone + ' logged=' + logged + ' | A log: ' + (refusals(A).slice(before).pop() || 'no new refusal'));
}
/** The core's own logs and the page's browser cache: no pairing key, token or recovery words; and whether admin answers are kept on disk at all. */
async function p1Traces(xs, secrets, ids) {
  const all = [];
  for (const s of secrets) {
    if (typeof s === 'string') { if (s) all.push(['a token', s]); continue; }
    if (s.recovery) { all.push(['recovery words', new RegExp(s.recovery.slice(0, 6).join('[^a-z]+'), 'i')]); continue; }
    const k = (/[?&]k=([^&]+)/.exec(s.code) || [])[1];
    if (k) all.push(['a pairing key', k]);
    if (s.words && s.words.length === 6) all.push(['the six words', new RegExp(s.words.join('[^a-z]+'), 'i')]);
  }
  const hits = (files, what) => { const h = new Set(); for (const f of files) { let t; try { t = fs.readFileSync(f, 'latin1'); } catch (e) { h.add('unreadable ' + path.basename(f)); continue; } for (const [n, s] of what) if (s instanceof RegExp ? s.test(t) : t.includes(s)) h.add(n + ' in ' + path.basename(f)); } return [...h]; };
  for (const x of xs) {
    // tokens\ holds the fake agent's own files, where its token belongs
    const logs = find(x.folders.base, /\.log$/i).filter((f) => !f.startsWith(x.folders.tokens) && !/leveldb|Session Storage/i.test(f));
    const cacheDir = path.join(x.folders.profile, 'Cache', 'Cache_Data');
    const cache = fs.existsSync(cacheDir) ? fs.readdirSync(cacheDir).map((n) => path.join(cacheDir, n)).filter((f) => fs.statSync(f).isFile()) : [];
    const core = logs.filter((f) => /aioncore/.test(path.basename(f)));
    const kinds = new Set(all.map((a) => a[0])), h = hits(logs, all).concat(hits(cache, all.filter((a) => a[0] !== 'the six words')));
    rec(ids.logs + x.name, x.name + ': no pairing key, words or token in the app\'s and the core\'s logs, and no pairing key, token or recovery words in the browser cache',
      core.length > 0 && cache.length > 0 && kinds.size === 4 && h.length === 0, logs.length + ' logs, ' + cache.length + ' cache files, looked for ' + JSON.stringify([...kinds]) + '; found ' + JSON.stringify(h.slice(0, 5)));
  }
  // agreed with the lead on 2026-12-21: every admin answer carries no-store, so none of them is kept on disk
  const cc = [], kept = [];
  for (const p of ['/status', '/peers', '/pair/none']) cc.push(await xs[0].app.js('(async () => { const r = await fetch(' + JSON.stringify(xs[0].base + ADMIN + p) + ", { credentials: 'include' }); return r.status + ' ' + r.headers.get('cache-control'); })()"));
  let files = 0;
  for (const x of xs) {
    const d = path.join(x.folders.profile, 'Cache', 'Cache_Data');
    for (const n of fs.existsSync(d) ? fs.readdirSync(d) : []) { files++; let t = ''; try { t = fs.readFileSync(path.join(d, n), 'latin1'); } catch (e) { kept.push(x.name + ' unreadable ' + n); continue; } for (const m of t.matchAll(/\/api\/federation\/([A-Za-z\/_-]*)[\s\S]{0,1500}/g)) kept.push(x.name + ' ' + n + ' ' + m[1].replace(/[^/]{20,}/g, '<id>') + (/HTTP\/1\.1 \d|"success"/.test(m[0]) ? ', an answer near it' : ', the address only')); }
  }
  rec(ids.cache, 'the admin answers say Cache-Control: no-store, an error too, and the browser cache holds nothing of federation',
    /^200 .*no-store/.test(cc[0]) && /^200 .*no-store/.test(cc[1]) && /^4\d\d .*no-store/.test(cc[2]) && files > 0 && kept.length === 0, JSON.stringify(cc) + ' | ' + files + ' cache files, federation in ' + JSON.stringify(kept.slice(0, 6)));
}

/** secrets: { code, words } of each pairing, { recovery } words, or a plain string (a runtime token). */
function p1Log(A, B, secrets) {
  const forbidden = [];
  for (const s of secrets) {
    if (typeof s === 'string') { if (s) forbidden.push(['token', s]); continue; }
    if (s.recovery) { forbidden.push(['recovery words', new RegExp(s.recovery.slice(0, 6).join('[^a-z]+'), 'i')]); continue; }
    const k = (/[?&]k=([^&]+)/.exec(s.code) || [])[1];
    if (k) forbidden.push(['code key', k], ['code key, decoded', decodeURIComponent(k)]);
    if (s.words.length === 6) forbidden.push(['SAS words', new RegExp(s.words.join('[^a-z]+'), 'i')]);   // the log turns spaces into _
  }
  const need = { A: ['pair_offer', 'pair_confirm', 'pair_stored', 'pair_cancel', 'keys_rotate', 'recoveryWordsShown', 'recovery_import', 'unpair'], B: ['pair_join', 'pair_confirm', 'pair_stored', 'pair_cancel', 'block', 'unblock', 'unpaired_by_peer'] };
  for (const x of [A, B]) {
    const lines = fedLog(x), t = lines.join('\n');
    const missing = need[x.name].filter((e) => !t.includes(' action=' + e + ' '));
    const leaks = forbidden.filter(([, s]) => (s instanceof RegExp ? s.test(t) : t.includes(s))).map(([n]) => n);
    // peer=<personId>/<instanceId> is 53 characters of the same alphabet, and belongs there
    // and so does a message's own line, "<kind> id=<message> to=<where>/<id> bytes=<n> <outcome>", which the log writes without its = and with _ for spaces
    const keyish = lines.flatMap((l) => (inst.withoutIds(l).match(/[A-Za-z0-9+/_-]{43,}={0,2}/g) || []).map((s) => s.length + ' characters in ' + ((/ action=(\S+)/.exec(l) || [])[1] || 'a line without an action')));
    rec('P1-16' + x.name, x.name + ': federation.log in its own profile holds the pairing events and no codes, SAS words, tokens or keys',
      lines.length > 0 && missing.length === 0 && leaks.length === 0 && keyish.length === 0 && forbidden.some((f) => f[0] === 'SAS words') && forbidden.some((f) => f[0] === 'code key'),
      lines.length + ' lines; missing events ' + JSON.stringify(missing) + '; leaks ' + JSON.stringify(leaks) + '; key-like ' + JSON.stringify(keyish.slice(0, 3)) + '; last: ' + (lines[lines.length - 1] || '').slice(0, 160));
  }
}

// ---------------------------------------------------------------- P2-P6: tools/fed-live/phases.js
const phases = require('./fed-live/phases');
/** The newest prompt any agent on x got that contains needle (a hosted member's conversation isn't known in advance). */
function anyPromptWith(x, needle) {
  if (!fs.existsSync(x.folders.tokens)) return null;
  for (const n of fs.readdirSync(x.folders.tokens).filter((n) => n.endsWith('.log'))) {
    const l = fs.readFileSync(path.join(x.folders.tokens, n), 'utf8').split('\n').filter((t) => t.includes(' PROMPT_RAW ') && t.includes(needle)).pop();
    if (l) return JSON.parse(l.slice(l.indexOf(' PROMPT_RAW ') + 12));
  }
  return null;
}

// ---------------------------------------------------------------- the window tests of patch 0022 (--window)
const WINDOW_TESTS = [['W-1', 'test-live-fed-ui.js'], ['W-2', 'test-live-fed-team.js']];
/** One of them, as its own process with its own throwaway profile; it ends itself (its live-app deadline), nothing here ends it. Each of its FAIL lines is a FAIL here. */
async function windowTest(id, file) {
  const shots = path.join(os.tmpdir(), 'aiondx-fed-shots');
  const child = spawn(process.execPath, [path.join(WINDOW, file)], { env: Object.assign({}, process.env, { STAGE, SHOTS: shots }), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let out = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { out += d; });
  const code = await new Promise((res) => { child.on('error', (e) => { out += e.message; res(-1); }); child.on('close', res); });
  const lines = out.split(/\r?\n/), failed = lines.filter((l) => /^FAIL\b/.test(l)), passed = lines.filter((l) => /^PASS\b/.test(l)).length;
  for (const l of lines.filter((t) => /live-app: !!!/.test(t))) console.log(l);
  for (const l of failed) rec(id, file + ': ' + l.replace(/^FAIL\s+/, ''), false);
  rec(id, file + ' ran to its end without a failure', code === 0 && passed > 0 && !failed.length, 'exit ' + code + ', ' + passed + ' passed, ' + failed.length + ' failed' + (code === 0 ? '' : '; last: ' + lines.filter(Boolean).slice(-2).join(' / ')));
}

// ---------------------------------------------------------------- main
(async () => {
  if (!fs.existsSync(path.join(STAGE, 'AionDX.exe'))) { console.log('no app at ' + STAGE); process.exit(2); }
  if (phase === 'update' && !fs.existsSync(path.join(arg('--old') || '', 'AionDX.exe'))) { console.log('no earlier version at --old ' + arg('--old')); process.exit(2); }
  if (UI && !fs.existsSync(UI)) { console.log('no --ui file at ' + UI); process.exit(2); }
  const absent = WINDOW ? WINDOW_TESTS.filter(([, f]) => !fs.existsSync(path.join(WINDOW, f))) : [];
  if (absent.length) { console.log('no ' + absent.map(([, f]) => f).join(', ') + ' in ' + WINDOW); process.exit(2); }
  const busy = [PORT_A, PORT_B, PORT_C].filter((p) => listeners(p).length);
  if (busy.length) { console.log('STOP: port(s) already in use: ' + busy.join(', ')); process.exit(2); }
  let key;
  try { key = pkey.snapshot(); } catch (e) { console.log('STOP: ' + e.message); process.exit(2); }
  const realBefore = realFedTraces();
  console.log('stage ' + STAGE + '\nphase ' + phase + '; profiles under ' + inst.ROOT);
  let A = null, B = null;
  const opened = [], began = Date.now();
  let keepAll = false;      // a failed update test keeps its profiles
  let unhandled = 0;
  process.on('unhandledRejection', (e) => { unhandled++; console.log('UNHANDLED ' + (e && e.stack || e)); });
  // The run's own limit ends through the finally below; live-app's (per instance, later) is only the backstop.
  const RUN_MS = 60 * 60000, startOpts = (o) => Object.assign({ stage: STAGE, deadlineMs: RUN_MS + 10 * 60000, home: phase === 'refuse' }, o);
  let limit;
  const tooLong = new Promise((_, rej) => { limit = setTimeout(() => rej(new Error('the run took longer than ' + RUN_MS / 60000 + ' minutes')), RUN_MS); });
  const introSteps = async (loop) => {
    const at = { A: [9561, PORT_A], B: [9562, PORT_B], C: [9563, PORT_C], D: [9562, PORT_B], U: [9561, PORT_A] };   // D takes B's place
    const open = async (name, keep, stage) => { const x = await inst.start(name, startOpts({ cdpPort: at[name][0], fedPort: at[name][1], keep: !!keep, stage: stage || STAGE })); opened.push(x); return x; };
    const close = async (x) => { await x.close(); opened.splice(opened.indexOf(x), 1); };
    const join = async (id, H, X, firstOne) => {
      if (firstOne) {
        const st = await H.S('PUT', ADMIN + '/settings', { enabled: true, label: 'QA-' + H.name });
        if (!okStatus(st)) { rec(id, 'federation starts on ' + H.name, false, st.status + ' ' + (startError(H) || st.text.slice(0, 160))); return false; }
        H.status = st.data;
      }
      return pairSamePerson(H, X, id);
    };
    const pairOther = async (H, X) => {
      const on = await X.S('PUT', ADMIN + '/settings', { enabled: true, label: 'QA-' + X.name });
      if (!okStatus(on)) return false;
      X.status = on.data;
      const p = await toSas(H, X, []);
      if (!p.both) return false;
      await p.post(H, 'confirm'); await p.post(X, 'confirm');
      const ok = await waitFor(async () => (await p.get(H)) === 'confirmed' && (await p.get(X)) === 'confirmed', 30000);
      await refresh(X);
      return !!ok && X.status.instance.personId !== H.status.instance.personId && !!(await bothOnline(H, X));
    };
    if (phase === 'update') return require('./fed-live/update-back')({ rec, sleep, waitFor, ADMIN, okStatus, peerList, startError, open, close, pairOther, setupTeam, asAgent, listeners, fedPort: PORT_A, OLD: path.resolve(arg('--old')), NEW: STAGE,
      phoneDir: path.resolve(arg('--phone') || path.join(__dirname, '..', '..', 'qa-k1-bridge')), keepProfiles: () => { keepAll = true; } });
    if (loop) return require('./fed-live/restart-loop')({ rec, sleep, ADMIN, okStatus, peerRow, startError, open, close, pairOther, rounds: Number(arg('--rounds') || 20), minutes: Number(arg('--minutes') || 8), began });
    await require('./fed-live/intro')({ rec, waitFor, sleep, ADMIN, okStatus, peerList, peerRow, refusals, open, close, join, pairOther, setupTeam, asAgent });
  };
  const steps = async () => {
    if (phase === 'intro' || phase === 'restart' || phase === 'update') return introSteps(phase === 'restart');
    A = await inst.start('A', startOpts({ cdpPort: 9561, fedPort: PORT_A })); opened.push(A);
    B = await inst.start('B', startOpts({ cdpPort: 9562, fedPort: PORT_B })); opened.push(B);
    console.log('A pid ' + A.app.pid + ', B pid ' + B.app.pid);
    const wired = await p1Setup(A, B);
    if (!wired) {
      for (const n of ['P1 enable, isolation, pairing, SAS, confirm, restart, gate, unpair, log']) pending('P1', n, 'GET /api/federation/admin/status answers 404/405: core-0041-federation is not in this build');
      if (phase !== 'p1') for (const p of ['p2', 'p3', 'p4', 'p6']) if (want(p)) pending(p.toUpperCase(), 'all steps', 'needs P1 (pairing) first');
    } else {
      const secrets = [];
      const pr = await pair(A, B);
      if (pr) {
        secrets.push({ code: pr.code, words: pr.words });
        await activateAndHandshake(A, B, 'P1-11');
        const tA = await setupTeam(A, 'A');
        secrets.push(tA.tok.token);
        await p1Gate(A, tA);
        // Restart B: the peer is kept and the session comes back.
        await B.close(); opened.splice(opened.indexOf(B), 1);
        const status = B.status;
        B = await inst.start('B', startOpts({ cdpPort: 9562, fedPort: PORT_B, keep: true })); opened.push(B); B.status = status;
        await activateAndHandshake(A, B, 'P1-13');
        const tB = await setupTeam(B, 'B');   // after the restart: AionCore keeps runtime tokens in memory only
        secrets.push(tB.tok.token);
        const ctx = { rec, pending, notWired, okStatus, waitFor, sleep, ADMIN, asAgent, promptWith, anyPromptWith, fedLog, agentLog, newTeam, secret: (t) => { if (t && !secrets.includes(t)) secrets.push(t); }, stage: STAGE, grants: {},
          // B goes offline (whileOff runs then), then comes back on the same profile.
          restartB: async (whileOff) => { await B.close(); opened.splice(opened.indexOf(B), 1); await whileOff();
            B = await inst.start('B', startOpts({ cdpPort: 9562, fedPort: PORT_B, keep: true })); opened.push(B); B.status = status; },
          currentB: () => B };
        if (phase === 'ask') await phases.asks(ctx, A, B, tA);
        if (phase === 'refuse') await phases.refuse(ctx, A, B, tA, tB);
        if (want('p2')) await phases.p2(ctx, A, B, tA, tB);
        if (want('p3')) await phases.p3(ctx, A, B, tA, tB);
        if (want('p4')) await phases.p4(ctx, A, B, tA, tB);
        if (want('p6')) await phases.p6(ctx, A, B, tA, tB);
        if (want('p1')) {
          await p1More(A, B, ctx, secrets);   // restarts B, so it comes after the steps that use B's team
          const shown = await admin.readGrants(A, ADMIN, B.status.instance.personId);   // an open page keeps this over the unpair
          await p1UnpairTold(A, B);
          await p1Cancel(A, B, secrets);
          if (await pairAgain(A, B, secrets)) { await p1StaleGrants(A, B, shown, tA); await p1UnpairOffline(A, ctx); await unsentApproval(A, ctx, tA, tB, secrets); }
          else rec('P1-19', 'unpaired while B was off: the handshake is refused', false, 'not run: the two could not pair again');
          p1Log(A, B, secrets);
        }
        if (want('p1') || want('p2')) {
          await B.close(); opened.splice(opened.indexOf(B), 1);
          const C = await inst.start('C', startOpts({ cdpPort: 9562, fedPort: PORT_B })); opened.push(C);
          const joined = await pairSamePerson(A, C);
          if (want('p2')) await phases.p2same(ctx, A, C, tA, joined ? await setupTeam(C, 'C') : null);
          if (want('p1')) { await p1Second(A, C, joined, secrets); await p1Traces([A, B, C], secrets, { logs: 'P1-31', cache: 'P1-32' }); }
        }
      }
    }
  };
  try {
    await Promise.race([steps(), tooLong]);
  } catch (e) {
    rec('X', 'harness', false, e.stack || e);
  } finally {
    clearTimeout(limit);
    // each part on its own: one that throws is a FAIL, and never skips the rest, the summary or the exit code
    const part = async (id, name, fn) => { try { await fn(); } catch (e) { rec(id, name, false, e.message); } };
    let closed = true;
    for (const x of opened.reverse()) await part('Z', x.name + ' closed', () => x.close().catch((e) => { closed = false; throw e; }));
    if (WINDOW) for (const [id, file] of WINDOW_TESTS) {
      if (closed) await part(id, file, () => windowTest(id, file));
      else rec(id, file, false, 'not run: A or B did not close');
    }
    await part('S-KEY', 'the aionui:// handler is back to what it was before the run', () => {
      // Fails loudly: the handler must end exactly as it started (an app start re-registers it, so a restore is normal).
      const did = pkey.restore(key), now = pkey.read();
      rec('S-KEY', 'the aionui:// handler is back to what it was before the run', now === key.value, did + '; now ' + now);
    });
    await part('S-REAL', 'nothing federation-related appeared in the real data folders or the real federation.log', () => {
      const realAfter = realFedTraces();
      const changed = Object.keys(realAfter).filter((k) => realAfter[k] !== realBefore[k]);
      rec('S-REAL', 'nothing federation-related appeared in the real data folders or the real federation.log', changed.length === 0, changed.length ? JSON.stringify(changed) : 'checked ' + Object.keys(realAfter).length + ' paths');
    });
    if (!KEEP && !keepAll) for (const n of ['A', 'B', 'C', 'D', 'U']) await part('Z', 'the throwaway profile ' + n + ' is removed', () => inst.wipe(n));
    const n = (s) => results.filter((r) => r.state === s).length;
    console.log('\nSUMMARY ' + n('PASS') + ' pass, ' + n('FAIL') + ' fail, ' + n('PENDING') + ' pending' + (unhandled ? ', ' + unhandled + ' unhandled errors' : ''));
    process.exit(n('FAIL') || unhandled ? 1 : 0);
  }
})();
