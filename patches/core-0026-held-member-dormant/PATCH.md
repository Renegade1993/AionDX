# core-0026-held-member-dormant: a team member held by the user's Stop stays dormant, not failed (R-154, November 29th, 2026)

Patch: `0001-held-member-dormant.patch` in this folder. Applies after core-0001 to core-0025. Target: AionCore v0.2.2.

## The problem

AionDX's Stop (R-150) holds the chat in AionCore (core-0020): its agent process is ended and no task is built for it. In a team that
made the member look broken. Measured on November 29th, 2026 (Landfall Team, 16:44 local): two seconds after the hold, the team page's
own session check (`POST /api/teams/{id}/session`, sent on every visit, model switch and send) reconciled the team and tried to attach
the held lead and member again. The attach was refused ("Conversation is busy: ... being moved"), the attach registry recorded both as
Failed, and a failed lead raised the whole-team failure card ("2 members failed to start", Retry), over the members that were still
working. Earlier the same day a lead's messages to held members failed the same way ("failed to start its runtime"), and a Failed entry
is not retried by a later delivery (a lazy wake joins the failed operation) until a reconcile.

## The fix

| File | Change |
|---|---|
| `aionui-team/src/member_runtime.rs` | `AttachOutcome::Held`; `MemberRuntimeRegistry::commit_held` ends an attach with no entry left (the member is dormant, and the next reservation starts afresh). Unit test `held_attach_leaves_the_member_dormant_and_retryable`. |
| `aionui-team/src/session.rs` | `attach_member_runtime_inner`: a member whose conversation the task manager holds is not started; its work constraint goes back to the dormant `Starting { operation_id: 0 }` (sends to it are queued, not refused), `Dormant` is broadcast, and the outcome is `Held`. |
| `aionui-team/src/service.rs` | `Held` is no failure: the lead's cold start and the reconcile carry on (the team opens with the held member dormant); an explicit attach of a held member answers `HELD: ...` (400). |

What is sent to a held member waits in its mailbox, unread. The user's own message releases the hold and attaches it (AionDX's
renderer, `releaseDead`), and the attach drains the mailbox as for any dormant member.

Work on it: `.tmp\core-base26.ps1` (a worktree `.tmp\core26` with core-0001..0025 committed), then
`git -C .tmp\core26 diff HEAD --output=patches\core-0026-held-member-dormant\0001-held-member-dormant.patch`.

Unit tests (November 29th, 2026): aionui-team lib 506 passed (the new `held_attach_leaves_the_member_dormant_and_retryable` among
them); every integration file passes but session_service_integration, 128 passed and 3 failed, the same 3 without this patch (team-temp
workspace path tests that expect forward slashes on Windows).
