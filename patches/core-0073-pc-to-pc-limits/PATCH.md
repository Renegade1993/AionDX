# Core-0073 · Limits and records for work with other PCs

## The federation log

- What a paired PC can cause as often as it likes is one line a minute for each kind and outcome, followed by the number of the others.
- Lines about who is paired, and about this PC's own keys, are also in `federation-pairings.log` beside it. A file
  that reaches 1 MiB is kept as `.1`, in place of the one before it, and a new one begins.
- A person's status names up to 20 revoked PCs, then their number.

## Agents that work here for another PC's team

- **The accepted mode.** An agent that leaves the mode its owner accepted is stopped, and the chat says: "This agent works for a team on another
  PC and could not be kept in the mode you accepted, so it was stopped. It starts in that mode again." The owner has nothing to do.
- **Modes that don't ask.** `dontAsk` and `auto` count as accepted only when that very mode was accepted. A tool call made in another such mode
  is put to the owner as a question. That is no stop.
- **The accepted model.** When claude names another model than the accepted one and calls it, the agent is stopped, and the chat says: "This agent
  works for a team on another PC and did not run on the model you accepted, so it was stopped. If that happens again, end it there and accept a
  new request with another model." The same model with a smaller context window counts as the accepted one, with a larger one it doesn't.
- **After three stops for the model in a row** the agent is no longer started for its team's messages, and the chat says: "This agent works
  for a team on another PC and did not run on the model you accepted, at least three times in a row. It was stopped, and it no longer starts
  by itself for that team. To let it start again, write to it here: that works once it has finished an answer on the accepted model. Or end
  it there and accept a new request with another model." The owner ends it and accepts a new
  request with another model, or writes to it: a turn that runs to its end lets it start for messages again. Another kind of failed turn
  neither counts nor resets the count. The count is per acceptance and starts anew when AionDX restarts. Stops for the mode don't count.

**Known limits**

- claude names its model at the start of a turn. A change in the middle of a turn is noticed only when claude names the model again.
- claude can change its model by itself, for example to repeat a request that was refused. Then the agent is stopped as described above.
- A real claude as a member of another PC's team has not been tested.
- When claude's own list doesn't say which model an accepted entry stands for, the running model is written to the log and not compared.

## Limits on what a paired PC can use

| Limit | Value | Why |
|---|---|---|
| Calls of one device | 1200 a minute | 1000 messages, the rest for answers, states and pings |
| Bytes of one device | 128 MiB a minute | twice 1000 messages of 64 KiB |
| Body of a call on a session, at the listener | 2 MiB | |
| Every other body there | 256 KiB | |
| Bodies above 64 KiB at the same time | 32 MiB in all, 8 MiB for one source | one source can't take all the room |
| Unknown revoked devices recorded | 1000 for one person | the stored status still names and keeps out every one |
| Withdrawn messages marked at once | 200 | other work gets the database in between |

- Over a limit on calls, bytes or room the answer is `busy`. The session stays, and the other PC sends the call again later. The notice that a
  pairing has ended is always taken.
- The listener speaks HTTP/1, one request at a time on a connection, and a request has to say how long its body is.

## Pairing and revoking

- On the PC that holds the person key, a PC of one's own that was unpaired stays in the list as `unpaired`, and can be revoked there.
- A PC with a person key joins another person only when none of its own PCs is unpaired and not revoked. Otherwise it says what to do first.
- A device this PC has on record is always revoked by its person's status, however long the list is.
- When a PC is cut off, all its waiting mail is taken back in the next round, and the turns that run on it are ended. One that ends slowly
  holds up nobody else's.
- The same answer, state or end of a seat arriving twice changes nothing the second time.

## Handoff

- While a card asks this PC's user first, the agent that offered the handoff is told `awaiting_approval` with the card's id. After the yes it is
  `offered`.

## Verification

- `aionui-federation, pairing and revoking`: `an_unpaired_pc_of_ones_own_is_listed_and_can_be_revoked`, `an_own_pc_unpaired_by_0_28_17_can_be_revoked`, `only_own_pcs_that_arent_paired_are_listed_as_unpaired`, `an_own_pc_that_didnt_finish_pairing_again_keeps_its_name`, `a_pc_that_got_its_certificate_but_didnt_finish_joining_can_be_revoked`, `a_pc_with_an_unpaired_own_pc_joins_no_other_person`, `an_unpaired_pc_that_was_only_pending_keeps_its_name`, `a_long_list_of_revoked_pcs_arrives_in_a_handshake`, `revoked_devices_unknown_here_are_recorded_up_to_a_maximum`, `a_device_on_record_is_revoked_however_many_there_are`, `a_status_reports_only_the_devices_that_werent_revoked_yet`
- `aionui-federation, mail`: `a_block_takes_back_all_mail_at_once_however_much_there_is`, `a_turn_that_doesnt_end_holds_up_no_other_peers_withdrawal`, `much_withdrawn_mail_is_marked_in_parts`, `an_accepted_state_answer_or_end_leaves_no_record_of_its_own`, `words_that_come_before_the_answer_to_the_request_are_sent_again`
- `aionui-federation, limits`: `only_http1_is_spoken`, `large_bodies_take_room_before_theyre_read`, `a_body_has_to_say_how_long_it_is`, `room_is_held_as_long_as_the_work`, `a_device_gets_its_number_of_bytes_a_minute`, `a_device_over_its_calls_of_a_minute_goes_on_later_on_the_same_session`
- `aionui-federation, log and handoff`: `who_is_paired_is_also_kept_apart`, `what_a_peer_repeats_is_one_line_a_minute_in_the_log`, `what_a_window_counted_is_told_once_it_is_over`, `this_pc_revoked_is_in_the_log_once`, `the_agent_is_told_that_its_handoff_waits_for_the_user`
- `aionui-session`: `a_hosted_member_on_another_model_is_known`, `a_mode_that_does_not_ask_counts_only_when_it_was_accepted`
- `aionui-common`: `a_failed_lookup_is_no_refusal`
- `aionui-conversation`: `a_hosted_members_agent_on_another_model_is_stopped`
- `aionui-team, session_service_integration`: `one_stopped_for_its_model_three_times_isnt_started_for_mail`

## Revert

Take the patch out of `core-order.txt` and rebuild. Nothing is stored in a new
form, and there is no new database migration. `federation-pairings.log` stays where it is and is no longer written.
