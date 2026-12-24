'use strict';
// test-codex-accounts.js (patch 0025-chatgpt): the ChatGPT accounts module (patches\0009-identity\aiondx-codex-accounts.js) with Codex
// stood in: each sign-in way starts the right `codex login` in the account's own folder, the answers never carry a key, verify reads
// Codex's own status line, and save, status, bind (with the chat's session carried), homeFor and remove keep aiondx-codex-accounts.json.
//   node patches\0025-chatgpt\test-codex-accounts.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const M = require('../0009-identity/aiondx-codex-accounts.js');

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-codex-accts-'));
const home = path.join(T, 'profile'), data = path.join(T, 'data');
fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(data, { recursive: true });
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '   [' + String(detail).slice(0, 400) + ']')); };

const SECRET = 'sk-proj-THISISAFAKEKEY1234567890abcdef';
const jwt = (o) => 'x.' + Buffer.from(JSON.stringify(o)).toString('base64').replace(/=+$/, '') + '.sig';
const spawned = [];
let script = null;   // what the next stand-in codex prints, and its exit code
function fakeSpawn(exe, args, opt) {
  const c = new EventEmitter();
  c.stdout = new EventEmitter(); c.stderr = new EventEmitter();
  c.stdin = { got: '', write(s) { this.got += s; }, end() {} };
  c.kill = () => { c.emit('exit', null); };
  spawned.push({ exe, args, env: opt.env, child: c });
  const s = script || { out: '', code: null };
  setTimeout(() => { if (s.out) c.stdout.emit('data', s.out); if (s.code !== null && s.code !== undefined) c.emit('exit', s.code); }, 5);
  return c;
}
let statusLine = 'Logged in using ChatGPT';
const execs = [];
function fakeExecFile(exe, args, opt, cb) { execs.push({ exe, args, env: opt.env }); setTimeout(() => cb(null, statusLine + '\n', ''), 1); }

const svc = M.create({ home, dataDir: () => data, spawn: fakeSpawn, execFile: fakeExecFile, findCodex: () => 'C:\\fake\\codex.exe', env: { PATH: '', OPENAI_API_KEY: 'sk-should-not-pass-0000000000' } });
const answers = [];
const ask = async (req) => { const r = await svc.handle(req); answers.push(r); return r; };

