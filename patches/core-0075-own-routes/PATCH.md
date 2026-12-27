# Core-0075 · Which pages the core answers, and its own routes

## Which web pages the core answers

- A request passes when it names no page (no `Origin` header). AionDX's own window sends its requests that way; measured in the built app on
  two versions of its browser part, 262 and 263 requests.
- `file://` may read and not write. The window says it on a socket (the live connection) and on what it loads with CORS, such as the
  agents' logos. A GET or HEAD with it is answered, with the headers the page needs; any other method is refused, also the question before it.
- That is about requests. What is sent on a live connection can write, and for that the login counts.
- Without a login (local mode) a release doesn't answer `file://` at all.
- Every other page is refused, also one that says `null`, as a page in a sandboxed frame does.
- For each new version of the browser part, the measurement has to be repeated: the window depends on it. It includes the logos, the
  live connection, speech, and the last save of a draft while the window reloads or closes.

**Known limits**

- **Pages of installed extensions** can read from the core, but not write to it. The core serves these pages itself, so they come from an
  address of their own, and the core takes requests that write only from AionDX's own window and from programs.
- **The core's own `/qr-login` page** can be opened, but signing in on it isn't possible, for the same reason. The packaged app has no
  link to that page.

## Folders of a chat

- The list of a chat's folder takes a path inside that folder only. Anything else is refused before it is looked up.

## Tokens on the routes for agents' tools

- A call with a runtime token is refused by its headers alone. The team's MCP server takes frames of up to 64 KiB until the token of
  `initialize` is known to be good, and up to 10 MiB after that.

## Ending a hosted agent

- **End** works for every such agent the list shows, also when its stored record can't be read.

## Verification

- `aionui-app`: `a_file_may_read_only_and_the_dev_server_is_known_only_in_a_dev_build`
- `aionui-app, origin_e2e`: `who_names_no_page_is_answered`, `another_page_is_refused_on_every_route_and_without_cors_headers`, `local_mode_refuses_another_page_too`, `a_socket_is_opened_for_the_windows_own_page_only`, `a_file_may_read_and_not_write`, `the_dev_servers_page_is_answered_with_credentials`
- `aionui-app, runtime_team_tools_e2e`: `runtime_tools_check_the_token_before_the_body`
- `aionui-team, mcp_server_integration`: `mcp_checks_the_token_before_the_rest`
- `aionui-app, auxiliary_e2e`: `workspace_browse_opens_nothing_outside`
- `aionui-federation`: `every_listed_member_can_be_ended`, `a_member_with_a_damaged_record_follows_its_team`

## Revert

Take the patch out of `core-order.txt` and rebuild. Nothing is stored in a new
form.
