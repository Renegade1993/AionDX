#!/usr/bin/env node
/**
 * apply.js - patch 0009's build step: the AionDX mark in place of AionUi's, everywhere the app
 * draws it. Run by tools\do_patch.ps1 on the extracted asar:
 *
 *   node patches\0009-identity\apply.js <extracted asar dir>
 *
 * What it changes:
 *   out/renderer/assets/app-*.png          the in-app logo (exactly one file, replaced in place)
 *   out/renderer/pwa/icon-{180,192,512}.png and public/pwa/...   WebUI favicon and install icons
 *   out/aiondx/app.png                     new: the 256 px mark the main process loads
 *   out/renderer/aiondx-mark.svg           new: the mark, for the sidebar's top left
 *   out/renderer/assets/index-*.js         the sidebar's top-left logo (an inline SVG drawn on a black
 *                                          tile, Layout.tsx) becomes the mark, and the name beside it
 *                                          "AionDX" (a request of 2026-09-25)
 *   out/main/index.js                      the window icon (production had none, so Windows showed
 *                                          AionUi.exe's), the tray icon and the notification icon; and at
 *                                          start, AionDX's bin folder first on PATH and the installer's
 *                                          per-user half run again (2026-09-26)
 *   out/renderer/index.html                aiondx-themes.js, and AionUi's Opening guide marked seen (the
 *                                          Welcome screen replaces it)
 *   out/main/index.js, out/preload/index.js  the one-click setup: the main process runs the setup skill's
 *                                          survey.js and apply.js as Node for the Welcome screen, which reaches
 *                                          it as window.aiondxSetup (2026-09-26)
 *
 * Same rule as 0003 and 0006: every anchor must match its expected count on an unpatched tree
 * (or show its done-marker on a patched one), or nothing is written.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ext = process.argv[2];
if (!ext || !fs.existsSync(path.join(ext, 'out', 'main', 'index.js'))) {
  console.error('usage: node apply.js <extracted asar dir>');
  process.exit(2);
}
const PNG = (size) => path.join(__dirname, 'icon', 'png', `aiondx-${size}.png`);
for (const s of [180, 192, 256, 512, 1024]) {
  if (!fs.existsSync(PNG(s))) { console.error(`0009: missing ${PNG(s)}; run render-icons.js first`); process.exit(2); }
}

const HELPER_BEGIN = '/* AIONDX-0009 BEGIN';
const HELPER_END = '/* AIONDX-0009 END */';
const HELPER = `${HELPER_BEGIN}: the AionDX mark (patches/0009-identity). Loaded from the asar by buffer. */
function __aiondxIcon(name) {
  try {
    const img = require$$0$2.nativeImage.createFromBuffer(fs__namespace.readFileSync(path__namespace.join(__dirname, "..", "aiondx", name)));
    return img.isEmpty() ? void 0 : img;
  } catch {
    return void 0;
  }
}
/** Notifications take a file path: copy the mark out of the asar into userData once. */
function __aiondxIconFile(name) {
  try {
    const src = fs__namespace.readFileSync(path__namespace.join(__dirname, "..", "aiondx", name));
    const dst = path__namespace.join(require$$0$2.app.getPath("userData"), "aiondx-" + name);
    if (!fs__namespace.existsSync(dst) || fs__namespace.statSync(dst).size !== src.length) fs__namespace.writeFileSync(dst, src);
    return dst;
  } catch {
    return void 0;
  }
}
/** At start, before anything else runs:
 *  - AionDX's own programs first on PATH for everything AionUi starts (AionCore, and through it every
 *    agent), so an agent finds "aiondx", and AionCore's Antigravity turns reach the sign-in wrapper
 *    before Google's own agy, whatever order the user's PATH has.
 *  - In the standalone AionDX (the app carries resources\aiondx), AionUi's updater is off: it would
 *    fetch stock AionUi, which is not this app (AIONUI_DISABLE_AUTO_UPDATE, AionUi's own switch), and
 *    the app's per-user setup, resources\aiondx\bin\aiondx.exe activate, runs again, so a second
 *    Windows account, or skills an AionCore update rebuilt, come back by themselves. It is killed after
 *    90 s; AIONDX_NO_ACTIVATE=1 skips it (tests). */
(function __aiondxStart() {
  try {
    const bin = process.env.LOCALAPPDATA ? path__namespace.join(process.env.LOCALAPPDATA, "AionDX", "bin") : "";
    if (bin && fs__namespace.existsSync(bin)) {
      const same = (p) => { try { return path__namespace.resolve(p).toLowerCase() === path__namespace.resolve(bin).toLowerCase(); } catch { return false; } };
      process.env.PATH = [bin].concat(String(process.env.PATH || "").split(";").filter((p) => p && !same(p))).join(";");
    }
  } catch {}
  // Node.js for a PC without it (2026-09-26, a tester's install: AionUi's browser tool runs npx). The standalone
  // AionDX carries Node's own build where AionCore takes a bundled copy (managed-resources\\node\\node-v*-win-x64);
  // when no node.exe is on PATH, that folder goes on the end of it, so npx-based MCP servers and the Claude launcher
  // work. A PC with its own Node keeps using it.
  try {
    const dirs = String(process.env.PATH || "").split(";").map((d) => d.trim().replace(/^"|"$/g, "")).filter((d) => path__namespace.parse(d).root.length > 2);
    const hasNode = dirs.some((d) => { try { return fs__namespace.existsSync(path__namespace.join(d, "node.exe")); } catch { return false; } });
    const base = process.resourcesPath ? path__namespace.join(process.resourcesPath, "bundled-aioncore", "win32-x64", "managed-resources", "node") : "";
    if (!hasNode && base && fs__namespace.existsSync(base)) {
      const found = fs__namespace.readdirSync(base).filter((n) => /^node-v[0-9.]+-win-x64$/.test(n) && fs__namespace.existsSync(path__namespace.join(base, n, "node.exe"))).sort().pop();
      if (found) process.env.PATH = String(process.env.PATH || "").replace(/;+$/, "") + ";" + path__namespace.join(base, found);
    }
  } catch {}
  try {
    const own = process.resourcesPath ? path__namespace.join(process.resourcesPath, "aiondx") : "";
    if (!own || !fs__namespace.existsSync(path__namespace.join(own, "release.json"))) return;
    process.env.AIONUI_DISABLE_AUTO_UPDATE = "1";
    const act = path__namespace.join(own, "bin", "aiondx.exe");
    if (process.env.AIONDX_NO_ACTIVATE === "1" || !fs__namespace.existsSync(act)) return;
    // A second start of the app quits (it hands over to the first), but this module still runs to here.
    if (typeof require$$0$2.app.hasSingleInstanceLock === "function" && !require$$0$2.app.hasSingleInstanceLock()) return;
    const child = require("child_process").spawn(act, ["activate", "--quiet", "--from", "aionui-start"], { windowsHide: true, stdio: "ignore" });
    const timer = setTimeout(() => { try { child.kill(); } catch {} }, 90000);
    if (timer.unref) timer.unref();
    // Every agent's model picker current (a request of 2026-10-11): once the per-user setup has put the programs in place, and again every
    // twelve hours while AionDX runs, aiondx-model-refresh.js asks each agent's CLI what it offers and rewrites the stored pickers. It runs
    // on the Node.js AionDX ships (it reads AionCore's database with node:sqlite), hidden, and ends itself within four minutes.
    // AIONDX_NO_REFRESH=1 skips it (tests).
    const refresh = (quick, atStart) => {
      try {
        if (process.env.AIONDX_NO_REFRESH === "1") return;
        // AionDX's own bin folder, or %APPDATA%\\npm where a developer's layout keeps the Claude launcher and its scripts.
        const ownBin = process.env.LOCALAPPDATA ? path__namespace.join(process.env.LOCALAPPDATA, "AionDX", "bin") : "";
        const npmDir = process.env.APPDATA ? path__namespace.join(process.env.APPDATA, "npm") : "";
        const script = [ownBin, npmDir].map((d) => d ? path__namespace.join(d, "aiondx-model-refresh.js") : "").find((f) => f && fs__namespace.existsSync(f));
        if (!script) return;
        const base = path__namespace.join(process.resourcesPath, "bundled-aioncore", "win32-x64", "managed-resources", "node");
        const found = fs__namespace.existsSync(base) ? fs__namespace.readdirSync(base).filter((n) => /^node-v[0-9.]+-win-x64$/.test(n) && fs__namespace.existsSync(path__namespace.join(base, n, "node.exe"))).sort().pop() : null;
        const node = found ? path__namespace.join(base, found, "node.exe") : "node";
        // --at-start: no database upkeep in this run (AionCore is opening the same database; 2026-11-13 a 6 s write lock made its first
        // start fail with "database is locked"). The upkeep runs in the 15-minute run.
        const r = require("child_process").spawn(node, quick ? [script, "--quick", "--no-update"] : [script].concat(atStart ? ["--at-start"] : []), { windowsHide: true, stdio: "ignore", detached: true });
        r.on("error", () => {});
        r.unref();
      } catch {}
    };
    // Often, and within five minutes of an account's model catalog changing (a request of 2026-11-09: "Fable 5.2 didn't get
    // auto-loaded into the interface....fix this systemically"). The catalog (aiondx-models.json in each Claude config folder) is rewritten
    // by the Claude launcher when a chat starts; Fable 5.2 reached it at 14:22 on November 9th, but the pickers were rewritten only at start
    // and every twelve hours, so the new model waited half a day. A run that finds nothing new writes nothing.
    // Every 15 minutes: AionCore also rewrites a Claude picker from the live session whenever a chat starts, and on November 9th that
    // session's list lacked the Fable models the catalog has (cause not found), so a start could drop them until the next run.
    // The 15-minute run is --quick: it launches no Claude Code unless a picker lacks a model its account catalog lists; the full run is at the start and every 12 hours.
    const every = setInterval(() => refresh(true), 15 * 60000);
    if (every.unref) every.unref();
    const full = setInterval(() => refresh(false), 12 * 3600000);
    if (full.unref) full.unref();
    const catalogStamp = () => {
      try {
        const profile = process.env.APPDATA ? path__namespace.resolve(process.env.APPDATA, "..", "..") : "";
        if (!profile) return "";
        return fs__namespace.readdirSync(profile).filter((n) => /^\.claude(-[A-Za-z0-9_]+)?$/.test(n))
          .map((n) => { try { return n + ":" + fs__namespace.statSync(path__namespace.join(profile, n, "aiondx-models.json")).mtimeMs; } catch { return n + ":0"; } }).join("|");
      } catch { return ""; }
    };
    let lastStamp = catalogStamp();
    const watch = setInterval(() => { const s = catalogStamp(); if (s && s !== lastStamp) { lastStamp = s; refresh(true); } }, 300000);
    if (watch.unref) watch.unref();
    child.on("error", () => { clearTimeout(timer); refresh(false, true); });
    child.on("exit", () => { clearTimeout(timer); refresh(false, true); });
  } catch {}
})();
/** Right-click (a request of 2026-09-26, widened 2026-10-20): Cut, Copy, Paste and Select all in a text box, Copy on selected text, spelling
 *  suggestions, and Copy link / Open link in browser / Copy image / Open image location. The work is aiondx-menu.js (patches/0009-identity); it
 *  asks the page where a picture's file is. Electron asks for this menu only when the page did not handle the right-click itself, so AionUi's own
 *  right-click menus (the file tree, say) are untouched. */
(function __aiondxContextMenu() {
  try {
    require(path__namespace.join(__dirname, "..", "aiondx", "aiondx-menu.js")).install(require$$0$2);
  } catch {}
})();
/** What a page in AionDX's windows may load and where it may go: no file from another PC, and no foreign page in AionDX's own windows. The work
 *  is aiondx-window-guard.js (patches/0009-identity). */
const aiondxWindowGuard = (function __aiondxWindowGuard() {
  try {
    const ownPage = require("node:url").pathToFileURL(path__namespace.join(__dirname, "..", "renderer", "index.html")).href;
    return require(path__namespace.join(__dirname, "..", "aiondx", "aiondx-window-guard.js")).install(require$$0$2, ownPage);
  } catch (e) { console.error("[AionDX] the window guard could not start", e); return null; }
})();
/** The system's file dialogs open where the last one was used: aiondx-dialogs.js (patches/0009-identity). */
(function __aiondxDialogs() {
  try {
    require(path__namespace.join(__dirname, "..", "aiondx", "aiondx-dialogs.js")).install(require$$0$2);
  } catch (e) { console.error("[AionDX] file dialogs won't remember their folder", e); }
})();
/** Claude Docs inside AionDX (R-110): a Claude Doc link opens in a pane beside the chat, with its own remembered claude.ai sign-in.
 *  The work is aiondx-docs.js (patches/0009-identity); the renderer draws the pane's frame and asks through the preload's aiondxDocs. */
(function __aiondxDocsPane() {
  try {
    require(path__namespace.join(__dirname, "..", "aiondx", "aiondx-docs.js")).install(require$$0$2);
  } catch {}
})();
/** The chat's notification bell (R-112): notices whose condition is checked each time (Claude Docs needs a sign-in, an agent started before
 *  Docs or a sign-in and needs a reconnect). The work is aiondx-notices.js (patches/0009-identity); nothing here restarts an agent. */
(function __aiondxNotices() {
  try {
    require(path__namespace.join(__dirname, "..", "aiondx", "aiondx-notices.js")).install(require$$0$2);
  } catch {}
})();
/** "+ Add account" on the new-chat page (R-119): a Claude account signed in to its own folder, the key it saved checked, then added to the
 *  launcher's accounts. The work is aiondx-accounts.js (patches/0009-identity); no key ever reaches the page. */
(function __aiondxAccounts() {
  try {
    require(path__namespace.join(__dirname, "..", "aiondx", "aiondx-accounts.js")).install(require$$0$2);
  } catch {}
})();
/** Timers on time while the window is minimized: aiondx-wake.js (patches/0009-identity) calls into the page, which runs what is due. */
(function __aiondxWake() {
  try {
    require(path__namespace.join(__dirname, "..", "aiondx", "aiondx-wake.js")).install(require$$0$2);
  } catch {}
})();
/** The browser connector (patches/0026-browser-connector): a browser extension pairs with AionDX, agents use it through aiondx browser. */
(function __aiondxBrowser() {
  try {
    require(path__namespace.join(__dirname, "..", "aiondx", "aiondx-browser-main.js")).install(require$$0$2);
  } catch {}
})();
/** DX Docs (R-121): AionDX's own living documents in the chat's right-hand sidebar. The work is aiondx-dxdocs-main.js with the engine
 *  dxdocs.js (patches/0009-identity); the page draws the sidebar and asks through the preload's aiondxDx. */
(function __aiondxDxDocs() {
  try {
    require(path__namespace.join(__dirname, "..", "aiondx", "aiondx-dxdocs-main.js")).install(require$$0$2);
  } catch {}
})();
/** Chats, teams and groups kept where the user chooses (R-130). The work is aiondx-places-main.js with the mover aiondx-place-move.js
 *  (patches/0016-data-move, in resources/aiondx/bin); the page asks through the preload's aiondxPlaces. */
(function __aiondxPlaces() {
  try {
    require(path__namespace.join(__dirname, "..", "aiondx", "aiondx-places-main.js")).install(require$$0$2);
  } catch {}
})();
/** A chat's skills for the Skills panel (R-128): aiondx-skills-main.js; the page asks through the preload's aiondxSkills. */
(function __aiondxSkills() {
  try {
    require(path__namespace.join(__dirname, "..", "aiondx", "aiondx-skills-main.js")).install(require$$0$2);
  } catch {}
})();
/** The one-click setup (a request of 2026-09-26). The Welcome screen
 *  asks for it through the preload's aiondxSetup. The setup skill's survey.js and apply.js run in a child of this
 *  process as Node (Electron's own runtime, ELECTRON_RUN_AS_NODE), so no Node.js install and no agent are needed.
 *  An import may use only the survey this process made last, and apply.js checks every item of the plan against
 *  it. AIONDX_SETUP_TEST_HOME points both at a made-up home folder (the smoke test). Each run is killed at 150 s. */
(function __aiondxSetup() {
  try {
    const electron = require$$0$2;
    const cp = require("child_process");
    let lastSurvey = null;
    const skillDir = () => {
      const dirs = [];
      if (process.resourcesPath) dirs.push(path__namespace.join(process.resourcesPath, "aiondx", "skills", "aiondx-setup"));
      try { dirs.push(path__namespace.join(electron.app.getPath("userData"), "aionui", "builtin-skills", "auto-inject", "aiondx-setup")); } catch {}
      return dirs.find((d) => fs__namespace.existsSync(path__namespace.join(d, "scripts", "apply.js"))) || null;
    };
    const runScript = (script, argv) => new Promise((resolve) => {
      let child;
      try {
        child = cp.fork(script, argv, { silent: true, windowsHide: true, env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: "1" }) });
      } catch (e) { resolve({ code: -1, out: "", err: String(e && e.message || e) }); return; }
      let out = "", err = "";
      child.stdout.on("data", (d) => { out += d; });
      child.stderr.on("data", (d) => { err += d; });
      const timer = setTimeout(() => { try { child.kill(); } catch {} }, 150000);
      child.on("error", (e) => { clearTimeout(timer); resolve({ code: -1, out, err: err + String(e && e.message || e) }); });
      child.on("exit", (code) => { clearTimeout(timer); resolve({ code, out, err }); });
    });
    electron.ipcMain.handle("aiondx:setup", async (_event, req) => {
      try {
        const op = req && req.op;
        const dir = skillDir();
        if (!dir) return { ok: false, error: "AionDX's setup files (the aiondx-setup skill) are not installed." };
        const home = process.env.AIONDX_SETUP_TEST_HOME || "";
        const homeArgs = home ? ["--home", home] : [];
        const work = path__namespace.join(electron.app.getPath("temp"), "aiondx-setup");
        fs__namespace.mkdirSync(work, { recursive: true });
        if (op === "scan") {
          const file = path__namespace.join(work, "survey-" + Date.now() + ".json");
          const r = await runScript(path__namespace.join(dir, "scripts", "survey.js"), ["--json", "--out", file].concat(homeArgs));
          if (r.code !== 0 || !fs__namespace.existsSync(file)) return { ok: false, error: String(r.err || r.out || "exit " + r.code).slice(-2000) };
          lastSurvey = file;
          return { ok: true, survey: JSON.parse(fs__namespace.readFileSync(file, "utf8")) };
        }
        if (op === "apply") {
          if (!lastSurvey || !fs__namespace.existsSync(lastSurvey)) return { ok: false, error: "Look for your setup first." };
          const planFile = path__namespace.join(work, "plan-" + Date.now() + ".json");
          fs__namespace.writeFileSync(planFile, JSON.stringify((req && req.plan) || {}));
          const r = await runScript(path__namespace.join(dir, "scripts", "apply.js"), ["--survey", lastSurvey, "--plan", planFile].concat(homeArgs));
          try { fs__namespace.unlinkSync(planFile); } catch {}
          let result = null;
          try { result = JSON.parse(r.out); } catch {}
          if (!result) return { ok: false, error: String(r.err || r.out || "exit " + r.code).slice(-2000) };
          return result.ok ? { ok: true, result } : { ok: false, error: result.error || "The import did not finish." };
        }
        return { ok: false, error: "unknown request" };
      } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
    });
  } catch {}
})();
/** Claude Code plugins (A tester, through a request of 2026-09-26). AionUi's Claude
 *  chats do not offer Claude Code's /plugin browser. The page's /plugin panel asks for "claude plugin ..." through the
 *  preload's aiondxPlugins, and this runs it: the claude found on PATH (AionDX's bin comes first), hidden, killed at
 *  180 s, only the plugin and marketplace subcommands and options below. A marketplace's own install command runs only
 *  with --accept-command and the hash the user was shown. */
(function __aiondxPlugins() {
  try {
    const electron = require$$0$2;
    const cp = require("child_process");
    const SUB = { list: 1, install: 1, uninstall: 1, enable: 1, disable: 1, update: 1, details: 1, marketplace: 1 };
    const MARKET = { add: 1, list: 1, remove: 1, update: 1 };
    // With 7,000 plugins on offer the list is over 4 MB. The limit only keeps a command that never stops from filling the memory.
    const OUT_MAX = 64 * 1024 * 1024;
    const FLAGS = { "--json": 0, "--available": 0, "--scope": 1, "--config": 1, "--accept-command": 1, "--keep-data": 0, "--all": 0 };
    const findClaude = () => {
      const dirs = String(process.env.PATH || process.env.Path || "").split(path__namespace.delimiter).map((d) => d.trim().replace(/^"|"$/g, "")).filter((d) => path__namespace.parse(d).root.length > 2);
      for (const name of ["claude.exe", "claude.cmd"]) {
        for (const d of dirs) {
          const f = path__namespace.join(d.replace(/^"|"$/g, ""), name);
          try { if (fs__namespace.statSync(f).isFile()) return f; } catch {}
        }
      }
      return null;
    };
    const problem = (args) => {
      if (!Array.isArray(args) || args.length < 1 || args.length > 12) return "bad arguments";
      if (args.some((a) => typeof a !== "string" || !a || a.length > 400 || /[\\x00-\\x1f"]/.test(a))) return "bad arguments";
      if (!SUB[args[0]]) return "not a plugin command: " + args[0];
      let i = 1;
      if (args[0] === "marketplace") { if (!MARKET[args[1]]) return "not a marketplace command: " + (args[1] || ""); i = 2; }
      for (; i < args.length; i++) {
        if (args[i][0] !== "-") continue;
        if (!(args[i] in FLAGS)) return "option not allowed here: " + args[i];
        if (FLAGS[args[i]]) i++;
      }
      return null;
    };
    electron.ipcMain.handle("aiondx:plugins", async (_event, req) => {
      try {
        const args = req && req.args;
        const bad = problem(args);
        if (bad) return { ok: false, error: bad };
        const exe = findClaude();
        if (!exe) return { ok: false, error: "Claude Code (claude) is not installed, or not on PATH." };
        let file = exe;
        let argv = ["plugin"].concat(args);
        const viaCmd = /\\.cmd$/i.test(exe);
        if (viaCmd) {
          if (argv.some((a) => /[&|<>^%!()]/.test(a))) return { ok: false, error: "That has a character cmd.exe cannot pass on safely." };
          file = process.env.ComSpec || "cmd.exe";
          argv = ["/d", "/s", "/c", "\\"" + ["\\"" + exe + "\\""].concat(argv.map((a) => (/\\s/.test(a) ? "\\"" + a + "\\"" : a))).join(" ") + "\\""];
        }
        const env = Object.assign({}, process.env);
        delete env.ELECTRON_RUN_AS_NODE;
        return await new Promise((resolve) => {
          let child;
          try { child = cp.spawn(file, argv, { windowsHide: true, env, stdio: ["ignore", "pipe", "pipe"], windowsVerbatimArguments: viaCmd }); }
          catch (e) { resolve({ ok: false, error: String(e && e.message || e) }); return; }
          let out = "", err = "";
          const timer = setTimeout(() => { try { child.kill(); } catch {} }, 180000);
          const done = (r) => { clearTimeout(timer); resolve(r); };
          // a character can be split between two pieces
          child.stdout.setEncoding("utf8");
          child.stderr.setEncoding("utf8");
          child.stdout.on("data", (d) => {
            if (out.length + d.length > OUT_MAX) {
              done({ ok: false, error: "Claude Code's answer is too long to show here." });
              child.stdout.destroy();
              try { child.kill(); } catch {}
              return;
            }
            out += d;
          });
          child.stderr.on("data", (d) => { if (err.length < 200000) err += d; });
          child.on("error", (e) => done({ ok: false, error: String(e && e.message || e) }));
          // The end of a long answer can come after "exit". "close" waits for it, but never comes if something it started keeps running.
          child.on("exit", (code) => setTimeout(() => done({ ok: code === 0, code, out, err }), 5000));
          child.on("close", (code) => done({ ok: code === 0, code, out, err }));
        });
      } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
    });
  } catch {}
})();
/** Signing an agent in from a button (a request of 2026-10-11: "the only way to setup agents in AionDX is to have a agent ... set them up").
 *  The agent's own CLI does the sign-in, so its credentials end up where that CLI keeps them and AionDX never holds a key: for Claude Code,
 *  claude auth login, which opens the sign-in page in the browser and, when the page shows a code instead of finishing, takes the code on
 *  its input. The page's sign-in panel starts it here (hidden), shows the link, passes a pasted code on, and asks claude auth status when it
 *  ends. One sign-in at a time; it is killed after ten minutes. An optional config folder (a second Claude account) must be a .claude*
 *  folder in the user's profile. */
(function __aiondxSignin() {
  try {
    const electron = require$$0$2;
    const cp = require("child_process");
    const os = require("os");
    let run = null;   // { child, out, code, started }
    let installing = false;
    // what the Claude Code install is doing, for the page's meter: checking, downloading (bytes of total), setup, done or failed
    let installProgress = { phase: "idle", bytes: 0, total: 0, version: "", at: 0 };
    const getText = (u) => new Promise((resolve) => {
      try {
        const rq = require("https").get(u, { timeout: 10000 }, (res) => { let b = ""; res.on("data", (d) => { if (b.length < 300000) b += d; }); res.on("end", () => resolve(res.statusCode === 200 ? b : "")); });
        rq.on("timeout", () => { rq.destroy(); resolve(""); });
        rq.on("error", () => resolve(""));
      } catch { resolve(""); }
    });
    const findClaude = () => {
      const dirs = String(process.env.PATH || process.env.Path || "").split(path__namespace.delimiter).map((d) => d.trim().replace(/^"|"$/g, "")).filter((d) => path__namespace.parse(d).root.length > 2);
      for (const d of dirs) {
        const f = path__namespace.join(d.replace(/^"|"$/g, ""), "claude.exe");
        try { if (fs__namespace.statSync(f).isFile()) return f; } catch {}
      }
      const native = path__namespace.join(process.env.AIONDX_SIGNIN_HOME || os.homedir(), ".local", "bin", "claude.exe");
      return fs__namespace.existsSync(native) ? native : null;
    };
    const envFor = (configDir) => {
      const env = Object.assign({}, process.env);
      for (const k of ["ELECTRON_RUN_AS_NODE", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY", "AIONUI_CONVERSATION_ID"]) delete env[k];
      if (configDir) { env.CLAUDE_CONFIG_DIR = configDir; env.CLAUDE_SECURESTORAGE_CONFIG_DIR = configDir; }
      return env;
    };
    const plain = (s) => String(s || "").replace(/\\x1b\\[[0-9;?]*[A-Za-z]/g, "");
    const linkIn = (s) => { const i = s.indexOf("https://"); if (i < 0) return null; return s.slice(i).split(/\\s/)[0]; };
    // The Claude launcher's config (the account router's accounts), where a newly signed-in account is added so every chat's account
    // menu offers it: beside the router AionDX installed, or beside the developer's copy in %APPDATA%\\npm.
    const routerDir = () => {
      if (process.env.AIONDX_ROUTER_DIR) return process.env.AIONDX_ROUTER_DIR;   // tests
      const dirs = [process.env.LOCALAPPDATA ? path__namespace.join(process.env.LOCALAPPDATA, "AionDX", "bin") : "", process.env.APPDATA ? path__namespace.join(process.env.APPDATA, "npm") : ""];
      return dirs.find((d) => d && fs__namespace.existsSync(path__namespace.join(d, "claude-account-router.js"))) || null;
    };
    electron.ipcMain.handle("aiondx:signin", async (_event, req) => {
      try {
        const op = req && req.op;
        if (req && req.agent && req.agent !== "claude") return { ok: false, error: "Only Claude Code signs in from here so far." };
        // An extra account signs in to its own folder, %USERPROFILE%\\.claude-<name>; none means this PC's usual Claude sign-in.
        const account = req && req.account ? String(req.account) : "";
        if (account && !/^[a-z0-9][a-z0-9-]{0,23}$/.test(account)) return { ok: false, error: "An account name is a short word: letters, digits and dashes." };
        const configDir = account ? path__namespace.join(os.homedir(), ".claude-" + account) : "";
        if (op === "register") {
          if (!account) return { ok: false, error: "Which account?" };
          const dir = routerDir();
          if (!dir) return { ok: false, error: "AionDX's Claude launcher is not installed, so there is no account list to add it to." };
          const file = path__namespace.join(dir, "claude-account-router.config.json");
          let cfg = {};
          try { cfg = JSON.parse(fs__namespace.readFileSync(file, "utf8")) || {}; } catch (e) { if (fs__namespace.existsSync(file)) return { ok: false, error: "The launcher's config is not readable JSON; it was left alone." }; }
          if (!cfg.accounts || typeof cfg.accounts !== "object") cfg.accounts = {};
          const label = String(req.label || account).slice(0, 60);
          cfg.accounts[account] = Object.assign({}, cfg.accounts[account] || {}, { label, configDir });
          if (fs__namespace.existsSync(file)) fs__namespace.copyFileSync(file, file + ".bak-signin");
          fs__namespace.writeFileSync(file + ".tmp", JSON.stringify(cfg, null, 2));
          fs__namespace.renameSync(file + ".tmp", file);
          return { ok: true, id: account, label, configDir };
        }
        if (op === "status") {
          const exe = findClaude();
          if (!exe) return { ok: true, installed: false };
          return await new Promise((resolve) => {
            cp.execFile(exe, ["auth", "status", "--json"], { env: envFor(configDir), windowsHide: true, timeout: 30000 }, (err, stdout) => {
              let j = null;
              try { j = JSON.parse(stdout); } catch {}
              // renews: the sign-in keeps its renewal key, so it stays current by itself and carries Claude Docs, claude.ai skills and connectors
              // (R-106, 2026-11-12). A sign-in without one (an old kind) still answers loggedIn but has to be done again.
              let renews = false, renewsUntil = 0;
              try {
                const credDir = configDir || path__namespace.join(os.homedir(), ".claude");
                const o = JSON.parse(fs__namespace.readFileSync(path__namespace.join(credDir, ".credentials.json"), "utf8")).claudeAiOauth || {};
                renews = !!(o.accessToken && o.refreshToken) && !(Number(o.refreshTokenExpiresAt) > 0 && Number(o.refreshTokenExpiresAt) < Date.now());
                if (renews && Number(o.refreshTokenExpiresAt) > 0) renewsUntil = Number(o.refreshTokenExpiresAt);
              } catch {}
              resolve(j ? { ok: true, installed: true, loggedIn: !!j.loggedIn, renews, renewsUntil, method: j.authMethod || "", email: j.email || "", org: j.orgName || "", plan: j.subscriptionType || "" }
                        : { ok: false, installed: true, error: String(err && err.message || "no answer") });
            });
          });
        }
        if (op === "start") {
          if (run && run.code === null) return { ok: false, error: "A sign-in is already going; finish it or cancel it first." };
          const exe = findClaude();
          if (!exe) return { ok: false, error: "Claude Code is not installed on this PC." };
          if (configDir) fs__namespace.mkdirSync(configDir, { recursive: true });
          const child = cp.spawn(exe, ["auth", "login", "--claudeai"], { env: envFor(configDir), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
          const r = { child, out: "", code: null, started: Date.now() };
          run = r;
          child.stdout.on("data", (d) => { if (r.out.length < 20000) r.out += d; });
          child.stderr.on("data", (d) => { if (r.out.length < 20000) r.out += d; });
          child.on("error", (e) => { r.out += String(e && e.message || e); r.code = -1; });
          child.on("exit", (code) => { r.code = code === null ? -1 : code; clearTimeout(r.timer); });
          r.timer = setTimeout(() => { try { child.kill(); } catch {} }, 600000);
          for (let i = 0; i < 60 && r.code === null && !linkIn(plain(r.out)); i++) await new Promise((res) => setTimeout(res, 250));
          const url = linkIn(plain(r.out));
          if (!url) return { ok: r.code === null, url: null, text: plain(r.out).slice(-400) };
          return { ok: true, url };
        }
        if (op === "code") {
          if (!run || run.code !== null) return { ok: false, error: "No sign-in is waiting for a code." };
          const code = String(req.code || "").trim();
          if (!code || code.length > 2000 || /[\\r\\n]/.test(code)) return { ok: false, error: "That does not look like a sign-in code." };
          run.child.stdin.write(code + "\\n");
          return { ok: true };
        }
        if (op === "poll") {
          if (!run) return { ok: true, state: "none" };
          return { ok: true, state: run.code === null ? "running" : run.code === 0 ? "done" : "failed", text: plain(run.out).slice(-400) };
        }
        if (op === "cancel") {
          if (run && run.code === null) { try { run.child.kill(); } catch {} }
          return { ok: true };
        }
        // Claude Code missing on this PC (a new PC, November 16th, 2026): Anthropic's own native installer, the one its setup page gives for
        // Windows PowerShell ("irm https://claude.ai/install.ps1 | iex"; no administrator needed), run hidden. It puts claude.exe in
        // %USERPROFILE%\.local\bin, where AionDX's launcher and this sign-in look for it; that folder also goes on this process's PATH so a
        // restart of AionDX (op restart) carries it to the chats. Ten minutes at most. AIONDX_CLAUDE_INSTALLER stands in for it in tests.
        if (op === "progress") return { ok: true, progress: installProgress };
        if (op === "install") {
          if (findClaude()) return { ok: true, already: true, exe: findClaude() };
          if (installing) return { ok: false, error: "Claude Code is already being installed." };
          installing = true;
          installProgress = { phase: "checking", bytes: 0, total: 0, version: "", at: Date.now() };
          // the size to expect: Anthropic's own release manifest, the one the installer checks its download against
          getText("https://downloads.claude.ai/claude-code-releases/latest").then((v) => {
            v = String(v || "").trim();
            if (!v || v.length > 40) return;
            installProgress.version = v;
            return getText("https://downloads.claude.ai/claude-code-releases/" + v + "/manifest.json").then((m) => {
              try { const p = JSON.parse(m).platforms; const k = process.arch === "arm64" ? "win32-arm64" : "win32-x64"; if (p && p[k] && p[k].size) installProgress.total = Number(p[k].size); } catch {}
            });
          }).catch(() => {});
          // the download, as it grows in the installer's own folder (USERPROFILE/.claude/downloads/claude-VERSION-PLATFORM.exe)
          const dlDir = path__namespace.join(process.env.USERPROFILE || os.homedir(), ".claude", "downloads");
          const tick = setInterval(() => {
            try {
              let best = 0;
              for (const n of fs__namespace.readdirSync(dlDir)) if (n.startsWith("claude-") && n.endsWith(".exe")) { const sz = fs__namespace.statSync(path__namespace.join(dlDir, n)).size; if (sz > best) best = sz; }
              if (best > 0 && installProgress.phase === "checking") installProgress.phase = "downloading";
              if (best > installProgress.bytes) installProgress.bytes = best;
            } catch {}
          }, 500);
          try {
            const stand = process.env.AIONDX_CLAUDE_INSTALLER;
            const ps = path__namespace.join(process.env.SystemRoot || process.env.WINDIR || "C:/Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
            const file = stand || ps;
            const argv = stand ? [] : ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", "irm https://claude.ai/install.ps1 | iex"];
            const res = await new Promise((resolve) => {
              let text = "", child;
              try { child = cp.spawn(file, argv, { windowsHide: true, env: envFor(""), stdio: ["ignore", "pipe", "pipe"] }); }
              catch (e) { resolve({ code: -1, text: String(e && e.message || e) }); return; }
              const timer = setTimeout(() => { try { child.kill(); } catch {} }, 600000);
              child.stdout.on("data", (d) => { if (text.length < 20000) text += d; if (String(d).indexOf("Setting up Claude Code") >= 0) installProgress.phase = "setup"; });
              child.stderr.on("data", (d) => { if (text.length < 20000) text += d; });
              child.on("error", (e) => { clearTimeout(timer); resolve({ code: -1, text: text + String(e && e.message || e) }); });
              child.on("exit", (code) => { clearTimeout(timer); resolve({ code, text }); });
            });
            clearInterval(tick);
            const exe = findClaude();
            installProgress.phase = exe ? "done" : "failed";
            if (!exe) return { ok: false, error: "The installer ended without Claude Code in place.", text: plain(res.text).slice(-400) };
            const folder = path__namespace.dirname(exe);
            const cur = String(process.env.PATH || process.env.Path || "");
            if (!cur.toLowerCase().split(path__namespace.delimiter).includes(folder.toLowerCase())) process.env.PATH = folder + path__namespace.delimiter + cur;
            const version = await new Promise((resolve) => cp.execFile(exe, ["--version"], { windowsHide: true, timeout: 30000, env: envFor("") }, (err, stdout) => resolve(String(stdout || "").trim())));
            return { ok: true, exe, version };
          } finally { installing = false; clearInterval(tick); if (installProgress.phase !== "done") installProgress.phase = "failed"; }
        }
        if (op === "restart") {
          setTimeout(() => { try { electron.app.relaunch(); electron.app.exit(0); } catch {} }, 600);
          return { ok: true };
        }
        return { ok: false, error: "unknown request" };
      } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
    });
  } catch {}
})();
/** AionDX on a drive (R-102, 2026-11-12). Ops: status (where the data folder is, what patch 0015 found at start, the last move's outcome),
 *  choose (a folder picker; the data goes into a new AionDX-Data folder inside the chosen one), move (starts aiondx-portable-move.js hidden and
 *  detached, then closes AionDX; the mover waits for it to close, moves, and opens it again), letter (gives the plugged-in drive the letter it
 *  was made with, through one administrator prompt, then restarts AionDX). */
(function __aiondxPortable() {
  try {
    const electron = require$$0$2;
    const cp = require("child_process");
    const os = require("os");
    const local = () => process.env.LOCALAPPDATA || path__namespace.join(os.homedir(), "AppData", "Local");
    const appData = () => process.env.AIONDX_PORTABLE_APPDATA || electron.app.getPath("appData");   // tests: a made-up folder for the pointer
    const pointerFile = () => path__namespace.join(appData(), "AionDX-location.json");
    const binDir = () => process.env.AIONDX_PORTABLE_BIN || path__namespace.join(process.resourcesPath || "", "aiondx", "bin");
    const nodeExe = () => {
      if (process.env.AIONDX_PORTABLE_NODE) return process.env.AIONDX_PORTABLE_NODE;
      const base = path__namespace.join(process.resourcesPath || "", "bundled-aioncore", "win32-x64", "managed-resources", "node");
      try { const d = fs__namespace.readdirSync(base).filter((x) => /^node-v/.test(x)).sort().pop(); if (d && fs__namespace.existsSync(path__namespace.join(base, d, "node.exe"))) return path__namespace.join(base, d, "node.exe"); } catch {}
      return null;
    };
    electron.ipcMain.handle("aiondx:portable", async (_event, req) => {
      try {
        const op = req && req.op;
        const userData = electron.app.getPath("userData");
        if (op === "status") {
          let last = null;
          try { last = JSON.parse(fs__namespace.readFileSync(path__namespace.join(local(), "AionDX", "data-move", "portable-last.json"), "utf8")); } catch {}
          let marked = false;
          try { marked = fs__namespace.existsSync(path__namespace.join(userData, "aiondx-portable.json")); } catch {}
          return { ok: true, userData, portable: marked, start: global.__aiondxPortable || { state: "none" }, last };
        }
        if (op === "choose") {
          const r = await electron.dialog.showOpenDialog({ title: "Choose where AionDX keeps your chats (a folder on your drive)", properties: ["openDirectory", "createDirectory"] });
          if (!r || r.canceled || !r.filePaths || !r.filePaths[0]) return { ok: false, canceled: true };
          const to = path__namespace.join(r.filePaths[0], "AionDX-Data");
          if (fs__namespace.existsSync(to) && fs__namespace.readdirSync(to).length) return { ok: false, error: to + " already holds files; choose another folder." };
          if (to.toLowerCase().startsWith(userData.toLowerCase())) return { ok: false, error: "That folder is inside AionDX's own data folder." };
          return { ok: true, to };
        }
        if (op === "move") {
          const to = String(req.to || "");
          if (!path__namespace.isAbsolute(to)) return { ok: false, error: "Choose a folder first." };
          const node = nodeExe();
          const mover = path__namespace.join(binDir(), "aiondx-portable-move.js");
          const engine = path__namespace.join(binDir(), "aiondx-data-move.js");
          if (!node || !fs__namespace.existsSync(mover) || !fs__namespace.existsSync(engine)) return { ok: false, error: "This AionDX is missing its mover (" + (node ? "" : "Node.js, ") + "aiondx-portable-move.js)." };
          const args = ["--no-warnings", mover, "--from", userData, "--to", to, "--app", process.execPath, "--wait-pid", String(process.pid), "--engine", engine,
            "--pointer", pointerFile(), "--local", local(), "--home", os.homedir(), "--roaming", appData()];
          if (process.env.AIONDX_MOVER_SKIP_PROCESS_CHECK === "1") args.push("--skip-process-check");   // tests: this PC's own AionDX is open
          if (process.env.AIONDX_MOVER_NO_REOPEN === "1") args.push("--no-reopen");                     // tests start the app themselves
          // Started through WMI (Win32_Process.Create), so it is not a child of AionDX and not in any job AionDX runs in: a job that ends its
          // children when AionDX closes (a test launcher's, measured November 12th) would end the mover before it moved anything. Hidden
          // (ShowWindow 0; WMI refuses CREATE_NO_WINDOW in CreateFlags with "invalid parameter", 21). If WMI cannot start it, a plain
          // detached start is tried.
          const quoted = [node].concat(args).map((a) => '"' + String(a).replace(/"/g, "") + '"').join(" ");
          const ps = "$s = ([wmiclass]'Win32_ProcessStartup').CreateInstance(); $s.ShowWindow = 0; " +
            "$r = ([wmiclass]'Win32_Process').Create($env:AIONDX_MOVER_CMD, $null, $s); exit [int]$r.ReturnValue";
          const w = cp.spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps],
            { env: Object.assign({}, process.env, { AIONDX_MOVER_CMD: quoted }), windowsHide: true, timeout: 60000, encoding: "utf8" });
          if (w.status !== 0) {
            const child = cp.spawn(node, args, { detached: true, stdio: "ignore", windowsHide: true });
            child.unref();
          }
          setTimeout(() => { try { electron.app.quit(); } catch {} }, 800);
          return { ok: true, via: w.status === 0 ? "wmi" : "spawn" };
        }
        if (op === "scan") {
          // Every drive root, each given a second and a half (a disconnected network drive must not hold the answer), for AionDX-drive.json naming
          // a marked folder with a chats database. With a pointer, only that drive's id counts. Each found: its folder, its letter now, and the
          // letter it was made with.
          let ptr = null;
          try { ptr = JSON.parse(fs__namespace.readFileSync(pointerFile(), "utf8")); } catch {}
          const roots = process.env.AIONDX_PORTABLE_ROOTS ? process.env.AIONDX_PORTABLE_ROOTS.split(";").filter(Boolean)
            : "DEFGHIJKLMNOPQRSTUVWXYZ".split("").map((l) => l + ":" + path__namespace.sep);
          const within = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);
          const look = async (root) => {
            try {
              const dm = JSON.parse(await fs__namespace.promises.readFile(path__namespace.join(root, "AionDX-drive.json"), "utf8"));
              if (!dm || !dm.id || !dm.dataPath) return null;
              if (ptr && ptr.id && dm.id !== ptr.id) return null;
              const dir = path__namespace.join(root, dm.dataPath);
              const mk = JSON.parse(await fs__namespace.promises.readFile(path__namespace.join(dir, "aiondx-portable.json"), "utf8"));
              if (!mk || mk.id !== dm.id) return null;
              await fs__namespace.promises.access(path__namespace.join(dir, "aionui"));
              return { dir, id: dm.id, have: root.slice(0, 1).toUpperCase(), want: String(dm.letter || root.slice(0, 1)).toUpperCase() };
            } catch { return null; }
          };
          const found = (await Promise.all(roots.map((r) => within(look(r), 1500)))).filter(Boolean);
          return { ok: true, found, pointer: ptr ? { path: ptr.path, id: ptr.id || "" } : null };
        }
        if (op === "adopt") {
          const dir = String(req.dir || ""), id = String(req.id || "");
          let mk = null;
          try { mk = JSON.parse(fs__namespace.readFileSync(path__namespace.join(dir, "aiondx-portable.json"), "utf8")); } catch {}
          if (!mk || !id || mk.id !== id) return { ok: false, error: "That is not an AionDX drive folder." };
          fs__namespace.writeFileSync(pointerFile(), JSON.stringify({ v: 1, id, path: dir, at: new Date().toISOString(), takenUp: true }, null, 2));
          setTimeout(() => { try { electron.app.relaunch(); electron.app.exit(0); } catch {} }, 600);
          return { ok: true };
        }
        if (op === "letter") {
          const have = String(req.have || "").toUpperCase(), want = String(req.want || "").toUpperCase();
          if (!/^[D-Z]$/.test(have) || !/^[D-Z]$/.test(want) || have === want) return { ok: false, error: "Not a drive letter." };
          if (fs__namespace.existsSync(want + ":" + path__namespace.sep)) return { ok: false, error: want + ": is already in use on this PC; free it first (Disk Management), then try again." };
          const inner = "Get-Partition -DriveLetter " + have + " | Set-Partition -NewDriveLetter " + want;
          const outer = "Start-Process powershell -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList '-NoProfile','-Command','" + inner + "'";
          const r = cp.spawnSync("powershell.exe", ["-NoProfile", "-Command", outer], { windowsHide: true, timeout: 180000, encoding: "utf8" });
          if (!fs__namespace.existsSync(want + ":" + path__namespace.sep)) return { ok: false, error: "The drive did not get the letter " + want + ": (the administrator prompt was declined, or Windows refused). " + String(r.stderr || "").slice(0, 200) };
          setTimeout(() => { try { electron.app.relaunch(); electron.app.exit(0); } catch {} }, 600);
          return { ok: true };
        }
        return { ok: false, error: "unknown request" };
      } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
    });
  } catch {}
})();
/** Clearing an agent profile's caches, and its old history by age (a request of 2026-10-13). The work is aiondx-cache.js (patches/0009-identity;
 *  copied out of the asar into userData and run as Node, so scanning tens of thousands of files never freezes the window). It looks only at a
 *  fixed list of folders per profile and never credentials, settings, memory or databases; see its header. Ops: profiles, scan, clear. One at a
 *  time; killed after two and a half minutes. */
(function __aiondxCache() {
  try {
    const electron = require$$0$2;
    const cp = require("child_process");
    let busy = false;
    const script = () => {
      if (process.env.AIONDX_CACHE_SCRIPT) return process.env.AIONDX_CACHE_SCRIPT;   // tests
      const src = path__namespace.join(__dirname, "..", "aiondx", "aiondx-cache.js");
      const dst = path__namespace.join(electron.app.getPath("userData"), "aiondx-cache.js");
      const body = fs__namespace.readFileSync(src);
      if (!fs__namespace.existsSync(dst) || !fs__namespace.readFileSync(dst).equals(body)) fs__namespace.writeFileSync(dst, body);
      return dst;
    };
    electron.ipcMain.handle("aiondx:cache", async (_event, req) => {
      try {
        const op = req && req.op;
        const args = [];
        if (op === "profiles") args.push("profiles");
        else if (op === "scan" || op === "clear") {
          const id = String(req.profile || "");
          if (!/^[a-z0-9][a-z0-9:-]{0,40}$/.test(id)) return { ok: false, error: "Which profile?" };
          const days = Number(req.days);
          if (!Number.isInteger(days) || days < 0 || days > 3650) return { ok: false, error: "That age is not a number of days." };
          args.push(op, id, "--days", String(days));
          if (op === "clear") {
            if (req.group !== "cache" && req.group !== "history") return { ok: false, error: "Clear the caches or the history?" };
            args.push("--group", req.group, "--yes");
          }
        } else return { ok: false, error: "unknown request" };
        if (busy) return { ok: false, error: "Another scan or clear is still running." };
        busy = true;
        try {
          return await new Promise((resolve) => {
            cp.execFile(process.execPath, [script()].concat(args), { env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: "1" }), windowsHide: true, timeout: 150000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
              let j = null;
              try { j = JSON.parse(String(stdout).trim().split("\\n").pop()); } catch {}
              if (op === "profiles") resolve(Array.isArray(j) ? { ok: true, profiles: j } : { ok: false, error: "No answer from the cache tool." });
              else resolve(j && typeof j === "object" ? Object.assign({ ok: true }, j) : { ok: false, error: String(err && err.message || "No answer from the cache tool.") });
            });
          });
        } finally { busy = false; }
      } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
    });
  } catch {}
})();
/** Opening AionDX again while the one just closed is still finishing (a request of 2026-10-13: "it pops up for half a second, and then dies ...
 *  you have to wait a minute"). Closing keeps the single-instance lock while AionCore is stopped; a second start then lost the lock, made the
 *  closing process show its window, and quit, and the window went with the closing process. Now a closing AionDX leaves a marker (its process id
 *  and the time) when the quit begins; a starting one that finds the marker's process still alive waits for it, up to a minute, before asking for
 *  the lock, and then starts as the first instance; an AionCore the dead process left behind is ended. A function declaration, so it can be
 *  called from before the lock request (the helper block sits after it in the file; an IIFE here ran too late, found on 2026-10-13 with
 *  tools\\test-live-restart.js), and the closing process is never asked to show anything. See aiondx-restart.js. AIONDX_NO_RESTART_WAIT=1, and the multi-instance and test
 *  modes, skip it. */
function __aiondxRestartStart() {
  try {
    if (process.env.AIONDX_NO_RESTART_WAIT === "1" || process.env.AIONUI_MULTI_INSTANCE === "1" || process.env.AIONUI_E2E_TEST === "1") return;
    const restart = require(path__namespace.join(__dirname, "..", "aiondx", "aiondx-restart.js"));
    const said = restart.atStart({ resourcesDir: process.resourcesPath });
    if (said) console.log("[AionDX] " + said);
    // Right after a previous AionDX, the lock file may be held a moment longer than its process: take the lock here, trying for a few seconds.
    const last = restart.lastStart();
    if (last && last.recent && last.gone) console.log("[AionDX] " + (restart.takeLock(require$$0$2.app, 8000) ? "single-instance lock taken" : "could not take the single-instance lock in 8 s"));
    require$$0$2.app.on("before-quit", () => restart.markQuitting());
  } catch {}
}
${HELPER_END}
`;

