# Core-0067 · On top of 0.28.16

`0001-on-top-of-0-28-16.patch` applies last. It joins the four core patches of 0.28.16 (core-0037 to core-0040-options-while-stopped) with the
patches that come after them here. Those four stay as they were published.

## What it changes

**Options of a stopped agent (core-0040-options-while-stopped).** The user can still read and change them. In addition:

- Only the user can change them. An agent's call is refused while the agent it is meant for isn't running, for its own chat and for a
  teammate's (core-0028, core-0049), also by the team's own route to a member's model.
- A mode goes through the same switch as for a running agent. It waits for a start that is under way, is noted as the member's own, and is
  saved where that agent's next start reads it, also for Aion CLI.
- The mode shown is the one the next start takes: also after the team was switched meanwhile, and when the agent's catalog doesn't know it. The
  mode of a scheduled task's run isn't remembered as the chat's.
- A chat that works for a team on another PC keeps its accepted mode and model, and its other options can't be changed while it's stopped.
- An option that can't be saved gives an error, and so does one picked while the agent is starting.
- An agent that comes back in the mode it was stopped in is sent the picked one.
- For a chat without a session only the effort is written into its settings; the saved mode counts there anyway (core-0052).

**Outline of a chat (core-0038).** It reads the text rows only, as in 0.28.16, and still leaves out for an agent what came from another PC
(core-0056).

**Live connection (core-0039).** core-0045 replaces its two loops: it does the same, and also ends a write that hangs and a connection whose
sign-in was withdrawn. The test of core-0039 stays.

**Team delivery (core-0037).** When a teammate can't take its messages, AionDX keeps them, as in 0.28.16. On top of that, the error the lead is
shown is now marked as a quote from the teammate's chat, so it isn't taken for an instruction, and an interrupt from the lead also brings back
messages that failed before the user wrote anything in that team. Messages from another PC don't follow this rule: they keep their own time
limit, never pause a teammate, and are never handed over with other messages.

## Verification

`stopped_options_test.rs` in aionui-conversation, `an_agent_gets_nowhere_with_a_dormant_members_options` in aionui-team, and
`only_the_user_can_change_a_stopped_agents_options` and `only_the_user_can_change_a_stopped_teammates_model` in
`human_only_mode_option_e2e.rs`, which go through the real routes. `a_mode_picked_while_stopped_is_sent_to_an_agent_that_loads_its_session` in
aionui-ai-agent.

## Revert

Not by itself: the patches before it don't fit the released ones without it.
