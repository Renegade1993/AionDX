# Core-0058 · A project's own Aion CLI settings can only make things stricter

`0001-aionrs-settings.patch` changes the `aionui-ai-agent` crate of AionCore v0.2.2 and `Cargo.lock`. It applies after
core-0047's `0001-aionrs-mode.patch`, whose test setup it uses. It works with and without core-0049.

## What went wrong

Aion CLI reads a settings file from the folder it works in and lets it overrule the user's own settings. That
file could allow commands beforehand, and it could name hooks and MCP servers, which are programs that then
start without a question. So a folder from somewhere else could decide what runs on this PC.

## What changes

- **From the project's file, only what it forbids counts:** the skills it denies are added to the user's own
  list, and it can take tools off the list of those that run without a question.
- **Everything else in it is left out:** approvals, hooks, MCP servers, the shell, the model provider and its
  address, the system prompt, limits and folders.
- **The user's own settings file** works as before, and so do the MCP servers set up in AionDX.
- **A mistake elsewhere in the project's file** no longer switches off what it forbids. Before, one part that
  couldn't be read dropped the whole file.
- The check of a model provider in the settings follows the same rule.

Aion CLI on its own, outside AionDX, isn't changed.

## Limits

- **Someone who used a project's file on purpose**, for a hook or an MCP server, has to move it to their own
  settings file or set the server up in AionDX. The core's log says when a project has a file of its own.
- **A file that isn't valid at all** forbids nothing, as before. The log says so.
- **Skills in the project's folder** aren't settings and are still found. The commands in them ask like any other command
  ([engine-0002](../engine-0002-skill-commands/PATCH.md)).

## Verification

1. **A hook and an MCP server that leave a mark when they start:** named in the project's file, neither starts, not even
   in Yolo. The test then starts both from where they are allowed, and both leave their marks.
2. **A file that appears while the chat runs:** the agent writes one that approves commands and names both programs. In
   the running chat, after a restart, and after a restart with a lost session, the agent still asks before a command, and
   neither program starts.
3. **A file that sets everything it can** changes nothing but the denied skills and the shorter list of tools. The same test
   shows that Aion CLI on its own would follow that file.
4. **Each part switched off in turn**, five in all: at least one test fails each time. With all parts on, the 63 tests of
   this agent pass.
5. **All 1,016 unit tests of `aionui-ai-agent`:** 1,012 passed and 4 failed. Three of them passed when run again on their
   own. The fourth is about the terminal's folder and failed again: on this PC, `pwd` writes the path in another way. None
   of the four touches this patch. Clippy reports
   nothing on the lines this patch changes.
6. Not tried in the running app.
