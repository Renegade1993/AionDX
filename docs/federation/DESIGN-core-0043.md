# DESIGN: core-0043-federated-members (P6, shared teams)

This is the December 21, 2026 design draft. The [admin addendum](ADMIN-API-ADDENDUM-1.md)
records the decisions on D1–D8 and takes precedence over the proposals below.
Rev 1 was Voice Core's draft; this keeps its shape and changes what §10 lists.

Everything here comes from reading code, not from running it. Sources: core-0042 at e4456ac3 (work in progress, not compiled, review
open), Bridge's `ports.rs` at d1366e79, CONTRACT.md rev 3.3 and ADMIN-API-ADDENDUM-1.md.

"Home" is the PC that owns the team. "Host" is the PC that runs the member. A "seat" is the agreement between them. A "proxy slot" is
the member as home's team shows it.

## 1. Summary

- **Home:** a real team slot with backend `remote`, a typed seat marker, a stub chat, and no process.
- **Host:** a local team with one slot, so home's mail arrives through core-0042 and is never stored as the user's words.
- **One rule for everything a remote member causes at home:** it reaches the lead as core-0042 remote mail, or it wakes nobody.
- **One rule for mail to the member:** it stays unread at home until the host confirms that it has stored it.
- The federation half plugs into Bridge's `KindHandler`, `OutboxPort`, `QueryPort` and `GrantPort`. It adds no transport.

Eight decisions are needed (§9). D1, D2 and D8 block the build.

## 2. Home: the proxy slot

**Marker.** `TeamAgent` gains an optional `remote: { seatId, personId, instanceId }`. All code tests this marker, never the backend text.
The roster is a JSON column, so this needs no team database migration. The role is always teammate (FED-10), and `role?` in the route
is refused.

**Stub chat.** A row of the legacy type `remote`, made by a new internal method. `ConversationService` already refuses to create that
type through its API or to run it, which is a last safety net. The UI must key off the slot's `remote` field, or it may show the chat as
archived. The stub shows only what crossed the wire, never the host's own transcript.

**No process.** `attach_member_runtime_inner` and `attach_agent_process` both refuse a marked slot. Every attach goes through the first.

**No coordinator slot or event loop either.** This matters for four reasons:
- a dormant slot in `Starting` makes `set_session_mode` fail for the whole team, so the user couldn't leave bypass mode;
- queued work for an offline host would keep the team's run active;
- three failed turns mark the mail read and pause the slot;
- a finished turn would look like finished work and could wake the lead.

**Left out of:** `team_guard`, the "all teammates idle" count, mode changes, MCP refresh, model reconciliation and process repair.

| Action on a proxy slot | Result |
|---|---|
| Rename | Allowed; local label only |
| Remove, by the user or the lead | Ends the seat at once (§6) |
| Replace with a local agent, or the reverse | Refused: it would move one PC's text into the other's prompt |
| Interrupt, context reset, model, mode, restart | Refused; the host decides these |

## 3. Host: the seat

**A one-slot team**, with a server-owned seat record in `aiondx-fed.db`. H3 rules out an ordinary chat. The `extra` field can't be the
proof that a chat is a seat, because a client can write to it.

**It must not have a lead's powers.** Local code sees the one slot as a lead. The check is per team, before any role lookup:
- the tool list and `dispatch_tool` offer only the seat tools (§4);
- `lifecycle_guard` refuses its runtime token on every lifecycle route;
- its first prompt says it's a member of a team on another PC, and that home's messages aren't from its user.

**Mode.** Today, a first launch writes the backend's full-auto mode over whatever was stored, so an asking mode chosen at accept
would be lost. The seat's mode has to be passed into that launch step. Before each delivery the live mode must be the one accepted, or
one that asks. If it is anything else, blank or unknown, the mail waits.

**Options route** (`/seat-requests/{id}/options`): built from the assistant catalog and `mode_asks`, as the addendum says. I haven't yet
found one source that lists every backend's modes before launch. Where there's none, the option shows the backend's default with
`asks: false`.

