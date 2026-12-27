# 0037 · A quiet start and a quiet provider form

**The form for a model provider contacts the provider's address after a button or when a field is left.** While an address or a key is being typed,
nothing is sent. This holds for the form for a new provider and for the one that edits a provider.

**The start writes two files less.** AionDX doesn't write `analytics.json` and `startup-log-report-state.json`, and the log has no line about a startup
log report. Files of these names from an earlier version stay where they are; nothing reads them.

**The build stops if the crash reporter has an address.** `tools/check-crash-address.js` looks through every script of the main process and the preload.

## What a user can notice in the form

- After choosing another platform, the list of models loads when it's opened.
- A link that fills in the form only fills it in. The provider is contacted when you press a button, leave a field or open the list of models.
- When you go on typing in the address or the key, the list of models is empty until you leave the field.
- Switching to another window counts as leaving the field.
- The form for a saved provider starts with its saved values each time you open it.

## What changes

`out/main/index.js`
- The values that stood in `analytics.json` are kept for the run only. The page asks for them and gets them as before; they aren't sent anywhere (0010).
- The startup log report isn't scheduled.
- The crash reporter's address is an empty text.

`out/renderer/assets/ModeSettings-BO-v_Zs0.js`
- New provider: the list of models and the protocol test use the address and the key as they were when a field was left or a button was pressed. Typing on,
  or choosing another platform, clears both. Opening the list of models loads it, so that a platform can also be chosen last.
- A link that fills in the form only fills it in. The address is contacted after a button, on leaving a field, or on opening the list of models.
- Editing a provider: the list is loaded with the saved values, as before, and again when a field is left.

Goes after 0010. Built on the 2.2.2 bundle. `apply.js` stops if a place it changes looks different.

## Verification

- `node patches/0037-quiet-start/test.js <folder with the app's out/, unpacked>`: the app's own functions of the main process with a folder of their own,
  with the patch and without it, and the build check with addresses put in. Starts no app.
- `node patches/0037-quiet-start/test-page.js <the same folder>`: the app's own page in headless Edge against a stand-in for the core, with the patch
  and without it. It types into the real forms and counts what the page asks the core to contact.
