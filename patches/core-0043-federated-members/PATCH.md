# Core-0043 · A team member on another PC

Four patches, applied in this order. Target: AionCore v0.2.2.

- `0001-shared-teams.patch`: members on another PC, from the request to the end of a seat.
- `0002-seats-and-same-start.patch`: a seat ends with its chat, agents may only read hosted chats, and a hosted chat starts with what its owner accepted.
- `0003-route-tests.patch`: tests only. It names the routes that core-0049 leaves to the user among those the hosted test must have asked.
- `0004-skills-with-commands.patch`: a skill that brings hooks or commands of its own isn't given to a hosted agent.

This page describes them together; none ships without the others. They apply after [core-0041](../core-0041-federation/PATCH.md) (the exchange with other PCs) and
[core-0042](../core-0042-remote-sender/PATCH.md) (another PC's mail in a team). How mail and handoffs work in general is
described there; this page says only what they mean for a member on another PC. It **requires
[core-0048](../core-0048-agent-environment/PATCH.md)**: without it, an agent that works for another person's
team could sign in as this PC's user. Never ship one without the other.

It also **requires core-0049**, which leaves deleting and archiving chats and projects to the user. Deleting or archiving one
ends the seats in it, so without core-0049 another agent on the same PC could end a seat.

Background: [design](../../docs/federation/DESIGN-core-0043.md),
[message formats](../../docs/federation/WIRE-core-0043.md) and
[admin routes](../../docs/federation/ADMIN-API-ADDENDUM-1.md). Where they differ from this page, this page
describes the code.

**Home** is the PC that has the team. **Host** is the PC that runs the member's agent. A **seat** is one
membership between them.

## What it does

1. The owner of home asks another PC for a member. The request is valid for 24 hours, and at most three from
   one PC can wait.
2. The owner of the host declines, or accepts and chooses the assistant, the mode, the folder and, if they want,
   the model. What home wished for is only shown. The answer counts only for exactly what was on the screen: if
   the request, the other PC's keys or standing, or the choices have changed since, it's refused
   (`STALE_REQUEST`). An acceptance that doesn't reach home within 24 hours lapses, and the host ends the seat.
3. The host makes a local team with one member for the seat. Home shows the member in its own team, in a chat
   without an agent of its own.
4. Home's lead writes to the member, and its team gives it tasks. The member answers the lead and reports on its
   tasks.
5. Either side can end the seat at any time. An ended seat never comes back; it takes a new request.

## What a hosted agent can do

Its text comes from another PC, so it doesn't count as the word of this PC's user. It gets a credential of its
own instead of the ordinary helper access, new for each start and held in memory only.

| It can | Limits |
|---|---|
| Write to the lead of its team | Only the lead. Text up to 64 KiB, no files |
| Set one of its own tasks to `in_progress` or `completed` | A completed task stays completed |
| Read tasks, while home can be reached | Its own. The whole board only between two PCs of one person |

- **It can't use the rest of AionDX.** Its credential opens `POST /api/runtime/member-tools/call` and nothing else;
  every other route answers `MEMBER_TOOLS_ONLY`. The local team's own MCP server refuses it too. It can't add
  members, and its team can't be used as an ordinary target by other PCs.
- **Every call is checked** against the running agent, the team's roster and the seat. When the seat ends, calls are
  refused at once, even while the process is still running. After a restart the old credential is worthless.
- **For other agents on the host, its chat and its team are closed.** Every request of theirs that names one of them is
  refused with 403 `HOSTED_CHAT`, reading included: the chat, its messages and files, the team with its mailbox, tasks and
  activity, scheduled jobs for it, and its place in the sidebar. The answer is one fixed text and says nothing about the
  chat. For the user nothing changes, in the window, on the web and on the phone.
- **No start without a seat.** If the seat has ended, or that can't be looked up, the agent isn't started, not even
  for the owner.
- **The other PC must have been heard from.** After 7 days without a fresh status from it, calls and starts are
  refused as if the seat had ended, until a new status arrives. The seat itself stays.
- **It works only in the accepted mode.** Changing the mode, model, agent or folder of its chat is refused for the owner too,
  and so is a scheduled job that needs another mode (409 `HOSTED_MODE`; 503 `HOSTED_MODE_UNKNOWN` if it can't be looked
  up). The core checks the mode before each turn. An agent that reports another one is stopped. While an agent hasn't
  confirmed its mode, the lead's messages wait (`mode_not_confirmed`), but the owner's own turns go on.
- **Only modes that the agent can confirm are offered.** An assistant with no other mode is listed as unavailable
  (`mode_not_confirmed`).

**This limits what the agent can do through AionDX, not on the PC.** It runs as the owner's Windows user, in the
folder and the mode that the owner accepted. That mode is the real protection.

**Its MCP servers are those the assistant had at acceptance.** One that is added later isn't given to it, and one that is
removed is left out. If one is changed (its command, address or credentials), the agent isn't started any more until that is
changed back, or until the owner ends the seat and accepts a new request.

## Who is asked before something leaves

This is about what the agent sends to the other PC. What it does on its own PC follows its mode, see the next section.

| Between two people, asked by default | Never asked |
|---|---|
| On the host: each message and task change of the member | Reading tasks |
| At home: the lead's messages and the tasks for the member | Whether the agent is working |
| | The core's own short notices |

- Between two PCs of one person, nothing is asked.
- The card shows the exact text. It lapses after 24 hours. If the permissions have changed since it came up, the answer
  is refused.
- After a no, or when the card lapses, the text isn't sent and isn't asked about again. At home, the lead is told. On the
  host, the member's chat says that it was declined on this PC, or that nobody confirmed it within 24 hours.
- "Always" on a card, or the permissions page, switches the question off for this seat, on this side only. It never
  changes anything on the other PC.

## How a hosted Claude agent is started

An agent that works for a team on another PC does what somebody else writes, on its owner's PC. It isn't started like the
owner's own chats, because an allow rule meant for the owner's work would then let another person's request run without a
question.

- **Every action asks.** The core registers a `PreToolUse` hook when it starts Claude and decides about each call itself,
  also those of subagents and workflows. The question comes up over allow rules, a skill's allowed tools and other hooks.
  Without a question go only: Read, Glob and Grep inside the accepted folder (by name and by where links lead), the member's three
  team tools, and tools that do nothing outside the chat (such as the task list). Starting a subagent asks, wherever it would work: it
  costs the owner's usage.
- **It starts only as it was accepted.** With the acceptance the core keeps a fingerprint of the program and the variables set for the agent, of
  each MCP server and each skill the owner was shown, and of the assistant's instructions. If any of it changes between the page and the
  owner's yes, accepting is refused as out of date (409 `STALE_REQUEST`), and the page shows it anew. The options name the assistant's MCP
  servers (`mcpServers`) and skills (`skills`), and say whether it has instructions (`hasInstructions`). The chat gets the instructions
  once, when it's made; a later change to the assistant doesn't reach it. Before every start it compares these, the folder and the chosen model with what the agent
  would be started with now. If one is different, nothing is started, and mail from the other PC waits. The owner's list of hosted members says which
  one it is (`agent_changed` with `program`, `mcp_servers`, `skills`, `folder` or `model`); the other PC only learns that the agent didn't
  take its mail up. Changed back, it starts again. A server or skill that was only taken away is left out, and one added later isn't given.
  No value is kept, logged or sent.
- **What is compared is what it reads.** At every start the core writes the folder a hosted agent gets its skills from anew, as copies, and
  compares the copies with what was accepted. It gets no path to the skills' own folders. If the folder can't be written or read, or holds
  something else, nothing of it stays and the agent isn't started. While the agent runs, AionDX doesn't touch that folder. It also gets no
  skill's text by writing `[LOAD_SKILL: name]`, as that comes from the skill's own folder. Only one start of a chat at a time does this.
- **No skill with commands of its own.** Claude runs a skill's own hooks and the commands in its text without asking. So a skill that has some isn't
  given to a hosted agent: it isn't among the `skills` the owner is shown, and a member that already has it starts without it. The same goes for
  a skill whose first block can't be read clearly. The core's log names the skill. It's looked for in the copies the agent reads, at every start.
  As a second line, Claude is started with `--settings {"disableSkillShellExecution":true}`. All skills that AionDX ships are given as before.
- **The model** is always named. When the owner picks none, the page names the default at that moment (`defaultModel` in the options), it's part
  of what is accepted, and the agent keeps exactly that one; the list of hosted members shows it (`model`). It's `null` only when this PC can't name
  one, for example before Claude has run in AionDX for the first time. Claude then takes its own default at every start, whatever model the
  chat or the assistant names later. If the assistant names no model, `defaultModel` is Claude's own entry `default`, or the first one if
  there's no such entry, and not the model another chat used last. It's sent to Claude as the model at every start.
- **A yes that was cut short** by a crash is finished at the next start of AionDX. If that isn't possible, for example because something has changed
  since, it's an open request again, so that the owner can decide anew.
  A yes that the owner was told had failed is never finished later, unless AionDX is closed before that could be written down.
- **The accepted folder** is the real one. A path that leads there through a link or `..` is refused with 409 `FOLDER_IS_ELSEWHERE` and the
  real path, so that the owner accepts what they see. If its name leads somewhere else later, the agent isn't started, and in a running one everything in it asks.
  On Windows a folder that differs only in capitals counts as another one.
- **A mode that doesn't ask** counts only when the owner accepted it and Claude says it's in it. In "accept edits", edits inside
  the accepted folder run without a question; everything else asks, edits elsewhere too.
- **No message before the hook is in place.** Claude has to confirm it first. If it doesn't, the message isn't sent and the owner sees why.
  A message that is still waiting isn't sent when its turn is stopped, the agent is ended or Claude's process ends. A Stop wins over a
  confirmation that comes at the same moment. Mail from the team that Claude didn't get stays unread then, also when the Stop comes from the team's page.
- **The owner's setup stays out:** `--setting-sources=` (settings, allow rules, hooks, CLAUDE.md, skills, agents, plugins),
  `--strict-mcp-config`, and `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`. The bypass switch is only given when that mode was accepted.
  `AIONDX_HOSTED_MEMBER=1` tells AionDX's launcher to add nothing either.
- **Variables that would bring it in again** are left out for a hosted agent only, whether they come from the environment the app was
  started in or were set for the agent: those for instructions, further folders, plugins, skills and permissions. The list is in
  `aionui-runtime/src/hosted_env.rs`.
- **An answer to a question** never approves a tool call that waits for a permission. This holds for every Claude chat.
- **No timers:** `CronCreate`, `ScheduleWakeup` and `RemoteTrigger` are taken away at the start, and refused by the hook as well.
- **No plan mode:** Claude leaves plan mode by itself once a plan is approved, and a hosted agent that leaves its accepted mode is stopped. So
  plan mode isn't offered or accepted for one, and `EnterPlanMode` is taken away and refused like the timers. Should one be in plan mode all the
  same, every action still asks.
- **Claude Code 2.1.299 or newer.** The version is asked at every start. It's asked in the member's folder and with the
  same variables as the start, so that a version manager answers with the Claude that will run. An older one, or one that can't be told, isn't started for
  another PC's team, and the owner reads which version is needed and which one is there. Their own chats go on with it.
  Before that, the choice of an assistant lists it as unavailable (`agent_too_old` with `needs` and `found`), and accepting it is refused
  with 409 `AGENT_TOO_OLD`; nothing is created then.
  Mail for a member whose Claude became too old later stays unread. It's tried again after one minute, then after twice as long each
  time, up to 64 minutes; after 30 days it's withdrawn, and the lead on the
  other PC hears that the agent didn't take it up.
- The log says at `info` that Claude confirmed the hook, at `error` that it didn't, and at `warn` that a version was refused. Never what a
  call contains.

## Only Claude agents can be hosted for now

A hosted agent has to stop for good when its seat ends, with everything it started, and it has to ask whenever its mode
says so. So far this has been checked for Claude only.

Other assistants are listed as unavailable (`agent_not_supported`), and accepting one is refused like one that doesn't
exist. This also holds between two PCs of one person. The rule is checked in the list of assistants, at acceptance and at
every start. It is one function, `backend_can_be_hosted`; a backend is added there once it has been checked.

## A chat that has ever hosted a seat

Such a chat holds what another PC wrote. **It never gets the ordinary helper access again**, whatever becomes of the
seat.

- **While its local team exists**, also an archived one, its agent isn't started once the seat has ended.
- **After that team is dissolved**, it works as a plain chat, but without AionDX's helper commands and team tools. Skills
  are still delivered to it, and the MCP servers chosen for the chat stay. The accepted mode is no longer held: the
  owner can choose any.
- **Copies count too.** Forks (possible only after the team is dissolved) and chats that its messages are moved into
  are treated the same way. Such a chat takes no text from other agents either, and it can't be made the lead of a team.
- The mark is a row in **`aiondx_hosted_chats`** in the main database, written before the seat's team exists. Nothing in
  the app removes it.
- The table is created when the core opens its database. It isn't a numbered migration, because the number could be
  upstream's next one, and because a core without this patch must still be able to open the database.

## At home

- The member is a teammate with a `remote` entry in the roster. The app also gets its state: `idle`, `working`,
  `asleep` (its PC is offline, or nothing is known yet) or `lost` (no seat any more). The state isn't stored. A fifth
  name, `connecting`, is reserved and never sent.
- Its agent can't be started, stopped, replaced or switched from here. It can be renamed and removed.
- Only the lead can write messages to it. A task is sent whoever gives it, the user and other members included, with its
  subject and description.
- A broadcast (`*`) leaves out members on another person's PC and tells the sender so.
- While the host is offline, messages stay unread at home. They're sent as soon as it's heard again. One that is sent
  again isn't delivered twice. If the lead repeats the same text (20 characters or more) within 5 minutes, it isn't sent
  again.
- A message that was sent, and then ran out on the way or was refused for now (over a limit, no fresh status, the team not
  to be reached) is sent anew
  after 5, 10, 20 seconds and so on, up to about 10 minutes apart, for as long as the seat stands. One exception is under
  Limits.
- The member's mail counts towards the limits that each owner sets for a person, their own other PCs included: at first 20 messages a minute,
  300 a day, 30 started turns an hour and 64 KiB for each message. Over a message limit, mail is refused for now; over the
  limit for turns, it waits. The message limits count everything the other PC sends of its own accord, so also requests for
  a member and notices that a seat ended.
- That a member joined, that the other side ended a seat, and that a message didn't arrive are told to the lead with
  its next turn. They never start one. Removing the member at home does, as for any teammate, if the team is running.
- The member's text is shown to the lead at once. It starts no turn while the lead is held, stopped or paused. For another
  person's member, these hold it back too:
  - Quiet is on.
  - Someone in the team works without asking, or the core can't tell. Home's owner can allow it for the seat (`wakeInBypass`, off at first).
  - A member on a third person's PC works without asking (`member_unguarded`). No permission lifts that.
- Mail that waits doesn't hold up other mail. After 30 days it's dropped, and the lead is told or the member's chat says so.
  It's dropped at once when the seat ends, the person is blocked or the PC is unpaired.
- An agent can't look up a message from another PC again in the chat, the chat search or the team's mailbox; it reads a
  short note there instead. That includes reports from a member on another PC: the lead gets each report when it's
  delivered, and if it needs one again later, it asks that member to send it again. The user still sees everything.
- A hosted team neither offers handoffs nor takes them.

## How a seat ends

| What happens | Effect |
|---|---|
| The host's owner ends it in the list of hosted members | It leaves that list at once. Home shows the member as `lost` until it's removed |
| It's removed at home, or home's team is archived or deleted | The host stops the agent. Its chat and folder stay |
| The host's team for it is archived (alone or with its project), dissolved or deleted | As if its owner had ended it |
| The hosted chat alone is archived or deleted | As if its owner had ended it |
| The member's chat at home is deleted | The host stops the agent. Home shows the member as `lost` until it's removed |
| The agent that would start here isn't Claude (its assistant was changed, for example) | It isn't started, and the seat ends as if its owner had ended it. If that fails, the next start tries again |
| The other person is blocked or suspended, or has a new key | All seats with their PCs end here. They aren't told |
| The other PC is unpaired or revoked, or has a new key | All seats with it end here. It isn't told |
| This PC's own account or identity changes | Its seats end here. The other PCs aren't told |

**First the seat, then the process.** One transaction ends the seat and deletes its permission. From then on the agent's calls
to its team are refused. Only then is its process stopped. AionDX waits up to 3 seconds for that. If it's still running,
AionDX tries again about every 10 seconds until it has ended. The end is sent to the other PC for up to 30 days.

**Deleting or dissolving a team whose agent hasn't ended yet** is refused with 400: "its agent is still being stopped; try
again in a moment". The team, its chat and its messages are all still there, but the seat has ended. With several seats, each
one is tried and the error names every member whose seat couldn't be ended. A second try does the rest.

**Deleting only the chat** works the same way: the seat ends, the agent is stopped, and then the chat is deleted. If one of the
first two fails, nothing is deleted and the user gets an error (409 `SEAT_NOT_ENDED`).

**Deleting a project** removes everything that can be removed. If a team can't be, the project stays and the answer is 400
`sidebar_team_kept` with the team and the reason. A second try finishes it.

**Archiving isn't refused because the agent is still running.** The agent is stopped even if ending the seat fails; the seat
then ends on a later round.
**Restoring** only brings the team and its chat back into the list. The seat stays ended, the agent isn't started, and
working together again takes a new request.

Archiving a project now also stops the agents of its ordinary teams and chats. That part belongs to core-0010.

Each PC also compares its own seats with its own teams, at the start and about every 10 seconds. A seat without its
team or member is ended, the agent of a hosted team without a seat is stopped, and a member at home without a seat is
shown as `lost`. A chat that was deleted or archived counts like a missing team or member. A team that can't be read ends
nothing and doesn't hold up the others. The two PCs don't compare their records with each other.

**Switching "Work with other PCs" off ends no seat.** The agents hosted here are stopped at once, with everything they
started. One that can't be stopped is tried again every 20 seconds. While it's off, no hosted agent starts and none can reach its team. After
switching it on again, an agent works again when home's next message arrives. Quitting the app works as before.

## Data and routes

- **Federation database:** migration `0020_members.sql` with `seats`, `seat_mail` and `seat_got`.
- **Main database:** `aiondx_hosted_chats`, see above. No numbered migration and no new column. The roster's JSON has
  two new optional entries, `remote` and `hosted`.
- **The hosted agent's route:** `POST /api/runtime/member-tools/call`.
- **The owner's routes**, all under `/api/federation/admin`, for the owner's own window and never for an agent:

| Method | Path | |
|---|---|---|
| GET, POST | `teams/{teamId}/remote-members` | List, ask for a member |
| DELETE | `teams/{teamId}/remote-members/{seatId}` | Take a request back. A member in the team: `SEAT_ACTIVE` |
| GET | `seat-requests` | What other PCs ask |
| GET | `seat-requests/{id}/options` | What there is to choose from |
| POST | `seat-requests/{id}/accept`, `seat-requests/{id}/decline` | |
| GET | `hosted-members` | The members that work here |
| DELETE | `hosted-members/{seatId}` | End one |

- **Codes of their own:** 409 `STALE_REQUEST`, `AMBIGUOUS_PEER`, `CONFIRM_REQUIRED` (a mode that doesn't ask, for
  another person), `MODE_NOT_CONFIRMED`, `AGENT_TOO_OLD`, `FOLDER_IS_ELSEWHERE`, `SEAT_ACTIVE`; 400 `bad_mode`.
- `GET status` has `sharedTeams: true` in a build with this patch.

## Limits

**What the agent can still do**

- An agent that leaves its accepted mode in the middle of a turn is stopped when it reports the change. What it did before
  that isn't undone.
- After a seat has ended, the agent can work on until its process is stopped. That's usually a moment, but it takes longer
  if the process doesn't end. It can't reach the team.
- **On macOS and Linux, a program that a hosted agent left running in the background can go on after its seat ended.** On
  Windows, everything Claude started is ended with it.
- The mark on a chat follows its messages, not text that is copied by hand or that the agent writes into files.

**What others on the host's PC can still do**

- The host's owner can still write to a hosted agent, and a scheduled job that they made in the window can too.

**MCP servers**

- A new or changed server reaches the member only after its owner ends the seat and accepts a new request.
- If an accepted server asks for a new sign-in, only the owner can do it, on their own PC.

**Claude's own start**

- A provider that the owner chose in cc-switch isn't part of the comparison: if they switch it after accepting, the hosted agent uses the new one,
  with its address and key.
- Skills are compared at the start only. An imported or edited skill reaches a running agent at no time, but a program on this PC that writes into
  the agent's own copies while it runs isn't noticed until the next start, which replaces them.
- Signing in to an MCP server, or signing out, is no difference: the stored token isn't compared, as tokens are renewed by themselves.
- The comparison covers what is set in AionDX. It doesn't protect against other programs on this PC that change files as the same user.
- Built-in skills change with an app update, and that is no difference. Only a skill whose files are exactly those this version brings along counts
  as built-in; any other is compared like the user's own. If an update couldn't renew them, the agent isn't started until it has.
- The skills for running AionDX itself (its settings, loop, setup, new chats, scheduled jobs and messages between chats) aren't given to
  a hosted agent. Its calls to them would be refused.
- An accepted `default` is Claude's default on this PC, not one particular model: it changes when Claude changes it. Pick a model to keep it
  fixed.
- The model is held like the mode, for the owner too. To change the model, end the agent and accept a new request.
  Claude's own commands `/model`, `/config` and `/settings` are refused in its owner's messages. Before any other command but `/clear`,
  `/compact`, `/context` and `/usage` a line break is put, so that Claude reads it as a text.
- An assistant with a skill whose files can't be read to their end isn't offered.
- The page doesn't say that a skill was left out because of its commands; it just isn't in the list. The check is careful: a skill that only shows such a
  command as an example can be left out too.
- The instructions in the member's chat can't be changed by any route, and a chat with others isn't started.
- If a member can't be set up after all, its chat, its mark and the record of the acceptance go again.
- An MCP server that is changed while the agent is starting is left out of that start; the next one is refused.
- Every other variable of the owner and of the assistant still reaches a hosted agent and the commands it runs. It needs those for the
  sign-in, the provider and proxies. Don't keep secrets there that a team on another PC mustn't get at.
- The folder is checked before each call. This doesn't protect against something else on this PC changing the folder at the same time.
- A prerelease of 2.1.299 counts as 2.1.299.
- The version shown when a request is answered is that of Claude as the app finds it, without the folder. The start decides.
- What only the owner's `settings.json` sets in `env` (a proxy, a certificate, an API key) doesn't reach a hosted agent. The sign-in does.
- Files of the assistant's skills that lie outside the accepted folder ask before they're read. Using a skill asks, too.
- Reading through a shell (`cat`) asks, as any command does.
- In an accepted mode that asks nobody, a skill's allowed tools run without a question, as everything else does.
- It relies on how Claude Code treats the hook and the switches. Repeat the recordings with each version AionDX is tested with.
- Suspending an idle process isn't switched on. If it ever is, a woken Claude gets the hook again before any message (tested), and
  the start's environment (not tested).

**Mail**

- What was sent once may have arrived, even if it's reported as expired.
- A member's own message to the lead isn't sent anew after it ran out, because it could then arrive twice.
- In a turn on another person's message, tools that the lead's owner allowed for good run without a question. Switching
  the lead to a mode that doesn't ask during such a turn takes effect at once.
- A task reaches the member as if the lead had sent it, whichever teammate gave it.

**In the window**

- The list of hosted members doesn't show an agent that is still being stopped. That's only in the log.
- Emptying the archive, or deleting what's in an archived project, gives no error for a team that was kept, only a lower
  count.
- After a block or an unpairing, the member can stay in the other PC's list until it's removed there.
- There's no limit on the number of seats.

## Verification

- **All of AionDX's core patches together, on Windows:** every test of the whole core, 11,068 passed and 63 failed. All 63 are old failures, known
  from before this patch. `hosted_member_access_e2e` has 22 tests in it, all passed.
- **Skills with commands of their own** (the fourth patch): 24 parts of it were broken on purpose, and each time the test meant for it failed. One
  test checks that every skill AionDX ships is still given. With the real Claude Code, 2.1.299 and 2.1.354, the added setting kept commands in a
  skill's text from running, and Claude started normally when a skill's folder was missing.
- **The first three patches on their own:** 4872 passed and 13 failed. None of the 13 comes from this patch: they fail without it too.

  | Crate or test | Passed | Failed |
  |---|---|---|
  | common | 124 | |
  | extension | 402 | 5 |
  | db, `db_lifecycle` | 378, 23 | |
  | session | 684 | |
  | ai-agent, `member_start_integration` | 1019, 6 | 1 |
  | conversation | 550 | 2 |
  | team, `session_service_integration` | 553, 229 | 3 |
  | federation | 441 | |
  | cron, its integration tests | 191, 81 | |
  | session-message, its integration tests | 85, 29 | |
  | app | 57 | 2 |
  | `hosted_member_access_e2e`, `federation_members_e2e`, `seat_choices_e2e` | 18, 1, 1 | |

- Clippy finds nothing in these lines.

- **The real Claude Code**, 2.1.283, 2.1.296, 2.1.299 and 2.1.354, against a stand-in for the model on this PC: from 2.1.299 on, each
  part of "How a hosted Claude agent is started" holds. 2.1.296, the release before, still reads the files a message names by itself.
- **Plan mode**, recorded with 2.1.299 and 2.1.354: once `EnterPlanMode` is let through, Claude is in plan mode, whether anybody was asked or
  not. Taken away or refused, its mode stays.
- **The core's own start with the real Claude Code** (`live_claude_hosted`, run by hand): a command that an allow rule covers asks for a hosted
  agent and runs in an ordinary chat; the owner's hook, and that of a plugin named in `CLAUDE_CODE_PLUGIN_DIRS`, run only in the ordinary chat.
- **A hosted member with the real Claude Code in the app**, 2.1.354, the core's release build, two copies of AionDX on one PC and a stand-in for the
  model: 32 checks, all passed. The owner's sign-in reaches the agent; the API key and the proxy from the owner's Claude settings don't, nor do
  its MCP servers get them. With a changed MCP server it isn't started, the list says why and the message waits; changed back, it starts and
  gets the message. Without a server that was removed it starts, and one added later isn't given. A skill that brings commands of its own
  isn't in the list before the yes, and the agent doesn't have it. A plain skill that gets a hook after the yes is left out from the next start
  on. Neither ran anything for the member; in the owner's ordinary chats the same two skills did.

**Not tested:** two real PCs, and macOS or Linux.

### How to test

Automatic, from the core's folder:

- `cargo test -p aionui-federation -p aionui-team -p aionui-conversation -p aionui-ai-agent -p aionui-session -p aionui-common
  -p aionui-cron -p aionui-session-message -p aionui-sidebar -p aionui-db -p aionui-api-types
  -p aionui-runtime`
- `cargo test -p aionui-app --test hosted_member_access_e2e --test federation_members_e2e --test seat_choices_e2e`.
  The second one starts two cores
  and lets them share a member.

By hand, with two paired PCs of two people:

1. At home, ask for a member. On the host, accept with Claude, a folder made for this and a mode that asks.
2. Let the lead write to the member. Home's owner is asked first. The agent then answers, and the host's owner is asked
   before the answer leaves.
3. Give the member a task that writes a file. The question comes up on the host, even if the owner has an allow rule for it.
4. Switch off the network on the host, let the lead write, and switch it on again. The message arrives once.
5. On the host, change the chat's mode. It's refused (`HOSTED_MODE`).
6. End the seat on the host while the agent is working. Home shows the member as `lost`, and Task Manager on the host shows
   no Claude process for it any more.
7. Repeat with the host's team archived, and then restored: the agent isn't started again.

## Revert

**Going back turns "Work with other PCs" off on that PC**, also if it never had a seat. An older core refuses
`aiondx-fed.db` once migration 0020 is in it: federation stays off and its admin routes answer 503
`FEDERATION_UNAVAILABLE`. Updating again brings it back, with its pairings and blocks. This is intended. Don't restore
an older copy of the federation folder: that would also bring back people who were blocked or removed since then.

For the release notes: *Going back to the version before turns "Work with other PCs" off on that PC. Everything else
keeps working, and updating again brings it back. Before you go back, end shared members on both PCs, and delete the
teams and chats they worked in on your PC.*

A message from another PC that still waits is given to no agent by an older core (the second patch of core-0042). It waits again after the
next update, if its time isn't over.

An older core does open the main database, but it doesn't know what a seat is. So **before** going back:

1. **End every seat, on both PCs.**
2. **On the host, delete the teams made for seats and every chat that has hosted one**, forks and archived ones included.
   An older core ignores the mark. It gives these agents the ordinary helper access, and each time it starts such a
   team it sets the chat to the agent's full-access mode.
3. **At home, remove all members on other PCs**, also those shown as `lost`. An older core takes them for local agents
   that it can't start. When it saves a roster, the `remote` and `hosted` entries are lost for good.

Then remove this folder and the controls that depend on it, and rebuild the core from the clean tag with the other
patches.
