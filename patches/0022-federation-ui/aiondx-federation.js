/* AionDX patch 0022: Settings > Federation and Settings > People - this PC's side of working with other AionDX PCs.
 * docs/federation/CONTRACT.md rev 2 (§2 pairing, revocation; §3 grants, ask-first, limits; §5 the one view) and
 * IMPLEMENTATION-PLAN.md §9.2 (the admin API, /api/federation/admin/*, Session/Local only).
 * Two cards at the top of Settings > Remote (#/settings/webui), above patch 0020's Mobile card, each with its own item in the
 * settings sidebar after Mobile's, as 0020 does: a route of its own would mean patching the bundle's router.
 * Everything another PC sent (its names, its person's name, its teams, members and task subjects) goes on the page as text, never
 * as HTML, with control and bidi-override characters taken out. The page has no privileged path: every change goes through the
 * core's human-only admin routes. Needs qrcodegen.js (window.AionDxQrcodegen, patch 0020) for the pairing QR; without it the
 * code alone is shown. */
(function () {
  'use strict';
  if (window.__aionDxFed) return;

  var STATUS_MS = 3000, STATUS_WAIT_MS = 8000, PEERS_MS = 3000, ASK_MS = 2000, PEOPLE_MS = 10000, PAIR_MS = 1000, QUEUE_MS = 5000;
  var ROUTE = '#/settings/webui';
  var BASE = '/api/federation/admin';

  // FED-7's numbers, shown as the defaults in Limits.
  var LIMITS = [
    { key: 'msgPerMin', label: 'Messages a minute', max: 1000, def: 20 },
    { key: 'msgPerDay', label: 'Messages a day', max: 100000, def: 300 },
    { key: 'wakesPerHour', label: 'Agent turns an hour', hint: 'How often their messages may start a turn here (each one runs on your account). Past it, their mail waits unread.', max: 1000, def: 30 },
    { key: 'bodyKiB', label: 'Largest message (KiB)', min: 1, max: 64, def: 64 },
    { key: 'openHandoffsPerService', label: 'Open tasks they handed over, per service team', max: 20, def: 2 }
  ];
  var USED = { msgPerMin: 'msgMin', msgPerDay: 'msgDay', wakesPerHour: 'wakesHour', openHandoffsPerService: 'openHandoffs' };

  // CONTRACT §3.1's full set (ADMIN-API-ADDENDUM-1, amendments), each scoped to teams of this PC. The two member grants begin and end
  // with a shared member (a seat): they are listed while there is one, and never made or removed here.
  var CAPS = [
    { cap: 'msg.in', title: 'Message my teams', text: "Their agents may send messages to the teams you pick. A message only waits for that team's next turn; it can never act as you." },
    { cap: 'msg.out', title: 'Receive messages from my teams', text: 'The leads of the teams you pick may send messages to them.' },
    { cap: 'handoff.in', title: 'Hand tasks to my service teams', text: 'They may ask the teams you pick to do a task. The work runs here, on your account.' },
    { cap: 'handoff.out', title: 'Take tasks from my teams', text: 'The leads of the teams you pick may hand tasks to their service teams.' },
    { cap: 'view', title: 'See my teams', text: "A status snapshot of the teams you pick: names, members' states, and how many tasks are to do, in progress and done. Task subjects only go to your own PCs. Never messages, files or usage." },
    { cap: 'steer', title: 'Steer my team leads', text: "Their human may send one labelled message to the lead of a team you pick. It is not you, and it can't answer questions or change modes.", warn: true },
    { cap: 'member.host', title: 'Run members of their teams here', text: 'A member you accepted runs on this PC, on your account, for a team of theirs. It ends when that member is removed.', seat: true },
    { cap: 'member.seat', title: 'Run members of my teams on their PC', text: "A member of your team runs on their PC, on their account, and works only through the team's messages and board. It ends when that member is removed.", seat: true }
  ];
  // H4/R3-3: a grant that lets another person's input reach a team here is paused while that team doesn't ask before it acts.
  var GUARDED_WHAT = { 'msg.in': 'messages', 'handoff.in': 'tasks', 'handoff.out': 'handoff results', 'steer': 'steering messages', 'member.seat': 'member reports' };
  // R3-3's per-grant override (wakeInBypass, off by default): these grants may let another person's input wake a team anyway.
  // On handoff.out it covers only the results that come back.
  var WAKES = { 'msg.in': 1, 'handoff.in': 1, 'handoff.out': 1, 'steer': 1, 'member.seat': 1 };
  // FED-5: ask-first is on by default for every handoff, and for messages out to another person.
  function askFirstDefault(cap, samePerson) { return cap === 'handoff.in' || cap === 'handoff.out' || (cap === 'msg.out' && !samePerson); }

  // ---------------------------------------------------------------- backend (the same address and CSRF as patches 0001 and 0020)

  function csrf() {
    if (window.__coreCsrfToken) return window.__coreCsrfToken;
    var m = document.cookie.match(/(?:^|;\s*)aionui-csrf-token=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : '';
  }
  function apiUrl(path) {
    var port = window.__backendPort;
    return (port ? 'http://127.0.0.1:' + port : '') + path;
  }
  /** ApiResponse<T> unwrapped: resolves with data, rejects with an Error carrying .status and the server's message. */
  function api(method, path, body, op) {
    if (method === 'GET' || /\/pair\/[^/]+\/cancel$/.test(path)) return call(method, path, body);
    // Everything that changes something is sent only to the core, and under the identity, that the page was read from: the status is
    // read again first, and if anything is different nothing is sent (see wipe). Only calling a pairing off always goes out.
    // `op`: a pairing's own request, which may change this PC's identity itself. That is allowed for from here on, when it really
    // goes out, and never for what the reading before it finds (see byPairing). With `only`, it is any dialog's own request: closing
    // the dialog while the status is read calls it off, and the error says `closed`.
    var g = gen;
    return refreshStatus().then(function () {
      if (!trusted || g !== gen) throw new Error('nothing was sent, because AionDX\'s core or this PC\'s identity has changed. Look at it again first');
      // the feature may be gone since the button was drawn, in the same run and identity
      if ((path.indexOf(BASE + '/seat-requests') === 0 || path.indexOf(BASE + '/hosted-members') === 0) && !sharedTeams()) throw new Error('nothing was sent, because this version of AionDX has no shared teams any more');
      if (!op) return call(method, path, body);
      if (dialog !== op.dialog) { var shut = new Error('nothing was sent, because this was closed'); shut.closed = true; throw shut; }
      if (op.only) return call(method, path, body);
      op.dialog.op = op;
      if (!op.first) return call(method, path, body);   // it ends with the pairing (see runPair)
      // it ends with its answer: the status is read once more, and what it finds after that is somebody else's change
      function over() { if (op.dialog.op === op) op.dialog.op = null; }
      return call(method, path, body).then(function (r) { return refreshStatus().then(function () { over(); return r; }); },
        function (e) { return refreshStatus().then(function () { over(); throw e; }); });
    });
  }
  function call(method, path, body) {
    var g = gen, read = method === 'GET';
    var opts = { method: method, credentials: 'include', headers: { 'x-csrf-token': csrf() } };   // (a status that fails: refreshStatus)
    if (path === BASE + '/status') opts.signal = AbortSignal.timeout(STATUS_WAIT_MS);   // no answer in time counts as no answer
    if (/\/session-mode$/.test(path)) opts.aiondxSaysItself = true;   // for the team page's script, which tells such an answer otherwise
    if (path.indexOf(BASE) === 0) opts.redirect = 'error';   // an admin request goes to this PC's core and nowhere else
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    return fetch(apiUrl(path), opts).catch(function (e) { if (g === gen && path !== BASE + '/status') lost(); e.unanswered = true; throw e; }).then(function (r) {   // no answer at all: see wipe
      return r.text().then(function (t) {
        var j = null;
        if (read && g !== gen) { var late = new Error('this was read before the core or the identity changed'); late.old = true; throw late; }
        if (r.status === 401) lost();   // not signed in as before
        try { j = t ? JSON.parse(t) : null; } catch (e) { j = null; }
        if (!r.ok || (j && j.success === false)) {
          var err = new Error((j && (j.msg || j.message || j.error)) || ('http ' + r.status));
          err.status = r.status;
          err.code = j && j.code;
          err.details = j && j.details;
          throw err;
        }
        return j && j.data !== undefined ? j.data : j;
      });
    });
  }
  function enc(s) { return encodeURIComponent(String(s)); }
  /** what was on the screen is no longer what the core has (STALE_GRANTS, STALE_PREVIEW, STALE_REQUEST) */
  function isStale(e) { return !!(e && e.status === 409 && /^STALE_/.test(String(e.code))); }
  function hasRevision(r) { return !!r && (typeof r.revision === 'number' || (typeof r.revision === 'string' && r.revision !== '')); }
  /** the longest start of s that is at most max bytes in UTF-8 (never splitting a character) */
  function utf8Head(s, max) {
    var n = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      var w = c < 0x80 ? 1 : c < 0x800 ? 2 : (c >= 0xd800 && c < 0xdc00) ? 4 : 3;
      if (n + w > max) return s.slice(0, i);
      n += w;
      if (w === 4) i++;
    }
    return s;
  }

  // ---------------------------------------------------------------- small DOM helpers (text only for anything a peer sent)

  // Characters that show as nothing or reorder what is around them: format characters (bidi overrides and isolates, zero-width,
  // tags), other default-ignorables, and controls other than tab and line breaks.
  var HIDDEN = /[\p{Cf}\p{Default_Ignorable_Code_Point}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\p{Zl}\p{Zp}]/gu;   // the last two are line breaks where text wraps
  /** a joiner or an emoji presentation selector that belongs to an emoji is part of what shows, not hidden text */
  function partOfEmoji(s, at, ch) {
    var before = s.slice(Math.max(0, at - 2), at);
    if (ch === '\u200d') return /(\p{Extended_Pictographic}|\p{Emoji_Modifier}|\ufe0f)$/u.test(before) && /^\p{Extended_Pictographic}/u.test(s.slice(at + 1, at + 3));
    if (ch === '\ufe0f') return /(\p{Extended_Pictographic}|[0-9#*])$/u.test(before);
    return false;
  }
  /** A peer's label or title as plain text: no hidden or reordering characters (they could disguise it, or reorder what is shown
   *  around it), trimmed and capped. */
  function clean(s, max) {
    s = String(s == null ? '' : s).replace(HIDDEN, function (ch, at, all) {
      return /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(ch) ? ' ' : partOfEmoji(all, at, ch) ? ch : '';
    }).replace(/\s+/g, ' ').trim();
    max = max || 80;
    return s.length > max ? s.slice(0, max - 1) + '…' : s;
  }
  /** Puts a peer's text into node as it is, with every hidden or reordering character shown as a marked [U+XXXX] where it sits
   *  (never silently dropped: what is shown is what is sent). Answers how many there were. */
  function reveal(node, text) {
    var n = 0, last = 0, m;
    HIDDEN.lastIndex = 0;
    while ((m = HIDDEN.exec(text))) {
      var ch = m[0];
      if (partOfEmoji(text, m.index, ch)) continue;
      var hex = ch.codePointAt(0).toString(16).toUpperCase();
      while (hex.length < 4) hex = '0' + hex;
      if (m.index > last) node.appendChild(document.createTextNode(text.slice(last, m.index)));
      // past a few hundred the marks stay, as plain text, so a flood of them can't stall the page
      node.appendChild(n < 500 ? el('span', 'aiondx-fed-hidden', '[U+' + hex + ']') : document.createTextNode('[U+' + hex + ']'));
      last = m.index + ch.length;
      n++;
    }
    if (last < text.length) node.appendChild(document.createTextNode(text.slice(last)));
    return n;
  }
  /** a lookup that never answers with something every object has ("constructor", "__proto__") */
  function own(map, key) { return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined; }
  /** another person's name as shown: never one that starts out reading as this PC's own user */
  function personName(label, fallback) {
    var n = clean(label);
    return !n ? (fallback || 'Someone') : /^you(r|rs|rself|rselves)?(?![a-z])/i.test(n) ? 'Someone ("' + n + '")' : n;
  }
  var QUOTES = /["\u02BA\u02DD\u02EE\u05F4\u201C-\u201F\u2033\u2034\u2036\u2037\u2057\u275D\u275E\u301D-\u301F\u3003\uFF02]|\uD83D[\uDE76-\uDE78]/g;   // and what looks like one
  /** A name from another PC inside a sentence of this page: in quotes, with none of its own, so that it can't pass for the page's words. */
  function named(x, fallback, max) {
    var n = clean(x, max || 60).replace(QUOTES, '\u2019');
    return n ? '"' + n + '"' : fallback;
  }
  /** personName for such a sentence; one that starts with "you" keeps its own form, which is quoted already */
  function personNamed(label, fallback) {
    var n = clean(label).replace(QUOTES, '\u2019');
    return personName(n) !== n ? personName(n, fallback) : named(n);
  }
  /** "... 5 min ago" that stays right: the time is on the node, and retime() rewrites it on each status poll */
  function since(prefix, ts) {
    var e = el('span', null, prefix + ago(ts));
    var t = when(ts);
    e.setAttribute('data-ago', t == null ? '' : String(t));
    e.setAttribute('data-ago-prefix', prefix);
    return e;
  }
  function retime() {
    Array.prototype.forEach.call(document.querySelectorAll('.aiondx-fed-card [data-ago]'), function (e) {
      var t = e.getAttribute('data-ago');
      var text = e.getAttribute('data-ago-prefix') + ago(t === '' ? null : Number(t));
      if (e.textContent !== text) e.textContent = text;
    });
  }
  /** nodes and strings, joined with a dot */
  function dotted(node, parts) {
    parts.forEach(function (p, n) {
      if (n) node.appendChild(document.createTextNode(' · '));
      node.appendChild(typeof p === 'string' ? document.createTextNode(p) : p);
    });
    return node;
  }
  // answers can arrive out of order: one older than what is already on the page is dropped
  var asked = {}, applied = {};
  function ticket(key) {
    var n = asked[key] = (asked[key] || 0) + 1;
    return function () { if (n <= (applied[key] || 0)) return false; applied[key] = n; return true; };
  }
  function supersede(key) { applied[key] = asked[key] || 0; }   // the page changed it itself: what is still on the way is old
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function option(text, value) { var o = el('option', null, text); o.value = value; return o; }
  function tid(e, id) { e.setAttribute('data-testid', id); return e; }
  function button(label, kind, onClick) {
    var b = el('button', 'arco-btn arco-btn-size-small arco-btn-shape-square ' + (kind === 'primary' ? 'arco-btn-primary' : kind === 'danger' ? 'arco-btn-secondary arco-btn-status-danger' : 'arco-btn-secondary'));
    b.type = 'button';
    b.appendChild(el('span', null, label));
    b.addEventListener('click', function (ev) { ev.preventDefault(); ev.stopPropagation(); if (!b.disabled) onClick(ev); });
    return b;
  }
  function toggle(onChange) {
    var b = el('button', 'arco-switch arco-switch-type-circle aiondx-fed-switch');
    b.type = 'button';
    b.setAttribute('role', 'switch');
    b.appendChild(el('div', 'arco-switch-dot'));
    b.addEventListener('click', function (ev) { ev.preventDefault(); ev.stopPropagation(); if (!b.disabled) onChange(!b.__on); });
    return b;
  }
  function setToggle(b, on, disabled) {
    b.__on = !!on;
    b.classList.toggle('arco-switch-checked', !!on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
    b.disabled = !!disabled;
  }
  function row(label, control, hint) {
    var r = el('div', 'aiondx-fed-row');
    var left = el('div', 'aiondx-fed-row-text');
    left.appendChild(el('div', 'aiondx-fed-label', label));
    if (hint) left.appendChild(el('div', 'aiondx-fed-hint', hint));
    r.appendChild(left);
    if (control) r.appendChild(control);
    return r;
  }
  function when(ts) {
    if (ts == null || ts === '') return null;
    var n = typeof ts === 'number' ? ts : (/^\d+$/.test(String(ts)) ? Number(ts) : Date.parse(ts));
    if (!isFinite(n)) return null;
    return n < 1e12 ? n * 1000 : n;   // seconds or milliseconds
  }
  function ago(ts) {
    var t = when(ts);
    if (t == null) return 'never';
    var s = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (s < 60) return 'just now';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago';
    return Math.round(s / 86400) + ' d ago';
  }
  function shortId(id) { id = String(id || ''); return id.length > 12 ? id.slice(0, 6) + '…' + id.slice(-4) : id; }
  var PRESENCE = { online: 'Online', idle: 'Idle', dormant: 'Held', asleep: 'Asleep', offline: 'Offline' };
  function presenceDot(p) {
    var known = own(PRESENCE, p) ? p : 'offline';
    var d = el('span', 'aiondx-fed-dot aiondx-fed-dot-' + known);
    d.title = PRESENCE[known];
    d.setAttribute('data-presence', known);
    return d;
  }

  // ---------------------------------------------------------------- QR (patch 0020's vendored qrcodegen)

  function qrCanvas(text) {
    var q = window.AionDxQrcodegen;
    if (!q) return null;
    var c = el('canvas', 'aiondx-fed-qr');
    var qr = q.QrCode.encodeText(text, q.QrCode.Ecc.MEDIUM);
    var border = 4, scale = Math.max(3, Math.floor(200 / (qr.size + border * 2)));
    var px = (qr.size + border * 2) * scale;
    c.width = px; c.height = px;
    var g = c.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, px, px);   // a QR needs a light quiet zone and dark modules in any theme
    g.fillStyle = '#000000';
    for (var y = 0; y < qr.size; y++) for (var x = 0; x < qr.size; x++) if (qr.getModule(x, y)) g.fillRect((x + border) * scale, (y + border) * scale, scale, scale);
    c.setAttribute('data-payload', text);
    c.setAttribute('aria-label', 'Pairing QR code');
    return c;
  }

  // ---------------------------------------------------------------- style (theme tokens only)

  function ensureStyle() {
    if (document.getElementById('aiondx-fed-style')) return;
    var s = el('style');
    s.id = 'aiondx-fed-style';
    s.textContent = [
      '.aiondx-fed-card [hidden],.aiondx-fed-dialog [hidden]{display:none !important}',
      '.aiondx-fed-card{margin:0 0 16px;padding:16px 18px;border-radius:14px;background:var(--color-bg-2);border:1px solid var(--color-border-2);box-shadow:0 1px 2px rgba(0,0,0,.05);color:var(--color-text-1)}',
      '.aiondx-fed-title{font-size:16px;font-weight:500;margin:0 0 4px}',
      '.aiondx-fed-desc,.aiondx-fed-hint{font-size:12px;color:var(--color-text-3)}',
      '.aiondx-fed-row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:10px 0}',
      '.aiondx-fed-row-text{min-width:0}',
      '.aiondx-fed-label{font-size:14px;font-weight:500}',
      '.aiondx-fed-status{font-size:12px;color:var(--color-text-2);padding:2px 0 8px}',
      '.aiondx-fed-status ul{margin:4px 0 0;padding-left:18px}',
      '.aiondx-fed-mono{font-family:ui-monospace,Consolas,monospace;font-size:12px}',
      '.aiondx-fed-error{color:rgb(var(--danger-6));font-size:12px;padding:4px 0}',
      '.aiondx-fed-note{font-size:12px;color:rgb(var(--success-6));padding:4px 0}',
      '.aiondx-fed-warn{font-size:12px;color:rgb(var(--warning-6))}',
      '.aiondx-fed-section{margin-top:14px;font-size:13px;font-weight:500;display:flex;align-items:center;gap:8px}',
      '.aiondx-fed-count{display:inline-block;min-width:18px;padding:0 6px;border-radius:9px;background:rgb(var(--warning-6));color:#fff;font-size:11px;line-height:18px;text-align:center}',
      '.aiondx-fed-buttons-inline{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end}',
      '.aiondx-fed-person{margin-top:8px;border-top:1px solid var(--color-border-2);padding-top:8px}',
      '.aiondx-fed-person-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:4px 0}',
      '.aiondx-fed-person-name{font-size:14px;font-weight:500}',
      '.aiondx-fed-tag{display:inline-block;font-size:11px;padding:0 6px;border-radius:4px;background:var(--color-fill-3);color:var(--color-text-2);margin-left:6px;vertical-align:middle;font-weight:400}',
      '.aiondx-fed-instance{display:flex;gap:12px;align-items:center;justify-content:space-between;padding:6px 0 6px 12px}',
      '.aiondx-fed-instance-main{min-width:0;flex:1}',
      '.aiondx-fed-dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px;vertical-align:middle;background:var(--color-text-4)}',
      '.aiondx-fed-dot-online{background:rgb(var(--success-6))}',
      '.aiondx-fed-dot-idle{background:rgb(var(--warning-5))}',
      '.aiondx-fed-dot-dormant,.aiondx-fed-dot-asleep{background:rgb(var(--arcoblue-4, 120,160,250))}',
      '.aiondx-fed-ask{border:1px solid rgba(var(--warning-6),.5);background:rgba(var(--warning-6),.10);border-radius:8px;padding:10px 12px;margin:8px 0;display:flex;gap:12px;align-items:flex-start;justify-content:space-between}',
      '.aiondx-fed-was{border-color:var(--color-border-2);background:none}',
      '.aiondx-fed-ask-main{min-width:0;flex:1;font-size:13px}',
      '.aiondx-fed-ask-summary{margin-top:6px;padding:6px 8px;font-size:12px;color:var(--color-text-1);background:var(--color-fill-2);border-radius:6px;white-space:pre-wrap;word-break:break-word;max-height:240px;overflow:auto;user-select:text}',
      '.aiondx-fed-adv summary{cursor:pointer;font-size:13px;color:var(--color-text-2);padding:8px 0}',
      '.aiondx-fed-card input[type=text],.aiondx-fed-card input[type=number],.aiondx-fed-card textarea,.aiondx-fed-dialog input[type=text],.aiondx-fed-dialog input[type=number],.aiondx-fed-dialog select{background:var(--color-fill-2);border:1px solid var(--color-border-2);border-radius:4px;color:var(--color-text-1);padding:4px 8px;font:inherit;font-size:13px}',
      '.aiondx-fed-card textarea{width:260px;height:56px;resize:vertical}',
      '.aiondx-fed-overlay{position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:2000;display:flex;align-items:center;justify-content:center}',
      '.aiondx-fed-dialog{background:var(--color-bg-3, var(--color-bg-2));color:var(--color-text-1);border-radius:12px;padding:20px 24px;min-width:360px;max-width:560px;max-height:86vh;overflow:auto;box-shadow:0 8px 32px rgba(0,0,0,.4)}',
      '.aiondx-fed-dialog h3{margin:0 0 8px;font-size:16px;font-weight:500}',
      '.aiondx-fed-dialog p{font-size:13px;color:var(--color-text-2);margin:8px 0}',
      '.aiondx-fed-center{text-align:center}',
      '.aiondx-fed-qr{display:block;margin:12px auto;border-radius:6px;max-width:220px;width:100%;height:auto;image-rendering:pixelated}',
      '.aiondx-fed-code{font-family:ui-monospace,Consolas,monospace;font-size:20px;letter-spacing:2px;margin:8px 0;user-select:all;word-break:break-all}',
      '.aiondx-fed-code-long{font-size:12px;letter-spacing:0;text-align:left;background:var(--color-fill-2);border-radius:6px;padding:8px 10px}',
      '.aiondx-fed-sas{display:grid;grid-template-columns:repeat(3,auto);gap:8px 18px;justify-content:center;margin:14px 0;font-size:22px;font-weight:600}',
      '.aiondx-fed-sas span{white-space:nowrap}',
      '.aiondx-fed-sas small{font-size:12px;color:var(--color-text-3);font-weight:400;margin-right:4px}',
      '.aiondx-fed-words{display:grid;grid-template-columns:repeat(4,auto);gap:6px 14px;justify-content:center;margin:12px 0;font-family:ui-monospace,Consolas,monospace;font-size:14px;user-select:text}',
      '.aiondx-fed-buttons{display:flex;gap:8px;justify-content:center;margin-top:14px;flex-wrap:wrap}',
      '.aiondx-fed-buttons.aiondx-fed-end{justify-content:flex-end}',
      '.aiondx-fed-countdown{font-size:12px;color:var(--color-text-3)}',
      '.aiondx-fed-grant{border-top:1px solid var(--color-border-2);padding:10px 0}',
      '.aiondx-fed-grant-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}',
      '.aiondx-fed-grant-body{padding:8px 0 0 4px;display:flex;flex-direction:column;gap:6px;font-size:12px;color:var(--color-text-2)}',
      '.aiondx-fed-scopes{display:flex;flex-wrap:wrap;gap:6px 14px}',
      '.aiondx-fed-scopes label,.aiondx-fed-inline{display:inline-flex;gap:6px;align-items:center;font-size:12px;color:var(--color-text-2)}',
      '.aiondx-fed-team{border:1px solid var(--color-border-2);border-radius:8px;padding:8px 10px;margin:6px 0 6px 12px}',
      '.aiondx-fed-team-head{display:flex;justify-content:space-between;gap:12px;font-size:13px;font-weight:500}',
      '.aiondx-fed-team table{width:100%;border-collapse:collapse;font-size:12px;margin-top:4px;table-layout:fixed}',
      '.aiondx-fed-team th:first-child{width:50%}',
      '.aiondx-fed-team td{padding:2px 6px 2px 0;color:var(--color-text-2);vertical-align:top}',
      '.aiondx-fed-team th{padding:4px 6px 2px 0;text-align:left;font-weight:500;color:var(--color-text-3);font-size:11px}',
      // The sidebar marks Federation or People as the open page, not Remote, as patch 0001 does for 0020's Mobile.
      '.settings-sider.aiondx-on-fed .settings-sider__item[data-settings-id="webui"],.settings-sider.aiondx-on-people .settings-sider__item[data-settings-id="webui"]{background:transparent !important;box-shadow:none}',
      '.settings-sider.aiondx-on-fed .settings-sider__item[data-settings-id="webui"] .settings-sider__item-label,.settings-sider.aiondx-on-people .settings-sider__item[data-settings-id="webui"] .settings-sider__item-label{font-weight:500 !important}',
      '.settings-sider.aiondx-on-fed .settings-sider__item[data-settings-id="aiondx-fed"],.settings-sider.aiondx-on-people .settings-sider__item[data-settings-id="aiondx-people"]{background:rgba(var(--dxl-a-rgb,var(--primary-6)),.14) !important;box-shadow:inset 3px 0 0 var(--dxl-a,rgb(var(--primary-6)))}',
      '.settings-sider.aiondx-on-fed .settings-sider__item[data-settings-id="aiondx-fed"] .settings-sider__item-label,.settings-sider.aiondx-on-people .settings-sider__item[data-settings-id="aiondx-people"] .settings-sider__item-label{font-weight:600 !important}',
      '.aiondx-fed-tag-warn{background:rgba(var(--warning-6),.18);color:rgb(var(--warning-6))}',
      '.aiondx-fed-tag-bad{background:rgba(var(--danger-6),.16);color:rgb(var(--danger-6))}',
      '.aiondx-fed-instance-pending{background:rgba(var(--warning-6),.07);border-radius:8px}',
      '.aiondx-fed-list-row{display:flex;gap:12px;align-items:center;justify-content:space-between;padding:6px 0;border-top:1px solid var(--color-border-1, var(--color-border-2));font-size:13px}',
      '.aiondx-fed-list-row:first-of-type{border-top:0}',
      '.aiondx-fed-dialog textarea{width:100%;min-height:120px;box-sizing:border-box;background:var(--color-fill-2);border:1px solid var(--color-border-2);border-radius:4px;color:var(--color-text-1);padding:6px 8px;font:inherit;font-size:13px;resize:vertical}',
      '.aiondx-fed-dialog input[type=text]{width:100%;box-sizing:border-box}',
      '.aiondx-fed-form{display:flex;flex-direction:column;gap:8px;margin:8px 0}',
      '.aiondx-fed-form label{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--color-text-2)}',
      '.aiondx-fed-dialog button:disabled{opacity:.45;cursor:not-allowed}',
      '.aiondx-fed-keywarn{border:1px solid rgba(var(--danger-6),.5);background:rgba(var(--danger-6),.08);border-radius:8px;padding:8px 12px;font-size:13px;color:var(--color-text-1);margin:8px 0}',
      '.aiondx-fed-counts{display:flex;gap:14px;font-size:12px;color:var(--color-text-2);margin-top:4px}',
      '.aiondx-fed-hidden{background:rgba(var(--danger-6),.18);color:rgb(var(--danger-6));border-radius:3px;font-family:ui-monospace,Consolas,monospace;font-size:11px;padding:0 2px}',
      '.aiondx-fed-exact{white-space:pre-wrap;word-break:break-word}',
      '.aiondx-fed-diffs{margin:4px 0;padding-left:18px;font-size:12px;overflow-wrap:anywhere}',
      '.aiondx-fed-read{display:flex;align-items:center;gap:6px;margin-bottom:8px;font-size:13px;font-weight:600}',
      '.aiondx-fed-ask-title{white-space:pre-wrap;word-break:break-word;max-height:120px;overflow:auto}',
      '.aiondx-fed-words-input{min-height:96px;margin:8px 0;background:var(--color-fill-2);border:1px solid var(--color-border-2);border-radius:4px;padding:8px 10px;font-family:ui-monospace,Consolas,monospace;font-size:14px;white-space:pre-wrap;word-break:break-word;outline:none;text-align:left}',
      '.aiondx-fed-words-input:focus{border-color:rgb(var(--primary-6))}'
    ].join('\n');
    document.head.appendChild(s);
  }

  // ---------------------------------------------------------------- state

  var card = null, peopleCard = null;
  var ui = { dirty: {} }, pui = {};
  var status = null, peers = [], asks = [], past = [], people = null, teams = null, outbox = [], seatReqs = [], hosted = [], serviceTeams = null;
  var statusError = null, peopleError = null;
  var peersRead = false, peersFailed = false;   // an unread list must not look like an empty one
  var blockedList = null;   // GET blocked: blocked people, also those with no PCs left; null while the core has no such route
  var timers = { status: null, peers: null, asks: null, people: null, queues: null, settle: null };
  var savingSettings = false, statusErrorShown = false;
  var askRows = {}, askBusy = {};   // the ask-first rows on the page by id, and the ids whose answer is on the way
  var sigs = { peers: '', asks: '', past: '', people: '', outbox: '', seats: '', hosted: '', service: '', binds: '' };   // what is on the page, so a poll that changed nothing repaints nothing

  // A click only counts when the button that was pressed is still there on release. So no list is redrawn while a button is held down: the
  // redraw waits for the click, or for a press that ends without one, and for two seconds at most.
  var HOLD_MS = 2000, held = null, waitingPaints = {};
  /** For a list about to redraw itself: true when it has to wait. `paint` then runs by itself, with what holds at that time. */
  function waits(key, paint) {
    if (held) waitingPaints[key] = paint;
    return !!held;
  }
  function letGo() {
    if (!held) return;
    clearTimeout(held.last); clearTimeout(held.end);
    var todo = waitingPaints;
    held = null; waitingPaints = {};
    Object.keys(todo).forEach(function (k) { todo[k](); });
  }
  function pressed() {
    if (held) { clearTimeout(held.end); return; }   // another press before the last one was over: the two seconds still count from the first
    held = { last: setTimeout(letGo, HOLD_MS), end: null };
  }
  function released(ms) {
    if (!held) return;
    clearTimeout(held.end);
    held.end = setTimeout(letGo, ms);   // even 0 is after the click that belongs to this event
  }
  function onButton(ev) { return !!(ev.target && ev.target.closest && ev.target.closest('button')); }
  function pressKey(ev) { return ev.key === ' ' || ev.key === 'Enter'; }
  window.addEventListener('pointerdown', function (ev) { if (ev.button === 0 && onButton(ev)) pressed(); }, true);
  window.addEventListener('keydown', function (ev) { if (pressKey(ev) && !ev.repeat && onButton(ev)) pressed(); }, true);
  window.addEventListener('click', function (ev) { if (ev.isTrusted) released(0); }, true);   // not one that a script made
  window.addEventListener('pointerup', function (ev) { released(ev.pointerType === 'mouse' ? 0 : 400); }, true);   // after a touch the click comes a little later
  window.addEventListener('pointercancel', function () { released(0); }, true);
  window.addEventListener('keyup', function (ev) { if (pressKey(ev)) released(0); }, true);
  window.addEventListener('blur', function (ev) { if (ev.target === window) released(0); }, true);

  // ---------------------------------------------------------------- the Federation card

  function buildCard() {
    var c = tid(el('div', 'aiondx-fed-card'), 'aiondx-fed-card');
    c.id = 'aiondx-fed';
    c.appendChild(el('div', 'aiondx-fed-title', 'Federation'));
    c.appendChild(el('div', 'aiondx-fed-desc', "Work with AionDX on your other PCs, or on other people's PCs: send messages between teams, hand over tasks, and see how their teams are doing. Paired PCs get no permissions until you give them some, and each person's agents run on their own account."));

    ui.toggle = tid(toggle(function (on) { saveSettings({ enabled: on }); }), 'aiondx-fed-enable');
    var accessRow = row('Work with other PCs', ui.toggle, 'Off until you turn it on.');
    ui.toggleHint = tid(accessRow.querySelector('.aiondx-fed-hint'), 'aiondx-fed-enable-hint');
    c.appendChild(accessRow);
    ui.status = tid(el('div', 'aiondx-fed-status'), 'aiondx-fed-status');
    c.appendChild(ui.status);
    // addendum 1: extraBinds is where AionDX listens besides this PC itself; without one, no other PC can reach it
    ui.bindsWrap = tid(el('div'), 'aiondx-fed-binds');
    ui.bindsWrap.hidden = true;
    ui.bindsWrap.appendChild(el('div', 'aiondx-fed-section', 'Addresses other PCs can use'));
    ui.bindsWrap.appendChild(el('div', 'aiondx-fed-hint', 'AionDX listens only on the addresses ticked here, besides this PC itself.'));
    ui.binds = el('div', 'aiondx-fed-scopes');
    ui.bindsWrap.appendChild(ui.binds);
    ui.bindsWarn = tid(el('div', 'aiondx-fed-warn'), 'aiondx-fed-binds-warning');
    ui.bindsWrap.appendChild(ui.bindsWarn);
    c.appendChild(ui.bindsWrap);
    ui.error = tid(el('div', 'aiondx-fed-error'), 'aiondx-fed-error');
    ui.error.setAttribute('role', 'alert');
    ui.error.hidden = true;
    c.appendChild(ui.error);

    var pr = el('div', 'aiondx-fed-row');
    pr.appendChild(el('div', 'aiondx-fed-hint', 'Pairing shows a code on one PC that you enter on the other, then six words to compare on both screens.'));
    var pb = el('div', 'aiondx-fed-buttons-inline');
    ui.enter = tid(button('Enter a code', null, function () { openAccept(); }), 'aiondx-fed-enter-code');
    ui.pair = tid(button('Pair with a PC', 'primary', function () { openOffer(); }), 'aiondx-fed-pair');
    pb.appendChild(ui.enter); pb.appendChild(ui.pair);
    pr.appendChild(pb);
    c.appendChild(pr);

    ui.note = tid(el('div', 'aiondx-fed-note'), 'aiondx-fed-note');
    ui.note.setAttribute('role', 'status');
    ui.note.hidden = true;
    c.appendChild(ui.note);

    // The ask-first queue (CONTRACT §3.2): shown only while something waits.
    ui.askWrap = tid(el('div'), 'aiondx-fed-askfirst');
    ui.askWrap.hidden = true;
    var ah = el('div', 'aiondx-fed-section', 'Waiting for you');
    ui.askCount = el('span', 'aiondx-fed-count');
    ah.appendChild(ui.askCount);
    ui.askWrap.appendChild(ah);
    ui.askWrap.appendChild(el('div', 'aiondx-fed-hint', 'Each of these waits until you decide. Nothing is sent or started before that.'));
    ui.asks = el('div');
    ui.askWrap.appendChild(ui.asks);
    c.appendChild(ui.askWrap);

    // What waited here and ran out (addendum 1, "Questions that ran out"): only what it was, never its text, and nothing to answer.
    ui.pastWrap = tid(el('div'), 'aiondx-fed-past');
    ui.pastWrap.hidden = true;
    ui.pastWrap.appendChild(el('div', 'aiondx-fed-section', 'Ran out without your answer'));
    ui.pastWrap.appendChild(el('div', 'aiondx-fed-hint', 'These waited for you until their time was over. Nothing was allowed, and they can\'t be answered any more. Each one leaves this list after 7 days.'));
    ui.past = el('div');
    ui.pastWrap.appendChild(ui.past);
    c.appendChild(ui.pastWrap);

    // P6 (draft, ADMIN-API-ADDENDUM-1 §7), the host's side: another PC's team asks for one of its members to run here.
    ui.seatWrap = tid(el('div'), 'aiondx-fed-seats');
    ui.seatWrap.hidden = true;
    var sh = el('div', 'aiondx-fed-section', 'Asking to run a member here');
    ui.seatCount = el('span', 'aiondx-fed-count');
    sh.appendChild(ui.seatCount);
    ui.seatWrap.appendChild(sh);
    ui.seatWrap.appendChild(el('div', 'aiondx-fed-hint', "A team on another PC wants one of its members to run on this PC, on your account, in a folder you choose. Nothing runs until you accept."));
    ui.seats = el('div');
    ui.seatWrap.appendChild(ui.seats);
    c.appendChild(ui.seatWrap);

    // the members accepted here, so that their owner can always stop what runs on this PC (addendum 1, "What a hosted member gets, and how it ends")
    ui.hostedWrap = tid(el('div'), 'aiondx-fed-hosted');
    ui.hostedWrap.hidden = true;
    var hh = el('div', 'aiondx-fed-section', 'Members working here');
    ui.hostedCount = el('span', 'aiondx-fed-count');
    hh.appendChild(ui.hostedCount);
    ui.hostedWrap.appendChild(hh);
    ui.hostedWrap.appendChild(el('div', 'aiondx-fed-hint', 'Agents that work on this PC, on your account, for teams on other PCs. End one at any time.'));
    ui.hosted = el('div');
    ui.hostedWrap.appendChild(ui.hosted);
    c.appendChild(ui.hostedWrap);

    var ph = el('div', 'aiondx-fed-section', 'Paired PCs');
    ui.pendingCount = tid(el('span', 'aiondx-fed-count'), 'aiondx-fed-pending-count');
    ui.pendingCount.hidden = true;
    ui.pendingCount.title = 'New PCs waiting for you to activate them';
    ph.appendChild(ui.pendingCount);
    c.appendChild(ph);
    ui.peers = tid(el('div'), 'aiondx-fed-peers');
    c.appendChild(ui.peers);

    // P2 (addendum 1 §4): what waits to leave this PC, for a PC that is asleep or out of reach
    ui.outWrap = tid(el('div'), 'aiondx-fed-outbox');
    ui.outWrap.hidden = true;
    ui.outWrap.appendChild(el('div', 'aiondx-fed-section', 'Waiting to send'));
    ui.outWrap.appendChild(el('div', 'aiondx-fed-hint', 'For PCs that are asleep or out of reach. Each goes when its PC is back, or expires.'));
    ui.outbox = el('div');
    ui.outWrap.appendChild(ui.outbox);
    c.appendChild(ui.outWrap);

    // P3 (addendum 1 §5): the teams other PCs may hand tasks to
    ui.serviceBtn = tid(button('Choose', null, function () { openServiceTeams(); }), 'aiondx-fed-service-teams');
    var svr = row('Service teams', ui.serviceBtn, 'Reading...');
    ui.serviceHint = tid(svr.querySelector('.aiondx-fed-hint'), 'aiondx-fed-service-hint');
    ui.serviceRow = svr;
    svr.hidden = true;
    c.appendChild(svr);

    c.appendChild(buildAdvanced());
    return c;
  }

  function buildAdvanced() {
    var d = el('details', 'aiondx-fed-adv');
    d.appendChild(el('summary', null, 'Advanced'));
    ui.label = tid(el('input'), 'aiondx-fed-label'); ui.label.type = 'text'; ui.label.maxLength = 60;
    d.appendChild(row('PC name', ui.label, 'Shown to the PCs you pair with.'));
    ui.port = tid(el('input'), 'aiondx-fed-port'); ui.port.type = 'number'; ui.port.min = '1024'; ui.port.max = '65535';
    d.appendChild(row('Port', ui.port, 'The port other PCs connect to.'));
    // only for a core that offers no list of addresses to tick
    ui.extraBinds = tid(el('textarea'), 'aiondx-fed-extrabinds');
    ui.extraBinds.placeholder = '192.168.1.20';
    ui.bindsRow = row('Extra addresses', ui.extraBinds, 'One per line, for example this PC\'s home network or Tailscale address.');
    ui.bindsRow.hidden = true;
    d.appendChild(ui.bindsRow);
    // what is being edited is not overwritten by the next poll
    [['label', ui.label], ['port', ui.port], ['binds', ui.extraBinds]].forEach(function (x) { x[1].addEventListener('input', function () { ui.dirty[x[0]] = true; }); });
    var save = tid(button('Save', 'primary', function () {
      var port = parseInt(ui.port.value, 10);
      if (!(port >= 1024 && port <= 65535) || String(port) !== ui.port.value.trim()) { showError('The port must be a whole number from 1024 to 65535.'); return; }
      var label = clean(ui.label.value, 60);
      if (!label) { showError('Give this PC a name.'); return; }
      var patch = { label: label, port: port };
      if (!ui.bindsRow.hidden) {
        patch.extraBinds = ui.extraBinds.value.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
        if (patch.extraBinds.some(isLinkLocal)) { showError("fe80:: addresses can't be used: each is tied to one network adapter."); return; }
      }
      saveSettings(patch, true);
    }), 'aiondx-fed-save');
    var sr = el('div', 'aiondx-fed-row');
    ui.saved = el('div', 'aiondx-fed-hint');
    sr.appendChild(ui.saved); sr.appendChild(save);
    d.appendChild(sr);

    ui.keyRows = el('div');
    ui.rotate = tid(button("Replace this PC's key", null, function () { confirmRotate(); }), 'aiondx-fed-rotate');
    var kr = row("This PC's key", ui.rotate, ROTATE_HINT);
    ui.rotateHint = tid(kr.querySelector('.aiondx-fed-hint'), 'aiondx-fed-rotate-hint');
    ui.keyRows.appendChild(kr);
    ui.recoveryRow = row('Recovery code', tid(button('Make a recovery code', null, function () { openRecovery(); }), 'aiondx-fed-recovery'),
      'Your person key is on this PC only. Keep a recovery code somewhere safe and offline, so a lost PC does not mean pairing everyone again.');
    ui.keyRows.appendChild(ui.recoveryRow);
    ui.restore = tid(button('Restore from recovery words', null, function () { openRestore(); }), 'aiondx-fed-restore');
    ui.restoreRow = row('Your person key', ui.restore, 'Reading...');
    ui.restoreHint = tid(ui.restoreRow.querySelector('.aiondx-fed-hint'), 'aiondx-fed-restore-hint');
    ui.restoreRow.hidden = true;
    ui.keyRows.appendChild(ui.restoreRow);
    d.appendChild(ui.keyRows);
    return d;
  }
  // R3-2: manual rotation only until the root-signed transition is proven (P2); no "every 90 days" promise here.
  var ROTATE_HINT = 'Replaced only when you choose to. Paired PCs follow the change without pairing again.';

  // It goes after a while, but keeps its place: without it everything below moves up, and a press aimed at a button lands beside it.
  var noteTimer = null;
  function note(text) {
    ui.note.textContent = text;
    ui.note.hidden = false;
    ui.note.style.visibility = '';
    if (noteTimer) clearTimeout(noteTimer);
    noteTimer = setTimeout(function () { ui.note.style.visibility = 'hidden'; }, 8000);
  }
  function showError(text) {
    statusErrorShown = false;
    ui.pendingPort = 0;
    ui.error.textContent = text || '';
    ui.error.hidden = !text;
  }

  function saveSettings(patch, fields) {
    savingSettings = true;
    if (ui.toggle) paintStatus();
    if (fields) ui.saved.textContent = 'Saving...';
    return api('PUT', BASE + '/settings', patch).then(function (s) {
      savingSettings = false;
      if (fields) { ui.saved.textContent = 'Saved.'; ui.dirty = {}; }
      if (s && typeof s === 'object' && 'enabled' in s) { supersede('status'); status = s; statusError = null; }
      showError('');
      paintStatus();
      var l = s && s.listener;
      if (patch.port && l && l.port != null && l.port !== patch.port) {
        if (fields) ui.saved.textContent = '';
        // the core has saved the port all the same and keeps trying it; status only says where it listens now
        showError('Port ' + patch.port + ' is saved but can\'t be used yet' + (listenerError(l) ? ' (' + listenerError(l) + ')' : '') + '. This PC still listens on ' + l.port
          + ' and moves to ' + patch.port + ' once it is free; after a restart it only tries ' + patch.port + '. Press Save again to keep ' + l.port + '.');
        ui.pendingPort = patch.port;
      }
      refreshStatus();
    }, function (e) {
      savingSettings = false;
      if (fields) ui.saved.textContent = '';
      showError('Could not save: ' + e.message);
      paintStatus();
    });
  }

  function isLinkLocal(a) { return /^\[?fe[89ab][0-9a-f]:/i.test(String(a)); }
  function isLoopback(a) { return /^(127\.|\[::1\]|::1$|localhost)/i.test(String(a)); }
  /** "a:port" or "[v6]:port" without the port and brackets; a bare address as it is */
  function hostOf(a) {
    var m = /^\[([^\]]*)\](:\d+)?$/.exec(a) || /^([^:]*):\d+$/.exec(a);
    return m ? m[1] : a;
  }
  /** The addresses to listen on: status.availableAddresses as ticks (plus any saved one this PC no longer has), and a warning
   *  when no other PC could get in. */
  function paintBinds() {
    var s = status || {};
    var saved = Array.isArray(s.extraBinds) ? s.extraBinds.map(String) : [];
    var offered = Array.isArray(s.availableAddresses)
      ? s.availableAddresses.map(function (x) { return String(typeof x === 'string' ? x : (x && x.address) || ''); })
        .filter(function (a) { return a && !isLinkLocal(a) && !isLoopback(a); })
      : null;
    ui.bindsWrap.hidden = !status;
    ui.bindsRow.hidden = !status || offered != null;
    if (!status) return;
    var list = offered ? offered.concat(saved.filter(function (a) { return offered.indexOf(a) === -1; })) : [];
    var sig = JSON.stringify([list, saved, offered, savingSettings]);
    if (sig !== sigs.binds) {
      sigs.binds = sig;
      ui.binds.textContent = '';
      list.forEach(function (a) {
        var l = el('label');
        var cb = el('input'); cb.type = 'checkbox'; cb.value = a; cb.checked = saved.indexOf(a) !== -1; cb.disabled = savingSettings;
        cb.addEventListener('change', function () {
          saveSettings({ extraBinds: Array.prototype.map.call(ui.binds.querySelectorAll('input:checked'), function (x) { return x.value; }) });
        });
        l.appendChild(cb);
        l.appendChild(el('span', 'aiondx-fed-mono', clean(a, 60)));
        if (offered.indexOf(a) === -1) l.appendChild(el('span', 'aiondx-fed-hint', '(not on this PC right now)'));
        ui.binds.appendChild(l);
      });
      if (offered && !list.length) ui.binds.appendChild(el('span', 'aiondx-fed-hint', 'This PC has no network address to offer right now.'));
    }
    var l2 = s.listener || {};
    var others = (Array.isArray(l2.addresses) ? l2.addresses : []).map(String).filter(function (a) { return !isLoopback(a); }).map(hostOf);
    var missing = s.enabled && l2.bound ? saved.filter(function (a) { return others.indexOf(hostOf(a)) === -1; }) : [];
    var warn = !saved.length ? 'No address is ' + (offered ? 'ticked' : 'set') + ', so only this PC can reach it: other PCs can\'t pair with it or connect.'
      : missing.length ? 'Not listening on ' + clean(missing.join(', '), 200) + ' (not yet, or not any more).' : '';
    if (ui.bindsWarn.textContent !== warn) ui.bindsWarn.textContent = warn;
    ui.bindsWarn.hidden = !warn;
  }

  /** `status.listener.error` is {code, message}, or null */
  function listenerError(l) {
    var e = l && l.error;
    return e ? clean(e.message || e.code, 200) : '';
  }

  function paintStatus() {
    var s = status || {};
    var inst = s.instance || {};
    var holder = !!inst.isPersonKeyHolder;
    setToggle(ui.toggle, s.enabled, savingSettings || !status);
    var hint = s.enabled ? 'On. Only the PCs you pair with can connect, and only to what you allow.' : 'Off until you turn it on.';
    if (ui.toggleHint.textContent !== hint) ui.toggleHint.textContent = hint;
    ui.status.textContent = '';
    if (!status) {
      ui.status.appendChild(el('div', null, !statusError ? 'Reading...' : statusError.status === 404 ? 'Federation is not available in this version of AionDX.' : 'Could not read the federation status.'));
    } else {
      var me = el('div');
      me.appendChild(document.createTextNode('This PC: '));
      me.appendChild(el('strong', null, clean(inst.label) || 'unnamed'));
      var idn = el('span', 'aiondx-fed-mono', ' ' + shortId(inst.id));
      idn.title = String(inst.id || '');
      me.appendChild(idn);
      // a rename on a PC without the person key waits for the key holder to sign it
      if (inst.labelPending) me.appendChild(tid(el('span', 'aiondx-fed-hint', ' updating on your other PCs…'), 'aiondx-fed-label-pending'));
      ui.status.appendChild(me);
      // a PC that has never paired has no identity at all: no key is here, and none is anywhere else either
      ui.status.appendChild(tid(el('div', null, !inst.personId && !holder
        ? 'This PC has no federation identity yet. Pairing makes one here, unless you add this PC to your own PCs by ticking "This is my own PC" when you enter their code.'
        : holder ? 'Your person key is on this PC: it is the one that can add or revoke your other PCs.'
        : 'Your person key is on another of your PCs: add or revoke your PCs from that one.'), 'aiondx-fed-identity'));
      if (s.enabled) {
        var l = s.listener || {};
        ui.status.appendChild(el('div', null, l.bound ? 'Listening on port ' + l.port + '.' : 'Not listening yet.'));
        ui.status.appendChild(tid(el('div', 'aiondx-fed-hint', 'Windows may ask whether AionDX may be reached from the network. Allow it on private networks only.'), 'aiondx-fed-firewall'));
        var why = listenerError(l);
        if (why) ui.status.appendChild(tid(el('div', 'aiondx-fed-error', why), 'aiondx-fed-listener-error'));
        var addrs = (Array.isArray(l.addresses) ? l.addresses : []).filter(function (a) { return !isLoopback(a); });
        if (addrs.length) {
          var ul = el('ul');
          addrs.forEach(function (a) { ul.appendChild(el('li', 'aiondx-fed-mono', String(a))); });
          ui.status.appendChild(el('div', null, 'Other PCs can reach this one at:'));
          ui.status.appendChild(ul);
        }
      }
    }
    paintBinds();
    var listening = !!(s.enabled && s.listener && s.listener.bound);
    ui.pair.disabled = !listening;
    ui.enter.disabled = !listening;   // the core refuses a code while it isn't listening
    var un = inst.rotationUnreached;
    var behind = Array.isArray(un) ? un.length : Number(un) || 0;
    ui.rotate.disabled = !holder || behind > 0;
    var rh = !status ? ROTATE_HINT : !holder ? (inst.personId ? 'Keys are replaced from the PC that holds your person key.' : 'There is no person key yet.')
      : behind ? behind + (behind === 1 ? ' paired PC hasn\'t' : ' paired PCs haven\'t') + ' had the last key change yet. You can replace it again once ' + (behind === 1 ? 'it has connected, or after you unpair it.' : 'they have connected, or after you unpair them.')
      : ROTATE_HINT;
    if (ui.rotateHint.textContent !== rh) ui.rotateHint.textContent = rh;
    ui.recoveryRow.hidden = !holder;
    ui.restoreRow.hidden = !status || holder;
    ui.restore.disabled = !inst.personId;
    var resth = inst.personId ? 'It is on another of your PCs. If that PC is lost, your recovery words let this one take over.'
      : 'Recovery words can only be used on a PC that is already one of your own PCs.';
    if (ui.restoreHint.textContent !== resth) ui.restoreHint.textContent = resth;
    if (status) {
      // not what the user is typing in
      if (!ui.dirty.label && document.activeElement !== ui.label) ui.label.value = clean(inst.label, 60);
      if (!ui.dirty.port && document.activeElement !== ui.port && s.listener && s.listener.port != null) ui.port.value = String(s.listener.port);
      if (!ui.dirty.binds && document.activeElement !== ui.extraBinds) ui.extraBinds.value = (Array.isArray(s.extraBinds) ? s.extraBinds : []).join('\n');
    }
  }

  /** What the page has read holds for one run of the core and one identity. `gen` counts them: an answer to an older one is dropped,
   *  and nothing is sent unless the status has just been read under the same one (`trusted`). */
  var whoAmI = null, coreLost = false, trusted = false, gen = 0;
  /** the run of the core (when it says), this PC, its person and its key: any other value is another state */
  function marker(s) {
    var i = (s && s.instance) || {};
    return { run: String((s && s.runId) || ''), id: String(i.id || ''), person: String(i.personId || ''), key: (i.keyEpoch || '') + ' ' + (i.keyFingerprint || '') };
  }
  /** Is this the change that the open pairing's own request makes? One that has been sent (see api), not over yet, and only once:
   *  `first`: a PC that had no person gets its first; `expects`: it takes the person it is joining. The run's id changes with it.
   *  Any other change ends the pairing like everything else that is open. */
  function byPairing(was, now) {
    var op = dialog && dialog.op;
    if (!op || (was.id && was.id !== now.id) || was.person === now.person || !now.person) return false;
    if (op.first ? was.person : now.person !== op.expects) return false;
    dialog.op = null;
    return true;
  }
  /** At once, when either is gone or different: every dialog (recovery words, codes and typed words with it), card and list goes.
   *  `keep`: all but the dialog of the pairing that made the change. */
  function wipe(why, keep) {
    letGo();   // what goes here goes at once
    gen++;
    trusted = false;
    Object.keys(asked).forEach(supersede);
    var open = !!dialog && !keep;
    if (!keep) closeDialog();
    asks = []; past = []; peers = []; peersRead = false; blockedList = null; people = null; outbox = []; seatReqs = []; hosted = []; serviceTeams = null; teams = null;
    askBusy = {}; askNotes = {};
    if (!card) return;
    paintAsks(); paintPast(); paintPeers(true); paintOutbox(); paintSeats(); paintHosted(); paintServiceTeams();
    if (pui.list) paintPeople();
    if (open) note(why + ', so what was open has been closed. Open it again to see what holds now.');
  }
  function lost() {
    if (coreLost) return;
    coreLost = true;
    status = null;
    wipe('AionDX\'s core couldn\'t be read, or you are not signed in as before');
    if (card) paintStatus();
  }
  function refreshStatus() {
    var fresh = ticket('status');
    return call('GET', BASE + '/status').then(function (s) {
      if (!fresh()) return;
      var now = marker(s), same = !!whoAmI && JSON.stringify(now) === JSON.stringify(whoAmI), again = coreLost || !trusted;
      var other = !!whoAmI && (whoAmI.id !== now.id || whoAmI.person !== now.person);
      if (whoAmI && !same) {
        again = true;
        if (byPairing(whoAmI, now)) wipe('', true);
        else {
          wipe(other ? 'This PC\'s federation identity changed' : 'AionDX\'s core restarted, or the account or this PC\'s key changed');
          if (other) {   // what was typed under Advanced was meant for the PC this was
            ui.dirty = {};
            if ([ui.label, ui.port, ui.extraBinds].indexOf(document.activeElement) !== -1) document.activeElement.blur();
          }
        }
      }
      peersFailed = false; peopleError = null;
      var first = !status;
      coreLost = false;
      whoAmI = now;
      trusted = true;
      var shared = sharedTeams();
      status = s || {};
      if (shared && !sharedTeams()) noSeats(); else if (!shared && sharedTeams() && !again) refreshSeats();
      statusError = null;
      if (statusErrorShown) showError('');
      if (ui.pendingPort && status.listener && status.listener.port === ui.pendingPort) { note('Now listening on port ' + ui.pendingPort + '.'); showError(''); }
      paintStatus();
      retime();
      if (first) paintPeers(true);
      if (again) { refreshPeers(); refreshAsks(); refreshPeople(); refreshOutbox(); refreshSeats(); refreshServiceTeams(); }
    }, function (e) {
      if (e.old || !fresh()) return;
      lost();
      statusError = e;
      peersFailed = true; peopleError = e;   // the lists wait for a status, so they say why there is nothing
      if (card) paintPeers(true);
      if (pui.list) paintPeople();
      paintStatus();
      if (e.status !== 404) { showError('Could not read the federation status: ' + e.message); statusErrorShown = true; }
    });
  }

  // ---------------------------------------------------------------- paired PCs, by person

  function refreshPeers() {
    refreshBlocked();
    var fresh = ticket('peers');
    return api('GET', BASE + '/peers').then(function (list) {
      if (!fresh()) return;
      peers = Array.isArray(list) ? list : (list && Array.isArray(list.peers) ? list.peers : []);
      peersRead = true;
      peersFailed = false;
      paintPeers();
      if (pui.list) paintPeople();
    }, function () {   // the status line already says when federation is unavailable
      if (!fresh()) return;
      peersFailed = true;
      paintPeers();
    });
  }
  function refreshBlocked() {
    var fresh = ticket('blocked');
    return api('GET', BASE + '/blocked').then(function (list) {
      if (!fresh()) return;
      blockedList = Array.isArray(list) ? list : [];
      paintPeers();
    }, function (e) { if (fresh() && e.status === 404) blockedList = null; });
  }

  /** peers grouped by person, my own PCs first. */
  function persons() {
    var by = {}, order = [];
    peers.forEach(function (p) {
      var k = String(p.personId || p.instanceId);
      if (!by[k]) { by[k] = { personId: p.personId, label: p.personLabel, samePerson: !!p.samePerson, blocked: false, instances: [] }; order.push(k); }
      if (p.blocked) by[k].blocked = true;
      by[k].instances.push(p);
    });
    // a blocked person stays listed after their last PC is unpaired, or nothing could lift the block
    (blockedList || []).forEach(function (b) {
      if (!b || b.personId == null) return;
      var k = String(b.personId);
      if (!by[k]) { by[k] = { personId: b.personId, label: b.personLabel, samePerson: false, blocked: true, instances: [] }; order.push(k); }
      else by[k].blocked = true;
    });
    return order.map(function (k) { return by[k]; }).sort(function (a, b) { return (b.samePerson ? 1 : 0) - (a.samePerson ? 1 : 0); });
  }

  function isPaired(i) { return i.status !== 'unpaired'; }
  function isOver(i) { return i.status === 'unpaired' || i.status === 'revoked'; }   // only listed any more
  function paintPeers(force) {
    var box = ui.peers, away = false;
    var sig = JSON.stringify([peers, status && status.instance && status.instance.isPersonKeyHolder, peersRead, peersFailed, blockedList]);
    if (!force && (sig === sigs.peers || waits('peers', paintPeers))) return;
    sigs.peers = sig;
    box.textContent = '';
    var pend = peers.filter(function (x) { return x.status === 'pending'; }).length;
    ui.pendingCount.hidden = !pend;
    ui.pendingCount.textContent = String(pend);
    var groups = persons();
    if (!peersRead) { box.appendChild(el('div', 'aiondx-fed-hint', peersFailed ? 'Could not read the paired PCs.' : 'Reading...')); return; }
    if (!peers.length) box.appendChild(el('div', 'aiondx-fed-hint', 'No PCs paired yet.'));
    var holder = !!(status && status.instance && status.instance.isPersonKeyHolder);
    groups.forEach(function (pp) {
      var p = tid(el('div', 'aiondx-fed-person'), 'aiondx-fed-person');
      p.setAttribute('data-person-id', String(pp.personId || ''));
      var head = el('div', 'aiondx-fed-person-head');
      var name = el('div', 'aiondx-fed-person-name', pp.samePerson ? 'You' : personName(pp.label));
      name.setAttribute('data-testid', 'aiondx-fed-person-name');
      if (pp.samePerson) name.appendChild(el('span', 'aiondx-fed-tag', 'your PCs'));
      var paired = pp.instances.filter(isPaired);
      var grantsN = pp.instances.reduce(function (n, i) { return n + (Number(i.grants) || 0); }, 0);
      var gt = tid(el('span', 'aiondx-fed-tag', grantsN ? grantsN + ' permission' + (grantsN === 1 ? '' : 's') : 'No permissions yet'), 'aiondx-fed-grant-count');
      if (paired.length) name.appendChild(gt);
      if (pp.blocked) name.appendChild(tid(el('span', 'aiondx-fed-tag aiondx-fed-tag-bad', 'Blocked'), 'aiondx-fed-blocked-tag'));
      head.appendChild(name);
      var acts = el('div', 'aiondx-fed-buttons-inline');
      if (paired.length) {   // the choice of PCs in there has the paired ones only
        var theirs = Object.assign({}, pp, { instances: paired });
        acts.appendChild(tid(button('Permissions', null, function () { openGrants(theirs); }), 'aiondx-fed-open-grants'));
        acts.appendChild(tid(button('Limits', null, function () { openBudgets(theirs); }), 'aiondx-fed-open-limits'));
      }
      // H1b: a person-wide emergency block, local and immediate; never for my own PCs (revoke one of those instead)
      if (!pp.samePerson) {
        acts.appendChild(pp.blocked
          ? tid(button('Unblock', null, function () { confirmUnblock(pp); }), 'aiondx-fed-unblock')
          : tid(button('Block', 'danger', function () { confirmBlock(pp); }), 'aiondx-fed-block'));
      }
      head.appendChild(acts);
      p.appendChild(head);
      if (pp.blocked) p.appendChild(el('div', 'aiondx-fed-warn', 'Blocked: nothing from ' + personName(pp.label, 'this person') + ' gets in, and nothing goes to them, until you unblock. ' +
        (pp.instances.length ? 'Their permissions are kept, paused.' : 'None of their PCs is paired here.')));
      pp.instances.forEach(function (i) {
        var st = own(PEER_STATUS, i.status) ? i.status : 'active';
        var r = tid(el('div', 'aiondx-fed-instance' + (st === 'pending' ? ' aiondx-fed-instance-pending' : '')), 'aiondx-fed-peer');
        r.setAttribute('data-instance-id', String(i.instanceId));
        r.setAttribute('data-status', st);
        var main = el('div', 'aiondx-fed-instance-main');
        var line = el('div');
        line.appendChild(presenceDot(i.presence));
        line.appendChild(el('span', null, clean(i.label) || (st === 'revoked' ? 'Revoked PC' : 'A PC')));
        if (st !== 'active') line.appendChild(tid(el('span', 'aiondx-fed-tag ' + (st === 'pending' || st === 'unpaired' ? 'aiondx-fed-tag-warn' : 'aiondx-fed-tag-bad'), PEER_STATUS[st]), 'aiondx-fed-peer-status'));
        main.appendChild(line);
        var idn = el('span', 'aiondx-fed-mono', shortId(i.instanceId));
        idn.title = String(i.instanceId || '');
        var sub = el('div', 'aiondx-fed-hint');
        dotted(sub, (st === 'unpaired' ? (when(i.lastSeen) != null ? [since('last seen ', i.lastSeen)] : [])
          : [own(PRESENCE, i.presence) || 'Offline'].concat(i.presence === 'online' ? [] : [since('last seen ', i.lastSeen)])).concat([idn]));
        main.appendChild(sub);
        // R3-1: a new PC of a person already paired with, when one is introduced (not in the first beta), arrives pending; its certificate chains to their person key, so no words to
        // compare, but it gets nothing until this PC's human activates it here
        if (st === 'pending') main.appendChild(el('div', 'aiondx-fed-hint', (pp.samePerson ? 'A new PC of yours' : 'A new PC of ' + personName(pp.label, 'theirs')) +
          ', signed by ' + (pp.samePerson ? 'your' : 'their') + ' person key. It gets nothing until you activate it. If you don\'t know this PC, ' +
          (!pp.samePerson ? 'unpair it and tell them.' : holder ? 'don\'t activate it: press Revoke.' : 'don\'t activate it: revoke it from the PC that holds your person key (don\'t unpair it first).')));
        if (st === 'suspended') main.appendChild(el('div', 'aiondx-fed-hint', 'Its owner suspended their whole identity. Only pairing again, with new words to compare, ends that.'));
        if (st === 'revoked') main.appendChild(el('div', 'aiondx-fed-hint', 'Revoked by its owner\'s person key: it is refused for good.'));
        if (st === 'unpaired') main.appendChild(tid(el('div', 'aiondx-fed-hint', 'This PC is no longer paired with this one, but it still has its certificate. If it is lost or stolen, or you don\'t know why it is listed here, press Revoke, which can\'t be undone. To use it again, pair it again.'), 'aiondx-fed-unpaired-hint'));
        r.appendChild(main);
        var a = el('div', 'aiondx-fed-buttons-inline');
        if (st === 'pending') a.appendChild(tid(button('Activate', 'primary', function () { confirmActivate(i, pp); }), 'aiondx-fed-activate'));
        if (pp.samePerson && holder && st !== 'revoked') a.appendChild(tid(button('Revoke', 'danger', function () { confirmRevoke(i); }), 'aiondx-fed-revoke'));
        if (st !== 'unpaired') a.appendChild(tid(button('Unpair', null, function () { confirmUnpair(i, pp); }), 'aiondx-fed-unpair'));
        r.appendChild(a);
        p.appendChild(r);
        if (st === 'active' && !pp.blocked && (own(PRESENCE, i.presence) || 'Offline') === 'Offline') away = true;
      });
      box.appendChild(p);
    });
    if (away) box.appendChild(tid(el('div', 'aiondx-fed-hint', 'Does a PC stay offline although it\u2019s on and AionDX runs there? Then ' + CLOCKS), 'aiondx-fed-clocks'));
  }

  // the core refuses a connection when the two clocks are further apart; it can't say so to a PC it doesn't know
  var CLOCKS = 'compare the clocks of both PCs: they may differ by two minutes at most. In Windows: Settings > Time & language > Date & time > Sync now.';
  var PEER_STATUS = { pending: 'New PC, waiting for you', active: 'Active', suspended: 'Suspended', revoked: 'Revoked',
    unpaired: 'Unpaired, not revoked' };   // one of this person's own, on the PC that holds the person key: still listed, so that it can be revoked

  /** R3-1: a confirmation that lists what the PC gets (GET instances/{id}/activation), then POST instances/{id}/activate with the
   *  revision of exactly that list. The button works only once the whole preview is on the screen, for one press; when the
   *  certificate or the permissions have changed since, the core refuses it, and the preview is read and shown again. */
  function confirmActivate(i, pp) {
    var d = openDialog(null, 'aiondx-fed-activate-dialog');
    var pc = clean(i.label) || 'this PC', revision = null;
    var title = d.box.appendChild(el('h3')), intro = d.box.appendChild(el('p'));
    function head(mine, person) {
      title.textContent = 'Activate "' + pc + '"?';
      intro.textContent = 'It gets these permissions on this PC, which ' + (mine ? 'your other PCs have' : personName(person, 'this person') + ' has') + ':';
    }
    head(pp.samePerson, pp.label);
    var list = tid(el('div', 'aiondx-fed-grant-body'), 'aiondx-fed-activate-grants');
    d.box.appendChild(list);
    var yes = tid(button('Activate', 'primary', function (ev) {
      if (ev && ev.detail > 1) return;
      yes.disabled = true;
      api('POST', BASE + '/instances/' + enc(i.instanceId) + '/activate?personId=' + enc(i.personId), { revision: revision }, { dialog: d, only: true }).then(function () {
        closeOwn(d); note('Activated "' + pc + '".'); refreshPeers();
      }, function (e) {
        if (e.closed) { note('Not activated' + UNSENT); return; }
        if (isStale(e)) { read('This changed while it was on the screen, so it was not activated. Look at it again.'); return; }
        failIn(d, 'Could not activate it: ' + e.message);
        read();
      });
    }), 'aiondx-fed-activate-confirm');
    d.box.appendChild(buttons([button('Cancel', null, function () { closeDialog(); }), yes], true));
    function read(why) {
      showPermissions(d, list, yes, pp, function () {
        return api('GET', BASE + '/instances/' + enc(i.instanceId) + '/activation?personId=' + enc(i.personId)).then(function (r) {
          var p = r && r.peer;
          if (!hasRevision(r) || !Array.isArray(r.grants) || !r.keyFingerprint || !p || p.instanceId !== i.instanceId || p.personId !== i.personId || typeof p.samePerson !== 'boolean') throw new Error('the core sent an incomplete preview');
          if (r.grants.some(function (g) { return !g || (g.peerPerson != null && g.peerPerson !== i.personId) || (g.peerInstance != null && g.peerInstance !== i.instanceId); })) throw new Error('the core sent permissions that are not this PC\'s');
          revision = r.revision;
          pc = clean(p.label) || 'this PC';   // as the certificate of this very preview names it
          head(p.samePerson, p.personLabel);
          return { pp: { samePerson: p.samePerson, label: p.personLabel, instances: pp.instances }, grants: r.grants, more: el('div', 'aiondx-fed-hint', 'Its key: ' + clean(r.keyFingerprint, 80)) };
        });
      }, why);
    }
    read();
  }

  /** is this a whole permission? One that leaves out or garbles what it gives can't be put into words, so it is never shown as if it
   *  could. */
  function wholeGrant(g) {
    return !!g && typeof g === 'object' && g.id != null && g.id !== '' && typeof g.capability === 'string' && !!g.capability
      && (g.scope === 'all' || (Array.isArray(g.scope) && g.scope.length && g.scope.every(function (x) { return typeof x === 'string' && x; })))
      && typeof g.askFirst === 'boolean' && (g.wakeInBypass == null || typeof g.wakeInBypass === 'boolean')
      && (g.peerInstance == null || (typeof g.peerInstance === 'string' && !!g.peerInstance)) && (g.expiresAt == null || when(g.expiresAt) != null);
  }
  /** GET grants for one person: {revision, grants}. Anything less is an error: what can't be shown is never taken to be nothing. */
  function readGrants(pp) {
    return api('GET', BASE + '/grants?person=' + enc(pp.personId)).then(function (r) {
      if (!hasRevision(r) || !Array.isArray(r.grants)) throw new Error('the core sent no complete list of permissions');
      if (r.grants.some(function (g) { return !g || (g.peerPerson != null && g.peerPerson !== pp.personId); })) throw new Error('the core sent permissions that are not this person\'s');
      if (!r.grants.every(wholeGrant)) throw new Error('the core sent a permission that is not complete');
      return r;
    });
  }
  function capOf(name) { return CAPS.filter(function (x) { return x.cap === name; })[0] || null; }
  function hasEnded(g) { return g.expiresAt != null && !(when(g.expiresAt) > Date.now()); }
  /** a PC in a permission: its name, and always its id, since two can have one name */
  function pcText(id, instances) {
    var pc = (instances || []).filter(function (i) { return String(i.instanceId) === String(id); })[0], n = pc && clean(pc.label);
    return n ? n + ' (' + shortId(id) + ')' : 'PC ' + shortId(id);
  }
  /** which shared member a seat's permission is for, name and id, or '' when the core doesn't say */
  function seatText(g) {
    var s = g && g.seat;
    return s && typeof s === 'object' && s.seatId && clean(s.name) ? '"' + clean(s.name, 60) + '" (' + shortId(s.seatId) + ')' : '';
  }
  /** one permission in words: what, for which teams, from which PC, and everything that widens it */
  function grantFacts(g, pp) {
    var c = capOf(g.capability);
    var where = g.scope === 'all' ? 'all your teams, also ones made later' : (Array.isArray(g.scope) ? g.scope : []).map(function (id) {
      return teamLabel(id) || (c && c.seat ? 'a shared member\'s own team' : 'a team no longer here');
    }).join(', ');
    return (c ? c.title : clean(g.capability, 40)) + (g.managed || (c && c.seat) ? ', ' + (seatText(g) ? 'the member ' + seatText(g) : 'a member the core didn\'t name') : '') + ': ' + (where || 'no team')
      + (g.wakeInBypass ? ' (may wake a team that runs without asking)' : '')
      + (g.askFirst ? ', asks you first' : ', without asking you first')
      + (g.expiresAt == null ? ', no end date' : (hasEnded(g) ? ', ended ' : ', until ') + new Date(when(g.expiresAt)).toLocaleDateString())
      + (g.peerInstance ? ', only ' + pcText(g.peerInstance, pp.instances) : ', any of ' + (pp.samePerson ? 'your' : 'their') + ' PCs');
  }
  /** Fills `list` with the permissions `get` reads, and enables `yes` only once they are on the screen. Fails closed: with no list
   *  there is no button, and the reason is said. */
  function showPermissions(d, list, yes, pp, get, why) {
    yes.disabled = true;
    list.textContent = 'Reading...';
    Promise.all([get(), loadTeams()]).then(function (res) {
      if (dialog !== d) return;
      if (!res[0].grants.every(function (g) { return wholeGrant(g) && capOf(g.capability); })) throw new Error('the core sent a permission this page can\'t put into words');
      list.textContent = '';
      if (why) list.appendChild(tid(el('div', 'aiondx-fed-warn', why), 'aiondx-fed-changed'));
      if (!res[0].grants.length) list.appendChild(el('div', null, 'No permissions: nothing comes back or in until you give some.'));
      res[0].grants.forEach(function (g) { list.appendChild(el('div', null, grantFacts(g, res[0].pp || pp))); });
      if (res[0].more) list.appendChild(res[0].more);
      yes.disabled = false;
    }).catch(function (e) {
      if (dialog !== d) return;
      list.textContent = '';
      list.appendChild(el('div', 'aiondx-fed-error', e.status === 404
        ? 'The permissions can\'t be listed (this version of AionDX can\'t, or the PC is gone), so this can\'t be done from here: what it would give can\'t be shown.'
        : 'Could not read the permissions or the team names, so this can\'t be done yet: ' + e.message));
      list.appendChild(tid(button('Try again', null, function () { showPermissions(d, list, yes, pp, get); }), 'aiondx-fed-activate-retry'));
    });
  }
  /** Anything that gives more than before needs its own yes, listing what it gives. */
  function askWider(host, intro, lines, onYes) {
    host.textContent = '';
    var warn = tid(el('div', 'aiondx-fed-keywarn'), 'aiondx-fed-widen');
    warn.appendChild(el('div', null, intro));
    var ul = el('ul');
    lines.forEach(function (t) { ul.appendChild(el('li', null, t)); });
    warn.appendChild(ul);
    warn.appendChild(buttons([
      tid(button('Yes, allow this', 'danger', function (ev) { if (ev && ev.detail > 1) return; host.textContent = ''; onYes(); }), 'aiondx-fed-widen-yes'),
      tid(button('Go back', null, function () { host.textContent = ''; }), 'aiondx-fed-widen-no')
    ], true));
    host.appendChild(warn);
    warn.scrollIntoView({ block: 'nearest' });
  }
  /** Everything in `node` that can be pressed or typed in is off until the answer comes. Answers a function that puts it back. */
  function lock(node) {
    var were = Array.prototype.filter.call(node.querySelectorAll('button,input,select,textarea'), function (x) { return !x.disabled; });
    were.forEach(function (x) { x.disabled = true; });
    return function () { were.forEach(function (x) { x.disabled = false; }); };
  }
  /** unblocking puts a person's permissions back, so it is asked for with them on the screen */
  function confirmUnblock(pp) {
    var who = personName(pp.label, 'this person');
    var d = openDialog(null, 'aiondx-fed-unblock-dialog');
    d.box.appendChild(el('h3', null, 'Unblock ' + who + '?'));
    var gone = !pp.instances.length;   // no PC of theirs is left: only the block itself is removed
    d.box.appendChild(el('p', null, gone ? 'They have no PC paired here. The block is removed, so they can be paired with again, and a PC of theirs then has what is listed here:'
      : 'Their PCs can connect again, what was held goes through, and these permissions apply again:'));
    var list = tid(el('div', 'aiondx-fed-grant-body'), 'aiondx-fed-unblock-grants');
    d.box.appendChild(list);
    var revision = null, CHANGED = 'These permissions changed while they were on the screen, so nothing was unblocked. Look at them again.';
    function read(why) { showPermissions(d, list, yes, pp, function () { return readGrants(pp).then(function (r) { revision = r.revision; return r; }); }, why); }
    var yes = tid(button('Unblock', 'primary', function (ev) {
      if (ev && ev.detail > 1) return;
      yes.disabled = true;
      // compared here just before, and by the core with the revision that is sent
      readGrants(pp).then(function (r) {
        if (dialog !== d) return;
        if (r.revision !== revision) { read(CHANGED); return; }
        setBlocked(pp, false, d, yes, revision, function () { read(CHANGED); });
      }, function () { if (dialog === d) read(); });
    }), 'aiondx-fed-unblock-confirm');
    d.box.appendChild(buttons([button('Cancel', null, function () { closeDialog(); }), yes], true));
    read();
  }

  /** H1b: everything from one person stops at once, on this PC; unblocking puts it back as it was. */
  function confirmBlock(pp) {
    var who = personName(pp.label, 'this person');
    var d = openDialog(null, 'aiondx-fed-block-dialog');
    d.box.appendChild(el('h3', null, 'Block ' + who + '?'));
    d.box.appendChild(el('p', null, 'At once, on this PC: their connections close, their waiting messages and tasks are held, their permissions are paused, and anything new from any of their PCs is refused. A team lead that is working on one of their messages is stopped. Nothing is deleted, and you can unblock later.'));
    if (sharedTeams()) d.box.appendChild(tid(el('p', null, 'Members you share with this person end for good. Unblocking doesn\'t bring them back.'), 'aiondx-fed-block-members'));
    d.box.appendChild(el('p', null, 'Use it when something looks wrong. To remove them for good, unpair their PCs instead.'));
    var yes = tid(button('Block', 'danger', function () { yes.disabled = true; setBlocked(pp, true, d, yes); }), 'aiondx-fed-block-confirm');
    d.box.appendChild(buttons([button('Cancel', null, function () { closeDialog(); }), yes], true));
  }
  /** a dialog closed after its last press, before the request went out (`only` in api) */
  var UNSENT = ': this was closed before it was sent.';
  function setBlocked(pp, on, d, btn, revision, stale) {
    var who = personName(pp.label, 'this person');
    var gone = !on && !pp.instances.length;   // no PC of theirs is left: the block itself is what gets removed
    var whileOpen = d ? { dialog: d, only: true } : undefined;
    var sent = gone ? api('DELETE', BASE + '/blocked/' + enc(pp.personId) + '?revision=' + enc(revision), undefined, whileOpen)
      : api('POST', BASE + '/persons/' + enc(pp.personId) + '/' + (on ? 'block' : 'unblock'), on ? {} : { revision: revision }, whileOpen);
    sent.then(function (r) {
      if (d) closeOwn(d);
      note(gone || (r && r.blocked === on) ? (on ? 'Blocked ' + who + '.' : 'Unblocked ' + who + '.') : 'The core did not change the block.');
      refreshPeers(); refreshPeople();
    }, function (e) {
      if (e.closed) { note('Not ' + (on ? 'blocked' : 'unblocked') + UNSENT); return; }
      if (stale && dialog === d && isStale(e)) { stale(); return; }
      if (btn) btn.disabled = false;
      failIn(d, 'Could not ' + (on ? 'block' : 'unblock') + ': ' + e.message);
    });
  }

  // ---------------------------------------------------------------- the ask-first queue

  // What approving a card does, by the core's `operation`, in this page's words: before the team, before the PC, and what follows.
  // Everything that ends in .out leaves this PC. The kind, the title and the text never decide any of it.
  var LEAVES = 'If you allow it, everything shown here leaves this PC.';
  var ASK_OPS = {
    'message.in': ['Give your team ', ' a message from ', 'If you allow it, the team\'s lead gets the text below, marked as coming from another PC.'],
    'message.out': ['Send a message from your team ', ' to ', LEAVES],
    'handoff.request.in': ['Give your team ', ' a task from ', 'If you allow it, the team does the work here, on your account.'],
    'handoff.request.out': ['Send a task from your team ', ' to ', LEAVES],
    'handoff.result.out': ['Send this result from your team ', ' to ', LEAVES],
    'steer.in': ['Give the lead of your team ', ' a steering message from ', 'If you allow it, the lead gets the text below as their words, not yours.'],
    'member.in': ['Give your team ', ' a shared member\'s message from ', 'If you allow it, the team gets the text below, marked as coming from another PC.'],
    'member.out': ['Send a shared member\'s message from your team ', ' to ', LEAVES]
  };
  // CONTRACT §3.2, the lead's numbers: a message or brief is at most 64 KiB, a handoff result at most 256 KiB
  var KIB = 1024;
  function askCap(it) { return it.operation === 'handoff.result.out' ? 256 * KIB : 64 * KIB; }
  function askPeer(peer) {
    var where = clean(peer.label);
    return peer.samePerson === true ? 'your PC ' + (where || shortId(peer.instanceId)) : personName(peer.personLabel) + (where ? ' (' + where + ')' : '');
  }
  function askTeam(it) { return it.team ? clean(it.team.name) || teamLabel(it.team.id) : ''; }
  /** the words for a card, or null when it can only be declined: an operation this page doesn't know, or one that brings something
   *  in without saying which team gets it */
  function askOp(it) {
    var o = typeof it.operation === 'string' ? own(ASK_OPS, it.operation) : null;
    return o && (askTeam(it) || /\.out$/.test(it.operation)) ? o : null;
  }
  function refreshAsks() {
    refreshPast();   // it has no event of its own
    var fresh = ticket('asks');
    return api('GET', BASE + '/askfirst').then(function (list) {
      if (!fresh()) return;
      asks = Array.isArray(list) ? list : (list && Array.isArray(list.items) ? list.items : []);
      paintAsks();
    }, function (e) { if (fresh() && (e.status === 404 || e.status === 405)) { asks = []; paintAsks(); } });
  }
  // the same operations, once their time is over: before the team, and before the PC
  var PAST_OPS = {
    'message.in': ['A message for your team ', ' from '],
    'message.out': ['A message from your team ', ' to '],
    'handoff.request.in': ['A task for your team ', ' from '],
    'handoff.request.out': ['A task from your team ', ' to '],
    'handoff.result.out': ['A result from your team ', ' to '],
    'steer.in': ['A steering message for your team ', ' from '],
    'member.in': ['A shared member\'s message for your team ', ' from '],
    'member.out': ['A shared member\'s message from your team ', ' to ']
  };
  function refreshPast() {
    var fresh = ticket('past');
    return api('GET', BASE + '/askfirst/expired').then(function (list) { if (fresh()) { past = listOf(list, 'items'); paintPast(); } },
      function (e) { if (fresh() && (e.status === 404 || e.status === 405)) { past = []; paintPast(); } });
  }
  function paintPast() {
    var sig = JSON.stringify([past, past.map(askTeam)]);
    if (sig === sigs.past || waits('past', paintPast)) return;
    sigs.past = sig;
    ui.past.textContent = '';
    ui.pastWrap.hidden = !past.length;
    past.forEach(function (it) { ui.past.appendChild(pastRow(it)); });
  }
  function pastRow(it) {
    var r = tid(el('div', 'aiondx-fed-ask aiondx-fed-was'), 'aiondx-fed-past-row');
    r.setAttribute('data-past-id', String(it.id));
    var m = el('div', 'aiondx-fed-ask-main'), peer = it.peer || {}, mine = peer.samePerson === true;
    var who = askPeer(peer), team = askTeam(it), op = typeof it.operation === 'string' ? own(PAST_OPS, it.operation) : null;
    m.appendChild(tid(el('div', null, op ? (team ? op[0] + team : op[0].replace(/ your team $/, it.team ? ' a team that no longer exists,' : ' this PC')) + op[1] + who : 'Something this page doesn\'t know, with ' + who), 'aiondx-fed-past-head'));
    if (!mine) m.appendChild(el('div', 'aiondx-fed-hint', NOT_YOURS + shortId(peer.instanceId) + ').'));
    // who hears of it differs in the core: nobody of an instruction to a lead, and of a task's result not the team that did the work
    var next = !op ? '' : it.operation === 'steer.in' ? 'Nobody was told. ' + (mine ? 'You have to send it again from that PC.' : 'The person who sent it has to send it again.')
      : it.operation === 'handoff.result.out' ? 'It wasn\'t sent, and the result is lost. The team here that did the work wasn\'t told. ' + (mine ? 'You have to hand over the task again from that PC.' : 'The other PC has to hand over the task again.')
      : /\.in$/.test(it.operation) ? (mine ? 'That PC was told. You can send it again from there.' : 'Their PC was told. They can send it again.')
      : 'It wasn\'t sent. The chat it came from was told and can send it again.';
    var t = when(it.expiredAt);
    m.appendChild(tid(el('div', 'aiondx-fed-hint', (t != null ? 'Ran out ' + new Date(t).toLocaleString() + '. ' : '') + next), 'aiondx-fed-past-next'));
    r.appendChild(m);
    var b = el('div', 'aiondx-fed-buttons-inline');
    var gone = tid(button('Remove', null, function () {
      gone.disabled = true;
      api('DELETE', BASE + '/askfirst/expired/' + enc(it.id)).then(function (list) {
        supersede('past');
        past = Array.isArray(list) ? list : past.filter(function (x) { return x.id !== it.id; });
        paintPast();
      }, function (e) {
        gone.disabled = false;
        if (e.status === 404) { refreshPast(); return; }   // it has left the list meanwhile
        showError('Could not remove it: ' + e.message);
      });
    }), 'aiondx-fed-past-remove');
    gone.title = 'Takes it off this list. Nothing else changes.';
    b.appendChild(gone);
    r.appendChild(b);
    return r;
  }
  /** Rows are kept by id: a poll never rebuilds one that says the same (so its scroll position stays), new ones go at the end,
   *  and one whose answer is on the way stays disabled. */
  function paintAsks() {
    var sig = JSON.stringify([asks, askNotes, asks.map(alwaysText)]);
    if (sig === sigs.asks) { settle(); return; }
    sigs.asks = sig;
    var ids = asks.map(function (x) { return '$' + x.id; });
    Object.keys(askRows).forEach(function (k) {
      if (ids.indexOf(k) !== -1) return;
      ui.asks.removeChild(askRows[k].node);
      delete askRows[k];
      delete askNotes[k];
    });
    asks.forEach(function (it) {
      var k = '$' + it.id, have = askRows[k], terms = JSON.stringify([it.grantRevision, it.always]);
      // what "Always" covers changed under a card that was already read: the new terms are a new question, and the card says so
      if (have && have.terms !== terms && !askNotes[k]) askNotes[k] = ASK_CHANGED;
      var said = JSON.stringify([it, askNotes[k], alwaysText(it)]);
      if (have && have.sig === said) return;
      var node = askRow(it);
      if (have) ui.asks.replaceChild(node, have.node);
      else ui.asks.appendChild(node);
      askRows[k] = { node: node, sig: said, terms: terms };
      setAskButtons(it.id);
    });
    ui.askWrap.hidden = !asks.length;
    ui.askCount.textContent = String(asks.length);
    settle();
  }
  // A row that has just appeared, moved or changed does not take an Allow for a moment: the click was aimed at what was there
  // before it.
  var SETTLE_MS = 700;
  function pageTop(n) { var y = 0; for (; n; n = n.offsetParent) y += n.offsetTop; return y; }
  function settle() {
    Object.keys(askRows).forEach(function (k) {
      var n = askRows[k].node, top = pageTop(n);
      if (n.__top !== top) { n.__top = top; n.__movedAt = Date.now(); }
    });
  }
  function setAskButtons(id) {
    var have = askRows['$' + id];
    if (!have) return;
    var partial = have.node.getAttribute('data-partial') === '1';
    Array.prototype.forEach.call(have.node.querySelectorAll('button[data-decision]'), function (x) {
      x.disabled = !!own(askBusy, '$' + id) || (partial && x.getAttribute('data-decision') !== 'decline');
    });
  }
  var askNotes = {}, ASK_CHANGED = 'The permissions have changed since. Look at what "Always allow" covers now before you press it.';
  /** What "Always" would stop asking about, in words, from the card's own `always`; '' when it isn't there or holds anything this page
   *  doesn't know, and then "Always" isn't offered. */
  function alwaysText(it) {
    var a = it.always, c = a && typeof a === 'object' && capOf(a.capability);
    if (!c || !(typeof it.grantRevision === 'number' || (typeof it.grantRevision === 'string' && it.grantRevision))) return '';
    if (Object.keys(a).some(function (k) { return ['capability', 'scope', 'peerInstance', 'expiresAt', 'wakeInBypass', 'seat'].indexOf(k) === -1; })) return '';
    if (a.scope !== 'all' && !(Array.isArray(a.scope) && a.scope.length && a.scope.every(function (x) { return typeof x === 'string' && x; }))) return '';
    if (typeof a.wakeInBypass !== 'boolean' || (a.peerInstance != null && (typeof a.peerInstance !== 'string' || !a.peerInstance)) || (a.expiresAt != null && when(a.expiresAt) == null)) return '';
    var s = a.seat;
    if (s != null ? !(typeof s === 'object' && s.seatId && clean(s.name) && Object.keys(s).every(function (k) { return k === 'seatId' || k === 'name'; })) : !!c.seat) return '';
    var peer = it.peer || {};
    // one permission covers both ways of a task
    return c.title + (c.cap === 'handoff.in' ? ' (their tasks starting here, and your team\'s results going back to them)' : '') + (s ? ', only the member "' + clean(s.name, 60) + '" (' + shortId(s.seatId) + ')' : '')
      + ': ' + (a.scope === 'all' ? 'all your teams, also ones made later' : a.scope.map(function (id) { return (it.team && it.team.id === id && clean(it.team.name)) || teamLabel(id) || 'team ' + shortId(id); }).join(', '))
      + (a.peerInstance ? '; only ' + pcText(a.peerInstance, [peer]) : '; all of ' + (peer.samePerson === true ? 'your' : 'their') + ' PCs')
      + (a.expiresAt != null ? '; until ' + new Date(when(a.expiresAt)).toLocaleString() : '; no end date')
      + (a.wakeInBypass ? '; also reaches agents that run without asking (full-auto modes)' : '');
  }
  // said under every heading that names someone else's PC: names are theirs to choose, this line isn't
  var NOT_YOURS = 'This is another person\'s PC, not one of yours (';
  function askRow(it) {
    var r = tid(el('div', 'aiondx-fed-ask'), 'aiondx-fed-ask');
    r.setAttribute('data-ask-id', String(it.id));
    r.setAttribute('data-operation', String(it.operation || ''));
    var main = el('div', 'aiondx-fed-ask-main');
    var peer = it.peer || {};
    var peerText = askPeer(peer);
    var op = askOp(it), team = askTeam(it), out = !!op && /\.out$/.test(it.operation);
    var head = tid(el('div'), 'aiondx-fed-ask-head');
    head.appendChild(el('strong', null, op ? op[0].replace(/ your team $/, team ? ' your team ' : ' this PC') + team + op[1] + peerText : 'Something this page doesn\'t know, with ' + peerText));
    main.appendChild(head);
    if (peer.samePerson !== true) main.appendChild(tid(el('div', 'aiondx-fed-hint', NOT_YOURS + shortId(peer.instanceId) + ').'), 'aiondx-fed-ask-whose'));
    main.appendChild(tid(el('div', op ? 'aiondx-fed-hint' : 'aiondx-fed-warn', op ? op[2]
      : 'This version of AionDX can\'t say what allowing it would do, so you can only decline it.'), 'aiondx-fed-ask-does'));
    var about = [], theirs = clean(it.remoteTeam && typeof it.remoteTeam === 'object' ? it.remoteTeam.name : it.remoteTeam, 60);
    if (it.service) about.push('service: ' + clean(it.service, 60));
    if (theirs) about.push('team on ' + (peer.samePerson === true ? 'that' : 'their') + ' PC: ' + theirs);
    if (it.handoffId) about.push('handoff ' + shortId(clean(it.handoffId, 60)));
    if (when(it.deadline) != null) about.push('to be done by ' + new Date(when(it.deadline)).toLocaleString());
    if (about.length) main.appendChild(tid(dotted(el('div', 'aiondx-fed-hint'), about), 'aiondx-fed-ask-about'));
    // The whole text that would leave this PC (or arrive), title included, scrollable: the owner reads all of it before allowing
    // it (the lead's decision, 2026-12-14). The cap is the protocol's (64 KiB, or 256 KiB for a handoff going out, which may be a
    // result), counted in UTF-8 bytes. Set as text: markup shows as markup, and hidden characters show as marks.
    var cap = askCap(it), hidden = 0, partial = false;
    var warnHidden = tid(el('div', 'aiondx-fed-warn'), 'aiondx-fed-ask-hidden');
    warnHidden.hidden = true;
    main.appendChild(warnHidden);
    if (it.title != null && String(it.title) !== '') {
      var title = String(it.title), tshown = utf8Head(title, cap);
      var tl = tid(el('div', 'aiondx-fed-ask-title'), 'aiondx-fed-ask-title');
      // a result's title is the one their task came with
      tl.appendChild(document.createTextNode((out && it.operation !== 'handoff.result.out' ? 'Title' : 'Title, written on the other PC') + ': “'));
      hidden += reveal(tl, tshown);
      tl.appendChild(document.createTextNode('”'));
      if (tshown.length < title.length) partial = true;
      main.appendChild(tl);
    }
    var full = it.body != null ? String(it.body) : it.summary != null ? String(it.summary) : '';
    if (full) {
      var shown = utf8Head(full, cap);
      var bx = tid(el('div', 'aiondx-fed-ask-summary'), 'aiondx-fed-ask-body');
      hidden += reveal(bx, shown);
      bx.setAttribute('tabindex', '0');
      bx.setAttribute('aria-label', 'The full text');
      if (cap > 64 * KIB) bx.style.maxHeight = '360px';
      main.appendChild(bx);
      if (shown.length < full.length) partial = true;
    }
    if (partial) main.appendChild(tid(el('div', 'aiondx-fed-warn', 'Longer than ' + (cap / KIB) + ' KiB: only the first ' + (cap / KIB) + ' KiB is shown, so it can\'t be allowed. The core would refuse to send it.'), 'aiondx-fed-ask-over'));
    else if (it.body == null) {
      partial = true;
      main.appendChild(tid(el('div', 'aiondx-fed-warn', 'The full text did not come with this, so it can\'t be allowed from here.'), 'aiondx-fed-ask-over'));
    }
    if (partial) r.setAttribute('data-partial', '1');
    if (hidden) {
      warnHidden.textContent = hidden + (hidden === 1 ? ' hidden or direction-changing character is' : ' hidden or direction-changing characters are') + ' in this text, marked [U+…] where ' + (hidden === 1 ? 'it sits.' : 'they sit.');
      warnHidden.hidden = false;
    }
    var meta = [];
    if (it.bytes != null) meta.push(Math.max(1, Math.round(Number(it.bytes) / 1024)) + ' KiB');
    if (it.createdAt) meta.push(since('', it.createdAt));
    if (it.expiresAt) meta.push('expires ' + new Date(when(it.expiresAt)).toLocaleString());
    if (meta.length) main.appendChild(dotted(el('div', 'aiondx-fed-hint'), meta));
    var covers = op ? alwaysText(it) : '';
    if (covers) main.appendChild(tid(el('div', 'aiondx-fed-hint', '"Always allow" stops asking about: ' + covers + '.'), 'aiondx-fed-ask-always-what'));
    if (askNotes['$' + it.id]) main.appendChild(tid(el('div', 'aiondx-fed-warn', askNotes['$' + it.id]), 'aiondx-fed-ask-changed'));
    var moved = tid(el('div', 'aiondx-fed-warn', 'This just appeared or moved. Check it is the one you mean, then press again.'), 'aiondx-fed-ask-moved');
    moved.hidden = true;
    main.appendChild(moved);
    r.appendChild(main);
    var b = el('div', 'aiondx-fed-buttons-inline');
    function decide(decision, label) {
      var btn = tid(button(label, decision === 'once' ? 'primary' : decision === 'decline' ? 'danger' : null, function () {
        if (decision !== 'decline') {
          settle();
          if (Date.now() - r.__movedAt < SETTLE_MS) { moved.hidden = false; return; }
        }
        moved.hidden = true;
        askBusy['$' + it.id] = true;
        setAskButtons(it.id);
        // the revision is the one that came with the terms this card shows, whatever has been read since
        api('POST', BASE + '/askfirst/' + enc(it.id), decision === 'always' ? { decision: decision, grantRevision: it.grantRevision } : { decision: decision }).then(function () {
          delete askBusy['$' + it.id];
          supersede('asks');
          asks = asks.filter(function (x) { return x.id !== it.id; });
          paintAsks();
          note(decision === 'decline' ? 'Declined.' : decision === 'always' ? 'Allowed, and allowed from now on.' : 'Allowed once.');
          refreshAsks();
        }, function (e) {
          if (decision === 'always' && isStale(e)) {   // nothing was sent, and nothing is sent again: the card stays, with what holds now
            askNotes['$' + it.id] = ASK_CHANGED;
            supersede('asks');
            var back = function () {
              delete askBusy['$' + it.id];
              paintAsks();
              setAskButtons(it.id);
              if (!askRows['$' + it.id]) { delete askNotes['$' + it.id]; showError('That request is no longer open. Nothing was allowed.'); }
            };
            refreshAsks().then(back, back);
            return;
          }
          delete askBusy['$' + it.id];
          setAskButtons(it.id);
          showError('Could not answer it: ' + e.message);
        });
      }), 'aiondx-fed-ask-' + decision);
      btn.setAttribute('data-decision', decision);
      return btn;
    }
    b.appendChild(decide('decline', 'Decline'));
    if (covers) b.appendChild(decide('always', 'Always allow'));
    if (op) b.appendChild(decide('once', 'Allow once'));
    r.appendChild(b);
    return r;
  }

  // ---------------------------------------------------------------- the outbox, service teams, seat requests (addendum 1)

  var OUT_KIND = { message: 'Message', handoff: 'Task', result: 'Result', steer: 'Steering message' };
  var OUT_STATE = { queued: 'Waiting', sending: 'Sending', delivered: 'Delivered', expired: 'Expired', failed: 'Failed' };
  function teamLabel(id) {
    var t = (teams || []).filter(function (x) { return x.id === String(id); })[0];
    return t ? t.name : '';
  }
  function listOf(x, key) { return Array.isArray(x) ? x : (x && Array.isArray(x[key]) ? x[key] : []); }
  function refreshOutbox() {
    var fresh = ticket('outbox');
    return api('GET', BASE + '/outbox').then(function (list) { if (fresh()) { outbox = listOf(list, 'items'); paintOutbox(); } },
      function (e) { if (fresh() && (e.status === 404 || e.status === 405)) { outbox = []; paintOutbox(); } });
  }
  function paintOutbox() {
    var sig = JSON.stringify([outbox, teams && teams.length]);
    if (sig === sigs.outbox || waits('outbox', paintOutbox)) return;
    sigs.outbox = sig;
    ui.outbox.textContent = '';
    ui.outWrap.hidden = !outbox.length;
    outbox.forEach(function (it) {
      var r = tid(el('div', 'aiondx-fed-list-row'), 'aiondx-fed-outbox-row');
      r.setAttribute('data-msg-id', String(it.msgId));
      r.setAttribute('data-state', String(it.state || ''));
      var m = el('div', 'aiondx-fed-instance-main');
      var peer = it.peer || {};
      var line = el('div');
      line.appendChild(el('strong', null, own(OUT_KIND, it.kind) || 'Something'));
      var tl = it.teamId ? teamLabel(it.teamId) : '';
      line.appendChild(document.createTextNode((tl ? ' from ' + tl : '') + ' to ' + (clean(peer.label) || 'a PC')));
      line.appendChild(tid(el('span', 'aiondx-fed-tag' + (it.state === 'failed' || it.state === 'expired' ? ' aiondx-fed-tag-bad' : ''), own(OUT_STATE, it.state) || clean(it.state, 20)), 'aiondx-fed-outbox-state'));
      m.appendChild(line);
      var meta = [];
      if (it.createdAt) meta.push(since('queued ', it.createdAt));
      if (it.nextTryAt && (it.state === 'queued' || it.state === 'sending')) meta.push('next try ' + new Date(when(it.nextTryAt)).toLocaleTimeString());
      if (it.expiresAt) meta.push('expires ' + new Date(when(it.expiresAt)).toLocaleString());
      m.appendChild(dotted(el('div', 'aiondx-fed-hint'), meta));
      r.appendChild(m);
      if (it.state === 'queued' || it.state === 'sending') {
        var b = tid(button('Cancel', null, function () {
          b.disabled = true;
          api('POST', BASE + '/outbox/' + enc(it.msgId) + '/cancel', {}).then(function () { supersede('outbox'); note('Cancelled. It will not be sent.'); refreshOutbox(); },
            function (e) { b.disabled = false; showError('Could not cancel it: ' + e.message); });
        }), 'aiondx-fed-outbox-cancel');
        r.appendChild(b);
      }
      ui.outbox.appendChild(r);
    });
  }

  function refreshServiceTeams() {
    var fresh = ticket('service');
    return api('GET', BASE + '/service-teams').then(function (r) {
      if (!fresh()) return;
      serviceTeams = listOf(r && r.teamIds, 'teamIds').map(String);
      loadTeams().then(paintServiceTeams, paintServiceTeams);   // each time: a team that was renamed must not be named as it was
    }, function () { if (fresh()) { serviceTeams = null; loadTeams().then(paintServiceTeams, paintServiceTeams); } });
  }
  function paintServiceTeams() {
    paintAsks();
    var sig = JSON.stringify([serviceTeams, teams]);
    if (sig === sigs.service) return;
    sigs.service = sig;
    ui.serviceRow.hidden = serviceTeams == null;
    if (serviceTeams == null) return;
    // without the team list nothing is called gone: the number is all that is known
    var said = !serviceTeams.length ? 'None yet. '
      : teams ? serviceTeams.map(function (id) { return teamLabel(id) || 'a team that is gone'; }).join(', ') + '. '
      : serviceTeams.length + (serviceTeams.length === 1 ? ' team chosen. ' : ' teams chosen. ');
    ui.serviceHint.textContent = said + 'Other PCs may hand tasks only to these teams, and only with your permission. The work runs here, on your account.';
  }
  function openServiceTeams() {
    var d = openDialog(null, 'aiondx-fed-service-dialog');
    d.box.appendChild(el('h3', null, 'Service teams'));
    d.box.appendChild(el('p', null, 'Pick the teams that other PCs may hand tasks to. A PC still needs the "Hand tasks to my service teams" permission, and each task asks you first unless you said otherwise.'));
    var body = el('div');
    d.box.appendChild(body);
    body.appendChild(el('p', null, 'Reading...'));
    Promise.all([api('GET', BASE + '/service-teams'), loadTeams()]).then(function (res) {
      if (dialog !== d) return;
      body.textContent = '';
      var picked = listOf(res[0] && res[0].teamIds, 'teamIds').map(String);
      var list = el('div', 'aiondx-fed-scopes');
      if (!teams.length) list.appendChild(el('span', 'aiondx-fed-hint', 'You have no teams yet.'));
      teams.forEach(function (tm) {
        var l = el('label');
        var cb = el('input'); cb.type = 'checkbox'; cb.checked = picked.indexOf(tm.id) !== -1;
        cb.setAttribute('data-team-id', tm.id);
        cb.addEventListener('change', function () { picked = picked.filter(function (x) { return x !== tm.id; }); if (cb.checked) picked.push(tm.id); });
        l.appendChild(cb); l.appendChild(document.createTextNode(tm.name));
        list.appendChild(l);
      });
      body.appendChild(list);
      var had = picked.slice();
      var host = el('div');
      body.appendChild(host);
      list.addEventListener('change', function () { host.textContent = ''; });
      var save = tid(button('Save', 'primary', function press(ev, agreed) {
        // only teams that still exist; a gone one is dropped from the list
        var ids = picked.filter(function (x) { return teams.some(function (t) { return t.id === x; }); });
        var added = ids.filter(function (x) { return had.indexOf(x) === -1; });
        if (added.length && agreed !== ids.join()) {
          askWider(host, 'Paired PCs that may hand you tasks can then give work to these teams too:', added.map(teamLabel), function () { press(null, ids.join()); });
          return;
        }
        host.textContent = '';
        save.disabled = true;
        api('PUT', BASE + '/service-teams', { teamIds: ids }, { dialog: d, only: true }).then(function () { closeOwn(d); note('Service teams saved.'); refreshServiceTeams(); },
          function (e) { if (e.closed) { note('Not saved' + UNSENT); return; } save.disabled = false; failIn(d, 'Could not save: ' + e.message); });
      }), 'aiondx-fed-service-save');
      body.appendChild(buttons([button('Cancel', null, function () { closeDialog(true); }), save], true));
    }, function (e) {
      if (dialog !== d) return;
      body.textContent = '';
      body.appendChild(el('p', 'aiondx-fed-error', 'Could not read the teams: ' + e.message));
      body.appendChild(buttons([button('Close', null, function () { closeDialog(true); })], true));
    });
  }

  /** Shared teams are in this core only when its status says exactly so. Otherwise nothing of them shows, and their routes are left alone. */
  function sharedTeams() { return !!status && status.sharedTeams === true; }
  function noSeats() {
    supersede('seats');
    if (seatOpen && dialog === seatOpen.d) closeDialog(true);
    seatOpen = null; seatReqs = [];
    paintSeats();
    supersede('hosted');
    if (endOpen && dialog === endOpen.d) closeDialog(true);
    endOpen = null; hosted = [];
    paintHosted();
  }
  function refreshSeats() {
    if (!sharedTeams()) return Promise.resolve();
    refreshHosted();
    var fresh = ticket('seats');
    return api('GET', BASE + '/seat-requests').then(function (list) { if (fresh()) { seatReqs = listOf(list, 'items'); paintSeats(); if (seatOpen && dialog === seatOpen.d) seatOpen.check(seatReqs); } },
      function (e) { if (fresh() && (e.status === 404 || e.status === 405)) { seatReqs = []; paintSeats(); } });
  }
  var seatOpen = null;   // the accept dialog on the screen: {d, check(list)}
  var endOpen = null;    // the question before a member that works here is ended: {d, it}
  function refreshHosted() {
    if (!sharedTeams()) return Promise.resolve();
    var fresh = ticket('hosted');
    return api('GET', BASE + '/hosted-members').then(function (list) {
      if (!fresh()) return;
      hosted = listOf(list, 'items');
      paintHosted();
      // the member asked about has ended meanwhile: there is nothing left to answer
      if (endOpen && dialog === endOpen.d && !endOpen.sending && !sameHosted(endOpen.it)) { closeOwn(endOpen.d); note(named(endOpen.it.memberName, 'The member') + ' has already ended.'); }
    }, function (e) { if (fresh() && (e.status === 404 || e.status === 405)) { hosted = []; paintHosted(); } });
  }
  /** this same member in the newest list: its seat, from that same PC (a seat's id is that PC's own choice) */
  function sameHosted(it) {
    var from = seatFrom(it);
    return from && hosted.filter(function (x) { var f = seatFrom(x); return f && x.seatId === it.seatId && f.personId === from.personId && f.instanceId === from.instanceId; })[0] || null;
  }
  // the names AionUi gives Claude's modes; any other is shown by its id
  var MODE_NAMES = { 'default': 'Default', acceptEdits: 'Accept Edits', plan: 'Plan Mode', dontAsk: 'Don\u2019t Ask', bypassPermissions: 'Bypass Permissions' };
  var AGENT_NAMES = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini CLI', aionrs: 'Aion CLI' };
  /** an agent's proper name; one this page doesn't know keeps the core's word */
  function agentName(backend) { var b = clean(backend, 40); return own(AGENT_NAMES, b) || b; }
  /** "Reviewer (Claude)", or only the agent when there is no name */
  function withAgent(name, backend) { var a = agentName(backend); return name ? name + (a ? ' (' + a + ')' : '') : a; }
  /** the default of an agent whose default model the core can't name: "Claude's own default" */
  function ownDefault(backend) { return (agentName(backend) || 'the agent') + '\u2019s own default'; }
  /** Claude's own entry "default": no particular model, but whatever Claude Code runs when none is named */
  function movesAlong(model, backend) { return model === 'default' && backend === 'claude'; }
  var MOVES = 'Claude\u2019s default on this PC';
  // what isn't as it was accepted any more (hosted-members' `changed`), as the row says it
  var CHANGED = { program: 'its program or its variables aren\u2019t', mcp_servers: 'one of its MCP servers isn\u2019t', skills: 'one of its skills isn\u2019t', folder: 'its folder isn\u2019t', model: 'its model isn\u2019t' };
  function paintHosted() {
    var sig = JSON.stringify(hosted);
    if (sig === sigs.hosted || waits('hosted', paintHosted)) return;
    sigs.hosted = sig;
    ui.hosted.textContent = '';
    ui.hostedWrap.hidden = !hosted.length;
    ui.hostedCount.textContent = String(hosted.length);
    hosted.forEach(function (it) {
      var r = tid(el('div', 'aiondx-fed-ask'), 'aiondx-fed-hosted-row');
      r.setAttribute('data-hosted-id', String(it.seatId));
      var m = el('div', 'aiondx-fed-ask-main'), head = el('div');
      head.appendChild(el('strong', null, clean(it.memberName, 60) || 'A member'));
      head.appendChild(document.createTextNode(' of the team ' + named(it.teamName, 'unnamed') + ', for ' + seatPeer(it)));
      m.appendChild(head);
      var mode = clean(it.mode, 60);
      var facts = tid(el('div', 'aiondx-fed-hint', (withAgent(clean(it.assistantName, 60), it.backend) || 'Agent not said')
        + (clean(it.assistantName, 60) ? '' : ', assistant not available') + ', mode ' + (own(MODE_NAMES, mode) || mode || 'not said')), 'aiondx-fed-hosted-facts');
      // the one it was accepted with; an older core doesn't say
      if (movesAlong(it.model, it.backend)) facts.appendChild(document.createTextNode(', model: ' + MOVES + ', which can change when Claude changes it'));
      else if (typeof it.model === 'string' && it.model) { facts.appendChild(document.createTextNode(', model ')); reveal(facts, it.model); }
      else if (it.model === null) facts.appendChild(document.createTextNode(', model: ' + ownDefault(it.backend)));
      facts.appendChild(document.createTextNode(', in '));
      if (it.folder) reveal(facts, String(it.folder)); else facts.appendChild(document.createTextNode('a folder the core didn\'t name'));
      m.appendChild(facts);
      if (it.reason === 'agent_changed') m.appendChild(tid(el('div', 'aiondx-fed-warn', 'This agent won\u2019t be started again, because ' + (own(CHANGED, it.changed) || 'something about it isn\u2019t')
        + ' what you accepted any more. Change that back, or end its work for that team and accept a new request. If it\u2019s working now, press End to stop it.'), 'aiondx-fed-hosted-changed'));
      r.appendChild(m);
      var b = el('div', 'aiondx-fed-buttons-inline');
      b.appendChild(tid(button('End', 'danger', function () { confirmEnd(it); }), 'aiondx-fed-hosted-end'));
      r.appendChild(b);
      ui.hosted.appendChild(r);
    });
  }
  /** The owner ends a member that works here (DELETE hosted-members/{seatId}). It is over for good. */
  function confirmEnd(it) {
    var from = seatFrom(it), name = named(it.memberName, 'this member');
    if (!from) { showError('Could not end it: the core did not say which PC it works for.'); return; }
    var d = openDialog(null, 'aiondx-fed-end-dialog');
    endOpen = { d: d, it: it, sending: false };
    var mine = endOpen;
    d.box.appendChild(el('h3', null, 'End ' + name + '?'));
    d.box.appendChild(el('p', null, 'It stops working on this PC for the team ' + named(it.teamName, 'unnamed') + ', from ' + seatPeer(it) + '. Its chat and folder stay. It doesn\u2019t come back; the team has to ask again.'));
    var yes = tid(button('End', 'danger', function (ev) {
      if (ev && ev.detail > 1) return;
      yes.disabled = true; mine.sending = true;
      api('DELETE', BASE + '/hosted-members/' + enc(it.seatId) + '?personId=' + enc(from.personId) + '&instanceId=' + enc(from.instanceId), undefined, { dialog: d, only: true }).then(function () {
        closeOwn(d); note(named(it.memberName, 'The member') + ' no longer works for that team. Its agent is being stopped.'); refreshSeats();
      }, function (e) {
        mine.sending = false;
        if (e.closed) { note('Not ended' + UNSENT); return; }
        if (e.status === 404) { closeOwn(d); note(name + ' has already ended.'); refreshSeats(); return; }
        yes.disabled = false; failIn(d, 'Could not end it: ' + e.message);
      });
    }), 'aiondx-fed-end-confirm');
    d.box.appendChild(buttons([button('Cancel', null, function () { closeDialog(); }), yes], true));
  }
  /** The entry of exactly this person's PC in a list of peers. Two people can use one instance id, so an id alone names nobody. */
  function exactPeer(list, personId, instanceId) {
    if (!personId || !instanceId) return null;
    return (list || []).filter(function (x) { return x && x.personId === personId && x.instanceId === instanceId; })[0] || null;
  }
  /** The PC a seat request came from, both ids, or null. The request's id is that PC's own choice, so two PCs can send the same one. */
  function seatFrom(it) {
    var p = it && it.peer;
    return p && typeof p === 'object' && typeof p.personId === 'string' && p.personId && typeof p.instanceId === 'string' && p.instanceId ? { personId: p.personId, instanceId: p.instanceId } : null;
  }
  /** this same request in a newer list: its id, from that same PC */
  function sameSeat(list, it) {
    var from = seatFrom(it);
    return from && list.filter(function (x) { var f = seatFrom(x); return f && x.seatRequestId === it.seatRequestId && f.personId === from.personId && f.instanceId === from.instanceId; })[0] || null;
  }
  /** who a seat request says it is from. Only words: whose PC it is comes from the options answer when it is accepted. */
  function seatPeer(it) {
    var p = it.peer && typeof it.peer === 'object' ? it.peer : {};
    return (p.samePerson === true ? 'your PC ' : personNamed(p.personLabel) + ' · ') + named(p.label, 'a PC');
  }
  function paintSeats() {
    var sig = JSON.stringify(seatReqs);
    if (sig === sigs.seats || waits('seats', paintSeats)) return;
    sigs.seats = sig;
    ui.seats.textContent = '';
    ui.seatWrap.hidden = !seatReqs.length;
    ui.seatCount.textContent = String(seatReqs.length);
    seatReqs.forEach(function (it) {
      var r = tid(el('div', 'aiondx-fed-ask'), 'aiondx-fed-seat');
      r.setAttribute('data-seat-id', String(it.seatRequestId));
      var m = el('div', 'aiondx-fed-ask-main');
      var head = el('div');
      head.appendChild(el('strong', null, clean(it.memberName, 60) || 'A member'));
      head.appendChild(document.createTextNode(' of the team ' + named(it.teamName, 'unnamed') + ', from ' + seatPeer(it)));
      m.appendChild(head);
      var w = it.wanted || {};
      var want = [w.backend ? 'agent ' + named(agentName(w.backend), 'without a name') : '', w.model ? 'model ' + named(w.model, 'without a name', 140) : ''].filter(Boolean).join(', ');
      var wh = el('div', 'aiondx-fed-hint', want ? 'They asked for ' + want + '. ' : '');
      if (it.createdAt) wh.appendChild(since('', it.createdAt));
      if (it.expiresAt) wh.appendChild(document.createTextNode(' · expires ' + new Date(when(it.expiresAt)).toLocaleString()));
      m.appendChild(wh);
      if (!it.peer || it.peer.samePerson !== true) m.appendChild(tid(el('div', 'aiondx-fed-hint', NOT_YOURS + shortId(it.peer && it.peer.instanceId) + ').'), 'aiondx-fed-seat-whose'));
      r.appendChild(m);
      var b = el('div', 'aiondx-fed-buttons-inline');
      var no = tid(button('Decline', 'danger', function (ev) {
        if (ev && ev.detail > 1) return;   // the second click of a double-click would meet the next request
        var from = seatFrom(it);
        if (!from) { showError('Could not decline it: the core did not say which PC it is from.'); return; }
        no.disabled = true;
        api('POST', BASE + '/seat-requests/' + enc(it.seatRequestId) + '/decline', { peer: from }).then(function () { note('Declined.'); refreshSeats(); },
          function (e) { no.disabled = false; showError('Could not decline it: ' + e.message); });
      }), 'aiondx-fed-seat-decline');
      b.appendChild(no);
      b.appendChild(tid(button('Accept...', 'primary', function () { openSeatAccept(it); }), 'aiondx-fed-seat-accept'));
      r.appendChild(b);
      ui.seats.appendChild(r);
    });
  }
  /** Why this PC's Claude Code can't run a member for another PC, from the core's `needs` and `found` (null: it can't tell). */
  function tooOld(x) {
    x = x || {};
    var needs = clean(x.needs, 40), found = clean(x.found, 40), newer = needs ? needs + ' or newer' : 'a newer one';
    return found ? 'Claude Code on this PC is too old for this (' + found + '). It needs ' + newer + '. Run "claude update" in a terminal, then open this request again.'
      : 'AionDX can\'t tell which Claude Code this PC has. This needs ' + newer + '.';
  }
  /** What a seat can run as here, and for whom (the core's GET seat-requests/{id}/options): {revision, peer, assistants}, each
   *  assistant with its models and modes. `asks` says whether the agent asks the local human before it acts in that mode; the page
   *  keeps no list of its own. An answer that doesn't say exactly who is asking, or contradicts the request, is refused. */
  function readSeatOptions(it) {
    var from = seatFrom(it);
    if (!from) return Promise.reject(new Error('the core did not say who is asking'));
    return api('GET', BASE + '/seat-requests/' + enc(it.seatRequestId) + '/options?personId=' + enc(from.personId) + '&instanceId=' + enc(from.instanceId)).then(function (r) {
      var p = r && r.peer, q = it.peer && typeof it.peer === 'object' ? it.peer : {};
      if (!hasRevision(r) || !p || !p.personId || !p.instanceId || typeof p.samePerson !== 'boolean') throw new Error('the core did not say who is asking');
      if (p.personId !== q.personId || p.instanceId !== q.instanceId || p.samePerson !== q.samePerson) throw new Error('the core named another PC than the request does');
      var list = listOf(r, 'assistants').filter(function (a) { return a && a.assistantId != null; }).map(function (a) {
        return { id: String(a.assistantId), name: clean(a.name || a.assistantId, 60), backend: clean(a.backend, 40),
          models: (Array.isArray(a.models) ? a.models : []).map(function (m) { return typeof m === 'string' ? m : String((m && (m.id || m.name)) || ''); }).filter(Boolean),
          modes: (Array.isArray(a.modes) ? a.modes : []).filter(function (m) { return m && m.id != null && m.id !== ''; }).map(function (m) { return { id: String(m.id), name: clean(m.name || m.id, 60), asks: m.asks === true }; }),
          defaultMode: a.defaultMode != null ? String(a.defaultMode) : '',
          // the model it keeps when none is picked; null: this PC can't name it; undefined: a core that doesn't say
          defaultModel: typeof a.defaultModel === 'string' && a.defaultModel ? a.defaultModel : a.defaultModel === null ? null : undefined,
          // null: a core that doesn't name them. One without a name is still counted: accepting covers it too.
          servers: Array.isArray(a.mcpServers) ? a.mcpServers.map(function (s) { return clean(s && (s.name || s.id), 60) || 'one without a name'; }) : null,
          skills: Array.isArray(a.skills) ? a.skills.map(function (s) { return clean(s, 60) || 'one without a name'; }) : null, instructions: a.hasInstructions === true };
      });
      // assistants that can't be picked here, with the core's reason
      var not = listOf({ items: r.unavailable }, 'items').filter(function (a) { return a && a.assistantId != null && !list.some(function (x) { return x.id === String(a.assistantId); }); }).map(function (a) {
        var old = a.reason === 'agent_too_old';
        return { name: clean(a.name || a.assistantId, 60), backend: clean(a.backend, 40), more: old ? tooOld(a) : '',
          reason: a.reason === 'mode_not_confirmed' ? 'its agent can\'t confirm its mode yet' : !old ? 'it can\'t be used here' : clean(a.found, 40) ? 'its Claude Code is too old' : 'its Claude Code\'s version isn\'t known' };
      });
      return { revision: r.revision, peer: p, list: list, not: not };
    });
  }
  /** The host's human picks how the member runs here: the assistant, its mode, optionally its model, and its folder. Accept names the
   *  request's revision and the exact person and PC. For another person's request, a mode that doesn't ask needs a second press, which
   *  counts once, and only for what is on the screen: any edit, a changed request or closing the dialog takes it back. */
  function openSeatAccept(it) {
    var d = openDialog(null, 'aiondx-fed-seat-dialog');
    var title = d.box.appendChild(el('h3')), intro = d.box.appendChild(el('p')), whoseL = d.box.appendChild(tid(el('p', 'aiondx-fed-hint'), 'aiondx-fed-seat-dialog-whose'));
    /** the heading names the request and the PC the answer below belongs to, again after every reading */
    function head(peer) {
      title.textContent = 'Run ' + named(it.memberName, 'this member') + ' here?';
      whoseL.hidden = !peer || peer.samePerson === true;
      whoseL.textContent = whoseL.hidden ? '' : NOT_YOURS + shortId(peer.instanceId) + ').';
      intro.textContent = 'It joins the team ' + named(it.teamName, 'unnamed') + ' from ' + seatPeer({ peer: peer || it.peer }) + ', and runs on this PC, on your account, as the assistant and in the folder you choose. It works only through that team\'s messages and board, and their lead is never on this PC.';
    }
    head(null);
    var body = el('div');
    d.box.appendChild(body);
    var revision = null, sending = false, typed = null, reading = 0;
    function stopped(text) {
      revision = null;
      body.textContent = '';
      body.appendChild(tid(el('p', 'aiondx-fed-error', text), 'aiondx-fed-seat-error'));
      body.appendChild(buttons([button('Close', null, function () { closeDialog(); })], true));
    }
    seatOpen = { d: d, check: function (rows) {
      if (sending || revision === null) return;
      var now = sameSeat(rows, it);
      if (!now) { stopped('This request is no longer open.'); return; }
      if (now.revision !== revision) { it = now; load('This request or your assistant changed, so look at it again.'); }
    } };
    /** the request's own row, read again: never another PC's, which would get the folder typed for this one */
    function again(why) {
      return api('GET', BASE + '/seat-requests').then(function (rows) {
        if (dialog !== d) return;
        var now = sameSeat(listOf(rows, 'items'), it);
        if (!now) { stopped('This request is no longer open.'); return; }
        it = now;
        load(why);
      }, function (e) { if (dialog === d) stopped(why + ' It could not be read again: ' + e.message); });
    }
    var behind = 0, moved = '';   // moved: the real folder in the field that nobody has accepted yet
    // the request and the choices as the owner last had them before their eyes: at first only the row they opened, without choices
    var read = { it: it, o: null };
    /** what this page says of a request, by name; row: as the request's own row says who asks */
    function facts(x, row) {
      var w = x.it.wanted || {}, p = (row ? x.it.peer : x.o.peer) || {};
      return { 'Member': clean(x.it.memberName, 60), 'Team': clean(x.it.teamName, 60), 'Person': clean(p.personLabel, 60), 'PC': clean(p.label, 60), 'Your own PC': p.samePerson === true ? 'yes' : 'no',
        'Agent they asked for': clean(w.backend, 40), 'Model they asked for': clean(w.model, 140) };
    }
    /** and of an assistant */
    function terms(a) {
      var d = a.modes.filter(function (m) { return m.id === a.defaultMode; })[0], called = function (m) { return m.name + (m.asks ? '' : ' (runs without asking)'); };
      return { 'Name': a.name, 'Agent': a.backend, 'Default model': movesAlong(a.defaultModel, a.backend) ? MOVES : a.defaultModel || (a.defaultModel === null ? 'one this PC can\u2019t name' : ''), 'Default mode': d ? called(d) : '',
        'Own instructions': a.instructions ? 'yes' : 'no', 'MCP servers': a.servers || [], 'Skills': a.skills || [], 'Modes': a.modes.map(called) };
    }
    /** [what, how it differs] for each fact both of them have */
    function differences(was, now) {
      var say = function (word, l) { return l.length ? word + ' ' + l.map(function (x) { return named(x, 'one without a name', 140); }).join(', ') : ''; };
      return Object.keys(now).filter(function (k) { return k in was && JSON.stringify(was[k]) !== JSON.stringify(now[k]); }).map(function (k) {
        if (!Array.isArray(now[k])) return [k, 'now ' + named(now[k], 'none', 140) + ', before ' + named(was[k], 'none', 140)];
        var gone = was[k].slice(), more = now[k].filter(function (x) { var i = gone.indexOf(x); if (i >= 0) gone.splice(i, 1); return i < 0; });
        return [k, [say('new', more), say('gone', gone)].filter(Boolean).join('; ') || 'in another order'];
      });
    }
    /** all that is different from what the owner read last. Every assistant counts, not only the picked one: one tick covers all of them. */
    function changes(was, now) {
      var out = differences(facts(was, !was.o), facts(now, !was.o));
      if (!was.o) return out;
      var names = function (a, b) { return a.o.list.filter(function (x) { return !b.o.list.some(function (y) { return y.id === x.id; }); }).map(function (x) { return named(x.name, 'one without a name'); }).join(', '); };
      var more = names(now, was), gone = names(was, now);
      if (more || gone) out.push(['Assistants', [more && 'new ' + more, gone && 'gone ' + gone].filter(Boolean).join('; ')]);
      now.o.list.forEach(function (a) {
        var b = was.o.list.filter(function (x) { return x.id === a.id; })[0];
        if (b) differences(terms(b), terms(a)).forEach(function (x) { out.push([x[0] + ' of ' + named(a.name, 'an assistant without a name'), x[1]]); });
      });
      return out;
    }
    function load(why) {
      var n = ++reading;
      revision = null;
      body.textContent = '';
      body.appendChild(el('p', null, 'Reading your assistants...'));
      readSeatOptions(it).then(function (o) {
        if (dialog !== d || n !== reading) return;
        // the options belong to a newer (or older) request than the row whose names are shown: read both until they are one
        if (o.revision !== it.revision) {
          if (++behind > 3) stopped('This request keeps changing, so it can\'t be accepted now. Close this and try again.');
          else again(why || 'This request or your assistant changed, so look at it again.');
          return;
        }
        behind = 0;
        paint(o, why);
      },
        function (e) { if (dialog === d && n === reading) stopped(e.status === 404 ? 'This request is no longer open, or this version of AionDX can\'t say what it may run as.' : 'Could not read who is asking and what this member can run as: ' + e.message); });
    }
    function paint(o, why) {
      var w = it.wanted || {}, list = o.list;
      var mine = o.peer.samePerson === true, who = personNamed(o.peer.personLabel, 'the other person');
      revision = o.revision;
      head(o.peer);
      body.textContent = '';
      // what was chosen before the choices were read again stays if it's still offered; a lost one is never replaced by a default
      var kept = typed, keptA = kept && list.filter(function (a) { return a.id === kept.assistantId; })[0];
      var keptMode = !!keptA && keptA.modes.some(function (m) { return m.id === kept.mode; });
      if (why && kept && kept.assistantId && !keptA) why += ' The assistant you picked isn\'t offered any more.';
      else if (why && keptA && kept.mode && !keptMode) why += ' The mode you picked isn\'t offered any more.';
      // read again: a press on Accept may have been meant for what was here before, so it does nothing until the owner says they have read this
      var tick = null, diffs = null;
      if (why) {
        body.appendChild(tid(el('div', 'aiondx-fed-warn', why), 'aiondx-fed-changed'));
        diffs = body.appendChild(tid(el('ul', 'aiondx-fed-diffs'), 'aiondx-fed-seat-diffs'));
        var tl = body.appendChild(el('label', 'aiondx-fed-read'));
        tick = tl.appendChild(tid(el('input'), 'aiondx-fed-seat-read'));
        tick.type = 'checkbox';
        tl.appendChild(document.createTextNode(' I\u2019ve read what this page says now'));
      }
      var form = el('div', 'aiondx-fed-form');
      var al = el('label', null, 'Assistant');
      var sel = el('select');
      sel.setAttribute('data-testid', 'aiondx-fed-seat-assistant');
      sel.appendChild(option('Pick one', ''));
      list.forEach(function (a) { sel.appendChild(option(withAgent(a.name, a.backend), a.id)); });
      o.not.forEach(function (a) { var x = option(withAgent(a.name, a.backend) + ': ' + a.reason, ''); x.disabled = true; sel.appendChild(x); });
      // what they asked for picks the first assistant on that backend; the human can change it
      var want = w.backend ? clean(w.backend, 40) : '';
      var match = want ? list.filter(function (a) { return a.backend === want; })[0] : null;
      sel.value = kept ? (keptA ? keptA.id : '') : match ? match.id : '';
      al.appendChild(sel); form.appendChild(al);
      if (!list.length) form.appendChild(tid(el('div', 'aiondx-fed-hint', o.not.length ? 'None of your assistants can be used for this yet. The list says why.'
        : 'No assistant that can be used for this is turned on here. Turn one on under Settings > Agents first.'), 'aiondx-fed-seat-none'));
      // several assistants run on the same Claude Code: said once
      o.not.map(function (a) { return a.more; }).filter(function (t, i, all) { return t && all.indexOf(t) === i; }).forEach(function (t) { form.appendChild(tid(el('div', 'aiondx-fed-hint', t), 'aiondx-fed-seat-old')); });
      if (want) form.appendChild(el('div', 'aiondx-fed-hint', 'They asked for ' + named(want) + (w.model ? ', model ' + named(w.model, 'without a name', 140) : '') + '.'));
      var ml = el('label', null, 'Mode');
      var mode = el('select');
      mode.setAttribute('data-testid', 'aiondx-fed-seat-mode');
      ml.appendChild(mode); form.appendChild(ml);
      var servers = form.appendChild(tid(el('div', 'aiondx-fed-hint'), 'aiondx-fed-seat-servers'));
      var brings = form.appendChild(tid(el('div', 'aiondx-fed-hint'), 'aiondx-fed-seat-brings'));
      function field(label, key, val, ph, max) {
        var l = el('label', null, label);
        var i = el('input'); i.type = 'text'; i.maxLength = max; i.value = String(val || ''); i.placeholder = ph;
        i.setAttribute('data-testid', 'aiondx-fed-seat-' + key);
        l.appendChild(i); form.appendChild(l);
        return i;
      }
      var mo = field('Model (optional)', 'model', typed ? typed.model : clean(w.model, 120), "the assistant's own when empty", 120);
      var models = el('datalist');
      models.id = 'aiondx-fed-seat-models';
      mo.setAttribute('list', models.id);
      form.appendChild(models);
      var runsOn = form.appendChild(tid(el('div', 'aiondx-fed-hint'), 'aiondx-fed-seat-model-is'));
      var fo = field('Folder', 'folder', typed ? typed.folder : '', 'a folder on this PC for its work', 1024);
      body.appendChild(form);
      body.appendChild(el('div', 'aiondx-fed-warn', 'It can read and change files in that folder with the tools that assistant has. Pick a folder made for this, not your home folder. AionDX doesn\u2019t show this agent\u2019s chat to the other agents on this PC.'));
      var risk = tid(el('div', 'aiondx-fed-keywarn'), 'aiondx-fed-seat-mode-warn');
      body.appendChild(risk);
      var sure = tid(el('div', 'aiondx-fed-keywarn'), 'aiondx-fed-seat-sure');
      sure.hidden = true;
      body.appendChild(sure);
      var err = tid(el('p', 'aiondx-fed-error'), 'aiondx-fed-seat-error');
      err.hidden = true;
      body.appendChild(err);
      function fail(text) { err.textContent = text; err.hidden = false; }
      function chosen() { return list.filter(function (a) { return a.id === sel.value; })[0] || null; }
      function chosenMode() { var a = chosen(); return a ? a.modes.filter(function (m) { return m.id === mode.value; })[0] || null : null; }
      // what else accepting covers; nothing about what an older core doesn't name
      function bringsOf(a) {
        var out = [];
        if (a.skills) out.push(a.skills.length ? 'It has ' + (a.skills.length === 1 ? 'this skill: ' : 'these ' + a.skills.length + ' skills: ') + a.skills.join(', ') : 'It has no skills.');
        if (a.instructions) out.push('It has instructions of its own. They aren\u2019t shown here.');
        return out;
      }
      function paintBrings(box, a) { box.textContent = ''; (a ? bringsOf(a) : []).forEach(function (t) { box.appendChild(el('div', null, t)); }); box.hidden = !box.firstChild; return box; }
      /** which model it gets: the one in the field, or the default, by name. False when an older core doesn't say what that is. */
      function modelInto(box, a, before, whole) {
        var own1 = mo.value.trim();
        if (!own1 && a.defaultModel === undefined) return false;
        if (movesAlong(own1 || a.defaultModel, a.backend)) {
          box.appendChild(document.createTextNode(before + MOVES + (whole ? '. It can change when Claude changes it; pick a model to keep it fixed.' : ' (it can change when Claude changes it)')));
          return true;
        }
        box.appendChild(document.createTextNode(before));
        if (own1 || a.defaultModel) { box.appendChild(document.createTextNode('"')); reveal(box, (own1 || a.defaultModel).replace(QUOTES, '\u2019')); box.appendChild(document.createTextNode('"')); } else box.appendChild(document.createTextNode(ownDefault(a.backend)));
        if (!own1 && a.defaultModel) box.appendChild(document.createTextNode(' (your default)'));
        return true;
      }
      function paintModel() { var a = chosen(); runsOn.textContent = ''; runsOn.hidden = !a || !modelInto(runsOn, a, 'Model: ', true); }
      function serversOf(a) { return a.servers.length ? 'It gets ' + (a.servers.length === 1 ? 'this MCP server: ' : 'these ' + a.servers.length + ' MCP servers: ') + a.servers.join(', ') : 'It gets no MCP servers.'; }
      /** another person's member in a mode that doesn't ask */
      function unasked() { var m = chosenMode(); return !mine && !!m && !m.asks; }
      function takeBack() { sure.hidden = true; sure.textContent = ''; }
      function paintMode() {
        var a = chosen();
        risk.hidden = !unasked();
        if (!risk.hidden) risk.textContent = (a.modes.some(function (m) { return m.asks; }) ? 'In this mode the agent acts without asking. ' : 'This agent always runs without asking. ')
          + 'With this member, ' + who + ' can make it act on this PC without your approval.';
      }
      function paintAssistant() {
        var a = chosen();
        mode.textContent = '';
        models.textContent = '';
        if (a) {
          // a default the core didn't name among the modes is never guessed: the human picks one
          if (!a.modes.some(function (m) { return m.id === a.defaultMode; })) mode.appendChild(option('Pick one', ''));
          a.modes.forEach(function (m) { mode.appendChild(option(m.name + (!mine && !m.asks ? ' (runs without asking)' : ''), m.id)); });
          a.models.forEach(function (m) { models.appendChild(option(clean(m, 120), m)); });
          if (a.modes.some(function (m) { return m.id === a.defaultMode; })) mode.value = a.defaultMode; else mode.value = '';
        }
        ml.hidden = !a;
        servers.hidden = !a || !a.servers;
        servers.textContent = servers.hidden ? '' : serversOf(a);
        paintBrings(brings, a);
        paintModel();
        paintMode();
      }
      sel.addEventListener('change', paintAssistant);
      mode.addEventListener('change', paintMode);
      mo.addEventListener('input', paintModel);
      mo.addEventListener('change', paintModel);
      // any edit takes a confirmation back, and an error about what was filled in goes
      ['input', 'change'].forEach(function (k) { form.addEventListener(k, function () { err.hidden = true; takeBack(); typed = filled(); }); });
      function filled() { return { assistantId: sel.value, mode: mode.value, model: mo.value, folder: fo.value }; }
      function build() {
        var m = chosenMode(), out = { revision: revision, peer: { personId: o.peer.personId, instanceId: o.peer.instanceId }, assistantId: sel.value, mode: m ? m.id : '', folder: fo.value.trim() };
        if (mo.value.trim()) out.model = mo.value.trim();
        return out;
      }
      var yes = tid(button('Accept', 'primary', function (ev) {
        if (ev && ev.detail > 1) return;
        if (unread()) return;
        var out = build();
        takeBack();
        if (!out.assistantId || !out.folder) { fail('Pick an assistant and a folder.'); return; }
        if (!out.mode) { fail(chosen().modes.length ? 'Pick a mode.' : 'This assistant offers no mode to run in, so it can\'t be used here.'); return; }
        err.hidden = true;
        if (unasked()) askSure(out); else send(out);
      }), 'aiondx-fed-seat-confirm');
      var pause = false;
      function unread() { return !!tick && !tick.checked; }
      function ready() {
        yes.disabled = sending || pause || unread();
        if (tick) tick.disabled = sending;
        yes.title = unread() ? 'Something changed. Read it and tick the box above first.' : '';
      }
      var before = read;   // taking the tick back takes the reading back too
      if (tick) tick.addEventListener('change', function () { read = tick.checked ? { it: it, o: o } : before; if (!tick.checked) takeBack(); ready(); });
      function sayMoved() {
        err.textContent = 'This folder is really ';
        reveal(err, moved);
        err.appendChild(document.createTextNode('. Accept again if the agent may work there.'));
        err.hidden = false;
      }
      function askSure(out) {
        var a = chosen(), m = chosenMode(), sig = JSON.stringify(out);
        sure.textContent = '';
        sure.appendChild(el('div', null, 'Accept an agent that runs without asking? ' + who + ' can make it act on this PC without your approval.'));
        // the folder and the model exactly as they are sent: spaces kept, and characters that don't show marked
        var what = tid(el('div', 'aiondx-fed-exact', a.name + ', mode ' + (m ? m.name : out.mode)), 'aiondx-fed-seat-sure-what');
        modelInto(what, a, ', model: ');
        what.appendChild(document.createTextNode(', in '));
        reveal(what, out.folder);
        sure.appendChild(what);
        if (a.servers) sure.appendChild(tid(el('div', null, serversOf(a)), 'aiondx-fed-seat-sure-servers'));
        if (bringsOf(a).length) sure.appendChild(paintBrings(tid(el('div'), 'aiondx-fed-seat-sure-brings'), a));
        sure.appendChild(buttons([
          tid(button('Accept anyway', 'danger', function (ev) {
            if (ev && ev.detail > 1) return;
            var now = build();
            takeBack();
            if (unread()) return;
            if (JSON.stringify(now) !== sig) { askSure(now); return; }
            out.confirmUnguarded = true;
            send(out);
          }), 'aiondx-fed-seat-sure-yes'),
          tid(button('Go back', null, takeBack), 'aiondx-fed-seat-sure-no')
        ], true));
        sure.hidden = false;
        sure.scrollIntoView({ block: 'nearest' });
      }
      function send(out) {
        if (sending || unread()) return;
        sending = true;
        typed = filled();
        var unlock = lock(form);
        ready();
        api('POST', BASE + '/seat-requests/' + enc(it.seatRequestId) + '/accept', out, { dialog: d, only: true }).then(function () {
          sending = false;
          closeOwn(d); note('Accepted. ' + named(it.memberName, 'The member') + ' starts here when their team next needs it.'); refreshSeats();
        }, function (e) {
          sending = false;
          if (e.closed) { note('Not accepted' + UNSENT); return; }
          if (dialog !== d) { showError(e.unanswered ? 'No answer came, so it may have been accepted. Look under Members working here.' : 'Could not accept: ' + e.message); return; }
          if (isStale(e) || e.code === 'bad_mode') {
            again('This request or your assistant changed, so it was not accepted. Look at it again.');
            return;
          }
          if (e.code === 'MODE_NOT_CONFIRMED') {
            again('Not accepted: this agent can\'t confirm that it runs in the mode you picked, so it would never get its team\'s mail. Pick another mode or assistant.');
            return;
          }
          if (e.code === 'AGENT_TOO_OLD') { again('Not accepted. ' + tooOld(e.details)); return; }
          unlock();
          ready();
          // through a link or "..": the real path goes into the field, and only another press accepts it
          var real = e.code === 'FOLDER_IS_ELSEWHERE' && e.details && e.details.folder;
          if (typeof real === 'string' && real.trim() && real.length <= fo.maxLength && real !== out.folder) {
            fo.value = real;
            typed = filled();
            moved = real;
            sayMoved();
            // the second click of a double-click must not accept a folder that nobody has read
            pause = true;
            ready();
            d.timers.push(setTimeout(function () { pause = false; ready(); }, 1000));
            return;
          }
          if (e.code === 'CONFIRM_REQUIRED') { delete out.confirmUnguarded; askSure(out); return; }
          fail('Could not accept: ' + e.message);
        });
      }
      body.appendChild(buttons([button('Cancel', null, function () { closeDialog(); }), yes], true));
      paintAssistant();
      if (kept) {
        if (keptMode) mode.value = kept.mode;
        else if (keptA) { if (!mode.options.length || mode.options[0].value) mode.insertBefore(option('Pick one', ''), mode.firstChild); mode.value = ''; }
        paintMode();
      }
      typed = filled();   // what is preselected counts as chosen from now on: a new default never slips in for it
      // against what the owner read last, so that a change on top of an unread one doesn't hide the first
      if (diffs) {
        changes(read, { it: it, o: o }).forEach(function (x) {
          var li = diffs.appendChild(el('li'));
          li.appendChild(el('strong', null, x[0] + ': '));
          li.appendChild(document.createTextNode(x[1]));
        });
        if (!read.o) diffs.appendChild(el('li', null, 'Your assistants are listed here for the first time, so this page can\u2019t say whether something about them changed.'));
        else diffs.appendChild(el('li', null, diffs.firstChild ? 'The text of an assistant\u2019s instructions, or how the agent is started, can have changed too. This page can\u2019t show that.'
          : 'This page doesn\u2019t show what changed. It can be the text of an assistant\u2019s instructions or how the agent is started.'));
      } else read = { it: it, o: o };
      if (moved && fo.value === moved) sayMoved();
      ready();
    }
    load();
  }

  // ---------------------------------------------------------------- dialogs

  var dialog = null;   // { overlay, box, onClose, timers[] }
  function openDialog(onClose, testid) {
    closeDialog();   // what it replaces is closed as if by hand: an unfinished pairing is cancelled
    var overlay = tid(el('div', 'aiondx-fed-overlay'), 'aiondx-fed-dialog');
    var box = el('div', 'aiondx-fed-dialog');
    if (testid) box.setAttribute('data-testid', testid);
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    overlay.appendChild(box);
    overlay.addEventListener('click', function (ev) { if (ev.target === overlay && !(dialog && dialog.guard && dialog.guard())) closeDialog(); });
    document.body.appendChild(overlay);
    dialog = { overlay: overlay, box: box, onClose: onClose || null, timers: [] };
    return dialog;
  }
  /** quiet: replaced by another dialog or finished, so onClose (a cancel) does not run. */
  function closeDialog(quiet) {
    if (!dialog) return;
    var d = dialog;
    dialog = null;
    d.timers.forEach(function (t) { clearInterval(t); clearTimeout(t); });
    if (d.wipe) d.wipe();   // whatever closes it, secrets leave the page
    if (d.overlay.parentNode) d.overlay.parentNode.removeChild(d.overlay);
    if (!quiet && d.onClose) d.onClose();
  }
  // leaving the page closes whatever is open: no confirmation, code or recovery word stays over another page
  window.addEventListener('hashchange', function () { if (!onPage()) closeDialog(); });
  /** For a dialog that shows or takes a secret: `clear(why)` takes it off the page when the window is hidden, after `ms`, and
   *  when the dialog closes for any reason. The page can't promise that memory is wiped, only that nothing shows or keeps it. */
  function secret(d, ms, clear, field) {
    var t = null;
    /** counted from the last thing typed into `field`, where there is one */
    function arm() { clearTimeout(t); if (ms != null) t = setTimeout(function () { clear('timeout'); }, ms); }
    function hidden() { if (document.hidden) clear('hidden'); }
    function gone() { clear('closed'); }
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', gone);
    if (field) field.addEventListener('input', arm);
    arm();
    d.wipe = function () {
      clearTimeout(t);
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', gone);
      clear('closed');
    };
    hidden();   // the window may have been hidden before this was on the page
  }
  /** after an answer: close that dialog, but never one opened since (it may hold the recovery words or a pairing code) */
  function closeOwn(d) { if (dialog === d) closeDialog(true); }
  /** a failure said in its own dialog, or on the card when that dialog is gone */
  function failIn(d, text) {
    if (d && dialog === d) d.box.appendChild(el('p', 'aiondx-fed-error', text));
    else showError(text);
  }
  // a dialog with a guard (the recovery words while they show) closes only by its own button
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && dialog && !(dialog.guard && dialog.guard())) closeDialog(); });
  function buttons(list, end) {
    var b = el('div', 'aiondx-fed-buttons' + (end ? ' aiondx-fed-end' : ''));
    list.forEach(function (x) { b.appendChild(x); });
    return b;
  }

  function countdown(d, node, expiresAt, onExpire) {
    var end = when(expiresAt);
    function tick() {
      if (end == null) { node.textContent = ''; return; }
      var s = Math.max(0, Math.round((end - Date.now()) / 1000));
      node.textContent = 'Expires in ' + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
      if (s === 0 && onExpire) { onExpire(); onExpire = null; }
    }
    tick();
    var t = setInterval(tick, 1000);
    d.timers.push(t);
    return t;
  }

  // ---------------------------------------------------------------- pairing (CONTRACT §2.2): a code shown here, or one typed here

  /** cancels a pairing whose dialog is gone; a refusal is said on the card */
  function cancelPair(pairId) {
    api('POST', BASE + '/pair/' + enc(pairId) + '/cancel', {}).catch(function (e) {
      if (e.status === 404) return;   // already gone
      if (e.status === 409) {   // too late: it is paired, or still being finished
        showError('That pairing was past cancelling: the PCs may be paired. Check Paired PCs, and unpair it there if you did not mean to pair it.');
        refreshPeers(); refreshStatus();
        return;
      }
      showError('Could not cancel that pairing: ' + e.message + '. Check Paired PCs, and unpair the PC there if you did not mean to pair it.');
      refreshPeers();
    });
  }
  /** the core's pair view: label is the person's name, instanceLabel the PC's */
  function pairNames(peer) {
    var pc = clean(peer.instanceLabel);
    return { pc: pc || clean(peer.label), person: clean(peer.personLabel) || (pc ? clean(peer.label) : '') };
  }

  /** The PC that showed the code can still lose a "paired": the other one may cancel, or never hear that it was stored, and the
   *  core takes it back. Watched past the dialog's life, until the pairing's own end. */
  function watchPaired(pairId, expiresAt) {
    var until = (when(expiresAt) || Date.now() + 5 * 60000) + 5000;
    var t = setInterval(function () {
      if (Date.now() > until) { clearInterval(t); return; }
      api('GET', BASE + '/pair/' + enc(pairId)).then(function (st) {
        if (!st || st.state !== 'cancelled') return;
        clearInterval(t);
        if (/has been (unpaired|revoked)/.test(st.error || '')) return;   // done here, by this PC's own user
        showError('The other PC cancelled after all: the PCs are not paired.');
        refreshPeers(); refreshStatus();
      }, function (e) { if (e.status === 404) clearInterval(t); });
    }, 2 * PAIR_MS);
  }

  /** One pairing, from either side, after it has an id: polls GET pair/{id}, shows the six words, needs this human's Confirm,
   *  then waits for the other human's. Closing it before it is confirmed cancels it. */
  function runPair(d, body, pairId, opts) {
    var settled = false, phase = 'waiting', confirmedHere = false, cancelling = false, mismatched = false, submitting = false;
    var shown = '', expires = null, clock = null, paintYes = function () {};
    /** what the human compares: the pairing's words and who it is with. It can't change under a confirmation. */
    function evidence(st) {
      var p = st.peer || {};
      return JSON.stringify([st.sasWords, p.personId, p.label, p.instanceLabel, !!p.samePerson, !!st.replacesPersonKey]);
    }
    d.box.setAttribute('data-pair-id', String(pairId));
    d.onClose = function () { cancel(); };
    function cancel() {
      if (settled) return;
      settled = true;
      cancelPair(pairId);
    }
    function show(nodes) { body.textContent = ''; nodes.forEach(function (n) { body.appendChild(n); }); }
    /** what this pairing (or a refused confirm) may change itself ends with it, once the status has been read */
    function over() { var op = d.op; refreshStatus().then(function () { if (d.op === op) d.op = null; }); }
    function ended(state, text) {
      settled = true;
      over();
      d.box.setAttribute('data-state', state);
      d.onClose = null;
      var again = tid(button('Try again', 'primary', function () { closeDialog(true); opts.again(); }), 'aiondx-fed-pair-again');
      show([el('p', null, text), buttons([button('Close', null, function () { closeDialog(true); }), again])]);
    }
    function done(st) {
      settled = true;
      d.onClose = null;
      over(); refreshPeers();
      if (mismatched) {   // it was paired before the cancel got there
        d.box.setAttribute('data-state', 'paired-anyway');
        var warn = tid(el('div', 'aiondx-fed-keywarn', 'The PCs were paired before the cancel arrived. You said the words differ, so unpair it now, under Paired PCs.'), 'aiondx-fed-paired-anyway');
        if (dialog === d) show([warn, buttons([button('Close', null, function () { closeDialog(true); })])]);
        else showError(warn.textContent);
        return;
      }
      closeOwn(d);
      if (opts.offer) watchPaired(pairId, st.expiresAt);
      var peer = st.peer || {}, names = pairNames(peer);
      note(peer.samePerson || opts.own
        ? 'Paired with your PC "' + (names.pc || 'unnamed') + '". The two can message each other and see each other\'s teams; handing over tasks asks you first. Your other PCs are not told about it: pair it with each of them too.'
        : 'Paired with ' + personName(names.person || names.pc, 'the other PC') + '. They have no permissions yet: give them some under Permissions. This pairs these two PCs only: any other PC is paired by itself.');
    }
    function showSas(st, changed) {
      phase = 'sas';
      shown = evidence(st);
      if (clock) clearInterval(clock);
      d.box.setAttribute('data-state', 'sas');
      var peer = st.peer || {}, names = pairNames(peer);
      // on a PC joining as one of your own, the core can't say so until it has joined: the tick says it
      var who = peer.samePerson || opts.own
        ? 'Your PC ' + named(names.pc, '"unnamed"') + ' wants to pair.'
        : personNamed(names.person) + (names.pc ? ' (' + named(names.pc) + ')' : '') + ' wants to pair.';
      // this PC showed the code, and the other one asks to be one of this user's own: that is asked here by itself
      var asksOwn = !!(opts.offer && peer.samePerson);
      var whoP = tid(el('p', null, who), 'aiondx-fed-sas-peer');
      var words = tid(el('div', 'aiondx-fed-sas'), 'aiondx-fed-sas');
      var six = Array.isArray(st.sasWords) ? st.sasWords : [];
      var complete = six.length === 6 && six.every(function (w) { return typeof w === 'string' && /^[a-z][a-z-]{1,23}$/i.test(w); }) && !!st.peer && !!(names.person || names.pc);
      if (complete) six.forEach(function (w, n) {
        var s = el('span');
        s.appendChild(el('small', null, String(n + 1)));
        s.appendChild(document.createTextNode(clean(w, 24)));
        words.appendChild(s);
      });
      words.setAttribute('data-words', complete ? six.join(' ') : '');
      var hint = tid(el('p', null, (asksOwn ? 'Check that your other PC shows the same six words, in the same order.'
        : 'Check that the other PC shows the same six words, in the same order: ask the person there by voice or chat.') + ' If they differ, someone else may be trying to pair.'), 'aiondx-fed-sas-hint');
      var err = tid(el('p', 'aiondx-fed-error'), 'aiondx-fed-sas-error');
      err.hidden = true;
      var cd = el('div', 'aiondx-fed-countdown');
      clock = countdown(d, cd, st.expiresAt, function () { paintYes(); });
      if (!complete) { err.textContent = 'The core did not send six words and the name of the other PC, so this can\'t be confirmed. Cancel, and pair again.'; err.hidden = false; }
      var changedP = tid(el('div', 'aiondx-fed-warn', 'This pairing changed. Compare the words again, from the start.'), 'aiondx-fed-changed');
      changedP.hidden = !changed;
      var ackBox = el('div'), ack = null, ticks = [];   // every tick made here has to be set; a pairing that changed is drawn anew, with none set
      function askTick(text, warnId, label, ackId) {
        ackBox.appendChild(tid(el('div', 'aiondx-fed-keywarn', text), warnId));
        var lab = el('label', 'aiondx-fed-inline'), t = el('input');
        t.type = 'checkbox';
        t.setAttribute('data-testid', ackId);
        t.addEventListener('change', function () { paintYes(); });
        lab.appendChild(t); lab.appendChild(document.createTextNode(label));
        ackBox.appendChild(lab);
        ticks.push(t);
        return t;
      }
      function askAck() {
        if (ack) return;
        // the core's flag: the OTHER person's key is not the one stored from last time (never this PC's own: that it refuses)
        var them = personName(names.person || names.pc, 'The other person');
        ack = askTick(them + '\'s person key is not the one from when you last paired. Go on only if they told you they replaced it, and check the six words with them by voice: otherwise someone may be posing as them.', 'aiondx-fed-replaces-warning',
          'Accept their new key', 'aiondx-fed-replaces-ack');
        paintYes();
      }
      var no = tid(button("They don't match", 'danger', function () {
        cancelling = mismatched = true;
        no.disabled = true; paintYes();
        err.hidden = true;
        api('POST', BASE + '/pair/' + enc(pairId) + '/cancel', {}).then(function (view) {
          cancelling = false;
          var said = view && view.error ? clean(view.error, 200).replace(/\.$/, '') : '';   // it had already ended, for a reason
          ended('cancelled', said ? 'Pairing stopped: ' + said + '. Nothing was paired on this PC.' : 'Pairing was cancelled. Nothing was paired.');
        }, function (e) {
          cancelling = false;
          if (e.status === 404) { ended('cancelled', 'Pairing was cancelled. Nothing was paired.'); return; }
          if (e.status === 409) {   // too late to cancel here: it may or may not end up paired, so the poll says which
            no.disabled = false; paintYes();
            err.textContent = 'Too late to cancel from here: the pairing is still being finished. Wait, and if it goes through, unpair it.';
            err.hidden = false;
            return;
          }
          // nothing is called cancelled that may not be: the poll says what became of it
          no.disabled = false; paintYes();
          err.textContent = 'Could not cancel: ' + e.message + '. The words differ, so do not go on: try again, and check Paired PCs.';
          err.hidden = false;
        });
      }), 'aiondx-fed-sas-mismatch');
      var yes = tid(button('The words match', 'primary', function () {
        paintYes();   // as things stand at this press: a timer may be late, so the time is read here
        if (yes.disabled) return;
        submitting = true;
        no.disabled = true; paintYes();
        mismatched = false;
        api('POST', BASE + '/pair/' + enc(pairId) + '/confirm', ack && ack.checked ? { acknowledgeReplacesPersonKey: true } : {},
          opts.own && peer.personId ? { dialog: d, expects: String(peer.personId) } : null).then(function (st2) {
          confirmedHere = true; submitting = false;
          if (st2 && st2.state === 'confirmed') { done(st2); return; }
          d.box.setAttribute('data-state', 'sas-confirmed');
          wait.hidden = false;
          no.disabled = false;   // still possible to back out while the other side has not confirmed
          yes.hidden = true;
        }, function (e) {
          submitting = false; no.disabled = false; paintYes();
          over();
          if (e.code === 'ACK_REQUIRED') { askAck(); err.textContent = 'Tick the box first: their person key has changed since you last paired.'; }
          else err.textContent = 'Could not confirm: ' + e.message;
          err.hidden = false;
        });
      }), 'aiondx-fed-sas-match');
      var wait = tid(el('p', 'aiondx-fed-hint', 'Confirmed here. Waiting for the other PC to confirm too...'), 'aiondx-fed-sas-waiting');
      wait.hidden = true;
      /** the one place that lets it be confirmed: six words, a peer, an offer that hasn't run out, and nothing on its way */
      paintYes = function () {
        var end = when(expires);
        yes.disabled = submitting || cancelling || confirmedHere || !complete || end == null || end <= Date.now() || ticks.some(function (t) { return !t.checked; });
        ticks.forEach(function (t) { t.disabled = submitting || cancelling || confirmedHere; });
      };
      if (asksOwn) askTick('The other PC asks to become one of YOUR OWN PCs. It will act as you, see all your teams and may start their agents. If it belongs to somebody else, press "They don\'t match".', 'aiondx-fed-own-pc-warning',
        'Yes, the other PC is my own', 'aiondx-fed-own-pc-ack');
      if (st.replacesPersonKey) askAck();
      paintYes();
      show([changedP, whoP, words, hint, ackBox, wait, err, cd, buttons([no, yes])]);
    }
    var busy = false;
    function poll() {
      if (busy || cancelling || settled || dialog !== d) return;
      busy = true;
      api('GET', BASE + '/pair/' + enc(pairId)).then(function (st) {
        busy = false;
        if (cancelling || settled || dialog !== d || !st) return;
        expires = st.expiresAt;
        paintYes();
        if (st.state === 'sas' && phase !== 'sas') showSas(st);
        else if (st.state === 'sas' && evidence(st) !== shown) {
          if (!submitting && !confirmedHere) { showSas(st, true); return; }
          // confirmed for other words or another peer than there are now: never let that stand
          cancel();
          ended('cancelled', 'The pairing changed after it was confirmed here, so it was cancelled. Check Paired PCs, and pair again.');
        }
        else if (st.state === 'confirmed') done(st);
        else if (st.state === 'cancelled' || st.state === 'expired' || st.state === 'failed') {
          var why = st.error ? clean(st.error, 200).replace(/\.$/, '') : '';
          // an expired pairing may be stored on the other PC (the core's reason then says so)
          ended(st.state, why ? 'Pairing stopped: ' + why + (st.state === 'expired' || /unpair it there/.test(why) ? '. Nothing was paired on this PC.' : '. Nothing was paired.')
            : st.state === 'expired' ? (phase === 'sas' ? 'The words were not confirmed in time. Nothing was paired.' : 'The pairing code expired.')
            : st.state === 'failed' ? 'Pairing failed. Nothing was paired.'
            : confirmedHere ? 'The other PC cancelled. Nothing was paired.' : 'Pairing was cancelled. Nothing was paired.');
        }
      }, function (e) {
        busy = false;
        if (e.status === 404 && !settled) ended('expired', 'This pairing is no longer open.');
      });
    }
    d.timers.push(setInterval(poll, PAIR_MS));
    poll();
    return { ended: ended, phase: function () { return phase; } };
  }

  /** "Pair with a PC": this PC shows its pairing address (and its QR) for the other one to enter. */
  function openOffer() {
    var d = openDialog(null, 'aiondx-fed-pairing');
    d.box.classList.add('aiondx-fed-center');
    d.box.appendChild(el('h3', null, 'Pair with a PC'));
    var body = el('div');
    d.box.appendChild(body);
    body.appendChild(el('p', null, 'Creating a pairing code...'));
    var offerId = null;
    d.onClose = function () { if (offerId) cancelPair(offerId); };
    api('POST', BASE + '/pair/offer', {}, { dialog: d, first: true }).then(function (o) {
      offerId = o && o.offerId;
      if (dialog !== d) { if (offerId) cancelPair(offerId); return; }   // closed before it arrived
      d.box.setAttribute('data-state', 'waiting');
      d.box.setAttribute('data-offer-id', String(offerId));
      body.textContent = '';
      var codeText = String(o.code || ''), qrText = String(o.qrPayload || '');
      o = { expiresAt: o.expiresAt };
      var top = body.appendChild(el('div'));
      /** the code leaves the page; the pairing itself goes on, for whoever already has it */
      function hideCode(why) {
        if (!codeText) return;
        codeText = qrText = '';
        top.textContent = '';
        top.appendChild(tid(el('p', null, (why === 'timeout' ? 'The code has expired.' : 'The code is hidden' + (why === 'hidden' ? ', because this window was' : '') + '. If you already gave it to the other PC, just wait here: it still works until it expires.')), 'aiondx-fed-code-hidden'));
        top.appendChild(buttons([tid(button('Make a new code', null, function () { openOffer(); }), 'aiondx-fed-code-new')]));
      }
      top.appendChild(el('p', null, 'On the other PC, open Settings > Federation, choose "Enter a code" and paste this whole line:'));
      top.appendChild(tid(el('div', 'aiondx-fed-code aiondx-fed-code-long', codeText), 'aiondx-fed-offer-code'));
      var copy = tid(button('Copy', null, function () {
        var done = function (ok) { copy.querySelector('span').textContent = ok ? 'Copied' : 'Select it and copy'; };
        try { navigator.clipboard.writeText(codeText).then(function () { done(true); }, function () { done(false); }); } catch (e) { done(false); }
      }), 'aiondx-fed-copy-code');
      top.appendChild(buttons([copy, tid(button('Hide', null, function () { hideCode('pressed'); }), 'aiondx-fed-code-hide')]));
      var inst = (status && status.instance) || {};
      body.appendChild(tid(el('p', 'aiondx-fed-hint', inst.isPersonKeyHolder || !inst.personId
        ? 'Adding another PC of your own? Tick "This is my own PC" there. Another person leaves it empty.'
        : 'A PC that is not one of yours yet is added from the PC that holds your person key. One that already is pairs with this one as it is: leave "This is my own PC" unticked there. Another person leaves it empty too.'), 'aiondx-fed-offer-own'));
      body.appendChild(tid(el('p', 'aiondx-fed-hint', 'This pairs these two PCs only. Pair every two PCs that should work together, also your own.'), 'aiondx-fed-offer-two'));
      var qr = qrText ? qrCanvas(qrText) : null;
      if (qr) { top.appendChild(el('p', 'aiondx-fed-hint', 'Or scan it, where the other PC has a camera:')); top.appendChild(qr); }
      secret(d, Math.max(0, (when(o.expiresAt) || Date.now() + 5 * 60000) - Date.now()), hideCode);
      var cd = el('div', 'aiondx-fed-countdown');
      body.appendChild(cd);
      body.appendChild(el('p', 'aiondx-fed-hint', 'The code works once, for five minutes, and only on your network or tunnel.'));
      var cancelB = tid(button('Cancel', null, function () { closeDialog(); }), 'aiondx-fed-pair-cancel');
      body.appendChild(buttons([cancelB]));
      runPair(d, body, offerId, { again: openOffer, offer: true });
      countdown(d, cd, o.expiresAt);   // at 0 the poll goes on: a join that just made it must not be left hanging
    }, function (e) {
      d.onClose = null;
      body.textContent = '';
      body.appendChild(el('p', 'aiondx-fed-error', 'Could not start pairing: ' + e.message));
      body.appendChild(buttons([button('Close', null, function () { closeDialog(true); })]));
    });
  }

  /** "Enter a code": the address another PC shows. */
  function openAccept() {
    var d = openDialog(null, 'aiondx-fed-accept');
    d.box.classList.add('aiondx-fed-center');
    d.box.appendChild(el('h3', null, 'Enter a pairing code'));
    var body = el('div');
    d.box.appendChild(body);
    body.appendChild(el('p', null, 'On the other PC, choose "Pair with a PC". Paste the whole line it shows: it starts with aiondx-fed://pair?'));
    var input = tid(el('input'), 'aiondx-fed-code-input');
    input.type = 'text';
    input.maxLength = 4096;   // the core's limit
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.placeholder = 'aiondx-fed://pair?...';
    input.style.cssText = 'width:100%;font-family:ui-monospace,Consolas,monospace;font-size:13px';
    body.appendChild(input);
    // samePerson: this PC joins the other one's person. Not possible once its own identity has been shared; the core has the last
    // word on the rest (an identity that exists but was never shared).
    var ownRow = el('label', 'aiondx-fed-inline');
    ownRow.style.marginTop = '10px';
    var mine = el('input'); mine.type = 'checkbox';
    mine.setAttribute('data-testid', 'aiondx-fed-code-own');
    ownRow.appendChild(mine); ownRow.appendChild(document.createTextNode('This is my own PC'));
    body.appendChild(ownRow);
    var ownHint = tid(el('div', 'aiondx-fed-hint'), 'aiondx-fed-code-own-hint');
    body.appendChild(ownHint);
    // a PC that has a key no other PC knows may still join: the core then sets that key aside
    var ownWarn = el('div');
    ownWarn.hidden = true;
    ownWarn.appendChild(tid(el('div', 'aiondx-fed-keywarn', 'This PC already has a person key of its own, though no PC is paired to it. Joining sets that key aside: this PC takes the other PC\'s identity, and any recovery words written down for this one stop applying.'), 'aiondx-fed-own-warning'));
    var ownLab = el('label', 'aiondx-fed-inline');
    var ownAck = el('input'); ownAck.type = 'checkbox';
    ownAck.setAttribute('data-testid', 'aiondx-fed-own-ack');
    ownLab.appendChild(ownAck); ownLab.appendChild(document.createTextNode('Set this PC\'s own key aside'));
    ownWarn.appendChild(ownLab);
    body.appendChild(ownWarn);
    function needsOwnAck() { return mine.checked && !!(status && status.instance && status.instance.personId); }
    mine.addEventListener('change', function () { ownWarn.hidden = !needsOwnAck(); ownAck.checked = false; });
    function paintOwn() {
      var inst = (status && status.instance) || {};
      var shared = !!inst.personId && (!inst.isPersonKeyHolder || peers.length > 0);
      mine.disabled = shared;
      if (shared) mine.checked = false;
      ownHint.textContent = shared && inst.isPersonKeyHolder && peers.every(isOver) ? 'Nothing to tick to pair again with your own PC. To add this PC to another PC\'s identity instead, first take every PC out of the list: revoke one that is listed as unpaired, then unpair it.'
        : shared ? 'This PC already has a federation identity, so there is nothing to tick. If both PCs are already yours, they will see that by themselves.'
        : 'Tick it only if the PC that shows the code is yours too. This PC then acts as you there. If that PC belongs to somebody else, leave it empty. It works only while no PC is paired to this one.';
      ownWarn.hidden = !needsOwnAck();
    }
    paintOwn();
    var reaching = tid(el('p', 'aiondx-fed-hint', 'Reaching the other PC...'), 'aiondx-fed-code-reaching');
    reaching.hidden = true;
    body.appendChild(reaching);
    var err = tid(el('p', 'aiondx-fed-error'), 'aiondx-fed-code-error');
    err.hidden = true;
    body.appendChild(err);
    var go = tid(button('Pair', 'primary', submit), 'aiondx-fed-code-submit');
    body.appendChild(buttons([button('Cancel', null, function () { closeDialog(true); }), go]));
    input.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); submit(); } });
    setTimeout(function () { input.focus(); }, 0);
    secret(d, 5 * 60000, function () { input.value = ''; }, input);
    function fail(text) { err.textContent = text; err.hidden = false; }
    function submit() {
      if (go.disabled) return;
      // it can pick up spaces or line breaks on its way through a chat or mail: it holds none
      var code = input.value.replace(/\s+/g, '');
      if (!code) { fail('Paste the line the other PC shows.'); return; }
      if (!/^aiondx-fed:\/\/pair\?/i.test(code)) { fail('That isn\'t a pairing address. Paste the whole line the other PC shows: it starts with aiondx-fed://pair?'); return; }
      if (needsOwnAck() && !ownAck.checked) { ownWarn.hidden = false; fail('Tick "Set this PC\'s own key aside" first, or untick "This is my own PC".'); return; }
      err.hidden = true;
      go.disabled = true;
      reaching.hidden = false;   // the core answers only after it has reached the other PC
      var own = !!mine.checked;
      var sent = api('POST', BASE + '/pair/accept', { code: code, samePerson: own }, own ? null : { dialog: d, first: true });
      code = null;
      input.value = '';   // whatever the answer: another try starts with the line pasted again
      sent.then(function (a) {
        if (dialog !== d) { if (a && a.pairId) cancelPair(a.pairId); return; }
        d.box.setAttribute('data-state', 'waiting');
        body.textContent = '';
        body.appendChild(el('p', null, 'Reaching the other PC...'));
        body.appendChild(buttons([tid(button('Cancel', null, function () { closeDialog(); }), 'aiondx-fed-pair-cancel')]));
        runPair(d, body, a.pairId, { again: openAccept, own: own });
      }, function (e) {
        go.disabled = false;
        reaching.hidden = true;
        refreshStatus().then(paintOwn);   // a failed try can still have given this PC an identity
        // the core: what the other PC answered comes back inside FEDERATION_REFUSED; its 404 is no such offer, its 403 a refusal
        var refused = e.code === 'FEDERATION_REFUSED';
        var badCode = e.status === 404 || e.code === 'not_found' || (refused && /answered 404\b/.test(e.message));
        fail(badCode ? 'That code is not valid, or it has expired.'
          : refused && /answered 403\b/.test(e.message) ? 'The other PC refused. The code may have expired or been replaced, so ask for a new one. If a new code fails too, check that both PCs are on the same network or tunnel. Also ' + CLOCKS
          : e.code === 'PEER_UNREACHABLE' ? 'Could not reach the other PC. Check that it is on, that federation is switched on there, and that both are on the same network or tunnel. Also check there that Windows Firewall allows AionDX on private networks, and that the network is set to Private. And ' + CLOCKS
          : e.code === 'NOT_LISTENING' ? 'This PC is not listening yet, so it can\'t pair.'
          : 'Could not pair: ' + e.message);
      });
    }
  }

  // ---------------------------------------------------------------- unpair, revoke, key, recovery

  function confirmUnpair(i, pp) {
    var d = openDialog(null, 'aiondx-fed-unpair-dialog');
    d.box.appendChild(el('h3', null, 'Unpair this PC?'));
    // the last PC of a blocked person, on a core that can't list blocked people: nothing here could lift the block afterwards
    var stuck = pp.blocked && pp.instances.length === 1 && blockedList === null;
    d.box.appendChild(el('p', null, '"' + (clean(i.label) || 'This PC') + '"' + (pp.samePerson ? '' : ' (' + personName(pp.label, 'someone') + ')') +
      ' will be disconnected at once. Messages and tasks waiting to go to or from it are cancelled' + (stuck ? '.' : ', and it would have to pair again.')));
    if (stuck) d.box.appendChild(tid(el('div', 'aiondx-fed-keywarn', personName(pp.label, 'This person') + ' is blocked, and this is their only PC here. The block stays after unpairing and they leave this list, so you could then neither unblock them nor pair with them again.'), 'aiondx-fed-unpair-stuck'));
    if (sharedTeams()) d.box.appendChild(tid(el('p', null, 'Members you share with this PC end for good. Pairing again doesn\'t bring them back.'), 'aiondx-fed-unpair-members'));
    if (pp.samePerson && i.status !== 'revoked') {
      var holds = !!(status && status.instance && status.instance.isPersonKeyHolder);
      d.box.appendChild(tid(el('div', 'aiondx-fed-keywarn', 'Unpairing only removes it here. It does not revoke it. ' + (holds
        ? 'If it is lost or stolen, press Revoke instead. It stays in this list as unpaired, and you can still revoke it there.'
        : 'If it is lost or stolen, revoke it from the PC that holds your person key.')), 'aiondx-fed-unpair-norevoke'));
    }
    var yes = tid(button('Unpair', 'danger', function () {
      yes.disabled = true;
      api('DELETE', BASE + '/peers/' + enc(i.instanceId) + '?personId=' + enc(pp.personId), undefined, { dialog: d, only: true }).then(function () { closeOwn(d); note('Unpaired "' + (clean(i.label) || 'the PC') + '".'); refreshPeers(); refreshStatus(); }, function (e) {
        if (e.closed) { note('Not unpaired' + UNSENT); return; }
        yes.disabled = false; failIn(d, 'Could not unpair: ' + e.message);
      });
    }), 'aiondx-fed-unpair-confirm');
    d.box.appendChild(buttons([button('Cancel', null, function () { closeDialog(); }), yes], true));
  }

  var REASONS = [
    { v: 'lost', t: 'It was lost' },
    { v: 'stolen', t: 'It was stolen' },
    { v: 'retired', t: "I don't use it any more" }
  ];
  /** CONTRACT §2.3: the person key signs a revocation that every peer of this person is told about. Only on the key holder. */
  function confirmRevoke(i) {
    // it can't be undone: a PC without a name goes by its short id, as in its row, never by words that could mean this one
    var which = clean(i.label) ? '"' + clean(i.label) + '"' : 'The PC without a name (' + shortId(i.instanceId) + ')';
    var d = openDialog(null, 'aiondx-fed-revoke-dialog');
    d.box.appendChild(el('h3', null, 'Revoke one of your PCs'));
    d.box.appendChild(el('p', null, which + ' will be refused by every PC you are paired with, including other people\'s, even if it is turned on again later. A team lead that is working on one of its messages is stopped. Use this for a lost or stolen PC. It cannot be undone: the PC would have to be set up as new.'));
    if (sharedTeams()) d.box.appendChild(tid(el('p', null, 'Members you share with this PC end for good.'), 'aiondx-fed-revoke-members'));
    var list = el('div', 'aiondx-fed-grant-body');
    var picked = null;
    REASONS.forEach(function (r) {
      var lab = el('label', 'aiondx-fed-inline');
      var rb = el('input'); rb.type = 'radio'; rb.name = 'aiondx-fed-reason'; rb.value = r.v;
      rb.setAttribute('data-testid', 'aiondx-fed-reason-' + r.v);
      rb.addEventListener('change', function () { picked = r.v; yes.disabled = false; });
      lab.appendChild(rb); lab.appendChild(document.createTextNode(r.t));
      list.appendChild(lab);
    });
    d.box.appendChild(list);
    var yes = tid(button('Revoke', 'danger', function () {
      if (!picked) return;
      yes.disabled = true;
      api('POST', BASE + '/instances/' + enc(i.instanceId) + '/revoke?personId=' + enc(i.personId), { reason: picked }, { dialog: d, only: true }).then(function () {
        closeOwn(d); note('Revoked: ' + which + '. Your other PCs tell everyone you are paired with.'); refreshPeers();
      }, function (e) { if (e.closed) { note('Not revoked' + UNSENT); return; } yes.disabled = false; failIn(d, 'Could not revoke: ' + e.message); });
    }), 'aiondx-fed-revoke-confirm');
    yes.disabled = true;
    d.box.appendChild(buttons([button('Cancel', null, function () { closeDialog(); }), yes], true));
  }

  function confirmRotate() {
    var d = openDialog(null, 'aiondx-fed-rotate-dialog');
    d.box.appendChild(el('h3', null, "Replace this PC's key now?"));
    d.box.appendChild(el('p', null, 'This PC gets a new key, and the PCs you are paired with are told about it by the old one, so nobody has to pair again. Do it if you think the key was copied.'));
    var yes = tid(button('Replace it', 'primary', function () {
      yes.disabled = true;
      api('POST', BASE + '/keys/rotate', {}, { dialog: d, only: true }).then(function () { closeOwn(d); note("This PC's key was replaced."); refreshStatus(); }, function (e) {
        if (e.closed) { note('Not replaced' + UNSENT); return; }
        yes.disabled = false; failIn(d, 'Could not replace it: ' + e.message);
      });
    }), 'aiondx-fed-rotate-confirm');
    d.box.appendChild(buttons([button('Cancel', null, function () { closeDialog(); }), yes], true));
  }

  /** FED-1 / IMPLEMENTATION-PLAN §3: the recovery code is the raw 32-byte person root key as 24 BIP-39 words, so the words ARE the
   *  key, not a password for it. A warning first, every time (addendum: the key holder may show them again); the words are fetched only on "Show the words" (the core gives them each time it is
   *  asked, so the page claims no "only once"), never stored by the
   *  page (closing the dialog drops the only copy), and the dialog can't be closed by a stray click or Escape while they show. */
  var WORDS_MS = 10 * 60000;
  function openRecovery() {
    var shown = false;
    var d = openDialog(null, 'aiondx-fed-recovery-dialog');
    d.box.appendChild(el('h3', null, 'Recovery code'));
    var body = el('div');
    d.box.appendChild(body);
    // ten minutes are enough to write 24 words down; after that, or once the window is hidden, they go and can be asked for again
    secret(d, null, function (why) {
      if (why === 'closed') { body.textContent = ''; return; }
      if (!shown) return;
      shown = false;
      closeOwn(d);
      note('The recovery words were hidden, because this window was.');
    });
    var warn = tid(el('div', 'aiondx-fed-keywarn'), 'aiondx-fed-recovery-warning');
    warn.appendChild(el('strong', null, 'These words ARE your key. '));
    warn.appendChild(document.createTextNode('Anyone who sees these words can act as you: they are your person key itself, written as 24 words, not a password for it. With them someone can add PCs as you, and revoke yours, from anywhere. They can be shown again on this PC, by anyone using AionDX here, so lock this PC when you leave it.'));
    body.appendChild(warn);
    body.appendChild(el('p', null, 'Write them on paper and keep it offline, with your important papers. No photos, no screenshots, no cloud notes. If this PC is lost, they let another of your own PCs, already paired with it, take over (Settings > Federation > Advanced > Restore from recovery words).'));
    body.appendChild(el('p', null, 'Check that nobody can see your screen before you go on.'));
    var go = tid(button('Show the words', 'primary', function () {
      go.disabled = true;
      api('POST', BASE + '/recovery/export', {}).then(function (r) {
        var words = Array.isArray(r && r.words) ? r.words : [];
        if (dialog !== d || document.hidden) { words.length = 0; closeOwn(d); return; }
        body.textContent = '';
        if (words.length !== 24 || !words.every(function (w) { return typeof w === 'string' && /^[a-z]{3,8}$/.test(w); })) {
          body.appendChild(el('p', 'aiondx-fed-error', 'The core sent something that is not 24 recovery words, so nothing is shown.'));
          body.appendChild(buttons([button('Close', null, function () { closeDialog(true); })]));
          return;
        }
        shown = true;
        var w2 = el('div', 'aiondx-fed-keywarn');
        w2.appendChild(el('strong', null, 'These words ARE your key. '));
        w2.appendChild(document.createTextNode('Write them down now, in order.'));
        body.appendChild(w2);
        var g = tid(el('div', 'aiondx-fed-words'), 'aiondx-fed-recovery-words');
        words.forEach(function (w, n) { g.appendChild(el('span', null, (n + 1) + '. ' + w)); });
        body.appendChild(g);
        words.length = 0;   // the dialog's text is now the only copy
        var lab = el('label', 'aiondx-fed-inline');
        var ck = el('input'); ck.type = 'checkbox';
        ck.setAttribute('data-testid', 'aiondx-fed-recovery-written');
        lab.appendChild(ck); lab.appendChild(document.createTextNode('I wrote all 24 words down, in order, on paper'));
        body.appendChild(lab);
        var done = tid(button('Done: hide them', 'primary', function () { shown = false; closeDialog(true); note('The recovery words are no longer on this screen.'); }), 'aiondx-fed-recovery-done');
        done.disabled = true;
        ck.addEventListener('change', function () { done.disabled = !ck.checked; });
        body.appendChild(buttons([tid(button('Hide now', null, function () { shown = false; closeDialog(true); note('The recovery words are no longer on this screen.'); }), 'aiondx-fed-recovery-hide'), done]));
        d.timers.push(setTimeout(function () { if (shown) { shown = false; closeOwn(d); note('The recovery words were hidden after ten minutes.'); } }, WORDS_MS));
      }, function (e) {
        body.textContent = '';
        body.appendChild(el('p', 'aiondx-fed-error', 'Could not make a recovery code: ' + e.message));
        body.appendChild(buttons([button('Close', null, function () { closeDialog(true); })]));
      });
    }), 'aiondx-fed-recovery-show');
    body.appendChild(buttons([button('Cancel', null, function () { closeDialog(true); }), go], true));
    d.guard = function () { return shown; };
  }

  /** Restore (IMPLEMENTATION-PLAN §3): the 24 words go to recovery/import and nowhere else. The page keeps no copy: the field is
   *  emptied as soon as they are sent, whatever the answer. The core takes them only for this PC's own person. The field is
   *  plain-text editable, not a textarea, so the spellcheck switch of patch 0001 leaves it alone. */
  function openRestore() {
    var d = openDialog(null, 'aiondx-fed-restore-dialog');
    d.box.appendChild(el('h3', null, 'Restore from recovery words'));
    var warn = tid(el('div', 'aiondx-fed-keywarn'), 'aiondx-fed-restore-warning');
    warn.appendChild(el('strong', null, "This changes this PC's federation identity. "));
    warn.appendChild(document.createTextNode('It becomes a PC that holds your person key, and can add and revoke your PCs. These words ARE your key: type them only on a PC you trust, with nobody watching your screen.'));
    d.box.appendChild(warn);
    var RESTORE_WHERE = "Restore works on a PC that's already one of your PCs; to add a new PC, pair it.";
    d.box.appendChild(tid(el('p', null, RESTORE_WHERE), 'aiondx-fed-restore-where'));
    d.box.appendChild(el('p', null, 'Type or paste the 24 words, in order. Numbers in front of them are ignored.'));
    var box = tid(el('div', 'aiondx-fed-words-input'), 'aiondx-fed-restore-words');
    [['contenteditable', 'plaintext-only'], ['role', 'textbox'], ['aria-label', 'The 24 recovery words'], ['aria-multiline', 'true'],
      ['spellcheck', 'false'], ['autocapitalize', 'off'], ['autocorrect', 'off']].forEach(function (a) { box.setAttribute(a[0], a[1]); });
    d.box.appendChild(box);
    var err = tid(el('p', 'aiondx-fed-error'), 'aiondx-fed-restore-error');
    err.hidden = true;
    secret(d, WORDS_MS, function (why) {
      if (why !== 'closed' && box.textContent) { err.textContent = 'The words were cleared, because ' + (why === 'timeout' ? 'ten minutes went by.' : 'this window was hidden.'); err.hidden = false; }
      box.textContent = '';
    }, box);
    d.box.appendChild(err);
    function fail(text) { err.textContent = text; err.hidden = false; }
    var go = tid(button('Restore', 'primary', function () {
      var words = String(box.innerText || '').toLowerCase().replace(/\d+[.)]?/g, ' ').split(/[\s,]+/).filter(Boolean);
      if (words.length !== 24) { fail('That is ' + words.length + ' words. A recovery code has 24.'); return; }
      if (!words.every(function (w) { return /^[a-z]{3,8}$/.test(w); })) { fail('A recovery word has only letters, three to eight of them. Check the spelling.'); return; }
      err.hidden = true;
      go.disabled = true;
      var sent = api('POST', BASE + '/recovery/import', { words: words }, { dialog: d, only: true });
      words = null;
      box.textContent = '';
      sent.then(function () {
        closeOwn(d);
        note('Restored: this PC now holds your person key.');
        refreshStatus();
      }, function (e) {
        if (e.closed) { note('Not restored' + UNSENT); return; }
        go.disabled = false;
        // the server's own message can quote one of the words, so it is not shown
        fail(e.status === 409 ? RESTORE_WHERE
          : e.status === 400 ? "Those are not the recovery words for this PC's person key. Check the spelling and the order."
          : 'Could not restore it (error ' + (Number(e.status) || 'unknown') + ').');
        if (dialog !== d) showError(err.textContent);
      });
    }), 'aiondx-fed-restore-confirm');
    d.box.appendChild(buttons([button('Cancel', null, function () { box.textContent = ''; closeDialog(true); }), go], true));
    setTimeout(function () { box.focus(); }, 0);
  }

  // ---------------------------------------------------------------- permissions (CONTRACT §3.1, FED-4/5)

  /** This PC's teams, for a grant's scope: the core's own team list. */
  function loadTeams() {
    return api('GET', '/api/teams').then(function (list) {
      var a = Array.isArray(list) ? list : list && (list.teams || list.items);
      if (!Array.isArray(a)) throw new Error('the list of teams could not be read');
      teams = a.map(function (t) { return { id: String(t.id || t.team_id), name: clean(t.name, 60) || 'Unnamed team', hosted: listOf(t.assistants || t.agents).some(function (m) { return !!(m && m.hosted); }) }; }).filter(function (t) { return t.id && t.id !== 'undefined'; });
      return teams;
    });
  }

  // R3-3 (core-0042): mail from another person wakes a team only while every member asks its own human before it runs a command.
  // This is the core's allow list (aionui-team, mode_asks; modes that edit files without asking are not on it): any other backend
  // or mode, or a mode that can't be read, means the mail waits (Claude dontAsk and plan and all of Antigravity and Aion CLI count as unguarded too).
  // Used only while the core has no guard route.
  var ASKS = {
    claude: { default: 1 }
  };
  function modeAsks(backend, mode) { var m = own(ASKS, String(backend)); return !!(m && mode && own(m, String(mode).trim())); }
  /** the mode a member's running agent reports; null when it isn't running or says none */
  function liveMode(teamId, conversationId) {
    return api('GET', '/api/teams/' + enc(teamId) + '/conversations/' + enc(conversationId) + '/config-options').then(function (r) {
      var list = (r && r.config_options) || [];
      for (var i = 0; i < list.length; i++) {
        if (list[i] && (list[i].id === 'mode' || list[i].category === 'mode') && list[i].current_value) return String(list[i].current_value);
      }
      return null;
    }, function () { return null; });
  }
  /** core-0042's own answer (GET teams/{id}/guard), or null when it can't be had */
  function readGuard(teamId) {
    return api('GET', BASE + '/teams/' + enc(teamId) + '/guard').then(function (g) {
      return g && typeof g.guarded === 'boolean' ? g : null;
    }, function () { return null; });
  }
  /** the members that don't count as asking first, or null when it can't be told: `here` the backends of those on this PC, `away` the
   *  names of those on other PCs. The core's guard route decides; the list above is only for a core without it (there, too, the running
   *  agent's mode wins). A member on another PC has a `personId` there and `mode: null`: its mode isn't sent, only whether it asks. Its
   *  `slotId` is null until it has its place in the team. One that runs on a PC of `personId`, whose mail this is about, doesn't hold
   *  that person's mail (addendum 1, "Members on other PCs and mail from other people"); `theirs` counts those. */
  function readTeamMode(teamId, personId) {
    function theirs(m) { return !!(m && m.remote && m.remote.person_id != null && String(m.remote.person_id) === String(personId)); }
    function team() {
      return api('GET', '/api/teams/' + enc(teamId)).then(function (t) { return (t && (t.assistants || t.agents)) || []; }, function () { return null; });
    }
    return readGuard(teamId).then(function (g) {
      if (g && g.guarded) return { here: [], away: [], theirs: 0 };
      return team().then(function (members) {
        if (g) {
          var by = {}, out = { here: [], away: [], theirs: 0 };
          (members || []).forEach(function (m) { if (m && m.slot_id != null) by[String(m.slot_id)] = m; });
          var not = (Array.isArray(g.members) ? g.members : []).filter(function (x) { return x && x.asks === false; });
          not.forEach(function (x) {
            var m = x.slotId != null ? own(by, String(x.slotId)) : null;
            if (x.personId != null || x.mode === null || (m && m.remote)) { if (x.personId != null ? String(x.personId) !== String(personId) : !theirs(m)) out.away.push(clean(m && m.name, 60)); else out.theirs++; } else out.here.push(String(x.backend || (m && m.backend) || 'unknown'));
          });
          if (!not.length) out.here.push('unknown');   // it says the team doesn't ask, and not who
          return out;
        }
        if (!members) return null;
        var away = members.filter(function (m) { return m && m.remote && !theirs(m); }).map(function (m) { return clean(m.name, 60); });   // nothing says that they ask
        return Promise.all(members.filter(function (m) { return m && m.conversation_id && !m.remote; }).map(function (m) {
          return liveMode(teamId, m.conversation_id).then(function (live) {
            if (live) return live;
            return api('GET', '/api/conversations/' + enc(m.conversation_id))
              .then(function (c) { return ((c && c.extra) || {}).session_mode; }, function () { return null; });
          }).then(function (mode) { return modeAsks(m.backend, mode) ? null : String(m.backend || 'unknown'); });
        })).then(function (r) { return { here: r.filter(function (x) { return x !== null; }), away: away, theirs: members.filter(theirs).length }; });
      });
    });
  }
  /** The warning under a grant that lets another person's input reach a team (GUARDED_WHAT): each ticked team whose mail will wait,
   *  with a button that switches it (the team's own mode route, which only a human may call). The button is offered only when
   *  every member in the way has a mode the core accepts. A member on another PC that doesn't ask holds the mail whatever is
   *  allowed or switched here. Read once per editor, and again after a switch. */
  function paintUnasked(box, ids, who, what, modes, woken, personId) {
    box.textContent = '';
    ids.forEach(function (id) {
      var line = tid(el('div', 'aiondx-fed-keywarn'), 'aiondx-fed-grant-unasked');
      line.setAttribute('data-team-id', id);
      line.hidden = true;
      box.appendChild(line);
      // an agent accepted for a team on another PC: the core lets nothing in to its team but that team's own work, whatever its mode is
      if ((teams || []).some(function (t) { return t.id === String(id) && t.hosted; })) {
        line.hidden = false;
        line.appendChild(el('div', null, '“' + (teamLabel(id) || 'This team') + '”: its agent works for a team on another PC, so this permission does nothing for it.'));
        return;
      }
      (modes[id] || (modes[id] = readTeamMode(id, personId))).then(function (read) {
        if (!read || !(read.here.length || read.away.length)) return;
        var name = teamLabel(id) || 'This team', unasked = read.here;
        if (read.away.length) {
          var them = read.away.filter(Boolean).map(function (n) { return '"' + n + '"'; }).join(', '), one = read.away.length === 1;
          line.hidden = false;
          line.appendChild(el('div', null, '“' + name + '”: ' + what + ' from ' + who + ' will wait. ' + (one ? 'A member' : 'Members') + ' on ' + (one ? 'another PC' : 'other PCs') + (them ? ', ' + them + ',' : '')
            + (one ? ' works' : ' work') + ' without asking, so this holds while ' + (one ? 'it is' : 'one is') + ' in the team.'));
          return;
        }
        var fixed = unasked.filter(function (b, i) { return !own(ASKS, b) && unasked.indexOf(b) === i; });
        var named = fixed.filter(function (b) { return b !== 'unknown'; }).map(function (b) { return b === 'aionrs' ? 'Aion CLI' : b; });
        line.hidden = false;
        if (woken) {
          line.appendChild(el('div', null, '“' + name + '”: this team runs without asking, and you let ' + what + ' from ' + who + ' wake it, so its agents can act on them without your approval.'));
          if (fixed.length) return;
        } else if (fixed.length) {
          line.appendChild(el('div', null, named.length
            ? '“' + name + '”: ' + what + ' from ' + who + ' will wait. ' + clean(named.join(', '), 80) + ' members never count as asking first, so this holds while one is in the team.'
            : '“' + name + '”: this team runs without asking, so ' + what + ' from ' + who + ' will wait.'));
          return;
        } else line.appendChild(el('div', null, '“' + name + '”: this team runs without asking, so ' + what + ' from ' + who + ' will wait until you switch it to a mode that asks first.'));
        var failed = tid(el('div', 'aiondx-fed-error'), 'aiondx-fed-grant-switch-error');
        failed.hidden = true;
        function fail(text) { sw.disabled = false; failed.textContent = text; failed.hidden = false; }
        var sw = tid(button('Switch "' + name + '" to ask first', null, function () {
          sw.disabled = true;
          failed.hidden = true;
          api('POST', '/api/teams/' + enc(id) + '/session-mode', { mode: 'default' }).then(function () {
            readTeamMode(id, personId).then(function (left) {
              if (!left) { fail('Switched, but the team could not be read back. Check its members\' modes.'); return; }
              if (left.here.length) { fail(left.here.length + (left.here.length === 1 ? ' member still runs' : ' members still run') + ' without asking. Change their mode in the team.'); return; }
              modes[id] = Promise.resolve(left);
              note('“' + name + '” now asks first' + (left.away.length || left.theirs ? ' on this PC' : '') + '.');
              modes.painters.forEach(function (paint) { paint(); });   // the same team may be under several permissions
            });
          }, function (e) { fail('Could not switch it: ' + e.message); });
        }), 'aiondx-fed-grant-switch');
        line.appendChild(sw);
        line.appendChild(failed);
      });
    });
  }

  var EXPIRY = [{ v: 0, t: 'Never' }, { v: 1, t: '1 day' }, { v: 7, t: '7 days' }, { v: 30, t: '30 days' }];

  /** a stored grant as PUT takes it: every field that says what it allows, and nothing else (the core refuses unknown ones) */
  function grantInput(g) {
    var o = { capability: g.capability, scope: Array.isArray(g.scope) ? g.scope.map(String) : g.scope, askFirst: !!g.askFirst };
    if (g.id != null) o.id = g.id;
    if (g.wakeInBypass === true) o.wakeInBypass = true;
    if (g.peerInstance) o.peerInstance = String(g.peerInstance);
    if (g.expiresAt != null) o.expiresAt = g.expiresAt;
    return o;
  }
  function openGrants(pp) {
    var d = openDialog(null, 'aiondx-fed-grants');
    d.box.setAttribute('data-person-id', String(pp.personId || ''));
    d.box.appendChild(el('h3', null, 'What ' + (pp.samePerson ? 'your other PCs' : personName(pp.label, 'this person')) + ' may do'));
    d.box.appendChild(el('p', null, pp.samePerson
      ? 'Your own PCs start with messages both ways and seeing your teams; handing over tasks asks you first. Steering is never on unless you turn it on.'
      : 'Nothing is allowed until you turn it on here, for the teams you pick (a team made later is never included by itself). Their agents run on their account; anything they start here runs on yours, within the limits you set.'));
    var body = el('div');
    d.box.appendChild(body);
    /** `had`: the set that was on the screen, when the core said it is no longer the one it has */
    function load(had) {
      body.textContent = '';
      body.appendChild(el('p', null, 'Reading...'));
      Promise.all([readGrants(pp), loadTeams()]).then(function (res) {
        if (dialog !== d) return;
        body.textContent = '';
        if (had) body.appendChild(whatChanged(had.grants, res[0].grants, pp));
        paintGrantEditor(d, body, pp, res[0], load);
        if (had) d.box.scrollTop = 0;
      }, function (e) {
        body.textContent = '';
        if (dialog !== d) return;
        body.appendChild(el('p', 'aiondx-fed-error', 'Could not read the permissions or your teams, so none can be changed from here: ' + e.message));
        body.appendChild(buttons([button('Close', null, function () { closeDialog(true); })], true));
      });
    }
    load();
  }
  function whatChanged(was, now, pp) {
    var box = tid(el('div', 'aiondx-fed-keywarn'), 'aiondx-fed-changed');
    box.appendChild(el('div', null, 'These permissions were changed while this was open, so nothing was saved. This is what they are now; make your change again if you still want it.'));
    var ul = el('ul'), line = function (word, g) { ul.appendChild(el('li', null, word + ': ' + grantFacts(g, pp))); };
    function find(list, g) { return list.filter(function (x) { return x.id === g.id; })[0]; }
    was.forEach(function (g) { var n = find(now, g); if (!n) line('Gone', g); else if (JSON.stringify(grantInput(n)) !== JSON.stringify(grantInput(g))) line('Now', n); });
    now.forEach(function (g) { if (!find(was, g)) line('New', g); });
    if (ul.firstChild) box.appendChild(ul);
    return box;
  }

  /** The override for one grant: unticked unless it is on, the risk in plain words under it, and a second press to turn it on. */
  function wakeChoice(st, who, what, changed) {
    var results = st.cap === 'handoff.out';
    var box = el('div');
    var lab = el('label', 'aiondx-fed-inline');
    var cb = el('input'); cb.type = 'checkbox'; cb.checked = st.wake;
    cb.setAttribute('data-testid', 'aiondx-fed-grant-wake');
    lab.appendChild(cb);
    lab.appendChild(document.createTextNode(results ? 'Let results of handoffs to ' + who + ' wake this full-auto team' : 'Let ' + what + ' from ' + who + ' wake a team that runs without asking'));
    box.appendChild(lab);
    box.appendChild(tid(el('div', 'aiondx-fed-warn', 'For a team that runs without asking: with this on, ' + who + ' can make its agents act on this PC without your approval. While the team lead is on quiet, they wait all the same.'
      + (sharedTeams() ? ' It doesn\'t count for members on other PCs that work without asking: ' + (results ? 'results' : 'messages') + ' wait as long as one is in the team.' : '')), 'aiondx-fed-grant-wake-risk'));
    var sure = tid(el('div', 'aiondx-fed-keywarn'), 'aiondx-fed-grant-wake-confirm');
    sure.hidden = true;
    sure.appendChild(el('div', null, 'Turn this on? A picked team that runs without asking will act on ' + what + ' from ' + who + ' without asking you first.'));
    sure.appendChild(buttons([
      tid(button('Turn it on', 'danger', function (ev) {
        if (ev && ev.detail > 1) return;
        if (sure.hidden) return;
        sure.hidden = true; st.wake = cb.checked = true; changed(true);
      }), 'aiondx-fed-grant-wake-yes'),
      tid(button('Keep it off', null, function () { sure.hidden = true; }), 'aiondx-fed-grant-wake-no')
    ], true));
    box.appendChild(sure);
    cb.addEventListener('change', function () {
      if (cb.checked) { cb.checked = false; sure.hidden = false; return; }   // on only after the second press
      st.wake = false; sure.hidden = true; changed();
    });
    /** the permission now gives more than when this was turned on: off again, and asked again */
    box.again = function () { st.wake = cb.checked = false; sure.hidden = false; changed(); };
    box.hide = function () { sure.hidden = true; };   // an edit takes an open question back
    box.owns = function (n) { return n === cb; };
    return box;
  }
  /** One row for each permission the person has (a capability can have several, for different PCs) and one, off, for each they don't.
   *  Every stored entry goes back with a save, also the ones that aren't edited here; a seat's own (managed) ones only take
   *  ask-first and the wake override. Nothing that gives more is sent without a yes to exactly what is on the screen. */
  function paintGrantEditor(d, body, pp, set, reload) {
    var instances = pp.instances || [];
    var rows = [], keep = [], modes = { painters: [] }, host = el('div');
    function edited() { host.textContent = ''; err.hidden = true; }   // any edit takes back what was asked about the whole set
    CAPS.forEach(function (c) {
      if (c.seat && !sharedTeams()) return;
      var have = set.grants.filter(function (x) { return x.capability === c.cap; });
      if (!have.length && !c.seat) grantRow(c, null, false);
      have.forEach(function (g) { grantRow(c, g, have.length > 1); });
    });
    keep = set.grants.filter(function (g) { var c = capOf(g.capability); return !c || (c.seat && !sharedTeams()); });
    keep.forEach(function (g) { body.appendChild(tid(el('div', 'aiondx-fed-hint', 'Also: ' + grantFacts(g, pp) + '. This version can\'t change it, and leaves it as it is.'), 'aiondx-fed-grant-kept')); });

    function grantRow(c, g, several) {
      var managed = !!(g && (g.managed || c.seat)), nameless = managed && !seatText(g);   // can't be told from another member's
      var st = {
        cap: c.cap, on: !!g, touched: false,
        all: !!g && g.scope === 'all',   // every team, also later ones: only a stored one, and only until a team is unticked
        named: g && Array.isArray(g.scope) ? g.scope.map(String) : [],
        askFirst: g ? !!g.askFirst : askFirstDefault(c.cap, pp.samePerson),
        wake: !!(g && g.wakeInBypass === true),
        instance: g && g.peerInstance ? String(g.peerInstance) : '',
        expiresAt: g && g.expiresAt != null ? g.expiresAt : null,
        expiryDays: null
      };
      function now() { return { all: st.all, named: st.named.slice(), askFirst: st.askFirst, instance: st.instance, days: st.expiryDays, end: st.expiryDays ? Date.now() + st.expiryDays * 86400000 : st.expiryDays === 0 ? null : when(st.expiresAt) }; }
      /** does b give more than a? */
      function exceeds(b, a) {
        return !a.all && (b.all || b.named.some(function (t) { return a.named.indexOf(t) === -1; })) || !!a.instance && a.instance !== b.instance
          || a.end != null && !(a.days && a.days === b.days) && (b.end == null || b.end > a.end) || a.askFirst && !b.askFirst;
      }
      var wakeOk = now();   // what the wake override was turned on for
      var box = tid(el('div', 'aiondx-fed-grant'), 'aiondx-fed-grant');
      box.setAttribute('data-cap', c.cap);
      if (g && g.id != null) box.setAttribute('data-grant-id', String(g.id));
      if (managed) box.setAttribute('data-managed', '1');
      var head = el('div', 'aiondx-fed-grant-head');
      var t = el('div');
      t.appendChild(el('div', 'aiondx-fed-label', c.title + (managed && seatText(g) ? ': the member ' + seatText(g) : '') + (several || managed ? ' (' + (st.instance ? pcName(st.instance) : 'any PC') + ')' : '')));
      t.appendChild(el('div', 'aiondx-fed-hint', c.text));
      head.appendChild(t);
      if (!managed) {
        var sw = tid(toggle(function (on) { st.on = on; st.touched = true; setToggle(sw, on, false); edited(); paintBody(); }), 'aiondx-fed-grant-toggle');
        setToggle(sw, st.on, false);
        head.appendChild(sw);
      }
      box.appendChild(head);
      var gb = el('div', 'aiondx-fed-grant-body');
      box.appendChild(gb);
      var paintWarnings = function () {}, wake = null;
      // whatever is changed in the row: an open question is taken back, and a wake override that would now cover more is asked again
      gb.addEventListener('change', function (ev) {
        if (wake && wake.owns(ev.target)) { st.touched = true; edited(); return; }
        st.touched = true;
        edited();
        if (wake) { if (st.wake && exceeds(now(), wakeOk)) wake.again(); else wake.hide(); }
        paintWarnings();
      });
      function paintBody() {
        gb.textContent = '';
        gb.hidden = !st.on;
        box.setAttribute('data-on', st.on ? '1' : '0');
        wake = null; paintWarnings = function () {};
        if (!st.on) return;
        if (managed) gb.appendChild(tid(el('div', null, grantFacts(g, pp)), 'aiondx-fed-grant-facts'));
        if (nameless) gb.appendChild(tid(el('div', 'aiondx-fed-warn', 'The core didn\'t say which member this is for, so it can\'t be changed here.'), 'aiondx-fed-grant-nameless'));
        else paintScope();
        var opts = el('div', 'aiondx-fed-scopes');
        // a view is answered on the spot, so it can't ask first
        if (c.cap !== 'view') {
          var afl = el('label');
          var af = el('input'); af.type = 'checkbox'; af.checked = st.askFirst; af.disabled = nameless;
          af.setAttribute('data-testid', 'aiondx-fed-grant-askfirst');
          af.addEventListener('change', function () { st.askFirst = af.checked; });
          afl.appendChild(af); afl.appendChild(document.createTextNode('Ask me first, each time'));
          opts.appendChild(afl);
        }
        if (!managed) paintLimits(opts);
        gb.appendChild(opts);
        if (c.warn) gb.appendChild(el('div', 'aiondx-fed-warn', 'Only for people you trust with your team leads.'));
        var guarded = null;
        if (GUARDED_WHAT[c.cap] && !pp.samePerson) {
          guarded = tid(el('div', 'aiondx-fed-hint', (c.cap === 'handoff.out' ? 'Their results wait' : 'Paused') + ' for any team with a member that doesn\'t ask you before it acts (bypass, edits without asking, or an agent with no ask-first mode), so nothing that arrives runs unasked.'), 'aiondx-fed-grant-guarded');
          guarded.hidden = !!(WAKES[c.cap] && st.wake);
          gb.appendChild(guarded);
        }
        if (WAKES[c.cap] && !pp.samePerson && !nameless) gb.appendChild(wake = wakeChoice(st, personName(pp.label, 'this person') + (managed && g.peerInstance ? ', ' + pcName(g.peerInstance) : ''), managed ? 'reports of the member ' + seatText(g) : GUARDED_WHAT[c.cap], function (turnedOn) {
          if (turnedOn) wakeOk = now();
          st.touched = true;
          edited();
          guarded.hidden = st.wake;
          paintWarnings();
        }));
        // your own PCs are not held back
        var warnings = el('div');
        gb.appendChild(warnings);
        paintWarnings = function () {
          if (pp.samePerson || !GUARDED_WHAT[c.cap]) return;
          paintUnasked(warnings, teams.map(function (x) { return x.id; }).filter(function (id) { return st.all || st.named.indexOf(id) !== -1; }),
            personName(pp.label, 'this person'), GUARDED_WHAT[c.cap], modes, !!(WAKES[c.cap] && st.wake), pp.personId);
        };
        paintWarnings();
      }
      modes.painters.push(function () { paintWarnings(); });
      function paintScope() {
        var scopes = tid(el('div', 'aiondx-fed-scopes'), 'aiondx-fed-grant-scopes'), all = null;
        // a team that is gone keeps its place until it is unticked, so nothing is dropped unseen
        var choose = teams.concat(st.named.filter(function (id) { return !teams.some(function (x) { return x.id === id; }); }).map(function (id) { return { id: id, name: 'A team no longer here (' + shortId(id) + ')' }; }));
        if (!choose.length && !st.all) scopes.appendChild(el('span', 'aiondx-fed-hint', 'You have no teams yet.'));
        if (g && g.scope === 'all') {
          var al = el('label');
          all = el('input'); all.type = 'checkbox'; all.checked = st.all;
          all.setAttribute('data-testid', 'aiondx-fed-grant-all');
          al.appendChild(all); al.appendChild(document.createTextNode('All teams, also ones made later'));
          scopes.appendChild(al);
        }
        var boxes = choose.map(function (tm) {
          var l = el('label');
          var cb = el('input'); cb.type = 'checkbox'; cb.checked = st.all || st.named.indexOf(tm.id) !== -1;
          cb.setAttribute('data-team-id', tm.id);
          cb.addEventListener('change', function () {
            st.all = false;
            if (all) all.checked = false;
            st.named = boxes.filter(function (x) { return x.checked; }).map(function (x) { return x.getAttribute('data-team-id'); });
          });
          l.appendChild(cb); l.appendChild(document.createTextNode(tm.name));
          scopes.appendChild(l);
          return cb;
        });
        if (all) all.addEventListener('change', function () {
          st.all = all.checked;
          if (all.checked) boxes.forEach(function (x) { x.checked = true; });
          st.named = all.checked ? [] : boxes.filter(function (x) { return x.checked; }).map(function (x) { return x.getAttribute('data-team-id'); });
        });
        gb.appendChild(scopes);
      }
      function paintLimits(opts) {
        if (instances.length > 1 || st.instance) {
          var il = el('label', null, 'From ');
          var sel = el('select');
          sel.setAttribute('data-testid', 'aiondx-fed-grant-instance');
          sel.appendChild(option('any of their PCs', ''));
          instances.forEach(function (i) { sel.appendChild(option(pcText(i.instanceId, instances), String(i.instanceId))); });
          if (st.instance && !instances.some(function (i) { return String(i.instanceId) === st.instance; })) sel.appendChild(option('PC ' + shortId(st.instance), st.instance));
          sel.value = st.instance;
          sel.addEventListener('change', function () { st.instance = sel.value; });
          il.appendChild(sel);
          opts.appendChild(il);
        }
        var el2 = el('label', null, 'Ends ');
        var ex = el('select');
        ex.setAttribute('data-testid', 'aiondx-fed-grant-expiry');
        if (st.expiresAt != null) ex.appendChild(option((hasEnded(st) ? 'ended ' : 'as set (') + new Date(when(st.expiresAt)).toLocaleDateString() + (hasEnded(st) ? '' : ')'), 'keep'));
        EXPIRY.forEach(function (o) { ex.appendChild(option(o.v ? 'after ' + o.t : o.t, String(o.v))); });
        ex.value = st.expiryDays != null ? String(st.expiryDays) : st.expiresAt != null ? 'keep' : '0';
        ex.addEventListener('change', function () { st.expiryDays = ex.value === 'keep' ? null : Number(ex.value); });
        el2.appendChild(ex);
        opts.appendChild(el2);
      }
      paintBody();
      rows.push({ c: c, st: st, was: g, managed: managed });
      body.appendChild(box);
    }
    function pcName(id) { return pcText(id, instances); }

    var err = tid(el('p', 'aiondx-fed-error'), 'aiondx-fed-grants-error');
    err.hidden = true;
    body.appendChild(err);
    body.appendChild(host);
    var who = pp.samePerson ? 'your other PCs' : personName(pp.label, 'this person');
    /** what would be saved, what is wrong with it, and every way it gives more than what is in place */
    function build() {
      var out = [], wider = [], said = [], bad = null;
      rows.forEach(function (r) {
        var st = r.st, was = r.was, g;
        if (!st.on) return;
        if (was && !st.touched) { out.push(grantInput(was)); return; }
        if (r.managed) {
          g = grantInput(was);
          g.askFirst = !!st.askFirst;
        } else {
          if (!st.all && !st.named.length) { bad = bad || r.c.title; return; }
          g = { capability: st.cap, scope: st.all ? 'all' : st.named.slice(), askFirst: r.c.cap !== 'view' && !!st.askFirst };
          if (was && was.id != null) g.id = was.id;
          if (st.instance) g.peerInstance = st.instance;
          if (st.expiryDays) g.expiresAt = Date.now() + st.expiryDays * 86400000;
          else if (st.expiryDays == null && st.expiresAt != null) g.expiresAt = st.expiresAt;
        }
        delete g.wakeInBypass;
        if (st.wake && WAKES[st.cap] && !pp.samePerson) g.wakeInBypass = true;
        out.push(g);
        said.push([g.id, g.capability, g.scope, g.askFirst, !!g.wakeInBypass, g.peerInstance || '', st.expiryDays, st.expiresAt]);
        if (hasEnded(g)) return;   // it gives nothing
        var more = [], old = was && !hasEnded(was) ? was : null;   // an ended permission counts as none
        if (!old) more.push('new');
        else {
          if (old.scope !== 'all' && (g.scope === 'all' || g.scope.some(function (id) { return (Array.isArray(old.scope) ? old.scope.map(String) : []).indexOf(id) === -1; }))) more.push('more teams');
          if (old.peerInstance && String(old.peerInstance) !== (g.peerInstance || '')) more.push(g.peerInstance ? 'another PC' : 'any of their PCs');
          if (old.expiresAt != null && g.expiresAt == null) more.push('no end date any more');
          else if (old.expiresAt != null && when(g.expiresAt) > when(old.expiresAt)) more.push('a later end date');
          if (old.askFirst && !g.askFirst) more.push('no longer asks you first');
          if (g.wakeInBypass && old.wakeInBypass !== true) more.push('may now wake a team that runs without asking');
        }
        if (!more.length) return;
        wider.push((old ? 'More (' + more.join(', ') + '). ' : 'New. ') + grantFacts(g, pp)
          + (g.wakeInBypass ? '. ' + personName(pp.label, 'This person') + ' can make that team act on this PC without your approval' : ''));
      });
      keep.forEach(function (g) { out.push(grantInput(g)); });
      return { out: out, wider: wider, bad: bad, said: JSON.stringify(said) };
    }
    var sending = false;
    /** `confirmed`: this very set has just been agreed to. It counts for this one request. */
    function send(now, confirmed) {
      if (sending) return;
      sending = true;
      var unlock = lock(body);
      cancel.disabled = false;   // it still calls the request off
      var put = { peerPerson: pp.personId, revision: set.revision, grants: now.out };
      if (confirmed) put.confirmWiden = true;
      api('PUT', BASE + '/grants', put, { dialog: d, only: true }).then(function () {
        closeOwn(d);
        note('Permissions saved for ' + (pp.samePerson ? 'your PCs' : who) + '.');
        refreshPeers();
      }, function (e) {
        sending = false;
        unlock();
        if (e.closed) { note('Not saved' + UNSENT); return; }
        if (dialog !== d) { showError('Could not save: ' + e.message); return; }
        if (isStale(e)) { reload(set); return; }
        if (e.code === 'CONFIRM_REQUIRED') {   // the core sees more in it than this page did: its word counts
          ask(now, ((e.details && Array.isArray(e.details.widens) ? e.details.widens : []).map(function (w) {
            var c = capOf(w.capability);
            return (c ? c.title : clean(w.capability, 40)) + ': ' + (own(WIDENS, w.what) || 'more than before');
          })), now.out.map(function (g) { return grantFacts(g, pp); }));
          return;
        }
        err.textContent = 'Could not save: ' + e.message; err.hidden = false;
      });
    }
    function ask(now, lines, after) {
      askWider(host, 'This gives ' + who + ' more than before:', lines.concat(after ? ['After saving: ' + after.join('; ')] : []), function () {
        // what was agreed to is what is sent: if the screen has changed since, it is asked again
        if (build().said === now.said) send(now, true); else press();
      });
    }
    function press() {
      var now = build();
      host.textContent = '';
      if (now.bad) { err.textContent = '"' + now.bad + '": pick at least one team, or turn it off.'; err.hidden = false; return; }
      err.hidden = true;
      if (now.wider.length) ask(now, now.wider); else send(now, false);
    }
    var cancel = button('Cancel', null, function () { closeDialog(true); });
    body.appendChild(buttons([cancel, tid(button('Save', 'primary', press), 'aiondx-fed-grants-save')], true));
  }
  var WIDENS = { capability: 'new', pc: 'more of their PCs', scope: 'more teams', expiry: 'a later end date, or none', askFirst: 'no longer asks you first', wakeInBypass: 'may now wake a team that runs without asking' };

  // ---------------------------------------------------------------- limits (CONTRACT §3.4, FED-7), per peer person

  function openBudgets(pp) {
    var d = openDialog(null, 'aiondx-fed-limits');
    d.box.appendChild(el('h3', null, 'Limits for ' + (pp.samePerson ? 'your other PCs' : personName(pp.label, 'this person'))));
    d.box.appendChild(el('p', null, 'What all of their PCs together may send here. Their messages wake your agents on your account, so these are your cost control.'));
    var body = el('div');
    d.box.appendChild(body);
    body.appendChild(el('p', null, 'Reading...'));
    api('GET', BASE + '/budgets/' + enc(pp.personId)).then(function (b) {
      if (dialog !== d) return;
      var limits = (b && b.limits) || {}, used = (b && b.used) || {};
      body.textContent = '';
      var inputs = {};
      LIMITS.forEach(function (L) {
        var i = el('input'); i.type = 'number'; i.min = String(L.min || 0); i.max = String(L.max); i.step = '1';
        i.style.width = '90px';
        i.setAttribute('data-testid', 'aiondx-fed-limit-' + L.key);
        i.value = String(limits[L.key] != null ? limits[L.key] : L.def);
        inputs[L.key] = i;
        var u = USED[L.key] && used[USED[L.key]] != null ? 'Used now: ' + used[USED[L.key]] + '. ' : '';
        body.appendChild(row(L.label, i, u + (L.hint ? L.hint + ' ' : '') + 'Default ' + L.def + '.'));
      });
      body.appendChild(el('div', 'aiondx-fed-hint', 'Files are never accepted in this version.'));
      var err = tid(el('p', 'aiondx-fed-error'), 'aiondx-fed-limits-error');
      err.hidden = true;
      body.appendChild(err);
      var host = el('div');
      body.appendChild(host);
      body.addEventListener('input', function () { host.textContent = ''; });
      var reset = button('Defaults', null, function () { host.textContent = ''; LIMITS.forEach(function (L) { inputs[L.key].value = String(L.def); }); });
      var save = tid(button('Save', 'primary', function press(ev, agreed) {
        var out = {}, bad = null;
        LIMITS.forEach(function (L) {
          var v = inputs[L.key].value.trim(), n = Number(v);
          if (!/^\d+$/.test(v) || n < (L.min || 0) || n > L.max) bad = bad || L.label + ' must be a whole number from ' + (L.min || 0) + ' to ' + L.max + '.';
          out[L.key] = n;
        });
        if (bad) { err.textContent = bad; err.hidden = false; return; }
        err.hidden = true;
        var raised = LIMITS.filter(function (L) { return out[L.key] > Number(limits[L.key] != null ? limits[L.key] : L.def); })
          .map(function (L) { return L.label + ': ' + (limits[L.key] != null ? limits[L.key] : L.def) + ' → ' + out[L.key]; });
        var sig = JSON.stringify(out);
        if (raised.length && agreed !== sig) { askWider(host, 'This lets ' + (pp.samePerson ? 'your other PCs' : personName(pp.label, 'this person')) + ' use more of this PC:', raised, function () { press(null, sig); }); return; }
        host.textContent = '';
        save.disabled = true;
        api('PUT', BASE + '/budgets/' + enc(pp.personId), { limits: out }, { dialog: d, only: true }).then(function () { closeOwn(d); note('Limits saved.'); }, function (e) {
          if (e.closed) { note('Not saved' + UNSENT); return; }
          save.disabled = false; err.textContent = 'Could not save: ' + e.message; err.hidden = false; if (dialog !== d) showError(err.textContent);
        });
      }), 'aiondx-fed-limits-save');
      body.appendChild(buttons([reset, button('Cancel', null, function () { closeDialog(true); }), save], true));
    }, function (e) {
      body.textContent = '';
      body.appendChild(el('p', 'aiondx-fed-error', 'Could not read the limits: ' + e.message));
      body.appendChild(buttons([button('Close', null, function () { closeDialog(true); })], true));
    });
  }

  // ---------------------------------------------------------------- People: the one view (CONTRACT §5, FED-11)

  function buildPeopleCard() {
    var c = tid(el('div', 'aiondx-fed-card'), 'aiondx-people-card');
    c.id = 'aiondx-people';
    c.appendChild(el('div', 'aiondx-fed-title', 'People'));
    c.appendChild(el('div', 'aiondx-fed-desc', "The people and PCs you are paired with, and the teams they let you see: who is working and on what. Only a status snapshot: never their messages, files or usage."));
    pui.updated = tid(el('div', 'aiondx-fed-hint'), 'aiondx-people-updated');
    c.appendChild(pui.updated);
    pui.list = tid(el('div'), 'aiondx-people-list');
    c.appendChild(pui.list);
    return c;
  }

  function refreshPeople() {
    var fresh = ticket('people');
    return api('GET', BASE + '/people').then(function (p) {
      if (!fresh()) return;
      people = p || { persons: [] };
      peopleError = null;
      paintPeople();
    }, function (e) { if (fresh()) { peopleError = e; paintPeople(); } });
  }

  var MEMBER_STATE = { working: 'Working', active: 'Working', running: 'Working', idle: 'Idle', waiting: 'Waiting', held: 'Held', dormant: 'Held', error: 'Error', stopped: 'Stopped' };
  var TASK_STATE = { pending: 'To do', todo: 'To do', in_progress: 'In progress', completed: 'Done', done: 'Done', blocked: 'Blocked', deleted: 'Deleted' };

  function paintPeople() {
    // the line at the top is kept true on every read, whether or not anything below it changed
    var line = !people ? (peopleError ? (peopleError.status === 404 ? 'Federation is not available in this version of AionDX.' : 'Could not read: ' + peopleError.message) : 'Reading...')
      : peopleError ? 'Could not read just now: this is what was read ' + ago(people.fetchedAt) + '.'
      : (people.fetchedAt ? 'Updated ' + ago(people.fetchedAt) + '. ' : '') + 'Refreshed every 10 seconds while this page is open.';
    if (pui.updated.textContent !== line) pui.updated.textContent = line;
    var sig = JSON.stringify([people && people.persons, peers.map(function (x) { return [x.personId, x.instanceId, x.status, !!x.blocked]; })]);
    if (sig === sigs.people || waits('people', paintPeople)) return;
    sigs.people = sig;
    var box = pui.list;
    box.textContent = '';
    if (!people) return;
    var list = Array.isArray(people.persons) ? people.persons : [];
    if (!list.length) { box.appendChild(el('div', 'aiondx-fed-hint', 'Nobody yet. Pair with a PC under Federation.')); return; }
    list.slice().sort(function (a, b) { return (b.samePerson ? 1 : 0) - (a.samePerson ? 1 : 0); }).forEach(function (pp) {
      var p = tid(el('div', 'aiondx-fed-person'), 'aiondx-people-person');
      p.setAttribute('data-person-id', String(pp.personId || ''));
      var nm = el('div', 'aiondx-fed-person-name', pp.samePerson ? 'You' : personName(pp.label));
      if (pp.samePerson) nm.appendChild(el('span', 'aiondx-fed-tag', 'your PCs'));
      p.appendChild(nm);
      (Array.isArray(pp.instances) ? pp.instances : []).forEach(function (i) {
        var ir = tid(el('div', 'aiondx-fed-instance'), 'aiondx-people-instance');
        ir.setAttribute('data-instance-id', String(i.instanceId || ''));
        var m = el('div', 'aiondx-fed-instance-main');
        var line = el('div');
        line.appendChild(presenceDot(i.presence));
        line.appendChild(el('span', null, clean(i.label) || 'A PC'));
        m.appendChild(line);
        var teamsN = Array.isArray(i.teams) ? i.teams.length : 0;
        var seen = i.viewFailed ? (pp.samePerson ? 'its teams can\'t be seen right now' : 'their teams can\'t be seen right now')
          : i.viewDenied ? (pp.samePerson ? 'it shares no teams with this PC' : 'they have not shared any teams with you') : teamsN ? teamsN + ' shared team' + (teamsN === 1 ? '' : 's') : 'no shared teams';
        m.appendChild(dotted(el('div', 'aiondx-fed-hint'), [own(PRESENCE, i.presence) || 'Offline'].concat(i.presence === 'online' ? [] : [since('last seen ', i.lastSeen)], [seen])));
        ir.appendChild(m);
        // P4 steer (addendum 1 §6): human-only, one labelled message to a lead on that PC; their side decides whether it is allowed
        var known = exactPeer(peers, pp.personId, i.instanceId);
        var canSteer = !!pp.personId && (known ? known.status === 'active' && !known.blocked : true);
        if (canSteer) {
          var sb = el('div', 'aiondx-fed-buttons-inline');
          sb.appendChild(tid(button('Steer...', null, function () { openSteer(pp, i, null); }), 'aiondx-people-steer'));
          ir.appendChild(sb);
        }
        p.appendChild(ir);
        (Array.isArray(i.teams) ? i.teams : []).forEach(function (t) { p.appendChild(teamSnapshot(t, i, canSteer ? function () { openSteer(pp, i, t); } : null)); });
      });
      box.appendChild(p);
    });
  }

  /** One shared team's snapshot: its name, members (name, state, backend label) and the board (subject, state, owner). Nothing
   *  else is read even when present: no bodies, no paths, no usage. */
  function teamSnapshot(t, inst, onSteer) {
    var b = tid(el('div', 'aiondx-fed-team'), 'aiondx-people-team');
    var h = el('div', 'aiondx-fed-team-head');
    h.appendChild(el('span', null, clean(t.name) || 'Unnamed team'));
    var hr2 = el('span', 'aiondx-fed-buttons-inline');
    var la = t.lastActivity ? since('active ', t.lastActivity) : el('span');
    la.className = 'aiondx-fed-hint';
    hr2.appendChild(la);
    if (onSteer && t.id != null) hr2.appendChild(tid(button('Steer its lead...', null, onSteer), 'aiondx-people-team-steer'));
    h.appendChild(hr2);
    b.appendChild(h);
    var members = Array.isArray(t.members) ? t.members : [];
    if (members.length) {
      var mt = el('table');
      var hr = el('tr');
      ['Member', 'State', 'Agent'].forEach(function (x) { hr.appendChild(el('th', null, x)); });
      mt.appendChild(hr);
      members.forEach(function (m) {
        var r = el('tr');
        r.setAttribute('data-testid', 'aiondx-people-member');
        r.appendChild(el('td', null, clean(m.name, 60)));
        r.appendChild(el('td', null, own(MEMBER_STATE, m.state) || clean(m.state, 20)));
        r.appendChild(el('td', null, clean(m.backend, 30)));
        mt.appendChild(r);
      });
      b.appendChild(mt);
    }
    var tasks = Array.isArray(t.tasks) ? t.tasks : [];
    // R3-6: another person's PC sends counts by state, never subjects
    var tc = !tasks.length && t.taskCounts && typeof t.taskCounts === 'object' ? t.taskCounts : null;
    if (tc) {
      var cs = tid(el('div', 'aiondx-fed-counts'), 'aiondx-people-taskcounts');
      [['pending', 'To do'], ['in_progress', 'In progress'], ['completed', 'Done']].forEach(function (x) {
        var n = Number(tc[x[0]]);
        cs.appendChild(el('span', null, x[1] + ': ' + (isFinite(n) && n >= 0 ? Math.floor(n) : 0)));
      });
      b.appendChild(cs);
      b.appendChild(el('div', 'aiondx-fed-hint', 'Task subjects stay on their PC.'));
    } else if (tasks.length) {
      var tt = el('table');
      var th = el('tr');
      ['Task', 'State', 'Owner'].forEach(function (x) { th.appendChild(el('th', null, x)); });
      tt.appendChild(th);
      tasks.slice(0, 30).forEach(function (k) {
        var r = el('tr');
        r.setAttribute('data-testid', 'aiondx-people-task');
        r.appendChild(el('td', null, clean(k.subject, 120)));
        r.appendChild(el('td', null, own(TASK_STATE, k.state) || clean(k.state, 20)));
        r.appendChild(el('td', null, clean(k.owner, 60)));
        tt.appendChild(r);
      });
      b.appendChild(tt);
      if (tasks.length > 30) b.appendChild(el('div', 'aiondx-fed-hint', 'and ' + (tasks.length - 30) + ' more'));
    } else b.appendChild(el('div', 'aiondx-fed-hint', 'No tasks on the board.'));
    return b;
  }

  var STEER_MAX = 64 * KIB;
  function utf8Len(s) { var n = 0; for (var i = 0; i < s.length; i++) { var c = s.charCodeAt(i); if (c < 0x80) n += 1; else if (c < 0x800) n += 2; else if (c >= 0xd800 && c < 0xdc00) { n += 4; i++; } else n += 3; } return n; }
  /** One steering message to a lead on another PC (CONTRACT §5; H3: it arrives as "stated by <person>'s PC", an assertion, not a
   *  fact). Human-only: only this dialog sends it, never an agent. The other side's steer grant decides whether it is let in. */
  function openSteer(pp, inst, team) {
    var who = pp.samePerson ? 'your PC' : personName(pp.label, 'their') + "'s PC";
    var where = clean(inst.label) || 'that PC';
    var d = openDialog(null, 'aiondx-fed-steer-dialog');
    d.box.appendChild(el('h3', null, team ? 'Steer the lead of ' + (clean(team.name) || 'that team') : 'Steer a lead on ' + where));
    d.box.appendChild(el('p', null, 'One message to ' + (team ? 'the lead of ' + (clean(team.name) || 'that team') : 'a team lead') + ' on ' + where + ' (' + who + '). It shows there as stated by your PC, not as you. It can\'t answer questions or change modes, and it is refused unless they let you steer that team.'));
    var ta = el('textarea');
    ta.setAttribute('data-testid', 'aiondx-fed-steer-text');
    ta.placeholder = 'What should the lead do differently?';
    d.box.appendChild(ta);
    var count = tid(el('div', 'aiondx-fed-hint'), 'aiondx-fed-steer-count');
    d.box.appendChild(count);
    var err = tid(el('p', 'aiondx-fed-error'), 'aiondx-fed-steer-error');
    err.hidden = true;
    d.box.appendChild(err);
    var send = tid(button('Send', 'primary', function () {
      var text = ta.value;
      if (!text.trim()) { err.textContent = 'Write the message first.'; err.hidden = false; return; }
      if (utf8Len(text) > STEER_MAX) { err.textContent = 'At most 64 KiB.'; err.hidden = false; return; }
      err.hidden = true;
      send.disabled = true;
      var body = { peer: { personId: String(pp.personId), instanceId: String(inst.instanceId) }, text: text };
      if (team && team.id != null) body.teamId = String(team.id);
      api('POST', BASE + '/steer', body, { dialog: d, only: true }).then(function () {
        closeOwn(d);
        note('Steering message queued for ' + where + '. Federation > Waiting to send shows it until it is delivered.');
        refreshOutbox();
      }, function (e) { if (e.closed) { note('Not sent' + UNSENT); return; } send.disabled = false; err.textContent = 'Could not send: ' + e.message; err.hidden = false; if (dialog !== d) showError(err.textContent); });
    }), 'aiondx-fed-steer-send');
    function paintCount() {
      var n = utf8Len(ta.value);
      count.textContent = Math.ceil(n / KIB) + ' of 64 KiB';
      count.className = n > STEER_MAX ? 'aiondx-fed-warn' : 'aiondx-fed-hint';
    }
    ta.addEventListener('input', paintCount);
    paintCount();
    d.box.appendChild(buttons([button('Cancel', null, function () { closeDialog(); }), send], true));
    setTimeout(function () { ta.focus(); }, 0);
  }

  // ---------------------------------------------------------------- placement, polling, render loop

  function onPage() { return location.hash.indexOf(ROUTE) === 0; }

  /** A sidebar item cloned from Remote's, after `after` (patch 0020's Mobile item when it is there). */
  function siderItem(id, label, iconSvg, cardId, onClass) {
    var webui = document.querySelector('[data-settings-id="webui"]');
    if (!webui || document.querySelector('[data-settings-id="' + id + '"]')) return;
    var item = webui.cloneNode(true);
    item.setAttribute('data-settings-id', id);
    item.setAttribute('data-settings-path', 'webui');
    item.setAttribute('data-testid', id + '-nav');
    item.classList.remove('active');
    var walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
    for (var t = walker.nextNode(); t; t = walker.nextNode()) { if (t.nodeValue.trim()) { t.nodeValue = label; break; } }
    // 0.28's Settings list (patch 0001) draws its own 24-grid icon in .aiondx-setnav-icon, in the row's colour (--dxl-c); a copied row
    // carries Remote's, so it is redrawn here. Older lists keep AionUi's 48-grid icon-park svg.
    var dxIcon = item.querySelector('.aiondx-setnav-icon');
    if (dxIcon) {
      dxIcon.setAttribute('data-for', id);
      dxIcon.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + iconSvg[1] + '</svg>';
      item.setAttribute('data-aiondx-c', id);
      item.style.setProperty('--dxl-c', iconSvg[2]);
    } else {
      var icon = item.querySelector('svg');
      if (icon) icon.innerHTML = iconSvg[0];
    }
    item.addEventListener('click', function (ev) {
      ev.preventDefault(); ev.stopPropagation();
      var sd = item.closest('.settings-sider');
      if (sd) {
        ['aiondx-on-mobile', 'aiondx-on-fed', 'aiondx-on-people'].forEach(function (k) { sd.classList.remove(k); });
        sd.classList.add(onClass);
        var off = function (e2) { if (!e2 || !item.contains(e2.target)) { sd.classList.remove(onClass); sd.removeEventListener('click', off, true); window.removeEventListener('hashchange', offHash); } };
        var offHash = function () { if (location.hash.indexOf(ROUTE) !== 0) off(); };
        setTimeout(function () { sd.addEventListener('click', off, true); window.addEventListener('hashchange', offHash); }, 0);
      }
      var go = function () { var c = document.getElementById(cardId); if (c) c.scrollIntoView({ block: 'start', behavior: 'smooth' }); };
      if (!onPage()) { location.hash = ROUTE; setTimeout(go, 400); } else go();
    });
    var after = document.querySelector('[data-settings-id="aiondx-people"]') || document.querySelector('[data-settings-id="aiondx-fed"]') || document.querySelector('[data-settings-id="aiondx-mobile"]') || webui;
    after.parentNode.insertBefore(item, after.nextSibling);
  }
  function ensureSider() {
    // Two linked PCs, and two people.
    // [AionUi's 48-grid icon, 0.28's 24-grid one, its colour]
    siderItem('aiondx-fed', 'Federation', ['<rect x="4" y="10" width="17" height="13" rx="2" stroke="currentColor" stroke-width="4" fill="none"/><rect x="27" y="25" width="17" height="13" rx="2" stroke="currentColor" stroke-width="4" fill="none"/><path d="M13 23v8h14M35 25v-8H21" stroke="currentColor" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
      '<rect x="2.5" y="4" width="8" height="6" rx="1.2"/><rect x="13.5" y="14" width="8" height="6" rx="1.2"/><path d="M6.5 10v4.5h7M17.5 14V9.5h-7"/>', '#84cc16'], 'aiondx-fed', 'aiondx-on-fed');
    siderItem('aiondx-people', 'People', ['<circle cx="17" cy="16" r="6" stroke="currentColor" stroke-width="4" fill="none"/><path d="M5 40c0-7 5-12 12-12s12 5 12 12" stroke="currentColor" stroke-width="4" fill="none" stroke-linecap="round"/><circle cx="33" cy="17" r="5" stroke="currentColor" stroke-width="4" fill="none"/><path d="M33 28c6 0 10 4 10 11" stroke="currentColor" stroke-width="4" fill="none" stroke-linecap="round"/>',
      '<circle cx="9" cy="8" r="3.2"/><path d="M3 19.5c0-3.5 2.7-6 6-6s6 2.5 6 6"/><circle cx="17" cy="9" r="2.6"/><path d="M17 14c2.6 0 4.5 2 4.5 5"/>', '#d946ef'], 'aiondx-people', 'aiondx-on-people');
  }

  /** The cards go above the page's tabs. Patch 0020 keeps its Mobile card directly above the tabs (it moves it back whenever
   *  anything else is there), so with it present these go above the Mobile card: two scripts that both wanted the spot next to
   *  the tabs would move each other forever. */
  function anchor() {
    if (!onPage()) return null;
    var tabs = document.querySelector('.arco-tabs');
    if (!tabs || !tabs.parentNode) return null;
    var mobile = document.getElementById('aiondx-mobile');
    return mobile && mobile.parentNode === tabs.parentNode && mobile.nextSibling === tabs ? mobile : tabs;
  }

  function startPolling() {
    if (timers.status) return;
    trusted = false;
    refreshStatus();   // and, once that is read, everything else
    timers.status = setInterval(refreshStatus, STATUS_MS);   // also while hidden: a core that restarts meanwhile must be noticed
    timers.peers = setInterval(function () { if (trusted && !document.hidden) refreshPeers(); }, PEERS_MS);
    timers.asks = setInterval(function () { if (trusted && !document.hidden) refreshAsks(); }, ASK_MS);
    timers.people = setInterval(function () { if (trusted && !document.hidden) refreshPeople(); }, PEOPLE_MS);
    timers.settle = setInterval(settle, 100);
    timers.queues = setInterval(function () { if (trusted && !document.hidden) { refreshOutbox(); refreshSeats(); refreshServiceTeams(); } }, QUEUE_MS);
  }
  function stopPolling() {
    Object.keys(timers).forEach(function (k) { if (timers[k]) { clearInterval(timers[k]); timers[k] = null; } });
  }

  function render() {
    if (dialog && !onPage()) closeDialog();   // the app's own navigation (history.pushState) fires no hashchange
    ensureStyle();
    try { ensureSider(); } catch (e) { console.log('[dx-fed] sidebar', e); }
    var a = anchor();
    if (!a) {
      if (card && card.parentNode) card.parentNode.removeChild(card);
      if (peopleCard && peopleCard.parentNode) peopleCard.parentNode.removeChild(peopleCard);
      stopPolling();
      return;
    }
    if (!card) { card = buildCard(); paintStatus(); paintPeers(true); }   // once: the rows it keeps (askRows) live with it
    if (!peopleCard) { peopleCard = buildPeopleCard(); paintPeople(); }
    // order: Federation, People, [Mobile], tabs
    if (peopleCard.parentNode !== a.parentNode || peopleCard.nextSibling !== a) a.parentNode.insertBefore(peopleCard, a);
    if (card.parentNode !== a.parentNode || card.nextSibling !== peopleCard) a.parentNode.insertBefore(card, peopleCard);
    startPolling();
  }

  var scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(function () { scheduled = false; render(); });
  }
  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener('hashchange', schedule);
  schedule();

  window.__aionDxFed = {
    refresh: function () { return Promise.all([refreshStatus(), refreshPeers(), refreshAsks(), refreshPeople(), refreshOutbox(), refreshSeats(), refreshServiceTeams()]); },
    clean: clean
  };
})();
