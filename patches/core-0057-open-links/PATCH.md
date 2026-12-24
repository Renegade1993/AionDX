# Core-0057 · Links, files and folders are opened more carefully

`0001-open-links.patch` changes how AionCore v0.2.2 opens something in the user's own programs. Applies after
[core-0045](../core-0045-live-connection/PATCH.md).

## What went wrong

On Windows the core opened links, files, sign-in pages, and folders in the terminal by starting a command line. A command line
reads some characters in its own way, so what it opened wasn't always exactly what it was given. A click on a link to a file went
by a list of programs, and that list wasn't complete. And the core looked at a path on another server before it decided whether
that path was allowed.

## What changes

**Links and sign-in pages**

- Windows itself is asked to open them. The `open` crate has the feature `shellexecute-on-windows`, and only its `that_detached`
  is used.
- The core checks that a link is `http`, `https` or `mailto`, and opens the address it checked, not the text it got. A quotation
  mark or a space left in it is encoded.
- An MCP server's sign-in page has to be a web address, `http` or `https`. Anything else is refused with an error that says so.
- Windows may ask the user something first, for example about a downloaded program. That wait has a thread of its own.

**Files** (`POST /api/shell/open-path`, `POST /api/shell/open-file`, and `POST /api/fs/open-system`, "open in
system" in the preview)

- What counts is the file that Windows finds under the name, also through a link in the file system. That file is judged, and that
  file is opened. A path that names a part of a file is refused.
- A click opens only types on a list: common ones of text, source code, documents, pictures, audio, video and archives. Any other file is shown in
  its folder, programs, scripts and files without an extension included. The list is in `opens_on_a_click`. If in doubt, leave a
  type out of it.
- `run`, for which the window asks the user first, works as before.

**Folders** (`POST /api/shell/open-folder-with`)

- The terminal starts in the folder, so no command has the folder's name in it. A network folder needs a command for it. That
  works now; before, cmd couldn't read it.
- VS Code is started as a program with the folder as its argument, if `Code.exe` lies next to the folder of `code.cmd`.
- Where a command line is still needed, a path with one of the characters `& | < > ^ % !` is refused with an error that says so.

**Paths on other servers** (`aionui-file`)

- Where a path has to be in an allowed folder (`validate_path`, `validate_path_for_write`), a path on a network share is looked at
  only if one of those folders is on the same share. Any other is refused before the core asks its server. It was refused before,
  too, only later.

**Programs that are started by a script** (`aionui-runtime`)

- When the core starts a `.cmd` or `.bat` file, the programs named in it come from the PATH, not from the folder it's started in.

## Limits

- An agent that is started from a `.cmd`, as most agents installed with npm are, passes that last rule on to what it starts. In cmd,
  `gradlew` alone isn't found in the current folder there; `.\gradlew` is. The same goes for `gradlew.bat` with arguments when an
  agent asks AionDX to run it in a terminal, and for a script of an extension that calls another one in its folder.
- The terminal itself is still started through cmd, only without the folder's name.
- `doc`, `xls`, `ppt`, `rtf` and `wmv` are among the types that are shown in their folder.
- `open-file` doesn't say whether it opened a file or showed it in its folder. `open-path` does.

## Verification

The patch is exported from `66c29a69`. That is `5d540e9a`, the commit the release core was built from, and changes in two tests, which
a release build doesn't compile. On `5d540e9a`, on Windows:

- The whole workspace: 10,130 passed, 78 failed, 56 ignored. 77 failures are old ones. The other was the title test in
  `aionui-session`, whose list lacked the variable that scripts are started with now.
- `aionui-shell` and `aionui-mcp`: 582 passed, 1 failed, 2 ignored. The failure is an old one, `linux_show_item_percent_encodes_spaces_in_uri`.
- `aionui-runtime` and `aionui-file`: 331 passed, 13 failed. All 13 are old ones.
- `aionui-app`: `shell_e2e`, `mcp_e2e`, `mcp_crud_e2e`, `file_e2e` and `per_user_fs_isolation_e2e`, 103 passed, none failed; the
  router's unit tests, 43 passed, none failed.
- Clippy with all targets on `aionui-shell` and `aionui-mcp`: no finding.

On `66c29a69`, with the two tests corrected: `aionui-session`'s unit tests, 650 passed, none failed, the title test among them;
`aionui-shell`, 195 passed, 1 failed (the old one above). The two tests that run only when asked for passed too, the one for a page
on `66c29a69` and the one for a script on `5d540e9a`.

An address with a `%` that isn't part of a code, such as `50%off`, still doesn't open. It didn't without this patch either.

`tests/open_links.rs` in `aionui-shell` reads the sources: it fails when the feature is missing from the workspace, when a crate
has its own version of `open`, or when another function of it is used anywhere in `crates`. Two more tests in it open a script and
a page for real, so they run only when asked for (`--ignored`).

Each rule was cut on its own, and the tests named here failed:

| Without | Fails |
|---|---|
| The feature of the `open` crate | `the_open_crate_has_the_feature_for_windows` |
| `that_detached` for the sign-in page | `nothing_is_opened_through_a_command_line` |
| The parsed address | `open_external_opens_the_address_it_checked` |
| The encoded quotation mark | `open_external_opens_the_address_it_checked` |
| The encoded space | `open_external_opens_the_address_it_checked` |
| The check that a sign-in page is a web address | `only_a_web_address_is_opened_as_the_login_page` |
| The check for a quotation mark in it | `only_a_web_address_is_opened_as_the_login_page` |
| The list of types | `a_click_shows_any_other_type_in_its_folder`, `a_name_that_windows_cleans_up_is_judged_by_the_file_it_means`, `only_run_starts_a_program_and_reveal_and_folders_are_as_before` |
| The refusal of a part of a file | `a_name_that_windows_cleans_up_is_judged_by_the_file_it_means` |
| The real path | `a_name_that_windows_cleans_up_is_judged_by_the_file_it_means` |
| The folder as the place where the terminal starts | `a_terminal_starts_in_the_folder_and_no_command_line_has_its_name` |
| The full path of `cmd` | `a_terminal_starts_in_the_folder_and_no_command_line_has_its_name` |
| The refused characters | `a_terminal_in_a_network_folder_takes_only_a_plain_path`, `vscode_gets_the_folder_as_its_argument_or_only_a_plain_path` |
| `Code.exe` itself | `vscode_gets_the_folder_as_its_argument_or_only_a_plain_path` |
| The check of the share in `validate_path` | `a_share_without_an_allowed_folder_is_not_looked_at` |
| The check of the share in `validate_path_for_write` | `a_share_without_an_allowed_folder_is_not_looked_at` |
| The rule for `..` behind the long prefix | `a_path_says_where_it_leads`, `a_share_without_an_allowed_folder_is_not_looked_at` |
| The allowed folder on the same share | `a_share_with_an_allowed_folder_is_looked_at` |
| The PATH rule for scripts | `a_starter_script_takes_its_programs_from_the_path` |
| Its limit to scripts | `only_a_starter_script_is_told_to_skip_the_current_folder` |

## Revert

Remove this folder and rebuild the core from the clean tag.
