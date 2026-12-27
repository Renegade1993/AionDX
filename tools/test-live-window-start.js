#!/usr/bin/env node
/**
 * test-live-window-start.js - does a built AionDX start on the Electron it carries? For a change of the Electron version: run it on the old and
 * on the new app folder and compare. On a hidden desktop, with throwaway folders and no sign-in of this PC: the window comes up, says which
 * Electron, Chromium and AionDX it is, reaches its core, draws the main pages, and a chat typed into the real message box is answered by a
 * stand-in for Claude (tools\fake-claude-asks.js). What the page and the program log complain about is listed, not judged.
 *
 *   node tools\test-live-window-start.js --stage <absolute path> --keep <folder for the pictures and the report> [--want-electron 45.8.2]
 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const arg = (n) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : null; };
const stage = arg('--stage'), keep = arg('--keep');
if (!stage || !path.isAbsolute(stage) || !keep) { console.log('give --stage <absolute path> and --keep <folder>'); process.exit(2); }
// nothing of the session that runs this may reach the app: no sign-in, no folder of an installed AionDX
for (const k of Object.keys(process.env)) if (/^(CLAUDE|ANTHROPIC|CODEX|OPENAI|AION)/i.test(k)) delete process.env[k];
const { launch, sleep } = require('./live-app');

const P2 = path.join(__dirname, '..', 'patches', '0002-claude-model-currency');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-window-start-'));
const dir = (n) => { const d = path.join(root, n); fs.mkdirSync(d, { recursive: true }); return d; };
const D = { home: dir('home'), roaming: dir('home/AppData/Roaming'), local: dir('home/AppData/Local'), codex: dir('home/.codex'), bin: dir('bin'), log: dir('log'), profile: dir('profile'), cache: dir('cache'), work: dir('work'), logs: dir('logs') };
fs.mkdirSync(keep, { recursive: true });

// the real launcher and proxy in a folder of their own; "Claude" is a copy of node that is given the stand-in (as in test-live-ask-first.js)
for (const f of fs.readdirSync(P2)) if (/\.js$/.test(f) && !/^test-/.test(f)) fs.copyFileSync(path.join(P2, f), path.join(D.bin, f));
const exe = path.join(D.bin, 'claude.exe'), shim = path.join(D.bin, 'start.cmd');
fs.copyFileSync(process.execPath, exe);
fs.copyFileSync(path.join(P2, 'claude.cmd'), path.join(D.bin, 'claude.cmd'));
fs.writeFileSync(shim, ['@ECHO off', 'SETLOCAL', `SET "USERPROFILE=${D.home}"`, `SET "APPDATA=${D.roaming}"`, `SET "LOCALAPPDATA=${D.local}"`, `SET "FAKE_CLAUDE_LOG=${D.log}"`, 'SET "AIONDX_GUARD=off"',
  `SET "PATH=${path.dirname(process.execPath)};%PATH%"`, `"${path.join(D.bin, 'claude.cmd')}" "${path.join(__dirname, 'fake-claude-asks.js')}" %*`, ''].join('\r\n'));

let pass = 0, fail = 0;
const lines = [];
const say = (s) => { lines.push(s); console.log(s); };
const check = (name, ok, detail) => { if (ok) pass++; else fail++; say((ok ? 'PASS  ' : 'FAIL  ') + name + (detail === undefined ? '' : '   [' + (typeof detail === 'string' ? detail : JSON.stringify(detail) || '').slice(0, 600) + ']')); };
function findDb(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { const r = findDb(p); if (r) return r; } else if (/^(aiondx|aionui)-backend\.db$/.test(e.name)) return p;
  }
  return null;
}

(async () => {
  let app = null;
  const chrome = path.join(root, 'chrome.log'), netLog = path.join(root, 'net.json');
  try {
    const t0 = Date.now();
    app = await launch({ stage, port: 9645, profile: D.profile, deadlineMs: 280000, args: ['--enable-logging=file', '--log-file=' + chrome, '--log-net-log=' + netLog],
      env: { USERPROFILE: D.home, HOME: D.home, APPDATA: D.roaming, LOCALAPPDATA: D.local, CODEX_HOME: D.codex, CLAUDE_CONFIG_DIR: path.join(D.home, '.claude'), AIONDX_CACHE_DIR: D.cache, AIONDX_WORK_DIR: D.work, AIONDX_LOG_DIR: D.logs, AIONDX_SETUP_TEST_HOME: D.home } });
    check('the window opens its page', true, Math.round((Date.now() - t0) / 1000) + ' s');
    await app.send('Log.enable', {}); await app.send('Runtime.enable', {}); await app.send('Page.enable', {});
    let up = false;
    for (let i = 0; i < 120 && !up; i++) { up = (await app.js('!!(window.__aionDx && window.__coreCsrfToken && window.__backendPort)')) === true; if (!up) await sleep(500); }
    check('AionDX\'s page script runs and the core has answered it', up);
    const v = await (await fetch('http://127.0.0.1:9645/json/version')).json();
    const who = { browser: v.Browser, electron: (/Electron\/(\S+)/.exec(v['User-Agent']) || [])[1], aiondx: await app.js('window.__aionDx && window.__aionDx.build') };
    say('it is ' + JSON.stringify(who));
    if (arg('--want-electron')) check('it runs on Electron ' + arg('--want-electron'), who.electron === arg('--want-electron'), who);
    check('first-run setup finishes', !!(await app.firstRunDone()));

    const S = async (method, url, body) => {
      const r = await app.js(`(async () => { const r = await fetch('http://127.0.0.1:' + window.__backendPort + ${JSON.stringify(url)}, { method: '${method}', credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': window.__coreCsrfToken }, body: ${body === undefined ? 'undefined' : JSON.stringify(JSON.stringify(body))} });
        return { status: r.status, text: await r.text() }; })()`);
      let j = null; try { j = JSON.parse(r.text); } catch (e) { /* not json */ }
      return { status: (r && r.status) || 0, text: String((r && r.text) || JSON.stringify(r)), data: j && (j.data !== undefined ? j.data : j) };
    };
    const shot = async (name) => { const r = await app.send('Page.captureScreenshot', { format: 'png' }); if (r.result && r.result.data) fs.writeFileSync(path.join(keep, name + '.png'), Buffer.from(r.result.data, 'base64')); return !!(r.result && r.result.data); };
    await shot('1-first-window');
    await app.js(`(() => { const s = document.createElement('style'); s.textContent = '.aiondx-welcome-backdrop,.aiondx-coach,.aiondx-whatsnew,.aiondx-toasts{display:none !important}'; document.head.appendChild(s); return 0; })()`);
    for (const [name, hash] of [['2-start-page', '#/guid'], ['3-settings-agents', '#/settings/agent'], ['4-settings-about', '#/settings/about']]) {
      await app.js(`location.hash = ${JSON.stringify(hash)}; 0`); await sleep(2500);
      const text = await app.js('document.body.innerText.length');
      check('the page ' + hash + ' draws', text > 100 && await shot(name), text + ' letters');
    }

    // the two scripts AionDX runs with its own program file as Node, on the throwaway home folder
    const scan = await app.js(`window.aiondxSetup.scan().then((r) => ({ ok: r.ok, error: r.error, parts: Object.keys(r.survey || {}).length }), (e) => ({ error: String(e) }))`);
    check('the set-up scan answers', !!scan && scan.ok === true && scan.parts > 0, scan);
    const cache = await app.js(`window.aiondxCache.profiles().then((r) => ({ ok: r.ok, error: r.error, profiles: (r.profiles || []).length }), (e) => ({ error: String(e) }))`);
    check('the cache tool answers', !!cache && cache.ok === true, cache);
    // names a page mentions: none may be looked up. Read from the net log after the end.
    await app.js(`(() => { const l = document.createElement('link'); l.rel = 'dns-prefetch'; l.href = 'https://ahead-link.invalid/'; document.head.append(l); const a = document.createElement('a'); a.href = 'https://ahead-anchor.invalid/'; a.textContent = 'x'; document.body.append(a); return 0; })()`);

    // a chat, typed into the real message box
    const DB = findDb(D.profile) || findDb(D.home);
    fs.writeFileSync(path.join(D.bin, 'claude-account-router.config.json'), JSON.stringify({ claudeExe: exe, database: DB, usageMeter: false, modelCatalog: false }));
    const agents = await S('GET', '/api/agents/management');
    const claude = (Array.isArray(agents.data) ? agents.data : []).find((a) => a.backend === 'claude');
    if (!claude) throw new Error('no Claude agent: ' + agents.status + ' ' + agents.text.slice(0, 300));
    const o = await S('PUT', `/api/agents/${claude.id}/overrides`, { command_override: shim });
    check('the core takes the stand-in for Claude', o.status > 0 && o.status < 300, o.status);
    const as = ((await S('GET', '/api/assistants')).data || []).find((a) => a.name === 'Claude Code');
    if (!as) throw new Error('no Claude Code assistant');
    const made = await S('POST', '/api/conversations', { name: 'WINDOW START', assistant: { id: as.id, locale: 'en-US', conversation_overrides: { permission: 'default' } }, extra: { workspace: '', custom_workspace: false } });
    if (!(made.status > 0 && made.status < 300)) throw new Error('chat: ' + made.status + ' ' + made.text.slice(0, 300));
    const conv = made.data.id;
    await app.js(`location.hash = '#/conversation/${conv}'; 0`);
    let box = false;
    for (let i = 0; i < 40 && !box; i++) { await sleep(500); box = (await app.js(`(() => { const t = document.querySelector('.sendbox-panel textarea'); if (!t) return false; t.focus(); return document.activeElement === t; })()`)) === true; }
    check('the chat has a message box', box);
    await app.type('hello from the window'); await sleep(500); await app.key('Enter');
    let got = null;
    for (let i = 0; i < 80; i++) {
      await sleep(500);
      got = await S('GET', `/api/conversations/${conv}/messages`);
      if (/"left"/.test(got.text) && /hello from the window/.test(got.text)) break;
    }
    check('the typed message reached the core and was answered', /hello from the window/.test(got.text) && /"left"/.test(got.text), got.status + ' ' + got.text.slice(0, 400));
    await sleep(1500);
    // a reply's text sits in a shadow root of its own, which the list's text leaves out
    const shown = await app.js(`(() => { const s = [...document.querySelectorAll('[data-testid="message-list-scroller"]')].find((x) => x.clientHeight > 80); if (!s) return null;
      return s.innerText + [...s.querySelectorAll('*')].filter((e) => e.shadowRoot).map((e) => ' ' + [...e.shadowRoot.children].filter((c) => c.tagName !== 'STYLE').map((c) => c.textContent).join(' ')).join(''); })()`);
    check('the chat shows the message and the answer', /hello from the window/.test(shown || '') && /\bok\b/.test(shown || ''), shown);
    await shot('5-chat');
  } catch (e) { check('the run went through', false, e.stack || String(e)); }
  finally {
    if (app) {
      const said = {};
      for (const e of app.events) {
        let t = null;
        if (e.method === 'Log.entryAdded' && /error|warning/.test(e.params.entry.level)) t = e.params.entry.level + ': ' + e.params.entry.text;
        if (e.method === 'Runtime.exceptionThrown') { const x = e.params.exceptionDetails; t = 'exception: ' + ((x.exception && x.exception.description) || x.text); }
        if (e.method === 'Runtime.consoleAPICalled' && /error|warning/.test(e.params.type)) t = 'console ' + e.params.type + ': ' + e.params.args.map((a) => a.value || a.description).join(' ');
        if (t) { t = t.slice(0, 400); said[t] = (said[t] || 0) + 1; }
      }
      say('\nwhat the page complained about: ' + (Object.keys(said).length || 'nothing'));
      for (const [t, n] of Object.entries(said)) say('  ' + n + 'x ' + t);
      try { await app.close(); } catch (e) { check('the link handler is the user\'s own again', false, e.message); }
    }
    let net = ''; try { net = fs.readFileSync(netLog, 'utf8'); } catch (e) { /* none */ }
    check('the net log has the core\'s requests, and no name a page only mentions', /127\.0\.0\.1/.test(net) && !/ahead-(?:link|anchor)/.test(net), [net.length, (/.{80}ahead-(?:link|anchor).{40}/.exec(net) || [])[0]]);
    let log = ''; try { log = fs.readFileSync(chrome, 'utf8'); } catch (e) { /* none */ }
    fs.writeFileSync(path.join(keep, 'chrome.log'), log);
    const errors = log.split(/\r?\n/).filter((l) => /:(ERROR|FATAL|WARNING):|Uncaught|NODE_MODULE_VERSION|deprecat/i.test(l));
    say('\nthe program log: ' + errors.length + ' line(s) with an error or a warning');
    for (const l of errors.slice(0, 60)) say('  ' + l.slice(0, 400));
    try { fs.cpSync(D.logs, path.join(keep, 'logs'), { recursive: true }); } catch (e) { /* none */ }
    say('\n' + pass + '/' + (pass + fail) + ' passed; throwaway folder ' + root);
    fs.writeFileSync(path.join(keep, 'report.txt'), lines.join('\n') + '\n');
    process.exitCode = fail ? 1 : (process.exitCode || 0);
  }
})();
