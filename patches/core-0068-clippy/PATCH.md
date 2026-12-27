# Core-0068 · What Clippy asks for

## What it changes

Places Clippy named are written the way it asks: nested conditions became one, a field nobody read is gone, and two tests compare without a copy.
Nothing in what the core does changes.

`0002-second.patch` does the same for eight places in tests.

## Verification

Clippy over the crates changed here, with their tests, and the tests of the same crates.

## Revert

Take both patches out of `core-order.txt` and rebuild. Nothing is stored in a new form.
