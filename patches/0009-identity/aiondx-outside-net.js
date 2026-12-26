'use strict';
/**
 * aiondx-outside-net.js - what AionDX's main process loads from the internet because somebody asked for it: a picture after a click
 * (aiondx-window-guard.js) and a skill by its link (aiondx-skillhub.js). Node's own http and https, no cookies, nothing packed for the way.
 *
 * A redirect never leads to this PC or its network, and a name on the internet that stands for an address there isn't followed either: the
 * check is on the address the connection goes to. An address the person sees and that says so itself (127.0.0.1, localhost, a name without a
 * dot) may be asked, but not the core's.
 */
const http = require('http'), https = require('https'), net = require('net'), dns = require('dns'), os = require('os');

/** An IPv6 address as eight numbers, null for anything else. */
function groups(ip) {
  let t = String(ip).split('%')[0];
  const v4 = /^(.*:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(t);
  if (v4) t = v4[1] + ((+v4[2] << 8) | +v4[3]).toString(16) + ':' + ((+v4[4] << 8) | +v4[5]).toString(16);
  const [a, b] = t.split('::'), left = a ? a.split(':') : [], right = b ? b.split(':') : [];
  const all = b === undefined ? left : left.concat(Array(Math.max(0, 8 - left.length - right.length)).fill('0'), right);
  return all.length === 8 ? all.map((x) => parseInt(x || '0', 16)) : null;
}
/** Whether an address is this PC, its network, or nothing on the internet at all. */
function isLocal(ip) {
  const kind = net.isIP(String(ip).split('%')[0]);
  if (kind === 4) {
    const [a, b, c] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) ||
      (a === 192 && b === 168) || (a === 192 && b === 0 && c === 0) || (a === 198 && (b === 18 || b === 19));
  }
  if (kind !== 6) return true;
  const g = groups(ip);
  if (!g) return true;
  const inner = (hi, lo) => isLocal([hi >> 8, hi & 255, lo >> 8, lo & 255].join('.'));
  if (g.slice(0, 5).every((x) => !x) && (g[5] === 0 || g[5] === 0xffff)) return inner(g[6], g[7]);   // ::, ::1 and an IPv4 address inside
  if (g[0] === 0x64 && g[1] === 0xff9b) return g[2] !== 0 || inner(g[6], g[7]);
  if (g[0] === 0x2002) return inner(g[1], g[2]);
  return (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xff80) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0 || g[0] >= 0xff00;
}
/** Whether an address is this PC's own, or in its own part of the IPv6 internet: a home network's devices have public addresses there. */
function isBeside(ip, interfaces) {
  const plain = String(ip).split('%')[0], kind = net.isIP(plain), list = new net.BlockList();
  if (!kind) return false;
  for (const x of Object.values(interfaces()).flat()) {
    if (!x || !net.isIP(String(x.address).split('%')[0])) continue;
    const at = x.address.split('%')[0], six = net.isIP(at) === 6, bits = Number(String(x.cidr || '').split('/')[1]);
    // a VPN's interface can claim far more than one network
    if (six && bits >= 48) list.addSubnet(at, bits, 'ipv6'); else list.addAddress(at, six ? 'ipv6' : 'ipv4');
  }
  return list.check(plain, kind === 6 ? 'ipv6' : 'ipv4');
}
/** What a name's lookup gave, without what may not be asked; null when it can't be asked at all. Some VPN programs answer every name with an
 *  address of their own from 198.18.0.0/15 (and one from fc00::/7 with it) and pass the connection on; that isn't this PC's network. */
