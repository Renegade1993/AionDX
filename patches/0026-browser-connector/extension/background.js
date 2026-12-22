// AionDX Browser: waits on AionDX (127.0.0.1) for a command, does it in this browser, answers. Which chat and account may use the browser is
// decided in AionDX, never here. The popup can pause it. Password fields are never read or typed into.
'use strict';
let looping = false;
const get = (k) => chrome.storage.local.get(k);
const set = (o) => chrome.storage.local.set(o);
const base = (port) => 'http://127.0.0.1:' + port;

async function note(text) {
  const { recent = [] } = await get('recent');
  recent.unshift({ at: Date.now(), text });
  await set({ recent: recent.slice(0, 30) });
}

async function tabInfo(t) { return { id: t.id, title: t.title || '', url: t.url || t.pendingUrl || '', active: !!t.active, window: t.windowId }; }
async function theTab(id) {
  if (id) return chrome.tabs.get(Number(id));
  const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!t) throw new Error('No tab is open.');
  return t;
}
async function inTab(tab, func, args) {
  let r;
  try { [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func, args }); }
  catch (e) { throw new Error('This page cannot be used by extensions (' + e.message + ').'); }
  if (r.result && r.result.error) throw new Error(r.result.error);
  return r.result;
}
function loaded(tabId, ms) {
  return new Promise((resolve) => {
    const done = () => { chrome.tabs.onUpdated.removeListener(on); clearTimeout(t); resolve(); };
    const on = (id, info) => { if (id === tabId && info.status === 'complete') done(); };
    const t = setTimeout(done, ms);
    chrome.tabs.onUpdated.addListener(on);
    chrome.tabs.get(tabId).then((tab) => { if (tab.status === 'complete') done(); }, done);
  });
}

// runs in the page: its text and the things that can be pressed or typed into, each with a ref
function pageRead() {
  const seen = (el) => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const items = [];
  let n = 0;
  document.querySelectorAll('a[href], button, input, select, textarea, [role="button"], [role="link"], [contenteditable="true"]').forEach((el) => {
    if (items.length >= 200 || !seen(el) || el.type === 'hidden') return;
    const ref = 'e' + (++n);
    el.setAttribute('data-aiondx-ref', ref);
    const tag = el.tagName.toLowerCase();
    const label = (el.getAttribute('aria-label') || el.innerText || el.placeholder || el.title || el.name || (el.type !== 'password' && el.value) || '').trim().replace(/\s+/g, ' ').slice(0, 120);
    const it = { ref, tag, label };
    if (tag === 'input') it.type = el.type;
    if (tag === 'a') it.href = el.href.slice(0, 300);
    items.push(it);
  });
  return { title: document.title, url: location.href, text: (document.body ? document.body.innerText : '').slice(0, 20000), items };
}
function pageClick(ref) {
  const el = document.querySelector('[data-aiondx-ref="' + ref + '"]');
  if (!el) return { error: 'No element ' + ref + ' on this page any more. Read the page again.' };
  el.scrollIntoView({ block: 'center' });
  el.click();
  return { clicked: ref };
}
function pageType(ref, text, submit) {
  const el = document.querySelector('[data-aiondx-ref="' + ref + '"]');
  if (!el) return { error: 'No element ' + ref + ' on this page any more. Read the page again.' };
  if (el.type === 'password') return { error: 'AionDX does not type into password fields. Ask the user to sign in.' };
  el.scrollIntoView({ block: 'center' });
  el.focus();
  if (el.isContentEditable) { document.execCommand('selectAll'); document.execCommand('insertText', false, text); }
  else {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  if (submit) {
    const form = el.form;
    if (form && form.requestSubmit) form.requestSubmit();
    else el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
  }
  return { typed: ref };
}

async function run(cmd) {
  const a = cmd.args || {};
  if (cmd.action === 'tabs') return Promise.all((await chrome.tabs.query({})).map(tabInfo));
  if (cmd.action === 'open') {
    if (!/^https?:\/\//i.test(a.url || '')) throw new Error('Give a web address starting with http:// or https://.');
    const t = a.tab ? await chrome.tabs.update(Number(a.tab), { url: a.url }) : await chrome.tabs.create({ url: a.url, active: false });
    if (!a.tab) { const { opened = [] } = await get('opened'); await set({ opened: opened.concat([t.id]).slice(-100) }); }
    await loaded(t.id, 15000);
    return tabInfo(await chrome.tabs.get(t.id));
  }
  const tab = await theTab(a.tab);
  if (cmd.action === 'read') return Object.assign({ tab: tab.id }, await inTab(tab, pageRead));
  if (cmd.action === 'click') { const r = await inTab(tab, pageClick, [String(a.ref || '')]); await new Promise((ok) => setTimeout(ok, 500)); await loaded(tab.id, 10000); return r; }
  if (cmd.action === 'type') { const r = await inTab(tab, pageType, [String(a.ref || ''), String(a.text == null ? '' : a.text), !!a.submit]); if (a.submit) await loaded(tab.id, 10000); return r; }
  if (cmd.action === 'screenshot') {
    await chrome.tabs.update(tab.id, { active: true });
    await new Promise((ok) => setTimeout(ok, 300));
    return { tab: tab.id, png: (await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' })).split(',')[1] };
  }
  if (cmd.action === 'close') {
    const { opened = [] } = await get('opened');
    if (opened.indexOf(tab.id) < 0) throw new Error('Only tabs an agent opened can be closed this way.');
    await chrome.tabs.remove(tab.id);
    return { closed: tab.id };
  }
  throw new Error('Unknown action ' + cmd.action);
}

async function loop() {
  if (looping) return;
  looping = true;
  try {
    for (;;) {
      const { token, port, paused } = await get(['token', 'port', 'paused']);
      if (!token || paused) break;
      let res;
      try { res = await fetch(base(port) + '/ext/poll', { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' }); }
      catch (e) { await set({ status: 'AionDX is not running' }); break; }   // the alarm tries again
      if (res.status === 401) { await set({ token: null, status: 'Removed in AionDX. Pair again.' }); break; }
      await set({ status: 'Connected' });
      const body = await res.json().catch(() => ({}));
      const cmd = body.command;
      if (!cmd) continue;
      let out;
      try {
        const nowPaused = (await get('paused')).paused;
        if (nowPaused) throw new Error('The user paused AionDX Browser.');
        await note(cmd.action + (cmd.args && cmd.args.url ? ' ' + cmd.args.url : ''));
        out = { id: cmd.id, ok: true, value: await run(cmd) };
      } catch (e) { out = { id: cmd.id, ok: false, error: e.message }; }
      await fetch(base(port) + '/ext/result', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(out) }).catch(() => {});
    }
  } finally { looping = false; }
}

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return false;
  if (m.op === 'pair') {
    (async () => {
      try {
        const res = await fetch(base(m.port) + '/ext/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: m.code, name: m.name }) });
        const body = await res.json();
        if (!res.ok) return reply({ ok: false, error: body.error });
        await set({ token: body.token, port: m.port, name: body.name, paused: false, status: 'Connected' });
        loop();
        reply({ ok: true, name: body.name });
      } catch (e) { reply({ ok: false, error: 'AionDX did not answer on port ' + m.port + '. Is it open?' }); }
    })();
    return true;
  }
  if (m.op === 'wake') { loop(); reply({ ok: true }); }
  return false;
});
chrome.alarms.create('aiondx', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(() => loop());
chrome.runtime.onStartup.addListener(() => loop());
chrome.runtime.onInstalled.addListener(() => loop());
loop();
