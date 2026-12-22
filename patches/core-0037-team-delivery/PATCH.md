# core-0037: a teammate that keeps failing keeps its messages, and a clashing thinking segment is still saved

Written December 22nd, 2026. Built against AionCore v0.2.2 with core-0001 to core-0036.

## The faults

1. A Codex teammate was rate limited by its provider. AionCore retried four times in twelve seconds, marked the lead's messages read (so
   they were gone) and paused the teammate, and the notice gave neither the reason nor the messages (December 20th, 2026).
2. A turn run again under the same message id gave its first thinking segment an id that already had a row. The insert failed on
   `messages.id` and that thinking was missing after a reload (December 21st, 2026).

## What it does

- The failed turn's error text reaches the team layer (`AgentTurnOutcome.error_message`).
- On reaching the retry limit the messages stay unread. The paused slot retries nothing; a user message or a lead's interrupt resumes it,
  it reads the kept messages, and they get their full number of attempts again.
- The lead's notice says why the last attempt failed (up to 300 characters), that the messages are kept, and how to resume.
- A thinking segment whose id is taken is saved under a new one.

## Verify

`tools\core-unit-tests.ps1 -Crates aiondx-team,aiondx-conversation` (coordinator test
`kept_messages_wait_while_paused_and_are_read_on_resume_with_fresh_attempts`, session test `the_lead_is_told_why_and_that_the_messages_are_kept`).

## Revert

Remove this folder and build AionCore again.