## 4. What crosses the wire

| Kind | Direction | How | Body |
|---|---|---|---|
| `member.seat` (new) | both | queued | `op`: request, accept, decline, end, state |
| `member.deliver` | home to host | queued | `mailId`, `type` (message, task, notice), text |
| `member.tool` | host to home | queued | `send {text}` or `task {taskId, status}` |
| `member.query` (new) | host to home | live answer | `tasks {}` |

`member.query` is separate because Bridge's interfaces treat queued envelopes and live questions as different handlers. If home is
offline, `send` and `task` queue and the agent is told so. `tasks` fails with a clear message.

**Rules for the member's calls**
- They're a closed set of types with unknown fields refused, and never enter `dispatch_tool`, whose tools are
  made for local members.
- The slot comes from the seat record, matched on person, instance, seat and `sender.slot`. It never comes from the body.
- `send` goes to the lead only.
- `task` changes only the status, only on its own tasks, and only to `in_progress` or `completed`. A completed task stays completed. The
  owner and current status are checked in the same SQL update, so a reassignment can't race it.

**What reaches the lead.** `send` becomes remote mail from that PC, showing the member's name. So does a one-line fixed notice for each of
these:
- the member completed a task;
- it finished a turn without sending anything.

A remote completion doesn't directly wake the owners of tasks it unblocks; the lead does that. This keeps every wake a peer can cause
behind the core-0042 gate, the budgets and revocation.

**Mail to the member**
- Only the lead's messages and task assignments are sent. All of it passes through one function, so ask-first shows exactly what goes out.
- The composed wake prompt is never sent, because it carries the whole board.
- Messages with files are refused, with an explanation (FED-8).
- `*` skips members hosted by another person, and says so. An error from a proxy never stops a broadcast to local members.

## 5. No lost or repeated mail

The team database and `aiondx-fed.db` can't commit together, so each step is recorded and can be repeated.

**Home to host.** The mailbox row is the source of truth. A `seat_mail` row maps it to the envelope that carries it.

| Outcome | What happens |
|---|---|
| Host offline | The row stays unread and nothing is queued, so the 24-hour limit doesn't start |
| Delivered | The row is marked read |
| Expired, or refused for a temporary reason | Sent again later with a new `msgId` and the same `mailId` |
| Declined by a person | The lead gets a notice, and the 5-minute repeat check forgets the message |

- The host removes duplicates by seat and `mailId`, because a resend has a new `msgId`.
- A scan at start-up, on reconnect and on resume finds unread mail that isn't in flight. It works with no team session open. It must not
  call `ensure_session`, which would start home's lead.
- The repeat check records a message for a proxy only once it's stored. Today it records first, so a failed send makes the lead's retry
  report "already delivered".

**Host to home.** `receive_in` only records the call. `drive` carries it out and stores the result by person, instance and `msgId`, so a
repeat returns the first result. If a task update can't be applied, the member gets a `notice`.

## 6. Lifecycle

1. **Request.** Home's user asks. The request is kept as a seat record and expires after 24 hours. No slot exists yet.
2. **Accept.** The host's user picks the assistant, folder and mode. The host creates its team, then home creates the slot and stub and
   emits `team.agentSpawned`. The usual "read your mailbox" welcome isn't sent.
3. **Live.** The host reports `working` or `idle` for display. That alone never wakes the lead.
4. **Offline or asleep.** The slot shows dormant and mail waits. It resumes on reconnect.
5. **Removed by home.** The seat ends at once, without waiting for the host, and `team.agentRemoved` is sent. The host is told when it's
   reachable, and any later call from that seat is refused.
6. **Ended by the host, unpaired, blocked or revoked.** The slot shows `lost` and stays until the user removes it. The lead's notice waits
   for its next wake, so a peer can't start a turn by leaving.

At any ending:
- the seat is marked ended in the same transaction as the cause, and every call and turn start checks that mark, so access stops
  before the cleanup finishes;
