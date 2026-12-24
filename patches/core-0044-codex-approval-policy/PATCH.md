# Core-0044 · Restore Codex approvals when leaving full access

Patch: `0001-codex-approval-policy.patch`. Exported from `1abfb4ec` on top of core-0042, so it applies after that patch.
Target: AionCore v0.2.2. No route, no migration. It changes running Codex chats even when federation is switched off.

## The problem

A Codex chat opened in full access starts with `approvalPolicy: "never"`. Switching its mode while it ran sent only `permissions` (the
sandbox), so the policy stayed `never`: the picker showed a mode that asks, and Codex no longer asked. Reopening the chat put it right,
because a chat opens in its saved mode.

Asked of codex-cli 0.179.0 itself on December 21st, 2026 (`codex app-server` over stdio, empty `CODEX_HOME`, not signed in):

| Step | Policy | Sandbox |
|---|---|---|
| opened in full access | never | dangerFullAccess |
| switched to `:workspace`, as before this patch | **never** | workspaceWrite |
| switched to `:read-only`, as before this patch | **never** | readOnly |
| switched to `:workspace`, as with this patch | on-request | workspaceWrite |

Sending the right policy isn't enough. Codex accepts a settings change first and reports the settings it really uses separately, so a
message could go out in between, under the old mode.

## What changes

| File | What |
|---|---|
| `aionui-session/src/backend/codex_conn.rs` | Sends policy and reviewer with every open and every switch, and asks the gate below before each new turn. |
| `aionui-session/src/backend/codex_permissions.rs` (new) | The gate: which mode was asked for, what Codex confirmed, and whether a message may go out. |
| `aionui-session/src/backend/codex_title.rs` | The separate Codex process that writes chat titles gets no tools and a short environment. |
| `aionui-session/src/backend/types.rs` | The error `PermissionModeUnconfirmed`. |
| `aionui-ai-agent/src/session_agent.rs` | That error goes to the user. The session isn't rebuilt, because a rebuild could bring the earlier mode back. |
| `aionui-process/src/process.rs`, `spawner.rs` | `spawn_isolated`: a child that gets only the environment it's given. A spawner that can't do that refuses. |

**Policy and reviewer**
- Every mode switch sends the policy that belongs to the mode: `never` for full access, `on-request` for every other mode, custom
  profiles too.
- Every start, resume, fork and mode switch sends `approvalsReviewer: "user"`. The same Codex's schema says "Eligible OpenAI sessions
  default to `auto_review`", in which a model answers approvals. The signed-out probe reported `user`, so this default was not seen;
  naming it settles it.
- A mode chosen while the chat is still opening wins over the mode it was opened with.
- A session that is reopened after an idle suspend comes back in the mode Codex last confirmed. If the last switch was refused or never
  confirmed, it comes back in read-only. AionCore doesn't switch idle suspend on today.

## What waits and what is refused

This is about messages that start a new turn.

| Situation | What happens |
|---|---|
| The chat is opening | The first message waits for Codex's answer to the opening request, for the usual start limit (30 seconds). Then it fails as a start that took too long. |
| The mode was switched | The message waits until Codex reports the new settings, for at most 10 seconds. Then it's refused. |
| Codex refuses the switch | Messages are refused until a mode is confirmed. |
| Codex opens the chat with a looser sandbox, another policy or another reviewer than asked for | The message waits up to 10 seconds for matching settings. Then it's refused. |
| Codex answers with a stricter sandbox (read-only instead of workspace-write) | The message goes out. Windows without Codex's own sandbox set up answers like this. |
| An older Codex leaves a setting out of its opening answer | The message goes out, but the mode doesn't count as confirmed. |
| A resume or fork is refused | The waiting message fails as a session that wasn't found. |

The refusal reads: "Codex has not confirmed the selected permissions. Select the mode again before sending." Nothing is sent again by itself.

Only settings of the chat's own thread count. Another thread in the same Codex process can't confirm its mode.

## Chat titles

A new Codex chat's title comes from a separate, short-lived Codex process that is given the start of the conversation. That process now:
- opens a temporary read-only thread without network, web search, tools, apps, plugins, hooks or MCP servers, and sends the text only
  after Codex has confirmed policy, reviewer, sandbox, network, folder and that the thread is temporary;
- gets a fixed list of environment variables: which chat it's for, where Codex and its sign-in are, what the system needs to start a
  program, and the proxy and certificate settings. Tokens, keys and project settings stay out;
- stops at the first request or item it doesn't expect. The title is cut to one line of plain text with at most 80 characters.

## Limits

- `approvalsReviewer: "user"` overrides `auto_review` in the user's own Codex settings for AionDX chats.
- `on-request` leaves it to Codex when to ask. In `auto` mode it writes in the workspace without asking.
- A switch counts from the next turn. Text added to a running turn goes into that turn, under the mode it started with.
- A user whose only Codex sign-in is a key in the environment keeps the placeholder title. The chat itself works as before.
- A team with a Codex member never counts as one that asks first (core-0042), not even in confirmed read-only. The check for it
  (`confirmed_read_only`) is in this patch, but only tests use it so far.

## Logging

- A switch during a chat has no log line of its own. The mode a chat opens in is logged at `info`, as before.
- `warn` when Codex works with other settings than the chat was opened with: the policy, the reviewer and the sandbox, never the text.
- `warn` when the title process can't be started or takes longer than 60 seconds.

## Verify

`tools\core-unit-tests.ps1 -Crates aiondx-session,aiondx-process,aiondx-ai-agent`

| Crates | Revision | Passed | Failed | Ignored |
|---|---|---|---|---|
| session and process together | `1abfb4ec` | 652 | 0 | 4 |
| session, in the joined core | `baa8c7bf` | 652 | 0 | 3 |
| process, in the joined core | `baa8c7bf` | 12 | 0 | 0 |
| ai-agent, in the joined core | `baa8c7bf` | 1,039 | 1 | 12 |

The one failure is `terminal::tests::default_cwd_applies_when_agent_sends_none`. It compares Git Bash's path with a Windows path and also fails
without these patches. Clippy finds nothing in the changed crates at `1abfb4ec`.

**The approval card on the built app.** `node tools/test-live-codex-approval.js` runs the check against the built app with a local stand-in
model. It needs no sign-in. A running chat is switched from full access to read-only and asked for a write. The approval card must reach the
user, and nothing may be written before the answer. Record the build hash and the outcome.

`aionui-session/tests/live_codex_approval.rs` does the same against Codex directly. It is ignored by default and needs a prepared, disposable
`CODEX_HOME`.

## Revert

Remove this folder, update the series and rebuild. A Codex chat switched away from full access then stops asking again until it's reopened.
Recheck core-0042's list of modes that ask if this patch changes how Codex asks.
