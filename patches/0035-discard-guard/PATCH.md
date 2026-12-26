# 0035 · Files with signs such as `[` or `#` in their path are not discarded in the file view

Names such as `[id].tsx` or a folder `[slug]` are common in web projects. The page leaves discarding them to git.

## What changes

If one of the files chosen for a discard has such a sign in its path, nothing is discarded, and a dialog says so. A renamed file's old path
counts too:

> AionDX can't safely discard files with signs such as [ or # in their name or folder yet. Nothing was changed. Please use git for these files.

The signs are `#` at the start of the path, a path that is only `!`, `[`, `*`, `?`, `\` and control characters anywhere, and a space at the end.
Windows can't create files with most of them, but a repository made on another system can list them, as deleted.

That goes for the whole choice, also when only one of several files has such a name. New files git doesn't know yet can still be discarded: they
go to the recycle bin. Staging and unstaging stay as they were.

The page sends every discard through one step, also "try again" and several files at once, and the check sits there. The dialog's text is English
in every language. Once AionCore handles these names, this patch can go.

Built on the 2.2.2 bundle. `apply.js` stops if the place it changes looks different.

## Verification

`node patches/0035-discard-guard/test-page.js <folder with the app's out/, unpacked>` runs the page's own discard step and its own dialogs in
headless Edge, with the patch and without it. Without it, the same files are asked about and sent to AionCore.
