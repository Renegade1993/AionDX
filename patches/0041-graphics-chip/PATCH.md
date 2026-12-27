# 0041 · The bell says when AionDX has lost the graphics chip while running

The window is drawn by a process of its own. When it ends, for example because Windows replaces the graphics driver, the engine starts a new one. A
new one that finds no chip draws in software until AionDX is started again, which can feel slow.

A minute after such a loss AionDX now looks at its graphics. If it drew with the chip before and draws in software now, the chat's bell has one line:

> **AionDX is drawing without your graphics chip.** It may feel slow. Restart AionDX when nothing is running to get the chip back.

The line counts as new once per run, and it goes when it's no longer true.

There is no line when AionDX drew in software from the start (a virtual machine, a remote desktop), or when the chip is switched off in
`gpu.config.json`, by the person or by AionUi's own counter, because a restart wouldn't bring it back then.

It only looks: it ends no process, restarts nothing and writes no file. Each look writes one line with `[GPU]` to the log.

## What changes

`aiondx-graphics.js` is new (`out/aiondx`). `apply.js` starts it in the main process and adds its line to the bell of patch 0009, so it runs after
0009. Built on the 2.2.2 bundle; `apply.js` stops if a place looks different.

## Verification

`node patches/0041-graphics-chip/test.js <folder with the app's out/, unpacked>`: when the line comes and goes, with a stand-in clock and engine,
and the app's own main-process part and bell as the patch leaves them.

Not tried: a real change of the graphics driver.
