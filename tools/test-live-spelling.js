#!/usr/bin/env node
/**
 * test-live-spelling.js - does the spell checker fetch a dictionary from the internet? A measurement, not a judgement: one start with an empty
 * profile, 60 s without typing, a misspelled word in the message box, 30 s, a right-click on it. Every request that isn't for this PC goes to a
 * proxy that refuses, so nothing goes online; the net log shows what was asked for. A refused download leaves no file, so the request is what counts.
 * At the end a control: the dictionary address is pointed at a server here on 127.0.0.1 and the checker gets a language Windows doesn't know. That
 * request has to arrive and has to be in the net log, or a "nothing was asked for" above it says nothing.
 *
 *   node tools\window-test-helper.js <stage> <new folder>
 *   node tools\test-live-spelling.js --stage <that folder, absolute> --lang en-US|de|...      starts with --lang=<it>
 *   node tools\test-live-spelling.js --stage <...> --locale en-CA      the helper names this language to AionDX instead. For a language that Windows
 *                                                                      can check and that isn't the one the program starts with
 */
'use strict';
const fs = require('fs'), http = require('http'), os = require('os'), path = require('path');
const arg = (n) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : null; };
const stage = arg('--stage'), lang = arg('--lang'), locale = arg('--locale');
if (!path.isAbsolute(stage || '') || !lang === !locale) { console.log('give --stage <absolute path> and one of --lang, --locale'); process.exit(2); }
for (const k of Object.keys(process.env)) if (/^(CLAUDE|ANTHROPIC|CODEX|OPENAI|AION)/i.test(k)) delete process.env[k];
const { launch, sleep } = require('./live-app'), { asker } = require('./window-test-helper');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-spelling-'));
const dir = (n) => { const d = path.join(root, n); fs.mkdirSync(d, { recursive: true }); return d; };
const D = { home: dir('home'), roaming: dir('home/AppData/Roaming'), local: dir('home/AppData/Local'), codex: dir('home/.codex'), asks: dir('asks') };
const profile = path.join(root, 'profile'), netLog = path.join(root, 'net.json'), menuFile = path.join(root, 'menu.jsonl');
const want = lang || locale, text = /^de/.test(want) ? 'Rechtschreibfeler ist ' : 'speling mistacke ';
const CONTROL = 'hu';   // not one that Windows checks on the PC of the test
let fail = 0;
const check = (name, ok, detail) => { if (!ok) fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + JSON.stringify(detail).slice(0, 600) + ']')); };
const say = (name, v) => console.log('      ' + name + ': ' + (typeof v === 'string' ? v : JSON.stringify(v)));
const files = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)])); } catch (e) { return []; } };