(async () => {
  try {
    let r = await ask({ op: 'start', name: 'Bad Name' });
    check('a name that is not a short slug is refused', !r.ok && /short name/.test(r.error), JSON.stringify(r));

    script = { out: 'Starting local login server on http://localhost:1455.\nIf your browser did not open, navigate to this URL to authenticate:\n\nhttps://auth.openai.com/oauth/authorize?response_type=code&client_id=x\n', code: null };
    r = await ask({ op: 'start', name: 'second', how: 'browser' });
    const sp = spawned[spawned.length - 1];
    check('Sign in with Browser runs `codex login` in the account\'s own folder', r.ok && sp.args.join(' ') === 'login' && sp.env.CODEX_HOME === path.join(home, '.codex-second') && fs.existsSync(path.join(home, '.codex-second')), JSON.stringify({ args: sp.args, home: sp.env.CODEX_HOME }));
    check('the page gets the sign-in link to open again', r.url === 'https://auth.openai.com/oauth/authorize?response_type=code&client_id=x', r.url);
    check('no API key from the PC\'s environment reaches Codex\'s sign-in', !('OPENAI_API_KEY' in sp.env) && !('CODEX_API_KEY' in sp.env), Object.keys(sp.env).join(','));
    r = await ask({ op: 'start', name: 'third', how: 'browser' });
    check('a second sign-in while one is going is refused', !r.ok && /already going/.test(r.error), JSON.stringify(r));
    sp.child.stdout.emit('data', 'Successfully logged in\n'); sp.child.emit('exit', 0);
    r = await ask({ op: 'poll' });
    check('poll says done when Codex exits 0', r.state === 'done', JSON.stringify(r));

    script = { out: 'Follow these steps to sign in with ChatGPT using device code authorization:\n1. Open this link in your browser\n   https://auth.openai.com/codex/device\n2. Enter this one-time code\n   ABCD-EFGH2\n', code: null };
    r = await ask({ op: 'start', name: 'third', how: 'device' });
    const sd = spawned[spawned.length - 1];
    r = await ask({ op: 'poll' });
    check('a device code sign-in runs `codex login --device-auth` and poll gives the page the code and link', sd.args.join(' ') === 'login --device-auth' && r.code === 'ABCD-EFGH2' && r.url === 'https://auth.openai.com/codex/device', JSON.stringify(r));
    await ask({ op: 'cancel' }); sd.child.emit('exit', 1);

    r = await ask({ op: 'start', name: 'fourth', how: 'apikey', apiKey: 'nope' });
    check('an API key that is not one is refused before Codex starts', !r.ok && /does not look like/.test(r.error), JSON.stringify(r));
    script = { out: 'Successfully logged in using ' + SECRET + '\n', code: 0 };
    r = await ask({ op: 'start', name: 'fourth', how: 'apikey', apiKey: SECRET });
    const sk = spawned[spawned.length - 1];
    check('an API key goes to `codex login --with-api-key` on stdin', sk.args.join(' ') === 'login --with-api-key' && sk.child.stdin.got === SECRET + '\n', sk.args.join(' '));

    // verify: Codex's own line, and only the email and plan from auth.json
    const dir2 = path.join(home, '.codex-second');
    fs.writeFileSync(path.join(dir2, 'auth.json'), JSON.stringify({ OPENAI_API_KEY: null, tokens: { id_token: jwt({ email: 'someone@example.com', 'https://api.openai.com/auth': { chatgpt_plan_type: 'plus' } }), access_token: 'at-secret-1', refresh_token: 'rt-secret-1' } }));
    r = await ask({ op: 'verify', name: 'second' });
    check('verify reads Codex\'s status line and the email and plan', r.ok && r.method === 'ChatGPT' && r.email === 'someone@example.com' && r.plan === 'plus' && execs[execs.length - 1].args.join(' ') === 'login status' && execs[execs.length - 1].env.CODEX_HOME === dir2, JSON.stringify(r));
    statusLine = 'Not logged in';
    r = await ask({ op: 'verify', name: 'second' });
    check('a sign-in Codex does not accept is not added', !r.ok && /Not logged in/.test(r.error), JSON.stringify(r));
    statusLine = 'Logged in using ChatGPT';

    r = await ask({ op: 'save', name: 'second', label: 'Client B (work)' });
    const rec = JSON.parse(fs.readFileSync(path.join(data, 'aiondx-codex-accounts.json'), 'utf8'));
    check('save keeps the name exactly as typed, brackets and all, and the account\'s folder', r.ok && rec.accounts.second.label === 'Client B (work)' && rec.accounts.second.home === dir2 && rec.accounts.second.addedBy === 'aiondx', JSON.stringify(rec));

    r = await ask({ op: 'status' });
    const own = r.accounts.find((a) => a.id === 'default'), sec = r.accounts.find((a) => a.id === 'second');
    check('status lists this PC\'s own sign-in first (signed out here) and the added one (signed in, plus)', r.accounts[0].id === 'default' && own.state === 'signed-out' && sec && sec.state === 'ok' && sec.plan === 'plus' && sec.label === 'Client B (work)', JSON.stringify(r));

    // bind, with the chat's session carried between folders
    const ownHome = path.join(home, '.codex');
    const thread = '019b0000-0000-7000-8000-000000000042';
    const rel = path.join('sessions', '2026', '12', '14', 'rollout-2026-12-14T10-00-00-' + thread + '.jsonl');
    fs.mkdirSync(path.dirname(path.join(ownHome, rel)), { recursive: true });
    fs.writeFileSync(path.join(ownHome, rel), '{"type":"session_meta"}\n');
    check('carry copies the chat\'s session file into the other account\'s folder', svc.carry(thread, ownHome, dir2) === true && fs.existsSync(path.join(dir2, rel)), rel);
    check('and does not copy over a newer one', svc.carry(thread, ownHome, dir2) === false, '');
    r = await ask({ op: 'bind', conversation: 'conv-1', account: 'second' });
    let rec2 = JSON.parse(fs.readFileSync(path.join(data, 'aiondx-codex-accounts.json'), 'utf8'));
    check('bind puts the chat on the account', r.ok && rec2.chats['conv-1'] === 'second', JSON.stringify(rec2.chats));
    r = await ask({ op: 'status' });
    check('status also gives which chat runs on which account, for the agent button', r.chats && r.chats['conv-1'] === 'second', JSON.stringify(r.chats));
    const h = svc.homeFor('conv-1'), h0 = svc.homeFor('conv-9');
    check('homeFor gives the chat\'s folder and the account\'s name; a chat on no account gets the PC\'s own', h.home === dir2 && h.label === 'Client B (work)' && h0.id === 'default' && h0.home === ownHome, JSON.stringify([h, h0]));
    const own2 = path.join(home, 'elsewhere-codex');
    const svcH = M.create({ home, dataDir: () => data, spawn: fakeSpawn, execFile: fakeExecFile, findCodex: () => null, env: { PATH: '', CODEX_HOME: own2 } });
    check('with CODEX_HOME set, the PC\'s own sign-in is that folder, as Codex itself reads it; added accounts keep theirs', svcH.homeFor('conv-9').home === own2 && svcH.homeFor('conv-1').home === dir2, JSON.stringify([svcH.homeFor('conv-9'), svcH.homeFor('conv-1')]));
    r = await ask({ op: 'bind', conversation: 'conv-1', account: 'nobody' });
    check('bind to an account that does not exist is refused', !r.ok, JSON.stringify(r));
    r = await ask({ op: 'bind', conversation: 'conv-1', account: 'default' });
    rec2 = JSON.parse(fs.readFileSync(path.join(data, 'aiondx-codex-accounts.json'), 'utf8'));
    check('bind to default puts the chat back on the PC\'s own sign-in', r.ok && !rec2.chats['conv-1'], JSON.stringify(rec2.chats));

    await ask({ op: 'bind', conversation: 'conv-2', account: 'second' });
    r = await ask({ op: 'remove', name: 'second' });
    rec2 = JSON.parse(fs.readFileSync(path.join(data, 'aiondx-codex-accounts.json'), 'utf8'));
    check('remove signs the account out, takes it off the list and puts its chats back on the PC\'s own sign-in', r.ok && r.chats === 1 && !rec2.accounts.second && !rec2.chats['conv-2'] && !fs.existsSync(path.join(dir2, 'auth.json')) && fs.existsSync(path.join(dir2, rel)), JSON.stringify(r));
    r = await ask({ op: 'remove', name: 'second' });
    check('removing it again says there is no such account', !r.ok, JSON.stringify(r));

    // a start that waits for a cancelled one: Cancel ends it too, and of several waiting ones only the newest goes on
    {
      let begun = 0, held = null;
      const slow = M.create({ home, dataDir: () => data, findCodex: () => 'C:\\fake\\codex.exe', execFile: fakeExecFile, env: { PATH: '' }, spawn: (e, a, op) => { begun++; return fakeSpawn(e, a, op); }, endTree: (c) => { held = c; } });
      const S = (n) => slow.handle({ op: 'start', name: n, how: 'browser' });
      script = { out: "https://auth.openai.com/x\n", code: null };
      await S('slow1'); await slow.handle({ op: 'cancel' });
      const late = S('slow2'); await new Promise((r) => setTimeout(r, 20)); await slow.handle({ op: 'cancel' }); held.emit('exit', 1);
      const one = await late, none = begun;
      check('Cancel while a new start waits for the cancelled one: nothing is started', one.ok === false && one.canceled === true && none === 1, JSON.stringify([one, none]));
      await S('slow3'); await slow.handle({ op: 'cancel' });
      const older = S('slow4'); await new Promise((r) => setTimeout(r, 20)); const newer = S('slow5'); await new Promise((r) => setTimeout(r, 20)); held.emit('exit', 1);
      const both = [await older, await newer];
      check('of two starts that wait, the newer one goes on', both[0].canceled === true && both[1].ok === true && begun === 3, JSON.stringify([both, begun]));
      await slow.handle({ op: 'cancel' });
      const inst = slow.handle({ op: 'install' }); await new Promise((r) => setTimeout(r, 20)); await slow.handle({ op: 'cancel' }); held.emit('exit', 1);
      const notInst = await inst;
      check('an install that waits is stopped the same way', notInst.canceled === true && begun === 3, JSON.stringify([notInst, begun]));
    }

    // installing Codex: npm install -g @openai/codex, hidden, followed by poll
    script = { out: 'added 1 package in 9s\n', code: 0 };
    r = await ask({ op: 'install' });
    const si = spawned[spawned.length - 1];
    check('Install Codex runs npm install -g @openai/codex through the command shell, hidden', r.ok && /cmd\.exe$/i.test(si.exe) && si.args.slice(-1)[0] === 'npm install -g @openai/codex', JSON.stringify([si.exe, si.args]));
    await new Promise((res) => setTimeout(res, 30));
    r = await ask({ op: 'poll' });
    check('poll follows the install to its end', r.state === 'done' && /added 1 package/.test(r.text), JSON.stringify(r));
    // the launcher goes into AionDX's bin right after the install, when it is not there yet
    const lsrc = path.join(T, 'res', 'codex.exe'), ldst = path.join(T, 'bin', 'codex.exe');
    fs.mkdirSync(path.dirname(lsrc), { recursive: true }); fs.mkdirSync(path.dirname(ldst), { recursive: true }); fs.writeFileSync(lsrc, 'launcher');
    const svc2 = M.create({ home, dataDir: () => data, spawn: fakeSpawn, execFile: fakeExecFile, findCodex: () => null, env: { PATH: '' }, launcher: () => ({ src: lsrc, dst: ldst }) });
    script = { out: 'added 1 package\n', code: 0 };
    await svc2.handle({ op: 'install' });
    await new Promise((res) => setTimeout(res, 30));
    r = await svc2.handle({ op: 'poll' });
    check('after the install, AionDX\'s Codex launcher is put in its bin folder', r.state === 'done' && fs.existsSync(ldst) && /launcher is in place/.test(r.text), JSON.stringify(r));
    script = { out: "'npm' is not recognized as an internal or external command,\n", code: 1 };
    await ask({ op: 'install' });
    await new Promise((res) => setTimeout(res, 30));
    r = await ask({ op: 'poll' });
    check('with no npm, the install says Node.js is needed', r.state === 'failed' && /comes with Node\.js/.test(r.text), JSON.stringify(r));
    script = null;

    const all = JSON.stringify(answers);
    check('no answer to the page carries a key (API key, access or renewal token, id token)', !all.includes(SECRET) && !all.includes('at-secret-1') && !all.includes('rt-secret-1') && !/x\.eyJ/.test(all), all.slice(0, 300));
    check('everything was kept under the profile and the data folder', fs.readdirSync(home).every((n) => /^\.codex(-[a-z0-9-]+)?$/.test(n)), fs.readdirSync(home).join(','));
  } catch (e) {
    fail++; console.log('FAIL  threw: ' + (e && e.stack || e));
  } finally {
    try { fs.rmSync(T, { recursive: true, force: true }); } catch { /* left in %TEMP% */ }
  }
  console.log(`${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})();
