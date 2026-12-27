# Core-0069 · A PATH set for one start has no empty entries

## What it changes

On Windows, npm agents start with `NoDefaultCurrentDirectoryInExePath` set. If an agent's settings name a PATH of their own, its empty entries
are left out for that start, as in the core's own PATH. Everything else in it stays as it is, also a semicolon between quotation marks.
What is saved in the settings isn't changed.

## Verification

In `spawn.rs` (aionui-runtime): `only_the_empty_entries_of_a_path_go`, and `cmd_finds_a_program_wherever_the_path_has_an_empty_entry`, which asks the real `cmd`.

## Revert

Take the patch out of `core-order.txt` and rebuild. Nothing is stored in a new form.
