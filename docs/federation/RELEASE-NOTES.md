# AionDX · Work together on your home network

You can send a message to a team on another PC, hand it a task, or add a member that works there. Each PC runs its own agents, with its own
accounts and work folders.

## 1. Work with other PCs

### Pair two PCs

Use a home network you trust. On both PCs, open **Windows Settings > Network & internet**,
select your connection and set the [network profile](https://support.microsoft.com/en-us/windows/experience/connectivity-networking/essential-network-settings-and-tasks-in-windows)
to **Private**.

1. On both PCs, open **Settings > Federation**. Turn on **Work with other PCs** and select the address
   on your home network. This switch starts off. If Windows Firewall asks whether other PCs may
   reach AionDX, allow it on **Private networks only**.
2. Choose **Pair with a PC** on one PC and **Enter a code** on the other. Paste the whole code.
   Leave **This is my own PC** unchecked when pairing with someone else.
   Pass the code on directly, from screen to screen, or in a chat that only the two of you can write in.
   If pairing fails and you didn't expect it, don't send the next code the same way.
3. Compare all six words in order, side by side or by phone, not in the chat where you sent the code. Confirm on
   both PCs only if they match. Otherwise cancel and start again.

**Can't reach the other PC?** Check [Windows Firewall](https://support.microsoft.com/en-us/windows/security/windows-security/firewall-and-network-protection-in-the-windows-security-app)
first. Make sure AionDX is allowed on private networks on both PCs. Then check that each selected
address still belongs to the home network.

**Pairing is refused with a new code, or a paired PC stays offline?** Compare the clocks of both PCs. They may
differ by two minutes at most. In Windows, **Settings > Time & language > Date & time > Sync now** sets a clock right.

### Choose what to share

Pairing with another person gives them no permissions until you grant them. Under **Paired PCs**, open **Permissions**
at that person and choose the teams and actions to share. On your own paired PCs, you can exchange messages and
view teams by default. Handoffs ask first. Sending instructions to a lead on another PC needs separate permission.

- **Messages and handoffs.** Select **Service teams** to choose which teams can receive tasks.
  Check **Waiting for you** to read a request before approving it. **Once** covers just that request.
  **Always** applies to the permission and scope shown on the card. If those terms change, review them again.
  For a task from another PC it covers both ways: later tasks from there start without asking you, and their
  results go back without asking you.
  A request you don't answer in time is listed under **Ran out without your answer** for 7 days, without its
  text. If a message or task came from another PC, that PC is told and can send it again. Nobody is told about an
  instruction to your lead: the person who sent it has to send it again. The result of a task is lost: the other PC
  has to hand over the task again. If something was waiting to go out, it wasn't sent, and the chat it came from is told.
- **Quiet mode.** Messages and handoffs from other people wait while the lead is quiet. Your own PCs can still
  reach each other. When a team can run commands without asking, messages from other people also wait by
  default. The owner can allow them to wake that team for a specific permission. Quiet mode still takes priority.
- **People.** Open **Settings > People** to see the PCs and teams shared with you. Other people's task
  summaries show counts by state and keep task titles private.

### Keep your team in a mode that asks

What another person writes reaches your lead, and your lead may act on it. So keep a team that works with other people in a mode that asks.

- **What counts:** only Claude counts as asking first, and only in Default mode. A team counts only if all its members do, so a team with a
  Codex or Aion CLI member never does. Messages from other people wait there unless you turn on **Let messages from (name) wake a team that
  runs without asking** in that person's permission. Your own PCs aren't affected.
- **New teammates** start in the team's mode, or in a stricter one if their assistant has it. In a team without a mode of its own they start
  without asking, unless their assistant has a mode.
- **Setting a mode for the whole team** switches its members too, also those with a freer mode of their own. A member for which you picked a
  stricter mode keeps it. You see the names of the members that kept theirs, and of those that couldn't switch.
- **Scheduled jobs** run without asking you, if the agent has a mode for that. After the run the chat goes back to its own mode. A job that an
  agent sets up or changes in a chat that asks is off until you switch it on.
- **When it's checked:** at the moment the lead gets the message. If a member is switched to working without asking while the team is still
  on it, by you or by a scheduled job in that member's chat, it no longer asks, also about what the lead passes on to it.
- **What you've allowed for good** keeps running without asking, also while an agent works on a message from someone else: with Claude, what
  you've allowed in Claude's own settings. With other agents it's also what you answered with **Always** on a permission card. Codex and
  Aion CLI forget that when the agent restarts; others may keep it longer.
- **A skill can bring along things that run without asking** once Claude uses it: the tools it lists under `allowed-tools`, its `hooks`
  (commands that Claude runs by itself at certain moments), and commands in its text that those tools or the mode allow. Before you work
  with other people, check all three in your own skills and in those of the project's folder.
- **What you allow can start another program,** and that one doesn't ask. When a request comes up while a team works on another person's
  message, look at what it would start before you allow it.
- **While a team that asks works on a message from another PC,** its lead can't add a teammate. You can.
- **Keep Claude Code up to date.** With a version older than 2.1.354, a message from another PC may start a skill that you kept for yourself
  (`disable-model-invocation`).

### Limits of messages and tasks

- Both PCs must be on the same home network. There is no internet relay or invitation link.
- Both PCs need the same version of AionDX.
- A new PC is not announced to your other PCs. Pair a third PC separately with each of the first two.
- If you unpaired one of your own PCs, pair it again without ticking **This is my own PC**: both PCs still know
  they are yours.
- If one of your own PCs is lost or stolen, press **Revoke** for it instead of **Unpair**. It's refused for good then and can't be paired
  again in this version. If that has to be done on another of your PCs, the page says so. If the lost PC is the one the page names for that,
  choose **Restore from recovery words** under **Advanced** first. That needs a recovery code, so make one before anything gets lost:
  **Advanced**, then **Make a recovery code**, on the PC that shows this button.
- If a team's lead can't take up a message from another PC within 24 hours, it's dropped. AionDX tells the
  sender if it can, and the message can be sent again.
- Handoffs carry text only. They cannot include files.
- A task you hand over has 24 hours to finish. A result finished later isn't delivered, so hand over long
  work in smaller parts.
- If you cancel a pairing and AionDX closes before the other PC hears about it, that PC may still list yours.
  Unpair it there.

## 2. A teammate on another PC

A team can have a member that works on another PC. The team and its lead stay on your PC. The member's agent runs on the other
PC, on its owner's Claude account, and works only for your team. For now only Claude agents can do this.

### Ask for a member

You need two paired PCs (part 1) with this version, and **Work with other PCs** turned on.

1. Open your team and choose **Add a member from another PC**.
2. Pick the PC and give the member a name. You can also say which agent and model you'd like; the owner over there decides.
3. Choose **Ask that PC**. The member shows as **Requested** under **Federation** at the top of the team page until the owner answers. That
   part is folded at first. A request lasts 24 hours, and **Cancel** there takes it back.

Your own second PC works the same way: you accept there.

Once the owner accepts, your lead can write to the member and give it tasks. The member answers your lead and reports on its tasks.

Before you ask another person:

- What your lead writes to the member is stored on the other PC, and its owner can read it. It stays there after the member is ended.
- The team gives the member no access to files or commands on your PC. What it writes can still lead your lead to do something there. If you
  don't fully trust the other person, keep your lead and your other members in a mode that asks.

| The member shows | What it means |
|---|---|
| **Connecting** | Its owner accepted. It's joining your team |
| **Live** | It can be reached |
| **Asleep** | Its PC can't be reached now. Your lead's messages wait and are sent when it's back |
| **Lost** | It was ended, over there or by unpairing or blocking. Remove it, and ask again if you still need it |
| **Declined**, **Expired** or **Failed** | Nothing came of the request. You can ask again |

### Run a member for someone else's team

A request appears in **Settings > Federation** under **Asking to run a member here**. Nothing runs until you accept.

1. Choose **Accept...** at the request, or **Decline**. Then choose the assistant, the mode and the folder, and a model if you want a certain one.
2. Read what the agent brings along: its MCP servers (programs and services it can use as tools), its skills (written guides for certain
   kinds of work), and whether it has instructions of its own (a text that tells this assistant how to work).
3. Accept. If the team's PC can't be reached for 24 hours after that, your yes lapses, and the team has to send a new request.

**Use a folder made for this and a mode that asks.** The agent runs as your Windows user and does what someone else writes to it. The folder
is where it works, not a wall around it: a command you allow can reach everything your Windows user can.

**It works on your Claude account,** so its work counts towards your usage. If you have several in AionDX, it's the one a new
chat with the same assistant uses when you don't pick another. **Limits** at each person under **Paired PCs** sets how many messages a minute
and a day and how many agent turns an hour are allowed.

- **Default:** it asks you before each action, except reading in its folder and keeping its own task list. What it writes to its team
  comes up as a card of its own, see below.
- **Accept Edits:** changes to files inside its folder don't ask either. Everything else is as in Default.
- **If the team belongs to someone else,** every mode but Default is marked "runs without asking", Accept Edits too, because it changes files
  without a question. You have to confirm such a mode a second time. For a team on another PC of your own nothing is marked.
- What you've allowed for good in Claude's own settings doesn't count for this agent. Your own chats aren't affected.

**Members working here** on the same page lists every agent that works for a team on another PC, with its folder, mode and model.

### What asks before it leaves a PC

Between two people, each side sees what goes out first:

| On which PC | What asks there |
|---|---|
| Where the member runs | Each of its messages and task changes |
| Where the team is | What the lead writes to it, and the tasks for it |

The card shows the exact text. **Always allow** turns the question off for this member, on your side only. A card that nobody answers lapses after
24 hours, and its text isn't sent. Between two PCs of your own nothing is asked.

Answers from another person's member reach your lead at once only if every agent in your team is a Claude agent in Default. Otherwise
they wait until you allow them for this member under **Permissions** at that person. While your team also has a member on a third person's PC that works
without asking, they always wait.

### End it

- **Where the team is:** open **Federation** at the top of the team page and choose **Remove** at the member. The agent stops as soon as the other PC hears of it. If that PC can't be reached
  just then, it's told later, for up to 30 days, and an agent at work there may finish what it's doing.
- **Where it runs:** choose **End** under **Members working here**. The agent stops, usually within a moment.

Its chat and its folder stay on its PC. Archiving the team or unpairing the PCs ends the member too. A member that was ended doesn't come
back, not even when you restore the team or pair again; send a new request.

**Blocking the person** ends the member as well, but the other PC isn't told:

- If you block them on the team's PC, nothing more of the member reaches you. An agent at work over there may finish what it's doing, and the
  member stays in the list there until it's removed. The same can happen if you unpair the PCs while the other one is off.
- If you block them on the PC where the member runs, the agent there stops.

Turning off **Work with other PCs** on the member's PC pauses the agent but doesn't end the member. It goes on when the switch is on again and the next message
arrives.

### Limits

For the team's side:

- Only Claude agents can work for a team on another PC.
- The member writes only to the lead, and only the lead can write to it. It can set its own tasks to in progress or completed. In another
  person's team it sees only its own tasks; between two PCs of your own it sees the whole board.
- Messages and tasks are text only, without files.
- While the member's PC is off, your lead's messages wait without a time limit. Once they have arrived, the agent has 30 days to take them up.
- While your PC is off, what the member writes to your lead waits 24 hours. After that it isn't delivered, and the member's chat says so.
  Its task changes are sent again until they arrive.
- After about 7 days without contact the agent isn't started until both PCs have met again.
- Your lead can't open a message from the member a second time. If it needs a report once more, it asks the member to send it again. You can
  still read everything.

For the PC where the member runs:

- It needs Claude Code 2.1.299 or newer.
- Assistant, folder, mode and model stay as you accepted them. To change one, end the member and accept a new request.
- The agent isn't started if you change one of these: the program or the variables set for Claude in AionDX, one of its MCP servers, one of its
  skills, or its folder. The same goes if its model is no longer offered. **Members working here** says what changed. Change it back, or end
  the member and accept a new request. An update of Claude Code doesn't count as a change. If you remove or switch off one of its MCP
  servers, the agent starts without it the next time. The same goes for a skill that you remove, or that now has hooks or commands of its own.
  A server or skill you add later doesn't reach the agent, and neither do new instructions.
- A skill that brings hooks or commands of its own isn't given to the agent, because Claude would run those without asking you. The same goes
  for a skill whose first block in `SKILL.md` is missing or isn't clear. If a skill you expect isn't in the list you see before you accept,
  it's for one of these reasons.
- If you accept without picking a model, the agent may use Claude's default, which can change when Claude changes it. The page says so.
- AionDX doesn't show the member's chat to the other agents on this PC. An agent that may read files there can still find the text in
  AionDX's and Claude's own files.
- If the agent fails on a message from the team, for example because of a usage limit, AionDX tries again by itself: after a minute at first,
  later about once an hour, for up to 30 days. Each failed try shows in the member's chat.
  To end it for good, choose **End** under **Members working here**.
- If an MCP server asks for a new sign-in, only you can do it, on this PC.
- What stands only in your Claude settings, such as a proxy or an API key, doesn't reach the agent. Your sign-in does. The environment
  variables of your Windows account do reach it. Some programs keep passwords or keys there; use a separate Windows account without them if
  the other team mustn't get at them.

## 3. What a click opens

A click on a link to a file opens common types of documents, text, source code, pictures, audio, video and archives.
Any other type is shown in its folder instead: programs, scripts (also `.py` and `.js`) and older Office files such as
`.doc` and `.xls`. If you'd rather see files in AionDX, set **Settings** > **Links** > **Open file and folder links in** to
**A preview tab inside AionDX**. Files that have a preview then open there.

Web pages run apart from AionDX. A page in the preview has a session of its own, without your sign-in and without
permissions except full screen and copying, and loads only files from its own folder and the folders below it. Pages
in the built-in browser can't use the microphone, the camera or your location. Web links in an Office preview open in
your browser.

Wave diagrams in a message show as code for now. In the browser version, HTML previews show without their scripts.

## 4. Going back to an earlier version

**To 0.28.16 or older:** these versions don't have "Work with other PCs", so nothing reaches or leaves this PC through it. Everything else keeps
working, and updating again brings your pairings back.

Do this before you go back, while **Work with other PCs** is still on:

1. **End shared members** on both PCs, and remove them from your teams. Then delete the teams and chats they worked in on your PC. In an older
   version such an agent is an ordinary chat: it has all team tools, and its mode can be changed.
2. **Answer what waits.** Choose **Allow once** or **Decline** on the cards under **Waiting for you**. If the team page lists a message as waiting, it
   says what it waits for, for example for a mode that asks.

If a message from another PC is still waiting when you go back, no agent gets it in the older version. After you update again it waits as before,
if its time isn't over: 24 hours for an ordinary message, 30 days for messages between a team and its shared member. One that ran out and that no
agent has received is dropped. AionDX tells its sender if it can, once this PC runs the new version again and both PCs are connected.

If you went back without ending shared members, don't change such a team in the older version, for example by renaming, adding or removing a
member. After the next update the shared member would no longer count as shared. If it ran on the other PC, an entry without an agent stays in
your team; remove it there.