// [what, find, replace, expected count on an unpatched tree, marker proving it is done]
const EDITS = [
  // The standalone AionDX is its own app to Windows (taskbar grouping, pins, notifications), so it does not
  // share AionUi's id on a PC that has both; over an installed AionUi (the developer's layout) the id stays AionUi's.
  ['app id', 'const WINDOWS_APP_USER_MODEL_ID = "com.aionui.app";',
    'const WINDOWS_APP_USER_MODEL_ID = (() => { try { return fs__namespace.existsSync(path__namespace.join(process.resourcesPath || "", "aiondx", "release.json")) ? "com.aiondx.app" : "com.aionui.app"; } catch { return "com.aionui.app"; } })();',
    1, /com\.aiondx\.app/],
  // The previous AionDX may still be closing: wait for it before the single-instance lock is asked for (see __aiondxRestartStart).
  ['restart wait', 'const gotTheLock = skipSingleInstanceLock ?', '__aiondxRestartStart();\nconst gotTheLock = skipSingleInstanceLock ?', 1, /__aiondxRestartStart\(\);\nconst gotTheLock/],
  ['helper block', 'const createWindow = ({ showOnReady = true } = {}) => {',
    HELPER + 'const createWindow = ({ showOnReady = true } = {}) => {', 1, /AIONDX-0009 BEGIN/],
  ['window icon', '  mainWindow = new require$$0$2.BrowserWindow({\n    width: windowWidth,',
    '  if (!devIcon && process.platform !== "darwin") devIcon = __aiondxIcon("app.png");\n  mainWindow = new require$$0$2.BrowserWindow({\n    width: windowWidth,', 1,
    /devIcon = __aiondxIcon\("app\.png"\)/],
  ['tray icon', 'const icon = electronNativeImage.createFromPath(path__namespace.join(resourcesPath, "app.png"));',
    'const icon = __aiondxIcon("app.png") || electronNativeImage.createFromPath(path__namespace.join(resourcesPath, "app.png"));', 1,
    /__aiondxIcon\("app\.png"\) \|\| electronNativeImage/],
  ['notification icon', 'const iconPath = path.join(resourcesPath, "app.png");',
    'const iconPath = __aiondxIconFile("app.png") || path.join(resourcesPath, "app.png");', 1,
    /__aiondxIconFile\("app\.png"\) \|\|/],
  // Permissions in the app's own session, and the core's address: aiondx-window-guard.js decides.
  ['permissions', 'session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {\n    callback(true);\n  });',
    'session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {\n    callback(!!aiondxWindowGuard && aiondxWindowGuard.mayAsk(wc, permission, details));\n  });', 1,
    /aiondxWindowGuard\.mayAsk\(/],
  ['the core\'s address', 'async function installRendererCookie(port, token) {\n', 'async function installRendererCookie(port, token) {\n  if (aiondxWindowGuard) aiondxWindowGuard.coreIsAt(port);\n', 1,
    /aiondxWindowGuard\.coreIsAt\(port\)/],
  // the page asks for the port before it asks the core for anything
  ['the core\'s port', 'event.returnValue = backendManager.port;', 'if (aiondxWindowGuard) aiondxWindowGuard.coreIsAt(backendManager.port);\n  event.returnValue = backendManager.port;', 1,
    /aiondxWindowGuard\.coreIsAt\(backendManager\.port\)/],
];

function count(hay, needle) { let n = 0, i = 0; while ((i = hay.indexOf(needle, i)) >= 0) { n++; i += needle.length; } return n; }

const mainFile = path.join(ext, 'out', 'main', 'index.js');
let main = fs.readFileSync(mainFile, 'utf8');
const notes = [];
// A patched tree: refresh the helper block itself, then treat each edit by its done-marker.
const hb = main.indexOf(HELPER_BEGIN);
if (hb >= 0) {
  const he = main.indexOf(HELPER_END, hb);
  if (he < 0) { console.error('0009: found AIONDX-0009 BEGIN without END'); process.exit(1); }
  main = main.slice(0, hb) + HELPER.slice(0, -1) + main.slice(he + HELPER_END.length);
  notes.push('helper block: replaced with this version');
}
for (const [what, find, repl, expected, done] of EDITS) {
  if (done.test(main)) { if (what !== 'helper block') notes.push(what + ': already done'); continue; }
  const n = count(main, find);
  if (n !== expected) { console.error(`0009: ${what}: expected ${expected} match(es), found ${n}. Nothing written.`); process.exit(1); }
  main = main.split(find).join(repl);
  notes.push(what + ': ' + n);
}

// The sidebar's top-left logo and name, in the renderer bundle that draws the layout.
const LOGO_RE = /(\w+)\.createElement\("svg",\{className:(\w+)\("w-5\.5 h-5\.5 absolute inset-0 m-auto",\{"scale-140":!(\w+)\}\),viewBox:"0 0 80 80",fill:"none"\},\1\.createElement\("path",\{key:"logo-path-1",[^}]*\}\),\1\.createElement\("circle",\{key:"logo-circle",[^}]*\}\),\1\.createElement\("path",\{key:"logo-path-2",[^}]*\}\)\)/g;
const LOGO_TO = '$1.createElement("img",{src:"./aiondx-mark.svg",alt:"AionDX",draggable:!1,className:"absolute inset-0 w-full h-full select-none"})';
const TILE_FROM = '"bg-black shrink-0 size-32px relative rd-0.5rem"';
const TILE_TO = '"shrink-0 size-32px relative rd-0.5rem overflow-hidden"';
const NAME_A = /("text-16px text-t-primary collapsed-hidden font-semibold"\},)"AionUi"\)/g;
const NAME_B = /(&&\(\w+\.preventDefault\(\),\w+\(\)\)\}\},)"AionUi"\)/g;
const layoutFiles = fs.readdirSync(path.join(ext, 'out', 'renderer', 'assets')).filter((f) => /\.js$/.test(f))
  .map((f) => path.join(ext, 'out', 'renderer', 'assets', f))
  .filter((f) => { const t = fs.readFileSync(f, 'utf8'); return t.includes('logo-path-1') || t.includes('aiondx-mark.svg'); });
