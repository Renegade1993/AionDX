# Federation: the two-PC LAN run (the last gate before publish)

PC **A** = this PC (where the builds are). PC **B** = the user's new PC. Both on the same home LAN, marked
Private in Windows (the script stops on any other). Script: `tools\fed-live\lan-run.js` (run on A; it says what to do on B). Takes 20 to 40 minutes (it ends itself after 80) and about 7 short agent
turns on B, on the user's account there (marked below); A uses the fake agent, so no model turns there.

## 0. Before (all required)

- [ ] Gates already green: cargo test and clippy, click-test, security review with no open High, and the two-profile loopback
      runs (`node tools\test-live-federation.js p1 --stage <stage>`, then `p2`, `p3` and `p4`: no FAIL, nothing PENDING). `all` also
      runs p6, the shared teams.
- [ ] A: the staged release build (`tools\build-release.ps1 -Version <beta> -AionDxCore -StageOnly`), its path noted.
- [ ] B: the same build installed (the AionDX Portable put there by the Codex chat, or the beta installer). About shows the
      same version. Sign in B's agent (any one agent is enough).
- [ ] Both PCs: the network is **Private** (Settings > Network & internet > the connection > Network profile type).
- [ ] Both PCs keep their LAN address for the whole run: a **reserved** address for each in the router (DHCP reservation), or a fixed
      one. Federation listens on the address that was ticked; when it changes, that PC stops listening until the new one is ticked.
- [ ] A way to copy text from A to B is ready (a chat with yourself, a shared folder, a USB stick): the pairing code is about 170
      characters and lives 5 minutes.
- [ ] Both PCs: if a VPN app is installed, it's disconnected, or its option to hide this PC from the local network is off (NordVPN: "Stay
      invisible on LAN"; others: "block local network", "kill switch"). It keeps the two PCs apart even when the firewall rule is right.
- [ ] The user has said yes to the firewall rule below (only needed where Windows Firewall is on).

## 1. What this run opens, and what it never does

- A runs a throwaway AionDX profile (`%TEMP%\aiondx-fed-live\LAN-A`): its own federation key and database, deleted by the
  next run. The installed AionDX and the user's data on A are not used.
- A listens on loopback and on its **one** LAN address (`--ip`, or the first one found), TCP **47840**, only while the script runs;
  never on `0.0.0.0` or `[::]`. The script closes the listener and stops if that, or what the port answers, is
  not right. The mobile bridge stays loopback-only.
- B uses its normal AionDX, so B is where care is needed: use a **new team in an empty folder**, never one with work in it. It starts in the
  mode that runs without asking; step P2-LB2 switches it to the one that asks, and it stays there, and do section 4 at the end, also when the run was stopped halfway.
- **"This is my own PC" on B stays unticked.** A is a throwaway: ticked, B would belong to an identity that is deleted afterwards,
  and no screen can undo that. The script checks, and cancels before anything is stored.
- B keeps a federation identity of its own after the run (made at its first pairing). That is normal, but from then on the user's other
  PCs are added **from B** ("Pair with a PC" on B, "This is my own PC" ticked on the other one).
- Ctrl+C on A closes A, puts this PC back and still writes the results. It can't clean up B.
- `lan-run.js` creates no firewall rule; it only reads. `add-firewall-rule.cmd` (section 2) makes one, and only the user starts it.

**Port:** federation's default is **47840** (not 47820: the installed AionDX's Stream Deck helper listens there). The script
stops if its port is in use; with `--port`, put the same port in the firewall rule.

## 2. Firewall rule (only where the firewall is ON; the user adds it, on that PC)

A PC whose Windows Firewall is off for Private networks needs no rule. If it's on for A, `lan-run.js` checks the rule field by field and stops when one is off. If B's firewall is on (the
default), B needs the rule so A can reach it.

**Double-click `tools\fed-live\add-firewall-rule.cmd`** (on B: copy it there together with `add-firewall-rule.ps1`, in one folder). It
shows the rule, asks for a Y, lets Windows ask for permission once, adds the rule, reads it back and says whether it worked.

