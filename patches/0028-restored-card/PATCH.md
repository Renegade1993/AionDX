# 0028 · A permission question shows all of what it is about

An agent's question for permission first appears as a card with the command, or with the input of the tool. After a reload, or in a second
window, the same question came back as a card with only the tool's name. Now both cards show the same for as long as the question is open.
This is the window half of core-0051, which adds `raw_input` to the open questions in `GET /api/conversations/{id}/confirmations`.

## What changes

`apply.js` patches the stock renderer: the message list, its style sheet and the list of open questions, and the page for chat channels. Each place is checked before anything
is written.

**All of it is there, on both cards and for every agent.**

- The command, and below it every other field of the input as "Request details": folder, host, user, timeout and so on. For an MCP tool, and
  where there is no command, the whole input. The input's `description` is left out below only when it already stands above.
- What an ACP agent sends as `content` (a change to a file, before and after; a text) and as `locations`, all in one box, so that
  many of them can't push the command out of view, and the agent's own lines behind a bar, so that none can pass for a heading of the card. The restored card shows these once
  the core hands them over. A question that brings none of these says so.
- Characters that can't be seen, or that turn the text around, are marked where they stand, like `[U+202E]`.
- A request that has `questions` in its input is drawn as a request, also after a reload. Stock made a question of it that hid the rest.
- An option's name comes from the agent. Unless it plainly says the same, what the option does is added: "Reject (this allows it, always)".
  The restored card can do this once the core sends the option's kind (`params.kind`). A long name scrolls.
- Leaving plan mode says that the agent may then go ahead, and that the question doesn't say which mode follows.
- "Always allow" says what it covers when the core sends that (`params.covers` of the option).
- Claude takes "Allow Always" for that one call and asks again the next time. So on Claude's cards the button says "Allow (this agent will ask
  again)", as on the phone. What it answers stays the same. ChatGPT's cards keep the name: the core writes beside it what it covers
  (core-0062). The card knows the agent from the chat it is in.
  Not on the card for leaving plan mode: Claude picks the mode that follows, and it may be one that doesn't ask.

**What goes on below says so.** Title and description keep their line breaks; stock joins all lines into one, so a question about several
commands reads like a single one. Long lines wrap, and a long text scrolls in its own place: the title from about 100 pixels on, the
description and each detail from 320 pixels or 30% of the window's height on, whichever is less. So the path, the old and the new text of a
small change are in view together, and a new file's first lines. As long as the end of a box hasn't been in view, a line at its bottom says
how much is left: "12 more lines, scroll to read". On a detail this line has a place of its own below the text. The scrollbar can be seen
without the pointer.

**The beginning and the buttons stay together.** The boxes of a card share the height the chat has: a short one gets what it needs, the long
ones equal parts of the rest, 64 pixels at least. So a card arrives with its title, the beginning of each box and the buttons in view. Where
the chat is too low for that, as with two long texts in a window 600 pixels high, a line above the buttons says: "The beginning of this
question is further up. Scroll up to read it." It goes when the beginning is in view. A chat that shows its end goes on showing it when a
card's boxes change. While no question is open, none of this looks at the page.

**Each question has its own row.** Stock finds a card's row by the message id, which all rows of a turn share. So the card took the place of the
tool it asks about, and a second question the place of the first one, which stayed open unseen. Now it goes by the id of the request.
The same id in another turn is another question; the old card goes. A question answered in another window goes away here too.
Its buttons take a click of the pointer only after standing still, with the same size, for 0.6 seconds, or when the pointer itself was moved onto them. So a click
meant for one answer can't give another that has just slid or grown there. A move of less than 8 pixels right after a button moved isn't a move onto it, a slow
slide adds up, and a button that something else had covered waits as well once it lies under the resting pointer. The keyboard isn't held up.

**Letting someone into a chat channel says what that means.** Chats from Telegram, Lark, DingTalk, WeChat and the like run without asking, on
purpose: there is nobody to ask. Beside "Approve" it now says: "This person can make the agent act on this PC. You won't be asked, unless
the assistant for this channel has a permission setting of its own."

All of it is set as plain text. Nothing is stored: the window reads the list again whenever it needs it, and an answered question is no longer
in it. A question without `raw_input` from an older core keeps `command_type` as its detail.

In a chat too low for the whole card, the answers stand side by side, in the same order, when all of them fit on one line uncut. Otherwise
they're stacked as before.

## Verify

`node patches/0028-restored-card/test-page.js <stock asar extraction>`: 314 checks in about thirteen minutes, in the real page in headless Edge, with
0027 applied as well. `--part 1` to `6` run parts of it, which can go side by side.
26 kinds of question are drawn as the first card and as the restored one, compared as text and as markup, and every field of each input has
to be on both. Then one turn with a tool, two questions about tools and one of the agent's own: all four rows have to stay. The rest is about
answers from elsewhere, a change that is updated while its card is open, an answer the core refuses, the click that comes too early, "always", and long texts in the light and the dark theme.
Part 4 looks at what can be seen without scrolling, for changes, files, commands and questions of Claude, ChatGPT and Aion CLI: in a window of
1200 x 800, in one of 800 x 600 and in a team's column, also with three cards at once, whose buttons all have to be within reach. In a team in a
window of 800 x 600 the chat is about 230 pixels high: the buttons have to be in view there, with the line that says where the beginning is. Cards with one to four long boxes have to arrive with every
beginning and the buttons in view, or with the line that says where the beginning is; where there is room, the line is no excuse. Three long
boxes have to stay still while text comes in below them and while the window gets lower, and without a question the script must not run.
Part 5 brings AionDX's own page script into the page, and looks at its tips and What's new beside a card. `--own-scripts` does that for the other parts too; in a built app
(`--patched`) it is always there, and What's new opens after each load. `--put-away` marks it and every tip as closed, as after "Got it", so that the
checks look at the card alone; part 5 is left out then.
With `--stock` the checks fail. With `--stock-style`, which leaves only the style sheet as it was, those about long texts fail.

A PC with this patch and a core without core-0051, or the other way round, shows what each of them can.
