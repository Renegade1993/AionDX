/* AionDX patch 0022, the team page's federation parts (P2, P3, P6), beside aiondx-federation.js (Settings > Federation and People).
 * docs/federation/IMPLEMENTATION-PLAN.md §9.2 and ADMIN-API-ADDENDUM-1.md give every route and shape used here:
 *  - P2: a "Remote · from <person>'s <PC>" badge on a member's chat message whose row carries `federation`
 *    ({msgId, peer: {instanceId, label, personId, personLabel}}), read from GET /api/conversations/{id}/messages. A row on screen is
 *    the element with id "message-<message id>", as AionUi renders it (MessageList's MessageItem); a message with no such row on
 *    screen gets no badge (never a guess by text).
 *  - P3: the team's handoffs (GET handoffs?team=), with Cancel for one still open (POST handoffs/{id}/cancel), in a strip above the
 *    member columns (or above the single view's tabs).
 *  - P6 (a draft: Bridge/API may refine it in core-0043, so its routes and shapes sit in P6 below and nowhere else): "Add a member
 *    from another PC" (POST teams/{teamId}/remote-members), Remove (DELETE .../remote-members/{slotId}), and a "Hosted on <PC>" chip
 *    with the proxy slot's state on its column or tab, from the team route's member rows (backend "remote", remote: {peer, state,
 *    lastSeenAt}).
 * While federation is off, only the badges show: a message from another PC stays marked as one. With no federation routes at all
 * (status answers 404), or on a PC that never paired, nothing does. A peer's labels and titles are
 * set as text only, stripped of hidden and reordering characters and capped; nothing a peer sent is ever parsed as markup. */
