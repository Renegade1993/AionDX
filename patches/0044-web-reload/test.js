#!/usr/bin/env node
/**
 * node patches/0044-web-reload/test.js <folder with the app's out/, unpacked> [--old]
 * Runs the service worker that the app's server hands out, with stand-ins for what a browser gives it. No browser, no network.
 * --old: the same checks on the file as it is in that folder.
 */
'use strict';
const fs = require('node:fs');
const vm = require('node:vm');
const { patch, find } = require('./apply.js');

const args = process.argv.slice(2);
const root = args.find((a) => !a.startsWith('--'));
if (!root) { console.error('usage: node test.js <folder with out/> [--old]'); process.exit(2); }
let pass = 0;
let fail = 0;
const check = (name, ok, seen) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '   ' + JSON.stringify(seen))); };

const file = fs.readFileSync(find(root), 'utf8');
const source = args.includes('--old') ? file : patch(file);
const workers = [...source.matchAll(/const DISABLE_PWA_SW = `([\s\S]*?)`/g)];

/** Lets the worker take over. unregister: how the browser answers it. Says what was done, and whether the worker became active. */
async function activate(unregister) {
  const done = [];
  const on = {};
  const unhandled = [];
  const note = (e) => unhandled.push(String(e));
  process.on('unhandledRejection', note);
  const self = {
    addEventListener: (name, f) => { on[name] = f; },
    skipWaiting: () => done.push('skipWaiting'),
    clients: { claim: async () => { done.push('claim'); } },
    registration: { unregister: () => { done.push('unregister'); return unregister(); } },
  };
  const caches = { keys: async () => ['one', 'two'], delete: async (k) => { done.push('delete ' + k); return true; } };
  vm.runInNewContext(workers[0][1], { self, caches });
  let wait;
  on.install({ waitUntil: (p) => { wait = p; } });
  await wait;
  on.activate({ waitUntil: (p) => { wait = p; } });
  const active = await Promise.race([Promise.resolve(wait).then(() => true, () => false), new Promise((r) => setTimeout(() => r(false), 500))]);
  await new Promise((r) => setTimeout(r, 20));
  process.removeListener('unhandledRejection', note);
  return { active, done, unhandled };
}

(async () => {
  check('the server has one such worker', workers.length === 1, workers.length);
  const all = ['skipWaiting', 'delete one', 'delete two', 'claim', 'unregister'];
  const quick = await activate(async () => true);
  check('it clears the caches, takes the page over and takes itself out, in this order', JSON.stringify(quick.done) === JSON.stringify(all) && quick.active, quick);
  const held = await activate(() => new Promise(() => {}));
  check('it is active while taking itself out has not ended', held.active, held);
  check('it has asked to be taken out all the same', held.done.includes('unregister'), held);
  const refused = await activate(async () => { throw new Error('refused'); });
  check('it is active when it cannot be taken out, and no error is left open', refused.active && refused.unhandled.length === 0, refused);
  if (!args.includes('--old')) {
    check('a second run changes nothing', patch(source) === source);
    const lf = file.replace(/\r\n/g, '\n');
    check('line ends stay as they are', patch(lf.replace(/\n/g, '\r\n')) === patch(lf).replace(/\n/g, '\r\n'));
    let said = '';
    try { patch(lf.split('await self.clients.claim();').join('')); } catch (e) { said = e.message; }
    check('another worker is not touched', /found 0/.test(said), said);
  }
  console.log(`${pass} of ${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})();
