# core-0032-codex-resume-and-run-now: Codex resumes without reloading its history, a usage limit is a limit, Run now runs (R-177, R-178, R-179, December 17th, 2026)

Patch: `0001-codex-resume-and-run-now.patch` in this folder. Applies after core-0001 to core-0031. Target: AionCore v0.2.2.

## The problems

1. A ChatGPT (Codex) chat reloaded its whole history every time it woke. AionCore resumes a Codex thread with `thread/resume` and no
   `excludeTurns`, so codex-cli 0.177 sent back every turn and wrote "Full-history hydration is deprecated for paginated threads; use
   `excludeTurns: true` ..." into the chat each time (77 of them in one lead between December 14th and 16th, 2026). AionCore never reads
   turns from a resume reply (only from `thread/rollback`).
2. When ChatGPT's plan hit its usage limit ("You've hit your usage limit. Upgrade to Pro (...) or try again at 6:40 PM."), AionCore classed
   it as an unknown upstream error, which is retryable: the turn orchestrator restarted Codex and resumed the thread four to six times per
   wake, each restart another reload, and the chat showed "The upstream Agent failed while handling the request" with no cause (46 times
   in one team on December 16th).
3. Run now on a scheduled task did nothing in two cases. A task bound to an existing chat kept its own copy of the chat's folder; once the
   chat moved, the copy pointed at a folder that was gone, so run, Run now and every edit of the task were refused. And Run now on a chat that
   was mid-turn returned the chat to open and ran nothing.

## The fix

| File | Change |
|---|---|
| `aionui-session/src/backend/codex_conn.rs` | `thread_resume_params` and `thread_fork_params` send `excludeTurns: true` (`ThreadResumeParams.excludeTurns`: "return only thread metadata and live-resume state without populating `thread.turns`"). New `with_codex_limit_kind`: a fatal `error{willRetry:false}` and a failed `turn/completed` whose `codexErrorInfo` is `usageLimitExceeded`, a spend limit or `rateLimitExceeded` get "usage limit reached", "spend limit reached" or "rate limit reached" added when the text lacks the word "limit". Tests: the resume test checks `excludeTurns` on both shapes and on fork; `failed_turn_keeps_codex_usage_limit_words`, `codex_limit_kind_is_added_only_when_the_words_lack_it`. |
| `aionui-ai-agent/src/protocol/send_error.rs` | `classify_upstream_detail` checks `is_account_usage_limit` first ("usage limit", "spend limit reached", "weekly limit", "5-hour limit", "five-hour limit", "out of extra usage", or "hit your" with "limit"). A match is `UserLlmProviderRateLimited`, owned by the provider, not retryable, its message the provider's own sentence (at most 400 characters). `TurnRecoveryPolicy` already skips provider errors, so nothing restarts the agent. Test `account_usage_limit_is_a_provider_limit_in_the_providers_words`. |
| `aionui-cron/src/executor.rs` | `resolve_execution_workspace_raw`: a task that runs in an existing chat takes that chat's current folder first (only the task owner's chat, `get_conversation_row_for_user`), its own copy only when the chat has none. That one function feeds the run, Run now and the checks on edit. Test `existing_chat_task_uses_the_chats_current_folder_over_its_stale_copy`. |
| `aionui-cron/src/service.rs` | Run now on a chat mid-turn (`AlreadyRunning`): a tip in the chat ("Scheduled task "X" runs as soon as the current turn ends."), then a background task waits (every 2 seconds, at most 6 hours; another turn first is waited out too), reads the task again and runs it as Run now does. After 6 hours a warning tip says it did not run. |
| `aionui-api-types/src/cron.rs` | `RunNowResponse` gains `runs_after_turn` (left out when false), so the page can say "Runs after this turn". |
| `aionui-common/src/error.rs` | `workspace_unavailable_reason`: "drive W: is not connected (path)", "the network share ... cannot be reached", "path does not exist (moved or deleted)", "is a file, not a folder", or "cannot be opened: ...". Both workspace errors' public message is "The working folder cannot be used: {reason}." and their details carry `reason`. Test `workspace_unavailable_reason_names_the_folder_and_the_cause`. |
| `aionui-app/tests/cron_e2e.rs` | rn1b: Run now on a busy chat answers `runs_after_turn`, writes one tip, and the task runs once the chat is free. New rn1d: a task whose stored folder is gone creates, runs and edits. |

The renderer (patch 0001) reads `runs_after_turn` and the refusal's reason on the missed-task notice, and its Loop waits out a usage limit
stated in the agent's own last error until the time it names.

Work on it: a worktree `.tmp\core32` at core-0001..0031 committed, then
`git -C .tmp\core32 diff HEAD --output=patches\core-0032-codex-resume-and-run-now\0001-codex-resume-and-run-now.patch`.

## Limits

- `excludeTurns` needs a codex-cli that knows it (0.177 does). An older one ignores the field and reloads as before.
- The usage-limit words are matched in English. Another provider's limit in other words is still an ordinary upstream error.
- A Run now waiting for a turn lives in AionCore's process: if AionCore restarts while it waits, the run does not happen and the chat has
  only the first tip.
- AionCore does not rewrite a task's stored folder when its chat moves; AionDX's mover does (patch 0016, `rewriteRows` takes `cron_jobs`
  rows tied to the moved chats). A task that makes a new chat each run is tied to no chat and keeps its own folder.

## Verify

- Unit tests (`CARGO_TARGET_DIR=%LOCALAPPDATA%\aiondx-build\test-target`): `cargo test -p aionui-session codex_conn` (155),
  `cargo test -p aionui-ai-agent send_error` (49), `cargo test -p aionui-cron` (189), `cargo test -p aionui-common workspace`,
  `cargo test -p aionui-api-types run_now`, `cargo test -p aionui-app --test cron_e2e` (40).
- Live: a ChatGPT chat woken twice shows no "Full-history hydration" notice and one `thread/resume` per wake in AionDX's log.

## Revert

Delete this folder and rebuild AionCore with `tools\build-aioncore.ps1 -Patched`.