if (layoutFiles.length !== 1) { console.error(`0009: expected one renderer file with the sidebar logo, found ${layoutFiles.length}. Nothing written.`); process.exit(1); }
let layout = fs.readFileSync(layoutFiles[0], 'utf8');
const layoutEdits = [
  ['sidebar logo', LOGO_RE, LOGO_TO, /aiondx-mark\.svg/],
  ['sidebar logo tile', TILE_FROM, TILE_TO, /"shrink-0 size-32px relative rd-0\.5rem overflow-hidden"/],
  ['sidebar name', NAME_A, '$1"AionDX")', /"text-16px text-t-primary collapsed-hidden font-semibold"\},"AionDX"\)/],
  ['sidebar name (settings)', NAME_B, '$1"AionDX")', /&&\(\w+\.preventDefault\(\),\w+\(\)\)\}\},"AionDX"\)/],
];
for (const [what, find, repl, done] of layoutEdits) {
  if (done.test(layout)) { notes.push(what + ': already done'); continue; }
  const n = typeof find === 'string' ? count(layout, find) : (layout.match(find) || []).length;
  if (n !== 1) { console.error(`0009: ${what}: expected 1 match, found ${n}. Nothing written.`); process.exit(1); }
  layout = typeof find === 'string' ? layout.split(find).join(repl) : layout.replace(find, repl);
  notes.push(what + ': 1 (' + path.basename(layoutFiles[0]) + ')');
}