| | |
|---|---|
| Name | `AionDX federation` |
| Direction / action | inbound, allow |
| Protocol / local port | TCP 47840 |
| Remote address (scope) | the home network's own /24, for example `192.168.1.0/24`. Not `LocalSubnet`: a VPN adapter can count as Private too, and `LocalSubnet` lets that network in as well. `lan-run.js` accepts either |
| Profiles | Private only (not Domain, not Public) |
| Program | the `aioncore.exe` that runs there. On B: the installed one (the script finds it), or the portable's. On A: the **staged build's**, not the installed one |

- Another program than the installed one: drop its `aioncore.exe`, or the whole AionDX folder, onto the `.cmd`.
- There is only ever one rule of this name: a wrong one is shown and replaced. A right one is left alone, and `R` removes it.
- From a terminal: `-DryRun` (changes nothing), `-Remove`, `-Address 192.168.x.y` (when the PC has two home networks), `-Port N`.
- After the run, on A: run it again without the staged folder, or remove the rule, so that no rule is left for a test build.

**If one PC can't reach the other,** look in this order: the VPN app's option to hide from the local network (section 0); the network is
Private on both; both addresses start with the same three numbers; the rule's program is the `aioncore.exe` that is really running; a
rule that *blocks* `aioncore.exe` (Windows makes one when its own question is cancelled, and it wins; the script names it).

## 3. Run

On A, in a terminal in the repo:

```
node tools\fed-live\lan-run.js --stage <the staged build folder> [--port N] [--ip 192.168.x.y]
```

Type `GO` when asked. At each `>>>` prompt: Enter = yes/done, `n` = no (that step FAILs), `s` = skip.

| Step | Checks | On B |
|---|---|---|
| L1 | A listens on its one LAN address and loopback, nothing else; **stops the run** if not | — |
| L2 | over the LAN address, only `/api/fed/v1/*` answers; admin and app routes 404; a junk handshake refused; **stops the run** if not | — |
| L3 | **an unpaired LAN host is refused**: the four curl commands the script prints; **stops the run** if not | run them, compare the HTTP codes (000 = A not reached = no) |
| P1-L1..L3 | pairing by code, the same six words on both, both list each other | "Work with other PCs" on; B's own LAN address ticked under "Addresses other PCs can use"; paste the code, "This is my own PC" **unticked**; "The words match" |
| P2-LB1..LB2 | B's team in bypass mode: another person's message is kept with the reason and wakes nobody; it arrives once the team asks first | a new team "QA LAN B"; grants; look; switch the team's permission mode; **1 agent turn** |
| P2-L1..L4 | A→B message, B's ask-first card with the full text, a remote badge, B's reply back | approve; **2 agent turns** (the message, the reply); allow the reply's card |
| P3-L1..L3 | handoff to B's service team, approval, task, result back to A | service team; approve; **2 agent turns** (the task, finishing it); allow the result's card |
| P4-L1..L3 | B shares a team view; A sees it; steering refused until B allows it, then it arrives; unshared = gone | give "See my teams", then "Steer my team leads" (**1 agent turn**); remove "See my teams" |
| P6-L1..L4 | a member of A's team hosted on B; offline = asleep, back = live; removed | accept the seat request in an empty folder (say yes to the warning if the agent runs without asking); **1 agent turn** at most; quit and restart AionDX |
| P1-L4..L5 | A unpairs; B can no longer reach A | look |

## 4. After

- [ ] The script printed `SUMMARY ... 0 fail` and saved `%TEMP%\aiondx-fed-lan-<time>.json`; attach that file to the report.
- [ ] `S-KEY` passed (the aionui:// handler on A is what it was).
- [ ] **B, always, also after a stopped run:**
  - Settings > Federation: unpair QA-A if it is still listed (that also ends its permissions), and check no seat request or outgoing
    message to it is left;
  - Service teams > Choose: take the team "QA LAN B" out;
  - delete the team "QA LAN B", and the hosted member "QA LAN remote" if it is still there;
  - untick the address under "Addresses other PCs can use" and switch "Work with other PCs" **off**, unless the user wants to keep using it.
- [ ] If the firewall rule was added only for this test, remove it, or keep it if federation stays on.
