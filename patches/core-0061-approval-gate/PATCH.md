# Core-0061 · Antigravity keeps asking when another chat in the folder runs in Full Auto

Four patches for AionCore v0.2.2, in this order, after [core-0062](../core-0062-approval-content/PATCH.md) and core-0063:

- `0001-approval-gate.patch`: the approval hook stays in every mode. It touches the session, agent, conversation, team, session-message,
  channel, scheduled-jobs, common and app crates.
- `0002-reason-in-the-team.patch`: the team's window says why a member can't ask.
- `0003-hook-answer-time.patch`: the hook answers in time, and hooks further up count too.
- `0004-unasked-tools.patch`: `agy` is stopped when it runs a tool without asking. It goes in after core-0055.

## What went wrong

AionDX starts `agy` with `--dangerously-skip-permissions` and registers its own approval hook in the project's
`.agents/hooks.json`. That file is what makes `agy` ask. It belongs to the folder, so all Antigravity chats there
share it.

- A chat that started in Full Auto, or switched to it, deleted the file. Another chat in the same folder still
  showed Default, but its tools ran without a question.
- If the file couldn't be written when a chat left Full Auto, only the log said so. The chat showed Default and
  asked nobody.

## What changes

- The file stays in the folder in every mode. `agy` calls the hook before each tool, and the core answers by the
  mode of the chat that calls: Full Auto gets a yes at once, every other mode a card. Full Auto chats now get the
  hook's address and token too.
- The core checks the file before every turn and at every switch to a mode that asks. If it is missing or different,
  the core writes it again, as a whole and in one step.
- If the hook can't be put in place, no turn starts in a mode that asks. The chat shows the reason, and can be
  switched to Full Auto. A switch to a mode that asks fails, and the old mode stays. Full Auto goes on.
- A switch from Full Auto to a mode that asks now also reaches the turn that is running.
- The hook calls the core directly, never through a proxy from the environment. A proxy can't reach this PC's own
  address, and every tool would have been denied.
- The hook answers no by itself after 25 seconds, also when the core hangs or its own input never ends. `agy` waits 30 seconds for a
  hook and then runs the tool.
- If a team can't leave Full Auto because of an Antigravity member, the team's window gives the reason behind the member's name.
- If a switch can't be saved and the agent refuses to go back to its old mode, the core stops the agent. The next one
  starts in the saved mode. This goes for every agent.

### Every way a turn can start

All of them end in `start_turn` in `aionui-session/src/backend/antigravity/conn.rs`, which checks the hook right before it starts
`agy`. Nothing else in the core starts `agy` for a turn. A refused text isn't sent again by itself, except mail from another PC.

| Who starts the turn | How it gets there | What they see when it's refused | Test |
|---|---|---|---|
| The user, in the window or from the phone; the Loop | `ConversationService::send_message` | The reason in the chat, once per text. | `each_typed_text_shows_the_reason_once_and_the_chat_stays_usable` (the Loop sends the same way) |
| A text that waited behind a turn | the backend's own queue, `start_next_queued` | The same, as a turn of its own. | `a_queued_text_that_finds_no_gate_says_so_in_the_chat` |
| A text after a restart of the core or of the chat's agent | `send_message`, with an agent built anew | The same. The core keeps no typed text over a restart. | `after_a_restart_the_gate_is_checked_anew_and_the_agents_events_say_why` |
| A teammate, the lead, or the user writing to a member | the team's mailbox, `run_agent_turn_admitted` | The lead gets a mail that says why, at the first refusal. The message stays unread and comes along with the next work the member gets; until then nothing tries it again, so the lead is told once. For mail that waits for the lead itself, each new try of mail from another PC counts as new work; that does no harm. The member shows an error, but isn't paused. | `the_lead_hears_why_a_member_cant_work_and_nothing_is_lost`, `the_lead_gets_the_reason_and_the_user_sees_it_once` |
| Anybody writing to the lead | the same | The reason is in the lead's chat. The message stays unread. | `a_refused_lead_keeps_its_mail_and_writes_none_to_itself` |
| A scheduled job, or "Run now" | `run_agent_turn` | The job counts as failed and shows the reason. | `a_task_whose_agent_may_not_start_fails_with_the_reason` |
| Another chat of the user | `send_message_of_agent`, also for a message that waited | The sending chat gets one message from AionDX that says why. A refusal of that one is told to nobody, or two such chats would write to each other for ever. | `the_sender_hears_why_whether_its_message_went_at_once_or_waited`, `two_chats_that_cant_start_dont_write_to_each_other_for_ever` |
| Another PC | the lead's mailbox, with leave to send | The mail stays unread and doesn't count as delivered. It's tried again for 24 hours. After that the sender hears that it expired, as before, but not why. The lead's chat shows the reason once, not at every try. | `mail_from_another_pc_stays_unread_and_never_counts_as_delivered` |
| Telegram and other channels | `send_message` | One sentence without details, as others may read along. Before, the placeholder stayed for ever. | `a_missing_approval_hook_is_told_without_its_details` |

