# core-0034-live-lane-swap: swapping one teammate's agent no longer restarts the whole team (R-187, December 17th, 2026)

Patch: `0001-live-lane-swap.patch` in this folder. Applies after core-0001 to core-0033. Target: AionCore v0.2.2.

## The problem

`member replace` (the lane swap, core-0028 onward) ended with `stop_session_unchecked`: the team's session stopped, which ended every
member's running process and cancelled whatever they were saving. The lead of a team of several lanes swapped one lane and every other lane
stopped and restarted. On December 17th, 2026 that cancel is what left the database locked (core-0033).

## The fix

| File | Change |
|---|---|
| `aionui-team/src/service.rs` | `replace_agent`: for a teammate's slot in a live session, the old runtime is taken down first (`begin_remove`, event loop removed, `kill_and_wait` with reason `RuntimeRestart`), so nothing writes into the old conversation while its messages move. The provisioner swaps the roster entry and moves the transcript as before. Then `attach_swapped_agent` drops the slot from the scheduler, releases the removal, registers the new agent in the same slot, broadcasts "pending" and starts its process in the background. A start that fails reaches the lead as a notice. Other members and the session are not touched. A lane that is not running (a teammate's lane stays dormant until a message wakes it) is swapped in place the same way, with no runtime started: the roster and the scheduler have the new agent, and the next wake builds its runtime. The lead's slot, a team with no live session, or a removal already running keeps the old behavior (stop the session; the next message rebuilds it from the roster). If the provisioner fails after the old runtime is down, or the live attach fails, the session is stopped and rebuilt from the roster. |
| `aionui-team/src/test_utils.rs` | `setup_with_assistants_and_broadcaster`: a harness whose assistant catalog lists given assistants. |

Tests in `service.rs`: `replacing_a_teammate_keeps_the_team_session_and_the_other_members_running` (a running lane: the session is the same
object after the swap, the lead's event loop is untouched, the slot has a new conversation and its runtime becomes ready),
`replacing_a_dormant_teammate_leaves_the_session_and_the_lead_alone` and `replacing_the_lead_still_stops_the_team_session`.

The `aiondx member replace` text (patch 0007) says which of the two happened.

## Limits

- The new agent starts in the background. `aiondx member list` shows when it is ready; a message sent before that waits for it.
- The lead's swap still stops the whole session: the lead's runtime is the one that issues the command and carries the team's wake logic.
- The swapped lane's in-flight turn is cancelled, as before.

## Verify

`tools\core-unit-tests.ps1 -Crates aiondx-team -Filter replacing`. Revert: remove this folder and rebuild.
