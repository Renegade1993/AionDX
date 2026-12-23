# 0027-fast-streams: the window stays usable while many agents reply at once

Written December 22nd, 2026, for teams of 14 lanes. Built against AionUi 2.2.2 (the renderer bundle in the AionPro installer).

Files: `apply.js` (the edits), `test.js` (18 checks on the dispatcher and the anchors). Applied by `tools\build-release.ps1` with the other
bundle patches and by `tools\do_patch.ps1`. Measured with `tools\perf-team.js`.

## The fault

With 14 lanes streaming, the window's main thread was busy 99% of the time, a click waited about 100 ms in the middle case and about 600 ms
at the 95th percentile, and the frame rate was about 9 a second. AionCore dropped live updates the window could not take ("the core threw
away 15,974 live messages").

Three of the causes are in AionUi's bundle:

1. Each websocket message was handled alone: its payload re-serialized for a debug line, then each state update painted by itself.
2. The message box re-measured its height on every repaint, because AionUi passes a new `autoSize` object every render.
3. Each new reply block read ten CSS variables from computed style, forcing a style pass in the middle of the stream.

(Four of AionDX's own `:has()` style rules and two loops in its page script were the rest; they are fixed in patches 0001 and 0011.)

## What it does

1. `message.stream` events are collected and handed to the app together, in order, as a React transition, so one render covers every lane and a
   click can cut into it. The interval is 80 ms when batches are quick and longer after a slow one (it waits until the window is idle, at
   most 120 ms more). Any other event first hands over what is waiting, so nothing is reordered. More than 600 waiting are handed over at
   once. The message list's own flush is a transition too. Lanes scrolled out of sight (the page script keeps their conversation ids in
   `window.__aiondxOffscreen`) get theirs about once a second, at most two such lanes per handover; scrolling one into view hands
   everything over at once (`window.__aiondxFlushStream`).
2. The message box measures when its text, state or width changes (a `ResizeObserver` for the width).
3. The theme colours for reply blocks are read at most once a second, and again when `data-theme`, `class` or `style` on the page changes.

## Verify

`node patches\0027-fast-streams\test.js`. In the app: `node tools\perf-team.js --dump a.json` on a stage without the patch and with it
(`--chunk NAME=FILE` swaps a patched chunk into a running stage); the two dumps of what each lane shows must be the same.

## Revert

Leave `0027-fast-streams` out of the list in `tools\build-release.ps1` (and `tools\do_patch.ps1`) and build again; the bundle comes from the
stock app each time.

## Anchors

Each edit is a regex that must match exactly once, or nothing is written. Which chunk holds what (December 22nd): the socket handler in
`index-*.js`, the message list's flush in `MessageList-*.js`, the message box and React in `vendor-*.js`, the reply block view in another
`index-*.js`.

## A chat the sidebar list leaves out

AionUi reloads the whole chat list (every chat, `limit=10000`) when a live piece arrives from a chat it does not know, and keeps no note that
it just did. The list leaves archived chats out, so an archived chat that was working reloaded it once per streamed piece: one day's log had
about 40,000 list requests, in bursts of over 200 a minute, each about 200 ms of database work and a sidebar redraw. Now such a chat reloads
the list once, and again after 30 seconds at the earliest.

## After a reconnect

AionCore (core-0039) closes a connection that fell behind, and the page connects again. What was said in between was never sent to it, and
AionUi's message lists do not ask again. Now the page announces the reconnect, and each open chat empties its list and reads its newest
messages, the same as opening it.
