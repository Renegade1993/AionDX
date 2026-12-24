# Core-0047 · A mode switch reaches a running Aion CLI chat

Two patches, applied in this order: `0001-aionrs-mode.patch`, and `0002-review-fixes.patch` with what its review found. Together they change
the crates `aionui-ai-agent`, `aionui-common`, `aionui-conversation`, `aionui-cron`, `aionui-team` and `aionui-app`, and this text describes
both. They build on core-0042.
AionDX switches Aion CLI off by default. Two parts concern every agent: a switch and a start no longer pass each other, and a chat that
comes back into a team or gets one keeps the stricter mode.

## What went wrong

- **The switch.** An Aion CLI chat started in YOLO kept running tools without asking after a switch to Default. The engine (aionrs
  v0.2.11) copies its approve-all setting when it's built and doesn't ask the approval manager while that's on. The mode picker only
  changes the approval manager.
- **The restart.** A team member set to Default was back in full-auto after a restart. Starting a member writes the full-auto mode into
  its chat. Other agents survive that because they save the mode they run in elsewhere. Aion CLI doesn't.

- **A switch during a start.** A start read the stored mode and needed seconds until its agent could be found. A mode set for the team in
  between was stored and reported as done, while the agent came up in the old one.

## What changes

- The engine always starts with its approve-all setting off, after all settings files are read. The approval manager decides in every
  mode, so a switch counts from the next tool on, also in the middle of a turn.
- The engine refuses a skill with hooks or allowed-tools when that setting is off. An agent that starts in YOLO has its skills allowed
  explicitly, so they still work there. Deny rules still win. In Default and Auto-edit they're refused, whatever the settings files say.
- An agent that leaves YOLO is replaced before its next turn, because the engine keeps what its skills brought along for as long as it
  lives. The conversation stays the same. A turn under way goes on to its end, and until then the agent counts as one in YOLO. If the
  switch is to Auto-edit, that turn asks about everything, as Auto-edit doesn't ask about skills. The new agent never starts in a freer
  mode than the one picked, also when saving that one failed.
- "Always allow" counts once in an agent that was in YOLO. What was always allowed before is forgotten with the agent that is replaced.
- For messages from other people, an Aion CLI agent never counts as one that asks, whatever its mode, because not everything it does
  brings up a question.
- A start waits for a mode switch under way in its chat and then reads the stored mode again, whatever the agent is. While an agent is
  starting, a switch is refused with "is starting" and nothing is stored. Two switches of the same chat run one after the other.
  (`mode_gate.rs`)
- A mode picked in a chat is stored before the switch is reported, whatever the agent is. Other agents than Aion CLI saved it themselves,
  but a moment later, so a restart right after the switch could read the old one.
- A chat that comes back into its team works in the stricter of its own last mode and the team's. A chat that is made a team's lead keeps
  its last mode. If its running agent and the stored mode differ, the stricter one counts. Codex and Antigravity only tell the mode they
  were started in, so for them, and for Claude, the stored one counts.
- Neither needs the chat's old folder: a chat whose folder is gone can still come back and gets the team's.
- A picked mode that can't be saved is reported as an error, and the running agent goes back to the mode it had, or to the
  stored one if that's stricter. When a mode set for a
  whole team can't be saved for a member, the error names that member. A member whose chat was deleted doesn't count.
- Changes of a chat's settings at the same moment no longer undo each other. Whoever writes them holds one lock from reading to writing
  (`hold_extra`): a mode, the MCP selection, the folder, a scheduled task, the session's key, the recovery after an error. The route that
  changes a chat's own settings follows in core-0052.
- When a team is dissolved, an Aion CLI chat keeps the mode it had in the team, also if its assistant has a fixed permission.
- Starting an Aion CLI team member leaves its mode alone, and a mode picked for a member is saved in its chat. A chat outside a team
  isn't touched: an assistant with a fixed permission still goes back to that one.

## What users notice

- `auto_approve = true` in an `.aionrs.toml` no longer overrules the picker. Whoever relied on it picks YOLO instead. It no longer lets
  skills with hooks or allowed-tools run in another mode either.
- A new Aion CLI team member starts in its team's mode. If the team has none it's full-auto, as before.
- A mode set for the whole team can be another agent's word. Aion CLI now takes a full-auto word as YOLO, `acceptEdits` as Auto-edit
  and anything else as Default, for members that run, that don't, and that are added later.

## Limits

- **Not everything Aion CLI does brings up a question**, also in Default. After a switch to Default, what is already under way carries on
  to its end.
- A team with an Aion CLI member never counts as one that asks, so mail from another person doesn't wake it by itself.
- **A new Claude, Codex or Antigravity member still starts in full-auto, also when it's added to a team set to ask**, as before. One whose
  team is set to ask afterwards does ask (`0001` of core-0052). `0002` of core-0052 does the rest.
- A mode a running agent of the team refuses is only logged, as before. The team keeps the new mode, that member its old one. Teams with
  different agents are the likely case, because each has its own words for the modes. `0002` of
  core-0052 reports it to the user.
- A scheduled task sets its own mode again before every further step of its turn, also over one picked meanwhile.
- A start waits until the running agents of its own chat have answered a switch. While one of them is
  slow to answer a switch for the whole team, the other running members can't be restarted either.

## Verification

On Windows, with 4 test threads. "Known" are tests that fail in the same way without these patches.

| Tests | Passed | Failed |
|---|---|---|
| `aionui-common`, unit tests | 121 | 0 |
| `aionui-ai-agent`, unit tests | 1024 | 1 known, 4 under load |
| `aionui-ai-agent`, integration tests | 51 | 0 |
| `aionui-conversation`, unit tests | 559 | 2 known |
| `aionui-cron`, all tests | 286 | 0 |
| `aionui-team`, unit tests | 559 | 0 |
| `aionui-team`, `session_service_integration` | 221 | 3 known |
| `aionui-app`, `remote_mail_e2e` | 6 | 0 |
| `aionui-app`, `member_mode_e2e` | 5 | 0 |
| `aionui-app`, `team_e2e` | 60 | 0 |
| `aionui-app`, `hosted_member_access_e2e` | 10 | 1 known |

The four under load wait for something with a time limit. They failed in the full run on a busy PC, and each passed 3 of 3 times when run alone.

Two tests that these patches don't touch each failed once in one of several runs and passed in the others: `coalesces_burst_into_single_write`, which depends on
timing, and `collect_idle_logs_selected_agent_with_idle_fields`, which reads the log.

35 rules were broken on purpose, one at a time, and 27 more after the review. At least one test failed for every one of them. The lock
has no test of its own in three places: the folder of a scheduled task, the session's key, and the recovery after an error.

No model was called: the engine runs for real, but its model server is a stand-in, and the other agents in these tests are stand-ins.
