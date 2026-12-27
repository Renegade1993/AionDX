# 0033 · The server for phone and browser

With web access on, the desktop app's main process runs a small server: it hands out AionDX's page and passes everything else on to the core.
This patch sets five things there (`out/main/chunks/static-server-*.js`).

- **The page:** whether an address is a file or gets the app's page is decided by looking for the file. Files, parts of files, redirects and
  refused addresses work as in AionUi 2.2.2.
- **Pairing:** a pairing request may be 16 KB long and take 10 seconds. Otherwise it's answered with 413 `REQUEST_TOO_LARGE` or 408
  `REQUEST_TIMEOUT`, and its connection ends. One that is no JSON gets 400. The server takes a sign-in back only from a browser that sent one,
  so a refusal of a request without one leaves a new pairing alone.
- **The core:** every request that is passed on has a connection to the core of its own. `/login` and `/logout` take only POST. When the
  core breaks off in the middle of an answer, the browser's ends too, and `/auth/status` answers with 500.
- **Ending:** switching web access off ends every open connection. Signing out ends the live connections and running answers of the session that
  is signed out. When a browser goes away, its requests to the core end too, except a change that has arrived completely: the
  core finishes it.
- **Origin:** the core gets requests and live connections only from the server's own page. The `Origin` header has to name the host and port
  the browser asked for (`Host`, or `X-Forwarded-Host` behind a proxy); then it's taken out and the request goes on. Any other origin gets 403
  `OTHER_ORIGIN` with a sentence saying what a proxy has to do, and the pairing page shows it (in English). Without the header, as programs send it,
  a request goes on as it is. A live connection is joined once the core has answered 101; any other answer is passed on, and both sides end.

Built on the 2.2.2 bundles. `apply.js` stops if a place it changes looks different; `--check` only says whether it fits. Applied by
`tools\build-release.ps1`.

## Verification

`node patches/0033-web-access-guards/test.js <folder with the app's out/ and node_modules/, unpacked>` runs the app's own server on 127.0.0.1
with a small stand-in for the core: page, files, pairing, requests, answers in parts, the live connection, switching off and signing out. `--old` runs the same checks on
the file as it is in that folder.

`STAGE=<folder holding AionDX.exe> node patches/0033-web-access-guards/test-live.js` does it in the built app, with a browser that pairs.
AionDX runs without an account, so signing out on the desktop is covered by `test.js` only.

Revert: leave it out of the two lists in `tools\build-release.ps1`.
