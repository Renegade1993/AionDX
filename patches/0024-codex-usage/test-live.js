'use strict';
// node test-live.js <isolated staged app> <screenshots directory>
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { launch, sleep } = require('../../tools/live-app');

const stage = path.resolve(process.argv[2]), shots = path.resolve(process.argv[3]);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-codex-live-'));
const profile = path.join(work, 'profile'), home = path.join(work, 'codex');
const env = { APPDATA: path.join(work, 'roaming'), LOCALAPPDATA: path.join(work, 'local'), CODEX_HOME: home,
  AIONUI_E2E_TEST: '1', AIONDX_NO_ACTIVATE: '1' };

function installedPids() {
  return execFileSync('powershell.exe', ['-NoProfile', '-Command',
    "Get-CimInstance Win32_Process -Filter \"Name='AionDX.exe' OR Name='aioncore.exe'\" | Where-Object { $_.ExecutablePath -like '*\\Programs\\AionDX\\*' } | Sort-Object ProcessId | Select-Object -ExpandProperty ProcessId"],
    { encoding: 'utf8', windowsHide: true }).trim();
}
function protocolKey() {
  return execFileSync('reg.exe', ['query', 'HKCU\\Software\\Classes\\aionui\\shell\\open\\command', '/ve'],
    { encoding: 'utf8', windowsHide: true }).trim();
}
async function waitFor(read, label) {
  for (let i = 0; i < 70; i++) {
    const value = await read();
    if (value && !value.__error) return value;
    await sleep(500);
  }
  throw new Error('Timed out waiting for ' + label);
}
function seedRollout() {
  const now = Date.now() - 1000, id = now.toString(16).padStart(12, '0');
  const thread = id.slice(0, 8) + '-' + id.slice(8) + '-7000-8000-000000000001';
  const event = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixture.jsonl'), 'utf8').split('\n')[0]);
  event.timestamp = new Date(now).toISOString();
  event.payload.rate_limits.primary.resets_at = Math.floor(now / 1000) + 4 * 3600;
  event.payload.rate_limits.secondary.resets_at = Math.floor(now / 1000) + 6 * 86400;
  const date = event.timestamp.slice(0, 10), dir = path.join(home, 'sessions', ...date.split('-'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'rollout-' + date + 'T00-00-00-' + thread + '.jsonl'), JSON.stringify(event) + '\n');
  return thread;
}
async function browserApi(method, url, body) {
  const csrf = window.__coreCsrfToken || ((document.cookie.match(/(?:^|;\s*)aiondx-csrf-token=([^;]+)/) ||
    document.cookie.match(/(?:^|;\s*)aionui-csrf-token=([^;]+)/) || [])[1] || '');
  const r = await fetch('http://127.0.0.1:' + window.__backendPort + url, {
    method, credentials: 'include', headers: { 'Content-Type': 'application/json', 'x-csrf-token': decodeURIComponent(csrf) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let value;
  try { value = JSON.parse(text); } catch { value = {}; }
  return [r.status, value.data ?? value];
}
function readView() {
  const meter = document.querySelector('[data-team-tab-role] .aiondx-usage[data-provider="codex"]');
  const context = document.querySelector('.aiondx-ctx[data-provider="codex"]');
  if (!meter || !context) return null;
  return { plan: meter.title, fills: [...meter.querySelectorAll('i')].map(x => x.style.width),
    context: context.title, cache: !!context.querySelector('.aiondx-snow') };
}
async function run() {
  assert.doesNotMatch(stage, /\\Programs\\AionDX(?:\\|$)/i);
  fs.mkdirSync(shots, { recursive: true });
  for (const dir of [env.APPDATA, env.LOCALAPPDATA, profile]) fs.mkdirSync(dir, { recursive: true });
  const thread = seedRollout();
  const beforePids = installedPids(), beforeKey = protocolKey();
  console.log('Installed PIDs before: ' + beforePids.replace(/\s+/g, ','));
  assert.match(beforeKey, /\\Programs\\AionDX\\AionDX\.exe/i);
  console.log('Throwaway data directory: ' + work);
  let app;
  try {
    const cli = execFileSync(path.join(stage, 'resources', 'aiondx', 'bin', 'aiondx.exe'), ['usage', '--codex'],
      { encoding: 'utf8', env: { ...process.env, ...env }, windowsHide: true, timeout: 10000 });
    assert.match(cli, /5-hour window: 42% used/);
    assert.match(cli, /Weekly window: 17% used/);
    console.log('PASS CLI shows 42% and 17%');
    const port = 9748;
    const available = await fetch('http://127.0.0.1:' + port + '/json').then(() => false, () => true);
    assert.equal(available, true, 'Probe port is already in use');
    app = await launch({ stage, profile, keepProfile: true, port, env, deadlineMs: 240000 });
    await waitFor(() => app.js('!!window.__aionDx && !!window.__backendPort && !!window.aiondxCodexUsage'), 'desktop and usage IPC');
    await waitFor(() => app.js('!!window.__coreCsrfToken || /(?:aiondx|aionui)-csrf-token=/.test(document.cookie)'), 'desktop session');
    const plan = await app.js('window.aiondxCodexUsage.plan()');
    assert.equal(plan?.five_hour?.u, .42, JSON.stringify(plan));
    assert.equal(plan?.seven_day?.u, .17);

    const api = (method, url, body) => app.js('(' + browserApi + ')(...' + JSON.stringify(body === undefined ? [method, url] : [method, url, body]) + ')');
    // A fresh profile's first-run setup (aiondx.provisioned) reloads the page once; a request made across that reload fails to fetch.
    await waitFor(async () => { const st = await api('GET', '/api/settings/client'); const p = st && st[1] && st[1]['aiondx.provisioned']; return p && Number(p.v) >= 2 ? p : null; }, 'first-run setup');
    await app.js('window.__codexLiveMark = 1; 0');
    for (let i = 0; i < 20; i++) {
      const st = await app.js('[!!window.__codexLiveMark, !!window.__aionDx && !!window.__backendPort, sessionStorage.getItem("aionui.dx.provision-reloaded")]');
      if (st && !st[0] && st[1]) break;
      if (st && st[0] && st[2] && i >= 2) break;
      if (st && st[0] && i >= 8) break;
      await sleep(500);
    }
    await waitFor(() => app.js('!!window.__aionDx && !!window.__backendPort && (!!window.__coreCsrfToken || /(?:aiondx|aionui)-csrf-token=/.test(document.cookie))'), 'desktop after first-run setup');
    const assistants = await waitFor(async () => {
      const result = await api('GET', '/api/assistants');
      if (!Array.isArray(result?.[1])) return null;
      const find = backend => result[1].find(a => a.enabled !== false &&
        (a.agent?.acp_backend || a.agent?.backend) === backend);
      const claude = find('claude'), codex = find('codex');
      return claude && codex && { claude, codex };
    }, 'Claude and Codex assistants');
    const created = await api('POST', '/api/teams', { name: 'Codex usage QA', workspace: work,
      agents: [
        { assistant_id: assistants.claude.id, name: 'Claude Lead', role: 'lead', model: 'haiku' },
        { assistant_id: assistants.codex.id, name: 'Codex Reviewer', role: 'teammate', model: 'gpt-5.5' },
      ] });
    assert.ok(Array.isArray(created), JSON.stringify(created));
    const [status, team] = created;
    assert.ok(team.id, 'Team creation HTTP ' + status + ': ' + JSON.stringify(team));
    const roster = await api('GET', '/api/teams/' + team.id);
    const member = (roster[1].agents || roster[1].assistants || []).find(a => a.name === 'Codex Reviewer');
    const conversation = member?.conversation_id;
    assert.ok(conversation, 'No Codex teammate conversation');
    const dbDir = path.join(profile, 'aionui');
    const dbPath = ['aiondx-backend.db', 'aionui-backend.db'].map(name => path.join(dbDir, name)).find(fs.existsSync);
    assert.ok(dbPath, 'No throwaway profile database');
    const db = new DatabaseSync(dbPath);
    try { assert.equal(db.prepare('UPDATE acp_session SET session_id = ? WHERE conversation_id = ?').run(thread, conversation).changes, 1); }
    finally { db.close(); }
    assert.deepEqual(await app.js('window.aiondxCodexUsage.context(' + JSON.stringify(conversation) + ')'), { used: 75000, size: 300000 });
    console.log('PASS desktop IPC resolves the seeded Codex thread');

    await app.js('location.hash = "#/team/' + team.id + '"; 0');
    await waitFor(() => app.js('(' + (() => {
      const tab = [...document.querySelectorAll('[data-team-tab-role]')].find(el => el.textContent.includes('Codex Reviewer'));
      if (!tab) return false;
      tab.click();
      return true;
    }) + ')()'), 'Codex teammate tab');
    await app.js('(' + (() => {
      const style = document.createElement('style');
      style.textContent = '.aiondx-welcome-backdrop,.aiondx-coach,.aiondx-whatsnew{display:none !important}';
      document.head.appendChild(style);
    }) + ')()');
    const view = await waitFor(() => app.js('(' + readView + ')()'), 'Codex tab bars and composer ring');
    assert.deepEqual(view.fills, ['42%', '17%']);
    assert.match(view.plan, /5-hour window 42% \(resets .*week 17% \(resets /);
    assert.match(view.context, /25\.0% of the context window used \(75K of 300K\)/);
    assert.equal(view.cache, false);
    console.log('PASS team tab bars include reset times and the composer shows real context fill without cache state');
    const shot = await app.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(shots, 'codex-team-usage-and-context.png'), Buffer.from(shot.result.data, 'base64'));
  } finally {
    if (app) await app.close();
    const afterPids = installedPids();
    console.log('Installed PIDs after: ' + afterPids.replace(/\s+/g, ','));
    assert.equal(afterPids, beforePids, 'Installed app PID set changed');
    assert.equal(protocolKey(), beforeKey, 'Installed aionui protocol key changed');
    console.log('PASS installed process IDs and protocol key unchanged');
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
