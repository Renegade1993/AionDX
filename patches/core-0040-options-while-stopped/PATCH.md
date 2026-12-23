# core-0040: a stopped agent's model, effort and mode can be changed

Written December 23rd, 2026. Built against AionCore v0.2.2 with core-0001 to core-0039.

## The fault

AionDX's Stop ends the agent's process and holds the chat, so that nothing starts it again but the user (core-0020). AionUi's picker reads
the agent's options before every change, and that read needs a running agent. In a held solo chat `runtime/ensure` was refused; in a team
lane `GET .../config-options` answered 409, because a dormant member counts as "starting" (operation 0). Either way the pick was lost, so
an agent stopped to change its effort could not have it changed until it was sent a message. One day's log held 75 such refusals.

## What it does

- With no agent running, a chat's options come from the agent's stored catalog and the chat's saved choices (Claude Code, Codex,
  Antigravity), which is what its next start uses. Any other agent's are the ones it last reported since AionCore started; an agent that
  has reported none still answers 409.
- A choice made then is checked against the options and saved where the next start reads it: the model and mode as before, the effort under
  the key the start re-applies, an ACP agent's option under its own id. The answer is `observed`. No process is started.
- A chat or lane that has had no turn has no session, and its first start reads what it was made with (`extra`), so its effort and mode are
  saved there as well. The live test found this: the pick was accepted and did not show.
- `runtime/ensure` on a held chat gives those options and starts nothing.
- A dormant team member's options can be read and set, and a dormant member with nothing queued is no longer reported as
  `runtime_starting`, which greyed its picker. A member whose start is under way still answers 409, and so does a chat whose turn is
  starting its agent.

## Files

`aionui-ai-agent/src/session_agent.rs` (`stored_config_options`, `project_config_options`), `aionui-conversation/src/service_ops.rs`,
`service.rs`, `runtime_state.rs`, `aionui-team/src/service.rs`, `team_run/manager.rs`, and tests in each crate.

## Verify

`tools\core-unit-tests.ps1 -Crates aiondx-ai-agent,aiondx-conversation,aiondx-team`: `stored_options_show_what_the_next_start_will_use`,
`a_stopped_agents_options_can_be_read_and_changed_without_starting_it`, `a_stopped_claude_chat_keeps_each_choice_for_its_next_start`,
 `options_of_an_agent_a_turn_is_starting_are_not_served_from_memory`,
`a_dormant_members_options_can_be_read_and_changed`. In the built app: `node tools\test-live-stopped-effort.js`.

## Revert

Remove this folder and build AionCore again.
