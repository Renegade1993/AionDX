# core-0062-approval-content: an approval says what a yes would be for

Patch: `0001-approval-content.patch`. Applies after core-0051. Target: AionCore v0.2.2. No route, no migration.

## The problem

For Claude, a card shows the tool's whole input. For Codex and for agents that speak ACP, part of it never left the core:

- **Codex, file changes.** Codex's question holds only ids, a reason and maybe a folder. The files and the changes are in an item it sent before. The core
  didn't connect the two, so the card asked "FileChange?" without a file.
- **Codex, MCP calls.** The tool, its arguments, a link the server wants opened and what Codex adds in `_meta` were dropped.
- **ACP.** Changes and places were on the first card and missing on the one a page reload brings back. A terminal, picture or other attachment was dropped
  without a word.
- **ACP, the team's own tools.** These are allowed without a card. They were recognised by a server name in the tool's input or by the start of the
  title, and both can hold what the agent's model wrote. The answer was also "always" where the agent offered it.

## What it does now

**Every card of Claude and Codex.** Only an answer the card offers is taken. Anything else, also none at all, is refused with 409 and the card stays open.
Before, an unknown answer counted as a yes. A question card (AskUserQuestion) takes only its own labels and a no; "allow" counted as its first option.

**Codex.** Read from the schema codex-cli 0.179.0 prints of itself (`codex app-server generate-json-schema --experimental`).

- A command's card can be allowed if it names the command or the network host the question is about; the host is said in words. With neither, it offers
  only Deny. More permissions that come with the command (`additionalPermissions`) are said as well.
- An ordinary command that is all on the card keeps "Allow Always", with the sentence "Allow Always is for this exact command in this folder, until this
  Codex session ends." Codex remembers exactly that, whether `availableDecisions` names it or not (see "What Codex's source says"). The yes is for the
  text of the command, not for what a script it starts contains.
- Never "always", at most once: a command whose folder isn't named, more permissions (also with a network host), a part of a command (an `approvalId` of its own), a command a person typed (`humanCommand`).
- Input for a terminal that's already running (`kind: "writeStdin"`): with its text on the card once, without it only Deny. A kind of question that
  isn't known here offers only Deny.
- Otherwise "Allow" and "Allow Always" are there only if Codex offers `accept` and `acceptForSession` in `availableDecisions`, or sends no such list.
- The core remembers the file changes and MCP calls that Codex has begun, until they end or their turn does.
- A file change's card has `changes` (path, diff and kind of each file, for a move both paths) and the sentence "Allow Always lets Codex change these
  files again in any way, without asking, until this Codex session ends."
- "Allow Always" is there only if the card has every changed file in full and with its whole path. A path that isn't a whole one: at most once.
- A question that also asks for a folder (`grantRoot`) can be allowed at most once, and the card says "Also allows writing in <folder> until this Codex
  session ends.": by Codex's protocol that yes holds for the rest of the session.
- The sentences are in the `description` of the question's input, for the first card and the restored one.
- Codex can replace the changes while the card is open (`item/fileChange/patchUpdated`). The card then comes again under the same id with the new changes.
- Each version of a card has its own answers: `allow` and `allow_always` for the first, `allow@2` and `allow_always@2` for the second, and so on;
  `reject` is for all. A yes to an older version is refused with 409, nothing goes to Codex, and the card stays open.
- Codex numbers its questions from 0 in every new process, and a chat gets a new one after a stop, a crash or a rest. The core counts for each chat
  (`question_numbers.rs`), so if a number comes again, the new question's first card counts on (`allow@2`), and a card that is still on a screen
  can't answer it. For ACP agents the call ids are counted the same way.
- If the files aren't known, or one can't be read or lacks its path, its change or its kind (new, changed, gone), the card says so and offers only Deny. The core refuses a yes too. If the files come
  later, the card comes again with them and can be allowed.
- An MCP call's card has the server, the tool, all its arguments and whatever else Codex sent. They are in the question's `_meta`
  (`codex_approval_kind: "mcp_tool_call"`, `tool_name`, `tool_params`), by Codex's own source at rust-v0.179.0
  (`codex-rs/core/src/mcp_tool_call.rs`). Without `tool_params` the
  announced call of that tool decides: its arguments are shown, or the card says that there are none. If no call or several different ones fit, the card
  says that the arguments weren't sent and offers only Deny.
- A Codex that doesn't name the tool there: the core takes the call from what Codex has announced, if only one fits (the same server and the same
  arguments, or the only open call to that server if the question's text names its tool). Otherwise the card says that the call isn't known and offers
  only Deny.
- An MCP question has no "Allow Always": the core's answer can say yes or no, and Codex takes that yes for this one call.

**ACP.**

- The restored card has `content` and `locations` in the form the first one had, and each option's kind in `params.kind`.
- Each attachment that isn't passed on leaves `{ "type": "not_shown", "kind": "terminal" | "image" | "other" }` in `content`.
- What the card can show decides which answers it has. All of it: every answer the agent offers. An attachment is missing, and the input or the change
  with its file is there: allow once, or refuse, never "always". An attachment is missing and there is neither input nor change: only refuse.
- An answer the card didn't offer isn't taken.
- An agent can ask again under the same call id. From the second question on, the answers that allow something have values of the core's own
  (`aiondx-answer:2:0`), so a yes to an older card is refused with 409. The agent gets its own option id back.
