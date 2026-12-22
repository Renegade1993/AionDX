# core-0038: long chats open and scroll back without reading their whole history

Written December 22nd, 2026. Built against AionCore v0.2.2 with core-0001 to core-0037.

## The faults

1. The side rail's outline (`GET /api/conversations/{id}/anchors`, core-0009) walked every message of the chat, tool output included, to
   find the text ones. In a chat of 73,000 rows that was 100 MB and up to 189 s. A team page asks once per lane, and a browser opens only six
   connections to one server, so the other requests waited behind them.
2. Every page of older or newer messages used `created_at < ? OR (created_at = ? AND id < ?)`. SQLite answers that with a multi-index OR
   and a temporary sort, reading all the older history for each page: 857 ms a page near the newest end of the same chat.

## What it does

- The outline reads only the visible text rows (`list_anchor_messages`): about 1 s for the chat above.
- The cursor condition is written `created_at <= ? AND (created_at < ? OR id < ?)`, which SQLite answers by seeking the index: 3 to 7 ms a
  page at any depth.

## Verify

`tools\core-unit-tests.ps1 -Crates aiondx-db,aiondx-conversation -Integration` (`anchor_messages_are_the_visible_text_of_both_sides_in_order`,
the paging tests in `conversation_repository.rs`).

## Revert

Remove this folder and build AionCore again.
