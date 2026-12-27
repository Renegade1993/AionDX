# 0022-federation-ui: Settings > Federation and People, and the team page's federation parts

**Target:** renderer only, plain scripts like 0011 and 0020: `aiondx-federation.js` (Settings) and
`aiondx-federation-team.js` (the team page). **Needs:** an
AionCore with core-0041's admin routes (`/api/federation/admin/*`, Session/Local only; core-0043 for the P6 ones). Until then it
is built and tested against a mock of them (`fed-mock.js`, never shipped). **Spec:** `docs/federation/CONTRACT.md` rev 3.3,
`IMPLEMENTATION-PLAN.md` §3-§8 (each phase's UI) and §9.2 (the admin API), and `ADMIN-API-ADDENDUM-1.md` (federation-design
6bc3907: the lead's answers to this lane's seven questions; amendments and additions up to 9abc19b). **Status:** ported to 0.28.14 (origin/main 0633850) on branch
`federation-ui-0.28`, 2026-12-21; this branch doesn't wire it into `tools\build-release.ps1`, the release branch does (below).

## Progress (checkpoint, 2026-12-21)

| Phase | Settings side (`aiondx-federation.js`) | Team page (`aiondx-federation-team.js`) |
|---|---|---|
| P1 | done: switch, addresses to listen on, pairing (address, QR, six words, both confirm, "This is my own PC"), peers by person, pending devices + Activate (R3-1), suspended/revoked rows, Block/Unblock (H1b), revoke, unpair, rotate (manual only, R3-2), recovery words (confirmed every time, may be shown again; wiped when the dialog closes or the page is left), restore from recovery words | - |
| P2 | done: grants, limits, ask-first (the full payload), outbox with Cancel | done: remote sender badge |
| P3 | done: service teams; inbound handoffs in ask-first | done: handoff strip with Cancel |
| P4 | done: People (one view), task counts for other persons (R3-6), human-only Steer | - |
| P5 | relay and invites: no UI yet (no routes; the user self-hosts the relay later) | - |
| P6 (draft) | done: seat requests on the host (Accept with assistant, mode, model, folder; Decline) | done: add and remove a remote member, its state on its column and tab |

The team page has been run on AionUi's own TeamPage (2.2.2, the 0.27.0 release stage) and on a stand-in of it.

