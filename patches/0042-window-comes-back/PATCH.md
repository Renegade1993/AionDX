# 0042 · The core starts once the window's engine is up

When the page in AionDX's window crashes, AionDX is told and loads it again. On Windows a program that is started at the same moment as a page's process
can keep AionDX from being told. Electron 45 starts a page process ahead of the window, about when AionDX starts its core, so the two are kept apart.

The core waits until the engine's first processes are up: drawing, network and that early page process. It never waits longer than five seconds. When
AionDX is closed during the wait, no core is started any more.

The wait sits at the one place that starts the core, so it also counts when the core is started again after a crash. The engine is usually up by then, and
nothing is waited for. The log has one line with the time, and says so if the wait ended without the engine being up.

## What changes

`aiondx-engine.js` is new (`out/aiondx`). `apply.js` puts the wait in front of the core's start in the main process, and lets a stop count while nothing
runs yet. Built on the 2.2.2 bundle; `apply.js` stops if a place looks different.

## Known limits

- Only the start of the core waits. AionDX starts other programs while it runs, for example its own set-up at the start or a sign-in. If one of them meets a
  new page process at the same moment, a crash of that page can still go unnoticed while that program runs.
- The same is true when the core is started again in the moment in which a page is loaded into a new process.
- If the engine isn't up after five seconds, the core starts anyway. If only the early page process is missing, the core starts one second after drawing and
  network are up. A page process that comes later than that isn't covered.
- A window that is dead for this reason can't be brought back by loading its page again; AionDX has to be restarted.

## Verification

`node patches/0042-window-comes-back/test.js <folder with the app's out/, unpacked>`: when the core may start, with a stand-in clock and engine, and the app's
own start and stop of the core as the patch leaves them.
