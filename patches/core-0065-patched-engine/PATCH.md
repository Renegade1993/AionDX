# Core-0065 · AionCore uses the patched Aion CLI engine

`0001-patched-engine.patch` changes the `aionui-ai-agent` crate of AionCore v0.2.2, its `Cargo.toml` and its `Cargo.lock`. It belongs
together with [engine-0001](../engine-0001-auto-edit-folder/PATCH.md) to engine-0006, which change the engine itself.

## What changes

- **The engine comes from a folder beside AionCore.** `Cargo.toml` points every part of Aion CLI's engine (aionrs v0.2.11) at
  `../aionrs-src`. `tools\build-aioncore.ps1` puts the patched engine there, and stops if any part would still come from somewhere else.
- **"Always allow" says what it covers.** The engine names it with each question, and AionCore passes it on with the option, for the card
  in the window and on the phone.
- An "always" for reading no longer counts as a yes to leaving plan mode. That asks again.

## Limits

- AionCore with this patch doesn't build without the engine's folder beside it.

## Verification

- With the patched engine: 1,061 unit tests of `aionui-ai-agent` pass and one fails. It fails without this patch as well: on Windows, `pwd`
  can write a folder's path in another way than the test expects. All 78 tests of Aion CLI and its card are among those that pass.
- The whole workspace compiles with its tests.
- The engine's own tests: see [engine-0001](../engine-0001-auto-edit-folder/PATCH.md).

## Revert

Remove this folder together with engine-0001 to engine-0006 and rebuild the core. The build stops if only one of the two is gone.
