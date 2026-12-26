# 0036 · No browser tool is loaded at the start while it's switched off

AionDX no longer loads a browser tool at the start while it's switched off.

The settings list a server named `chrome-devtools`, switched off by default. A start-up step prepares it for use. That step now runs only when the
server is switched on.

## What changes

One condition in that step, in the main process. The server's entry in the settings stays, and whoever switches it on gets it as before. A first
start still makes the entry, switched off.

Built on the 2.2.2 bundle. `apply.js` stops if the place it changes looks different.

## Verification

`node patches/0036-no-tool-at-start/test.js <folder with the app's out/, unpacked>` runs the app's own start-up steps with stand-ins for the core
and for starting programs, with the patch and without it: switched off, switched on, and a first start, with both kinds of line ends. It starts
no browser and no npm.
