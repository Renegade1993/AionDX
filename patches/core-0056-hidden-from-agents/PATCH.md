# Core-0056 · Agents don't read other PCs' messages in lists and searches

Two patches. `0001-hidden-from-agents.patch` changes the `aionui-auth`, `aionui-common`, `aionui-conversation`,
`aionui-cron`, `aionui-db`, `aionui-session-message`, `aionui-sidebar` and `aionui-team` crates of AionCore v0.2.2
and adds tests to `aionui-app`. `0002-failed-acceptance.patch` makes sure that a failed acceptance leaves no chat
behind; it changes `aionui-conversation`, adds a test to `aionui-app` and applies after core-0059's `0002-dots-and-spaces.patch`.
The first applies after the federation patches
([core-0042](../core-0042-remote-sender/PATCH.md), [core-0043](../core-0043-federated-members/PATCH.md)'s
`0001-shared-teams.patch`) and core-0052's first patch.

## What went wrong

A message from another PC is shown in the chat as soon as it arrives, so that the user sees it. The team's
agent gets it only when it may: when the user allowed it, or when the team asks before each step. The lists
and searches that agents may use didn't make that difference. An agent could come across such a message
there before that check.

A chat that works for a team on another PC has more of that team's words in it: in the agent's tool calls and
answers, and in its name. Other agents on this PC could come across those too.

## What changes

- **Lists.** Where a message from another PC stands, an agent reads this instead: "[A message from another
  PC. Agents can't read it here; a lead finds those from other teams in `aiondx fed inbox`.]" That goes for a
  chat's messages, its anchors, the team's mailbox and the team's activity. The number and order of the
  entries stay the same.
- **Searches.** Neither the search in one chat nor the one over all chats finds or counts such a message for
  an agent.
- **Chats and teams that work for another PC.** For the other agents on this PC they aren't there: no list, no
  search and no count has them. That goes for the chats, the teams, the sidebar with its pins and its archive,
  the search over all chats, the scheduled jobs, the chats an agent can write to, and the preview of what
  removing a project would delete. It stays so once the work for the other PC has ended, and for copies of
  such a chat.
- **From the first moment.** Such a chat is made together with its mark, in one step of the database. If that
  fails, there is no chat, and the agent isn't accepted; trying again works. If a later step fails,
  the chat and its mark are removed again. If that fails too, or the app ends in that moment, the chat can stay,
  but it is marked.
- **The feedback report** is for the user only. It can hold failed messages and commands in full.
- **The notice about withdrawn permission** in a chat now says "a message from another PC", without a name.
- **By default, no.** Only the user's own clients (the window, the web and the phone) get the text. A
  request that doesn't say who is asking is treated like an agent's.

Apart from that notice, nothing changes for the user, and neither does the delivery to an agent. `aiondx chat read`,
`aiondx chat search` and `aioncore diagnose` use these lists and need no change.

## Limits

- **Delivered messages are left out too.** What the chat stores doesn't tell whether a message was
  delivered.
- **So are messages from the user's own PCs.** The chat code doesn't know which person this PC belongs to.
- **A replaced lead** doesn't get the messages of the one before it: `aiondx fed inbox` lists what was
  delivered to this very chat.
- **Reports from a team member on another PC** aren't in `aiondx fed inbox`. A lead gets each report when
  it's delivered. If it needs one again later, it asks that member to send it again.
- **Files on the disk.** This covers AionDX's own lists and searches. An agent runs with the rights of the PC's user, so
  this isn't a protection against one that reads the user's files.
- **An error text in the agent's status.** When a turn in one of the user's own chats fails, its error text also stands
  in the status of that agent type. It doesn't name the chat. For a chat that works for another PC, only a failed
  sign-in is noted there.
- **An empty project.** The folder the user picked for an agent that works for another PC can show up in an
  agent's sidebar as an empty project, with its name and its path on this PC.
- **Two names stay.** A scheduled job keeps the name of a deleted chat that worked for another PC, and notices from
  before this patch ("Stopped: this turn was working on …") keep the sender's name.
- **Routes for one chat or one team** aren't part of this patch: core-0043 refuses them.
- An agent still sees that there is a message, when it came, and the sender's technical id in the mailbox.

## Verification

1. **Seven end-to-end tests** in `aionui-app` (`agent_reads_e2e`) go through the real routes, once with an agent's
   token and once as the signed-in user: every list, both searches with their counts, withdrawn messages, and the
   chats and teams that work for another PC, with a copy of one. Unit tests cover the counts and the question
   whether a team is such a team.
2. **Each part switched off in turn**, 17 in all: a test fails each time. With all parts on, they pass.
3. **A chat that can't be marked:** an end-to-end test makes the marking fail. No chat and no team are left, and a
   second try works.
4. **Full test suites** of the changed crates, and the test programs of `aionui-app` near them: 92 programs, 3,725
   tests passed and 8 failed. Six of them check workspace paths and fail on this PC without the patch too; the other
   two check how the database file is renamed, which needs a build with its own name. Clippy
   reports nothing on the lines this patch changes.
5. Not tried in the running app or with a real agent.
