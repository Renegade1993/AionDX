# Core-0083 · The skill copy and the skill view stay in their own folders

## What it does

At the start of a chat, AionDX copies skills into `.agents/skills` in the working folder for agents that don't read Claude's folders, and makes a view of the chat's skills in its data folder.

- Folders below the working folder and below AionDX's data folder are followed there only if they aren't links.
- Files are replaced by new ones, not written to in place.
- If one file or one skill can't be copied, the others still are, and the log says which one. A first copy that was cut off is finished at the next start.

`aionui-common` has a small helper for this (`real_folders.rs`). `Cargo.lock` gets two lines, for `windows-sys` and (for tests) `tempfile`; both were in it already, and no version changes.

## What stays the same

- The working folder itself may be a link or lie behind one, as with a project on another drive.
- A skill that is itself a link is copied as before.
- Folders copied by the version before go on as they are, tried with 150 skills.

## What you may notice

Skills aren't copied into a linked `.agents` or `.agents/skills` folder any more; what's already there stays.

## Verification

- `real_folders.rs` (aionui-common): all tests in the file. That a folder is held open while files are written there is covered only by `a_folder_that_is_written_to_cannot_be_moved_emptied_or_turned_into_a_junction`.
- `skill_layers.rs` (aionui-conversation) and `skill_view.rs` (aionui-extension): the tests on linked folders, replaced files, working folders behind a link, 150 skills, and folders copied by the version before.

Not tested: a project on a network drive, and links to single files, which the test account may not create. A OneDrive folder was looked at, but nothing was copied into one.

## Revert

Take the patch out of `core-order.txt` and rebuild. Nothing is stored in a new form.
