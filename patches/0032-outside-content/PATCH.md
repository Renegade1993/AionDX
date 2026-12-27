# 0032 · What comes from the internet waits for a click

The page's half. The rule itself is in the main process (0009, `aiondx-window-guard.js` and `aiondx-outside-net.js`).

## What changes

`apply.js` patches three stock bundles, after 0009, both 0027s and 0028; it goes last in the list. Each place is checked before anything is written,
and a second run changes nothing. `--check` only checks. `outside-page.js` is put at the head of the big bundle and gives the page
`__dxOutside`, which DX Docs uses as well (0001).

- **Pictures in a chat, in a Markdown file's preview and in DX Docs** show as a box: "Picture from cdn.example.com" and "Load picture", or "Load 3
  pictures". One click loads all pictures of that message, file or doc. A picture on this PC or its
  network (`127.0.0.1`, `nas.local`) is loaded by its own button only. Each shows as soon as it is there. They stay until AionDX closes, also
  when the page is loaded again. One that can't be had says so, and can be opened in the browser or asked for again.
- **A generated picture** given as an address has the same box.
- **Diagrams** can't hold a button: a stand-in names the site, in a node's picture and in a label. One whose styles, or the picture of a
  person in a sequence diagram, name an address isn't drawn: its text shows. The same goes for one that takes a person's details from elsewhere in the page.
  A style that points into the drawing itself (`url(#...)`) stays. A style sheet with tags in it is left out.
  An agent's look at a doc does the same: `apply.js` puts `outside-page.js` beside the page as `aiondx-outside-page.js` for it.
  In a chat, a diagram's words are shown in the page's own font, in which Mermaid measures them.
- **Above a previewed page** that uses content from the internet stands a line: "This page loads content from cdn.example.com. AionDX doesn't load it
  here." For a saved `.html` or `.htm` file it has the button "Open in browser", which opens that file. The line takes its own room, and a page
  that needs nothing from outside has none.
- An assistant's or an agent's picture given as a web address shows the normal stand-in.
- An address that begins with two slashes is read as a web address, not as a path.
- The buttons take a person's press only. The texts are there in the 13 languages of the page.

In a browser or on a phone there is no main process of AionDX: the box is the same, and the click gives the picture its address.

## Verify

`node patches/0032-outside-content/test-page.js <stock asar extraction>`: the real page in headless Edge, with a second server on this PC as the
internet that counts what it is asked. `--part 1` is the desktop app, `--part 2` a browser. With `--stock` the page is left as it was, and the
checks must fail.
