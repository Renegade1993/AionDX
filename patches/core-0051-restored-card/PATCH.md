# Core-0051 · A permission question that comes back shows what it's about

Two patches. `0001-restored-card.patch` changes the crates `aionui-common`, `aionui-api-types`, `aionui-session`,
`aionui-ai-agent`, `aionui-conversation` and `aionui-mobile`, and tests in `aionui-app`, `aionui-session-message` and `aionui-team`. It applies
after core-0058. `0002-whole-input.patch` does the same for Aion CLI in `aionui-ai-agent`, and Aion CLI's first card gets the input too. It
applies after core-0016's `0003-phone-shows-all.patch`. The window half is app patch 0028.

## What went wrong

A permission card shows the command or the tool's input when the question first comes up. After a reload, or in a second window, the
window reads the open questions from `GET /api/conversations/{id}/confirmations` instead. That list had only the tool's name, so the user
was asked to allow "Bash" without seeing what for.

## What changes

- Each open question in that list carries `raw_input`: what the agent sent with it, unchanged, as on the first card. This works for Claude,
  Codex, Antigravity, Aion CLI and agents that speak ACP. A question with answers to pick from keeps its own `questions` and has no `raw_input`.
- `description` is the tool's own sentence, as on the first card, unless there is a warning to show in its place.
- The phone's list of open questions shows the same after a restart of the app.

## Who gets it

- **Only whoever answers:** the window and the phone. An agent that reads the list with its own token gets it without `raw_input`.
- **Memory only.** It's kept with the open question and gone with the answer. It isn't written to the database.
- **Never in a log.** It has a type of its own (`ToolInput`) that doesn't print its content.

## Limits

- A question that was open when AionCore ended is gone, as before.

## Verification

- Library tests of `aionui-common`, `aionui-api-types`, `aionui-session`, `aionui-ai-agent`, `aionui-conversation` and `aionui-mobile`, all tests
  of `aionui-session-message` and `aionui-team`, and `agent_integration_e2e` (16 of 16). Seven tests fail that also fail without this patch,
  because they expect other paths than Windows has. Three tests of `agent_close` ran into their five seconds once on a busy PC, and passed
  three times on their own.
- Each of nine rules was broken on purpose, and a test failed each time: the input for Claude, Codex, Antigravity, a running session and ACP,
  the phone's card, no input for agents, input for the user, and nothing in a log.
- Clippy has no notes on the changed files.
