/**
 * fed-live/instance.js - one throwaway AionDX instance for tools\test-live-federation.js, started through tools\live-app.js.
 *
 * Each instance has its own --user-data-dir, its own made-up APPDATA / LOCALAPPDATA / cache / work / log folders (so its
 * federation key, its aiondx-fed.db and its federation.log land there and nowhere else), loopback-only listeners
 * (AIONDX_FED_BIND, AIONDX_MOBILE_BIND) and its own federation port (AIONDX_FED_PORT, honoured only with AIONDX_E2E_TEST,
 * which live-app sets). The admin API is called from inside the page, as the renderer does: the session cookie and CSRF.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, sleep } = require('../live-app');

const ROOT = path.join(os.tmpdir(), 'aiondx-fed-live');

/** The folders one instance uses. Everything is under %TEMP%\aiondx-fed-live\<name>. */
function folders(name) {
  const base = path.join(ROOT, name);
  return {
    base,
    profile: path.join(base, 'profile'),
    roaming: path.join(base, 'Roaming'),
    local: path.join(base, 'Local'),
    cache: path.join(base, 'cache'),
    work: path.join(base, 'work'),
    logs: path.join(base, 'logs'),
    tokens: path.join(base, 'tokens'),
    home: path.join(base, 'home'),
  };
}

/** Wipes one instance's folders (only ever under ROOT). */
function wipe(name) {
  const f = folders(name);
  if (!f.base.startsWith(ROOT + path.sep)) throw new Error('refusing to delete ' + f.base);
  // the app's own processes let go of their files a moment after it ends, and rmSync's maxRetries does not wait for that (Node 24); on a full PC the graphics helper took over 5 s
  for (let n = 0; ; n++) {
    try { fs.rmSync(f.base, { recursive: true, force: true }); return; }
    catch (e) { if (n >= 300) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); }
  }
}

/** The core's federation folder, <data folder>\aiondx-fed, somewhere under the instance's own folder; null when there is none. */
function fedDir(base) {
  const walk = (dir, depth) => {
    if (depth > 6 || !fs.existsSync(dir)) return null;
    const own = path.join(dir, 'aiondx-fed');
    if (fs.existsSync(own)) return own;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || /^(Cache|Code Cache|GPUCache|node_modules|runtime|builtin-skills)$/.test(e.name)) continue;
      const f = walk(path.join(dir, e.name), depth + 1);
      if (f) return f;
    }
    return null;
  };
  return walk(base, 0);
}
/** In E2E mode the core keeps federation.log in that folder. */
function fedLogFile(base) { const d = fedDir(base), f = d && path.join(d, 'federation.log'); return f && fs.existsSync(f) ? f : null; }

/** The variables that lead a program to the user's folder and to its sign-in, all of them pointing below `home`. */
function throwawayHome(home) {
  const claude = path.join(home, '.claude'), codex = path.join(home, '.codex'), drive = path.parse(home).root.slice(0, 2);
  for (const d of [claude, codex]) fs.mkdirSync(d, { recursive: true });
  return { USERPROFILE: home, HOME: home, HOMEDRIVE: drive, HOMEPATH: home.slice(2), CLAUDE_CONFIG_DIR: claude, CODEX_HOME: codex };
}

async function start(name, o) {
  const f = folders(name);
  if (!o.keep) wipe(name);
  for (const d of [f.roaming, f.local, f.cache, f.work, f.logs, f.tokens]) fs.mkdirSync(d, { recursive: true });
  const env = {
    APPDATA: f.roaming, LOCALAPPDATA: f.local,
    AIONDX_CACHE_DIR: f.cache, AIONDX_WORK_DIR: f.work, AIONDX_LOG_DIR: f.logs,
    AIONUI_E2E_TEST: '1', AIONDX_NO_ACTIVATE: '1',
    AIONDX_MOBILE_BIND: '127.0.0.1',
    QA_FED_TOKENS: f.tokens,
  };
  // o.lan (tools\fed-live\lan-run.js only, with the user's go): the core's own rules, loopback plus the addresses chosen in its settings, on 47840.
  if (!o.lan) Object.assign(env, { AIONDX_FED_PORT: String(o.fedPort), AIONDX_FED_BIND: '127.0.0.1' });
  const t0 = Date.now(), times = {};      // ms from the start until the page opened and until the core session was ready
  // o.home: a user folder and both sign-in folders of its own. Every run with stand-ins for Claude Code or Codex needs it: they stop outside it.
  if (o.home) Object.assign(env, throwawayHome(f.home));
  const app = await launch({ stage: o.stage, port: o.cdpPort, profile: f.profile, keepProfile: !!o.keep, env, deadlineMs: o.deadlineMs || 900000, args: o.args });
  times.page = Date.now() - t0;
  let ready = false;
  for (let i = 0; i < 180 && !ready; i++) { ready = await app.js('!!(window.__coreCsrfToken && window.__backendPort)'); if (!ready) await sleep(500); }
  if (!ready) { await app.close(); throw new Error(name + ': the Core session never became ready'); }
  times.ready = Date.now() - t0;
  if (app.firstRunDone) await app.firstRunDone();
  for (let i = 0; i < 60 && !(await app.js('!!(window.__coreCsrfToken && window.__backendPort)')); i++) await sleep(500);
  const base = 'http://127.0.0.1:' + await app.js('window.__backendPort');

  /** The renderer's own call: cookie + CSRF. Retried while the page reloads. */
  async function S(method, p, body) {
    for (let i = 0; i < 6; i++) {
      const v = await app.js('(async () => { const r = await fetch(' + JSON.stringify(base + p) + ', { method: ' + JSON.stringify(method) +
        ", credentials: 'include', headers: { 'Content-Type': 'application/json', 'x-csrf-token': window.__coreCsrfToken }, body: " +
        (body === undefined ? 'undefined' : JSON.stringify(JSON.stringify(body))) + ' }); return { status: r.status, text: await r.text() }; })()');
      if (v && !v.__error) {
        let j = null; try { j = JSON.parse(v.text); } catch (e) { /* not JSON */ }
        return { status: v.status, text: v.text, json: j, data: j && j.data !== undefined ? j.data : j };
      }
      await sleep(1000);
    }
    return { status: 0, text: 'fetch failed', json: null, data: null };
  }
  /** A plain HTTP call from this process, e.g. with an agent's runtime token. */
  async function call(method, p, body, headers) {
    const r = await fetch(base + p, { method, headers: Object.assign({ 'content-type': 'application/json' }, headers), body: body === undefined ? undefined : JSON.stringify(body) });
    const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) { /* not JSON */ }
    return { status: r.status, text: t, json: j, data: j && j.data !== undefined ? j.data : j };
  }
  return { name, app, times, S, call, base, folders: f, fedPort: o.fedPort, close: () => app.close() };
}

/** A line of federation.log without the ids that belong there: peer=, and the message id (a ULID) and address of an envelope's line. An address is
 *  36 characters at most, a key at least 43, so a key in its place still shows. */
function withoutIds(line) {
  return line.replace(/ peer=\S+/g, ' peer=-')
    .replace(/( action=envelope_(?:in|out) outcome=[A-Za-z_.]{1,24}?)_id[0-9A-HJKMNP-TV-Z]{26}_to(team|service|conv)\/[A-Za-z0-9_-]{1,36}?_bytes(\d+)(?=[ _]|$)/, '$1 id=- to=$2/- bytes=$3');
}

module.exports = { throwawayHome, start, folders, wipe, withoutIds, fedDir, fedLogFile, ROOT, sleep };