(async () => {
  let app = null;
  const got = [], server = http.createServer((q, r) => { got.push(q.url); r.writeHead(404); r.end(); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const own = 'http://127.0.0.1:' + server.address().port + '/dictionaries/';
  try {
    app = await launch({ stage, port: 9651, profile, deadlineMs: 300000, args: ['--proxy-server=127.0.0.1:9', '--log-net-log=' + netLog].concat(lang ? ['--lang=' + lang] : []),
      env: Object.assign({ USERPROFILE: D.home, HOME: D.home, APPDATA: D.roaming, LOCALAPPDATA: D.local, CODEX_HOME: D.codex, CLAUDE_CONFIG_DIR: path.join(D.home, '.claude'), AIONDX_WINDOW_TEST_DIR: D.asks, AIONDX_MENU_TEST_FILE: menuFile },
        locale ? { AIONDX_WINDOW_TEST_LOCALE: locale } : {}) });
    let up = false;
    for (let i = 0; i < 120 && !up; i++) { up = (await app.js('!!(window.__aionDx && window.__coreCsrfToken && window.__backendPort)').catch(() => false)) === true; if (!up) await sleep(500); }
    check('the app is up', up);
    await app.firstRunDone();
    const helper = asker(D.asks), first = await helper({ op: 'spell' });
    check('it runs in the language asked for', first.locale === want, first.locale);
    say('1. language and what is checked', [first.locale, first.set, first.enabled ? 'on' : 'off']);
    say('   the checker has a dictionary to fetch for it', String(first.known.includes(want)));
    await sleep(60000);
    say('2. events before typing [event, language, ms, whose]', (await helper({ op: 'spell' })).events);

    await app.js(`(() => { const s = document.createElement('style'); s.textContent = '.aiondx-welcome-backdrop,.aiondx-coach,.aiondx-whatsnew,.aiondx-toasts{display:none !important}'; document.head.append(s); location.hash = '#/guid'; })()`);
    const find = `[...document.querySelectorAll('[data-testid="guid-input"]')].map((e) => (e.matches('textarea') ? e : e.querySelector('textarea'))).find((e) => e && e.clientHeight)`;
    let box = null;
    for (let i = 0; i < 40 && !box; i++) { await sleep(500); box = await app.js(`(() => { const t = ${find}; if (!t) return null; t.focus(); return document.activeElement === t ? { spellcheck: t.spellcheck } : null; })()`); }
    check('the message box takes the text', !!box);
    for (const ch of text) await app.key(ch);   // real key presses: the checker starts with typing
    await sleep(30000);
    check('the text is in the box', (await app.js(`(${find} || {}).value`)) === text);
    const at = await app.js(`(() => { const t = ${find}, r = t.getBoundingClientRect(), c = getComputedStyle(t); return { x: Math.round(r.left + parseFloat(c.paddingLeft) + 20), y: Math.round(r.top + parseFloat(c.paddingTop) + (parseFloat(c.lineHeight) || 20) / 2) }; })()`);
    await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
    for (const type of ['mousePressed', 'mouseReleased']) { await app.send('Input.dispatchMouseEvent', { type, ...at, button: 'right', buttons: 2, clickCount: 1 }); await sleep(60); }
    let menu = null;
    for (let i = 0; i < 40 && !menu; i++) { await sleep(100); try { menu = JSON.parse(fs.readFileSync(menuFile, 'utf8').split('\n').filter(Boolean).pop()); } catch (e) { /* not yet */ } }
    check('the right-click opens the menu', !!menu);
    say('   events after typing', (await helper({ op: 'spell' })).events);
    say('3. the box has spellcheck ' + (box && box.spellcheck) + '; misspelled, suggestions', menu && [menu.misspelled, menu.suggestions]);
    say('4. dictionaries in the profile', files(profile).filter((f) => /\.bdic$|[\\/]Dictionaries[\\/]/i.test(f)).map((f) => path.relative(profile, f)));

    say('control', 'the checker is set to ' + JSON.stringify(await helper({ op: 'spellFrom', url: own, language: CONTROL })) + ', dictionaries from this test');
    for (let i = 0; i < 40 && !got.length; i++) await sleep(500);
    check('control: a dictionary request arrives at the test\'s own server', got.some((u) => /\.bdic/i.test(u)), got);
    say('   what arrived', got);
  } catch (e) { check('the run went through', false, e.stack || String(e)); }
  finally {
    if (app) try { await app.close(); } catch (e) { check('the link handler is the user\'s own again', false, e.message); }
    server.close();
    let net = ''; try { net = fs.readFileSync(netLog, 'utf8'); } catch (e) { /* none */ }
    // without the core's own requests in it the log says nothing about what is missing from it
    check('the net log was written', /http:\/\/127\.0\.0\.1/.test(net), net.length);
    check('control: the net log shows that request too', net.includes(own) && /\/dictionaries\/[^"\s]*\.bdic/i.test(net));
    const asked = [...new Set(net.match(/https?:\/\/(?!127\.0\.0\.1|localhost)[^"\\\s]+/g) || [])];
    say('5. dictionary addresses in the net log', asked.filter((u) => /gvt1|\.bdic/i.test(u)));
    say('   every other computer named in it', [...new Set(asked.map((u) => u.split('/')[2]))]);
    console.log((fail ? fail + ' FAILED' : 'all steps done') + '; throwaway folder ' + root);
    process.exitCode = fail ? 1 : (process.exitCode || 0);
  }
})();
