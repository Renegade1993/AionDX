# Engine-0006 · "Always allow" says what it covers

`0001-always-covers.patch` changes the engine of Aion CLI. Applies after [engine-0005](../engine-0005-whole-question/PATCH.md).

## What changes

- A question carries what its "always allow" would cover, for the window and the phone to show: all commands, all edits in the chat's
  folder, all tools of MCP servers, reading and skills that run no commands, one file, one skill, the project's notes, or leaving plan
  mode. It counts until the agent ends.
- "Always allow" for reading doesn't cover the end of plan mode, as that question is where the user says yes to the plan.

## Files changed

- `crates/aion-agent/src/orchestration.rs`
- `crates/aion-agent/src/orchestration_test.rs`
- `crates/aion-agent/src/plan/tools.rs`
- `crates/aion-agent/src/write_limit.rs`
- `crates/aion-agent/src/write_limit_test.rs`
- `crates/aion-agent/tests/project_trust_test.rs`
- `crates/aion-protocol/src/approval.rs`
- `crates/aion-protocol/src/events.rs`
- `crates/aion-protocol/src/events_test.rs`
- `docs/json-stream-protocol.md`

## Limits

- **A skill that only lets the agent use Read, Grep or Glob** doesn't ask after an "always allow" for reading, which has allowed these
  already.

## Verification

See [engine-0001](../engine-0001-auto-edit-folder/PATCH.md).
