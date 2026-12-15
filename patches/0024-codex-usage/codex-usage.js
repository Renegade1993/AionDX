'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const THREAD_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const MAX_TAIL = 2 * 1024 * 1024;
const PLAN_AGE = 7 * 86400000;
// Match the record header before decoding JSON. Never deserialize non-usage
// records or include the source line in errors or returned data.
const TOKEN_HEADER = /^\s*\{(?=[^{}\r\n]*"type"\s*:\s*"event_msg"\s*[,}])[^{}\r\n]*"payload"\s*:\s*\{\s*"type"\s*:\s*"token_count"\s*[,}]/;
const TOKEN_MARKER = Buffer.from('"payload":{"type":"token_count"');

function parseUsageLine(line) {
  if (!TOKEN_HEADER.test(line)) return null;
  let record;
  try { record = JSON.parse(line); } catch { return null; }
  if (record.type !== 'event_msg' || record.payload?.type !== 'token_count') return null;
  const at = Date.parse(record.timestamp);
  if (!Number.isFinite(at)) return null;
  const { info, rate_limits: limits } = record.payload;
  const used = info?.last_token_usage?.total_tokens;
  const size = info?.model_context_window;
  const context = Number.isSafeInteger(used) && used >= 0 && Number.isSafeInteger(size) && size > 0
    ? { used, size } : null;
  return { at, context, limits };
}

function planReading(reading, now) {
  const { at, limits } = reading;
  if (at > now || now - at > PLAN_AGE || limits?.limit_id !== 'codex' || !limits.plan_type || limits.plan_type === 'api') return null;
  const windows = {};
  for (const window of [limits.primary, limits.secondary]) {
    const key = window?.window_minutes === 300 ? 'five_hour' : window?.window_minutes === 10080 ? 'seven_day' : null;
    if (!key || !Number.isFinite(window.used_percent) || window.used_percent < 0 ||
        !Number.isSafeInteger(window.resets_at) || window.resets_at * 1000 <= now) continue;
    windows[key] = { u: window.used_percent / 100, reset: window.resets_at };
  }
  // Preserve the fact that the latest snapshot has no current windows. Do
  // not backfill an older account reading when a newer snapshot supersedes it.
  return { at, ...windows };
}

function readTail(file, now) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) return {};
    const offset = Math.max(0, stat.size - MAX_TAIL);
    const buffer = Buffer.alloc(stat.size - offset);
    const bytes = fs.readSync(fd, buffer, 0, buffer.length, offset);
    let plan, context;
    // Skip any partial append and look for the writer's token_count marker
    // within the record header before decoding the bytes as text.
    let end = bytes ? buffer.lastIndexOf(10, bytes - 1) : -1;
    while (end > 0 && (!plan || !context)) {
      const previous = buffer.lastIndexOf(10, end - 1);
      const start = previous + 1;
      if (previous === -1 && offset) break;
      const marker = buffer.subarray(start, Math.min(end, start + 256)).indexOf(TOKEN_MARKER);
      if (marker !== -1) {
        const header = buffer.toString('utf8', start, start + marker + TOKEN_MARKER.length + 1);
        const record = TOKEN_HEADER.test(header) && parseUsageLine(buffer.toString('utf8', start, end));
        if (record && record.at <= now) {
          if (!plan) plan = planReading(record, now);
          if (!context) context = record.context;
        }
      }
      end = previous;
    }
    return { plan, context };
  } catch { return {}; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

function dayFolder(root, date) {
  return path.join(root, ...date.toISOString().slice(0, 10).split('-'));
}

function listDay(root, date) {
  const folder = dayFolder(root, date);
  try {
    return fs.readdirSync(folder, { withFileTypes: true })
      .filter(entry => entry.isFile() && /^rollout-.*\.jsonl$/.test(entry.name))
      .map(entry => path.join(folder, entry.name));
  } catch { return []; }
}

function codexHome() {
  return process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
}

function latestPlan(home = codexHome(), now = Date.now()) {
  const root = path.join(home, 'sessions');
  const files = [];
  for (let day = -1; day < 8; day++) {
    for (const file of listDay(root, new Date(now - day * 86400000))) {
      try { files.push({ file, modified: fs.statSync(file).mtimeMs }); } catch { /* rotated */ }
    }
  }
  let plan = null;
  for (const { file } of files.sort((a, b) => b.modified - a.modified).slice(0, 16)) {
    const candidate = readTail(file, now).plan;
    if (candidate && (!plan || candidate.at > plan.at)) plan = candidate;
  }
  return plan && (plan.five_hour || plan.seven_day) ? plan : null;
}

function threadContext(threadId, home = codexHome(), now = Date.now()) {
  if (typeof threadId !== 'string' || !THREAD_ID.test(threadId)) return null;
  // Codex creates time-ordered UUIDv7 thread IDs. Include the adjacent
  // calendar dates because the UUID time is UTC and rollout paths are local.
  if (threadId[14] !== '7') return null;
  const created = parseInt(threadId.replace(/-/g, '').slice(0, 12), 16);
  const root = path.join(home, 'sessions');
  const suffix = '-' + threadId.toLowerCase() + '.jsonl';
  for (const shift of [0, -1, 1]) {
    const file = listDay(root, new Date(created + shift * 86400000))
      .find(name => name.toLowerCase().endsWith(suffix));
    if (file) return readTail(file, now).context || null;
  }
  return null;
}

function contextForConversation(userData, conversationId, home) {
  if (typeof conversationId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(conversationId)) return null;
  const dbPaths = ['aiondx-backend.db', 'aionui-backend.db'].map(name => path.join(userData, 'aionui', name));
  const dbPath = dbPaths.find(file => fs.existsSync(file));
  if (!dbPath) return null;
  let db;
  try {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(dbPath, { readOnly: true });
    const thread = db.prepare('SELECT s.session_id FROM acp_session s JOIN agent_metadata a ON a.agent_id = s.agent_id AND a.agent_source = s.agent_source WHERE s.conversation_id = ? AND a.backend = ?')
      .get(conversationId, 'codex')?.session_id;
    return threadContext(thread, home || undefined);
  } catch { return null; }
  finally { if (db) db.close(); }
}

module.exports = { parseUsageLine, latestPlan, threadContext, contextForConversation };
if (require.main === module) process.stdout.write(JSON.stringify(latestPlan()));
