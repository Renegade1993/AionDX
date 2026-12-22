# 0026-browser-connector: agents use the user's own browser, where the user allowed it (R-190, December 21st, 2026; prototype)

Files: `aiondx-browser-main.js` (main process, loaded by patch 0009), `extension\` (Manifest V3, shipped as
`resources\aiondx\browser-extension`), controls in patch 0001 (the agent button menu and Settings > Agents > Browser connector), the
`aiondx browser` command in patch 0007. Test: `node test-browser.js` (26; `CONNECTOR_BROWSER=<opera.exe>` runs the extension in Opera GX).

## How it works

The user loads the extension into a browser (opera://extensions, Developer mode, Load unpacked) and pairs it with a six-digit code from
AionDX. The extension long-polls a server on 127.0.0.1 (port 47815 to 47819) for commands. An agent's `aiondx browser` command reaches the same
server with the secret in `<data>\aiondx-browser.json`. A browser answers only for a (chat or team lane, account) pair the user allowed in
AionDX; the account is the Claude or ChatGPT account the chat runs on, so another account in the same lane has nothing until allowed.

Actions: list tabs, open (in a background tab), read (page text and the pressable and typable elements), click, type, screenshot, close (only
tabs an agent opened). Password fields are never typed into or read. The extension's popup shows recent actions and can pause or unpair.
AionDX logs each action (no page text, no typed text) to `<data>\aiondx-browser.log`.

## Safety and limits

- The server takes requests only for its own host name, refuses any web page's Origin, and grants only come from the AionDX window.
- The secret file is readable by any program running as the user, as the rest of AionDX's data is. An agent with full file access could read
  it and name another chat and account. The grants keep accounts apart in normal use; they are not a wall against a hostile local program.
- Page text can contain instructions aimed at the agent. The command's help tells agents to treat it as information only.
- The browser must be running; the extension cannot start it. Internal pages (opera://, the extension store) cannot be scripted.
- A screenshot switches the browser to that tab for a moment.
- Loading an unpacked extension is a manual step; a browser does not let another program do it silently.
