# Core-0049 · What an agent can do with its runtime token

Five patches for AionCore v0.2.2, each at its place in `patches\core-order.txt`:

- `0001-agent-token-limits.patch`: the limits themselves, and the mode of a new teammate
- `0002-joined-modes.patch`: what joining it with core-0047 needed
- `0003-later-fixes.patch`: fixes from the later reviews. One more is in `core-0052-member-mode\0002-team-keeps-its-mode.patch`
- `0004-server-values.patch`: an agent sees the MCP servers without their stored values
- `0005-test-names.patch`: two stricter tests, nothing else

They belong together with [core-0058](../core-0058-aionrs-settings/PATCH.md), [core-0059](../core-0059-plain-names/PATCH.md) and the window's
half, which is in the app patches [0001](../0001-renderer-dx/PATCH.md) and [0009](../0009-identity/PATCH.md).

## Why

Every agent gets a runtime token, so that AionDX's own tools work for it. Until now the core kept a list of what that
token may *not* do. Now it keeps a list of what it may do, and everything else is the user's. Please update from an
earlier version.

## What changes

- **A list of what is open.** An agent's token reaches only what AionDX's own tools for agents use. Everything else,
  also whatever is added later, answers `403 HUMAN_ONLY_ROUTE` and says that the user can do it in the window.
- **Its own chat, its own team.** An agent changes settings only in its own chat, and writes only into its own team,
  under its own name. Replacing, restarting and pausing members is for the lead of the team.
- **Never more than its own level.** A chat that an agent makes gets no more rights than the agent has, and doesn't change what AionDX
  remembers for the user's next chat. A scheduled job runs without asking, so one that an agent sets up or changes in a chat that asks is
  off until the user switches it on. After a run the chat is in its own mode again.
- **New teammates.** A teammate that the lead's agent adds may do no more without asking than the member of its team that may do the most.
  If its assistant can only work without asking and the team asks, the user is asked first, on a card that says "This teammate will work
  without asking you". A yes is for that one teammate only. Members the user adds aren't limited.
- **Chats that ask, ask.** An agent that asks the user before it acts can't change what is set up for every chat, nor
  store or start a program as an MCP server or agent.
- **Stored keys stay with the user.** An agent sees whether a key is set, not the key. It can add a new model provider, but
  the key and the address of a saved one change only in Settings. The same goes for remote agents. A saved MCP server that an agent
  changes needs all its values again.
- **MCP servers through the core.** An agent calls a saved MCP server by name, with a tool and its arguments. The core
  starts the server, applies a time limit and ends the server with everything it started, also when the agent is
  stopped. Stored values are hidden in answers and errors.
- **The window asks.** Moving a chat to another account and making a team are the user's decision when the agent is one
  that asks; dissolving a team always is. The core says which it is, who asks and when, and takes none of that
  from the agent.
- **Changes are announced.** The core records each change an agent makes to the MCP servers and to the settings, and the
  window shows it. The newest notices are kept, and recent ones don't drop out. If too many come at once,
  the core refuses the next change until some are older.
- **Assistants' texts.** An agent reads and changes the rules and skill text only of an assistant that exists, by its
  exact id, and in a language written like `en-US`.
- **Skills, for everyone.** An import can't take the name of a built-in skill. Exporting replaces only a link; if a real folder
  or file has that name, it is an error and nothing is deleted. A skill of the user's own that has a built-in one's name
  can now be deleted; after that the built-in one is used again.

## Limits

- An agent that you let run AionDX's settings commands can change what later chats start with.
- A skill that already replaces a built-in one stays in force until it is deleted. It can't be renewed by importing it
  again; give it another name.
- An MCP server keeps its stored values only when an agent sends it back exactly as the list shows it. To change anything about how it
  runs, the agent needs all its values, or the user does it.
- This doesn't hide the values of the MCP servers that an agent's own chat is set up with from that agent.
- `aiondx mcp call` starts a listed server twice, once for its tools and once for the call. Each may take the whole time limit.
- An agent sees the program of a server only up to the first space in its path; `C:\Program Files` may have one. If more is hidden, it doesn't
  get the text of a failed connection test either, only the error code. Arguments belong in their own field.
- A server of the Settings > Tools list with a `${NAME}` in its settings works for agents only from the AionDX MCP file.
- A rule or skill text that was stored under a language name of another form is no longer used on its own, and is not
  removed with its assistant.
- When the user stops a member of a team, that is forgotten once the idle member is cleaned up.
- A message from another chat whose turn fails is not sent again, and nobody is told.
- The list of notices isn't a full record. If the window was closed for long, look at the settings themselves.
- Connection tests of MCP servers no longer follow to another origin, also from `http` to `https` on the same host, and
  also when the user starts the test. The test then says "HTTP 301 from server"; enter the new address.
- The result shown with an MCP server is that of its last test. Test it again if you rely on it.
- An import under the name of a scheduled job's skill fails without saying why.
- Ending an MCP server with everything it started was tested on Windows only, not on Linux or macOS.
- An agent can read the user's other chats, and send a message to one of them under its own name.
- This limits the token and nothing else. Agents run as the same Windows user as the core, with that user's rights
  to files and processes.

## Verification

- **All of AionDX's core patches together, on Windows:** every test of the whole core, 11,068 passed, 63 failed and 57 ignored. All 63 are old
  failures, known by name from before this patch. `agent_token_reach_e2e`, which calls the core as an agent does, has 53 tests, all passed.
- **Broken on purpose:** 126 parts were broken one at a time, and a test failed for 124 of them. The other two are the length of
  one time limit, 30 minutes, and one place that calls a check; the check itself has a test. For the later fixes it was 31 more, all noticed.
- **Clippy** has nothing on the lines of this patch.
- **In the app, with the window's half of this:** 10 checks, all passed. The window asks before a team is made or ended and before a chat moves to
  another account. A no changes nothing, a yes does it. The requests are written as the `aiondx` tool writes them; no agent runs in this check.
- **Moving a chat to another Claude account by hand,** in the app with the real Claude Code 2.1.354, two made-up sign-ins and a stand-in for the
  model: 13 checks, all passed. The next message starts the agent with the second account's sign-in, no call with the first one's
  arrives any more, and the old agent has ended. The chat still knows what was said, and its mode and model stay as they were. Moving it back works
  the same way.
- **Not tested:** adding an account through the sign-in window, moving a member of a team, and an agent that makes these requests itself.

## Revert

Remove this folder together with the part of the app patches 0001 and 0009 that asks the user about an agent's request, and rebuild the core.
