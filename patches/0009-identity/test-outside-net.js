#!/usr/bin/env node
/**
 * test-outside-net.js - aiondx-outside-net.js (patch 0009): what the main process loads from the internet after a click. A server on this PC
 * stands for the internet and counts; nothing leaves this PC.
 *
 *   node patches\0009-identity\test-outside-net.js
 */
'use strict';
require('../../tools/test-user.js');   // a made-up user: nothing real is found
const http = require('http'), zlib = require('zlib');
const { load, isLocal, isBeside, saysLocal, pictureKind, pictures } = require('./aiondx-outside-net');
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || detail === undefined ? '' : '   [' + JSON.stringify(detail).slice(0, 400) + ']')); };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

(async () => {
  for (const ip of ['0.0.0.0', '10.1.2.3', '100.64.0.1', '100.127.1.1', '127.0.0.1', '127.9.9.9', '169.254.169.254', '172.16.0.1', '172.31.1.1', '192.168.1.1', '192.0.0.1', '198.18.0.1', '224.0.0.1', '255.255.255.255', '::', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:192.168.0.1', '::127.0.0.1', '64:ff9b::10.0.0.1', '2002:c0a8:0101::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'fe80::1%5', 'fec0::1', 'ff02::1', 'nonsense', '']) check('on this PC or its network: ' + (ip || 'nothing'), isLocal(ip));
  for (const ip of ['1.1.1.1', '100.63.1.1', '100.128.1.1', '172.15.1.1', '172.32.1.1', '192.167.1.1', '223.255.255.1', '2606:4700::1111', '::ffff:1.1.1.1', '64:ff9b::1.1.1.1', '2002:101:101::1']) check('on the internet: ' + ip, !isLocal(ip));
  check('names that say it themselves', ['localhost', 'LOCALHOST.', 'a.localhost', 'nas', 'nas.local', 'x.lan', '[::1]', '127.0.0.1'].every(saysLocal) && !['example.com', '1.1.1.1', 'local.example.com'].some(saysLocal));
  for (const [kind, b] of [['image/png', PNG], ['image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0])], ['image/gif', Buffer.from('GIF89a..')], ['image/webp', Buffer.from('RIFF....WEBPVP8 ')], ['image/avif', Buffer.from('\0\0\0 ftypavif')], ['image/x-icon', Buffer.from([0, 0, 1, 0, 1])],
    ['image/svg+xml', Buffer.from('\uFEFF<?xml version="1.0"?>\n<!-- a -->\n<!DOCTYPE svg PUBLIC "x" "y">\n<svg xmlns="http://www.w3.org/2000/svg"/>')], ['', Buffer.from('<!doctype html><svg>')], ['', Buffer.from('<html>')], ['', Buffer.from('BM')], ['', Buffer.alloc(0)]]) check('told by its bytes: ' + (kind || 'no picture'), pictureKind(b) === kind, pictureKind(b));

  const asked = [];
  const srv = http.createServer((q, a) => {
    asked.push([q.headers.host.split(':')[0], q.url, q.headers['accept-encoding'], q.headers.cookie || '', q.headers.referer || '']);
    const to = /^\/to\?(.*)$/.exec(q.url), hop = /^\/hop(\d+)$/.exec(q.url);
    if (to) { a.writeHead(302, { Location: decodeURIComponent(to[1]) }); return a.end(); }
    if (hop) { a.writeHead(307, { Location: +hop[1] > 1 ? '/hop' + (hop[1] - 1) : '/a.png' }); return a.end(); }
    if (q.url === '/br.png') { a.writeHead(200, { 'Content-Encoding': 'br' }); return a.end(zlib.brotliCompressSync(PNG)); }
    if (q.url === '/page.png') { a.writeHead(200, { 'Content-Type': 'image/png' }); return a.end('<html>no picture</html>'); }
    if (q.url === '/big.png') { a.writeHead(200); a.write(PNG); return a.end(Buffer.alloc(5000)); }
    if (q.url === '/gone.png') { a.writeHead(404); return a.end(); }
    a.writeHead(200, { 'Content-Type': 'text/plain' }); return a.end(PNG);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port, here = 'http://127.0.0.1:' + port;
  // names of the internet: site.example and other.example are on it, home.example stands for this PC. The connection goes to the server here all the same.
  const names = { 'site.example': '1.1.1.1', 'other.example': '1.1.1.2', 'home.example': '127.0.0.1', 'both.example': ['1.1.1.1', '10.0.0.1'], 'nas.example': '2a02:1:2:3::99', 'vpn.example': ['198.18.0.5', 'fc00::5'], 'vpnhome.example': ['198.18.0.5', '192.168.1.1'] };
  const lookup = (n, w, done) => (names[n] ? done(null, [].concat(names[n]).map((address) => ({ address, family: 4 }))) : done(Object.assign(new Error('x'), { code: 'ENOTFOUND' })));
  const request = (u, o, cb) => http.get(u, Object.assign({}, o, { lookup: (n, w, done) => o.lookup(n, w, (e, ...found) => (e ? done(e) : w.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4))) }), cb);
  // this PC's own addresses, as os.networkInterfaces gives them: a home network with public IPv6 addresses, and a VPN that claims everything
  const interfaces = () => ({ lan: [{ address: '2a02:1:2:3::10', cidr: '2a02:1:2:3::10/64' }, { address: '203.0.113.7', cidr: '203.0.113.7/24' }], vpn: [{ address: '2a0e:1::1', cidr: '2a0e:1::1/3' }, { address: '198.18.0.1', cidr: '198.18.0.1/15' }] });
  for (const [ip, want] of [['2a02:1:2:3::99', true], ['2a02:1:2:4::99', false], ['203.0.113.7', true], ['203.0.113.8', false], ['2606:4700::1111', false], ['2a0e:1::1', true]]) check('beside this PC: ' + ip + ' ' + want, isBeside(ip, interfaces) === want);
  const net = { lookup, request, interfaces }, site = 'http://site.example:' + port;
  const says = async (url, more) => { const n = asked.length; try { return 'got ' + (await load(url, Object.assign({}, net, more))).length + ' after ' + (asked.length - n); } catch (e) { return e.code + ' after ' + (asked.length - n); } };
  for (const [what, url, want, more] of [
    ['a picture', site + '/a.png', 'got 70 after 1'], ['five redirects', site + '/hop5', 'got 70 after 6'], ['six', site + '/hop6', 'redirects after 6'],
    ['one to another site', site + '/to?' + encodeURIComponent('http://other.example:' + port + '/a.png'), 'got 70 after 2'],
    ['one to this PC', site + '/to?' + encodeURIComponent(here + '/a.png'), 'local after 1'], ['one to a name for this PC', site + '/to?' + encodeURIComponent('http://home.example:' + port + '/a.png'), 'local after 1'],
    ['one to IPv6 on this PC', site + '/to?' + encodeURIComponent('http://[::ffff:127.0.0.1]:' + port + '/a.png'), 'local after 1'], ['one to a file', site + '/to?' + encodeURIComponent('file:///C:/a.png'), 'address after 1'],
    ['a name on the internet that stands for this PC', 'http://home.example:' + port + '/a.png', 'local after 0'], ['one that stands for both', 'http://both.example:' + port + '/a.png', 'local after 0'],
    ['one for a device beside this PC', 'http://nas.example:' + port + '/a.png', 'local after 0'], ['a redirect to one', site + '/to?' + encodeURIComponent('http://[2a02:1:2:3::99]:' + port + '/a.png'), 'local after 1'],
    ['one a VPN program answers itself', 'http://vpn.example:' + port + '/a.png', 'got 70 after 1'], ['a redirect to one of those', site + '/to?' + encodeURIComponent('http://vpn.example:' + port + '/a.png'), 'got 70 after 2'], ['with an address of the home network in it', 'http://vpnhome.example:' + port + '/a.png', 'local after 0'], ['that address written out', site + '/to?' + encodeURIComponent('http://198.18.0.5:' + port + '/a.png'), 'local after 1'],
    ['an address that says it is here', here + '/a.png', 'got 70 after 1'], ['and leads on here', here + '/hop2', 'got 70 after 3'], ['but to another port here', here + '/to?' + encodeURIComponent('http://127.0.0.1:1/a.png'), 'local after 1'],
    ['the core', here + '/a.png', 'local after 0', { corePort: port }], ['the core by a name', 'http://localhost:' + port + '/a.png', 'local after 0', { corePort: port }],
    ['one sent packed', site + '/br.png', 'packed after 1'], ['too big', site + '/big.png', 'big after 1', { bytes: 1000 }], ['a missing one', site + '/gone.png', 'status after 1'],
    ['a name nobody knows', 'http://none.example/a.png', 'net after 0'], ['a name and a password in it', 'http://a:b@site.example:' + port + '/a.png', 'address after 0'], ['no https where it is asked for', site + '/a.png', 'insecure after 0', { secure: true }], ['no address', 'http://[bad', 'address after 0'],
  ]) { const got = await says(url, more); check(what + ': ' + want, got === want, got); }
  check('nothing packed is asked for, no cookie, no word of where it comes from', asked.every((a) => a[2] === 'identity' && !a[3] && !a[4]));

  const said = [], p = pictures({ net, said: (t) => said.push(t), corePort: () => 0, all: 250 });
  asked.length = 0;
  check('what isn\'t here yet costs no request', JSON.stringify(p.have([site + '/a.png'])) === '{}' && asked.length === 0);
  const [one, two] = await Promise.all([p.load([site + '/a.png', site + '/a.png']), p.load([site + '/a.png'])]);
  check('asked for three times at once it is loaded once, told by its bytes', asked.length === 1 && one[site + '/a.png'].data === 'data:image/png;base64,' + PNG.toString('base64') && two[site + '/a.png'].ok, [asked.length, one]);
  check('and is there from then on', p.have([site + '/a.png', site + '/b.png'])[site + '/a.png'].ok && Object.keys(p.have([site + '/b.png'])).length === 0 && asked.length === 1);
  const r = await p.load([site + '/page.png', site + '/gone.png', 'file:///C:/x.png', 5, null]);
  check('a page that calls itself a picture isn\'t one, and nothing but web addresses is taken', r[site + '/page.png'].why === 'kind' && r[site + '/gone.png'].why === 'status' && Object.keys(r).length === 2, r);
  check('the log says which site and why, not the whole address', said.length === 2 && said.every((t) => /site\.example/.test(t) && !/page\.png|gone\.png/.test(t)), said);
  asked.length = 0; await p.load([site + '/page.png']); check('one that failed is asked for again on the next click', asked.length === 1);
  await p.load([site + '/b.png']); await p.load([site + '/c.png']);
  check('the oldest make room', !p.have([site + '/a.png'])[site + '/a.png'] && !!p.have([site + '/c.png'])[site + '/c.png']);
  const small = pictures({ net, all: 60 }), many = await small.load(Array.from({ length: 20 }, (_, i) => site + '/m' + i + '.png')), had = Object.values(many);
  check('one call has a limit in total, and says so', had.length === 20 && had.some((x) => x.ok) && had.some((x) => x.why === 'big'), had.map((x) => x.why || 'ok').join());
  srv.closeAllConnections(); srv.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
