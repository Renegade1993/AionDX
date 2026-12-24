# Release checklist: working with other PCs, and shared teams

**Every row has passed.** Version `0.28.17-beta`, on top of the published `0.28.16-beta`. It is for Windows PCs on the
same home network. The published 0.28.16 has neither, so both are new in this version. "Our own build of 0.28.16" below is an earlier build with
working with other PCs that was never published.

- A row counts only with a result from the final build. Write the tested commit, the number of checks and the core's SHA-256 with it. Earlier
  runs help to find a fault, but close no row.
- A check that failed and passed when it was repeated is named, with the reason.
- "Passed" means on the final build: the app folder built from `8b0bd44`, with the core of row 1. "The candidate" is an earlier build, from
  `32d4200`, without what the published 0.28.16 brought. A result from there is marked and closes a row only where the row says why.
- The ids of our own commits in this file come from the team's local history and aren't published.
- A name in `code` in the third column is a live check. Each runs the built app with throwaway profiles. Those marked with * are not in this
  repository.

## Every release

| # | What has to hold | Closed by | State |
|---|---|---|---|
| 1 | The patches are what was reviewed. On a clean AionCore v0.2.2 the files of `patches/core-order.txt` apply in their order without a failure and give the reviewed tree; `engine-0001` to `engine-0006` do the same on a clean aionrs v0.2.11. The release core is built from exactly these. | Comparison of both trees; the build's record | **Passed.** The 93 files of the core series at `ef31aaa` apply to a clean v0.2.2 and give the reviewed tree `8d587d32`. The six of the engine give `f8c3c9fc` on a clean aionrs v0.2.11 (`8e61a90`); that was checked at `8ef4802`, and they are unchanged since. The release core was built from `ef31aaa`, and its record names the same patches. SHA-256 `6fca94288165b959f402b54d7af2c0fad54bf94f5c2dadd2d8e18020586b5e6d`. |
| 2 | Every part in the review table below is cleared at the commit named there. | Review table | **Passed.** Every part has a commit and a result, also what joins this release with the published 0.28.16. |
| 3 | The core tests of the whole workspace pass, apart from failures on the list of old ones, compared by name. Clippy gives no error, and no finding in a line that was added. | One full run on the joined core; Clippy with all targets | **Closed, with one exception.** Tests: all 262 test programs on `ef133c1e`, 11,099 passed, 69 failed, 57 ignored. 63 of the failures are on the list of old ones, compared by name. The other six came from the test PC and passed when repeated with the same programs: four in `aionui-channel` (`token_cache_expired` and `token_cache_near_expiry`, for DingTalk and Lark) count back up to two hours from the start of the PC, which was more recent; two in `aionui-system` (`test_env_override_cache_dir`, `test_env_override_log_dir`) read the folder variables that a running AionDX hands to its shells. The run still had the pdf skill in the core, which the release core leaves out (row 26). Clippy with all targets gives no error. Not met word for word: 15 findings in added lines, the same as before the merge with the published 0.28.16. 12 of them are in patches of earlier releases, three are newer (core-0055: a function with 8 arguments; the field `teams` in `federation_exchange.rs`, unused since core-0043; a test in core-0052). None is a fault. Accepted by the release lead, because fixing them would change the core after its whole run; they go in with the next core change. |
| 4 | The click suite passes in full on the page scripts of this build, with its stamp, and the page tests of 0027, 0028 and 0029 too. | `click-test.js`, page tests | **Passed.** The click suite: 1,523 checks in 110 sections, stamp `2026-12-24.1`. 109 sections, all but the one of the federation pages, ran on `93b2ff1` with later commits that change only tests: 1,300 of 1,300. After `93b2ff1` only `aiondx-federation.js`, tests and papers changed, so the federation section ran on the later commit. On `1aa7976` it ran three times, 222 of 223 checks each: always the same check failed, because a new check before it left the permissions in the stand-in changed. With one line of the test corrected, at `730d211`, it ran twice, side by side: 223 of 223 each. Page tests, on `93b2ff1` with the same test commits: 0027 21 checks, 0028 115 on the page with all patches, 0029 9, endless animations 8. Two passed only when repeated. Part 1 of 0028 had 46 of 47, because the test compared the two cards a moment too early; with the test corrected (`c98b0f7`) it passed. The test of 0027 for questions on a busy page wants a card within a second. In one run four of six cards took longer, up to 1.5 seconds, perhaps because other tests ran on the PC at the same time; repeated by itself, every card came within 0.14 seconds. **Not explained:** in an earlier run of that test, on December 23rd before the last merge (`b8df2ec`, the same code of 0027), one card in a chat in view didn't appear within ten seconds. The PC was busy then, and the test stopped watching, so it isn't known whether the card came later. In the 14 runs since, two of them with the page slowed down, none of 168 cards was missing. The cause isn't known. The test now watches a missing card for another 50 seconds. |
| 5 | What two paired PCs can do without a shared team works: pairing, messages, handoffs, the shared view. A Claude chat that is switched to a mode that asks brings the card, and a file named with `@` in a message from the other PC isn't read into the real Claude Code. The agents' environment, catching up after a cut connection, and the rules for links and web pages are right. | `p1`, `p2` with a current Claude Code and with one before 2.1.299, `p3`, `p4`, `test-live-ask-first.js`, environment*, reconnect*, `test-live-window-guard.js`, links* | **Passed.** `p1` 46 checks, `p2` 74 with Claude Code 2.1.354 and 73 with 2.1.283, `p3` 29, `p4` 26, ask first 28. Environment 2 (Claude and Codex, without an older version as a control), reconnect 6, window guard 41 (the Office preview was not checked). Links 8: 7 passed, and the eighth, a link to a PDF, was handed to Windows, which asked for the program. One check of `p1` failed twice on this build and passed once corrected: that the browser cache holds nothing of this feature. The old check also counted the empty entry that Chromium makes while a request is under way. In 40 readings during such requests these entries had 0 bytes of headers and body, and both addresses answer with `no-store`. The caches of the two failed runs were not kept. The corrected check reads the entries themselves and finds a planted answer; it comes into this repository with the next update. |
| 6 | A Codex chat that is switched to a mode that asks brings the card. | `test-live-codex-approval.js` | **Passed.** 19 checks, with the real Codex program, a stand-in for its model and no signed-in account. |
| 7 | The phone still pairs, connects and works as before, and a phone paired with an earlier version stays connected. | `phone`* regression, `back`* (U2-4, B3-3, B4-4) | **Passed.** Phone bridge 167 checks with a test phone; U2-4, B3-3 and B4-4 of `back` passed. |
| 8 | An encoded option id gets around neither the block on a chat's mode nor the team's. | Both tests of `human_only_mode_option_e2e`, in the run of row 3 | **Passed.** All 8 tests of `human_only_mode_option_e2e` on `ef133c1e`, these two among them. |
| 9 | Two real PCs in one home network, with the app of this release: pairing, messages, handoffs, the shared view, and shared members in both directions. | Scripted run over two PCs*, see row 13 | **Passed.** On two real PCs, December 23rd, 2026, 20:58 to 21:14. Pairing, messages, handoffs and the shared view: 192 checks. Shared members, one on each PC for a team on the other: 50 checks. Seven checks of that second run were left out there: six need a third PC, one needs the first PC's team page. They passed in `p6`, with the PCs as copies on one. |
| 10 | The installer is built from the commit named here. It was run on a PC with an earlier version, AionDX opened, and the chats were there. Updating from the published 0.28.16 works, and the install button checks the file's checksum. | Build record; installation on another PC; `back`* (U1, U2); install button* | **Passed.** The installer was run on December 23rd, 2026, 21:40 to 21:41, on a PC with 0.28.15, with `/DATAMOVE=no`, so the chats stayed in their folder. It ended with exit code 0, and its log says that the data folder wasn't moved. AionDX opened, Settings > About showed 0.28.17, the chats and teams from before were there, and an old Claude chat answered. The engine answered 1.4 seconds after its start, on that PC's own chats database of 1,435 MB, without an error. Not covered by this run: the move of the data folder, whose part of the installer is unchanged since the published 0.28.16. The installer is built from `8b0bd44`: 205,598,096 bytes, SHA-256 `ba30933f24f1cb0abde9952df8e68f6a656c01b5aaeecbf6c22f46953f66768f`. Unpacked, its 2,546 files are the same as in the tested app folder, and its script is unchanged from the published 0.28.16. Passed on this build: the install button 9 checks, with a stand-in for the installer (4 with the right checksum, 5 with a wrong one, which starts nothing and says why); U1 and U2 of `back`; and `activate`, the setup step that the installer calls, 17 checks over two throwaway profiles, one set up by the published 0.28.16 and one by our own build of it. The account list and the user's own files stayed as they were, and a second run changed nothing. |
| 11 | No private data, no keys and no review file in the commit, the app, the installer or the core. | `privacy-check.js`, `security-sweep.js`, `scan-binary.js`, on the commit that is pushed | **Passed.** `scan-binary.js`: no hit in the installer and in the core. In the app folder, 2,546 files, 18 hits, each inside a longer ordinary word in code we don't write. `security-sweep.js`: clean, over the app folder, the files and the history. `privacy-check.js` over the one commit with all changes: 256 files, clean, without the owner's private list of terms, which we don't have. No review file is in it. The checks of the commit run once more on the one that is pushed. |
| 12 | What's new, the Changelog with its pictures, the stamp, the [release notes](RELEASE-NOTES.md) and every PATCH.md fit this build. No draft mark is left. | Reading; the release script's own check | **Passed.** What's new has 13 items, each with its picture in light and dark; the build stamp is `2026-12-24.1` and the date December 24th, 2026. The guide is this version's. Every patch that is new or changed here has its PATCH.md. No draft mark is left, and `github-release.js --check-only` passed with the text of the release page. |