- on the host, a running turn is cancelled and waiting mail is discarded; the chat and folder stay with the host's owner;
- home withdraws only that seat's messages, by id. Discarding everything from that PC would also drop its ordinary mail and its other
  seats' mail.

Deleting, dissolving or archiving either team also ends the seat, as does deleting either chat.

## 7. How R3-3 applies

| Where | Own PCs | Another person |
|---|---|---|
| Home: the member's mail wakes the lead | Always | Only while home's own members all ask first |
| Home: the lead is on quiet | Not held | Waits |
| Host: home's mail wakes the seat | In the accepted mode | In the accepted mode; the default is one that asks |
| Status older than 7 days (R3-5) | Refused | Refused |

**A gap for the user (D3).** Teams start in full-auto mode, and `member.seat` can't carry `wakeInBypass`. As written, another person's member
could never wake the lead of a default team.

**One residual risk to add to the contract:** home's lead can pass a third person's text on to a hosted member. The host sees it as coming
from home's lead, so the host's chosen mode is the real protection.

## 8. Work split and tests

| Who | What |
|---|---|
| Shared Teams | Team crate, both sides; `members.rs` and migrations 0020+ in the federation crate (D8) |
| Voice Core | The two new kinds and their test vectors; a `Member` kind in `RemoteKind` |
| Bridge/API | A member kind in `AskKind` and `MailKind`; `member.*` grants; registering the handler |
| Voice UI | Seat dialogs, proxy column with no composer, seat state |
| QA | Live run: one turn on each side, then host offline and back |

**Also needed from the API:** a list of a team's seats that includes pending requests, plus cancel for a request. Today only the host can
list them.

**Build order:** boundary types and kinds; home proxy; member calls; hosted seat; two instances in one process.

**Tests that must fail without their fix:**
- no route or background job starts a process for a proxy slot;
- a text with a special meaning for local members arrives as plain text;
- every local tool name sent as a member call is refused, taken from the real tool list;
- another member's task, or the wrong seat, person or instance, is refused with its exact code;
- a crash at each step of §5 neither loses nor repeats mail;
- the user can change the team's mode while a proxy is dormant;
- a proxy doesn't change `team_guard`;
- a seat accepted in an asking mode first launches in that mode;
- the seat's token is refused on every lifecycle route;
- a revoke between receiving and carrying out a call stops it;
- ending one of two seats on the same host leaves the other's mail alone.

**Logging:** `info` for seat changes, delivery counts and refusals, with ids only. Never message or task text.

## 9. Decisions

| # | Question | Recommendation |
|---|---|---|
| D1 | May the hosted member be a one-slot local team? §3.3 and §4.6 say "an ordinary chat" | Yes. Otherwise P6 waits for H3's origin column |
| D2 | Add `member.seat` and `member.query` to the signed envelope now? | Yes, before release; older builds refuse unknown kinds |
| D3 | May `member.seat` carry `wakeInBypass`? | Ask the user. If yes: off by default, same warning and audit |
| D4 | What may the member read? §3.3 says the board; FED-11 says counts only | Its own tasks in full. The whole board only on the user's own PCs |
| D5 | Who can talk to a remote member? | The lead only, both ways. No typing in its column in v1 |
| D6 | R3-4 asks first for every reply to another person, but a live task read can't wait for a click | Granting the seat covers reading its own tasks. Messages still ask, with "always allow". Ask the user |
| D7 | What ships first? | Seats between the user's own PCs. Refuse seats for other people until D3 and D6 are settled. This assumes both home PCs are paired as the same person |
| D8 | Who writes the federation-side member handler? | Me, in its own file, with Bridge reviewing and registering it |

## 10. What changed from Voice Core's draft

- Mail counts as done when the host has stored it, not when it's sent or waiting in ask-first.
- Proxy slots don't use the event loop at all.
- `member.query` is split from `member.tool`.
- A remote completion wakes only the lead, through the gate.
- No typing in the member's column in v1 (the draft said yes).
- New: the first-launch mode problem, resend and crash rules, the start-up scan, and withdrawal by message id.