// What a chat and the preview may do in the page. All of it is in the app's one big chunk; a missing or doubled anchor stops the build.
const appFiles = fs.readdirSync(path.join(ext, 'out', 'renderer', 'assets')).filter((f) => /\.js$/.test(f))
  .map((f) => path.join(ext, 'out', 'renderer', 'assets', f)).filter((f) => fs.readFileSync(f, 'utf8').includes('__WEBVIEW_HOST_NAVIGATE__'));
if (appFiles.length !== 1) { console.error(`0009: expected one renderer file with the page viewer, found ${appFiles.length}. Nothing written.`); process.exit(1); }
let appText = appFiles[0] === layoutFiles[0] ? layout : fs.readFileSync(appFiles[0], 'utf8');
for (const [what, find, repl, done] of [
  // a wave diagram's text isn't drawn: the block shows as code
  ['wave blocks show as code', /if\(([\w$]+)==="wavedrom"\|\|\1==="wavejson"\)return [\w$]+\.createElement\([\w$]+,\{[^{}]*\}\);/g, '/*aiondx: wave blocks as code*/', /aiondx: wave blocks as code/],
  // the viewer takes web addresses only; without a session of its own (the Office preview) a link opens in the system browser
  ['links from the page viewer', 'we&&we[1]&&q(we[1]);return}', 'we&&/^https?:\\/\\//i.test(we[1])&&(o===void 0?window.open(we[1],"_blank","noopener,noreferrer"):q(we[1]));return}', /o===void 0\?window\.open\(we\[1\]/],
  // a web page in a preview tab belongs to the built-in browser's session
  ['web pages in a preview tab', /(=\(\{url:(\w+)\}\)=>[\w$]+\.createElement\([\w$]+,\{url:\2,)(showNavBar:!0,className:"bg-bg-1"\}\))/g, '$1partition:"persist:aiondx-browser",$3', /partition:"persist:aiondx-browser",showNavBar:!0,className:"bg-bg-1"\}\)/],
  // the browser version's HTML preview: a frame that isn't part of the app's page
  ['the HTML preview\'s frame', 'sandbox:"allow-scripts allow-same-origin allow-forms allow-popups allow-modals"', 'sandbox:"allow-scripts allow-forms allow-popups allow-modals"', /sandbox:"allow-scripts allow-forms allow-popups allow-modals"/],
]) {
  if (done.test(appText)) { notes.push(what + ': already done'); continue; }
  const n = typeof find === 'string' ? count(appText, find) : (appText.match(find) || []).length;
  if (n !== 1) { console.error(`0009: ${what}: expected 1 match, found ${n}. Nothing written.`); process.exit(1); }
  appText = typeof find === 'string' ? appText.split(find).join(repl) : appText.replace(find, repl);
  notes.push(what + ': 1');
}
if (appFiles[0] === layoutFiles[0]) layout = appText;

