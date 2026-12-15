'use strict';

const fs = require('node:fs');
const path = require('node:path');

const channel = 'aiondx:codex-usage';
const marker = '/* AIONDX-0024 */';
const anchor = 'const backendPort = electron.ipcRenderer.sendSync("get-backend-port");';

function apply(root) {
  const mainPath = path.join(root, 'out', 'main', 'index.js');
  const preloadPath = path.join(root, 'out', 'preload', 'index.js');
  const main = fs.readFileSync(mainPath, 'utf8');
  const preload = fs.readFileSync(preloadPath, 'utf8');
  if (!main.includes('ipcMain') || preload.split(anchor).length !== 2) {
    throw new Error('0024: main or preload anchor missing');
  }

  const hook = [
    marker,
    '(() => {',
    '  const { app, ipcMain } = require("electron");',
    '  const path = require("node:path");',
    '  const usage = require(path.join(process.resourcesPath, "aiondx", "bin", "codex-usage.js"));',
    // 0.28.10: each chat's own ChatGPT account (aiondx-codex-accounts.js, patch 0009): its folder's readings, named for the account
    '  let accts = null;',
    '  try { accts = require(path.join(__dirname, "..", "aiondx", "aiondx-codex-accounts.js")).create({ dataDir: () => app.getPath("userData") }); } catch {}',
    '  const homeFor = (conv) => { try { return accts ? accts.homeFor(conv) : null; } catch { return null; } };',
    '  const plans = {};',
    '  const planOf = (conv) => {',
    '    const h = homeFor(conv) || { id: "default", label: "ChatGPT", home: undefined };',
    '    const c = plans[h.id];',
    '    if (!c || Date.now() - c.at >= 15000) plans[h.id] = { at: Date.now(), plan: usage.latestPlan(h.home || undefined) };',
    '    const p = plans[h.id].plan;',
    '    return p ? Object.assign({}, p, { account: h.label, accountId: h.id }) : null;',
    '  };',
    '  ipcMain.handle(' + JSON.stringify(channel) + ', (event, arg) => {',
    '    if (event.senderFrame !== event.sender.mainFrame || !event.senderFrame.url.startsWith("file:")) return null;',
    '    if (arg && typeof arg === "object") return planOf(typeof arg.plan === "string" ? arg.plan : null);',
    '    if (arg != null) { const h = homeFor(arg); return usage.contextForConversation(app.getPath("userData"), arg, h && h.home); }',
    '    return planOf(null);',
    '  });',
    '})();',
    '',
  ].join('\n');
  const bridge = marker + '\nelectron.contextBridge.exposeInMainWorld("aiondxCodexUsage", {' +
    ' plan: (conversationId) => electron.ipcRenderer.invoke(' + JSON.stringify(channel) + ', { plan: conversationId || null }),' +
    ' context: (conversationId) => electron.ipcRenderer.invoke(' + JSON.stringify(channel) + ', conversationId)' +
    ' });\n';
  if (!main.includes(marker)) fs.writeFileSync(mainPath, main + '\n' + hook);
  if (!preload.includes(marker)) fs.writeFileSync(preloadPath, preload.replace(anchor, bridge + anchor));
}

if (require.main === module) apply(process.argv[2]);
module.exports = apply;
