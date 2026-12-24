# Core-0064 · Agents that come as npm packages start with Node.js directly

Two patches, applied in this order. They change the crates `aionui-runtime` and `aionui-ai-agent`.

- `0001-mimo-version.patch`: MiMo Code is pinned to a version npm still has.
- `0002-npm-agents.patch`: everything else below.

## What starts do now

- **An agent AionDX brings as an npm package** is started as `node <start file>`, both by full path, in the chat's folder. The start file is
  the one the package names in its `package.json`.
- **Installing is a step of its own.** npx still does it, in an empty folder below AionDX's npm cache (`aiondx-install`), and with the
  user's proxy variables. Proxy, certificate and `npm_config_*` variables set for the agent itself reach it too, except the cache folder. The
  package is the version AionDX has pinned.
- **Once that version is installed, a start needs no network and no npm.**
- **One install at a time**, also across two cores that share the folder. Two chats that start the same new agent at once share one install.
- **An install that was cut off is noticed and done again.** Before the rest of it is deleted, the core checks that it's a folder of its own
  directly below its install folder and that no link leads out of it. The log says what was deleted and why.
- An install that takes longer than 300 seconds is ended with everything it started, and the chat says so. One whose chat is closed
  meanwhile goes on to its end.
- **An installed agent whose command is a start script made by npm or pnpm** (`gemini.cmd`) is started the same way: Node.js and the file the
  script names. A script that isn't one of those is refused, and the message says what to do.
- **A program the agent starts by its bare name comes from the `PATH`, not from the project's folder.** On Windows both kinds of agents above
  get `NoDefaultCurrentDirectoryInExePath=1`, and what they start gets it too.
- **The check whether an agent of these works starts it as a chat does,** with the same install step. If the package isn't installed yet, the
  check waits 35 seconds for it and then says that it's still being installed. The install goes on.
- **A damaged package is replaced in the install step, too.** When an agent ends at its start because files of its package are missing, or
  the start file itself is gone, the package is deleted and installed again once. Two chats that notice it at the same time share one install.
  While a running agent has a file of the package open, nothing of it is deleted, and the chat says that it couldn't be replaced. A running Node.js
  agent doesn't keep its script files open, so its package can be replaced while it runs, by the same version.
- **MiMo Code is pinned to 0.1.15.** npm no longer has 0.1.9, the version before, so the agent couldn't be installed. 0.1.15 is the newest one
  that comes from npm as a whole.
- **A version that npm no longer has** is named in the chat: "This version of (agent) isn't available any more. A newer AionDX brings a
  newer one."
- **Programs are looked up only in the absolute entries of the `PATH`.** If it has none, nothing is found.

A command the user typed for an agent of their own is started as it is.

## Limits

- A registry or proxy that is only in the `.npmrc` of the user's home folder isn't used, as before. The variables `HTTPS_PROXY`,
  `HTTP_PROXY` and `NO_PROXY` are.
- A project's own script called by its bare name in `cmd` isn't found there (`gradlew`). With `.\` in front it is (`.\gradlew`).
- An agent of the user's own whose command is npx still runs npx, in a chat and in its test. It doesn't wait for the install step, also not
  when it's the same package in the same version.

## Before raising a pin

Read the new version's package: it must bring its program through npm. Some packages are only a loader that fetches the program from
elsewhere at the install or the first start. The list of pins holds only names and versions, so no test here can tell.

## Verification

On Windows, with 4 test threads. "Known" are tests that fail in the same way without this patch.

| Tests | Passed | Failed |
|---|---|---|
| `aionui-runtime`, unit tests | 114 | 8 known |
| `aionui-ai-agent`, unit tests | 1034 | 1 known |

41 rules were broken on purpose, one at a time. At least one test failed for every one of them.

Real packages, installed from npm into an empty folder and with an empty home folder:

| Package | First start | Second start |
|---|---|---|
| grok 1.0.24, which has an install script | 53 s | 1 ms |
| Kilo 7.5.16 | 14 s | 1 ms |
| MiMo Code 0.1.15 | 9 s | 1 ms |

The time is the core's own step, before Node.js starts. Each then gave its version, and Kilo and MiMo Code answered ACP's `initialize`.
MiMo Code 0.1.9, which npm no longer has, gave the message above. No chat was held with these agents.
