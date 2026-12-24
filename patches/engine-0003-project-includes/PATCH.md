# Engine-0003 · A project's instruction files, and searches

`0001-project-includes.patch` changes the engine of Aion CLI. Applies after [engine-0002](../engine-0002-skill-commands/PATCH.md).

## What changes

- Aion CLI is stricter with what a project's own instruction files bring along. If something was left out, the chat says so in one line.
- A search finds text that begins with a dash.

## Files changed

- `crates/aion-agent/src/agents_md.rs`
- `crates/aion-agent/src/agents_md_test.rs`
- `crates/aion-agent/src/bootstrap.rs`
- `crates/aion-agent/src/context.rs`
- `crates/aion-agent/src/engine.rs`
- `crates/aion-agent/src/engine_test.rs`
- `crates/aion-agent/src/project_folder.rs`
- `crates/aion-agent/src/project_folder_test.rs` (new)
- `crates/aion-agent/src/session.rs`
- `crates/aion-agent/src/session_test.rs`
- `crates/aion-agent/tests/project_includes_test.rs` (new)
- `crates/aion-tools/src/grep.rs`
- `crates/aion-tools/src/grep_test.rs`
- `crates/aion-tools/tests/grep_pattern_test.rs` (new)

## Verification

See [engine-0001](../engine-0001-auto-edit-folder/PATCH.md).