// Renderer and PWA images.
const assets = path.join(ext, 'out', 'renderer', 'assets');
const logos = fs.readdirSync(assets).filter((f) => /^app-[A-Za-z0-9_-]+\.png$/.test(f));
if (logos.length !== 1) { console.error(`0009: expected one app-*.png logo in renderer assets, found ${logos.length}. Nothing written.`); process.exit(1); }

// The preload hands the page the one-click setup (the main process's aiondx:setup, in the helper block above).
const preloadFile = path.join(ext, 'out', 'preload', 'index.js');
let preload = fs.readFileSync(preloadFile, 'utf8');
if (/aiondxSetup/.test(preload)) notes.push('preload: aiondxSetup already there');
else {
  const anchor = 'const backendPort = electron.ipcRenderer.sendSync("get-backend-port");';
  const n = count(preload, anchor);
  if (n !== 1) { console.error(`0009: preload: expected 1 match, found ${n}. Nothing written.`); process.exit(1); }
  preload = preload.replace(anchor, '/* AIONDX-0009: the one-click setup (patches/0009-identity, main process aiondx:setup) */\n' +
    'electron.contextBridge.exposeInMainWorld("aiondxSetup", {\n' +
    '  scan: () => electron.ipcRenderer.invoke("aiondx:setup", { op: "scan" }),\n' +
    '  apply: (plan) => electron.ipcRenderer.invoke("aiondx:setup", { op: "apply", plan })\n' +
    '});\n' + anchor);
  notes.push('preload: aiondxSetup');
}
// ... and Claude Code's plugin commands (main process aiondx:plugins).
if (/aiondxPlugins/.test(preload)) notes.push('preload: aiondxPlugins already there');
else {
  const anchor = 'const backendPort = electron.ipcRenderer.sendSync("get-backend-port");';
  const n = count(preload, anchor);
  if (n !== 1) { console.error(`0009: preload (plugins): expected 1 match, found ${n}. Nothing written.`); process.exit(1); }
  preload = preload.replace(anchor, '/* AIONDX-0009: Claude Code plugins (patches/0009-identity, main process aiondx:plugins) */\n' +
    'electron.contextBridge.exposeInMainWorld("aiondxPlugins", {\n' +
    '  run: (args) => electron.ipcRenderer.invoke("aiondx:plugins", { args })\n' +
    '});\n' + anchor);
  notes.push('preload: aiondxPlugins');
}

