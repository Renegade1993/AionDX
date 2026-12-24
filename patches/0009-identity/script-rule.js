#!/usr/bin/env node
/**
 * script-rule.js - which scripts the app's page may run (patches/0009-identity): its own files, and the few written into index.html itself. The
 * rule is a Content-Security-Policy tag with the SHA-256 of each of those, so it has to be made after the last change to that file:
 * apply.js writes it, and tools\build-release.ps1 writes it again once the names are changed. The page also can't move its base address or
 * embed an object. Styles, pictures and connections stay as they are.
 *
 *   node patches\0009-identity\script-rule.js <extracted asar dir>            writes the rule (again)
 *   node patches\0009-identity\script-rule.js <extracted asar dir> --check    says whether it fits the page
 */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const TAG = /[ \t]*<meta http-equiv="Content-Security-Policy"[^>]*>\r?\n?/gi;
const CHARSET = /<meta charset=[^>]*>(\r?\n)?/i;
/** The scripts written into the page, as the browser hashes them: with plain line ends. */
const inline = (html) => [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)].filter((m) => !/\ssrc\s*=/i.test(m[1])).map((m) => m[2].replace(/\r\n?/g, '\n'));
const hash = (text) => "'sha256-" + crypto.createHash('sha256').update(text, 'utf8').digest('base64') + "'";
const rule = (html) => ["script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' blob:", ...new Set(inline(html).map(hash))].join(' ') + "; base-uri 'none'; object-src 'none'";

function withRule(html) {
  const plain = html.replace(TAG, '');
  if ((plain.match(new RegExp(CHARSET, 'gi')) || []).length !== 1) throw new Error('index.html: expected one <meta charset>');
  return plain.replace(CHARSET, (tag, end) => tag + (end ? '    ' : '') + '<meta http-equiv="Content-Security-Policy" content="' + rule(plain) + '" />' + (end || ''));
}
/** '' when the page has exactly the rule that fits it, else what is wrong. */
function wrong(html) {
  const tags = html.match(TAG) || [];
  if (tags.length !== 1) return tags.length + ' rules in the page, not one';
  if (html.indexOf(tags[0].trim()) > html.search(/<script\b/i)) return 'the rule comes after a script';
  const missing = inline(html).filter((s) => !tags[0].includes(hash(s)));
  if (missing.length) return missing.length + ' script(s) in the page are not in the rule: ' + missing[0].trim().slice(0, 80);
  return tags[0].includes('content="' + rule(html) + '"') ? '' : 'the rule is not the one this script writes';
}
function write(ext) {
  const file = path.join(ext, 'out', 'renderer', 'index.html');
  const html = withRule(fs.readFileSync(file, 'utf8'));
  if (wrong(html)) throw new Error(wrong(html));
  fs.writeFileSync(file, html);
  return inline(html).length;
}
module.exports = { withRule, wrong, inline, hash, write };

if (require.main === module) {
  const ext = process.argv[2];
  if (!ext) { console.error('usage: node script-rule.js <extracted asar dir> [--check]'); process.exit(2); }
  try {
    if (process.argv.includes('--check')) {
      const w = wrong(fs.readFileSync(path.join(ext, 'out', 'renderer', 'index.html'), 'utf8'));
      if (w) throw new Error(w);
      console.log('script rule: fits the page');
    } else console.log('script rule: written, ' + write(ext) + ' scripts in the page itself');
  } catch (e) { console.error('script rule: ' + e.message); process.exit(1); }
}
