# Patch 0021: Send works with files attached and nothing typed (R-164, December 4th, 2026)

`apply.js <extracted-asar-root>` edits the renderer bundle (the one file holding the `[sendbox]` logs). Run by
`tools\build-release.ps1` with the other bundle patches.

## Why

The message box kept Send, Enter and Save to Draft box off while the box was empty, whatever was attached. The 0.28.8 build worked
around it by writing "Attached: <names>" into the box, which put words in the user's message they had not typed. That is gone; this
patch makes the box itself count an attachment.

## How

AionUi's message box (`SendBox/index.tsx`) already receives `hasPendingAttachments` from the Claude (ACP) and Aion send boxes, true
while a file or an @ path is attached. Two lines read it:

| Upstream line | After the patch |
|---|---|
| `const hasDraftToSend = input.trim().length > 0 \|\| domSnippets.length > 0;` | `... \|\| hasPendingAttachments` |
| `if (!input.trim() && domSnippets.length === 0) return;` (sendMessageHandler) | `... && !hasPendingAttachments` |

`hasDraftToSend` drives the Send button, Enter and Save to Draft box. Send boxes that do not pass the prop (it defaults to false)
are unchanged. AionCore refused a blank message with files too; core-0027 changes that.

Each regex must match exactly once in one file, or nothing is written and the exit code is 1. The inserted code carries the
marker `/*aiondx-0021*/`; a re-run finds it and changes nothing.

## Tests

`tools\test-live-attach.js` on the staged app: a real drag onto a team lead's lane and onto a plain chat; the box stays empty, Send
is on, Enter sends, and the stored message has the file and no added words. The click suite's `attachonly` section checks the
page script writes nothing into the box.
