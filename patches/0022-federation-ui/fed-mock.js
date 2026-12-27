/* AionDX patch 0022, for tests and development only (never copied into a build): a mock of the federation admin API,
 * /api/federation/admin/*, in the page. The routes and shapes are exactly docs/federation/IMPLEMENTATION-PLAN.md §9.2 plus
 * ADMIN-API-ADDENDUM-1.md with its amendments (federation-design 7815aa6), so it can be swapped for core-0041's real routes. Where neither gives an
 * answer body (outbox and handoff cancel, service-teams PUT, steer, seat-request accept/decline, remote-member DELETE), the page
 * reads only `success`, and this mock answers a small object (see PATCH.md, "Answers the page does not read").
 * It wraps window.fetch: those routes are answered here as ApiResponse<T> ({success, data}, or {success: false, msg, code} with an
 * HTTP error status). A few of the app's own routes are answered or decorated, only while the matching fixtures are set (besides
 * these: GET /api/conversations/{id} from __fedMock.conversations, its member's config-options (the conversation's `liveMode`)
 * and POST /api/teams/{id}/session-mode of a fixture team):
 *   GET /api/teams                        answered from __fedMock.teams (a list of {id, name});
 *   GET /api/assistants                   answered from __fedMock.assistants while set (the seat-accept picker);
 *   GET /api/teams/{id}                   answered from __fedMock.teamDetails[id] when set, else the real answer; either way
 *                                         the remote members added through the mock are added to its agents as proxy slots
 *                                         carrying `remote: {peer, state, lastSeenAt}` (addendum 7);
 *   GET /api/conversations/{id}/messages  the real answer (or __fedMock.convMessages[id]) with `federation` set on the rows
 *                                         named in __fedMock.msgFed (addendum 3).
 * Everything else goes to the real backend. It checks its inputs the way the core is meant to (FED-4/5/7, the enums, the person-key
 * holder's rights, R3-1 pending devices, H1b blocks), records every call in __fedMock.calls, and plays the other PCs through the
 * helpers on __fedMock. */
