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
    '  let sampledAt = 0, plan;',
    '  ipcMain.handle(' + JSON.stringify(channel) + ', (event, conversationId) => {',
    '    if (event.senderFrame !== event.sender.mainFrame || !event.senderFrame.url.startsWith("file:")) return null;',
    '    if (conversationId != null) return usage.contextForConversation(app.getPath("userData"), conversationId);',
    '    if (Date.now() - sampledAt >= 15000) { plan = usage.latestPlan(); sampledAt = Date.now(); }',
    '    return plan || null;',
    '  });',
    '})();',
    '',
  ].join('\n');
  const bridge = marker + '\nelectron.contextBridge.exposeInMainWorld("aiondxCodexUsage", {' +
    ' plan: () => electron.ipcRenderer.invoke(' + JSON.stringify(channel) + '),' +
    ' context: (conversationId) => electron.ipcRenderer.invoke(' + JSON.stringify(channel) + ', conversationId)' +
    ' });\n';
  if (!main.includes(marker)) fs.writeFileSync(mainPath, main + '\n' + hook);
  if (!preload.includes(marker)) fs.writeFileSync(preloadPath, preload.replace(anchor, bridge + anchor));
}

if (require.main === module) apply(process.argv[2]);
module.exports = apply;
