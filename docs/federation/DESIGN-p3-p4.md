# P3 handoffs and P4 People in core-0041

Design for review, December 21, 2026. The governing documents are
[CONTRACT](CONTRACT.md) §§3–5 and 13, [IMPLEMENTATION-PLAN](IMPLEMENTATION-PLAN.md) §§5, 6 and 9.2,
and [the admin addendum](ADMIN-API-ADDENDUM-1.md). This describes the intended integration.

## Boundaries

- `aionui-federation` owns `handoff` (state, services, correlation and receipts), `view` (snapshot projection,
  query correlation, People and steer) and `handoff_routes` (HTTP). The desktop admin routes use the owner,
  human-client, CSRF and no-store gates. Only a runtime token for the owner's lead conversation with a current
  grant can use `/api/federation/v1/handoffs`. A list or lookup is scoped to that conversation.
- P2 owns authenticated transport, signing and verification, replay detection, the grant and budget checks,
  full-payload ask-first cards, outbox retries, dispatch checks and audit. Verify the sender and recipient against
  the session before interpreting any action. Reject unknown fields, unsolicited replies and unsupported actions.
  Recheck grants, block, revocation, expiry and the seven-day status bound for handoffs and steer when dispatching.
  Audit ids, kind, direction, byte count and outcome. Keep payloads out of logs.
- Only core-0042 can put remote input in front of a lead. It identifies the peer by person and instance. A handoff
  request uses `handoff.in`, a returning result uses the requester's `handoff.out`, and steer uses `steer`.
  Each requires its own applicable grant. For another person, an unguarded team waits unless **that grant**
  has `wakeInBypass`. Quiet still holds the mail. The shared gate also covers hold, pause, stop, budget and
  ask-first. Never release a hold, inject a running turn, or deliver to an ordinary chat.

## P3

1. The lead sends a canonical `fed:<person>/<instance>/service/<team>` address, title and brief (up to 64 KiB).
   A new offer binds the handoff id and request message id to both people, instances and teams, the initiating
   conversation, direction and deadline. Keep signed handoff envelopes in the federation database on both sides.
2. The recipient must have designated that team as a service **and** granted the sender access to it.
   Limit open requests per person and service, including pending approvals. Ask-first can leave an offer pending.
   A refusal never creates a task. Every reply names the original request and must match the stored endpoints,
   target, direction, action and current state. A retry must never create another task, decision or delivery.
3. On acceptance create one unassigned board task with a server-written subject, a local task id, the handoff id
   and source address in metadata, and an empty description. The board is visible to local agents outside the
   remote dispatch gate. Keep the peer's title and brief out of it. Deliver them only through the labelled remote
   request, with the task id. Match future updates by the durable local task binding, never by editable task text.
4. A task in progress advances the service side to running. A completed task finishes the local work.
   The team's `team_task_update` has no result parameter (`aionui-team/src/mcp/tools.rs`, `TaskUpdateInput`).
   Use the explicit description supplied on completion as result text, or the fixed text `Completed` when absent.
   Reject results over 256 KiB of UTF-8. Never infer an answer from a conversation, task notes, logs or files.
   Apply outbound review to the full result before sending. Deliver it to the requesting lead as one remote
   message identified by the original title and handoff id. Delivery can be queued independently of completion.
5. Either side can cancel an open handoff. Retire pending approvals and queued work for that handoff, including
   unread mail. A declined, cancelled, expired or finished handoff cannot be revived by a late approval, board
   update or wire reply. Expiry checks run on access and in background work, including after a restart.

## P4

- A People refresh groups trusted peer metadata by person, then instance. A `view.query` opens a short-lived
  request bound to its message id, both endpoints and target. Accept a `view.snapshot` only once against it.
  Keep the peer listed when sharing stops, clear the teams on denial or expiry, and avoid durable snapshot caches.
- Evaluate `view` on the serving PC for each local team. At most one snapshot per peer person per ten seconds,
  and at most 64 KiB per snapshot. Project only team id for routing, name, last activity, and member name, state
  and backend label. Other people receive counts by state only. The owner's own PCs may also see task subjects,
  states and owners. Exclude deleted tasks, bodies, descriptions, paths, model/account data, token and usage data.
  Use closed types for both sending and receiving.
- A human may send one steering message (64 KiB) to a remote lead. Resolve a single unambiguous target and check
  the receiving team's `steer` grant separately from `view`. A conversation target must resolve to a team lead.
  The peer PC's assertion of human authorship confers no authority on the receiving PC.

## Verification

Exercise accepted, declined, expired and cancelled requests in both directions. Test duplicate and forged
correlations, stale approvals, cross-conversation reads, result limits including multibyte text, task binding,
and restart recovery. Verify the snapshot's exact keys, per-person throttle, size limit, unsharing and cross-person
redaction. Check agent access to admin routes, steer without a grant, bypass and quiet. The two-instance live
checks are in `tools/fed-live/phases.js` on the QA branch and run in disposable profiles.