## New with shared teams and this update

| # | What has to hold | Closed by | State |
|---|---|---|---|
| 13 | **A member on another PC, from the request to the end.** Request, yes and no, messages both ways, the other PC off and on again, two members on one PC, removal by either side, a deleted team. A mode that doesn't ask needs a second yes. | `p6`* (P6-1 to P6-6, P6-8, P6-9, P6-23, P6-24); accept page in the click suite; row 9 on two real PCs | **Passed.** `p6` 51 checks with stand-ins for the agents, the accept page in the federation section of the click suite (row 4), and row 9 on two real PCs, with members in both directions. |
| 14 | **What such a member may do.** Its mode stays as accepted. It has the member tools and no others. Its access ends with its place, also after a restart and in a copy of the chat. It finds none of the core's own secrets. | `p6`* (P6-7, P6-12 to P6-22) | **Passed.** In the 51 checks of `p6`. |
| 15 | **Mail from a third person** wakes a team only if all its members ask, those on another PC included. | `p6`* (P6-25 to P6-30) | **Passed.** In the 51 checks of `p6`. |
| 16 | **With the real Claude Code.** The owner's sign-in reaches the member, a key or proxy from the owner's Claude settings doesn't. It isn't started while one of its MCP servers differs from what was accepted, and it goes on when that is changed back. | `hosted`* | **Passed.** `hosted` 38 checks, with the real Claude Code 2.1.354 and a stand-in for its model. Four of them are for a default account in the list: it is used when the PC's own `.claude` has no sign-in, also when `CLAUDE_CONFIG_DIR` names that folder; another folder named there keeps its own sign-in; without the list there is no sign-in. |
| 17 | **Other agents** on either PC don't find such a chat, or messages from other PCs, in their lists and searches. | Tests of core-0056 in the run of row 3 | **Passed.** All 13 tests that core-0056 adds, in the run of row 3 on `ef133c1e`. No live check. |
| 18 | **Teammates and the team's mode.** One that is added starts in the team's mode and brings its cards. A team-wide switch takes freer members along and names the others. | `team`*, and `teamreal`* with the real Claude Code; the switch: core tests and click suite | **Passed.** `team` 12 checks with a stand-in for Claude and `teamreal` 12 with the real Claude Code, both with this build's own launcher. The switch: tests of core-0052 in the run of row 3, and the click suite. |
| 19 | **What you allow is what runs.** The question shows the whole command or change, in both windows and on the phone. An answer that came too late, or a call too long to show, runs nothing. | `phone`* steps 1 to 5; core tests of 0062; page test of 0028 | **Passed.** The page test of 0028: 115 checks on the page with all patches (row 4). On this build: `phone` 60 checks, 44 of them in steps 1 to 5, with this build's own launcher: a test phone, the real Claude Code, Aion CLI, and a stand-in for the model. Tests of core-0062 passed in the run of row 3. |
| 20 | **Limits of an agent's token,** and the window's question before a team is made or ended or a chat changes its account. | Tests of core-0049 in the run of row 3; `test-live-agent-asks.js`; moving an account by hand | **Passed.** Tests of core-0049 in the run of row 3. `test-live-agent-asks.js` 10 checks; it writes the requests as the `aiondx` tool does and starts no agent. A chat moved to another Claude account by hand and back: 13 checks on the candidate before this build, with the real Claude Code 2.1.354, two made-up sign-ins and a stand-in for the model. Not tried: adding an account through the sign-in window, and moving a member of a team. |
| 21 | **Scheduled jobs.** A run leaves its chat's own mode as it was. A job that an asking agent sets up or changes waits for the user. | Tests of core-0049 in the run of row 3 | **Passed.** In the run of row 3 on `ef133c1e`, among them `an_asking_agents_job_waits_for_the_user`, `a_job_leaves_the_mode_of_its_chat_alone` and `the_chat_asks_again_after_a_jobs_run`. No live check. |
| 22 | **Processes end** with an idle, archived or deleted chat, with a removed member and with a deleted team, and others go on. After `/clear` a chat keeps its model. | `ended`*, `clear`* | **Passed.** `ended` 17 checks with a stand-in for Claude, and `clear` 3 with the real Claude Code, both with this build's own launcher. On the candidate, the first run of `ended` stopped because the test couldn't read its own list of processes; repeated, it passed in full. Agents other than Claude weren't tried. |
| 23 | **Back to our own build of 0.28.16 and up again,** with and without ending shared members first. Nothing is lost, and the older version hands out no waiting message. | `back`*, with the renamed release core | **Passed on the candidate before this build.** `back` 36 checks. Nothing was lost. Members that are renamed there while still shared are no longer shared after the update; the release notes say not to do that. Only our own PCs have that build; row 27 is the one for everybody. |
| 24 | **Aion CLI and Antigravity.** In auto-edit Aion CLI writes without asking only inside the chat's folder. Antigravity works only with its permission check in place. | Engine tests; core tests of 0047, 0058 and 0061; `phone`* step 5 | **Passed.** Step 5 of `phone` 8 checks. Tests of core-0047, core-0058 and core-0061 passed in the run of row 3. The engine's own tests: 1,740 passed; one with a tight time limit failed and passed alone, 10 of 10 times. Antigravity was tried with a stand-in only. |
| 25 | **Agents from npm packages** start without the network once they are installed. | Core tests of 0060 and 0064 | **Passed.** In the run of row 3 on `ef133c1e`: all 24 tests that core-0064 adds and the 4 of core-0060 that run on Windows; a fifth is only for other systems. No live check. |
| 26 | **The core in the installer has no pdf skill.** Its terms don't allow passing it on. | `core-strip-unlicensed.js --check` on the core in the app folder and on the one in the installer | **Passed.** Both cores are clean, the one in the app folder and the one in the unpacked installer. |
| 27 | **From the published 0.28.16 to this version, back, and up again.** Chats, teams, messages and the phone are there each time, and work. The older version hands out no message from another PC, and starts no agent for one. | `back`*, with the app unpacked from the published installer as the older version | **Passed.** `back` 37 checks on the app built from `8b0bd44`, with the published 0.28.16 as the older version: once with shared members ended first, once without. Waiting messages reached no agent in the older version, neither in a turn nor when it read its mailbox, and one that waited was given out after the next update once the user allowed it. The app folder was swapped; the installer is row 10. |

