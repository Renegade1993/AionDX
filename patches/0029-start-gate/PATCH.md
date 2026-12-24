# 0029 · A start on a busy PC no longer stays on the loading circle

On a busy PC, AionDX could open with an endless loading circle. Reloading the page (Ctrl+R) helped. The fault is old: 0.28.15 has it too,
and it is in AionUi's own code.

## Cause

The page waits until the core's session is ready. The main process reports that once. The page takes a first value when it's drawn and
starts to listen a moment later. If the report arrives in between, nobody hears it. Reading the value again doesn't help: the preload hands
over a copy from the page's load, and that copy never changes.

## What changes

- **Preload:** it keeps the newest state and offers it as a function, `window.__coreUserStateNow()`. `window.__coreUserState` stays as it was.
- **Page:** the hook that waits for the session takes its first value from that function, and asks once more right after it has started to
  listen. Parts of the page that are drawn later get the newest state too.
- **Voice panel (0011):** its check whether the session is ready uses the function as well. With the old copy it could go on asking for its
  settings every second.

The other values the preload hands over don't have the fault. The port is known before the window opens, and the window is reloaded when the
database had to be repaired. The CSRF token stays the same while the app runs. The report of a failed start is already read again after the
page starts to listen.

Built on the 2.2.2 bundles. `apply.js` stops if a place it changes looks different.

## Verification

`node patches/0029-start-gate/test-page.js <folder with the app's out/, unpacked>` runs the app's own preload and page in headless Edge, each
case with the patch and without it: "ready" before the page, between the first value and the listener, after it, and never. Without the patch
the second case stays on the circle, with it the app comes up. 9 of 9.

The built app was also started on a hidden desktop with a throwaway profile, with "ready" held back. Without the patch it stayed on the circle
at 300 and at 600 ms, and only a reload helped. With the patch it came up by itself at 300, 600 and 1200 ms.
