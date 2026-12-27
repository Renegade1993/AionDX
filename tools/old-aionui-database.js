#!/usr/bin/env node
/**
 * old-aionui-database.js - writes a database as an early AionUi kept it (its table version 7): one person, two chats, their messages. For
 * test-live-old-database.js. Written with Node's own SQLite, so it doesn't depend on the module the test is about. The tables are the ones the
 * app's own migrations 1 to 7 leave behind; every name and text in it is made up.
 */
'use strict';
const { DatabaseSync } = require('node:sqlite');
const T = 1735689600000;
const CHATS = [['old-chat-1', 'Old chat one', 'gemini'], ['old-chat-2', 'Old chat two', 'acp']];
const MESSAGES = CHATS.flatMap(([id], n) => ['question', 'answer'].map((what, i) => ({ id: `${id}-m${i + 1}`, chat: id, position: i ? 'left' : 'right', content: JSON.stringify({ content: `${what} ${n + 1}: gr\u00fc\u00dfe \u4f60\u597d` }), at: T + n * 1000 + i })));

function write(file) {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, email TEXT UNIQUE, password_hash TEXT NOT NULL, avatar_path TEXT,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, last_login INTEGER, jwt_secret TEXT);
    CREATE TABLE conversations (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN ('gemini', 'acp', 'codex')),
      extra TEXT NOT NULL, model TEXT, status TEXT CHECK(status IN ('pending', 'running', 'finished')), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE);
    CREATE TABLE messages (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, msg_id TEXT, type TEXT NOT NULL, content TEXT NOT NULL,
      position TEXT CHECK(position IN ('left', 'right', 'center', 'pop')), status TEXT CHECK(status IN ('finish', 'pending', 'error', 'work')),
      created_at INTEGER NOT NULL, FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE);
    CREATE TABLE assistant_plugins (id TEXT PRIMARY KEY, type TEXT NOT NULL CHECK(type IN ('telegram', 'slack', 'discord')), name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0, config TEXT NOT NULL, status TEXT, last_connected INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE assistant_users (id TEXT PRIMARY KEY, platform_user_id TEXT NOT NULL, platform_type TEXT NOT NULL, display_name TEXT,
      authorized_at INTEGER NOT NULL, last_active INTEGER, session_id TEXT, UNIQUE(platform_user_id, platform_type));
    CREATE TABLE assistant_sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, agent_type TEXT NOT NULL CHECK(agent_type IN ('gemini', 'acp', 'codex')),
      conversation_id TEXT, workspace TEXT, created_at INTEGER NOT NULL, last_activity INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES assistant_users(id) ON DELETE CASCADE, FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE SET NULL);
    CREATE TABLE assistant_pairing_codes (code TEXT PRIMARY KEY, platform_user_id TEXT NOT NULL, platform_type TEXT NOT NULL, display_name TEXT,
      requested_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending');`);
  db.prepare('INSERT INTO users VALUES (?, ?, NULL, ?, NULL, ?, ?, NULL, NULL)').run('system_default_user', 'system_default_user', '', T, T);
  for (const [id, name, type] of CHATS) db.prepare('INSERT INTO conversations VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)').run(id, 'system_default_user', name, type, '{}', 'finished', T, T);
  for (const m of MESSAGES) db.prepare('INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(m.id, m.chat, m.id, 'text', m.content, m.position, 'finish', m.at);
  db.exec('PRAGMA user_version = 7');
  db.close();
}
/** What is in such a file now: its table version, whether SQLite finds it sound, the chats and the messages. */
function read(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const q = (s) => db.prepare(s).all();
    return { version: q('PRAGMA user_version')[0].user_version, sound: q('PRAGMA integrity_check')[0].integrity_check,
      chats: q('SELECT id, name, type FROM conversations ORDER BY id').map((r) => [r.id, r.name, r.type]),
      messages: q('SELECT id, conversation_id, position, content, created_at FROM messages ORDER BY id').map((r) => ({ id: r.id, chat: r.conversation_id, position: r.position, content: r.content, at: r.created_at })) };
  } finally { db.close(); }
}
module.exports = { write, read, CHATS, MESSAGES };
