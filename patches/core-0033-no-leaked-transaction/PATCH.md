# core-0033-no-leaked-transaction: a save cancelled in the middle of its transaction no longer locks the database (R-187, December 17th, 2026)

Patch: `0001-no-leaked-transaction.patch` in this folder. Applies after core-0001 to core-0032. Target: AionCore v0.2.2.

## The problem

On December 17th, 2026, between 17:05:15 and 17:12:55, about 1,150 saves failed across seven chats with "database is locked" and
"cannot start a transaction within a transaction". Nothing failed after the app was restarted. The pattern in the log:

1. A lane swap moved 47,139 messages in one `BEGIN IMMEDIATE` transaction (core-0030, 1.7 seconds).
2. The swap then stopped the team's session, which cancelled the tasks that were saving messages for the team's chats. Three other chats' saves
   were queued behind the move.
3. A task cancelled between `BEGIN IMMEDIATE` and `COMMIT` drops its pooled connection while it is still inside the transaction. sqlx puts
   the connection back in the pool as it is. It holds SQLite's single write lock, so every other writer waits out the 5 second busy timeout
   and fails, and the next job to be handed that connection fails because a transaction is already open.

Several upstream writers use `BEGIN IMMEDIATE` on a pooled connection (message inserts, conversation updates, cron, user ordering), so any of them
can leave this behind when the task around it is cancelled. The exact path of the December 17th leak is the best fit to the log, not proven;
the test below shows the mechanism.

## The fix

| File | Change |
|---|---|
| `aionui-db/src/database.rs` | `roll_back_leftover_transaction`: an `after_release` hook on both disk pools. As a connection goes back to the pool it runs `ROLLBACK`. If SQLite says no transaction is active, nothing was wrong and the connection is kept. If a transaction was open, it is rolled back, a warning is logged ("pooled connection came back inside a transaction"), and the connection is kept. If the rollback itself fails, the connection is closed instead of being reused. |

Two tests in the same file: `a_save_cancelled_inside_its_transaction_does_not_leave_the_database_locked` (three rounds: a task opens
`BEGIN IMMEDIATE` and sleeps, is aborted, and the next `BEGIN IMMEDIATE` and `ROLLBACK` must succeed within 3 seconds) and
`the_release_hook_leaves_normal_transactions_alone`. The first fails without the hook (the second round times out) and passes with it.

## Limits

- It repairs the connection when it is released. A writer that is cancelled holds the lock until its connection is released, which is as soon as
  the task is dropped, so the lock is gone in well under a second.
- The hook runs on every release, which adds one `ROLLBACK` statement per query borrowed from the pool. On a connection with no open transaction
  it does no work.
- In-memory test pools are not changed.

## Verify

`tools\core-unit-tests.ps1 -Crates aiondx-db -Filter transaction`, and the whole `aiondx-db` crate. Revert: remove this folder and rebuild.
