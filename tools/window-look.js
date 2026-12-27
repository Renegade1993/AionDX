#!/usr/bin/env node
/**
 * window-look.js - what a doc drawn for an agent (aiondx doc look) asks other computers for. The doc has a diagram of each kind that names an address
 * (patches/0032-outside-content/test-diagrams.js), a picture, and a drawing with a picture in it. A server on this PC stands in for the internet and counts.
 *
 *   node tools\window-look.js <folder with the page's files, out\renderer> [--mermaid <file>]     the page alone in headless Edge: what it would ask for
 * In the app it is part of test-live-window-desk.js (inApp below).
 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), { execFile } = require('child_process');
const P = path.join(__dirname, '..', 'patches'), sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The internet's stand-in: { O, rule, asked, close }. */
const internet = () => new Promise((ok) => { const asked = [], lines = { count: 0 }, s = http.createServer((q, a) => { asked.push(q.url); a.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' }); a.end('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'); });
  s.on('connection', () => { lines.count++; });   // a connection without a question counts too
  s.listen(0, '127.0.0.1', () => ok({ lines, O: 'http://pictures.example:' + s.address().port, rule: '--host-resolver-rules=MAP pictures.example 127.0.0.1', asked, close: () => { s.closeAllConnections(); s.close(); } })); });
function doc(O) {
  const D = require(path.join(P, '0032-outside-content', 'test-diagrams.js'))(O), all = { 'a picture of a node': 'flowchart LR\n  A@{ img: "' + O + '/own-node.png", label: "x", pos: "t", w: 60, h: 60 } --> B', ...D.LABEL, ...D.BAD };
  return { count: Object.keys(all).length, text: '# A made-up doc\n\n![outside](' + O + '/own-doc.png)\n\n```svg\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><image href="' + O + '/own-svg.png" width="9" height="9"/><rect width="9" height="9" fill="#1a7f37"/></svg>\n```\n\n' + Object.entries(all).map(([k, v]) => '## ' + k + '\n\n```mermaid\n' + v + '\n```\n').join('\n') + '\n' + D.GOOD.map((v) => '```mermaid\n' + v + '\n```\n').join('\n') };
}
const place = (root, O) => { const docsDir = path.join(root, 'DX Docs'), d = doc(O); fs.mkdirSync(docsDir, { recursive: true }); fs.writeFileSync(path.join(docsDir, 'look.md'), d.text); return { docsDir, text: d.text, count: d.count }; };

/** In a running copy: asks for the look as aiondx doc look does. { answer, asked, png } */
async function inApp(userData, root, net) {
  const { docsDir } = place(root, net.O), dir = [userData, ...fs.readdirSync(userData).map((n) => path.join(userData, n))].map((d) => path.join(d, 'dx-look')).find((d) => fs.existsSync(d)), id = path.join(dir, 'look-made-up'); 
  if (!dir) return { answer: 'the app has no dx-look folder', asked: [], lines: 0 };
  net.asked.length = 0; net.lines.count = 0;
  fs.writeFileSync(id + '.part', JSON.stringify({ docsDir, doc: 'look', tab: '', what: 'doc', index: 0 })); fs.renameSync(id + '.part', id + '.req.json');
  for (let i = 0; i < 300 && !fs.existsSync(id + '.done.json'); i++) await sleep(100);
  await sleep(500);
  const answer = fs.existsSync(id + '.done.json') ? JSON.parse(fs.readFileSync(id + '.done.json', 'utf8')) : null;
  return { answer, asked: [...new Set(net.asked)].sort(), lines: net.lines.count };
}

async function inEdge(renderer, mermaid) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiondx-look-')), net = await internet(), files = path.join(root, 'renderer'), { docsDir, text, count } = place(root, net.O);
  fs.mkdirSync(files); fs.copyFileSync(mermaid || path.join(renderer, 'aiondx-mermaid.min.js'), path.join(files, 'aiondx-mermaid.min.js'));
  const page = path.join(root, 'look.html'); fs.writeFileSync(page, require(path.join(P, '0009-identity', 'aiondx-dxdocs-main.js')).lookPage(text, { what: 'doc' }, docsDir, files));
  const out = await new Promise((r) => execFile('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions', '--allow-file-access-from-files', net.rule, '--user-data-dir=' + path.join(root, 'edge'), '--timeout=20000', '--virtual-time-budget=15000', '--dump-dom', require('url').pathToFileURL(page).href], { timeout: 60000, maxBuffer: 1e8 }, (e, o) => r(o || '')));
  net.close();
  return { diagrams: count, title: (/<title>([^<]*)/.exec(out) || [])[1], drawn: (out.match(/<svg id="/g) || []).length, asked: [...new Set(net.asked)].sort(), root };
}
if (require.main === module) { const m = process.argv.indexOf('--mermaid'); inEdge(path.resolve(process.argv[2] || ''), m > 0 ? path.resolve(process.argv[m + 1]) : null).then((r) => { console.log(JSON.stringify(r, null, 1).replace(/\n\s+"\//g, ' "/')); process.exit(0); }); }
module.exports = { internet, inApp, inEdge };