(function () {
  'use strict';
  if (window.__aionDxFedTeam) return;

  var BASE = '/api/federation/admin';
  var TICK_MS = 1000, POLL_MS = 5000, STATUS_MS = 15000, STATUS_WAIT_MS = 8000, MSG_LIMIT = 100, MSG_RETRY_MS = 4000, SUSPECT_MS = 6000, CHECK_MS = 15000, BLIND_MS = 900;

  // ---------------------------------------------------------------- P6 (shared teams, core-0043): every route and shape in one place.
  // Only for a core whose status says `sharedTeams: true`; with any other none of it shows, and none of these routes is asked.
  var P6 = {
    addRoute: function (teamId) { return BASE + '/teams/' + enc(teamId) + '/remote-members'; },
    listRoute: function (teamId) { return BASE + '/teams/' + enc(teamId) + '/remote-members'; },
    /** takes a request back; a member that is in the team is removed from the team instead */
    cancelRoute: function (teamId, seatId) { return BASE + '/teams/' + enc(teamId) + '/remote-members/' + enc(seatId); },
    removeRoute: function (teamId, slotId) { return '/api/teams/' + enc(teamId) + '/agents/' + enc(slotId); },
    /** what this page changes through shared teams: asking for a member, taking that back, removing one from the team */
    OWN: /\/teams\/[^/]+\/(remote-members|agents)(\/|$)/,
    /** the request body from the dialog's fields */
    addBody: function (f) {
      var b = { peer: f.peer, name: f.name };
      var w = {};
      if (f.backend) w.backend = f.backend;
      if (f.model) w.model = f.model;
      b.wanted = w;
      return b;
    },
    /** a member row of GET /api/teams/{id}: its remote part, or null for a member that runs here */
    remoteOf: function (m) {
      var r = m && m.remote;
      if (!r || typeof r !== 'object' || !r.seat_id || !r.person_id || !r.instance_id) return null;
      var st = String(r.state || '');
      return { seatId: String(r.seat_id), peer: { personId: String(r.person_id), instanceId: String(r.instance_id) }, state: st === 'idle' || st === 'working' ? 'live' : st };
    },
    STATES: { requested: 'Requested', connecting: 'Connecting', live: 'Live', asleep: 'Asleep', lost: 'Lost', declined: 'Declined', expired: 'Expired', failed: 'Failed' },
    TONE: { requested: 'wait', connecting: 'wait', live: 'ok', asleep: 'off', lost: 'bad', declined: 'bad', expired: 'off', failed: 'bad' },
    BACKENDS: [['', 'Their choice'], ['claude', 'Claude']]   // the only agent that may work for a team on another PC so far (the core's backend_can_be_hosted)
  };
  // ---------------------------------------------------------------- P3 (addendum 1 §5)
  /** remote mail that hasn't been handled yet, and why it waits (ADMIN-API-ADDENDUM-1, "Waiting mail and team guard state") */
  var INBOUND = {
    list: function (teamId) { return BASE + '/inbound?team=' + enc(teamId); },
    WAITING: { bypass: 'team runs without asking', paused: 'paused', held: 'held', stopped: 'team is stopped', budget: 'over their limit', askfirst: 'needs your OK', quiet: 'the lead is on quiet', mode_not_confirmed: 'its agent hasn\'t confirmed its mode',
      member_unguarded: 'a member on another PC works without asking' },
    // refusing one where it waits. The core says of each whether it can be (`refusable`), and does nothing if that has changed since.
    refuse: BASE + '/inbound/refuse',
    WHY: { limit: 'usage limit', sign_in: 'not signed in', not_started: 'couldn\'t start', other: 'other error' },
    KINDS: {
      message: { label: 'Refuse', ask: 'Refuse this message? No agent here gets it, and its sender is told.', yes: 'Refuse it', failed: 'Not refused: ',
        refused: 'The message was refused.', gone: 'Not refused: it no longer waits, or an agent here already has it.', busy: 'Not refused: an agent here is just getting it.' },
      order: { label: 'Drop this order', ask: 'Drop this order? It isn\'t tried again, and the other team is told.', yes: 'Drop it', failed: 'Not dropped: ',
        refused: 'The order was dropped.', gone: 'It was no longer waiting, so nothing was dropped.', busy: 'Not dropped: an agent has it right now, or is just getting it. If it\'s working on it, Stop in its chat ends that.' }
    }
  };
  var HANDOFF = {
    list: function (teamId) { return BASE + '/handoffs?team=' + enc(teamId); },
    cancel: function (id) { return BASE + '/handoffs/' + enc(id) + '/cancel'; },
    STATES: { offered: 'Offered', accepted: 'Accepted', running: 'Running', done: 'Done', declined: 'Declined', cancelled: 'Cancelled', expired: 'Expired' },
    TONE: { offered: 'wait', accepted: 'wait', running: 'ok', done: 'ok', declined: 'bad', cancelled: 'off', expired: 'off' },
    OPEN: { offered: 1, accepted: 1, running: 1 }
  };

  // ---------------------------------------------------------------- backend (the same address and CSRF as patches 0001, 0020, 0022)
  function csrf() {
    if (window.__coreCsrfToken) return window.__coreCsrfToken;
    var m = document.cookie.match(/(?:^|;\s*)aionui-csrf-token=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : '';
  }
  function apiUrl(path) { var port = window.__backendPort; return (port ? 'http://127.0.0.1:' + port : '') + path; }
  /** ApiResponse<T> unwrapped: resolves with data, rejects with an Error carrying .status and the server's message. */
  function api(method, path, body) {
    if (method === 'GET') return call(method, path, body);
    // sent only to the core, and under the identity, that the page was read from: the status is read again first
    var g = S.gen;
    return refreshStatus(true).then(function () {
      if (S.lost || g !== S.gen) throw new Error('AionDX\u2019s core or this PC\u2019s identity has changed. Look at it again first');
      // the feature may be gone since the button was drawn, in the same run and identity
      if (P6.OWN.test(path) && !S.shared) throw new Error('this version of AionDX has no shared teams any more');
      return call(method, path, body);
    });
  }
  function call(method, path, body) {
    var g = S.gen;
    var opts = { method: method, credentials: 'include', headers: { 'x-csrf-token': csrf() } };
    if (path.indexOf(BASE) === 0) opts.redirect = 'error';   // an admin request goes to this PC's core and nowhere else
    if (path === BASE + '/status') opts.signal = AbortSignal.timeout(STATUS_WAIT_MS);   // no answer in time counts as no answer
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    return fetch(apiUrl(path), opts).catch(function (e) { if (g === S.gen && path !== BASE + '/status') lost(); e.unanswered = true; throw e; }).then(function (r) {   // no answer at all: see startOver
      return r.text().catch(function (e) { e.unanswered = true; throw e; }).then(function (t) {
        var j = null;
        if (method === 'GET' && g !== S.gen) { var late = new Error('this was read before the core or the identity changed'); late.old = true; throw late; }
        if (r.status === 401) lost();
        try { j = t ? JSON.parse(t) : null; } catch (e) { j = null; }
        if (!r.ok || (j && j.success === false)) {
          var err = new Error((j && (j.msg || j.message || j.error)) || ('http ' + r.status));
          err.status = r.status;
          throw err;
        }
        return j && j.data !== undefined ? j.data : j;
      });
    });
  }
  function enc(s) { return encodeURIComponent(String(s)); }

  // ---------------------------------------------------------------- text-only helpers
  // characters that show as nothing or reorder what is around them (the same set as aiondx-federation.js)
  var HIDDEN = /[\p{Cf}\p{Default_Ignorable_Code_Point}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\p{Zl}\p{Zp}]/gu;   // the last two are line breaks where text wraps
  function partOfEmoji(s, at, ch) {
    var before = s.slice(Math.max(0, at - 2), at);
    if (ch === '\u200d') return /(\p{Extended_Pictographic}|\p{Emoji_Modifier}|\ufe0f)$/u.test(before) && /^\p{Extended_Pictographic}/u.test(s.slice(at + 1, at + 3));
    if (ch === '\ufe0f') return /(\p{Extended_Pictographic}|[0-9#*])$/u.test(before);
    return false;
  }
  /** A peer's text as plain text: no hidden or reordering characters, trimmed and capped. */
  function clean(s, max) {
    s = String(s == null ? '' : s).replace(HIDDEN, function (ch, at, all) {
      return /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(ch) ? ' ' : partOfEmoji(all, at, ch) ? ch : '';
    }).replace(/\s+/g, ' ').trim();
    max = max || 80;
    return s.length > max ? s.slice(0, max - 1) + '\u2026' : s;
  }
  function own(map, key) { return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined; }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function tid(e, id) { e.setAttribute('data-testid', id); return e; }
  function option(text, value) { var o = el('option', null, text); o.value = value; return o; }
  function button(label, kind, onClick) {
    var b = el('button', 'arco-btn arco-btn-size-mini arco-btn-shape-square ' + (kind === 'primary' ? 'arco-btn-primary' : kind === 'danger' ? 'arco-btn-secondary arco-btn-status-danger' : 'arco-btn-secondary'));
    b.type = 'button';
    b.appendChild(el('span', null, label));
    b.addEventListener('click', function (ev) { ev.preventDefault(); ev.stopPropagation(); if (!b.disabled) onClick(ev); });
    return b;
  }
  function when(ts) {
    if (ts == null || ts === '') return null;
    var n = typeof ts === 'number' ? ts : (/^\d+$/.test(String(ts)) ? Number(ts) : Date.parse(ts));
    if (!isFinite(n)) return null;
    return n < 1e12 ? n * 1000 : n;
  }
  function rel(ts) {
    var t = when(ts);
    if (t == null) return '';
    var s = Math.round((t - Date.now()) / 1000), a = Math.abs(s), v;
    if (a < 60) v = 'under a minute'; else if (a < 3600) v = Math.round(a / 60) + ' min'; else if (a < 86400) v = Math.round(a / 3600) + ' h'; else v = Math.round(a / 86400) + ' d';
    return s >= 0 ? 'in ' + v : v + ' ago';
  }
  function kib(n) { n = Number(n); if (!isFinite(n) || n < 0) return ''; return n < 1024 ? n + ' B' : (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KiB'; }
  function chip(text, tone) { var c = el('span', 'aiondx-fedt-chip aiondx-fedt-chip--' + (tone || 'off'), text); return c; }
  /** two people can use one instance id, so a peer is always a person and their PC together */
  function peerKey(personId, instanceId) { return personId && instanceId ? String(personId) + '\n' + String(instanceId) : ''; }
  /** "your Laptop" or "Alex's Laptop". Whose it is never comes from a label (another person sets those), nor from an instance id
   *  alone: it is the row's samePerson, or its personId against this PC's own, and the GET peers row of exactly that person's PC.
   *  A PC that can't be placed is never called yours. */
  function whose(peer) {
    peer = peer || {};
    var label = clean(peer.label, 60), pc = label || 'PC';
    var known = S.peers && peerKey(peer.personId, peer.instanceId) ? own(S.peers, peerKey(peer.personId, peer.instanceId)) : undefined;
    var mine = typeof peer.samePerson === 'boolean' ? peer.samePerson && !(peer.personId && S.me && peer.personId !== S.me)
      : peer.personId && S.me ? peer.personId === S.me
      : !!(known && known.samePerson);
    if (mine) return 'your ' + pc;
    var person = clean(typeof peer.personLabel === 'string' ? peer.personLabel : known && known.personLabel, 60);
    if (/^you(r|rs|rself|rselves)?(?![a-z])/i.test(person)) person = 'Someone ("' + person + '")';
    if (person) return person + '\u2019s ' + pc;
    if (peer.personId || known || peer.samePerson === false) return 'someone\u2019s ' + pc;
    return label ? 'a PC named "' + label + '"' : 'another PC';   // nothing says whose: its label alone could read as "your \u2026"
  }

  // ---------------------------------------------------------------- state
  var S = {
    on: null,              // federation enabled and the routes exist (null: not known yet)
    marks: null,           // this PC has, or had, other PCs: messages from them are marked, also while federation is off
    statusAt: 0,
    me: null,              // this PC's own personId
    teamId: null,
    team: null,            // the team's GET answer (data)
    teamAt: 0,
    handoffs: [], handoffsAt: 0, handoffsErr: null,
    fixed: {},             // slotId -> 1: agents here that work for a team on another PC; their mode was fixed when they were accepted
    shared: false,         // the core has shared teams (status.sharedTeams is exactly true)
    seats: [], seatsAt: 0, // GET remote-members' rows: this team's members on other PCs, and those asked for
    inbound: null, inboundAt: 0,   // GET inbound's rows; null when the core has no such route
    peers: null, peersAt: 0,   // peerKey(personId, instanceId) -> GET peers row, to name the person behind a handoff's or a member's PC
    msgs: {},              // conversationId -> { at, fed: {messageId -> the row's federation}, seen: {messageId -> 1}, tries: {} }
    lost: false, who: '',  // the last status read failed; the run and identity it named (startOver)
    gen: 0,                // counts those: an answer to an older one is dropped
    confirm: null,         // 'h:<handoffId>' or 'm:<seatId>': the Cancel or Remove waiting for a second press
    busy: {},              // the same keys, while the request is on its way
    open: false,           // the strip's list is open
    sig: '',
    note: ''
  };
  function route() { var m = /^#\/team\/([^/?#]+)/.exec(location.hash); return m ? decodeURIComponent(m[1]) : null; }
  function members() { var t = S.team; var l = t && (t.agents || t.assistants); return Array.isArray(l) ? l : []; }
  /** the members of the team that run on other PCs, each with its seat's row (its state and the PC's names), where that is known */
  function remoteMembers() {
    if (!S.shared) return [];
    return members().filter(function (m) { return !!P6.remoteOf(m); }).map(function (m) {
      var r = P6.remoteOf(m);
      var row = S.seats.filter(function (s) { return s.seatId === r.seatId && peerKey(s.peer.personId, s.peer.instanceId) === peerKey(r.peer.personId, r.peer.instanceId); })[0];
      return { slotId: String(m.slot_id), seatId: r.seatId, peer: row ? row.peer : Object.assign({}, own(S.peers || {}, peerKey(r.peer.personId, r.peer.instanceId)), r.peer), state: row ? row.state : r.state };
    });
  }

  /** an answer older than one already on the page is dropped (as in aiondx-federation.js) */
  var asked = {}, applied = {};
  function ticket(key) {
    var n = asked[key] = (asked[key] || 0) + 1;
    return function () { if (n <= (applied[key] || 0)) return false; applied[key] = n; return true; };
  }
  /** The core is away, or has restarted, or this PC has another identity: at once, everything read before goes. A message's mark
   *  stays, but no longer names anybody until the store has been read again. */
  function startOver() {
    S.gen++;
    Object.keys(asked).forEach(function (k) { applied[k] = asked[k]; });
    S.note = !(document.getElementById('aiondx-fedt-dialog') || S.confirm) ? '' : 'AionDX\u2019s core restarted or this PC\u2019s identity changed, so what was open has been closed.';
    closeDialog();
    S.confirm = null; S.busy = {}; S.sig = '';
    S.team = null; S.peers = null; S.handoffs = []; S.handoffsErr = null; S.inbound = null; S.seats = []; S.msgs = {}; S.me = null; drawn = new WeakMap();
    S.teamAt = S.peersAt = S.handoffsAt = S.inboundAt = S.seatsAt = 0;
    Array.prototype.forEach.call(document.querySelectorAll('.aiondx-fedt-badge'), function (b) {
      b.className = 'aiondx-fedt-badge aiondx-fedt-badge--open';
      b.textContent = CHECKING; b.title = CHECKING_WHY;
      b.removeAttribute('data-instance');
      tid(b, 'fed-remote-checking');
    });
    paint();
  }
  function lost() { S.statusAt = 0; if (S.lost) return; S.lost = true; startOver(); }
  function refreshStatus(force) {
    if (!force && Date.now() - S.statusAt < STATUS_MS) return Promise.resolve();
    S.statusAt = Date.now();
    var fresh = ticket('status');
    return call('GET', BASE + '/status').then(function (s) {
      if (!fresh()) return;
      var i = (s && s.instance) || {}, me = JSON.stringify([s && s.runId, i.id, i.personId, i.keyEpoch, i.keyFingerprint]);
      if (!S.lost && S.who && S.who !== me) startOver();
      S.lost = false; S.who = me;
      S.on = !!(s && s.enabled);
      S.me = i.personId || null;
      S.marks = S.on || !!S.me;
      var shared = !!s && s.sharedTeams === true;
      if (S.shared && !shared) { closeDialog(); S.seats = []; S.sig = ''; if (/^m:/.test(S.confirm || '')) S.confirm = null; }
      S.shared = shared;
    }, function (e) {
      if (e.old || !fresh()) return;
      lost();
      if (e.status === 404) { S.lost = false; S.on = S.marks = false; S.statusAt = Date.now(); } else if (S.marks === null) S.marks = true;
    });
  }
  function refreshPeers(force) {
    if (!force && Date.now() - S.peersAt < STATUS_MS) return;
    S.peersAt = Date.now();
    var fresh = ticket('peers');
    api('GET', BASE + '/peers').then(function (l) {
      if (!fresh()) return;
      var by = {};
      (Array.isArray(l) ? l : []).forEach(function (p) {
        if (!p) return;
        var k = peerKey(p.personId, p.instanceId);
        if (k) by[k] = p;
      });
      S.peers = by; S.sig = ''; paint();
    }, function () {});
  }
  function refreshTeam(force) {
    if (!S.teamId || (!force && Date.now() - S.teamAt < POLL_MS)) return;
    S.teamAt = Date.now();
    var id = S.teamId, fresh = ticket('team');
    api('GET', '/api/teams/' + enc(id)).then(function (d) { if (S.teamId === id && fresh()) { S.team = d || null; S.fixed = {}; members().forEach(function (m) { if (m && m.hosted && typeof m.hosted === 'object') S.fixed[String(m.slot_id)] = 1; }); paint(); } }, function () {});
  }
  function refreshSeats(force) {
    if (!S.shared || !S.teamId || (!force && Date.now() - S.seatsAt < POLL_MS)) return;
    S.seatsAt = Date.now();
    var id = S.teamId, fresh = ticket('seats');
    api('GET', P6.listRoute(id)).then(function (l) {
      if (S.teamId !== id || !fresh() || !S.shared) return;
      S.seats = (Array.isArray(l) ? l : []).filter(function (s) { return s && s.seatId && s.peer && s.peer.personId && s.peer.instanceId; }); paint();
    }, function () {});
  }
  function refreshHandoffs(force) {
    if (!S.teamId || (!force && Date.now() - S.handoffsAt < POLL_MS)) return;
    S.handoffsAt = Date.now();
    var id = S.teamId, fresh = ticket('handoffs');
    api('GET', HANDOFF.list(id)).then(function (l) {
      if (S.teamId !== id || !fresh()) return;
      S.handoffs = Array.isArray(l) ? l : []; S.handoffsErr = null; paint();
    }, function (e) { if (S.teamId === id && fresh()) { S.handoffsErr = e.message; paint(); } });
  }
  function refreshInbound(force) {
    if (!S.teamId || (!force && Date.now() - S.inboundAt < POLL_MS)) return;
    S.inboundAt = Date.now();
    var id = S.teamId, fresh = ticket('inbound');
    api('GET', INBOUND.list(id)).then(function (l) {
      if (S.teamId !== id || !fresh()) return;
      S.inbound = Array.isArray(l) ? l : []; paint();
    }, function (e) { if (S.teamId === id && fresh() && (e.status === 404 || e.status === 405)) S.inbound = null; });
  }
  /** why a remote message waits, from the inbound route alone (message rows carry no reason: a stored one would go stale). A
   *  message it no longer lists has been handled. '' when it isn't waiting, or the route can't be had; a reason this page
   *  doesn't know is left out. */
  function waitingText(msgId) {
    var row = (S.inbound || []).filter(function (x) { return x && x.msgId === msgId; })[0];
    var w = row && row.waiting, why = w ? own(INBOUND.WAITING, String(w)) : '';
    return w ? 'waiting' + (why ? ': ' + why : '') : '';
  }
  /** the conversations on screen: every member column's, or the single view's member in front */
  function visibleSlots() {
    var out = {}, cols = document.querySelectorAll('[data-slot-id]');
    for (var i = 0; i < cols.length; i++) out[cols[i].getAttribute('data-slot-id')] = cols[i];
    if (!cols.length) {
      var front = null;
      try { front = localStorage.getItem('team-active-slot-' + S.teamId); } catch (e) {}
      var tabs = document.querySelectorAll('[data-team-tab-role]'), ids = [];
      for (var j = 0; j < tabs.length; j++) {
        var t = String(tabs[j].getAttribute('data-testid') || '');
        if (t.indexOf('team-tab-') === 0) ids.push([t.slice(9), tabs[j].getAttribute('data-team-tab-role')]);
      }
      if (!ids.some(function (x) { return x[0] === front; })) { front = null; ids.forEach(function (x) { if (!front && x[1] === 'leader') front = x[0]; }); }
      if (front) out[front] = document;
    }
    return out;
  }
  /** the message ids with a row on screen in a column (or the page) */
  function rowsIn(scope) {
    return Array.prototype.map.call(scope.querySelectorAll('[id^="message-"]'), function (n) { return n.id.slice(8); });
  }
  /** A row AionUi built from the live stream has a made-up DOM id; the store's `msg_id` is only on the message React drew it
   *  from, so it is read there. '' when that can't be done (then the badge waits until the chat is opened again). */
  function msgIdOf(node) { var m = drawnFrom(node); return m && m.msg_id != null ? String(m.msg_id) : ''; }
  /** The message React drew a row from, or null. What was read once is kept with the row for as long as it is that message's: the mark
   *  must not go when React's own properties can't be read for a while. */
  var drawn = new WeakMap();
  function drawnFrom(node) {
    var m = node && reactMessage(node), had = node && drawn.get(node);
    if (m) { drawn.set(node, { id: node.id, m: m }); return m; }
    return had && had.id === node.id ? had.m : null;
  }
  function reactMessage(node) {
    var key = node && Object.keys(node).filter(function (k) { return k.indexOf('__reactFiber$') === 0; })[0];
    for (var f = key && node[key], n = 0; f && n < 6; n++, f = f.return) {
      var m = f.memoizedProps && f.memoizedProps.message;
      if (m && String(m.id) === node.id.slice(8)) return m;
    }
    return null;
  }
  /** A row that may be another PC's message, told from what the core stored with it (never from its text): it came as someone's
   *  message, from no chat on this PC, and not under the name of a member or of the team itself. The core names every remote sender
   *  "<PC> (<person>'s PC, remote)" and gives it no sender chat. Until the store has said whose it is, the row says so. */
  function suspect(node) {
    var m = drawnFrom(node), c = m && m.content;
    if (!c || typeof c !== 'object' || m.position !== 'left' || !(c.teammateMessage || c.teammate_message)) return false;
    if (c.senderConversationId || c.sender_conversation_id) return false;   // it came from a chat on this PC, whatever its name
    var name = String(c.senderName || c.sender_name || '');
    if (/remote\)$/.test(name)) return true;
    return name !== 'team_system' && !members().some(function (x) { return x && x.name === name; });
  }
  /** A message on the side other people's are drawn, of which nothing can be read: it is neither cleared nor given up on. AionUi gives every
   *  message its position. The rows it makes itself (grouped steps, changed files, artifacts) have such an id too, but no position and no
   *  sender: they are no messages. */
  function unread(node) { var at = node.getAttribute('data-message-position'); return at != null && at !== 'right' && !drawnFrom(node); }
  /** how long this row has been in question */
  function inQuestion(c, id) { if (!own(c.since, id)) c.since[id] = Date.now(); return Date.now() - c.since[id]; }
  /** Such a row is marked once a reading of the store didn't have it, or failed, or takes its time. */
  function blind(c, id, row) { return !!c && !looked(c, id) && unread(row) && (inQuestion(c, id) > BLIND_MS || !!own(c.tries, id) || !!own(c.next, id) || !!c.failed); }
  /** was this row's message already read from the store, by either id? */
  function looked(c, id) {
    if (own(c.seen, id)) return true;
    var mid = msgIdOf(document.getElementById('message-' + id));
    return !!mid && !!own(c.seenMsg, mid);
  }
  /** A row the store doesn't know after three tries is left alone, unless it may be another PC's: that one is asked about for as
   *  long as it is on the screen, every few seconds. */
  function giveUp(c, id) {
    var row = document.getElementById('message-' + id);
    if (row && (suspect(row) || unread(row))) { c.next[id] = Date.now() + SUSPECT_MS; c.tries[id] = 0; delete c.askedMid[msgIdOf(row)]; } else c.seen[id] = 1;
  }
  /** Messages are read only when a row is on screen that hasn't been looked at (a row's `federation` is set when it is made and
   *  never changes): the newest page first, then, for an older row, the page around it. What was found is kept by id. */
  function refreshMessages() {
    if (document.hidden) return;
    var vis = visibleSlots();
    members().forEach(function (m) {
      var cid = m.conversation_id;
      if (!cid || !vis[m.slot_id] || P6.remoteOf(m)) return;
      var c = S.msgs[cid] = S.msgs[cid] || { at: 0, fed: {}, seen: {}, tries: {}, byMsg: {}, seenMsg: {}, next: {}, unknownId: {}, askedMid: {}, since: {}, page: null, walk: null, ended: false };
      if (c.busy) return;
      var unknown = rowsIn(vis[m.slot_id]).filter(function (id) { return !looked(c, id) && !(own(c.next, id) > Date.now()); });
      // the newest page while any row hasn't been looked for; the page around an older row only once it has missed there
      var fresh = unknown.filter(function (id) { return !c.tries[id]; });
      // after a miss on the newest page the store gets a moment before the same rows are asked about again
      // rows built from the live stream carry ids the store never had: after a read that found none of the new ones, later new ids wait
      // too, or every reply that streams in would be read for again and again
      if (!unknown.length || Date.now() - c.at < (c.failed || c.dry || (c.missed && !fresh.length) ? MSG_RETRY_MS : 500)) return;
      c.busy = true;
      // one that may be another PC's goes before the rest, and gets the newest page again after each miss
      var open = unknown.filter(function (id) { return suspect(document.getElementById('message-' + id)); });
      var anchor = c.read && !fresh.length && !(open.length && c.anchored) ? open[0] || unknown[0] : null;
      // A row whose id the store never had, and that is no longer on the newest page: first its msg_id is tried (the core stores another
      // PC's message under it), then the chat is read backwards, a page at a time, from the newest page until it turns up or the chat begins.
      var mid = '', back = false;
      if (anchor && own(c.unknownId, anchor)) {
        mid = msgIdOf(document.getElementById('message-' + anchor));
        if (mid && own(c.askedMid, mid)) mid = '';
        back = !mid && !c.ended && !!(c.walk = c.walk || c.page);
        anchor = mid || (back ? c.walk.id : null);
        if (mid) c.askedMid[mid] = 1;
      }
      c.anchored = !!anchor;
      api('GET', '/api/conversations/' + enc(cid) + '/messages?limit=' + MSG_LIMIT + '&content_mode=compact' + (anchor ? '&anchor_message_id=' + enc(anchor) : '')).then(function (d) {
        var list = Array.isArray(d) ? d : (d && (d.messages || d.items)) || [], low = null;
        list.forEach(function (row) {
          if (!row || row.id == null) return;
          var f = row.federation;   // MessageResponse.federation (addendum, UI gap 2): only on remote messages
          var remote = f && typeof f === 'object' && f.peer && typeof f.peer === 'object';
          if (remote) c.fed[String(row.id)] = f;
          c.seen[String(row.id)] = 1;
          var at = when(row.created_at || row.createdAt);
          if (at != null && (!low || at < low.at)) low = { id: String(row.id), at: at };
          if (row.msg_id != null) {
            if (remote) c.byMsg[String(row.msg_id)] = f;
            c.seenMsg[String(row.msg_id)] = 1;
          }
        });
        if (!anchor) c.page = low;
        if (back) { if (!low || low.id === c.walk.id) c.ended = true; else c.walk = low; }
        // a row the store doesn't have yet (or never will) is asked for again a few times, then left alone
        var left = unknown.filter(function (id) { return !looked(c, id); });
        // a miss counts once on the newest page, and after that only for the row that was asked around: rows that are older
        // than the newest page must not be given up on just because newer ones keep arriving
        left.forEach(function (id) {
          if (c.ended && own(c.unknownId, id)) { giveUp(c, id); return; }
          if (anchor ? id !== anchor : c.tries[id]) return;
          c.tries[id] = (c.tries[id] || 0) + 1;
          if (c.tries[id] >= 3) giveUp(c, id);
        });
        c.missed = !anchor && left.length > 0;
        if (!anchor) c.dry = fresh.length > 0 && fresh.every(function (id) { return !looked(c, id); });
        c.read = true; c.failed = false; c.at = Date.now(); c.busy = false;
        applyBadges();
      }, function (e) {
        // some rows on screen have ids the store never had (built from the live stream): asking around one answers 404
        if (back) { if (e.status === 404) c.ended = true; }
        else if (anchor && !mid) {
          if (e.status === 404 && !own(c.unknownId, anchor)) { c.unknownId[anchor] = 1; c.walk = null; c.ended = false; }   // a search of its own
          c.tries[anchor] = e.status === 404 ? 3 : (c.tries[anchor] || 0) + 1;
          if (c.tries[anchor] >= 3) giveUp(c, anchor);
        }
        c.failed = !(anchor && e.status === 404);
        c.at = Date.now(); c.busy = false;
      });
    });
  }

  // ---------------------------------------------------------------- P2: the remote badge
  var CHECKING = 'Remote? \u00b7 checking who sent this', CHECKING_WHY = 'This may have come from another PC. AionDX is reading who sent it; until then, don\u2019t take it for a member of this team or for you.';
  function applyBadges() {
    var vis = visibleSlots();
    members().forEach(function (m) {
      var scope = vis[m.slot_id], c = m.conversation_id && S.msgs[m.conversation_id];
      if (!scope || P6.remoteOf(m)) return;
      var live = !!c && Object.keys(c.byMsg).length > 0;
      rowsIn(scope).forEach(function (rid) {
        var row = document.getElementById('message-' + rid), f = c ? own(c.fed, rid) : undefined;
        if (!row) return;
        // a row from the live stream: matched by msg_id, and only on the side other people's messages are drawn
        if (!f && live && row.getAttribute('data-message-position') !== 'right') f = own(c.byMsg, msgIdOf(row));
        var have = row.querySelector(':scope .aiondx-fedt-badge'), text, title;
        if (f) {
          var waits = S.on ? waitingText(f.msgId) : '';
          text = 'Remote \u00b7 from ' + whose(f.peer) + (waits ? ' \u00b7 ' + waits : '');
          title = 'Sent through federation from ' + whose(f.peer) + ' (PC ' + clean(f.peer.instanceId, 40) + '). The name is as that PC states it.';
        } else if (suspect(row) || blind(c, rid, row)) {
          var said = !!c && (looked(c, rid) || (c.ended && !!own(c.unknownId, rid)));   // the store has it and names nobody: it stays marked if the core drew it as remote
          var m0 = drawnFrom(row), from = (m0 && m0.content) || {}, asRemote = /remote\)$/.test(String(from.senderName || from.sender_name || ''));
          // The core names every sender on another PC "..., remote)": a message that can be read and has no such name isn't called into question
          // for longer than this, also when the store can't be read. One that can't be read keeps its mark until the store has it.
          if (m0 && !asRemote && (said || (c && inQuestion(c, rid) > CHECK_MS))) { if (have) have.parentNode.removeChild(have); return; }
          said = said && !!m0;
          text = said ? 'Remote \u00b7 from a PC that could not be named' : CHECKING;
          title = said ? 'This came from another PC, but not which one was stored.' : CHECKING_WHY;
        } else { if (have) have.parentNode.removeChild(have); return; }
        if (have && have.textContent === text) return;
        if (have) have.parentNode.removeChild(have);
        var b = tid(el('div', 'aiondx-fedt-badge' + (f ? '' : ' aiondx-fedt-badge--open'), text), f ? 'fed-remote-badge' : 'fed-remote-checking');
        b.title = title;
        if (f) b.setAttribute('data-instance', clean(f.peer.instanceId, 64));
        var inner = row.firstElementChild || row;
        inner.insertBefore(b, inner.firstChild);
        if (f) row.setAttribute('data-aiondx-fed', clean(f.msgId, 64));
      });
    });
  }

  // ---------------------------------------------------------------- P6: the proxy slot chip on its column or tab
  function applyChips() {
    var want = {};
    remoteMembers().forEach(function (m) {
      want[m.slotId] = { text: 'Hosted on ' + whose(m.peer) + ' \u00b7 ' + (own(P6.STATES, m.state) || clean(m.state, 20) || 'Unknown'), tone: own(P6.TONE, m.state) || 'off', state: m.state };
    });
    Object.keys(want).forEach(function (slot) {
      var w = want[slot];
      var hosts = [];
      var col = document.querySelector('[data-slot-id="' + cssEsc(slot) + '"]');
      if (col) hosts.push([col, 'col']);
      var tab = document.querySelector('[data-testid="team-tab-' + cssEsc(slot) + '"]');
      if (tab) hosts.push([tab, 'tab']);
      hosts.forEach(function (h) {
        var c = h[0].querySelector(':scope > .aiondx-fedt-host');
        var tab = h[1] === 'tab';
        if (!c) { c = tid(el('span', 'aiondx-fedt-host aiondx-fedt-host--' + h[1]), (tab ? 'fed-remote-tabdot-' : 'fed-remote-chip-') + slot); h[0].appendChild(c); }
        c.className = 'aiondx-fedt-host aiondx-fedt-host--' + h[1] + ' aiondx-fedt-chip--' + w.tone;
        if (!tab && c.textContent !== w.text) c.textContent = w.text;
        c.setAttribute('data-state', w.state);
        var title = w.text;
        if (c.title !== title) c.title = title;
        if (tab) c.setAttribute('aria-label', w.text);
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.aiondx-fedt-host'), function (c) {
      var host = c.parentNode, slot = host && (host.getAttribute('data-slot-id') || String(host.getAttribute('data-testid') || '').replace(/^team-tab-/, ''));
      if (!want[slot]) c.parentNode.removeChild(c);
    });
  }
  function shortId(id) { id = clean(id, 200); return id.length > 12 ? id.slice(0, 6) + '\u2026' + id.slice(-4) : id; }
  function cssEsc(s) { return window.CSS && CSS.escape ? CSS.escape(String(s)) : String(s).replace(/["\\]/g, '\\$&'); }

  // ---------------------------------------------------------------- mode and model of an agent that works for a team on another PC
  // The core refuses any other mode or model than the accepted one (409 HOSTED_MODE), so AionUi's mode picker doesn't open in such a
  // chat and says why. The press is stopped before AionUi sees it; the picker itself stays AionUi's. The model shares its menu with the
  // effort, which can be changed, so that menu opens and only its model part is off.
  var FIXED_WHY = 'This agent works for a team on another PC, so it stays in the mode you accepted it in.';
  var FIXED_MODEL = 'This agent works for a team on another PC, so it stays on the model you accepted it with.';
  var MODELS = '[data-testid="acp-model-selector"],[data-testid="chat-model-selector"],[data-testid="aionrs-model-selector"]';
  /** whether a picker is such an agent's: by its column, or in the single view (no columns) the member in front */
  function fixedPicker(p) {
    var col = p.closest('[data-slot-id]');
    var slot = col ? col.getAttribute('data-slot-id') : document.querySelector('[data-slot-id]') ? null : Object.keys(visibleSlots())[0];
    return !!S.teamId && slot != null && !!own(S.fixed, slot);
  }
  function applyFixed() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-testid="mode-selector"]'), function (p) {
      var on = fixedPicker(p), b = p.querySelector('button');
      if (on === p.hasAttribute('data-aiondx-fixed') && (!on || !b || b.getAttribute('aria-disabled') === 'true')) return;
      if (on) p.setAttribute('data-aiondx-fixed', FIXED_WHY); else p.removeAttribute('data-aiondx-fixed');
      if (!b) return;
      if (on) { b.setAttribute('aria-disabled', 'true'); b.setAttribute('aria-description', FIXED_WHY); } else { b.removeAttribute('aria-disabled'); b.removeAttribute('aria-description'); }
    });
  }
  /** AionUi's menu (AcpModelSelector, AionrsModelSelector) has the submenus Model and Effort, in this order, or only the models. */
  function modelsOff(menu) {
    var heads = menu.querySelectorAll('.arco-dropdown-menu-pop-header'), off = heads.length ? [heads[0]] : menu.querySelectorAll('.arco-dropdown-menu-item');
    if (!off.length || menu.querySelector('.aiondx-fedt-fixedmodel')) return;
    ensureStyle();
    Array.prototype.forEach.call(off, function (x) { x.setAttribute('data-aiondx-off', ''); x.setAttribute('aria-disabled', 'true'); });
    menu.appendChild(tid(el('div', 'aiondx-fedt-fixedmodel', FIXED_MODEL), 'fed-model-fixed'));
  }
  var menuWatch = null;
  function endMenuWatch() { if (menuWatch) menuWatch.disconnect(); menuWatch = null; }
  function modelsOn() {
    endMenuWatch();
    drop('.aiondx-fedt-fixedmodel');
    Array.prototype.forEach.call(document.querySelectorAll('[data-aiondx-off]'), function (x) { x.removeAttribute('data-aiondx-off'); x.removeAttribute('aria-disabled'); });
  }
  /** AionUi's own open menus. Each stands in a span.arco-dropdown at the end of the page; AionDX's menus don't. */
  function openMenus() {
    return Array.prototype.filter.call(document.querySelectorAll('.arco-dropdown .arco-dropdown-menu'), function (m) { return m.getClientRects().length && getComputedStyle(m).visibility !== 'hidden'; });
  }
  /** the menu a press on such an agent's model button opens: one that wasn't open before, as another can still be closing */
  function watchModelMenu() {
    endMenuWatch();
    var before = openMenus();
    var seen = menuWatch = new MutationObserver(function () {
      var menu = openMenus().filter(function (m) { return before.indexOf(m) === -1; })[0];
      if (menu) { seen.disconnect(); modelsOff(menu); }
    });
    seen.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
    setTimeout(function () { seen.disconnect(); }, 1000);
  }
  var whyTimer = null;
  function hideWhy() { clearTimeout(whyTimer); var w = document.getElementById('aiondx-fedt-why'); if (w) w.parentNode.removeChild(w); }
  function showWhy(p, text) {
    hideWhy();
    text = text || FIXED_WHY;
    ensureStyle();
    var w = tid(el('div', 'aiondx-fedt-why', text), 'fed-mode-fixed');
    w.id = 'aiondx-fedt-why';
    w.setAttribute('role', 'status');
    document.body.appendChild(w);
    var r = p ? p.getBoundingClientRect() : { left: innerWidth / 2 - 160, top: 0, bottom: 40 }, mine = w.getBoundingClientRect();
    w.style.left = Math.max(8, Math.min(r.left, innerWidth - mine.width - 8)) + 'px';
    w.style.top = (r.top - mine.height - 8 > 8 ? r.top - mine.height - 8 : r.bottom + 8) + 'px';
    whyTimer = setTimeout(hideWhy, Math.max(6000, text.length * 60));
  }
  // Wherever else such a chat is open, the core's refusal says it: every way this window sets a mode or a model goes through here,
  // and so does the yes to an agent that asks to leave its plan mode. The refusal
  // itself goes on to AionUi, which then keeps showing the accepted one; its own "failed" notice gives way to the core's sentence.
  var SETS_MODE = /\/api\/(?:teams\/[^/?#]+\/(?:session-mode|agents\/[^/?#]+\/model)|(?:teams\/[^/?#]+\/)?conversations\/[^/?#]+(?:\/config-options\/[^/?#]+|\/confirmations\/[^/?#]+\/confirm)?)(?:[?#]|$)/;
  var lastPicker = null;
  function refusedMode(said) {
    var seen = new MutationObserver(function (list) {
      list.forEach(function (x) {
        Array.prototype.forEach.call(x.addedNodes, function (n) {
          var e = n.nodeType !== 1 ? null : n.matches('.arco-message-error') ? n : n.querySelector('.arco-message-error');
          if (e) { seen.disconnect(); e.style.display = 'none'; }
        });
      });
    });
    seen.observe(document.body, { childList: true, subtree: true });
    setTimeout(function () { seen.disconnect(); }, 500);
    showWhy(pressedPicker(), said);
  }
  function pressedPicker() { return lastPicker && lastPicker.isConnected ? lastPicker : document.querySelector('[data-testid="mode-selector"]'); }
  // A mode set for a whole team: AionUi drops the answer, a refusal too. The core names the members that keep their own mode, and those that
  // didn't take the new one. (Settings > Federation shows its answer itself, and says so in the request.)
  var TEAM_MODE = /\/api\/teams\/[^/?#]+\/session-mode(?:[?#]|$)/;
  function teamSwitched(ok, j) {
    if (!ok) { var said = clean(j && j.error, 1500); if (said) showWhy(pressedPicker(), said); return; }
    var kept = j && j.data && j.data.kept_own_mode;
    var names = Array.isArray(kept) ? kept.map(function (n) { return clean(n, 80); }).filter(Boolean) : [];
    if (!names.length) return;
    var last = names.pop();
    showWhy(pressedPicker(), (names.length ? names.join(', ') + ' and ' + last + ' keep the modes' : last + ' keeps the mode') + ' you picked for ' + (names.length ? 'them' : 'it')
      + '. Nothing more is allowed there without asking than in the team\u2019s new mode.');
  }
  var fetchBefore = window.fetch;
  window.fetch = function (input, init) {
    var sent = fetchBefore.apply(this, arguments);
    var method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    var url = String(input && input.url ? input.url : input);
    if (method === 'GET' || !SETS_MODE.test(url)) return sent;
    var team = method === 'POST' && TEAM_MODE.test(url) && !(init && init.aiondxSaysItself);
    return sent.then(function (r) {
      if (r.status !== 409 && !team) return r;
      return r.clone().json().then(function (j) {
        if (r.status === 409 && j && j.code === 'HOSTED_MODE') refusedMode(clean(j.error, 1000)); else if (team) teamSwitched(r.ok, j);
        return r;
      }).catch(function () { return r; });
    });
  };
  ['pointerdown', 'mousedown', 'click', 'keydown'].forEach(function (k) {
    document.addEventListener(k, function (ev) {
      if (k === 'keydown' && ev.key !== 'Enter' && ev.key !== ' ' && ev.key !== 'ArrowDown') { if (ev.key === 'Escape') hideWhy(); return; }
      var m = ev.target && ev.target.closest && ev.target.closest(MODELS);
      if (m) { lastPicker = m; if (k === 'click' || k === 'keydown') { if (fixedPicker(m)) watchModelMenu(); else modelsOn(); } }
      var p = ev.target && ev.target.closest && ev.target.closest('[data-testid="mode-selector"]');
      if (p) lastPicker = p;
      if (!p || !fixedPicker(p)) { if (k === 'mousedown') hideWhy(); return; }
      ev.preventDefault(); ev.stopImmediatePropagation();
      if (k === 'click' || k === 'keydown') showWhy(p);
    }, true);
  });

  // ---------------------------------------------------------------- the strip: handoffs and remote members
  function stripAnchor() {
    var bar = document.querySelector('[data-testid="team-tab-bar"]');
    if (bar && bar.parentNode) return { parent: bar.parentNode, before: bar };
    var col = document.querySelector('[data-slot-id]');
    var scroller = col && col.parentNode, box = scroller && scroller.parentNode;
    if (box && box.parentNode) return { parent: box.parentNode, before: box };
    return null;
  }
  function ensureStrip() {
    var a = stripAnchor();
    var s = document.getElementById('aiondx-fedt-strip');
    if (!a) { if (s) s.parentNode.removeChild(s); return null; }
    if (!s) {
      s = tid(el('div', 'aiondx-fedt-strip'), 'fed-team-strip');
      s.id = 'aiondx-fedt-strip';
      S.sig = '';
      var head = el('div', 'aiondx-fedt-head');
      var tog = tid(el('button', 'aiondx-fedt-toggle'), 'fed-team-toggle');
      tog.type = 'button';
      tog.addEventListener('click', function (ev) { ev.preventDefault(); S.open = !S.open; S.sig = ''; paint(); });
      head.appendChild(tog);
      head.appendChild(el('span', 'aiondx-fedt-sum'));
      var add = tid(button('Add a member from another PC', null, function () { openAdd(); }), 'fed-add-remote');
      add.classList.add('aiondx-fedt-add');
      head.appendChild(add);
      s.appendChild(head);
      s.appendChild(el('div', 'aiondx-fedt-note'));
      s.appendChild(el('div', 'aiondx-fedt-body'));
      new ResizeObserver(settleQuestions).observe(s);   // a note that comes or goes moves the rows
    }
    if (s.parentNode !== a.parent || s.nextSibling !== a.before) a.parent.insertBefore(s, a.before);
    return s;
  }
  function drop(sel) { Array.prototype.forEach.call(document.querySelectorAll(sel), function (n) { n.parentNode.removeChild(n); }); }
  /** the strip, the hosted chips and the dialog: what works only while federation is on */
  function removeParts() { drop('#aiondx-fedt-strip,.aiondx-fedt-host'); closeDialog(); }
  function removeAll() { removeParts(); drop('.aiondx-fedt-badge'); S.fixed = {}; applyFixed(); }
  function paint() {
    if (!S.teamId || !S.marks) return;
    applyBadges();
    applyFixed();
    if (!S.on) return;
    var s = ensureStrip();
    applyChips();
    if (!s) return;
    s.querySelector('.aiondx-fedt-add').style.display = S.shared ? '' : 'none';
    s.hidden = !!S.lost;   // nothing can be read: no strip, rather than one that says there is nothing
    if (S.lost) return;
    var open = S.handoffs.filter(function (h) { return HANDOFF.OPEN[h.state]; }).length;
    var rm = S.shared ? S.seats : [];
    var waiting = (S.inbound || []).filter(function (x) { return x && (x.waiting || x.failing); });
    var sig = JSON.stringify([S.open, S.note, S.confirm, Object.keys(S.busy), S.handoffsErr, S.handoffs, waiting.map(steady), S.shared, rm, Object.keys(S.fixed), remoteMembers(), Math.floor(Date.now() / 60000)]);
    if (sig === S.sig) return;
    S.sig = sig;
    var tog = s.querySelector('.aiondx-fedt-toggle');
    tog.textContent = (S.open ? '\u25be ' : '\u25b8 ') + 'Federation';
    tog.setAttribute('aria-expanded', S.open ? 'true' : 'false');
    var parts = [S.handoffs.length + ' handoff' + (S.handoffs.length === 1 ? '' : 's') + (open ? ' (' + open + ' open)' : '')];
    if (rm.length) parts.push(rm.length + ' member' + (rm.length === 1 ? '' : 's') + ' on other PCs');
    if (waiting.length) parts.push(waiting.length + ' waiting');
    s.querySelector('.aiondx-fedt-sum').textContent = parts.join(' \u00b7 ');
    var noteEl = s.querySelector('.aiondx-fedt-note');
    noteEl.textContent = S.note; noteEl.hidden = !S.note;
    var body = s.querySelector('.aiondx-fedt-body');
    body.hidden = !S.open;
    body.textContent = '';
    if (!S.open) { settleQuestions(); return; }
    if (waiting.length) {
      body.appendChild(el('div', 'aiondx-fedt-title', 'Waiting mail'));
      waiting.forEach(function (x) { body.appendChild(inboundRow(x)); });
    }
    body.appendChild(el('div', 'aiondx-fedt-title', 'Handoffs'));
    if (S.handoffsErr) body.appendChild(el('div', 'aiondx-fedt-err', 'Handoffs could not be read: ' + clean(S.handoffsErr, 160)));
    else if (!S.handoffs.length) body.appendChild(el('div', 'aiondx-fedt-empty', 'No handoffs for this team.'));
    S.handoffs.forEach(function (h) { body.appendChild(handoffRow(h)); });
    if (!S.shared) { settleQuestions(); return; }
    body.appendChild(el('div', 'aiondx-fedt-title', 'Members on other PCs'));
    if (!rm.length) body.appendChild(el('div', 'aiondx-fedt-empty', 'None. "Add a member from another PC" asks a paired PC to run one for this team.'));
    rm.forEach(function (m) { body.appendChild(remoteRow(m)); });
    settleQuestions();
  }
  /** A row for the comparison that decides about drawing: without the time when the core looks again, which isn't shown and moves every few seconds. */
  function steady(x) { return x.failing ? Object.assign({}, x, { failing: [x.failing.why, x.failing.endsAt] }) : x; }
  function inboundRow(x) {
    var r = tid(el('div', 'aiondx-fedt-row'), 'fed-inbound-' + clean(x.msgId, 64));
    r.appendChild(el('span', 'aiondx-fedt-dir', '\u2199 ' + (x.kind === 'order' ? 'An order from ' : 'From ') + whose(x.peer)));
    if (when(x.receivedAt) != null) r.appendChild(el('span', 'aiondx-fedt-meta', 'received ' + rel(x.receivedAt)));
    var failing = x.failing && typeof x.failing === 'object' ? x.failing : null;
    // by the row itself: two PCs can use the same message id
    var holds = x.waiting ? own(INBOUND.WAITING, String(x.waiting)) : '';
    if (x.waiting || !failing) r.appendChild(chip('waiting' + (holds ? ': ' + holds : ''), 'wait'));
    if (failing) {
      var why = own(INBOUND.WHY, String(failing.why)), ends = when(failing.endsAt), now = Date.now();
      // one that can't be dropped may be with an agent again, or the core can't tell just now: what failed is a try before
      var again = x.refusable === false;
      r.appendChild(chip((again ? 'failed before' : 'failed') + (why ? ': ' + why : ''), again ? 'wait' : 'bad'));
      // no time for the next try: `nextTryAt` is when the core looks again, and one that is queued starts as soon as its agent is free
      var plan = again ? 'It can\'t be dropped right now.' : ends > now ? 'Given up ' + rel(ends) + ' if it hasn\'t worked by then.' : '';
      if (plan) r.appendChild(el('span', 'aiondx-fedt-meta', plan));
    }
    // an agent hosted here keeps its accepted mode: no switch and no permission lets this mail through
    if (x.waiting === 'member_unguarded') r.appendChild(el('span', 'aiondx-fedt-meta', 'It waits while that member is in the team. If nobody takes it up in time, it is dropped. For a message that is after 24 hours, and its sender is told.'));
    if (x.waiting === 'bypass') r.appendChild(el('span', 'aiondx-fedt-meta', Object.keys(S.fixed).length ? 'It waits. The agent here stays in the mode you accepted it in, so there is nothing to switch.' : 'Switch this team to a mode that asks first, or allow it under Settings \u203a Federation \u203a their permissions.'));
    if (x.waiting === 'mode_not_confirmed') r.appendChild(el('span', 'aiondx-fedt-meta', 'It waits, and is passed on once the agent confirms that it runs in the mode you accepted.'));
    if (x.waiting === 'quiet') r.appendChild(el('span', 'aiondx-fedt-meta', 'It is passed on when quiet is turned off for the lead.'));
    var k = own(INBOUND.KINDS, String(x.kind)), from = x.peer && peerKey(x.peer.personId, x.peer.instanceId);
    if (k && from && x.refusable === true) {
      // the sender chose the id, so it names one message only together with who sent it
      r.appendChild(confirmable('i:' + from + '\n' + x.msgId, k.label, k.ask, k.yes, 'Keep it', 'fed-inbound-refuse', function () {
        return api('POST', INBOUND.refuse, { teamId: x.teamId, personId: x.peer.personId, instanceId: x.peer.instanceId, msgId: x.msgId });
      }, function (a) { return (a && /^(refused|busy|gone)$/.test(a.state) && own(k, a.state)) || UNSURE; }, k.failed, refreshInbound));
    }
    return r;
  }
  function handoffRow(h) {
    var r = tid(el('div', 'aiondx-fedt-row'), 'fed-handoff-' + clean(h.handoffId, 64));
    var out = h.direction === 'out';
    r.appendChild(el('span', 'aiondx-fedt-dir', out ? '\u2197 To ' + whose(h.peer) : '\u2199 From ' + whose(h.peer)));
    r.appendChild(el('span', 'aiondx-fedt-what', clean(h.title, 160) || '(no title)'));
    var st = String(h.state || '');
    r.appendChild(tid(chip(HANDOFF.STATES[st] || clean(st, 20) || '?', HANDOFF.TONE[st]), 'fed-handoff-state'));
    var meta = [];
    if (h.serviceTeam) meta.push('service team');
    if (HANDOFF.OPEN[st] && when(h.deadline) != null) meta.push('due ' + rel(h.deadline));
    if (h.resultBytes != null && kib(h.resultBytes)) meta.push('result ' + kib(h.resultBytes));
    if (meta.length) r.appendChild(el('span', 'aiondx-fedt-meta', meta.join(' \u00b7 ')));
    if (HANDOFF.OPEN[st]) {
      r.appendChild(confirmable('h:' + h.handoffId, 'Cancel', 'Cancel this handoff?', 'Cancel it', 'Keep it', 'fed-handoff-cancel', function () {
        return api('POST', HANDOFF.cancel(h.handoffId), {});
      }, 'The handoff was cancelled.', 'Not cancelled: ', refreshHandoffs));
    }
    return r;
  }
  /** for a request that got no answer, or none this page knows: the core may have done it */
  var UNSURE = 'No clear answer came, so it may or may not have been done. The list is read again.';
  /** A button that asks once more before it does anything. What is being asked, and what is on its way, live in S, so a poll that
   *  redraws the row keeps them. `done` is what the note says then, or makes it from the answer. The answer can come to lie where the first
   *  button was, so it isn't taken for a moment after the question is there or has moved, and neither is the second click of a double-click. */
  var questionPlaces = null;
  function questions() {
    return questionPlaces || (questionPlaces = window.__aionDx.placesOf(function () { return document.querySelectorAll('.aiondx-fedt-act[data-asks]'); }, 'data-asks'));
  }
  function settleQuestions() { if (questionPlaces || S.confirm) questions().settle(); }
  function confirmable(key, label, question, yes, no, testid, run, done, failed, after) {
    var box = el('span', 'aiondx-fedt-act');
    function redraw() { S.sig = ''; paint(); }
    if (S.confirm !== key && !own(S.busy, key)) {
      box.appendChild(tid(button(label, null, function () { S.confirm = key; redraw(); }), testid));
      return box;
    }
    box.setAttribute('data-asks', key);
    box.appendChild(el('span', 'aiondx-fedt-ask', question));
    var go = tid(button(yes, 'danger', function (ev) {
      if ((ev && ev.detail > 1) || questions().early(key)) return;
      var team = S.teamId;
      S.busy[key] = true; redraw();
      // an answer that comes after another team was opened says nothing there
      run().then(function (answer) {
        delete S.busy[key];
        if (S.teamId !== team) return;
        if (S.confirm === key) S.confirm = null;
        S.note = typeof done === 'function' ? done(answer) : done; redraw(); after(true);
      }, function (e) {
        delete S.busy[key];
        if (S.teamId !== team) return;
        if (S.confirm === key) S.confirm = null;
        S.note = e.unanswered ? UNSURE : failed + clean(e.message, 160); redraw();
        if (!S.lost) after(true);   // while the core is away the tick reads everything again, once it's back
      });
    }), testid + '-yes');
    go.disabled = !!own(S.busy, key);
    box.appendChild(go);
    var keep = tid(button(no, null, function () { S.confirm = null; redraw(); }), testid + '-no');
    keep.disabled = go.disabled;
    box.appendChild(keep);
    return box;
  }
  /** one member on another PC, or one asked for: `m` is its row of GET remote-members */
  function remoteRow(m) {
    var st = String(m.state || ''), name = clean(m.name, 40) || 'this member', teamId = S.teamId;
    var r = tid(el('div', 'aiondx-fedt-row'), 'fed-remote-' + clean(m.seatId, 64));
    r.appendChild(el('span', 'aiondx-fedt-what', clean(m.name, 60) || '(no name)'));
    r.appendChild(el('span', 'aiondx-fedt-dir', 'hosted on ' + whose(m.peer)));
    r.appendChild(chip(own(P6.STATES, st) || clean(st, 20) || '?', own(P6.TONE, st)));
    if (m.code) r.appendChild(el('span', 'aiondx-fedt-meta', clean(m.code, 40)));
    // a request is taken back by its seat; a member is taken out of the team by its slot, and only the slot that is this very seat's
    var slot = remoteMembers().filter(function (x) { return x.seatId === m.seatId && peerKey(x.peer.personId, x.peer.instanceId) === peerKey(m.peer.personId, m.peer.instanceId); })[0];
    var gone = st === 'requested' ? P6.cancelRoute(teamId, m.seatId) : slot ? P6.removeRoute(teamId, slot.slotId) : null;
    if (gone) {
      r.appendChild(confirmable('m:' + m.seatId, st === 'requested' ? 'Cancel' : 'Remove', st === 'requested' ? 'Take back the request for ' + name + '?' : 'Remove ' + name + ' from the team?', st === 'requested' ? 'Take it back' : 'Remove', 'Keep', 'fed-remote-remove',
        function () { return api('DELETE', gone); },
        st === 'requested' ? 'The request was taken back.' : (clean(m.name, 40) || 'The member') + ' was removed.', 'Not removed: ', function (force) { refreshTeam(force); refreshSeats(force); }));
    }
    return r;
  }

  // ---------------------------------------------------------------- P6: the "Add a member from another PC" dialog
  function closeDialog() { var d = document.getElementById('aiondx-fedt-dialog'); if (d) d.parentNode.removeChild(d); }
  function field(label, control) { var w = el('label', 'aiondx-fedt-field'); w.appendChild(el('span', null, label)); w.appendChild(control); return w; }
  function openAdd() {
    closeDialog();
    var teamId = S.teamId;
    var bd = tid(el('div', 'aiondx-fedt-backdrop'), 'fed-add-dialog');
    bd.id = 'aiondx-fedt-dialog';
    var d = el('div', 'aiondx-fedt-dialog');
    d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true');
    bd.appendChild(d);
    d.appendChild(el('div', 'aiondx-fedt-dtitle', 'Add a member from another PC'));
    d.appendChild(el('div', 'aiondx-fedt-dhint', 'The other PC runs the member on its own account, model and folder, after its owner accepts. Until then it shows as Requested. ' +
      'This team\u2019s lead stays on this PC.'));
    var peer = tid(el('select'), 'fed-add-peer');
    peer.appendChild(option('Loading paired PCs\u2026', ''));
    var name = tid(el('input'), 'fed-add-name'); name.maxLength = 60; name.placeholder = 'Reviewer';
    var backend = tid(el('select'), 'fed-add-backend');
    P6.BACKENDS.forEach(function (b) { backend.appendChild(option(b[1], b[0])); });
    var model = tid(el('input'), 'fed-add-model'); model.maxLength = 120; model.placeholder = 'Their choice';
    d.appendChild(field('PC', peer));
    d.appendChild(field('Name', name));
    d.appendChild(field('Agent wanted (a request; they choose)', backend));
    d.appendChild(field('Model wanted (optional)', model));
    var err = tid(el('div', 'aiondx-fedt-err'), 'fed-add-error'); err.hidden = true;
    d.appendChild(err);
    var acts = el('div', 'aiondx-fedt-dacts');
    var offered = {};   // the option's value -> exactly whose PC it is
    var send = tid(button('Ask that PC', 'primary', function () {
      var f = { peer: own(offered, peer.value), name: name.value.trim(), backend: backend.value, model: model.value.trim() };
      if (!f.peer) { err.textContent = 'Pick a PC.'; err.hidden = false; return; }
      if (!f.name) { err.textContent = 'Give the member a name.'; err.hidden = false; return; }
      send.disabled = true;
      var pick = peer.options[peer.selectedIndex], asked = pick ? pick.textContent : 'that PC';
      api('POST', P6.addRoute(teamId), P6.addBody(f)).then(function () {
        if (bd.isConnected) bd.remove();
        if (S.teamId !== teamId) return;
        S.note = 'Asked ' + asked + ' to run ' + f.name + '. It shows as Requested until that PC\u2019s owner accepts.';
        refreshSeats(true); S.sig = ''; paint();
      }, function (e) {
        if (bd.isConnected) { send.disabled = false; err.textContent = 'Not sent: ' + clean(e.message, 160); err.hidden = false; return; }
        if (S.teamId !== teamId) return;
        S.note = 'Not sent to ' + asked + ': ' + clean(e.message, 160); S.sig = ''; paint();
      });
    }), 'fed-add-send');
    acts.appendChild(tid(button('Cancel', null, closeDialog), 'fed-add-cancel'));
    acts.appendChild(send);
    d.appendChild(acts);
    bd.addEventListener('mousedown', function (ev) { if (ev.target === bd) closeDialog(); });
    bd.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') { ev.stopPropagation(); closeDialog(); } });
    document.body.appendChild(bd);
    api('GET', BASE + '/peers').then(function (list) {
      peer.textContent = '';
      var ok = (Array.isArray(list) ? list : []).filter(function (p) { return p && p.status === 'active' && !p.blocked; });
      if (!ok.length) { peer.appendChild(option('No paired PC can take one (pair one in Settings > Federation)', '')); send.disabled = true; return; }
      var names = ok.map(whose);   // two that read the same are told apart by their ids
      ok.forEach(function (p, n) {
        if (!p.personId || !p.instanceId) return;   // nobody can be asked without saying exactly who
        offered['pc' + n] = { personId: String(p.personId), instanceId: String(p.instanceId) };
        var o = option(names[n] + (names.filter(function (x) { return x === names[n]; }).length > 1 ? ' (PC ' + shortId(p.instanceId) + ', person ' + shortId(p.personId) + ')' : ''), 'pc' + n);
        o.setAttribute('data-instance-id', String(p.instanceId));
        o.setAttribute('data-person-id', String(p.personId));
        peer.appendChild(o);
      });
      name.focus();
    }, function (e) { peer.textContent = ''; peer.appendChild(option('Paired PCs could not be read', '')); err.textContent = clean(e.message, 160); err.hidden = false; send.disabled = true; });
  }

  // ---------------------------------------------------------------- style
  function ensureStyle() {
    if (document.getElementById('aiondx-fedt-style')) return;
    var s = document.createElement('style');
    s.id = 'aiondx-fedt-style';
    s.textContent = [
      '.aiondx-fedt-strip [hidden],.aiondx-fedt-dialog [hidden]{display:none !important}',
      '.aiondx-fedt-strip{flex:0 0 auto;padding:4px 12px;border-bottom:1px solid var(--color-border-2,var(--border-base));background:var(--color-bg-2);font-size:12px;color:var(--color-text-2)}',
      '.aiondx-fedt-head{display:flex;align-items:center;gap:10px;min-height:26px}',
      '.aiondx-fedt-toggle{border:0;background:none;padding:0;font:inherit;font-weight:600;color:var(--color-text-1);cursor:pointer}',
      '.aiondx-fedt-sum{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--color-text-3)}',
      '.aiondx-fedt-note{padding:2px 0 4px;color:var(--color-text-2)}',
      '.aiondx-fedt-body{padding:2px 0 6px;max-height:40vh;overflow:auto}',
      '.aiondx-fedt-title{margin:6px 0 2px;font-weight:600;color:var(--color-text-1)}',
      '.aiondx-fedt-row{display:flex;align-items:center;gap:8px;padding:3px 0;flex-wrap:wrap}',
      '.aiondx-fedt-dir{color:var(--color-text-3);white-space:nowrap}',
      '.aiondx-fedt-what{color:var(--color-text-1);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:46ch}',
      '.aiondx-fedt-meta{color:var(--color-text-3)}',
      '.aiondx-fedt-act{display:inline-flex;align-items:center;gap:6px;margin-left:auto}',
      '.aiondx-fedt-empty{color:var(--color-text-3);padding:2px 0}',
      '[data-aiondx-off]{opacity:.45;pointer-events:none}',
      '.aiondx-fedt-fixedmodel{max-width:240px;padding:6px 12px;font-size:12px;line-height:18px;color:var(--color-text-2);white-space:normal}',
      '.aiondx-fedt-why{position:fixed;z-index:1200;max-width:320px;padding:6px 10px;border-radius:6px;font-size:12px;line-height:18px;background:var(--color-bg-5,#fff);color:var(--color-text-1);border:1px solid var(--color-border-2);box-shadow:0 4px 12px rgba(0,0,0,.16)}',
      '[data-testid="mode-selector"][data-aiondx-fixed] button{opacity:.55 !important;cursor:not-allowed !important}',
      '.aiondx-fedt-err{color:rgb(var(--danger-6));padding:2px 0}',
      '.aiondx-fedt-chip,.aiondx-fedt-host{display:inline-block;padding:0 7px;border-radius:999px;font-size:11px;line-height:18px;white-space:nowrap;background:var(--color-fill-2);color:var(--color-text-2)}',
      '.aiondx-fedt-chip--ok{background:rgba(var(--success-6),.14);color:rgb(var(--success-6))}',
      '.aiondx-fedt-chip--wait{background:rgba(var(--warning-6),.16);color:rgb(var(--warning-6))}',
      '.aiondx-fedt-chip--bad{background:rgba(var(--danger-6),.14);color:rgb(var(--danger-6))}',
      '.aiondx-fedt-host--col{position:absolute;top:44px;right:12px;z-index:5;max-width:60%;overflow:hidden;text-overflow:ellipsis;box-shadow:0 1px 2px rgba(0,0,0,.08)}',
      '.aiondx-fedt-host--tab{flex:0 0 auto;width:8px;height:8px;margin-left:6px;padding:0;border-radius:50%;background:var(--color-text-3);align-self:center}',
      '.aiondx-fedt-host--tab.aiondx-fedt-chip--ok{background:rgb(var(--success-6))}',
      '.aiondx-fedt-host--tab.aiondx-fedt-chip--wait{background:rgb(var(--warning-6))}',
      '.aiondx-fedt-host--tab.aiondx-fedt-chip--bad{background:rgb(var(--danger-6))}',
      '.aiondx-fedt-badge{align-self:flex-start;margin:0 0 4px;padding:1px 8px;border-radius:999px;font-size:11px;line-height:18px;background:rgba(var(--primary-6),.12);color:rgb(var(--primary-6));max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.aiondx-fedt-badge--open{background:rgba(var(--warning-6),.16);color:rgb(var(--warning-6))}',
      '.aiondx-fedt-backdrop{position:fixed;inset:0;z-index:1100;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center}',
      '.aiondx-fedt-dialog{width:420px;max-width:calc(100vw - 32px);padding:18px 20px;border-radius:12px;background:var(--color-bg-2);color:var(--color-text-1);box-shadow:0 8px 30px rgba(0,0,0,.25);font-size:13px}',
      '.aiondx-fedt-dtitle{font-size:16px;font-weight:600;margin-bottom:6px}',
      '.aiondx-fedt-dhint{font-size:12px;color:var(--color-text-3);margin-bottom:10px}',
      '.aiondx-fedt-field{display:flex;flex-direction:column;gap:3px;margin:8px 0}',
      '.aiondx-fedt-field span{font-size:12px;color:var(--color-text-2)}',
      '.aiondx-fedt-field input,.aiondx-fedt-field select{height:30px;padding:0 8px;border-radius:6px;border:1px solid var(--color-border-2);background:var(--color-bg-1);color:var(--color-text-1);font:inherit}',
      '.aiondx-fedt-dacts{display:flex;justify-content:flex-end;gap:8px;margin-top:14px}'
    ].join('\n');
    document.head.appendChild(s);
  }

  // ---------------------------------------------------------------- the tick
  function tick() {
    var id = route();
    if (id !== S.teamId) {
      removeAll();
      hideWhy();   // only here: a PC without a federation shows what a team's switch says too, and there every tick clears the rest
      closeDialog();
      S.teamId = id; S.team = null; S.handoffs = []; S.handoffsErr = null; S.msgs = {}; S.sig = ''; S.note = ''; S.open = false; S.confirm = null; S.busy = {};
      S.teamAt = 0; S.handoffsAt = 0; S.peersAt = 0; S.inbound = null; S.inboundAt = 0; S.seats = []; S.seatsAt = 0; S.fixed = {};
      if (id) refreshStatus(true);
    }
    if (!id) return;
    refreshStatus(false);
    if (!S.marks) { if (S.marks === false) removeAll(); return; }
    ensureStyle();
    if (S.lost) return;   // nothing is read or shown until the status can be read again
    refreshPeers(false);
    refreshTeam(false);
    if (S.on) {
      refreshHandoffs(false);
      refreshInbound(false);
      refreshSeats(false);
    } else removeParts();
    refreshMessages();
    paint();
  }
  // a new row gets its mark with the next frame or two, not with the next tick
  var soon = null;
  new MutationObserver(function (list) {
    if (soon || !S.teamId || !S.marks) return;
    if (!list.some(function (x) { return Array.prototype.some.call(x.addedNodes, function (n) { return n.nodeType === 1 && !n.classList.contains('aiondx-fedt-badge') && (/^message-/.test(n.id) || !!n.querySelector('[id^="message-"]')); }); })) return;
    soon = setTimeout(function () { soon = null; try { applyBadges(); } catch (e) { console.log('[aiondx-fed-team]', e); } }, 30);
  }).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(function () { try { tick(); } catch (e) { console.log('[aiondx-fed-team]', e); } }, TICK_MS);
  window.__aionDxFedTeam = { tick: tick, clean: clean, msgIdOf: msgIdOf, refresh: function () { S.statusAt = 0; S.peersAt = 0; S.teamAt = 0; S.handoffsAt = 0; S.inboundAt = 0; S.msgs = {}; S.sig = ''; tick(); } };
})();
