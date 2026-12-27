# Core-0070 · Discard and unstage take exactly the chosen files

## What it changes

**Discard and unstage take a file's name as it is.** Names such as `[id].tsx`, `#notes` or `!` are common, and git's library read some of them as
patterns, so files with similar names went back too.

**Discarding a rename.**

- A staged rename stays as it is, because only changes that aren't staged can be discarded. An edit made after it goes back to the staged text.
- A rename that isn't staged is undone as a whole: the old file comes back as it was staged, and the new one goes to the recycle bin.
- When only capital letters changed, both names are one file on Windows. It goes to the recycle bin first, and then the old one comes back.

**A folder that is a link now.** If a folder git tracks has become a link to another place, its files are not discarded, and the answer names the
folder. The link and what lies behind it stay as they are.

**Unstaging a file whose place a folder has taken** takes that folder out of the stage, as git's reset does.

**Line endings.** With `core.autocrlf` on, as Git for Windows sets it, a discarded file could still show as changed, because it came back with
other line endings and so with another size. Its content is compared now. What is staged stays as it is.

**The earlier routes for discard and reset** (`/api/fs/snapshot/discard` and `/api/fs/snapshot/reset`) are gone. AionDX's window didn't use them.

## Verification

The tests for discard, rename and unstage in `git_provider_test.rs` (aionui-project), and `the_old_discard_routes_are_unknown_addresses` in
`file_e2e.rs` (aionui-app). `a_discarded_file_is_unchanged_with_autocrlf_on` also asks the real `git status`.
The other tests there no longer depend on the PC's own git settings. `discarding_a_staged_rename_changes_nothing` replaces an earlier test that asked for the opposite.

## Revert

Take the patch out of `core-order.txt` and rebuild. Nothing is stored in a new form.
