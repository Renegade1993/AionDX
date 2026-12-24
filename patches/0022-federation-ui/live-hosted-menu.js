'use strict';
/**
 * live-hosted-menu.js - what the team page does for an agent that works for a team on another PC, in a real app with AionUi's own menus:
 * the model part of its menu is off and says why, its effort can still be set, its mode picker stays shut, and a refused /model goes back
 * into the message box. A function, not a test of its own: the caller has the app open on that agent's team page.
 *
 *   const { hostedMenu } = require('.../live-hosted-menu.js');
 *   await hostedMenu(app, { slot, check, reason: /part of the core's sentence/, effort: 'high', shot: async (name) => {} });
 *
 * app: what tools/live-app.js gives back (js, send, key). slot: the agent's slot_id. check(name, ok, detail) counts. The agent has to be
 * running with a model that has effort levels; `effort` is one of them that isn't set yet. Leaves nothing in the message box.
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, ms, every) => { let v; for (const end = Date.now() + ms; ;) { v = await what(); if (v || Date.now() > end) return v; await sleep(every || 250); } };
const MENU = `[...document.querySelectorAll('.arco-dropdown-menu')].filter((e) => !e.closest('[class*="aiondx-"]') && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden')`;

function hands(app) {
  const mouse = (at, type, more) => app.send('Input.dispatchMouseEvent', Object.assign({ type, x: at.x, y: at.y }, more));
  const js = async (s) => { const r = await app.js(s); return r && r.__error ? undefined : r; };
  /** where a control can be pressed, once nothing lies over it */
  const aim = (sel) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, t = document.elementFromPoint(x, y); return t && (e.contains(t) || t.contains(e)) ? { x, y } : null; })()`);
  const pressAt = async (at) => { await mouse(at, 'mouseMoved'); await sleep(100); await mouse(at, 'mousePressed', { button: 'left', clickCount: 1 }); await sleep(60); await mouse(at, 'mouseReleased', { button: 'left', clickCount: 1 }); await sleep(500); };
  const press = async (sel) => { const at = await until(() => aim(sel), 15000); if (!at) return false; await pressAt(at); return true; };
  const heads = () => js(`${MENU}.flatMap((e) => [...e.querySelectorAll('.arco-dropdown-menu-pop-header, .arco-dropdown-menu-item')]).map((e) => e.textContent.trim().slice(0, 40) + (e.getAttribute('aria-disabled') === 'true' && getComputedStyle(e).pointerEvents === 'none' ? ' | off' : ''))`);
  const away = async () => { await mouse({ x: 5, y: 5 }, 'mouseMoved'); await app.key('Escape'); await sleep(500); };
  const why = () => js(`(document.querySelector('[data-testid="fed-mode-fixed"]') || {}).textContent || ''`);
  return { js, mouse, press, pressAt, heads, away, why };
}

async function hostedMenu(app, { slot, check, reason, effort = 'high', shot = async () => {} }) {
  const { js, mouse, press, pressAt, heads, away, why } = hands(app), col = `[data-slot-id="${slot}"]`;
  // every request that changes something, with its answer
  await js(`(() => { if (window.__lhm) { window.__lhm.length = 0; return 0; } const L = window.__lhm = [], f = window.fetch; window.fetch = function (i, o) { const p = f.apply(this, arguments), m = String((o && o.method) || (i && i.method) || 'GET').toUpperCase(), u = String(i && i.url ? i.url : i);
    if (m !== 'GET' && /config-options|\\/messages|\\/model|session-mode/.test(u)) p.then((r) => L.push({ m, u: u.replace(/^.*?\\/api/, '/api'), b: String((o && o.body) || '').slice(0, 200), s: r.status })).catch(() => {}); return p; }; return 0; })()`);
  const sent = (re) => js(`window.__lhm.filter((x) => ${re}.test(x.u))`);

  check('hosted: its mode picker is locked', !!(await until(() => js(`!!document.querySelector(${JSON.stringify(col + ' [data-aiondx-fixed]')})`), 30000)));
  await press(col + ' [data-testid="acp-model-selector"]');
  const said = await until(() => js(`(document.querySelector('[data-testid="fed-model-fixed"]') || {}).textContent || ''`), 5000), menu = await heads();
  await shot('hosted-model');
  check('hosted: the menu has the parts Model and Effort, and only Model is off', Array.isArray(menu) && menu.length === 2 && /\| off$/.test(menu[0]) && !/\| off$/.test(menu[1]), JSON.stringify(menu));
  check('hosted: it says why', said === 'This agent works for a team on another PC, so it stays on the model you accepted it with.', said);
  const over = async (i) => {
    const at = await js(`(() => { const m = ${MENU}[0], e = m && m.querySelectorAll('.arco-dropdown-menu-pop-header')[${i}]; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!at) return []; await mouse(at, 'mouseMoved'); await sleep(200); await mouse({ x: at.x + 3, y: at.y }, 'mouseMoved'); await sleep(900); return heads();
  };
  const onModel = await over(0); check('hosted: pointing at Model opens no list', onModel.length === 2, JSON.stringify(onModel));
  const onEffort = await over(1); await shot('hosted-effort');
  check('hosted: pointing at Effort opens its levels', onEffort.length > 2, JSON.stringify(onEffort));
  const level = await js(`(() => { const e = [...document.querySelectorAll('.arco-dropdown-menu-item')].find((x) => x.getClientRects().length && new RegExp('^\\\\W*' + ${JSON.stringify(effort)} + '\\\\b', 'i').test(x.textContent.trim())); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (level) await pressAt(level);
  const set = await until(async () => { const l = await sent('/config-options/'); return l && l.length && l; }, 8000);
  check('hosted: and one of them can be set', !!set && set.length === 1 && set[0].s === 200 && set[0].b.includes(effort), JSON.stringify([!!level, set]));
  await away();
  await press(col + ' [data-testid="mode-selector"] button');
  const fixed = await why(), opened = await heads(); await shot('hosted-mode');
  check('hosted: its mode picker doesn\'t open and says why', /stays in the mode you accepted it in/.test(fixed) && !opened.length, JSON.stringify([fixed, opened]));
  await away();

  const box = col + ' textarea', value = () => js(`(document.querySelector(${JSON.stringify(box)}) || {}).value`), refusals = async () => ((await sent('/\\/messages/')) || []).filter((x) => x.s === 409);
  await press(box); await app.send('Input.insertText', { text: '/model opus' }); await sleep(800);
  await app.key('Enter'); await sleep(1500);
  if (!(await refusals()).length) { await app.key('Enter'); }   // the first one took the command from AionUi's list
  await until(async () => (await refusals()).length, 8000); await sleep(1500); await shot('hosted-refused');
  const no = await refusals(), back = String(await value()).trim();
  check('hosted: /model is sent once and refused', no.length === 1, JSON.stringify(await sent('/\\/messages/')));
  check('hosted: what was typed is back in the message box', back === '/model opus', back);
  const inChat = await js(`(document.querySelector(${JSON.stringify(col)}) || {}).innerText || ''`);
  check('hosted: and the chat shows the reason', reason.test(inChat), String(inChat).slice(-400));
  await js(`(() => { const e = document.querySelector(${JSON.stringify(box)}); if (e) { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(e, ''); e.dispatchEvent(new Event('input', { bubbles: true })); } return 0; })()`);
}
module.exports = { hostedMenu, hands };