- A team tool is allowed without a card only if the core itself gave this chat the team's server, the title is the full name of one of the team's tools and
  nothing else (or the question has the form codex's ACP adapter gives an MCP call of that server), and the agent doesn't call it a command, an edit, a
  delete or a move. It is allowed once, never "always"; if "once" isn't offered, there is a card.

Agents that read the list of open approvals don't get `content` and `locations`, as with `raw_input` (core-0051).

## What Codex's source says

Read at tag rust-v0.179.0, below `codex-rs/`:

- **Commands.** "For the session" is kept under `UnifiedExecApprovalKey` (`core/src/tools/runtimes/unified_exec.rs:91`): environment, program, the
  exact command, folder, terminal or not, sandbox and additional permissions. It is asked for in `core/src/tools/approvals.rs:317` and looked up in
  `core/src/tools/sandboxing.rs:84` (`with_cached_approval`).
- A retry without the sandbox has other permissions, so it's asked anew. Its `approvalId` begins with `sandbox-retry:` (`protocol/src/approvals.rs:273`).
- The memory belongs to one Codex session (`core/src/session/session.rs:2184`), so sub-agents don't share it.
- **Files.** The key is environment and path alone (`ApplyPatchApprovalKey`, `core/src/tools/runtimes/apply_patch.rs:40`). For a move it's **both** paths
  (`file_paths_for_action`, `core/src/tools/handlers/apply_patch.rs:216`). A later change goes through unasked only if all its paths are remembered
  (`sandboxing.rs:102`).
- Questions are numbered from 0 in each process (`app-server/src/outgoing_message.rs:345`, `503`).
- With a reason the question doesn't go through that memory (`core/src/tools/approvals.rs:935` to `955`), so nothing is remembered.
- The paths of the item are whole ones: they are joined with the folder first (`apply-patch/src/invocation.rs:181`, moves at `220`;
  `core/src/apply_patch.rs:49`). `item/fileChange/patchUpdated` has them as the model wrote them (`core/src/tools/handlers/apply_patch.rs:151`).
- **`grantRoot`** is "for the remainder of the session" (`protocol/src/approvals.rs:520`). The schema adds "unclear if this is honored today", and this
  version always leaves it empty (`core/src/tools/approvals.rs:952` and `966`).

## Limits

- Codex: from its schema and its public source, not from a recorded approval.
- After "Allow Always" for files, later changes to them go through without a question. They still show up in the chat, with path and change
  (test `codex_filechange_extracts_filepath_from_changes`).
- Codex doesn't remember an "always" for a file change it gave a reason for. The card's sentence then says more than happens.
- What an ACP agent leaves out without saying so, the core can't know. Read such a card as what the agent says about the call.
- A form or a check of the user's identity (`openai/userVerification`) that an MCP server asks for through Codex can't be filled in here: a yes sends no
  answers.
- A question an MCP server asks by itself isn't the approval of a call. It's shown as Codex sent it.
- Codex could take "always" for an MCP tool in its answer's `_meta` (`persist`). The core doesn't send it.
- The core checks a yes twice: at once, and again when it hands it to Codex. If the changes are replaced between the two, the yes isn't sent, but
  the answer to the window was already "taken", and the new card can disappear until the chat is loaded again. The question stays open.
- The versions of a card count only while the core runs. After a restart of AionDX or of the agent, load a chat again before you answer a card that
  was open before it.
- Between a yes and Codex reading it, Codex could still replace the changes. No client can rule that out: the answer names no version.
- An ACP question without a way to refuse, whose content is all in what isn't shown, has no buttons. Stopping the turn ends it.

## Logging

None added. Changes, arguments and attachments are never logged; the types that carry them print no content.

## Verify

Passed: aionui-common 121, aionui-api-types 539, aionui-session 703, aionui-ai-agent 1045, aionui-conversation 562, aionui-session-message 85 and 29,
aionui-team 559, session_service_integration 221, aionui-mobile 122, aionui-app 57, agent_integration_e2e 16, codex_approval_content 3. Failed: 8 tests
that also fail without this patch on Windows (session_service_integration 3, aionui-conversation 2, aionui-app 2, aionui-ai-agent 1).

Each of 105 rules was switched off once, and each time a test noticed. Clippy finds nothing in the changed lines.

The tests that say the most: `a_replaced_change_is_shown_again_and_only_the_new_one_can_be_allowed` (the whole way inside the core), `over_the_wire_an_old_yes_never_reaches_codex`, `a_yes_counts_only_for_the_changes_it_was_given_for`,
`an_mcp_call_is_shown_with_the_tool_and_arguments_in_its_question`, `an_mcp_call_that_isnt_surely_the_one_can_only_be_refused`,
`what_the_card_leaves_out_decides_which_yes_there_is`, `whatever_only_names_the_teams_server_gets_a_card`,
`a_command_is_only_allowed_as_its_card_offers`, `a_folder_that_is_granted_too_is_said`, `a_moved_file_is_only_allowed_for_good_with_both_paths`,
`a_shortened_path_is_only_allowed_once`, `a_question_under_a_used_number_has_its_own_answers`, `a_question_card_takes_only_its_own_labels`, `an_old_yes_never_answers_a_question_of_the_chats_next_process` (ACP),
`a_chat_has_one_count_for_each_id_and_shares_it_with_no_other_chat`,
`confirmations_show_what_they_are_about_to_a_person_only`.

Revert: remove this folder and rebuild.
