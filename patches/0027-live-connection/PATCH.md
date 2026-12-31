# 0027 · Refresh open chats after reconnect

The window used to refresh team metadata after a lost connection while leaving each chat's
messages as they were. A reply or a message the user had just sent could disappear from view.
This is the window half of [core-0045](../core-0045-live-connection/PATCH.md).

## What changes

`apply.js` patches the stock 2.2.2 renderer after patch 0013. It checks the WebSocket and message
list code before writing either bundle. The desktop opens its WebSocket in the renderer.

- Use one retry timer per window. The first delay is about one second. Each failure doubles it
  with a little random variation, up to 30 seconds. Reset after 30 seconds connected or an
  explicit login. Closing the window cancels retries.
- The desktop retries a policy close (1008) like any other close. The web UI tries to refresh
  the session first. If refresh fails, the normal sign-in check runs. A positive status uses
  the same timer and keeps the delay. A signed-out browser waits for login.
- On `realtime.reconnected`, reload each mounted chat in turn. Each read requests the latest
  200 saved rows in compact form, and up to four pages of 200 before them until they join the rows
  the window has. Keep earlier loaded pages and ignore stale responses after
  switching or closing a lane. Move on after 15 seconds and retry each failed read once after
  the other chats.
- Read a chat once more when its next turn ends. The core saves a running answer every 20 pieces,
  so the read at the reconnect can miss the newest ones. If that read fails, the next turn's end
  tries again.
- A finished text comes from the saved copy, because the live one can have a gap or be older than
  the core's rewrite of it. A text that is still running keeps the longer copy, joined again if a
  message arrived in the middle of it. Pieces that waited
  in a busy or hidden window until after the read are dropped, since the saved text contains them.
- Match a live tool step with its saved row by the call ids, and a tip by its words. Their ids
  differ, and without this they appear twice. Steps that the saved copy does not have yet stay. Cards that are never saved keep their place.
- Continue with older pages from the oldest row that is loaded, not from where the first page ended.
  Drop an older page that was asked for before the reload, or stock moves the list by the
  reload's height a second time.
- An update that comes after a chat's turn has ended (a step in the background) writes at most one line per chat and minute into the
  log. It was one line per update: 10 MB in two hours, which pushed out what the log is needed for.
- Keep the editor mounted, and keep the reader where they were. The first visible line stays at
  its height, also when rows are added or grow above it, until the reader scrolls, clicks or
  presses a key in the list. A list that was at its end stays there.

- [0027-fast-streams](../0027-fast-streams/PATCH.md) goes before this patch when both are in a build. Its reload after a reconnect,
  which empties the list first, is left out in favour of the one here. Live updates that wait for their batch are handed over before
  the chats are read, and again before a read is put in place.
- Live pieces also wait in a queue of each list, which a timer empties. A reload empties that queue too before it puts the saved rows in.
  A running text that has been saved already would otherwise get its last pieces a second time, and show them until the turn ends.
- With that patch, a question for the user (a permission or a question of the agent's own) doesn't wait for a batch. It is handed over as soon as
  it arrives, after what waits for its chat, also for a chat out of view and in a hidden window. The message list draws it with its next update.

## Limits

- A piece that is still on its way from the core when the read comes back can show twice until the turn ends.
- Messages that were never saved cannot be restored by the window.
- If more than 1,000 rows were saved during one disconnect, the rows between the loaded ones and the
  newest 1,000 are missing until the chat is opened again.
- A tip can appear twice after a reload if the window and the saved page share no other row.
- The React keys of rows that patch 0013 trims stay in memory until the chat's next reload or switch.
- Each render does a little more work per row to keep the rows' React keys. At 1,000 rows it takes
  0.5 to 0.7 ms instead of 0.2 ms, at 200 rows 0.1 ms instead of 0.04 ms (medians, headless Edge).
- After a disconnect, a chat without a running turn is also read once more when its next turn ends.
- A chat opened, or reloaded with Ctrl+R, in the middle of a turn can miss up to 19 pieces of the
  running answer. Stock AionUi does this too, and this patch does not change it.

## How to check

`<stock-extraction>` is an unpacked stock 2.2.2 `app.asar`. Run both tests also on one with 0013 and
0027-fast-streams applied.

- `node patches/0027-live-connection/test-reconnect.js <stock-extraction>` checks module syntax, uses a
  loopback server that closes three connections with 1008, and tests the web sign-in listener, the
  delay cap and reset, window shutdown, serial reloads, timeouts, row matching, pieces that wait during a
  read, and lane cleanup.
- `node patches/0027-live-connection/test-page.js <stock-extraction>` runs 21 cases in the real patched
  page, in headless Edge with a stand-in for the core: gaps in a running answer, the reader's
  place, late pictures, rewritten answers, older pages, long absences, tool steps, tips and failed
  reads. The stand-in holds the new connection back until the test has written what was missed, and the
  late pictures until the test lets them go, so a slow PC doesn't change the order. It takes about a
  minute. 0013 trims the same list. `--patch <folder>` tests another copy of this patch. Commit 99ec700 fails 16
  of the first 18; the end of the list and the released line already worked.

The patch also applies after 0013 and a second application makes no changes. Verify six active
chats and an unsent draft in a disposable desktop build.

`node patches/0027-live-connection/test-questions.js <stock-extraction>` applies both patches to the stock window and sends its connection
text and questions: for a chat in view, one out of view while ten others write, and in a hidden window whose timers don't run. Without a
browser, in about a second. With `--waiting` the questions wait like text, and its checks have to fail.

`node patches/0027-live-connection/test-questions-page.js <folder with the patched app's out/>` measures it in the real page, in headless Edge: a team of twelve
with all others writing, how long until the notice and the card, for chats in view and out of view.

## Revert

Remove `0027-live-connection` from the patch list in `tools/build-release.ps1` and rebuild the desktop
from stock files. The core's overload protection can remain in place.

## December 31st, 2026: a connection that died without a close

The engine dropped the window's connection, and no close ever arrived ([core-0090](../core-0090-live-window/PATCH.md) has the cause). The window took itself for connected and showed nothing new until a reload.

- Every 15 seconds the window looks at when it last heard something. After 30 quiet seconds it sends `ping`. If nothing comes within 20 seconds, it leaves the old socket and opens a
  new one, without waiting for the old one to close. A new connection that doesn't come up within 30 seconds is replaced the same way.
- After that it goes on as after any lost connection: the open chats are read again.
- `window.__aiondxLive` and the event `aiondx-live` say how the connection stands. Patch 0001 shows a line at the top when it's down for more than 4 seconds.
- Test: `test-reconnect.js` has the case of a socket that never closes.
