# Core-0052 · A team member keeps the mode the user gave it

Four patches, applied in this order:

- `0001-member-mode.patch`: a Claude member told to ask first keeps asking, and what counts as asking first for another person's mail.
  Applies after [core-0042](../core-0042-remote-sender/PATCH.md).
- `0002-team-keeps-its-mode.patch`: the same for every agent and every saved mode, and for a mode that is set for the whole team. Applies after
  core-0047 and core-0049. It also holds core-0049's last change: one function says whose an assistant's old-style file is.
- `0003-more-tests.patch`: tests only, for `0002`: a teammate the user adds starts in the team's mode, what each mode's word allows, and a start
  whose place is gone doesn't wait for a mode switch.
- `0004-hosted-member.patch`: setting the team's mode leaves out a member that works for a team on another PC.

# `0001`: a Claude member told to ask first keeps asking

## What went wrong

A member the user had set to ask first could come up in full auto. It happened when the member started without a session
to go on with: it had never had a turn, its context was reset, or its session was lost in a crash. Every start of a team
member writes the backend's full-auto mode into its settings, and that counted then. The check for another person's mail
still read the saved mode and took the member for one that asks.

## What changes

- **A start without a session keeps a saved mode that asks**, for a chat that starts claude: `default` or `plan`. Any other
  saved mode changes nothing (`0002` makes it count as well). That is also so at the very first start: a member made from an assistant with such a
  permission already had it as its saved mode, but still began in full auto.
- **A turn that is sent again** goes by the saved mode too, also when the user switched it in between.
- **Only claude's `default` counts as asking.** `plan` no longer does, because claude leaves it by itself once a plan is
  approved. Aion CLI (aionrs) doesn't in any mode. A team with any other member holds another person's mail, unless the
  grant has `wakeInBypass`. The page's own list (app patch 0022), for a core without the guard route, says the same.
- **The saved mode has to ask as well**, not only the one the running agent reports. A member listed as claude whose chat
  would start another agent doesn't count.
- **A scheduled job made or changed in a team member's chat** leaves the chat's mode alone, whichever of the two
  keys for a team its settings have. A run still switches it (since core-0049 only until the run ends). Antigravity never counts as asking, so there the job's
  mode is saved as before (core-0049 leaves it alone in every chat).
- **While the lead works on another person's message** in a team that asks, its token can't add or replace members over HTTP
  (403 `ONLY_USER_ADDS_TEAMMATE`). The tool for it was refused already (core-0042). Only the live session knows whose message
  it is, so meanwhile the token can't stop the session or remove the team either (403 `ONLY_USER_STOPS_TEAM`), and in a team
  without a live session it adds and replaces nobody (403 `TEAM_NOT_RUNNING`). The user can do all of it at any time.
- **Two routes are closed to an agent's token** (`human_only.rs`, core-0028). `PATCH /api/conversations/{id}` changes only
  `name`, `name_source` and `pinned`; with more, a lead could have changed which agent a member's chat starts.
  `POST /api/teams` is for the user only, because a new team starts in full auto and could have been given the task.
  Both answer 403 `HUMAN_ONLY_ROUTE`. The user's window isn't affected, and none of AionDX's own tools used them that way:
  `aioncore config conversation rename` sends the name, `aiondx team create` asks the window.

# `0002`: a team keeps the mode the user gave it

It changes the crates `aionui-common`, `aionui-ai-agent`, `aionui-assistant`, `aionui-conversation`, `aionui-app` and `aionui-team`.

## What went wrong

1. A new claude, codex or antigravity member was created in the team's mode, and its first start replaced that with full-auto. In a team
   that is set to ask, the new member didn't.
2. A mode set for the whole team went to every member as the same word. Most backends don't know the others' words, so a running member could
   refuse it. That went only into the log, and the user was told that it had worked.
3. A member the user had set to ask was back in full-auto after its context was reset, or when it lost its session in a crash. Without a
   session, a start ignored the mode picked last and took the one the chat was created with. This happened in chats outside a team as well.
   A new member whose assistant has a permission of its own (a fixed one, or the last one picked on it) got that one instead of the team's.
