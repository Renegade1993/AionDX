# 0028-upstream-fixes: AionUi's own fixes made after 2.2.2

Written December 22nd, 2026. AionUi's main branch had four user-facing fixes after v2.2.2 (September 9th) and no release with them.

Files: `apply.js`, `test.js`. Applied by `tools\build-release.ps1` and `tools\do_patch.ps1` with the other bundle patches.

| Upstream commit | What it fixes |
|---|---|
| 799b828eb (#4206) | Enter that confirms an input-method candidate no longer sends the message |
| d1b844dc2 (#4361) | On a touch screen Enter adds a line; the send button sends |
| b8f0923ad (#4321) | Copying still works when the browser's clipboard refuses |
| e59b0c1d1 (#4186) | A chat opened while its agent runs lists the agent's slash commands |

Not carried: #4365 (masking keys in `ApiKeyManager.getStatus`; the shipped app never calls it), #4237 (`<kbd>` rendering), #4231
(Codex workspaces path; not looked into yet).

Revert: leave it out of the lists in the two scripts. Drop it when AionDX moves to an AionUi release that has these.
