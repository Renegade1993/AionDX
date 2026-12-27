# Core-0084 · What an agent chooses for itself

An agent can open chats and scheduled tasks, and use and set up MCP servers. This patch says which of these choices are the user's.

## What it changes

**Working folders.** For a new chat or a scheduled task, an agent can't choose AionDX's own data folder, a folder above it, or one in it. The
folders AionDX makes for chats stay open to it, and so does the folder its own chat works in. Folders are compared after links are followed.
A chat or a task whose folder an agent chose looks at it again each time it starts, and doesn't start if the folder now leads to AionDX's
data. The user chooses any folder, and choosing it again in the window makes it the user's.

**MCP servers, in a chat that asks before it acts.**

- The agent reaches the servers that are switched on and that its chat has. What counts is the chat's mode at the moment of the call.
- Only the user switches a server on, under Settings > Tools. An agent can switch one off.
- Only the user changes a server that is switched on or that an assistant or a chat uses, its name and description included.
- An agent can't give a switched-off server to an assistant or a chat. What the user gave them stays.

A refusal names the server and says where the user can do it. In a chat that never asks, all of this stays as it was.

**Provider check.** The check of a model provider asks the model one question and offers it no tools.

**Scheduled tasks.** AionDX itself writes down when an agent made a task.

## Limits

- A folder the user chose is the user's: AionDX doesn't look at it again.
- A task from before this patch that runs in AionDX's data folder, outside the folders for chats, stops until the user chooses its folder again.
- A server counts as used as long as an assistant or a chat has it on its list, an archived chat too.
- An agent can change a server that is switched off and that nothing uses. Look at a server before you switch it on.
- The rule for folders is about AionDX's data folder. A folder elsewhere on the PC isn't covered.
- For a chat from before this patch, AionDX doesn't know who chose the folder, so it doesn't look at it again.
- AionDX can tell only for the built-in Claude and Aion CLI when a chat never asks. A chat with any other agent, Codex and Antigravity included, counts as one that asks, in every mode. So does a chat with an agent the user added.

## Verification

In `agent_token_reach_e2e.rs`, through the real routes: `an_agent_makes_no_chat_in_aiondxs_own_folder`,
`a_chat_starts_only_where_its_agent_could_still_put_it`, `a_chats_own_folder_stays_open_to_its_agent`,
`an_agents_job_runs_outside_aiondxs_own_folder`, `an_asking_chat_reaches_only_its_switched_on_servers`, `an_asking_agent_switches_no_server_on`,
`an_asking_agent_changes_no_server_that_is_used`, `an_asking_agent_hands_out_no_server_that_is_off`. In `agent_provider_health_e2e.rs`:
`provider_health_check_offers_no_tools`. Folders one by one in
`own_folders_test.rs` (aionui-conversation).

## Revert

Take the patch out of `core-order.txt` and rebuild. Chats and tasks keep a note that an agent chose their folder, which an older core ignores.