4. A new agent in a member's slot started in full-auto in a team without a mode, also when the agent before it asked.

## What changes

- **A start leaves the mode alone** when the team has one, the first start included. A member without a stored mode gets the team's. In a team
  without a mode, a new member still starts in full-auto unless its assistant has a mode of its own (Aion CLI members now too), and stays in it until the user picks another mode.
- **In a team that asks, Codex members start in "Read only" and ask before they change anything.** Another mode can be picked for each member.
- **A mode picked for one member stays that member's**, also after a restart. When the mode is set for the whole team, a member keeps its own
  one only if that is no freer than the team's, also if the team already had this mode. The answer names those that kept theirs.
- **A new member** works in the stricter of the team's mode and its assistant's.
- **Each member gets the team's mode in its own words**: when it's created, when it comes back into its slot, and when the mode is set for the
  whole team. A mode the user picked for a member stays marked as its own when the member comes back into its slot. A word the backend has itself stays. Another one becomes the mode that allows as much without asking, or a stricter one. What
  can't be placed becomes the mode that asks. Codex's `auto` becomes "Accept edits" for Claude and Antigravity, never full-auto.
- **A switch that a running member refuses is reported**, and so is a member whose own mode can't be read or whose word for the new one can't be
  told, with the names of all members that stay in their old mode, also at their next start, and what the user can do about it. The team and
  the other members have the new one.
- **If a mode set for the whole team can't be saved for a member**, its agent goes back to the old one, unless that is freer. Then the agent stays in the new
  mode and the message says that the member starts in the old one next time. An agent that refuses to go back is stopped, so it starts again in
  the saved mode.
- **A mode picked in the chat itself that can't be saved** is taken back as before, also to a freer one, and the user gets an error.
- **A member that works for a team on another PC** stays in the mode it was accepted in and is told nothing when its team's mode is set.
- **An agent that doesn't answer to a new mode within 10 seconds is stopped** and counts as one that refused. Until now it could hold up the
  whole team, and also a scheduled task's end and the next start.
- **While a scheduled task runs in a chat**, a restart, or making the chat into a team, goes by the mode from before the run and not by the
  task's. If that isn't known, the chat's saved one counts, and without one the mode that asks.
- **The mode picked last outlives the session.** A chat that starts a new session works in it, whether its context was reset or its old
  session can't go on. This goes for chats outside a team as well.
- **Before a running member is stopped to start again**, its mode is compared with the stored one, and the stricter one is stored. Codex,
  Antigravity and Claude only tell the mode they were started in or asked for, so for them the stored one counts. If that can't be read or saved, the member isn't stopped and the restart is reported as failed. A
  mode switch that hangs holds up the stop for 5 seconds at most.
- **A new agent in a slot** starts in the stricter of the mode the last one had and the team's, in its own words.
- A running codex gets its full access mode under the name in its own list.
- **Changing a chat's settings through its own route** (its folder, for example) now takes the same lock as the other writers of those
  settings, so it no longer brings back a mode that was changed at the same moment.
- An Aion CLI agent that left YOLO is replaced in a mode no freer than the one it left for. If that start fails and the user then picks
  another mode, the picked one now counts at once.

# Both

## Limits

- Members that started in full-auto before these patches stay in it, as the core can't tell that from the user's own choice. Setting the team's
  mode once more fixes it.
- The core knows the words of Claude, Codex, Antigravity and Aion CLI. Another agent gets the team's word as it is, unless that's full-auto.
  If it doesn't know the word and is running, it refuses, and the user is told. If it isn't running, the word is saved and nothing is said.
- Codex has no mode that only edits files without asking. In a team set to "Accept edits" it gets `auto`, which also runs commands in the
  project's folder without asking.
- If a slot is emptied while its agent is already being built, that agent still comes up and is stopped afterwards, as before.
- Codex chats that still have another agent's word saved from before these patches, `default` for example, start in "Read only" once they have
  lost their session.