Commits on `federation-ui-0.28`: 4df69af (the S2 port), 68bd1bd, 838a340, 41171a8 (the Settings side), the team page's two,
aaed5aa (two reviews' fixes), 9fe51fd to 1de331b (a third), b65e8a8 to e1baa31 (the wake override, the guard, inbound and
seat-options routes, `?personId=`, the late-cancel 409, edit-without-asking as unguarded, and a fourth review's fixes),
75732b0 (the gaps found against core 71ba156a and AionUi's renderer, with the lead's six decisions), bbc0eed (a second
review: a changed person key is named as the other person's, joining over an unused own key warns, a busy port is saved
and said so), eb787cf (the core's batch 2: a refused cancel waits for the outcome, unpair is not revoke, the recovery words
can be shown again).

**To pick this up (checkpoint, 2026-12-21 18:55):**
- Click-test (headless, no slot needed): `node tools/dx-harness/run-sections.js federation` (140 checks), then the full
  `node tools/dx-harness/click-test.js` (about 26 min). This branch carries QA's harness commits (c1fcffa, e1c20ce, 56072e6).
- Live tests, last run at bbc0eed on the 0.27.0 release stage: Settings 140/140, team 54/54, the latter on AionUi's own
  TeamPage. The contract of 2026-12-21 (revisions, `operation`, both ids) is covered by the section; both live tests are brought up to it, not yet run.
- Live runs need the lead's OK, one at a time: `STAGE=<absolute path> node patches/0022-federation-ui/test-live-fed-ui.js`, then
  `test-live-fed-team.js`. In a backtick string in those tests a regex needs doubled backslashes. They need `tools/live-app.js`
  and `tools/protocol-handler.js` from 3f8a617 (kept uncommitted here) and `vendor/extracted`.
- To do: delete the copied ask-first list once the core has `GET teams/{id}/guard`; compare again with the core when its
  grants, handoff and seat routes are committed.
- Merge note: origin/main 8f3bb0f conflicts with this branch only in `click-test.js`, between QA's try/catch section wrappers
  and upstream's new sections.

## What it adds (Settings)

Two cards at the top of Settings > Remote (`#/settings/webui`), above patch 0020's Mobile card, and two items in the settings
list after Mobile ("Federation", "People"). Each item opens that page, scrolls to its card and is marked as the open page, as
0020's Mobile item does. On 0.28's Settings list (patch 0001's look) a copied row carries Remote's icon, so each row gets its own
24-grid icon in its own colour in `.aiondx-setnav-icon`; on an older list, AionUi's icon-park svg is redrawn. 0020 puts its
Mobile card back directly above the tabs whenever anything else is there, so these cards go above it (the live test checks the
order holds with no moves for 2.5 s).

**Federation:**
- **Work with other PCs** switch (`PUT settings {enabled}`, off by default); this PC's name, short instanceId, whether it holds
  the person key (FED-1), the listener's port and addresses.
- **Addresses other PCs can use** (`extraBinds`; with none, only this PC can reach it, and the card says so): a tick per
  `status.availableAddresses` entry, plus any saved one this PC no longer has; `fe80::` never offered. A core that offers no list
  gets a text box under Advanced instead.
- **Pair with a PC** / **Enter a code**: `POST pair/offer` or `pair/accept {code, samePerson}`, then `GET pair/{id}` every
  second: the whole `aiondx-fed://pair?...` address (Copy, and its QR) and a countdown; the accepting side takes only that whole
  address (spaces and line breaks removed; anything else is said, nothing sent) and has **"This is my own PC"**, off by default
  and disabled once this PC has an identity; the **six words, numbered, in order**; "The words match" (`confirm`) then waits for
  the other human. When the PC that entered the code asks to be one of this user's own, the PC that shows the code says so in a red box, and
  "The words match" needs its tick. "They don't match" (`cancel`; if the cancel fails nothing is called cancelled, and if the PCs paired before it
  arrived the dialog says to unpair). Closing or Escape before `confirmed` cancels it. A pair view's `error` is shown.
- **Ran out without your answer** (addendum 1, "Questions that ran out"; `GET askfirst/expired`, read together with the waiting ones). Each
  row says what it was, for which team, from or to which PC and person, and when it ran out. It never has a text, and nothing can be answered.
  It says who was told: for a message or a task from the other PC, that PC, which can send it again; for an instruction to a lead, nobody. What
  this PC wanted to send wasn't sent, and the chat it came from was told; a task's result is lost, and the team here that did the work isn't
  told. **Remove** (`DELETE askfirst/expired/{id}`) takes one off the list. With none, or with a core without the route, nothing is shown.
- **Waiting for you** (ask-first, CONTRACT §3.2; R3-4 every outbound kind to another person). The heading says in this page's own
  words what allowing it does, from the core's `operation` only (addendum, "What a card says"): the eight it knows, each naming
  your team and their PC. Everything ending in `.out` says it leaves this PC. An operation the page doesn't know, or mail coming
  in for no named team, offers only **Decline**. The title is a line of its own, marked "written on the other PC" where it was;
  `service`, `remoteTeam`, `handoffId` and `deadline` are shown when given. Then the **whole text**, scrollable, up to the cap in
  UTF-8 bytes (64 KiB; 256 KiB for `handoff.result.out`), size and age. **Hidden and direction-changing characters are shown
  as `[U+XXXX]` marks and counted.** **Allow once / Always allow / Decline**; the two Allows are off when the payload is cut or
  missing, and are not taken in the 0.7 s after a row appears, moves or changes (the row says why).
  **Always** says next to it what it stops asking about, from the card's `always` (capability, teams, PC, end date, wake override,
  the member's name for a seat), and sends that answer's own `grantRevision`. Without terms, or with one the page doesn't know, it
  isn't offered. On 409 `STALE_GRANTS` the card stays, says the permissions changed and shows the new terms; nothing is sent again.
- **Asking to run a member here** (shared teams, the host's side): `GET seat-requests`; **Accept...** offers this PC's enabled
  assistants (`GET /api/assistants`, the catalog team_spawn_agent uses, so custom ACP agents are there; the first on the backend
  they asked for is picked), an optional model (filled from theirs) and a folder (needed; a warning to pick one made for it), and
  posts `seat-requests/{id}/accept {assistantId, folder, model?, mode?}`; **Decline**. The assistants, their models, modes and
  default come from `GET seat-requests/{id}/options`, with the `peer` and `revision` that go back in the accept body. Without
  either, or with a peer that isn't the one on the row, nothing can be accepted. Options and Decline name the person and PC too, and an
  open dialog follows the request only for that same PC: another PC can use the same request id, and never gets the folder typed for this one. For another person's request, a mode that doesn't
  ask is said to be one, and Accept asks again, naming the person, PC, assistant, mode, model and folder (`confirmUnguarded`). Any
  edit, a refresh or closing takes that question back; `STALE_REQUEST` shows the request again. The answer's `unavailable`
  assistants (`mode_not_confirmed`) are in the list greyed out, with the reason; an accept refused with 409 `MODE_NOT_CONFIRMED` says so and loads
  the choices again. Whenever they are read again, what was filled in stays: the assistant and the mode too, as long as they are still offered. One that
  isn't goes to "Pick one", never to a default, and the page says which of the two is gone. What the page preselected counts as filled in, so a new
  default never takes its place. The page names what else is different from what the owner read last: of the request the member, team, person, PC and
  wish, and of every assistant, picked or not, its name, agent, default model and mode, MCP servers, skills, modes and whether there are instructions.
  It always adds that something it doesn't show can have changed too, or be all that did. If the request changed before the page could show it, it is held against the row that was
  opened. Accept stays off until "I've read what this page says now" is ticked, so a press meant for the old terms accepts nothing. An assistant whose Claude Code is too old for this (`agent_too_old`, and 409 `AGENT_TOO_OLD` at the
  accept) is greyed out too, and the dialog names the version that is there, the one it needs and `claude update`; with `found` null it says
  that the version can't be told. The dialog names the MCP servers of the assistant that is picked (`mcpServers`) and its skills
  (`skills`), says when it has instructions of its own (`hasInstructions`; the text isn't sent), and does so again where
  a mode that doesn't ask is confirmed. It also names the model the member will run on: the one typed, or else the default (`defaultModel`,
  "Model: … (your default)"). `"default"` is Claude's own entry, no particular model: "Model: Claude's default on this PC. It can change when Claude
  changes it; pick a model to keep it fixed." With `defaultModel` null it says "Claude's own default". An accept that keeps the default sends no `model`. A folder that is really another one, through a link or `..` (409 `FOLDER_IS_ELSEWHERE`), puts the real path
  into the field and says so; only another press accepts it. Accept stays off for a second then, so that a double-click can't accept a folder nobody has read. Whose PC it is comes from the core's
  `peer.samePerson`, never from an instance id alone.
- **Paired PCs**, by person, my own PCs first as "You", with a count of new PCs waiting. Per PC: presence, last seen, short id,
  and its `status`: **pending** (R3-1, a new PC of a person already paired; "It gets nothing until you activate it", **Activate**
  = `GET instances/{id}/activation`, which lists what it will get, then `POST instances/{id}/activate {revision}`; when the list
  can't be read, it can't be activated), **suspended** (the owner suspended their identity; only re-pairing ends it), **revoked**.
  Per person: **Permissions**, **Limits**, and for another person **Block** (H1b, a confirm that says what stops;
  `POST persons/{id}/block`) or, when `blocked`, a Blocked tag and **Unblock**, which lists what comes back and sends that list's `revision` (`STALE_GRANTS`: nothing is unblocked, and the list is read again). Per PC: **Unpair**, and for my own PCs on the
  person-key holder **Revoke** with a reason.
  When an active PC is offline, a line below the list names the two clocks as a possible cause, and so do a refused pairing and one that doesn't reach the other PC.
- **Waiting to send** (`GET outbox`): kind, from which team, to which PC, state (waiting, sending, delivered, expired, failed),
  next try, expiry; **Cancel** while waiting or sending (`POST outbox/{id}/cancel`).
- **Service teams**: the teams other PCs may hand tasks to (`GET`/`PUT service-teams {teamIds}`), names shown as text; adding one asks once more.
- **Permissions** (CONTRACT §3.1 as amended): all eight capabilities (`msg.in`, `msg.out`, `handoff.in`, `handoff.out`, `view`,
  `steer`, `member.host`, `member.seat`), one row per stored grant, for teams picked by name or "all my teams, also ones made
  later". The two member grants come and go with a shared member (`managed: "seat"`): only ask-first and the wake override can be
  changed here. Least privilege for another person; FED-4 defaults for my own PCs; ask-first on by default for handoffs and
  messages out to another person (FED-5). Save sends the whole set with the revision it was read with; a grant nobody touched goes
  back as it came. **Anything wider** (a capability, a team, a PC, a later or no end date, no longer asking first, the wake
  override) is listed and needs one more press, good for that press only (`confirmWiden`); any edit, reload or close takes it
  back. The core can ask for it too (`CONFIRM_REQUIRED`). `STALE_GRANTS` loads the set again and says so.
- **A team that runs without asking** (R3-3): under `msg.in`, `handoff.in`, `handoff.out` (results), `steer` and `member.seat` for another person, each ticked
  team whose mail will wait says so, from `GET teams/{id}/guard`. (A team whose agent works for a team on another PC takes nothing in this way, in any
  mode: the page says that the permission does nothing for it.) While the core has no such route, the page works it out as
  core-0042's `mode_asks` does: claude `default` (Claude `dontAsk`, Antigravity, modes that edit files without asking and, since
  core-0052, Claude `plan` and Aion CLI (`aionrs`) count like bypass); every other backend or mode, or one that can't be read, holds the mail; a member's mode is the
  running agent's (`config-options`), else its conversation's `extra.session_mode`. **That copy goes once the route has landed.** Quiet holds another person's mail even with the override.
  A member on another PC counts too: the guard gives it `mode: null` and `asks`. One that doesn't ask holds the mail whatever is allowed or
  switched here, so the page names it and offers no switch. One on a PC of the person whose permission is open doesn't hold that person's mail.
  The switch button (`POST /api/teams/{id}/session-mode {mode: "default"}`, the app's own human-only route) is offered only when
  every member in the way is a Claude one. The others are named in the line, Aion CLI by that name.
- **The override** (`wakeInBypass`, the user's decision), on `msg.in`, `handoff.in`, `handoff.out` (there: returning results
  only, and labelled so), `steer` and `member.seat`, for another person only: an unticked box
  with the risk in words; ticking it asks once more before it is on, and ticking another team afterwards turns it off and asks
  again. Saved on the grant only when on. The warnings above then
  say the team will be woken anyway.
- **Limits** (FED-7) per person, with what is used now.
- **Advanced:** PC name (with "updating on your other PCs…" while `status.instance.labelPending`), port (47840 by default,
  amended); "Replace this PC's key" (`POST keys/rotate`, R3-2; the key holder only, and off while `rotationUnreached` isn't
  empty); on a PC without the key, **Restore from recovery words** (`POST recovery/import {words}`: a warning first; the words
  go only to that route, the field is emptied as they are sent, and the server's message is never shown since it can quote one;
  the core takes them only on a PC that is already one of your own); on the person-key holder, **Recovery code**: a warning first ("These
  words ARE your key": the 24 BIP-39 words are the raw root key, not a password for it), the words fetched only on "Show the
  words", refused unless they are 24 lower-case words, not kept by the page; while they show, Escape and a click outside don't close it,
  and "Done: hide them" waits for "I wrote all 24 words down". The page keeps no copy.
- A core without the routes (404) shows "Federation is not available in this version of AionDX".

**People** (CONTRACT §5, FED-11, P4): persons, their PCs with presence, then each team they share under `view`: name, last
activity, members (name, state, agent label), and the board: subjects for my own PCs; **counts by state** for another person's
(R3-6, "Task subjects stay on their PC"). Nothing else in a snapshot is read. **Steer...** per PC, and **Steer its lead...** per
team when the snapshot carries its id: a dialog that says it arrives "stated by your PC, not as you" (H3), a 64 KiB counter,
`POST steer {peer, teamId?, text}`; then it shows under Waiting to send. Not offered for a pending, suspended, revoked or
blocked PC. `GET people` once every 10 seconds.

**Text only:** every name, label, team, member, task and body a peer sent goes on the page as text. Names, labels and titles in
lists go through `clean()`, which drops control, format and other invisible characters; an ask-first payload is instead shown
whole, with those characters marked where they sit. A person's name that reads as "You" is shown as Someone ("You"). **No privileged path:** only the core's human-only admin routes,
with the session's CSRF header; no preload API (if one is ever needed it follows 0020's narrow-IPC pattern with the test-mode
guard).

Polling, only while the cards are on screen and the window visible: status and peers 3 s, ask-first 2 s, outbox, seat requests
and service teams 5 s, People 10 s, a pairing 1 s. A poll that changed nothing repaints nothing, and an answer older than one already on the page is dropped.

**Names stay names.** In the seat requests, the accept and the End question, a team, a member, a person and a PC stand in quotes inside the page's own
sentences, and a quote in the name becomes an apostrophe.

**Names never say whose PC it is.** A name starting with "you" or "your" is shown as Someone ("..."), and every card and seat request of
someone else also says "This is another person's PC, not one of yours", with the PC's short id. Two PCs that read the same in the team page's
picker are told apart by their ids. A permission names its PC with the id, and a shared member's names the member and the seat's id
(`seat` on the row); without `seat` it is shown but can't be changed. A permission that isn't complete is never shown as a list to agree to. A dialog's heading is written again from the answer whose revision it sends.
**Whose PC:** every decision names both the person and the PC (`?personId=` or `peer: {personId, instanceId}`), because two people
can have a PC with the same instance id. An answer that doesn't say whose PC it is can't be decided on.

**What stays on the screen:** a pairing code and the recovery words have a Hide button, and go when the page is left, the window is
hidden, another dialog opens, or time is up (ten minutes for the words, a code's own time for a code; for a typed secret, counted from the last key). A pairing connects these two PCs only, and says so.
**When the core was away, has restarted, or this PC's account or identity changed** (another `status.runId`, PC id, person, key epoch or
fingerprint; a status that fails or answers 401 or 403; any request that gets no answer), everything read before goes at once: cards, lists,
every open dialog, a half-typed Restore and shown recovery words. Answers still on their way are dropped, and all is read again. The one
exception is a pairing whose own request makes the change: a first person for this PC (offer, or a code entered without "This is my own PC"),
or the person it is joining (confirm). It starts when that request really goes out, never in the reading before it, counts once, and ends
with the request or the pairing; everything else that was open still goes. A status that takes over 8 seconds counts as no answer. **Nothing is sent from an old view:** each request that changes something
reads the status again first, and isn't sent if any of that differs. Only calling a pairing off always goes out.
On the team page, marks on messages stay but name nobody until the store has been read again.

**Shared teams** (members on other PCs) show only when `status.sharedTeams` is exactly `true`. Otherwise the button and its text on the team
page, seat requests and the two member permissions are hidden, and none of their routes is asked;
it is looked at once more in the status read right before each change, removing a member's slot included. A member permission that is stored all the
same is named in the permissions dialog and goes back unchanged.

- **Cancel after the last press** (Accept, Activate, End, Block, Unblock, Unpair, Revoke, Replace it, Restore, Send, and Save in Permissions, Limits and Service teams): the status is read before
  the request goes out, and a dialog closed meanwhile calls it off (`only` in `api()`); a note says that nothing was sent. Once the request is out, closing changes nothing.
- **Members working here** (`GET hosted-members`): every member accepted on this PC with its team, PC and person, assistant and agent ("Reviewer (Claude)"), mode, model and folder, and
  **End** (`DELETE hosted-members/{seatId}?personId=&instanceId=`), asked once more in a dialog. A member is told apart by its seat and its
  PC, since a seat's id is the other PC's own choice. With `reason: "agent_changed"` the row says that the agent won't be started again, what isn't as
  it was accepted any more (`changed`) and what to do. The question closes when that member ends elsewhere. Without
  an `assistantName` (null: gone, switched off, not for teams, or not read) the row says "assistant not available". Block, Unpair and Revoke say that shared members end for good. The request dialog offers only
  "Their choice" and Claude, the only agent a core accepts for this so far.

**An agent accepted for a team on another PC keeps its mode** (the core: 409 `HOSTED_MODE`). Where the team's row has `hosted`, AionUi's mode
picker in that column (or the single view) doesn't open, by mouse or key, and says in one sentence why; its hover card (patch 0001) says it
too. The permissions dialog doesn't offer to switch such a team. The lock starts with the first reading of the team.
Anywhere else such a chat is open, the 409 itself is handled, once, where the window's requests go out (`window.fetch`): AionUi keeps showing the
accepted mode, and the core's sentence replaces its general error notice.

**It keeps its model too.** The menu of its model button opens for the effort, which its owner can still change. The model part of it is off and
says why. A model button that only starts a stopped agent does just that and lists no models. Where such a chat is open on its own, the core's
own sentence is shown when it refuses a mode or a model. A message that begins with `/model`, `/config` or `/settings` is refused by the core;
AionUi has emptied the message box by then. 0001 alone puts the text back, in front of what has been typed since, and shows the core's sentence;
this page writes nothing into the box.

**A mode set for the whole team:** AionUi drops the answer. The page now shows why it failed or which members didn't take it (the core's
sentence), and names the members that keep the mode picked for them (`kept_own_mode`, core-0052). Settings > Federation shows such an
answer itself and marks its request, so nothing is said twice. The note doesn't need a federation: it's shown on every PC.

**Line and paragraph separators** (U+2028, U+2029) in another person's text are marked like the other hidden characters, and are a space in names.

**Reaching this PC:** once the switch is on, the card says Windows may ask about AionDX, and to allow it on private networks only.
"Could not reach the other PC" names its Windows Firewall and network type too. The page never touches the firewall.

Admin requests refuse redirects (`redirect: 'error'`), and the page exposes no state: `window.__aionDxFed` has no getter for peers or requests.

- **The note at the top** ("Saved" and the like) goes after 8 seconds but keeps its place, so nothing below it moves under a press.
- **A press isn't lost to a redraw:** while a button is held down (mouse, touch, pen, Space or Enter), the lists that are drawn anew as a whole wait (`waits`): paired PCs,
  requests that ran out, the outbox, member requests, members working here and People. They are drawn right after the click, or when the press ends without one, and after two
  seconds at most. When this PC's identity changes, everything still goes at once.

## What it adds (team page)

- **"Remote · from <person>'s <PC>"** on a message row with `federation`. Whose a PC is comes from `samePerson` or the
  `personId`, never from a label. Messages are read only when a row is on screen that hasn't been looked at, newest page first,
  then the page around an older row (`anchor_message_id`), with `content_mode=compact`, and not while the window is hidden.
- **The mark comes first.** A row AionUi drew as another PC's message is marked "checking who sent this" at once, until the store
  has named the sender, and keeps its mark while federation is off. A live row that is no longer on the newest page is looked for backwards through the chat.
  The rows AionUi makes itself (grouped steps, changed files, artifacts) are no messages and get no mark. A message that the core didn't draw as
  another PC's loses its mark once the store has answered, or after 15 seconds; one that can't be read keeps it until the store has it. `node patches/0022-federation-ui/test-marks-page.js <folder with
  the patched app's out/>` checks this on AionUi's real page in headless Edge.
- **Waiting mail** (`GET inbound?team=`): the badge adds "waiting: <why>", or only "waiting" for a reason the page doesn't know (the lead is on quiet, an agent that hasn't confirmed its mode, a member on another PC that works without asking, team runs without asking, paused, held, team is
  stopped, over their limit, needs your OK), matched by `msgId` (message rows carry no reason), and the strip lists what waits.
  A message that arrives live has a made-up DOM id; it is matched by the `msg_id` on the message React drew (its fiber).
- **Refuse and Drop this order** (`POST inbound/refuse`, exactly `{teamId, personId, instanceId, msgId}`): a row of the waiting mail has
  the button only if the core says `refusable: true`, names a `kind` the page knows (`message`, `order`), and names the person and the
  PC. It asks once more, says what came of it (`refused`, `gone`, `busy`) and reads the list again, also after an error. When no answer comes, or none it knows, it says that it isn't known
  whether that was done. An order that failed (`failing: {why, nextTryAt?, endsAt}`) is listed with its
  reason and when it is given up, also when nothing else holds it. No time for a next try is named: `nextTryAt` is when the core looks
  again, and a queued order starts as soon as its agent is free. One with `refusable: false` says that it can't be dropped right now. A core without these fields shows no button.
  Checks: `click-fed-refuse.js`, section `federation-refuse` of the click test.
- **A question's answer is taken after 0.7 seconds** (Drop this order, Refuse, Cancel of a handoff, Remove and Cancel of a member on
  another PC): counted from when the question appeared or last moved, for the mouse and the keyboard. The second click of a double-click
  never answers. `confirmable`, with `window.__aionDx.placesOf` from patch 0001. "Keep" works at once.
