#!/usr/bin/env node
/**
 * AionDX patch 0021-send-files-only: Send works with files attached and nothing typed.
 *
 *   node patches\0021-send-files-only\apply.js <extracted-asar-root>
 *
 * Written 2026-12-04 (R-164). AionUi's message box keeps Send, Enter and Save to Draft box off while the box is empty, whatever is
 * attached, so a picture alone could not be sent. The box already gets hasPendingAttachments from the Claude and Aion send boxes
 * (true while a file or an @ path is attached); this patch counts it as something to send:
 *
 *   const hasDraftToSend = input.trim().length > 0 || domSnippets.length > 0;      ->  ... || hasPendingAttachments
 *   if (!input.trim() && domSnippets.length === 0) return;   (in sendMessageHandler) ->  ... && !hasPendingAttachments
 *
 * Nothing is written into the box. Send boxes that do not pass the prop (it defaults to false) behave as before. AionCore's own
 * check that a message is not empty is changed to match in core-0027.
 *
 * SAFETY. Three regexes that survive the bundler renaming variables: the prop's default in the component's arguments, the
 * hasDraftToSend line (anchored on the Save to Draft box label that follows it) and the submit check (anchored on the "[sendbox]"
 * submit log that follows it). Exactly one match each, in one file, or nothing is written and the exit code is 1. Re-running on a
 * patched tree finds the marker and changes nothing.
 */
'use strict';

const fs = require('fs');
const path = require('path');

// hasPendingAttachments:Z=!1
const PROP = /hasPendingAttachments:([\w$]+)=!1/g;
// Et=m.trim().length>0||xe.length>0,jn=N("conversation.commandQueue.addToQueue"
const DRAFT = /([\w$]+)=([\w$]+)\.trim\(\)\.length>0\|\|([\w$]+)\.length>0,(?=[\w$]+=[\w$]+\("conversation\.commandQueue\.addToQueue")/g;
// if(!m.trim()&&xe.length===0)return;console.info("[sendbox]",{event:"submit"
const SUBMIT = /if\(!([\w$]+)\.trim\(\)&&([\w$]+)\.length===0\)return;(?=console\.info\("\[sendbox\]",\{event:"submit")/g;
const MARK = '/*aiondx-0021*/';
const DONE = /\/\*aiondx-0021\*\//;

function one(re, text, what) {
  const all = text.match(re) || [];
  re.lastIndex = 0;
  if (all.length !== 1) throw new Error(what + ': expected 1 match, found ' + all.length);
}

function patchFile(text) {
  if (DONE.test(text)) return { text, note: 'already done' };
  if (text.indexOf('event:"submit"') < 0) return null;
  one(PROP, text, 'hasPendingAttachments prop');
  one(DRAFT, text, 'hasDraftToSend');
  one(SUBMIT, text, 'the submit check');
  const prop = new RegExp(PROP.source).exec(text)[1];
  let out = text.replace(DRAFT, (m, v, input, snips) => v + '=' + input + '.trim().length>0||' + snips + '.length>0||' + MARK + prop + ',');
  out = out.replace(SUBMIT, (m, input, snips) => 'if(!' + input + '.trim()&&' + snips + '.length===0&&' + MARK + '!' + prop + ')return;');
  return { text: out, note: 'Send counts hasPendingAttachments (' + prop + ')' };
}

function main(argv) {
  const root = argv[0];
  if (!root) { console.error('usage: node apply.js <extracted-asar-root>'); return 2; }
  const dir = path.join(root, 'out', 'renderer', 'assets');
  try {
    const hits = [];
    for (const n of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
      const p = path.join(dir, n);
      const t = fs.readFileSync(p, 'utf8');
      if (t.indexOf('[sendbox]') < 0) continue;
      const r = patchFile(t);
      if (r) hits.push({ n, p, t, r });
    }
    if (hits.length !== 1) throw new Error('expected the message box in 1 file, found ' + hits.length + (hits.length ? ' (' + hits.map((h) => h.n).join(', ') + ')' : ''));
    const h = hits[0];
    if (h.r.text !== h.t) fs.writeFileSync(h.p, h.r.text);
    console.log('0021: ' + h.r.note + ' in ' + h.n);
    return 0;
  } catch (e) {
    console.error('0021: ' + e.message);
    return 1;
  }
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { patchFile, PROP, DRAFT, SUBMIT, DONE };
