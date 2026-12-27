# Core-0074 · Newer libraries and Node.js 24.24.0

## Libraries

`Cargo.lock` takes newer versions, among them serde_json 1.0.157 and rustls 0.23.47, with what belongs to them.

## Node.js

- The managed Node.js is 24.24.0. This core and the app's bundled folder `node-v24.24.0-win-x64` belong together and ship together.

## Verification

- `aionui-federation`: `json_in_json_is_read_one_level_deep`
- `aionui-runtime`: `managed_runtime_official_source_uses_nodejs_org`, `managed_node_contract_uses_runtime_key_and_exported_root`

Both in `aionui-runtime` name the version in what they expect.

## Revert

Take the patch out of `core-order.txt` and rebuild. Nothing is stored in a new
form. The app's bundled Node.js folder has to go back with it. The copy in `node-v24.24.0-win-x64` in the user's runtime folder stays and only takes space.
