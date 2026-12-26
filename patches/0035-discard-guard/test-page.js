'use strict';
// node patches/0035-discard-guard/test-page.js <folder with the app's out/, unpacked> [--shots <folder>]
// The page's own discard step with its own dialogs, in headless Edge against a small stand-in for the core. What it would send to AionCore is
// only written down. Every case runs with the patch and without it, so that the check shows what the patch does.
// The folder may already have the patch in it: then "without" is that page with the patch cut out again.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { patchPage, TEXT } = require('./apply.js');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const QUIET = ['--disable-extensions', '--disable-sync', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update',
  '--disable-features=msImplicitSignin', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'];   // as in tools/dx-harness/click-test.js
const root = path.resolve(process.argv[2], 'out', 'renderer'), shots = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2' };

const read = fs.readFileSync(path.join(root, 'assets', 'index-S6lvnzMQ.js'), 'utf8');
const plain = read.replace(/\/\*AIONDX-0035\*\/if\(.*?\);return\}/, '');
const bundles = [plain, patchPage(plain)].map((source) => {
  // the page's own parts, handed to the test just before the app is drawn
  const at = source.indexOf('const FTa=Jw.createRoot(');
  if (at < 0) throw Error('the page starts differently');
  return source.slice(0, at) + 'window.__scm={step:USa,port:Lva,dom:Jw,h};' + source.slice(at);
});
if (bundles[0].includes('AIONDX-0035') || !bundles[1].includes('AIONDX-0035')) throw Error('the two pages are not one without and one with the patch');

