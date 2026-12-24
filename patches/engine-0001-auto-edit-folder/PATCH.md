# Engine-0001 · Auto-edit stays in the chat's folder

`0001-auto-edit-folder.patch` changes the engine of Aion CLI, aionrs v0.2.11, which AionCore has built in. The build
(`tools\build-aioncore.ps1`) applies engine-0001 to engine-0006, in this order, to a clean copy of that version. Aion CLI on its own,
outside AionDX, isn't changed.

## What changes

- In auto-edit, the agent writes and changes files in the chat's own folder without a question. Anywhere else it asks, and the card
  shows the whole path. What counts is where a path really leads: if a link leads out of the folder, the card says so.
- It also asks in the folder before it changes something that other programs load by themselves, such as `.git`, `.vscode`, `.claude`,
  `AGENTS.md` or Aion CLI's own settings, and before it changes a file that is a link or that the disk has under a second name as well
  (a hard link). The same goes for a file that `AGENTS.md` or `CLAUDE.md` brings in with an `@`, and for one that a link in such a
  folder leads to.
- "Always allow" on such a card stands for that one file. An "always allow" for edits covers the chat's folder only, in every mode that
  asks.
- The notes Aion CLI keeps for a project (its memory) are outside the chat's folder, so they ask too. "Always allow" on one covers all
  notes of that project.
- If the chat's folder is the user's whole home folder or holds the programs' settings, every change asks.

## Files changed

- `Cargo.lock`
- `crates/aion-agent/Cargo.toml`
- `crates/aion-agent/src/engine.rs`
- `crates/aion-agent/src/engine_test.rs`
- `crates/aion-agent/src/included.rs` (new)
- `crates/aion-agent/src/included_test.rs` (new)
- `crates/aion-agent/src/lib.rs`
- `crates/aion-agent/src/orchestration.rs`
- `crates/aion-agent/src/project_folder.rs` (new)
- `crates/aion-agent/src/shown.rs` (new)
- `crates/aion-agent/src/write_limit.rs` (new)
- `crates/aion-agent/src/write_limit_test.rs` (new)
- `crates/aion-agent/tests/project_trust_test.rs` (new)
- `crates/aion-protocol/src/approval.rs`
- `crates/aion-tools/src/edit.rs`
- `crates/aion-tools/src/tool.rs`
- `crates/aion-tools/src/write.rs`
- `crates/aion-tools/src/write_test.rs`
- `docs/json-stream-protocol.md`

## Limits

- **The user's own settings file counts as before.** If its list of tools that run without a question names `Write`, that covers every
  file.
- **Commands** aren't bound to the folder. They ask in auto-edit, as before.
- **A path without its folder** (`notes.md`) asks, as the engine goes by its own folder for it, not by the chat's.
- **The list of files that programs load by themselves** can't be complete. Look through the changes before you build, test or run
  anything in the folder.
- **Other programs.** The check looks at the folder as it is when the question comes up. It doesn't protect against another program
  that changes the folder at the same time.
- **Auto-edit ends plan mode without a question**, as before.

## Verification

For engine-0001 to engine-0006 together:

- The engine's own tests with the new ones, in the seven parts the patches touch: 1,740 passed, 1 failed. The failure is one of the
  released engine's tests with a tight time limit (next point); alone it passed 10 of 10 times. Clippy reports nothing.
- In AionCore, with the patched engine: all 78 tests of Aion CLI and its approval card pass.
- Some tests of the released engine have tight time limits: a new PowerShell has 1.5 seconds to print a line, an ended program one second
  to be gone, a changed file 0.6 seconds to be noticed. On a PC under load they can fail; run alone, they pass. They are unchanged.
- Not checked: Linux and macOS, and "always allow" for MCP tools with a real server. A file that is itself a link couldn't be tried on the
  PC the tests ran on; links to folders were.

## Revert

Remove the folders engine-0001 to engine-0006 together with the core patch that points AionCore's `Cargo.toml` at the patched engine, and
rebuild the core. The build stops if only one of the two is gone.
