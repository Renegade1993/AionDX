# 0024 Codex plan usage and context fill

Targets the desktop's Electron main and preload, the 0001 renderer, and the 0007 command-line helper.

Codex writes `event_msg` / `token_count` rows under `CODEX_HOME/sessions` or `~/.codex/sessions`. A local first-party capture confirmed the `codex` bucket has 300-minute and 10,080-minute windows with used percentages and Unix reset seconds. The same event can report `info.last_token_usage.total_tokens` and `info.model_context_window`. Lifetime cumulative usage does not measure context fill.

The reader examines bounded rollout tails and decodes only token-count records. The display and CLI consume a projected account snapshot with percentages, reset times and observation time. The composer matches the conversation's persisted Codex session ID to its exact rollout and uses the reported context denominator. The desktop bridge returns numbers and accepts only a bounded conversation ID for context. It never returns file paths, raw events, credentials or conversation content. It never writes Codex state.

Codex tabs use the existing compact usage meter. A missing or expired window is omitted. The composer uses the existing context ring and displays the last request's fill. This patch does not infer per-chat account assignment for per-agent custom Codex homes or API providers, and doesn't infer Codex cache lifetime. The account snapshot represents the desktop's configured Codex home. The context lookup supports active Codex UUIDv7 rollouts, and otherwise falls back to AionCore's available context figures. Reading the account does not start an agent or call the network.

`aiondx usage --codex` reads the account snapshot without a conversation token. `aiondx usage --all` and `usage_status` with `all: true` append it to the existing Claude readings. Codex usage remains informational and does not drive Claude's alerts or Loop pauses.

Run the synthetic fixture tests with `node --test patches/0024-codex-usage/test-codex-usage.js`. Run `node patches/0024-codex-usage/test-live.js <isolated-stage> <screenshots-directory>` against a staged build containing this patch. The live test seeds an isolated Codex home and AionDX profile, asserts CLI and desktop IPC output and checks the renderer against a real team and composer. It checks the installed app's process IDs and protocol registration before and after the probe.

Verified four fixture tests, 310 loop-tool checks, and the staged desktop with a Claude lead and Codex teammate. The broader renderer harness stopped at the same paused-Loop menu click on the patch and on its base commit. Running the existing context-ring and Claude-usage scenarios separately produced identical results on both trees (14 of 19 passed).

## Since 0.28.10 (patch 0025, ChatGPT accounts)

Each chat reads the plan of the ChatGPT account it runs on: the main process asks `aiondx-codex-accounts.js` (patch 0009) for the chat's
folder, keeps one reading per account for 15 seconds, and adds the account's name, which the meter's hover shows. The context ring reads
the chat's rollout in that folder. The renderer's usage alerts and the Loop's wait at a limit now use these readings for a Codex chat (a
window at 100% is at its limit until its reset), kept apart from Claude's. `aiondx usage --codex --account NAME` reads a named account.
