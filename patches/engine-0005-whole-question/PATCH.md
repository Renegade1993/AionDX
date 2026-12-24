# Engine-0005 · A question shows the whole call

`0001-whole-question.patch` changes the engine of Aion CLI. Applies after
[engine-0004](../engine-0004-stop-and-sub-agents/PATCH.md).

## What changes

- The question about a command shows the whole command, with all its lines. One about sub-agents shows what each is told to do.
- The text of a file change goes along with its question, so the window and the phone can show it.

## Files changed

- `crates/aion-agent/src/orchestration.rs`
- `crates/aion-agent/src/orchestration_test.rs`
- `crates/aion-agent/src/spawn_tool.rs`
- `crates/aion-agent/tests/project_trust_test.rs`
- `crates/aion-agent/tests/spawn_description_test.rs`
- `crates/aion-tools/src/exec_command.rs`
- `crates/aion-tools/src/exec_command_test.rs`
- `crates/aion-tools/src/glob.rs`
- `crates/aion-tools/src/grep.rs`
- `docs/json-stream-protocol.md`

## Verification

See [engine-0001](../engine-0001-auto-edit-folder/PATCH.md).