// ... and an agent's sign-in from a button (main process aiondx:signin).
if (/aiondxSignin/.test(preload)) notes.push('preload: aiondxSignin already there');
else {
  const anchor = 'const backendPort = electron.ipcRenderer.sendSync("get-backend-port");';
  const n = count(preload, anchor);
  if (n !== 1) { console.error(`0009: preload (signin): expected 1 match, found ${n}. Nothing written.`); process.exit(1); }
  preload = preload.replace(anchor, '/* AIONDX-0009: an agent\'s sign-in from a button (patches/0009-identity, main process aiondx:signin) */\n' +
    'electron.contextBridge.exposeInMainWorld("aiondxSignin", {\n' +
    '  status: (agent, account) => electron.ipcRenderer.invoke("aiondx:signin", { op: "status", agent, account }),\n' +
    '  start: (agent, account) => electron.ipcRenderer.invoke("aiondx:signin", { op: "start", agent, account }),\n' +
    '  register: (account, label) => electron.ipcRenderer.invoke("aiondx:signin", { op: "register", agent: "claude", account, label }),\n' +
    '  code: (code) => electron.ipcRenderer.invoke("aiondx:signin", { op: "code", code }),\n' +
    '  poll: () => electron.ipcRenderer.invoke("aiondx:signin", { op: "poll" }),\n' +
    '  cancel: () => electron.ipcRenderer.invoke("aiondx:signin", { op: "cancel" }),\n' +
    '  install: () => electron.ipcRenderer.invoke("aiondx:signin", { op: "install", agent: "claude" }),\n' +
    '  progress: () => electron.ipcRenderer.invoke("aiondx:signin", { op: "progress" }),\n' +
    '  restart: () => electron.ipcRenderer.invoke("aiondx:signin", { op: "restart" })\n' +
    '});\n' + anchor);
  notes.push('preload: aiondxSignin');
}