- **A strip above the members:** this team's handoffs with Cancel (asked twice; the question survives a repaint), members hosted
  on other PCs with Remove, and **Add a member from another PC**.
- A remote member's column says "Hosted on <PC> · <state>"; its tab, where there is no room for words, gets a state dot with
  the words in its title.

## The mock (`fed-mock.js`, tests and development only)

Exactly §9.2 plus addendum 1, so it can be swapped for core-0041's routes. It wraps `window.fetch`: the admin routes are
answered as `ApiResponse<T>` with real HTTP error statuses; three team routes are **decorated** only while fixtures are set
(`GET /api/teams` from `teams`; `GET /api/teams/{id}` from `teamDetails[id]` or the real answer, plus the remote members added
through it as proxy slots with `remote: {peer, state, lastSeenAt}`; `GET /api/conversations/{id}/messages` with
`federation` on the rows named in `msgFed`; for fixture teams also `GET /api/conversations/{id}` from `conversations`, a member's
`config-options` from its `liveMode`, and `POST /api/teams/{id}/session-mode`; messages honour `limit` and `anchor_message_id`). Pairing codes, pair views, the status fields and recovery follow the core's shapes; the
recovery words are never kept in its call log. It checks inputs as the core is meant to (enums, scopes, the person-key
holder's rights, pending and blocked peers refused for steer and remote members, 64 KiB steer), records every call with whether
the CSRF header was there, and plays the other PCs: `peerJoin`, `peerConfirm`, `peerCancel`, `autoPeerConfirmMs`,
`acceptCodes`, `addPeer`, `newDevice(personId)` (R3-1), `setPeer`, `addAsk`, `addOutbox`, `addHandoff`, `addSeatRequest`,
`setRemoteState`, `snapshots` (other persons get `taskCounts`), `failNext`, `failAlways`, `failClear`.

**Answers the page does not read** (neither §9.2 nor the addendum gives a body; the page reads only `success`, so any shape the
core picks works): outbox cancel → `{cancelled: true}`; handoff cancel → the handoff row; `PUT service-teams` → `{teamIds}`;
steer → `{msgId}`; seat-request accept/decline → `{seatRequestId, state}`; remote-member DELETE → `{removed: true}`.
`POST askfirst/{id}` answers the remaining list, as §9.2's table says.

## Spec gaps still open (for the lead)

1. (Closed: `member.seat` may carry `wakeInBypass`, D3.)
2. (Closed: ask-first rows carry `operation`.)
3. **Used by the page, not yet in the core:** `inbound`, `teams/{id}/guard`, `seat-requests/{id}/options`, `blocked` (GET and
   DELETE), `MessageResponse.federation`, the pairing view's `replacesPersonKey` with `acknowledgeReplacesPersonKey`, and
   `status.listener.error`. Without options, the Accept dialog only says it can't read what the member can run as; without
   `blocked`, the unpair dialog warns that a blocked person's last PC takes the Unblock button with it.
4. **People team rows have no `id`** in §9.2, so a per-team Steer and `member.host`'s team list only work when the core adds one.
5. (Closed: seat requests carry the whole `peer`.)
6. **`view.subjects`** (R3-6) is not among the capabilities, so another person always sees counts.
7. **Proxy slots (P6):** AionUi's own column and tab still offer model, restart, rename and remove for a remote member; what
   those do is the core's to decide. AionUi's Remove calls its own route, not the federation one.
8. (Closed: Activate sends the preview's `revision`.)

## Installing, checking, removing

**Wiring:** the release branch (`fed-release-rc2`) wires it into the build, as this branch does not: script tags after 0020's
in `out\renderer\index.html` (it uses 0020's qrcodegen if present), `Copy-Item`s to `out\renderer\`, the files in the renderer
privacy check and in `check-page-script.js`'s run, a README line, and `0022-federation-ui` in the release manifest's patch
list. `fed-mock.js` and the tests are never copied. Removing: those lines
and the files; nothing is stored by the page.

Check (`test-live-fed-ui.js`): a real app through `tools\live-app.js` (a throwaway profile, made-up
APPDATA/LOCALAPPDATA/cache/work/log folders, `AIONUI_E2E_TEST=1`, `AIONDX_NO_ACTIVATE=1`, `AIONDX_MOBILE_BIND=127.0.0.1`, port
9573), 0.28.14's `aiondx-ui.js` served over the stage's copy (`UI028=0` keeps the stage's), the mock and the script evaluated
into the page. No 0.28.14 stage was built for this, so it runs on the 0.27.0 stage. Results are under "Live run" below.

`test-live-fed-team.js` does the same for the team page. `node tools\check-page-script.js` on both scripts: no names declared
twice, none read undeclared.

**An unpaired PC of your own** stays in the list as "Unpaired, not revoked" when the core reports it so: on the PC that holds the person key, with
Revoke and without Unpair, Permissions or Limits. The unpair dialog says that it stays listed. Where a code is entered, the line below "This is my
own PC" says what to do with such a PC, also once it is revoked and still listed. A PC without a name is revoked by its short id, as in its row. With a core that leaves an unpaired PC out of the list nothing of this shows, except the dialog's sentence:
so this goes out together with the core that keeps it. `click-fed.js` has eight checks for it (`M.keepsUnpaired` in the mock).

## Live run

`DELETE peers/{id}` and `POST instances/{id}/activate` are always sent with `?personId=` (ids are only unique per person).

**The latest run (2026-12-21, 18:08:28-18:11:23, e1baa31, in the lead's slot, 3f8a617 `live-app.js`, AionDX-release 0.27.0):**
Settings **139/139**, team page **53/53**, the first live run of the override, guard, inbound and seat-options work. The team
page was again the stand-in markup (AionUi didn't draw the fixture team), so AionUi's real one is still unchecked. The
aionui:// handler was the user's own before and after; the installed app's processes were untouched. The run before it, of
1de331b, was 120/121 and 50/50; its one failure was a pattern in the test, not the page.

An earlier run, of 41171a8, Settings only:

**Click test:** `click-fed.js` is this patch's section of `tools\dx-harness\click-test.js`: Settings on a stand-in of the
Remote page, and the team parts on the harness's two-column team page, driven with real mouse and keyboard input; a control
that is covered or off screen fails it. 43/43 on 2026-12-21; the Settings half was also run against 0.28.15's renderer.
