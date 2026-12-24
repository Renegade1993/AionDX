# Core-0041 · Work with other PCs on the home network

Patch: `0001-federation.patch`. Exported from the joined core `ec69301c`. Applies after core-0040, before `tools\brand-names.js`.
Target: AionCore v0.2.2. It builds only together with core-0040 (the shared secure channel) and core-0042 (messages from other PCs, which owns
`aionui-common/src/remote_delivery.rs`).

Contract: `docs/federation/CONTRACT.md`. Routes: `docs/federation/ADMIN-API-ADDENDUM-1.md`. Handoffs and People:
`docs/federation/DESIGN-p3-p4.md`.

## What it adds

A new crate, `crates/aionui-federation`, wired into `aionui-app`:

| Part | What the user gets |
|---|---|
| **P1, pairing** | Two PCs pair with a code and six words that both owners compare. Unpair, revoke, block, recovery words and new keys. |
| **P2, messages** | The lead of a team writes to the lead of a team on another PC and can be answered. |
| **P3, handoffs** | A lead hands a task to a team the other owner offers as a service team, and gets the result back. |
| **P4, People** | A page with the teams other PCs share, and instructions to a lead there if its owner allows them. |

**Off by default.** Nothing listens on the network until the user turns on **Work with other PCs**. Federation runs only in the core the
desktop app starts, on a loopback address. It doesn't run in local mode or for the WebUI. If its own folder, keys or database can't be opened,
AionCore still starts and the settings page says that federation isn't available.

**Its own data.** Everything is in `aiondx-fed\` in the data folder: `aiondx-fed.db` with its own migrations, `settings.json` and the keys,
sealed by Windows for the signed-in user. The chat database gets no migration. The log is `%LOCALAPPDATA%\AionDX\logs\federation.log`: one
line for each event, never a key, a code, the words or a message's text.

**Outside the crate**
- `aionui-app`: starting and stopping the listener, the routes, the task board for handoffs, and sending what waited when the PC wakes up.
- `aionui-team` and `aionui-db`: the first edit that completes a handed-over task fixes its result.
- The list of this PC's network addresses moves from `aionui-mobile` to `aionui-secure-channel`, so both use the same one.

## Settings

| Setting | Default | Rule |
|---|---|---|
| `enabled` | off | The listener for other PCs runs only while this is on. |
| `label` | the PC's name | What other PCs see. 1 to 64 printable characters. |
| `port` | 47840 | 1024 or higher. |
| `extraBinds` | none | The private addresses to listen on, at most 8. Without one, only this PC itself can connect. |

The listener never binds all addresses. Each address serves only PCs in its own private range, and everything except the peer routes is a 404.
The app never adds a firewall rule. If the network gives the PC a new address, the user has to select it again.

Limits for each person, which the owner can change: 20 messages a minute, 300 a day, 30 started turns an hour, 64 KiB per message and 2 open
handoffs per service team.

## Safety rules

**Who may do what**
- `/api/federation/admin/*` is for the user in the desktop app, and only for the account the profile belongs to. An agent's token is refused.
- `/api/federation/v1/*` is for agents only, and the user's session is refused there. The caller is always the chat its token was made for. Only
  a team's lead can send.
- The listener for other PCs serves neither. No answer under `/api/federation/` may be stored by a browser.

**Pairing**
- Both owners confirm the same six words. A code is good for 5 minutes and for one PC.
- A new PC of a person the user already knows does nothing until the user activates it. Activating shows its permissions first and is refused if
  they changed in the meantime.
- A revoked PC stays revoked. A PC with other keys than before is refused unless the change was signed with the person's key.

**Permissions**
- Another person has none after pairing. The user's own PCs may exchange messages and see each other's teams, and handoffs between them ask
  first. Instructions to a lead are off for everyone.
- A permission names the person, the action, the teams, and if wanted one PC and an end date. Giving more than before needs an extra yes.
- It's checked when something is sent or arrives, and again right before it leaves or an agent gets it, also after a restart. A new permission
  never revives something that waited under an old one.
- "Ask first" shows the user the complete text. **Once** covers exactly that request. A card lasts at most 24 hours.
- Unpairing, revoking, blocking or taking a permission away ends what still waits under it, and cancels a turn that is running on it.

**What another PC sends**
- It reaches the lead as a remote message, never as the user's own words (core-0042).
- Another person's messages and handoffs wait while the lead is on Quiet. They also wait while a member of the team works in a mode that doesn't
  ask first, unless the user allowed that person to wake such a team. Quiet always wins. Messages between the user's own PCs aren't held by
  either.
- People shows only teams the other owner shared. Other people get the number of tasks, not their titles.

## Limits

- One home network. No relay, no invitation links.
- A new PC isn't introduced to the user's other PCs: each pair of PCs is paired by hand.
- A person's own PC that was unpaired comes back only with a plain pairing, without "This is my own PC". A revoked PC can't be paired again.
- Messages, handoffs and their results are text only. A message is tried for 24 hours.
- If the lead can't take a message up within 24 hours, it's dropped and neither side is told.
- A card that runs out ends without a notice.
- A handoff has 24 hours from the offer to its result.
- For handoffs and instructions the other person's signed status may be at most 7 days old. The PC that holds the person's key renews it daily.
- The two clocks may be up to 2 minutes apart. Beyond that the PCs can't connect.
- Shared team members (core-0043) are not in this release. The crate knows their message formats and permission names, but no module here handles
  them, so such a message is refused.

## Verify

`tools\core-unit-tests.ps1 -Crates aiondx-federation,aiondx-secure-channel`, and in the app crate `federation_owner_e2e` and
`federation_exchange_e2e` (two whole cores that pair over loopback). Use four test threads.

| What | Revision | Result |
|---|---|---|
| Federation crate | `baa8c7bf` | 364 passed, 0 failed |
| Both app tests | `baa8c7bf` | passed |
| Whole workspace | `baa8c7bf` | 10,073 passed, 77 failed. The same 77 fail without the federation patches. |
| Two apps on one PC, `p1` to `p4` | `baa8c7bf` | 46, 57, 29 and 26 passed, 0 failed |

This crate is the same in `ec69301c` as in `baa8c7bf`: the later commits belong to core-0016 and core-0042. Repeat the checks on the final build.

`node tools/test-live-federation.js p1 --stage <stage>`, then `p2`, `p3` and `p4`, runs the live checks with two disposable profiles. Record `intro` as **not in this
build**. The [release checklist](../../docs/federation/RELEASE-CHECKLIST.md) has the rest, including the run between two real PCs.

## Revert

Turning the switch off stops the listener and keeps the pairings.

To remove the feature, take out core-0041 with core-0042 and core-0044, which is exported on top of core-0042, and the federation parts of app
patches 0022 and 0023. Check that the later patches still apply, then rebuild from a clean checkout. Core-0040 can stay, because the mobile bridge works on it. Removing core-0044 brings
back its Codex problem unless it's exported again without core-0042. `aiondx-fed\` stays in the data folder and does nothing. Chats aren't
affected. Keep core-0028's guard on permission modes.
