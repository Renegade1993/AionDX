# core-0043: the member envelopes

Status: approved by the lead, December 21st, 2026. Bridge's side is in `ports.rs` at 4ea6b19b. Companion to DESIGN-core-0043.md §4.

S1 (Voice Core) needs only the first section. The bodies are parsed by the member handler, because S1 keeps `body` opaque.

## For S1: kinds and vectors

Three new values of `kind`: `member.seat`, `member.query` and `member.answer`. `member.deliver` and `member.tool` exist already. No other envelope field
changes.

Suggested vectors:
- one valid envelope for each of the five `member.*` kinds;
- the `member.answer` one has `inReplyTo`;
- an unknown kind, `member.other`, refused.

## Fields common to all five kinds

| Field | Value |
|---|---|
| `to` | `service/seat` on the receiving PC: a new reserved name, like `service/view` and `service/steer`. No team id is used as an address |
| `from.sender.slot` | The seat id, in both directions |
| `from.sender.teamId` | Home's team id on what home sends. Left out by the host, so home never learns the host's team id |
| `from.sender.kind` | `human` for request, accept and decline; `lead` or `member` otherwise |

- The seat id is a ULID that home creates with the request. It's looked up together with the peer's person and instance ids.
- The handler's `target_team` gets the local team from the seat record.
- `seat` can't be used as a team id (lead, December 21st, 2026).

**A seat request needs no grant on the host** (lead, December 21st, 2026):
- the peer must be active, not blocked and not suspended;
- at most 3 requests may be pending per peer, and each one expires;
- the host's user accepts or declines it;
- accepting creates the `member.host` grant, scoped to the one-slot local team made for that seat;
- declining or expiry leaves nothing behind.

## Bodies

Unknown fields are refused in all of them.

**`member.seat`**, queued:

| `op` | From | Fields |
|---|---|---|
| `request` | home | `teamName`, `memberName`, `wanted?: { backend?, model? }`; `ttlSec` is 86400 |
| `accept` | host | `backend`; `inReplyTo` is the request |
| `decline` | host | none; `inReplyTo` is the request |
| `end` | either | `reason`: `removed`, `left` or `revoked` |
| `state` | host | `state`: `working` or `idle`; `seq`: integer, rising; `silent?`: true when a turn ended without a `send` or `task` |

- Envelopes can arrive out of order. An `end` is final, so a late `accept` or `state` for that seat is dropped. A `state` with a lower `seq`
  than the last one is dropped.

**`member.deliver`**, home to host, queued: `mailId`, `type` (`message`, `task` or `notice`), `text`, and `taskId?` for `task`.
- `mailId` is home's mailbox row id. The host uses it to spot a resend, which has a new `msgId`.
- `text` is at most 64 KiB.

**`member.tool`**, host to home, queued. One of:
- `{ "op": "send", "text" }`, at most 64 KiB;
- `{ "op": "task", "taskId", "status": "in_progress" | "completed" }`.

**`member.query`**, host to home, live. The question is `{ "op": "tasks" }`. The answer is a `member.answer` with `inReplyTo` set
to the question and the body `{ "tasks": [{ id, subject, description, status, mine }], "truncated" }`.
- Another person's member gets only its own tasks. A member on the user's own PC gets the whole board.
- An answer is at most 64 KiB. Past that, tasks are left out whole and `truncated` is true.

## Admission (Bridge, 4ea6b19b)

| Kind | `need` |
|---|---|
| `member.seat` request | `Need::Peer`; the limit of 3 pending and the expiry are the handler's |
| `member.seat` accept, decline, state, end | `Need::Known`; the seat record must be that peer's |
| `member.deliver` | `Need::Grant`, `member.host`, on the host |
| `member.tool`, `member.query` | `member.seat`, on home |

- Mail is resent with a new `msgId` only when `Refusal::may_pass(code)` is true (`budget`, `stale_status`, `offline_target`). Every other
  refusal is final.
