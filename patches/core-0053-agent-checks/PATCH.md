# Core-0053 · A version check leaves nothing behind

`0001-agent-checks.patch` changes the `aionui-runtime`, `aionui-ai-agent` and `aionui-app` crates of
AionCore v0.2.2. Applies after
[core-0056](../core-0056-hidden-from-agents/PATCH.md)'s first patch.

## What went wrong

When the core starts, it looks for the installed agents and asks each one for its version, with a time
limit. Two things could stay behind:

- **A thread.** On Windows, tokio reads a child's output with a blocking read on a thread of its pool. When
  the time limit passed, that read went on for as long as any program held the other end of the pipe. A
  program that never ended cost a thread for good, and the core couldn't shut its runtime down.
- **A program.** Only the started command was ended. On Windows that is often just the `cmd` around the
  real program, which ran on.

The app's tests built the same services, so each test program started the agents installed on the PC it
ran on.

## What changes

- **`Builder::output()`** in `aionui-runtime` reads the child's output with overlapped reads, which are
  cancelled when the caller stops waiting. It then also ends the command with everything it started. The new
  code is in `output.rs`. Every caller of `output()` gets it, not only the version check.
- **A command that finishes in time behaves as before:** its whole output and its exit code arrive. A time
  limit is still reported as one; no cut-off output is returned.
- **Only the server asks for versions.** `AppServices::start` runs the version checks and is called in one
  place, `main.rs`. `AppServices::from_config` and `from_config_with_backend_binary_path`, which the tests use,
  load the same list without starting a program. There, an agent whose command is found counts as available.

One new warning is logged, when a command that nobody waits for any more can't be ended. It holds the
system's error and no command line.

## Limits

- A program that has left the command's process tree is not ended. It no longer costs a thread.
- `spawn()` is unchanged. A caller that reads the pipes itself still has tokio's blocking reads.

## Verification

- **Its own tests, in the joined core on Windows:** all passed. They run a command that ends in time, one whose pipe another program
  holds longer, and one that runs out of time, which has to end with everything it started and leave no thread. Two more check that
  loading the list of agents starts no program, and that the server does ask the agents it finds for their version.
- **The crates around them:** 158 tests of the runtime library and the app library passed and 10 failed. The 10 fail without this patch too,
  in this PC's test environment.
- **Not tested:** macOS and Linux.

## Revert

Remove this folder and rebuild the core from the clean tag.
