# core-0086: CodeBuddy runs its commands itself

ACP lets an agent hand its commands to the program it runs in (`terminal/create`). AionCore offers that to every ACP agent. CodeBuddy runs its commands itself, so AionCore doesn't offer it to CodeBuddy.

## What it does

- **No offer:** in the `initialize` request to CodeBuddy, `clientCapabilities.terminal` is `false`. Everything else in the request is the same as for every agent.
- **No run:** a `terminal/create` from CodeBuddy is answered with "method not found" (-32601). Nothing starts, and the turn goes on.
- **Every other agent** keeps the offer. A `terminal/create` counts once the agent has answered `initialize`.

## How CodeBuddy is recognised

| By | For | Where it comes from |
|---|---|---|
| its backend name, `codebuddy` | offer and refusal | the agent's catalog row |
| what is started: a part of the program or of an argument that begins with `codebuddy`, or the program `cbc` | offer and refusal; also for an agent someone added themselves, and for the check of such an agent | `bin` in the package.json of `@tencent-ai/codebuddy-code` 2.147.0 |
| its answer to `initialize`: a name with "CodeBuddy" in it, or the two ways to sign in `iOA` and `selfhosted` together | refusal only, because the answer comes after the offer | read in the same package; 2.147.0 gives no name |

An agent that is started under another name and gives another answer isn't recognised. The answer was read in 2.147.0; a later version can give another one.

## Files

| File | Change |
|---|---|
| `aionui-ai-agent/src/protocol/run_offer.rs` | new: the rule, and the gate of a connection |
| `aionui-ai-agent/src/protocol/run_offer_tests.rs` | new: the tests with a stand-in agent |
| `aionui-ai-agent/src/protocol/acp.rs` | `initialize` and `terminal/create` ask the rule; `connect` takes any pipe, so that a test can be the agent |
| `aionui-ai-agent/src/manager/acp/agent.rs`, `protocol/custom_agent_probe.rs` | say which agent it is |

Log: a refused request writes one line at `warn`, without the command.

## Checked

On Windows, on top of core-0083 `a9b95811`:

- **All tests of `aionui-ai-agent`:** 1130 passed, 12 ignored, 1 failed. The failed one is `terminal::tests::default_cwd_applies_when_agent_sends_none`, known from before this change: `pwd` prints the folder in another spelling there than the test expects.
- **The seven tests for this change** are among the passed ones: the request without the offer, the ways CodeBuddy is recognised, and with a stand-in agent that asks for `terminal/create` all the same: refused, nothing starts, two turns end normally. Another agent keeps the offer, and its command runs.
- **Counter-check:** with the refusal taken out, four of the seven fail; with the offer given back as well, five.
- **Clippy** for this crate alone (`--no-deps`, `-D warnings`): clean.

**Not tried:** the real CodeBuddy. That it runs its commands itself without the offer was read in its package (2.147.0), not seen.
