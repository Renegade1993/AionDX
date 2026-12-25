# 0016-data-move: the installer moves an existing AionUi data folder to AionDX's, with every chat intact

Files: `aiondx-data-move.js` (shipped in `resources\aiondx\bin`, with `aiondx-data-move.cmd`), `test-data-move.js`. Run by `installer\aiondx.iss` (`MoveDataFolder`) after the files are copied. Written November 1st, 2026 (R-082).

## Why it is not a rename

Every conversation stores its working folder as an absolute path under `%APPDATA%\AionUi`, in the chats database (conversations, teams, folders, messages, mailbox, skills, assistants), and Claude Code keeps each chat's history in a folder named after that path. A link at the old name would keep both working, but junctions were measured not to work on this PC (a read through one fails with UNKNOWN), so the path is rewritten everywhere it is stored.

## What it does (nothing is changed unless every check passes)

0. Checks: the old folder is a real folder with a chats database that passes SQLite's own check; AionDX's folder has no chats; no program has the database open; disk space for a backup.
1. Backup of the database (`%LOCALAPPDATA%\AionDX\data-move\<stamp>\`), and the numbers a move must not change: rows in every table, and for every conversation whether its working folder exists.
2. The old folder is renamed to `AionDX` (one rename on the same volume). An empty start-up folder Chromium made there is cleared first.
3. Every text column has the old path rewritten in its three spellings (plain, JSON-escaped, forward-slash and `file:///`), each matched only with the separator that follows it, so a neighbour such as `AionUi.imported-...` is never touched; one transaction; anything left in another letter case is rewritten row by row.
4. Each Claude Code history folder named for an old path (in `~\.claude`, `~\.claude-*`, and any `CLAUDE_CONFIG_DIR` an agent uses; not `*imported*` copies) is renamed.
4b. Every other agent's history that names an old working folder follows it (`relocateAgents`). Searched: the home-folder data folders of agents named in the chats database's `agent_metadata` (command, name, backend) plus `%APPDATA%` and `%LOCALAPPDATA%` folders of the same names, and each Claude config folder (except its `projects` folder, handled in step 4). Text files (`.json`, `.jsonl`, `.md`, `.txt`, `.toml`, `.yaml` and similar, up to 100 MB) have the path rewritten in its three spellings; JSON must still parse afterwards; each file keeps its modified time and a copy in `%LOCALAPPDATA%\AionDX\data-move\<stamp>\agents\`. SQLite files that hold the path get the same rewrite as the chats database, after an integrity check, a `VACUUM INTO` backup, and a row-count check. Folders named by a working folder's path (Claude-style mangled, or the SHA-256, MD5 or SHA-1 of it, as Gemini does under `tmp`) are renamed to the new path's name. Bounded to 60 s per data folder and 240 s in all; cache, log and extension folders are skipped. A failure here undoes this step alone and the move stands; `aiondx-data-move.cmd agents` repeats it, and a second run finds nothing to change.
5. Small settings files that hold the path are rewritten, each with a `.before` copy.
6. Verification: integrity check, same rows in every table, no old path left in any spelling or case, every working folder exists exactly as before, every history folder is where it should be.

Every step is journaled (`journal.json`). Any failure undoes the steps already done, in reverse (the database from its backup). Exit codes: 0 moved, 3 nothing to do, 5 refused (nothing changed), 7 failed and undone, 8 failed and could not be fully undone. `aiondx-data-move.cmd rollback` undoes a finished move from its journal; `plan` prints what would change.

When the installer's step does not run or refuses (an agent left running holds a chat folder, AionDX or AionUi is open), nothing is changed and AionDX keeps using the AionUi folder where it is (patch 0015).

## Checked

- `node patches\0016-data-move\test-data-move.js`, 33 checks on made-up folders: plan changes nothing; the move (rows, every spelling, prose and unrelated paths untouched, neighbour folder untouched, history folders, settings file, backup and journal); a second run; rollback of a finished move; a failure injected after each step (folder, database, history, files) restores identical rows, paths and folders; refusals (AionDX has chats, a corrupt database, no old folder); a Chromium start-up folder in the way.
- `node tools\test-realdata-move.js --app`: a consistent copy of a real 1.6 GB chats database (222 conversations, about 429,000 messages, 458,000 rows in 33 tables), with a working folder and a Claude history folder made for each real conversation: plan 28 s, move 102 s, every table the same rows, 217 working-folder paths rewritten, 176 history folders renamed, nothing of the old path left, the built app then starts on the moved folder and loses no row in its own migrations, rollback in 1 s.
- `node tools\test-installer-migrate.js` (installer in a sandbox, `/DATAROOT` `/DATAHOME` `/DATALOCAL` `/NODE` pointing at made-up folders): the move through the installer, the install still succeeding with everything as it was when the move fails midway, and no earlier folder.

Step 4b is covered by `test-data-move.js` (45 checks now): Gemini JSON and a hashed folder, Cursor's mangled folder, Codex sessions, Devin notes and database, OpenCode state, Claude's `.claude.json` and `history.jsonl` are rewritten or renamed; an editor's and a chat program's files that merely sit in the home folder are left alone; a failure injected after the step leaves every agent's files as they were while the move stands; `agents` redoes it and is idempotent; a locked file is skipped with a note.

Not covered: no real session of each agent was resumed after a move (the test machine's Gemini, Antigravity and Devin data were surveyed and matched the fixtures: path in 8 JSON files under `~\.gemini`, 8 notes and 1 database under `%APPDATA%\Devin`). An agent whose history is stored in a format other than text or SQLite, or in a place the chats database does not name, keeps the old path and starts that conversation's agent history fresh in the new working folder.

## November 12th, 2026: any folder, another drive, portable (R-102)

- `--from DIR --to DIR`: any data folder to any other. A target must be empty (or new) and not inside the source or around it.
- Another drive: the folder is copied, then the old one is renamed `<name>.moved-<time>` and kept; a failure removes the copy and puts the
  old name back.
- `--portable`: after verification, `aiondx-portable.json` in the new folder, `AionDX-drive.json` at its drive's root, and this PC's pointer.
- `aiondx-portable-move.js`: run by AionDX's "Move my chats to a drive" (patch 0009): waits for AionDX and its backend to close (2 minutes at
  most), runs the move, writes `%LOCALAPPDATA%\AionDX\data-move\portable-last.json`, opens AionDX again. Hard deadline 2 hours.
- Tests: `test-data-move.js` 51 (six on H:), `test-portable-move.js` 6 (end to end on H:).
- The mover takes `--pointer`, `--local`, `--home`, `--roaming` (it runs with the user's own environment when AionDX starts it through WMI),
  and `--skip-process-check` / `--no-reopen` for tests. The run's folder name is unique per run (two moves in one second met each other's
  backup file). `tools\test-live-drive.js`: the built app moves itself to a second drive through its own bridge and opens again from it (9).

## aiondx-place-move.js: one chat, team or group where the user chooses (R-130, November 15th, 2026)

Run by AionDX's main process (patch 0009, `aiondx-places-main.js`, IPC `aiondx:places`) with the bundled Node, hidden, while AionDX stays open. The page holds each chat's agent stopped first (AionCore `POST /api/conversations/{id}/runtime/hold`, core-0020) and releases it after. Shipped in `resources\aiondx\bin` (tools\build-release.ps1).

- `move`: each item into `<place>\<name> (<id8>)`: `workspace` (a team's members with folders of their own under `members\<n> <name>`), `agents` (Claude history copied for another PC), `aiondx-chat.db` (the item's rows) and `aiondx-chat.json` (kind, ids, where each folder sits, the folders it came from, a version stamp). Same drive: renamed; another drive: copied, counted, the original removed only once everything else worked. Only the item's own rows are rewritten (every spelling, the path at a separator or at the end of a value, so a neighbour whose name starts the same is left alone). Claude history folders renamed; other agents' files rewritten with a backup each. A drive other than the PC's own gets `AionDX-chats.json` at its root listing its packages.
- A folder other chats or teams also work in (R-130b, November 16th, 2026): when they all move in the same call, it moves once, to `<place>\<its own name>` beside their packages (a folder inside it goes with it), in a journal of its own written first; each package's manifest points at it as `..\<name>`; a failure in any item undoes every item of the call and the folder. When some of them are not moving, the move is refused, naming them ("Tick them too"); Settings asks first whether to move them together. `back`: the folder goes home with the last of its chats; while others still work in it, it stays and the chat keeps working there. A package is found from such a folder by its "(<id8>)" name a few levels up. Undo in Settings runs the item journals, then the folder's.
- A placed chat's DX Docs are in its own working folder, so they are in its package and travel with it, even when the chat is in a project (patch 0009, `dxdocs.js` `resolveRoot`, November 16th, 2026). The project's docs stay with the project and still show under All docs.
- A project (aiondx-projects.json) whose root is, or is inside, a folder that moves follows it, and so does a skill folder in `skillRoots`; the file is saved in the journal first. Projects are optional: nothing requires one.
- `back`: to the folder it came from (or AionDX's folder when that is taken); the package's own files kept with the journal for undo.
- `relink` (Find it): the package (or a bare working folder for a chat) is where the user points, or one level inside it.
- `export`: rows written to the package when they changed (`version`: last change and counts).
- `import`: another PC's package into this database: this PC's user, paths where the package is now (and the history's old paths too), history into this PC's Claude folders. Same id here and both sides changed since they last met (`lastSync`): the package comes in as a copy with new ids, named "(from the drive, <date>)"; only the drive changed: replaced.
- `undo`: from the journal, newest step first; a removed original is copied back before the copy is removed.
- `status`: every chat not in a team and every team, its folder, whether it is there, whether it is placed.

Exit codes 0 ok, 1 refused or failed and undone, 2 failed and not fully undone. Tests: `test-place-move.js` (109, with a second drive at H: when present), `patches\0009-identity\test-places-main.js` (37), the click section `places` (37), `tools\test-live-places.js` (the built app).

## December 3rd, 2026: a team package whose team is not here

`cmdImport` called `itemInfo` for a team package whose chats were on this PC but whose team row was not (the team turned back into chats
here) and raised "No team <id>"; the drive sync retried it every minute and logged a warning each time. Such a package is now skipped
(`imported.skipped`: its chats are here without the team), nothing is written. Test: test-place-move-second-pc.js (fails without the change).

## December 17th, 2026 (0.28.12): chats between PCs keep everything (R-176), and the project record follows a move

- `import` merges by primary key instead of making a copy: a new package comes in whole; a package newer than this PC's copy wins row by
  row (`forward`), keeping this PC's `project_id`, `folder_id` and `user_id`; when both sides changed (`merge`), each side's rows are kept,
  this PC's win on a clash, except that a half-written message here (`pending`, `work`) takes the package's finished one. A newer team's
  package takes over chats an older team here still lists (`takeover`, the older team archived when its lead goes); an older team's package
  with rows this PC lacks merges just those chats (`chats`). Missing working folders are made (`foldersMade`). No more "(from the drive"
  copies. `packageNews` counts the package's rows this PC does not have.
- `export` refuses to write over a package that has rows this PC lacks unless the PC last wrote it itself (`known`); the page brings the
  package in first. `retirePackage` marks a package taken over (`manifest.retired`), and the drive scan skips it.
- `relink` names both items when the ids differ, says when a picked folder is a "(from the drive" copy, and refuses a package that has none
  of this item's folders. `tidy` with no items clears gone teams' marks (`clearGoneTeams`). `rename` names a package folder after its chat.
- `rebindProjects`: AionCore binds every chat and team to a project whose workspace entry names a folder (`conversations` and `teams`:
  `project_id`, `folder_id`; AionCore's `folders` and `project_explorer`). A move rewrote the chat's paths and left that record on the old
  folder, so AionCore could not watch the folder ("fs subscribe: target mount failed ... neither a file nor a directory", 17 warnings for
  one chat this morning) and a file attached from the Files panel resolved against a folder that was gone. Now every rewrite of an item's
  paths (move, back, relink, rename, tidy) also points each of its chats and its team at AionCore's record of the new folder when there is
  one (matched without regard to case: older rows kept it), and otherwise clears the binding so AionCore binds it itself on its next read
  (`ConversationService::get`, `backfill_team_binding_best_effort`). A chat bound on purpose to another folder that is there is left alone.
  The start-up `tidy` repairs chats moved before this (`rebound`, with an undo journal written only when something changed); a dry run on
  a copy of the user's database found 38 (33 chats, 5 teams).
- A scheduled task tied to a moved chat (`cron_jobs.conversation_id`) has its stored paths rewritten with the chat's (R-179: "Holiday
  price check" named a folder its chat had left). Rewritten only, never written into the package: a task is this PC's.
- Tests: `test-place-projects.js` (20, new), `patches\0009-identity\test-places-merge.js` (44, new), `test-place-move.js` (109),
  `test-place-move-second-pc.js` (35), `patches\0009-identity\test-places-main.js` (40), the click section `placesmerge` (13).

## December 23rd, 2026 (0.28.16): no second copy of the history on this PC's own drive

Every write of a package copied Claude Code's history into its `agents` folder, for another PC to bring in. A package on the PC's own drive
is never brought in by another PC (the drive list and the scan leave that drive out), so there the copy was a second set of every record,
written again at each change: 9 GB for one team. `sharedPlace` now decides: the history is copied on any other drive, in a cloud folder
(OneDrive, Dropbox, Google Drive and the like), and in a package another PC has written (`otherPc` keeps that mark). Elsewhere it stays in
Claude's own folders, and the manifest says so (`agentHistory: "pc"`, otherwise `"package"`). Moving a chat or team to a drive copies the
history then. An `agents` folder already there is left alone; deleting it is safe once the manifest says `"pc"`.

Tests: `test-place-move.js` (121).

## December 24th, 2026: an agent's own history never goes back to an older state

**Copying between two PCs** (`syncTree`, packages on a drive or in a cloud folder). What the files hold decides, not only their dates:

- `.jsonl`: the message ids (the `uuid` at the top level of each finished line) of both files are compared. Only the new one adds messages: it is
  copied, whatever the dates. Only the one here has more: it stays. Both have messages of their own, or neither: the newer one goes on.
- Before a file is replaced that holds something the new one lacks, it is put aside in its own folder as `<name>.<16 hex digits>.aiondx-kept`, once
  per content. Put-aside files are not copied to other places. Those with message ids are never deleted; of others (notes) the newest three
  are kept. A file that only grew is replaced without that.
- A file written to during the copy is left for the next round.
- The import's result and its journal say how many were put aside (`historyKept`). No page shows that yet.

**Undo** (`undo` here, `rollback` in `aiondx-data-move.js`) keeps what the agents wrote since the move. A backup is used only while the file is still as the move left it (its SHA-256 is in the journal). Otherwise
the paths are rewritten back in the file as it is now, with its own time. `rollback` does the same with the agents' databases and the chats
database. A file that is gone stays gone. Journals written by earlier versions work too.

**Undo brings a move back whole, or changes nothing:**

1. The folders come first (`undoMoves`), all those of one call together, a shared folder and the chats' own. If one cannot come back, those already
   brought back go to where the chats look for them, and nothing else has changed. Undo names the folder and says what to do.
2. Then the chats' rows, then the agents' files, the drive's list and the package's own files.
3. A copy on another drive is deleted last, and only if it is as it was when it was copied back.

How far it came is kept in `undo.json` beside the last journal, so an Undo that was cut off (AionDX closed, PC off) can be pressed again and finishes;
one that has finished changes nothing when run again. On one drive the folder and the chat's row change one after the other: cut off exactly between
them, the chat names a folder that is not there until Undo is pressed again. From another drive the chat always names a whole folder.
Moves made with earlier versions can be undone too. `rollback` of a finished move to another drive keeps the folder there and says so in its log.
A folder brought back by an Undo that was cut off is taken away again only while the other one has every file of it; otherwise both are kept and Undo
names them. AionDX (patch 0009) forgets a move only once its Undo has finished, hands all journals of one call to the mover together, and gives it
twelve hours. The page finds the chats of the last move by their ids: by name, the agent of a chat renamed since kept running in the folder.

Not covered: files an agent made after the move, and messages written after it, keep the new path in their text after Undo.

- `test-history-goes-on.js`: 50 checks.
- `test-second-drive.js <new folder on another drive> [tools to test] [earlier tools]`: 70 checks with a real second drive. Without a second drive it says so and runs the checks on one drive. It keeps AionDX-chats.json
  out of the drive's root, where an AionDX running on the PC would read it.
