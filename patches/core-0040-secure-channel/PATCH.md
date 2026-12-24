# core-0040: the mobile bridge's secure channel becomes a shared crate

Patch: `0001-secure-channel.patch`. Applies after core-0036, before `tools\brand-names.js`. Target: AionCore v0.2.2.

Federation needs the bridge's channel pieces: the protocol crypto, the private-peer filter, the sealing of secrets by Windows and the
replay window. They move into a crate of their own, `crates/aionui-secure-channel`. Federation and the bridge each build on it with
their own keys, database, listener and routes, so a phone's trust and a PC's trust stay apart.

`aionui-mobile` keeps the old module paths through re-exports. The shared crate contains `crypto.rs`,
`peer_filter.rs`, `protect.rs` and `replay.rs`. The mobile bridge still owns its host key, pairing
records, handshake sessions, audit log and response cache. Pairing a PC gives it no phone credentials.

## Verify

Run `tools\core-unit-tests.ps1 -Crates aiondx-secure-channel,aiondx-mobile`. Include the vector,
facade route and protocol tests. Five previous mobile unit tests moved into the shared crate.

On the development revision `6e301f0a`, the shared crate passed 8 unit and 5 vector tests. The bridge
passed 131 unit, 21 facade route, 7 protocol and 5 vector tests. Repeat on the assembled build and
verify pairing, handshake, replay handling and revocation using a disposable mobile bridge profile.

## Revert

Remove this patch and the federation patches that depend on it. Rebuild from a clean checkout to
restore the mobile bridge's original modules.
