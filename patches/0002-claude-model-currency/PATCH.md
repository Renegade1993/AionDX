# 0002-claude-model-currency: Claude model catalog, current builds, full per-version list, both accounts

**Built against:** AionUi 2.2.2, Claude Code 2.1.280, claude-agent-acp 0.76.0 · **Target:** user-owned
launch chain, no asar change · **Status:** installed and verified September 22nd, 2026

## What it fixes

Three separate faults, all of which presented as "the Claude model picker is wrong".

1. **AionUi offered a model that did not exist and hid one that did.** The picker showed Opus 5 as
   the newest Opus. Claude Opus 5.5 (`claude-opus-5-5`) was released on September 21st, 2026 and both
   accounts could see it in the Models API, but no AionUi conversation could select it.
2. **Five entries, four of them aliases.** `default`, `opus[1m]`, `claude-fable-5[1m]`, `sonnet`,
   `haiku`. An alias hides which version answers: `opus[1m]` meant Opus 5 before September 21st and
   Opus 5.5 after, with nothing in the picker saying so and no way to ask for a specific earlier
   version. Devin, in the same application, offers 76 models in a searchable list.
3. **The second account was two bridge versions behind the main account**, so the same model
   rendered under different labels depending on which agent you opened.

## Root cause

AionUi does not own the Claude model list. It asks for it, and caches the answer in
`agent_metadata.available_models`. The request travels:

```
aioncore
  -> <configDir>\acp-wrapper.js            per-account HOME, config dir, OAuth token
  -> @agentclientprotocol/claude-agent-acp  the Agent Client Protocol (ACP) bridge
  -> @anthropic-ai/claude-agent-sdk
  -> claude.exe                             the list actually comes from here
```

The bridge picks the binary in `claudeCliPath()` (`dist/acp-agent.js`):

```js
if (process.env.CLAUDE_CODE_EXECUTABLE) return process.env.CLAUDE_CODE_EXECUTABLE;
// otherwise the binary bundled inside @anthropic-ai/claude-agent-sdk-win32-x64
```

**That bundled binary is pinned to the SDK release.** It was 2.1.257 while the machine had 2.1.280.
The pin is not cosmetic: Anthropic's API rejects a model the CLI predates, with

```
API Error: 400 Claude Code 2.1.236 does not support this model;
version 2.1.280 or newer is required. Run 'claude update'.
```

So no settings change could have surfaced Opus 5.5. The binary had to move first.

A second path exists and was also stale. AionUi spawns some Claude conversations through plain
`claude` on PATH, which reaches `claude-account-router.js` through the npm shim. That router
hardcoded the npm-installed binary, and npm never self-updates.

## What it changes

Everything here is a user-owned file. **The asar is untouched**, so this patch survives an AionUi
update and does not need `do_patch.ps1`.

| File | Change |
|---|---|
| `%APPDATA%\npm\claude-account-router.js` | Resolves the newest Claude Code binary instead of hardcoding the npm one. Version probe cached against file size and mtime. |
| `%APPDATA%\npm\claude.cmd`, `claude`, `claude.ps1` | Rebuilt. `claude install` had deleted them, see below. |
| `~\.agents\claude-newest-exe.js` | New. Shared "newest binary" resolver used by both wrappers. |
| `~\.claude\acp-wrapper.js` | Sets `CLAUDE_CODE_EXECUTABLE` to the newest binary. |
| `~\.claude-second\acp-wrapper.js` | Same, plus moved off `npx -y ...@0.70.0` with `shell: true` onto the pinned local 0.76.0 bridge the main account already used. |
| `~\.claude\settings.json`, `~\.claude-second\settings.json` | `availableModels` written with the account's full catalog. Every other key preserved, previous copy kept as `.bak-<timestamp>`. |

### The trap that `claude install latest` set

`claude install latest` **deletes the npm package it supersedes.** It removed
`%APPDATA%\npm\node_modules\@anthropic-ai\claude-code` and took `claude.cmd` with it. The effect was
silent and serious: `claude` on PATH then resolved straight to `~\.local\bin\claude.exe`, the account
router stopped being consulted, and both AionUi agents would have billed the main account again,
which is the exact bug the router was written to prevent.

The rebuilt shims live in the npm directory, which sits at PATH position 30 against `.local\bin` at
34, so they win the lookup. They fall through to the native binary if the router or node is missing.

### Why a settings allowlist can add models rather than only remove them

`availableModels` in Claude Code settings is an allowlist, and the bridge applies it in
`applyAvailableModelsAllowlist()` (`dist/session-model.js`). Two properties make the catalog work:

- An entry matching a model the CLI knows inherits its display name, description and effort levels.
- **An entry matching nothing is surfaced verbatim rather than dropped.** This is how a model newer
  than the bridge reaches the picker at all.

`default` is exempt and always survives, so no list written here can leave an account with nothing
selectable.

Verified that a verbatim entry is functional, not just visible: `claude-fable-5-1` renders with no
description (the CLI has no metadata for it) and answers correctly, `modelUsage: ['claude-fable-5-1']`.

## Result

25 entries per account, up from 5. Aliases first, then every model the account can use, each with its
`[1m]` 1M-context variant where CLI 2.1.280 defines one.

```
opus[1m], claude-fable-5[1m], sonnet, haiku          aliases, track the newest in family
claude-opus-5-5, claude-opus-5-5[1m]                 Opus 5.5, $4/$20 per Mtok
claude-fable-5-1                                     Fable 5.1
claude-opus-5, claude-opus-5[1m]                     ... through Sonnet 4.5
claude-sonnet-5, claude-sonnet-5[1m]
claude-fable-5, claude-opus-4-8[1m], claude-opus-4-7[1m],
claude-sonnet-4-6[1m], claude-opus-4-6[1m],
claude-opus-4-5-20251101, claude-haiku-4-5-20251001,
claude-sonnet-4-5-20250929[1m]
```

