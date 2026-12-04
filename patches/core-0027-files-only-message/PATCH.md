# core-0027-files-only-message: a message may be files alone, with no words (R-164, December 4th, 2026)

Patch: `0001-files-only-message.patch` in this folder. Applies after core-0001 to core-0026. Target: AionCore v0.2.2.

## The problem

A file attached with nothing typed could not be sent. The renderer kept Send off (fixed in bundle patch 0021), and AionCore's
`ConversationService::send_message` refused any message whose text was blank, files or not: `400 Message content must not be
empty`. The same check is in `steer_active_turn` (core-0002), the mid-turn delivery a team member's message takes.

## The fix

| File | Change |
|---|---|
| `aionui-conversation/src/service.rs` | `send_message` refuses only a message with no text and no files. With files, `resolve_message_attachments` gives it content (the `[[AION_FILES]]` block with the paths), so the turn, the stored message and the agent all get something. `steer_active_turn` likewise refuses only no text and no files. |
| `aionui-conversation/src/service_test.rs` | `send_message_with_files_and_no_words_is_not_refused_as_empty`: blank text with no files is still refused; blank text with a file gets past the check. |

The team route (`POST /api/teams/{id}/messages`) never had the check, so a team lead's lane needed only the renderer fix.

Work on it: `.tmp\core-base27.ps1` (a worktree `.tmp\core27` with core-0001..0026 committed), then
`git -C .tmp\core27 diff HEAD --output=patches\core-0027-files-only-message\0001-files-only-message.patch` (leave Cargo.lock out).

Unit tests (December 4th, 2026): `cargo test -p aionui-conversation --lib send_message`, 39 passed, the new one among them.