- Asking first shows the user a request before it runs. What the user allows can start something that doesn't ask: a new
  chat, a scheduled job or another program.
- Whether a team asks first is checked when its lead gets the message, not again for each step of the work that follows.
- A scheduled job always runs without asking. The chat goes back to its own mode when the run ends (core-0049).
- The rule that a lead adds nobody while it works on another person's message holds for teams that ask first. Allowing a
  person to wake a team that doesn't ask is a decision to trust that person.

## Verification of `0001`

The tests of the changed crates and routes pass, apart from old failures that have nothing to do with this patch: three path
tests in `aionui-team`, and two tests of the old database's renaming in `aionui-app`, which can only pass on the branded
source. The release checklist has the counts of the full run. Each rule was cut on its own, and the tests named here failed:

| Without | Fails |
|---|---|
| the saved mode at a start | `a_member_that_never_ran_starts_in_the_mode_its_team_was_set_to`, `a_member_whose_context_was_reset_starts_in_the_mode_its_team_was_set_to`, `a_member_made_from_an_assistant_that_asks_asks_from_its_first_start`, `a_chat_without_a_session_starts_in_a_saved_mode_that_asks` |
| the saved mode for a turn sent again, `plan` at a start, or only modes that ask | `a_chat_without_a_session_starts_in_a_saved_mode_that_asks` |
| the agent the chat really starts, in the check | `a_member_listed_as_claude_whose_chat_starts_another_agent_counts_as_not_asking` |
| `plan` off the list | `a_team_is_guarded_only_when_every_member_is_known_to_ask`, `no_backends_bypass_mode_counts_as_asking`, `a_team_is_known_to_be_unguarded_only_by_a_member_that_surely_does_not_ask` |
| Aion CLI off the list | the last two of the row above |
| the saved mode in the check | `a_claude_whose_stored_mode_does_not_ask_is_unguarded_although_it_asks` |
| only the name and the pin of a chat | `a_conversation_patch_changes_only_the_name_and_the_pin`, `an_agent_cannot_change_the_data_of_a_chat` |
| `POST /api/teams` for the user only | `making_a_team_is_human_only_and_reading_teams_is_not`, `an_agent_cannot_call_a_human_only_route_but_the_user_can` |
| a job made or changed in a team chat saves no mode, by either team key | `a_job_made_or_edited_in_a_team_chat_leaves_the_mode_it_asks_in`, `a_job_made_or_edited_leaves_a_team_members_saved_mode_alone` |
| what the lead's token may add, replace, stop or remove | `what_the_leads_token_may_do_depends_on_its_work`, `a_lead_working_for_another_person_adds_nobody_to_a_guarded_team` |

The live steps `P2-W1` to `P2-W7` and `P2-WA1`, `P2-WA2` (`tools/fed-live/ask-first.js`) do it with a real Claude Code
against a stand-in API. W2 to W7 fail on a build without this patch.

## Verification of `0002`

On Windows, with 4 test threads, on the version joined with core-0047, core-0049 and the patches between. "Known" are tests that fail in the
same way without this patch.

| Tests | Passed | Failed |
|---|---|---|
| `aionui-common`, all tests | 162 | 0 |
| `aionui-ai-agent`, all tests | 1111 | 1 known |
| `aionui-assistant`, unit tests | 126 | 0 |
| `aionui-conversation`, all tests | 729 | 2 known |
| `aionui-cron`, all tests | 291 | 0 |
| `aionui-team`, all tests | 974 | 3 known |
| `aionui-app`, the eight programs about teams, members and modes | 128 | 0 |

Two of the last ones expected that a teammate the user adds starts in full-auto although its team asks. They now expect the team's mode.

64 rules were broken on purpose, one at a time. At least one test failed for every one of them.

## Revert

Remove `0002` alone, or this folder, and rebuild the core from the clean tag. Without `0001`, put claude's `plan` and aionrs into the page's list
in patch 0022 again.