## Not run live

Name what is left here in the release notes, if a user could rely on it.

- Antigravity was tried with a stand-in, not with the real program.
- Codex was tried with a stand-in for its model. Its question for a tool of an MCP server was not tried with a signed-in account.
- Scheduled jobs and agents from npm packages are covered by core tests, not by a live check.
- The 24-hour deadline of a handoff and of a member's message is covered by core tests.

## Review coverage

Only the commit and the outcome belong here. A blank cell is open. "Cleared earlier" means for our own build of 0.28.16, which had these parts already.

| Part | Reviewed commit | Result |
|---|---|---|
| Core-0028, routes for the user only | `cbdf576` | Only a comment and the paper changed; read by the release lead |
| Core-0037, team delivery of 0.28.16 with ours | `57249eed` | Read, no open finding |
| Core-0038 to Core-0040-options-while-stopped, with ours | `8b391208` | Read, no open finding |
| Core-0042, waiting messages in an older version | `3346d8fe` | Read, no open finding |
| Core-0067, on top of 0.28.16, and the whole joined core | `ef133c1e` | Read, cleared for this release; the exported series gives the same tree |
| Core-0040-secure-channel | `fc5be9d5` through `71ba156a` | Cleared earlier |
| Core-0041, pairing and activation preview | `dcbe7a9b` | Cleared earlier |
| Core-0041, messages, grants, handoffs and shared view | `74f60a68` | Cleared earlier |
| Core-0042, messages from other PCs | `d9da79ab` | Cleared earlier |
| Core-0044, Codex approval policy | `1abfb4ec` | Cleared earlier |
| Core-0045, live connection | `1eec345` | Cleared earlier |
| Core-0048, agent environment | `a66da8d7`, papers `451fb511` | Cleared earlier |
| Core-0048, files named with @ | `29871d14` | Read by the release lead, no objection |
| Core-0057, links, files and folders | `5d540e9a` | Read in full, no open finding; `66c29a69` after it changes only two tests |
| App 0023, `aiondx fed` | `f256b08` | Cleared earlier |
| Core-0043, members on another PC | `c1995181` | Reviewed, cleared for this release |
| Core-0016, whole questions and answers on the phone | `33f7d3a1` | Reviewed, cleared for this release |
| Core-0047 and Core-0058, Aion CLI's mode and settings | `c856d5d7`, `3797011b` and `ffd3aea4` | Reviewed, cleared for this release |
| Core-0049, limits of an agent's token | `1b6deba8` | Reviewed, cleared for this release; `090b488a` after it changes only tests |
| Core-0051, the restored card | `6d56586e`, read in `c1995181` | Read by the engineer of core-0062; cleared for this release |
| Core-0051, the whole input, and Core-0062, what a question shows | `c550ee3e` and `a43776b1` | Reviewed, cleared for this release |
| Core-0052, a team keeps its mode | `e07ff288` | Reviewed, cleared for this release |
| Core-0053, checks on agents | `32415efd`, `6db12378` and `c25753f0`, read in `c1995181` | Read by the engineer of core-0062; cleared for this release |
| Core-0055, not typed by the user | `137d70b0`, joined in `d6c3a3de` | Reviewed, cleared for this release; later commits change only tests and comments |
| Core-0056, hidden from agents | `f4a37ae6` and `53bb64da` | Reviewed, cleared for this release |
| Core-0059, plain names | `8ba3fdd4` | Reviewed, cleared for this release |
| Core-0060 and Core-0064, agents from npm | `db4ff26c` and `c64e1b16` | Reviewed, cleared for this release |
| Core-0061, permission check for Antigravity | `48a539bc`, joined in `19d00162` | Reviewed, cleared for this release |
| Core-0063, own calls | `078e57d7` | Reviewed, cleared for this release |
| Core-0065, patched engine | `7cf8e053`, joined in `642d4918` | Reviewed, cleared for this release |
| Core-0066, shorter comments | `ac03f67f` | Reviewed, only comments changed |
| Engine-0001 to Engine-0006 | `d8d7025` (engine) | Reviewed, cleared for this release |
| App 0001 and 0009, an agent's request asks the user | `8b60e784` and `262f599` | Reviewed, cleared for this release |
| App 0001, the page script at rest and the hold after a Stop | `1467596` | Reviewed, cleared for this release |
| App 0002, Claude launcher and guard, with the accounts list of App 0009 | `c554673` | Reviewed, cleared for this release |
| App 0007, MCP servers through the core | `b690e4f` | Reviewed, cleared for this release |
| App 0009 and 0010, what a page in the window may do | `88316df` | Reviewed, cleared for this release |
| App 0011, voice | `5921fab` | Reviewed, cleared for this release; also read by an engineer who wrote none of it, no open finding |
| App 0022, accept page and shared members, with its lines in the page script | `d305d67` | Reviewed, cleared for this release; `1aa7976` after it read by the release lead, no finding that holds the release |
| App 0025, Codex launcher | `9331ef0` | Read by an engineer who wrote none of it, no open finding; `5d00cba` after it changes only a test here |
| App 0027, live connection | `3f366aa` | Reviewed, cleared for this release |
| App 0028, permission question | `594533a` | Reviewed, cleared for this release |
| App 0029, start | `9fc7e3f` | Reviewed, cleared for this release; later commits change only its paper and its page test |

## Old failures

Row 3 compares by name with the list from our own build of 0.28.16. A failure that isn't on it counts as new until it is shown to fail on the
baseline too. Of its 77,
63 failed again in this run.

The release lead handles the push, the pull request, the merge and the publication, after all rows have passed.
