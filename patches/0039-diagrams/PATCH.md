# 0039 · Diagrams are drawn by a newer Mermaid

Diagrams in chats and in DX Docs are drawn by Mermaid 11.17.2 with DOMPurify 3.5.2 and KaTeX 0.18.2.

## What changes

- `aiondx-mermaid.min.js` is one file for both. `window.aiondxMermaid()` gives a new Mermaid with settings of its own; the chats use one of these.
  `window.mermaid` is the one DX Docs uses, as before.
- The page loads the file when the first diagram is shown. If that fails, the diagram's text shows, and the next diagram tries again.
- What patch 0032 does for diagrams is in this file too: a picture from the internet waits for the person's yes. A diagram's own styles bring no
  address of another computer.
- The licences of the packages in the file are beside it, in `aiondx-mermaid.LICENSES.txt`.

AionUi's page still has its own older copy inside, but no longer calls it.

Built on the 2.2.2 bundle. `apply.js` stops if a place it changes looks different, or if the file isn't the one that was tested. It runs after 0009.

## How the file is made

In `bundle`: `npm ci --ignore-scripts`, `node build.js`, `node licences.js`. The versions are fixed in `package-lock.json`. `build.js`
changes a few places in Mermaid and d3-selection (`outside.js` says what for) and stops unless each is there exactly once.

## What looks different

- Block diagrams have room for their text.
- C4 diagrams have a new look and name the kind of thing in each box.
- The lines in sequence diagrams are a little darker.

## Verification

`node patches/0039-diagrams/test-page.js <folder with the app's out/, unpacked, without 0039> [--shots <folder>]` draws 21 kinds of diagram with the
older and the newer Mermaid in headless Edge: chats in light and dark, and DX Docs. It compares the texts, the sizes and how much of its own style
sheet each drawing keeps, and checks that nothing inside a diagram runs. It also counts what a diagram asks another computer
for, which has to be nothing, on a page with 0032 and on one without.

`node patches/0032-outside-content/test-page.js <stock asar extraction> --diagrams --part 1`, then `--part 2`: patch 0032's own test on a page with both.

`tools/build-release.ps1` stops if this file lacks 0032's part, or if a patch takes away what an earlier one did (`tools/patch-marks.js`).
