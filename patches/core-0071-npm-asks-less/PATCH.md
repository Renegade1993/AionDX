# Core-0071 · Installing an agent asks npm only for the package

Some agents come as npm packages, and AionDX installs them with npm in a folder of its own.

## What it changes

For this install, npm's two extra questions are switched off: the check of the package list for known security holes (`npm_config_audit`) and the
look for a newer npm (`npm_config_update_notifier`). AionDX doesn't show the answers to either of them. npm still asks its registry for the
package and what belongs to it, and loads them from there.

- If an agent's own settings in AionDX name one of the two, that value counts.
- The agent itself doesn't get these settings. When it runs npm in a project, npm works as the user has set it up.

## Limits

It's only about the install of agents that come as npm packages. A user who wants the check can run `npm audit` in a project as before.

## Verification

`an_install_asks_nothing_beside_the_package_and_the_agent_keeps_its_npm` in `npm_start_test.rs` (aionui-runtime, on Windows). A stand-in for npx
writes down the settings it gets: both off, an agent's own value kept, and neither of them handed to the agent.

## Revert

Take the patch out of `core-order.txt` and rebuild. Nothing is stored in a new form.
