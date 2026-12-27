#!/usr/bin/env node
/**
 * test-live-profile-kept.js - does a profile survive a change of the Electron version, and the way back? One throwaway profile is made with the old
 * app, opened with the new one, and opened with the old one again. Looked at each time: the sign-in cookies of the Docs pane, of web pages and of
 * AionDX's own window, what the page keeps for itself, the keys for a model provider and for voice (the core keeps those), and the chats. Every
 * value is made up. What the new version adds must not be lost by coming back either; where Chromium can't do that, the test says so.
 *
 *   node tools\window-test-helper.js <stage> <new folder>                       a copy of a finished stage with the helper in it (starts nothing)
 *   node tools\test-live-profile-kept.js --old <copy> --new <copy>              three starts, one after the other
 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const at = (n) => process.argv.indexOf(n), arg = (n) => (at(n) >= 0 ? process.argv[at(n) + 1] : null);

const OLD = arg('--old'), NEW = arg('--new');
if (![OLD, NEW].every((s) => s && path.isAbsolute(s))) { console.log('give --old <absolute path> and --new <absolute path>'); process.exit(2); }
for (const k of Object.keys(process.env)) if (/^(CLAUDE|ANTHROPIC|CODEX|OPENAI|AION)/i.test(k)) delete process.env[k];
const { launch, sleep } = require('./live-app'), { asker } = require('./window-test-helper');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-profile-kept-'));
const dir = (n) => { const d = path.join(root, n); fs.mkdirSync(d, { recursive: true }); return d; };
const D = { home: dir('home'), roaming: dir('home/AppData/Roaming'), local: dir('home/AppData/Local'), codex: dir('home/.codex'), profile: dir('profile'), asks: dir('asks') };
let pass = 0, fail = 0;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + JSON.stringify(detail).slice(0, 700) + ']')); };

const WHERE = { 'persist:aiondx-claude': 'the Docs pane', 'persist:aiondx-browser': 'web pages', '': 'AionDX\'s own window' }, until = Math.round(Date.now() / 1000) + 90 * 86400;
const cookie = (where, name) => ({ where, cookie: { url: 'https://kept.invalid/', name, value: 'made-up-' + name + '-' + 'x'.repeat(60), secure: true, httpOnly: true, sameSite: 'lax', expirationDate: until } });
const mine = (all, name) => Object.fromEntries(Object.keys(WHERE).map((w) => [w, (all[w] || []).find((c) => c[0] === name) || null]));

/** One start on the profile. what(tools) does the work of this start. */
async function open(stage, port, what) {
  const app = await launch({ stage, port, profile: D.profile, keepProfile: true, deadlineMs: 150000, env: { USERPROFILE: D.home, HOME: D.home, APPDATA: D.roaming, LOCALAPPDATA: D.local, CODEX_HOME: D.codex, CLAUDE_CONFIG_DIR: path.join(D.home, '.claude'), AIONDX_WINDOW_TEST_DIR: D.asks } });
  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) { up = (await app.js('!!(window.__aionDx && window.__coreCsrfToken && window.__backendPort)').catch(() => false)) === true; if (!up) await sleep(500); }
    if (!up) throw new Error('the page or the core did not come up');
    const helper = asker(D.asks);
    const core = async (method, url, body) => app.js(`(async () => { const r = await fetch('http://127.0.0.1:' + window.__backendPort + ${JSON.stringify(url)}, { method: '${method}', credentials: 'include', headers: { 'Content-Type': 'application/json', 'x-csrf-token': window.__coreCsrfToken }, body: ${body === undefined ? 'undefined' : JSON.stringify(JSON.stringify(body))} });
      const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { status: r.status, data: j && j.data !== undefined ? j.data : j }; })()`);
    const seen = async () => ({ cookies: await helper({ op: 'get', where: Object.keys(WHERE) }), page: await app.js(`[localStorage.getItem('kept-old'), localStorage.getItem('kept-new')]`),
      providers: ((await core('GET', '/api/providers')).data || []).map((p) => [p.id, p.name, p.api_key]), voice: ((await core('GET', '/api/settings/client?keys=aiondx.voice.config')).data || {})['aiondx.voice.config'],
      chats: JSON.stringify((await core('GET', '/api/conversations?limit=50')).data || '').includes('KEPT CHAT') });
    const electron = (/Electron\/(\S+)/.exec(await app.js('navigator.userAgent')) || [])[1] || (/Electron\/(\S+)/.exec((await (await fetch('http://127.0.0.1:' + port + '/json/version')).json())['User-Agent']) || [])[1];
    return await what({ app, helper, core, seen, electron });
  } finally { await app.close(); }
}
const keep = async (t, name) => { await t.helper({ op: 'set', cookies: Object.keys(WHERE).map((w) => cookie(w, name)) }); await t.app.js(`localStorage.setItem(${JSON.stringify(name)}, 'made up'); 0`); await t.helper({ op: 'flush' }); };

