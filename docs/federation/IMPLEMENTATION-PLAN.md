# AionDX federation: implementation plan

The plan of December 14th, 2026, kept for its reasons. **It isn't a description of what was built.** That is in the papers of core-0040 to
core-0062 and app patches 0022, 0023 and 0027-live-connection. One difference matters for safety: the listener never binds all addresses. It listens on
this PC and on the private addresses the user ticks, on port 47840. The relay (P5) isn't built into 0.28.17-beta.

Companion to `CONTRACT.md` rev 3 (FED-1..15 signed off 2026-12-14 at their defaults, R3-1..R3-6 decided in its §13.2). It describes the
build order, the files each phase touches, its tests, its QA live check, and the slices other engineers can take in parallel.

## 0. Order of work and patch numbering

Upstream's last core patch on origin/main 777cfa7 (0.28.9) is **core-0027-files-only-message**. Federation's patches moved to core-0040 and up, clear of upstream's:

| Number | Patch | Phase | Note |
|---|---|---|---|
| core-0028 | `human-only-routes` | before P0 | PR #4, renumbered from core-0024 |
| core-0029 | `message-headers` | before P0 | PR #4, renumbered from core-0025 |
| core-0040 | `secure-channel` | P0 | Extracts the shared channel from core-0016; no behaviour change |
| core-0041 | `federation` | P1–P5 | One patch that grows by phase, with a PATCH.md section per phase, as core-0016 did |
| core-0042 | `remote-sender` | P2 | The `remote:` sender class, wake header and block; extends core-0029 |
| core-0043 | `federated-members` | P6 | Proxy slots in aionui-team |
| app 0022 | `federation-ui` | P1–P6 | Settings → Federation, People, ask-first cards, remote badge |
| app 0023 | `fed-cli` | P2–P3 | `aiondx fed …` in the loop tool's helper |

If upstream adds core patches before a phase lands, renumber before merging. Use the PR #4 method:
- a script that touches only our added lines;
- the series applied to v0.2.2 must match the dev tree.

**Order (the lead, 2026-12-14):**
1. (a) PR #4 renumber onto current upstream (core-0028/0029), plus an audit of upstream core-0024..0027 against the gates;
2. (b) P0;
3. P1;
4. then P2 onward.

Every phase must:
- run cargo with `CARGO_BUILD_JOBS=6` and `--test-threads=4`;
- stay local until the lead says push;
- have its release build go through `tools\build-aioncore.ps1 -Patched -Jobs 6`.

**Dev tree:** a worktree of `upstream-aioncore` at v0.2.2. It holds a baseline commit of core-0001..0029, then one commit per
phase. Exports are `git diff <baseline> HEAD -- <paths>` per patch, as PR #4 does them.

## 1. The QA live check: two instances on one PC, loopback

Most phases need no LAN and no second PC:
- `tools\live-app.js` already launches a built AionDX in a throwaway profile (`--user-data-dir`, `AIONDX_E2E_TEST`), with its own
  debugging port.
- A new `tools\test-live-federation.js` launches **two** of them, A and B, each in its own throwaway profile, with debugging ports
  9561 and 9562.

