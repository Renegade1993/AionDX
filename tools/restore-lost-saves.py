"""restore-lost-saves.py - put back the chat messages a failed database save lost, from the agent's own session file.

When AionCore could not save a message (the December 17th, 2026 lockup, core-0033), the chat shows a gap: the agent's reply text, its thinking
or a tool call is missing, while the agent's own session file (Claude Code's `<config>/projects/<folder>/<session>.jsonl`) still has all of it.
This tool compares each affected chat with its session file for a time window and adds only what the chat lacks. It never changes a message
that exists, with one exception: a tool call saved half-way (still "work", no output) gets its result.

  py -I tools\\restore-lost-saves.py --from 2026-12-18T02:05:15 --to 2026-12-18T02:13:30            dry run: counts per chat, changes nothing
  py -I tools\\restore-lost-saves.py --from ... --to ... --go --journal restore-journal.json        writes, after a full backup (see below)
  py -I tools\\restore-lost-saves.py --undo restore-journal.json --go                                removes what that run added, puts back what it changed

--from and --to are UTC (the session files' own timestamps). The chats are the ones named in the AionCore log's save failures inside the window
(--log, default: the newest `*.aioncore.log` under the data folder's logs); --conv ID adds or limits chats (an id or its first 8 characters).
--db defaults to the data folder's aiondx-backend.db; run the dry run and the write against a copy (--db COPY) first. Before --go on the real
database take a copy with `VACUUM INTO` (the tool refuses --go without --backup-dir, and makes the copy itself there).

What it restores, matched against the chat:
  tool calls   a tool_use in the window whose id is not a message id in the chat: a `tool_call` row (id = the call id) with the tool's input and
               result; the title comes from the log's failure line for that call when there is one. A row that exists with status "work" and
               no output, whose result is in the file, gets the output and status "finish".
  reply text   an assistant text block whose first 60 characters appear in no text message of the chat within a minute of it.
  thinking     the same for thinking blocks.
Rows get the block's own time, so they fall in place in the chat. Run it again and nothing more is added.
"""
import argparse
import glob
import json
import os
import re
import secrets
import shutil
import sqlite3
import sys
import time
from datetime import datetime, timezone

FAIL_MARKS = ('database is locked', 'cannot start a transaction')
PREFIX = 60
NEAR_MS = 60_000


def iso_ms(ts):
    """'2026-12-18T02:05:19.391Z' or without fraction/Z, as UTC milliseconds."""
    ts = ts.rstrip('Z')
    fmt = '%Y-%m-%dT%H:%M:%S.%f' if '.' in ts else '%Y-%m-%dT%H:%M:%S'
    return int(datetime.strptime(ts, fmt).replace(tzinfo=timezone.utc).timestamp() * 1000)


def data_dir():
    return os.path.join(os.environ.get('APPDATA', ''), 'AionDX')


def newest_log():
    files = glob.glob(os.path.join(data_dir(), 'logs', '*', '*', '*', '*.aioncore.log'))
    return max(files, key=os.path.getmtime) if files else None


def read_failures(log, lo, hi):
    """Conversations and tool titles named by the save failures in the window."""
    convs, titles = set(), {}
    with open(log, encoding='utf-8', errors='replace') as f:
        for line in f:
            if 'level":"ERROR"' not in line or not any(m in line for m in FAIL_MARKS):
                continue
            try:
                j = json.loads(line)
                t = iso_ms(j['timestamp'][:26])
            except Exception:
                continue
            if not lo <= t <= hi:
                continue
            for sp in j.get('spans', []):
                if sp.get('conversation_id'):
                    convs.add(sp['conversation_id'])
            fl = j.get('fields', {})
            if fl.get('call_id') and fl.get('tool'):
                titles[fl['call_id']] = fl['tool']
    return convs, titles


