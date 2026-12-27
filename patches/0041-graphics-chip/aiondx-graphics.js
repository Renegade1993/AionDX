'use strict';
// aiondx-graphics.js (patches/0041-graphics-chip): AionDX notices when it has lost the graphics chip while running, and the chat's bell says so.
//
// The window is drawn by a process of its own. When that process ends (Windows replaces the graphics driver, for example), the engine starts
// a new one, and if that one finds no chip, it draws in software until AionDX is started again. This only looks: it ends nothing and writes nothing.

const SETTLE = 15e3;   // the first reading, this long after the engine's last word about its graphics
const LOOK = 60e3;     // after a loss, once Windows is done

const TEXT = {
  title: 'AionDX is drawing without your graphics chip',
  text: 'It may feel slow. Restart AionDX when nothing is running to get the chip back.',
};

/** io: run an id for this run, status() the engine's feature list, off() switched off by the person or by AionUi's counter, after(ms, fn) a
 *  timer as {stop()}, log(text). */
function create(io) {
  let hadChip = null;   // null: not read yet
  let timer = null, slow = false;

  const chip = () => /^enabled/.test(String((io.status() || {}).gpu_compositing));
  const plan = (ms, fn) => { if (timer) timer.stop(); timer = io.after(ms, () => { timer = null; try { fn(); } catch (e) { io.log('the look at the graphics failed: ' + (e && e.message || e)); } }); };

  function first() {
    hadChip = chip();
    io.log(hadChip ? 'drawing with the graphics chip' : 'drawing in software from the start');
  }
  function look() {
    if (chip()) { slow = false; io.log('drawing with the graphics chip'); return; }
    // switched off: a restart wouldn't bring it back, so the bell doesn't say it would
    slow = !io.off();
    io.log('drawing in software since the drawing process was lost' + (slow ? '' : '; the graphics chip is switched off'));
  }

  /** The engine has news about its graphics. */
  function info() {
    if (hadChip === null) plan(SETTLE, first);
    else if (hadChip && !timer && !slow && !chip()) plan(LOOK, look);   // software without a loss being reported
  }
  /** A drawing process has ended. */
  function lost() {
    if (!hadChip) return;   // software from the start, or not read yet: then what the next one finds is the first reading
    io.log('the drawing process ended; looking at the graphics in ' + LOOK / 1000 + ' seconds');
    plan(LOOK, look);
  }
  /** The bell's line, while it is true. One id per run, so it counts as new once. */
  function notice() {
    if (slow && chip()) { slow = false; io.log('drawing with the graphics chip again'); }
    return slow ? Object.assign({ id: 'graphics:' + io.run, kind: 'graphics', conv: null, action: null }, TEXT) : null;
  }
  return { info, lost, notice };
}

let one = null;

/** gpuStatus: AionUi's own getGpuStatus, which reads gpu.config.json. */
function install(electron, gpuStatus) {
  const app = electron.app;
  one = create({
    run: Date.now(),
    status: () => app.getGPUFeatureStatus(),
    off: () => { const s = gpuStatus(); return s.userOverride === 'force-off' || s.autoDisabled === true; },
    after: (ms, fn) => { const t = setTimeout(fn, ms); t.unref(); return { stop: () => clearTimeout(t) }; },
    log: (text) => console.log('[GPU] ' + text),
  });
  app.on('gpu-info-update', () => one.info());
  app.on('child-process-gone', (_event, details) => { if (details && details.type === 'GPU') one.lost(); });
}

module.exports = { create, install, notice: () => (one ? one.notice() : null) };
