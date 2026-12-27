#!/usr/bin/env node
/**
 * test-live-old-database.js - does a built AionDX still come up over a database of an early AionUi, and bring it to today's tables with nothing
 * lost? The app opens that file with its better-sqlite3 module before anything else and ends if it can't, so this is the check for a change of the
 * Electron version or of that module. On a hidden desktop, with throwaway folders.
 *
 *   node tools\test-live-old-database.js --stage <absolute path> [--keep <folder for the log>]
 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const arg = (n) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : null; };
const stage = arg('--stage'), keep = arg('--keep');
if (!stage || !path.isAbsolute(stage)) { console.log('give --stage <absolute path>'); process.exit(2); }
for (const k of Object.keys(process.env)) if (/^(CLAUDE|ANTHROPIC|CODEX|OPENAI|AION)/i.test(k)) delete process.env[k];
const { launch, sleep } = require('./live-app');
const old = require('./old-aionui-database');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-old-database-'));
const dir = (n) => { const d = path.join(root, n); fs.mkdirSync(d, { recursive: true }); return d; };
const D = { home: dir('home'), roaming: dir('home/AppData/Roaming'), local: dir('home/AppData/Local'), codex: dir('home/.codex'), profile: dir('profile'), cache: dir('cache'), work: dir('work'), logs: dir('logs') };
const file = path.join(dir('profile/aionui'), 'aiondx.db');
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail === undefined ? '' : '   [' + JSON.stringify(detail).slice(0, 600) + ']')); };

(async () => {
  old.write(file);
  const was = old.read(file);
  check('(setup) the old file is there, version 7', was.version === 7 && was.messages.length === 4, was.version);
  let app = null;
  const chrome = path.join(root, 'chrome.log');
  try {
    app = await launch({ stage, port: 9646, profile: D.profile, keepProfile: true, deadlineMs: 200000, args: ['--enable-logging=file', '--log-file=' + chrome],
      env: { USERPROFILE: D.home, HOME: D.home, APPDATA: D.roaming, LOCALAPPDATA: D.local, CODEX_HOME: D.codex, CLAUDE_CONFIG_DIR: path.join(D.home, '.claude'), AIONDX_CACHE_DIR: D.cache, AIONDX_WORK_DIR: D.work, AIONDX_LOG_DIR: D.logs } });
    let up = false;
    for (let i = 0; i < 120 && !up; i++) { up = (await app.js('!!(window.__aionDx && window.__coreCsrfToken && window.__backendPort)')) === true; if (!up) await sleep(500); }
    check('AionDX comes up over it', up);
  } catch (e) { check('AionDX comes up over it', false, e.message); }
  finally { if (app) { try { await app.close(); } catch (e) { check('the link handler is the user\'s own again', false, e.message); } } }
  let now = null; try { now = old.read(file); } catch (e) { now = { error: e.message }; }
  check('its tables are today\'s, and the file is sound', now.version === 26 && now.sound === 'ok', [now.version, now.sound, now.error]);
  check('every chat is still in it', JSON.stringify((now.chats || []).map((c) => c.slice(0, 2))) === JSON.stringify(old.CHATS.map((c) => c.slice(0, 2))), now.chats);
  check('every message too, letter for letter', JSON.stringify(now.messages) === JSON.stringify(old.MESSAGES), (now.messages || []).length);
  let log = ''; try { log = fs.readFileSync(chrome, 'utf8'); } catch (e) { /* none */ }
  for (const l of log.split(/\r?\n/).filter((x) => /NODE_MODULE_VERSION|better.sqlite|legacyDbMigrations|Migration.*failed/i.test(x)).slice(0, 12)) console.log('  log: ' + l.slice(0, 300));
  if (keep) { fs.mkdirSync(keep, { recursive: true }); fs.writeFileSync(path.join(keep, 'chrome.log'), log); }
  console.log(pass + '/' + (pass + fail) + ' passed; throwaway folder ' + root);
  process.exitCode = fail ? 1 : (process.exitCode || 0);
})();