What agents are told is one of five fixed sentences. The reason in the chat can name the project's hooks, and whoever made the
project chose those names. So the chat shows at most three, in quotes, on one line, cut to 60 characters, and only letters, digits,
spaces and `-_.'` of them. It doesn't name the folder.

A refusal no longer marks Antigravity as unavailable for the user's other chats.

### A project's own hooks

The core used to overwrite the project's own `hooks.json`. Now it keeps the other entries and replaces only its own.

An entry that isn't switched off with `"enabled": false` stops the modes that ask, and the error names it.
Google's documentation doesn't say which hook wins when several answer, one possible answer is `auto_approve`, and
each hook runs a command that nobody is asked about. The same goes for a `hooks.json` in `.agent`, `_agents` or
`_agent`, and for one in any of these folders further up, as far as the root of the repository:
[Google's documentation](https://antigravity.google/docs/customization-discovery/) says that `agy` reads those too. The core never
writes to a folder above the chat's. It never overwrites a file it can't read.

### When `agy` runs a tool without asking

`agy` updates itself, and a version could stop reading the project's `hooks.json`. So the core watches for it in every mode but Full
Auto. When `agy` reports that a tool has run which changes something, and its hook hasn't called once since this `agy` started, the core
ends `agy` with everything it started. The turn fails with the reason, which names the tool. From then on the chat takes no turn in a mode
that asks, until AionDX is restarted. Full Auto works. Whoever started the turn hears it as described above.

- **One tool has run by then,** and another may have begun. The core learns of a tool only from what `agy` reports.
- Tools that count: `run_command`, `write_file`, `edit_file`, their older names `write_to_file` and `replace_file_content`, and every call
  of an MCP tool. When another tool finishes without a call, the core writes its name to the log and does nothing else.
- Each `agy` gets a number that its hook sends along, so a late call from the turn before doesn't count.
- In Full Auto the turn goes on, as the user has allowed everything there. But the core remembers what it saw: a switch to a mode that
  asks is refused with the reason, during that turn and after it, and also after a scheduled job's run in Full Auto.
- If the system refuses to end `agy`, the chat says that it may still be working. Stop tries it again.

## Limits

- **Scheduled jobs that carry an agent setting run in Full Auto, so this doesn't protect them.** The core gives jobs that mode when they
  are made. The same goes for chats that Telegram and other channels start.
- If AionDX is restarted before a refused member could start, its kept messages come along only once the user has written to the team
  again. That holds for all mail from before a restart.
- A chat that opens without the hook doesn't say so by itself. The reason comes with the first message.
- The app's Loop doesn't know this reason. It says that the last turn failed and tries again up to ten times, or without end when
  it's set to go on until stopped.
- The check for tools that ran without asking is meant for a version of `agy` that doesn't load the hook. It isn't complete, it doesn't
  cover `agy`'s own sub-agents, and it's no protection against an agent that sets out to get around the hook.
- After a restart of the chat's agent the core no longer knows which steps it has seen. If `agy` showed an old tool again then, with its
  beginning and its end, the check would take it for a new one. Nothing says that `agy` does this.
- If two PCs or two installations of AionDX share a project folder, the modes that ask aren't reliable there. Use a folder of its own
  for each.
- An entry that another installation of AionDX has left in a folder further up stops the modes that ask, like any foreign hook.
- `agy` started by hand in such a folder is denied every tool, because the hook finds no AionDX to ask. That was
  already so after a chat in Default. Removing the entry `aionui-permission-bridge` from `.agents/hooks.json` ends it,
  until the next Antigravity chat there.
- The file now also appears in projects that only have Full Auto chats.
- The core checks the project's hook files before each turn. It doesn't check every way in which `agy` can be set up, so don't rely on a
  mode that asks alone in a project you don't trust.
- Hooks that the user has set up for all projects still count. The core doesn't refuse a turn because of them; it writes a warning to
  its log.
- What `agy` does with the file is taken from [Google's documentation](https://antigravity.google/docs/hooks). The
  tests use a stand-in for `agy`.

## Verification

- **All of AionDX's core patches together, on Windows:** every test of the whole core, 11,068 passed and 63 failed. All 63 are old failures, known
  from before this patch.
- **The first two parts alone, on Windows:** 4,382 tests passed and 8 failed. The 8 fail without this patch too. One more test, of Codex's modes, failed once in
  the first run; it then passed 25 times alone and in a repeat of its whole suite. This patch doesn't touch it.
- **The first two parts with core-0049, core-0052 and the patched engine:** 4,558 passed, the same 8 failed. On a very busy PC five more tests of other parts
  failed in the first run, four by their time limits and one by a timer; all five passed when repeated.
- **Deliberate breaks:** 78 parts of the patch were broken on purpose, and each time the test meant for it failed.
- **Clippy:** no warnings in the patch's lines.
- **Not tested:** macOS and Linux, and the real `agy`. Three things only the real one can show: that it asks in Default in a normal
  folder, that it asks in a subfolder of a git repository, and that a tool doesn't run when its card stays unanswered for 40 seconds.

## Revert

Remove this folder and rebuild the core from the clean tag.
