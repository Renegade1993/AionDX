# 0040 · A PDF opened beside another one shows

AionUi's PDF view is used again for every PDF tab. At each new file it shows "Loading..." in place of its web view and waits for that web view
to finish; it's gone by then. So of several PDFs opened one after the other, every second one stayed on "Loading...".

`apply.js` changes one place in the page's main bundle: the view says "Loading..." only when it has no web view yet. The web view has the
file's address as its key, so each file still gets a new one. The place must be there exactly once; a second run changes nothing; `--check` only checks.

## Verify

`node patches/0040-pdf-tabs/test.js <stock asar extraction>`: AionUi's own code for it, with and without the patch. In the built app:
`node tools/test-live-pdf-tabs.js --stage <a finished stage>`.

## Revert

Leave it out of the build's lists. Drop it when AionUi's PDF view keeps its web view by itself.