// ... and AionDX on a drive (main process aiondx:portable, R-102).
if (/aiondxPortable/.test(preload)) notes.push('preload: aiondxPortable already there');
else {
  const anchor = 'const backendPort = electron.ipcRenderer.sendSync("get-backend-port");';
  const n = count(preload, anchor);
  if (n !== 1) { console.error(`0009: preload (portable): expected 1 match, found ${n}. Nothing written.`); process.exit(1); }
  preload = preload.replace(anchor, '/* AIONDX-0009: AionDX on a drive (patches/0009-identity, main process aiondx:portable) */\n' +
    'electron.contextBridge.exposeInMainWorld("aiondxPortable", {\n' +
    '  status: () => electron.ipcRenderer.invoke("aiondx:portable", { op: "status" }),\n' +
    '  choose: () => electron.ipcRenderer.invoke("aiondx:portable", { op: "choose" }),\n' +
    '  move: (to) => electron.ipcRenderer.invoke("aiondx:portable", { op: "move", to }),\n' +
    '  letter: (have, want) => electron.ipcRenderer.invoke("aiondx:portable", { op: "letter", have, want }),\n' +
    '  scan: () => electron.ipcRenderer.invoke("aiondx:portable", { op: "scan" }),\n' +
    '  adopt: (dir, id) => electron.ipcRenderer.invoke("aiondx:portable", { op: "adopt", dir, id })\n' +
    '});\n' + anchor);
  notes.push('preload: aiondxPortable');
}

// ... and DX Docs (main process aiondx:dxdocs, R-121).
if (/aiondxDx\b/.test(preload)) notes.push('preload: aiondxDx already there');
else {
  const anchor = 'const backendPort = electron.ipcRenderer.sendSync("get-backend-port");';
  const n = count(preload, anchor);
  if (n !== 1) { console.error(`0009: preload (dxdocs): expected 1 match, found ${n}. Nothing written.`); process.exit(1); }
  preload = preload.replace(anchor, '/* AIONDX-0009: DX Docs (patches/0009-identity, main process aiondx:dxdocs) */\n' +
    'electron.contextBridge.exposeInMainWorld("aiondxDx", {\n' +
    '  call: (op, args) => electron.ipcRenderer.invoke("aiondx:dxdocs", Object.assign({}, args, { op })),\n' +
    '  onEvent: (cb) => { const f = (_e, d) => cb(d); electron.ipcRenderer.on("aiondx:dxdocs-event", f); return () => electron.ipcRenderer.removeListener("aiondx:dxdocs-event", f); }\n' +
    '});\n' + anchor);
  notes.push('preload: aiondxDx');
}

// The browser connector's controls (main process aiondx:browser): pairing and the grants.
if (/aiondxBrowser/.test(preload)) notes.push('preload: aiondxBrowser already there');
else {
  const anchor = 'const backendPort = electron.ipcRenderer.sendSync("get-backend-port");';
  const n = count(preload, anchor);
  if (n !== 1) { console.error(`0009: preload (browser): expected 1 match, found ${n}. Nothing written.`); process.exit(1); }
  preload = preload.replace(anchor, '/* AIONDX-0026: the browser connector (patches/0026-browser-connector, main process aiondx:browser) */\n' +
    'electron.contextBridge.exposeInMainWorld("aiondxBrowser", {\n' +
    '  call: (op, args) => electron.ipcRenderer.invoke("aiondx:browser", Object.assign({}, args, { op }))\n' +
    '});\n' + anchor);
  notes.push('preload: aiondxBrowser');
}

// ... and "+ Add account" (main process aiondx:accounts, R-119).
if (/aiondxAccounts/.test(preload)) notes.push('preload: aiondxAccounts already there');
else {
  const anchor = 'const backendPort = electron.ipcRenderer.sendSync("get-backend-port");';
  const n = count(preload, anchor);
  if (n !== 1) { console.error(`0009: preload (accounts): expected 1 match, found ${n}. Nothing written.`); process.exit(1); }
  preload = preload.replace(anchor, '/* AIONDX-0009: adding a Claude account (patches/0009-identity, main process aiondx:accounts) */\n' +
    'electron.contextBridge.exposeInMainWorld("aiondxAccounts", {\n' +
    '  start: (o) => electron.ipcRenderer.invoke("aiondx:accounts", Object.assign({}, o, { op: "start" })),\n' +
    '  poll: () => electron.ipcRenderer.invoke("aiondx:accounts", { op: "poll" }),\n' +
    '  code: (code) => electron.ipcRenderer.invoke("aiondx:accounts", { op: "code", code }),\n' +
    '  cancel: () => electron.ipcRenderer.invoke("aiondx:accounts", { op: "cancel" }),\n' +
    '  verify: (name, kind) => electron.ipcRenderer.invoke("aiondx:accounts", { op: "verify", name, kind }),\n' +
    '  save: (o) => electron.ipcRenderer.invoke("aiondx:accounts", Object.assign({}, o, { op: "save" })),\n' +
    '  list: () => electron.ipcRenderer.invoke("aiondx:accounts", { op: "list" }),\n' +
    '  status: () => electron.ipcRenderer.invoke("aiondx:accounts", { op: "status" }),\n' +
    '  remove: (name) => electron.ipcRenderer.invoke("aiondx:accounts", { op: "remove", name }),\n' +
    '  brand: () => electron.ipcRenderer.invoke("aiondx:accounts", { op: "brand" }),\n' +
    '  chatgpt: (o) => electron.ipcRenderer.invoke("aiondx:accounts", Object.assign({}, o, { provider: "chatgpt" }))\n' +
    '});\n' + anchor);
  notes.push('preload: aiondxAccounts');
}

// ... and a chat's skills (main process aiondx:skills, R-128).
if (/aiondxSkills/.test(preload)) notes.push('preload: aiondxSkills already there');
else {
  const anchor = 'const backendPort = electron.ipcRenderer.sendSync("get-backend-port");';
  const n = count(preload, anchor);
  if (n !== 1) { console.error(`0009: preload (skills): expected 1 match, found ${n}. Nothing written.`); process.exit(1); }
  preload = preload.replace(anchor, '/* AIONDX-0009: the skills of a chat (patches/0009-identity, main process aiondx:skills) */\n' +
    'electron.contextBridge.exposeInMainWorld("aiondxSkills", {\n' +
    '  call: (op, args) => electron.ipcRenderer.invoke("aiondx:skills", Object.assign({}, args, { op }))\n' +
    '});\n' + anchor);
  notes.push('preload: aiondxSkills');
}

// ... and where chats are kept (main process aiondx:places, R-130).
if (/aiondxPlaces/.test(preload)) notes.push('preload: aiondxPlaces already there');
else {
  const anchor = 'const backendPort = electron.ipcRenderer.sendSync("get-backend-port");';
  const n = count(preload, anchor);
  if (n !== 1) { console.error(`0009: preload (places): expected 1 match, found ${n}. Nothing written.`); process.exit(1); }
  preload = preload.replace(anchor, '/* AIONDX-0009: where chats are kept (patches/0009-identity, main process aiondx:places) */\n' +
    'electron.contextBridge.exposeInMainWorld("aiondxPlaces", {\n' +
    '  call: (op, args) => electron.ipcRenderer.invoke("aiondx:places", Object.assign({}, args, { op }))\n' +
    '});\n' + anchor);
  notes.push('preload: aiondxPlaces');
}

// ... and the chat's notification bell (main process aiondx:notices, R-112).
if (/aiondxNotices/.test(preload)) notes.push('preload: aiondxNotices already there');
else {
  const anchor = 'const backendPort = electron.ipcRenderer.sendSync("get-backend-port");';
  const n = count(preload, anchor);
  if (n !== 1) { console.error(`0009: preload (notices): expected 1 match, found ${n}. Nothing written.`); process.exit(1); }
  preload = preload.replace(anchor, '/* AIONDX-0009: the chat\'s notification bell (patches/0009-identity, main process aiondx:notices) */\n' +
    'electron.contextBridge.exposeInMainWorld("aiondxNotices", {\n' +
    '  check: (convIds) => electron.ipcRenderer.invoke("aiondx:notices", { op: "check", convIds })\n' +
    '});\n' + anchor);
  notes.push('preload: aiondxNotices');
}

// ... and the Claude Docs pane (main process aiondx:docs, R-110).
if (/aiondxDocs/.test(preload)) notes.push('preload: aiondxDocs already there');
else {
  const anchor = 'const backendPort = electron.ipcRenderer.sendSync("get-backend-port");';
  const n = count(preload, anchor);
  if (n !== 1) { console.error(`0009: preload (docs): expected 1 match, found ${n}. Nothing written.`); process.exit(1); }
  preload = preload.replace(anchor, '/* AIONDX-0009: the Claude Docs pane (patches/0009-identity, main process aiondx:docs) */\n' +
    'electron.contextBridge.exposeInMainWorld("aiondxDocs", {\n' +
    '  open: (url, bounds) => electron.ipcRenderer.invoke("aiondx:docs", { op: "open", url, bounds }),\n' +
    '  bounds: (bounds) => electron.ipcRenderer.invoke("aiondx:docs", { op: "bounds", bounds }),\n' +
    '  close: () => electron.ipcRenderer.invoke("aiondx:docs", { op: "close" }),\n' +
    '  external: () => electron.ipcRenderer.invoke("aiondx:docs", { op: "external" }),\n' +
    '  reload: () => electron.ipcRenderer.invoke("aiondx:docs", { op: "reload" }),\n' +
    '  state: () => electron.ipcRenderer.invoke("aiondx:docs", { op: "state" }),\n' +
    '  onEvent: (cb) => { const f = (_e, d) => cb(d); electron.ipcRenderer.on("aiondx:docs-event", f); return () => electron.ipcRenderer.removeListener("aiondx:docs-event", f); }\n' +
    '});\n' + anchor);
  notes.push('preload: aiondxDocs');
}

// ... and clearing an agent profile's caches (main process aiondx:cache).
if (/aiondxCache/.test(preload)) notes.push('preload: aiondxCache already there');
else {
  const anchor = 'const backendPort = electron.ipcRenderer.sendSync("get-backend-port");';
  const n = count(preload, anchor);
  if (n !== 1) { console.error(`0009: preload (cache): expected 1 match, found ${n}. Nothing written.`); process.exit(1); }
  preload = preload.replace(anchor, '/* AIONDX-0009: clearing an agent profile\'s caches (patches/0009-identity, main process aiondx:cache) */\n' +
    'electron.contextBridge.exposeInMainWorld("aiondxCache", {\n' +
    '  profiles: () => electron.ipcRenderer.invoke("aiondx:cache", { op: "profiles" }),\n' +
    '  scan: (profile, days) => electron.ipcRenderer.invoke("aiondx:cache", { op: "scan", profile, days }),\n' +
    '  clear: (profile, group, days) => electron.ipcRenderer.invoke("aiondx:cache", { op: "clear", profile, group, days })\n' +
    '});\n' + anchor);
  notes.push('preload: aiondxCache');
}

// ... and pictures from the internet, loaded after a click (aiondx-window-guard.js).
if (/aiondxOutside/.test(preload)) notes.push('preload: aiondxOutside already there');
else {
  const anchor = 'const backendPort = electron.ipcRenderer.sendSync("get-backend-port");';
  const n = count(preload, anchor);
  if (n !== 1) { console.error(`0009: preload (outside): expected 1 match, found ${n}. Nothing written.`); process.exit(1); }
  preload = preload.replace(anchor, '/* AIONDX-0009: pictures from the internet after a click, and what a preview went without (patches/0009-identity, main process aiondx:outside) */\n' +
    'electron.contextBridge.exposeInMainWorld("aiondxOutside", {\n' +
    '  load: (urls) => electron.ipcRenderer.invoke("aiondx:outside", { op: "load", urls }),\n' +
    '  have: (urls) => electron.ipcRenderer.invoke("aiondx:outside", { op: "have", urls }),\n' +
    '  missed: () => electron.ipcRenderer.invoke("aiondx:outside", { op: "missed" }),\n' +
    '  onEvent: (cb) => { const f = (_e, d) => cb(d); electron.ipcRenderer.on("aiondx:outside-event", f); return () => electron.ipcRenderer.removeListener("aiondx:outside-event", f); }\n' +
    '});\n' + anchor);
  notes.push('preload: aiondxOutside');
}

