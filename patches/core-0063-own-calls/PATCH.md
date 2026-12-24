# Core-0063 · Calls to this PC never go through a proxy

`0001-own-calls.patch` changes the `aionui-app`, `aionui-office` and `aionui-runtime` crates of AionCore v0.2.2. It applies
after core-0049.

## What went wrong

Some people have a proxy set for everything, in `HTTP_PROXY`, `HTTPS_PROXY` or `ALL_PROXY`. The core's web client
makes no exception for this PC. So calls that never have to leave it went to the proxy, unless `NO_PROXY` named the
address: with an agent's access token, with the key of an MCP server that runs here, or with a text for a model that
runs here. If the proxy couldn't reach this PC, which is usual, the call failed.

## What changes

- **AionDX's helper commands** (`aioncore team`, `session`, `conversation`, `skills`, `config`, `diagnose`, the MCP
  server for members of another PC's team, and the check that asks before Antigravity uses a tool) call the core
  without any proxy, whatever `NO_PROXY` says. They all share one client now.
- **The Office preview** does the same.
- **The core's own calls:** if the core starts with a proxy variable, it adds this PC to its own `NO_PROXY`
  (`localhost`, `127.0.0.1`, `127.0.0.0/8`, `::1` and `0.0.0.0`). The user's own entries stay and come first. That covers
  saved MCP servers, Aion CLI and models on this PC. The programs the core starts inherit the list.
- **What is on the internet** still goes through the user's proxy, also when an address on this PC redirects there.
- **With `NO_PROXY=*`,** neither AionDX nor the agents it starts use the proxy, unless the login shell on macOS or Linux
  sets it again for the agents. Before, addresses such as `127.0.0.1`
  went to the proxy even then, because the web client applies `*` to names only.
- **Without a proxy variable** nothing changes.

## Limits

- **A proxy that is set for one agent,** or on macOS and Linux in the login shell, gets no exception for this PC from
  AionDX. The user can add one there with `NO_PROXY`.
- **Other ways to write this PC,** such as its own name, its address in the network, `[::]` or `[::ffff:127.0.0.1]`, still follow the user's proxy
  settings.
- **Someone who sends calls to this PC through a proxy on purpose,** to watch them, can't do that any more.
- **Windows' own proxy setting** isn't read by the core, before or after this patch. That has to stay so: with it,
  Windows' own exceptions would count only while `NO_PROXY` is empty. A test fails if a package switches it on.

## Verification

1. **Helper commands with every proxy variable set:** the real program runs against a stand-in core and a stand-in
   proxy. All calls reach the core with their token, and the proxy hears nothing.
2. **The real core with a proxy set:** saved MCP servers at `127.0.0.1` and `localhost` get their key directly. A server
   on the internet is asked for at the proxy, and so is the address of a redirect from this PC to the internet.
3. **Different ways to set it:** `HTTP_PROXY` alone with an empty `NO_PROXY`, `ALL_PROXY` alone, the names in small
   letters, and `NO_PROXY=*`, with which the proxy hears nothing at all.
4. **The Office preview** shows its document while the proxy hears nothing.
5. **Each part switched off in turn,** nine in all: at least one test fails each time.
6. **All tests of the three crates,** together with AionDX's other core patches: `aionui-app` 1,092 passed and 5 failed,
   `aionui-office` 143 passed, `aionui-runtime` 123 passed and 8 failed. The 13 fail on Windows without this patch too.
   Clippy reports nothing on the lines this patch changes.
7. Tested on Windows only. Not tried in the running app.
