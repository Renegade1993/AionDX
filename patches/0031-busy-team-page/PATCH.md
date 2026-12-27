# 0031-busy-team-page: a team page with several chats at work asks less of the processor

Applied by `apply.js` after 0013-chat-anchors, 0027-live-connection and 0028-restored-card, whose text in the message list it edits; those three stay as they are. Every place must be found exactly once, or nothing is written. `--check` reports only. A second run changes nothing.

## What it does

Five changes. Each can be taken out alone, by removing its entry from `CHANGES` (`--only` applies a selection).

| Name | Change |
|---|---|
| `limits` | With more than two chats side by side, a chat that is at its end is cut at 120 messages, down to its newest 60 or as many as fill it three times over, whichever is more. One or two chats keep 200 down to 100, a chat out of view 100 down to 60. The older messages are read again when the user scrolls up. A chat that is still being scrolled to its newest message is looked at again every quarter of a second until it is at its end. An open question always stays, because it is in no older page: up to 400 messages with all that came after it, from there by itself. Once answered it counts like any other message. After a jump to a message of another time nothing is cut for two seconds. In a browser, whose clock may be behind the core's, the older messages are asked for from a little later, by the time in one of the core's answers (`/auth/status`, at most once a minute). Until that is known, or when an answer names no time, nothing is cut. |
| `older` | While older messages are being added above, the reader's row stays where it is, also when a message takes its full height a moment after it was drawn. The place is kept until nothing has moved for 0.7 s, counted from the first thing the older messages move, however late a busy page draws them; if they move nothing, for 6 s. It ends when the chat is cut. When a chat is being read again after a reconnect, 0027-live-connection keeps the place and this part steps back. Steps that are already shown are left out of an older page. The chat goes to its end for a message of the user's own only when that message is new, not when older ones have made the list longer; the core's saved copy of a message counts as the same one. |
| `searches` | The buttons and texts of question cards, and the open cards themselves, are noted as they come into the page, and looked for all over the page about once a second; open cards only while there is any card. |
| `cards` | An update that holds a question is drawn at normal priority, as soon as its turn comes; what waited before it is still handed over before it. As the list's update can then run twice over the same list, each run gets an index of its own. |
| `hide` | In a team whose chats don't all fit beside each other, the ones far outside the window aren't drawn. Always drawn: the chats in view and up to 600 px beside it, the leader's (hands-free reads it aloud), and one that holds the cursor or a selection, also one inside a single message. A chat that is scrolled to or gets the cursor is drawn first. Being drawn is the resting state: a chat is left out only while a look every half second keeps saying so. When that stops, every chat is drawn after three seconds, when it fails, at once. It uses `hidden="until-found"`, so the browser's own search in the page can still find the text and show it; a browser without it draws everything. Nothing in a chat that isn't drawn is a size container (`container-type`): the engine of Electron 45 can end the page's process over one (electron/electron#56405). The rule takes in everything in the chat, whatever it's called, and ends as soon as the chat is drawn again. |

## Belongs together with 0028-restored-card

`searches` replaces one line of 0028's guard for the answer buttons (`standStill`), which looks for them ten times a second:

`setInterval(() => { const all = document.querySelectorAll(BUTTONS); any = all.length > 0;`

- Whoever changes that line has to change the place in `apply.js` here as well. If they don't, this patch stops with an error and writes nothing. Git doesn't report a conflict, because the two lines are in different files.
- `all` must be a list with a `length` that can be gone through more than once, so it's `[...buttons()]`. `buttons()` alone gives a `Set`, which has no `length`: `any` would always be false, and the guard would stop looking at what lies under a resting pointer, without an error.
- After a change there, run the whole card test on a page with this patch (`--patched`).

## Measured

December 24th, 2026, headless Edge, chats side by side, each at work one with a line of text and a command every two seconds.

On a quiet PC, percent of one core, mean and range of three rounds in turns, 10 seconds each. Without the patch each chat began with 150 messages, with it 90: the middle of the range each moves in.

| Chats | Version | Main thread | Drawing process |
|---|---|---|---|
| 20, eight at work | without | 64 (61 to 69) | 71 (67 to 77) |
| | first four changes | 56 (54 to 58) | 67 (66 to 67) |
| 5, all at work | without | 25 (24 to 26) | 34 (32 to 36) |
| | first four changes | 20 (19 to 21) | 27 (25 to 29) |

With all 16 chats out of view not drawn, the 20 chats took 30 (28 to 31) and 37 (37 to 38). `hide` leaves out fewer, because of those that are always drawn.

All five changes against the same page without this patch, both on the final 0.28.21, measured the same way later that evening (15 of the 16 chats out of view were not drawn):

| Chats | Version | Main thread | Drawing process |
|---|---|---|---|
| 20, eight at work | without | 55 (53 to 56) | 63 (60 to 68) |
| | with | 27 (27 to 28) | 37 (37 to 39) |

In that run a question's card in a chat in view, twelve chats writing, slowed down 3 times, was there after 0.44 s with the patch (0.34 to 0.74, twelve questions) and after 0.63 s without (0.54 to 0.81, six questions). The notice about a question in a chat out of view came within 10 ms with both.

While other work ran on the PC:

- Before: the page's processor use rises with the messages in it and falls back where the chats are cut. At about 1,000 rows (200 messages a chat) the main thread was 62 to 69 % busy, right after the cut 44 to 49 %.
- One search of a page of 12,500 elements took about 2.4 ms.
- A question's card in a chat in view, twelve chats writing (`test-questions-page.js`, six questions each, mean and range): slowed down 3 times 3.5 s (2.1 to 6.0) before, 1.8 s (1.0 to 2.4) after; slowed down 6 times 3.5 s (1.6 to 5.4) before, 1.6 s (0.6 to 2.9) after. That test wants one second, which is missed with both.
- How soon the newest of up to 29 messages, written at once in a chat out of view, is there after a jump to that chat, twelve chats. 100 rounds with the patch: 3 ms in the middle, slowed down 3 times 2.4 s, slowed down 6 times 5.1 s, at most 8.4 s. With and without it in turns, two sets each: slowed down 3 times 1.6 and 2.3 s with it, 2.6 and 1.7 s without (5 rounds a set); slowed down 6 times 4.5 and 5.8 s with it, 3.5 and 5.5 s without (7 rounds a set). A small loss at 6 times can't be ruled out.
- On a very slow page the newest message can take more than 15 seconds to appear, also without this patch: 1 of 40 rounds without it, slowed down 6 times. Half a second after the test gave up, all messages were there, in order. What the page does in that time isn't known. Two rounds with this patch, an early version and a later one while two browsers ran, also ended without the newest message. That test waits only 2.5 s, so for those it isn't proven that the message came later.

## Tests

`node patches/0031-busy-team-page/test-page.js <patched page> [--part list|hide|own]`: 56 cases, 22 for the first four changes (`list`, on the real page and the list's queue), 28 for `hide`, on the real page with twelve chats, and 6 for reading older messages with a real mouse wheel while the newest one is the user's own (`own`: four chats, one alone, sending from further up, an answer at the end, the core's saved copy, and an open question right above which the chat was cut). One of them scrolls a question in under a resting pointer: 0028's guard holds a click at once and takes one a second later. With `--without`, on a page without this patch, the 24 cases marked `*` must fail. What a copy takes is checked by what the selection says, so the test leaves the PC's clipboard alone.

In the page, `window.__aionDxFar.stop()` draws every chat and ends `hide` until the page is loaded again.

The card test of 0028-restored-card runs over it as well (`--patched`). Its control "with one it looks" counts a search that this patch replaces, so it is left out there; the case `fields` of this test counts the new one.

## Limits

- The browser's own search (Ctrl+F) was not tried: a script can't start it. The test sends the event the browser announces a match with. `window.find` finds such a text but doesn't show the chat. The app's own window has no such search.
- While a chat isn't drawn, a row whose look depends on its own width (an open approval card in a narrow column) has the look it would have without that, so the chat can be a few pixels higher or lower. Once drawn again, every row is as high as before and the reader's row is at the same place. Nor does the rule reach into a message's text, which has a root of its own; the test looks in there too, and there is no size container. The test shows that the rule wins over the page's own; whether the engine holds has to be seen in the app itself.
- `innerText` of a chat that isn't drawn is empty; `textContent` has everything. Nothing in the page reads `innerText` there.
- A screen reader doesn't see the chats that aren't drawn until they are scrolled to; the notice about a question comes as before.
- When older messages have just been added, the reader's row can be off by about 650 px for one frame (37 ms measured), while the new messages take their full height. It is then put back.
- Older messages that come right after a jump to a message of another time can still take the chat to its end: such a jump counts as not having scrolled up.
- With shorter lists the first older messages are loaded sooner on the way up: after about 60 messages instead of 100 to 200.
- From 400 messages on, an open question stands directly above the messages that were kept. Older messages that are read again come above it, also those that were written after it.
- A page whose clock changes while a chat is open can still ask for older messages from the wrong moment, until the chat is read again.
