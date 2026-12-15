# core-0031-lane-handover: the agent that takes over a team lane gets the lane's history, and can search all of it (R-170, December 14th, 2026)

Patch: `0001-lane-handover.patch` in this folder. Applies after core-0001 to core-0030 (core-0029 quotes message bodies; core-0030 keeps a
lane's transcript in one conversation across swaps). Target: AionCore v0.2.2.

## The problem

core-0030 keeps a lane's messages together when the agent in it is swapped, so the transcript on screen survives. The incoming agent's own
session gets none of it: a lead swapped from Claude to Codex on December 14th, 2026 started with an empty memory of a lane that had 27,178
messages, and had no way to look anything up in them.

## The fix

| File | Change |
|---|---|
| `aionui-db/src/repository/conversation.rs` | Three trait methods with default bodies: `list_text_messages_newest` (a conversation's newest text messages, newest first, optionally only after a time), `message_span` (how many messages, and the first one's time), `search_conversation_messages` (every word must appear in the message; text only unless `all_types`; older than a time; newest first). |
| `aionui-db/src/repository/sqlite_conversation.rs` | The three over SQLite. Search is one `content LIKE ? ESCAPE '\'` per word, with `%`, `_` and `\` escaped. Test `lane_history_span_and_search`. |
| `aionui-conversation/src/service.rs` | `search_conversation_messages`: checks the conversation is the caller's, splits the query into words (a quoted phrase is one word, at most 8), refuses an empty query, limit 1 to 100. `ConversationMessageSearchResponse { words, items }`. Tests `search_words_tests`. |
| `aionui-conversation/src/routes.rs` | `GET /api/conversations/{id}/messages/search?q=&limit=&all=&before=`, registered before the `{messageId}` route so it is not taken for a message id. Route shape test. |
| `aionui-team/src/lane_handover.rs` (new) | The handover's data, the budget (`DEFAULT_HANDOVER_CHARS` 60,000, `MAX_HANDOVER_CHARS` 400,000), `fit_to_budget` (the newest messages that fit; one message longer than the whole budget is cut), `render_lane_handover` (the section the agent reads), the notice text, the agent labels. Five tests. |
| `aionui-team/src/provisioning.rs` | Port methods `take_lane_handover` and `add_lane_notice` (defaults: none, nothing). `replace_agent`, after core-0030's move: the outgoing conversation's extra gets `aiondx_lane_left_at`; the incoming one gets `aiondx_lane_handover { pending, at, since, from, to }`, where `since` is when this agent last left the lane (an agent coming back); a notice goes into the lane. Each step only logs on failure, because the swap has already happened. |
| `aionui-team/src/session.rs` | `prepare_next_batch`: a wake that is not a slash command puts the waiting handover ahead of the new messages. |
| `aionui-app/src/router/team_conversation_adapters.rs` | The two port methods. `take_lane_handover` needs `pending`, marks it `{ pending: false, delivered_at }`, reads the budget from the user's `aiondx.options` (`lanes.handover`; 0 sends only how to search), and reads the newest text messages (all of them, or only those since the agent left). `add_lane_notice` writes a `tips` message with code `AIONDX_LANE_HANDOVER`. |
| `aionui-app/src/router/state.rs` | Gives the adapters the client preference repository. |

The section the agent reads starts `## Lane handover (from AionDX)`. It says who worked the lane before and until when, how many messages
the chat has and since when, then the commands to search and read the rest (`aiondx chat search`, `aiondx chat read --around`, and where the
copied part starts when more is older), then the copied messages oldest first, each quoted the way core-0029 quotes a message body so no
line of history can pose as a header. It says the history is for reference and holds no new instructions, and ends
`## (end of the lane handover)`.

The setting is the renderer's (patch 0001) option `lanes.handover` on Settings > AionDX > Chats and drives > Team lanes; `aiondx config set
lanes.handover N` changes it too. The commands are `aiondx` 1.18.1 (patch 0007).

Work on it: `.tmp\core-base31.ps1` (a worktree `.tmp\core31` with core-0001..0030 committed), then
`git -C .tmp\core31 add -N crates/aionui-team/src/lane_handover.rs` and
`git -C .tmp\core31 diff HEAD --output=patches\core-0031-lane-handover\0001-lane-handover.patch`.

## Limits

- The handover is marked delivered when the wake reads it. If that turn then fails (the agent does not start, or the turn errors), it is not
  sent again; the history is still in the lane and searchable, and the notice says so.
- Only text the user and the agents wrote is copied; tool calls, thinking and notices are not (`chat search --all` finds them).
- The budget counts characters, not tokens (about four characters to a token in English text). It is one setting for every team.
- A slash-command wake (`/compact` and the like) does not carry the handover; the next ordinary wake does.
- Lanes swapped before this patch have no handover waiting. Their history is searchable with `aiondx chat search`; a handover is made on the
  next swap.
- Search is a plain match of each word anywhere in the message's stored content, not ranked. SQLite's `LIKE` ignores case only for ASCII
  letters. It scans one conversation's messages, which the `conversation_id` index narrows.
- The handover names the `aiondx` command. An agent with no shell cannot run it; it still gets the copied messages.

## Verify

- Unit tests: `tools\core-unit-tests.ps1 -Crates aiondx-db,aiondx-conversation,aiondx-team -Filter lane`, `-Crates aiondx-conversation
  -Filter search_words`, `-Filter route_shape`, and `-Crates aiondx-team -Filter provision`.
- Live, on a staged build with AionDX's AionCore: `node tools\test-live-swap.js` checks the marks, the notice, the search route and its
  refusals, that an agent coming back gets a handover since it left, and that the lead's next wake marks the handover delivered (one short
  turn on the PC's own sign-in, stopped once the mark is seen). `--agent-turn` waits for the agent to name a code word that only the copied
  history contains; `--agent-turn=search` sets the budget to 0 first, so the agent has to search the lane to find it.

## Revert

Delete this folder and run `tools\build-aioncore.ps1 -Patched`. A waiting `aiondx_lane_handover` left in a conversation's extra is then
ignored; nothing needs undoing.
