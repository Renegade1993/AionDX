# Engine-0007 · An MCP server gets the variables of its own entry

`0001-mcp-variables.patch` changes the engine of Aion CLI. Applies after [engine-0006](../engine-0006-always-covers/PATCH.md).

## What changes

- The variables AionDX gives a chat's agent go to its shell tool and its hooks. An MCP server gets those that stand in its own entry.

## Files changed

- `crates/aion-agent/src/bootstrap.rs`
- `crates/aion-agent/src/bootstrap_test.rs`
- `crates/aion-agent/tests/runtime_env_test.rs`

## Limits

- An MCP server still has the variables AionDX itself was started with, such as `PATH`, and any you have set in Windows yourself.
- A server that needs one of the chat's variables needs it in its entry.
- With Aion CLI, the Loop's own MCP server no longer finds its chat. The `aiondx loop` commands keep working.
- This is about Aion CLI. Other agents start their MCP servers themselves.

## Verification

- `runtime_env_test.rs` runs a whole agent with two stand-in servers, a hook and a shell command, which write down the names of their
  variables.
- All tests of the two parts that start MCP servers (`aion-agent`, `aion-mcp`): 784 passed, none failed. The engine's other parts are
  unchanged; for them see [engine-0001](../engine-0001-auto-edit-folder/PATCH.md).