def session_blocks(path, lo, hi):
    """(blocks, results) from one session file inside the window: blocks are (ms, kind, id, data) in file order."""
    blocks, results = [], {}
    lo_s, hi_s = time.strftime('%Y-%m-%dT%H:%M:%S', time.gmtime(lo / 1000 - 5)), time.strftime('%Y-%m-%dT%H:%M:%S', time.gmtime(hi / 1000 + 5))
    with open(path, encoding='utf-8', errors='replace') as f:
        for line in f:
            i = line.find('"timestamp":"')
            if i < 0:
                continue
            ts = line[i + 13:i + 32]
            if not lo_s <= ts <= hi_s:
                continue
            try:
                j = json.loads(line)
                ms = iso_ms(j['timestamp'])
            except Exception:
                continue
            content = (j.get('message') or {}).get('content')
            if not isinstance(content, list):
                continue
            for b in content:
                t = b.get('type')
                if j.get('type') == 'assistant' and not j.get('isSidechain'):
                    if t == 'text' and (b.get('text') or '').strip():
                        blocks.append((ms, 'text', None, b['text']))
                    elif t == 'thinking' and (b.get('thinking') or '').strip():
                        blocks.append((ms, 'thinking', None, b['thinking']))
                    elif t == 'tool_use' and b.get('id'):
                        blocks.append((ms, 'tool', b['id'], b))
                elif j.get('type') == 'user' and t == 'tool_result' and b.get('tool_use_id'):
                    c = b.get('content')
                    if isinstance(c, list):
                        c = '\n'.join(x.get('text', '') for x in c if isinstance(x, dict))
                    results[b['tool_use_id']] = c if isinstance(c, str) else json.dumps(c)
    return blocks, results


def find_session_file(session_id, lo, hi):
    best, best_n = None, -1
    for p in glob.glob(os.path.join(os.path.expanduser('~'), '.claude*', 'projects', '*', session_id + '.jsonl')):
        n = len(session_blocks(p, lo, hi)[0])
        if n > best_n:
            best, best_n = p, n
    return best


def tool_title(block, titles):
    if block['id'] in titles:
        return titles[block['id']]
    inp = block.get('input') or {}
    if block.get('name') == 'Bash' and inp.get('command'):
        return 'Run ' + inp['command'][:100]
    return block.get('name') or 'tool'


def plan_for_chat(con, conv_id, lo, hi, titles):
    sess = con.execute('select session_id from acp_session where conversation_id = ?', (conv_id,)).fetchone()
    if not sess:
        return None, [], [], 'no agent session recorded for this chat'
    path = find_session_file(sess[0], lo, hi)
    if not path:
        return None, [], [], 'session file not found'
    blocks, results = session_blocks(path, lo, hi)
    rows = con.execute(
        'select id, type, content, created_at, status from messages where conversation_id = ? and created_at between ? and ?',
        (conv_id, lo - 5 * NEAR_MS, hi + 5 * NEAR_MS)).fetchall()
    have_ids = {r[0]: r for r in rows}
    texts = {'text': [], 'thinking': []}
    for rid, typ, content, created, status in rows:
        if typ in texts:
            try:
                texts[typ].append((created, (json.loads(content).get('content') or '').strip()))
            except Exception:
                pass
    adds, updates = [], []
    for ms, kind, bid, data in blocks:
        if not lo <= ms <= hi:
            continue
        if kind == 'tool':
            out = results.get(bid)
            existing = have_ids.get(bid)
            if existing is None:
                inp = data.get('input') or {}
                content = {'call_id': bid, 'name': tool_title(data, titles), 'args': inp, 'status': 'completed', 'input': inp}
                if out is not None:
                    content['output'] = out
                adds.append({'id': bid, 'msg_id': bid, 'type': 'tool_call', 'content': content, 'created_at': ms, 'status': 'finish'})
            elif existing[1] == 'tool_call' and out is not None:
                old = json.loads(existing[2])
                if existing[4] != 'finish' and 'output' not in old:
                    new = dict(old, output=out, status='completed')
                    updates.append({'id': bid, 'old_content': existing[2], 'old_status': existing[4], 'content': new})
        else:
            key = data.strip()[:PREFIX]
            if any(abs(c - ms) <= NEAR_MS and key in body for c, body in texts[kind]):
                continue
            mid = secrets.token_hex(4)
            content = {'content': data} if kind == 'text' else {'content': data, 'status': 'done', 'duration_ms': 0}
            adds.append({'id': mid, 'msg_id': mid, 'type': kind, 'content': content, 'created_at': ms, 'status': 'finish'})
            texts[kind].append((ms, data.strip()))
    return path, adds, updates, None


def backup(db, folder):
    os.makedirs(folder, exist_ok=True)
    out = os.path.join(folder, 'aiondx-backend.db')
    if os.path.exists(out):
        os.remove(out)
    src = sqlite3.connect('file:' + db.replace('\\', '/') + '?mode=ro', uri=True, timeout=60)
    src.execute("VACUUM INTO '" + out.replace("'", "''") + "'")
    src.close()
    chk = sqlite3.connect(out)
    ok = chk.execute('pragma quick_check').fetchone()[0]
    n = chk.execute('select count(*) from messages').fetchone()[0]
    chk.close()
    return out, ok, n


