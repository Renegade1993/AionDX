# Core-0072 · Importing a skill package has limits

## What it changes

A zip with skills is unpacked up to these limits, and the bytes are counted as they come out:

- One file: 50 MB, as before for an import. A skill with a larger file is refused, and the others in the zip still come in.
- The whole zip: 1 GB unpacked, 10,000 files and folders, and 32 folders in each other. Beyond that the import stops with a reason.

Importing a folder looks for skills up to 32 folders down, and a skill whose own folders go deeper is refused. The limit of 200 MB per skill stays.

## Verification

In `skill_service.rs` (aionui-extension): `unpacking_a_zip_stops_at_its_limit`, `a_file_too_large_in_a_zip_refuses_only_its_skill`,
`a_zip_with_too_many_entries_or_levels_is_refused_before_it_is_unpacked` and `importing_a_folder_goes_down_to_the_limit_only`.

## Revert

Take the patch out of `core-order.txt` and rebuild. Nothing is stored in a new form.
