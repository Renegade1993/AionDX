# 0038 · An Office preview asks before OfficeCLI is installed

Word, Excel and PowerPoint previews are drawn by OfficeCLI, a free program from iOfficeAI. **If it isn't there, the preview asks before AionDX installs it.**
The question stands in the preview's own place and names the version, the size and where it comes from. The install starts with a press on "Install and show".

## What a user can notice

- The first Office preview on a PC without OfficeCLI shows a question with "Install and show". On the desktop, "Open in system app" stands beside it.
- While it's being installed, the preview shows the progress. If something goes wrong, it says what, and that nothing was installed.
- In a browser or on a phone, the question also says that the program is installed on the PC that AionDX runs on.
- If an installed OfficeCLI doesn't answer in time, the preview says so, offers "Try again", and names the file to delete if that doesn't help.
- Only the account this AionDX belongs to can install it. Any other one is told so, without the button.
- An older OfficeCLI that can't show previews is replaced only after the same question.

## What changes

`out/renderer/assets/index-S6lvnzMQ.js`, after 0032. `office-page.js` stands at the head of the bundle; the one component that draws all three previews goes
behind its gate. The gate asks the core `GET /api/officecli`, which only reads:

| Answer | The page |
|---|---|
| exactly the expected one | starts the preview if the program is there, otherwise shows the question |
| anything else: 404, a sign-in answer, a web page | says that the newer core is needed; starts nothing |
| none within 20 seconds, no connection, 429, or 500 and above | "Try again"; starts nothing |

The press sends `POST /api/officecli/install`; after that the page asks the core once a second how far it is. Texts in 13 languages are in `office-page.js`.

**Needs the core with this route.** With an older core, Office previews aren't shown.

## Limits

- The file named when OfficeCLI stays silent is the one AionDX installs. An OfficeCLI that came another way can be somewhere else, and the page
  doesn't know where. Another account than the owner's sees the same sentence.
- After a press on "Install and show" the page waits 20 seconds for the core's answer. The core goes on with that press, so an install can still
  begin after that. The page shows it the next time it asks.

## Verification

- `node patches/0038-office-question/test.js <folder with the app's out/, unpacked>`: what counts as an answer, the languages, the script.
- `node patches/0038-office-question/test-page.js <the same folder>`: the app's own preview in headless Edge against a stand-in for the core. Needs no OfficeCLI.
