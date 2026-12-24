# Core-0060 · The npx repair clears only an entry of the npm cache in use

`0001-npx-repair.patch`. Target: AionCore v0.2.2. It stands on its own and needs no other AionDX patch.

## What it does

When an agent that starts through `npx` can't start because its folder in npm's cache is damaged, the core clears that folder and starts
the agent once more. It works out which folder that is from the agent's command, as npm does. That stays as it was.

When there's no such folder, the core looks for one in the error text of the failed start. It clears that one only if all of this is true:

- Its name after `_npx` is exactly 16 hexadecimal digits, as npm names them.
- The path is absolute and has no `.` or `..` in it.
- It lies directly in the `_npx` folder of the npm cache the command uses. That's the command's own `npm_config_cache`, otherwise npm's
  default folder: `npm-cache` in the local app data on Windows, `.npm` in the home folder elsewhere.

Otherwise nothing is cleared, and the failed start is reported as it is. The path that is cleared is put together from the cache's folder
and the 16 digits; the text is only compared with it.

## Limits

A cache folder set in another way, for example with `--cache` in the command or in an `.npmrc` file, isn't looked up. Then nothing is
cleared from the error text. The same goes for a cache path with a space in it, as the path in the error text is read only up to the space.

## Storage and log

Nothing new is stored. There is one new log line, a warning with the path that wasn't cleared.
