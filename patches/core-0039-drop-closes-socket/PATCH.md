# core-0039: a window that falls behind reconnects instead of going silent

Written December 22nd, 2026. Built against AionCore v0.2.2 with core-0001 to core-0038.

## The fault

When a connection's outbound queue filled on an ordered stream, the manager logged "closing connection to force resync" and removed the
client. That only ended the send task: the socket stayed open, because the handler waited for the client to close it. The page saw an open
connection that carried nothing more. On December 22nd a window that fell behind at 10:54 showed nothing new until a restart at 20:02.

## What it does

The connection ends when either task ends, and a client the manager drops gets a close frame (1013, "try again later"). AionUi's page
reconnects on any code but 1008. Patch 0027 makes each open chat reload its messages when it does.

## Verify

`tools\core-unit-tests.ps1 -Crates aiondx-realtime -Integration` (`a_dropped_client_is_told_and_its_socket_closes`).

## Revert

Remove this folder and build AionCore again.
