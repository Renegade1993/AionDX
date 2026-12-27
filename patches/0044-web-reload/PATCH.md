# 0044 · Web access: a reload in the browser

With web access on, AionDX's server hands the browser a service worker that only clears up: it deletes the caches, takes the page over and takes
itself out (`out/main/chunks/static-server-*.js`). With this patch the worker is active as soon as it has cleared up. Taking itself out goes on
beside that, also when the page has asked for an update of the worker, and a reload comes back at once.

Built on the 2.2.2 bundles, after 0033. `apply.js` stops if the place it changes looks different; `--check` only says whether it fits. Applied by
`tools\build-release.ps1`.

## Verification

`node patches/0044-web-reload/test.js <folder with the app's out/, unpacked>` runs the worker with stand-ins for the browser. `--old` runs the
same checks on the file as it is in that folder.

Revert: leave it out of the two lists in `tools\build-release.ps1`.