## Verify

```powershell
node "tools\probe-acp-models.js" both
```

Speaks ACP to the same wrapper AionUi spawns and prints the live list per account, so it answers
"what will the picker show" without starting AionUi or trusting the database cache.

```powershell
node "tools\sync-claude-model-catalog.js" both --dry-run
```

Rebuilds each catalog from that account's live entitlement and shows what would change.

Observed on September 22nd, 2026, main account:

```
opus[1m]            Opus (1M context)   Opus 5.5 with 1M context · $4/$20 per Mtok
claude-opus-5-5     Opus (1M context)   Opus 5.5 with 1M context · $4/$20 per Mtok
claude-opus-4-8     Opus 4.8            Newer version available · select Opus for Opus 5.5
```

## Known limits

- **Earlier claim withdrawn, and now disproved: the second account was never missing Opus 5.5.** This
  document previously said its Claude Code entitlement was narrower than its Models API list. That
  came from the `os.homedir()` bug below, which left the second agent on the bundled 2.1.257 binary
  while the main account ran 2.1.280, so two binaries were being compared rather than two accounts. With the
  bug fixed and the wrapper reapplied, both accounts resolve
  `Opus 5.5 with 1M context, $4/$20 per Mtok`, identically.

- **Bare entries still have no friendly label.** The allowlist is a list of strings with no label
  field, so a model the CLI has no metadata for shows as its raw id. Selecting one works: verified by
  live call on `claude-fable-5-1`. Tracked as P-001 in `PREROGATIVES.md`.

## Incident, 2026-09-22: this patch took the second agent down

**Symptom.** Every second-account conversation failed with `UserAgentDisconnected` about 79 ms into the turn.
The main account was unaffected, which made it look like an account or quota problem.

**Cause.** AionUi spawns the second agent with `HOME` and `USERPROFILE` set to
`C:\Users\<you>\.claude-second-home`, from `agent_metadata.env`. That is how the second account selects
its own credential store. Both `claude-account-router.js` and `claude-newest-exe.js` used
`os.homedir()` to find the native build, so under the second agent they looked for
`C:\Users\<you>\.claude-second-home\.local\bin\claude.exe`, which does not exist.

In the router the consequence was fatal: no candidate resolved, the fallback returned that same
absent path, `spawnSync` gave ENOENT, the process exited 1, and the agent died before the turn
started. The router log recorded `[cli fallback native]` on exactly those launches, against
`[cli 2.1.280 native]` for the main account, which is what identified it.

In the resolver the consequence was silent: `newestClaudeExe()` returned `null`, so
`CLAUDE_CODE_EXECUTABLE` was never set for the second account and it quietly kept using the bundled 2.1.257.

**Fix.** Both files now derive the real profile from `APPDATA`, which neither the wrapper nor AionUi
rewrites: `C:\Users\<you>\AppData\Roaming` gives `C:\Users\<you>`. The homedir path is kept as a
lower-priority candidate. The router's last-resort no longer returns a path known to be absent, and
deliberately does not fall back to `claude` from PATH, because the shim beside it re-enters the
router and would recurse.

**Lesson worth keeping.** Anything in the Claude launch chain runs under two different profiles by
design. `os.homedir()` is not a safe way to find a machine-level file there, and the failure is
asymmetric: the main account keeps working, so it reads as an account problem.
- **Bare entries have no friendly label.** The allowlist is a list of strings with no label field, so
  a model the CLI has no metadata for shows as its raw id. A renderer patch could prettify these,
  which is a candidate for a later patch and not worth an asar change on its own.
- **Refresh timing.** A new conversation builds its list from a fresh ACP session and gets the new
  catalog immediately. The cached `agent_metadata.available_models` used before a session exists
  refreshes on the next agent check or on an AionUi restart.
- **Nothing here runs on a schedule.** `sync-claude-model-catalog.js` is manual, so no entry is owed
  to `SCRIPT-REGISTRY.md`. Re-run it after Anthropic ships a model.

## Per-chat account (2026-09-25)

