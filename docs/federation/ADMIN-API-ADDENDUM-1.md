# Admin API addendum 1 (December 21st, 2026; lead): additions to IMPLEMENTATION-PLAN §9.2

These answer the UI lane's questions. Every route is still Session/Local only (core-0028's human-only gate and admin_guard), and every answer is still wrapped in `ApiResponse<T>`. Bridge/API implements them in core-0041 (core-0043 for P6). Changes to this file go through the lead so the UI, CLI and QA lanes stay in step.

## P1

1. `GET /api/federation/admin/peers` rows gain:
   - `status: "pending" | "active" | "suspended" | "revoked"` (R3-1: new devices start pending);
   - `blocked: boolean` (H1b, a blocked person);
   - `personId` and `personLabel`.
2. `GET /api/federation/admin/status` echoes `extraBinds: string[]`, as saved by settings.

## P2: messages

3. Remote origin, both forms:
   - The mailbox row: `from_agent_id = "remote:<personId>/<instanceId>"` (core-0042 remote-sender). The page already gets mailbox rows through the team routes.
   - Message rows: `extra.federation = { msgId, peer: { instanceId, label, personId, personLabel } }`. The badge keys on `extra.federation`, so the label never needs a second lookup.
4. `GET /api/federation/admin/outbox` returns `[{ msgId, kind: "message"|"handoff"|"result"|"steer", peer: {instanceId,label}, teamId?, state: "queued"|"sending"|"delivered"|"expired"|"failed", nextTryAt?, expiresAt, createdAt }]`, and `POST /api/federation/admin/outbox/{msgId}/cancel` cancels one.

## P3: handoffs

5. Handoff routes:
   - `GET /api/federation/admin/handoffs?team=<teamId>` returns `[{ handoffId, direction: "out"|"in", peer: {instanceId,label}, teamId, serviceTeam: boolean, title, state: "offered"|"accepted"|"running"|"done"|"declined"|"cancelled"|"expired", deadline, createdAt, resultBytes? }]`.
   - `POST /api/federation/admin/handoffs/{handoffId}/cancel`.
   - `PUT /api/federation/admin/service-teams` with `{ teamIds: string[] }` replaces the list. `GET` returns it.

## P4: one view

6. `POST /api/federation/admin/steer` with `{ peer: instanceId, teamId?, conversationId?, text }` sends a steering message, kind `steer` from S1 rev-3. It is human-only like the rest; agents never steer.
   Supply at most one target. A conversation must belong to a team lead. With neither id the receiving PC
   must find exactly one team eligible under its steer grants. Its wire target is `service/steer`.
   People uses `service/view` for both the query and the snapshot. Both names are reserved under CONTRACT §1
   and cannot be used as team ids.

## P6: shared teams (draft; Bridge/API may refine it in the core-0043 design, and tells the lead first)

