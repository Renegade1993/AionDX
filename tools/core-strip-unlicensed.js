#!/usr/bin/env node
/**
 * core-strip-unlicensed.js - leaves out of AionCore what AionDX has no right to hand on (December 22nd, 2026).
 *
 *   node tools\core-strip-unlicensed.js <aioncore-checkout>     before the build: remove it from the checkout
 *   node tools\core-strip-unlicensed.js --check <aioncore.exe>  after it: exit 1 if any of it is in the program
 *
 * AionCore's built-in "pdf" skill is Anthropic's, under terms that forbid copying and distributing it (its own LICENSE.txt). AionCore
 * compiles the built-in skills into the program, so every installer carried it. It is a step of the build, not a core patch, because a
 * patch that deletes the folder would have to quote its text.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const SKILLS = ['pdf'];
const MARK = '\u00a9 2025 Anthropic, PBC. All rights reserved';

/** Removes the skills and their names in the built-in assistants. Throws when the checkout is not laid out as expected. */
function strip(checkout) {
  const notes = [];
  const app = ['aionui-app', 'aiondx-app'].map((n) => path.join(checkout, 'crates', n)).find((p) => fs.existsSync(p));
  if (!app) throw new Error('no app crate in ' + checkout);
  const skills = path.join(app, 'assets', 'builtin-skills');
  if (!fs.existsSync(skills)) throw new Error('no builtin-skills folder in ' + app);
  for (const name of SKILLS) {
    const dir = path.join(skills, name);
    if (fs.existsSync(dir)) { fs.rmSync(dir, { recursive: true, force: true }); notes.push('removed built-in skill ' + name); }
    else notes.push('built-in skill ' + name + ': not there');
  }
  const file = path.join(app, 'assets', 'builtin-assistants', 'assistants.json');
  const text = fs.readFileSync(file, 'utf8');
  let out = text;
  for (const name of SKILLS) {
    // the name as a list entry, with whichever comma goes with it, so the rest of the file stays byte for byte
    out = out.replace(new RegExp('"' + name + '"\\s*,\\s*', 'g'), '').replace(new RegExp(',\\s*"' + name + '"(?=\\s*\\])', 'g'), '').replace(new RegExp('\\[\\s*"' + name + '"\\s*\\]', 'g'), '[]');
  }
  JSON.parse(out);
  if (out !== text) { fs.writeFileSync(file, out); notes.push('taken off the built-in assistants that listed it'); }
  return notes;
}

/** True when the program still carries the skill's licence line. */
function carries(exe) {
  const buf = fs.readFileSync(exe);
  return buf.indexOf(Buffer.from(MARK, 'utf8')) >= 0;
}

if (require.main === module) {
  const [a, b] = process.argv.slice(2);
  try {
    if (a === '--check') {
      if (carries(b)) { console.error('core-strip-unlicensed: ' + b + ' contains a skill AionDX may not distribute. Build AionCore again (tools\\build-aioncore.ps1 -Patched).'); process.exit(1); }
      console.log('core-strip-unlicensed: clean');
    } else if (a) for (const n of strip(a)) console.log('core-strip-unlicensed: ' + n);
    else { console.error('usage: node tools\\core-strip-unlicensed.js <aioncore-checkout> | --check <aioncore.exe>'); process.exit(2); }
  } catch (e) { console.error('core-strip-unlicensed: ' + e.message); process.exit(1); }
}
module.exports = { strip, carries, MARK };
