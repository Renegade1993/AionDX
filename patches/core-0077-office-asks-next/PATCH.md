# Core-0077 · Office previews ask before they install OfficeCLI

OfficeCLI is the separate program that shows Word, Excel and PowerPoint files in the preview.

## What it changes

**Opening a preview only looks.** It uses an OfficeCLI that is already there and can show files. If there is none, it answers
`OFFICECLI_NOT_FOUND`, and the page can ask. The regular check for a newer version is gone as well.

**Two routes for the page.**

- `GET /api/officecli` says how things stand: `ready`, `missing`, `too_old`, `no_answer` or `installing`, with the version and size of the
  file, how much of it is loaded, and whether this account may install it.
- `POST /api/officecli/install` starts the install and answers at once. Pressing twice starts one install.

**Who may install.** Only the account this AionDX profile belongs to; others get 403 `OFFICECLI_NOT_OWNER`. Where there are no accounts, it's
the built-in one. An agent's own access reaches neither route.

**What is installed.** One fixed version, 1.0.165, as a single program file from OfficeCLI's releases on GitHub. Its size and SHA-256 checksum
are part of AionDX and are checked before the file is run for the first time. It then has to show that it can display files, and only after
that does it take its place: `%LOCALAPPDATA%\OfficeCLI` on Windows, `~/.local/bin` on macOS and Linux. No install script is run.

**Which OfficeCLI is used.** Those on the `PATH` first, then AionDX's own; the first one that can show files. A program that doesn't answer
within 15 seconds is reported as `no_answer`. If it's the one in AionDX's own place, it isn't replaced.

**For agents.** OfficeCLI's folder is at the end of the `PATH` of everything the core starts, also before the program is there, so an agent
that already runs finds it right after the install. The Office skills tell an agent to ask the user instead of installing it.

## Limits

- An install can't be cancelled, and there is no limit for its whole duration, only for reaching the server and for each part of the file.
- The download doesn't use the proxy set in Windows.
- Systems without a file in the list (`release_for` in `install.rs`) get 409 `OFFICECLI_NOT_AVAILABLE`.
- If AionDX's own program never answers, the user has to remove the file by hand before it can be installed again.

## Verification

- aionui-office, `officecli/tests.rs`, with a server on 127.0.0.1 and stand-in programs. Among them:
  `nothing_is_asked_for_before_the_press`, `a_file_that_is_not_the_release_is_never_run_and_leaves_nothing`,
  `a_new_file_that_cannot_show_files_does_not_replace_the_old_one`, `two_presses_are_one_install`,
  `one_that_does_not_answer_in_time_is_not_replaced`, `its_own_folder_on_the_path_is_not_asked_twice` and
  `only_who_may_installs_and_only_what_there_is`.
- aionui-app: `only_the_profiles_owner_installs`, and the cases for these routes in `federation_owner_e2e.rs`, `agent_token_reach_e2e.rs` and
  `office_e2e.rs`.
- aionui-runtime: `officeclis_folder_is_there_before_it_is_installed`.
- aionui-session: `the_title_process_gets_only_the_listed_variables` lists every variable the process that writes a Codex chat's title
  may get. The list got one more name, `OFFICECLI_SKIP_UPDATE`, because the core now sets it for every program it starts. The test also
  checks that this switch and the two older ones there have the fixed value `1`.

## Revert

Take the patch out of `core-order.txt` and rebuild, together with the page's part that asks. Nothing is stored in a new form. An installed
OfficeCLI stays where it is and can be deleted by hand.
