# Engine-0004 · Stop ends sub-agents and commands

`0001-stop-and-sub-agents.patch` changes the engine of Aion CLI. Applies after
[engine-0003](../engine-0003-project-includes/PATCH.md).

## What changes

**Stop**

- Stop also ends the agents a chat's agent has started itself (its sub-agents), and the programs their commands and its own commands
  started. Before, both could go on working.
- After a stopped call to an MCP server, the next call gets its own answer, not the late one of the call before.

**Sub-agents**

- A sub-agent can't ask the user anything. So an agent only starts one in the mode that approves everything. In the other modes the call
  is refused, and the agent is told to do the work itself.
- Switching from that mode to one that asks ends the sub-agents that are at work.

## Files changed

- `Cargo.lock`
- `crates/aion-agent/src/orchestration.rs`
- `crates/aion-agent/src/orchestration_test.rs`
- `crates/aion-agent/src/skill_tool.rs`
- `crates/aion-agent/src/skill_tool_test.rs`
- `crates/aion-agent/src/spawn_tool.rs`
- `crates/aion-agent/src/spawner.rs`
- `crates/aion-agent/tests/stop_and_ask_test.rs` (new)
- `crates/aion-mcp/Cargo.toml`
- `crates/aion-mcp/src/manager.rs`
- `crates/aion-mcp/src/manager_test.rs`
- `crates/aion-mcp/src/transport/stdio.rs`
- `crates/aion-mcp/tests/stdio_stop_test.rs` (new)
- `crates/aion-process/src/runner.rs`
- `crates/aion-process/src/runner_test.rs`
- `crates/aion-protocol/src/approval.rs`
- `crates/aion-tools/Cargo.toml`
- `crates/aion-tools/src/grep.rs`
- `crates/aion-tools/src/tool.rs`
- `crates/aion-tools/tests/grep_stop_test.rs` (new)

## Limits

- **The core is ended by force** (in the Task Manager, for example): on Windows, a program that a running command had started goes on.
- **What a finished command left in the background** goes on after a stop, as before.
- **A call to an MCP server** that was stopped can go on at the server. The chat only stops waiting for it.

## Verification

See [engine-0001](../engine-0001-auto-edit-folder/PATCH.md).
