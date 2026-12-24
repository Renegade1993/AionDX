# Core-0048 · No child process finds the core's own secrets

`0001-agent-environment.patch` changes the `aionui-runtime` and `aionui-app` crates of AionCore v0.2.2
and adds a test to `aionui-ai-agent` and a paragraph to the two architecture documents. It has no line of
the federation patches in it. Applies after [core-0028](../core-0028-human-only-routes/PATCH.md).

## What went wrong

The desktop app starts AionCore with secrets of its own in its environment. Core-0028 removed one of
them, only from the environment made for agents that speak ACP. Other programs that the core starts still
inherited them. Now none does. Please update from 0.28.15 or earlier.

## What changes

- **When the server starts.** It reads its secrets and removes them from its own environment before any
  other thread exists (`CoreSecrets::take`, right after the command line is read). A child can't inherit
  what isn't there, whichever library starts it.
- **At every spawn.** The shared spawn `Builder` removes the same names, and so does the environment made
  for ACP agents. What a library or a plain `Command` starts (Explorer, `taskkill`, the shell tool and the
  MCP servers of aionrs) has only the first safeguard.
- **One list.** Both safeguards go by `SECRETS` in `aionui-runtime/src/core_env.rs`.
- **Two more names.** `JWT_SECRET` signs the sessions, and `AIONUI_ENCRYPTION_SECRET` is the root of the
  key for stored credentials. The desktop app sets neither. Where an operator does, children inherited
  them the same way, so they are on the list too. The services now get both from the configuration. The core
  reads no other secret of its own from the environment.
- An agent keeps its own `AIONUI_RUNTIME_TOKEN`. The subcommands keep their environment, because
  `aioncore secret` reads two of the names itself.
- Nothing new is logged. `CoreSecrets` prints which secrets there are, never a value, and `AppConfig`,
  which holds them afterwards, can no longer be printed.

The desktop app needs no change. It makes a new value for each start of the core and puts it only into
the core's environment.

## Limits

- Nothing the core starts inherits a `JWT_SECRET` that is set for the whole PC any longer, because the core
  signs its own sessions with that value. An agent or MCP server that needs one gets it in its own
  environment settings. In an extension's settings `${JWT_SECRET}` is replaced by nothing.
- Run `aioncore secret` in the shell that has the operator's variables, not through an agent. There it
  can't see the secrets the running server uses, so it judges by the database alone.
- A name that the user adds to the environment settings of one agent or MCP server still reaches it.
- On Linux and macOS a subcommand passes the names on to the login shell that it asks for the `PATH`.
- This closes the environment and nothing else. Agents run as the same Windows user as the core, with
  that user's rights to files and processes.
- This was made for Windows, the only system AionDX ships for.

## Verification

The tests use made-up values and look for them in a child's environment by name and by value.

1. **Eight new tests, all passing:** four in `aionui-runtime` (`core_env`), one in `aionui-ai-agent`
   (terminals) and three in `aionui-app` (one for the services, two in `child_environment_e2e`). The main one
   starts the real server with all three secrets. Each program it starts writes down which of the names and
   values it found: every known agent's command, Claude, Codex, Antigravity and an ACP agent in a chat, a
   scheduled job, the MCP and ACP connection tests, an extension's hook, and an MCP server that aionrs starts
   by itself. None finds any. The sign-in with the bootstrap secret works in the same run.
2. **They fail without the change:**
   - The main test and the terminal test fail on the code before it.
   - Without the removal at the start, only the MCP server that aionrs starts finds them.
   - Without the names in the shared list, the tests of the `Builder`, of the ACP environment and of the
     terminal fail.
   - The other four tests are no such proof. `an_empty_bootstrap_secret_is_still_none` holds on the old code
     too. The tests of `CoreSecrets::take`, of its `Debug` text and of the services' configuration use code
     that didn't exist before.
3. **Whole workspace**, on the joined core with this change: 10,073 tests passed and 77 failed. The same 77
   fail, name for name, on the state before it.
4. **Clippy** on `aionui-runtime`, `aionui-process`, `aionui-ai-agent` and `aionui-app`, all targets: nothing
   in the lines of this change. With `-D warnings` it stops at an older line, `config.rs:101`
   (`collapsible_if`).
5. **Not started by any test:** Explorer or `open`, `taskkill`, `netsh`, the office tools, keep-awake, and the
   shell, search and Git tools of aionrs. On Windows, the test leaves out the MCP server that aionrs starts
   if the PC has an aionrs configuration of its own, and says so.

## Revert

Remove this folder and rebuild the core from the clean tag.

## 0002: claude reads no file that a message names by itself

`0002-file-mentions.patch` changes `aionui-runtime` (`core_env.rs`, `spawn.rs`) and the test
`child_environment_e2e` in `aionui-app`, and the title test in `aionui-session` (`codex_title.rs`). Applies after 0001.

### What went wrong

Claude Code can read a file that a message names with `@` by itself. That is meant for text the user types,
and in AionDX a message can also come from elsewhere. Recorded with Claude Code 2.1.354 and the arguments the
core uses.

### What changes

- Every process the core starts gets `CLAUDE_CODE_DISABLE_FILE_MENTIONS=1`. The shared spawn `Builder` sets
  it as the last thing before the start, so neither a cleared environment nor an agent's own environment
  settings undo it. That covers new and resumed chats, team members, scheduled jobs, connection tests and Claude
  behind an ACP adapter. Other programs ignore the variable.
- Nothing new is logged.

### Limits

- An `@path` that the user types by hand is no longer read by itself either. The agent opens the file with its Read tool, which
  follows the chat's permission mode. The @ menu of the page also attaches the file, so the agent gets its full path in the list
  of attached files, as before.
- Claude Code knows this switch from 2.1.299 on. For older versions AionDX's launcher of claude (its own 0002) does it.
- It relies on Claude Code keeping this switch. Repeat the recording with each new version that AionDX is tested with.
- What aionrs or another library starts by itself doesn't go through the `Builder`. No Claude agent is
  started that way.

### Verification

- **The real server** (`child_environment_e2e`): the program found as `claude`, in a chat and in a scheduled job, the other
  agents, the connection tests and an extension's hook all have the variable set to `1`. The ACP agent in the test
  has `0` in its own settings and gets `1` all the same.
- **The real Claude Code 2.1.354** with the core's arguments and `stream-json` input: with the switch it read
  no file and listed no folder by itself in any tried form of a message from another PC.
  A resource of an MCP server (`@server:uri`) isn't read in this mode, with or without the switch.
- **It fails without the change:** with the line in the `Builder` taken out, the ACP agent keeps its `0` and the test fails.
- `aionui-runtime` and `aionui-process`: 102 tests pass, 8 fail; those 8 are on the list of tests that failed before.
- The test of core-0044 that lists every variable of the codex title process now names this one, too (test only).
- The tests of the 12 other crates that start programs this way: the only failures are ones that failed before as well. Clippy on
  `aionui-runtime` and `aionui-app`, all targets: nothing in the lines of this change.