def undo(db, journal_path, go):
    j = json.load(open(journal_path, encoding='utf-8'))
    con = sqlite3.connect(db, timeout=30)
    print('undo: remove %d added rows, put back %d changed rows' % (len(j['added']), len(j['changed'])))
    if go:
        with con:
            for a in j['added']:
                con.execute('delete from messages where id = ? and conversation_id = ?', (a['id'], a['conversation_id']))
            for c in j['changed']:
                con.execute('update messages set content = ?, status = ? where id = ? and conversation_id = ?',
                            (c['old_content'], c['old_status'], c['id'], c['conversation_id']))
        print('undone')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--from', dest='lo')
    ap.add_argument('--to', dest='hi')
    ap.add_argument('--db', default=os.path.join(data_dir(), 'aionui', 'aiondx-backend.db'))
    ap.add_argument('--log')
    ap.add_argument('--conv', action='append', default=[])
    ap.add_argument('--go', action='store_true')
    ap.add_argument('--journal')
    ap.add_argument('--backup-dir')
    ap.add_argument('--undo')
    a = ap.parse_args()
    if a.undo:
        return undo(a.db, a.undo, a.go)
    if not (a.lo and a.hi):
        ap.error('--from and --to are required')
    lo, hi = iso_ms(a.lo), iso_ms(a.hi)
    log = a.log or newest_log()
    convs, titles = (read_failures(log, lo, hi) if log else (set(), {}))
    con = sqlite3.connect('file:' + a.db.replace('\\', '/') + '?mode=ro', uri=True, timeout=30)
    wanted = set()
    for c in list(convs) + a.conv:
        for (full,) in con.execute('select id from conversations where id like ?', (c + '%',)):
            wanted.add(full)
    print('window %s to %s UTC; %d chats; log %s' % (a.lo, a.hi, len(wanted), log))
    plans = {}
    for conv in sorted(wanted):
        path, adds, updates, why = plan_for_chat(con, conv, lo, hi, titles)
        by = {}
        for x in adds:
            by[x['type']] = by.get(x['type'], 0) + 1
        print('  %s: %s; add %s; finish %d half-saved tool calls%s' % (conv[:8], os.path.basename(path) if path else '-', by or 'nothing', len(updates), ' (%s)' % why if why else ''))
        plans[conv] = (adds, updates)
    total = sum(len(p[0]) + len(p[1]) for p in plans.values())
    if not a.go:
        print('dry run: %d changes, nothing written' % total)
        return
    if not a.backup_dir or not a.journal:
        sys.exit('--go needs --backup-dir (a full copy is made there first) and --journal')
    out, ok, n = backup(a.db, a.backup_dir)
    print('backup %s: quick_check %s, %d messages' % (out, ok, n))
    if ok != 'ok':
        sys.exit('backup check failed; nothing written')
    journal = {'window': [a.lo, a.hi], 'added': [], 'changed': []}
    w = sqlite3.connect(a.db, timeout=30)
    w.execute('pragma busy_timeout = 30000')
    with w:
        for conv, (adds, updates) in plans.items():
            for x in adds:
                w.execute('insert or ignore into messages (id, conversation_id, msg_id, type, content, position, status, hidden, created_at) '
                          "values (?, ?, ?, ?, ?, 'left', 'finish', 0, ?)",
                          (x['id'], conv, x['msg_id'], x['type'], json.dumps(x['content'], ensure_ascii=False, separators=(',', ':')), x['created_at']))
                journal['added'].append({'id': x['id'], 'conversation_id': conv, 'type': x['type'], 'created_at': x['created_at']})
            for u in updates:
                w.execute('update messages set content = ?, status = ? where id = ? and conversation_id = ?',
                          (json.dumps(u['content'], ensure_ascii=False, separators=(',', ':')), 'finish', u['id'], conv))
                journal['changed'].append({'id': u['id'], 'conversation_id': conv, 'old_content': u['old_content'], 'old_status': u['old_status']})
    json.dump(journal, open(a.journal, 'w', encoding='utf-8'), indent=1)
    after = w.execute('select count(*) from messages').fetchone()[0]
    print('written: %d added, %d changed; messages %d -> %d; journal %s' % (len(journal['added']), len(journal['changed']), n, after, a.journal))


if __name__ == '__main__':
    main()
