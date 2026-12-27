#!/usr/bin/env node
/**
 * window-test-helper.js - for live tests of what belongs to Electron itself: a copy of a finished stage gets a helper at the start of its main process.
 * The test asks it by a file (asker). It sets and reads cookies in the app's own sessions, answers file dialogs in place of Windows, and writes down
 * what would have gone to the clipboard and to the browser. claude.ai is answered here too, so the Docs pane never goes online.
 *
 *   node tools\window-test-helper.js <stage> <new folder>      makes the copy; starts nothing
 */
'use strict';
const fs = require('fs'), path = require('path');

const HELPER = `/* window-test-helper.js: only in a stage for a test */
(() => { const e = require('electron'), fs = require('fs'), dir = process.env.AIONDX_WINDOW_TEST_DIR; if (!dir) throw new Error('a stage only for the tests with window-test-helper.js');
  const CLAUDE = 'persist:aiondx-claude', ses = (n) => (n ? e.session.fromPartition(n) : e.session.defaultSession), notes = []; let answers = [];
  const note = (...a) => { notes.push(a); };
  for (const n of ['showOpenDialog', 'showSaveDialog']) e.dialog[n] = async (...a) => { note(n, a[a.length - 1]); const p = answers.shift(); return n === 'showOpenDialog' ? { canceled: !p, filePaths: p ? [p] : [] } : { canceled: !p, filePath: p || '' }; };
  e.clipboard.writeText = async (x) => { note('writeText', x); };
  e.shell.openExternal = async (x) => { note('openExternal', x); };
  const build = e.Menu.buildFromTemplate;
  e.Menu.buildFromTemplate = (items) => { const m = build.call(e.Menu, items), i = items.find((x) => x.label === 'Copy link'); if (i) m.popup = () => { note('menu', items.map((x) => x.label || x.type)); i.click(); }; return m; };
  const spell = [], t0 = Date.now(), had = new WeakSet();
  const listen = (s) => { if (had.has(s)) return; had.add(s); for (const n of ['initialized', 'download-begin', 'download-success', 'download-failure']) s.on('spellcheck-dictionary-' + n, (_e, l) => spell.push([n, l, Date.now() - t0, s === e.session.defaultSession ? 'window' : 'other'])); };
  e.app.on('session-created', listen);
  if (process.env.AIONDX_WINDOW_TEST_LOCALE) e.app.getLocale = () => process.env.AIONDX_WINDOW_TEST_LOCALE;
  const page = '<!doctype html><title>stand-in doc</title><body style="margin:0;background:rgb(250,150,10)"><script>document.title = "stand-in doc, script ran"</script>';
  const view = () => e.webContents.getAllWebContents().find((w) => w.session === ses(CLAUDE));
  const run = async (r) => {
    if (r.op === 'set') { for (const c of r.cookies) await ses(c.where).cookies.set(c.cookie); for (const n of new Set(r.cookies.map((c) => c.where))) await ses(n).cookies.flushStore(); }
    if (r.op === 'flush') { e.session.defaultSession.flushStorageData(); await new Promise((x) => setTimeout(x, 1500)); }
    if (r.op === 'get') { const out = {}; for (const n of r.where) out[n] = (await ses(n).cookies.get({})).map((c) => [c.name, c.value, c.domain, !!c.secure, !!c.httpOnly, Math.round(c.expirationDate || 0)]); return out; }
    if (r.op === 'answers') answers = r.files;
    if (r.op === 'notes') return notes.splice(0);
    if (r.op === 'spell') { const s = e.session.defaultSession; return { locale: e.app.getLocale(), set: s.getSpellCheckerLanguages(), known: s.availableSpellCheckerLanguages, enabled: s.isSpellCheckerEnabled(), events: spell }; }
    if (r.op === 'spellFrom') { const s = e.session.defaultSession; s.setSpellCheckerDictionaryDownloadURL(r.url); s.setSpellCheckerLanguages([r.language]); return s.getSpellCheckerLanguages(); }
    if (r.op === 'docs') { const w = view(); if (!w) return null; const p = await w.capturePage(), s = p.getSize(), b = p.toBitmap(), at = (Math.floor(s.height / 2) * s.width + Math.floor(s.width / 2)) * 4;
      return { url: w.getURL(), title: w.getTitle(), agent: await w.executeJavaScript('navigator.userAgent'), size: s, colour: b.length ? [b[at + 2], b[at + 1], b[at]] : null }; }
    if (r.op === 'docsRun') { const w = view(); return w ? await w.executeJavaScript(r.code, true) : null; }
    return true; };
  e.app.whenReady().then(() => { listen(e.session.defaultSession);
    e.session.defaultSession.webRequest.onErrorOccurred((d) => { if (/pictures\\.example/.test(d.url)) note('refused', d.url.replace(/^.*\\//, ''), d.error); });
    e.session.defaultSession.webRequest.onSendHeaders((d) => { if (/pictures\\.example/.test(d.url)) note('sent', d.url.replace(/^.*\\//, '')); });
    ses(CLAUDE).protocol.handle('https', (q) => { note('claude', q.url); return new Response(page, { headers: { 'content-type': 'text/html' } }); });
    setInterval(() => { let r; try { r = JSON.parse(fs.readFileSync(dir + '/ask.json', 'utf8')); } catch { return; } fs.unlinkSync(dir + '/ask.json');
      run(r).then((v) => ({ v }), (x) => ({ error: String(x) })).then((o) => { fs.writeFileSync(dir + '/answer.part', JSON.stringify(o)); fs.renameSync(dir + '/answer.part', dir + '/answer.json'); }); }, 200); });
})();
`;

