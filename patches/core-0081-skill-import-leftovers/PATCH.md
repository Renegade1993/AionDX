# Core-0081 · Folders of a skill import that was cut off are removed later

## What it does

An import unpacks into a folder of its own below `.import-tmp` in the skills folder, and removes it at the end. If AionDX ends in the middle of
an import, that folder stays. A later start of the core now removes it, beside the start, so nothing waits for it.

**A folder is removed only if all of this is true:**

- It lies directly in `.import-tmp`, and it has the kind of name AionDX gives to an import's folder.
- It's a real folder, not a link. Links inside it are removed, not followed.
- Its name and its date are both at least one day old.
- No import is running, in this AionDX or in another one that uses the same skills folder. Imports hold `.import.lock` in the skills folder while they run.
- No skill in the list, of any user and also switched off, is loaded from it.

If something can't be told, the folder stays. The log says how many folders were removed. `.import-tmp` itself goes when it's empty.

**What an import has unpacked isn't an installed skill.** The core's start fills the list of skills from the skills folder, and leaves out
`.import-tmp`.

## What stays the same

- Importing, updating and deleting skills work as before. Where files can't be locked, an import works without the lock.
- A folder an earlier version has already put into the list of skills stays, because somebody may be using that skill.
- The `.import-staging-…` folders aren't touched.

## Verification

The tests in `skill_import_leftovers.rs` (aionui-extension): one for each condition above, and
`a_leftover_never_becomes_an_installed_skill` for the list of skills.

Not tested: macOS and Linux, and AionDX as a whole.

## Revert

Take the patch out of `core-order.txt` and rebuild. Nothing is stored in a new form. The empty file `.import.lock` stays in the skills folder and does no harm.
