# core-0036-lead-wake: the user decides what wakes a team's lead; idle notices no longer do (R-191, December 21st, 2026)

Patch: `0001-lead-wake.patch` in this folder. Applies after core-0001 to core-0035. Target: AionCore v0.2.2.

## The problem

Every teammate message and idle notice woke the lead for a full turn that re-read its context, also while the user was working in that
teammate's chat. In one team, 698 of the 2,271 rows its leads got over four days were idle notices. The same message was sometimes delivered twice.

## The fix

| File | Change |
|---|---|
| `aionui-team/src/lead_notify.rs` (new) | The settings (`quiet`, `idle`, per member `requests` or `off`), which unread rows are held, and the held section the lead's next wake carries (messages whole, idle notices counted per teammate). Three tests. |
| `aionui-team/src/session.rs` | The default: a teammate's message or failure wakes the lead, an idle notice never does. Held rows stay out of the work queue (no recovery work), go along with the lead's next wake and are then marked read. "All teammates idle" wakes the lead only when `idle` is set. A held message is written to the mailbox and shown in the lead's chat without queueing anything. The same message of 20 characters or more from the same sender to the same agent within five minutes is not sent again. |
| `aionui-team/src/mcp/`, `aionui-api-types` | `team_send_message` takes `needs_lead`; the answer says when nothing was queued and why. |
| `aionui-team/src/provisioning.rs`, `aionui-app/.../team_conversation_adapters.rs` | The settings are read from the client preference `aiondx.teamnotify.<team id>`. |
| `aionui-team-prompts/src/role_prompt.rs` | The lead is told idle notices no longer wake it and to ask teammates to report. |
| `aionui-team/src/work_coordinator/coordinator.rs` | `ensure_slot_snapshot`. |

The team screen's controls (patch 0001) and `aiondx team wake` (patch 0007) write the preference.

## Limits

- A lead that sequences work by waiting for idle notices now has to ask teammates to report, or switch idle wakes on.
- "Held" messages still show in the lead's chat as they arrive; they cost nothing until the lead's next turn.

## Verify

`0002-api-types-test-note.patch` adds the new `note` field to a unit test in `aionui-api-types/src/team.rs`. Without it that crate's own unit tests do not compile. The app is not affected.

`tools\core-unit-tests.ps1 -Crates aiondx-team`. Revert: remove this folder and rebuild.
