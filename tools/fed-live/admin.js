/**
 * fed-live/admin.js - the admin requests that carry a revision or a confirmation (ADMIN-API-ADDENDUM-1, "A confirmation covers exactly what was
 * shown"), for the loopback harness and the LAN run. x: { S(method, path, body) }; o: { instanceId, personId }.
 */
'use strict';

const enc = encodeURIComponent;
const ok = (r) => r.status >= 200 && r.status < 300;
const code = (r) => (r.json && (r.json.code || (r.json.error && r.json.error.code))) || '';
/** A PC in a request body: both ids. */
const peerRef = (o) => ({ personId: o.personId, instanceId: o.instanceId });

/** GET grants: { revision, grants }, or null when the call failed or the answer isn't that. */
async function readGrants(x, ADMIN, personId) {
  const r = await x.S('GET', ADMIN + '/grants?person=' + enc(personId));
  return ok(r) && r.data && r.data.revision != null && Array.isArray(r.data.grants) ? r.data : null;
}
/** What the page would PUT to end with `next`: a stored grant keeps its id, so it is changed and not made anew; a seat's own grants go back as they are. */
function grantBody(stored, personId, next, confirmWiden) {
  const left = ((stored && stored.grants) || []).filter((g) => g.managed !== 'seat'), seats = ((stored && stored.grants) || []).filter((g) => g.managed === 'seat');
  const grants = next.map((g) => {
    const i = left.findIndex((s) => s.capability === g.capability && (s.peerInstance || null) === (g.peerInstance || null));
    return i < 0 ? g : Object.assign({ id: left.splice(i, 1)[0].id }, g);
  }).concat(seats);
  return Object.assign({ peerPerson: personId, revision: stored ? stored.revision : null, grants }, confirmWiden ? { confirmWiden: true } : {});
}
async function putGrants(x, ADMIN, personId, next, confirmWiden) {
  return x.S('PUT', ADMIN + '/grants', grantBody(await readGrants(x, ADMIN, personId), personId, next, confirmWiden));
}

/** Unblocks a person, naming the revision the page shows. */
async function unblock(x, ADMIN, personId) {
  const g = await readGrants(x, ADMIN, personId);
  return x.S('POST', ADMIN + '/persons/' + enc(personId) + '/unblock', { revision: g && g.revision });
}

const instancePath = (ADMIN, o, what) => ADMIN + '/instances/' + enc(o.instanceId) + '/' + what + '?personId=' + enc(o.personId || '');
/**
 * Activates a pending PC the way the page does: the preview, then its revision. A core from before the preview (404/405 on it) takes an empty body.
 * `stale`: what a revision that isn't the preview's got, or null when it wasn't tried; that request must change nothing.
 */
async function activate(x, ADMIN, o) {
  const p = await x.S('GET', instancePath(ADMIN, o, 'activation'));
  if (p.status === 404 || p.status === 405) return { r: await x.S('POST', instancePath(ADMIN, o, 'activate'), {}), preview: null, stale: null };
  if (!ok(p) || !p.data || p.data.revision == null) return { r: p, preview: null, stale: null };
  const stale = await x.S('POST', instancePath(ADMIN, o, 'activate'), { revision: typeof p.data.revision === 'number' ? p.data.revision + 1000 : 'qa-' + p.data.revision });
  return { r: await x.S('POST', instancePath(ADMIN, o, 'activate'), { revision: p.data.revision }), preview: p.data, stale };
}

module.exports = { code, peerRef, readGrants, grantBody, putGrants, unblock, instancePath, activate };
