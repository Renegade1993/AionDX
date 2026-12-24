# Core-0066 · Shorter comments

`0001-shorter-comments.patch` changes comments in several crates of AionCore v0.2.2, and nothing else. They now say what the code does and
what has to stay true. It applies after the other core patches up to core-0065, before core-0049's
`0005-test-names.patch` and core-0061's `0004-unasked-tools.patch`.

## Verification

Both states of the source, compared without their comments, are the same. None of the changed comments is a command's help text, a
schema's description or an example that runs as a test.

## Revert

Remove this folder and rebuild the core from the clean tag.
