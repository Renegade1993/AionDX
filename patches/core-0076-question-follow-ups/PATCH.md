# Core-0076 · An answer counts for the question on its own card

It belongs with core-0061 (Antigravity's approval hook) and core-0062 (Codex's approvals).

## What it changes

**Claude's cards about a tool have numbers of the core's**, as Codex's have. The options that allow something carry the number (`allow@…`), and a
yes counts only for the question with that number. A no needs none: it's a no to whatever is open under the id. Cards on which Claude asks the
user something are answered with their own labels and have no number. AionDX for phones gives back the number it was shown.

**Numbers count on for the chat**, also when its agent's process starts again. Each run of the core begins its counts at the time it started, in
seconds, so a card from the run before has no number that comes again. Antigravity's questions and those of agents that speak ACP take theirs from
the same place.

**Questions end with their process.** When Claude's or Codex's process has exited, or the chat is ended, its open questions leave the list, and
each card is told. When an Antigravity process ends, the questions of its turn end; those of the next turn stay.

**A yes to a question that is over is refused**, and whoever gave it is told that the approval is out of date. That goes for Claude, Codex and
Antigravity, and for the answer to a question of Claude's as well. A no still goes through, and a card can always be closed.

**Antigravity's list of open questions is complete** at any moment, and a question it has stopped waiting for isn't in it.

## Limits

- The refusal of a yes to a question that is over covers Claude, Codex and Antigravity. For agents that speak ACP the values on the card decide,
  as with core-0062.
- The numbers go by the PC's clock when the core starts. If it's set back between two runs, or a chat had more questions under one id than the core
  ran seconds, a number can come again.
- The test against the real Claude Code (`live_claude_hosted.rs`) gives its answer with the card's number now. It was not run, because it needs a
  sign-in. All other tests use stand-ins.

## Verification

- Claude (`claude_questions_test.rs`): `a_yes_counts_only_for_the_question_on_its_own_card`, `a_no_is_for_whatever_is_open_under_the_id`,
  `the_next_process_of_a_chat_counts_on`, `ending_the_chat_ends_its_open_questions`; in `claude_conn.rs`
  `the_end_of_claude_ends_its_open_questions`.
- Codex (`codex_conn.rs`): `the_end_of_codex_ends_its_open_questions`, `ending_the_chat_ends_its_open_questions`.
- Antigravity (`conn_gate_test.rs`): `a_new_session_of_the_chat_asks_under_new_ids`, `a_yes_to_a_question_that_is_over_is_refused`,
  `the_end_of_an_agy_ends_the_questions_of_its_turn_alone`; in `conn.rs` `a_no_to_an_unknown_request_is_not_an_error_and_a_yes_is`.
- The numbers (`question_numbers.rs`): `after_a_restart_no_number_of_the_run_before_comes_again`.
- The way there (`session_agent.rs`, aionui-ai-agent): `a_yes_to_a_question_that_ended_is_refused`,
  `an_answer_to_a_question_that_is_over_is_refused`.
- The phone (`approvals.rs`, aionui-mobile): `a_question_of_claudes_goes_back_with_its_number`.

## Revert

Take the patch out of `core-order.txt` and rebuild. Nothing is stored in a new form.