function startServer(source) {
  const answer = (route) => {
    if (route === '/api/auth/status' || route === '/auth/status') return { success: true, mode: 'password', authenticated: true, is_authenticated: true, user: { id: 'u1', username: 'tester' } };
    if (/^\/api\/settings|\/(ensure|active-lease)$/.test(route)) return { success: true, data: {} };
    if (route === '/api/conversations') return { success: true, data: { items: [], total: 0, has_more: false } };
    return { success: true, data: [] };
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (code, body, type) => { res.writeHead(code, { 'Content-Type': type ?? 'application/json', 'Cache-Control': 'no-store' }); res.end(body); };
    if (/^\/(api|auth)\//.test(url.pathname)) return send(200, JSON.stringify(answer(url.pathname)));
    const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname);
    if (url.pathname === '/sw.js' || !file.startsWith(root + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(404, '');
    let data = fs.readFileSync(file);
    if (file.endsWith('index-S6lvnzMQ.js')) data = source;
    if (file.endsWith('index.html')) {
      data = data.toString('utf8').replace(/<meta[^>]*Content-Security-Policy[^>]*>/i, '').replace(/<script src="\.\/aiondx-[^>]*><\/script>/g, '')
        .replace('<head>', "<head><script>localStorage.setItem('onboarding.openingGuideSeen_v1', 'true')</script>");
    }
    send(200, data, TYPES[path.extname(file)] ?? 'application/octet-stream');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function startEdge() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-0035-page-'));
  const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', ...QUIET,
    '--user-data-dir=' + profile, '--remote-debugging-port=0', '--window-size=1200,800', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 300 && !fs.existsSync(portFile); i++) await sleep(100);
  await sleep(100);
  const [port, route] = fs.readFileSync(portFile, 'utf8').split('\n').map((line) => line.trim());
  const ws = new WebSocket('ws://127.0.0.1:' + port + route);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(Error('Edge does not answer')); });
  let id = 0;
  const waiting = new Map();
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data), call = waiting.get(m.id);
    waiting.delete(m.id);
    if (call) m.error ? call.reject(Error(m.error.message)) : call.resolve(m.result);
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    waiting.set(++id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
  return {
    async open(url) {
      const { targetId } = await send('Target.createTarget', { url, newWindow: true });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      return {
        async js(expression) {
          const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
          if (r.exceptionDetails) throw Error((r.exceptionDetails.exception || {}).description || r.exceptionDetails.text);
          return r.result.value;
        },
        shot: async (name) => fs.writeFileSync(path.join(shots, name), Buffer.from((await send('Page.captureScreenshot', { format: 'png' }, sessionId)).data, 'base64')),
      };
    },
    async close() {
      await send('Browser.close').catch(() => {});
      await Promise.race([new Promise((resolve) => proc.once('exit', resolve)), sleep(5000)]);
      try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { console.log('left behind: ' + profile); }
    },
  };
}

// Waits for something to be seen; the last look is returned either way.
async function until(look, good, ms = 30000) {
  const end = Date.now() + ms;
  let seen;
  do { seen = await look().catch(() => null); if (seen && good(seen)) return seen; await sleep(100); } while (Date.now() < end);
  return seen;
}

const f = (name, more) => Object.assign({ file: { pe_id: 'pe1', relative_path: name }, repo_relative_path: name, state: 'modified', staged: false }, more);
// [what is chosen, the files, the action, whether the patch refuses it]
const CASES = [
  ['a name with brackets', [f('[id].tsx')], 'discard', true],
  ['a folder with brackets', [f('app/[slug]/page.tsx')], 'discard', true],
  ['only an opening bracket', [f('a[b.txt')], 'discard', true],
  ['a deleted file with brackets', [f('[id].tsx', { state: 'deleted' })], 'discard', true],
  ['a renamed file whose old name has brackets', [f('id.tsx', { state: 'renamed', rename_from: '[id].tsx' })], 'discard', true],
  ['a new file that is staged', [f('[new].tsx', { state: 'created', staged: true })], 'discard', true],
  ['one of three files', [f('a.tsx'), f('[id].tsx'), f('b.tsx')], 'discard', true],
  ['a name that starts with #', [f('#h')], 'discard', true],
  ['a folder that starts with #', [f('#dir/a')], 'discard', true],
  ['a renamed file whose old name starts with #', [f('a', { state: 'renamed', rename_from: '#a' })], 'discard', true],
  ['a file that is only called !', [f('!')], 'discard', true],
  ['a deleted file with a star, from another system', [f('a*.txt', { state: 'deleted' })], 'discard', true],
  ['a deleted file with a question mark', [f('src/a?.txt', { state: 'deleted' })], 'discard', true],
  ['a deleted file with a backslash', [f('a\\b.txt', { state: 'deleted' })], 'discard', true],
  ['a deleted file with a line break', [f('a\nb.txt', { state: 'deleted' })], 'discard', true],
  ['a deleted file with a space at the end', [f('a ', { state: 'deleted' })], 'discard', true],
  ['a new file git does not know', [f('[new].tsx', { state: 'created' })], 'discard', false],
  ['a new file git does not know, with # at the start', [f('#new', { state: 'created' })], 'discard', false],
  ['# elsewhere in the path', [f('sub/#k.txt'), f('c#.md')], 'discard', false],
  ['files without brackets', [f('a (1).tsx'), f('!b.tsx'), f('!dir/!c'), f('c].tsx'), f(' d {e} ~$%&=+@,;^`.tsx'), f('\u00e4\u65e5.tsx')], 'discard', false],
  ['a renamed file without brackets', [f('b.tsx', { state: 'renamed', rename_from: 'a.tsx' })], 'discard', false],
  ['staging a name with brackets', [f('[id].tsx')], 'stage', false],
  ['unstaging a name with brackets', [f('[id].tsx', { staged: true })], 'unstage', false],
];

const LOOK = `({ sent: window.sent, dialogs: [...document.querySelectorAll('.arco-modal')].filter((m) => m.getBoundingClientRect().height > 0).map((m) => ({
  text: m.innerText, buttons: [...m.querySelectorAll('.arco-modal-footer button')].map((b) => b.innerText.trim()) })) })`;

(async () => {
  let failed = 0, ran = 0;
  const check = (name, ok, seen) => { ran++; if (!ok) failed++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  ' + JSON.stringify(seen))); };
  const servers = [await startServer(bundles[0]), await startServer(bundles[1])], edge = await startEdge();
  try {
    for (const [patched, server] of servers.entries()) {
      const w = patched ? 'with the patch, ' : 'without it, ';
      const page = await edge.open('http://127.0.0.1:' + server.address().port + '/');
      const up = await until(() => page.js(`({ ready: !!window.__scm })`), (s) => s.ready, 60000);
      if (!up || !up.ready) throw Error(w + 'the page did not start');
      await page.js(`(() => { const S = window.__scm, box = document.body.appendChild(document.createElement('div')); window.sent = [];
        S.port({ act: async (action, body) => { window.sent.push([action, body.files.map((x) => x.relative_path)]); return { failed: [] }; } });
        const Step = () => { window.step = S.step(); return null; };
        S.dom.createRoot(box).render(S.h.createElement(S.h.Suspense, { fallback: null }, S.h.createElement(Step))); return 0; })()`);
      const there = await until(() => page.js(`({ step: !!window.step })`), (s) => s.step);
      if (!there || !there.step) throw Error(w + 'the discard step was not drawn');
      const look = () => page.js(LOOK);
      const press = (n) => page.js(`(() => { const b = [...document.querySelectorAll('.arco-modal-footer button')]; b[${n < 0 ? 'b.length - 1' : n}].click(); return 0; })()`);
      const closed = () => until(look, (s) => s.dialogs.length === 0);
      for (const [name, files, action, refused] of CASES) {
        await page.js(`window.sent = []; window.step.run(${JSON.stringify(action)}, 'r1', ${JSON.stringify(files)}); 0`);
        const names = files.map((x) => x.file.relative_path);
        if (action !== 'discard') {
          const s = await until(look, (x) => x.sent.length > 0);
          check(w + name + ': done at once', s && s.dialogs.length === 0 && JSON.stringify(s.sent) === JSON.stringify([[action, names]]), s);
          continue;
        }
        let s = await until(look, (x) => x.dialogs.length > 0);
        if (patched && refused) {
          const d = (s && s.dialogs[0]) || { text: '', buttons: [] };
          check(w + name + ': refused in one dialog with one button', s && s.dialogs.length === 1 && d.text.includes(TEXT) && d.buttons.length === 1, s);
          if (shots && name === CASES[0][0]) { await sleep(500); await page.shot('discard-guard.png'); }
          await press(-1);
          await closed();
          await sleep(300);
          s = await look();
          check(w + name + ': nothing was sent, also after the button', s.sent.length === 0 && s.dialogs.length === 0, s);
        } else {
          check(w + name + ': asked first', s && s.dialogs.length === 1 && !s.dialogs[0].text.includes(TEXT) && s.dialogs[0].buttons.length === 2 && s.sent.length === 0, s);
          await press(-1);
          s = await until(look, (x) => x.sent.length > 0);
          check(w + name + ': then sent, every name as it is', s && JSON.stringify(s.sent) === JSON.stringify([['discard', names]]), s);
          await closed();
        }
      }
      // "try again" repeats the last action that was sent: after a refusal that is not the refused one
      await page.js(`window.sent = []; window.step.run('stage', 'r1', ${JSON.stringify([f('kept.txt')])}); 0`);
      await until(look, (x) => x.sent.length > 0);
      await page.js(`window.step.run('discard', 'r1', ${JSON.stringify([f('[id].tsx')])}); 0`);
      await until(look, (x) => x.dialogs.length > 0);
      if (patched) {
        await press(-1);
        await closed();
        await page.js(`window.sent = []; window.step.retry(); 0`);
        const s = await until(look, (x) => x.sent.length > 0);
        check(w + '"try again" after a refusal does not discard', s && JSON.stringify(s.sent) === JSON.stringify([['stage', ['kept.txt']]]), s);
      }
    }
  } catch (e) { check('the run went to its end', false, e.message); } finally { await edge.close(); servers.forEach((s) => { s.closeAllConnections(); s.close(); }); }
  console.log(ran - failed + ' of ' + ran + ' passed');
  process.exit(failed ? 1 : 0);
})();
