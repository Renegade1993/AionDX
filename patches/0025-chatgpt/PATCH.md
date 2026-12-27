# 0025 ChatGPT accounts and the Add an agent window

Built against AionUi 0.25.x as installed (the asar `do_patch.ps1` extracts) and AionCore with patches core-0001 to core-0030, December 14th,
2026, for AionDX 0.28.10. Requests: R-173 (the Add an agent window) and the ChatGPT features in the DX Doc
`plan-chatgpt-in-aiondx-everything-claude-has.md`.

## What it changes

- `aiondx-codex.cs`, built by `tools\build-release.ps1` as `bin\codex.exe` (a C# program, .NET Framework 4, `/r:System.Web.Extensions.dll`).
  AionDX's start puts its bin folder first on PATH (patch 0009), so AionCore's `codex app-server` reaches this launcher first. It reads the
  chat's id (`AIONUI_CONVERSATION_ID`, or `AIONDX_CONVERSATION_ID`) and `aiondx-codex-accounts.json` in AionDX's data folder (followed to a
  drive when `AionDX-location.json` points there), sets `CODEX_HOME` to that chat's ChatGPT account folder when it has one, and starts
  Codex's own `codex.exe` with the command line passed whole (CreateProcessW, stdio inherited, CREATE_NO_WINDOW). It joins a
  kill-on-close job before it starts Codex, so Codex ends with it at whatever moment that is. (Up to 0.28.16 Codex was started suspended and
  put into the job afterwards; one whose launcher was ended in between stayed behind, frozen. That way is kept only for a launcher
  that Windows doesn't let join.) It finds `codex.exe` on PATH (passing over any folder with `aiondx.exe`, its own included) or under npm's
  `@openai\codex-win32-x64\vendor\...\bin`; with only `codex.cmd` it falls back to `cmd.exe /d /c codex.cmd`, as before. One line per start
  in `aiondx-codex.log` (data folder, cut at 200 KB). `aiondx activate` copies it only where Codex is installed; the Install Codex button
  copies it right after its install.
- `patches\0009-identity\aiondx-codex-accounts.js` (the main process, provider "chatgpt" on the `aiondx:accounts` channel): sign-in
  (`codex login`, `--device-auth`, `--with-api-key` with the key on stdin) into `%USERPROFILE%\.codex-<name>`, poll, cancel, verify
  (`codex login status` plus the email and plan in `auth.json`, no key returned), save, status (every account with whether it signs in,
  which chat runs on which, whether Codex is installed), remove (its `auth.json` goes; its chats go back to the PC's own sign-in), bind (a
  chat on an account, its Codex session file copied to that folder), install (`npm install -g @openai/codex`, hidden).
- `patches\0009-identity\aiondx-accounts.js`: save with no personal or work choice keeps the name exactly as typed and marks the account
  `"domain": "any"`; op `brand` hands the page the logos in `<data folder>\brand` (`claude-logo.svg`, `claude-logo-dark.svg`, and the same
  for chatgpt; none ship).
- `patches\0002-claude-model-currency\claude-account-router.js`: an account's own `domain` decides which projects it may run and whether
  Claude Docs opens there ("any": every project); an account without one keeps the old rule, "work" in its label.
- `patches\0024-codex-usage\apply.js` and `codex-usage.js`: plan readings and the context ring per chat, from the folder of the account the
  chat runs on; the hover names the account.
- The renderer (patch 0001): "+ Add agent" (the new-chat row, every chat's agent button, Settings > Account) opens Add an agent: the name
  at the top, a row each for Claude and ChatGPT (the mark AionCore serves, the name, what it signs in to, Sign in with Browser, or the
  provider's own logo where its file is in the brand folder), then Configure permissions set to the most the provider gives, then the
  sign-in. ChatGPT pills on the new-chat page; a Codex chat's agent button lists its ChatGPT accounts and moves the chat between them
  (the bind runs once the agent is between turns, then the restart); Settings > Account lists the ChatGPT accounts; usage alerts and the
  Loop's wait at a limit read the account a Codex chat runs on (a window at 100% is at its limit until its reset).
- `patches\0007-loop-tool\aiondx-loop.cs` 1.18.0: `aiondx usage --codex --account NAME`; `aiondx accounts` answers list the ChatGPT
  accounts too, and `aiondx accounts move --to NAME` in a Codex chat moves it to another ChatGPT account the way its agent button does
  (the window answers; the same bind and restart). The help and the skill every chat loads name ChatGPT accounts and Add an agent.

## Why

A request of December 14th, 2026: ChatGPT accounts with everything Claude accounts have, and one Add an agent window for every
provider that signs in through the browser, with the name typed at the top and no work or personal choice.

## How to verify

- `node patches\0025-chatgpt\test-codex-launcher.js` (17 checks: arguments whole, CODEX_HOME per chat, a moved data folder, npm layout,
  the cmd.exe fallback, Codex ends with the launcher, also when it's ended at 240 moments of its start: `tools\starter-killed.js`).
- `node patches\0025-chatgpt\test-codex-accounts.js` (28 checks: each sign-in way, no key in any answer, bind and the session copy,
  install and the launcher copy).
- `node patches\0009-identity\test-accounts.js`, `node patches\0002-claude-model-currency\test-docs-strict.js` (the name as typed, "any").
- `node tools\dx-harness\run-sections.js accounts whatsnew codexusage`, then the full `click-test.js`.

## How to revert

Delete `%LOCALAPPDATA%\AionDX\bin\codex.exe` (AionCore then finds npm's `codex.cmd` again). Remove the `0025-chatgpt` lines from
`tools\build-release.ps1` and rebuild. The ChatGPT accounts' folders (`%USERPROFILE%\.codex-<name>`) and `aiondx-codex-accounts.json` stay
until removed by hand or with Remove in Settings > Account.

## December 24th, 2026: full PATH folders

Codex is looked for in PATH folders given in full; empty and relative entries are passed over. Where only `codex.cmd` is found, it runs with
`NoDefaultCurrentDirectoryInExePath=1` and a PATH of only those folders, so the Node.js it calls comes from one of them.
A command that Codex then runs through `cmd.exe` calls a script in the current folder as `.\name.bat`. Test: `node tools\test-planted-programs.js`.