7. Shared-team routes:
   - Home side (the team's owner): `POST /api/federation/admin/teams/{teamId}/remote-members` with `{ peer: instanceId, name, role?, wanted: { backend?, model? } }` returns `{ seatRequestId, state: "requested" }`. `DELETE /api/federation/admin/teams/{teamId}/remote-members/{slotId}` removes one.
   - Host side (the PC that runs the member):
     - `GET /api/federation/admin/seat-requests` returns `[{ seatRequestId, peer, teamName, memberName, wanted, createdAt, expiresAt }]`;
     - `POST /api/federation/admin/seat-requests/{id}/accept` with `{ backend, model, folder }`;
     - `POST /api/federation/admin/seat-requests/{id}/decline`.
   - Proxy slot state: team member rows (the normal team routes) gain `remote: { peer: {instanceId,label}, state: "requested"|"connecting"|"live"|"asleep"|"lost", lastSeenAt }`.

## Agent routes, `/api/federation/v1/*` (added December 21st, 2026; for S5 / app 0023 fed-cli)

These are runtime-token routes for agents. Each is checked against the calling conversation's grants (CONTRACT msg.out) and is never a way into admin data. Bridge/API implements them in core-0041; handoffs come with P3.

- `GET /v1/status` returns `{ enabled, label, grantCount }`.
- `GET /v1/peers` returns `[{ instanceId, personId, personLabel, label, presence, sendTo: ["fed:…"] }]`: only the peers and addresses this conversation's grants allow.
- `POST /v1/send` takes `{ to: "fed:…", text, inReplyTo? }` and returns `{ msgId, state: "queued"|"awaiting_approval", askFirstId? }`. Refusals are ErrorResponse codes: `not_granted`, `not_lead`, `budget`, `revoked`, `blocked`, `bad_address`, `too_large`, `declined`. `inReplyTo` is accepted only for a msgId that this conversation actually received, and the reply then goes to that message's sender.
- `GET /v1/outbox[?msgId=]` lists this conversation's own sends with their state.
- `GET /v1/inbox?limit=N` returns the remote messages delivered to this conversation: `[{ msgId, from: "fed:…", label, text, ts }]`.
- P3: `POST /v1/handoffs` takes `{ service, title, brief }`. `GET /v1/handoffs[/{id}]` lists this conversation's own handoffs.

Outbox cancel, steer, pairing, grants, block and seats are human actions, so they stay in the admin API and the UI; the CLI has none of them. On a 403 HUMAN_ONLY_ROUTE the CLI says it is a human-only action for Settings → Federation and exits 3, and it never retries with another credential.

## Amendments (December 21st, 2026, lead, after the QA harness)

- **Default federation port: 47840**, not 47820. The installed Stream Deck helper (aiondx-streamdeck.exe) already listens on 127.0.0.1:47820 and :47821. Tests use 47840 and 47841, and `AIONDX_FED_PORT` still overrides the default in tests.
- **Grants:** `scope` is an array of team ids. Capabilities are the full CONTRACT §3.1 set: `msg.in`, `msg.out`, `handoff.in`, `handoff.out`, `view`, `steer`, `member.host` and `member.seat`. An unknown name is rejected with `bad_capability`.
- **Handoffs:** `POST /v1/handoffs` returns `{ handoffId, state, askFirstId? }`. While a card asks this PC's user first, `state` is `awaiting_approval` and `askFirstId` names the card; otherwise `state` is `offered`. `GET /v1/handoffs` answers the same way for the agent's own handoffs. The ask-first card `kind` is `"message"` or `"handoff"`. When the receiving side marks the handoff's task completed (team_task_update), the handoff becomes `done` and the result goes back.
- **P6 seat accept** takes `{ assistantId, model?, folder }` instead of `{ backend, model, folder }`. `assistantId` comes from the same assistant catalog that team_spawn_agent uses, so custom ACP agents work, and the backend follows from the assistant.
- **Pairing code:** the core accepts only the full `aiondx-fed://pair?i=&a=&k=` address. The UI accepts that address, trims whitespace, and says so if it gets anything else. There is no bare-code form.
- **`POST /api/federation/admin/pair/accept`** takes `{ code, samePerson?: boolean }`. `samePerson: true` means "this is my own PC" (the same person). The UI shows it as a checkbox, which is off by default.
- **Rename:** `PUT /settings { label }` must actually take effect on a PC that already has an identity. Bridge/API decides how (for example, re-issuing the instance certificate with the new label under the same key and epoch) and makes sure peers see the new label. It must never be silently undone.
- **Recovery import:** Settings → Federation gets "Restore from recovery words", calling the core's existing recovery/import (IMPLEMENTATION-PLAN §3). The 24 words go only to that route. They are never stored, logged, or kept in page state after the call.
- **Additions from Bridge/API (accepted):**
  - `status.instance` adds `personLabel`, `keyEpoch`, `keyFingerprint` and `rotationUnreached`: paired PCs that don't have the latest key rotation yet.
  - Pair views add `error`, `expiresAt` and `peer.instanceLabel`.
  - `extraBinds` is the list of LAN addresses to listen on. Without it, the listener is loopback only. `fe80::` addresses are refused. `status.availableAddresses` lists this PC's eligible addresses, for the UI to offer.
  - `keys/rotate` answers 409 while the last rotation hasn't reached every paired PC.

## core-0042 delivery boundary (December 21st, 2026; Voice Core's proposal, accepted by the lead)

- The new module `aionui-common/src/remote_delivery.rs` holds `RemotePeer`, `RemoteMessage::new` (which validates and cleans), the store/wake/block/verdict types, `trait RemoteTeamDelivery` (`store_remote`, `wake_remote`, `discard_remote`; implemented by aionui-team) and `trait RemoteDispatchGate` (`check_dispatch`; implemented by core-0041). aionui-app wires them together. Remote mail never goes through the existing TeamDelivery path, which stores mail as from `user`. Remote mail is never auto-dispatched by the coordinator's recovery and has batches of its own. A failed remote batch stays unread and never pauses the lead. In v1, only the team lead receives remote mail.
- Decisions:
  1. **Reply address.** S1 adds an optional signed `from.sender.teamId`, with new vectors. Voice Core makes the change before P2, and core-0041 adopts it.
  2. **`ts`, not `createdAt`.** S1 and the plan use `ts`, so CONTRACT §4.1 changes to match.
  3. **Bypass mode (R3-3).** `RemoteTeamDelivery` adds `team_is_guarded(owner, team) -> bool`. The gate refuses with `Wait` while the team runs in a bypass-permissions mode, whatever each backend calls it.
  4. **The `/v1/send` lead check.** `RemoteTeamDelivery` adds `conversation_team_role(owner, conversation_id) -> Option<{ team_id, is_lead }>`.

## R3-3 bypass mode: a per-grant override (the user's decision, December 21st, 2026)

- **By default** (unchanged), mail and handoffs from ANOTHER person are stored but don't wake a team that runs in its backend's full-auto mode (Claude `bypassPermissions`, Codex `agent-full-access`, and so on). Every team starts in that mode. Mail between one person's own PCs is never affected.
- **The override:** a grant can carry `wakeInBypass: true`, meaning "let this person's messages wake this full-auto team anyway".
  - It is per grant, so per person and team. It is off by default and set only through the human-only admin grant route, never through a runtime token.
  - The UI shows it as an unticked checkbox with a plain risk warning: "This team runs without asking. With this on, <person> can make its agents act on this PC without your approval." Turning it on asks for confirmation.
  - Turning it on or off is written to the federation audit log.
  - `RemoteDispatchGate` lets a bypass team wake only when the grant that admitted that message has `wakeInBypass: true`. Everything else stays `Wait`, with the reason "team runs without asking".
- **Revoke or block** also cancels the lead's turn if it is running on that peer's message, and the reason is recorded in the chat.

## Waiting mail and team guard state (December 21st, 2026)

- `GET /api/federation/admin/inbound?team=<teamId>` returns `[{ msgId, teamId, peer: { instanceId, label, personLabel }, receivedAt, waiting: null | "bypass" | "paused" | "held" | "stopped" | "budget" | "askfirst" }]`: inbound remote mail that hasn't been handled yet, with the reason it waits. The page matches these rows to chat bubbles by `msgId`. There is no `waiting` field on message rows, because a stored reason would go stale.
- `GET /api/federation/admin/teams/{teamId}/guard` returns `{ guarded: boolean, mode: string, members: [{ slotId, mode, asks: boolean }] }`. This is core-0042's `team_is_guarded` exposed to the UI, so the page never copies the list of modes.
- Known limit (accepted for now): `extraBinds` holds fixed IP addresses. If DHCP gives a PC a new address, the PC stops listening on the LAN until the new address is chosen in Settings. The two-PC test uses reserved addresses. After P2, Bridge/API makes the binds follow the chosen adapter, not a fixed IP.

## P6 seat mode (December 21st, 2026)

- `POST /admin/seat-requests/{id}/accept` takes `{ assistantId, model?, folder, mode? }`, where `mode` is the backend's own mode id.
- `GET /admin/seat-requests/{id}/options` returns `{ assistants: [{ assistantId, name, backend, models: [...], modes: [{ id, name, asks: boolean }], defaultMode }] }`. The core builds it from the same allow list as `team_is_guarded`, so the page never keeps its own copy.
  - For a seat requested by ANOTHER person, `defaultMode` is an asking mode.
  - When a backend has no asking mode (for example codex or hermes), `defaultMode` is its only mode, with `asks: false`. The dialog then says the agent always runs without asking, and accepting needs an explicit confirmation, the same as choosing a full-auto mode on any backend.
- For a seat requested by one of the user's OWN PCs (the same person), `defaultMode` is the backend's usual default, and there is no warning.
- **wakeInBypass on `handoff.out`:** a handoff RESULT that comes back from another person is admitted by the requesting side's `handoff.out` grant. It wakes a team running in bypass mode only if that grant has `wakeInBypass: true`. So the flag is allowed on `msg.in`, `handoff.in` and `handoff.out`, where on `handoff.out` it covers returning results only. Each change is logged in federation.log with the word `wakeInBypass`.
- **wakeInBypass on `steer`**, following the user's per-person override decision: the flag is also allowed on a `steer` grant, off by default, with the same warning and confirmation. So it is allowed on `msg.in`, `handoff.in`, `handoff.out` (results) and `steer`. Members hosted for another person are governed by the seat's mode chosen at accept, not by this flag.
- **The chat note when a turn is cancelled by a revoke or block** contains the word "revoked", "blocked" or "permission", for example "Stopped: <person>'s permission was revoked".
- **From Bridge/API's batch (accepted):**
  1. `DELETE /admin/peers/{instanceId}` and `POST /admin/instances/{id}/activate` take `?personId=`. If it is missing and two people have a PC with that id, the core answers 409 and changes nothing. The UI always sends it.
  2. Cancelling a pairing that is already confirmed answers 409 (unpair instead), never 200 `confirmed`.
  3. Federation doesn't start in `--local` mode or on a non-loopback host, so its admin routes don't exist there. This is stricter than CONTRACT §3.1's "Session/Local". The desktop runs on loopback with `--identity-mode aionpro`, so it's unaffected. The admin routes refuse a signed-in user who isn't the profile owner.
- **core-0042 additions (accepted):**
  - `team_guard(owner, team) -> TeamGuard { members: [{ slot_id, backend, mode, asks }] }` serves `GET /teams/{id}/guard`.
  - `mode_asks(backend, mode)` is the one allow list, also used for the seat options' `asks`.
  - `lead_block(owner, team)` gives the held, stopped and paused reasons. core-0041 adds bypass, budget and askfirst.
  - core-0041 installs the gate with `with_remote_dispatch_gate`, applies wakeInBypass in its gate, and calls `wake_remote` again whenever what held the mail back changes.
- **Only full asking modes count as guarded for another person's mail.** Edit-without-asking modes (Claude `acceptEdits`, Antigravity `accept-edits`, aionrs `auto_edit`) count as unguarded, because a message could still get files changed without approval. Since core-0052 only Claude's `default` counts as asking. Its `plan` doesn't, because it can switch itself to working without asking once a plan is approved, and aionrs doesn't in any mode. So mail from another person waits there unless the grant has wakeInBypass. Mail between one person's own PCs is unaffected.

## New-PC introduction (DESIGN-new-pc-introduction.md; lead decisions, December 21st, 2026)

1. Other people hear about a person's new PC only when the owner chooses "Tell my contacts", never automatically, because it reveals how many PCs a person has and what they're called. A person's own PCs learn of it automatically, and each one shows it as pending until its owner presses Activate.
2. Not in the first beta: a new PC learning the person's contacts. The new PC pairs with each contact by comparing words, as it does today. The beta builds only the introduction between a person's own PCs.
3. Later, when contact sync is built, the default answer is that every new person is confirmed by comparing words, never on another PC's signed word. The reviewer weighs in before it is built.
- Batch 2 contract additions (accepted): `PairView.replacesPersonKey`, which needs an explicit acknowledgement in confirm, and `status.listener.error`, with `409 NOT_LISTENING`.

## UI gaps found against core 71ba156a (lead decisions, December 21st, 2026)

1. **replacesPersonKey:** confirm takes `{ acknowledgeReplacesPersonKey: true }`. If the pairing view has `replacesPersonKey: true` and confirm doesn't send it, the core answers `409 ACK_REQUIRED` and changes nothing.
2. **Remote badges:** core-0042 (Voice Core) adds `federation?: { msgId, peer: { instanceId, label, personId, personLabel } }` to the core's `MessageResponse` (api-types conversation.rs). It is filled only on remote messages. The page reads `message.federation`. This replaces the earlier `extra.federation`.
3. **Blocked people:** `GET /admin/blocked` returns `[{ personId, personLabel, blockedAt }]`, including people with no PCs left. `DELETE /admin/blocked/{personId}` unblocks. Bridge/API adds both.
4. **`status.listener.error`** is an object, `{ code, message }`, or null.
5. **`grants` in GET peers** is the number of active grants. P2 fills it in; until then it is 0.
6. **P6 proxy slots (core-0043):** on the home side, a remote member is a real team slot with its own local `conversation_id`, a stub conversation that shows that member's remote transcript. The core emits `team.agentSpawned` and `team.agentRemoved` for it, as for a local member, so AionUi's column appears.
7. **Activate** gets a confirmation step that lists the permissions the new PC inherits. This is a deliberate change from CONTRACT H1's "one click"; the security review asked for it.
- **Showing the recovery words again (lead decision, replacing "shown once"):** the key holder may export them again. The export stays human-only, and each one writes a `recoveryWordsShown` audit event, without the words. The UI asks for confirmation every time ("Anyone who sees these words can act as you"). It says plainly that the words can be shown again on this PC, and clears them from the page when the dialog closes.

## Quiet mode holds other people's mail (the user's decision, December 21st, 2026)

- When the team lead is set to "quiet" (upstream core-0036-lead-wake), mail and handoffs from ANOTHER person wait. The waiting reason is `quiet`, shown on `/admin/inbound`. When quiet is turned off, that mail is woken through `wake_remote`. Mail between one person's own PCs is not held by quiet.
- Implementation: core-0042's `lead_block` also reports `Quiet`. core-0041's gate answers `Wait` with the reason `quiet` for another person's message, and calls `wake_remote` again when quiet changes. Remote rows are still never folded into lead-wake's local held batch.

## P3 completion (lead decision, December 21, 2026)

- A service team's board task starts with an empty description. Its subject is written locally and identifies the
  handoff. The peer's title and brief reach the lead only through the gated remote message.
- When `team_task_update` marks the task `completed`, the handoff becomes `done`. An explicit description
  supplied on completion is the result text, up to 256 KiB of UTF-8. Otherwise the result is `Completed`.
  No transcript, unrelated task data or files are sent. Outbound review covers the entire result.
- See [P3 and P4 design](DESIGN-p3-p4.md) for the delivery and permission checks.
- **Guard list, after the core-0042 review:**
  - Claude `dontAsk` counts as UNGUARDED.
  - Antigravity counts as unguarded until the runtime proves its approval hook works.
  - An unknown or blank live mode fails closed, as unguarded.
  - Quiet holds other people's mail and handoffs even with wakeInBypass.

## core-0043 shared teams: lead decisions on DESIGN-core-0043.md (December 21st, 2026)

- **D1, yes:** the hosted member is a one-slot local team on the host, so home's mail arrives as core-0042 remote mail, never as the user's words, and the hosted agent has no lead powers.
- **D2, yes:** S1 gets two signed kinds, `member.seat` (request, accept, decline, end, state) and `member.query` (live task reads), with vectors, BEFORE release, because older builds refuse unknown kinds. Voice Core owns S1.
- **D8, yes:** the federation-side member handler goes in its own file. Bridge/API reviews it and registers it.
- **D3, yes:** following the user's per-person override decision, a `member.seat` grant may carry `wakeInBypass`. It is off by default, with the same warning, confirmation and audit as the other grants. Quiet still holds.
- **D6, yes:** granting a seat also lets that member read its own tasks live. Messages the member sends to another person still go through ask-first.
- **D7:** both own-PC and other-person seats ship. They are tested first between the user's own PCs (same person), then cross-person.
- **D4 and D5:** the note's recommendations are accepted. The member reads what the note lists. Only the lead messages a remote member in v1, with no typing in the member's column.
- **Risk fix accepted:** a member's first launch must not overwrite a seat's chosen mode with full-auto. A test covers it.
- **core-0043 wire (WIRE-core-0043.md), lead decisions:**
  1. `service/seat` is reserved for all member messages, next to `service/view` and `service/steer`. Neither PC addresses the other's teams directly for seats, the host's team id is never sent, and the word is excluded from team ids.
  2. A seat REQUEST needs no grant on the host. It needs only an active, unblocked, non-suspended peer, is limited to a few pending requests per peer (for example 3) with expiry, and is shown to the user as a request to accept or decline. ACCEPT creates the `member.host` grant, scoped to the new one-slot local team made for that seat; that is the local team id once it exists. Decline and expiry leave nothing behind.
  3. If live member questions need a separate answer kind, `member.answer` may be added. Bridge/API decides, and Voice Core adds the vectors.

## Widening a grant needs a fresh confirmation (lead, from the 0022 review, December 21st, 2026)

`PUT /api/federation/admin/grants` takes an optional top-level `confirmWiden: true`. The core compares the new set with the one stored and
answers **409 `CONFIRM_REQUIRED`**, changing nothing, when the new set gives more than the stored one and the field isn't `true`. The error's
details list what widens, as `[{ capability, peerInstance?, what: "capability" | "scope" | "pc" | "expiry" | "askFirst" | "wakeInBypass" }]`.

These widen:
- a capability the person didn't have, for that PC;
- more teams in `scope`, or `"all"` instead of a list;
- more PCs: a further `peerInstance`, or none (every PC of the person) instead of one;
- a later `expiresAt`, or none instead of one;
- `askFirst` from on to off;
- `wakeInBypass` from off to on.

An expired grant counts as absent. Taking something away never needs the field. The page sends `confirmWiden: true` only for the request the
owner has just confirmed, and never remembers it. "Always" on an ask-first card is itself the confirmation for that one grant.
A grant with `peerInstance` is bound to `(peerPerson, peerInstance)`, and so is every seat decision.

`askFirst: true` is refused on `view` (400 `bad_grant`): a view query is answered on the spot, so nobody could approve it in time.

## A confirmation covers exactly what was shown (lead, from the 0022/0023 review, December 21st, 2026)

Where this section and an earlier one differ, this one holds.

**Peers**
- Every `peer` in an answer is `{ instanceId, label, personId, personLabel, samePerson }`. `samePerson` comes from this PC's own pinned identity at the moment of the answer, never from the page's cache.
- Every admin request that names a PC names both ids: `?personId=` when the instance id is in the path, `peer: { personId, instanceId }` in a body (steer, remote-members, seats). With only the instance id, and two people who have a PC with that id, the answer is 409 `AMBIGUOUS_PEER` and nothing changes.

**Grants**
- `GET /admin/grants?person=` answers `{ revision, grants: [...] }`. `PUT /admin/grants` takes `{ peerPerson, revision, grants, confirmWiden? }`. When the stored set has moved on, the answer is 409 `STALE_GRANTS` and nothing changes: the page loads the set again, shows what changed and asks again. "Always" on an ask-first card moves the revision too.
- An entry with a stored grant's `id` changes that grant. One without an `id` is new. A stored grant that is left out is removed, so the page sends back every entry it doesn't show.
- A seat's grants (`member.host` on the PC that runs the member, `member.seat` on the team's own PC) carry `managed: "seat"`. They begin and end with the seat. PUT may change only their `askFirst` and `wakeInBypass`; it never adds one, and leaving one out doesn't remove it.
- `wakeInBypass` is allowed on `msg.in`, `handoff.in`, `handoff.out` (results), `steer` and `member.seat` (what a member on another person's PC sends the lead). Anywhere else: 400 `bad_grant`.
- The audit line of a PUT says what was added, widened, narrowed and removed, by capability and number, without labels or text.

**Seats (core-0043)**
- `GET /admin/seat-requests` rows and `GET /admin/seat-requests/{id}/options` both carry `peer` and `revision`. The revision changes when the request, the peer's certificate or standing, or the offered assistants and modes change.
- Accept takes `{ revision, peer: { personId, instanceId }, assistantId, mode, model?, folder, confirmUnguarded? }`. `mode` is required.
  - 409 `STALE_REQUEST`: the revision or the peer isn't the stored one, or the peer is no longer active and unblocked.
  - 409 `CONFIRM_REQUIRED`: the peer is another person, the mode doesn't ask, and `confirmUnguarded` isn't `true`.
  - 400 `bad_mode`: a mode that wasn't offered.
- Request (`POST teams/{id}/remote-members`) names both ids of the PC and no revision. It is refused when that PC isn't active or its person is blocked. Decline, cancel and end only take something away: they need the exact ids and no revision, work on an outdated page too, do no harm a second time, and never touch another seat.
- The accepted mode stays for the whole life of the seat. Any other mode, a stricter one too, is refused with 409 `HOSTED_MODE` before anything is written or sent to the agent, on the team's route and on the chat's own. Every start of the agent writes the accepted mode again.
- One acceptance is one plan (assistant, model, folder, backend, mode) and one team. After a crash the team is used again only for the same acceptance with the same plan. After a failed acceptance the next one makes a new team, and the old one never gets mail or a grant again. The deadline, the peer and the block list are checked again in the transaction that stores the grant.

**Activate**
- `GET /admin/instances/{id}/activation?personId=` answers `{ revision, peer, keyFingerprint, grants: [...] }`: what activating this PC would give it. `POST /admin/instances/{id}/activate?personId=` takes `{ revision }` and answers 409 `STALE_PREVIEW` when the pending certificate or those grants have changed. Without a complete preview the page keeps Activate disabled and says why.

**Pairing**
- One pair id has one peer and one set of six words, which the core guarantees, so confirm needs no revision. The page enables Confirm only with exactly six words, a peer and an offer that hasn't expired, and starts over when any of them changes.

**Replies**
- `POST /v1/send` with `inReplyTo` needs no `to`. The core finds that message's sender in the calling conversation's own inbox. A `to` that isn't that sender is refused with `reply_mismatch`, and a `msgId` this conversation never received with `bad_address`. The CLI's `reply` sends no address and has no `--to`.

**Credentials stay on this PC**
- The CLI sends its token only to the loopback address it was given, refuses redirects, and after a 401 goes on only when the new identity is for the same user, chat and address. The page sends admin requests with `redirect: "error"`.

**Where a message came from**
- The core writes a remote row's sender name, so a bubble says who sent it even without the page's badge. The badge stays when federation is switched off, and the page shows "checking who sent this" until it knows.

**Order of work**
- P2 comes before the new-PC introduction. The beta may ship without the introduction: a person with three PCs then pairs each pair of them by words, which works today.

**Limits (lead decision, from the batch 2 re-review)**
- The handshake limit counts per PC (person and device). Message, wake and handoff budgets count per person, over all of that person's PCs.
- State and end events of a seat wake nobody. "Finished without sending anything" is only shown.

**Two more rules for grants and cards (from the P2 grants review)**
- A person's grant revision only ever goes up, and it exists before their first grant does. Replacing their person key, unpairing them and blocking them all move it, also when they have no grants. So a save that was confirmed for the old key, or before an unpair, answers 409 `STALE_GRANTS`.
- "Always" covers the grant that was on the card, not whatever that grant has become.
  - `GET /admin/askfirst` rows carry `grantRevision`, and `always: { capability, scope, peerInstance?, expiresAt?, wakeInBypass }`: what "Always" would stop asking about.
  - `POST /admin/askfirst/{id}` with `{ decision: "always", grantRevision }` answers 409 `STALE_GRANTS` when the set has moved on, and the card stays. The check and the change are one transaction.
  - "Once" and "decline" need no revision. "Once" covers exactly the text on the card, and the grant must still stand when it's sent.
- A seat's grant stands for that seat alone. Two seats of the same person, on the same PC, in the same team are still two grants.
  - An edit of a managed grant is compared with that same grant, by its id, never with the nearest one. So an override on one seat can't hide the confirmation the other one needs.
  - A check of `member.host` or `member.seat` names the grant: the caller takes its id from the active seat's own record, and that exact grant must stand, at admission and again at dispatch. There is no "whichever asks least" among seats.
  - The seat's grant id, seat id, peer and local team must all belong to the same seat record. Anything else is `not_granted`.

**What makes a card or an approval out of date** (added after the reviewer read the rules above)
- "Gone" is more than a missing row. A grant is also gone for a card when it has expired, when it no longer covers that card's PC, team or action, or when its seat has ended. Expiry doesn't move a revision, so the time is checked as well.
- Both decisions, "once" and "always", check in their own transaction, and the dispatch checks again:
  - the card is still waiting;
  - the peer is still admitted, with the same key;
  - the grant still stands for exactly this PC, team and action.
- A stale "always" answers 409. It's never turned into a "once".
- The page takes the revision and the terms from the same answer and keeps them together. New terms on screen need a new click. It never puts a newer revision under a prompt that was already shown, and never sends a decision again by itself.
- For a seat's grant, `always` also carries `seat: { seatId, name }`, because two seats can look the same in every other field. The seat id and its active grant are read and checked in one transaction.
- The person's revision also moves when one of their PCs is revoked, with or without grants, and when a seat begins or ends.
- When a PC gets a new key, is unpaired, revoked or blocked, the cards it caused go, and so do approvals that haven't been sent yet. That holds even if a grant for the whole person still stands because of another PC.

**The shape in the code** (settled on the names already built; every module uses these)
- **Revisions.** A person's revision only goes up, and no number is ever used twice for them. Their row is made at the first event or edit and is never deleted, not even by an unpair. 0 means there is no row yet: `GET` answers it for a person this PC doesn't know, and a real row starts at 1. Nothing can be saved or approved with 0; that is a 409 too. The database refuses a number above 2^53 - 1. A page throws away every preview it holds when the core restarts or the profile changes, and loads again.
- **Checks.** `check_in` refuses `member.host` and `member.seat`. `check_grant_in(tx, capability, peer, team_id, grant_id)` checks one named grant. Seats use it at admission, and everything uses it at dispatch. `Need::Grant` has `grant_id: Option<String>`, which a seat must fill in. Both take a real local team id: a service name is resolved first, and an unknown or reserved name is refused, also when the scope is "all".
- **Mail for a lead.** `LeadMail` carries `grant_id` and `expires_at` for every kind of mail, so `FromMember` and `ToMember` need only the `seat_id`. Delivery, wake and retry go by the grant that admitted the mail, never by another one that allows more, and `wakeInBypass` counts only if it's that grant's own. All of it is stored, so it holds after a restart.
- **"Always".** `stop_asking_tx` takes the person, the grant id and the revision the page sent. Out of date is an error that becomes the 409. A card stores no terms of its own, so "Always" works again after a reload.
- **Decisions.** When this PC's account or identity changes, every waiting card and every approval that hasn't been sent ends in that same transaction. Changing back later doesn't bring them back. As a second lock, `decided_in` gets the account and PC identity of this moment, and the handler compares them with what it stored.

**What a card says** (from the P3 and P4 review)
- Every row of `GET /admin/askfirst` has `operation`: `message.in`, `message.out`, `handoff.request.in`, `handoff.request.out`, `handoff.result.out`, `steer.in`, `member.in` or `member.out`. Everything that ends in `.out` leaves this PC when it's approved, and the page says so in its own words.
- Where they apply: `service` (the service the handoff is for), `remoteTeam`, `handoffId` and `deadline`.
- All of these come from the record the decision will act on, never from the peer's text. The peer's title stays a separate field and is shown as remote text.
- The page offers only "Decline" for an operation it doesn't know.

**Handoffs: time and history** (from the same review)
- The deadline is for the work. A result signed before the deadline may arrive until its own 7 days are over. One signed after the deadline is `expired`.
- A cancel takes back what hasn't been sent or started yet, on both PCs: a waiting card, mail that no turn has begun on, and a result that's still queued. What has arrived stays.
- Finished handoffs never stop new ones; only open ones count towards a limit. Beyond the newest 1,000 finished ones for a person, the oldest lose their text and keep title, state, times and receipts.

**Editing grants** (from the P2 review)
- A row whose `peerPerson` isn't the person being edited is refused with `bad_grant`. A new grant for one PC must name a PC of that person that's paired now.
- The log counts bypass switched on and switched off by grant id, for each capability.
- The database itself refuses impossible rows (flags other than 0 and 1, unknown tags or capabilities, a bypass on `view`, a member grant without a seat), and reading one is an error, never a permission.

**The last check is at the seal** (from the early P2 exchange review)
- An envelope is signed once. It's never signed again, not for a retry and not after a key change. When this PC replaces its own key, what hasn't been sent yet ends like after an identity change, and the sender is told, so it can be sent again on purpose.
- Each outgoing envelope is stored with what allowed it: the grant id, the account, this PC's identity and key epoch, the peer (person and PC), and the time it expires. All of that is checked right before every seal, also after a reconnect and on every retry. What no longer passes is settled and never leaves.
- A live answer is checked the same way at its seal, after it has been made: peer, grant, scope, expiry and identity, and for a seat also the active seat and that the task is its own. If anything changed while the answer was being made, nothing is sent.
- What that covers: **who may see what** (peer, grant, scope, expiry, identity, active seat) is checked under the admission lock, at the seal itself. **What the board says** (tasks, their owner, team and member names) is another writer's data. It's read again once, after the answer has been made and right before that check, and a difference means nothing is sent. A board edit in the moment after that is accepted: the answer is then the same as one given a moment earlier, to somebody who was allowed to see it. No lock over the board is needed.
- Every query handler has to say itself whether its answer is still true. There is no default that says yes; a handler without that check isn't registered.
- The handler of a query decides its answer's lifetime and sender fields. A view answer lives 10 seconds, and a `member.answer` carries the seat id and home's team id.

**Cut-offs and delivery**
- When a PC is unpaired, blocked, revoked or gets a new key, when this PC's identity changes, when a seat ends, or when a permission is removed or no longer covers something, everything admitted under it ends for good in that same transaction: waiting mail, cards, approvals, queued envelopes and open queries. Unblocking, pairing again or widening again brings nothing back.
- What has to happen outside the store, taking mail back from the team and cancelling a turn that runs on it, is kept as open work until it's confirmed, also over a restart. It doesn't matter whether the lead had already read the mail.
- An agent sees a message in its inbox, and can reply to it, only after it was delivered to that agent's own chat. While it waits (quiet, unguarded, held, budget), no agent can see its text or the sender's address. The inbox quotes the text as remote text, the same way as the delivery does.
- A person's wake allowance is taken in one step before the wake, and given back if the wake doesn't happen.
- The peer's key is part of what allowed an envelope. The last check runs before every attempt, also when another address of the same peer is tried.

**Two fields the page needs**
- `GET /admin/status` carries `sharedTeams: true` only when shared teams (core-0043) is installed in the core. Without it the page shows nothing of shared teams (the button in the team strip and its text, seat requests, the two member permissions) and calls none of their routes.
- `GET /admin/status` carries `runId`: 16 to 40 letters and digits, random, and no secret. It's new on every start of the core, and whenever the signed-in account, the profile or this PC's own identity changes. Another value, or a 401 or 403 from `status`, means the page throws away everything that's open: previews, cards and dialogs, also shown recovery words and a half-typed Restore.
- Every `managed: "seat"` row in `GET /admin/grants` and in the activation preview carries `seat: { seatId, name }`, the same shape as `always.seat`. The core reads it from the active seat in the same transaction and cleans the name like any label. When no active seat owns the row, `seat` is missing, and the page shows the row but doesn't let it be changed.
- Two seats can have the same name. When two rows or two confirmations would read the same, the page adds the last four characters of the seat id to both.

**Unblocking carries a revision too**
- `POST /admin/persons/{id}/unblock` takes `{ revision }`, and `DELETE /admin/blocked/{personId}` takes `?revision=N`. It's the person's revision from `GET /admin/grants?person=` that was on screen. If it's out of date, missing or 0, the answer is 409 `STALE_GRANTS` and nothing changes.
- `GET /admin/grants?person=` also answers for a blocked person without a paired PC. Blocking somebody makes their row, so there is always a number.
- Unblocking moves the revision, like blocking does. It brings no ended work and no removed permission back.