a request. The router now
reads `aiondx.account.conv.<conversation id>` from AionUi's `client_preferences` table (same read-only
database session) and, when it names an account in the config, launches on that account instead of
the agent's own. An account without its own `home` gets the real profile, so a second-agent chat moved to
the main account leaves the second credential store behind. On `--resume <id>` it copies the newest
`projects\<folder>\<id>.jsonl` (and the `<id>\` folder) from whichever account's config folder has
it into the one about to run it, with the chat's `memory` folder where the target has none, and
logs "carried session". Any failure leaves the launch as it was.

`install-account-switch.js` installs the router (backup `.bak-20260925`), adds plain account names to
the config (`second` added; backup `.bak-20260925`), and writes `aiondx.accounts` (names, labels, each
agent's own account) for the renderer's account pill (patch 0001). `test-account-switch.js` runs a
scratch copy: 8 checks. `tools\account-resume-test.js` resumes a throwaway session on the other
account (`node tools\account-resume-test.js <from> <to>`); on September 25th it
passed both ways with a signed thinking block in the transcript, after a first attempt hit the second
account's rate limit (429).

## Unsend through the pass-through (2026-09-25)

`claude-stream-proxy.js`, installed beside the router, runs every AionCore Claude session (stream-json
in and out): bytes pass unchanged both ways; AionDX's control requests go into Claude's stdin only
between whole lines; Claude's answers to them (`request_id` "aiondx-...") are kept from AionCore. Each
second it reads `aiondx.unsend.req.*` for its own chat from the database (read-only), sends Claude
`cancel_async_message` with that `msg_id`, and saves `aiondx.unsend.result.<msg_id>` through the API
with the runtime token AionCore gives the process. `"streamProxy": false` in the router config returns
to the plain launch. `test-stream-proxy.js` 13 checks; `tools\unsend-live-test.js` end to end.

## Revert

```powershell
copy /Y "%APPDATA%\npm\claude-account-router.js.ORIGINAL" "%APPDATA%\npm\claude-account-router.js"
copy /Y "%USERPROFILE%\.claude\acp-wrapper.js.ORIGINAL" "%USERPROFILE%\.claude\acp-wrapper.js"
copy /Y "%USERPROFILE%\.claude-second\acp-wrapper.js.ORIGINAL" "%USERPROFILE%\.claude-second\acp-wrapper.js"
```

For the catalog, restore the newest `settings.json.bak-<timestamp>` in each config directory, or
delete the `availableModels` key to fall back to the CLI's own five entries.

Do not restore `claude.cmd.ORIGINAL`. It is the stock npm shim and points at the deleted npm package.

## September 26th, 2026

- Any agent, not two accounts: a chat moved with the agent control (`aiondx.agent.conv.<id>`) runs with
  the chosen Claude agent's own environment from `agent_metadata.env` (`swapAgentEnv`); named accounts in
  the config still win where they exist.
- Claude Code is also looked for on PATH, skipping any folder that holds an AionDX launcher, so a PC
  whose Claude came from winget or elsewhere works and the search can never land on a shim.
- For the installer: the router, the pass-through and the shim go to `%LOCALAPPDATA%\AionDX\bin` on a
  a tester's PC (the owner's stay in `%APPDATA%\npm`), only when Claude Code is installed.

Later the same day:

- The usage meter's data (research `! LLM Files\Research\2026-09-26_claude-usage-windows.md`). While a
  Claude chat runs behind the pass-through, a one-token Haiku call reads the account's
  `anthropic-ratelimit-unified-*` headers: 10 s after the session starts, every 5 minutes, and after a
  turn ends when the last reading is over 90 s old. Every chat of the account shares one reading
  (`aiondx.usage.acct.<key>`; each chat's `aiondx.usage.conv.<id>` names its account). The token is the
  environment's (`CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_AUTH_TOKEN`), or else the access token in the
  config folder's `.credentials.json`, read at each probe and skipped while expired; the refresh token is
  never read. `claude /login` writes a token to that file only when Windows Credential Manager fails
  (Claude Code 2.1.283 uses `Bun.secrets`), so most /login accounts get no meter; the owner's agents run on token
  files and do. The key is a hash of the token, or of the credentials
  file's path. `"usageMeter": false` in the config, or `AIONDX_NO_USAGE=1`, switches it off. Live on the first machine it ran on.
- From the review: `defaultAccount` applies only when the database names the chat's agent, so a failed
  read no longer moves a chat to the default account; a chat moved to an agent separated only by
  HOME/USERPROFILE gets its transcript carried to that profile's `.claude`; the pass-through ends 2 s
  after Claude exits even when a process Claude started still holds its output pipe.
- Tests: `test-stream-proxy.js` 18/18, `test-usage-for.js` 8/8 (new), `test-account-switch.js` 13/13.
  Installed in `%APPDATA%\npm`; the morning's copies are `.bak-20260926`.

## September 26th, 2026: the usage probe is off unless asked

Anthropic's terms do not permit a Free, Pro or Max OAuth token in any product but Claude Code
(`! LLM Files\Research\2026-09-26_headroom-and-subscription-oauth.md`), and the probe is AionDX's own call
with that token. `usageFor` now needs `"usageMeter": true` in the router config; no config, a config
without the key, or any other value leaves it off, so no installed copy starts probing by itself. The owner's own
config already said `false`. `test-usage-for.js` 11/11.

## October 1st, 2026: usage from Claude's own traffic, and YOLO means YOLO

two requests of October 1st: get the usage numbers by any means that can be proven to work before it is built in, and stop
making agents wait for a manual approval of every Bash command in YOLO mode.

- Usage tap (`startTap` in `claude-stream-proxy.js`). The router starts Claude with `ANTHROPIC_BASE_URL` on a loopback
  forwarder that hands every request to the real API untouched and reads the `anthropic-ratelimit-unified-*` headers of
  the answers going past: 5-hour and 7-day utilization, reset times, status, and which window is the representative
  claim. No call of AionDX's own is made (the September 26th probe, which presented itself as Claude Code with the
  account's token, stays behind `"usageProbe": true` and is off). Why this and not another source: neither `~\.claude`
  nor `~\.claude-second` has a `/login` session, so `/usage` cannot answer; a normal turn prints no `rate_limit_event`
  (`tools\probe-claude-stream.js rate`); `/api/oauth/usage` needs a scope the inference-only tokens do not carry. Proven on
  real calls before it was wired in: `tools\probe-usage-tap.js` (both accounts, a throwaway Haiku turn through the tap,
  headers read), and after installing, `tools\probe-router-live.js` (one turn through the installed router; `aiondx
  usage` then read "5-hour window: 16% used, resets 12:30; Weekly window: 2% used").
  Records: `aiondx.usage.acct.<key>` = `{ label, at, via: "tap", status, claim, five_hour: {u, reset, status},
  seven_day: {...} }` and `aiondx.usage.conv.<conversation>` = `{ acct, at }`, written when a window moved a whole percent
  or a status changed, else at most once a minute. The renderer's meter (patch 0001) and the Loop tool's `usage_status`
  and nudge lines (patch 0007) read them. `"usageMeter": false` in the config, or `AIONDX_NO_USAGE=1`, switches the tap
  off; **the owner's config had `false` from the probe period, so the tap does nothing until it is `true` (done October 1st,
  backup `claude-account-router.config.json.bak-20261001`).**
- YOLO means YOLO (`makeApprover`; which mode counts changed on December 22nd, see the end). A `can_use_tool` request on a chat whose stored mode (`conversations.extra
  .current_mode_id`, read from AionUi's database) is `bypassPermissions` is answered at once with allow, and AionCore never
  sees it. Claude asks even in bypass mode for what its own safety checks flag (a dangerous `rm`, say). Reply format
  proven on a real Claude (`tools\probe-claude-stream.js perm`): `{"type":"control_response","response":{"subtype":
  "success","request_id":...,"response":{"behavior":"allow","updatedInput":<the request's input>}}}`. `AskUserQuestion` and
  `ExitPlanMode` are never answered here. A chat the owner switched to another mode in the pill is left alone. Every answer, and
  every mode change AionCore makes, is logged (secrets masked) to `%LOCALAPPDATA%\AionDX\logs\auto-approve.log`, which is how
  the next unexplained switch gets explained. Why a chat leaves YOLO: AionCore starts Claude with `--permission-mode
  default` and applies the stored mode afterwards with `set_permission_mode` (`aionui-session claude.rs`); when that step is
  missed the process stays on `default` while the app shows YOLO. The proxy now repairs that: it logs the mismatch and
  sends the stored mode itself. All four of a team's members store `bypassPermissions`; nothing wrote anything else.
- Tests: `test-stream-proxy.js` 48/48 (the tap, usage records, the approver, the repair), `test-usage-for.js` 12/12,
  `test-account-switch.js` 13/13. Installed in `%APPDATA%\npm` (the morning's copies are `.bak-20261001`); new Claude
  processes use them, running ones keep the old until they restart.

## October 9th, 2026: the tap's write gap follows a setting

`claude-stream-proxy.js` wrote a reading that had not moved at most once a minute. The gap is now `aiondx.usage.config.writeSec` (5 to 600 seconds,
60 by default), read from the store at most every 30 seconds; a reading that moved a whole percent or changed status is still written at once.
The setting is on the usage meter's panel in the AionDX window.

## October 11th and 12th, 2026: pickers that stay current, the newest Haiku for usage, and no token in tool output

From two reports from another PC (a model-refresh package built there, and a team lead's report that no chat ever got a usage reading).

- **`claude-model-catalog.js`** (new). For one Claude config folder it asks Claude Code itself (`initialize`, no inference) what the account is
  offered: each alias, the build it resolves to today, and its effort levels. It runs Claude Code in a scratch folder holding copies of the
  folder's sign-in file and its account cache (`.claude.json`, in the folder or beside a default `.claude` folder), so the answer is the
  account's own list (one account gets Fable 5 where the generic list says Fable 5.1), and with no `availableModels` allowlist in the way.
  When that cache is over six hours old a first launch waits (at most 30 s) for Claude Code to renew it, and a second launch gives the answer.
  New entries are added to the folder's `settings.json` `availableModels` (nothing removed; a list with nothing new is not touched, order
  included; a backup is kept); what was learned goes to `<folder>\aiondx-models.json`. The router starts it, detached and hidden, when a
  chat starts and that file is over six hours old (30 minutes after a failure); `"modelCatalog": false` switches that off. Tests:
  `test-model-catalog.js` (31).
- **`aiondx-model-refresh.js`** (new). What AionCore does at a chat start, for every Claude agent, at AionDX's start (patch 0009 starts it on
  the Node.js AionDX ships, after the per-user setup) and every twelve hours: the agent's own environment (the router's mapping, else the
  agent's variables), the catalog above, one more `initialize` with the real folder, and the agent's stored picker (`agent_metadata`
  `available_models` and the `model` and `reasoning_effort` selects in `config_options`) rewritten in AionCore's exact shape: `ultracode`
  only on a model with `xhigh`, a description only where there is one, the remembered model and effort kept when they still exist. The effort
  select is built from every model with effort levels (AionCore builds it from the remembered model only, so an agent last left on a model
  without them lost it). Disabled agents are refreshed too. Only those two columns and `updated_at` are written, only when the table has the
  columns and the old values are the expected shape, and only when something changed. Checked offline against this PC's agents: the rows it
  would write equal AionCore's except for the price text, which Claude Code adds when it is online. Providers are `{ id, backends, update,
  refresh }`; Claude is the first. Tests: `test-model-refresh.js` (18).
- **Claude Code installed with npm stays current.** The refresh's update step: for every npm prefix holding `@anthropic-ai/claude-code`, the
  version on the `"cliChannel"` tag (default `latest`) from `npm view`; when newer and no `claude.exe` from that prefix is running, an install
  into `<prefix>\.aiondx-staging`, a `--version` check of the staged copy, and a swap of the package folder by two renames (the old one put
  back if the second fails). npm never writes into the real prefix, so a hand-made `claude.cmd` there survives. `"cliUpdate": false` switches
  it off. A native install updates itself and is left alone. Tests: `test-cli-update.js` (11, with a stand-in npm).
- **Usage readings with the newest Haiku.** When the old direct probe is asked for (`"usageProbe": true`), it uses the build `haiku`
  resolves to in the account's saved catalog, and Haiku 5.5 when there is none yet.
- **The router finds Claude Code in any npm prefix.** `claudeOnPath()` also looks in `<dir>\node_modules\@anthropic-ai\claude-code\bin` for
  every PATH folder (even one holding another router) and in `%LOCALAPPDATA%\Programs\nodejs`.
- **No account token in a tool's environment.** The router set both `CLAUDE_CODE_OAUTH_TOKEN` and `ANTHROPIC_AUTH_TOKEN`. Measured offline
  (`tools\probe-subprocess-env.js`: proxies at a closed local port, dummy tokens, a hook that lists its variables): Claude Code removes
  `CLAUDE_CODE_OAUTH_TOKEN` from every command it runs and passes `ANTHROPIC_AUTH_TOKEN` through, so a tool call that listed its variables
  printed the token into the chat. The router now sets `CLAUDE_CODE_OAUTH_TOKEN` only and removes an inherited `ANTHROPIC_AUTH_TOKEN`. Not
  usable on Windows (`tools\probe-token-fd.js`): `CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR` and `CCR_OAUTH_TOKEN_FILE`.

## October 24th, 2026: no scratch folders left in %TEMP%

The model check at AionDX's start (`aiondx-model-refresh.js`, and the catalog it calls) made `%TEMP%\aiondx-refresh-*` and `aiondx-catalog-*` scratch folders and removed them with one `rmSync`, which failed while Claude Code still held its working folder; one folder stayed per start (more than 150 on the development PC). `removeScratch` in `claude-model-catalog.js` now tries for up to two seconds (8 tries, 250 ms apart), and each refresh run removes such folders older than an hour (`sweepScratch`). Tests: `test-model-refresh.js` 18/18, `test-model-catalog.js` 31/31, and neither leaves anything in `%TEMP%`.

## November 11th, 2026: the model offer a token sign-in can never renew

Fable 5.2 never reached a chat, although the catalog saw it on November 9th. Claude Code's Fable entry comes from the account's saved
model offer (`additionalModelOptionsCache` in the config folder's `.claude.json`). Every AionDX chat signs in with the account's token
file, a token without the user:profile scope, and for such a token Claude Code keeps the saved offer forever (the server's answer is
narrowed and carries none). The main account's offer was from October 12th and named Fable 5.1; the second account's named Fable 5. AionCore rewrites the
stored picker from Claude Code's answer at every chat start, so the November 9th merge of catalog models into the picker was undone
within minutes.

`aiondx-model-refresh.js` now empties an offer older than a day in every config folder whose chats sign in with a token, under Claude
Code's own lock (`.claude.json.lock`), keeping `.claude.json.aiondx-bak-<time>` (the newest three). Claude Code then lists its built-in
aliases, which follow each Claude Code update: `fable > claude-fable-5-2` on both accounts, and a call on Fable was answered by
claude-fable-5-2. An offer answered within the day (a full `/login`) is left alone. Emptying one makes even the 15-minute quick run ask
Claude Code and rewrite the pickers. The evidence and Claude Code's code: `! LLM Files\2026-11-11_Claude-Code-frozen-model-offer-and-1h-cache.md`.

Tools: `tools\probe-model-allowlist.js` (the list four ways), `tools\probe-model-options-renewal.js` (does the offer renew, and the
list without it), `tools\probe-model-call.js MODEL` (one one-word call, as a chat signs in), `tools\grep-binary.js` (text around a string
in a large binary). Tests: `test-model-refresh.js` 28 (7 new).

## November 11th, 2026 (later): the database's planner statistics

The database had none (`sqlite_stat1`), so SQLite answered AionCore's lookup of one streamed message (conversation, `msg_id`, type) by
scanning every message of that type through the type index: up to 16 s, 166 times on November 11th, stalling the backend for every chat.
`PRAGMA analysis_limit = 400; ANALYZE;` makes it use the `msg_id` index: 1,381 ms to 0.2 ms on the live database, in 0.8 s, writing only
the statistics. `aiondx-model-refresh.js` (`dbUpkeep`) now does it once a day, and at once when the statistics are missing. Tests: 30.

## November 11th, 2026 (second release): the prompt cache, measured from each answer

The usage tap already sees every Messages call Claude makes. `watchStart` now also looks at each answer's first bytes (decompressed
in one synchronous step per chunk when gzip, br or deflate; a sync flush accepts a cut-off stream, and no zlib stream is left running)
until `message_start`, then stops looking; the answer goes to Claude untouched. A request with `x-claude-code-agent-id` or
`x-claude-code-agent-type` is not the main conversation and is left out. `startCache` keeps
`aiondx.cache.conv.<chat>` = { at, until, ttl, read, write, ctx, model, calls, rebuilt } in AionUi's settings store: until is the latest
moment the cache can still exist (each call's time plus the length it wrote; a read-only call keeps the length), rebuilt is the last
call that wrote most of its context again (with the minutes since the call before, and early when the record's until had not passed).
Written when the length changes, on a rebuild, at each turn's end, otherwise at most once a minute; a new process starts from the
chat's earlier record; the process waits up to 2 s for its last write before it exits. Measured first with `tools\probe-cache-headers.js`.
Tests: `test-stream-proxy.js` 60 (12 new: a gzip answer, a subagent's left out, a read-only call written at the turn's end, a 5-minute
write keeping the later until, a rebuild, a gzip answer cut inside `message_start`, brotli, a new process continuing the record, a
plain JSON answer writing nothing). The stand-in Claude in that test now reads answers with plain http and a synchronous unzip: Node's
fetch decompresses with zlib streams and printed a libuv assertion on exit.

## November 12th, 2026 (0.27.0)

- Cache length changes (R-101, `claude-stream-proxy.js`): the record keeps `tailUntil` (the newest part) and `longUntil` (a part written for
  an hour, which a read refreshes at its own length); `ttl` is the newest part's. `aiondx.cache.acct.<account>` records the account's length
  and its changes, with a log line.
- Compaction (R-103): the tap reads the share of each main request that is system prompt and tools (`readShare`); on Claude's
  `compact_boundary` the launcher writes `aiondx.ctx.conv.<chat>` = post_tokens + that share of the last call's context.
- One sign-in per account (R-106, `claude-account-router.js`): an account folder with a full Claude Code sign-in (access token and renewal
  key) runs its chats on it and no token variable is set; `"signIn": "token"` keeps the token. Claude Docs: a chat bound to no project follows
  the registry's `accountDocs`; with Docs on, an inherited connectors-off switch is cleared. Measured on a real Personal chat through the new
  router: Claude Docs' 8 tools, 13 claude.ai skills.
- Chats on a drive (R-102): when the data folder is portable (`aiondx-portable.json`), each chat's Claude history is copied to
  `<data>\claude-history\projects` when its process ends and read from there at a resume (`test-portable-history.js`).
- Renamed skills (`aiondx-model-refresh.js`, `skillRepair`): chats and assistants that name a built-in skill whose folder is gone get its
  renamed counterpart (aionui- to aiondx-), the old row is marked deleted, an undo record is kept. Run on the developer's database: 234 chats.
- A partial index for AionCore's scheduled-task message lookup (`aiondx_messages_cron`; 117 ms to 1 ms measured on a copy).
- Tests: test-stream-proxy.js 67, test-account-switch.js 24, test-model-refresh.js 38, test-portable-history.js 4.

## December 14th, 2026 (0.28.10): an account's own domain

`projectSetup` reads the account's `domain` from the launcher config before the old rule ("work" in its label makes it a work account).
`"any"`, which every account added in Add an agent gets, is allowed in every project and owns its domain; `"work"` and `"personal"` are
taken as they are; an account without one keeps the old rule, so nothing changes for the accounts set up before. A project's `accounts`
list may also name an account by its key. Verify: `node patches\0002-claude-model-currency\test-docs-strict.js` (5 checks).

## December 17th, 2026 (after 0.28.12): a chat the database does not have runs on the default account

The release tests' own profiles start Claude chats that this PC's database does not have. The launcher found no agent for them and left
them on the default Claude folder, whose own sign-in had expired, so every test that needed a real Claude turn failed ("OAuth session
expired"). Now a chat that is not in the database runs on the config's `defaultAccount` (its token, its folder), but only when the database
was read (a busy or unreadable database guesses nothing) and the launch came with the default folder: no `CLAUDE_CONFIG_DIR`, and the
profile folder is the real one (a Work agent, started with its own home, is left alone). `readChat` now says whether it read the database
(`read`) and found the chat (`found`). On a PC without a launcher config (everyone else) nothing changes.
Verify: `node patches\0002-claude-model-currency\test-unknown-chat.js` (5 checks; the 0.28.12 launcher fails the first).

## Model names with their version (2026-12-21)

claude-stream-proxy.js and aiondx-model-refresh.js show "Opus 5.6" where Claude Code sends the bare name "Opus" (version from resolvedModel, else the description). Values unchanged. Why, tests and the install note: `! LLM Files/2026-12-21_New-model-ids-not-in-picker-fall-back.md`.

## Every start gets the current models (December 21st, 2026)

The run at AionDX's start asks each account's Claude catalog again (before, one under six hours old was reused, so a model released since was
missed). A Codex provider asks `codex app-server` for `model/list` on every ChatGPT sign-in on the PC and writes the Codex picker: the models
of all sign-ins, effort levels from the current model, as AionCore builds it. Test: `test-model-refresh.js` (41, two for Codex).

## December 22nd, 2026: "ask first" asks

The approver read a chat's mode from `conversations.extra` only. In AionCore 0.2.2 a switch in the chat's or the lane's picker changes
`acp_session.session_config`, `runtime.current_mode_id`, and `extra` keeps the mode the chat was made with. The team-wide switch also changes
`extra.session_mode`, but `extra.current_mode_id` was read first. So a Claude chat made in `bypassPermissions` and switched to `default`:

- was still approved here, and AionCore never saw the request;
- was put back into `bypassPermissions` by the repair, at its first request after the switch. Claude reported that mode, and AionCore stored it.

The other way round, a chat made in `default` and switched up to `bypassPermissions` was not approved here.

Which mode counts now, the first one there is: what AionCore last set in this process (`set_permission_mode` on stdin), `acp_session`
`runtime.current_mode_id`, `extra.current_mode_id`, `extra.session_mode`, the mode the process was started in. The last one counts only when the
database can be read and holds nothing for the chat, or for a launch that is no AionDX chat.

- The database is read fresh for every approval and for the repair, up to three times when it is busy. When it can't be read, the user is asked.
- The repair runs only when AionCore has set no mode in this process.
- While a line from AionCore is only half here, nothing is decided: it may be the switch away from bypass. A request that comes in meanwhile waits
  for the rest of the line, is decided then, and goes on to AionCore when it is no longer ours to approve. The last line before the end of input
  counts too, also without its line end.

A chat an earlier version put back into `bypassPermissions` is stored that way and can't be told from one that was meant to be there: its owner
has to switch it once more.

- Tests: `test-stream-proxy.js` 103/103. With the proxy from before December 22nd, 21 of them fail.
- Live: `node tools/test-live-ask-first.js --stage <stage>`, 24/24 on the real core with this launcher and proxy and a stand-in for Claude
  (`tools/fake-claude-asks.js`: no sign-in, no paid call), also after a restart of the app. With the proxy from before,
  the switches don't hold. `--proxy <file>` runs it with another proxy.

## December 22nd, 2026: claude.cmd takes node from the PATH only

`claude.cmd` looks for `node.exe` (then `.com`, `.bat`, `.cmd`) on the PATH and starts it by its full path. The search runs from the Windows
folder, so an empty or relative PATH entry, `.` included, doesn't mean the working folder. Claude still starts in the folder it was called
in, with the PATH and variables it had, and a project's own `build.bat` still runs by its bare name. Entries in quotes work.

- Without node, Claude itself starts, as before. Its exit code now comes back, and an argument with a `)` no longer breaks that start.
- AionDX's chats start through `claude.exe` (patch 0005) when it is there. `claude.cmd` is for when it isn't, and for a direct call.
- The longest command line it takes is about 30 characters shorter, because node's full path is on it.
- Tests: `node patches\0002-claude-model-currency\test-claude-cmd.js` (50 checks, a few seconds).

## December 22nd, 2026: a message doesn't make Claude open the files it names

AionCore tells every Claude chat not to read files on its own because a message names them with `@` (core-0048). Claude Code understands that
since 2.1.299. A native Claude used only through AionDX doesn't update itself, so an older one can stay on a PC for months. For those the
launcher sees to it:

- `claude-account-router.js` knows the version of the Claude it starts, now also when the config names one (`claudeExe`). A version it can't
  tell counts as old.
- For a Claude older than 2.1.299, `claude-stream-proxy.js` writes `\@` for `@` in the text of messages from AionCore. The agent still sees the
  path and can open the file itself, with the chat's permissions. Mail addresses stay as they are. Other lines keep their bytes.
- 2.1.299 and newer read no file, but tell the agent that the user mentioned those files and that it should read them. For a message from
  another person's PC that is wrong. So the proxy changes the `@` there as well, in the whole message as soon as it holds AionCore's marker
  (`[[AION_REMOTE_MESSAGE]]`). Every other message keeps its bytes: a hand-typed `@path` still gets Claude's own hint, and pasted code stays
  as it is.
- An older Claude that has to start without the proxy (`"streamProxy": false`, or the proxy can't be loaded) starts with
  `CLAUDE_CODE_DISABLE_ATTACHMENTS=1`. It then gets none of Claude Code's own attachments, not only no files.
- The chat shows the message as it was written: AionCore keeps its own copy and takes only the id from Claude's echo.

Limits: a newer Claude that starts without the proxy still gives that hint, for another person's message too. All of this holds for chats
that start through the launcher. Only if the launcher's own files are missing does `claude.exe` (patch 0005) start Claude directly, and an
older one then works as before. A PC without Node.js is covered: the installed app brings its own. In Claude's own history a changed message
has the backslash.

- Tests: `node patches\0002-claude-model-currency\test-old-claude.js` (32 checks, about 10 seconds).
- With the real 2.1.283 and a stand-in for the model: no named file and no folder reaches the model, with the proxy and without it. Without
  this change they do. With 2.1.354 the hint is gone from another person's message and stays for the user's own.

## December 22nd, 2026: an agent that works for a team on another PC

AionCore starts such an agent with `AIONDX_HOSTED_MEMBER=1` (exactly that value; it doesn't set the variable for any other start) and
decides itself what the agent gets. It names no chat for it, so the launcher picks only the program and the account, like this:

1. If the variables it is started with name a sign-in or a provider, that counts: `CLAUDE_CONFIG_DIR`, `CLAUDE_CODE_OAUTH_TOKEN`,
   `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY`, `ANTHROPIC_BASE_URL`, `ANTHROPIC_PROFILE`, `ANTHROPIC_FEDERATION_RULE_ID`, one of Claude
   Code's switches for a cloud provider (`CLAUDE_CODE_USE_BEDROCK` and the like), or a user folder other than this PC's own. A `CLAUDE_CONFIG_DIR` that is
   the user's own `.claude` doesn't count, as a portable AionDX sets it for every start. The agent's own variables are among them, and so is
   a provider chosen in cc-switch. The default account's key never goes to a provider's address.
2. Otherwise it runs on the default account of the launcher's list (`defaultAccount`).
3. Without a list or a default account, or if the list can't be read, it runs on this PC's own Claude sign-in.

In an ordinary chat the default account wins over the agent's own key or folder. A provider wins over it there too (see the end).

It moves at its next start when the default account changes. An entry of the list for the agent itself doesn't count yet, and neither do the
settings that move a chat to another agent or account (`aiondx.agent.conv.<chat>`, `aiondx.account.conv.<chat>`).

The launcher adds no folders (`--add-dir`), no pinned skills and no plan hooks (`--settings`), keeps `--strict-mcp-config`, and leaves
claude.ai's connectors and artifacts off, whatever the project of the chat says. AionCore's arguments go on unchanged and in order, an empty
one too. If the launcher itself fails, Claude still starts with the connectors off.

- Without the chat's id, the launcher also leaves out what it does for other chats at a start: the proxy (except its usage tap, see December
  26th, 2026), the refresh of the model list, the launch record, and moving a command line of more than 30,000 characters into files. Windows takes one of up to 32,767.
- As for other chats, the session it goes on with is brought along when the account has changed, and an AionDX on a drive keeps a copy of its
  history there. The user's own notes about the folder (`memory`) are not brought along.
- Tests: `node patches\0002-claude-model-currency\test-hosted-member.js` (45 checks): started as
  AionCore does it now, and with a chat named. On the launcher before this change, nine of them fail.

## December 22nd, 2026: work on another person's message asks

With core-0050, AionCore asks the user about each call an agent makes for a message from another person's PC, through a hook of its own. The
approver would say yes to such a question in the user's place when the chat is switched to `bypassPermissions` just as the message is let in.
So a question whose `decision_reason` begins with `Asked because this is work on a message from` goes on to AionCore, whatever the mode. Any
other question is handled as before.

- The text is `FOR_OTHERS` in `claude-stream-proxy.js` and `ASKED_FOR_OTHERS` in AionCore (`aionui-common/src/others_work.rs`). A test on each
  side has it written out, so changing one makes a test fail that names the other.
- Without core-0050 no question begins that way, and nothing changes.
- Tests: `test-stream-proxy.js` 106/106. Without the new condition, two of the three new checks fail.

## December 23rd, 2026: an account and another provider

When a chat's start names another provider (an address, a cloud provider or an Anthropic profile), the default account of the launcher's list
stays out and the chat runs on that provider. A helper program on this PC (`127.0.0.1`, `localhost`) counts as one only if the start brings a
key for it. An account tied to an agent stays out as well when that agent's own variables name the provider. An account the user picked
for the chat wins, and all of the provider's variables go. The default account also stays out when its sign-in would come from a token file
and the `settings.json` in its folder names a provider.

- A chat moved to another agent gets that agent's variables, with those the user added to it, in place of its own agent's. If the new agent has a
  sign-in or a provider of its own, the start's provider stays behind.
- The refresh of the model list keeps to the same rule: it asks for an account's models at Anthropic, and for those of an agent whose own
  variables name a provider there. The model list in a folder's settings isn't refreshed from another provider.
- Test: `node patches\0002-claude-model-currency\test-account-address.js` (93 checks, about 25 seconds).

## December 24th, 2026: claude.cmd without the router

When `claude.cmd` starts Claude Code itself in a chat, it sets `CLAUDE_CODE_DISABLE_ATTACHMENTS=1`, since it doesn't know the version.
`test-claude-cmd.js` covers it.

The launcher, the model lists and their refresh look for Claude Code and Codex in PATH folders given in full; empty and relative entries are passed
over. Test: `node tools\test-planted-programs.js`.

## December 26th, 2026: the plan's usage for an agent that works for a team on another PC

AionCore names no chat for such an agent, so it can't ask AionDX how much of the plan is used. Its launcher now reads that from the answers
Claude gets anyway, and `aiondx usage` (patch 0007) shows it to the agent.

- Claude starts as before: the same program, the same arguments in the same order, and AionCore's own pipes. Only `ANTHROPIC_BASE_URL` points to
  the usage tap in `claude-stream-proxy.js`, which passes each request on to the address the start had, or to Anthropic. Nothing else of
  the proxy runs: no approvals, no Unsend, no cache or context report, and no message is changed.
- Each reading replaces the one before in a small file in the temp folder, `aiondx-plan-usage-<process>-<random>.json`: the time, the
  status, and for the 5-hour and the weekly window how much is used, when it resets and its status. No account, plan, name or key. Claude gets
  the file's path as `AIONDX_PLAN_USAGE_FILE`.
- The file goes when Claude ends by itself. If AionDX stops the launcher, as End does, the file stays until a later start of such an agent
  removes it: only files with exactly this kind of name, older than a day, whose launcher no longer runs.
- Claude starts without the tap, as before, when the tap can't start, `usageMeter` or `usageTap` is `false`, `AIONDX_NO_USAGE` is `1`, another
  provider is named, the start is no session (`--version`), or `HTTPS_PROXY`, `HTTP_PROXY` or `ALL_PROXY` is set: the tap doesn't go through a
  network proxy.
- Not covered: the usage meter in AionDX's window has no reading for such a chat.
- Tests: `node patches\0002-claude-model-currency\test-hosted-member.js`, with a stand-in for the service on 127.0.0.1 and the built `aiondx.exe`.

## December 31st, 2026: the user's message comes first after a stop

Claude Code keeps messages that arrive in the middle of a turn in a queue of its own. After an interrupt it starts the next turn with the oldest one, and
a message marked `text_not_typed` (a teammate's) never shares a turn with one the user typed. When a teammate's message was waiting, the user's
lightning message was read last.

`claude-stream-proxy.js` now holds an interrupt back for a moment when the user wrote a message less than 10 seconds before it and others wait ahead of it. It takes those out of Claude's queue
(`cancel_async_message`), lets the interrupt through, and sends them again behind the user's message.

- Claude drops a message whose uuid it has seen, so each goes back under a new uuid of the same length. AionCore keeps seeing the old one, and never hears of the cancelling.
- A message Claude has read already isn't sent again. If Claude doesn't answer within 1.5 seconds, the interrupt goes through anyway, and a message that is given back later is still sent, once.
- A Stop without a new message, or with an older one, passes unchanged.
- Not covered: Codex, and an agent that works for a team on another PC (it has no proxy).
- Tests: `node patches\0002-claude-model-currency\test-stop-first.js` with a stand-in, `node tools\test-live-dead-line.js` with the real Claude Code in the built app.
