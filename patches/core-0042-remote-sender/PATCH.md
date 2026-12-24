# core-0042-remote-sender: another person's message reaches a team's lead as what it is, and only through a check

Patches:
- `0001-remote-sender.patch` applies after core-0001 to core-0036.
- `0002-waiting-mail-rests.patch` is written against the finished core, so it applies near the end, just before core-0067. `patches/core-order.txt`
  has the order. See "Going back to an older version".

The first needs nothing from the federation crate (core-0041), which builds against
it: core-0041's patch must not contain `remote_delivery.rs` or its lines in aionui-common's `lib.rs` and `constants.rs`.
Target: AionCore v0.2.2. Contract: docs/federation CONTRACT.md §4.2, §13.1 (R3-3) and ADMIN-API-ADDENDUM-1.md. No route, no migration.

## Why

A message from another person's PC is text by someone who is not the user. The existing team-message path stores what it is given as from
`user`, starts the lead by itself, retries by itself, and pauses the lead when turns keep failing. None of that may happen for a peer.

## The boundary (`aionui-common/src/remote_delivery.rs`)

`RemoteMessage::new` checks the ids and cleans the text. aionui-team implements `RemoteTeamDelivery` on `TeamSessionService`; core-0041
implements `RemoteDispatchGate`.

| Call | What it does |
|---|---|
| `store_remote` | One unread mailbox row and one bubble for the lead of an active team. The same message again changes nothing. Starts nothing. With `expected_conversation` it writes nothing and answers `LeadChanged` unless that is the lead's chat. |
| `wake_remote` | One turn for this peer's waiting mail, oldest first, up to 64 KiB (always at least one message). Answers `Blocked` when the chat is held, stopped or paused, or its agent can't start. |
| `discard_remote` | For a revoke or a block: marks the peer's unread mail read in all the owner's teams, archived ones too, drops queued work, takes back the leave of a text that isn't sent yet, and ends a turn running on it. `Ok` means no such turn is left (about 30 seconds at worst); after an error, call it again. The chat says "Cancelling" and then, once the turn has ended, "Stopped", with the reason. |
| `team_is_guarded`, `team_guard` | R3-3, see below: yes or no, and member by member for the pages. |
| `lead_block` | Held, stopped, paused or quiet, so the pages can say why mail waits. |
| `RemoteDispatchGate::delivered` | Called once per turn when the mail has reached the lead's agent. An `Allow` alone doesn't mean that. |
| `conversation_team_role` | The team a chat belongs to and whether it's the lead's, for `/v1/send`. |

**What core-0041 has to do**
1. Call `with_remote_dispatch_gate(gate)` on the `TeamSessionService` when the app is assembled. With no gate, all remote mail waits.
2. Call `wake_remote` again whenever something that held mail back may have changed: a grant, a budget, the team's mode, a start of the app,
   the user's next message after a Stop, `left > 0`, a failed turn. Nothing else gives remote mail a turn, on purpose.
3. In the gate, for another person's message: answer `Wait` when `team_is_guarded` is false, unless the grant that admitted the message has
   `wakeInBypass` (msg.in, handoff.in, handoff.out, steer). Mail between one person's own PCs is not affected. The team crate knows neither the
   person nor the grant, so it doesn't apply the rule itself.
4. After an error from `discard_remote`, call it again: other teams were still handled, but a turn may still run or some mail be left.
5. When `lead_block` says `Quiet`, answer `Wait` for other people's mail and handoffs, not for the user's own PCs.

## Rules

- The mailbox sender is `remote:<personId>/<instanceId>` and the row id `fed:<teamId>:<personId>:<instanceId>:<msgId>`, so two people whose
  instances have the same id never share anything. Only `write_remote` makes such rows; every
  other path refuses a sender that starts with `remote:`.
- The wake text has its own header and an `[[AION_REMOTE_MESSAGE]]` block written by the server. It never reads "From `user`", and the body
  is quoted by core-0029's rule.
- A turn on remote mail holds one peer's mail and nothing else.
- The gate is asked before each turn and again before every send in it: a replay and the system's own follow-ups too. No gate, no answer in
  5 seconds or an incomplete answer means the mail waits.
