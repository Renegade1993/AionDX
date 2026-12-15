'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { parseUsageLine, latestPlan, threadContext, contextForConversation } = require('./codex-usage');

const at = Date.parse('2026-01-02T00:00:00.000Z');
const fixture = fs.readFileSync(path.join(__dirname, 'fixture.jsonl'), 'utf8');
const lines = fixture.trimEnd().split(/\r?\n/);   // a Windows checkout gives the fixture CRLF line ends
const stamp = at.toString(16).padStart(12, '0');
const thread = stamp.slice(0, 8) + '-' + stamp.slice(8) + '-7000-8000-000000000001';
const conv = 'c123abcd';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-usage-unit-'));
const home = path.join(root, 'codex');
const folder = path.join(home, 'sessions', '2026', '01', '02');
const rollout = path.join(folder, 'rollout-2026-01-02T00-00-00-' + thread + '.jsonl');
fs.mkdirSync(folder, { recursive: true });
fs.writeFileSync(rollout, fixture);

test('reads only token events and projects last usage plus reported context size', () => {
  assert.deepEqual(parseUsageLine(lines[0]).context, { used: 75000, size: 300000 });
  assert.equal(parseUsageLine(lines[2]), null);
  assert.equal(parseUsageLine(lines[0].slice(0, -1)), null);
});

test('finds the default Codex plan, ignores model-specific buckets, and omits expired windows', () => {
  const plan = latestPlan(home, at + 180000);
  assert.equal(plan.five_hour.u, 0.42);
  assert.equal(plan.seven_day.u, 0.17);
  const later = latestPlan(home, at + 6 * 3600000);
  assert.equal(later.five_hour, undefined);
  assert.equal(later.seven_day.u, 0.17);
  assert.equal(latestPlan(home, at + 8 * 86400000), null);
});

test('requires an exact session match and ignores malformed or path-like session IDs', () => {
  assert.deepEqual(threadContext(thread, home, at + 180000), { used: 75000, size: 300000 });
  assert.equal(threadContext(thread.replace(/1$/, '2'), home, at + 180000), null);
  assert.equal(threadContext('../sessions', home), null);
});

test('database mapping binds the conversation to the Codex thread', () => {
  const initialHome = process.env.CODEX_HOME;
  process.env.CODEX_HOME = home;
  const dir = path.join(root, 'profile', 'aionui');
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'aiondx-backend.db'));
  try {
    db.exec('CREATE TABLE acp_session (conversation_id TEXT, session_id TEXT, agent_id TEXT, agent_source TEXT); CREATE TABLE agent_metadata (agent_id TEXT, agent_source TEXT, backend TEXT);');
    db.prepare('INSERT INTO acp_session VALUES (?, ?, ?, ?)').run(conv, thread, 'logical-id', 'generated');
    db.prepare('INSERT INTO agent_metadata VALUES (?, ?, ?)').run('logical-id', 'generated', 'codex');
    assert.deepEqual(contextForConversation(path.dirname(dir), conv), { used: 75000, size: 300000 });
    db.exec("UPDATE agent_metadata SET backend = 'claude'");
    assert.equal(contextForConversation(path.dirname(dir), conv), null);
  } finally {
    db.close();
    if (initialHome === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = initialHome;
  }
});
