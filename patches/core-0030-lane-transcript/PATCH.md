# core-0030-lane-transcript: a team lane keeps its transcript whatever agent works in it (R-170, December 14th, 2026)

Patch: `0001-lane-transcript.patch` in this folder. Applies after core-0001 to core-0029 (core-0028 and core-0029 are the human-only routes and message headers). Target: AionCore v0.2.2.

## The problem

core-0006 swaps the agent in a team slot (`POST /api/teams/{id}/agents/{slotId}/replace`) by giving the slot a brand-new conversation on
the new assistant and leaving the old one out of the team. The lane shows the slot's conversation, so a swap emptied it, and swapping back
made another new, empty conversation instead of returning to the first. Measured on December 14th, 2026: a lead lane went Claude, then
Codex, then Claude; its 27,178 messages stayed in the first conversation, which no lane pointed at any more, and the lane showed nothing.

## The fix

| File | Change |
|---|---|
| `aionui-db/src/repository/conversation.rs` | Two trait methods with default bodies (so every test double still compiles): `list_team_slot_conversations` and `move_messages`. |
| `aionui-db/src/repository/sqlite_conversation.rs` | `list_team_slot_conversations`: the conversations whose `extra.teamId` and `extra.slot_id` match, not archived, those with a resumable agent session (`acp_session.session_id`) first, then the most recently active, then the newest. `move_messages`: one `BEGIN IMMEDIATE` transaction that checks both conversations are the caller's, moves every message (`UPDATE messages SET conversation_id`), keeps ids and times, and bumps the target's `updated_at`. Two tests. |
| `aionui-team/src/provisioning.rs` | Port methods `earlier_slot_conversation` and `move_conversation_messages` (defaults: none, 0). `replace_agent`: a slot going back to an assistant it ran before gets that conversation back (its workspace set to the team's, its model set when one is asked for), so the agent resumes its own session; otherwise a new conversation as before. After the roster is saved, the outgoing conversation's messages move into the slot's conversation. A failed move is logged and the history stays whole where it was. |
| `aionui-app/src/router/team_conversation_adapters.rs` | The two port methods over the conversation repository; the earlier conversation must have run the same assistant (`extra.assistant_id`). |
| `aionui-team/src/service.rs` | The doc comment of `TeamSessionService::replace_agent`. |

Messages sort by `(created_at, id)`, so two agents' turns interleave in time order in one transcript. The old conversation row is kept
(empty after the move), as core-0006 left it. The agent that comes back resumes its own session, which does not contain what the other
agent did in between; the transcript on screen does.

Work on it: `.tmp\core-base28.ps1` (a worktree `.tmp\core28` with core-0001..0029 committed), then
`git -C .tmp\core28 diff HEAD --output=patches\core-0030-lane-transcript\0001-lane-transcript.patch`.

## Verify

- Unit tests: `tools\core-unit-tests.ps1 -Crates aiondx-db -Filter team_slot`, `-Filter move_messages`, and `-Crates aiondx-team
  -Filter provision`.
- Live, on a stage-only build: `node tools\test-live-swap.js` puts three messages in a lead's conversation, swaps the lead to another
  assistant (the three move), adds two, swaps back (the first conversation returns with all five, in order, and the app's messages route
  reads them).

## Revert

Delete this folder and run `tools\build-aioncore.ps1 -Patched`. Lanes swapped while it was in place keep their transcript in the
conversation they point at; nothing needs undoing.