fs.writeFileSync(mainFile, main);
fs.writeFileSync(preloadFile, preload);
fs.writeFileSync(layoutFiles[0], layout);
if (appFiles[0] !== layoutFiles[0]) fs.writeFileSync(appFiles[0], appText);
// The AionDX themes, for the renderer's first-run setup on a machine that has never had them.
const { THEMES } = require('./themes');
fs.writeFileSync(path.join(ext, 'out', 'renderer', 'aiondx-themes.js'),
  '/* AionDX themes (patches/0009-identity/themes.js), read by aiondx-ui.js at first run. */\nwindow.__aionDxThemes = ' + JSON.stringify(THEMES) + ';\n');
notes.push('out/renderer/aiondx-themes.js');
const indexFile = path.join(ext, 'out', 'renderer', 'index.html');
let indexHtml = fs.readFileSync(indexFile, 'utf8');
if (!indexHtml.includes('aiondx-themes.js')) {
  const tag = '<script src="./aiondx-ui.js" defer></script>';
  if (!indexHtml.includes(tag)) { console.error('0009: index.html has no aiondx-ui.js tag (patch 0001 first). Nothing more written.'); process.exit(1); }
  indexHtml = indexHtml.replace(tag, '<script src="./aiondx-themes.js" defer></script>\n    ' + tag);
  notes.push('index.html: aiondx-themes.js');
} else notes.push('index.html: aiondx-themes.js already there');
// The page title and the web-app names read AionDX (the window takes its title from the page).
for (const [from, to] of [['<title>AionUi</title>', '<title>AionDX</title>'],
                          ['<meta name="application-name" content="AionUi" />', '<meta name="application-name" content="AionDX" />'],
                          ['<meta name="apple-mobile-web-app-title" content="AionUi" />', '<meta name="apple-mobile-web-app-title" content="AionDX" />']]) {
  if (indexHtml.includes(from)) { indexHtml = indexHtml.split(from).join(to); notes.push('index.html: ' + to); }
}
// AionDX's Welcome screen (patch 0001) is the first screen, so AionUi's own three-page Opening guide is
// marked seen before the app reads the mark (the bundle shows the guide while
// localStorage['onboarding.openingGuideSeen_v1'] !== 'true'). It has to run before the app's module
// script, which is why it is an inline script and not part of the deferred aiondx-ui.js.
if (!indexHtml.includes('openingGuideSeen_v1')) {
  const mod = indexHtml.match(/<script type="module"[^>]*><\/script>/);
  if (!mod) { console.error('0009: index.html has no module script tag. Nothing more written.'); process.exit(1); }
  indexHtml = indexHtml.replace(mod[0], "<script>/* AionDX patch 0009: the Welcome screen replaces AionUi's Opening guide */" +
    "try{localStorage.setItem('onboarding.openingGuideSeen_v1','true')}catch(e){}</script>\n    " + mod[0]);
  notes.push('index.html: Opening guide marked seen');
} else notes.push('index.html: Opening guide mark already there');
fs.writeFileSync(indexFile, indexHtml);
fs.copyFileSync(path.join(__dirname, 'icon', 'aiondx.svg'), path.join(ext, 'out', 'renderer', 'aiondx-mark.svg'));
notes.push('out/renderer/aiondx-mark.svg');
fs.copyFileSync(PNG(1024), path.join(assets, logos[0]));
notes.push('in-app logo: ' + logos[0]);
for (const dir of [path.join(ext, 'out', 'renderer', 'pwa'), path.join(ext, 'public', 'pwa')]) {
  if (!fs.existsSync(dir)) continue;
  for (const s of [180, 192, 512]) {
    const f = path.join(dir, `icon-${s}.png`);
    if (fs.existsSync(f)) fs.copyFileSync(PNG(s), f);
  }
  notes.push('pwa icons: ' + path.relative(ext, dir));
}
fs.mkdirSync(path.join(ext, 'out', 'aiondx'), { recursive: true });
fs.copyFileSync(PNG(256), path.join(ext, 'out', 'aiondx', 'app.png'));
notes.push('out/aiondx/app.png');
fs.copyFileSync(path.join(__dirname, 'aiondx-cache.js'), path.join(ext, 'out', 'aiondx', 'aiondx-cache.js'));
notes.push('out/aiondx/aiondx-cache.js');
fs.copyFileSync(path.join(__dirname, 'aiondx-restart.js'), path.join(ext, 'out', 'aiondx', 'aiondx-restart.js'));
notes.push('out/aiondx/aiondx-restart.js');
fs.copyFileSync(path.join(__dirname, 'aiondx-menu.js'), path.join(ext, 'out', 'aiondx', 'aiondx-menu.js'));
notes.push('out/aiondx/aiondx-menu.js');
fs.copyFileSync(path.join(__dirname, 'aiondx-window-guard.js'), path.join(ext, 'out', 'aiondx', 'aiondx-window-guard.js'));
notes.push('out/aiondx/aiondx-window-guard.js');
fs.copyFileSync(path.join(__dirname, 'aiondx-dialogs.js'), path.join(ext, 'out', 'aiondx', 'aiondx-dialogs.js'));
notes.push('out/aiondx/aiondx-dialogs.js');
fs.copyFileSync(path.join(__dirname, 'aiondx-outside-net.js'), path.join(ext, 'out', 'aiondx', 'aiondx-outside-net.js'));
notes.push('out/aiondx/aiondx-outside-net.js');
fs.copyFileSync(path.join(__dirname, 'aiondx-docs.js'), path.join(ext, 'out', 'aiondx', 'aiondx-docs.js'));
notes.push('out/aiondx/aiondx-docs.js');
fs.copyFileSync(path.join(__dirname, 'aiondx-notices.js'), path.join(ext, 'out', 'aiondx', 'aiondx-notices.js'));
notes.push('out/aiondx/aiondx-notices.js');
fs.copyFileSync(path.join(__dirname, 'aiondx-accounts.js'), path.join(ext, 'out', 'aiondx', 'aiondx-accounts.js'));
notes.push('out/aiondx/aiondx-accounts.js');
fs.copyFileSync(path.join(__dirname, 'aiondx-codex-accounts.js'), path.join(ext, 'out', 'aiondx', 'aiondx-codex-accounts.js'));   // ChatGPT accounts (0.28.10)
notes.push('out/aiondx/aiondx-codex-accounts.js');
for (const f of ['dxdocs.js', 'dxcharts.js', 'dxdocs-md.js', 'dxdocs-word.js', 'aiondx-dxdocs-main.js', 'aiondx-places-main.js', 'aiondx-skills-main.js', 'aiondx-skillhub.js', 'aiondx-wake.js']) { fs.copyFileSync(path.join(__dirname, f), path.join(ext, 'out', 'aiondx', f)); notes.push('out/aiondx/' + f); }
fs.copyFileSync(path.join(__dirname, '..', '0026-browser-connector', 'aiondx-browser-main.js'), path.join(ext, 'out', 'aiondx', 'aiondx-browser-main.js'));
notes.push('out/aiondx/aiondx-browser-main.js');
// DX Docs' Markdown renderer, loaded in the page before aiondx-ui.js
fs.copyFileSync(path.join(__dirname, 'dxdocs-md.js'), path.join(ext, 'out', 'renderer', 'aiondx-dxdocs-md.js'));
notes.push('out/renderer/aiondx-dxdocs-md.js');
// charts (R-125): drawn by the page from a doc's chart blocks; loaded before the Markdown renderer
fs.copyFileSync(path.join(__dirname, 'dxcharts.js'), path.join(ext, 'out', 'renderer', 'aiondx-dxcharts.js'));
notes.push('out/renderer/aiondx-dxcharts.js');
// diagrams (R-125): the app's own Mermaid (AionUi draws chat diagrams with it), copied where the page can load it when a doc has one
{
  const mm = path.join(ext, 'node_modules', 'mermaid', 'dist', 'mermaid.min.js');
  if (fs.existsSync(mm)) { fs.copyFileSync(mm, path.join(ext, 'out', 'renderer', 'aiondx-mermaid.min.js')); notes.push('out/renderer/aiondx-mermaid.min.js'); }
  else notes.push('no node_modules/mermaid/dist/mermaid.min.js: DX Docs diagrams show as their text');
}
// formulas (DX Docs mirror): the app's own KaTeX, its script, its styles and its woff2 fonts, loaded by the page when a doc has a formula
{
  const kd = path.join(ext, 'node_modules', 'katex', 'dist');
  const out = path.join(ext, 'out', 'renderer', 'aiondx-katex');
  if (fs.existsSync(path.join(kd, 'katex.min.js'))) {
    fs.mkdirSync(path.join(out, 'fonts'), { recursive: true });
    for (const f of ['katex.min.js', 'katex.min.css']) fs.copyFileSync(path.join(kd, f), path.join(out, f));
    for (const f of fs.readdirSync(path.join(kd, 'fonts')).filter((x) => x.endsWith('.woff2'))) fs.copyFileSync(path.join(kd, 'fonts', f), path.join(out, 'fonts', f));
    notes.push('out/renderer/aiondx-katex/ (KaTeX ' + (JSON.parse(fs.readFileSync(path.join(kd, '..', 'package.json'), 'utf8')).version || '?') + ')');
  } else notes.push('no node_modules/katex/dist: DX Docs formulas show as their text');
}
{
  const idx = path.join(ext, 'out', 'renderer', 'index.html');
  let h = fs.readFileSync(idx, 'utf8');
  if (!h.includes('aiondx-dxdocs-md.js')) {
    const tag = '<script src="./aiondx-ui.js" defer></script>';
    if (!h.includes(tag)) { console.error('0009: index.html has no aiondx-ui.js tag. Nothing more written.'); process.exit(1); }
    h = h.replace(tag, '<script src="./aiondx-dxdocs-md.js" defer></script>\n    ' + tag);
    fs.writeFileSync(idx, h);
    notes.push('index.html: aiondx-dxdocs-md.js');
  }
  if (!h.includes('aiondx-dxcharts.js')) {
    const tag = '<script src="./aiondx-dxdocs-md.js" defer></script>';
    h = h.replace(tag, '<script src="./aiondx-dxcharts.js" defer></script>\n    ' + tag);
    fs.writeFileSync(idx, h);
    notes.push('index.html: aiondx-dxcharts.js');
  }
}
// Last, as it holds a hash of every script in the page itself: which scripts the page may run.
notes.push('index.html: the script rule, ' + require('./script-rule').write(ext) + ' scripts in the page itself');
for (const n of notes) console.log('0009: ' + n);