/** The test's side: asks the helper in the app that was started with AIONDX_WINDOW_TEST_DIR = dir. */
function asker(dir) {
  return async (r) => {
    const f = path.join(dir, 'answer.json');
    fs.rmSync(f, { force: true });
    fs.writeFileSync(path.join(dir, 'ask.part'), JSON.stringify(r)); fs.renameSync(path.join(dir, 'ask.part'), path.join(dir, 'ask.json'));
    for (let i = 0; i < 200; i++) {
      await new Promise((x) => setTimeout(x, 100));
      if (!fs.existsSync(f)) continue;
      const o = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (o.error) throw new Error('the helper: ' + o.error);
      return o.v;
    }
    throw new Error('the helper did not answer to ' + r.op);
  };
}

function prepare(from, to) {
  fs.cpSync(from, to, { recursive: true });
  // the changed file goes to the end of the copy's package, and the table of contents points there (as in test-live-window-guard.js)
  const asar = path.join(to, 'resources', 'app.asar'), whole = fs.readFileSync(asar), head = JSON.parse(whole.subarray(16, 16 + whole.readUInt32LE(12)).toString()), data = whole.subarray(8 + whole.readUInt32LE(4));
  const e = head.files.out.files.main.files['index.js'], was = data.subarray(Number(e.offset), Number(e.offset) + e.size).toString(), now = Buffer.from(was.replace(/^("use strict";\r?\n)?/, (m) => m + HELPER));
  delete e.integrity; e.offset = String(data.length); e.size = now.length;
  const json = Buffer.from(JSON.stringify(head)), pad = Buffer.alloc((4 - (json.length % 4)) % 4), size = json.length + pad.length, nums = Buffer.alloc(16);
  [4, size + 8, size + 4, json.length].forEach((v, i) => nums.writeUInt32LE(v, i * 4));
  fs.writeFileSync(asar, Buffer.concat([nums, json, pad, data, now]));
}

if (require.main === module) {
  const [from, to] = process.argv.slice(2).map((p) => path.resolve(p));
  if (!from || !to || fs.existsSync(to)) { console.error('give a finished stage and a folder that does not exist yet'); process.exit(2); }
  prepare(from, to); console.log('ready: ' + to);
}
module.exports = { HELPER, asker };
