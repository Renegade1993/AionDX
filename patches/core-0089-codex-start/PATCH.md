# Core-0089 · A new Codex chat works in its own folder without marking it as trusted

## What it does

Codex takes a folder named in the request for a new thread as the person's word that the project is trusted, and keeps that in their configuration. AionDX doesn't name the folder there any more. Codex's process is started in the chat's folder, as before, and works there.

- AionDX compares the folder Codex reports with the chat's. The same folder written in another way still counts as the same: upper and lower case, a link, a `subst` drive.
- If it's another folder, or Codex doesn't name one, AionDX ends Codex and sends nothing. The chat says why, and the next message opens a new session with a new process.
- In a network folder (`\\server\share`), npm's `codex.cmd` can't be used, because Windows' command shell moves to the Windows folder there. AionDX starts what the script starts directly.
- A folder problem in one chat doesn't mark Codex as offline for the others.
- The same check runs when a sleeping chat has to begin a new thread.

`aionui-session` now uses `aionui-runtime` directly, so `Cargo.lock` gets one line. No version changes.

## What stays the same

- Resuming and forking still name the folder. Otherwise Codex would go on in the folder the thread had before.
- Sandbox, approvals, MCP servers and instructions are sent as before.
- A chat without a folder starts as before.
- AionDX changes nothing in the person's Codex configuration. Projects that were marked as trusted earlier stay trusted.

## What you may notice

Projects that rely on their own Codex settings lose them in new AionDX chats until the person trusts the project in Codex itself.

In a network folder, a `.cmd` that starts Codex and isn't in npm's or pnpm's form doesn't work for new chats any more; a drive letter for the folder helps.

## Verification

- `codex_start_test.rs` (aionui-session): the request for a new thread, a resume and a fork; a right, another and a missing folder; a wake without a stored thread, with a real process in Codex's place; the ways to write a folder; how Codex is started in a network folder.
- `session_agent.rs` (aionui-ai-agent): the reason reaches the chat once, and nothing is sent again by itself.
- Tried with the real Codex 0.179.0, without a sign-in and without a model, also in a shared folder of the same PC.

Not tested: other versions of Codex, a project that is already trusted, a mapped network drive, macOS and Linux, and AionDX as a whole.

## Revert

Take the patch out of `core-order.txt` and rebuild. Nothing is stored in a new form.