- **The leave goes along with the text** (`SendPermit`). Whatever really hands the text to the agent asks it last, with nothing awaited in
  between: claude, codex and ACP with the pipe in hand, antigravity before it starts the process, Aionrs with the engine in hand and already
  listening for a stop. A withdrawal wins until then.
- **That last question is the whole check again**: the gate (grant, expiry, guard), then Stop, hold and withdrawal. So a mode switch, a grant
  taken away or a grant that ran out after the first answer stops the text, and the mail stays unread. claude marks a switch before it waits for
  the pipe the check holds, and Aionrs' switches wait for the check, so no switch gets in between it and the text. No other backend has a
  mode that counts as asking. The gate has 2 seconds for it, as the agent takes nothing else meanwhile, a Stop included.
  A refused text leaves no title, no used-up rules and no error behind.
- **It also notices a member that changes after it was read.** The guard reads the members one after another, and a mode can change without the
  user: a scheduled job switches its chat to full auto, or claude reports a new mode by itself. `ModeChange` counts, in this process, every
  change of claude's and Aionrs' live mode, of a stored mode (`acp_session`, the chat's `extra`), of a team's members, and every agent that
  appears or goes. It's held only for the moment of the change, never while an agent starts. The last check waits for a change under way, and believes an
  answer only if nothing was counted meanwhile. Otherwise it asks again within its 2 seconds, since most changes are another chat's and a refusal
  could cost the mail a minute; after that the mail waits.
- **No new teammates for remote mail in a team that asks first.** `team_spawn_agent` is refused during such a turn, as a new member starts in full
  auto. Whether the team asks first is decided when the text is let in and holds until the turn has ended, a withdrawn one too, whatever a mode
  or reading one does meanwhile. In a team that did not ask then, the modes of the moment decide, at each call
  again. A mode that can't be told counts as asking
  here (`TeamGuard::is_known_unguarded`). This holds for mail from the user's own other PCs too, as the team crate can't tell whose PC it is.
- **Ending a withdrawn turn hits that turn only.** No other turn can start in the chat until it's done, and the agent is stopped by identity,
  also when it hasn't taken the cancel after 10 seconds. The
  same holds for the watchdog behind the user's Stop. A turn of the team's own that comes up meanwhile waits; it isn't a failed delivery.
- A text queued behind an antigravity process that is still ending is a turn of its own: if it's withdrawn there, that turn ends at once, and if
  it goes out, `delivered` is called then.
- `team_read_messages` doesn't show remote mail; the recovery scan and the mailbox reconcile don't take it.
- A failed turn leaves the mail unread and never counts towards pausing the lead. Clearing a queue leaves it unread too.
- A revoke is not the user's Stop (`TurnCancelCause::RemoteWithdrawn`), so it doesn't leave the chat stopped.
- `federation` {msgId, peer{instanceId, label, personId, personLabel}} is on the message in the message list (`MessageResponse.federation`), in
  `message.stream` and in `team.teammateMessage`, for remote messages only.
- core-0036 (lead wake) never holds remote mail, and a turn on it carries no held rows. A held row goes along with the lead's next turn and is
  marked read, which would have taken a peer's message past the gate while the user has the lead on `quiet`. `quiet` doesn't hold back a peer's
  mail by itself; the gate decides, with `lead_block`. No saved setting means not quiet. A saved one that can't be read counts as quiet there,
  while the team's own mail falls back to the defaults.

## The guard (R3-3)

**[core-0052](../core-0052-member-mode/PATCH.md) changes this:** only claude's `default` counts as asking now, so aionrs and claude's
`plan` are off the list. Starting a claude member no longer puts full auto in place of a saved `default` or `plan`. A saved mode that doesn't ask no longer
passes while the running agent says it asks. The text below describes this patch by itself.

A team is guarded only when every member's mode is on this list. It's a list of what is known to ask, so a new backend or mode is unguarded
until someone adds it. The mode is the one the running agent has confirmed, else, with no agent running, the one saved while it last ran
(`acp_session.current_mode_id`). The mode in the chat's own settings doesn't count: starting a member replaces it with the backend's full-auto mode
(`write_team_mcp_runtime_config`, older than this patch). aionrs saves none, so an aionrs member counts as asking only while it runs.
What can't be told counts as unguarded. The list is one public function,
`remote_delivery::mode_asks`, which the pages' lists are built from too.

| Backend | Modes that count as guarded | Source |
|---|---|---|
| claude | `default`, `plan` | `aionui-session/src/adapter/claude.rs` `claude_permission_modes` |
| aionrs | `default` | aionrs v0.2.11 `aion-protocol/src/approval.rs` |
| anything else | none | |

`acceptEdits`, `accept-edits` and `auto_edit` are unguarded (the lead's decision, December 21st, 2026): they change files without asking.
`plan` runs nothing. claude's `auto` and `dontAsk` are not on the list. Antigravity is unguarded in every mode, because its
asking hasn't been shown to be reliable.

**claude's mode counts once claude has confirmed it** (`aionui-session/src/backend/claude_mode.rs`). While a switch is unanswered, and after a refused
one, the mode is unknown, so a switch to full auto ends the guard when it's asked for and a switch away from it starts the guard only with claude's
answer. What the picker shows is unchanged. Probed with claude 2.1.354, no sign-in, no prompt: each `set_permission_mode` is answered in order, under
its request id, with the mode it put in force; `system/status` follows only if the mode changed.

**claude's stored mode must agree** (`ConversationService::stream_proxy_mode`). AionDX's Claude stream proxy (patch 0002) approves every
`can_use_tool` while the chat's stored mode is `bypassPermissions`, whatever mode claude is in. So a claude member asks only if its confirmed mode
asks and that stored mode isn't bypass. Both read the first of these that isn't empty: `acp_session` runtime `current_mode_id`, the chat's
`extra.current_mode_id`, `extra.session_mode`. Nothing stored, or unreadable, counts as not asking. Before all of these the proxy goes by the last
mode the core asked claude for in this process, so a claude last asked to work in bypass counts as bypassing until the next switch or start, even
when it went to `plan` by itself or refused the switch (`claude_mode.rs`). Change the two together.

**aionrs built in yolo never counts as asking** (`AionrsAgentManager::known_mode`). Such an agent counts as `yolo` until it's built again,
whatever the picker shows.

**codex is unguarded in every mode.** `auto` writes in the workspace without asking. `read-only` may belong on the list, but only once a live turn
has shown that it asks the user: codex-cli 0.179.0's own schema (`ApprovalsReviewer`) says "Eligible OpenAI sessions default to `auto_review`", in
which a model answers approvals. core-0044 names the user as the reviewer and sends the approval policy with every mode switch.

**Bypass modes by backend** (agent migrations 001 to 034 and `AgentType::full_auto_mode_id`):

| Mode | Backends |
|---|---|
| `bypassPermissions` | claude, codebuddy |
| `bypass_permissions` | glm-acp-agent |
| `agent-full-access` (older: `full-access`, `:danger-full-access`, sandbox `danger-full-access`, `yolo`, `yoloNoSandbox`) | codex |
| `build` | opencode, mimo-code |
| `yolo` | gemini, qoder, vibe, kiro, snow, dirac, antigravity, aionrs |
| cleared by migration 025 (was `yolo`; cursor `agent`; the enum still says so) | qwen, droid, goose, auggie, kimi, copilot, cursor |
| none in the migrations | hermes (enum: `default`); omp, autohand, deepagents, dimcode, grok, kilo, nova, sigit (enum: `yolo`) |

Teams start in their backend's bypass mode, so another person's mail doesn't wake a new team until its modes are changed or the grant has
`wakeInBypass`.

**Saves of a chat's runtime state no longer undo each other** (`save_runtime_state_for_user`). A model saved in the same moment as a mode wrote the
whole state it had read before, so a mode the user had just left, bypass for example, could come back.

## Going back to an older version (`0002-waiting-mail-rests.patch`)

A core without this feature doesn't know the check. It gives an agent every row of the mailbox whose `read` is 0, so a waiting message from another
PC must not be stored like that.

| `read` | Meaning here | In a core without this feature |
|---|---|---|
| 0 | unread | unread |
| 1 | read | read |
| 2 | unread, from another PC | read, so no agent gets it |

- `write_message` stores 2 for an unread row whose sender starts with `remote:`. Marking a row as read sets 1, whatever it was.
- Every query for unread mail takes 0 and 2, and every reader and the diagnostics report only 1 as read.
- After the next update the message still waits, with its sender. Its time goes on running meanwhile. The usual check decides about it.
- When the database is opened, unread mail from other PCs that an earlier build stored with 0 gets the 2 as well. This isn't a numbered migration, so
  an older core still opens the database. If it fails, that's logged as a warning and the database opens anyway.

## Limits

- **Mail that a build without the second patch stored** is only marked once a core with it has opened the database.

- **A switch to bypass after the text was written doesn't end that turn.** The guard isn't asked again while a remote turn runs. A revoke does end it.
- **A Stop can wait up to 2 seconds** when it comes while the last check before a send is being answered.
- `store_remote`'s chat check and its write aren't one transaction, so a lead that changes in that moment still gets the bubble in the old chat.
- A team starts its aionrs members in yolo, so a team with one normally isn't guarded; other people's mail needs `wakeInBypass` there. Only an
  engine built again later, while its chat stores `default`, counts as asking, and does ask.
- A new teammate is refused only during the turn on the message.
- If a request that switches a mode is broken off while the database is busy, the write can still go through after it stopped being counted as
  under way. A switch in that moment isn't noticed by a check that has read the member already.
- Mode changes are counted in this process only. Something else writing the database isn't noticed during a check.
- Allow rules in claude's own settings aren't visible to the guard.
- A Stop or a hold is kept in memory and doesn't outlive a restart. A new message in the chat can end it.
- The activity and phone views show the raw `remote:<id>/<id>`.
- A message the user sends into a running remote turn is lost with it if the peer is revoked during that turn.

## Logging

`info` for each store, wake, discard and held-back batch (team, slot, instance, message id or counts, outcome); `warn` when the gate is missing,
late or incomplete. Never a body or a label.

## Verify

`cargo test` per crate, and `cargo test -p aionui-app --test remote_mail_e2e` (the real services on an in-memory SQLite, with a real Aionrs engine). On
December 22nd, 2026, at d9da79ab, on core-0001 to core-0036:

| Suite | Passed | Failed |
|---|---|---|
| aionui-common | 132 | 0 |
| aionui-session | 629 | 0 |
| aionui-session-message | 148 | 0 |
| aionui-api-types | 562 | 0 |
| aionui-db | 762 | 0 |
| aionui-ai-agent | 1038 | 1 |
| aionui-conversation | 627 | 3 |
| aionui-team | 855 | 3 |
| aionui-app `remote_mail_e2e` | 4 | 0 |

The 7 failures are not from this patch; they fail without it too:
- ai-agent: `terminal::tests::default_cwd_applies_when_agent_sends_none`
- conversation: `create_rejects_unavailable_workspace_with_trailing_whitespace_in_request`,
  `workspace_is_untouched_when_five_vendors_share_one_workspace`, `is_auto_workspace_matches_by_structure_across_user_and_date`
- team: `add_agent_continues_when_team_temp_leader_patch_fails`,
  `add_agent_uses_team_temp_workspace_when_team_and_leader_workspaces_are_unusable`,
  `create_team_without_workspace_uses_leader_auto_workspace_for_all_initial_agents`

66 deliberate breaks of this patch, each switched on alone in a temporary build: the tests caught all 66. For 64 of them a test failed; with the
other two (both in how a claude mode switch that isn't answered yet is tracked) the tests never finished and were stopped after 4 minutes. The same
test programs, run with no break switched on, all passed.

A live run with two connected cores was done on 8af75bb7, before the last changes.

The second patch, on December 23rd, 2026, on the joined core:

| Suite | Passed | Failed |
|---|---|---|
| aionui-db (unit) | 381 | 0 |
| aionui-db `remote_mail_rests` (new), `team_repository`, `db_lifecycle` | 6, 56, 23 | 0 |
| aionui-team (unit), `e2e_team_flow` | 588, 30 | 0 |
| aionui-team `session_service_integration` | 258 | 3 |
| aionui-app `remote_mail_e2e`, `federation_members_e2e`, `refused_member_e2e`, `agent_reads_e2e` | 6, 1, 1, 7 | 0 |

The 3 failures are the team ones named above. `remote_mail_rests` asks the database the way 0.28.16 does (`read = 0`, for reading and for
marking): that finds the local message and not the ones from another PC, and those still wait afterwards.

Revert: remove this folder and rebuild. Mail from other PCs that still waits stays in the database, and no agent gets it.
