#!/usr/bin/env node
/**
 * AionDX patch 0044-web-reload: with web access on, a reload in the browser comes back at once.
 *
 *   node patches\0044-web-reload\apply.js <extracted-asar-root> [--check]
 *
 * out/main/chunks/static-server-*.js: the server hands out a service worker that only clears up and takes itself out. It's active as soon as
 * it has cleared up; taking itself out goes on beside that, so it doesn't have to come before an update the page has asked for.
 *
 * Built on the 2.2.2 bundles, after 0033. The anchor must be there exactly once, or nothing is written and the exit code is 1.
 * Running it again changes nothing.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const FROM = '    await self.clients.claim();\n    await self.registration.unregister();\n';
const TO = '    await self.clients.claim();\n    /* AIONDX-0044: not waited for */\n    self.registration.unregister().catch(() => {});\n';

function patch(source) {
  const crlf = source.includes('\r\n');
  const s = crlf ? source.replace(/\r\n/g, '\n') : source;
  if (s.split(TO).length === 2) return source;
  const n = s.split(FROM).length - 1;
  if (n !== 1) throw new Error('the service worker: expected 1 match, found ' + n);
  const out = s.replace(FROM, () => TO);
  return crlf ? out.replace(/\n/g, '\r\n') : out;
}

function find(root) {
  const dir = path.join(root, 'out', 'main', 'chunks');
  const names = fs.readdirSync(dir).filter((n) => /^static-server-.*\.js$/.test(n));
  if (names.length !== 1) throw new Error('expected 1 static-server file, found ' + names.length);
  return path.join(dir, names[0]);
}

function main(argv) {
  const root = argv.find((a) => !a.startsWith('--'));
  if (!root) { console.error('usage: node apply.js <extracted-asar-root> [--check]'); return 2; }
  try {
    const file = find(root);
    const before = fs.readFileSync(file, 'utf8');
    const after = patch(before);
    if (after !== before && !argv.includes('--check')) fs.writeFileSync(file, after);
    console.log('0044: ' + (after === before ? 'already done' : argv.includes('--check') ? 'fits' : 'patched'));
    return 0;
  } catch (e) {
    console.error('0044: NOT APPLIED, nothing written: ' + e.message);
    return 1;
  }
}

module.exports = { patch, find };
if (require.main === module) process.exit(main(process.argv.slice(2)));