What the two instances need:
- **Separate federation state.** Each must keep its federation key and DB under its own profile's data folder. P1 checks that
  `<data dir>\aiondx-fed\` follows the profile, the way `aiondx-mobile\` does; this is to be verified, not assumed.
- **Different listener ports.** A test-only `AIONDX_FED_PORT` gives A and B different ports (47820 and 47821). It's honoured only
  with `AIONDX_E2E_TEST=1`, as `AIONDX_MOBILE_BIND` is loopback-only.
- **Loopback addresses.** `AIONDX_FED_BIND=127.0.0.1` keeps both listeners on loopback. The peer filter already allows loopback.
- **Pairing without a human.** Pairing in tests is driven through each window's Settings page with CDP. The SAS is read from both
  pages and compared, then both Confirm buttons are pressed, so the real UI path is the one tested.

Rules for every live check:
- No firewall changes.
- No LAN binding.
- Never touch `%APPDATA%\AionUi` or `%APPDATA%\AionDX`, or the installed app's databases.
- Never kill an AionDX or aioncore process this script didn't start.
- Agent turns cost real usage, so live checks use **one** short agent turn per phase at most. Everything else is checked through
  the admin routes, the DB, and the logs.

Two-PC checks (P5 relay, and a final LAN plus tailnet run) are listed separately and need the user's second PC.

## 2. P0: core-0040-secure-channel (2–3 days) — DONE 2026-12-14

**As built** (`patches/core-0040-secure-channel/PATCH.md`):
- moved: `crypto.rs`, `peer_filter.rs`;
- `protect.rs`: `SecretProtector`, DPAPI, `random_bytes`;
- `replay.rs`: `ReplayWindow`;
- the shared vectors.

**Not moved (narrower than the table below planned):**
- the handshake session store, `HostKey` and `audit.rs`: they stay in the bridge, where they're tied to its wire types;
- `SealedKeyFile`: not built. P1 builds federation's own key file on `protect.rs`, and its KK handshake and audit file on
  `crypto.rs`.

The table below is the original plan.


**Goal:** the bridge's channel code becomes a crate that federation can use too. The bridge's behaviour and wire bytes don't
change.

| File | Change |
|---|---|
| `crates/aionui-secure-channel/` (new) | `Cargo.toml`; `lib.rs`; moved **unchanged** from `aionui-mobile/src`: `crypto.rs` (X25519, HKDF, XChaCha20-Poly1305, SAS, AAD), the handshake and replay-cache parts of `session.rs` (as `handshake.rs` and `replay.rs`), `peer_filter.rs`, `host_key.rs` (generalised: `SealedKeyFile::open_or_create(dir, file_name, purpose)`), and the line-format and rotation half of `audit.rs` (as `audit_file.rs`) |
| `crates/aionui-mobile/` | depends on the new crate; the moved items are re-exported under their old paths, so its call sites and tests change only in `use` lines |
| `crates/aionui-mobile/tests/vectors.rs` + `vectors.json` | unchanged, and still pass. The phone's TypeScript vectors are the proof the wire bytes didn't move |
| `crates/aionui-secure-channel/tests/` | the vector test copied, so the new crate proves itself without the bridge |

- **Domain separation:** new HKDF labels for federation (`"aiondx-fed v1 …"`) live in the federation crate, not here. The bridge's
  labels stay as they are.
- **Tests:**
  - all `aionui-mobile` tests, compared by name against the pre-extraction baseline;
  - the vectors in both crates;
  - `cargo clippy --no-deps -D warnings` on both crates.
- **QA live:** the bridge's pair, handshake, replay and revoke checks, taken from its B0–B11 QA list, on one throwaway
  profile with a loopback phone-simulator client. No federation yet.

## 3. P1: core-0041-federation, identity and pairing (6–8 days)

New crate `crates/aionui-federation/`, following the bridge's layout:

| File | What |
|---|---|
| `keys.rs` | The instance key: an X25519 static key plus an Ed25519 key in `<data dir>\aiondx-fed\instance.key` (sealed with `aionui_secure_channel::protect`). `instanceId` is a stable random 128-bit id (CONTRACT rev 3 §2.1, H2); `keyEpoch` and `keyFingerprint` = base32(SHA-256(x25519Pub ‖ ed25519Pub)[..16]) name the keys. |
| `person.rs` | The person root key (Ed25519, FED-1: only on the first instance, sealed). `personId` is 16 random bytes, base32-lower, chosen once, **not** derived from the root (rev 3.2). The recovery code is the raw 32-byte root key as 24 BIP-39 words with a checksum (`wordlist.rs`); there's no password or encrypted export, and the UI says the words ARE the key and shows them once. |
| `cert.rs` | `InstanceCert` and `Revocation`, canonical JSON (keys sorted, no whitespace, UTF-8), sign and verify; `serial` ordering. Test vectors in `tests/fed_vectors.json` (§7.1). |
| `store.rs` | `aiondx-fed.db` (own SQLite, own migrations): `persons`, `instances` (certs), `peers`, `revocations`, `pair_offers`, `invites`, `grants` (table created now, used from P2), `audit_chain` (P2). |
| `pairing.rs` | QR/code offers: one active, 5 min, locks on first use, `k_pair` = HKDF(X25519(…), "aiondx-fed v1 pair"). The 6-word SAS (word list in `sas_words.rs`, 2048 words, 66 bits shown as 6 words). Both sides must confirm. Same-person pairing signs a new InstanceCert. |
| `session.rs` | KK handshake between instance keys (via `aionui-secure-channel`), 12 h sessions, re-key, the `epk` replay cache. |
| `listener.rs`, `outer.rs` | Listener, off by default. (Planned for all addresses on port 47820; built for chosen private addresses only, on 47840.) Serves only `/api/fed/v1/{hello,pair,session,rpc}`; anything else gets a plain 404, and a non-private peer gets 403 (the bridge's peer filter). `AIONDX_FED_PORT` / `AIONDX_FED_BIND` test overrides (§1). |
| `admin_routes.rs` | `/api/federation/admin/*`, Session/Local only (§7.2): `status`, `settings`, `pair/offer`, `pair/accept`, `pair/{id}` (SAS and state), `pair/{id}/confirm`, `peers`, `peers/{id}` (DELETE = unpair), `instances/{id}/revoke`, `keys/rotate`, `recovery/export`, `recovery/import`. |
| `audit.rs` | `%LOCALAPPDATA%\AionDX\logs\federation.log` through `audit_file.rs`: pairing, confirm, unpair, revoke and rotate events. |
| `service.rs`, `state.rs`, `lib.rs`, `routes.rs` | The usual domain-crate layout (AGENTS.md). Assembly in `aionui-app` `build_federation_state()`. |
| `aionui-auth/src/human_only.rs` (core-0028) | `/api/federation/admin/*` refuses runtime tokens. The same rule as `/api/mobile/admin/*`, and a test. |

App 0022 `federation-ui`, P1 part:
- Settings → Federation: switch on or off; this PC's name, instanceId and person;
- "Pair with a PC": show a QR or code, or enter one;
- the SAS screen with Confirm and Cancel;
- the peers list with Unpair;
- "Revoke one of my PCs";
- recovery export.

Tests:

| Kind | What |
|---|---|
| Unit | Key create, reload and corrupt-file refusal; cert sign and verify, plus tampered and expired certs; revocation ordering; SAS words; offer expiry and lock; the KK handshake and replay; the peer filter on the listener |
| e2e (`tests/pairing_e2e.rs`) | Two `FederationService`s in one process over real loopback sockets: pair → SAS equal → both confirm → peers listed both sides; one side cancels → nothing stored; a third party reusing an offer is refused; same-person pairing → the new cert verifies at a third peer; revoke → refused on the next handshake |
| Gate | The middleware test: a runtime token gets 403 on every `/api/federation/admin/*` route; the session gets 200 |

QA live (two profiles, loopback, `tools\test-live-federation.js p1`):
1. Pair A↔B through both Settings pages and compare the SAS shown on each.
2. Restart B and check the peer persists and the handshake re-establishes.
3. Unpair on A and check B's next handshake is refused.
4. Check that a runtime-token call to the admin routes from an agent shell in A gets 403. Use a scripted `curl` with the
   conversation's token; no agent turn is needed.
5. Check `federation.log` holds the events and no keys.

## 4. P2: messaging (a), core-0041 + core-0042-remote-sender + app 0023 (5–6 days)

- **core-0041:**
  - `grants.rs`: CRUD plus a check that takes `(peerPerson, peerInstance, capability, scope)`.
  - `budget.rs`: the FED-7 limits, per peer person, in memory with a DB high-water mark.
  - `envelope.rs`: canonical JSON, Ed25519 signature, `msgId` as ULID, ±10 min clock window, `ttl`.
  - `outbox.rs`: durable, with backoff and expiry notices.
  - `router.rs`: the eight-step check in CONTRACT §4.2, then delivery.
  - `askfirst.rs`: the waiting-on-human queue, the sage contract's queue shape, local until sage lands.
  - Agent route `POST /api/federation/v1/send`, for runtime tokens. It checks that the caller's conversation is a team lead (or a
    named member) holding `msg.out`.
  - Admin routes for grants, budgets, and ask-first decisions.
- **core-0042 `remote-sender`:**
  - mailbox `from_agent_id = "remote:<personId>/<instanceId>"`;
  - `prompts::sender_label` gets the remote case;
  - `build_remote_message_block` with `[[AION_REMOTE_MESSAGE]]`;
  - `extra.federation` on delivered messages;
  - remote mail never releases a hold (core-0026) and is never handed into a running turn (core-0010/0018 paths skip `remote:`).
- **app 0023 `fed-cli`:** `aiondx fed peers | send <address> <text> | inbox`.
- **app 0022:** a grants editor, budgets, the ask-first cards, and a remote badge on remote messages.

**Tests:**
- grants and budget units;
- envelope vectors;
- the router's refusal codes (`not_granted`, `budget`, `declined`, `revoked`, replayed, stale);
- an e2e A→B message landing in B's team lead mailbox as `remote:`, with the right header and block;
- a forged header in the body stays quoted;
- a held member stays held;
- B's outbox keeps the message across B being offline and delivers it on reconnect;
- the core-0024 resume hook flushes it.

**QA live:**
1. Grant A's lead `msg.out` and B `msg.in`.
2. One agent turn: A's lead runs `aiondx fed send`.
3. On B, check the mailbox row, the wake text, and the badge in the window.
4. Check that without the grant the send is refused with `not_granted`.
5. Check the budget trips at its limit, using a scripted loop through the admin test hook, not agent turns.

## 5. P3: handoffs (c) (4–5 days)

- `handoff.rs`: the state machine in CONTRACT §4.4, and service-team designation (an admin route).
- On accept, a task on B's service team board with `handoffId`.
- `handoff.result` goes back to A's lead mailbox.
- `aiondx fed handoff <service> <title> <brief>` and `aiondx fed handoff status`.
- UI: handoff rows on the team page; the ask-first card for inbound requests.

**Tests:**
- the state machine (every transition, cancel from either side, expiry);
- the result size cap;
- an e2e covering request, accept, result, and decline.

**QA live:** A hands off to B's service team. With ask-first on, B's card is approved through the UI. B's lead completes it in one
short agent turn, and the result arrives at A.

## 6. P4: one view (d) (3–4 days)

- `snapshot.rs`, `view.query` and `view.snapshot`: the contents listed in CONTRACT §5, and nothing more. A test asserts that no
  body, path or usage field exists in the type.
- `steer`: one labelled message to the lead, needing the grant.
- UI: Settings → People, with persons, instances, presence and shared teams.

**Tests:** the snapshot shape; rate limit; a refusal without `view`; steer gated.

**QA live:** A's People page shows B's shared team live. Unsharing it removes it on A's next refresh.

## 7. P5: relay and invites (4–6 days; needs FED-13 phase 5, the user self-hosts)

- `crates/aiondx-relay/`: a standalone binary. A WebSocket per instance, mailbox id = HMAC(instance key, "relay"),
  store-and-forward for up to 7 days, ciphertext only. No accounts; per-mailbox quotas.
- Federation side:
  - `transport_relay.rs`;
  - address order direct → tailnet → relay;
  - invite codes (`invite.rs`: 128-bit, single use, 24 h, FED-2).

**Tests:** the relay never sees plaintext (a test inspects stored frames); an e2e with A and B through a local relay process.

**QA:**
- live on one PC through a loopback relay;
- **two-PC check** through the user's relay or tailnet.

## 8. P6: shared teams (b), core-0043-federated-members (8–10 days)

- aionui-team:
  - a `remote` backend for proxy slots (no process);
  - attach, deliver and dormancy through a `FederatedMemberPort`;
  - a `member.tool` allowlist (send message, read board, update own tasks);
  - the lead is always local (FED-10).
- Federation: `member.seat` and `member.host` grants; `member.deliver` and `member.tool` envelopes. The host side creates the
  member's chat with the host's chosen backend, model and folder.

**Tests:**
- proxy-slot lifecycle and dormancy when the host is offline;
- a refused lifecycle tool from a remote member;
- the full loop: lead → remote member → task update back.

**QA live:** A's team gets a member hosted by B, using one turn on each side. B going offline makes the member dormant on A, and it
resumes when B returns.

## 9. Work that can run in parallel, and the interfaces it needs

As with the bridge (Voice Core and Voice UI took slices), these parts depend only on the specs below, not on each other's code.

| Slice | Who (suggested) | Starts after | Depends on |
|---|---|---|---|
| S1: cert, revocation and envelope canonical JSON + vectors (`cert.rs`, `envelope.rs` pure parts) | Voice Core Engineer | P0 | §9.1 |
| S2: Settings → Federation and People UI against a mock admin API | Voice UI Engineer | now (docs) | §9.2 |
| S3: `tools\test-live-federation.js` (two profiles, CDP pairing, phase steps) | QA Build Engineer | P0 | §1, §9.2 |
| S4: `aiondx-relay` binary | Voice Core Engineer | P1 | §9.4 |
| S5: `aiondx fed` CLI | any | P1 | §9.3 |
| Core: keys, store, pairing, sessions, router, outbox, remote-sender, members | Bridge/API Engineer | — | — |

### 9.1 Canonical JSON, certificates and envelopes (S1)

**Canonical JSON** (everything signed is serialized this way):
- UTF-8;
- object keys sorted by code point;
- no insignificant whitespace;
- integers only (no floats);
- strings as serde_json writes them;
- absent fields omitted, never `null`.

**Signature:** `sig = base64url(Ed25519(sign_key, "aiondx-fed v1 " + type + "\n" + canonical_json(payload)))`. Types are exactly `cert`,
`revocation`, `envelope`, `transition` and `status` (CONTRACT rev 3.2); anything else is rejected. `personId` is 16 random
bytes, base32-lower, not derived from the root key.

**Shapes:**

```
InstanceCert { personId, instanceId, keyEpoch, keyFingerprint, x25519Pub, ed25519Pub, label, notBefore, notAfter?, serial }  // person key
Revocation   { personId, instanceId, serial, reason: "lost"|"stolen"|"retired", ts }   // person key; kills EVERY cert of instanceId
Transition   { personId, instanceId, fromDigest, fromEpoch, toDigest, toEpoch, ts }    // person key (rev 3, replaces Handover)
PersonStatus { personId, seq, revoked: [instanceId], blocked?, issuedAt }              // person key; monotonic seq (rev 3, H5)
Envelope     { v:1, msgId, kind, from:{personId,instanceId,sender:{kind,label,slot?}}, to:{personId,instanceId,kind,id},
               inReplyTo?, handoffId?, ts, ttlSec, body }                              // sender instance key; kinds include steer
```

- Encoding: base64url without padding for keys; `ts` in Unix milliseconds; `personId` and `instanceId` as base32 lowercase, no
  padding.
- Deliverable: Rust functions plus `tests/fed_vectors.json`, at least 12 cases, including tampered and wrong-type ones.
- Rev 3 changes to S1's 9938672e (CONTRACT §13.4):
  - the shapes above;
  - unknown fields refused on everything signed;
  - `verify_strict` and weak-key refusal;
  - canonical address and ULID validation;
  - vectors for key order, Unicode, integer edges, transition, status, and an old serial after a revocation.

### 9.2 Admin API (S2, S3)

These are Session/Local only. Every answer is wrapped in `ApiResponse<T>`.

| Route | Request | Answer |
|---|---|---|
| `GET /api/federation/admin/status` | — | `{enabled, instance:{id,label,personId,isPersonKeyHolder}, listener:{port,bound,addresses[]}, peers:n}` |
| `PUT /api/federation/admin/settings` | `{enabled?, label?, port?, extraBinds?[]}` | status |
| `POST …/pair/offer` | `{}` | `{offerId, code, qrPayload: "aiondx-fed://pair?…", expiresAt}`. The offer side then polls `GET …/pair/{offerId}` |
| `POST …/pair/accept` | `{code}` | `{pairId}` |
| `GET …/pair/{id}` | — | `{state:"waiting"|"sas"|"confirmed"|"cancelled"|"expired", sasWords?[6], peer?:{personId,label,samePerson}}` |
| `POST …/pair/{id}/confirm` / `…/cancel` | `{}` | pair state plus `{localConfirmed, peerConfirmed}` |
| `GET …/peers` | — | `[{instanceId, personId, personLabel, label, samePerson, presence, lastSeen, grants:n}]` |
| `DELETE …/peers/{instanceId}` | — | `{unpaired:true}` |
| `POST …/instances/{id}/revoke` | `{reason}` | `{revoked:true}` (person-key holder only) |
| `POST …/recovery/export` | `{}` | `{words: [24]}` |
| `POST …/keys/rotate` | `{}` | status (manual rotation only until R3-2 is decided) |
| `POST …/persons/{personId}/block` / `…/unblock` (rev 3, H1) | `{}` | `{blocked}` |
| `POST …/instances/{instanceId}/activate` (rev 3, R3-1, if agreed) | `{}` | peer row |
| `GET …/grants?person=<personId>` (P2) | — | `[{id, peerPerson, peerInstance?, capability, scope: "all" \| [teamId], askFirst, expiresAt?}]` |
| `PUT …/grants` (P2) | `{peerPerson, grants: [...]}`: replaces that person's whole set; the capability carries the direction | grants |
| `GET …/budgets/{personId}`, `PUT …/budgets/{personId}` (P2) | `{limits}` | `{personId, limits:{msgPerMin, msgPerDay, wakesPerHour, bodyKiB, openHandoffsPerService}, used:{msgMin, msgDay, wakesHour, openHandoffs}}` |
| `GET …/askfirst`, `POST …/askfirst/{id}` (P2) | `{decision:"once"\|"always"\|"decline"}` | `[{id, kind, peer:{personId, personLabel, instanceId, label}, team:{id, name}, title?, body, bytes, createdAt, expiresAt}]`. `body` is the **full** outgoing payload, shown in full before the owner decides (the lead, 2026-12-14): up to 64 KiB for a message or brief, up to 256 KiB for a handoff result (CONTRACT rev 3.3 §3.2), so what's approved is exactly what's sent. "Always" turns `askFirst` off on that one grant. Items expire after 24 h; at most 50 pending per person (rev 3, M5) |
| `GET …/people` (P4) | — | `{fetchedAt, persons:[{personId, label, samePerson, instances:[{instanceId, label, presence, lastSeen, viewDenied, teams:[{name, lastActivity, members:[{name, state, backend}], tasks:[{subject, state, owner}] or taskCounts:{pending, in_progress, completed}}]}]}]}`. The `taskCounts` form is used for other persons if R3-6 is agreed |

State values:
- `presence`: `online | idle | dormant | asleep | offline` (CONTRACT §4.5);
- member `state`: `working | idle | dormant | failed`;
- task `state`: AionCore's `pending | in_progress | completed`.

Voice UI's slice S2 (branch `federation-ui`, 33e2aa0) proposed these shapes in its PATCH.md "Spec gaps", and they're adopted
as proposed, plus the rev-3 additions (block, activate, `taskCounts`). The internet invite route comes in P5.

The UI can build against a mock of this table from day one (S2). For events, the app gets `federation.pairStateChanged`,
`federation.peerPresence` and `federation.askFirstAdded` as WebSocket events (`domain.camelCaseAction`).

### 9.3 CLI (S5)

The commands are `aiondx fed peers` / `send <address> <text>` / `handoff <service> <title> [--brief-file F]` /
`handoff status [id]`. They call `/api/federation/v1/*` with the conversation's runtime token. The CLI prints the refusal code on
failure and exits non-zero. It never reads `aiondx-fed.db`.

### 9.4 Relay protocol (S4)

- **Connect:** `GET /v1/ws?mb=<mailboxId>` with a challenge-response that proves the client holds the key behind `mailboxId`.
- **Frames:** binary `{to: mailboxId, id, bytes}`.
- **Store:** the relay holds frames for offline mailboxes for at most 7 days and 64 MiB per mailbox, and delivers them in order.
- **What it never sees:** plaintext, instance ids or person ids.

## 10. Risks to watch

- **The bridge's wire bytes in P0:** the vectors guard them, but the phone app must also be re-checked once (the bridge's pairing and session QA).
- **Upstream racing our numbers:** renumber per the PR #4 method before each merge.
- **DPAPI and two profiles under one Windows user:** both work, but this proves nothing about separation between users. A two-user
  check is in the P5 two-PC run.
- **Usage:** live checks are capped at one or two agent turns per phase (§1).
