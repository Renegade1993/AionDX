# core-0035-teammate-message-taken: a teammate's message handed to a running turn is not delivered a second time (R-187, December 17th, 2026)

Patch: `0001-teammate-message-taken.patch` in this folder. Applies after core-0001 to core-0034. Target: AionCore v0.2.2.

## The problem

core-0018 hands a teammate's message to the member's running turn instead of waiting for the next one. After handing it over, the work
coordinator is told to take the message out of the queue so it is not claimed again. `take_queued_message` looked only in the foreground queue
(the user's messages). A teammate's message waits in the control, directed or background queue, so it was never taken out, never marked read, and
a later batch delivered it again. The lead of a team reported the same report arriving twice.

## The fix

| File | Change |
|---|---|
| `aionui-team/src/work_coordinator/coordinator.rs` | `queued_intent_in_any_queue` searches the foreground, control, directed and background queues. `take_queued_message` uses it. `promote_queued_message` still looks at the foreground queue only, on purpose (an existing test asserts that). |
| `aionui-team/src/work_coordinator/tests.rs` | `a_teammates_message_handed_to_the_running_turn_is_taken_and_not_claimed_again`: the teammate's message is taken once and then gone; a wrong slot or id takes nothing; the next claim returns only the user's message. |

## Limits

- Messages that were already delivered twice before this patch stay in the chats as they were.

## Verify

`tools\core-unit-tests.ps1 -Crates aiondx-team -Filter a_teammates_message`. Revert: remove this folder and rebuild.