function reachable(found, interfaces) {
  const own = (x) => /^198\.1[89]\./.test(x.address);
  const left = found.some(own) ? found.filter((x) => own(x) || !/^f[cd]/i.test(x.address)) : found;
  return left.length && !left.some((x) => !own(x) && (isLocal(x.address) || isBeside(x.address, interfaces))) ? left : null;
}
const bare = (host) => String(host).replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
/** Whether an address says itself that it is on this PC or its network. */
function saysLocal(host) {
  const h = bare(host);
  return net.isIP(h) ? isLocal(h) : h === 'localhost' || /\.(?:localhost|local|lan|internal|home\.arpa)$/.test(h) || !h.includes('.');
}
const failure = (code, more) => Object.assign(new Error(more || code), { code });

/**
 * The bytes at an address. Options: accept, bytes (the most it may be), whole and idle (ms), secure (https only, also where it leads), corePort
 * (never asked), anyFirst (the first address may be anywhere). request, lookup and interfaces are there for the tests.
 * Fails with a code: address, insecure, redirects, local, packed, big, slow, cut, status, net.
 */
function load(address, options) {
  const o = Object.assign({ accept: '*/*', bytes: 50 * 1048576, whole: 600000, idle: 60000, redirects: 5, lookup: dns.lookup, interfaces: os.networkInterfaces }, options);
  return new Promise((resolve, reject) => {
    let req = null, over = false, first = null;
    const end = (error, data) => { if (over) return; over = true; clearTimeout(timer); if (error && req) req.destroy(); if (error) reject(error); else resolve(data); };
    const timer = setTimeout(() => end(failure('slow')), o.whole);
    const go = (url, left) => {
      let u; try { u = new URL(url); } catch { return end(failure('address')); }
      if (u.protocol !== 'https:' && (o.secure || u.protocol !== 'http:')) return end(failure(u.protocol === 'http:' ? 'insecure' : 'address'));
      if (u.username || u.password) return end(failure('address'));
      const host = bare(u.hostname), port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
      if (!first) first = { origin: u.origin, free: o.anyFirst || saysLocal(host) };
      const free = first.free && u.origin === first.origin;
      if (net.isIP(host) && !free && (isLocal(host) || isBeside(host, o.interfaces))) return end(failure('local'));
      if (o.corePort && port === o.corePort && saysLocal(host)) return end(failure('local'));
      const lookup = (name, opts, done) => o.lookup(name, Object.assign({}, opts, { all: true }), (error, found) => {
        if (error) return done(error);
        const may = free ? found : reachable(found, o.interfaces);
        if (!may || !may.length) return done(failure('local'));
        return opts.all ? done(null, may) : done(null, may[0].address, may[0].family);
      });
      let mine;
      const answered = (res) => {
        if (over) return res.destroy();
        const status = res.statusCode || 0, to = res.headers.location;
        res.on('error', () => { if (mine === req) end(failure('cut')); });
        if ([301, 302, 303, 307, 308].includes(status) && to) {
          let next; try { next = new URL(to, u).href; } catch { return end(failure('address')); }
          if (!left) return end(failure('redirects'));
          req = null; res.destroy();
          return go(next, left - 1);
        }
        if (status !== 200) return end(failure('status', String(status)));
        const packed = String(res.headers['content-encoding'] || '').trim();
        if (packed && !/^identity$/i.test(packed)) return end(failure('packed'));
        if (Number(res.headers['content-length']) > o.bytes) return end(failure('big'));
        const parts = []; let size = 0;
        res.on('data', (part) => { size += part.length; if (size > o.bytes) end(failure('big')); else if (!over) parts.push(part); });
        res.on('end', () => { if (res.complete) end(null, Buffer.concat(parts)); else end(failure('cut')); });
        res.on('aborted', () => end(failure('cut')));
        return undefined;
      };
      try {
        mine = req = (o.request || (u.protocol === 'https:' ? https : http).get)(u, { agent: false, lookup, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AionDX)', Accept: o.accept, 'Accept-Encoding': 'identity' } }, answered);
      } catch { return end(failure('address')); }
      mine.setTimeout(o.idle, () => { if (mine === req) end(failure('slow')); });
      mine.on('error', (e) => { if (mine === req) end(e.code === 'local' ? e : failure('net', e.code || e.message)); });
      return undefined;
    };
    go(address, o.redirects);
  });
}

/** What kind of picture some bytes are, by the bytes themselves; '' when they are none. */
function pictureKind(b) {
  const at = (i, text) => b.length >= i + text.length && b.toString('latin1', i, i + text.length) === text;
  if (at(0, '\x89PNG\r\n\x1a\n')) return 'image/png';
  if (at(0, '\xff\xd8\xff')) return 'image/jpeg';
  if (at(0, 'GIF87a') || at(0, 'GIF89a')) return 'image/gif';
  if (at(0, 'RIFF') && at(8, 'WEBP')) return 'image/webp';
  if (at(4, 'ftypavif') || at(4, 'ftypavis')) return 'image/avif';
  if (at(0, 'BM') && b.length > 26) return 'image/bmp';
  if (at(0, '\x00\x00\x01\x00')) return 'image/x-icon';
  let t = b.toString('utf8', 0, 4096).replace(/^\uFEFF/, '');
  for (let was = ''; was !== t;) { was = t; t = t.replace(/^\s+|^<\?[\s\S]*?\?>|^<!--[\s\S]*?-->|^<!DOCTYPE\s+svg[^>[]*(?:\[[^\]]*\])?[^>]*>/i, ''); }
  return /^<svg[\s>]/i.test(t) ? 'image/svg+xml' : '';
}

/** The pictures somebody asked for, by their exact addresses, until AionDX closes. */
function pictures(options) {
  const o = Object.assign({ bytes: 20 * 1048576, all: 200 * 1048576, corePort: () => 0, said: () => {} }, options), kept = new Map(), coming = new Map();
  let size = 0;
  const keep = (url, data) => {
    kept.set(url, data); size += data.length;
    for (const [old, was] of kept) { if (size <= o.all || old === url) break; kept.delete(old); size -= was.length; }
  };
  const one = (url) => {
    if (kept.has(url)) return Promise.resolve({ ok: true, data: kept.get(url) });
    if (!coming.has(url)) {
      coming.set(url, load(url, Object.assign({ accept: 'image/avif,image/webp,image/png,image/svg+xml,image/*;q=0.8', bytes: o.bytes, whole: 60000, idle: 20000, corePort: o.corePort() }, o.net)).then((b) => {
        const kind = pictureKind(b);
        if (!kind) throw failure('kind');
        const data = 'data:' + kind + ';base64,' + b.toString('base64');
        keep(url, data);
        return { ok: true, data };
      }).catch((e) => { let host = ''; try { host = new URL(url).host; } catch { /* not an address */ } o.said('a picture from ' + host + ' was not shown (' + (e.code || 'net') + (e.message && e.message !== e.code ? ' ' + e.message : '') + ')'); return { ok: false, why: e.code || 'net' }; })
        .finally(() => coming.delete(url)));
    }
    return coming.get(url);
  };
  const list = (urls) => [...new Set((Array.isArray(urls) ? urls : []).filter((u) => typeof u === 'string' && u.length <= 16384 && /^https?:\/\//i.test(u)))].slice(0, 300);
  return {
    /** Loads them, six at a time. Only on a click. */
    async load(urls) {
      const out = {}, todo = list(urls); let sum = 0;
      await Promise.all(Array.from({ length: 6 }, async () => {
        for (let u = todo.shift(); u !== undefined; u = todo.shift()) { out[u] = sum > o.all ? { ok: false, why: 'big' } : await one(u); sum += out[u].ok ? out[u].data.length : 0; }
      }));
      return out;
    },
    /** Those that are here already; asks nobody. */
    have(urls) { const out = {}; for (const u of list(urls)) if (kept.has(u)) out[u] = { ok: true, data: kept.get(u) }; return out; },
  };
}

module.exports = { load, isLocal, isBeside, saysLocal, pictureKind, pictures };