(function () {
  'use strict';
  if (window.__fedMock) return;
  var BASE = '/api/federation/admin';
  // addendum 1, amendments: CONTRACT §3.1's full set, scope always a list of team ids (member.host: the peer's teams)
  var CAPS = ['msg.in', 'msg.out', 'handoff.in', 'handoff.out', 'view', 'steer', 'member.host', 'member.seat'];
  var LIMIT_DEFAULTS = { msgPerMin: 20, msgPerDay: 300, wakesPerHour: 30, bodyKiB: 64, openHandoffsPerService: 2 };
  var LIMIT_RANGE = { msgPerMin: [0, 1000], msgPerDay: [0, 100000], wakesPerHour: [0, 1000], bodyKiB: [1, 64], openHandoffsPerService: [0, 20] };
  var PEER_STATUS = ['pending', 'active', 'suspended', 'revoked'];
  var OUTBOX_KINDS = ['message', 'handoff', 'result', 'steer'];
  var OUTBOX_STATES = ['queued', 'sending', 'delivered', 'expired', 'failed'];
  var HANDOFF_STATES = ['offered', 'accepted', 'running', 'done', 'declined', 'cancelled', 'expired'];
  var REMOTE_STATES = ['requested', 'connecting', 'live', 'asleep', 'lost', 'declined', 'expired', 'failed'];
  var STEER_MAX = 64 * 1024;
  var WORDS = ['anchor', 'basil', 'candle', 'dolphin', 'ember', 'falcon', 'glacier', 'harbor', 'island', 'jasmine', 'kettle', 'lantern', 'meadow',
    'nectar', 'orbit', 'pepper', 'quartz', 'river', 'saddle', 'timber', 'umbrella', 'velvet', 'walnut', 'yonder', 'zephyr', 'acorn', 'breeze',
    'copper', 'drift', 'echo', 'fable', 'garnet', 'hollow', 'ivory', 'juniper', 'kayak', 'lilac', 'maple', 'nimbus', 'oasis', 'pebble'];

  var seq = 0;
  function id(prefix) { seq++; return prefix + Date.now().toString(36) + seq.toString(36); }
  function b32(n) { var a = 'abcdefghijklmnopqrstuvwxyz234567', s = ''; for (var i = 0; i < n; i++) s += a[Math.floor(Math.random() * 32)]; return s; }
  function pick(n) { var pool = WORDS.slice(), out = []; for (var i = 0; i < n && pool.length; i++) out.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]); return out; }
  function utf8Len(s) { try { return new TextEncoder().encode(String(s)).length; } catch (e) { return String(s).length; } }

  var M = {
    calls: [],
    teams: null,          // [{id, name}] answers GET /api/teams while set
    assistants: null,     // [{id, name, enabled, agent: {acp_backend}}] answers GET /api/assistants while set (the seat-accept picker)
    teamDetails: {},      // teamId -> a GET /api/teams/{id} answer (data), for pages with no real team
    convMessages: {},     // conversationId -> a GET /api/conversations/{id}/messages answer (data: a list), for the same
    msgFed: {},           // message id -> the row's `federation` ({msgId, peer: {instanceId, label, personId, personLabel}})
    hostedModes: {},      // conversation or team id -> the accepted mode of an agent hosted here: setting another, or a yes to leaving it, answers 409 HOSTED_MODE
    otherRefusal: '',     // while set, the code of that 409 instead
    remoteMembers: {},    // teamId -> [{seatId, name, peer, state, slotId?, createdAt}]: GET remote-members' rows; one with a slotId is in the team
    delayMs: 30,
    joinDelayMs: 600,     // an accepted code reaches the SAS step after this
    autoPeerConfirmMs: null,   // when set, the other PC confirms this long after this one does
    acceptCodes: {},      // the k= value of a pairing address -> the peer it reaches
    rootWords: null,      // the person key's 24 words; recovery/import takes only these
    conversations: {},    // id -> a GET /api/conversations/{id} answer (data), for the members of fixture teams
    modeSwitches: [],     // POST /api/teams/{id}/session-mode on a fixture team
    inbound: [],          // GET inbound?team=: {msgId, teamId, peer: {instanceId, label, personLabel}, receivedAt, waiting, kind, refusable, failing: {why, nextTryAt, endsAt}}; `busy` and `ask`, here only: an agent has it, and the id of its open question
    guards: {},           // teamId -> GET teams/{id}/guard's {guarded, mode, members: [{slotId, mode, asks}]}; a member on another PC has a personId too, mode null, and slotId null until it is in the team; unset answers 404
    seatModes: {          // backend -> the modes seat-requests/{id}/options lists ('claude' and the rest, as the core would)
      claude: [{ id: 'default', name: 'Ask first', asks: true }, { id: 'acceptEdits', name: 'Accept edits', asks: false }, { id: 'bypassPermissions', name: 'Full access', asks: false }],
      codex: [{ id: 'agent-full-access', name: 'Full access', asks: false }]
    },
    unconfirmed: {},      // backend -> the mode ids its agent can't confirm: never offered, and 409 MODE_NOT_CONFIRMED at the accept
    tooOld: {},           // backend -> { needs, found } of a Claude Code too old to be hosted: never offered, and 409 AGENT_TOO_OLD at the accept
    folderIs: {},         // a folder as typed -> where it really is: 409 FOLDER_IS_ELSEWHERE at the accept
    refuseOld: {},        // seat request id -> the same, found out only at its next accept
    refuseMode: [],       // seat request ids whose next accept is answered 409 MODE_NOT_CONFIRMED although the mode was offered
    snapshots: {},        // instanceId -> [team snapshot, with tasks] for GET people; absent = viewDenied (viewFailed for an offline or blocked PC). Other persons get taskCounts (R3-6).
    status: {
      enabled: false,
      runId: 'run1',   // another one after each start of the core, or change of account or profile
      instance: { id: 'k7qmxw' + b32(20), label: 'Desk PC', personId: 'p3n4' + b32(22), personLabel: 'Sam', isPersonKeyHolder: true,
        keyEpoch: 1, keyFingerprint: b32(16), rotationUnreached: 0 },
      listener: { port: 47840, bound: false, addresses: [] },   // amended default (47820/47821 are the Stream Deck helper's)
      peers: 0,
      sharedTeams: true,   // the core has shared teams: with anything else their routes answer 404
      extraBinds: [],
      availableAddresses: ['192.168.1.20', '100.101.2.3', 'fe80::1c2d']
    },
    keySerial: 1,
    peers: [],
    blocked: {},          // personId -> true (H1b)
    blockedInfo: {},      // personId -> {personLabel, blockedAt}, for GET blocked: it outlives the person's PCs
    busyPorts: [],        // PUT settings with one of these keeps the old port and reports listener.error
    grants: [],           // {id, peerPerson, peerInstance?, capability, scope: [ids] | 'all', askFirst, wakeInBypass?, expiresAt?, managed?: 'seat'}
    grantRevs: {}, touched: {},
    budgets: {},
    usage: {},
    asks: [],
    expired: [],          // GET askfirst/expired's rows, {id, peer, operation, team, expiredAt}; never a text
    outbox: [],
    handoffs: [],
    serviceTeams: [],
    seatRequests: [],     // host side: requests from other PCs to run one of their team's members here
    hosted: [],           // host side: GET hosted-members' rows, {seatId, peer, teamName, memberName, teamId, conversationId, backend, assistantName (null when it's gone, switched off, not for teams, or not read), mode, model (null: the agent's own default), folder, createdAt, reason?, changed?}
    seats: [],            // host side: accepted ones, {seatRequestId, peer, teamName, memberName, backend, model, folder}
    steers: [],
    pairs: {},
    revoked: [],
    fail: [],             // [{re, status, msg, code}] the next matching call fails once
    failNext: function (re, status, msg, code) { M.fail.push({ re: re, status: status, msg: msg, code: code }); },
    failAlways: function (re, status, msg, code) { M.fail.push({ re: re, status: status, msg: msg, code: code, keep: true }); },
    failClear: function () { M.fail = []; },
    lose: null,           // {re, done}: the next matching call gets no answer; `done` says whether it was carried out
    addPeer: function (p, opts) {
      var peer = { instanceId: p.instanceId || 'i' + b32(25), personId: p.personId || (p.samePerson ? M.status.instance.personId : 'p' + b32(25)),
        personLabel: p.samePerson ? (M.status.instance.personLabel || 'Me') : (p.personLabel || 'Someone'), label: p.label || 'A PC', samePerson: !!p.samePerson,
        presence: p.presence || 'online', lastSeen: p.lastSeen || Date.now(), status: p.status || 'active' };
      M.peers.push(peer);
      if (peer.samePerson && peer.status === 'active' && !(opts && opts.noDefaults)) defaultGrants(peer);
      M.status.peers = M.peers.length;
      return peer;
    },
    /** R3-1: a new device of a person already paired with arrives pending (no SAS: its certificate chains to their root). */
    newDevice: function (personId, p) {
      var known = M.peers.filter(function (x) { return x.personId === personId; })[0];
      if (!known) return null;
      return M.addPeer({ personId: personId, personLabel: known.personLabel, samePerson: known.samePerson, label: (p && p.label) || 'New PC',
        presence: (p && p.presence) || 'online', status: 'pending', instanceId: p && p.instanceId }, { noDefaults: true });
    },
    setPeer: function (instanceId, fields) { var p = M.peers.filter(function (x) { return x.instanceId === instanceId; })[0]; if (p) Object.assign(p, fields); return p || null; },
    peerJoin: function (pairId, peer) {
      var p = M.pairs[pairId];
      if (!p || p.state !== 'waiting') return false;
      p.peer = peer; p.state = 'sas'; p.sasWords = pick(6);
      return true;
    },
    peerConfirm: function (pairId) {
      var p = M.pairs[pairId];
      if (!p || (p.state !== 'sas')) return false;
      p.peerConfirmed = true;
      if (p.localConfirmed) finishPair(p);
      return true;
    },
    peerCancel: function (pairId) { var p = M.pairs[pairId]; if (!p || p.state === 'confirmed') return false; p.state = 'cancelled'; return true; },
    addAsk: function (a) { var it = Object.assign({ id: id('ask_'), createdAt: Date.now(), expiresAt: Date.now() + 86400000 }, a); if (it.peer) it.peer = withPerson(it.peer); if (!('operation' in it)) it.operation = operationOf(it); if (it.bytes == null) it.bytes = utf8Len(it.body || ''); M.asks.push(it); return it; },
    /** the revision of a person's grants; it moves whenever the set does, also when a test changes M.grants itself */
    grantsRev: function (personId) { return grantSet(personId).revision; },
    /** the certificate or standing behind a pending PC or a seat request changed */
    touch: function (id) { M.touched[id] = (M.touched[id] || 0) + 1; },
    addOutbox: function (o) { var it = Object.assign({ msgId: id('m_'), kind: 'message', state: 'queued', createdAt: Date.now(), expiresAt: Date.now() + 7 * 86400000 }, o); if (it.peer) it.peer = withPerson(it.peer); M.outbox.push(it); return it; },
    addHandoff: function (h) { var it = Object.assign({ handoffId: id('h_'), direction: 'out', serviceTeam: false, state: 'offered', createdAt: Date.now(), deadline: Date.now() + 86400000 }, h); if (it.peer) it.peer = withPerson(it.peer); M.handoffs.push(it); return it; },
    addSeatRequest: function (r) { var it = Object.assign({ seatRequestId: id('seat_'), wanted: {}, createdAt: Date.now(), expiresAt: Date.now() + 86400000 }, r); if (it.peer && !it.peer.raw) it.peer = withPerson(it.peer); M.seatRequests.push(it); return it; },
    /** the host's side of a seat request moving on: requested -> live (it is in the team then), asleep (host offline), lost; or declined */
    setRemoteState: function (teamId, seatId, state) {
      var r = (M.remoteMembers[teamId] || []).filter(function (x) { return x.seatId === seatId; })[0];
      if (!r || REMOTE_STATES.indexOf(state) === -1) return false;
      if (!r.slotId && ['connecting', 'live', 'asleep'].indexOf(state) !== -1) r.slotId = id('slot_');
      r.state = state; return true;
    },
    activeOffer: function () { var k = Object.keys(M.pairs).filter(function (x) { return M.pairs[x].role === 'offer' && M.pairs[x].state === 'waiting'; }); return k.length ? M.pairs[k[k.length - 1]] : null; },
    enums: { PEER_STATUS: PEER_STATUS, OUTBOX_KINDS: OUTBOX_KINDS, OUTBOX_STATES: OUTBOX_STATES, HANDOFF_STATES: HANDOFF_STATES, REMOTE_STATES: REMOTE_STATES }
  };
  window.__fedMock = M;

  /** FED-4: a newly paired PC of the same person gets messages both ways and view on all teams, handoffs with ask-first
   *  (as the core seeds them, grants.rs own_defaults). */
  function defaultGrants(peer) {
    if (M.grants.some(function (g) { return g.peerPerson === peer.personId; })) return;
    [['msg.in', false], ['msg.out', false], ['view', false], ['handoff.in', true], ['handoff.out', true]].forEach(function (x) {
      M.grants.push({ id: id('g_'), peerPerson: peer.personId, capability: x[0], scope: 'all', askFirst: x[1] });
    });
  }
  function ensurePerson() {
    var i = M.status.instance;
    if (!i.personId) { M.status.runId = b32(20); i.personId = 'p3n4' + b32(22); i.isPersonKeyHolder = true; }
  }
  function finishPair(p) {
    p.state = 'confirmed';
    if (p.joinsAsOwn) {   // this PC joined the other one's person: it has that identity now, and not the key
      p.peer = Object.assign({}, p.peer, { samePerson: true });
      M.status.instance.personId = p.peer.personId; M.status.runId = b32(20);
      M.status.instance.isPersonKeyHolder = false;
    }
    if (!M.peers.some(function (x) { return x.instanceId === p.peer.instanceId && (!p.peer.personId || x.personId === p.peer.personId); })) M.addPeer(p.peer);
  }

  /** A request's or row's peer: {instanceId, label, personId, personLabel, samePerson} (addendum, "A confirmation covers exactly
   *  what was shown"). Filled in from the one peer it names; an instance id that two people use, with no person, stays as it is, and
   *  so does one marked `raw`, to try answers the core must not give. */
  function withPerson(peer) {
    var p = peer && typeof peer === 'object' ? Object.assign({}, peer) : { instanceId: peer };
    if (p.raw) { delete p.raw; return p; }
    var rows = M.peers.filter(function (x) { return x.instanceId === p.instanceId && (!p.personId || x.personId === p.personId); });
    if (rows.length === 1) p = Object.assign(shortPeer(rows[0]), p);
    if (p.personId && p.samePerson === undefined) p.samePerson = p.personId === M.status.instance.personId;
    return p;
  }
  function samePeer(a, b) { return !!a && !!b && a.personId === b.personId && a.instanceId === b.instanceId; }
  /** the peer a request names, or the refusal: with only an instance id that two people use, 409 and nothing changes */
  function named(iid, personId, what) {
    var rows = M.peers.filter(function (x) { return x.instanceId === iid && (personId == null || x.personId === personId); });
    if (!rows.length) return { err: err(404, 'no such ' + (what || 'peer'), 'not_found') };
    return rows.length > 1 ? { err: err(409, 'two people have a PC with that id; say whose', 'AMBIGUOUS_PEER') } : { peer: rows[0] };
  }
  /** `peer: {personId, instanceId}` of a request body */
  function namedIn(b) {
    var p = b && b.peer;
    if (!p || typeof p !== 'object' || typeof p.instanceId !== 'string' || Object.keys(p).some(function (k) { return k !== 'personId' && k !== 'instanceId'; })) return { err: err(400, 'peer is {personId, instanceId}', 'bad_request') };
    return named(p.instanceId, p.personId);
  }
  function hash(s) { var h = 5381; for (var i = 0; i < s.length; i++) h = (h * 33 + s.charCodeAt(i)) % 2147483647; return h; }
  function grantSet(personId) {
    var list = M.grants.filter(function (g) { return g.peerPerson === personId; });
    var sig = JSON.stringify(list), r = M.grantRevs[personId] || (M.grantRevs[personId] = { n: 0, sig: '[]' });
    if (r.sig !== sig) { r.n++; r.sig = sig; }
    return { revision: r.n, grants: JSON.parse(sig) };
  }
  /** An ask-first card's `operation` (addendum, "What a card says"), from the kind and direction a test gives, unless it gives one
   *  itself; and the grant the card is about. A result goes back under the grant its task came in by. */
  function operationOf(it) {
    return it.kind === 'message' ? 'message.' + (it.direction === 'in' ? 'in' : 'out') : it.kind === 'handoff.result' ? 'handoff.result.out' : 'handoff.request.' + (it.direction === 'out' ? 'out' : 'in');
  }
  var OP_CAP = { 'message.in': 'msg.in', 'message.out': 'msg.out', 'handoff.request.in': 'handoff.in', 'handoff.request.out': 'handoff.out', 'handoff.result.out': 'handoff.in', 'steer.in': 'steer' };
  function askGrant(it) {
    var cap = OP_CAP[it.operation];
    return M.grants.filter(function (g) { return it.peer && g.peerPerson === it.peer.personId && (it.grantId ? g.id === it.grantId : g.capability === cap && (!g.peerInstance || g.peerInstance === it.peer.instanceId)); })[0] || null;
  }
  /** a card as GET askfirst answers it: with what "Always" would cover now, and the revision that goes with it */
  function askView(it) {
    var g = askGrant(it), o = Object.assign({}, it);
    delete o.grantId;
    if (g) {
      o.grantRevision = grantSet(g.peerPerson).revision;
      o.always = Object.assign({ capability: g.capability, scope: g.scope, wakeInBypass: g.wakeInBypass === true }, g.peerInstance ? { peerInstance: g.peerInstance } : {}, g.expiresAt != null ? { expiresAt: g.expiresAt } : {}, g.seat ? { seat: g.seat } : {}, it.alwaysExtra || {});
    }
    delete o.alwaysExtra;
    return o;
  }
  function stands(g) { return g.expiresAt == null || g.expiresAt > Date.now(); }
  /** the core's own comparison (core-0041 grants.rs, widening): a grant is no wider if one that stood covers all of it */
  function widening(old, now) {
    var out = [];
    function differs(g, o) {
      var w = [];
      if (o.peerInstance && o.peerInstance !== g.peerInstance) w.push('pc');
      if (o.scope !== 'all' && (g.scope === 'all' || g.scope.some(function (t) { return o.scope.indexOf(t) === -1; }))) w.push('scope');
      if (o.expiresAt != null && (g.expiresAt == null || g.expiresAt > o.expiresAt)) w.push('expiry');
      if (o.askFirst && !g.askFirst) w.push('askFirst');
      if (g.wakeInBypass && !o.wakeInBypass) w.push('wakeInBypass');
      return w;
    }
    now.filter(stands).forEach(function (g) {
      var all = old.filter(function (o) { return o.capability === g.capability && stands(o) && ((!g.managed && !o.managed) || o.id === g.id); }).map(function (o) { return differs(g, o); });
      var best = all.length ? all.reduce(function (a, b) { return b.length < a.length ? b : a; }) : ['capability'];
      best.forEach(function (what) { out.push(Object.assign({ capability: g.capability, what: what }, g.peerInstance ? { peerInstance: g.peerInstance } : {})); });
    });
    return out;
  }
  function seatOptions(sr) {
    var from = withPerson(sr.peer);
    var list = (M.assistants || []).filter(function (a) { return a.enabled !== false && a.team_selectable !== false; }).map(function (a) {
      var backend = (a.agent && a.agent.acp_backend) || '';
      var modes = (M.seatModes[backend] || []).filter(function (x) { return (M.unconfirmed[backend] || []).indexOf(x.id) === -1; });
      var ask = modes.filter(function (x) { return x.asks; })[0];
      // the own PC gets the backend's usual default (full access here), another person's the first asking mode there is
      var def = from.samePerson ? modes[modes.length - 1] : (ask || modes[0]);
      return { assistantId: a.id, name: a.name, backend: backend, models: backend === 'claude' ? ['default', 'opus', 'sonnet'] : [], modes: modes, defaultMode: a.brokenDefault || (def ? def.id : null), defaultModel: a.defaultModel, mcpServers: a.noServers ? undefined : a.mcpServers || [], skills: a.skills, hasInstructions: a.hasInstructions };
    });
    var not = list.filter(function (a) { return !a.modes.length && (M.unconfirmed[a.backend] || []).length; }).map(function (a) { return { assistantId: a.assistantId, name: a.name, backend: a.backend, reason: 'mode_not_confirmed' }; });
    not = list.filter(function (a) { return M.tooOld[a.backend]; }).map(function (a) { return Object.assign({ assistantId: a.assistantId, name: a.name, backend: a.backend, reason: 'agent_too_old' }, M.tooOld[a.backend]); })
      .concat(not.filter(function (a) { return !M.tooOld[a.backend]; }));
    list = list.filter(function (a) { return !not.some(function (x) { return x.assistantId === a.assistantId; }); });
    var row = M.peers.filter(function (x) { return samePeer(x, from); })[0];
    return { unavailable: not, revision: 's' + hash(JSON.stringify([sr.seatRequestId, from.personId, from.instanceId, row && row.status, row && !!M.blocked[row.personId], M.touched[sr.seatRequestId] || 0, list])), peer: from, assistants: list };
  }
  function seatRow(sr) { var o = Object.assign({}, sr, { peer: withPerson(sr.peer) }); if (!sr.noRevision) o.revision = seatOptions(sr).revision; delete o.noRevision; return o; }
  function activation(p) {
    var g = grantSet(p.personId).grants.filter(function (x) { return !x.peerInstance || x.peerInstance === p.instanceId; });
    var key = p.keyFingerprint || 'k' + hash(p.personId + p.instanceId).toString(36);
    return { revision: 'a' + hash(JSON.stringify([key, p.status, M.touched[p.instanceId] || 0, g])), peer: shortPeer(p), keyFingerprint: key, grants: g };
  }
  function ok(data) { return { status: 200, body: { success: true, data: data } }; }
  function err(status, msg, code) { return { status: status, body: { success: false, error: msg, code: code || 'error' } }; }
  function isInt(n, lo, hi) { return typeof n === 'number' && Math.floor(n) === n && n >= lo && n <= hi; }
  /** a core that keeps an unpaired PC of one's own in the list, on the PC that holds the person key */
  function staysUnpaired(p) { return !!(M.keepsUnpaired && p.samePerson && M.status.instance.isPersonKeyHolder && p.status !== 'revoked'); }
  function usable(p) { return p && p.status === 'active' && !M.blocked[p.personId]; }
  function peerView(p) {
    var n = M.grants.filter(function (g) { return g.peerPerson === p.personId && (!g.peerInstance || g.peerInstance === p.instanceId); }).length;
    return { instanceId: p.instanceId, personId: p.personId, personLabel: p.personLabel, label: p.label, samePerson: p.samePerson,
      presence: p.presence, lastSeen: p.lastSeen, grants: n, status: p.status, blocked: !!M.blocked[p.personId] };
  }
  function shortPeer(p) { return { instanceId: p.instanceId, label: p.label, personId: p.personId, personLabel: p.personLabel, samePerson: !!p.samePerson }; }
  function pairView(p) {
    if (p.state === 'waiting' && Date.now() > p.expiresAt) p.state = 'expired';
    var out = { pairId: p.id, state: p.state, expiresAt: p.expiresAt, localConfirmed: !!p.localConfirmed, peerConfirmed: !!p.peerConfirmed };
    if (p.error) out.error = p.error;
    if (p.state === 'sas' || p.state === 'confirmed') {
      out.sasWords = p.sasWords && p.sasWords.slice();
      if (p.peer.replacesPersonKey) out.replacesPersonKey = true;
      out.peer = { personId: p.peer.personId, label: p.peer.personLabel || p.peer.label, instanceLabel: p.peer.label, samePerson: !!(p.peer.samePerson || p.joinsAsOwn) };
    }
    return out;
  }
  function knownTeam(tid) { return !M.teams || M.teams.some(function (t) { return String(t.id) === String(tid); }); }
  /** R3-6: another person's PC shows task counts by state, never subjects */
  function countsOnly(team) {
    var c = { pending: 0, in_progress: 0, completed: 0 };
    (team.tasks || []).forEach(function (t) { if (c[t.state] != null) c[t.state]++; });
    var o = {}; for (var k in team) if (k !== 'tasks') o[k] = team[k];
    o.taskCounts = team.taskCounts || c;
    return o;
  }
  function strOk(s, max) { return typeof s === 'string' && s.trim().length > 0 && s.length <= max; }

  function route(method, path, body) {
    var s = M.status;
    var m;
    var q = function (name) { var r = new RegExp('[?&]' + name + '=([^&]*)').exec(path); return r ? decodeURIComponent(r[1]) : null; };
    var bare = path.replace(/\?.*$/, '');
    if (method === 'GET' && bare === '/status') return ok(s);
    if (method === 'PUT' && bare === '/settings') {
      body = body || {};
      if ('enabled' in body && typeof body.enabled !== 'boolean') return err(400, 'enabled must be true or false', 'bad_request');
      if ('label' in body && (typeof body.label !== 'string' || !body.label.trim() || body.label.length > 60)) return err(400, 'label must be 1 to 60 characters', 'bad_request');
      if ('port' in body && !isInt(body.port, 1024, 65535)) return err(400, 'port must be 1024-65535', 'bad_request');
      if ('extraBinds' in body && !(Array.isArray(body.extraBinds) && body.extraBinds.every(function (x) { return typeof x === 'string'; }))) return err(400, 'extraBinds must be a list of addresses', 'bad_request');
      if ('extraBinds' in body && body.extraBinds.some(function (x) { return /^fe[89ab]/i.test(x); })) return err(400, "extraBinds entry can't be an IPv6 link-local (fe80::) address", 'bad_request');
      if ('label' in body) {
        // without the person key a rename is saved at once and signed later (labelPending)
        if (!s.instance.isPersonKeyHolder && body.label.trim() !== s.instance.label) s.instance.labelPending = true;
        s.instance.label = body.label.trim();
      }
      if ('port' in body) {
        if (M.busyPorts.indexOf(body.port) !== -1) s.listener.error = { code: 'PORT_IN_USE', message: 'Port ' + body.port + ' is already in use' };
        else { s.listener.port = body.port; delete s.listener.error; }
      }
      if ('extraBinds' in body) s.extraBinds = body.extraBinds.slice();
      if ('enabled' in body) s.enabled = body.enabled;
      s.listener.bound = s.enabled;
      s.listener.addresses = s.enabled ? ['127.0.0.1:' + s.listener.port].concat(s.extraBinds.map(function (a) { return a + ':' + s.listener.port; })) : [];
      return ok(s);
    }
    if (method === 'POST' && bare === '/pair/offer') {
      if (!s.enabled) return err(409, 'Federation is off on this PC. Switch it on in Settings first.', 'FEDERATION_OFF');
      if (!s.listener.bound) return err(409, "Federation is on, but this PC isn't listening", 'NOT_LISTENING');
      Object.keys(M.pairs).forEach(function (k) { var p = M.pairs[k]; if (p.role === 'offer' && p.state === 'waiting') p.state = 'cancelled'; });   // one active offer
      ensurePerson();
      if (!s.extraBinds.length) return err(409, "choose a network address for this PC in the federation settings first; other PCs can't reach it yet", 'CONFLICT');
      var key = b32(103);
      var offer = { id: id('off_'), role: 'offer', state: 'waiting', key: key, expiresAt: Date.now() + 5 * 60000 };
      M.pairs[offer.id] = offer;
      var address = 'aiondx-fed://pair?i=' + s.instance.id + '&a=' + s.extraBinds[0] + ':' + s.listener.port + '&k=' + key;
      return ok({ offerId: offer.id, code: address, qrPayload: address, expiresAt: offer.expiresAt });
    }
    if (method === 'POST' && bare === '/pair/accept') {
      if (!s.enabled) return err(409, 'Federation is off on this PC. Switch it on in Settings first.', 'FEDERATION_OFF');
      // the core takes {code, samePerson?} and nothing else, and only the whole address
      var extra = Object.keys(body || {}).filter(function (k) { return k !== 'code' && k !== 'samePerson'; });
      if (extra.length || ('samePerson' in (body || {}) && typeof body.samePerson !== 'boolean')) return err(400, 'bad request body', 'bad_request');
      var typed = String((body && body.code) || '').replace(/\s+/g, '');
      var inAddr = /^aiondx-fed:\/\/pair\?(?:.*&)?k=([^&]+)/i.exec(typed);
      if (typed.length > 4096 || !inAddr) return err(400, 'not a pairing code', 'bad_request');
      // a PC whose own key no other PC knows may still join (the core's may_join_person)
      if (body.samePerson && s.instance.personId && (!s.instance.isPersonKeyHolder || M.peers.length)) return err(409, "this PC is already paired, so it can't join as another of your PCs; unpair the PCs in its list first", 'CONFLICT');
      if (!body.samePerson) ensurePerson();
      var peer = M.acceptCodes[inAddr[1]];
      if (!peer) return err(409, 'the other PC answered 404 Not Found', 'FEDERATION_REFUSED');   // as the core says it
      if (peer.refuse) return err(409, 'the other PC answered ' + peer.refuse + ' Forbidden', 'FEDERATION_REFUSED');
      if (peer.unreachable) return err(502, 'error sending request', 'PEER_UNREACHABLE');
      delete M.acceptCodes[inAddr[1]];   // single use
      var pr = { id: id('pair_'), role: 'accept', state: 'waiting', expiresAt: Date.now() + 5 * 60000, joinsAsOwn: !!body.samePerson };
      M.pairs[pr.id] = pr;
      M.peerJoin(pr.id, peer);   // the core reaches the other PC before it answers
      var answered = ok({ pairId: pr.id });
      answered.delay = M.joinDelayMs;
      return answered;
    }
    if ((m = /^\/pair\/([^/]+)(\/(confirm|cancel))?$/.exec(bare))) {
      var p = M.pairs[decodeURIComponent(m[1])];
      if (!p) return err(404, 'no such pairing', 'not_found');
      if (method === 'GET' && !m[3]) return ok(pairView(p));
      if (method === 'POST' && m[3] === 'confirm') {
        pairView(p);
        if (p.state !== 'sas') return err(409, 'nothing to confirm (' + p.state + ')', 'bad_state');
        if (p.peer.replacesPersonKey && !(body && body.acknowledgeReplacesPersonKey === true)) return err(409, "This person's key is another one than when you last paired. Confirm that you accept the new key.", 'ACK_REQUIRED');
        p.localConfirmed = true;
        if (p.peerConfirmed) finishPair(p);
        else if (M.autoPeerConfirmMs != null) setTimeout(function () { M.peerConfirm(p.id); }, M.autoPeerConfirmMs);
        return ok(pairView(p));
      }
      if (method === 'POST' && m[3] === 'cancel') {
        if (p.state === 'confirmed' || p.pastCancel) return err(409, 'it is too late to cancel this pairing', 'CONFLICT');
        p.state = 'cancelled';
        return ok(pairView(p));
      }
    }
    if (method === 'GET' && bare === '/peers') return ok(M.peers.map(peerView));
    if (method === 'GET' && bare === '/blocked') return ok(Object.keys(M.blocked).map(function (pid) {
      var info = M.blockedInfo[pid] || {};
      return { personId: pid, personLabel: info.personLabel || '', blockedAt: info.blockedAt || 0 };
    }));
    if (method === 'DELETE' && (m = /^\/blocked\/([^/]+)$/.exec(bare))) {
      var un = decodeURIComponent(m[1]);
      if (!M.blocked[un]) return err(404, 'not blocked', 'not_found');
      if (!Number(q('revision')) || q('revision') !== String(grantSet(un).revision)) return err(409, 'These permissions were changed meanwhile.', 'STALE_GRANTS');
      M.grantRevs[un].n++;
      delete M.blocked[un]; delete M.blockedInfo[un];
      return ok({ blocked: false });
    }
    if (method === 'DELETE' && (m = /^\/peers\/([^/]+)$/.exec(bare))) {
      var iid = decodeURIComponent(m[1]);
      var nd = named(iid, q('personId'));
      if (nd.err) return nd.err;
      var gone = nd.peer;
      if (gone.status === 'unpaired') return err(409, 'this PC is unpaired already; revoke it if it is lost or stolen', 'CONFLICT');
      if (staysUnpaired(gone)) { gone.status = 'unpaired'; gone.presence = 'offline'; return ok({ unpaired: true }); }
      M.peers = M.peers.filter(function (x) { return x !== gone; });
      // the core stops waiting for a PC that was unpaired
      if (s.instance.rotationUnreached) s.instance.rotationUnreached--;
      if (!M.peers.some(function (x) { return x.personId === gone.personId; })) M.grants = M.grants.filter(function (g) { return g.peerPerson !== gone.personId; });
      M.grants = M.grants.filter(function (g) { return !(g.peerInstance === iid && g.peerPerson === gone.personId); });
      s.peers = M.peers.length;
      return ok({ unpaired: true });
    }
    if (method === 'POST' && (m = /^\/instances\/([^/]+)\/revoke$/.exec(bare))) {
      if (!s.instance.isPersonKeyHolder) return err(403, 'only the PC that holds the person key can revoke', 'not_key_holder');
      var rid = decodeURIComponent(m[1]);
      var mine = M.peers.filter(function (x) { return x.instanceId === rid && x.samePerson && (q('personId') == null || x.personId === q('personId')); })[0];
      if (!mine) return err(404, 'not one of your PCs', 'not_found');
      if (['lost', 'stolen', 'retired'].indexOf(body && body.reason) === -1) return err(400, 'reason must be lost, stolen or retired', 'bad_request');
      M.revoked.push({ instanceId: rid, reason: body.reason, ts: Date.now() });
      mine.status = 'revoked'; mine.presence = 'offline';   // the core keeps its name for the list
      M.grants = M.grants.filter(function (g) { return !(g.peerInstance === rid && g.peerPerson === mine.personId); });
      s.peers = M.peers.filter(function (x) { return x.status !== 'revoked'; }).length;
      return ok({ revoked: true });
    }
    if (method === 'GET' && (m = /^\/instances\/([^/]+)\/activation$/.exec(bare))) {
      var pn = named(decodeURIComponent(m[1]), q('personId'));
      return pn.err || (pn.peer.status !== 'pending' ? err(409, 'not pending (' + pn.peer.status + ')', 'bad_state') : ok(activation(pn.peer)));
    }
    if (method === 'POST' && (m = /^\/instances\/([^/]+)\/activate$/.exec(bare))) {
      var an = named(decodeURIComponent(m[1]), q('personId'));
      if (an.err) return an.err;
      var ap = an.peer;
      if (ap.status !== 'pending') return err(409, 'not pending (' + ap.status + ')', 'bad_state');
      if (!body || body.revision !== activation(ap).revision) return err(409, 'the certificate or the permissions have changed', 'STALE_PREVIEW');
      ap.status = 'active';
      if (ap.samePerson) defaultGrants(ap);
      return ok(peerView(ap));
    }
    if (method === 'POST' && (m = /^\/persons\/([^/]+)\/(block|unblock)$/.exec(bare))) {
      var pid = decodeURIComponent(m[1]);
      if (!M.peers.some(function (x) { return x.personId === pid; })) return err(404, 'no such person', 'not_found');
      if (pid === s.instance.personId) return err(400, 'you cannot block yourself; revoke a PC instead', 'bad_request');
      if (m[2] === 'block') {
        M.blocked[pid] = true;
        grantSet(pid); M.grantRevs[pid].n++;   // so there is a row, and a number, to unblock against
        M.blockedInfo[pid] = { personLabel: M.peers.filter(function (x) { return x.personId === pid; })[0].personLabel, blockedAt: Date.now() };
      } else {
        if (!body || !body.revision || body.revision !== grantSet(pid).revision) return err(409, 'These permissions were changed meanwhile.', 'STALE_GRANTS');
        M.grantRevs[pid].n++;   // unblocking moves the revision
        delete M.blocked[pid]; delete M.blockedInfo[pid];
      }
      return ok({ blocked: !!M.blocked[pid] });
    }
    if (method === 'POST' && bare === '/keys/rotate') {
      if (!s.instance.isPersonKeyHolder) return err(403, 'only the PC that holds the person key can replace keys', 'NOT_PERSON_KEY_HOLDER');
      if (s.instance.rotationUnreached) return err(409, 'the last key change has not reached every paired PC', 'conflict');
      M.keySerial++; s.instance.keyEpoch++; return ok(s);
    }
    if (method === 'POST' && bare === '/recovery/export') {
      if (!s.instance.isPersonKeyHolder) return err(403, 'the person key is not on this PC', 'not_key_holder');
      M.rootWords = M.rootWords || pick(24);
      return ok({ words: M.rootWords.slice() });
    }
    if (method === 'POST' && bare === '/recovery/import') {
      var w24 = body && body.words;
      if (!Array.isArray(w24) || w24.length !== 24 || Object.keys(body).length !== 1) return err(400, 'a recovery phrase has 24 words', 'bad_request');
      if (!s.instance.personId) return err(409, 'this PC has no person to restore the key to', 'conflict');
      if (!M.rootWords || w24.join(' ') !== M.rootWords.join(' ')) return err(400, '"' + w24[0] + '" is not a recovery word', 'bad_request');   // the core's message can quote a word
      s.instance.isPersonKeyHolder = true;
      return ok({ restored: true });
    }
    if (method === 'GET' && bare === '/grants') {
      return q('person') ? ok(grantSet(q('person'))) : err(400, 'person is needed', 'bad_request');
    }
    if (method === 'PUT' && bare === '/grants') {
      var pp = body && body.peerPerson;
      if (!pp || !M.peers.some(function (x) { return x.personId === pp; })) return err(404, 'no such person', 'not_found');
      if (Object.keys(body).some(function (k) { return ['peerPerson', 'revision', 'grants', 'confirmWiden'].indexOf(k) === -1; }) || typeof body.revision !== 'number' || !Array.isArray(body.grants)
        || ('confirmWiden' in body && typeof body.confirmWiden !== 'boolean')) return err(400, 'Invalid JSON request body.', 'bad_request');
      var had = grantSet(pp);
      if (body.revision !== had.revision) return err(409, 'These permissions were changed meanwhile. Look at them again before you save.', 'STALE_GRANTS');
      var list = [];
      for (var i = 0; i < body.grants.length; i++) {
        var g = body.grants[i];
        // as the core reads an entry: a field it doesn't know refuses the whole request
        if (Object.keys(g).some(function (k) { return ['id', 'peerInstance', 'capability', 'scope', 'askFirst', 'wakeInBypass', 'expiresAt'].indexOf(k) === -1; })) return err(400, 'Invalid JSON request body.', 'bad_request');
        if (CAPS.indexOf(g.capability) === -1) return err(400, 'There is no such permission.', 'bad_capability');
        var was = had.grants.filter(function (x) { return g.id != null && x.id === g.id; })[0] || null;
        if (g.id != null && !was) return err(400, 'no such grant', 'bad_grant');
        if (!was && /^member\./.test(g.capability)) return err(400, 'a member\'s permission begins with its seat', 'bad_grant');
        if (g.scope !== 'all' && !(Array.isArray(g.scope) && g.scope.length && g.scope.every(function (x) { return typeof x === 'string' && x; }))) return err(400, 'a grant needs between 1 and 200 teams, or "all"', 'bad_grant');
        if (typeof g.askFirst !== 'boolean') return err(400, 'askFirst must be true or false', 'bad_grant');
        if (g.askFirst && g.capability === 'view') return err(400, "a view is answered at once, so it can't ask first", 'bad_grant');
        if (g.wakeInBypass != null && (typeof g.wakeInBypass !== 'boolean' || (g.wakeInBypass && ['msg.in', 'handoff.in', 'handoff.out', 'steer', 'member.seat'].indexOf(g.capability) === -1))) return err(400, 'this capability never wakes a team', 'bad_grant');
        if (g.peerInstance && !M.peers.some(function (x) { return x.instanceId === g.peerInstance && x.personId === pp; })) return err(400, "that isn't a PC's id", 'bad_grant');
        if (g.expiresAt != null && typeof g.expiresAt !== 'number') return err(400, 'expiresAt must be a time', 'bad_grant');
        var o = { id: was ? was.id : id('g_'), peerPerson: pp, capability: g.capability, scope: g.scope === 'all' ? 'all' : g.scope.map(String), askFirst: g.askFirst };
        if (was && was.managed) {   // only its ask-first and wake override are the owner's to change
          var same = Object.assign({}, was, { askFirst: g.askFirst, wakeInBypass: g.wakeInBypass === true });
          if (g.capability !== was.capability || JSON.stringify(g.scope) !== JSON.stringify(was.scope) || (g.peerInstance || '') !== (was.peerInstance || '') || (g.expiresAt || 0) !== (was.expiresAt || 0)) return err(400, 'that belongs to a shared member', 'bad_grant');
          if (!same.wakeInBypass) delete same.wakeInBypass;
          list.push(same);
          continue;
        }
        if (g.peerInstance) o.peerInstance = g.peerInstance;
        if (g.expiresAt != null) o.expiresAt = g.expiresAt;
        if (g.wakeInBypass === true) o.wakeInBypass = true;
        list.push(o);
      }
      had.grants.forEach(function (x) { if (x.managed && !list.some(function (y) { return y.id === x.id; })) list.push(x); });   // leaving one out doesn't end it
      var widens = widening(had.grants, list);
      if (widens.length && body.confirmWiden !== true) { var cr = err(409, 'This gives more than before. Confirm it first.', 'CONFIRM_REQUIRED'); cr.body.details = { widens: widens }; return cr; }
      M.grants = M.grants.filter(function (x) { return x.peerPerson !== pp; }).concat(list);
      return ok(grantSet(pp));
    }
    if ((m = /^\/budgets\/([^/]+)$/.exec(bare))) {
      var bp = decodeURIComponent(m[1]);
      if (!M.peers.some(function (x) { return x.personId === bp; })) return err(404, 'no such person', 'not_found');
      var used = M.usage[bp] || { msgMin: 0, msgDay: 0, wakesHour: 0, openHandoffs: 0 };
      if (method === 'GET') return ok({ personId: bp, limits: Object.assign({}, LIMIT_DEFAULTS, M.budgets[bp] || {}), used: used });
      if (method === 'PUT') {
        var lim = body && body.limits;
        if (!lim || typeof lim !== 'object') return err(400, 'limits missing', 'bad_request');
        for (var k in lim) {
          if (!LIMIT_RANGE[k]) return err(400, 'unknown limit ' + k, 'bad_request');
          if (!isInt(lim[k], LIMIT_RANGE[k][0], LIMIT_RANGE[k][1])) return err(400, k + ' out of range', 'bad_request');
        }
        M.budgets[bp] = Object.assign({}, M.budgets[bp] || {}, lim);
        return ok({ personId: bp, limits: Object.assign({}, LIMIT_DEFAULTS, M.budgets[bp]), used: used });
      }
    }
    if (method === 'GET' && bare === '/askfirst') return ok(M.asks.filter(function (x) { return x.expiresAt > Date.now(); }).map(askView));
    var ranOut = function () { return M.expired.filter(function (x) { return x.expiredAt > Date.now() - 7 * 86400000; }).sort(function (a, b) { return b.expiredAt - a.expiredAt; }).map(function (x) { return Object.assign({}, x, { peer: withPerson(x.peer) }); }); };
    if (method === 'GET' && bare === '/askfirst/expired') return ok(ranOut());
    if (method === 'DELETE' && (m = /^\/askfirst\/expired\/([^/]+)$/.exec(bare))) {
      var xid = decodeURIComponent(m[1]);
      if (!M.expired.some(function (x) { return x.id === xid; })) return err(404, 'no such item', 'NOT_FOUND');
      M.expired = M.expired.filter(function (x) { return x.id !== xid; });
      return ok(ranOut());
    }
    if (method === 'POST' && (m = /^\/askfirst\/([^/]+)$/.exec(bare))) {
      var aid = decodeURIComponent(m[1]);
      var it = M.asks.filter(function (x) { return x.id === aid; })[0];
      if (!it) return err(404, 'no such item', 'not_found');
      var dec = body && body.decision;
      if (['once', 'always', 'decline'].indexOf(dec) === -1) return err(400, 'decision must be once, always or decline', 'bad_request');
      var ag = askGrant(it);
      if (dec === 'always') {
        if (!ag || body.grantRevision !== grantSet(ag.peerPerson).revision) return err(409, 'These permissions were changed meanwhile.', 'STALE_GRANTS');
        ag.askFirst = false;
      }
      M.asks = M.asks.filter(function (x) { return x !== it; });
      return ok(M.asks.filter(function (x) { return x.expiresAt > Date.now(); }).map(askView));
    }
    if (method === 'GET' && bare === '/people') {
      var by = {}, order = [];
      M.peers.forEach(function (p) {
        if (!by[p.personId]) { by[p.personId] = { personId: p.personId, label: p.samePerson ? '' : p.personLabel, samePerson: p.samePerson, instances: [] }; order.push(p.personId); }
        var failed = !usable(p) || p.presence === 'offline';   // it could not be asked just now
        var snap = failed ? null : M.snapshots[p.instanceId];
        var teams = (snap || []).map(function (t) { return p.samePerson ? t : countsOnly(t); });
        by[p.personId].instances.push({ instanceId: p.instanceId, label: p.label, presence: p.presence, lastSeen: p.lastSeen, viewFailed: failed, viewDenied: !snap && !failed, teams: teams });
      });
      return ok({ fetchedAt: Date.now(), persons: order.map(function (k) { return by[k]; }) });
    }
    // ---- addendum 1, P2: the outbox ----
    if (method === 'GET' && bare === '/outbox') return ok(M.outbox.slice());
    if (method === 'POST' && (m = /^\/outbox\/([^/]+)\/cancel$/.exec(bare))) {
      var ob = M.outbox.filter(function (x) { return x.msgId === decodeURIComponent(m[1]); })[0];
      if (!ob) return err(404, 'no such message', 'not_found');
      if (ob.state !== 'queued' && ob.state !== 'sending') return err(409, 'already ' + ob.state, 'bad_state');
      M.outbox = M.outbox.filter(function (x) { return x !== ob; });
      return ok({ cancelled: true });
    }
    // ---- addendum 1, P3: handoffs and service teams ----
    if (method === 'GET' && bare === '/handoffs') {
      var ht = q('team');
      return ok(M.handoffs.filter(function (h) { return !ht || String(h.teamId) === ht; }));
    }
    if (method === 'POST' && (m = /^\/handoffs\/([^/]+)\/cancel$/.exec(bare))) {
      var h = M.handoffs.filter(function (x) { return x.handoffId === decodeURIComponent(m[1]); })[0];
      if (!h) return err(404, 'no such handoff', 'not_found');
      if (['offered', 'accepted', 'running'].indexOf(h.state) === -1) return err(409, 'already ' + h.state, 'bad_state');
      h.state = 'cancelled';
      return ok(Object.assign({}, h));
    }
    if (bare === '/service-teams') {
      if (method === 'GET') return ok({ teamIds: M.serviceTeams.slice() });
      if (method === 'PUT') {
        var ids = body && body.teamIds;
        if (!Array.isArray(ids) || !ids.every(function (x) { return typeof x === 'string' && knownTeam(x); })) return err(400, 'teamIds must be a list of your teams', 'bad_request');
        M.serviceTeams = ids.filter(function (x, i) { return ids.indexOf(x) === i; });
        return ok({ teamIds: M.serviceTeams.slice() });
      }
    }
    // ---- addendum 1, P4: steer (human-only, kind steer) ----
    if (method === 'POST' && bare === '/steer') {
      body = body || {};
      var spn = namedIn(body);
      if (spn.err) return spn.err;
      var sp = spn.peer;
      if (!usable(sp)) return err(409, sp.status !== 'active' ? 'that PC is ' + sp.status : 'that person is blocked', 'bad_state');
      if (body.teamId != null && typeof body.teamId !== 'string') return err(400, 'teamId must be text', 'bad_request');
      if (body.conversationId != null && typeof body.conversationId !== 'string') return err(400, 'conversationId must be text', 'bad_request');
      if (typeof body.text !== 'string' || !body.text.trim()) return err(400, 'text is empty', 'bad_request');
      if (utf8Len(body.text) > STEER_MAX) return err(413, 'text is over 64 KiB', 'too_large');
      var ob2 = M.addOutbox({ kind: 'steer', peer: shortPeer(sp), teamId: body.teamId || undefined });
      M.steers.push({ msgId: ob2.msgId, peer: sp.instanceId, personId: sp.personId, teamId: body.teamId || null, conversationId: body.conversationId || null, text: body.text });
      return ok({ msgId: ob2.msgId });
    }
    // ---- shared teams (core-0043) ----
    if (s.sharedTeams !== true && /^\/(teams\/[^/]+\/remote-members|seat-requests|hosted-members)(\/|$)/.test(bare)) return err(404, 'no such route', 'not_found');
    if ((m = /^\/teams\/([^/]+)\/remote-members(?:\/([^/]+))?$/.exec(bare))) {
      var tid = decodeURIComponent(m[1]);
      if (!knownTeam(tid)) return err(404, 'no such team', 'not_found');
      var rm = M.remoteMembers[tid] = M.remoteMembers[tid] || [];
      if (method === 'POST' && !m[2]) {
        body = body || {};
        var hpn = namedIn(body);
        if (hpn.err) return hpn.err;
        var hp = hpn.peer;
        if (!usable(hp)) return err(409, hp.status !== 'active' ? 'that PC is ' + hp.status : 'that person is blocked', 'bad_state');
        if (!strOk(body.name, 60)) return err(400, 'name must be 1 to 60 characters', 'bad_request');
        if (Object.keys(body).some(function (k) { return ['peer', 'name', 'wanted'].indexOf(k) === -1; })) return err(400, 'Invalid JSON request body.', 'bad_request');
        var w = body.wanted || {};
        if (typeof w !== 'object' || (w.backend != null && typeof w.backend !== 'string') || (w.model != null && typeof w.model !== 'string')) return err(400, 'wanted is {backend?, model?}', 'bad_request');
        var sr = id('seat_');
        rm.push({ seatId: sr, name: body.name.trim(), peer: shortPeer(hp), state: 'requested', createdAt: Date.now(), expiresAt: Date.now() + 86400000 });
        return ok({ seatRequestId: sr, state: 'requested' });
      }
      if (method === 'GET' && !m[2]) return ok(JSON.parse(JSON.stringify(rm)));
      if (method === 'DELETE' && m[2]) {   // only a request that waits: a member is removed from the team
        var seat = rm.filter(function (x) { return x.seatId === decodeURIComponent(m[2]); })[0];
        if (seat && seat.slotId) return err(409, 'The member is in the team. Remove it there.', 'SEAT_ACTIVE');
        if (!seat || seat.state !== 'requested') return err(404, 'No such member or request', 'not_found');
        M.remoteMembers[tid] = rm.filter(function (x) { return x !== seat; });
        return ok({ cancelled: true });
      }
    }
    if (method === 'GET' && bare === '/inbound') return ok(M.inbound.filter(function (x) { return x.teamId === q('team'); }).map(function (x) { return Object.assign({}, x, { peer: withPerson(x.peer) }); }));
    if (method === 'POST' && bare === '/inbound/refuse') {
      if (!body || Object.keys(body).sort().join() !== 'instanceId,msgId,personId,teamId') return err(400, 'Name the team, the PC and the message', 'BAD_REQUEST');
      var held = M.inbound.filter(function (x) { return x.teamId === body.teamId && x.msgId === body.msgId && samePeer(x.peer, body); })[0];
      if (!held) return ok({ state: 'gone' });
      if (held.kind !== 'message' && !(held.kind === 'order' && held.failing)) return err(400, 'This can\'t be refused here', 'BAD_REQUEST');
      if (held.busy) return ok({ state: held.busy === true ? 'busy' : held.busy });
      M.inbound = M.inbound.filter(function (x) { return x !== held; });
      M.asks = M.asks.filter(function (x) { return x.id !== held.ask; });
      return ok({ state: 'refused' });
    }
    if (method === 'GET' && (m = /^\/teams\/([^/]+)\/guard$/.exec(bare))) {
      var g1 = M.guards[decodeURIComponent(m[1])];
      return g1 ? ok(g1) : err(404, 'no such route', 'not_found');
    }
    if (method === 'GET' && (m = /^\/seat-requests\/([^/]+)\/options$/.exec(bare))) {
      if (!!q('personId') !== !!q('instanceId')) return err(400, 'Name the PC by personId and instanceId.', 'bad_request');
      var sf1 = M.seatRequests.filter(function (x) { var from = withPerson(x.peer); return x.seatRequestId === decodeURIComponent(m[1]) && (!q('personId') || (from.personId === q('personId') && from.instanceId === q('instanceId'))); }), sr1 = sf1[0];
      if (sf1.length > 1) return err(409, 'Two PCs have sent a request with this id. Say which one is meant.', 'AMBIGUOUS_PEER');
      if (!sr1) return err(404, 'no such seat request', 'not_found');
      return ok(seatOptions(sr1));
    }
    if (method === 'GET' && bare === '/hosted-members') return ok(M.hosted.map(function (x) { return Object.assign({}, x, { peer: withPerson(x.peer) }); }));
    if (method === 'DELETE' && (m = /^\/hosted-members\/([^/]+)$/.exec(bare))) {
      if (!q('personId') || !q('instanceId')) return err(400, 'Name the PC by personId and instanceId.', 'bad_request');
      var end1 = M.hosted.filter(function (x) { return x.seatId === decodeURIComponent(m[1]) && samePeer(withPerson(x.peer), { personId: q('personId'), instanceId: q('instanceId') }); })[0];
      if (!end1) return err(404, 'No such member or request', 'not_found');
      M.hosted = M.hosted.filter(function (x) { return x !== end1; });
      return ok({ ended: true });
    }
    if (method === 'GET' && bare === '/seat-requests') return ok(M.seatRequests.filter(function (x) { return x.expiresAt > Date.now(); }).map(seatRow));
    if (method === 'POST' && (m = /^\/seat-requests\/([^/]+)\/(accept|decline)$/.exec(bare))) {
      var whose = body && body.peer;
      if (!whose || !strOk(whose.personId, 120) || !strOk(whose.instanceId, 120) || (m[2] === 'decline' && Object.keys(body).length > 1)) return err(400, 'Invalid JSON request body.', 'bad_request');
      var srq = M.seatRequests.filter(function (x) { return x.seatRequestId === decodeURIComponent(m[1]) && samePeer(withPerson(x.peer), whose); })[0];
      if (!srq) return err(404, 'no such seat request', 'not_found');
      if (m[2] === 'accept') {
        body = body || {};
        if (Object.keys(body).some(function (k) { return ['revision', 'peer', 'assistantId', 'mode', 'model', 'folder', 'confirmUnguarded'].indexOf(k) === -1; })) return err(400, 'Invalid JSON request body.', 'bad_request');
        var opt = seatOptions(srq), row = M.peers.filter(function (x) { return samePeer(x, opt.peer); })[0];
        if (body.revision !== opt.revision || !samePeer(body.peer, opt.peer) || !usable(row)) return err(409, 'this request has changed', 'STALE_REQUEST');
        if (!strOk(body.assistantId, 120)) return err(400, 'assistantId is needed', 'bad_request');
        var be = (opt.assistants.concat(opt.unavailable).filter(function (a) { return String(a.assistantId) === body.assistantId; })[0] || {}).backend;
        if (M.refuseOld[srq.seatRequestId]) { M.tooOld[be] = M.refuseOld[srq.seatRequestId]; delete M.refuseOld[srq.seatRequestId]; }
        if (M.tooOld[be]) { var ao = err(409, 'The Claude Code on this PC is too old for this.', 'AGENT_TOO_OLD'); ao.body.details = Object.assign({}, M.tooOld[be]); return ao; }
        var no = M.refuseMode.indexOf(srq.seatRequestId);
        if (no !== -1) { M.refuseMode.splice(no, 1); M.unconfirmed[be] = (M.unconfirmed[be] || []).concat([body.mode]); }
        if ((M.unconfirmed[be] || []).indexOf(body.mode) !== -1) return err(409, 'This agent can\'t confirm that it works in this mode, so it would never get its team\'s mail.', 'MODE_NOT_CONFIRMED');
        var as = opt.assistants.filter(function (a) { return String(a.assistantId) === body.assistantId; })[0];
        if (!as) return err(404, 'no such assistant', 'not_found');
        if (body.model != null && !strOk(body.model, 120)) return err(400, 'model must be 1 to 120 characters', 'bad_request');
        if (!strOk(body.folder, 1024)) return err(400, 'folder is needed', 'bad_request');
        if (M.folderIs[body.folder]) { var fe = err(409, 'This folder is another one.', 'FOLDER_IS_ELSEWHERE'); fe.body.details = { folder: M.folderIs[body.folder] }; return fe; }
        var md = as.modes.filter(function (x) { return x.id === body.mode; })[0];
        if (!md) return err(400, 'that mode was not offered', 'bad_mode');
        if (!opt.peer.samePerson && !md.asks && body.confirmUnguarded !== true) return err(409, 'this mode acts without asking; confirm it', 'CONFIRM_REQUIRED');
        M.seats.push({ seatRequestId: srq.seatRequestId, peer: opt.peer, teamName: srq.teamName, memberName: srq.memberName, assistantId: body.assistantId, model: body.model || as.defaultModel || null, folder: body.folder, mode: body.mode });
        M.grants.push({ id: id('g_'), peerPerson: opt.peer.personId, peerInstance: opt.peer.instanceId, capability: 'member.host', scope: ['seat-' + srq.seatRequestId], askFirst: false, managed: 'seat' });
      }
      M.seatRequests = M.seatRequests.filter(function (x) { return x !== srq; });
      return ok({ seatRequestId: srq.seatRequestId, state: m[2] === 'accept' ? 'accepted' : 'declined' });
    }
    return err(404, 'no such route', 'not_found');
  }

  // ---- the team routes the P2/P6 parts read: decorated, never replaced unless a fixture is set ----
  function decorateTeam(tid, data) {
    var extra = (M.remoteMembers[tid] || []).filter(function (r) { return r.slotId; });
    if (!data || !extra.length) return data;
    var key = Array.isArray(data.agents) ? 'agents' : Array.isArray(data.assistants) ? 'assistants' : 'agents';
    var out = Object.assign({}, data);
    out[key] = (data[key] || []).concat(extra.map(function (r) {   // the team route's own names (snake_case) and states
      return { slot_id: r.slotId, conversation_id: 'seat-' + r.seatId, name: r.name, assistant_name: r.name, role: 'teammate', backend: 'claude', assistant_backend: 'claude', model: '',
        context_reset: { supported: false, availability: 'unsupported' }, remote: { seat_id: r.seatId, person_id: r.peer.personId, instance_id: r.peer.instanceId, state: r.state === 'live' ? 'idle' : r.state } };
    }));
    return out;
  }
  function decorateMessages(data) {
    var list = Array.isArray(data) ? data : data && (data.messages || data.items);
    if (!Array.isArray(list)) return data;
    var mapped = list.map(function (row) {
      var f = row && M.msgFed[row.id || row.msg_id];
      if (!f) return row;
      return Object.assign({}, row, { federation: Object.assign({}, JSON.parse(JSON.stringify(f)), { peer: withPerson(f.peer) }) });
    });
    if (Array.isArray(data)) return mapped;
    var o = Object.assign({}, data); o[data.messages ? 'messages' : 'items'] = mapped; return o;
  }
  function teamRoute(method, local) {
    var sm = /^\/api\/teams\/([^/?#]+)\/session-mode$/.exec(local);
    if (method === 'POST' && sm && M.teamDetails[decodeURIComponent(sm[1])]) return { kind: 'mode', id: decodeURIComponent(sm[1]) };
    var se = /^\/api\/teams\/([^/?#]+)\/session$/.exec(local);
    if (method === 'POST' && se && M.teamDetails[decodeURIComponent(se[1])]) return { kind: 'session', id: decodeURIComponent(se[1]) };
    var rmv = /^\/api\/teams\/([^/?#]+)\/agents\/([^/?#]+)$/.exec(local);
    if (method === 'DELETE' && rmv && (M.remoteMembers[decodeURIComponent(rmv[1])] || []).some(function (r) { return r.slotId === decodeURIComponent(rmv[2]); })) return { kind: 'unslot', id: decodeURIComponent(rmv[1]), slot: decodeURIComponent(rmv[2]) };
    var sent = /^\/api\/(?:conversations|teams)\/([^/?#]+)\/(?:agents\/[^/?#]+\/)?messages$/.exec(local), md = /^\/api\/(?:conversations|teams)\/([^/?#]+)\/(?:config-options\/model|agents\/[^/?#]+\/model)$/.exec(local);
    if (method === 'POST' && sent && M.hostedModes[decodeURIComponent(sent[1])]) return { kind: 'hostedTerms', id: decodeURIComponent(sent[1]) };
    if (md && method !== 'GET' && M.hostedModes[decodeURIComponent(md[1])]) return { kind: 'hostedTerms', id: decodeURIComponent(md[1]) };
    var hm = /^\/api\/conversations\/([^/?#]+)\/config-options\/mode$/.exec(local);
    if (method === 'PUT' && hm && M.hostedModes[decodeURIComponent(hm[1])]) return { kind: 'hosted', id: decodeURIComponent(hm[1]) };
    var hc = /^\/api\/(?:teams\/([^/?#]+)\/session-mode|conversations\/([^/?#]+)\/confirmations\/[^/?#]+\/confirm)$/.exec(local), hid = hc && decodeURIComponent(hc[1] || hc[2]);
    if (method === 'POST' && hc && M.hostedModes[hid]) return { kind: 'hosted', id: hid };
    if (method !== 'GET') return null;
    var co = /^\/api\/teams\/[^/?#]+\/conversations\/([^/?#]+)\/config-options\/?$/.exec(local);
    if (co && M.conversations[decodeURIComponent(co[1])]) return { kind: 'options', id: decodeURIComponent(co[1]) };
    var cv = /^\/api\/conversations\/([^/?#]+)\/?$/.exec(local);
    if (cv && M.conversations[decodeURIComponent(cv[1])]) return { kind: 'conversation', id: decodeURIComponent(cv[1]) };
    if (M.teams && /^\/api\/teams\/?(\?.*)?$/.test(local)) return { kind: 'teams' };
    if (M.assistants && /^\/api\/assistants\/?(\?.*)?$/.test(local)) return { kind: 'assistants' };
    var m = /^\/api\/teams\/([^/?#]+)\/?(\?.*)?$/.exec(local);
    if (m && (M.teamDetails[decodeURIComponent(m[1])] || (M.remoteMembers[decodeURIComponent(m[1])] || []).length)) return { kind: 'team', id: decodeURIComponent(m[1]) };
    m = /^\/api\/conversations\/([^/?#]+)\/messages\/?(\?.*)?$/.exec(local);
    if (m && (M.convMessages[decodeURIComponent(m[1])] || Object.keys(M.msgFed).length)) return { kind: 'messages', id: decodeURIComponent(m[1]), query: m[2] || '' };
    return null;
  }

  function respond(res) {
    return new Promise(function (resolve) {
      setTimeout(function () { resolve(new Response(JSON.stringify(res.body), { status: res.status, headers: { 'Content-Type': 'application/json' } })); }, res.delay || M.delayMs);
    });
  }
  var realFetch = window.fetch;
  window.fetch = function (u, o) {
    var url = String(u && u.url ? u.url : u);
    var method = String((o && o.method) || (u && u.method) || 'GET').toUpperCase();
    var local = url.replace(/^https?:\/\/[^/]+/, '');
    var i = local.indexOf(BASE);
    var tr = i === 0 ? null : teamRoute(method, local);
    if (i !== 0 && !tr) return realFetch.apply(this, arguments);
    var path = i === 0 ? local.slice(BASE.length) : null;
    var body = null;
    try { body = o && o.body ? JSON.parse(o.body) : null; } catch (e) { body = '<unparsed>'; }
    // the recovery words are never kept, not even by the mock
    var logged = path === '/recovery/import' && body && Array.isArray(body.words) ? { words: body.words.length + ' words (not kept)' } : body;
    // AionUi's own session start for a fixture team is not one of the page's writes: answered, not recorded
    if (tr && tr.kind === 'session') return respond(ok(null));
    var call = { method: method, path: path || local, body: logged, csrf: !!(o && o.headers && o.headers['x-csrf-token']), at: Date.now() };
    M.calls.push(call);
    var f = path != null && M.fail.filter(function (x) { return x.re.test(method + ' ' + path); })[0];
    if (f) { if (!f.keep) M.fail.splice(M.fail.indexOf(f), 1); call.status = f.status; return respond(err(f.status, f.msg, f.code)); }
    var gone = path != null && M.lose && M.lose.re.test(method + ' ' + path) ? M.lose : null;
    if (gone) { M.lose = null; if (gone.done) route(method, path, body); return Promise.reject(new TypeError('Failed to fetch')); }
    if (path != null) { var res = route(method, path, body); call.status = res.status; return respond(res); }
    if (tr.kind === 'hostedTerms') {   // the core's texts (aionui-common's hosted_mode.rs)
      if (method === 'POST' && !/^\/(model|config|settings)\b/.test(String(body && (body.content || body.input)))) { call.status = 202; return respond(ok({ msg_id: 'm1' })); }
      call.status = 409; return respond(err(409, 'This agent works for a team on another PC with the agent, model and folder you accepted. To change them, end it there and accept a new request.', 'HOSTED_MODE'));
    }
    if (tr.kind === 'hosted') {
      var stays = M.hostedModes[tr.id], same = !!body && (body.value || body.mode) === stays;
      call.status = same ? 200 : 409;
      return respond(same ? ok({ confirmation: 'observed', config_options: [{ id: 'mode', category: 'mode', type: 'select', current_value: stays, options: [] }] }) : err(409, M.otherRefusal ? 'Somebody is starting. Try again in a moment.' : 'This agent works for a team on another PC in the mode you accepted. To change it, end it there and accept a new request.', M.otherRefusal || 'HOSTED_MODE'));
    }
    if (tr.kind === 'unslot') { M.remoteMembers[tr.id] = M.remoteMembers[tr.id].filter(function (r) { return r.slotId !== tr.slot; }); call.status = 200; return respond(ok(null)); }
    if (tr.kind === 'teams') { call.status = 200; return respond(ok(M.teams)); }
    if (tr.kind === 'conversation') { call.status = 200; return respond(ok(M.conversations[tr.id])); }
    if (tr.kind === 'options') {   // a fixture conversation with `liveMode` plays a running agent
      var live = M.conversations[tr.id].liveMode;
      if (!live) { call.status = 404; return respond(err(404, 'no running agent', 'not_found')); }
      call.status = 200; return respond(ok({ config_options: [{ id: 'mode', category: 'mode', type: 'select', current_value: live, options: [] }] }));
    }
    if (tr.kind === 'mode') {
      M.modeSwitches.push({ teamId: tr.id, mode: body && body.mode });
      var detail = M.teamDetails[tr.id];
      (detail.assistants || detail.agents || []).forEach(function (a) {
        var conv = M.conversations[a.conversation_id];
        if (conv) conv.extra = Object.assign({}, conv.extra, { session_mode: body.mode });
        if (conv && conv.liveMode) conv.liveMode = body.mode;
      });
      call.status = 200; return respond(ok({ kept_own_mode: M.keptOwnMode || [] }));
    }
    if (tr.kind === 'assistants') { call.status = 200; return respond(ok(M.assistants)); }
    var fixture = tr.kind === 'team' ? M.teamDetails[tr.id] : M.convMessages[tr.id];
    if (tr.kind === 'messages' && fixture) {   // the newest `limit` rows, or those around anchor_message_id (404 for an unknown one)
      var q = new URLSearchParams(tr.query), limit = Number(q.get('limit')) || 50, around = q.get('anchor_message_id');
      if (around) {
        var at = fixture.map(function (row) { return String(row.id); }).indexOf(around);
        if (at === -1) { call.status = 404; return respond(err(404, "Message '" + around + "' not found", 'not_found')); }
        fixture = fixture.slice(Math.max(0, at - Math.floor(limit / 2)), at + Math.ceil(limit / 2));
      } else fixture = fixture.slice(-limit);
    }
    var self = this, args = arguments;
    var whole = tr.kind === 'messages' && fixture ? { items: fixture, oldest_cursor: null, newest_cursor: null, has_more_before: false, has_more_after: false } : fixture;
    var base = fixture ? Promise.resolve(ok(JSON.parse(JSON.stringify(whole)))) :
      realFetch.apply(self, args).then(function (r) { return r.json().then(function (j) { return { status: r.status, body: j }; }); });
    return base.then(function (res) {
      call.status = res.status;
      if (res.status === 200 && res.body && res.body.success !== false) {
        var d = res.body.data !== undefined ? res.body.data : res.body;
        d = tr.kind === 'team' ? decorateTeam(tr.id, d) : decorateMessages(d);
        res = { status: 200, body: res.body.data !== undefined ? Object.assign({}, res.body, { data: d }) : d };
      }
      return new Response(JSON.stringify(res.body), { status: res.status, headers: { 'Content-Type': 'application/json' } });
    });
  };
})();