(async () => {
  try {
    const first = await open(OLD, 9647, async (t) => {
      await t.app.firstRunDone();
      const p = await t.core('POST', '/api/providers', { name: 'Kept provider', platform: 'openai', base_url: 'http://127.0.0.1:9/v1', api_key: 'made-up-provider-key', models: ['made-up'], enabled: false });
      const v = await t.core('PUT', '/api/settings/client', { 'aiondx.voice.config': { provider: 'elevenlabs', apiKey: 'made-up-voice-key', voiceId: 'x', at: 1 } });
      const a = ((await t.core('GET', '/api/assistants')).data || [])[0];
      const c = await t.core('POST', '/api/conversations', { name: 'KEPT CHAT', assistant: { id: a.id, locale: 'en-US' }, extra: { workspace: '', custom_workspace: false } });
      check('(setup) the old app takes a provider, a voice key and a chat', [p, v, c].every((r) => r.status >= 200 && r.status < 300), [p, v.status, c.status]);
      await keep(t, 'kept-old');
      const s = await t.seen(); console.log('      made with Electron ' + t.electron); return Object.assign(s, { electron: t.electron });
    });
    const was = mine(first.cookies, 'kept-old');
    check('(setup) everything is there in the old app', Object.values(was).every(Boolean) && first.page[0] === 'made up' && first.providers.some((p) => p[1] === 'Kept provider' && p[2] === 'made-up-provider-key') && !!first.voice && first.chats, first);
    // only that the file is there; more about it: task 01a2acad
    const raw = path.join(D.profile, 'Partitions', 'aiondx-claude', 'Network', 'Cookies');
    check('(setup) the Docs pane\'s cookies are in a file of the profile', fs.existsSync(raw));

    const second = await open(NEW, 9648, async (t) => { const s = await t.seen(); await keep(t, 'kept-new'); const after = await t.seen(); console.log('      opened with Electron ' + t.electron); return Object.assign(s, { after, electron: t.electron }); });
    check('(setup) the two apps have different Electron versions', !!first.electron && !!second.electron && first.electron !== second.electron, [first.electron, second.electron]);
    for (const [w, name] of Object.entries(WHERE)) check('the new app still has the sign-in of ' + name, same(mine(second.cookies, 'kept-old')[w], was[w]), mine(second.cookies, 'kept-old')[w]);
    check('what the page kept is there', second.page[0] === 'made up', second.page);
    check('the provider with its key, and the voice key, are the same', same(second.providers, first.providers) && same(second.voice, first.voice), [second.providers, second.voice]);
    check('the chat is there', second.chats);

    const third = await open(OLD, 9649, async (t) => { const s = await t.seen(); console.log('      back with Electron ' + t.electron); return s; });
    check('back in the old app: it comes up, with the chat, the provider and the voice key', third.chats && same(third.providers, first.providers) && same(third.voice, first.voice), [third.providers, third.voice]);
    const back = (name, from) => Object.entries(WHERE).map(([w, n]) => n + ': ' + (same(mine(third.cookies, name)[w], mine(from, name)[w]) && mine(third.cookies, name)[w] ? 'kept' : 'LOST')).join('; ');
    console.log('NOTE  sign-ins made before the change, after coming back - ' + back('kept-old', first.cookies));
    console.log('NOTE  sign-ins made in the new version, after coming back - ' + back('kept-new', second.after.cookies));
    console.log('NOTE  what the page kept, after coming back - made before: ' + (third.page[0] ? 'kept' : 'LOST') + '; made in the new version: ' + (third.page[1] ? 'kept' : 'LOST'));
  } catch (e) { check('the run went through', false, e.stack); }
  console.log(pass + '/' + (pass + fail) + ' passed; throwaway folder ' + root);
  process.exitCode = fail ? 1 : (process.exitCode || 0);
})();
