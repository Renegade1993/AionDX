# Core-0055 · Claude Code is told when nobody typed a text

`0001-not-typed.patch` touches the team, conversation, agent, session and scheduled-jobs crates of AionCore v0.2.2. Applies
after core-0061's [`0003-hook-answer-time.patch`](../core-0061-approval-gate/PATCH.md).

## What went wrong

Claude Code acts on some words when the user types them: the name of a skill that only the user may start,
`ultrathink`, an `@` mention. The core hands over every text the same way, so Claude Code also acted on these
words in mail from teammates, in messages from the user's other chats and in text from another PC.

## What changes

The core adds `"text_not_typed": true` to the line that carries such a text. Claude Code then reads the words
as plain text. The text itself stays as it was.

Which turns get the mark, in this order:

1. Something in it comes from another PC, also from one of the user's own: marked.
2. Otherwise, something in it was typed by the user: not marked.
3. Only mail from agents: marked. A message from another of the user's chats counts as such mail.

The same goes for a message that arrives in the middle of a turn. The text of a scheduled job is marked if an
agent made the job. The user's own jobs, the Loop's message and a command the user typed aren't marked. When the
core sends a follow-up in the same turn, such as a skill's text the agent asked for, it has the same mark as the
turn. The line for the user's own text is the same as before.

## Limits

- This needs a current Claude Code. It was tested with 2.1.354. Older versions may ignore the field, so keep Claude Code up to date.
- If a teammate's mail and the user's own text share a turn, the turn isn't marked.
- Some texts hold both an agent's words and an action of the user, for example a task that the user reassigns. They count as the
  user's and aren't marked.
- For scheduled jobs the mark goes by who is recorded as having made the job.
- Other agents don't get the mark.

## Verification

- The tests of the five crates the patch touches or that start turns (session, agent, conversation, team, scheduled jobs), together
  with AionDX's other core patches: 3,901 passed and 6 failed. The 6 fail on Windows without this patch too.
- In the app, `federation_members_e2e` and `hosted_member_access_e2e`: all 23 passed.
- 23 single breaks, for example a mark that gets lost in a running turn or lands on the user's own text: a test fails for each one.
- A test makes sure that the line for such a text never says it came from the user.
- What Claude Code 2.1.354 sends to the model was recorded with a stand-in model, with and without the field.

## Revert

Remove this folder and rebuild the core from the clean tag.
