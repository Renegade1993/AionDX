# AionDX

AionDX is a free Windows app for working with AI coding agents. It is a fork of [AionUi](https://github.com/iOfficeAI/AionUi): a copy
of AionUi with its own changes added on top, released as a separate program.

## What that means, if you are new to this

An AI coding agent is a program that does computer work you describe in plain language. You tell it "rename these files and update the
links to them" or "find why this page loads slowly", and it reads files, edits them and runs commands on your PC until the job is done.
Anthropic's Claude Code and OpenAI's Codex (the agent behind ChatGPT's coding features) are two of them. On their own, most of them run
in a text-only terminal window.

AionUi, made by iOfficeAI and free under the Apache 2.0 licence, gives those agents a proper desktop app: a chat window for each
conversation, a list of your chats, pictures and files you can drop in, and teams in which several agents work side by side, each in its
own column, with one of them leading.

AionDX starts from AionUi's code and changes it. Each change is kept as a small separate patch, so that when AionUi releases a new
version the patches can be checked and carried over to it. AionDX installs as its own program with its own name, and it is not made by,
affiliated with or endorsed by iOfficeAI.

AionDX does not include any AI. The agents come from their makers, and you use your own accounts with them (a Claude subscription, a
ChatGPT plan, and so on). AionDX costs nothing, has no account of its own and sends no usage data anywhere.

## What AionDX adds to AionUi

### Keeping agents working while you are away

- The Loop, a round button in every message box. When a chat goes quiet, it sends the agent a short "keep going" message, so a long job
  carries on without you. It times those messages to the agent's prompt cache (the AI provider keeps a recent conversation ready for a
  while, and a message sent while it is ready costs much less), stops when you say stop, and can be switched on or off by the agents too.
- Send later sends a message, with its files and pictures, at the time you pick.
- Respond now puts your message in front of everything an agent has queued and gives it to the agent during its current turn.
- Stop stops: an agent you stop stays stopped until you start it again.
- Scheduled tasks run when you press Run now, also when their chat has moved to another folder.

### Seeing what you spend

- Usage bars on each agent's button: how much of your Claude or ChatGPT plan's 5-hour and weekly limits you have used, read from the
  provider's own replies. Agents can read them too, to plan their work.
- A ring that shows how full the agent's memory of the conversation is, and alerts that go off once when a limit is near.

### Teams

- Each column in a team (a lane) can have its own agent, model, effort and colour. Swap the agent in a lane and the one that takes over
  is given the lane's history, so it knows what was going on.
- A single chat can become a team, and a team can go back to a single chat.
- The [LAN beta](docs/federation/RELEASE-NOTES.md) lets you pair PCs on the same home network and choose which teams
  can exchange messages, hand off tasks or share members. Pair a third PC with each of the first two.
- More than one Claude account or ChatGPT account, each chat on the one you choose.

### Your work stays where you put it

- What you type in a message box, with its pictures and files, is kept for each chat, also across a restart.
- Chats can be kept on a drive and opened on another PC; when both PCs changed a chat, both sides' messages are kept.
- DX Docs: documents in a pane beside the chat that agents write and you read, comment on and edit, with tabs, tables, charts and an
  export to Word.
- Skills (saved instructions an agent follows for a kind of job) shared by every agent, whichever company made it.

### Everyday comfort

- A right-click menu with spelling suggestions, copy and paste, links and pictures.
- Ctrl+Z and Ctrl+Y in the message box work as in other programs.
- Big files and whole folders go into a chat as links, so the agent opens only what it needs.
- Optional voice: speak a message, or have a reply read aloud (ElevenLabs with your own key, or the voice Windows already has).
- A first screen that brings over your setup from the other AI apps on the PC.

### Privacy

- No sign-in with anyone. AionUi's crash reports and usage analytics are switched off.
- AionDX contacts the AI providers you use, GitHub for updates and ElevenLabs if you choose that voice service.
- Connections to other PCs are off by default. Each owner turns them on in Settings > Federation and chooses what to share.

## What you need

- Windows 10 (version 1809 or later) or Windows 11, 64-bit.
- An account with at least one AI agent's company. On a PC without Claude Code, AionDX's Settings has an Install Claude Code button
  that runs Anthropic's own installer.

The installer is not code-signed, so Windows SmartScreen asks you to confirm it: choose "More info", then "Run anyway".

## Install

1. Download `AionDX-<version>-setup.exe` from the [releases](../../releases) page. To check the download, compare its SHA-256 with
   `SHA256SUMS.txt` on the same page (in PowerShell: `Get-FileHash .\AionDX-<version>-setup.exe`).
2. Run it. It installs for your Windows user only, in `%LOCALAPPDATA%\Programs\AionDX`, and needs no administrator rights.
3. If AionUi is already on the PC, Setup asks whether to move to AionDX or keep both. Moving takes your chats and settings along and then
   removes AionUi with its own uninstaller, after a backup.

Your chats and settings are in `%APPDATA%\AionDX`.

AionDX looks for a newer release 30 seconds after it starts and every 6 hours after that. When one is out, a card says so; Install now
downloads it, checks it against the release's published SHA-256, installs it and reopens AionDX. About > Check for updates does the same
when you ask.

To uninstall, use Windows Settings > Apps. Your chats and settings stay in `%APPDATA%\AionDX` until you delete that folder.

## How it is built

AionDX is built from AionUi 2.2.2 and AionCore 0.2.2 (AionUi's backend), with AionDX's patches applied:

```text
patches\NNNN-<name>\    a change to AionUi's app; each folder has a PATCH.md saying what it changes, why, how to check it and how to undo it
patches\core-NNNN-*\    a change to AionCore (Rust)
installer\aiondx.iss    the installer (Inno Setup 6)
tools\                  the build, the tests and the privacy checks
```

Building needs Windows with Node.js, the .NET Framework compiler that Windows includes, and Inno Setup 6:

```powershell
node tools\fetch-aionui-base.js                                              # AionUi 2.2.2's original files, checked against their hashes
powershell -ExecutionPolicy Bypass -File tools\build-aioncore.ps1 -Patched   # AionCore with AionDX's patches
powershell -ExecutionPolicy Bypass -File tools\build-release.ps1 -Version <version> -AionDxCore
```

Each patch looks for the exact code it changes and writes nothing if that code is not there, so a new AionUi version cannot be patched
by accident. `UPSTREAM-MATRIX.md` lists what AionDX takes from each new AionUi release and what it leaves out; `CORE-CONTRACT.md` lists
what AionDX needs from the backend; `AGENTS.md` is for AI agents working on this repository.

The main checks before a release are `node tools\dx-harness\click-test.js` (the app's added controls, pressed with real mouse clicks)
and `tools\run-release-tests.cmd` (the built app, started in a throwaway profile).

## Contributors

- PotatoNateO: voice (speak a message, have a reply read aloud), the phone link in Settings > Mobile, signing in to tool servers
  that ask for a login, the ChatGPT plan usage meter, and the guard that keeps agents away from controls meant for people (an agent
  cannot answer its own permission questions or switch its chat to bypass mode).

## Licence and credits

AionUi and AionCore are made by iOfficeAI and released under the Apache License 2.0. AionDX is a modified copy of them; their licences
and a list of what AionDX changed come with the installer (`LICENSE.AionUi.txt`, `LICENSE.AionCore.txt`, `NOTICE.AionDX.txt`).
AionDX's own files in this repository are also released under the Apache License 2.0 (see `LICENSE`).
