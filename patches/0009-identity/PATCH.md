# 0009-identity: AionDX's own look

**Target:** the asar (icons), AionUi's settings store (two themes), shortcuts, and the Loop script's
accent row (patch 0001 build `2026-09-25.2`). **Status:** themes installed and AionDX Dark made
active 2026-09-25 07:24 (shows at AionUi's next start); shortcut icons set; vendor build 5C6DD96E
carries the icons and the accent row, waiting for AionDX Apply Update.

a request of September 25th.

## The mark

`icon\aiondx.svg`: a teal loop with an arrowhead around a bright core on a blue-black tile; the
loop is the Loop, AionDX's own feature. `render-icons.js` draws it with headless Edge into
`icon\png\aiondx-<size>.png` (16 to 1024) and `icon\aiondx.ico` (16 to 256, PNG entries).

Where AionUi showed its mark, and what shows now (`apply.js`, run by `tools\do_patch.ps1`):

| place | AionUi | AionDX |
|---|---|---|
| in-app logo | `out/renderer/assets/app-*.png` | the same file, replaced with the 1024 px mark |
| window and taskbar button | nothing set in production, so Windows used `AionUi.exe`'s icon | `createWindow` loads `out/aiondx/app.png` (256 px) |
| tray | `resources\app.png` | `out/aiondx/app.png`, the tray code's own resize to 32 px |
| notifications | `resources\app.png` by path | the mark copied once to `userData\aiondx-app.png` |
| WebUI favicon and install icons | `pwa/icon-{180,192,512}.png` | replaced, both copies |
| taskbar pins, updater shortcut | `AionUi.exe,0` | `%LOCALAPPDATA%\AionDX\icons\aiondx.ico` (`install.js`) |

The main-process edits are anchored and counted like 0003 and 0006, with a marked helper block
(`AIONDX-0009 BEGIN/END`); a second run finds each done. The helper reads the mark from the asar
into a buffer and falls back to AionUi's icon on any error. Still AionUi's: `AionUi.exe`'s own
icon (Explorer, a new pin before `install.js` runs again) and the machine-wide Start menu entry
(needs admin).

## The themes

`themes.js`: AionDX Dark and AionDX Light in AionUi's own theme format, installed into
`theme.userThemes` in the settings store by `install.js`, so they show in Settings > Appearance
beside Light and Dark, and AionUi's theme editor can change them. Darker than AionUi's defaults
(dark `#0e0e0e / #1a1a1a / #262626` became `#07090d / #0c1017 / #121823`, blue-black; light
`#ffffff / #f9fafb / #f2f3f5` became `#eef1f5 / #e6eaf0 / #dde2ea`). Every accent colour reads one
variable, `--aiondx-accent` (default teal `#2dd4bf`): AionUi's `--primary` and `--brand`, Arco's
`--primary-5..7` (RGB triplets, from `--aiondx-accent-rgb`), and the dividers, which mix the accent
into the surface (`--aiondx-divider`, `--aiondx-divider-soft`) for `--border-base`, `--border-light`,
`--bg-3` and Arco's `--color-border-*`. The light theme uses a 70% accent for text and fills.
No `cover`: AionUi turns a user theme's cover into the app's background image.

## The accent row

In Settings > Appearance, under the theme gallery (found by `data-testid="theme-card-<id>"`), the
Loop script adds "AionDX accent": seven swatches, a custom colour, and "Accent dividing lines". The
choice goes to `aiondx.theme` in the settings store and to localStorage (applied at startup before
the store answers); it overrides the theme's variables with `html:root` rules, which outrank the
theme's `:root` whatever order AionUi appends its styles in. Dividers off points them at a neutral
grey. 6 checks in `tools\dx-harness\click-test.js` (`accent`).

## Files

| file | what |
|---|---|
| `icon\aiondx.svg`, `icon\png\`, `icon\aiondx.ico` | the mark and its renders |
| `render-icons.js` | SVG to PNGs and ICO, headless Edge |
| `apply.js` | the build step (icons into the asar, main-process edits) |
| `themes.js` | the two themes |
| `install.js` | themes into the store (`--activate` makes AionDX Dark active), icons onto shortcuts; `--check`, `--remove` |
| `preview-theme.js` | screenshots of both themes on the harness page (`icon\preview-*.png`) |

Undo: `node patches\0009-identity\install.js --remove` (themes out, active theme back to system,
shortcuts back to AionUi's icon), and the updater's "revert to stock" or a build without 0009.

## The sidebar's top-left logo and name, and a grey mark (2026-09-25)

a request. AionUi draws that logo inline (Layout.tsx: a
black 32 px tile and a white SVG) with the word "AionUi" beside it, so replacing `app-*.png` never
reached it. `apply.js` now edits the renderer bundle that holds it: the SVG becomes
`<img src="./aiondx-mark.svg">` (the mark, copied to `out/renderer/`), the tile loses `bg-black`, and
both "AionUi" labels there read "AionDX". Each anchor must match once, or nothing is written.

The mark's tile is neutral grey (#1b1b1b to #070707), matching AionDX Dark, whose navy the owner read as
purple (a request to make it grey, about this dark). `render-icons.js` redrew
the PNGs and the .ico; `install.js` put the .ico on the shortcuts and the grey themes in the store.

## September 26th, 2026

- `index.html`: an inline script marks AionUi's Opening guide seen (`onboarding.openingGuideSeen_v1`)
  before the app reads it; the Welcome to AionDX screen is the first screen.
- The main process, at start: `%LOCALAPPDATA%\AionDX\bin` first in its own PATH (so AionCore and every
  agent it starts find AionDX's programs first), and, when `C:\ProgramData\AionDX\manifest.json` names
  an activator, `aiondx activate --quiet --from aionui-start`, killed after 90 s.
- `aiondx-themes.js` for the renderer's first-run setup.

Later the same day, for the standalone app (a request; the tester has no AionUi):

- The start hook recognises a standalone install by `resources\aiondx\release.json` beside the app. The
  `C:\ProgramData\AionDX\manifest.json` test is gone, since any account can create that folder. On a
  standalone install it sets `AIONUI_DISABLE_AUTO_UPDATE=1`, so AionUi's updater never replaces AionDX
  with stock AionUi, and runs the bundled `aiondx.exe activate --quiet --from aionui-start`, killed
  after 90 s. It skips that when this process has no single-instance lock (a second click during start,
  or a test run) or with `AIONDX_NO_ACTIVATE=1`.
- The Windows app id is `com.aiondx.app` on a standalone install, so AionDX and a stock AionUi on the
  same PC keep separate taskbar pins, jump lists and notifications.
- Right-click: Cut, Copy, Paste and Select all in a text box, and Copy on selected text (a request). Electron raises this only when
  the page did not handle the right-click itself, so AionUi's own menus are unchanged.

## September 26th, 2026 (evening): the one-click setup's main-process half, and Node.js for a PC without it

- `ipcMain.handle("aiondx:setup")` in the helper block: `scan` runs the setup skill's `survey.js`, `apply` runs
  `apply.js` against the survey this process made last, each as a child of the main process on Electron itself
  (`fork`, `ELECTRON_RUN_AS_NODE`; the RunAsNode fuse is at its default, on), hidden, killed at 150 s. The scripts
  come from the app's payload (`resources\aiondx\skills\aiondx-setup`) or AionUi's skill folder.
  `AIONDX_SETUP_TEST_HOME` points both at a made-up home (the smoke test).
- `out/preload/index.js`: `window.aiondxSetup = { scan, apply }`, one edit before `get-backend-port`.
- The start hook puts the Node.js that AionUi itself ships
  (`resources\bundled-aioncore\win32-x64\managed-resources\node\node-v*-win-x64`, AionCore's managed runtime, which
  AionUi never puts on PATH) at the end of PATH when no `node.exe` is on it, so npx-based MCP servers (AionUi's own
  browser tool runs `cmd /c npx chrome-devtools-mcp`) and the Claude launcher work on a PC without Node.
  `build-release.ps1` unpacks nodejs.org's official zip over that folder, checked against the published SHA-256.

## September 26th, 2026 (night): Claude Code plugins for the page

A request (a tester's suggestion): add Claude Code's `/plugin` browser. AionUi's Claude chats offer `/reload-plugins` but not Claude Code's `/plugin` browser.
`ipcMain.handle("aiondx:plugins")` in the helper block runs `claude plugin ...` for the page's /plugin panel (patch
0001): the `claude` found on PATH (AionDX's bin first), hidden, killed at 180 s. Only `list`, `install`, `uninstall`,
`enable`, `disable`, `update`, `details` and `marketplace add|list|remove|update`, with the options `--json`,
`--available`, `--scope`, `--config`, `--accept-command`, `--keep-data`, `--all`; no quotes or control characters,
at most 12 arguments. `-y` is refused: a marketplace's own install command runs only with `--accept-command` and the
hash the user was shown. A `claude.cmd` goes through `cmd.exe` and refuses `& | < > ^ % ! ( )`. The preload exposes
`window.aiondxPlugins.run(args)`. `test-plugins.js` 12/12 (the refusals, a list over 4 MB, one without an end, and a real
`claude plugin list --json`). An answer can be up to 64 MB: on 2026-12-23 the list had 7,212 plugins on offer and 4.4 MB. When it can't be
read, the panel asks for the installed plugins alone and says that the ones on offer are missing.

Measured while building it: `claude plugin` ignores `CLAUDE_CONFIG_DIR` when started through the developer's launcher, so a test
install went into the owner's own `~/.claude` (removed again the same minute: plugin uninstalled, `enabledPlugins` taken back
out of settings.json, the cache folders deleted). Test plugin changes only through the harness stub.

## October 12th, 2026: the model refresh at start, and signing an agent in from a button

- **Model refresh.** After the per-user setup ends, and every twelve hours while AionDX runs, `__aiondxStart` starts
  `aiondx-model-refresh.js` (patch 0002; from AionDX's bin folder, or `%APPDATA%\npm` in the developer layout) on the Node.js AionDX ships,
  hidden and detached. `AIONDX_NO_REFRESH=1` skips it.
- **`aiondx:signin`** (main process) and **`window.aiondxSignin`** (preload: `status`, `start`, `code`, `poll`, `cancel`, `register`). A
  request of 2026-10-11: setting up agents took an agent and a long time. The agent's own CLI signs in, so its credentials stay where it keeps
  them and AionDX never holds a key. For Claude Code: `claude auth login --claudeai`, hidden, its link read from its output, a pasted code
  written to its input (it takes one there, checked offline with `tools\probe-claude-login.js`), `claude auth status --json` for the result.
  Inherited tokens are taken out of its environment (they would sign it in as that token). An extra account (`account`: a short word) signs
  in to `%USERPROFILE%\.claude-<name>`, and `register` adds it to the Claude launcher's `accounts` (a backup kept; a config that is not JSON
  is left alone), so every chat's account menu can use it. One sign-in at a time, killed after ten minutes. `claude setup-token` was not
  used: it prints nothing through pipes. Tests: `test-signin.js` (18, a stand-in Claude Code).

## October 13th, 2026: opening AionDX again while it is still closing, and clearing agent caches

- **Close, then open again** (`aiondx-restart.js`, the helper's `__aiondxRestart`, copied into the asar's `out/aiondx`). Closing AionUi does not quit at
  once: before-quit stops AionCore first (up to ten seconds) and the process keeps the single-instance lock. A second start in that window lost the
  lock, asked the closing process to show its window, and quit; the closing process showed a window for half a second and finished quitting with it.
  Now a closing AionDX writes `%LOCALAPPDATA%\AionDX\quitting.json` (its process id and the time) when before-quit fires. A starting AionDX reads it
  before asking for the lock: when that process is alive and the marker is under 2.5 minutes old it waits for the process to go (at most a minute) and
  then starts as the first instance; it logs "[AionDX] waited N s for the previous AionDX to finish closing". After a quit it also looks for an
  AionCore of this install whose parent is gone, gives it fifteen seconds, and ends it, so it cannot hold the database against the new one. The
  marker is removed by the start that dealt with it. Skipped by `AIONDX_NO_RESTART_WAIT=1` and in the multi-instance and test modes.
  The cause is read from AionUi's source and AionCore's logs; the wait for AionCore to release the database after a quit is a guess that the
  orphan check covers. Tests: `test-restart.js` (real processes), `test-restart-block.js` (the rendered block), `tools\test-live-restart.js` (the
  staged app closed with a close request and started again on the same profile).
- **Agent caches** (`aiondx-cache.js`, `aiondx:cache` in the helper, `aiondxCache` in the preload). Profiles are found on the PC (every Claude Code
  config folder, Devin, AionUi and AionDX). Two groups each: caches (rebuild themselves; any age, or everything) and history (Claude Code's session
  transcripts, file history and to-do lists, Devin's logs and local edit history, AionUi's logs; older than 1 day or more only). A fixed list of folders
  per profile; never credentials, settings, CLAUDE.md, memory, skills, agents, plugins, installs or databases (Devin's session database is not
  touched); a link is never followed or removed; a file used in the last ten minutes is left alone; two minutes at most; each clear logs counts only to
  `%LOCALAPPDATA%\AionDX\logs\cache-clear.log`. The scan runs as Node in a child process (a copy of the module in userData), one at a time.
  `node aiondx-cache.js profiles | scan ID --days N | clear ID --group cache|history --days N --yes` works from a terminal; without `--yes` it is a dry run.
  Tests: `test-cache.js` (28), `test-cache-bridge.js` (16).

- **Where the restart wait runs** (found in the real app, 2026-10-13). The helper block sits after AionUi's single-instance lock request in the bundle
  (line 51476 against 51163), so an IIFE there ran after the lock had already failed. The wait is now a function declaration, `__aiondxRestartStart`, hoisted,
  and an edit calls it from just before `const gotTheLock`. After a wait the helper also takes the lock itself, asking again for up to 8 seconds
  (`takeLock`): the previous process counts as gone when its exit code is set, a moment before Windows lets go of the lock file.
  `tools\test-live-restart.js` (the staged app closed from inside, started again on the same profile, 9 checks) reproduced the fault before the change.

## October 20th, 2026: the right-click menu, links, pictures and spelling

- `aiondx-menu.js` replaces the inline right-click block (cut, copy, paste, select all, copy on a selection) and extends it: a misspelled word in a text box gets up to five suggestions and "Add to
  dictionary"; a link gets "Open link in browser" (http and https only) and "Copy link" ("Copy email address" for mailto); a picture gets "Copy image" (`webContents.copyImageAt`) and "Open image location"
  (`shell.showItemInFolder` on the file path, which the page knows: patch 0001 `__aionDx.imagePathAt`, asked through `executeJavaScript` with a 400 ms limit; greyed with a reason when the picture has
  no file). Electron asks the main process for a menu only when the page did not handle the right-click, so AionUi's own menus are untouched. `buildTemplate` is pure and tested without Electron
  (`test-menu.js`, 29 checks).
- Spell checking is Chromium's own checker through the session (`setSpellCheckerLanguages`: the PC's language where Chromium has it, then English), on by default; the option `spellcheck` (patch 0001)
  switches the underlines per message box. Whether the checker finds its dictionaries offline on a PC with none cached is shown by the live test (`tools\test-live-menu.js`).
- `AIONDX_MENU_TEST_FILE` (tests): the template's labels are written to that file and no menu is shown, so a test never puts a native menu on the screen.

## November 12th, 2026 (0.27.0)

- `aiondx:portable` and `window.aiondxPortable` (R-102): status, choose (a folder picker; the chats go into a new AionDX-Data folder),
  move (starts `aiondx-portable-move.js` hidden and detached with this data folder, the target, AionDX's path and pid, then quits),
  letter (gives a plugged-in drive its letter through one administrator prompt, then restarts). `test-portable.js` 12.
- `aiondx:signin` status has `renews` (the folder's sign-in keeps its renewal key). `test-signin.js` 20.
- The mover is started through WMI (Win32_Process.Create, ShowWindow 0), so it is not a child of AionDX and not in any job AionDX runs in
  (a job that ends its children when the app closes killed it before it moved anything: found by `tools\test-live-drive.js`). Everything it
  needs goes as arguments (`--pointer`, `--local`, `--home`, `--roaming`); a plain detached start is the fallback. WMI refuses
  CREATE_NO_WINDOW in CreateFlags ("invalid parameter", 21). `scan` and `adopt`: the background search for an AionDX drive after the start
  (each drive root given 1.5 s) and taking one up after the user says yes.

## November 17th, 2026: DX Doc tab colours, and DX Docs follow the chat (November 16th)

- A tab's colour (the user: "agents and users should be allowed to change DX Doc tab colors"): `color="blue"` in the tab's marker, one of
  gray, red, orange, yellow, green, blue, purple, pink (`dxdocs-md.js` TAB_COLORS, tabColor; written by joinTabs, read by splitTabs and
  tabList). `dxdocs.js`: the tab operation `set_tab_color {tab, color}` ("none" takes it away), `color` on `add_tab`, a colour not on the
  list refused with the list; `read` gives each tab's colour. `aiondx-dxdocs-main.js` lets `set_tab_color` through from the panel.
- Tests: `test-dxdocs.js` 73.

## December 14th, 2026 (0.28.10): Add an agent and ChatGPT accounts

- `aiondx-codex-accounts.js` (new, copied to `out\aiondx` beside `aiondx-accounts.js`): ChatGPT sign-ins through Codex, each in
  `%USERPROFILE%\.codex-<name>`; reached on the `aiondx:accounts` channel with `provider: "chatgpt"` (preload `aiondxAccounts.chatgpt`).
  Details and tests: `patches\0025-chatgpt\PATCH.md`.
- `aiondx-accounts.js`: save with no domain keeps the name exactly as typed and saves `"domain": "any"`; op `brand` (preload
  `aiondxAccounts.brand`) reads the providers' logos from `<data folder>\brand`.
- Verify: `node patches\0009-identity\test-accounts.js` (29 checks), `node patches\0025-chatgpt\test-codex-accounts.js`.

## December 17th, 2026 (0.28.12)

- `aiondx-places-main.js` (R-176): a package that fails to come in is held (`rec.held`, with its reason) and not tried again until it
  changes or the user presses Try again (op `retry`); `status` and `sync` return `failed`. Export passes `known` (when this PC last wrote
  each package) and a package with rows this PC lacks comes in before anything is written to it. Op `rename` (the package folder named
  after its chat), undone like a move. The start-up tidy's `cleared` and `rebound` go to the log.
- `aiondx-dxdocs-main.js`: one `destroyed` listener per window (a `WeakSet`), which stops every watch that window had. One listener per
  watch call passed Electron's limit of ten ("MaxListenersExceededWarning: 11 destroyed listeners added to [WebContents]").
- Verify: `node patches\0009-identity\test-places-merge.js` (44), `test-places-main.js` (40), `test-dxdocs-main.js` (44).

## December 22nd, 2026 (0.28.17): what a page may load, and where a window may go

- `aiondx-window-guard.js` (new, installed from the main process): no page loads a file from another PC, in any session, the hidden window that
  draws a DX Doc included; and AionDX's own windows stay on their own page: a web link nobody else handles opens the system browser, anything
  else is cancelled. The one exception is the server AionDX itself was started from. Electron keeps one `onBeforeRequest` listener per
  session, so another one has to be added there. It listens to `file:` addresses only (`file://*/*`). Checked with Electron
  37.10.3: that includes addresses with a server's name.
- The preview of a web page has a session of its own, in memory only: no sign-in, and no permissions except full screen and copying. The page
  loads files only from its own folder and below: style sheets (`.css`), scripts, pictures, fonts, sound, video, and pages in a frame. This
  goes for a saved file and for text that isn't saved yet. Its folder is the one of the file the preview was opened with.
- Any other web address in a web view goes to the built-in browser's session, with the same rules: the browser tab, a web page in a preview
  tab, and the Office preview, which officecli serves on a port of its own. Only what comes from the core itself (a PDF) stays in the app's
  session, as it needs the sign-in, and such a view can't go to another address. The guard learns the core's port when the page is signed in.
- Permissions in the app's own session: AionDX's own window on its own page gets what it asks for (the microphone, notices), a web view only
  full screen and copying.
- A page in the app's session runs script files from the app's own folder only, and shows no file in a frame or an object.
- `script-rule.js` (new): `index.html` says which scripts the page may run: its own files, and the three written into the page itself, by
  their hash. It also rules out a `<base>` and embedded objects. `apply.js` writes the rule last. `tools\build-release.ps1` writes it again
  after the names step, which changes one of those scripts, and stops if it doesn't fit. Whoever changes a script in `index.html` after that
  has to run it again.
- In the page: `wavedrom` and `wavejson` blocks show as code; a web link in an Office preview opens in the system browser, and the page viewer
  takes web addresses only; in the browser version the HTML preview's frame isn't part of the app's page.
- Limits: a page in the preview that uses files from a folder above its own shows without them; opening it in the browser helps. A page right on
  a drive only gets the files next to it. The preview of a page on a network share (`\\nas\...`) stays empty, but a path with a drive letter
  works. A page opened from a project's file list shows without the files next to it, as before: the preview gets its text, not its path.
  So does a file whose address is typed into an open browser tab. Wave diagrams aren't drawn. Pages in the built-in browser can't use the
  microphone, the camera or the location. In the browser version, HTML previews show without their scripts.
- `aiondx-menu.js`: "Open in photo viewer" opens picture files only (no SVG) and shows any other file in its folder.
- A `mailto:` link that reaches the window is cancelled as well; the right-click menu copies its address.
- With it, patch 0010: the install button in Settings goes through the checksum check, like the update card's. Patches 0001 and 0007: the texts
  about file links say that some files are only shown in their folder (core-0057).
- Verify: `node patches\0009-identity\test-window-guard.js`, `test-menu.js` (59), and in the built app `node tools\test-live-window-guard.js`
  (44; it needs a copy of the stage prepared for it, see its first lines).

## December 24th, 2026: full PATH folders

The accounts, the plugins and the sign-in look for Claude Code, Codex and Node.js in PATH folders given in full; empty and relative entries are passed over.

## December 24th, 2026 (0.28.21): what comes from the internet waits for a click

- `aiondx-window-guard.js`: AionDX's own window asks its core, and the voice provider for its voice (exactly `https://api.elevenlabs.io`, only
  the page's own calls). Every other web address it asks for is cancelled, with one line in the log for each kind of thing and site. The core's
  route that fetches a picture from the internet is closed to the page. The main process's own requests (updates, sign-in) stay as they are.
- A page in the preview reaches nothing over the network. An Office preview reaches the port it was opened with, never the core's. Both sessions
  also have a proxy that isn't there, for whatever the listener doesn't see, and make no direct connections for calls.
- A web view opens no window. A web link in it goes to the system browser, one for each click (left or middle button, a finger, Enter or Space).
  A web view that names a session without rules isn't opened. An Office file opened again on another port shows; a page in a
  web view can't take another port itself. Names aren't looked up ahead of time, in any page (a switch set before the app is ready).
  What a preview went without is told to the page (`aiondx:outside-event`), which names the sites above it (patch 0032).
- `aiondx-outside-net.js` (new): what the main process loads because somebody asked for it, a picture after a click or a skill by its link.
  Up to five redirects, each checked at the address the connection goes to: none leads to this PC or its network. Nothing packed, no cookies, a
  picture up to 20 MB and told by its first bytes. Pictures stay until AionDX closes, by their exact address, 200 MB in all.
- The preload's `aiondxOutside`: `load`, `have` (those that are here), `missed`, `onEvent`. Only AionDX's own page may use it.
- DX Docs: a picture from the internet is a box with its site and a button (`span.dx-netpic`); its Markdown in the doc doesn't change. Prints,
  looks for an agent and Word files show the box's words. A diagram gets a stand-in. A PDF of a doc with large pictures goes by way of a file.
- Skill import by link: links to any site work as before. https only, at most 50 MB, and the reasons are in plain words.
- `apply.js` tells the guard the core's port as soon as the page asks for it.
- Limits: pictures and fonts that a theme or an assistant takes from the internet don't show. A previewed page can't reach a server on this PC.
  A web link inside a PDF does nothing: Electron doesn't report the press in it. The live test's check for it fails.
  Pictures are loaded without the system's proxy. On a phone or in a browser, pictures in a chat wait for a click too, but nothing cancels other requests there.
- Verify: `test-window-guard.js` (184), `test-outside-net.js` (96), `test-skillhub.js` (45), `test-dxdocs-md.js` (53), `test-dxdocs-main.js`
  (44), and in the built app `node tools\test-live-window-guard.js`.

## Electron 45

- `aiondx-dialogs.js` (new, installed from the main process): a file dialog that is given no folder opens where the last one was used, also after
  a restart (`aiondx-last-folder.json` in the data folder). Electron opens such a dialog in Downloads from version 43 on. A folder on another PC
  isn't remembered, and a drive that doesn't answer within 2.5 seconds isn't used. Verify: `node patches\0009-identity\test-dialogs.js` (14).
- `aiondx-menu.js`: Copy link waits for the clipboard's answer, which comes later from Electron 44 on.
- `aiondx-dxdocs-main.js`: a doc's picture is drawn at the main screen's scale. Electron's own default is 1 from version 42 on.
- `aiondx-window-guard.js`: a server that asks the main process for a client certificate gets none. Windows are left as they are.
  `test-window-guard.js`: 188.
