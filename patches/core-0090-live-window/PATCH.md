# Core-0090 · A window's connection ends when the engine drops it

`0001-live-window.patch` goes on AionCore v0.2.2 after core-0068/0002. The page's half is [0027-live-connection](../0027-live-connection/PATCH.md).

## What went wrong

On December 22nd, 27th and 31st, 2026 the window showed nothing new for hours, until a restart or Ctrl+R. The engine had dropped the window's
connection because too much was waiting for it, and logged "websocket connection closed". Windows still showed the connection as established on
both ends, so the window never reconnected.

mio 1.2.0 opens its listener with `socket()`, and connections taken in through it can be inherited. Every program the engine starts with pipes
(Claude Code, Codex, a tool server) got its own copy of the window's connection. When the engine closed its copy, Windows kept the connection
open until the last of those programs had ended. mio 1.2.6 asks for sockets that aren't inherited.

core-0039 and core-0045 closed the connection correctly. Their tests start no program, so they never showed this.

## What changes

- `Cargo.lock`: mio 1.2.0 becomes 1.2.6. Nothing else in the file moves.
- The engine answers a window's `ping` with `pong`. The window asks when it has heard nothing for 30 seconds.
- The line in the log when a connection is dropped says how many messages and bytes were waiting, and how long ago the window was last heard.
- A teammate's message that arrives in a running turn no longer says "nothing was stopped". The user could stop the turn before it was read.
- A team's message for an agent that is in a turn it began by itself (from its own queue, or after a background task) joins that turn. It waited
  for the turn's end before, which could be many minutes. Commands, and texts that need leave to be sent, still wait.

## Limits

- A program that was started by an older engine keeps its copies until it ends. Installing this version ends them all.
- A message that joins a turn goes the way of every other message sent mid-turn: if the agent's process dies before it reads it, it isn't sent again.

## Verification

- `cargo test --locked -p aionui-realtime`: 102 tests. `a_program_started_meanwhile_does_not_keep_a_dropped_connection_open` fails with mio 1.2.0
  ("the started program kept the connection open") and passes with 1.2.6.
- `tools/test-live-dead-line.js` on the staged app: a real agent runs, the page stands still while more than 4,096 updates arrive, and the window is live again by itself.

## Revert

Remove this folder and its line in `core-order.txt`, and rebuild. The page's question then gets an error for an answer, which it takes as a sign of life.
