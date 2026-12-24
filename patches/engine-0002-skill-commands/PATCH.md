# Engine-0002 · A skill that runs commands asks like a command

`0001-skill-commands.patch` changes the engine of Aion CLI. Applies after [engine-0001](../engine-0001-auto-edit-folder/PATCH.md).

## What changes

- A skill that runs commands asks like a command does. The card shows each command, those it runs later on, and the tools it lets the
  agent use without a question.
- "Always allow" for commands doesn't cover a skill that brings along such tools.

## Files changed

- `crates/aion-agent/src/confirm.rs`
- `crates/aion-agent/src/confirm_test.rs`
- `crates/aion-agent/src/orchestration.rs`
- `crates/aion-agent/src/orchestration_test.rs`
- `crates/aion-agent/src/skill_tool.rs`
- `crates/aion-agent/src/skill_tool_test.rs`
- `crates/aion-agent/tests/project_trust_test.rs`
- `crates/aion-skills/src/executor.rs`
- `crates/aion-skills/src/shell.rs`
- `crates/aion-tools/src/lib.rs`
- `crates/aion-tools/src/tool.rs`

## Limits

- **A skill's hooks** (commands it runs at later tool calls) get text from those calls put into them. The card says so.
- **A skill that lets the agent use `Write` or `Edit`** without a question lets it write every file, as the user's own settings file can.
  Its card says so.
- **Links in a project's skills folder** are followed as before.

## Verification

See [engine-0001](../engine-0001-auto-edit-folder/PATCH.md).
