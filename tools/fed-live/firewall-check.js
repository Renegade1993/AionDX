'use strict';
/**
 * firewall-check.js - is the "AionDX federation" rule on this PC the one lan-run.md describes? Reads netsh's text; changes nothing.
 */
const path = require('path');

const num = (a) => { const o = String(a).split('.').map(Number); return o.length === 4 && o.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? o.reduce((s, n) => s * 256 + n, 0) : null; };

/** The rule's remote address: LocalSubnet, or one subnet of /24 to /30 that holds this PC's LAN address. */
function remoteOk(remote, ip) {
  if (/^localsubnet$/i.test(remote || '')) return true;
  const m = /^(\d+\.\d+\.\d+\.\d+)\/(\d+|\d+\.\d+\.\d+\.\d+)$/.exec(remote || '');
  if (!m || num(m[1]) === null || num(ip) === null) return false;
  let bits = Number(m[2]);
  if (m[2].includes('.')) { const mask = num(m[2]); if (mask === null) return false; bits = 32 - Math.log2(2 ** 32 - mask); }
  if (!Number.isInteger(bits) || bits < 24 || bits > 30) return false;
  const size = 2 ** (32 - bits);
  return Math.floor(num(m[1]) / size) === Math.floor(num(ip) / size);
}

/** Why the rule(s) in netsh's text are not right, or null when they are. out: "show rule name=AionDX federation verbose". */
function ruleProblem(out, { port, program, ip }) {
  if (/No rules match/i.test(out)) return 'the firewall is on and the rule "AionDX federation" is absent';
  // A second value of a field stands on a line of its own, without a name: it is joined on, so that it is never overlooked.
  const rules = out.split(/^Rule Name:/m).slice(1).map((b) => {
    const r = {}; let last = null;
    for (const line of b.split(/\r?\n/).slice(1)) {
      const m = /^([A-Za-z ]+):[ \t]*(.*?)\s*$/.exec(line);
      if (m) { last = m[1].toLowerCase(); r[last] = m[2]; } else if (last && /^\s+\S/.test(line)) r[last] += ',' + line.trim();
    }
    return r;
  });
  const same = (re) => (v) => re.test(v);
  const wanted = { enabled: same(/^yes$/i), direction: same(/^in$/i), action: same(/^allow$/i), protocol: same(/^tcp$/i), localport: same(new RegExp('^' + port + '$')), profiles: same(/^private$/i), remoteip: (v) => remoteOk(v, ip) };
  const wrong = rules.map((r) => Object.keys(wanted).filter((k) => !wanted[k](r[k] || '')).map((k) => k + '=' + r[k])
    .concat(path.win32.normalize(r.program || '').toLowerCase() === path.win32.normalize(program).toLowerCase() ? [] : ['program=' + r.program]));
  const live = wrong.filter((w, n) => !/^no$/i.test(rules[n].enabled || ''));   // a disabled rule lets nothing in; every other one of this name must be right
  if (live.length && live.every((w) => !w.length)) return null;
  return 'the rule "AionDX federation" is there but not as lan-run.md section 2 says (' + wrong.map((w) => w.join(', ')).join(' | ') + '); its program must be ' + program + ', its remote address LocalSubnet or the /24 of ' + ip;
}
module.exports = { remoteOk, ruleProblem };
