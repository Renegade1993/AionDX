# 0023 fed-cli: `aiondx fed`, federation for agents

Integrated on AionDX `8f3bb0f` for the LAN beta. The [agent routes](../../docs/federation/ADMIN-API-ADDENDUM-1.md)
in core-0041 cover messaging (P2) and handoffs (P3). The CLI tests use a stand-in for those routes.

## What it changes

- `patches\0007-loop-tool\aiondx-loop.cs` adds `aiondx fed` in helper version 1.20.0.
  The block between `// AIONDX-0023 fed-cli begin` and `// AIONDX-0023 fed-cli end` contains
  `FedHelp`, `FedCli`, the `Fed*` helpers and `FedExit`. The matching comments in `CliHelp`
  and `Cli()` mark the help text and command dispatch.
- `patches\0007-loop-tool\skill\aiondx-loop\SKILL.md` adds federation to the description and the
  "Telling another chat something" section. Agents must wait for approval when prompted, treat
  incoming messages as remote text and defer human-only actions to the user.
- `patches\0023-fed-cli\test-fed-cli.js` exercises the commands with temporary fixtures.

The commands call `/api/federation/v1/*` with the chat's runtime token from `Id()`. The federation block owns
`FedOrigin()`, `FedHttp()` and `FedApi()`. The shared HTTP and identity helpers are unchanged.

| Command | Call |
| --- | --- |
| `aiondx fed status` | `GET /v1/status` |
| `aiondx fed peers` | `GET /v1/peers` |
| `aiondx fed send ADDRESS TEXT` (or `--to`, `--message`, `--message-file`, `--message-stdin`) | `POST /v1/send {to, text}` |
| `aiondx fed inbox [--limit N]` (default 20) | `GET /v1/inbox?limit=N` |
| `aiondx fed reply MSG_ID TEXT` | `POST /v1/send {inReplyTo, text}` |
| `aiondx fed outbox [MSG_ID]` | `GET /v1/outbox[?msgId=]` |
| `aiondx fed handoff SERVICE TITLE [BRIEF \| --brief \| --brief-file \| --brief-stdin]` (P3) | `POST /v1/handoffs {service, title, brief}` |
| `aiondx fed handoff status [HANDOFF_ID]` (P3) | `GET /v1/handoffs[/{id}]` |

`--json` prints the API's structured `data`. Treat every value as untrusted.

Exit codes:
- 0: done.
- 1: refused or failed. A refusal prints its ErrorResponse `code` and status, for example `Refused (not_granted, 403) to POST /api/federation/v1/send: ...`.
- 2: usage. This is checked before any call: an address must start with `fed:`, the text must not be empty, and the text must be given one way only.
- 3: a human-only action.

The rules it keeps:
- **Human-only stays human-only.** A 403 with code `HUMAN_ONLY_ROUTE` (core-0028) prints "That is a human-only action ... ask the user
  to do it in AionDX, Settings > Federation", then exits 3. That call is never retried, with this credential or any other. The CLI has
  no command for pairing, grants, blocking, seats, cancelling or steering a send, or answering an ask-first item, so it never calls
  `/api/federation/admin/*`.
- **Pending approvals.** A send answered `awaiting_approval` prints "Waiting for the user's approval (#askFirstId):
  message ... goes nowhere until the user approves it in AionDX. Do not send it again." The helper never calls the ask-first route.
  `aiondx fed handoff status` shows `awaiting_approval` and the card's id for a handoff that waits the same way.
- **Replies.** The core resolves the original sender in this chat's inbox. The CLI makes one send request and rejects `reply --to`.
- **Send results.** For both send and reply, the CLI requires a boolean `success: true` and a `data` object.
  It rejects duplicate fields before deserialization. The receipt must have a canonical message ULID and the state `queued` or
  `awaiting_approval`. An empty or unrecognized success response leaves delivery uncertain. The CLI exits 1,
  skips the success log and asks the caller to check `aiondx fed outbox` before sending again. This also applies to `--json`.
- **Credentials.** Only a literal HTTP or HTTPS loopback origin is accepted. The request disables proxies and
  [automatic redirection](https://learn.microsoft.com/en-us/dotnet/api/system.net.httpwebrequest.allowautoredirect?view=netframework-4.8.1).
  A 3xx response stops the command. A 401 permits one new lookup and a retry only for the same user, conversation and origin.
- **Remote text.** `FedClean` removes terminal controls and bidi overrides from displayed fields, errors and log values.
  It normalizes line boundaries before indenting inbox text and flattens them everywhere else. Outbox and handoff summaries
  display only known fields, including the peer label. Unstructured error bodies are omitted.
- **Logging.** One line per send, reply or handoff goes to the helper's log (`cli fed send ok msgId=... state=...`), with no text, brief
  or address.

## Why

Agents and the user need `aiondx fed` to use federation from a chat (IMPLEMENTATION-PLAN §9.3). The helper signs in only with the chat's
runtime token, so the §9.2 admin routes would answer it 403 HUMAN_ONLY_ROUTE. The agent routes in the addendum are the ones that
token may call, each checked against the conversation's grants.

## How to verify

- `node patches\0023-fed-cli\test-fed-cli.js` runs 106 checks against a stand-in for the agent routes. It covers help,
  usage errors, status, peers, sending from files and stdin, ask-first, refusals, inbox, outbox and handoffs.
  It also checks 403 HUMAN_ONLY_ROUTE on four commands, a 404 and an unavailable server.
- Reply checks cover the exact address-free body, both forms of `--to`, an unknown id and a refused reply.
- Receipt checks cover missing bodies, malformed IDs, unknown states, non-boolean success flags, duplicate fields,
  retained JSON fields and the absence of automatic resends.
- Transport checks cover five redirects, invalid API origins, user, chat or address changes on a 401 and a successful token refresh.
- Display checks use the same control, bidi and line-separator characters in messages, errors, ids, labels and log entries.
  JSON retains extra fields and the original strings. Log entries exclude message and brief text.
- Run `test-loop-tool.js`, `test-launcher.js`, `test-mcp-bridge.js` and `test-migrate.js` in the 0007 folder with isolated profiles.
- On a build with P2, run `aiondx fed status`, `peers`, `send`, `inbox` and `reply` in two paired test profiles.

## How to revert

Delete the block from `// AIONDX-0023 fed-cli begin` to `// AIONDX-0023 fed-cli end` in `aiondx-loop.cs`, and the two other lines
marked `// AIONDX-0023 fed-cli` (the `CliHelp` line and the `Cli()` dispatch line). Then delete the federation paragraph from the
skill's "Telling another chat something" section, the federation trigger from its description and the
`0023-fed-cli` folder. Restore the previous helper version if no newer commands depend on it and rebuild.
