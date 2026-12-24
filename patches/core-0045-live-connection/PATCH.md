# Core-0045 · Reconnect when the window falls behind

`0001-live-connection.patch` changes the `aionui-realtime` crate on AionCore v0.2.2.
It applies to AionDX 0.28.15 (`8f3bb0f`) independently of the federation patches.

## What went wrong

After a burst of messages filled the window's queue, the server could discard individual updates
or stop sending to that window. Removing the connection from the server's list left the receiving
half of the socket open. The window still saw a connection and had no reason to reconnect.

## What changes

- Each connection can queue 4,096 outbound messages, up from 64. A full queue ends that connection
  and logs one warning when it is removed. Other windows keep receiving their own messages.
- Each socket reserves space for up to 64 MiB of text before copying a message. The charge includes
  the message being written until the write is flushed or the socket is dropped.
- After registering, the socket checks the current login again before sending or routing any data.
  A stop signal interrupts the check, which has a three-second deadline. Dropping the task also
  removes the connection. Both loops check for sign-out before each frame.
- A separate stop signal reaches the socket even when the data queue is full. The handler runs
  both halves together. When either ends it releases the other half and removes subscriptions.
- On overflow, a lost sender or a heartbeat timeout, the server requests a reconnect with close
  code 1013. The close has a one-second deadline so a stalled reader cannot hold the socket open.
  Authentication failures still use 1008, including when the data queue is full.

## Limits

An empty queue accepts one message larger than 64 MiB so it can be delivered without an endless
reconnect. The per-connection bound is therefore the larger of 64 MiB and the largest individual
event, plus protocol and queue overhead. There is no aggregate limit across connections. A frame
already in progress at sign-out can finish. This patch cannot reconstruct events the agent stream
lost before they reached storage.

## Verification

The 38 patch files applied to a clean v0.2.2 produce the tested tree
`50a4c28b8d5854cf4b35ebafd39047f96c7621f0` before branding.

1. Run `cargo test --locked -p aionui-realtime -- --test-threads=4`. The four new transport
   regressions failed on 0.28.15. With the patch, 65 unit, 5 broadcast, 21 handler and 9 manager
   tests passed (100 total).
2. The tests open loopback WebSockets. A stalled reader is closed on both ordered and broadcast
   overflow, server cleanup completes before the client reads, and a fresh connection receives
   events. An idle connection closes on removal. A slow reader receives all 2,000 events in order.
   Tests cover the byte budget, revocation during registration and between writes, cancellation,
   a stalled login lookup and an authentication failure with a full queue.
3. `cargo clippy --locked -p aionui-realtime --all-targets --no-deps -- -D warnings` and
   `cargo fmt -p aionui-realtime -- --check` passed.
4. Check the staged desktop app with six active lanes in a temporary profile. Interrupt the
   connection and verify every lane, draft and scroll position after reconnect.

## Revert

Remove this folder and rebuild the core from the clean tag.
